import { test } from "node:test";
import assert from "node:assert/strict";
import { describeMenu, validateChoice, type NpcSnap } from "../src/menu";
import { baseName, knowledgeParagraph, lookupNames, notables } from "../src/knowledge";
import { npcTurnPrompt } from "../src/prompt";
import { isAggression } from "../src/aggression";

test("a party's attacks are seen in Midi's usage cards as well as plain roll cards", () => {
  const usage = (type: string) => ({ type: "usage", getAssociatedActivity: () => ({ type }) });
  assert.equal(isAggression(usage("attack")), true);
  assert.equal(isAggression(usage("save")), true);
  assert.equal(isAggression(usage("damage")), true);
  assert.equal(isAggression(usage("heal")), false);
  assert.equal(isAggression(usage("utility")), false);
  assert.equal(isAggression({ type: "attack" }), true);
  assert.equal(isAggression({ type: "check" }), false);
  assert.equal(isAggression({ type: "base" }), false);
});

const goblin: NpcSnap = {
  name: "Goblin Boss",
  speedFt: 30,
  role: "Skirmisher",
  state: "badly hurt",
  conditions: [],
  multiattack: null,
  activities: [
    {
      key: "a1",
      uuid: "x",
      label: "Scimitar (Midi Attack)",
      timing: "action",
      rangeFt: 5,
      melee: true,
      targeted: true,
      maxTargets: 1,
      aims: "enemy",
      note: "",
    },
  ],
  creatures: [
    {
      name: "PT Wizard",
      uuid: "w",
      side: "enemy",
      distanceFt: 10,
      state: "unhurt",
      conditions: [],
      size: "Medium",
      caster: true,
    },
  ],
  morale: { flee: true, surrender: false, mercy: false },
};

test("a way out is accepted only when it is open, and is listed only then", () => {
  assert.equal(validateChoice({ action: { use: "flee" } }, goblin).action.use, "flee");
  assert.throws(() => validateChoice({ action: { use: "surrender" } }, goblin), /not open to you/);
  assert.throws(
    () => validateChoice({ action: { use: "flee" } }, { ...goblin, morale: undefined }),
    /not open to you/,
  );
  const menu = describeMenu(goblin);
  assert.match(menu, /- flee: give up the fight/);
  assert.doesNotMatch(menu, /- surrender:/);
  assert.doesNotMatch(menu, /- mercy:/);
});

test("what a mind notices about its foes shows in the menu", () => {
  assert.match(describeMenu(goblin), /PT Wizard — enemy \(medium, casts spells\), 10 ft/);
  const dull = {
    ...goblin,
    creatures: [{ ...goblin.creatures[0], size: undefined, caster: undefined }],
  };
  assert.match(describeMenu(dull), /PT Wizard — enemy, 10 ft/);
});

test("the party's skill actions bind the NPC's choices in code", () => {
  const two: NpcSnap = {
    ...goblin,
    creatures: [
      {
        ...goblin.creatures[0],
        untargetable: "you have been talked out of it, distracted or charmed",
      },
      {
        name: "PT Fighter",
        uuid: "f",
        side: "enemy",
        distanceFt: 5,
        state: "hurt",
        conditions: [],
        feared: true,
      },
    ],
  };
  assert.throws(
    () => validateChoice({ action: { use: "a1", targets: ["PT Wizard"] } }, two),
    /out of reach/,
  );
  assert.equal(
    validateChoice({ action: { use: "a1", targets: ["PT Fighter"] } }, two).action.use,
    "a1",
  );
  assert.throws(
    () => validateChoice({ move: { toward: "PT Fighter" }, action: { use: "dodge" } }, two),
    /too frightened/,
  );
  assert.match(describeMenu(two), /you will not target them/);
  assert.match(describeMenu(two), /frightened of them/);
});

test("an NPC may Help only against an enemy within 5 feet", () => {
  const helper: NpcSnap = {
    ...goblin,
    canHelp: true,
    creatures: [
      { ...goblin.creatures[0], distanceFt: 5 },
      {
        name: "Goblin Warrior",
        uuid: "g",
        side: "ally",
        distanceFt: 10,
        state: "unhurt",
        conditions: [],
      },
    ],
  };
  assert.deepEqual(
    validateChoice({ action: { use: "help", targets: ["PT Wizard"] } }, helper).action,
    {
      use: "help",
      targets: ["PT Wizard"],
    },
  );
  assert.throws(
    () => validateChoice({ action: { use: "help", targets: ["Goblin Warrior"] } }, helper),
    /enemy within 5 feet/,
  );
  assert.throws(
    () =>
      validateChoice(
        { action: { use: "help", targets: ["PT Wizard"] } },
        { ...helper, canHelp: false },
      ),
    /cannot help/,
  );
  assert.match(describeMenu(helper), /- help: feint at an enemy/);
});

test("rules lookups use the plain names of a creature's options", () => {
  assert.equal(baseName("Scimitar (Midi Attack)"), "Scimitar");
  assert.equal(baseName("Fire Bolt [cantrip]"), "Fire Bolt");
  assert.deepEqual(
    lookupNames(["Scimitar (Midi Attack)", "Scimitar", "Nimble Escape", "Hi", "Bow"], 5),
    ["Scimitar", "Nimble Escape", "Bow"],
  );
});

test("a look at an enemy's sheet names class, spells (highest first) and weapons in hand", () => {
  const actor = {
    items: [
      { type: "class", name: "Cleric", system: { levels: 5 } },
      { type: "spell", name: "Sacred Flame", system: { level: 0 } },
      { type: "spell", name: "Spirit Guardians", system: { level: 3 } },
      { type: "weapon", name: "Mace", system: { equipped: true } },
      { type: "weapon", name: "Sling", system: { equipped: false } },
    ],
  };
  assert.deepEqual(notables(actor), {
    who: "Cleric 5",
    names: ["Spirit Guardians", "Sacred Flame", "Mace"],
  });
});

test("the turn prompt carries the mind and what the creature knows", () => {
  const p = npcTurnPrompt("MENU", "Strike and move.", "", {
    mind: "How you think (animal mind): instinct.",
    knowledge: knowledgeParagraph({
      own: ["Scimitar: a curved blade."],
      foes: ["PT Wizard, a Wizard 5"],
    }),
  });
  assert.match(p, /MENU\n\nHow you think \(animal mind\)/);
  assert.match(p, /What the rules say about your options:\n- Scimitar/);
  assert.match(p, /What you have worked out about some of your foes:\n- PT Wizard/);
  assert.ok(p.endsWith("Your turn."));
});
