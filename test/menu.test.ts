import { test } from "node:test";
import assert from "node:assert/strict";
import { describeMenu, fallbackChoice, validateChoice, type NpcSnap } from "../src/menu";
import { classify } from "../src/roles";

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

test("multiattack lists legal attacks, capped", () => {
  const c = validateChoice(
    {
      action: {
        use: "multiattack",
        attacks: [
          { use: "a1", targets: ["PT Fighter"] },
          { use: "a1", targets: ["PT Fighter"] },
        ],
      },
    },
    boss,
  );
  assert.equal(c.action.attacks?.length, 2);
  const five = Array.from({ length: 5 }, () => ({ use: "a1", targets: ["PT Fighter"] }));
  assert.throws(
    () => validateChoice({ action: { use: "multiattack", attacks: five } }, boss),
    /at most/,
  );
  assert.throws(
    () =>
      validateChoice(
        { action: { use: "multiattack", attacks: [] } },
        { ...boss, multiattack: null },
      ),
    /no Multiattack/,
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
  assert.match(text, /multiattack: The goblin makes two attacks/);
  assert.match(text, /- dodge:/);
});

test("roles follow the sheet", () => {
  const act = (
    kind: string,
    rangeFt: number | null,
    aims: "enemy" | "ally" | "any" = "enemy",
    imposes = false,
  ) => ({ kind, rangeFt, aims, imposes });
  const base = { hpMax: 20, ac: 13, speedFt: 30, stealthy: false, slippery: false };
  assert.equal(classify({ ...base, activities: [act("attack", 150)] }).role, "Artillery");
  assert.equal(classify({ ...base, hpMax: 80, activities: [act("attack", 5)] }).role, "Brute");
  assert.equal(classify({ ...base, ac: 18, activities: [act("attack", 5)] }).role, "Soldier");
  assert.equal(
    classify({ ...base, slippery: true, activities: [act("attack", 5)] }).role,
    "Skirmisher",
  );
  assert.equal(
    classify({ ...base, stealthy: true, activities: [act("attack", 5)] }).role,
    "Lurker",
  );
  assert.equal(
    classify({
      ...base,
      activities: [act("save", 60, "enemy", true), act("save", 30, "enemy", true)],
    }).role,
    "Controller",
  );
  assert.equal(
    classify({ ...base, activities: [act("attack", 5), act("heal", 30, "ally")] }).leader,
    true,
  );
});
