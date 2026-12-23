import { test } from "node:test";
import assert from "node:assert/strict";
import { heldByFight } from "../src/fight";

test("a fight with an area holds only those in it; one without holds everyone on the scene", () => {
  const scene = { id: "s" };
  const zone = { points: [{ x: 0, y: 0 }], reach: 60 };
  const fight = (flags: any) => [{ started: true, scene, flags, combatants: [{ tokenId: "in" }] }];
  const tok = (id: string, parent = scene) => ({ id, parent });
  assert.equal(heldByFight(tok("in"), fight({ noodlr: { zone } })), true);
  assert.equal(heldByFight(tok("out"), fight({ noodlr: { zone } })), false);
  assert.equal(heldByFight(tok("out"), fight({})), true);
  assert.equal(heldByFight(tok("in", { id: "elsewhere" }), fight({})), false);
});
