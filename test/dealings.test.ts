import { test } from "node:test";
import assert from "node:assert/strict";
import {
  capWords,
  coinText,
  cooldownSeconds,
  dealingDc,
  DEALING_SKILLS,
  feePaid,
  pay,
  performs,
  purse,
  tierOf,
  totalCp,
  wageSp,
} from "../src/dealings-rules";

test("the wage table: 2, 4, 10, 20, 30 sp, then 10 × CR²", () => {
  assert.deepEqual([0, 0.125, 0.25, 0.5, 1, 2, 5].map(wageSp), [2, 4, 10, 20, 30, 40, 250]);
});

test("each skill has its DC ability", () => {
  const mods = { int: 1, cha: 2, wis: -1 };
  assert.equal(dealingDc("dec", 2, mods), 13);
  assert.equal(dealingDc("itm", 2, mods), 14);
  assert.equal(dealingDc("per", 2, mods), 11);
  assert.equal(dealingDc("ins", 2, mods), 14);
  assert.deepEqual(DEALING_SKILLS.insight, ["ins"]);
  assert.deepEqual(DEALING_SKILLS.recruit, ["per", "itm", "dec"]);
});

test("natural 20 and 1 decide first; then the total against the DC", () => {
  assert.equal(tierOf(20, 5, 30), "critical-success");
  assert.equal(tierOf(1, 40, 10), "critical-failure");
  assert.equal(tierOf(12, 15, 15), "success");
  assert.equal(tierOf(12, 14, 15), "failure");
});

test("who pays, who performs, and how long until the next try", () => {
  assert.deepEqual(
    ["critical-success", "success", "failure", "critical-failure"].map((t) => [
      feePaid(t as never),
      performs(t as never),
      cooldownSeconds(t as never),
    ]),
    [
      [true, true, 0],
      [true, true, 86_400],
      [false, false, 86_400],
      [true, false, 604_800],
    ],
  );
});

test("paying a wage makes change and refuses what the purse cannot cover", () => {
  const p = purse({ gp: 3, sp: 0, cp: 4 });
  assert.equal(totalCp(p), 304);
  assert.deepEqual(pay(p, 20), { pp: 0, gp: 2, ep: 0, sp: 8, cp: 4 });
  assert.equal(pay(p, 400), null);
  assert.deepEqual(pay(purse({ cp: 50 }), 30), { pp: 0, gp: 0, ep: 0, sp: 0, cp: 20 });
  assert.equal(coinText(250), "2 gp 5 sp");
});

test("a request is capped at 50 words", () => {
  assert.equal(capWords(Array.from({ length: 60 }, () => "word").join(" ")).split(" ").length, 50);
});
