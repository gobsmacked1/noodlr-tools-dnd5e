import { test } from "node:test";
import assert from "node:assert/strict";

(globalThis as any).Hooks ??= { on() {}, once() {} };
const { jumpOf, lastNight, notDue, spanOf, noted, shortsToday, undoOf, unsafe, weariness } =
  await import("../src/rests");

const H = 3600;
const calm = { fighting: false, hostileFt: null, danger: null, dying: [] };

test("no rest in hostile territory", () => {
  assert.equal(unsafe(calm), null);
  assert.match(unsafe({ ...calm, fighting: true })!, /fight on/);
  assert.match(unsafe({ ...calm, hostileFt: 55 })!, /no safe place/);
  assert.equal(unsafe({ ...calm, hostileFt: 60 }), null);
  assert.match(unsafe({ ...calm, danger: "Ann stands in Lava" })!, /Ann stands in Lava/);
  assert.match(unsafe({ ...calm, dying: ["Bo"] })!, /Bo is dying/);
});

test("when it last struck one in the morning", () => {
  const day = 24 * H;
  const at = (hour: number, minute = 0) => ({ hour, minute, second: 0 });
  const now = 10 * day;
  assert.equal(lastNight(now, at(1)), now, "on the stroke");
  assert.equal(lastNight(now, at(1, 10)), now - 600);
  assert.equal(lastNight(now, at(0, 59)), now - day + 60, "a minute to one: last night's");
  assert.equal(lastNight(now, at(20)), now - 19 * H);
  assert.equal(lastNight(now, at(2), { hoursPerDay: 20 }), now - H, "another world's day");
  // Slept from one to nine, it is due again at one.
  assert.equal(notDue("long", { hp: 5, log: { long: 9 * H } }, 25 * H), null);
});
test("who is due a rest: two short ones a day, a long one every sixteen hours", () => {
  const now = 100 * H;
  assert.equal(notDue("long", { hp: 5 }, now), null);
  assert.match(notDue("long", { hp: 5, log: { long: now - 9.5 * H } }, now)!, /7 h to go/);
  assert.equal(notDue("long", { hp: 5, log: { long: now - 16 * H } }, now), null);
  assert.equal(notDue("long", { hp: 5, log: { long: now + H } }, now), null, "a clock set back");
  assert.match(notDue("short", { hp: 0 }, now)!, /unconscious/);
  const two = { shorts: [now - 5 * H, now - 2 * H] };
  assert.match(notDue("short", { hp: 5, log: two }, now)!, /2 short rests/);
  assert.equal(notDue("short", { hp: 5, log: two }, now, 3), null);
  assert.equal(shortsToday({ shorts: [now - 25 * H, now - 2 * H] }, now), 1);
  assert.equal(shortsToday({ ...two, long: now - H }, now), 0, "a long rest since");
  assert.deepEqual(noted(two, "long", now), { long: now, shorts: [], awake: now });
  assert.equal(noted({ awake: 3 }, "short", now).awake, 3, "a short rest is no sleep");
});

test("a day without a long rest tires, once each time the clock moves", () => {
  const now = 100 * H;
  assert.deepEqual(weariness({}, now), { tires: false, awake: now });
  assert.deepEqual(weariness({ awake: now - 23 * H }, now), { tires: false, awake: now - 23 * H });
  assert.deepEqual(weariness({ awake: now - 26 * H }, now), { tires: true, awake: now - 2 * H });
  assert.deepEqual(weariness({ awake: now - 90 * H }, now), { tires: true, awake: now });
  assert.deepEqual(weariness({ awake: now + H }, now), { tires: false, awake: now });
});

test("a Gamemaster's jump of the clock is a journey, not a punishment", () => {
  assert.equal(jumpOf(60), null, "the clock ticks");
  assert.equal(jumpOf(6), null, "a round");
  assert.equal(jumpOf(-3 * 24 * H), null, "back is no journey");
  assert.equal(jumpOf(2 * H), "skipped");
  assert.equal(jumpOf(8 * H), "slept");
  assert.equal(jumpOf(10 * 24 * H), "slept");
  assert.equal(spanOf(8 * H), "8 hours");
  assert.equal(spanOf(24 * H), "1 day");
  assert.equal(spanOf(76 * H), "3 days and 4 hours");
});
test("exhaustion is undone: a level given back, a level taken away", () => {
  const e = (level: number) => ({ _id: "x", statuses: ["exhaustion"], system: { level } });
  const of = (was: any[], now: any[]): any[] =>
    undoOf({ uuid: "Actor.x", toObject: () => ({ effects: now }) }, { effects: was });
  assert.deepEqual(of([e(2)], [e(1)]), [
    { op: "update", uuid: "Actor.x.ActiveEffect.x", data: { "system.level": 2 } },
  ]);
  assert.deepEqual(of([], [e(1)]), [{ op: "delete", uuid: "Actor.x.ActiveEffect.x" }]);
});
test("a rest is undone to the last hit die", () => {
  const was = {
    system: { attributes: { hp: { value: 3, max: 30 } }, spells: { spell1: { value: 0 } } },
    items: [
      { _id: "c", system: { hd: { spent: 1 }, uses: { spent: 0 } } },
      { _id: "f", system: { uses: { spent: 2 }, activities: { a: { uses: { spent: 1 } } } } },
      { _id: "gone", system: {} },
    ],
    effects: [{ _id: "e1" }],
  };
  const now = structuredClone(was) as any;
  now.system.attributes.hp.value = 30;
  now.system.spells.spell1.value = 4;
  now.items = now.items.slice(0, 2);
  now.items[0].system.hd.spent = 3;
  now.items[1].system.uses.spent = 0;
  now.items[1].system.activities.a.uses.spent = 0;
  now.effects = [];
  const ops: any[] = undoOf({ uuid: "Actor.x", toObject: () => now }, was);
  assert.deepEqual(
    ops.map((o) => `${o.op} ${o.uuid ?? o.documentName}`),
    [
      "update Actor.x",
      "update Actor.x.Item.c",
      "update Actor.x.Item.f",
      "create Item",
      "create ActiveEffect",
    ],
  );
  assert.deepEqual(ops[1].data, { "system.hd.spent": 1 });
  assert.deepEqual(ops[2].data, { "system.uses.spent": 2, "system.activities.a.uses.spent": 1 });
  assert.equal(undoOf({ uuid: "Actor.x", toObject: () => was }, was).length, 0);
});
