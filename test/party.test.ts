import { test } from "node:test";
import assert from "node:assert/strict";
import { type Cell, type Grid, distances, key, route } from "../src/party/grid";
import { extendTrail, frontiers, marchingSlots, pickFrontier } from "../src/party/explore";
import { partyRoles } from "../src/party/roles";

// A 10 x 6 room split by a wall at x = 5 (between columns 4 and 5), with a door gap at row 2.
const wallAt5 = (doorOpen: boolean): Grid => ({
  cols: 10,
  rows: 6,
  blocked: (a: Cell, b: Cell) => {
    const crosses = (a.i <= 4 && b.i >= 5) || (a.i >= 5 && b.i <= 4);
    if (!crosses) return false;
    const atDoor = a.j === 2 && b.j === 2;
    return !(doorOpen && atDoor);
  },
});

test("a route goes around a wall through the open door, and none exists when it is shut", () => {
  const path = route(wallAt5(true), { i: 8, j: 5 }, { i: 1, j: 5 });
  assert.ok(path);
  assert.ok(
    path!.some((c) => c.i === 5 && c.j === 2) && path!.some((c) => c.i === 4 && c.j === 2),
    "through the door",
  );
  assert.equal(route(wallAt5(false), { i: 8, j: 5 }, { i: 1, j: 5 }), null);
});

test("no diagonal squeezes past a blocked corner", () => {
  const g = wallAt5(true);
  const d = distances(g, { i: 5, j: 3 });
  // From (5,3) to (4,2) diagonally would cut the wall's corner; it has to go (5,2) then (4,2).
  assert.equal(d.get(key({ i: 4, j: 2 })), 2);
});

test("exploring heads for the nearest frontier, pulled toward the goal's side", () => {
  const g = wallAt5(true);
  const seen = new Set<string>();
  for (let i = 5; i < 10; i++) for (let j = 0; j < 6; j++) seen.add(key({ i, j }));
  // Everything east of the wall is seen; the only frontier is the door cell (5,2) facing west.
  const reach = distances(g, { i: 8, j: 5 });
  assert.deepEqual(frontiers(g, seen, reach), [{ i: 5, j: 2 }]);
  assert.deepEqual(pickFrontier(g, { i: 8, j: 5 }, seen, "west")?.cell, { i: 5, j: 2 });
  // All seen: nothing left to explore.
  for (let i = 0; i < 5; i++) for (let j = 0; j < 6; j++) seen.add(key({ i, j }));
  assert.equal(pickFrontier(g, { i: 8, j: 5 }, seen, "west"), null);
});

test("marching order: one cell further back along the trail per place", () => {
  const trail = [
    { i: 9, j: 2 },
    { i: 8, j: 2 },
    { i: 7, j: 2 },
    { i: 6, j: 2 },
  ];
  assert.deepEqual(marchingSlots(trail, 3), [
    { i: 7, j: 2 },
    { i: 8, j: 2 },
    { i: 9, j: 2 },
  ]);
  assert.deepEqual(marchingSlots([{ i: 1, j: 1 }], 2), [
    { i: 1, j: 1 },
    { i: 1, j: 1 },
  ]);
});

test("the trail holds every cell walked, so the party follows a step apart", () => {
  const row = (from: number, to: number): Cell[] =>
    Array.from({ length: from - to + 1 }, (_, k) => ({ i: from - k, j: 2 }));
  let trail = extendTrail([{ i: 9, j: 2 }], row(9, 3), { i: 3, j: 2 });
  assert.deepEqual(trail, row(9, 3), "no cell twice, none left out");
  assert.deepEqual(marchingSlots(trail, 3), row(6, 4).reverse());
  // Stopped short of the end; then moved off the way, or not at all.
  trail = extendTrail(trail, row(3, 0), { i: 2, j: 2 });
  assert.deepEqual(trail.at(-1), { i: 2, j: 2 });
  assert.equal(trail.length, 8);
  assert.deepEqual(extendTrail(trail, row(2, 0), { i: 2, j: 3 }).at(-1), { i: 2, j: 3 });
  assert.equal(extendTrail(trail, [], { i: 2, j: 2 }).length, 8);
});

test("the party knows who picks, forces, searches and talks", () => {
  const m = (id: string, o: Partial<Record<string, number | boolean>>) => ({
    id,
    name: id,
    thievesTools: false,
    dex: 0,
    athletics: 0,
    perception: 0,
    persuasion: 0,
    ...o,
  });
  const r = partyRoles([
    m("Fighter", { athletics: 7, dex: 1 }),
    m("Rogue", { thievesTools: true, dex: 4, perception: 6 }),
    m("Cleric", { perception: 5, persuasion: 4 }),
    m("Wizard", { persuasion: 1 }),
  ] as never);
  assert.equal(r.lockpicker?.id, "Rogue");
  assert.equal(r.forcer?.id, "Fighter");
  assert.equal(r.searcher?.id, "Rogue");
  assert.equal(r.talker?.id, "Cleric");
});
