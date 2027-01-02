import { test } from "node:test";
import assert from "node:assert/strict";
import { corners } from "../src/party/battle";
import { fieldFrom, nearestGood, wayTo } from "../src/party/field";
import { type Cell, type Grid, key } from "../src/party/grid";
import { heightFor, leapsFrom, motionOf, profile, withHeight } from "../src/party/motion";
import { atHome } from "../src/party/terrain";

const creature = (speeds: any, o: any = {}) => ({
  width: 1,
  height: 1,
  _source: { elevation: o.z ?? 0, level: "l" },
  parent: { levels: new Map([["l", { elevation: { bottom: 0, base: 0, top: o.top ?? 20 } }]]) },
  actor: {
    statuses: new Set(o.statuses ?? []),
    items: o.items ?? [],
    system: { attributes: { movement: { speeds } }, abilities: { str: { value: o.str ?? 10 } } },
  },
});

test("who flies, clings and burrows, and how high the room is", () => {
  const flumph = motionOf(creature({ walk: 5, fly: 30 }));
  assert.equal(flumph.fly, true);
  assert.equal(flumph.high, 15, "its own height under a ceiling of 20 ft");
  assert.equal(motionOf(creature({ walk: 5, fly: 30 }, { statuses: ["prone"] })).fly, false);
  assert.equal(motionOf(creature({ walk: 30 })).fly, false);
  assert.equal(motionOf(creature({ walk: 40, fly: 30 })).fly, false, "it is quicker on foot");
  assert.equal(
    motionOf(creature({ walk: 40, fly: 30 }, { z: 10 })).fly,
    true,
    "but it is up there",
  );
  const climb = { name: "Spider Climb" };
  assert.equal(motionOf(creature({ walk: 30, climb: 30 }, { items: [climb] })).clings, true);
  assert.equal(motionOf(creature({ walk: 30, climb: 30 })).clings, false);
  assert.equal(motionOf(creature({ walk: 30, burrow: 15 })).burrow, 2);
  assert.equal(motionOf(creature({ walk: 30, fly: 60 }, { top: Infinity })).high, 60);
});

test("the height to strike from", () => {
  const dragon = motionOf(creature({ walk: 40, fly: 80 }, { z: 30, top: 60 }));
  assert.equal(heightFor(dragon, 0, 5, true), 5, "down to just over its foe");
  assert.equal(heightFor(dragon, 0, 60, true), 30, "its breath reaches from where it is");
  const orc = motionOf(creature({ walk: 30 }));
  assert.equal(heightFor(orc, 20, 5, false), null, "an axe does not reach up there");
  assert.equal(heightFor(orc, 20, 80, false), 0, "a bow does");
  assert.equal(withHeight(3, 0, 30), 6);
  assert.equal(withHeight(6, 0, 30), 6, "it climbs as it goes");
});

test("heights along the way: over heads and down again, five feet a square", () => {
  assert.deepEqual(profile(4, 0, 0, 0), [0, 0, 0, 0]);
  assert.deepEqual(profile(4, 0, 0, 5), [5, 5, 5, 0]);
  assert.deepEqual(profile(4, 0, 0, 10), [5, 10, 5, 0]);
  assert.deepEqual(profile(3, 0, 15, 0), [5, 10, 15]);
  assert.deepEqual(profile(1, 0, 15, 0), [5, 10, 15], "the rest on the spot");
  assert.deepEqual(profile(0, 20, 5, 0), [15, 10, 5]);
  assert.deepEqual(profile(3, -5, -5, -5), [-5, -5, -5], "a burrow stays a burrow");
});

test("a jump goes over a pit it can clear, with a run-up, and never through a wall", () => {
  const at = (i: number, j: number): Cell => ({ i, j });
  const grid: Grid = { cols: 12, rows: 1, blocked: () => false };
  const pit = (from: number, to: number) => (c: Cell) => c.i >= from && c.i <= to;
  const cross = (bad: (c: Cell) => boolean, str: number, clear = true) => {
    const f = fieldFrom(
      grid,
      at(0, 0),
      40,
      () => true,
      (c) => ({ cost: bad(c) ? Infinity : 1, risk: 0 }),
      (c, steps) =>
        leapsFrom(
          c,
          steps >= 2 ? str : str / 2,
          bad,
          (x) => x.i < 12 && x.j === 0,
          () => clear,
        ),
    );
    const goal = nearestGood(
      f,
      () => true,
      (c) => key(c) === key(at(8, 0)),
    );
    return goal && { steps: goal.steps, path: wayTo(f, goal.cell).map((c) => c.i) };
  };
  assert.deepEqual(cross(pit(4, 5), 15), { steps: 8, path: [0, 1, 2, 3, 6, 7, 8] });
  assert.equal(cross(pit(4, 5), 10), null, "too wide for it");
  assert.equal(cross(pit(1, 1), 15), null, "no room for a run-up");
  assert.equal(cross(pit(4, 5), 15, false), null, "a wall behind the pit");
});

test("rough ground that is none to those at home on it", () => {
  assert.equal(atHome(["liquid"], { swims: true }), true);
  assert.equal(atHome(["liquid"], {}), false);
  assert.equal(atHome(["rocks", "slope"], { climbs: true }), true);
  assert.equal(atHome(["rocks", "mud"], { climbs: true }), false);
  assert.equal(atHome([], { swims: true, climbs: true }), false, "of no particular kind");
  assert.equal(atHome(["web"], { clings: true }), true);
  assert.equal(atHome([], { aloft: true }), true);
});

test("where a way turns: the ends of its straight legs", () => {
  const way = (...c: [number, number, number?][]) =>
    c.map(([x, y, elevation]) => ({ x: x * 100, y: y * 100, elevation: elevation ?? 0 }));
  assert.deepEqual(corners(way([0, 0], [1, 0], [2, 0])), [2]);
  assert.deepEqual(corners(way([0, 0], [0, 1], [0, 2], [1, 3], [2, 3])), [2, 3, 4]);
  assert.deepEqual(corners(way([0, 0], [1, 1], [2, 2], [3, 3])), [3]);
  assert.deepEqual(corners(way([0, 0, 0], [1, 0, 5], [2, 0, 5])), [1, 2], "it stops rising");
  assert.deepEqual(corners(way([0, 0])), []);
});
