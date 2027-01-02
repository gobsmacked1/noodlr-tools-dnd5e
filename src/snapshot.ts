// What a creature sees and can do on its turn, as the menu's plain shapes (menu.ts): its options from the
// sheet (sheet.ts), whom it perceives and how far each is to walk, where it could hide, whom its areas
// would catch. Everything is read, nothing is changed.

import { isForceToken } from "./summons";
import { bestAim, type Aim, type Area, type Point, type Target } from "./area";
import { MODULE_ID } from "./constants";
import { gapFt } from "./help";
import { advise } from "./doctrine";
import { SELF, type ActivitySnap, type CreatureSnap, type NpcSnap } from "./menu";
import { moraleOptions, type Nature } from "./morale";
import { feetToCover, feetToStrike, flankSquare, groundOf } from "./party/battle";
import { heightOf } from "./party/motion";
import { stands } from "./reach";
import { classify, type Role } from "./roles";
import { areaOf, onlyOn, readSheet, typeOf, type MidiConfig, type SheetOption } from "./sheet";
import { speedOf, tierFor, tierInfo, type Tier } from "./tiers";

export {
  blockedByShield,
  canFireUnattended,
  hasResources,
  isFollowUpStep,
  isHelperActivity,
  rangedForm,
} from "./sheet";
export { sheetText as plain } from "./prose";

export interface Snapshot {
  npc: NpcSnap;
  token: any;
  /** Options by key: the activity, and the feature that casts and pays for a stat block's spell. */
  options: Map<string, SheetOption>;
  creatures: Map<string, any>;
  role: Role;
  support: boolean;
  tactics: string;
  tier: Tier;
  nature: Nature;
  /** The same creature read afresh, from where it stands now. */
  again: () => Snapshot | null;
}

/** The creature's tier and nature, from its sheet (dnd5e paths, omitted when absent). */
export function natureOf(actor: any): Nature {
  const sys = actor?.system ?? {};
  return {
    tier: tierFor(Number(sys.abilities?.int?.value)),
    type: String(sys.details?.type?.value ?? "").toLowerCase(),
    alignment: String(sys.details?.alignment ?? ""),
    hp: sys.attributes?.hp,
  };
}

/** Its role in a fight, read from its sheet, or as the Gamemaster set it on the token or actor. */
export function roleOf(token: any): { role: Role; support: boolean; set: boolean } {
  const actor = token?.actor;
  const set = token?.flags?.[MODULE_ID]?.role ?? actor?.flags?.[MODULE_ID]?.role;
  const read = classify(readSheet(actor).facts);
  return set?.role ? { role: set.role, support: read.support, set: true } : { ...read, set: false };
}

/** It casts spells: spell items, or a spell slot with charges left. */
export function castsSpells(actor: any): boolean {
  if (
    [...(actor?.items ?? [])].some((i: any) => i.type === "spell" && Number(i.system?.level) >= 0)
  )
    return true;
  const spells = actor?.system?.spells ?? {};
  return Object.values(spells).some((s: any) => Number(s?.max) > 0);
}

/** dnd5e's size label ("Medium"), or "" when the sheet has none. */
function sizeLabel(actor: any): string {
  const key = actor?.system?.traits?.size;
  return key ? String(CONFIG.DND5E?.actorSizes?.[key]?.label ?? key) : "";
}

/** What anyone can tell by looking at a creature. */
export function healthState(hp: { value?: number; max?: number } | undefined): string {
  const max = Number(hp?.max) || 0;
  const value = Number(hp?.value) || 0;
  if (!max) return "unhurt";
  if (value <= 0) return "down";
  if (value < max / 2) return "badly hurt";
  return value < max ? "hurt" : "unhurt";
}

/** Dead, not just down: marked so, or at 0 hit points with three failed death saves. */
export function isDead(actor: any): boolean {
  const { hp, death } = actor?.system?.attributes ?? {};
  if (actor?.statuses?.has?.("dead")) return true;
  return Number(hp?.max) > 0 && !(Number(hp?.value) > 0) && Number(death?.failure) >= 3;
}

/** The creature's dnd5e conditions and statuses (other modules' markers left out), by name. */
function statusNames(actor: any): string[] {
  const effects = (CONFIG.statusEffects ?? []) as any[];
  const dnd = { ...(CONFIG.DND5E?.conditionTypes ?? {}), ...(CONFIG.DND5E?.statusEffects ?? {}) };
  return [...(actor?.statuses ?? [])]
    .filter((id: string) => id in dnd)
    .map((id: string) => {
      const s = effects.find((e) => e.id === id);
      return s ? game.i18n.localize(s.name) : id;
    });
}

/**
 * Whether Midi QoL rates `target` as behind total cover from `attacker` (its own cover rules, e.g.
 * Simple Cover 5e): Midi then refuses any use on it without starting a workflow. False without Midi.
 * Two tests, because Midi has two: the cover bonus, and its range check, which measures through
 * walls its own way ("walls block range") and refused the Hobgoblin Captain's longbow six turns
 * running where the cover bonus saw no total cover.
 */
export function totalCover(attacker: any, target: any, activity?: any): boolean {
  const midi = (globalThis as any).MidiQOL;
  if (!midi || !attacker || !target) return false;
  try {
    if (midi.computeCoverBonus?.(attacker, target, activity) === Infinity) return true;
  } catch {
    // fall through to the range check
  }
  // The range check's wall test is `getDistance` with these options; -1 is "blocked". (Its public
  // wrapper, checkActivityRange, drops the reason, so it cannot tell a wall from a long shot.)
  if (typeof midi.getDistance !== "function") return false;
  try {
    const rules = (game.settings.get("midi-qol", "ConfigSettings") as any)?.optionalRules ?? {};
    const ignore = Boolean(activity?.midiProperties?.ignoreFullCover);
    if (!rules.wallsBlockRange || rules.wallsBlockRange === "none" || ignore) return false;
    return midi.getDistance(attacker, target, { wallsBlock: true, includeCover: true }) === -1;
  } catch {
    return false;
  }
}

const compass = (from: Point, to: Point): string => {
  const deg = ((Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI + 360) % 360;
  const WAYS = ["east", "south-east", "south", "south-west", "west", "north-west", "north"];
  return [...WAYS, "north-east"][Math.round(deg / 45) % 8];
};

/** The middle of a token in feet, from where it stands. */
function feetPoint(doc: any): Point {
  const g = Number(doc.parent?.grid?.size) || 100;
  const ft = Number(doc.parent?.grid?.distance) || 5;
  const s = stands(doc);
  return { x: ((s.x + (s.width * g) / 2) / g) * ft, y: ((s.y + (s.height * g) / 2) / g) * ft };
}

export interface Aimed {
  aim: Aim;
  area: Area;
  hits: any[];
}

/**
 * Where to put an area so that it catches the most foes and the fewest friends, from where the creature
 * stands now, among the tokens it perceives. Null when it would catch no foe.
 */
export function aimArea(token: any, activity: any, others: any[]): Aimed | null {
  const read = areaOf(activity);
  if (!read) return null;
  const mine = Number(token.disposition);
  const only = onlyOn(activity.item, activity);
  const targets: Target[] = [];
  const byId = new Map<string, any>();
  for (const t of others) {
    if (Number(t.actor?.system?.attributes?.hp?.value) <= 0) continue;
    if (only && !only.includes(typeOf(t.actor))) continue;
    const d = Number(t.disposition);
    byId.set(t.id, t);
    // A friend caught counts double against it; a bystander is worth sparing too.
    targets.push({ id: t.id, at: feetPoint(t), worth: d * mine < 0 ? 1 : d === mine ? -2 : -1 });
  }
  const self = feetPoint(token);
  // It is in its own blast unless the area starts from it.
  if (read.range > 0) targets.push({ id: token.id, at: self, worth: -2 });
  const g = Number(token.parent?.grid?.size) || 100;
  const ft = Number(token.parent?.grid?.distance) || 5;
  const px = (p: Point) => ({ x: (p.x / ft) * g, y: (p.y / ft) * g });
  const move = (CONFIG as any).Canvas?.polygonBackends?.move;
  const clear = (a: Point, b: Point) =>
    !move?.testCollision?.(px(a), px(b), { type: "move", mode: "any" });
  const best = bestAim(read, self, targets, clear, ((Number(token.width) || 1) * ft) / 2);
  if (!best) return null;
  return {
    aim: best.aim,
    area: read,
    hits: best.hits.map((id) => byId.get(id) ?? token).filter(Boolean),
  };
}

/**
 * The foe an area could be brought to bear on with the shortest walk, and that walk in feet: within
 * `fromFt` of it with nothing solid between. Null when there is no such place.
 */
export function walkForArea(
  ground: NonNullable<ReturnType<typeof groundOf>>,
  token: any,
  fromFt: number,
  others: any[],
): { foe: any; feet: number } | null {
  let best: { foe: any; feet: number } | null = null;
  for (const foe of others) {
    if (!(Number(foe.disposition) * Number(token.disposition) < 0)) continue;
    if (!(Number(foe.actor?.system?.attributes?.hp?.value) > 0)) continue;
    const feet = feetToStrike(ground, foe, fromFt, true);
    if (feet !== null && (!best || feet < best.feet)) best = { foe, feet };
  }
  return best;
}

/** The Foundry token of the creature an effect comes from ("frightened of", "charmed by"). */
function sourceOf(actor: any, status: string, tokens: any[]): Set<string> {
  const out = new Set<string>();
  for (const e of actor?.effects ?? []) {
    if (!e.active || !e.statuses?.has?.(status) || !e.origin) continue;
    const origin = String(e.origin);
    for (const t of tokens)
      if (origin.startsWith(t.uuid) || (t.actor?.uuid && origin.startsWith(t.actor.uuid)))
        out.add(t.id);
  }
  return out;
}

export interface SnapshotOptions {
  partyStoodDown?: boolean;
  yields?: boolean;
  /** An activity whose slot has been spent already (a readied spell). */
  paid?: string;
  /** What the one who chooses calls a creature (a player does not know every name). */
  nameOf?: (token: any) => string;
}

/**
 * The menu for `combatant`'s turn, or null when there is nothing to offer (no token or actor on
 * the canvas). `perceives` is noodlr's detection test.
 */
export function snapshot(
  combatant: any,
  perceives: (a: any, b: any) => boolean,
  opts: SnapshotOptions = {},
): Snapshot | null {
  const token = combatant?.token;
  const actor = combatant?.actor;
  const scene = token?.parent;
  if (!token?.object || !actor || !scene) return null;
  const sys = actor.system ?? {};
  const nature = natureOf(actor);
  const tier = tierInfo(nature.tier);
  const isCharacter = actor.type === "character";
  const g = Number(scene.grid?.size) || 100;
  const gridFt = Number(scene.grid?.distance) || 5;

  let midi: MidiConfig = {};
  try {
    midi = game.settings.get("midi-qol", "ConfigSettings") ?? {};
  } catch {
    // Midi absent: NPC turns never get this far without it.
  }
  const sheet = readSheet(actor, { midi, items: isCharacter || tier.items, paid: opts.paid });
  const options = new Map(sheet.options.map((x) => [x.snap.key, x]));
  const snaps: ActivitySnap[] = sheet.options.map((x) => x.snap);

  // Prone, it stands up first: half its speed (2024). It used to fight lying down, or walk that way.
  const full = speedOf(actor);
  const prone = Boolean(actor.statuses?.has?.("prone")) && full > 0;
  const speedFt = prone ? Math.floor(full / 2 / gridFt) * gridFt : full;

  // Creatures it perceives: allies share its disposition, enemies are on the other side.
  // Cover depends on the weapon or spell (Midi QoL with Simple Cover 5e rated a longbow shot as
  // total cover where the first, melee, attack was not): test each targeted option.
  const targetedKeys = snaps.filter((s) => s.targeted).map((s) => s.key);
  const mine = token.disposition;
  const center = token.object.center;
  const ground = groundOf(token);
  const size = (t: any) => Math.max(Number(t.width) || 1, Number(t.height) || 1);
  const seen = (canvas.tokens?.placeables ?? []).filter(
    (t: any) =>
      t.document !== token &&
      !t.document.hidden &&
      t.actor &&
      // A Spiritual Weapon is nobody to strike at or to heal.
      !isForceToken(t.document) &&
      perceives(token, t.document),
  );
  const rows = seen
    .map((t: any) => {
      const d = t.document.disposition;
      // Not a side: neutral or secret creatures, and what is no creature (a chest has no hit points).
      if (d === (CONST.TOKEN_DISPOSITIONS?.SECRET ?? -2)) return null;
      if (!(Number(t.actor.system?.attributes?.hp?.max) > 0)) return null;
      const side = d === mine ? "ally" : d * mine < 0 ? "enemy" : null;
      if (!side) return null;
      // Centre to centre by the scene's own diagonal rule, less the creatures' extra size.
      const high = (x: any) => Number(x.document._source?.elevation ?? x.document.elevation) || 0;
      const measured = canvas.grid?.measurePath?.([
        { x: center.x, y: center.y, elevation: high(token.object) },
        { x: t.center.x, y: t.center.y, elevation: high(t) },
      ])?.distance;
      const centreFt = Number.isFinite(measured)
        ? measured
        : (Math.hypot(t.center.x - center.x, t.center.y - center.y) / g) * gridFt;
      const ft = Math.max(
        gridFt,
        Math.round(centreFt - ((size(token) + size(t.document)) / 2 - 1) * gridFt),
      );
      // What it would have to walk, around walls and enemies, to use each option on this creature.
      const walkFt: Record<string, number | null> = {};
      if (ground)
        for (const s of snaps)
          if (s.targeted && s.rangeFt !== null)
            walkFt[s.key] = feetToStrike(ground, t.document, s.rangeFt, Boolean(s.melee));
      // A window or invisible wall lets it see a creature it cannot walk up to.
      const walkable = ground
        ? feetToStrike(ground, t.document, gridFt, true) !== null
        : !CONFIG.Canvas?.polygonBackends?.move?.testCollision?.(center, t.center, {
            type: "move",
            mode: "any",
          });
      const blocked = targetedKeys.filter((k) =>
        totalCover(token.object, t, options.get(k)?.activity),
      );
      const all = targetedKeys.length > 0 && blocked.length === targetedKeys.length;
      return { t, side, ft, walkable, walkFt, totalCover: all, blocked };
    })
    .filter(Boolean)
    .sort((a: any, b: any) => a.ft - b.ft);
  // Limits set by the party's skill actions (effects.ts): whom it may not target this turn, whom it
  // insists on, whom it fears; and by the rules: no attack on who charmed it, no step towards its fear.
  const tf = token.flags?.[MODULE_ID] ?? {};
  const noTarget = (tf.noTarget ?? {}) as Record<string, unknown>;
  const insist = tf.insistOn?.pc as string | undefined;
  const insistHere = Boolean(
    insist &&
    rows.some((r: any) => r.t.document.id === insist && r.side === "enemy" && !r.totalCover),
  );
  const docs = rows.map((r: any) => r.t.document);
  const charmers = sourceOf(actor, "charmed", docs);
  const terrors = sourceOf(actor, "frightened", docs);
  const callIt = (t: any): string => opts.nameOf?.(t.document) ?? t.name;
  const creatures = new Map<string, any>([[SELF, token]]);
  const count = new Map<string, number>();
  const creatureSnaps: CreatureSnap[] = rows.map((r: any) => {
    const id = r.t.document.id;
    const called = callIt(r.t);
    const untargetable =
      id in noTarget
        ? "you have been talked out of it, distracted or charmed"
        : charmers.has(id)
          ? "you are charmed by them"
          : insistHere && r.side === "enemy" && id !== insist
            ? "you are set on someone else"
            : undefined;
    const n = (count.get(called) ?? 0) + 1;
    count.set(called, n);
    const name =
      rows.filter((x: any) => callIt(x.t) === called).length > 1 ? `${called} ${n}` : called;
    creatures.set(name, r.t.document);
    return {
      name,
      uuid: r.t.document.uuid,
      side: r.side,
      distanceFt: r.ft,
      walkable: r.walkable,
      walkFt: ground ? r.walkFt : undefined,
      totalCover: r.totalCover || undefined,
      blocked: !r.totalCover && r.blocked.length ? r.blocked : undefined,
      state: healthState(r.t.actor.system?.attributes?.hp),
      dead: isDead(r.t.actor) || undefined,
      aboveFt: Math.round(heightOf(r.t.document) - heightOf(token)) || undefined,
      conditions: statusNames(r.t.actor),
      type: typeOf(r.t.actor),
      untargetable,
      flank:
        (r.side === "enemy" &&
          ground &&
          snaps.some((s) => s.melee && s.timing === "action" && (s.rangeFt ?? 99) <= 5) &&
          Number(r.t.actor.system?.attributes?.hp?.value) > 0 &&
          flankSquare(ground, r.t.document, Math.floor(speedFt / gridFt)) !== null) ||
        undefined,
      insisted: insistHere && id === insist ? true : undefined,
      feared:
        (tf.afraidOf === id && actor.statuses?.has?.("frightened")) || terrors.has(id)
          ? true
          : undefined,
      size: tier.sizes || isCharacter ? sizeLabel(r.t.actor) || undefined : undefined,
      caster:
        (tier.casters || isCharacter) && r.side === "enemy"
          ? castsSpells(r.t.actor) || undefined
          : r.side === "ally"
            ? castsSpells(r.t.actor) || undefined
            : undefined,
    };
  });

  // Whom each area would catch from here, by the names in the menu.
  const nameById = new Map([...creatures].map(([n, t]) => [t.id, n]));
  for (const { snap, activity } of sheet.options) {
    if (!snap.area) continue;
    const aimed = aimArea(token, activity, docs);
    if (!aimed) {
      if (ground)
        snap.area.walkFt = walkForArea(ground, token, snap.area.fromFt ?? 5, docs)?.feet ?? null;
      continue;
    }
    const named = (enemy: boolean) =>
      aimed.hits
        .filter((t) => Number(t.disposition) * Number(mine) < 0 === enemy)
        .map((t) => nameById.get(t.id) ?? t.name);
    snap.area.hits = named(true);
    snap.area.spills = named(false);
  }

  // Hiding takes a place out of every standing enemy's sight, whether it sees them or not.
  const combat = combatant.parent ?? combatant.combat;
  const watchers = [...(combat?.combatants ?? [])]
    .map((c: any) => c.token)
    .filter((t: any) => t?.actor && Number(t.disposition) * Number(mine) < 0)
    .filter((t: any) => Number(t.actor.system?.attributes?.hp?.value) > 0);
  const dashes = sheet.bonusMoves.includes("dash") ? 2 : 1;
  const hideFt =
    ground && watchers.length ? feetToCover(ground, watchers, speedFt * dashes) : undefined;

  // An option that works on none of the enemies in view (Turn Undead against goblins) is left out.
  const usable = snaps.filter(
    (s) =>
      !s.only ||
      creatureSnaps.some((c) => c.side === "enemy" && c.type && s.only!.includes(c.type)),
  );
  // With no enemy in view it still hears where the fight is: a Fighter ran to and fro for thirteen rounds
  // (2026-12-31), because nothing told him.
  const inView = creatureSnaps.some((c) => c.side === "enemy" && c.state !== "down");
  const away = inView
    ? undefined
    : watchers
        .map((t: any) => ({ t, ft: gapFt(token, t) }))
        .sort((a: any, b: any) => a.ft - b.ft)[0];
  const fighting = away
    ? { direction: compass(feetPoint(token), feetPoint(away.t)), feet: away.ft }
    : undefined;

  const set = roleOf(token);
  const { role, support } = set;
  const spell = [...(actor.concentration?.items ?? [])][0]?.name;
  const npc: NpcSnap = {
    name: token.name,
    speedFt,
    role: support ? `${role}, support` : role,
    state: healthState(sys.attributes?.hp),
    conditions: statusNames(actor),
    activities: usable,
    fighting,
    multiattack: sheet.multiText,
    multi: sheet.multi,
    bonusMoves: sheet.bonusMoves,
    hideFt: hideFt === null ? null : hideFt,
    concentrating: spell || undefined,
    active: sheet.active.length ? sheet.active : undefined,
    stands: prone || undefined,
    danger: ground?.danger ?? undefined,
    flies: ground?.motion.fly || undefined,
    unusable: sheet.unusable,
    creatures: creatureSnaps,
    canReady: isCharacter || tier.tier >= 3,
    canHelp:
      (isCharacter || tier.items) &&
      creatureSnaps.some((c) => c.side === "ally") &&
      creatureSnaps.some((c) => c.side === "enemy" && c.distanceFt <= 5 && !c.untargetable),
    morale:
      opts.yields === false
        ? { flee: false, surrender: false, mercy: false }
        : moraleOptions(nature, Boolean(opts.partyStoodDown)),
  };
  return {
    npc,
    token,
    options,
    creatures,
    role,
    support,
    tactics: advise(role, support, npc).join(" "),
    tier,
    nature,
    again: () => snapshot(combatant, perceives, opts),
  };
}
