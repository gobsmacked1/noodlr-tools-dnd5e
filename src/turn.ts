// One NPC turn: observe (snapshot.ts), choose (a model call, validated; a careful fallback when it
// cannot answer), act (movement through the token's own walk, actions through Midi QoL). Midi and
// dnd5e roll and resolve everything; this module only picks what to try.

import { MODULE_ID, log, warn } from "./constants";
import { loreFor, loreParagraph, loreWithin } from "./lore";
import { describeMenu, fallbackChoice, validateChoice, type Choice, type Use } from "./menu";
import { NPC_SYSTEM, npcTurnPrompt, parseReply } from "./prompt";
import { npcModel, npcTurnsOn } from "./settings";
import { snapshot, type Snapshot } from "./snapshot";

/** Per-use Midi options so an NPC's attack runs to the end with nobody at the keyboard. */
const HANDS_FREE = {
  autoRollAttack: true,
  autoFastAttack: true,
  autoRollDamage: "onHit",
  fastForwardDamage: true,
  targetConfirmation: "none",
};

const midiReady = (): boolean =>
  Boolean(game.modules.get("midi-qol")?.active && (globalThis as any).MidiQOL?.completeActivityUse);

const DODGE_FLAG = "dodgingSince";

export async function takeTurn(
  combat: any,
  combatant: any,
  ctx: { signal: AbortSignal },
): Promise<boolean> {
  if (!npcTurnsOn() || !midiReady()) return false;
  const api = game.modules.get("noodlr")?.api;
  const perceives = (a: any, b: any) => Boolean(api?.perception?.detects?.(a, b));
  await endOwnDodge(combatant.actor);
  const snap = snapshot(combatant, perceives);
  if (!snap) return false;

  const started = Date.now();
  const scope = `combat:${combat?.id}`;
  // The first NPC turn fetches every NPC's notes at once; later turns find theirs ready.
  for (const c of combat?.combatants ?? [])
    if (c.token && !c.actor?.hasPlayerOwner) void loreFor(c.token, scope);
  const lore = loreParagraph(await loreWithin(combatant.token, scope));
  let choice: Choice;
  let source = "model";
  try {
    choice = await decide(snap, lore, api, ctx.signal);
  } catch (err) {
    if (ctx.signal.aborted) return false;
    warn(
      `${snap.npc.name}: no usable choice from the model (${(err as Error).message}); taking the careful default`,
    );
    choice = fallbackChoice(snap.npc);
    source = "fallback";
  }
  if (ctx.signal.aborted) return false;
  const decided = Date.now();
  log(
    `${snap.npc.name} (${snap.npc.role}, ${source} in ${decided - started} ms): ${summarize(choice)}${choice.reason ? ` — ${choice.reason}` : ""}`,
  );
  await carryOut(choice, snap, ctx.signal);
  log(
    `${snap.npc.name}: turn played in ${Date.now() - decided} ms${ctx.signal.aborted ? " (cut short)" : ""}`,
  );
  return true;
}

/** The longest the model may take to choose, retry included; the rest of the turn is for acting. */
const DECISION_MS = 12_000;
/** A retry is only worth starting with at least this much of the decision budget left. */
const RETRY_MIN_MS = 5_000;

async function decide(
  snap: Snapshot,
  lore: string,
  api: any,
  signal: AbortSignal,
): Promise<Choice> {
  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: NPC_SYSTEM },
    { role: "user", content: npcTurnPrompt(describeMenu(snap.npc), snap.tactics, lore) },
  ];
  const until = Date.now() + DECISION_MS;
  let problem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    if (problem) {
      if (until - Date.now() < RETRY_MIN_MS) break;
      messages.push({
        role: "user",
        content: `That choice cannot be carried out (${problem}). Choose again, one JSON object.`,
      });
    }
    const text: string = await api.llm.complete({
      model: npcModel(),
      messages,
      maxTokens: 500,
      temperature: 0.7,
      // Low reasoning keeps a choice to a couple of seconds; the default can take most of a turn.
      reasoning: { effort: "low" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, until - Date.now()))]),
    });
    messages.push({ role: "assistant", content: text });
    try {
      return validateChoice(parseReply(text), snap.npc);
    } catch (err) {
      problem = (err as Error).message;
    }
  }
  throw new Error(problem);
}

function summarize(c: Choice): string {
  const use = (u: Use) =>
    u.attacks
      ? `multiattack (${u.attacks.map((a) => `${a.use}${a.targets?.length ? `→${a.targets.join(", ")}` : ""}`).join("; ")})`
      : `${u.use}${u.targets?.length ? `→${u.targets.join(", ")}` : ""}`;
  const move = c.move
    ? `${c.move.when === "after" ? "then " : ""}move ${c.move.toward ? `toward ${c.move.toward}` : `away from ${c.move.awayFrom}`}; `
    : "";
  return `${move}${use(c.action)}${c.bonus ? `; bonus ${use(c.bonus)}` : ""}`;
}

async function carryOut(c: Choice, snap: Snapshot, signal: AbortSignal): Promise<void> {
  const speed = snap.npc.speedFt * (c.action.use === "dash" ? 2 : 1);
  const reachFor = (u: Use) =>
    snap.npc.activities.find((a) => a.key === (u.attacks?.[0]?.use ?? u.use))?.rangeFt ?? 5;
  const step = async (what: string, fn: () => Promise<unknown>) => {
    if (signal.aborted) return;
    try {
      await fn();
    } catch (err) {
      warn(`${snap.npc.name}: ${what} failed:`, err);
    }
  };
  if (c.say) await step("speaking", () => say(snap, c.say));
  if (c.move?.when === "before")
    await step("moving", () => move(snap, c.move!, speed, reachFor(c.action)));
  await step("its action", () => act(c.action, snap));
  if (c.bonus) await step("its bonus action", () => act(c.bonus!, snap));
  if (c.move?.when === "after")
    await step("moving", () => move(snap, c.move!, speed, reachFor(c.action)));
}

async function act(u: Use, snap: Snapshot): Promise<void> {
  const actor = snap.token.actor;
  if (u.use === "none" || u.use === "dash") return;
  if (u.use === "dodge") {
    await actor.toggleStatusEffect("dodging", { active: true });
    await actor.setFlag(MODULE_ID, DODGE_FLAG, true);
    return;
  }
  if (u.use === "hide") {
    await actor.rollSkill({ skill: "ste" }, { configure: false });
    return;
  }
  if (u.use === "multiattack") {
    for (const a of u.attacks ?? []) await act(a, snap);
    return;
  }
  const activity = snap.activities.get(u.use);
  if (!activity) return;
  const targetUuids = (u.targets ?? []).map((n) => snap.creatures.get(n)?.uuid).filter(Boolean);
  // Midi can refuse a use without ever finishing its workflow (a rule it enforces, a dialog
  // nobody answers): never let one use hold the turn.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), USE_LIMIT_MS)));
  const done = await Promise.race([
    (globalThis as any).MidiQOL.completeActivityUse(
      activity,
      { midiOptions: { targetUuids, ignoreUserTargets: true, workflowOptions: { ...HANDS_FREE } } },
      { configure: false },
      {},
    ),
    late,
  ]).finally(() => clearTimeout(timer));
  if (done === "late") {
    warn(
      `${snap.npc.name}: ${activity.item?.name ?? u.use} did not finish in ${USE_LIMIT_MS / 1000} s; moving on`,
    );
  } else if (!done) {
    // Midi ends a use it will not allow (total cover, an unseen target, out of range) with no
    // workflow and only a notification on the bot's screen.
    warn(
      `${snap.npc.name}: Midi QoL refused ${activity.item?.name ?? u.use} (no workflow started)`,
    );
  }
}

/**
 * The longest one Midi use may take before the turn carries on without it: room for its reaction
 * prompts (6 s each on this world), within noodlr's 120 s turn.
 */
const USE_LIMIT_MS = 40_000;

/** Walk toward a creature until in reach (or as far as speed allows), or straight away from it. */
async function move(
  snap: Snapshot,
  m: NonNullable<Choice["move"]>,
  speedFt: number,
  reachFt: number,
): Promise<void> {
  const doc = snap.token;
  const other = snap.creatures.get(m.toward ?? m.awayFrom ?? "");
  const scene = doc.parent;
  if (!other?.object || !doc.object) return;
  const g = Number(scene.grid?.size) || 100;
  const gridFt = Number(scene.grid?.distance) || 5;
  const from = doc.object.center;
  const to = other.object.center;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy) || 1;
  const speedPx = (speedFt / gridFt) * g;
  let travel: number;
  if (m.toward) {
    const sizes = ((Math.max(doc.width, doc.height) + Math.max(other.width, other.height)) / 2) * g;
    const stopAt = Math.max(sizes, (reachFt / gridFt) * g + sizes - g);
    travel = Math.min(Math.max(0, dist - stopAt), speedPx);
  } else travel = -speedPx;
  if (Math.abs(travel) < g / 2) return;
  const w = doc.width * g;
  const h = doc.height * g;
  const dest = doc.getSnappedPosition({
    x: from.x + (dx / dist) * travel - w / 2,
    y: from.y + (dy / dist) * travel - h / 2,
  });
  await Promise.race([
    doc.move({ x: dest.x, y: dest.y }),
    new Promise((r) => setTimeout(r, 10_000)),
  ]);
}

async function say(snap: Snapshot, text: string): Promise<void> {
  await ChatMessage.create({
    content: `<p>${foundry.utils.escapeHTML(text)}</p>`,
    speaker: ChatMessage.getSpeaker({ token: snap.token }),
    style: CONST.CHAT_MESSAGE_STYLES.IC,
  });
}

/** Dodge lasts until the start of the creature's next turn: lift the one this module set. */
async function endOwnDodge(actor: any): Promise<void> {
  if (!actor?.getFlag(MODULE_ID, DODGE_FLAG)) return;
  try {
    await actor.toggleStatusEffect("dodging", { active: false });
    await actor.unsetFlag(MODULE_ID, DODGE_FLAG);
  } catch (err) {
    warn("could not end the Dodge:", err);
  }
}
