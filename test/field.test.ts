import { test } from "node:test";
import assert from "node:assert/strict";
import { bestWithin, cut, fieldFrom, nearestGood, wayTo } from "../src/party/field";
import { atEdge } from "../src/party/battle";
import { type Cell, type Grid, key } from "../src/party/grid";

// A wall between columns 4 and 5, open only at row 2 (a doorway).
const doorway: Grid = {
  cols: 10,
  rows: 6,
  blocked: (a: Cell, b: Cell) =>
    ((a.i <= 4 && b.i >= 5) || (a.i >= 5 && b.i <= 4)) && !(a.j === 2 && b.j === 2),
};
const at = (i: number, j: number): Cell => ({ i, j });
const same = (c: Cell) => (x: Cell) => key(x) === key(c);
const beside = (t: Cell) => (c: Cell) =>
  Math.max(Math.abs(c.i - t.i), Math.abs(c.j - t.j)) === 1 && !doorway.blocked(c, t);

test("a fight's walk goes through the doorway, not into the wall", () => {
  const f = fieldFrom(doorway, at(6, 5), 40);
  const goal = nearestGood(f, () => true, beside(at(2, 5)));
  assert.ok(goal);
  assert.ok(wayTo(f, goal!.cell).some(same(at(4, 2))), "through the doorway");
});

test("an ally in the doorway can be passed but not stood on; an enemy there bars the way", () => {
  const door = at(4, 2);
  const ally = fieldFrom(doorway, at(6, 2), 40);
  const free = (c: Cell) => !same(door)(c);
  assert.deepEqual(cut(wayTo(ally, at(3, 2)), 2, free).at(-1), at(5, 2), "stops short of the ally");
  assert.deepEqual(cut(wayTo(ally, at(3, 2)), 3, free).at(-1), at(3, 2), "or walks past them");
  const foe = fieldFrom(doorway, at(6, 2), 40, free);
  assert.equal(foe.steps.has(key(at(3, 2))), false);
});

test("the edge of the map is where a creature's space touches it", () => {
  const r = { x: 1000, y: 800, width: 4000, height: 3000 };
  assert.equal(atEdge(at(10, 20), 1, 1, 100, r), true, "west");
  assert.equal(atEdge(at(11, 20), 1, 1, 100, r), false);
  assert.equal(atEdge(at(49, 20), 1, 1, 100, r), true, "east");
  assert.equal(atEdge(at(48, 20), 2, 2, 100, r), true, "east, two squares wide");
  assert.equal(atEdge(at(30, 8), 1, 1, 100, r), true, "north");
  assert.equal(atEdge(at(30, 37), 1, 1, 100, r), true, "south");
});

test("already in reach is no walk; no way there is null", () => {
  const f = fieldFrom(doorway, at(3, 5), 40);
  assert.equal(nearestGood(f, () => false, beside(at(2, 5)))?.steps, 0, "its own square counts");
  assert.equal(
    nearestGood(
      f,
      () => true,
      () => false,
    ),
    null,
  );
});

test("backing away takes the farthest square within the budget", () => {
  const f = fieldFrom(doorway, at(2, 2), 40);
  const from = at(1, 2);
  const c = bestWithin(
    f,
    2,
    () => true,
    (x) => -Math.abs(x.i - from.i),
  );
  assert.equal(c.i, 4);
  assert.ok((f.steps.get(key(c)) ?? 9) <= 2);
});
