import { test } from "node:test";
import assert from "node:assert/strict";

(globalThis as any).Hooks ??= { on() {}, once() {} };
const { means, newIn, slotFor } = await import("../src/ready");
const { describeMenu, readyKeys, validateChoice } = await import("../src/menu");

test("whose doing sets a readied action off", () => {
  const me = { id: "a", disposition: 1 };
  const foe = { id: "b", disposition: -1 };
  const friend = { id: "c", disposition: 1 };
  assert.equal(means("enemy", me, foe), true);
  assert.equal(means("enemy", me, friend), false);
  assert.equal(means("ally", me, friend), true);
  assert.equal(means("anyone", me, friend), true);
  assert.equal(means("b", me, foe), true);
  assert.equal(means("c", me, foe), false);
  assert.equal(means("anyone", me, me), false, "one's own doing is no trigger");
  assert.deepEqual(newIn(new Set(["b"]), ["b", "d"]), ["d"]);
});

test("the slot a readied spell costs: the lowest that will do", () => {
  const spells = { spell1: { value: 0 }, spell2: { value: 1 }, pact: { value: 2, level: 3 } };
  assert.equal(slotFor(spells, 1), "spell2");
  assert.equal(slotFor(spells, 3), "pact");
  assert.equal(slotFor(spells, 4), null);
  assert.equal(slotFor({}, 1), null);
});

test("Ready is there only for who can reach nobody", () => {
  const sword = {
    key: "a1",
    uuid: "x",
    label: "Longsword",
    timing: "action" as const,
    rangeFt: 5,
    targeted: true,
    maxTargets: 1,
    aims: "enemy" as const,
    note: "",
    melee: true,
    harm: 8,
  };
  const foe = (walk: number | null) => ({
    name: "Orc",
    uuid: "o",
    side: "enemy" as const,
    distanceFt: 60,
    state: "unhurt",
    conditions: [],
    walkFt: { a1: walk },
  });
  const npc = (walk: number | null, more: any = {}): any => ({
    name: "Guard",
    speedFt: 30,
    role: "Soldier",
    state: "unhurt",
    conditions: [],
    activities: [sword, { ...sword, key: "a2", label: "Smite", slot: true }],
    multiattack: null,
    creatures: [foe(walk)],
    canReady: true,
    ...more,
  });
  assert.deepEqual(readyKeys(npc(55)), ["a1"], "and nothing that costs a slot");
  assert.deepEqual(readyKeys(npc(25)), [], "one it can walk up to");
  assert.deepEqual(readyKeys(npc(55, { canReady: false })), []);
  assert.deepEqual(readyKeys(npc(55, { creatures: [] })), [], "no fight in sight or hearing");
  assert.match(describeMenu(npc(55)), /- ready: you can reach nobody now/);
  assert.doesNotMatch(describeMenu(npc(25)), /- ready:/);
  const c = validateChoice({ action: { use: "ready", ready: "a1" } }, npc(55));
  assert.deepEqual(c.action, { use: "ready", ready: "a1" });
  assert.throws(() => validateChoice({ action: { use: "ready" } }, npc(25)), /no call to ready/);
});
