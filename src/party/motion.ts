// Ways of getting about besides walking (user, 2027-01-01): flying, climbing walls like a spider, burrowing
// under, jumping over; swimmers and climbers are at home where others struggle (terrain.ts). Heights are in
// feet and move five at a time; a creature rises or sinks five feet with every square it moves, as the
// scene's own measure has it (a diagonal is a square), or on the spot.

import type { Cell } from "./grid";

export interface Motion {
  /** It flies this turn, from and to any height there is room for. */
  fly: boolean;
  /** It clings to walls and ceilings: any height, where it touches a wall. */
  clings: boolean;
  /** Squares of movement one square under the ground takes it, or 0: it does not burrow. */
  burrow: number;
  /** Where it is, the ground, and the highest it fits under the ceiling. */
  z: number;
  low: number;
  high: number;
  /** How far it jumps with a running start, in feet; from standing, half. */
  leapFt: number;
}

/** A creature's own height: a square for each size step. */
export const tallFt = (t: any): number =>
  5 * Math.max(1, Number(t?.width) || 1, Number(t?.height) || 1);

export const heightOf = (t: any): number => Number(t?._source?.elevation ?? t?.elevation) || 0;

/** No ceiling on the map: as high as anyone needs to go. */
const SKY_FT = 60;
const GROUNDED = ["prone", "incapacitated", "paralyzed", "stunned", "unconscious", "petrified"];

export function motionOf(doc: any): Motion {
  const sys = doc?.actor?.system ?? {};
  const m = sys.attributes?.movement ?? {};
  const speed = (k: string): number => Number(m.speeds?.[k] ?? m[k]) || 0;
  const walk = speed("walk");
  const z = heightOf(doc);
  const level = doc?.parent?.levels?.get?.(doc._source?.level ?? doc.level);
  const low = Number(level?.elevation?.base ?? level?.elevation?.bottom) || 0;
  const top = level?.elevation?.top;
  const high = Math.max(
    low,
    Math.floor((Number.isFinite(top) ? top - tallFt(doc) : low + SKY_FT) / 5) * 5,
  );
  const held = GROUNDED.some((s) => doc?.actor?.statuses?.has?.(s));
  const spider = [...(doc?.actor?.items ?? [])].some((i: any) =>
    /\bspider climb\b/i.test(String(i?.name ?? "")),
  );
  return {
    fly: !held && speed("fly") > 0 && (speed("fly") >= walk || z > low),
    clings: !held && speed("climb") > 0 && spider,
    burrow: !held && speed("burrow") > 0 ? Math.max(1, walk / speed("burrow")) : 0,
    z,
    low,
    high: Math.min(high, low + SKY_FT),
    // dnd5e's own "jump" speed is the jump from standing: half the Strength score.
    leapFt: held ? 0 : Math.max(2 * speed("jump"), Number(sys.abilities?.str?.value) || 0),
  };
}

/**
 * The height nearest to where it is from which something at `zt` is within `rangeFt`, where it may take any
 * (`free`); otherwise its own, or null when that is out of range.
 */
export function heightFor(m: Motion, zt: number, rangeFt: number, free: boolean): number | null {
  const r = Math.max(0, Math.floor(rangeFt / 5) * 5);
  if (!free) return Math.abs(m.z - zt) <= r ? m.z : null;
  const z = Math.min(m.high, Math.max(m.low, Math.min(zt + r, Math.max(zt - r, m.z))));
  return Math.abs(z - zt) <= r ? z : null;
}

/** Squares of movement to go `steps` squares and from one height to another: whichever is more. */
export const withHeight = (steps: number, from: number, to: number): number =>
  Math.max(steps, Math.abs(to - from) / 5);

/**
 * The heights along a walk of `n` squares from `z0` to `z1`, going by way of `cruise` (over heads) as far as
 * five feet a square allow, and any climb or descent left over at the end, on the spot.
 */
export function profile(n: number, z0: number, z1: number, cruise: number): number[] {
  const out: number[] = [];
  const top = Math.max(cruise, z0, z1);
  const want = cruise > Math.max(z0, z1) ? top : null;
  for (let i = 1; i <= n; i++) {
    const up = z0 + 5 * i;
    const down = z1 + 5 * (n - i);
    const at = want ?? z0 + Math.sign(z1 - z0) * Math.min(5 * i, Math.abs(z1 - z0));
    out.push(Math.max(Math.min(at, up, down), z0 - 5 * i, Math.min(z0, z1)));
  }
  for (let z = out.at(-1) ?? z0; z !== z1;) {
    z += Math.sign(z1 - z) * Math.min(5, Math.abs(z1 - z));
    out.push(z);
  }
  return out;
}

const DIRECTIONS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

/**
 * Jumps from `c` over bad ground to good: straight, no further than it can jump, a foot of movement for each
 * foot. `bad` says what is worth jumping, `land` where it may come down, `clear` that no wall is in the way.
 */
export function leapsFrom(
  c: Cell,
  maxFt: number,
  bad: (c: Cell) => boolean,
  land: (c: Cell) => boolean,
  clear: (a: Cell, b: Cell) => boolean,
): { cell: Cell; cost: number }[] {
  const out: { cell: Cell; cost: number }[] = [];
  const far = Math.floor(maxFt / 5);
  for (const [di, dj] of DIRECTIONS) {
    for (let k = 1; k <= far; k++) {
      const at = { i: c.i + di * k, j: c.j + dj * k };
      if (bad(at)) continue;
      // The first square that is not bad: over something, or this is a step and no jump.
      if (k > 1 && land(at) && clear(c, at)) out.push({ cell: at, cost: k });
      break;
    }
  }
  return out;
}
