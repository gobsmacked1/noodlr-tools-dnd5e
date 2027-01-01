// Where a creature can walk this turn, on the grid (pure). A field is every cell reachable from a
// start with the steps it takes and the way there; a plan is the walk toward a goal, cut to what the
// creature's speed allows and never ending where it cannot stand.

import { type Cell, type Grid, key, neighbours } from "./grid";

export interface Field {
  steps: Map<string, number>;
  from: Map<string, Cell | null>;
  cells: Cell[];
}

/** What a step onto a cell takes of its movement, and how much of a detour it is worth to avoid it. */
export interface Weight {
  cost: number;
  risk: number;
}

/**
 * Every cell within `limit` steps of `start`, the ones best walked to first: by the movement they take,
 * and the danger on the way. `steps` is the movement alone, in squares. `pass` says whether a cell can be
 * crossed.
 */
export function fieldFrom(
  g: Grid,
  start: Cell,
  limit: number,
  pass: (c: Cell) => boolean = () => true,
  weigh: (c: Cell) => Weight = () => ({ cost: 1, risk: 0 }),
  leaps: (c: Cell, steps: number) => { cell: Cell; cost: number }[] = () => [],
): Field {
  const steps = new Map([[key(start), 0]]);
  const from = new Map<string, Cell | null>([[key(start), null]]);
  const total = new Map([[key(start), 0]]);
  const cells: Cell[] = [];
  const done = new Set<string>();
  const costs = new Map<string, Weight | null>();
  const weightOf = (c: Cell): Weight | null => {
    const k = key(c);
    let w = costs.get(k);
    if (w === undefined) {
      w = pass(c) ? weigh(c) : null;
      costs.set(k, w);
    }
    return w;
  };
  // Waiting cells by total weight, in quarters of a square: equal ones first come, first served.
  const shelf = new Map<number, Cell[]>([[0, [start]]]);
  const at = (x: number) => Math.round(x * 4);
  for (let w = 0, left = 1; left > 0; w++) {
    const here = shelf.get(w);
    if (!here) continue;
    for (let n = 0; n < here.length; n++) {
      const c = here[n];
      left--;
      const k = key(c);
      if (done.has(k) || at(total.get(k)!) !== w) continue;
      done.add(k);
      cells.push(c);
      const ways = [
        ...neighbours(g, c).map((cell) => ({ cell, weight: weightOf(cell) })),
        ...leaps(c, steps.get(k)!).map((x) => ({
          cell: x.cell,
          weight: { cost: x.cost, risk: 0 },
        })),
      ];
      for (const { cell: next, weight } of ways) {
        const nk = key(next);
        if (done.has(nk) || !weight || !Number.isFinite(weight.cost)) continue;
        const walked = steps.get(k)! + weight.cost;
        if (walked > limit) continue;
        const sum = total.get(k)! + Math.max(0.25, weight.cost + weight.risk);
        if (sum >= (total.get(nk) ?? Infinity) - 1e-9) continue;
        total.set(nk, sum);
        steps.set(nk, walked);
        from.set(nk, c);
        const s = at(sum);
        const row = shelf.get(s);
        if (row) row.push(next);
        else shelf.set(s, [next]);
        left++;
      }
    }
    shelf.delete(w);
  }
  return { steps, from, cells };
}
/** The walk from the field's start to `goal`, both included. */
export function wayTo(f: Field, goal: Cell): Cell[] {
  const path: Cell[] = [];
  for (let c: Cell | null = goal; c; c = f.from.get(key(c)) ?? null) path.unshift(c);
  return path;
}

/**
 * As much of a walk as `budget` squares of movement pay for, backed off to the last cell where the creature
 * can stand. `f` is the field the walk comes from; without it every step costs one.
 */
export function cut(path: Cell[], budget: number, stand: (c: Cell) => boolean, f?: Field): Cell[] {
  const spent = (c: Cell, n: number) => (f ? (f.steps.get(key(c)) ?? Infinity) : n);
  const out = path.filter((c, n) => n === 0 || spent(c, n) <= Math.floor(budget) + 1e-6);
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
    if ((f.steps.get(key(c)) ?? Infinity) > budget || !stand(c)) continue;
    const s = score(c);
    if (s < low - 1e-6) {
      best = c;
      low = s;
    }
  }
  return best;
}
