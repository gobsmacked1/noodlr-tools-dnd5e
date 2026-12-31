import { test } from "node:test";
import assert from "node:assert/strict";
import { takeCommand, watchCommands, wordOf } from "../src/commanded";

const effect = (word?: string, extra = {}) => ({
  origin: "Actor.cleric.Item.command",
  flags: { "gambits-premades": { command: true, commandWord: word } },
  ...extra,
});

test("a Command is read from its effect, live or gone as the turn started, and only once", () => {
  assert.equal(wordOf(effect("Halt")), "Halt");
  assert.equal(wordOf(effect("Dance")), null, "a word of the caster's own");
  assert.equal(wordOf(effect()), null);
  assert.equal(wordOf({ flags: {} }), null);

  const hexer: any = { uuid: "Actor.hexer", effects: [effect("Grovel")] };
  assert.equal(takeCommand(hexer)?.word, "Grovel");

  const g = globalThis as any;
  let removed: (e: any) => void = () => undefined;
  g.Hooks = { on: (_: string, f: any) => (removed = f) };
  g.game = { combats: [{ started: true, combatant: { actor: hexer } }] };
  watchCommands();
  hexer.effects = [];
  removed(effect("Halt", { parent: hexer }));
  assert.deepEqual(takeCommand(hexer), { word: "Halt", origin: "Actor.cleric.Item.command" });
  assert.equal(takeCommand(hexer), null, "done with");

  removed(effect("Halt", { parent: hexer }));
  assert.equal(takeCommand(hexer, Date.now() + 60_000), null, "long ago");
  removed(effect("Halt", { parent: { uuid: "Actor.worg" } }));
  assert.equal(takeCommand({ uuid: "Actor.worg", effects: [] }), null, "not its turn");
});
