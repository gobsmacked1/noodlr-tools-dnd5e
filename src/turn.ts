// One NPC turn: observe (snapshot.ts), choose (a model call, validated; a careful fallback when it
// cannot answer), carry out (act.ts). Midi and dnd5e roll and resolve everything; this module only picks
// what to try. The playtest's emulated characters take theirs the same way (readTurn, playTurn).

import { callerName } from "./summons";
import { carryOut, endOwnDodge, foesOf, takeDodge } from "./act";
import { partyStoodDown } from "./aggression";
import { maybeBanter } from "./banter";
import { obeyCommand, takeCommand } from "./commanded";
import { MODULE_ID, log, warn } from "./constants";
import { advise, inRole } from "./doctrine";
import { gapFt } from "./help";
import { knowledgeFor, knowledgeParagraph, knowledgeWithin } from "./knowledge";
import { loreFor, loreParagraph, loreWithin } from "./lore";
import {
  describeMenu,
  fallbackChoice,
  validateChoice,
  withoutBonus,
  type Choice,
  type Use,
} from "./menu";
import { runOutcome } from "./outcomes";
import { canGetAway, canReachAny, runForEdge, walkAway } from "./party/battle";
import { NPC_SYSTEM, npcTurnPrompt, parseReply } from "./prompt";
import { wallBetween } from "./reach";
import { obedience, underCommand } from "./leader";
import { noteTurn, tellNews } from "./rolecard";
import { POLLYS_MODEL, moraleOn, npcModel, npcTurnsOn } from "./settings";
import { natureOf, snapshot, type Snapshot } from "./snapshot";
import { HELD, speedOf, tierInfo } from "./tiers";

/** Conditions under which a creature can take no actions at all. */
const INCAPACITATED = ["incapacitated", "paralyzed", "stunned", "unconscious", "petrified"];

/** What a creature carries and knows, by name: its rules lookups start from these. */
function sheetNames(actor: any): string[] {
  return [...(actor?.items ?? [])]
    .filter((i: any) => ["weapon", "spell", "feat", "consumable"].includes(i.type))
    .map((i: any) => String(i.name));
}

const midiReady = (): boolean =>
  Boolean(game.modules.get("midi-qol")?.active && (globalThis as any).MidiQOL?.completeActivityUse);

export async function takeTurn(
  combat: any,
  combatant: any,
  ctx: { signal: AbortSignal },
): Promise<boolean> {
  if (!npcTurnsOn() || !midiReady()) return false;
  const api = game.modules.get("noodlr")?.api;
  const perceives = (a: any, b: any) => Boolean(api?.perception?.detects?.(a, b));
  const flags = combatant.token?.flags?.[MODULE_ID] ?? {};
  // Out of the fight: it surrendered or spared its foes, or it is running for the edge.
  if (flags.surrendered || flags.merciful) {
    log(`${combatant.name}: stands down`);
    return true;
  }
  if (flags.fleeing) {
    if (await fleeTurn(combatant.token, ctx.signal)) return true;
    log(`${combatant.name}: has no way out and stops running`);
    await combatant.token.unsetFlag(MODULE_ID, "fleeing");
  }
  // Paralyzed, stunned and the like: the system says it can take no actions. Dead or at 0 hit points
  // too (the model was asked each round and answered "I am dead and cannot act").
  const hp = combatant.actor?.system?.attributes?.hp;
  const down =
    combatant.isDefeated ||
    combatant.actor?.statuses?.has?.("dead") ||
    (Number(hp?.max) > 0 && Number(hp?.value) <= 0);
  if (down || INCAPACITATED.some((s) => combatant.actor?.statuses?.has?.(s))) {
    log(`${combatant.name}: cannot act this turn${down ? " (down)" : ""}`);
    return true;
  }
  await endOwnDodge(combatant.actor);
  const word = takeCommand(combatant.actor);
  if (word) {
    await obeyCommand(combat, combatant.token, word).catch((err) =>
      warn(`${combatant.name}: could not do as commanded:`, err),
    );
    return true;
  }
  if (Number(combatant.token?.disposition) === 0) {
    await standAside(combat, combatant.token);
    return true;
  }
  // Fleeing, yielding and mercy are between the party and its enemies: a friend that "spared" the
  // party would take its gear.
  const yields =
    moraleOn() && Boolean(api?.verbs?.run) && Number(combatant.token?.disposition) === -1;
  const snap = snapshot(combatant, perceives, {
    partyStoodDown: partyStoodDown(combat) && facesParty(combat, combatant.token, perceives),
    yields,
  });
  if (!snap) return false;
  // Shut off from the fight (in a closed room, say) with nobody in view: nothing to decide, and no
  // model call spent on it every round.
  if (!snap.npc.creatures.some((c) => c.side === "enemy")) {
    const others = foesOf(combatant.token);
    if (others.length && !canReachAny(combatant.token, others)) {
      log(`${snap.npc.name}: shut off from the fight; waits`);
      return true;
    }
  }
  const led = await underCommand(combat, combatant, snap);
  if (led.news) tellNews(led.news);
  if (ctx.signal.aborted) return false;
  if (led.shaken && yields && snap.npc.morale) snap.npc.morale.flee = true;
  // Running is a choice only for a creature that can get off the map.
  if (snap.npc.morale?.flee && !canGetAway(combatant.token)) snap.npc.morale.flee = false;

  const started = Date.now();
  const scope = `combat:${combat?.id}`;
  // The first NPC turn fetches every NPC's notes and rules knowledge at once; later turns find
  // theirs ready.
  const foes = (combat?.combatants ?? [])
    .filter((c: any) => c.actor?.hasPlayerOwner && c.token)
    .map((c: any) => c.token);
  const learn = (c: any) =>
    knowledgeFor(
      c.token,
      scope,
      sheetNames(c.actor),
      foes,
      tierInfo(natureOf(c.actor).tier).insightPcs,
    );
  for (const c of combat?.combatants ?? []) {
    if (!c.token || c.actor?.hasPlayerOwner) continue;
    void loreFor(c.token, scope);
    void learn(c);
  }
  const [notes, known] = await Promise.all([
    loreWithin(combatant.token, scope),
    knowledgeWithin(
      combatant.token,
      scope,
      sheetNames(combatant.actor),
      foes,
      snap.tier.insightPcs,
    ),
  ]);
  const rage = flags.enragedBy ? combatant.token.parent?.tokens?.get(flags.enragedBy)?.name : null;
  const context = {
    lore: loreParagraph(notes),
    mind:
      `How you think (${snap.tier.label} mind): ${snap.tier.mind}` +
      (rage ? `\nYou are enraged at ${rage}: go for ${rage} above all else.` : "") +
      (flags.hireling
        ? `\nYou are ${game.actors?.get(flags.hireling.employerActor)?.name ?? "your employer"}'s hireling: fight for the party and protect your employer.`
        : "") +
      (callerName(combatant.token)
        ? `\nYou were called by ${callerName(combatant.token)} and fight at their side: protect them, and go for the foe they are fighting.`
        : "") +
      (combatant.actor?.effects?.some?.((e: any) => e.getFlag?.(MODULE_ID, "rage"))
        ? "\nYou are in a rage: you hit harder in melee and shrug off blows."
        : ""),
    knowledge: knowledgeParagraph(known),
    orders: led.text,
  };
  // Banter at the start of its turn (its own chance, from its stat block), alongside the decision.
  // One who has just shouted orders has said enough.
  if (!led.spoke)
    void maybeBanter(
      combatant.token,
      [...snap.creatures.values()].filter((t: any) => t?.actor?.hasPlayerOwner),
      "turn",
    ).catch(() => undefined);
  let choice: Choice;
  let source: string;
  try {
    ({ choice, source } = await decide(snap, context, api, ctx.signal, led.leads));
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
  const open = Object.entries(snap.npc.morale ?? {})
    .filter(([, v]) => v)
    .map(([k]) => k)
    .concat(snap.npc.canHelp ? ["help"] : []);
  const fits = inRole(snap.role, snap.npc, choice);
  log(
    `${snap.npc.name} (${snap.npc.role}, tier ${snap.tier.tier}, ${source} in ${decided - started} ms${open.length ? `; open: ${open.join(", ")}` : ""}): ${summarize(choice)}${choice.reason ? ` — ${choice.reason}` : ""}${fits === null ? "" : fits ? " [in role]" : " [out of role]"}${obedience(combat, combatant.token, snap, choice)}`,
  );
  noteTurn(combatant.token, snap, choice, inWords(choice, snap));
  // A way out of the fight replaces the whole turn: ledgered through noodlr, then (fleeing) a run.
  const yieldTo = async (verb: "npc_surrender" | "npc_mercy") => {
    await runOutcome(verb, snap.token).catch((err) => warn(`${snap.npc.name}: ${verb}:`, err));
  };
  if (choice.action.use === "flee") {
    if (await runOutcome("npc_flee_start", snap.token)) await fleeTurn(snap.token, ctx.signal);
  } else if (choice.action.use === "surrender") await yieldTo("npc_surrender");
  else if (choice.action.use === "mercy") await yieldTo("npc_mercy");
  else await carryOut(choice, snap, ctx.signal);
  log(
    `${snap.npc.name}: turn played in ${Date.now() - decided} ms${ctx.signal.aborted ? " (cut short)" : ""}`,
  );
  return true;
}

/**
 * Whether it stands face to face with every character still standing. A party out of sight has not
 * stood down: goblins "spared" and robbed people in the next room (2026-12-23).
 */
function facesParty(combat: any, doc: any, perceives: (a: any, b: any) => boolean): boolean {
  return [...(combat?.combatants ?? [])]
    .filter((c: any) => c.actor?.hasPlayerOwner && c.token)
    .filter((c: any) => Number(c.actor.system?.attributes?.hp?.value) > 0)
    .every((c: any) => !wallBetween(doc, c.token) && perceives(doc, c.token));
}

/** How close a neutral bystander lets the fighting come before it backs off. */
const ASIDE_FT = 20;

/**
 * A neutral creature caught in a fight's area has a turn but no side: it backs away from whoever is
 * near, or guards itself when someone stands right next to it: turning its back there got the Guard
 * bitten (2026-12-23). No model call: there is nothing for it to decide.
 */
async function standAside(combat: any, doc: any): Promise<void> {
  const near = [...(combat.combatants ?? [])]
    .map((c: any) => c.token)
    .filter((t: any) => t?.actor && t.id !== doc.id && Number(t.disposition) !== 0)
    .sort((a: any, b: any) => gapFt(doc, a) - gapFt(doc, b))[0];
  const stuck = HELD.some((s) => doc.actor?.statuses?.has?.(s));
  const gap = near ? gapFt(doc, near) : Infinity;
  if (gap <= 5) await takeDodge(doc.actor);
  else if (near && !stuck && gap <= ASIDE_FT) await walkAway(doc, near, speedOf(doc.actor));
  log(`${doc.name}: keeps out of the fight`);
}

/** The longest the model may take to choose, retry included; the rest of the turn is for acting. */
const DECISION_MS = 20_000;
/** The longest one answer may take, so that a reply that hangs still leaves time to ask again. */
const ANSWER_MS = 12_000;
/** A retry is only worth starting with at least this much of the decision budget left. */
const RETRY_MIN_MS = 4_000;

async function decide(
  snap: Snapshot,
  context: { lore: string; mind: string; knowledge: string; orders: string },
  api: any,
  signal: AbortSignal,
  leads: boolean,
): Promise<{ choice: Choice; source: string }> {
  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: NPC_SYSTEM },
    {
      role: "user",
      content: npcTurnPrompt(describeMenu(snap.npc), snap.tactics, context.lore, {
        mind: context.mind,
        knowledge: context.knowledge,
        orders: context.orders,
      }),
    },
  ];
  const until = Date.now() + DECISION_MS;
  let problem = "";
  // An empty reply has spent its tokens on thinking: the second time it answers without.
  let think = true;
  // A refused turn that is sound without its bonus action: played if the second answer is no better.
  let spare: Choice | null = null;
  // As often as there is time for: an empty reply and a slip cost the Goblin Boss his turn, 10 s in.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (problem) {
      if (until - Date.now() < RETRY_MIN_MS) break;
      messages.push({
        role: "user",
        content: `That choice cannot be carried out (${problem}). Choose again, one JSON object.`,
      });
    }
    let text: string;
    try {
      text = await api.llm.complete({
        // A leader thinks with Polly's model; asked again, with the fast one: its turn does not wait.
        model: leads && !attempt ? POLLYS_MODEL : npcModel(),
        messages,
        // Reasoning counts against this on some providers: 500 cut 6 of 33 replies short once the
        // prompt carried the tier, rules and foes.
        maxTokens: 1500,
        temperature: 0.7,
        // Low reasoning keeps a choice to a couple of seconds; the default can take most of a turn.
        reasoning: think ? { effort: "low" } : { enabled: false },
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(Math.max(1, Math.min(ANSWER_MS, until - Date.now()))),
        ]),
      });
    } catch (err) {
      if (signal.aborted) throw err;
      problem = `no answer: ${(err as Error).message}`;
      think = false;
      log(`${snap.npc.name}: ${problem}`);
      continue;
    }
    if (!text.trim()) think = false;
    if (text.trim()) messages.push({ role: "assistant", content: text });
    let raw: any = null;
    try {
      raw = parseReply(text);
      const choice = validateChoice(raw, snap.npc);
      return { choice, source: leads && !attempt ? "Polly's model" : "model" };
    } catch (err) {
      problem = (err as Error).message;
      spare = withoutBonus(raw, snap.npc) ?? spare;
      // What it said, when it was no answer at all: an empty or cut-off reply looks alike from outside.
      const tail = /JSON/.test(problem)
        ? ` (${text.length} characters, ends "${text.slice(-60).replace(/\s+/g, " ")}")`
        : "";
      log(`${snap.npc.name}: asked again: ${problem}${tail}`);
    }
  }
  if (spare) {
    log(`${snap.npc.name}: keeps its action without the bonus action (${problem})`);
    return { choice: spare, source: "model" };
  }
  throw new Error(problem);
}

/** A choice by its option keys, for the log. */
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

/** A choice in words a person reads: "Scimitar ×2 on PT Fighter; then hide". */
export function inWords(c: Choice, snap: Snapshot): string {
  const label = (key: string) =>
    snap.npc.activities.find((a) => a.key === key)?.label.replace(/ \[[^\]]*\]$/, "") ?? key;
  const use = (u: Use): string => {
    const list = u.attacks ?? [u];
    const groups = new Map<string, number>();
    for (const x of list) {
      const what = `${u.ready ? `readies ${label(u.ready)}` : label(x.use)}${x.targets?.length ? ` on ${x.targets.join(", ")}` : ""}`;
      groups.set(what, (groups.get(what) ?? 0) + 1);
    }
    return [...groups].map(([w, n]) => (n > 1 ? w.replace(/( on |$)/, ` ×${n}$1`) : w)).join(", ");
  };
  const move = c.move
    ? c.move.toward
      ? `towards ${c.move.toward}`
      : `away from ${c.move.awayFrom}`
    : "";
  return [
    c.move?.when === "before" ? `moves ${move}` : "",
    use(c.action),
    c.bonus ? `then ${use(c.bonus)}` : "",
    c.move?.when === "after" ? `then moves ${move}` : "",
  ]
    .filter(Boolean)
    .join("; ");
}

/**
 * A fleeing creature's turn: a dash along the way to the nearest edge of the map (no attack); there, it
 * escapes (npc_flee_escape). A creature that is held stays where it is. False when it has no way out
 * any more: it is cornered, and has to choose something else.
 */
async function fleeTurn(doc: any, signal: AbortSignal): Promise<boolean> {
  const actor = doc.actor;
  if (HELD.some((s) => actor?.statuses?.has?.(s))) {
    log(`${doc.name}: tries to flee but cannot move`);
    return true;
  }
  if (signal.aborted) return true;
  const speedFt = speedOf(actor) * 2;
  const left = await runForEdge(doc, speedFt);
  if (left === null) return false;
  if (left === 0) await runOutcome("npc_flee_escape", doc);
  else log(`${doc.name}: runs for the edge (${left} ft to go)`);
  return true;
}

// --- a character's turn, for the playtest's emulated players (on the owner's client) ---------------

const reading = new Map<string, Snapshot>();
/** By token: a refused reply of this turn that is sound without its bonus action. */
const spares = new Map<string, Choice>();

export interface TurnView {
  name: string;
  role: string;
  hp: string;
  down: boolean;
  menu: string;
  advice: string[];
  npc: Snapshot["npc"];
}

/** What a character can do now, in the words its player would know. Null: not its turn, or no token. */
export async function readTurn(
  tokenId: string,
  nameOf?: (token: any) => string,
): Promise<TurnView | null> {
  const combat = game.combats?.find(
    (c: any) => c.started && c.combatants.some((x: any) => x.tokenId === tokenId),
  );
  const combatant = combat?.combatant;
  if (combatant?.tokenId !== tokenId || !combatant.isOwner || !midiReady()) return null;
  await endOwnDodge(combatant.actor);
  // A player sees what the canvas shows them, and knows where the rest of the party is.
  const perceives = (_: any, t: any) =>
    Boolean(t.object?.visible) ||
    Boolean(t.actor?.hasPlayerOwner && combat.combatants.some((x: any) => x.tokenId === t.id));
  const snap = snapshot(combatant, perceives, { yields: false, nameOf });
  if (!snap) return null;
  // Help is a player's own request to the game master (help.ts), not part of this menu.
  snap.npc.canHelp = false;
  reading.set(tokenId, snap);
  spares.delete(tokenId);
  const hp = combatant.actor.system?.attributes?.hp ?? {};
  return {
    name: combatant.token.name,
    role: snap.npc.role,
    hp: `${hp.value}/${hp.max}`,
    down: Number(hp.value) <= 0,
    menu: describeMenu(snap.npc),
    advice: advise(snap.role, snap.support, snap.npc),
    npc: snap.npc,
  };
}

/**
 * Play what was chosen from the last `readTurn`: a model's reply in the menu's own form, or null for the
 * careful default (or, `kept`, an earlier reply without the bonus action that spoiled it). An unusable
 * reply is an `error` the model can be told; nothing has happened then.
 */
export async function playTurn(
  tokenId: string,
  reply: string | null,
): Promise<
  { error: string } | { did: string; keys: string; inRole: boolean | null; kept: boolean }
> {
  const snap = reading.get(tokenId);
  if (!snap) return { error: "read the turn first" };
  const spare = reply === null ? spares.get(tokenId) : undefined;
  let choice: Choice;
  let raw: any = null;
  try {
    if (reply === null) choice = spare ?? fallbackChoice(snap.npc);
    else {
      raw = parseReply(reply);
      choice = validateChoice(raw, snap.npc);
    }
  } catch (err) {
    const sound = withoutBonus(raw, snap.npc);
    if (sound) spares.set(tokenId, sound);
    return { error: (err as Error).message };
  }
  reading.delete(tokenId);
  spares.delete(tokenId);
  await carryOut(choice, snap, AbortSignal.timeout(100_000));
  return {
    did: inWords(choice, snap),
    keys: summarize(choice),
    inRole: inRole(snap.role, snap.npc, choice),
    kept: Boolean(spare),
  };
}
