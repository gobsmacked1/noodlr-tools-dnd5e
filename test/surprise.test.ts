import { test } from "node:test";
import assert from "node:assert/strict";
import { doorBetween, stepKey, worksDoors } from "../src/party/doorway";
import { caughtOut, surprised } from "../src/surprise";

test("surprised: noticed nobody, and nobody near had anything to say", () => {
  const p = (id: string, aware: boolean, ...near: string[]) => ({ id, aware, near });
  assert.deepEqual(surprised([p("scout", true), p("wizard", false, "scout")]), []);
  assert.deepEqual(surprised([p("scout", true), p("wizard", false)]), ["wizard"], "too far off");
  assert.deepEqual(surprised([p("a", false, "b"), p("b", false, "a")]), ["a", "b"]);
});

/** Tokens on a line, 5 ft a square. */
const g = globalThis as any;
const token = (
  id: string,
  disposition: number,
  square: number,
  pc = false,
  statuses: string[] = [],
) => ({
  id,
  name: id,
  disposition,
  x: square * 100,
  y: 0,
  width: 1,
  height: 1,
  parent: { grid: { size: 100, distance: 5 } },
  actor: { hasPlayerOwner: pc, statuses: new Set(statuses) },
});

test("who is caught out when the sides meet, and when a character strikes from ambush", () => {
  g.canvas = {};
  const fighter = token("fighter", 1, 0, true);
  const wizard = token("wizard", 1, 2, true);
  const rogue = token("rogue", 1, 20, true);
  const worg = token("worg", -1, 4);
  const goblin = token("goblin", -1, 5);
  const guard = token("guard", 0, 3);
  const all = [fighter, wizard, rogue, worg, goblin, guard];
  const names = (sees: string[], cause: any = { kind: "met" }, list = all) =>
    caughtOut(list, cause, (a, b) => sees.includes(`${a.id}>${b.id}`)).map((t) => t.id);

  assert.deepEqual(
    names(["worg>fighter", "fighter>worg"]),
    ["rogue"],
    "the rest were warned; the Rogue is 90 ft off; a bystander takes no side",
  );
  assert.deepEqual(names(["worg>fighter"]), ["fighter", "wizard", "rogue"], "foes in hiding");
  const ambush = { kind: "ambush", attackerId: "rogue" };
  assert.deepEqual(
    names(["worg>rogue", "goblin>rogue"], ambush),
    ["fighter", "wizard", "worg", "goblin"],
    "seen only because it struck; its friends did not know either",
  );
  assert.deepEqual(
    names(["worg>wizard", "wizard>worg"], ambush),
    [],
    "one clanking friend gives the ambush away",
  );
  const asleep = token("wizard", 1, 2, true, ["unconscious"]);
  assert.deepEqual(
    names(["wizard>worg", "worg>fighter"], { kind: "met" }, [fighter, asleep, worg]),
    ["fighter", "wizard"],
    "the unconscious notice nothing and warn nobody",
  );
});

test("a door is a way through only when it is all that stands there", () => {
  const a = { x: 50, y: 50 };
  const b = { x: 150, y: 50 };
  const door = { c: [100, 0, 100, 100] as [number, number, number, number], openable: true };
  const wall = { ...door, openable: false };
  const far = { ...door, c: [300, 0, 300, 100] as [number, number, number, number] };
  assert.equal(doorBetween(a, b, [far, door]), door);
  assert.equal(doorBetween(a, b, [door, wall]), null, "bars behind it");
  assert.equal(doorBetween(a, b, [wall]), null);
  assert.equal(doorBetween(a, b, [far]), null);
  assert.equal(stepKey({ i: 1, j: 2 }, { i: 2, j: 2 }), stepKey({ i: 2, j: 2 }, { i: 1, j: 2 }));
});

test("who can work a latch", () => {
  const can = (int: number, type: string, armed = false) => worksDoors({ int, type, armed });
  assert.equal(can(10, "fey", true), true, "a goblin");
  assert.equal(can(7, "fey"), false, "a Worg");
  assert.equal(can(14, "aberration"), true, "a Flumph");
  assert.equal(can(2, "beast"), false);
  assert.equal(can(3, "undead", true), false, "a zombie");
  assert.equal(can(8, "giant"), true);
  assert.equal(can(12, "ooze"), false);
});
