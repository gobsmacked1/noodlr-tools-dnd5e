import { test } from "node:test";
import assert from "node:assert/strict";
import {
  elect,
  obeyed,
  orderWords,
  readPlan,
  tongueFor,
  tongueToFoes,
  tonguesOf,
  understands,
  type Candidate,
} from "../src/leader-rules";
import type { Choice, NpcSnap } from "../src/menu";

const tongues = (...value: string[]) => tonguesOf({ value });

/** The band on Staging Area, as its sheets have it. */
const goblin = tongues("common", "goblin");
const captain: Candidate = {
  id: "captain",
  cr: 3,
  int: 12,
  cha: 13,
  hpMax: 66,
  tongues: goblin,
};
const hexer: Candidate = { id: "hexer", cr: 3, int: 16, cha: 10, hpMax: 34, tongues: goblin };
const boss: Candidate = { id: "boss", cr: 1, int: 10, cha: 10, hpMax: 18, tongues: goblin };
const warrior: Candidate = { id: "warrior", cr: 0.25, int: 10, cha: 8, hpMax: 9, tongues: goblin };
const worg: Candidate = {
  id: "worg",
  cr: 0.5,
  int: 7,
  cha: 8,
  hpMax: 26,
  tongues: tongues("goblin", "worg"),
};

test("languages are read from the list and the free text", () => {
  const sets = (l: any) => {
    const t = tonguesOf(l);
    return [[...t.speaks], [...t.hears]];
  };
  assert.deepEqual(sets({ value: ["Common", "goblin"] })[0], ["common", "goblin"]);
  assert.deepEqual(sets({ custom: "Common plus one other language" })[0], ["common"]);
  assert.deepEqual(sets({ custom: "any one language (usually Common)" })[0], ["common"]);
  assert.deepEqual(sets({ value: ["common"], custom: "plus one other language" })[0], ["common"]);
  const flumph = sets({ custom: "Telepathy 60 ft.,; Understands Undercommon but can't speak" });
  assert.deepEqual(flumph, [[], ["undercommon"]]);
  assert.deepEqual(sets(undefined), [[], []]);
  assert.equal(understands(tongues("ALL"), "goblin"), true);
});

test("a leader shouts what most of its band understands, its own language before Common", () => {
  assert.equal(tongueFor(goblin, [goblin, goblin, worg.tongues]), "goblin");
  assert.equal(tongueFor(goblin, [tongues("common"), tongues("common"), goblin]), "common");
  assert.equal(tongueFor(goblin, [tongues("draconic")]), null, "nobody understands it");
  assert.equal(tongueFor(tongues("sign", "common"), [tongues("sign", "common")]), "common");
  assert.equal(tongueToFoes(goblin), "common");
  assert.equal(tongueToFoes(worg.tongues), "goblin");
  assert.equal(tongueToFoes(tonguesOf({ custom: "Understands Elvish but can't speak" })), null);
});

test("the leader: rating, then wits, then hit points; the next one when it falls", () => {
  const band = [boss, warrior, worg, hexer, captain];
  assert.equal(elect(band), "captain", "as dangerous as the Hexer, a point behind in wits");
  assert.equal(elect(band.filter((c) => c !== captain)), "hexer");
  assert.equal(elect([boss, warrior, worg]), "boss");
  assert.equal(elect([warrior, worg]), "worg", "the rating of a Worg is twice a Warrior's");
  assert.equal(elect([worg]), null, "nobody left to lead");
  assert.equal(elect([]), null);
});

test("who cannot lead, and the Gamemaster's word", () => {
  const wolf: Candidate = { ...worg, id: "wolf", int: 3 };
  assert.equal(elect([{ ...wolf, cr: 9 }, boss, warrior]), "boss", "too dull to give orders");
  const lone: Candidate = { ...captain, tongues: tongues("draconic") };
  assert.equal(elect([lone, boss, warrior]), "boss", "nobody understands it");
  assert.equal(elect([{ ...captain, set: "no" }, boss, warrior]), "boss");
  assert.equal(elect([captain, boss, { ...warrior, set: "yes" }]), "warrior");
  const held = { ...captain, helpless: true };
  assert.equal(elect([held, hexer, boss]), "hexer", "nobody takes over who cannot act");
  assert.equal(elect([held, { ...boss, helpless: true }]), "captain", "unless none of them can");
  const twins = ["a", "b", "c"].map((id) => ({ ...warrior, id }));
  assert.equal(
    elect(twins, () => 0),
    "a",
  );
  assert.equal(
    elect(twins, () => 0.99),
    "c",
    "equals draw lots",
  );
});

test("a plan keeps the orders that make sense", () => {
  const read = (raw: any) => readPlan(raw, ["Cleric", "Wizard"], ["Hexer", "Worg"], "Captain");
  const p = read({
    target: "wizard",
    orders: [
      { who: "Hexer", stance: "hide" },
      { who: "worg", stance: "attack", whom: "Cleric" },
      { who: "Worg", stance: "hold" },
      { who: "Dragon", stance: "attack", whom: "Cleric" },
      { who: "Hexer", stance: "sing" },
    ],
    shout: '"Get the wizard!"',
    plan: "I hold the door",
  });
  assert.equal(p.target, "Wizard");
  assert.deepEqual(p.orders, [
    { who: "Hexer", stance: "hide", whom: null },
    { who: "Worg", stance: "attack", whom: "Cleric" },
  ]);
  const rush = read({
    target: "Wizard",
    orders: [{ who: "Worg", stance: "attack", whom: "wizard" }],
  });
  assert.deepEqual(rush.orders, [], "the common target needs no order of its own");
  const hex = read({
    target: "Cleric",
    orders: [{ who: "Hexer", stance: "hinder", whom: "Wizard" }],
  });
  assert.deepEqual(hex.orders, [{ who: "Hexer", stance: "hinder", whom: "Wizard" }]);
  assert.equal(p.shout, "Get the wizard!");
  const guard = read({ orders: [{ who: "Worg", stance: "protect", whom: "me" }] });
  assert.deepEqual(guard.orders, [{ who: "Worg", stance: "protect", whom: "Captain" }]);
  assert.throws(() => read({ target: "Dragon", orders: [] }), /no order/);
  assert.throws(() => read({ orders: [{ who: "Worg", stance: "protect", whom: "Worg" }] }));
  assert.equal(orderWords("protect", "Hexer"), "stay by Hexer and keep foes off them");
});

test("whether a turn did as ordered", () => {
  const n = {
    activities: [{ key: "a1" }, { key: "a3", area: { hits: ["Wizard", "Cleric"] } }],
  } as unknown as NpcSnap;
  const turn = (x: Partial<Choice>): Choice => ({
    move: null,
    action: { use: "a1", targets: ["Cleric"] },
    bonus: null,
    say: "",
    reason: "",
    ...x,
  });
  assert.equal(obeyed("attack", "Cleric", turn({}), n), true);
  assert.equal(obeyed("attack", "Wizard", turn({}), n), false);
  assert.equal(obeyed("attack", "Wizard", turn({ action: { use: "a3" } }), n), true, "an area");
  const both = { use: "multiattack", attacks: [{ use: "a1", targets: ["Wizard"] }] };
  assert.equal(obeyed("attack", "Wizard", turn({ action: both }), n), true);
  assert.equal(obeyed("hide", null, turn({ bonus: { use: "hide" } }), n), true);
  assert.equal(obeyed("fall back", null, turn({}), n), false);
  assert.equal(obeyed("hold", null, turn({}), n), null);
});
