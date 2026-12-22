import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePattern, wanderTarget } from "../src/idle";

test("the pattern the model names, else none (asked again later)", () => {
  assert.equal(parsePattern("patrol"), "patrol");
  assert.equal(parsePattern("It would Wander about."), "wander");
  assert.equal(parsePattern("stay"), "stay");
  assert.equal(parsePattern(""), null);
  assert.equal(parsePattern("hmm"), null);
});

test("a wander target stays within the radius of home", () => {
  for (const r of [0, 0.25, 0.5, 0.99]) {
    const p = wanderTarget({ x: 1000, y: 1000 }, 100, 6, () => r);
    assert.ok(Math.abs(p.x - 1000) <= 600 && Math.abs(p.y - 1000) <= 600);
  }
});
