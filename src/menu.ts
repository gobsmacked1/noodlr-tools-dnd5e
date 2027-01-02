// A creature's options on its turn, as plain data, and the check of a model's choice against them.
// Nothing here touches Foundry: snapshot.ts reads the sheet and the scene into these shapes. The same
// menu serves NPCs and the playtest's emulated characters, so both play by the same rules.
//
// The menu says what the creature *can* do — activities with uses left, targets it could reach
// this turn, as many attacks as its sheet gives it (rules.ts). Whether an attack hits, what a save does,
// what a condition means: Midi QoL and dnd5e decide, never this module.

import type { Shape } from "./area";
import { clash, roomFor, type Multi, type OptionFacts } from "./rules";

export type Timing = "action" | "bonus" | "other";

export interface ActivitySnap {
  /** Short key the model uses ("a1"). */
  key: string;
  uuid: string;
  label: string;
  timing: Timing;
  /** Feet; null when the activity has no reach to speak of (self, touch-less utilities). */
  rangeFt: number | null;
  /** dnd5e attack mode to use, when not the weapon's own default ("thrown", "offhand"). */
  mode?: string;
  /** A melee attack or touch: it needs a clear walk up to the target. */
  melee?: boolean;
  /** Needs a creature to target (attacks, single-target spells and heals). */
  targeted: boolean;
  /** How many creatures one use may target (an area or self has 0). */
  maxTargets: number;
  /** Whom it is meant for: enemies, allies (heals, buffs) or either. */
  aims: "enemy" | "ally" | "any";
  /** A short description from the sheet, so the model can judge what it does. */
  note: string;
  /** False for a weapon the creature is not proficient with (dnd5e's proficiency multiplier 0). */
  proficient?: boolean;
  /** Used up when used (a potion, a scroll). */
  consumable?: boolean;
  /** The item it comes from ("Scimitar"), and the feature that casts it ("Spellcasting"). */
  item?: string;
  via?: string;
  /** A weapon attack; a Light weapon; the extra attack made with a second one. */
  weapon?: boolean;
  light?: boolean;
  offhand?: boolean;
  /** Spends a spell slot; needs concentration; has few uses (a breath that must recharge). */
  slot?: boolean;
  concentration?: boolean;
  limited?: boolean;
  /** Conditions it can impose; it calls for a save and does no damage. */
  imposes?: string[];
  saveOnly?: boolean;
  /** Average damage of one use, for the careful default. */
  harm?: number;
  /** One use makes this many attacks (Eldritch Blast's beams). */
  volleys?: number;
  /** The only creature types it works on (Hold Person: humanoids). */
  only?: string[];
  /** It takes the one who uses it up to this far in an instant: beside a creature, or away from its foes. */
  teleportFt?: number;
  /** It calls a creature into the fight, or a force that strikes for its caster. */
  calls?: { name: string; rangeFt: number; force: boolean };
  /** A force that is there already strikes: it is brought up to the target first. */
  force?: boolean;
  /** It brings back the dead (Revivify), and does nothing for the living. */
  raises?: boolean;
  /** A mark or curse on an enemy (Hunter's Mark, Hex): laid before the attacks it helps. */
  mark?: boolean;
  /** A smite: only right after a hit with a melee weapon or fist, on whoever was hit. */
  afterHit?: boolean;
  /** An area: whom it would catch from here, best aimed (names), friends included. */
  area?: {
    shape: Shape;
    sizeFt: number;
    reachFt: number;
    /** How near it must stand to a foe, with nothing solid between, to be sure to catch it. */
    fromFt?: number;
    /** Feet to walk (around walls) to stand there; null: no way. Absent when not measured. */
    walkFt?: number | null;
    hits?: string[];
    spills?: string[];
  };
}

export interface CreatureSnap {
  name: string;
  uuid: string;
  side: "enemy" | "ally";
  distanceFt: number;
  /** A straight walk to it is clear of walls (false: seen through a window or invisible wall). */
  walkable?: boolean;
  /**
   * Per option key: feet to walk (around walls and enemies) to be able to use it on this creature,
   * 0 from where it stands, null when there is no way. Absent for an option not measured.
   */
  walkFt?: Record<string, number | null>;
  /** Midi QoL rates it as behind total cover from here for every option: nothing can target it. */
  totalCover?: boolean;
  /** Option keys Midi QoL would refuse on it for total cover (cover depends on the weapon or spell). */
  blocked?: string[];
  /** "unhurt", "hurt", "badly hurt", "down": what a creature can tell by looking. */
  state: string;
  /** How far above it (or, below 0, beneath it) the creature is, in feet. */
  aboveFt?: number;
  /** Dead, not just down (its state is "down" too): no healing helps it. */
  dead?: boolean;
  conditions: string[];
  /** Its creature type ("fey"). */
  type?: string;
  /** Its size ("Small", "Medium"…), when this creature's mind notices sizes. */
  size?: string;
  /** It casts spells, when this creature's mind notices that. */
  caster?: boolean;
  /** It may not be targeted this turn, and why (persuaded, distracted, charmed, or fixed on another). */
  untargetable?: string;
  /** There is a square this turn from which it and a friend have that foe between them. */
  flank?: boolean;
  /** This creature insists on fighting it. */
  insisted?: boolean;
  /** This creature is frightened of it: it will not move closer. */
  feared?: boolean;
}

export type CommonAction = "dash" | "disengage" | "hide";

export interface NpcSnap {
  name: string;
  /** Feet it can move this turn (what standing up costs already taken off). */
  speedFt: number;
  role: string;
  state: string;
  conditions: string[];
  activities: ActivitySnap[];
  /** Multiattack text when the sheet has one: lets one action make several attacks. */
  multiattack: string | null;
  /** How many attacks its action makes, and with what (a Multiattack, or a character's Extra Attack). */
  multi?: Multi | null;
  /** Common actions it may take as a bonus action (Nimble Escape, Cunning Action). */
  bonusMoves?: CommonAction[];
  /** Feet to the nearest square no enemy can see, or null: nowhere to hide. */
  hideFt?: number | null;
  /** The spell it is concentrating on. */
  concentrating?: string;
  /** With no enemy in view: which way the fighting is, and how far. */
  fighting?: { direction: string; feet: number };
  /** Boons of its own already at work on it (Rage): not offered again. */
  active?: string[];
  /** It starts its turn prone and stands up first. */
  stands?: boolean;
  /** It flies this turn. */
  flies?: boolean;
  /** The dangerous ground it stands on ("Wall of Fire"). */
  danger?: string;
  /** Weapons on the sheet it cannot use now (a bow behind a shield, no arrows): said, or it tries. */
  unusable?: string[];
  creatures: CreatureSnap[];
  /** Ways out of the fight it is offered this turn (morale.ts). */
  morale?: { flee: boolean; surrender: boolean; mercy: boolean };
  /** It has wits enough to hold an attack back for whoever comes (Ready). */
  canReady?: boolean;
  /** It may take the Help action (tier 3+, an ally in sight): on an enemy within 5 ft. */
  canHelp?: boolean;
}

/** The one whose turn it is, as a target of its own heals and boons. */
export const SELF = "yourself";

/** Standard actions every creature has, carried out without an activity on the sheet. */
export const STANDARD = ["dash", "disengage", "dodge", "hide"] as const;
export type Standard = (typeof STANDARD)[number];

/** Ways out of the fight, offered only when morale.ts allows them. */
export const YIELDS = ["flee", "surrender", "mercy"] as const;
export type Yield = (typeof YIELDS)[number];

export interface Use {
  /** An activity key, "multiattack", a standard action, or "none". */
  use: string;
  targets?: string[];
  /** Ready only: the option it holds back. */
  ready?: string;
  /** Multiattack only: the attacks it makes, in order. */
  attacks?: { use: string; targets?: string[] }[];
}

export interface Choice {
  move: { toward?: string; awayFrom?: string; when: "before" | "after" } | null;
  action: Use;
  bonus: Use | null;
  say: string;
  reason: string;
}

/** Within reach this turn: already in range, or in range after a move of up to `speedFt`. */
export function reachable(a: ActivitySnap, c: CreatureSnap, speedFt: number): boolean {
  if (a.rangeFt === null || c.untargetable) return false;
  const walk = c.walkFt?.[a.key];
  // Cover is rated from where it stands now; a melee attack is made after walking around the wall.
  if (a.melee && walk !== undefined) return walk !== null && walk <= speedFt;
  if (c.totalCover || c.blocked?.includes(a.key)) return false;
  if (walk !== undefined) return walk !== null && walk <= speedFt;
  if (a.melee && c.walkable === false) return false;
  return c.distanceFt <= a.rangeFt + speedFt;
}

function fits(a: ActivitySnap, c: CreatureSnap): boolean {
  if (a.only && !(c.type && a.only.includes(c.type))) return false;
  // Neither dnd5e nor Midi QoL stops healing on the dead: a Fighter with three failed death saves was
  // healed back into the fight, twice (2026-12-31).
  if (a.aims !== "enemy" && Boolean(c.dead) !== Boolean(a.raises)) return false;
  return a.aims === "any" || a.aims === c.side;
}

const factsOf = (a: ActivitySnap): OptionFacts => ({
  key: a.key,
  item: a.item ?? a.label,
  via: a.via,
  weapon: a.weapon,
  slot: a.slot,
  light: a.light,
  offhand: a.offhand,
});

const standing = (c: CreatureSnap) => c.state !== "down";

/** Whether an area can catch a foe this turn: from here, or after closing in. */
function areaOpen(a: ActivitySnap, npc: NpcSnap, budget: number): boolean {
  if (a.area?.hits?.length) return true;
  // By the walk, not the distance: a Hexer 30 ft from the Monk with a wall between lost its turn to a
  // Faerie Fire that could catch nobody (2026-12-30).
  const walk = a.area?.walkFt;
  // 0: in range already, and still no aim worth it (friends in the way).
  if (walk !== undefined) return walk !== null && walk > 0 && walk <= budget;
  return npc.creatures.some(
    (c) => c.side === "enemy" && standing(c) && c.distanceFt <= a.area!.reachFt + budget,
  );
}

/**
 * Attacks worth holding back (Ready): only when it can reach nobody with any of them this turn (user,
 * 2027-01-01: sparingly), and only ones that cost nothing.
 */
export function readyKeys(npc: NpcSnap): string[] {
  if (!npc.canReady) return [];
  const foes = npc.creatures.filter((c) => c.side === "enemy" && standing(c));
  if (!foes.length && !npc.fighting) return [];
  const attacks = npc.activities.filter(
    (a) =>
      a.timing === "action" &&
      a.aims !== "ally" &&
      (a.targeted || a.area) &&
      !a.afterHit &&
      !a.calls &&
      !a.teleportFt,
  );
  const open = (a: ActivitySnap) =>
    a.area ? areaOpen(a, npc, npc.speedFt) : foes.some((c) => reachable(a, c, npc.speedFt));
  if (attacks.some(open)) return [];
  return attacks
    .filter((a) => a.targeted && !a.slot && !a.limited && a.proficient !== false)
    .sort((a, b) => (b.harm ?? 0) - (a.harm ?? 0))
    .map((a) => a.key);
}

/**
 * Fill an action up to the attacks its sheet gives it: nobody with two attacks makes one. The rest go
 * with the same option on the same target while the sheet allows it, then with its next best.
 */
function fillAttacks(
  attacks: { use: string; targets?: string[] }[],
  npc: NpcSnap,
  budget: number,
  beside?: string,
): { use: string; targets?: string[] }[] {
  const multi = npc.multi;
  if (!multi) return attacks;
  const byKey = new Map(npc.activities.map((a) => [a.key, a]));
  const out = [...attacks];
  const facts = () => out.map((x) => factsOf(byKey.get(x.use)!));
  const others = npc.activities
    .filter(
      (a) => a.timing === "action" && a.targeted && a.aims !== "ally" && !a.limited && !a.slot,
    )
    .filter((a) => a.proficient !== false)
    .sort((a, b) => (b.harm ?? 0) - (a.harm ?? 0));
  while (out.length < multi.max) {
    const last = out[out.length - 1];
    const mark = last?.targets?.[0];
    const same = last ? byKey.get(last.use) : undefined;
    const target = npc.creatures.find((c) => c.name === mark);
    const next = [same, ...others].find(
      (a) =>
        a &&
        a.targeted &&
        !a.limited &&
        roomFor(multi, facts(), factsOf(a)) > 0 &&
        (target ? target.name === beside || reachable(a, target, budget) : false),
    );
    if (!next || !mark) break;
    out.push({ use: next.key, targets: [mark] });
  }
  return out;
}

/** Validate a parsed model reply against the menu. Throws an Error the model can be told. */
export function validateChoice(raw: any, npc: NpcSnap): Choice {
  const str = (v: unknown, cap: number) =>
    String(v ?? "")
      .trim()
      .slice(0, cap);
  const named = (n: unknown) => {
    const want = str(n, 80).toLowerCase();
    const c = npc.creatures.find((x) => x.name.toLowerCase() === want);
    if (!c) throw new Error(`"${n}" is not a creature you can see`);
    return c;
  };
  const byKey = new Map(npc.activities.map((a) => [a.key, a]));
  const said = (u: any) => str(u?.use, 80).toLowerCase();
  // It wrote the name instead of the key ("Longbow"), or chose the second Light weapon's extra attack for
  // its action: what it meant is plain, and asking again cost turns.
  const byName = (want: string, timing: Timing) => {
    const named = npc.activities.filter(
      (a) =>
        a.timing === timing &&
        [a.label, a.label.replace(/ \[[^\]]*\]$/, ""), a.item].some(
          (n) => n?.toLowerCase() === want,
        ),
    );
    return named[0];
  };
  const dashes =
    Number(said(raw?.action) === "dash") +
    Number(said(raw?.bonus) === "dash" && Boolean(npc.bonusMoves?.includes("dash")));
  const budget = npc.speedFt * (1 + dashes);

  // Teleporting next to someone first brings them within reach of whatever it does then.
  const jaunt = npc.activities.find(
    (a) =>
      a.timing === "bonus" &&
      a.teleportFt &&
      [a.key, a.label.toLowerCase(), a.item?.toLowerCase()].includes(said(raw?.bonus)),
  );
  const goal = str([raw?.bonus?.targets].flat()[0], 80).toLowerCase();
  const beside = jaunt ? npc.creatures.find((c) => c.name.toLowerCase() === goal)?.name : undefined;

  const checkHide = () => {
    if (npc.hideFt === undefined) return;
    if (npc.hideFt === null)
      throw new Error("there is nowhere to hide: every square in reach is in plain sight");
    if (npc.hideFt > budget) throw new Error("the nearest cover is too far away to hide this turn");
  };

  const checkUse = (u: any, timing: Timing, within = false): Use => {
    const use = said(u);
    if (!use || use === "none") return { use: "none" };
    if (timing === "action" && !within && (STANDARD as readonly string[]).includes(use)) {
      if (use === "hide") checkHide();
      return { use };
    }
    if (timing === "bonus" && npc.bonusMoves?.includes(use as CommonAction)) {
      if (use === "hide") checkHide();
      return { use };
    }
    if (timing === "action" && !within && use === "ready") {
      const keys = readyKeys(npc);
      if (!keys.length) throw new Error("there is no call to ready anything now");
      const want = String(u.ready ?? "")
        .trim()
        .toLowerCase();
      const key = keys.find(
        (k) => k.toLowerCase() === want || byKey.get(k)?.label.toLowerCase() === want,
      );
      return { use, ready: key ?? keys[0] };
    }
    if (timing === "action" && !within && use === "help") {
      if (!npc.canHelp) throw new Error("you cannot help anyone now");
      const t = named((Array.isArray(u.targets) ? u.targets : [u.targets])[0]);
      if (t.side !== "enemy" || t.distanceFt > 5 || t.untargetable)
        throw new Error("help needs an enemy within 5 feet");
      return { use, targets: [t.name] };
    }
    if (timing === "action" && !within && (YIELDS as readonly string[]).includes(use)) {
      if (!npc.morale?.[use as Yield]) throw new Error(`"${use}" is not open to you now`);
      return { use };
    }
    if (timing === "action" && !within && use === "multiattack") {
      if (!npc.multi) throw new Error("you have no Multiattack");
      const list = Array.isArray(u.attacks) ? u.attacks : [];
      if (!list.length) throw new Error("multiattack needs its attacks listed");
      if (list.length > npc.multi.max) throw new Error(`at most ${npc.multi.max} attacks`);
      const done: OptionFacts[] = [];
      const attacks = list.map((x: any) => {
        const one = checkUse(x, "action", true);
        const a = byKey.get(one.use);
        if (!a) throw new Error("multiattack is made of the attacks listed for it");
        if (roomFor(npc.multi!, done, factsOf(a)) <= 0)
          throw new Error(`your Multiattack has no (more) room for ${a.label}`);
        done.push(factsOf(a));
        return { use: one.use, ...(one.targets ? { targets: one.targets } : {}) };
      });
      return { use, attacks: fillAttacks(attacks, npc, budget, beside) };
    }
    // "a2: Greatsword", copied from the menu whole, means a2.
    const a = byKey.get(use) ?? byName(use, timing) ?? byKey.get(use.split(/[:\s]/)[0]);
    if (!a) throw new Error(`"${u?.use}" is not one of your options`);
    if (a.timing !== timing && a.offhand && timing === "action") {
      const first = npc.activities.find(
        (x) => x.timing === "action" && x.item === a.item && x.melee,
      );
      if (first && first.key !== a.key) return checkUse({ ...u, use: first.key }, timing, within);
    }
    if (a.timing !== timing)
      throw new Error(
        timing === "bonus"
          ? `${a.label} is an action, not a bonus action. To use it, give it as "action" in place of the one you chose. Your bonus actions: ${
              npc.activities
                .filter((x) => x.timing === "bonus")
                .map((x) => `${x.key} (${x.label})`)
                .join(", ") || "none"
            }; or leave the bonus out`
          : `${a.label} is not an action but a bonus action`,
      );
    if (a.area) {
      if (!areaOpen(a, npc, budget)) throw new Error(`${a.label} would catch nobody`);
      return { use: a.key };
    }
    if (a.teleportFt) {
      const to = [u.targets].flat().filter(Boolean)[0];
      if (!to || [SELF, "self", "me"].includes(str(to, 80).toLowerCase())) return { use: a.key };
      const c = named(to);
      if (c.distanceFt > a.teleportFt + 5)
        throw new Error(`${c.name} is too far away for ${a.label} (${a.teleportFt} ft)`);
      return { use: a.key, targets: [c.name] };
    }
    if (a.calls) {
      const at = [u.targets].flat().filter(Boolean)[0];
      if (!at || [SELF, "self", "me"].includes(str(at, 80).toLowerCase())) {
        if (a.calls.force) throw new Error(`${a.label} needs a foe to strike`);
        return { use: a.key };
      }
      const c = named(at);
      if (c.side !== "enemy" || !standing(c))
        throw new Error(`${a.label} is brought up beside a standing foe, or beside you`);
      if (c.distanceFt > a.calls.rangeFt + 5)
        throw new Error(`${c.name} is too far away for ${a.label} (${a.calls.rangeFt} ft)`);
      return { use: a.key, targets: [c.name] };
    }
    if (!a.targeted || a.afterHit) return { use: a.key };
    const check = (t: unknown): string => {
      const own = [SELF, "self", "me", npc.name.toLowerCase()];
      if (a.aims !== "enemy" && !a.raises && own.includes(str(t, 80).toLowerCase())) return SELF;
      const c = named(t);
      if (a.aims !== "enemy" && c.dead && !a.raises)
        throw new Error(`${c.name} is dead: ${a.label} cannot help`);
      if (!fits(a, c)) throw new Error(`${a.label} is not meant for ${c.name}`);
      if (a.aims === "enemy" && !standing(c)) throw new Error(`${c.name} is down already`);
      if (!reachable(a, c, budget) && !(c.name === beside && (a.rangeFt ?? 0) >= 5))
        throw new Error(`${c.name} is out of reach for ${a.label} this turn`);
      return c.name;
    };
    // Of several targets, those it can be used on: a Cleric's Mass Healing Word was refused for the one
    // behind a wall, with the fallen Fighter in plain view (2026-12-31).
    const targets: string[] = [];
    let wrong: unknown = null;
    for (const t of (Array.isArray(u.targets) ? u.targets : [u.targets]).filter(Boolean)) {
      try {
        targets.push(check(t));
      } catch (err) {
        wrong ??= err;
      }
    }
    if (!targets.length && wrong) throw wrong;
    if (!targets.length) throw new Error(`${a.label} needs a target`);
    if (a.maxTargets > 0 && targets.length > a.maxTargets)
      throw new Error(`${a.label} takes at most ${a.maxTargets} target(s)`);
    // One attack chosen where the sheet gives several: it makes them all.
    if (timing === "action" && !within && npc.multi && roomFor(npc.multi, [], factsOf(a)) > 0) {
      const attacks = fillAttacks([{ use: a.key, targets }], npc, budget, beside);
      if (attacks.length > 1) return { use: "multiattack", attacks };
    }
    return { use: a.key, targets };
  };

  let action = checkUse(raw?.action, "action");
  // Nobody stands idle in a fight: with nothing better to do, one guards oneself.
  if (action.use === "none" && npc.creatures.some((c) => c.side === "enemy" && standing(c)))
    action = { use: "dodge" };
  const bonus = raw?.bonus ? checkUse(raw.bonus, "bonus") : null;
  const parts = (action.attacks ?? [action])
    .map((x) => byKey.get(x.use))
    .filter((a): a is ActivitySnap => Boolean(a))
    .map(factsOf);
  const second = bonus ? byKey.get(bonus.use) : undefined;
  const wrong = clash(parts, second ? factsOf(second) : null);
  if (wrong) throw new Error(wrong);
  if (second?.afterHit) {
    const blow = (action.attacks ?? [action]).some((x) => {
      const a = byKey.get(x.use);
      return a?.weapon && a.melee;
    });
    if (!blow) throw new Error(`${second.label} needs a melee weapon attack first`);
  }
  let move: Choice["move"] = null;
  const m = raw?.move;
  if (m && (m.toward || m.away_from || m.awayFrom)) {
    const when = m.when === "after" ? "after" : "before";
    if (m.toward && named(m.toward).feared)
      throw new Error(`you are too frightened of ${named(m.toward).name} to move closer`);
    move = m.toward
      ? { toward: named(m.toward).name, when }
      : { awayFrom: named(m.away_from ?? m.awayFrom).name, when };
  }
  return {
    move,
    action,
    bonus: bonus?.use === "none" ? null : bonus,
    say: str(raw?.say, 160),
    reason: str(raw?.reason, 300),
  };
}

/**
 * A refused reply that gave a spell slot to both its action and its bonus action, where the bonus action brings
 * back a friend who is down: that one counts, with the best action that needs no slot. The attack used to be
 * kept instead, and a Rogue died in reach of the Cleric's Mass Healing Word (2027-01-01).
 */
function rescue(raw: any, npc: NpcSnap): Choice | null {
  const slotOf = (timing: string) =>
    npc.activities.some((a) => a.timing === timing && a.slot) ? timing : null;
  if (!raw?.bonus || !slotOf("action") || !slotOf("bonus")) return null;
  const free = {
    ...npc,
    activities: npc.activities.filter((a) => a.timing !== "action" || !a.slot),
  };
  const plan = fallbackChoice(free);
  for (const move of [raw.move ?? null, plan.move, null])
    try {
      const c = validateChoice({ ...raw, move, action: plan.action }, free);
      const spell = npc.activities.find((a) => a.key === c.bonus?.use);
      const saved = (c.bonus?.targets ?? []).some((n) =>
        npc.creatures.some((x) => x.name === n && x.side === "ally" && !standing(x) && !x.dead),
      );
      return spell?.slot && /^heals/.test(spell.note) && saved ? c : null;
    } catch {
      // Not with that move: the next.
    }
  return null;
}
/**
 * What is left of a refused reply when only its bonus action was at fault: the same turn without it, or
 * null. A Ranger twice lost a good action to a bonus action the rules did not allow (2026-12-31).
 */
export function withoutBonus(raw: any, npc: NpcSnap): Choice | null {
  const use = String(raw?.action?.use ?? "")
    .trim()
    .toLowerCase();
  if (!raw?.bonus || !use || use === "none") return null;
  const first = npc.activities.find(
    (a) => a.key.toLowerCase() === use || a.label.toLowerCase() === use,
  );
  const saving = first?.slot ? rescue(raw, npc) : null;
  if (saving) return saving;
  try {
    return validateChoice({ ...raw, bonus: null }, npc);
  } catch {
    return null;
  }
}

/**
 * The turn a careful default would take when the model cannot answer in time: an area that catches two
 * or more, else all the attacks it has on the nearest enemy it can reach (moving up first), else close
 * in, else dodge. A creature that shoots better than it strikes shoots.
 */
export function fallbackChoice(npc: NpcSnap): Choice {
  const none: Choice = {
    move: null,
    action: { use: "dodge" },
    bonus: null,
    say: "",
    reason: "fallback",
  };
  const enemies = npc.creatures
    .filter((c) => c.side === "enemy" && standing(c))
    .sort((a, b) => a.distanceFt - b.distanceFt);
  const strikes = (c: CreatureSnap) =>
    npc.activities.some(
      (a) =>
        a.timing === "action" && a.targeted && a.aims !== "ally" && reachable(a, c, npc.speedFt),
    );
  const nearest =
    enemies.find((c) => c.insisted && (strikes(c) || !c.totalCover)) ??
    enemies.find(strikes) ??
    enemies.find((c) => !c.totalCover && !c.untargetable) ??
    enemies[0];
  // Nobody in view, but it hears the fight: it goes there rather than guard itself where it stands.
  if (!nearest) return npc.fighting ? { ...none, action: { use: "dash" } } : none;
  const burst = npc.activities.find(
    (a) =>
      a.timing === "action" && a.area && (a.area.hits?.length ?? 0) >= 2 && !a.area.spills?.length,
  );
  if (burst) return { ...none, action: { use: burst.key } };
  const attacks = npc.activities.filter(
    (a) =>
      a.timing === "action" &&
      a.targeted &&
      a.aims !== "ally" &&
      reachable(a, nearest, npc.speedFt),
  );
  const fit = attacks.filter((a) => a.proficient !== false);
  const pool = fit.length ? fit : attacks;
  // The hardest hit; from where it stands rather than after a walk, when both hurt alike.
  const walkOf = (a: ActivitySnap) => nearest.walkFt?.[a.key] ?? 0;
  const attack = [...pool].sort(
    (a, b) => (b.harm ?? 0) - (a.harm ?? 0) || walkOf(a) - walkOf(b),
  )[0];
  if (attack) {
    const walk = nearest.walkFt?.[attack.key];
    const needsMove =
      walk !== undefined
        ? (walk ?? 0) > 0
        : attack.rangeFt !== null && nearest.distanceFt > attack.rangeFt;
    const one = { use: attack.key, targets: [nearest.name] };
    const all =
      npc.multi && roomFor(npc.multi, [], factsOf(attack)) > 0
        ? fillAttacks([one], npc, npc.speedFt)
        : [one];
    return {
      ...none,
      move: needsMove ? { toward: nearest.name, when: "before" } : null,
      action: all.length > 1 ? { use: "multiattack", attacks: all } : one,
    };
  }
  return { ...none, move: { toward: nearest.name, when: "before" }, action: { use: "dash" } };
}

const COMMON: Record<CommonAction, string> = {
  dash: "move up to your speed again",
  disengage: "nobody can strike at you as you move away this turn",
  hide: "get out of sight and hide (Stealth, DC 15)",
};

/** The menu as the model reads it. */
export function describeMenu(npc: NpcSnap): string {
  const lines: string[] = [];
  lines.push(
    `You are ${npc.name} (${npc.role}). You are ${npc.state}${npc.conditions.length ? `; conditions: ${npc.conditions.join(", ")}` : ""}. ${npc.speedFt ? `Speed ${npc.speedFt} ft${npc.stands ? " left after standing up from prone" : ""}.` : "You cannot move."}`,
  );
  if (npc.concentrating)
    lines.push(
      `You are concentrating on ${npc.concentrating}: another concentration spell would end it.`,
    );
  if (npc.flies)
    lines.push(
      "You fly: your walks go over creatures and bad ground, and a move away from someone takes you up as well, out of reach.",
    );
  if (npc.danger)
    lines.push(
      `You stand in danger (${npc.danger}): get out of it this turn, whatever else you do; any walk you take ends clear of it.`,
    );
  if (npc.active?.length) lines.push(`Already at work on you: ${npc.active.join(", ")}.`);
  lines.push("", "Creatures you can see (distance now):");
  for (const c of npc.creatures) {
    const looks = [
      c.size?.toLowerCase(),
      c.aboveFt ? `${Math.abs(c.aboveFt)} ft ${c.aboveFt > 0 ? "above" : "below"} you` : "",
      c.caster ? "casts spells" : "",
      c.flank ? "you can flank them this turn: advantage in melee" : "",
      c.insisted ? "you insist on fighting them" : "",
      c.untargetable ? `you will not target them: ${c.untargetable}` : "",
      c.feared ? "you are frightened of them: you will not move closer" : "",
      c.blocked?.length
        ? `a wall blocks ${c.blocked
            .map((k) => {
              const a = npc.activities.find((x) => x.key === k);
              return a ? `${a.label} (${k})` : k;
            })
            .join(", ")} at them: not a target for that from here`
        : "",
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(
      `- ${c.name} — ${c.side}${looks ? ` (${looks})` : ""}, ${c.distanceFt} ft, ${c.dead ? "dead" : c.state}${c.conditions.length ? `, ${c.conditions.join(", ")}` : ""}${c.totalCover ? " (behind total cover)" : c.walkable === false ? ((c.aboveFt ?? 0) > 5 ? " (in the air, out of reach of a blow from below)" : " (beyond a wall or window: no way to walk up to it)") : ""}`,
    );
  }
  if (!npc.creatures.length) lines.push("- none");
  if (npc.fighting)
    lines.push(
      `(No enemy in sight. The fighting is to the ${npc.fighting.direction}, about ${npc.fighting.feet} ft away: dash, with no move, runs towards it.)`,
    );
  const beside = npc.creatures.filter(
    (c) => c.side === "enemy" && standing(c) && c.distanceFt <= 5,
  );
  if (beside.length)
    lines.push(
      `(${beside.map((c) => c.name).join(", ")} can strike at you if you walk out of reach without disengaging, and spoils your aim with ranged attacks.)`,
    );
  const describe = (a: ActivitySnap): string => {
    const range = a.rangeFt === null || a.area ? "" : `, range ${a.rangeFt} ft`;
    const tgt =
      a.targeted && !a.afterHit
        ? `, targets ${a.maxTargets || "any number of"} ${a.aims === "any" ? "creature" : a.aims}(s)`
        : "";
    const traits = [
      a.proficient === false ? "not proficient" : "",
      a.only ? `works only on: ${a.only.join(", ")}` : "",
      a.imposes?.length ? `can leave them ${a.imposes.join(", ").toLowerCase()}` : "",
      a.slot ? "uses a spell slot" : "",
      a.concentration ? "concentration" : "",
      a.offhand ? "only after an attack with another Light weapon" : "",
      a.volleys ? `${a.volleys} attacks in one casting` : "",
      a.afterHit
        ? "with a melee weapon attack this turn: strikes whoever it hits, kept if it misses"
        : "",
    ].filter(Boolean);
    const head = `- ${a.key}: ${a.label}${traits.length ? ` (${traits.join("; ")})` : ""}${range}${tgt}${a.note ? ` — ${a.note}` : ""}`;
    if (a.calls)
      return a.calls.force
        ? `${head} — appears beside a foe within ${a.calls.rangeFt} ft (targets: that foe) and strikes at once; then again each turn, as a bonus action`
        : `${head} — calls ${a.calls.name} to fight for you, beside a foe within ${a.calls.rangeFt} ft (targets: that foe) or, without one, beside you; its turn comes right after yours`;
    if (a.teleportFt)
      return `${head} — teleports you up to ${a.teleportFt} ft, to where you can see; nobody strikes at you as you go. Targets: a creature, to appear beside it before your action; or nobody, to get away from your foes after it`;
    if (a.area) {
      const what = `${a.area.sizeFt}-ft ${a.area.shape}, aimed for you, no target needed`;
      const now = a.area.hits?.length
        ? `would catch ${a.area.hits.join(", ")}${a.area.spills?.length ? `, but also your allies ${a.area.spills.join(", ")}` : ""}`
        : areaOpen(a, npc, npc.speedFt)
          ? `catches nobody from here, but you can walk close enough${a.area.walkFt ? ` (${a.area.walkFt} ft)` : ""}`
          : "nobody in reach this turn";
      return `${head} — ${what} — ${now}`;
    }
    const walled = a.targeted
      ? npc.creatures.filter((c) => !c.totalCover && c.blocked?.includes(a.key)).map((c) => c.name)
      : [];
    // Who it can be used on this turn, worked out here: the model used to guess at reach.
    const measured =
      a.targeted && npc.creatures.some((c) => fits(a, c) && c.walkFt?.[a.key] !== undefined);
    if (measured) {
      const who = npc.creatures
        .filter(
          (c) => fits(a, c) && (a.aims === "ally" || standing(c)) && reachable(a, c, npc.speedFt),
        )
        .map((c) => {
          const ft = c.walkFt?.[a.key];
          return ft ? `${c.name} (after walking ${ft} ft)` : c.name;
        });
      if (a.aims === "ally" && !a.raises) who.unshift(SELF);
      return `${head} — ${who.length ? `can be used on: ${who.join(", ")}` : "nobody in reach this turn"}`;
    }
    return `${head}${walled.length ? ` — a wall blocks it at ${walled.join(", ")}` : ""}`;
  };
  const list = (t: Timing) => npc.activities.filter((a) => a.timing === t).map(describe);
  lines.push("", "Actions (one per turn):", ...list("action"));
  if (
    !npc.activities.some(
      (a) => a.timing === "action" && (a.targeted || a.area) && a.aims !== "ally",
    )
  )
    lines.push("- (no attack you can make: nothing in reach to use, or no ammunition)");
  if (npc.multi) {
    const caps = npc.multi.caps
      ? Object.entries(npc.multi.caps)
          .map(([n, k]) => `${n} up to ${k}`)
          .join(", ")
      : "with any weapon";
    lines.push(
      `- multiattack: ${npc.multi.max} in one action (${caps}); the targets may differ${npc.multiattack ? `. ${npc.multiattack}` : ""}`,
    );
  }
  if (npc.unusable?.length) lines.push(`- (not usable now: ${npc.unusable.join(", ")})`);
  const cover =
    npc.hideFt === undefined
      ? "try to hide (a Stealth roll)"
      : npc.hideFt === null || npc.hideFt > npc.speedFt
        ? null
        : `${COMMON.hide}${npc.hideFt ? `, behind cover ${npc.hideFt} ft away` : ", you are out of their sight here"}`;
  lines.push(
    "- dash: move up to twice your speed this turn",
    `- disengage: ${COMMON.disengage}`,
    "- dodge: take the Dodge action",
  );
  if (cover) lines.push(`- hide: ${cover}`);
  const holds = readyKeys(npc);
  if (holds.length)
    lines.push(
      `- ready: you can reach nobody now: hold an attack back for the first foe who comes within its range, as your reaction ("ready": ${holds.join(" or ")})`,
    );
  if (npc.canHelp)
    lines.push(
      "- help: feint at an enemy within 5 ft (targets: that enemy) so your allies' next attack on it has advantage",
    );
  if (npc.morale?.flee)
    lines.push(
      "- flee: give up the fight and run for the edge of the area (you will not attack again)",
    );
  if (npc.morale?.surrender)
    lines.push(
      "- surrender: lay down your arms and yield to your foes (they take your belongings)",
    );
  if (npc.morale?.mercy)
    lines.push(
      "- mercy: your foes have stopped fighting: spare them, taking their weapons, armour and coin",
    );
  const bonus = list("bonus");
  for (const k of npc.bonusMoves ?? [])
    if (k !== "hide") bonus.push(`- ${k}: ${COMMON[k]}`);
    else if (cover) bonus.push(`- hide: ${cover}`);
  // Said where the choice is made: casters gave a slot to both, turn after turn, and were asked again.
  const slots = (timing: string) => npc.activities.some((a) => a.slot && a.timing === timing);
  const both = slots("action") && slots("bonus");
  lines.push(
    "",
    `Bonus actions (at most one${both ? "; if your action uses a spell slot, only one that does not" : ""}):`,
    ...(bonus.length ? bonus : ["- none"]),
  );
  return lines.join("\n");
}
