import { test } from "node:test";
import assert from "node:assert/strict";

(globalThis as any).Hooks ??= { on() {}, once() {} };
const { belongsTo, calledWith, callingOf } = await import("../src/summons");

const summon = (o: any = {}) => ({
  type: "summon",
  summon: { mode: o.mode ?? "" },
  profiles: o.profiles ?? [{ _id: "p1", uuid: "Actor.defender", name: "" }],
  range: { value: o.range },
});

test("what a summoning brings into a fight, and which ones have no place in one", () => {
  const defender = callingOf({ name: "Steel Defender" }, summon({ range: 5 }));
  assert.deepEqual(defender, {
    profile: "p1",
    uuid: "Actor.defender",
    name: "Steel Defender",
    force: false,
    rangeFt: 5,
  });
  assert.equal(callingOf({ name: "Spiritual Weapon" }, summon({ range: 60 }))?.force, true);
  assert.equal(callingOf({ name: "Mage Hand" }, summon()), null);
  assert.equal(callingOf({ name: "Conjure Something" }, summon({ mode: "cr" })), null);
  assert.equal(callingOf({ name: "Summon Beast" }, summon({ profiles: [] })), null);
  assert.equal(callingOf({ name: "Mace" }, { type: "attack" }), null);
});

test("a called creature is known by the item that called it, while it stands", () => {
  const token = (origin: string, hp: number) => ({
    actor: {
      flags: { dnd5e: { summon: { origin } } },
      system: { attributes: { hp: { value: hp } } },
    },
  });
  const up = token("Actor.a1.Item.i1", 9);
  const scene = { tokens: [token("Actor.a1.Item.i1", 0), up, { actor: null }] };
  assert.equal(calledWith(scene, { uuid: "Actor.a1.Item.i1" }), up);
  assert.equal(calledWith(scene, { uuid: "Actor.a1.Item.i2" }), null);
  // The same spell, given by a feature as well.
  (globalThis as any).fromUuidSync = () => ({ name: "Find Steed" });
  const twin = { uuid: "Actor.a1.Item.i2", name: "Find Steed", actor: { uuid: "Actor.a1" } };
  assert.equal(calledWith(scene, twin), up);
  assert.equal(calledWith(scene, { ...twin, name: "Steel Defender" }), null);
  assert.equal(calledWith(scene, { ...twin, actor: { uuid: "Actor.b" } }), null);
  assert.equal(belongsTo(up, { uuid: "Actor.a1" }), true);
  assert.equal(belongsTo(up, { uuid: "Actor.a" }), false);
  assert.equal(belongsTo({ actor: null }, { uuid: "Actor.a1" }), false);
});
