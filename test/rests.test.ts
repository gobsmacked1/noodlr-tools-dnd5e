import { test } from "node:test";
import assert from "node:assert/strict";

(globalThis as any).Hooks ??= { on() {}, once() {} };
const { ruling, undoOf } = await import("../src/rests");

const one = (name: string, o: any = {}) => ({
  name,
  hp: 10,
  dead: false,
  stable: false,
  sinceLongH: null,
  ...o,
});
const facts = (o: any = {}) => ({
  kind: "short" as const,
  fighting: false,
  hostileFt: null,
  danger: null,
  party: [one("Ann"), one("Bo")],
  ...o,
});
const why = (o: any) => {
  const r = ruling(facts(o));
  return r.ok ? "" : r.why;
};

test("no rest in hostile territory", () => {
  assert.match(why({ fighting: true }), /fight on/);
  assert.match(why({ hostileFt: 55 }), /no safe place/);
  assert.equal(why({ hostileFt: 60 }), "");
  assert.match(why({ danger: "Ann stands in Lava" }), /Ann stands in Lava/);
  assert.match(why({ party: [one("Ann"), one("Bo", { hp: 0 })] }), /Bo is dying/);
});

test("who gets something out of a rest", () => {
  const party = [
    one("Ann"),
    one("Bo", { hp: 0, stable: true }),
    one("Cy", { hp: 0, dead: true }),
    one("Di", { sinceLongH: 9.5 }),
  ];
  const long = ruling(facts({ kind: "long", party }));
  assert.ok(long.ok);
  assert.deepEqual(long.rests, ["Ann"]);
  assert.match(long.left.find((x) => x.name === "Di")!.why, /7 h to go/);
  const short = ruling(facts({ party }));
  assert.ok(short.ok);
  assert.deepEqual(short.rests, ["Ann", "Di"]);
  assert.match(why({ kind: "long", party: [one("Di", { sinceLongH: 1 })] }), /15 more hour/);
  assert.equal(why({ kind: "long", party: [one("Di", { sinceLongH: 16 })] }), "");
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
