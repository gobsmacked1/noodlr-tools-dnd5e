import { test } from "node:test";
import assert from "node:assert/strict";
import { healthState, isHelperActivity, plain } from "../src/snapshot";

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
