import { test } from "node:test";
import assert from "node:assert/strict";
import { speedOf, tierFor, tierInfo } from "../src/tiers";
import { injured, mayShowMercy, moraleOptions, neverYields, type Nature } from "../src/morale";

test("Intelligence maps onto the nine tiers at their edges", () => {
  const cases: [number, number][] = [
    [1, 1],
    [2, 2],
    [5, 2],
    [6, 3],
    [9, 3],
    [10, 4],
    [12, 4],
    [13, 5],
    [15, 5],
    [16, 6],
    [18, 6],
    [19, 7],
    [20, 7],
    [21, 8],
    [22, 8],
    [23, 9],
    [30, 9],
  ];
  for (const [int, tier] of cases) assert.equal(tierFor(int), tier, `INT ${int}`);
});

test("abilities grow with the tier", () => {
  assert.equal(tierInfo(2).items, false);
  assert.equal(tierInfo(3).items, true);
  assert.equal(tierInfo(3).surrender, true);
  assert.equal(tierInfo(3).mercy, false);
  assert.equal(tierInfo(4).mercy, true);
  assert.equal(tierInfo(3).insightPcs, 0);
  assert.equal(tierInfo(4).insightPcs, 1);
  assert.equal(tierInfo(7).insightPcs, 4);
  assert.equal(tierInfo(5).casters, false);
  assert.equal(tierInfo(6).casters, true);
});

const goblin: Nature = {
  tier: 4,
  type: "humanoid",
  alignment: "Chaotic Neutral",
  hp: { value: 2, max: 10 },
};

test("a quarter of its hit points or less is sufficiently injured; down is not", () => {
  assert.equal(injured({ value: 2, max: 10 }), true);
  assert.equal(injured({ value: 3, max: 10 }), false);
  assert.equal(injured({ value: 0, max: 10 }), false);
});

test("mindless non-good things of the listed types never yield", () => {
  assert.equal(
    neverYields({ ...goblin, tier: 2, type: "undead", alignment: "Neutral Evil" }),
    true,
  );
  assert.equal(
    neverYields({ ...goblin, tier: 3, type: "undead", alignment: "Lawful Evil" }),
    false,
  );
  assert.equal(neverYields({ ...goblin, tier: 1, type: "ooze", alignment: "Unaligned" }), true);
  assert.equal(
    neverYields({ ...goblin, tier: 2, type: "celestial", alignment: "Lawful Good" }),
    false,
  );
  assert.equal(neverYields({ ...goblin, tier: 2, type: "beast", alignment: "Unaligned" }), false);
});

test("mercy needs a lawful or non-evil nature, tier 4, and a party that stood down", () => {
  assert.equal(mayShowMercy("Lawful Evil"), true);
  assert.equal(mayShowMercy("Chaotic Evil"), false);
  assert.equal(mayShowMercy("Unaligned"), true);
  assert.deepEqual(moraleOptions(goblin, false), { flee: true, surrender: true, mercy: false });
  assert.equal(moraleOptions({ ...goblin, hp: { value: 10, max: 10 } }, true).mercy, true);
  assert.equal(moraleOptions({ ...goblin, alignment: "Neutral Evil" }, true).mercy, false);
  assert.equal(moraleOptions({ ...goblin, tier: 3 }, true).mercy, false);
  assert.deepEqual(moraleOptions({ ...goblin, tier: 2 }, false), {
    flee: true,
    surrender: false,
    mercy: false,
  });
});

test("a creature's speed is its better way of getting about", () => {
  const actor = (movement: any) => ({ system: { attributes: { movement } } });
  assert.equal(speedOf(actor({ walk: 5, fly: 30 })), 30, "a Flumph flies");
  assert.equal(speedOf(actor({ walk: 50, fly: 0 })), 50);
  assert.equal(speedOf(actor({})), 30, "unknown");
});
