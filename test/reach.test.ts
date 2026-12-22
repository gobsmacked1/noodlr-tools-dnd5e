import { test } from "node:test";
import assert from "node:assert/strict";
import { cellsTouch, overlaps } from "../src/reach";

test("footprints overlap only when they share a square", () => {
  assert.equal(
    overlaps({ x: 100, y: 100, width: 1, height: 1 }, { x: 100, y: 100, width: 1, height: 1 }, 100),
    true,
  );
  assert.equal(
    overlaps({ x: 100, y: 100, width: 1, height: 1 }, { x: 200, y: 100, width: 1, height: 1 }, 100),
    false,
  );
  assert.equal(
    overlaps({ x: 200, y: 200, width: 1, height: 1 }, { x: 100, y: 100, width: 2, height: 2 }, 100),
    true,
  );
  assert.equal(
    overlaps({ x: 300, y: 200, width: 1, height: 1 }, { x: 100, y: 100, width: 2, height: 2 }, 100),
    false,
  );
});

const at = (cx: number, cy: number, size = 1) => ({
  x: cx * 100,
  y: cy * 100,
  width: size,
  height: size,
});

test("squares that touch, diagonals included, are adjacent", () => {
  assert.equal(cellsTouch(at(5, 5), at(6, 5), 100), true);
  assert.equal(cellsTouch(at(5, 5), at(6, 6), 100), true);
  assert.equal(cellsTouch(at(5, 5), at(4, 4), 100), true);
});

test("one square between them is not adjacent", () => {
  assert.equal(cellsTouch(at(5, 5), at(7, 5), 100), false);
  assert.equal(cellsTouch(at(5, 5), at(7, 7), 100), false);
});

test("a large creature is adjacent along its whole edge", () => {
  assert.equal(cellsTouch(at(5, 5), at(6, 3, 2), 100), true);
  assert.equal(cellsTouch(at(5, 5), at(7, 3, 2), 100), false);
});
