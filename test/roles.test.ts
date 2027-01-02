import { test } from "node:test";
import assert from "node:assert/strict";
import { bestAim, covers, shapeOf, type Area } from "../src/area";
import { advise, inRole } from "../src/doctrine";
import { validateChoice, type ActivitySnap, type NpcSnap } from "../src/menu";
import { classify, type RoleFacts } from "../src/roles";
import { averageOf, castThrough, hasResources, isReady, teleportFtOf } from "../src/sheet";
import { speedOf } from "../src/tiers";

const facts = (x: Partial<RoleFacts>): RoleFacts => ({
  cr: 1,
  hpMax: 26,
  ac: 13,
  walkFt: 30,
  flyFt: 0,
  stealthy: false,
  vanishes: false,
  evades: false,
  pack: false,
  shield: false,
  meleeDamage: 8,
  rangedDamage: 0,
  hinders: 0,
  harms: 1,
  aids: 0,
  ...x,
});

test("a role is what stands out on the sheet, for its challenge rating", () => {
  const role = (x: Partial<RoleFacts>) => classify(facts(x)).role;
  assert.equal(role({ cr: 2, hpMax: 68, ac: 11, walkFt: 40, meleeDamage: 13 }), "Brute", "an Ogre");
  assert.equal(role({ cr: 0.125, hpMax: 11, ac: 16, meleeDamage: 4.5, shield: true }), "Soldier");
  assert.equal(role({ meleeDamage: 0, rangedDamage: 20 }), "Artillery");
  assert.equal(role({ cr: 0.5, ac: 13, walkFt: 50, meleeDamage: 7.5 }), "Skirmisher", "a Worg");
  assert.equal(role({ stealthy: true, vanishes: true, evades: true, ac: 17 }), "Lurker");
  assert.equal(role({ hinders: 2, harms: 1, meleeDamage: 6 }), "Controller");
  assert.equal(classify(facts({ aids: 1 })).support, true);
});

const act = (key: string, extra: Partial<ActivitySnap> = {}): ActivitySnap => ({
  key,
  uuid: key,
  label: key,
  timing: "action",
  rangeFt: 5,
  melee: true,
  targeted: true,
  maxTargets: 1,
  aims: "enemy",
  note: "",
  ...extra,
});
const bow = act("bow", { rangeFt: 80, melee: false });
const hold = act("hold", { rangeFt: 60, melee: false, imposes: ["paralyzed"], saveOnly: true });
const snap = (x: Partial<NpcSnap> = {}): NpcSnap => ({
  name: "it",
  speedFt: 30,
  role: "",
  state: "unhurt",
  conditions: [],
  multiattack: null,
  bonusMoves: ["disengage", "hide"],
  hideFt: 10,
  activities: [act("sword"), bow, hold],
  creatures: [
    { name: "Fighter", uuid: "f", side: "enemy", distanceFt: 5, state: "unhurt", conditions: [] },
    {
      name: "Wizard",
      uuid: "w",
      side: "enemy",
      distanceFt: 25,
      state: "badly hurt",
      conditions: [],
      caster: true,
    },
    { name: "Pal", uuid: "p", side: "ally", distanceFt: 10, state: "badly hurt", conditions: [] },
  ],
  ...x,
});

test("each role is told what it means this turn, with names", () => {
  const say = (role: any, support = false, n = snap()) => advise(role, support, n).join(" ");
  assert.match(say("Artillery"), /Fighter stands right next to you.*get away first \(Disengage/);
  assert.match(say("Brute"), /straight for Fighter \(5 ft\)/);
  assert.match(say("Soldier"), /Hold your ground against Fighter.*Pal needs shielding/);
  assert.match(say("Skirmisher"), /Strike Wizard \(badly hurt\), then get out/);
  assert.match(
    say("Lurker"),
    /Strike Wizard, then go behind cover \(10 ft away\) and hide as your bonus/,
  );
  assert.match(say("Lurker", false, snap({ conditions: ["Hiding"] })), /You are hidden: strike/);
  assert.match(say("Lurker", false, snap({ hideFt: null })), /nowhere to hide/);
  assert.match(say("Controller"), /use hold \(hold\), on Wizard/);
  const balm = act("balm", { aims: "ally" });
  const healer = snap({ activities: [act("sword"), balm] });
  assert.match(say("Brute", true, healer), /count on you: Pal is badly hurt; balm \(balm\)/);
  assert.match(say("Brute", false, snap({ creatures: [] })), /Nobody to fight is in sight/);
});

test("a turn can be told to be in role or not", () => {
  const n = snap();
  const play = (raw: any) => validateChoice(raw, n);
  const sword = { use: "sword", targets: ["Fighter"] };
  const shot = { use: "bow", targets: ["Wizard"] };
  assert.equal(inRole("Artillery", n, play({ action: shot })), true);
  assert.equal(inRole("Artillery", n, play({ action: sword })), false);
  assert.equal(inRole("Brute", n, play({ action: { use: "hide" } })), false);
  assert.equal(inRole("Skirmisher", n, play({ action: sword })), false, "stays beside its foe");
  assert.equal(inRole("Skirmisher", n, play({ action: sword, bonus: { use: "disengage" } })), true);
  assert.equal(inRole("Lurker", n, play({ action: sword, bonus: { use: "hide" } })), true);
  assert.equal(
    inRole("Controller", n, play({ action: { use: "hold", targets: ["Wizard"] } })),
    true,
  );
  assert.equal(inRole("Controller", n, play({ action: sword })), false);
  assert.equal(inRole("Brute", snap({ creatures: [] }), play({ action: { use: "dodge" } })), null);
});

test("areas cover what the rules say: a cone is as wide as it is long", () => {
  const cone: Area = { shape: "cone", size: 30, width: 0, range: 0 };
  const east = { at: { x: 0, y: 0 }, angle: 0 };
  assert.equal(covers(cone, east, { x: 20, y: 10 }), true);
  assert.equal(covers(cone, east, { x: 20, y: 11 }), false);
  assert.equal(covers(cone, east, { x: 31, y: 0 }), false);
  assert.equal(covers(cone, east, { x: -5, y: 0 }), false);
  const line: Area = { shape: "line", size: 60, width: 5, range: 0 };
  assert.equal(covers(line, east, { x: 55, y: 2.5 }), true);
  assert.equal(covers(line, east, { x: 55, y: 3 }), false);
  const ball: Area = { shape: "sphere", size: 20, width: 0, range: 150 };
  assert.equal(covers(ball, { at: { x: 100, y: 0 }, angle: 0 }, { x: 112, y: 16 }), true);
  const cube: Area = { shape: "cube", size: 15, width: 0, range: 0 };
  assert.equal(covers(cube, east, { x: 15, y: 7.5 }), true);
  assert.equal(shapeOf("cylinder"), "sphere");
  assert.equal(shapeOf("wall"), null);
});

test("an area is put where it catches the most foes and spares friends", () => {
  const ball: Area = { shape: "sphere", size: 20, width: 0, range: 150 };
  const self = { x: 0, y: 0 };
  const foe = (id: string, x: number, y: number) => ({ id, at: { x, y }, worth: 1 });
  const two = bestAim(ball, self, [foe("a", 60, 0), foe("b", 90, 0), foe("c", 200, 0)]);
  assert.deepEqual(two?.hits.sort(), ["a", "b"]);
  const friend = { id: "pal", at: { x: 45, y: 0 }, worth: -2 };
  const spared = bestAim(ball, self, [foe("a", 60, 0), foe("b", 90, 0), friend]);
  assert.deepEqual(spared?.hits.sort(), ["a", "b"], "both foes, and not the friend");
  assert.equal(bestAim(ball, self, [foe("far", 400, 0)]), null);
  assert.equal(
    bestAim(ball, self, [foe("a", 60, 0)], () => false),
    null,
    "behind a wall",
  );
  const cone: Area = { shape: "cone", size: 30, width: 0, range: 0 };
  assert.deepEqual(
    bestAim(cone, self, [foe("n", 20, -8), foe("s", 20, 8)])?.hits.sort(),
    ["n", "s"],
    "between the two",
  );
});

test("a stat block's spell is paid for by its feature; a character casts what is prepared", () => {
  const cast: any = { type: "cast", uses: { max: 2, value: 1 } };
  const feature = { name: "Spellcasting", system: { activities: new Map([["act1", cast]]) } };
  cast.item = feature;
  const mage: any = { type: "npc", items: new Map([["feat1", feature]]), system: {} };
  const fireball: any = {
    type: "spell",
    flags: { dnd5e: { cachedFor: ".Item.feat1.Activity.act1" } },
    system: { level: 3, method: "spell" },
  };
  assert.equal(castThrough(fireball, mage), cast);
  const use = { item: fireball, actor: mage };
  assert.equal(hasResources(use, cast), true);
  cast.uses.value = 0;
  assert.equal(hasResources(use, cast), false, "used up for the day");
  assert.equal(hasResources(use, null), false, "nothing pays for it");
  const wizard = { type: "character" };
  const spell = (prepared: number, method = "spell") => ({
    type: "spell",
    system: { prepared, method, level: 1 },
  });
  assert.equal(isReady(spell(0), wizard), false);
  assert.equal(isReady(spell(1), wizard), true);
  assert.equal(isReady(spell(0, "atwill"), wizard), true);
  assert.equal(isReady(spell(0), mage), true);
});

test("what an option spends from another item has to be there", () => {
  const shape = { system: { uses: { max: 2, value: 1 } } };
  const flask = { system: { quantity: 0 } };
  const actor = { items: new Map<string, any>(Object.entries({ shape, flask })) };
  const use = (...targets: any[]) =>
    hasResources({ actor, item: { type: "feat", system: {} }, consumption: { targets } });
  assert.equal(use({ type: "itemUses", target: "shape", value: "1" }), true);
  assert.equal(use({ type: "itemUses", target: "shape", value: "2" }), false, "Flurry costs more");
  shape.system.uses.value = 0;
  assert.equal(use({ type: "itemUses", target: "shape", value: "1" }), false);
  assert.equal(use({ type: "itemUses", target: "gone", value: "1" }), false);
  assert.equal(use({ type: "material", target: "flask", value: "1" }), false);
  assert.equal(use({ type: "itemUses", target: "", value: "1" }), true, "its own: checked as ever");
  assert.equal(use(), true);
});

test("damage averages and speeds", () => {
  assert.equal(averageOf("2d6 + 3"), 10);
  assert.equal(averageOf("1d8 - 1"), 3.5);
  assert.equal(averageOf(""), 0);
  const actor = (movement: any) => ({ system: { attributes: { movement } } });
  assert.equal(speedOf(actor({ walk: 0, fly: 0 })), 0, "restrained: it goes nowhere");
});

test("what teleports the one who uses it, and how far", () => {
  const use = (name: string, a: any) => teleportFtOf({ name }, a);
  assert.equal(use("Teleport", { type: "teleport", teleport: { value: 40 } }), 40, "a Blink Dog");
  assert.equal(use("Teleport", { type: "teleport", range: { value: 40 } }), 40);
  assert.equal(use("Misty Step", { type: "utility" }), 30);
  assert.equal(use("Teleportation Circle", { type: "utility" }), 0);
  assert.equal(use("Misty Step", { type: "attack" }), 0);
});
