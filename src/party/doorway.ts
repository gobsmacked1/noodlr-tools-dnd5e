// Closed doors in the way of someone walking in a fight (user, 2027-01-01). Opening one is the turn's free
// interaction with an object (2024 rules): one door a turn, no action. Locked and secret doors stay what
// they are, walls to whoever has no business with them (doors.ts).

import { type Cell, key } from "./grid";

type Line = [number, number, number, number];

/** Whether the stretch from a to b crosses the line (touching its end counts). */
export function crosses(
  a: { x: number; y: number },
  b: { x: number; y: number },
  [x0, y0, x1, y1]: Line,
): boolean {
  const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
  const s1 = side(a.x, a.y, b.x, b.y, x0, y0);
  const s2 = side(a.x, a.y, b.x, b.y, x1, y1);
  const s3 = side(x0, y0, x1, y1, a.x, a.y);
  const s4 = side(x0, y0, x1, y1, b.x, b.y);
  return s1 !== s2 && s3 !== s4;
}

/** The same step either way. */
export const stepKey = (a: Cell, b: Cell): string => {
  const [x, y] = [key(a), key(b)];
  return x < y ? `${x}|${y}` : `${y}|${x}`;
};

/** Whom a latch is no puzzle to: it has hands (holds a weapon, or is built like a person), or wits enough. */
export function worksDoors(c: { int: number; type: string; armed: boolean }): boolean {
  if (c.type === "ooze" || c.int < 6) return false;
  return c.armed || ["humanoid", "giant"].includes(c.type) || c.int >= 10;
}

/**
 * The closed door that is all there is between two neighbouring cells, or null: the step crosses it and
 * no other wall. `walls` are those that stop movement, closed doors included.
 */
export function doorBetween<T extends { c: Line; openable: boolean }>(
  a: { x: number; y: number },
  b: { x: number; y: number },
  walls: T[],
): T | null {
  const hit = walls.filter((w) => crosses(a, b, w.c));
  return hit.length === 1 && hit[0].openable ? hit[0] : null;
}
