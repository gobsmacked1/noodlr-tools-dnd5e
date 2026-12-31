import { test } from "node:test";
import assert from "node:assert/strict";
import {
  describeMenu,
  fallbackChoice,
  validateChoice,
  type ActivitySnap,
  type NpcSnap,
} from "../src/menu";
import { stoodDown } from "../src/aggression";
import { bestAim } from "../src/area";
import { sheetText } from "../src/prose";
import { clash, commonActions, extraAttack, parseMultiattack } from "../src/rules";
import { onlyOn, readSheet, volleysOf } from "../src/sheet";

const hero = (level: number): any => ({
  type: "character",
  system: { details: { level } },
  items: [],
});

test("a Multiattack is read from its text, mixes, swaps and extras included", () => {
  const names = ["Scimitar", "Shortbow", "Rend", "Fire Breath", "Bite", "Claw", "Tail", "Slam"];
  const read = (t: string) => parseMultiattack(t, names);
  assert.deepEqual(
    read("The goblin makes two attacks, using Scimitar or Shortbow in any combination."),
    { max: 2, caps: { scimitar: 2, shortbow: 2 } },
  );
  assert.deepEqual(
    read(
      "The dragon makes three Rend attacks. It can replace one attack with a use of Fire Breath.",
    ),
    { max: 3, caps: { rend: 3, "fire breath": 1 } },
  );
  assert.deepEqual(read("It makes one Bite attack and two Claw attacks."), {
    max: 3,
    caps: { bite: 1, claw: 2 },
  });
  assert.deepEqual(read("It makes two Claw attacks and uses Bite."), {
    max: 3,
    caps: { claw: 2, bite: 1 },
  });
  assert.deepEqual(
    read("It makes two attacks, using Slam or Claw in any combination. It also uses Tail."),
    { max: 3, caps: { slam: 2, claw: 2, tail: 1 } },
  );
  assert.deepEqual(read("It makes three Slam attacks or two Tail attacks."), {
    max: 3,
    caps: { slam: 3, tail: 2 },
  });
  assert.equal(read("It does something odd."), null);
});

test("Extra Attack comes from a character's features", () => {
  assert.deepEqual(extraAttack(["Second Wind", "Extra Attack"]), { max: 2, caps: null });
  assert.equal(extraAttack(["Extra Attack", "Two Extra Attacks"])?.max, 3);
  assert.equal(extraAttack(["Sneak Attack"]), null);
});

test("sheet prose names what its references point at", () => {
  assert.equal(
    sheetText("The [[lookup @name lowercase]] makes two [[/item .mmTail0000000000]]attacks.", 200, {
      actor: "creature",
      itemOf: (id) => (id === "mmTail0000000000" ? "Tail" : undefined),
    }),
    "The creature makes two Tail attacks.",
  );
  assert.equal(
    sheetText("<p>takes the &amp;Reference[Disengage] or &amp;Reference[hide] action.</p>", 200),
    "takes the Disengage or Hide action.",
  );
  assert.deepEqual(commonActions("takes the Disengage or Hide action."), ["disengage", "hide"]);
  assert.deepEqual(commonActions("regains hit points"), []);
});

const act = (key: string, item: string, extra: Partial<ActivitySnap> = {}): ActivitySnap => ({
  key,
  uuid: key,
  label: item,
  item,
  timing: "action",
  rangeFt: 5,
  melee: true,
  targeted: true,
  maxTargets: 1,
  aims: "enemy",
  note: "",
  weapon: true,
  harm: 5,
  ...extra,
});
const foe = (name: string, distanceFt: number, extra = {}) => ({
  name,
  uuid: name,
  side: "enemy" as const,
  distanceFt,
  state: "unhurt",
  conditions: [],
  ...extra,
});
const boss: NpcSnap = {
  name: "Goblin Boss",
  speedFt: 30,
  role: "Lurker",
  state: "unhurt",
  conditions: [],
  multiattack: null,
  multi: { max: 2, caps: { scimitar: 2, "fire breath": 1 } },
  bonusMoves: ["disengage", "hide"],
  hideFt: 15,
  activities: [act("a1", "Scimitar"), act("a2", "Club")],
  creatures: [foe("PT Fighter", 5), foe("PT Wizard", 20)],
};
const strike = (use: string, ...targets: string[]) => ({ use, targets });

test("nobody with two attacks makes one, and nobody makes more than the sheet gives", () => {
  const one = validateChoice({ action: strike("a1", "PT Fighter") }, boss);
  assert.deepEqual(one.action.attacks, [strike("a1", "PT Fighter"), strike("a1", "PT Fighter")]);
  const split = validateChoice(
    {
      action: {
        use: "multiattack",
        attacks: [strike("a1", "PT Fighter"), strike("a1", "PT Wizard")],
      },
    },
    boss,
  );
  assert.equal(split.action.attacks?.[1].targets?.[0], "PT Wizard");
  const three = Array.from({ length: 3 }, () => strike("a1", "PT Fighter"));
  assert.throws(
    () => validateChoice({ action: { use: "multiattack", attacks: three } }, boss),
    /at most 2/,
  );
  assert.throws(
    () =>
      validateChoice(
        { action: { use: "multiattack", attacks: [strike("a2", "PT Fighter")] } },
        boss,
      ),
    /no \(more\) room for Club/,
  );
  // An attack outside the Multiattack is made once.
  assert.equal(validateChoice({ action: strike("a2", "PT Fighter") }, boss).action.use, "a2");
  assert.throws(
    () => validateChoice({ action: { use: "multiattack", attacks: [] } }, { ...boss, multi: null }),
    /no Multiattack/,
  );
  assert.equal(fallbackChoice(boss).action.attacks?.length, 2, "the careful default too");
});

test("a character's Extra Attack is made with weapons, not spells", () => {
  const pc: NpcSnap = {
    ...boss,
    multi: { max: 2, caps: null },
    activities: [
      act("a1", "Longsword"),
      act("a2", "Fire Bolt", { weapon: undefined, rangeFt: 120, melee: false }),
    ],
  };
  assert.equal(
    validateChoice({ action: strike("a1", "PT Fighter") }, pc).action.attacks?.length,
    2,
  );
  assert.equal(validateChoice({ action: strike("a2", "PT Fighter") }, pc).action.use, "a2");
});

test("hiding takes somewhere out of sight, within reach", () => {
  const withBonus = (n: NpcSnap) =>
    validateChoice({ action: strike("a1", "PT Fighter"), bonus: { use: "hide" } }, n);
  assert.equal(withBonus(boss).bonus?.use, "hide");
  assert.throws(() => withBonus({ ...boss, hideFt: null }), /nowhere to hide/);
  assert.throws(() => withBonus({ ...boss, hideFt: 45 }), /too far away/);
  assert.match(describeMenu(boss), /hide: .*behind cover 15 ft away/);
  assert.doesNotMatch(describeMenu({ ...boss, hideFt: null }), /- hide:/);
});

test("a bonus Dash doubles the reach of a turn; without the feature it is no bonus action", () => {
  const far: NpcSnap = { ...boss, creatures: [foe("PT Wizard", 55)] };
  const turn = { action: strike("a1", "PT Wizard"), bonus: { use: "dash" } };
  assert.throws(() => validateChoice(turn, far), /out of reach/);
  const rogue: NpcSnap = { ...far, bonusMoves: ["dash", "disengage", "hide"] };
  assert.equal(validateChoice(turn, rogue).bonus?.use, "dash");
});

test("one spell slot a turn; a second Light weapon only after a first", () => {
  const fact = (key: string, extra = {}) => ({ key, item: key, ...extra });
  assert.match(clash([fact("a1", { slot: true })], fact("a2", { slot: true })) ?? "", /only one/);
  assert.equal(clash([fact("a1")], fact("a2", { slot: true })), null);
  const second = fact("b1", { offhand: true, light: true, weapon: true });
  assert.match(clash([fact("a1", { weapon: true })], second) ?? "", /Light weapon first/);
  assert.equal(clash([fact("a1", { weapon: true, light: true })], second), null);
});

test("an area needs no target, says whom it would catch, and is kept when it would catch nobody", () => {
  const breath = act("a3", "Fire Breath", {
    weapon: undefined,
    melee: false,
    targeted: false,
    rangeFt: null,
    limited: true,
    area: { shape: "cone", sizeFt: 30, reachFt: 30, hits: ["PT Fighter", "PT Wizard"], spills: [] },
  });
  const dragon: NpcSnap = { ...boss, activities: [...boss.activities, breath] };
  assert.deepEqual(validateChoice({ action: { use: "a3" } }, dragon).action, { use: "a3" });
  assert.match(
    describeMenu(dragon),
    /30-ft cone, aimed for you.*would catch PT Fighter, PT Wizard/,
  );
  assert.equal(fallbackChoice(dragon).action.use, "a3", "two at once: the default takes it");
  const alone: NpcSnap = {
    ...dragon,
    activities: [{ ...breath, area: { ...breath.area!, hits: [] } }],
    creatures: [foe("PT Wizard", 90)],
  };
  assert.throws(() => validateChoice({ action: { use: "a3" } }, alone), /catch nobody/);
});

test("a smite needs a melee blow to follow, and no target of its own", () => {
  const smite = act("s1", "Divine Smite", {
    timing: "bonus",
    weapon: undefined,
    rangeFt: null,
    slot: true,
    afterHit: true,
  });
  const bow = act("b1", "Longbow", { rangeFt: 150, melee: false });
  const paladin: NpcSnap = { ...boss, activities: [act("a1", "Longsword"), bow, smite] };
  const turn = validateChoice(
    { action: strike("a1", "PT Fighter"), bonus: { use: "s1" } },
    paladin,
  );
  assert.deepEqual(turn.bonus, { use: "s1" });
  assert.throws(
    () => validateChoice({ action: strike("b1", "PT Fighter"), bonus: { use: "s1" } }, paladin),
    /needs a melee weapon attack first/,
  );
  assert.match(describeMenu(paladin), /s1: Divine Smite .*strikes whoever it hits/);
});

test("a casting makes all its beams; Produce Flame is hurled as an action; Thorn Whip reaches", () => {
  assert.equal(volleysOf({ type: "spell", name: "Eldritch Blast [Agonizing]" }, hero(5)), 2);
  assert.equal(volleysOf({ type: "spell", name: "Eldritch Blast" }, hero(4)), 1);
  assert.equal(volleysOf({ type: "spell", name: "Scorching Ray" }, hero(5)), 3);
  assert.equal(volleysOf({ type: "spell", name: "Fire Bolt" }, hero(5)), 1);
  const spell = (name: string, melee: boolean, activation: string, feet: number) => ({
    id: name,
    name,
    type: "spell",
    system: {
      level: 0,
      method: "spell",
      prepared: 1,
      activities: [
        {
          type: "attack",
          name: "Midi Attack",
          activation: { type: activation },
          attack: { type: { value: melee ? "melee" : "ranged" } },
          range: { value: feet, units: "ft" },
          target: { affects: { type: "creature" } },
        },
      ],
    },
  });
  const druid = {
    ...hero(5),
    items: [spell("Thorn Whip", true, "action", 30), spell("Produce Flame", false, "bonus", 60)],
  };
  for (const i of druid.items) for (const a of i.system.activities as any[]) a.item = i;
  const [whip, flame] = readSheet(druid).options.map((o) => o.snap);
  assert.equal(whip.rangeFt, 30);
  assert.equal(flame.timing, "action");
});

test("an area is open by the walk to it, not by the distance", () => {
  const at = (walkFt: number | null): NpcSnap => ({
    ...boss,
    creatures: [foe("PT Monk", 30)],
    activities: [
      act("f1", "Faerie Fire", {
        weapon: undefined,
        melee: false,
        targeted: false,
        rangeFt: null,
        area: { shape: "cube", sizeFt: 20, reachFt: 80, fromFt: 60, walkFt, hits: [] },
      }),
    ],
  });
  const cast = { action: { use: "f1" } };
  assert.equal(validateChoice(cast, at(20)).action.use, "f1");
  assert.match(describeMenu(at(20)), /you can walk close enough \(20 ft\)/);
  for (const walk of [45, null]) {
    assert.throws(() => validateChoice(cast, at(walk)), /catch nobody/, "30 ft off, behind a wall");
    assert.match(describeMenu(at(walk)), /nobody in reach this turn/);
  }
});

test("an area leaves its caster out with a foe right beside it", () => {
  const self = { x: 52.5, y: 52.5 };
  const targets = [
    { id: "foe", at: { x: 57.5, y: 52.5 }, worth: 1 },
    { id: "self", at: self, worth: -2 },
  ];
  for (const area of [
    { shape: "cube" as const, size: 20, width: 5, range: 60 },
    { shape: "sphere" as const, size: 20, width: 5, range: 150 },
  ])
    assert.deepEqual(bestAim(area, self, targets)?.hits, ["foe"], area.shape);
});

test("in range with no aim worth it, an area is not said to be a walk away", () => {
  const n: NpcSnap = {
    ...boss,
    activities: [
      act("f1", "Fireball", {
        targeted: false,
        rangeFt: null,
        area: { shape: "sphere", sizeFt: 20, reachFt: 170, fromFt: 150, walkFt: 0, hits: [] },
      }),
    ],
  };
  assert.throws(() => validateChoice({ action: { use: "f1" } }, n), /catch nobody/);
});

test("nobody idles or strikes the fallen; a party still coming has not stood down", () => {
  assert.equal(validateChoice({ action: { use: "none" } }, boss).action.use, "dodge");
  assert.equal(
    validateChoice({ action: { use: "none" } }, { ...boss, creatures: [] }).action.use,
    "none",
  );
  const fallen: NpcSnap = { ...boss, creatures: [foe("PT Monk", 5, { state: "down" })] };
  assert.throws(() => validateChoice({ action: strike("a1", "PT Monk") }, fallen), /down already/);
  assert.equal(stoodDown(2, undefined), false);
  assert.equal(stoodDown(3, undefined), true);
  assert.equal(stoodDown(3, 2), false);
  assert.equal(stoodDown(4, 2), true);
});

test("what works on one kind of creature is used on that kind", () => {
  const on = (item: string, a: object = {}) => onlyOn({ name: item }, a);
  assert.deepEqual(on("Hold Person"), ["humanoid"]);
  assert.deepEqual(on("Channel Divinity", { name: "Turn Undead" }), ["undead"]);
  assert.deepEqual(on("Divine Smite", { name: "vs Fiends or Undead" }), ["fiend", "undead"]);
  const said = (special: string) => ({ target: { affects: { special } } });
  assert.deepEqual(on("Coldheart", said("A Beast or Humanoid you can see")), ["beast", "humanoid"]);
  assert.equal(on("Hibernation", said("Not undead or immune to being charmed")), null);
  assert.equal(on("Hold Monster"), null);
  assert.equal(on("Call the Rabid Beast", { name: "Bite" }), null);

  const n: NpcSnap = {
    ...boss,
    activities: [act("h1", "Hold Person", { weapon: undefined, rangeFt: 60, only: ["humanoid"] })],
    creatures: [foe("Guard", 20, { type: "humanoid" }), foe("Worg", 10, { type: "fey" })],
  };
  assert.equal(validateChoice({ action: strike("h1", "Guard") }, n).action.use, "h1");
  assert.throws(() => validateChoice({ action: strike("h1", "Worg") }, n), /not meant for Worg/);
  assert.match(describeMenu(n), /works only on: humanoid/);
});

test("a name for a key, or the second weapon for the first, is taken as it was meant", () => {
  const pc: NpcSnap = {
    ...boss,
    multi: null,
    activities: [
      act("a1", "Longbow", { rangeFt: 150, melee: false }),
      act("a2", "Fire Bolt", { label: "Fire Bolt [cantrip]", weapon: undefined, rangeFt: 120 }),
      act("a3", "Shortsword", { light: true }),
      act("b1", "Shortsword", { timing: "bonus", offhand: true, light: true }),
    ],
  };
  const used = (use: string) =>
    validateChoice({ action: strike(use, "PT Fighter") }, pc).action.use;
  assert.equal(used("Longbow"), "a1");
  assert.equal(used("fire bolt"), "a2");
  assert.equal(used("b1"), "a3");
  assert.throws(() => used("Greataxe"), /not one of your options/);
});

test("two of the same Light weapon: every option keeps a key of its own", () => {
  const sword = (id: string, name: string) => {
    const item: any = {
      id,
      name,
      type: "weapon",
      system: {
        properties: new Set(["lgt"]),
        attackModes: [{ value: "oneHanded" }, { value: "offhand" }],
        range: { reach: 5 },
        activities: [],
      },
    };
    item.system.activities = [
      {
        uuid: id,
        type: "attack",
        name: "Attack",
        item,
        activation: { type: "action" },
        attack: { type: { value: "melee" } },
        target: { affects: { type: "creature" } },
      },
    ];
    return item;
  };
  const items = [sword("1", "Shortsword"), sword("2", "Shortsword"), sword("3", "Dagger")];
  const keys = readSheet({ ...hero(5), items }).options.map((o) => o.snap.key);
  assert.equal(keys.length, 3, "two weapons and the extra attack");
  assert.equal(new Set(keys).size, 3, keys.join(" "));
});

test("with no enemy in view the menu says where the fighting is", () => {
  const lost: NpcSnap = { ...boss, creatures: [], fighting: { direction: "north", feet: 60 } };
  assert.match(
    describeMenu(lost),
    /fighting is to the north, about 60 ft away: dash, with no move/,
  );
});

test("a boon already at work is not offered again; an ended or passive one is no bar", () => {
  const rage = {
    uuid: "Actor.b.Item.r.Activity.x",
    type: "utility",
    name: "Rage",
    activation: { type: "bonus" },
    range: { units: "self" },
    target: { affects: { type: "self" } },
    effects: [{ effect: { name: "Raging", statuses: new Set() } }],
  };
  const item = {
    id: "r",
    uuid: "Actor.b.Item.r",
    name: "Rage",
    type: "feat",
    system: { activities: [rage] },
  };
  (rage as any).item = item;
  const read = (...effects: object[]) => readSheet({ ...hero(5), items: [item], effects });
  assert.equal(read().options.length, 1);
  assert.equal(read({ name: "Raging" }).options.length, 0);
  assert.deepEqual(read({ name: "Rage!", origin: rage.uuid }).active, ["Rage"]);
  for (const over of [{ disabled: true }, { transfer: true }, { duration: { expired: true } }])
    assert.equal(read({ name: "Raging", ...over }).options.length, 1);
  assert.match(describeMenu({ ...boss, active: ["Rage"] }), /Already at work on you: Rage\./);
});

test("a mark or curse is for an enemy, and not laid again while it holds", () => {
  const cast = (name: string, activity = "Midi Use") => {
    const item: any = {
      id: name,
      name,
      type: "spell",
      system: { level: 1, method: "spell", prepared: 1, activities: [] },
    };
    item.system.activities = [
      {
        uuid: `${name}.${activity}`,
        type: "utility",
        name: activity,
        item,
        activation: { type: "bonus" },
        range: { value: 90, units: "ft" },
        target: { affects: { type: "creature", count: 1 } },
        effects: [{ effect: { name: "Marked", statuses: new Set() } }],
      },
    ];
    return item;
  };
  const ranger = (items: any[], more = {}) => {
    const actor = hero(5);
    actor.system.spells = { spell1: { value: 4, max: 4 } };
    for (const i of items) for (const a of i.system.activities) a.actor = actor;
    return readSheet({ ...actor, items, ...more });
  };
  for (const name of ["Hunter's Mark", "Hunter’s Mark", "Hex", "Vow of Enmity"])
    assert.equal(ranger([cast(name)]).options[0].snap.aims, "enemy", name);
  assert.equal(ranger([cast("Heroism")]).options[0].snap.aims, "ally");
  assert.equal(ranger([cast("Hunter's Mark", "Move Hunter's Mark")]).options.length, 0);
  const hex = cast("Hex");
  const held = ranger([hex], { concentration: { items: new Set([hex]) } });
  assert.equal(held.options.length, 0);
  assert.deepEqual(held.active, ["Hex"]);
});

test("standing up, concentration and speed 0 are said", () => {
  assert.match(
    describeMenu({ ...boss, speedFt: 15, stands: true }),
    /15 ft left after standing up/,
  );
  assert.match(describeMenu({ ...boss, speedFt: 0 }), /You cannot move/);
  assert.match(describeMenu({ ...boss, concentrating: "Bless" }), /concentrating on Bless/);
});
