import { test } from "node:test";
import assert from "node:assert/strict";
import { socialOutcome, type Target } from "../src/social";

const goblin: Target = { neverYields: false, tier: 4, injured: false, hasLanguage: true };

test("intimidation frightens on a success and enrages on a bad failure", () => {
  assert.equal(socialOutcome("intimidate", 0, goblin), "fear");
  assert.equal(socialOutcome("intimidate", -4, goblin), "none");
  assert.equal(socialOutcome("intimidate", -5, goblin), "rage");
  // A beast without speech can still be scared off.
  assert.equal(socialOutcome("intimidate", 3, { ...goblin, tier: 2, hasLanguage: false }), "fear");
});

test("persuasion and deception talk a creature away, or onto the party's side on a big margin", () => {
  assert.equal(socialOutcome("persuade", 0, goblin), "flee");
  assert.equal(socialOutcome("persuade", 9, goblin), "flee");
  assert.equal(socialOutcome("persuade", 10, goblin), "join");
  assert.equal(socialOutcome("deceive", 5, { ...goblin, injured: true }), "join");
  assert.equal(socialOutcome("deceive", -1, goblin), "none");
});

test("mindless, wordless or never-yielding creatures are beyond words", () => {
  assert.equal(socialOutcome("persuade", 15, { ...goblin, tier: 2 }), "immune");
  assert.equal(socialOutcome("deceive", 15, { ...goblin, hasLanguage: false }), "immune");
  assert.equal(socialOutcome("intimidate", 15, { ...goblin, neverYields: true }), "immune");
});
