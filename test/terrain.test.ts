import { test } from "node:test";
import assert from "node:assert/strict";
import { cut, fieldFrom, nearestGood, wayTo } from "../src/party/field";
import { type Cell, type Grid, key } from "../src/party/grid";
import { dangerous, terrainOf } from "../src/party/terrain";

const at = (i: number, j: number): Cell => ({ i, j });
const open: Grid = { cols: 12, rows: 5, blocked: () => false };
const is = (c: Cell) => (x: Cell) => key(x) === key(c);
const ways = (weigh: any, goal = at(6, 2)) => {
  const f = fieldFrom(open, at(0, 2), 40, () => true, weigh);
  return { f, path: wayTo(f, goal), steps: nearestGood(f, () => true, is(goal))?.steps };
};

test("difficult ground costs double, and is gone round when that is shorter", () => {
  const plain = ways(() => ({ cost: 1, risk: 0 }));
  assert.equal(plain.steps, 6);
  const mud = (rows: number[]) => (c: Cell) => ({
    cost: c.i >= 2 && c.i <= 4 && rows.includes(c.j) ? 2 : 1,
    risk: 0,
  });
  assert.equal(ways(mud([0, 1, 2, 3, 4])).steps, 9, "three squares of it, no way round");
  const round = ways(mud([1, 2, 3]));
  assert.equal(round.steps, 6, "round it by the edge, diagonals and all");
  assert.ok(!round.path.some((c) => c.i >= 2 && c.i <= 4 && [1, 2, 3].includes(c.j)));
  const f = ways(mud([0, 1, 2, 3, 4]));
  assert.deepEqual(cut(f.path, 6, () => true, f.f).at(-1)?.i, 3, "30 ft takes it two squares in");
});

test("danger is worth a detour, and crossed when there is no other way", () => {
  const fire = (rows: number[]) => (c: Cell) => ({
    cost: 1,
    risk: c.i === 3 && rows.includes(c.j) ? 6 : 0,
  });
  const gap = ways(fire([1, 2, 3, 4]));
  assert.ok(gap.path.some(is(at(3, 0))), "through the gap in the wall of fire");
  const wall = ways(fire([0, 1, 2, 3, 4]));
  assert.equal(wall.steps, 6, "through it, by the shortest way");
});

test("ground nobody can cross is no way", () => {
  const chasm = ways((c: Cell) => ({ cost: c.i === 3 ? Infinity : 1, risk: 0 }));
  assert.equal(chasm.steps, undefined);
});

test("what a creature keeps out of", () => {
  const orc = { int: 7, type: "humanoid", immune: [] };
  const spell = { harms: true, affects: "creature", types: ["fire"] };
  assert.equal(dangerous({ name: "Wall of Fire", ...spell }, orc), true);
  assert.equal(dangerous({ name: "Wall of Fire", ...spell }, { ...orc, immune: ["fire"] }), false);
  const zombie = { int: 3, type: "undead", immune: [] };
  assert.equal(dangerous({ name: "Wall of Fire", ...spell }, zombie), false);
  assert.equal(dangerous({ name: "Fog Cloud", harms: false }, orc), false);
  const guardians = { name: "Spirit Guardians", harms: true, affects: "creature" };
  assert.equal(dangerous({ ...guardians, sameSide: true }, orc), false, "its caster spares it");
  assert.equal(dangerous(guardians, orc), true);
  assert.equal(dangerous({ name: "Lava pool" }, orc), true);
  assert.equal(dangerous({ name: "Pitch-black hall" }, orc), false);
  assert.equal(dangerous({ name: "Throne room" }, orc), false);
});

test("the map's regions are asked what a step costs and whether it hurts", () => {
  const g = globalThis as any;
  g.CONFIG = {
    Token: {
      movement: {
        TerrainData: {
          resolveTerrainEffects: (e: any[]) =>
            e.some((x) => x.name === "difficultTerrain") ? { difficulty: 2 } : null,
        },
      },
    },
  };
  const region = (name: string, from: number, effects: any[] = [], extra = {}) => ({
    name,
    visibility: 0,
    behaviors: [{ disabled: false, system: { _getTerrainEffects: () => effects } }],
    testPoint: ({ x }: any) => x >= from * 100 && x < (from + 1) * 100,
    ...extra,
  });
  const regions = [
    region("Mud", 1, [{ name: "difficultTerrain" }]),
    region("Spike pit", 2),
    region("Goblin OA Region", 3, [{ name: "difficultTerrain" }]),
  ];
  const doc = (pc: boolean) => ({
    id: "t",
    parent: { regions },
    actor: { hasPlayerOwner: pc, system: { abilities: { int: { value: 10 } } } },
  });
  const mid = (c: Cell) => ({ x: c.i * 100 + 50, y: 50 });
  const goblin = terrainOf(doc(false), mid);
  assert.equal(goblin.cost(at(1, 0)), 2);
  assert.equal(goblin.cost(at(3, 0)), 1, "no ground of Gambit's");
  assert.equal(goblin.danger(at(2, 0)), "Spike pit", "it lives here");
  assert.equal(
    terrainOf(doc(true), mid).danger(at(2, 0)),
    null,
    "a trap nobody has shown the party",
  );
});
