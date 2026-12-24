import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blockedByShield,
  canFireUnattended,
  healthState,
  isFollowUpStep,
  isHelperActivity,
  plain,
  rangedForm,
} from "../src/snapshot";

test("a two-handed weapon is not an option while a shield is equipped (when Midi enforces it)", () => {
  const bow = { system: { attackModes: [{ value: "twoHanded" }] } };
  const versatile = { system: { attackModes: [{ value: "oneHanded" }, { value: "twoHanded" }] } };
  const shielded = { system: { attributes: { ac: { shield: 2 } } } };
  const bare = { system: { attributes: { ac: { shield: 0 } } } };
  assert.equal(blockedByShield(bow, shielded, { checkTwoHanded: true }), true);
  assert.equal(blockedByShield(bow, bare, { checkTwoHanded: true }), false);
  assert.equal(blockedByShield(versatile, shielded, { checkTwoHanded: true }), false);
  assert.equal(blockedByShield(bow, shielded, { checkTwoHanded: false }), false);
});

test("an ammunition weapon is offered only with ammunition to load and no confirmation asked", () => {
  const bow = (ammo: { value: string; disabled?: boolean }[]) => ({
    system: { properties: new Set(["amm", "two"]), ammunitionOptions: ammo },
  });
  assert.equal(canFireUnattended(bow([])), false, "no arrows");
  assert.equal(canFireUnattended(bow([{ value: "a", disabled: true }])), false, "arrows used up");
  assert.equal(canFireUnattended(bow([{ value: "a" }])), true);
  assert.equal(
    canFireUnattended(bow([{ value: "a" }]), { gmConfirmAmmunition: true }),
    false,
    "Midi would ask",
  );
  assert.equal(
    canFireUnattended({ system: { properties: new Set(["fin"]) } }),
    true,
    "no ammunition needed",
  );
});

test("a spell's later step is not a spell for free; a spell that never spends a slot is itself", () => {
  const spell = (level: number, slots: boolean[]) => {
    const item: any = { type: "spell", system: { level } };
    item.system.activities = {
      contents: slots.map((spellSlot) => ({ item, consumption: { spellSlot } })),
    };
    return item.system.activities.contents;
  };
  const [cast, heal] = spell(2, [true, false]);
  assert.equal(isFollowUpStep(cast), false);
  assert.equal(isFollowUpStep(heal), true, "Aid's healing step");
  assert.equal(isFollowUpStep(spell(1, [false])[0]), false, "its only step");
  assert.equal(isFollowUpStep(spell(0, [true, false])[1]), false, "a cantrip costs nothing");
  assert.equal(isFollowUpStep({ item: { type: "weapon", system: {} } }), false);
});

test("a stat block's melee-or-ranged attack is also offered at range; a thrown weapon is not", () => {
  const modes = [{ value: "oneHanded" }, { rule: true }, { value: "thrown" }];
  const weapon = (type: string, value: number | null, attackModes = modes) => ({
    system: { type: { value: type }, range: { value, reach: 5 }, attackModes },
  });
  const melee = { attack: { type: { value: "melee" } } };
  assert.deepEqual(rangedForm(weapon("natural", 60), melee), { rangeFt: 60, mode: "thrown" });
  assert.equal(rangedForm(weapon("simpleM", 20), melee), null, "a spear leaves the hand");
  assert.equal(rangedForm(weapon("natural", null, [{ value: "oneHanded" }]), melee), null, "bite");
  assert.equal(rangedForm(weapon("natural", 60), { attack: { type: { value: "ranged" } } }), null);
});

test("sheet prose reads as words: inline references rendered, markup dropped", () => {
  const html =
    "<p>The goblin makes two attacks, using [[/item Scimitar]] or [[/item Shortbow]] in any combination. The [[lookup @name]] uses [[lookup @item.name]].</p>";
  assert.equal(
    plain(html, 300, { actor: "Goblin Boss", item: "Multiattack" }),
    "The goblin makes two attacks, using Scimitar or Shortbow in any combination. The Goblin Boss uses Multiattack.",
  );
  assert.equal(
    plain("Hits @UUID[Compendium.x.y]{Grappled} targets [[/r 1d6]].", 100),
    "Hits Grappled targets.",
  );
});

test("automation helpers and self-granted advantage are not options", () => {
  assert.equal(isHelperActivity({ name: "Attack with Advantage" }), true);
  assert.equal(isHelperActivity({ name: "Disadvantage Attack" }), true);
  assert.equal(
    isHelperActivity({ name: "Midi Attack", midiProperties: { automationOnly: true } }),
    true,
  );
  assert.equal(
    isHelperActivity({ name: "Midi Attack", midiProperties: { automationOnly: false } }),
    false,
  );
});

test("health reads as what anyone can see", () => {
  assert.equal(healthState({ value: 10, max: 10 }), "unhurt");
  assert.equal(healthState({ value: 7, max: 10 }), "hurt");
  assert.equal(healthState({ value: 4, max: 10 }), "badly hurt");
  assert.equal(healthState({ value: 0, max: 10 }), "down");
});
