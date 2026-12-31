import { test } from "node:test";
import assert from "node:assert/strict";
import { deedOf, deedsIn, looksOf, note } from "../src/deeds";

const spell = (type: string, parts: unknown[] = []) => ({
  type,
  damage: { parts },
  item: { type: "spell" },
});

test("what a character is seen to do", () => {
  assert.equal(deedOf(spell("heal")), "healed");
  assert.equal(deedOf({ type: "heal", item: { type: "feat" } }), "healed", "Divine Spark");
  assert.equal(deedOf({ type: "heal", item: { type: "consumable" } }), null, "anyone has a potion");
  assert.equal(deedOf(spell("attack")), "blasted");
  assert.equal(deedOf(spell("save", ["8d6"])), "blasted", "Fireball");
  assert.equal(deedOf(spell("save")), "hindered", "Hypnotic Pattern");
  assert.equal(deedOf(spell("utility")), null);
  assert.equal(deedOf({ type: "attack", item: { type: "weapon" } }), null);
  assert.equal(deedOf(undefined), null);
});

test("what a character looks like: armour, weapons in hand, deeds", () => {
  const gear = (type: string, kind: string, name = kind, equipped = true) => ({
    type,
    name,
    system: { equipped, type: { value: kind } },
  });
  const fighter = {
    items: [
      gear("equipment", "heavy"),
      gear("equipment", "shield"),
      gear("weapon", "martialM", "Longsword"),
      gear("weapon", "martialM", "Longsword"),
      gear("weapon", "simpleR", "Light Crossbow", false),
    ],
  };
  assert.equal(looksOf(fighter), "heavy armour and a shield, holds Longsword");
  note("c", "wizard", "blasted");
  note("c", "wizard", "blasted");
  note("c", "wizard", "hindered");
  assert.equal(
    looksOf({ items: [] }, deedsIn("c", "wizard")),
    "no armour, has hurled harmful spells (2 times), has hindered you with spells",
  );
  assert.equal(deedsIn("c", "cleric"), undefined);
});
