// One NPC turn: observe (snapshot.ts), choose (a model call, validated; a careful fallback when it
// cannot answer), act (movement through the token's own walk, actions through Midi QoL). Midi and
// dnd5e roll and resolve everything; this module only picks what to try.

import { partyStoodDown } from "./aggression";
import { maybeBanter } from "./banter";
import { helpAgainst } from "./effects";
import { gapFt } from "./help";
import { MODULE_ID, log, warn } from "./constants";
import { knowledgeFor, knowledgeParagraph, knowledgeWithin } from "./knowledge";
import { loreFor, loreParagraph, loreWithin } from "./lore";
import { describeMenu, fallbackChoice, validateChoice, type Choice, type Use } from "./menu";
import { runOutcome } from "./outcomes";
import { NPC_SYSTEM, npcTurnPrompt, parseReply } from "./prompt";
import { canGetAway, canReachAny, runForEdge, walkAway, walkToStrike } from "./party/battle";
import { nearestFree, stands, wallBetween } from "./reach";
import { moraleOn, npcModel, npcTurnsOn } from "./settings";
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
      (combatant.actor?.effects?.some?.((e: any) => e.getFlag?.(MODULE_ID, "rage"))
        ? "\nYou are in a rage: you hit harder in melee and shrug off blows."
        : ""),
    knowledge: knowledgeParagraph(known),
  };
  // Banter at the start of its turn (its own chance, from its stat block), alongside the decision.
  void maybeBanter(
    combatant.token,
    [...snap.creatures.values()].filter((t: any) => t?.actor?.hasPlayerOwner),
    "turn",
  ).catch(() => undefined);
  let choice: Choice;
  let source = "model";
  try {
    choice = await decide(snap, context, api, ctx.signal);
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
  log(
    `${snap.npc.name} (${snap.npc.role}, tier ${snap.tier.tier}, ${source} in ${decided - started} ms${open.length ? `; open: ${open.join(", ")}` : ""}): ${summarize(choice)}${choice.reason ? ` — ${choice.reason}` : ""}`,
  );
  await carryOut(choice, snap, ctx.signal);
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

/** The standing creatures of the other side in the fight, seen or not, nearest first. */
function foesOf(doc: any): any[] {
  const combat = game.combats?.find((c: any) =>
    c.combatants.some((x: any) => x.tokenId === doc.id),
  );
  const standing = (t: any) => Number(t.actor.system?.attributes?.hp?.value) > 0;
  return [...(combat?.combatants ?? [])]
    .map((c: any) => c.token)
    .filter((t: any) => t?.actor && Number(t.disposition) * Number(doc.disposition) < 0)
    .filter(standing)
    .sort((a: any, b: any) => gapFt(doc, a) - gapFt(doc, b));
}

async function takeDodge(actor: any): Promise<void> {
  await actor.toggleStatusEffect("dodging", { active: true });
  await actor.setFlag(MODULE_ID, DODGE_FLAG, true);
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
const DECISION_MS = 12_000;
/** A retry is only worth starting with at least this much of the decision budget left. */
const RETRY_MIN_MS = 5_000;

async function decide(
  snap: Snapshot,
  context: { lore: string; mind: string; knowledge: string },
  api: any,
  signal: AbortSignal,
): Promise<Choice> {
  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: NPC_SYSTEM },
    {
      role: "user",
      content: npcTurnPrompt(describeMenu(snap.npc), snap.tactics, context.lore, {
        mind: context.mind,
        knowledge: context.knowledge,
      }),
    },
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
      // Reasoning counts against this on some providers: 500 cut 6 of 33 replies short once the
      // prompt carried the tier, rules and foes.
      maxTokens: 900,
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
  // A way out of the fight replaces the whole turn: ledgered through noodlr, then (fleeing) a run.
  if (c.action.use === "flee") {
    await step("fleeing", async () => {
      if (await runOutcome("npc_flee_start", snap.token)) await fleeTurn(snap.token, signal);
    });
    return;
  }
  if (c.action.use === "surrender" || c.action.use === "mercy") {
    await step(c.action.use, () =>
      runOutcome(c.action.use === "surrender" ? "npc_surrender" : "npc_mercy", snap.token),
    );
    return;
  }
  const meleeFor = (u: Use) =>
    snap.npc.activities.find((a) => a.key === (u.attacks?.[0]?.use ?? u.use))?.melee ?? true;
  // One turn's movement, spent before and after the action.
  let left = speed;
  const go = async (m: NonNullable<Choice["move"]>) => {
    // Backing off before an attack: not out of its own range (the Hexer did, and held its attack).
    const target = m.awayFrom && m.when === "before" && mark ? snap.creatures.get(mark) : null;
    const reach = { rangeFt: reachFor(c.action), melee: meleeFor(c.action) };
    const keep = target ? { target, ...reach } : undefined;
    left -= await move(snap, m, left, reach.rangeFt, reach.melee, keep);
  };
  // It chose a target it has to walk to: walk there first, whether or not it said so.
  const mark = c.action.attacks?.[0]?.targets?.[0] ?? c.action.targets?.[0];
  const key = c.action.attacks?.[0]?.use ?? c.action.use;
  const toWalk = snap.npc.creatures.find((x) => x.name === mark)?.walkFt?.[key] ?? 0;
  if (mark && toWalk > 0 && !(c.move?.when === "before" && c.move.toward === mark))
    await step("closing in", () => go({ toward: mark, when: "before" }));
  else if (c.move?.when === "before") await step("moving", () => go(c.move!));
  // A dash with nobody in view had nowhere to go: it makes for the fighting it hears.
  const foe =
    c.action.use === "dash" && !c.move && !snap.npc.creatures.some((x) => x.side === "enemy")
      ? (foesOf(snap.token)[0] ?? null)
      : null;
  if (foe)
    await step("closing in", () =>
      walkToStrike(snap.token, foe, { rangeFt: 5, melee: true, speedFt: speed }),
    );
  await step("its action", () => act(c.action, snap));
  if (c.bonus) await step("its bonus action", () => act(c.bonus!, snap));
  if (c.move?.when === "after") await step("moving", () => go(c.move!));
}

async function act(u: Use, snap: Snapshot): Promise<void> {
  const actor = snap.token.actor;
  if (u.use === "none" || u.use === "dash") return;
  if (u.use === "dodge") {
    await takeDodge(actor);
    return;
  }
  if (u.use === "help") {
    const enemy = snap.creatures.get(u.targets?.[0] ?? "");
    if (enemy) await helpAgainst(snap.token, enemy);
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
  // A walk can stop short (a wall, a creature in the way): do not swing at what is out of reach.
  const option = snap.npc.activities.find((a) => a.key === u.use);
  const rangeFt = option?.rangeFt;
  const first = snap.creatures.get(u.targets?.[0] ?? "");
  if (rangeFt && first && gapFt(snap.token, first) > rangeFt) {
    log(
      `${snap.npc.name}: ${u.targets?.[0]} is out of reach for ${activity.item?.name ?? u.use} after its move; holds the attack`,
    );
    return;
  }
  // Midi can refuse a use without ever finishing its workflow (a rule it enforces, a dialog
  // nobody answers): never let one use hold the turn.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), USE_LIMIT_MS)));
  // Midi ends a use it will not allow (total cover, an unseen target, out of range) with no workflow
  // and only a notification on the bot's screen: catch what it says, for the log.
  const said = catchNotifications();
  const done = await Promise.race([
    (globalThis as any).MidiQOL.completeActivityUse(
      activity,
      {
        midiOptions: {
          targetUuids,
          ignoreUserTargets: true,
          workflowOptions: { ...HANDS_FREE, ...(option?.mode ? { attackMode: option.mode } : {}) },
        },
      },
      { configure: false },
      {},
    ),
    late,
  ]).finally(() => {
    clearTimeout(timer);
    said.stop();
  });
  if (done && done !== "late" && activity.type === "attack") await endHiding(actor);
  const why = said.messages.length ? `: ${said.messages.slice(0, 2).join(" | ")}` : "";
  if (done === "late") {
    warn(
      `${snap.npc.name}: ${activity.item?.name ?? u.use} did not finish in ${USE_LIMIT_MS / 1000} s; moving on${why}`,
    );
  } else if (!done) {
    warn(
      `${snap.npc.name}: Midi QoL refused ${activity.item?.name ?? u.use} on ${(u.targets ?? []).join(", ") || "no target"} (no workflow started)${why}`,
    );
  }
}

/**
 * An attack roll gives a hidden creature away (2024 rules: Hide). Nothing on this table did that: a
 * Goblin Hexer shot the party for twelve rounds and nobody ever saw it (2026-12-23). A creature with
 * several Hiding effects loses them all.
 */
async function endHiding(actor: any): Promise<void> {
  const ids = [...(actor?.effects ?? [])]
    .filter((e: any) => ["hiding", "hidden"].some((s) => e.statuses?.has?.(s)))
    .map((e: any) => e.id);
  for (const id of ids)
    await actor.effects
      .get(id)
      ?.delete()
      .catch(() => undefined);
  if (ids.length) log(`${actor.name}: its attack gives it away; no longer hiding`);
}

/** Warnings and errors shown on this screen until `stop()`, as plain text. */
function catchNotifications(): { messages: string[]; stop: () => void } {
  const n = (globalThis as any).ui?.notifications;
  const messages: string[] = [];
  if (!n) return { messages, stop: () => undefined };
  const orig = { warn: n.warn, error: n.error };
  const wrap =
    (f: (...a: unknown[]) => unknown) =>
    (msg: unknown, ...rest: unknown[]) => {
      messages.push(String((msg as any)?.message ?? msg).slice(0, 160));
      return f.call(n, msg, ...rest);
    };
  n.warn = wrap(orig.warn);
  n.error = wrap(orig.error);
  return {
    messages,
    stop: () => {
      n.warn = orig.warn;
      n.error = orig.error;
    },
  };
}

/**
 * The longest one Midi use may take before the turn carries on without it: room for its reaction
 * prompts (6 s each on this world), within noodlr's 120 s turn.
 */
const USE_LIMIT_MS = 40_000;

/**
 * Walk toward a creature until it can be struck (or as far as speed allows), or away from it, around
 * walls, corners and enemies (party/battle.ts). Returns the feet walked.
 */
async function move(
  snap: Snapshot,
  m: NonNullable<Choice["move"]>,
  speedFt: number,
  reachFt: number,
  melee: boolean,
  keep?: { target: any; rangeFt: number; melee: boolean },
): Promise<number> {
  const doc = snap.token;
  const other = snap.creatures.get(m.toward ?? m.awayFrom ?? "");
  if (!other?.object || !doc.object || speedFt <= 0) return 0;
  const walked = m.toward
    ? await walkToStrike(doc, other, { rangeFt: reachFt, melee, speedFt })
    : await walkAway(doc, other, speedFt, keep);
  if (walked) await settleOnGrid(doc);
  return walked;
}
/**
 * A walk Foundry stopped at a wall can end between squares (measured: 12.37, 19.37); settle on the
 * nearest whole square on this side of the wall, as a creature on a grid would stand.
 */
async function settleOnGrid(doc: any): Promise<void> {
  const at = stands(doc);
  const g = Number(doc.parent?.grid?.size) || 100;
  if (at.x % g === 0 && at.y % g === 0) {
    // Stopped on a whole square that someone else stands on: step to the nearest free one.
    const free = nearestFree(doc, { x: at.x, y: at.y });
    if (free && (free.x !== at.x || free.y !== at.y))
      await doc.move({ x: free.x, y: free.y, action: "displace" }, { animate: false });
    return;
  }
  const backend = (CONFIG as any).Canvas?.polygonBackends?.move;
  const here = { x: at.x + (doc.width * g) / 2, y: at.y + (doc.height * g) / 2 };
  const cells = [Math.floor, Math.ceil]
    .flatMap((fx) =>
      [Math.floor, Math.ceil].map((fy) => ({ x: fx(at.x / g) * g, y: fy(at.y / g) * g })),
    )
    .sort((a, b) => Math.hypot(a.x - at.x, a.y - at.y) - Math.hypot(b.x - at.x, b.y - at.y));
  const spot = cells.find(
    (c) =>
      !backend?.testCollision?.(
        here,
        { x: c.x + (doc.width * g) / 2, y: c.y + (doc.height * g) / 2 },
        { type: "move", mode: "any" },
      ),
  );
  if (spot) await doc.move({ x: spot.x, y: spot.y, action: "displace" }, { animate: false });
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
