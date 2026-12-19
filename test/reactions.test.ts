import { test } from "node:test";
import assert from "node:assert/strict";
import { pickReaction } from "../src/reactions";

const options = ["Redirect Attack: Use", "Parry: Use"];

test("the option the model named, matched case-insensitively", () => {
  assert.equal(pickReaction('{"choice": "parry: use", "why": "blunt it"}', options), "Parry: Use");
  assert.equal(
    pickReaction('Sure.\n{"choice": "Redirect Attack: Use"}', options),
    "Redirect Attack: Use",
  );
});

test("none, an unknown option or a broken reply declines", () => {
  assert.equal(pickReaction('{"choice": "none"}', options), null);
  assert.equal(pickReaction('{"choice": "Fireball"}', options), null);
  assert.equal(pickReaction("I would rather not", options), null);
  assert.equal(pickReaction("", options), null);
});
