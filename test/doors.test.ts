import { test } from "node:test";
import assert from "node:assert/strict";
import { dcFor, toSegment } from "../src/doors";

test("the user's DC: 10 + the highest proficiency bonus on the scene", () => {
  assert.equal(dcFor([2, 3, 2]), 13);
  assert.equal(dcFor([2, 5]), 15);
  assert.equal(dcFor([]), 10);
});

test("distance from a point to a wall segment", () => {
  const r = toSegment({ x: 150, y: 50 }, [100, 0, 100, 100]);
  assert.equal(r.d, 50);
  assert.deepEqual(r.at, { x: 100, y: 50 });
  assert.equal(toSegment({ x: 100, y: 300 }, [100, 0, 100, 100]).d, 200);
});
