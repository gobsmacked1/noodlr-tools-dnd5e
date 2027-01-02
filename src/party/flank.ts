// Flanking (user, 2027-01-01): the square across the foe from a friend, when getting there costs no
// opportunity attack. Midi QoL gives the advantage, by its own test; this finds a square that passes it.
// Pure: squares in, answer out.

import type { Cell } from "./grid";

/** A creature's space, in squares. */
export interface Space {
  i: number;
  j: number;
  w: number;
  h: number;
}

/** Squares between two spaces: 0 when they overlap, 1 when they touch (corners included). */
export function apart(a: Space, b: Space): number {
  const gap = (p: number, pw: number, q: number, qw: number) =>
    Math.max(0, q - (p + pw) + 1, p - (q + qw) + 1);
  return Math.max(gap(a.i, a.w, b.i, b.w), gap(a.j, a.h, b.j, b.h));
}

const squares = (s: Space): Space[] => {
  const out: Space[] = [];
  for (let x = 0; x < s.w; x++)
    for (let y = 0; y < s.h; y++) out.push({ i: s.i + x, j: s.j + y, w: 1, h: 1 });
  return out;
};

const E = 1e-9;

/** Whether the line from one square's middle to another's passes through opposite sides (or corners) of `foe`. */
function across(a: Space, b: Space, foe: Space): boolean {
  const ax = a.i + 0.5;
  const ay = a.j + 0.5;
  const dx = b.i + 0.5 - ax;
  const dy = b.j + 0.5 - ay;
  // Where the line meets an edge: the edge's own line first, then whether that is on the edge.
  const meets = (
    at: number,
    from: number,
    d: number,
    other: number,
    od: number,
    lo: number,
    hi: number,
  ) => {
    if (Math.abs(d) < E) return false;
    const t = (at - from) / d;
    const p = other + t * od;
    return t >= -E && t <= 1 + E && p >= lo - E && p <= hi + E;
  };
  const row = (y: number) => meets(y, ay, dy, ax, dx, foe.i, foe.i + foe.w);
  const column = (x: number) => meets(x, ax, dx, ay, dy, foe.j, foe.j + foe.h);
  return (row(foe.j) && row(foe.j + foe.h)) || (column(foe.i) && column(foe.i + foe.w));
}

/** Whether `me` and `friend`, both touching `foe`, have it between them. */
export function flanks(me: Space, friend: Space, foe: Space): boolean {
  const beside = (s: Space) => squares(s).filter((q) => apart(q, foe) === 1);
  const theirs = beside(friend);
  return beside(me).some((a) => theirs.some((b) => across(a, b, foe)));
}

/** Whether a walk leaves the reach (in squares) of anyone on the way: each of them may strike then. */
export function provokes(
  path: Cell[],
  size: { w: number; h: number },
  watchers: { space: Space; reach: number }[],
): boolean {
  const within = (c: Cell, x: { space: Space; reach: number }) =>
    apart({ i: c.i, j: c.j, ...size }, x.space) <= x.reach;
  return path.some(
    (c, n) => n > 0 && watchers.some((x) => within(path[n - 1], x) && !within(c, x)),
  );
}
