// What the ground costs, and where it hurts (user, 2027-01-01). Difficult terrain is asked of the map's own
// regions, as Foundry and dnd5e price a step; danger is judged here, since nothing in either says "stay
// out": the lasting area of a harmful spell (a Wall of Fire, a Cloudkill), or a region named for what it
// does (lava, spikes, a pit). Creatures know their own ground; a character knows what its player can see.

import type { Cell } from "./grid";
import { motionOf } from "./motion";

/** What a dangerous square is worth avoiding, in squares of detour. */
export const RISK = 6;

const HARMFUL =
  /\b(lava|magma|fire|flames?|burning|acid|spikes?|caltrops|pit|chasm|poison(ous)?|toxic|thorns?|brambles|razor\w*|traps?|hazard(ous)?|danger(ous)?)\b/i;
/** Areas whose caster picks whom they harm: its own side is safe in them. */
const SPARES =
  /^(spirit guardians|conjure (animals|celestial|woodland beings|minor elementals))\b/i;
/** Creatures with no fear of harm: they walk through it. */
const FEARLESS = ["undead", "construct", "ooze", "plant"];

export interface AreaFacts {
  name: string;
  /** From a spell or ability: what it does, and whom it is for. */
  harms?: boolean;
  affects?: string;
  sameSide?: boolean;
  /** Damage types it deals. */
  types?: string[];
}

export interface WalkerFacts {
  int: number;
  type: string;
  immune: string[];
}

/** Whether `who` should keep out of this area (pure). */
export function dangerous(area: AreaFacts, who: WalkerFacts): boolean {
  if (who.int <= 5 && FEARLESS.includes(who.type)) return false;
  if (area.harms === undefined) return HARMFUL.test(area.name);
  if (!area.harms) return false;
  if (area.sameSide && (area.affects === "enemy" || SPARES.test(area.name))) return false;
  if (!area.sameSide && area.affects === "ally") return false;
  return !(area.types?.length && area.types.every((t) => who.immune.includes(t)));
}

/** A region as far as walking goes. */
export interface Patch {
  name: string;
  holds(x: number, y: number): boolean;
  effects: any[];
  danger: boolean;
}

const listOf = (x: any): any[] => [...(x?.values?.() ?? x ?? [])];

function areaFacts(region: any, doc: any): AreaFacts {
  const uuid = region.flags?.dnd5e?.activity;
  const activity = uuid ? (globalThis as any).fromUuidSync?.(uuid, { strict: false }) : null;
  if (!activity) return { name: String(region.name ?? "") };
  const parts = listOf(activity.damage?.parts);
  const side = (a: any): number =>
    a?.hasPlayerOwner ? 1 : Number(a?.token?.disposition ?? a?.prototypeToken?.disposition ?? 0);
  return {
    name: String(activity.item?.name ?? region.name ?? ""),
    harms: activity.type !== "heal" && (parts.length > 0 || activity.type === "save"),
    affects: String(activity.target?.affects?.type ?? ""),
    sameSide: side(activity.actor) === (doc.actor?.hasPlayerOwner ? 1 : Number(doc.disposition)),
    types: parts.flatMap((p: any) => listOf(p?.types).map(String)),
  };
}

/** How a creature goes, as far as the ground matters to it. */
export interface Gait {
  /** Above it: what lies on the ground is nothing to it. */
  aloft?: boolean;
  swims?: boolean;
  climbs?: boolean;
  clings?: boolean;
}

/** Whether rough ground of these kinds is none to it: water to a swimmer, rocks to a climber (pure). */
export function atHome(types: string[], gait: Gait): boolean {
  if (gait.aloft) return true;
  const easy = [
    ...(gait.swims ? ["liquid"] : []),
    ...(gait.climbs ? ["slope", "rocks"] : []),
    ...(gait.clings ? ["web"] : []),
  ];
  return types.length > 0 && types.every((t) => easy.includes(t));
}

const gaitOf = (doc: any): Gait => {
  const m = doc?.actor?.system?.attributes?.movement ?? {};
  const has = (k: string) => Number(m.speeds?.[k] ?? m[k]) > 0;
  const move = motionOf(doc);
  return { aloft: move.fly, swims: has("swim"), climbs: has("climb"), clings: move.clings };
};

/** The regions of its scene that matter to this creature's walk, at the height it stands. */
export function patchesFor(doc: any, gait: Gait = gaitOf(doc)): Patch[] {
  const scene = doc?.parent;
  const V = (globalThis as any).CONST?.REGION_VISIBILITY ?? {};
  const sys = doc?.actor?.system ?? {};
  const who: WalkerFacts = {
    int: Number(sys.abilities?.int?.value ?? 10),
    type: String(sys.details?.type?.value ?? ""),
    immune: listOf(sys.traits?.di?.value).map(String),
  };
  const isPc = Boolean(doc?.actor?.hasPlayerOwner);
  const elevation = Number(doc?._source?.elevation ?? doc?.elevation) || 0;
  const out: Patch[] = [];
  for (const r of scene?.regions ?? []) {
    // Gambit's opportunity-attack areas, and an aura of its own, are no ground.
    if (/ OA Region$/.test(String(r.name ?? "")) || r.attachment?.token?.id === doc.id) continue;
    const effects: any[] = [];
    for (const b of r.behaviors ?? []) {
      if (b.disabled) continue;
      if (b.type === "dnd5e.difficultTerrain" && atHome(listOf(b.system?.types).map(String), gait))
        continue;
      try {
        const got = b.system?._getTerrainEffects?.(doc, {
          action: gait.aloft ? "fly" : (doc.movementAction ?? "walk"),
          teleport: false,
        });
        effects.push(...(got ?? []));
      } catch {
        // A behaviour that needs more than this to answer costs nothing.
      }
    }
    const fromSpell = Boolean(r.flags?.dnd5e?.activity);
    const shown = fromSpell || [V.ALWAYS ?? 2, V.OBSERVER ?? 3].includes(r.visibility);
    // Lava does not reach up to a flier; a cloud of poison may.
    const danger =
      (!isPc || shown) && !(gait.aloft && !fromSpell) && dangerous(areaFacts(r, doc), who);
    if (!effects.length && !danger) continue;
    out.push({
      name: String(r.name ?? ""),
      holds: (x, y) => Boolean(r.testPoint?.({ x, y, elevation })),
      effects,
      danger,
    });
  }
  return out;
}

export interface Ground {
  /** How many squares' worth of movement a step onto it takes (Infinity: none gets on it). */
  cost(c: Cell): number;
  /** What makes it dangerous, or null. */
  danger(c: Cell): string | null;
}

/** Costs and dangers by square; `centre` gives a square's middle in pixels. */
export function terrainOf(doc: any, centre: (c: Cell) => { x: number; y: number }): Ground {
  const patches = patchesFor(doc);
  if (!patches.length) return { cost: () => 1, danger: () => null };
  const known = new Map<string, { cost: number; danger: string | null }>();
  const Terrain = (globalThis as any).CONFIG?.Token?.movement?.TerrainData;
  const at = (c: Cell) => {
    const k = `${c.i},${c.j}`;
    let v = known.get(k);
    if (v) return v;
    const p = centre(c);
    const here = patches.filter((x) => x.holds(p.x, p.y));
    const effects = here.flatMap((x) => x.effects);
    let cost = 1;
    if (effects.length) {
      const t = Terrain?.resolveTerrainEffects?.(effects);
      // No difficulty at all is ground nobody crosses; less than 1 does not make a stride longer.
      cost = t ? (t.difficulty === null ? Infinity : Math.max(1, Number(t.difficulty) || 1)) : 1;
    }
    v = { cost, danger: here.find((x) => x.danger)?.name ?? null };
    known.set(k, v);
    return v;
  };
  return { cost: (c) => at(c).cost, danger: (c) => at(c).danger };
}

/** Whether a straight walk to `to` (a token's corner, in pixels) leads over dangerous ground. */
export function leadsIntoDanger(doc: any, to: { x: number; y: number }): boolean {
  const bad = patchesFor(doc).filter((p) => p.danger);
  if (!bad.length) return false;
  const g = Number(doc.parent?.grid?.size) || 100;
  const half = { x: ((Number(doc.width) || 1) * g) / 2, y: ((Number(doc.height) || 1) * g) / 2 };
  const a = { x: Number(doc._source?.x ?? doc.x), y: Number(doc._source?.y ?? doc.y) };
  const n = Math.max(1, Math.ceil(Math.hypot(to.x - a.x, to.y - a.y) / (g / 2)));
  for (let k = 1; k <= n; k++) {
    const x = a.x + ((to.x - a.x) * k) / n + half.x;
    const y = a.y + ((to.y - a.y) * k) / n + half.y;
    if (bad.some((p) => p.holds(x, y))) return true;
  }
  return false;
}
