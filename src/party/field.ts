// Where a creature can walk this turn, on the grid (pure). A field is every cell reachable from a
// start with the steps it takes and the way there; a plan is the walk toward a goal, cut to what the
// creature's speed allows and never ending where it cannot stand.

import { type Cell, type Grid, key, neighbours } from "./grid";

export interface Field {
  steps: Map<string, number>;
  from: Map<string, Cell | null>;
  cells: Cell[];
}

/** Every cell within `limit` steps of `start`, nearest first. `pass` says whether a cell can be crossed. */
export function fieldFrom(
  g: Grid,
  start: Cell,
  limit: number,
  pass: (c: Cell) => boolean = () => true,
): Field {
  const steps = new Map([[key(start), 0]]);
  const from = new Map<string, Cell | null>([[key(start), null]]);
  const cells = [start];
  let edge = [start];
  for (let d = 1; edge.length && d <= limit; d++) {
    const next: Cell[] = [];
    for (const c of edge)
      for (const n of neighbours(g, c)) {
        const k = key(n);
        if (steps.has(k) || !pass(n)) continue;
        steps.set(k, d);
        from.set(k, c);
        next.push(n);
      }
    cells.push(...next);
    edge = next;
  }
  return { steps, from, cells };
}

/** The walk from the field's start to `goal`, both included. */
export function wayTo(f: Field, goal: Cell): Cell[] {
  const path: Cell[] = [];
  for (let c: Cell | null = goal; c; c = f.from.get(key(c)) ?? null) path.unshift(c);
  return path;
}

/** The first `budget` steps of a walk, backed off to the last cell where the creature can stand. */
export function cut(path: Cell[], budget: number, stand: (c: Cell) => boolean): Cell[] {
  const out = path.slice(0, Math.max(0, Math.floor(budget)) + 1);
  while (out.length > 1 && !stand(out[out.length - 1])) out.pop();
  return out;
}

/** The nearest cell where it can stand and `good` holds (its start included), or null. */
export function nearestGood(
  f: Field,
  stand: (c: Cell) => boolean,
  good: (c: Cell) => boolean,
): { cell: Cell; steps: number } | null {
  for (const [n, c] of f.cells.entries())
    if ((n === 0 || stand(c)) && good(c)) return { cell: c, steps: f.steps.get(key(c)) ?? 0 };
  return null;
}

/** Within `budget` steps, the standing cell with the lowest `score` (its start included). */
export function bestWithin(
  f: Field,
  budget: number,
  stand: (c: Cell) => boolean,
  score: (c: Cell) => number,
): Cell {
  let best = f.cells[0];
  let low = score(best);
  for (const c of f.cells) {
    if ((f.steps.get(key(c)) ?? Infinity) > budget) break;
    if (!stand(c)) continue;
    const s = score(c);
    if (s < low - 1e-6) {
      best = c;
      low = s;
    }
  }
  return best;
}
