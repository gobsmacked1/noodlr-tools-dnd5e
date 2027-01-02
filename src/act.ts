// Carrying out a chosen turn: movement through the token's own walk, actions through Midi QoL and dnd5e,
// which roll and resolve everything. For a creature on the bot's client and for an emulated character
// on its player's, by the same rules (2024): it stands up before it fights, spends one turn's movement
// before, between and after its attacks, hides only where nobody sees it.

import { heldByFight } from "./fight";
import { aimArea, snapshot, totalCover, walkForArea, type Aimed, type Snapshot } from "./snapshot";
import { MODULE_ID, log, warn } from "./constants";
import { helpAgainst } from "./effects";
import { gapFt } from "./help";
import { fallbackChoice, type Choice, type Use } from "./menu";
import {
  feetToStrike,
  groundOf,
  isUnseen,
  landingSpot,
  OFF_SQUARE_FT,
  riseUp,
  walkAway,
  walkToCover,
  walkToFlank,
  walkToStrike,
} from "./party/battle";
import { nearestFree, stands, wallBetween } from "./reach";
import { HIDE_DC } from "./rules";
import { holdAttack, readiedDone } from "./ready";
import { typeOf } from "./sheet";
import { bringForce, calledWith, callingOf, readyToCall } from "./summons";

/** Per-use Midi options so an attack runs to the end with nobody at the keyboard. */
const HANDS_FREE = {
  autoRollAttack: true,
  autoFastAttack: true,
  autoRollDamage: "onHit",
  fastForwardDamage: true,
  targetConfirmation: "none",
};

const DODGE_FLAG = "dodgingSince";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (t: any): boolean => Number(t?.actor?.system?.attributes?.hp?.value) > 0;

/** The standing creatures of the other side in the fight, seen or not, nearest first. */
export function foesOf(doc: any): any[] {
  const combat = game.combats?.find((c: any) =>
    c.combatants.some((x: any) => x.tokenId === doc.id),
  );
  return [...(combat?.combatants ?? [])]
    .map((c: any) => c.token)
    .filter((t: any) => t?.actor && Number(t.disposition) * Number(doc.disposition) < 0)
    .filter(alive)
    .sort((a: any, b: any) => gapFt(doc, a) - gapFt(doc, b));
}

export async function takeDodge(actor: any): Promise<void> {
  await actor.toggleStatusEffect("dodging", { active: true });
  await actor.setFlag(MODULE_ID, DODGE_FLAG, true);
}

/** Dodge lasts until the start of the creature's next turn: lift the one this module set. */
export async function endOwnDodge(actor: any): Promise<void> {
  if (!actor?.getFlag(MODULE_ID, DODGE_FLAG)) return;
  try {
    await actor.toggleStatusEffect("dodging", { active: false });
    await actor.unsetFlag(MODULE_ID, DODGE_FLAG);
  } catch (err) {
    warn("could not end the Dodge:", err);
  }
}

/**
 * Disengage: nobody may strike at it as it leaves. The opportunity attack automation looks for an effect
 * of exactly this name (Gambit's Premades); a stat block's own Nimble Escape makes one called
 * "Disengaged", which it does not know, so goblins were struck at all the same.
 */
async function takeDisengage(token: any): Promise<void> {
  await token.actor.createEmbeddedDocuments("ActiveEffect", [
    {
      name: "Disengage",
      img: "icons/svg/wing.svg",
      duration: { rounds: 1 },
      flags: { [MODULE_ID]: { expiry: { type: "start", tokenId: token.id } } },
    },
  ]);
}

/** Stand up from prone (what it costs is already off its speed). */
async function standUp(actor: any): Promise<void> {
  const ids = [...(actor.effects ?? [])]
    .filter((e: any) => e.statuses?.has?.("prone"))
    .map((e: any) => e.id);
  for (const id of ids)
    await actor.effects
      .get(id)
      ?.delete()
      .catch(() => undefined);
  if (actor.statuses?.has?.("prone")) await actor.toggleStatusEffect("prone", { active: false });
}

/**
 * Something loud gives a hidden creature away (2024 rules: Hide): an attack roll, a spell with a verbal
 * component. Nothing on this table did that: a Goblin Hexer shot the party for twelve rounds and nobody
 * ever saw it (2026-12-23). A creature with several Hiding effects loses them all.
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
  if (ids.length) log(`${actor.name}: gives itself away; no longer hiding`);
}

/** One turn being played: what is left of its movement. */
interface Turn {
  snap: Snapshot;
  signal: AbortSignal;
  left: number;
  /** Whom its last melee weapon attack hit: what a smite is cast on. */
  hit?: any;
  /** Something was used: the action (or bonus action) being taken is spent. */
  spent?: boolean;
  /** It means to move on after its action: no detours on the way to it. */
  thrifty?: boolean;
  /** Whom it has looked for a flanking square against already. */
  flanked?: Set<string>;
  /** What Midi QoL would not allow this turn (labels): not tried again. */
  refused?: Set<string>;
}

/** Hide: out of every enemy's sight first, then Stealth against DC 15. Returns whether it is hidden. */
async function hide(t: Turn): Promise<boolean> {
  const { token } = t.snap;
  const walked = await walkToCover(token, foesOf(token), t.left);
  if (walked === null) {
    log(`${t.snap.npc.name}: finds nowhere out of sight; does not hide`);
    return false;
  }
  t.left -= walked;
  if (walked) await sleep(400);
  // The walk may have stopped short of the cover: nobody hides in plain sight.
  if (!isUnseen(token, foesOf(token))) {
    log(`${t.snap.npc.name}: did not get out of sight; does not hide`);
    return false;
  }
  const roll = await token.actor.rollSkill({ skill: "ste" }, { configure: false });
  const total = Number((Array.isArray(roll) ? roll[0] : roll)?.total);
  await sleep(400);
  if (total < HIDE_DC) {
    // Stealthy marks it as hiding whatever it rolls.
    await endHiding(token.actor);
    log(`${t.snap.npc.name}: Stealth ${total}, below ${HIDE_DC}: not hidden`);
    return false;
  }
  if (!token.actor.statuses?.has?.("hiding"))
    await token.actor.toggleStatusEffect("hiding", { active: true }).catch(() => undefined);
  return true;
}

/** Carry the whole turn out. Never throws: a step that fails is logged and the turn goes on. */
export async function carryOut(c: Choice, snap: Snapshot, signal: AbortSignal): Promise<void> {
  const dashes = Number(c.action.use === "dash") + Number(c.bonus?.use === "dash");
  const t: Turn = {
    snap,
    signal,
    left: snap.npc.speedFt * (1 + dashes),
    thrifty: c.move?.when === "after",
  };
  const step = async (what: string, fn: () => Promise<unknown>) => {
    await readiedDone();
    if (signal.aborted || fallen(snap.token)) return;
    try {
      await fn();
    } catch (err) {
      warn(`${snap.npc.name}: ${what} failed:`, err);
    }
  };
  if (snap.npc.stands) await step("standing up", () => standUp(snap.token.actor));

  const optionOf = (u: Use) =>
    snap.npc.activities.find((a) => a.key === (u.attacks?.[0]?.use ?? u.use));
  const main = optionOf(c.action);
  const reach = { rangeFt: main?.rangeFt ?? 5, melee: main?.melee ?? true };
  const mark = c.action.attacks?.[0]?.targets?.[0] ?? c.action.targets?.[0];
  const go = async (m: NonNullable<Choice["move"]>) => {
    // Backing off before an attack: not out of its own range (the Hexer did, and held its attack).
    const target = m.awayFrom && m.when === "before" && mark ? snap.creatures.get(mark) : null;
    const keep = target ? { target, ...reach } : undefined;
    // Walking up to the one it means to strike: round to the far side of it, if a friend stands on this one.
    if (m.toward && m.toward === mark && c.action.use !== "help") {
      await flank(t, snap.creatures.get(mark), reach.rangeFt, reach.melee);
      if (t.flanked?.size && near(snap.token, snap.creatures.get(mark), reach)) return;
    }
    t.left -= await move(snap, m, t.left, reach.rangeFt, reach.melee, keep);
  };

  // Slipping away comes before the walk it is meant to cover.
  const first = c.bonus?.use === "disengage" && c.move?.when === "before";
  if (c.action.use === "disengage" || first)
    await step("disengaging", () => takeDisengage(snap.token));

  // A dash after a friend on their feet with no enemy in view: it is looking for the fight, so there it goes.
  const after = snap.npc.creatures.find((x) => x.name === c.move?.toward);
  const astray = Boolean(
    dashes && c.move && snap.npc.fighting && after?.side === "ally" && after.state !== "down",
  );

  // Teleporting beside someone comes before everything it means to do there.
  const jaunt = c.bonus ? snap.options.get(c.bonus.use)?.snap : undefined;
  const beside = jaunt?.teleportFt ? c.bonus?.targets?.[0] : undefined;
  if (beside) await step("teleporting", () => act(c.bonus!, t));

  // It chose a target it has to walk to: walk there first, whether or not it said so.
  const key = c.action.attacks?.[0]?.use ?? c.action.use;
  const toWalk = snap.npc.creatures.find((x) => x.name === mark)?.walkFt?.[key] ?? 0;
  if (
    mark &&
    mark !== beside &&
    toWalk > 0 &&
    !(c.move?.when === "before" && c.move.toward === mark)
  )
    await step("closing in", () => go({ toward: mark, when: "before" }));
  // Hiding is a walk of its own, to the cover the menu measured from here: a Worg backed off first and
  // then had no way left to it (2026-12-31).
  else if (c.move?.when === "before" && c.action.use !== "hide" && !astray)
    await step("moving", () => go(c.move!));
  // A dash with nobody in view had nowhere to go: it makes for the fighting it hears.
  if (dashes && (!c.move || astray) && snap.npc.fighting)
    await step("closing in", () => toTheFight(t));
  // A boon for itself comes before the blows it is meant to help (Rage, Steady Aim, Innate Sorcery), and
  // so does a mark on the enemy (Hunter's Mark, Hex).
  const boon = c.bonus ? snap.options.get(c.bonus.use)?.snap : undefined;
  const early = Boolean(
    boon?.timing === "bonus" &&
    !boon.teleportFt &&
    (boon.mark || (boon.aims === "ally" && !boon.targeted)),
  );
  if (early) await step("its bonus action", () => act(c.bonus!, t));
  t.spent = false;
  await step("its action", () => act(c.action, t));
  // What it chose came to nothing (nobody caught, out of reach, refused): the action is still there.
  const other = main && !t.spent && !signal.aborted;
  if (other) await step("another action", () => instead(t, c));
  const second = c.bonus ? snap.options.get(c.bonus.use)?.snap : undefined;
  // The extra attack of a second Light weapon belongs to the attack it did not make.
  if (c.bonus && !first && !early && !beside && !(other && second?.offhand))
    await step("its bonus action", () => act(c.bonus!, t));
  if (c.move?.when === "after" && !astray) await step("moving", () => go(c.move!));
  // A flier that is not in the thick of it ends its turn out of reach.
  await step("rising", async () => {
    const up = await riseUp(snap.token, foesOf(snap.token), t.left);
    if (up) log(`${snap.npc.name}: rises ${up} ft, out of reach`);
  });
}

/** With nobody in view, towards the nearest foe still standing, as far as its movement goes. */
async function toTheFight(t: Turn): Promise<void> {
  const foe = foesOf(t.snap.token)[0];
  if (!foe) return;
  t.left -= await walkToStrike(t.snap.token, foe, { rangeFt: 5, melee: true, speedFt: t.left });
}

/**
 * The careful default from where it stands now, with the movement it has left, when its own choice came
 * to nothing before anything was used. A turn used to end there, with the creature standing about.
 */
async function instead(t: Turn, c: Choice): Promise<void> {
  const fresh = t.snap.again();
  if (!fresh) return;
  // One spell slot a turn (2024): none for the action when the bonus action takes it.
  const slot = Boolean(c.bonus && t.snap.options.get(c.bonus.use)?.snap.slot);
  fresh.npc.activities = fresh.npc.activities.filter(
    (a) => !t.refused?.has(a.label) && !(slot && a.slot),
  );
  const speed = fresh.npc.speedFt;
  fresh.npc.speedFt = Math.max(0, t.left);
  const plan = fallbackChoice(fresh.npc);
  log(
    `${fresh.npc.name}: its choice came to nothing; ${plan.action.attacks?.[0]?.use ?? plan.action.use}${plan.move?.toward ? ` toward ${plan.move.toward}` : ""} instead`,
  );
  const now: Turn = { snap: fresh, signal: t.signal, left: t.left };
  if (plan.action.use === "dash") now.left += speed;
  if (plan.move) {
    const key = plan.action.attacks?.[0]?.use ?? plan.action.use;
    const o = fresh.options.get(key)?.snap;
    now.left -= await move(fresh, plan.move, now.left, o?.rangeFt ?? 5, o?.melee ?? true);
  } else if (plan.action.use === "dash") await toTheFight(now);
  await act(plan.action, now);
  t.left = now.left;
  t.hit = now.hit;
}

async function act(u: Use, t: Turn): Promise<void> {
  const { snap } = t;
  if (["none", "dash"].includes(u.use)) return;
  // The action's own Disengage was taken before the walk; as a bonus action, after the attack.
  if (u.use === "disengage") {
    if (!snap.token.actor.effects.some((e: any) => e.name === "Disengage"))
      await takeDisengage(snap.token);
    return;
  }
  if (u.use === "dodge") return takeDodge(snap.token.actor);
  if (u.use === "hide") {
    await hide(t);
    return;
  }
  if (u.use === "help") {
    const enemy = snap.creatures.get(u.targets?.[0] ?? "");
    if (enemy) await helpAgainst(snap.token, enemy);
    return;
  }
  if (u.use === "ready") {
    const o = snap.options.get(u.ready ?? "");
    if (o) await holdAttack(snap.token, o.snap, o.activity);
    return;
  }
  if (u.use === "multiattack") {
    for (const a of u.attacks ?? []) {
      if (t.signal.aborted) return;
      await use(a, t);
    }
    return;
  }
  await use(u, t);
}

/** Within reach, with nothing between (a token a little off its square still counts). */
const near = (token: any, target: any, o: { rangeFt: number; melee: boolean }): boolean =>
  Boolean(target) &&
  gapFt(token, target) <= o.rangeFt + OFF_SQUARE_FT &&
  !wallBetween(token, target, o.melee ? "move" : "sight");

/** Step round to flank `target` before a blow; once a turn for each foe. Long weapons keep their distance. */
async function flank(t: Turn, target: any, rangeFt: number, melee: boolean): Promise<void> {
  if (!melee || rangeFt > 5 || t.left <= 0 || !target || t.flanked?.has(target.id)) return;
  (t.flanked ??= new Set()).add(target.id);
  const walked = await walkToFlank(t.snap.token, target, t.left, Boolean(t.thrifty));
  if (!walked) return;
  t.left -= walked;
  await settleOnGrid(t.snap.token);
}

/** Get within range of `target` with the movement that is left; whether it is. */
async function closeOn(t: Turn, target: any, rangeFt: number, melee: boolean): Promise<boolean> {
  const { token } = t.snap;
  // A token a little off its square (6 ft from the next one) is still beside it; Midi QoL has the last
  // word. A Barbarian held two blows at a goblin right next to him (2026-12-31). Near through a wall is
  // not near: a Warlock 5 ft from the Ranger, 20 ft on foot, never walked round with his potion.
  await flank(t, target, rangeFt, melee);
  const there = () => near(token, target, { rangeFt, melee });
  if (there()) return true;
  // Out of reach for this turn: it keeps its movement for whatever it does instead.
  const ground = groundOf(token);
  const need = ground ? feetToStrike(ground, target, rangeFt, melee) : null;
  if (need === null || need > t.left) return false;
  t.left -= await walkToStrike(token, target, { rangeFt, melee, speedFt: t.left });
  return there();
}

/** Brought to 0 hit points in the middle of its own turn. */
const fallen = (token: any): boolean => {
  const hp = token.actor?.system?.attributes?.hp;
  return Number(hp?.max) > 0 && Number(hp?.value) <= 0;
};

/** Use one option: on its targets, on another foe when the chosen one has fallen, or on an area. */
async function use(u: Use, t: Turn): Promise<void> {
  const beams = t.snap.options.get(u.use)?.snap.volleys ?? 1;
  // The first beam pays for the spell; the others are the same casting.
  for (let n = 0; n < beams && !t.signal.aborted; n++) {
    // Somebody may have readied an action for this: theirs comes first, and may be the end of it.
    await readiedDone();
    if (fallen(t.snap.token) || !(await useOnce(u, t, n > 0))) return;
  }
}

/**
 * What was readied goes off (ready.ts): one use of this activity from where it stands, out of its turn. Whether
 * it happened.
 */
export async function release(
  token: any,
  activityUuid: string,
  target: any | null,
  paid: boolean,
  perceives: (a: any, b: any) => boolean,
): Promise<boolean> {
  const snap = snapshot({ token, actor: token.actor }, perceives, {
    yields: false,
    paid: paid ? activityUuid : undefined,
  });
  const found = [...(snap?.options ?? [])].find(([, o]) => o.activity.uuid === activityUuid);
  if (!snap || !found) return false;
  const name = target && [...snap.creatures].find(([, d]) => d.id === target.id)?.[0];
  if (!found[1].snap.area && found[1].snap.targeted && !name) return false;
  const t: Turn = { snap, signal: AbortSignal.timeout(60_000), left: 0 };
  await useOnce({ use: found[0], ...(name ? { targets: [name] } : {}) }, t, paid);
  return Boolean(t.spent);
}

/** One use, or one beam of it (`paid`: the casting is paid for). False when it did not happen. */
async function useOnce(u: Use, t: Turn, paid: boolean): Promise<boolean> {
  const { snap } = t;
  const option = snap.options.get(u.use);
  if (!option) return false;
  const { snap: o, activity } = option;
  if (o.teleportFt) return blink(u, t);
  if (o.calls) return call(u, t);
  let targets: any[] = (u.targets ?? []).map((n) => snap.creatures.get(n)).filter(Boolean);
  let aimed: Aimed | null = null;

  if (o.afterHit) {
    if (!t.hit || !alive(t.hit)) {
      log(
        `${snap.npc.name}: ${o.label}: ${t.hit ? "its foe is down already" : "no hit"}; keeps it`,
      );
      return false;
    }
    if (o.only && !o.only.includes(typeOf(t.hit.actor))) {
      log(`${snap.npc.name}: ${o.label} does not work on ${t.hit.name}; keeps it`);
      return false;
    }
    targets = [t.hit];
  } else if (o.area) {
    const others = [...snap.creatures.values()].filter((x) => x !== snap.token);
    aimed = aimArea(snap.token, activity, others);
    // Nobody caught from here: walk to where a foe is in range with nothing solid between, if it can.
    const fromFt = o.area.fromFt ?? 5;
    const ground = aimed ? null : groundOf(snap.token);
    const near = ground ? walkForArea(ground, snap.token, fromFt, others) : null;
    if (near && near.feet > 0 && near.feet <= t.left) {
      t.left -= await walkToStrike(snap.token, near.foe, {
        rangeFt: fromFt,
        melee: true,
        speedFt: t.left,
      });
      aimed = aimArea(snap.token, activity, others);
    }
    if (!aimed) {
      log(`${snap.npc.name}: ${o.label} would catch nobody; keeps it`);
      return false;
    }
    targets = aimed.hits;
  } else if (o.targeted && o.rangeFt !== null) {
    const [chosen] = targets;
    // The foe it meant to strike fell to an earlier blow: the next one in reach gets this one.
    if (o.aims !== "ally" && chosen && !alive(chosen)) {
      const next = foesOf(snap.token).find(
        (f) =>
          [...snap.creatures.values()].includes(f) &&
          gapFt(snap.token, f) <= o.rangeFt! + (o.melee ? t.left : 0) &&
          !(!o.melee && totalCover(snap.token.object, f.object, activity)),
      );
      if (!next) return false;
      log(`${snap.npc.name}: ${chosen.name} is down; turns on ${next.name}`);
      targets = [next];
    }
    if (targets[0] && !(await closeOn(t, targets[0], o.rangeFt, Boolean(o.melee)))) {
      log(`${snap.npc.name}: ${targets[0].name} is out of reach for ${o.label}; holds it`);
      return false;
    }
    // Walked up for the first; Midi QoL refuses the whole use for one target too far (Bane, 2026-12-31).
    const near = targets.filter(
      (x, k) => k === 0 || gapFt(snap.token, x) <= o.rangeFt! + OFF_SQUARE_FT,
    );
    if (near.length < targets.length)
      log(`${snap.npc.name}: ${o.label} reaches ${near.map((x) => x.name).join(", ")} only`);
    targets = near;
  }

  // The Spiritual Weapon goes to the foe it is to strike, if that is near enough to where it is.
  if (o.force && targets[0]) {
    const force = calledWith(snap.token.parent, activity.item);
    const spot = force ? landingSpot(force, targets[0], 25, []) : null;
    if (!force || !(await bringForce(force, targets[0], spot))) {
      log(`${snap.npc.name}: ${o.label} is too far from ${targets[0].name}; holds it`);
      return false;
    }
  }

  // Midi ends a use it will not allow (total cover, an unseen target, out of range) with no workflow
  // and only a notification on this screen; or never finishes one: never let one use hold the turn.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), USE_LIMIT_MS)));
  const said = catchNotifications();
  const unplace = aimed ? placeFor(activity, snap.token, aimed) : () => undefined;
  const regions = new Set<string>([...(snap.token.parent?.regions ?? [])].map((r: any) => r.id));
  const done = await Promise.race([
    (globalThis as any).MidiQOL.completeActivityUse(
      activity,
      {
        // A stat block's spell is paid for by the feature that casts it.
        ...(option.cast ? { cause: { activity: option.cast.relativeUUID, resources: true } } : {}),
        ...(paid ? { consume: false } : {}),
        // The blow of a Spiritual Weapon is part of the spell its caster is holding, not a new one.
        ...(o.force ? { concentration: { begin: false } } : {}),
        ...(aimed ? { create: { measuredTemplate: true } } : {}),
        midiOptions: {
          // Whom an area catches is Midi's to say, by its own rules on walls.
          targetUuids: aimed ? [] : targets.map((x) => x.uuid),
          ignoreUserTargets: true,
          workflowOptions: { ...HANDS_FREE, ...(o.mode ? { attackMode: o.mode } : {}) },
        },
      },
      { configure: false },
      {},
    ),
    late,
  ]).finally(() => {
    clearTimeout(timer);
    said.stop();
    unplace();
    if (aimed) void clearArea(activity, snap.token.parent, regions);
  });
  const spoken =
    activity.item?.type === "spell" && Boolean(activity.item.system?.properties?.has?.("vocal"));
  if (done && done !== "late" && (activity.type === "attack" || spoken))
    await endHiding(snap.token.actor);
  const why = said.messages.length ? `: ${said.messages.slice(0, 2).join(" | ")}` : "";
  const on = targets.map((x) => x.name).join(", ") || "no target";
  if (done === "late")
    warn(
      `${snap.npc.name}: ${o.label} did not finish in ${USE_LIMIT_MS / 1000} s; moving on${why}`,
    );
  else if (!done)
    warn(`${snap.npc.name}: Midi QoL refused ${o.label} on ${on} (no workflow started)${why}`);
  else if (aimed) log(`${snap.npc.name}: ${o.label} catches ${on}`);
  if (done) t.spent = true;
  else (t.refused ??= new Set()).add(o.label);
  if (!done || done === "late") return false;
  // Midi says whom the blow hit; a smite follows only a hit.
  if (o.weapon && o.melee) {
    const [struck] = [...((done as any).hitTargets ?? [])].map((x: any) => x?.document ?? x);
    if (struck) t.hit = struck;
  }
  return true;
}

/**
 * Call a creature, or a force, into the fight: dnd5e makes it, and its question ("where?") is answered here,
 * beside the foe named or else beside the caster. A force strikes at once.
 */
async function call(u: Use, t: Turn): Promise<boolean> {
  const { snap } = t;
  const { snap: o, activity, cast } = snap.options.get(u.use)!;
  const foe = snap.creatures.get(u.targets?.[0] ?? "") ?? null;
  const TP = (globalThis as any).dnd5e?.canvas?.TokenPlacement;
  const calling = callingOf(activity.item, activity);
  if (!TP?.place || !calling) return false;
  // Without a foe named it stands beside its caller, not as far from the fight as it can.
  const spot = landingSpot(snap.token, foe, Math.max(5, o.calls!.rangeFt), []);
  if (!spot) {
    log(`${snap.npc.name}: ${o.label}: no room for it; keeps it`);
    return false;
  }
  if (!(await readyToCall(activity, calling.uuid))) {
    warn(
      `${snap.npc.name}: ${o.label}: no Gamemaster is there to bring ${calling.name} into the world`,
    );
    (t.refused ??= new Set()).add(o.label);
    return false;
  }
  const g = Number(snap.token.parent?.grid?.size) || 100;
  const own = Object.prototype.hasOwnProperty.call(TP, "place");
  const before = TP.place;
  // Several come side by side: the first where it is meant to, the rest in a row from there.
  TP.place = async (config: any) =>
    [...(config.tokens ?? [])].map((prototypeToken: any, n: number) => ({
      x: spot.x + n * g,
      y: spot.y,
      elevation: Number(snap.token._source?.elevation) || 0,
      level: snap.token._source?.level,
      rotation: 0,
      prototypeToken,
      index: { total: n, unique: n },
    }));
  let done: any;
  try {
    done = await Promise.race([
      (globalThis as any).MidiQOL.completeActivityUse(
        activity,
        {
          ...(cast ? { cause: { activity: cast.relativeUUID, resources: true } } : {}),
          create: { summons: true },
          summons: { profile: calling.profile },
          midiOptions: { targetUuids: [], ignoreUserTargets: true, workflowOptions: HANDS_FREE },
        },
        { configure: false },
        {},
      ),
      new Promise((r) => setTimeout(() => r("late"), USE_LIMIT_MS)),
    ]);
    for (let n = 0; n < 15 && !calledWith(snap.token.parent, activity.item); n++) await sleep(200);
  } finally {
    if (own) TP.place = before;
    else delete TP.place;
  }
  const there = calledWith(snap.token.parent, activity.item);
  if (!done || !there) {
    warn(`${snap.npc.name}: ${o.label} brought nothing`);
    (t.refused ??= new Set()).add(o.label);
    return Boolean(done);
  }
  t.spent = true;
  log(`${snap.npc.name}: ${o.label}: ${there.name} appears${foe ? ` beside ${foe.name}` : ""}`);
  if (o.calls!.force && foe) {
    const blow = [...(activity.item?.system?.activities ?? [])].find(
      (a: any) => a.type === "attack",
    );
    if (blow)
      await (globalThis as any).MidiQOL.completeActivityUse(
        blow,
        {
          consume: false,
          concentration: { begin: false },
          midiOptions: {
            targetUuids: [foe.uuid],
            ignoreUserTargets: true,
            workflowOptions: HANDS_FREE,
          },
        },
        { configure: false },
        {},
      );
  }
  return true;
}

/** A companion that stays: nothing held by concentration, nothing gone within the day. */
const stays = (o: { snap: any; activity: any }): boolean => {
  const units = String(o.activity?.duration?.units ?? "");
  return (
    Boolean(o.snap.calls && !o.snap.calls.force && !o.snap.concentration) &&
    !["turn", "round", "minute", "hour"].includes(units)
  );
};

/**
 * Out of a fight, a character calls the companions it would not set out without (Find Steed, a Steel
 * Defender), each once, without a spell slot where a feature gives it. Returns their names. On its owner's
 * client; people call their own.
 */
export async function callCompanions(tokenId: string): Promise<string[]> {
  const token = canvas.scene?.tokens?.get(tokenId);
  if (!token?.isOwner || heldByFight(token)) return [];
  const snap = snapshot({ token, actor: token.actor }, () => false, { yields: false });
  if (!snap) return [];
  const best = new Map<string, string>();
  for (const [key, o] of snap.options) {
    if (!stays(o)) continue;
    const name = String(o.activity.item?.name);
    if (!best.has(name) || !o.snap.slot) best.set(name, key);
  }
  const came: string[] = [];
  for (const [name, use] of best) {
    const t: Turn = { snap, signal: AbortSignal.timeout(60_000), left: 0 };
    if ((await call({ use }, t)) && !t.refused?.size) came.push(name);
  }
  return came;
}

/**
 * Teleport: the place is worked out here, the use paid for and told through Midi QoL. Its own question
 * ("where to?") is answered with nowhere, so that nothing waits for a click.
 */
async function blink(u: Use, t: Turn): Promise<boolean> {
  const { snap } = t;
  const { snap: o, activity, cast } = snap.options.get(u.use)!;
  const other = snap.creatures.get(u.targets?.[0] ?? "") ?? null;
  const spot = landingSpot(snap.token, other, o.teleportFt!, foesOf(snap.token));
  if (!spot) {
    log(`${snap.npc.name}: ${o.label} finds nowhere to come out; keeps it`);
    return false;
  }
  const picture = snap.token.object;
  if (picture) picture.planMovement = async () => null;
  let done: any;
  try {
    done = await Promise.race([
      (globalThis as any).MidiQOL.completeActivityUse(
        activity,
        {
          ...(cast ? { cause: { activity: cast.relativeUUID, resources: true } } : {}),
          midiOptions: { targetUuids: [], ignoreUserTargets: true, workflowOptions: HANDS_FREE },
        },
        { configure: false },
        {},
      ),
      new Promise((r) => setTimeout(() => r("late"), USE_LIMIT_MS)),
    ]);
  } finally {
    if (picture) delete picture.planMovement;
  }
  if (!done) {
    warn(`${snap.npc.name}: Midi QoL refused ${o.label} (no workflow started)`);
    (t.refused ??= new Set()).add(o.label);
    return false;
  }
  t.spent = true;
  await snap.token.move({ ...spot, action: "blink" });
  log(`${snap.npc.name}: ${o.label}${other ? ` to ${other.name}` : " away from its foes"}`);
  return true;
}

/**
 * Answer dnd5e's "where does it go?" for one use of `activity` with an aim worked out already. The system
 * then draws the area, Midi QoL takes whom it catches, and it goes when the spell does: the same way as
 * when a player clicks the spot. Anyone else's placement goes on as ever. Returns how to stop.
 */
function placeFor(activity: any, token: any, { aim, area }: Aimed): () => void {
  const TP = (globalThis as any).dnd5e?.canvas?.TemplatePlacement;
  if (!TP?.place) return () => undefined;
  const g = Number(token.parent?.grid?.size) || 100;
  const ft = Number(token.parent?.grid?.distance) || 5;
  const px = (feet: number) => (feet / ft) * g;
  const at = { x: Math.round(px(aim.at.x)), y: Math.round(px(aim.at.y)), rotation: aim.angle };
  const size = px(area.size);
  const shapeFor = (type: string): any => {
    if (type === "cone")
      return {
        ...at,
        type,
        angle: (CONFIG as any).MeasuredTemplate?.defaults?.angle ?? 53.13,
        radius: size,
      };
    if (type === "line" || type === "ray")
      return { ...at, type: "line", length: size, width: px(area.width) };
    if (type === "rect" || type === "rectangle")
      return {
        ...at,
        type: "rectangle",
        width: size,
        height: size,
        anchorX: area.range ? 0.5 : 0,
        anchorY: 0.5,
      };
    if (type === "emanation")
      return {
        type,
        radius: size,
        token: token.id,
        base: { type: "token", x: 0, y: 0, width: 1, height: 1, shape: token.shape },
      };
    return { x: at.x, y: at.y, rotation: 0, type: "circle", radius: size };
  };
  let mine: any = null;
  const hook = Hooks.on("dnd5e.preCreateMeasuredTemplate", (used: any, config: any) => {
    if (used?.uuid === activity.uuid) mine = config;
  });
  const own = Object.prototype.hasOwnProperty.call(TP, "place");
  const before = TP.place;
  TP.place = (config: any) =>
    config === mine
      ? Promise.resolve([shapeFor(String(config.shapes?.[0]?.type ?? "circle"))])
      : before.call(TP, config);
  return () => {
    Hooks.off("dnd5e.preCreateMeasuredTemplate", hook);
    if (own) TP.place = before;
    else delete TP.place;
  };
}

/** Take away the mark of an area that was over in an instant, once everyone has seen it. */
async function clearArea(activity: any, scene: any, since: Set<string>): Promise<void> {
  const units = activity.duration?.units;
  if (units && units !== "inst") return;
  await sleep(5000);
  for (const r of [...(scene.regions ?? [])])
    if (!since.has(r.id) && r.flags?.dnd5e?.activity === activity.uuid)
      await r.delete().catch(() => undefined);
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
