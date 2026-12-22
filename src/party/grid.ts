// The grid a party walks (user, 2026-12-22: exploration by technique, not by a model choosing each
// step). Pure: cells are {i, j} grid offsets; `blocked(a, b)` says whether a step between two
// neighbouring cells crosses a wall or closed door (the caller asks Foundry). Diagonal steps cost 1,
// as 5e's default grid counts them, and a diagonal may not cut a blocked corner.

export interface Cell {
  i: number;
  j: number;
}

export const key = (c: Cell): string => `${c.i},${c.j}`;

const STEPS: Cell[] = [
  { i: 1, j: 0 },
  { i: -1, j: 0 },
  { i: 0, j: 1 },
  { i: 0, j: -1 },
  { i: 1, j: 1 },
  { i: 1, j: -1 },
  { i: -1, j: 1 },
  { i: -1, j: -1 },
];

export interface Grid {
  cols: number;
  rows: number;
  /** A wall or closed door between two neighbouring cells. */
  blocked(a: Cell, b: Cell): boolean;
}

export function inside(g: Grid, c: Cell): boolean {
  return c.i >= 0 && c.j >= 0 && c.i < g.cols && c.j < g.rows;
}

/** The cells one step from `c` that can be walked to. */
export function neighbours(g: Grid, c: Cell): Cell[] {
  const out: Cell[] = [];
  for (const s of STEPS) {
    const n = { i: c.i + s.i, j: c.j + s.j };
    if (!inside(g, n) || g.blocked(c, n)) continue;
    // A diagonal step needs both orthogonal ways around the corner open (no squeezing past a corner).
    if (
      s.i &&
      s.j &&
      (g.blocked(c, { i: c.i + s.i, j: c.j }) || g.blocked(c, { i: c.i, j: c.j + s.j }))
    )
      continue;
    out.push(n);
  }
  return out;
}

/** Steps from `start` to every reachable cell (a Dijkstra map; every step costs 1). */
export function distances(g: Grid, start: Cell, limit = Infinity): Map<string, number> {
  const dist = new Map<string, number>([[key(start), 0]]);
  let frontier = [start];
  for (let d = 1; frontier.length && d <= limit; d++) {
    const next: Cell[] = [];
    for (const c of frontier)
      for (const n of neighbours(g, c)) {
        const k = key(n);
        if (dist.has(k)) continue;
        dist.set(k, d);
        next.push(n);
      }
    frontier = next;
  }
  return dist;
}

/** The shortest walk from `start` to `goal` (both included), or null when there is none. */
export function route(g: Grid, start: Cell, goal: Cell): Cell[] | null {
  const from = new Map<string, Cell | null>([[key(start), null]]);
  let frontier = [start];
  while (frontier.length && !from.has(key(goal))) {
    const next: Cell[] = [];
    for (const c of frontier)
      for (const n of neighbours(g, c)) {
        const k = key(n);
        if (from.has(k)) continue;
        from.set(k, c);
        next.push(n);
      }
    frontier = next;
  }
  if (!from.has(key(goal))) return null;
  const path: Cell[] = [];
  for (let c: Cell | null = goal; c; c = from.get(key(c)) ?? null) path.unshift(c);
  return path;
}
