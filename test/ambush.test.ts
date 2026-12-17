import { test } from "node:test";
import assert from "node:assert/strict";
import { cannotHide, parseAmbushReply, type AmbushFacts } from "../src/ambush";
import { loreParagraph, notesNaming } from "../src/lore";

const free: AmbushFacts = {
  playerOwned: false,
  container: false,
  hiddenToken: false,
  alreadyHidden: false,
  defeated: false,
  hasStealth: true,
  watched: false,
};

test("an unwatched, visible NPC may choose; anything else is refused with the reason", () => {
  assert.equal(cannotHide(free), null);
  assert.equal(cannotHide({ ...free, watched: true }), "a player character can see it");
  assert.equal(cannotHide({ ...free, alreadyHidden: true }), "already hidden");
  assert.equal(cannotHide({ ...free, playerOwned: true }), "a player's character");
  assert.equal(cannotHide({ ...free, defeated: true }), "defeated");
  assert.equal(cannotHide({ ...free, container: true }), "a container");
  assert.equal(cannotHide({ ...free, hiddenToken: true }), "hidden by the Gamemaster");
  assert.equal(cannotHide({ ...free, hasStealth: false }), "no Stealth skill");
});

test("the reply must carry a real boolean", () => {
  assert.deepEqual(parseAmbushReply('Sure. {"hide": true, "reason": "Intruders come this way."}'), {
    hide: true,
    reason: "Intruders come this way.",
  });
  assert.equal(parseAmbushReply('{"hide": false}').hide, false);
  assert.throws(() => parseAmbushReply('{"hide": "yes"}'), /true or false/);
  assert.throws(() => parseAmbushReply("I would hide."), /no JSON/);
});

test("only notes naming this creature are kept, trimmed", () => {
  const notes = [
    "The Goblin Boss, Grakk, fears the shrine's priest and wants the key for himself.",
    "Lily Nightshade owes the thieves' guild 40 gold.",
    `Goblin Warrior: loyal to Grakk. ${"x".repeat(600)}`,
  ];
  const boss = notesNaming(notes, ["Goblin Boss", "Goblin Boss"]);
  assert.equal(boss.length, 1);
  assert.match(boss[0], /Grakk/);
  const warrior = notesNaming(notes, ["Goblin Warrior"]);
  assert.equal(warrior.length, 1);
  assert.ok(warrior[0].length <= 400 && warrior[0].endsWith("…"));
  assert.deepEqual(notesNaming(notes, ["Ox"]), []);
  assert.equal(loreParagraph([]), "");
  assert.match(loreParagraph(boss), /never reveal their secrets aloud/);
});
