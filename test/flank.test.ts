import { test } from "node:test";
import assert from "node:assert/strict";
import { apart, flanks, provokes } from "../src/party/flank";

const at = (i: number, j: number, n = 1) => ({ i, j, w: n, h: n });

test("squares apart: overlapping, touching, one between", () => {
  assert.equal(apart(at(5, 5), at(5, 5)), 0);
  assert.equal(apart(at(5, 5), at(6, 6)), 1);
  assert.equal(apart(at(5, 5), at(7, 5)), 2);
  assert.equal(apart(at(5, 5), at(3, 5, 2)), 1);
});

test("flanking a foe of one square: opposite sides and opposite corners only", () => {
  const foe = at(5, 5);
  assert.equal(flanks(at(4, 5), at(6, 5), foe), true);
  assert.equal(flanks(at(5, 4), at(5, 6), foe), true);
  assert.equal(flanks(at(4, 4), at(6, 6), foe), true);
  assert.equal(flanks(at(4, 5), at(6, 6), foe), false, "a side and a corner");
  assert.equal(flanks(at(4, 5), at(5, 4), foe), false, "round the corner");
  assert.equal(flanks(at(4, 5), at(7, 5), foe), false, "the friend is not beside it");
});

test("flanking a large foe, and large creatures flanking", () => {
  const ogre = at(12, 9, 2);
  assert.equal(flanks(at(11, 9), at(14, 9), ogre), true);
  assert.equal(flanks(at(11, 9), at(14, 10), ogre), true);
  assert.equal(flanks(at(11, 9), at(14, 8), ogre), false);
  assert.equal(flanks(at(11, 9), at(11, 10), ogre), false);
  assert.equal(flanks(at(3, 4, 2), at(6, 5), at(5, 5)), true);
});

test("a walk provokes when it leaves someone's reach, not when it goes round inside it", () => {
  const foe = [{ space: at(5, 5), reach: 1 }];
  const one = { w: 1, h: 1 };
  const way = (...c: [number, number][]) => c.map(([i, j]) => ({ i, j }));
  assert.equal(provokes(way([3, 5], [4, 4], [5, 4], [6, 5]), one, foe), false);
  assert.equal(provokes(way([4, 5], [3, 4], [4, 3]), one, foe), true);
  assert.equal(provokes(way([3, 5], [4, 4], [5, 3]), one, [{ space: at(5, 5), reach: 2 }]), false);
  assert.equal(provokes(way([4, 5]), one, foe), false);
});
