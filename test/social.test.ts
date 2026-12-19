import { test } from "node:test";
import assert from "node:assert/strict";
import { SOCIAL, socialDc, socialEffect } from "../src/social";

test("the DC is 10 + proficiency bonus + the named ability's modifier", () => {
  assert.equal(socialDc(2, 1), 13);
  assert.equal(socialDc(3, -1), 12);
  assert.equal(socialDc(undefined as unknown as number, 0), 10);
});

test("each action uses its own skill and DC ability", () => {
  const table = Object.fromEntries(
    Object.entries(SOCIAL).map(([k, v]) => [k, `${v.skill}/${v.dcAbility}`]),
  );
  assert.deepEqual(table, {
    intimidate: "itm/cha",
    persuade: "per/wis",
    deceive: "dec/int",
    perform: "prf/cha",
    ambush: "ste/wis",
    distract: "slt/int",
  });
});

test("meeting the DC wins; below it, the action's failure applies", () => {
  assert.deepEqual(socialEffect("intimidate", 13, 13), { kind: "condition", status: "frightened" });
  assert.deepEqual(socialEffect("intimidate", 12, 13), { kind: "rage" });
  assert.deepEqual(socialEffect("persuade", 15, 13), { kind: "noTarget" });
  assert.deepEqual(socialEffect("persuade", 9, 13), { kind: "insist" });
  assert.deepEqual(socialEffect("deceive", 20, 13), { kind: "condition", status: "paralyzed" });
  assert.deepEqual(socialEffect("perform", 20, 13), { kind: "condition", status: "charmed" });
  assert.deepEqual(socialEffect("ambush", 20, 13), { kind: "condition", status: "restrained" });
  assert.deepEqual(socialEffect("ambush", 2, 13), { kind: "insist" });
  assert.deepEqual(socialEffect("distract", 2, 13), { kind: "rage" });
});
