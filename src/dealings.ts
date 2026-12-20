// Bribe, Parley, Insight and Recruit out of combat (the user's rules, 2026-12-19). A player opens them
// from a button on an NPC token's HUD; the dialogs run on their client — choose the dealing and the
// skill, see the fee from the wage table against their purse (pay or cancel), state the request in 50
// words, then the player's own client rolls the skill. The request goes to the primary GM over this
// module's socket, which checks everything again, settles the fee and the rest through noodlr's ledger
// (hidden verbs), and answers in character with the NPC model (Polly's model for Insight).

import { MODULE_ID, log, warn } from "./constants";
import {
  DEALING_SKILLS,
  SKILL_LABEL,
  capWords,
  coinText,
  dealingDc,
  pay,
  performs,
  purse,
  tierOf,
  totalCp,
  wageSp,
  type Dealing,
  type Tier,
} from "./dealings-rules";
import { neverYields } from "./morale";
import { natureOf } from "./snapshot";
import { whyNotWithinReach } from "./reach";
import { shownName, speakerFor } from "./social";
import { npcModel } from "./settings";

export const SOCKET = `module.${MODULE_ID}`;
const LABEL: Record<Dealing, string> = {
  bribe: "Bribe",
  parley: "Parley",
  insight: "Insight",
  recruit: "Recruit",
};

// --- shared reads -----------------------------------------------------------------------------------

export function crOf(actor: any): number {
  return Number(actor?.system?.details?.cr) || 0;
}

export function cooldownKey(d: Dealing, pcActorId: string): string {
  return `${d}:${pcActorId}`;
}

/** Game time (seconds) until which this PC may not try `d` on this NPC again; 0 when free. */
export function cooldownUntil(npc: any, d: Dealing, pcActorId: string): number {
  return Number(npc?.getFlag?.(MODULE_ID, "cooldowns")?.[cooldownKey(d, pcActorId)]) || 0;
}

/** The token of the hireling this user employs, anywhere in the world. */
export function hirelingOf(userId: string): any | null {
  for (const s of game.scenes ?? []) {
    for (const t of s.tokens ?? []) {
      if (t.getFlag?.(MODULE_ID, "hireling")?.employerUser === userId) return t;
    }
  }
  return null;
}

const isLawful = (actor: any) =>
  /\blawful\b/i.test(String(actor?.system?.details?.alignment ?? ""));

/**
 * A creature one can deal with: an NPC actor, standing, not an Item Piles container (a chest once
 * agreed to be hired and talked back).
 */
export function dealsAtAll(npc: any): boolean {
  const actor = npc?.actor;
  if (!actor || actor.hasPlayerOwner || actor.type !== "npc") return false;
  if (npc.flags?.["item-piles"]?.data?.enabled || actor.flags?.["item-piles"]?.data?.enabled)
    return false;
  const hp = actor.system?.attributes?.hp;
  if (actor.statuses?.has?.("dead") || (Number(hp?.max) > 0 && Number(hp?.value) <= 0))
    return false;
  return true;
}

/** What this PC may open on this NPC now, with the skills it is trained in for each. */
export function openDealings(
  pc: any,
  npc: any,
  userId: string,
): { dealing: Dealing; skills: string[] }[] {
  if (!pc?.actor || !dealsAtAll(npc)) return [];
  const now = Number(game.time?.worldTime) || 0;
  const trained = (k: string) => (Number(pc.actor.system?.skills?.[k]?.proficient) || 0) >= 1;
  const yields = !neverYields(natureOf(npc.actor));
  const out: { dealing: Dealing; skills: string[] }[] = [];
  for (const d of Object.keys(DEALING_SKILLS) as Dealing[]) {
    if (d !== "insight" && !yields) continue;
    if (d === "recruit" && hirelingOf(userId)) continue;
    if (cooldownUntil(npc, d, pc.actor.id) > now) continue;
    const skills = DEALING_SKILLS[d].filter(trained);
    if (skills.length) out.push({ dealing: d, skills });
  }
  return out;
}

function inCombat(scene: any): boolean {
  return Boolean(game.combats?.some((c: any) => c.started && c.scene?.id === scene?.id));
}

/** The player's own sight: Foundry shows this client the token only when its character sees it. */
const playerSees = (_pc: any, npc: any) => Boolean(npc.object?.isVisible && !npc.hidden);

/** The GM's check: noodlr's detection from the PC's side (walls, light, senses, stealth). */
function gmPerceives(pc: any, npc: any): boolean {
  const detects = game.modules.get("noodlr")?.api?.perception?.detects;
  if (typeof detects === "function") return Boolean(detects(pc, npc));
  return !npc.hidden;
}

const REACH_TEXT = {
  apart: (pc: string, npc: string) => `${pc} must be right next to ${npc} to deal with them.`,
  wall: (pc: string, npc: string) => `There is a wall between ${pc} and ${npc}.`,
  unseen: (pc: string, npc: string) => `${pc} cannot see ${npc} from there.`,
};

/** The NPCs this PC could deal with right now, as this player sees them (a targeted one first). */
function dealablesNear(pc: any): any[] {
  const targeted = new Set([...(game.user?.targets ?? [])].map((t: any) => t.document?.id ?? t.id));
  return [...(pc.parent?.tokens ?? [])]
    .filter(
      (t: any) =>
        t.id !== pc.id &&
        dealsAtAll(t) &&
        whyNotWithinReach(pc, t, playerSees) === null &&
        openDealings(pc, t, game.user!.id).length > 0,
    )
    .sort((a: any, b: any) => Number(targeted.has(b.id)) - Number(targeted.has(a.id)));
}

// --- the player's side -----------------------------------------------------------------------------

const notify = () => (globalThis as any).ui?.notifications;
const esc = (s: unknown) => foundry.utils.escapeHTML(String(s ?? ""));

async function openDialog(pc: any): Promise<void> {
  const scene = pc.parent;
  if (inCombat(scene)) return void notify()?.warn("Not during a fight.");
  const near = dealablesNear(pc);
  if (!near.length)
    return void notify()?.info(`There is nobody right next to ${pc.name} to deal with.`);
  const DialogV2 = foundry.applications.api.DialogV2;
  let npc = near[0];
  if (near.length > 1) {
    const list = near
      .map(
        (t: any, i: number) =>
          `<label><input type="radio" name="who" value="${t.id}" ${i ? "" : "checked"}> ${esc(shownName(t))}</label>`,
      )
      .join("<br>");
    const id: string | null = await DialogV2.prompt({
      window: { title: `${pc.name}: deal with whom?` },
      content: `<p>Who does ${esc(pc.name)} approach?</p>${list}`,
      ok: { label: "Next", callback: (_e: any, b: any) => b.form.elements.who.value },
      rejectClose: false,
    }).catch(() => null);
    if (!id) return;
    npc = near.find((t: any) => t.id === id) ?? npc;
  }
  const npcName = shownName(npc);
  const open = openDealings(pc, npc, game.user!.id);
  if (!open.length)
    return void notify()?.info(`${pc.name} has nothing to try with ${npcName} now.`);
  const choices = open
    .flatMap((o) =>
      o.skills.map((s) => ({
        value: `${o.dealing}:${s}`,
        text: `${LABEL[o.dealing]} (${SKILL_LABEL[s]})`,
      })),
    )
    .map(
      (c, i) =>
        `<label><input type="radio" name="pick" value="${c.value}" ${i ? "" : "checked"}> ${esc(c.text)}</label>`,
    )
    .join("<br>");
  const pick: string | null = await DialogV2.prompt({
    window: { title: `${pc.name} and ${npcName}` },
    content: `<p>What does ${esc(pc.name)} try?</p>${choices}`,
    ok: { label: "Next", callback: (_e: any, b: any) => b.form.elements.pick.value },
    rejectClose: false,
  }).catch(() => null);
  if (!pick) return;
  const [dealing, skill] = pick.split(":") as [Dealing, string];

  // The fee (not for Insight): the wage for a day, against what the character carries.
  const fee = dealing === "insight" ? 0 : wageSp(crOf(npc.actor)) * 10;
  if (fee) {
    const have = totalCp(purse(pc.actor.system?.currency));
    const enough = pay(purse(pc.actor.system?.currency), fee) !== null;
    const ok = await DialogV2.confirm({
      window: { title: `${LABEL[dealing]}: ${npcName}` },
      content: `<p>${esc(npcName)} wants <strong>${coinText(fee)}</strong> for a day's service.</p><p>${esc(pc.name)} carries ${coinText(have)}.</p>${enough ? "" : "<p><strong>Not enough coin.</strong></p>"}`,
      yes: { label: enough ? "Pay" : "Cannot pay", default: true },
      no: { label: "Cancel" },
      rejectClose: false,
    }).catch(() => false);
    if (!ok || !enough) return;
  }
  const request: string | null =
    dealing === "insight"
      ? ""
      : await DialogV2.prompt({
          window: { title: `${LABEL[dealing]}: ${npcName}` },
          content: `<p>What do you ask of ${esc(npcName)}? (50 words at most)</p><textarea name="req" rows="4" style="width:100%"></textarea>`,
          ok: {
            label: "Roll",
            callback: (_e: any, b: any) => String(b.form.elements.req.value ?? ""),
          },
          rejectClose: false,
        }).catch(() => null);
  if (request === null) return;

  const rolls = await pc.actor.rollSkill({ skill }, { configure: false });
  const roll = Array.isArray(rolls) ? rolls[0] : rolls;
  const natural = Number(
    roll?.dice?.[0]?.results?.find?.((r: any) => r.active)?.result ?? roll?.dice?.[0]?.total,
  );
  const total = Number(roll?.total);
  if (!Number.isFinite(total)) return;
  game.socket?.emit(SOCKET, {
    type: "dealing",
    userId: game.user!.id,
    npc: npc.uuid,
    pc: pc.uuid,
    dealing,
    skill,
    request: capWords(request, 50),
    total,
    natural,
  });
  notify()?.info(`${pc.name}'s ${LABEL[dealing].toLowerCase()} is in ${npcName}'s hands now.`);
}

/**
 * A button on the player's own token HUD (Foundry opens a token's HUD only for its owner or a GM, so
 * it cannot sit on the NPC's): shown while some NPC stands right next to the character, seen, with
 * no wall between them; it lists them, a targeted one first.
 */
export function watchTokenHud(): void {
  Hooks.on("renderTokenHUD", (hud: any, html: any) => {
    if (game.user?.isGM) return;
    const pc = hud?.document ?? hud?.object?.document;
    if (!pc?.actor?.isOwner || !pc.actor.hasPlayerOwner || inCombat(pc.parent)) return;
    if (!dealablesNear(pc).length) return;
    const root: HTMLElement | null = html instanceof HTMLElement ? html : (html?.[0] ?? null);
    const col = root?.querySelector(".col.right") ?? root?.querySelector(".right");
    if (!col) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "control-icon";
    btn.dataset.tooltip = "Deal with someone next to you (bribe, parley, insight, recruit)";
    btn.innerHTML = `<i class="fa-solid fa-handshake"></i>`;
    btn.addEventListener("click", () => void openDialog(pc));
    col.appendChild(btn);
  });
}

// --- the GM's side ---------------------------------------------------------------------------------

export interface DealingRequest {
  type: "dealing";
  userId: string;
  npc: string;
  pc: string;
  dealing: Dealing;
  skill: string;
  request: string;
  total: number;
  natural: number;
}

function assistant(): string {
  try {
    return String(game.settings.get("noodlr", "assistantName") || "Polly Histor");
  } catch {
    return "Polly Histor";
  }
}

async function npcSays(npc: any, text: string, privateTo?: string): Promise<void> {
  if (!text) return;
  const gms = (game.users ?? []).filter((u: any) => u.isGM).map((u: any) => u.id);
  await ChatMessage.create({
    content: `<p>${esc(text)}</p>`,
    speaker: speakerFor(npc),
    style: CONST.CHAT_MESSAGE_STYLES.IC,
    ...(privateTo ? { whisper: [...new Set([privateTo, ...gms])] } : {}),
    flags: { noodlr: { dealing: true } },
  });
  if (!privateTo) game.modules.get("noodlr")?.api?.speak?.(text, npc, { shared: true });
}

async function ask(
  model: string | undefined,
  system: string,
  user: string,
  maxTokens = 400,
): Promise<string> {
  const api = game.modules.get("noodlr")?.api;
  if (!api?.llm?.complete) return "";
  try {
    return String(
      await api.llm.complete({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        maxTokens,
        temperature: 0.8,
        reasoning: { effort: "low" },
        signal: AbortSignal.timeout(20_000),
      }),
    ).trim();
  } catch (err) {
    warn("dealing: no answer from the model:", err);
    return "";
  }
}

function npcSketch(npc: any): string {
  const s = npc.actor.system ?? {};
  const type = s.details?.type?.value ?? "creature";
  const bio = String(s.details?.biography?.value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  return `${npc.name}, a ${type} (${s.details?.alignment || "unaligned"})${bio ? `. Notes: ${bio}` : ""}`;
}

/** Answer one dealing (primary GM). Everything the player sent is checked again here. */
export async function handleDealing(req: DealingRequest): Promise<void> {
  const user = game.users?.get(req.userId);
  const npc = await (globalThis as any).fromUuid(req.npc);
  const pc = await (globalThis as any).fromUuid(req.pc);
  // The player is told why, privately (a refusal that only reached the log looked like nothing
  // happened); the log keeps the technical reason.
  const refuse = async (why: string, tell?: string) => {
    log(`dealing from ${user?.name}: refused (${why})`);
    if (!user || !tell) return;
    const gms = (game.users ?? []).filter((u: any) => u.isGM).map((u: any) => u.id);
    await ChatMessage.create({
      content: `<p>${esc(tell)}</p>`,
      speaker: { alias: assistant() },
      whisper: [...new Set([user.id, ...gms])],
      flags: { noodlr: { dealing: true } },
    });
  };
  if (!user || !npc?.actor || !pc?.actor) return refuse("unknown user or tokens");
  if (!pc.actor.testUserPermission(user, "OWNER")) return refuse("not their character");
  const who = shownName(npc);
  if (!dealsAtAll(npc))
    return refuse("not a creature to deal with", `There is no dealing with ${who}.`);
  if (npc.parent?.id !== pc.parent?.id || inCombat(npc.parent))
    return refuse("not the same scene, or a fight is on", "Not in the middle of a fight.");
  const far = whyNotWithinReach(pc, npc, gmPerceives);
  if (far) return refuse(`out of reach (${far})`, REACH_TEXT[far](pc.name, who));
  const open = openDealings(pc, npc, user.id).find((o) => o.dealing === req.dealing);
  if (!open || !open.skills.includes(req.skill)) {
    const hired = req.dealing === "recruit" ? hirelingOf(user.id) : null;
    if (hired)
      return refuse(
        "already has a hireling",
        `You already have a hireling (${shownName(hired)}). Let them go before hiring another.`,
      );
    return refuse("not open to them", `${who} won't deal with ${pc.name} that way again so soon.`);
  }

  // Bribing the lawful: the dialog showed, but the answer is an insult.
  if (req.dealing === "bribe" && isLawful(npc.actor)) {
    const line = await ask(
      npcModel(),
      "You write one short, angry line a law-abiding creature shouts at someone who just tried to bribe it. At most one sentence, PG-13. The line only.",
      `${npcSketch(npc)} is offered a bribe by ${pc.name}: "${req.request}"`,
      200,
    );
    await npcSays(npc, line.split("\n")[0] || "Leave this place, scum!");
    return;
  }

  const s = npc.actor.system ?? {};
  const mods = Object.fromEntries(
    Object.entries<any>(s.abilities ?? {}).map(([k, v]) => [k, Number(v?.mod) || 0]),
  );
  const dc = dealingDc(req.skill, s.attributes?.prof, mods);
  const tier: Tier = tierOf(Number(req.natural), Number(req.total), dc);
  const fee = req.dealing === "insight" ? 0 : wageSp(crOf(npc.actor)) * 10;
  const api = game.modules.get("noodlr")?.api;
  const settled = await api?.verbs?.run?.(
    "npc_dealing",
    { npc: npc.uuid, pc: pc.uuid, dealing: req.dealing, tier, fee, user: user.id },
    { source: MODULE_ID, scene: npc.parent },
  );
  if (!settled?.ok) return refuse(`could not settle: ${settled?.summary ?? "no result"}`);
  log(
    `dealing: ${pc.name} → ${npc.name}: ${req.dealing} (${SKILL_LABEL[req.skill]}) ${req.total} vs DC ${dc} → ${tier}`,
  );
  await respond(req, npc, pc, user, tier);
}

async function respond(
  req: DealingRequest,
  npc: any,
  pc: any,
  user: any,
  tier: Tier,
): Promise<void> {
  const does = performs(tier);
  const sketch = npcSketch(npc);
  const voice = "Reply in the creature's own voice, briefly (one to three sentences), PG-13.";
  if (req.dealing === "insight") {
    const how =
      tier === "critical-failure"
        ? "Mislead them: describe a moral character the creature does NOT have, convincingly."
        : tier === "failure"
          ? "Be vague: a hint, nothing they can rely on."
          : "Be truthful: what the creature is really like, morally, from its sheet.";
    const text = await ask(
      undefined,
      `You are ${assistant()}, the table's narrator. A player character studies a creature to judge its moral character. ${how} Two sentences at most, addressed to the player about their character; never quote numbers.`,
      `${pc.name} studies ${sketch}.`,
      300,
    );
    const gms = (game.users ?? []).filter((u: any) => u.isGM).map((u: any) => u.id);
    if (text)
      await ChatMessage.create({
        content: `<p>${esc(text)}</p>`,
        speaker: { alias: assistant() },
        whisper: [...new Set([user.id, ...gms])],
        flags: { noodlr: { dealing: true } },
      });
    return;
  }
  if (!does) {
    const line = await ask(
      npcModel(),
      `You play a creature turning down what it was asked. ${voice} Give a brief, believable excuse, or a lie.${tier === "critical-failure" ? " It keeps the money it was paid anyway." : " It hands the money back."}`,
      `${sketch}. ${pc.name} asked: "${req.request}"`,
    );
    await npcSays(npc, line, req.dealing === "parley" ? user.id : undefined);
    return;
  }
  if (req.dealing === "parley") {
    const lore = await game.modules
      .get("noodlr")
      ?.api?.memory?.recall?.(`${npc.name}: ${req.request}`, {
        silos: [
          "gm_lore",
          "gm_npc_state",
          "gm_locations",
          "gm_quests",
          "gm_factions",
          "player_lore",
          "player_history",
        ],
        limit: 6,
      });
    const trickster = /\b(chaotic|evil)\b/i.test(
      String(npc.actor.system?.details?.alignment ?? ""),
    );
    const line = await ask(
      npcModel(),
      `You play a creature sharing what it knows, as a rumour or an answer. ${voice} Use only what fits the notes below and the creature; if it knows nothing useful, say so in character.${trickster ? " This creature may mislead them for its own amusement: a believable falsehood mixed with truth is in character." : ""}\nNotes:\n${(lore ?? []).map((t: string) => `- ${t.slice(0, 300)}`).join("\n") || "- (none)"}`,
      `${sketch}. ${pc.name} paid and asks: "${req.request}"`,
      500,
    );
    await npcSays(npc, line, user.id);
    return;
  }
  if (req.dealing === "recruit") {
    const line = await ask(
      npcModel(),
      `You play a creature agreeing to be hired for a day. ${voice}`,
      `${sketch}. ${pc.name} asked: "${req.request}"`,
    );
    await npcSays(npc, line);
    return;
  }
  // Bribe: it answers, and may do one thing from a small set.
  const reply = await ask(
    npcModel(),
    `You play a creature that has taken a bribe. ${voice} Then choose at most one thing it does now: "none", "leave_scene" (it walks off and is gone), "move_to" (to a named place listed), "open_door" or "close_door" (the door nearest it). Reply with JSON: {"say": "...", "do": "none|leave_scene|move_to|open_door|close_door", "place": "<a listed place, for move_to>"}`,
    `${sketch}. Places here: ${
      [...(npc.parent?.regions ?? [])]
        .map((r: any) => r.name)
        .filter(Boolean)
        .join(", ") || "(none named)"
    }. ${pc.name} paid and asks: "${req.request}"`,
    500,
  );
  let plan: { say?: string; do?: string; place?: string };
  try {
    plan = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1));
  } catch {
    plan = { say: reply.split("\n")[0], do: "none" };
  }
  await npcSays(npc, String(plan.say ?? "").slice(0, 400));
  const api = game.modules.get("noodlr")?.api;
  const run = (verb: string, args: Record<string, unknown>) =>
    api?.verbs?.run?.(verb, args, { source: MODULE_ID, scene: npc.parent });
  if (plan.do === "leave_scene") await run("remove_token", { token: npc.id });
  else if (plan.do === "move_to" && plan.place)
    await run("move_token", { token: npc.id, to: plan.place });
  else if (plan.do === "open_door" || plan.do === "close_door")
    await run("toggle_door", { door: npc.id, state: plan.do === "open_door" ? "open" : "closed" });
}

/** Listen on this module's socket (all clients; only the primary GM answers dealings). */
export function watchDealings(): void {
  game.socket?.on(SOCKET, (msg: any) => {
    if (msg?.type === "dealing" && game.users?.activeGM?.isSelf)
      void handleDealing(msg as DealingRequest);
  });
  watchTokenHud();
}
