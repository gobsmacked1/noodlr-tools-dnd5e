import { test } from "node:test";
import assert from "node:assert/strict";
import { banterChance, banterScore, cleanLine, describePc, knowsLanguage } from "../src/banter";

test("the user's formula: INT + 2·CHA − 2·WIS, clamped to 0…20, 5 % a point", () => {
  assert.equal(banterScore(0, 0, 0), 0);
  assert.equal(banterScore(2, 3, 0), 8);
  assert.equal(banterChance(2, 3, 0), 40);
  // The wise keep quiet; the unwise make up for it.
  assert.equal(banterScore(0, 1, 2), 0);
  assert.equal(banterScore(-1, 0, -2), 3);
  assert.equal(banterScore(5, 5, -5), 20);
  assert.equal(banterChance(5, 5, -5), 100);
});

test("only a creature with a language can banter", () => {
  assert.equal(
    knowsLanguage({ system: { traits: { languages: { value: new Set(["common"]) } } } }),
    true,
  );
  assert.equal(
    knowsLanguage({
      system: { traits: { languages: { value: new Set(), custom: "Goblin cant" } } },
    }),
    true,
  );
  assert.equal(
    knowsLanguage({ system: { traits: { languages: { value: new Set(), custom: "" } } } }),
    false,
  );
});

test("the target is described by species, primary class and gender", () => {
  const pc = {
    name: "PT Rogue",
    system: { details: { race: { name: "Halfling" }, gender: "Female" } },
    items: [
      { type: "class", name: "Fighter", system: { levels: 1 } },
      { type: "class", name: "Rogue", system: { levels: 4 } },
    ],
  };
  assert.deepEqual(describePc(pc), {
    name: "PT Rogue",
    species: "Halfling",
    cls: "Rogue",
    gender: "Female",
  });
});

test("a model reply becomes one clean line", () => {
  assert.equal(
    cleanLine('Goblin Boss: "Run home, little halfling!"\nextra'),
    "Run home, little halfling!",
  );
  assert.equal(cleanLine("\n  “Your spells smell of mildew.”  "), "Your spells smell of mildew.");
});
