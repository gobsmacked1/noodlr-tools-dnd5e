import { test } from "node:test";
import assert from "node:assert/strict";
import { dcFor, toSegment } from "../src/doors";

test("the user's DC: 10 + the higher of the highest CR and the highest PC level", () => {
  assert.equal(dcFor([4, 0.25, 2], [5, 3]), 15);
  assert.equal(dcFor([13], [3]), 23);
  assert.equal(dcFor([0.125], [1]), 11);
  assert.equal(dcFor([], []), 10);
});

test("distance from a point to a wall segment", () => {
  const r = toSegment({ x: 150, y: 50 }, [100, 0, 100, 100]);
  assert.equal(r.d, 50);
  assert.deepEqual(r.at, { x: 100, y: 50 });
  assert.equal(toSegment({ x: 100, y: 300 }, [100, 0, 100, 100]).d, 200);
});
