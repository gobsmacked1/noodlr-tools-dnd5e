// Exploring as a roguelike's auto-explore does it (clean-room from the published technique: walk to
// the nearest frontier — a seen, walkable cell next to an unseen one — and stop when something worth
// attention comes into view), biased toward the party's goal direction. Pure.

import { type Cell, type Grid, distances, key, neighbours } from "./grid";

export type Heading =
  "north" | "south" | "east" | "west" | "north-east" | "north-west" | "south-east" | "south-west";

const DIR: Record<Heading, Cell> = {
  north: { i: 0, j: -1 },
  south: { i: 0, j: 1 },
  east: { i: 1, j: 0 },
  west: { i: -1, j: 0 },
  "north-east": { i: 1, j: -1 },
  "north-west": { i: -1, j: -1 },
  "south-east": { i: 1, j: 1 },
  "south-west": { i: -1, j: 1 },
};

/** Seen, walkable cells that border an unseen walkable cell: where exploring goes next. */
export function frontiers(g: Grid, seen: Set<string>, reach: Map<string, number>): Cell[] {
  const out: Cell[] = [];
  for (const k of reach.keys()) {
    if (!seen.has(k)) continue;
    const [i, j] = k.split(",").map(Number);
    if (neighbours(g, { i, j }).some((n) => !seen.has(key(n)))) out.push({ i, j });
  }
  return out;
}

/**
 * The frontier to head for: fewest steps, minus a bonus for progress toward `heading` (so the party
 * prefers the goal's side but will not walk the whole map to get one square further west).
 */
export function pickFrontier(
  g: Grid,
  from: Cell,
  seen: Set<string>,
  heading?: Heading,
  pull = 1.5,
): { cell: Cell; steps: number } | null {
  const reach = distances(g, from);
  const d = heading ? DIR[heading] : null;
  let best: { cell: Cell; steps: number; score: number } | null = null;
  for (const c of frontiers(g, seen, reach)) {
    if (c.i === from.i && c.j === from.j) continue;
    const steps = reach.get(key(c)) ?? Infinity;
    const progress = d ? (c.i - from.i) * d.i + (c.j - from.j) * d.j : 0;
    const score = steps - pull * progress;
    if (!best || score < best.score) best = { cell: c, steps, score };
  }
  return best && { cell: best.cell, steps: best.steps };
}

/**
 * The leader's trail after a walk along `path` that ended on `now`: every cell of it, not just the last.
 * With only the ends of walks in it, "one cell further back" was six squares, and the party marched 30 ft
 * apart: a Fighter fell alone before anyone could reach him (2026-12-31).
 */
export function extendTrail(trail: Cell[], path: Cell[], now: Cell): Cell[] {
  const end = path.findIndex((c) => key(c) === key(now));
  const out = [...trail];
  for (const c of end >= 0 ? path.slice(0, end + 1) : [now])
    if (!out.length || key(out.at(-1)!) !== key(c)) out.push(c);
  return out;
}

/** Each member's place in a marching order: the leader's trail, one cell further back per place. */
export function marchingSlots(trail: Cell[], members: number): Cell[] {
  const slots: Cell[] = [];
  for (let k = 1; k <= members; k++)
    slots.push(trail[Math.max(0, trail.length - 1 - k)] ?? trail[0]);
  return slots;
}
