import { test } from "node:test";
import assert from "node:assert/strict";
import {
  describeMenu,
  fallbackChoice,
  validateChoice,
  withoutBonus,
  type NpcSnap,
} from "../src/menu";

const boss: NpcSnap = {
  name: "Goblin Boss",
  speedFt: 30,
  role: "Skirmisher",
  state: "unhurt",
  conditions: [],
  multiattack: "The goblin makes two attacks with its Scimitar.",
  activities: [
    {
      key: "a1",
      uuid: "u1",
      label: "Scimitar",
      timing: "action",
      rangeFt: 5,
      targeted: true,
      maxTargets: 1,
      aims: "enemy",
      note: "",
    },
    {
      key: "a2",
      uuid: "u2",
      label: "Shortbow",
      timing: "action",
      rangeFt: 80,
      targeted: true,
      maxTargets: 1,
      aims: "enemy",
      note: "",
    },
    {
      key: "a3",
      uuid: "u3",
      label: "Nimble Escape",
      timing: "bonus",
      rangeFt: null,
      targeted: false,
      maxTargets: 0,
      aims: "any",
      note: "Disengage or Hide",
    },
  ],
  creatures: [
    {
      name: "PT Fighter",
      uuid: "t1",
      side: "enemy",
      distanceFt: 25,
      state: "unhurt",
      conditions: [],
    },
    { name: "PT Wizard", uuid: "t2", side: "enemy", distanceFt: 70, state: "hurt", conditions: [] },
    { name: "Goblin", uuid: "t3", side: "ally", distanceFt: 10, state: "unhurt", conditions: [] },
  ],
};

test("a legal choice passes, normalised", () => {
  const c = validateChoice(
    {
      move: { toward: "pt fighter" },
      action: { use: "a1", targets: ["PT Fighter"] },
      bonus: { use: "a3" },
      say: "Die!",
      reason: "closest",
    },
    boss,
  );
  assert.deepEqual(c.move, { toward: "PT Fighter", when: "before" });
  assert.deepEqual(c.action, { use: "a1", targets: ["PT Fighter"] });
  assert.deepEqual(c.bonus, { use: "a3" });
});

test("out of reach, wrong side, wrong timing and unknown options are refused with a reason", () => {
  assert.throws(
    () => validateChoice({ action: { use: "a1", targets: ["PT Wizard"] } }, boss),
    /out of reach/,
  );
  assert.throws(
    () => validateChoice({ action: { use: "a2", targets: ["Goblin"] } }, boss),
    /not meant for/,
  );
  assert.throws(() => validateChoice({ action: { use: "a3" } }, boss), /not an action/);
  assert.throws(
    () => validateChoice({ action: { use: "fireball" } }, boss),
    /not one of your options/,
  );
  assert.throws(
    () => validateChoice({ action: { use: "a2", targets: ["Dragon"] } }, boss),
    /not a creature you can see/,
  );
});

test("a turn spoiled only by its bonus action is kept without it", () => {
  const heal = { ...boss.activities[1], label: "Cure Wounds", slot: true, aims: "ally" as const };
  const mark = {
    ...boss.activities[1],
    key: "a4",
    label: "Hunter's Mark",
    timing: "bonus" as const,
    rangeFt: 30,
    slot: true,
  };
  const ranger = { ...boss, activities: [boss.activities[0], heal, mark] };
  const twoSlots = {
    action: { use: "a2", targets: ["Goblin"] },
    bonus: { use: "a4", targets: ["PT Fighter"] },
  };
  assert.match(
    describeMenu(ranger),
    /Bonus actions \(at most one; if your action uses a spell slot/,
  );
  assert.match(describeMenu(boss), /Bonus actions \(at most one\):/);
  assert.throws(() => validateChoice(twoSlots, ranger), /only one spell a turn/);
  const kept = withoutBonus(twoSlots, ranger);
  assert.deepEqual(kept?.action, { use: "a2", targets: ["Goblin"] });
  assert.equal(kept?.bonus, null);

  // Both take a slot, and the bonus action would bring back a friend who is down: that one is kept.
  const word = {
    ...boss.activities[1],
    key: "a5",
    label: "Healing Word",
    timing: "bonus" as const,
    aims: "ally" as const,
    rangeFt: 60,
    melee: false,
    slot: true,
    note: "heals about 5",
  };
  const bolt = { ...boss.activities[1], key: "a6", label: "Guiding Bolt", slot: true };
  const friend = { ...boss.creatures[0], name: "Friend", side: "ally" as const, walkFt: undefined };
  const at = (state: string, dead = false) => ({
    ...boss,
    activities: [boss.activities[0], bolt, word],
    creatures: [...boss.creatures, { ...friend, state, dead }],
  });
  const both = {
    action: { use: "a6", targets: ["PT Fighter"] },
    bonus: { use: "a5", targets: ["Friend"] },
  };
  const saved = withoutBonus(both, at("down"));
  assert.equal(saved?.bonus?.use, "a5");
  assert.notEqual(saved?.action.use, "a6");
  assert.equal(withoutBonus(both, at("hurt"))?.action.use, "a6", "only hurt: the attack stays");
  assert.equal(withoutBonus(both, at("down", true))?.bonus ?? null, null, "dead: no use");

  const farMark = {
    action: { use: "a1", targets: ["PT Fighter"] },
    bonus: { use: "a4", targets: ["PT Wizard"] },
  };
  // An action given as the bonus action: the refusal says where it belongs, and what is open instead.
  assert.throws(
    () =>
      validateChoice(
        { action: { use: "a1", targets: ["PT Fighter"] }, bonus: { use: "a2" } },
        ranger,
      ),
    /Cure Wounds is an action, not a bonus action.*Your bonus actions: a4 \(Hunter.s Mark\)/,
  );
  assert.throws(() => validateChoice(farMark, ranger), /out of reach/);
  assert.equal(withoutBonus(farMark, ranger)?.action.use, "a1");

  // The action itself is at fault, there is none, or there was no reply: nothing to keep.
  const farBlow = { ...farMark, action: { use: "a1", targets: ["PT Wizard"] } };
  assert.equal(withoutBonus(farBlow, ranger), null);
  assert.equal(withoutBonus({ bonus: farMark.bonus }, ranger), null);
  assert.equal(withoutBonus(null, ranger), null);
});

test("healing reaches the living it can, never the dead; only a raising spell does", () => {
  const heal = {
    ...boss.activities[1],
    key: "h1",
    label: "Mass Healing Word",
    aims: "ally" as const,
    rangeFt: 60,
    maxTargets: 6,
  };
  const raise = { ...heal, key: "h2", label: "Revivify", raises: true, maxTargets: 1 };
  const ally = { ...boss.creatures[2], walkFt: { h1: 0, h2: 0 } };
  const cleric = {
    ...boss,
    activities: [heal, raise],
    creatures: [
      { ...ally, name: "Fallen", state: "down" },
      { ...ally, name: "Walled", state: "down", walkFt: { h1: null, h2: null } },
      { ...ally, name: "Dead", state: "down", dead: true },
    ],
  };
  const on = (use: string, targets: string[]) =>
    validateChoice({ action: { use, targets } }, cleric).action.targets;
  assert.deepEqual(on("h1", ["Walled", "Fallen", "Dead", "yourself"]), ["Fallen", "yourself"]);
  assert.throws(() => on("h1", ["Walled"]), /out of reach/);
  assert.throws(() => on("h1", ["Dead"]), /is dead/);
  assert.deepEqual(on("h2", ["Dead"]), ["Dead"]);
  assert.throws(() => on("h2", ["Fallen"]), /not meant for/);
  const menu = describeMenu(cleric);
  assert.match(menu, /Mass Healing Word.*can be used on: yourself, Fallen$/m);
  assert.match(menu, /Revivify.*can be used on: Dead$/m);
  assert.match(menu, /- Dead — ally, 10 ft, dead/);
});

test("a teleport brings a far foe within reach, or takes one away from all of them", () => {
  const jaunt = {
    key: "a9",
    uuid: "u9",
    label: "Teleport",
    item: "Teleport",
    timing: "bonus" as const,
    rangeFt: null,
    targeted: false,
    maxTargets: 0,
    aims: "ally" as const,
    note: "",
    teleportFt: 70,
  };
  const dog = { ...boss, speedFt: 20, activities: [boss.activities[0], jaunt] };
  const bite = { use: "a1", targets: ["PT Wizard"] };
  assert.throws(() => validateChoice({ action: bite }, dog), /out of reach/, "70 ft away");
  const c = validateChoice({ action: bite, bonus: { use: "a9", targets: ["PT Wizard"] } }, dog);
  assert.deepEqual(c.action, bite);
  assert.deepEqual(c.bonus, { use: "a9", targets: ["PT Wizard"] });
  const other = { use: "a9", targets: ["PT Fighter"] };
  assert.throws(() => validateChoice({ action: bite, bonus: other }, dog), /out of reach/);
  assert.deepEqual(
    validateChoice({ action: { use: "dodge" }, bonus: { use: "Teleport" } }, dog).bonus,
    {
      use: "a9",
    },
  );
  const short = { ...dog, activities: [boss.activities[0], { ...jaunt, teleportFt: 40 }] };
  assert.throws(
    () => validateChoice({ action: { use: "dodge" }, bonus: c.bonus }, short),
    /too far away for Teleport/,
  );
  assert.match(describeMenu(dog), /- a9: Teleport — teleports you up to 70 ft/);
});
test("with no enemy in view, the fallback goes to the fight it hears", () => {
  const alone = { ...boss, creatures: [boss.creatures[2]] };
  assert.equal(fallbackChoice(alone).action.use, "dodge");
  const hears = { ...alone, fighting: { direction: "north", feet: 40 } };
  assert.equal(fallbackChoice(hears).action.use, "dash");
});

test("a creature seen through a window can be shot but not reached in melee", () => {
  const behind: NpcSnap = {
    ...boss,
    activities: boss.activities.map((a) => (a.key === "a1" ? { ...a, melee: true } : a)),
    creatures: [{ ...boss.creatures[0], walkable: false }],
  };
  assert.throws(
    () => validateChoice({ action: { use: "a1", targets: ["PT Fighter"] } }, behind),
    /out of reach/,
  );
  assert.equal(
    validateChoice({ action: { use: "a2", targets: ["PT Fighter"] } }, behind).action.use,
    "a2",
  );
  assert.match(describeMenu(behind), /PT Fighter — enemy, 25 ft, unhurt \(beyond a wall or window/);
});

test("a creature behind total cover cannot be targeted at all, and the fallback looks elsewhere", () => {
  const covered: NpcSnap = {
    ...boss,
    creatures: [{ ...boss.creatures[0], totalCover: true }],
  };
  for (const use of ["a1", "a2"]) {
    assert.throws(
      () => validateChoice({ action: { use, targets: ["PT Fighter"] } }, covered),
      /out of reach/,
    );
  }
  assert.match(describeMenu(covered), /behind total cover/);
  assert.equal(fallbackChoice(covered).action.use, "dash");
});

test("a wall that blocks one option is named on the creature and on the option", () => {
  const a = boss.activities.find((x) => x.targeted)!;
  const walled: NpcSnap = { ...boss, creatures: [{ ...boss.creatures[0], blocked: [a.key] }] };
  const text = describeMenu(walled);
  assert.ok(text.includes(`a wall blocks ${a.label} (${a.key}) at them`));
  assert.ok(
    text.includes(`${a.key}: ${a.label}`) &&
      text.includes(`a wall blocks it at ${boss.creatures[0].name}`),
  );
});

test("reach is what it would really walk, around walls, and the menu says who", () => {
  const f = boss.creatures[0];
  const melee = (walk: number | null, extra = {}): NpcSnap => ({
    ...boss,
    activities: [{ ...boss.activities[0], melee: true }],
    creatures: [{ ...f, distanceFt: 10, walkFt: { a1: walk }, ...extra }],
  });
  const strike = { action: { use: "a1", targets: [f.name] } };
  assert.equal(validateChoice(strike, melee(25)).action.use, "a1");
  assert.throws(() => validateChoice(strike, melee(35)), /out of reach/, "10 ft away, 35 to walk");
  assert.throws(() => validateChoice(strike, melee(null)), /out of reach/, "no way there");
  // Rated behind total cover from here, but it can walk round the corner and strike.
  assert.equal(validateChoice(strike, melee(20, { totalCover: true })).action.use, "a1");
  assert.match(describeMenu(melee(25)), /can be used on: PT Fighter \(after walking 25 ft\)/);
  assert.match(describeMenu(melee(35)), /nobody in reach this turn/);
  assert.deepEqual(fallbackChoice(melee(25)).move, { toward: f.name, when: "before" });
  assert.equal(fallbackChoice(melee(0)).move, null, "already in reach: no walk");
  assert.equal(fallbackChoice(melee(35)).action.use, "dash");
});

test("dash doubles the reach of a move", () => {
  assert.throws(
    () => validateChoice({ action: { use: "a1", targets: ["PT Wizard"] } }, boss),
    /out of reach/,
  );
  assert.equal(
    validateChoice({ action: { use: "dash" }, move: { toward: "PT Wizard" } }, boss).action.use,
    "dash",
  );
});

test("the fallback closes in and strikes the nearest enemy, or dodges with nobody in sight", () => {
  assert.deepEqual(fallbackChoice(boss).action, { use: "a1", targets: ["PT Fighter"] });
  assert.deepEqual(fallbackChoice(boss).move, { toward: "PT Fighter", when: "before" });
  assert.equal(fallbackChoice({ ...boss, creatures: [] }).action.use, "dodge");
});

test("with ammunition gone, the creature falls back on what it is proficient with", () => {
  const club = {
    key: "a9",
    uuid: "u9",
    label: "Club",
    timing: "action" as const,
    rangeFt: 5,
    targeted: true,
    maxTargets: 1,
    aims: "enemy" as const,
    note: "",
    proficient: false,
  };
  const claws = { ...club, key: "a8", label: "Claws", proficient: true };
  const unarmedOnly: NpcSnap = { ...boss, multiattack: null, activities: [club, claws] };
  assert.deepEqual(fallbackChoice(unarmedOnly).action, { use: "a8", targets: ["PT Fighter"] });
  assert.match(describeMenu(unarmedOnly), /a9: Club \(not proficient\)/);
  const nothing: NpcSnap = { ...boss, multiattack: null, activities: [] };
  assert.match(describeMenu(nothing), /no attack you can make/);
  assert.equal(fallbackChoice(nothing).action.use, "dash");
});

test("the menu text lists actions, bonus actions and standard actions", () => {
  const text = describeMenu(boss);
  assert.match(text, /a1: Scimitar, range 5 ft, targets 1 enemy/);
  assert.match(text, /Bonus actions[\s\S]*a3: Nimble Escape/);
  assert.match(text, /- dodge:/);
});
