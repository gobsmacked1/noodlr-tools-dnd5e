// Writes a playtest probe that tries the turn engine in Foundry without installing it:
//   node scripts/build-turn-probe.mjs <out.js> areas|moves|heroes|second|third|menus [creature, creature…]
//
// On a scene of its own (user, 2026-12-23: test creatures had been placed beside the party), which is
// never activated: only this client looks at it. Everyone on it is a throwaway copy out of the Monster
// Manual or the system's heroes. The finally block deletes the scene, its actors, its combat and its
// chat; a probe that was cut off is cleaned up by the next one, by name.
//   areas — a Mage's Fireball and Arcane Bursts, a Young Red Dragon's breath: whom they hurt, what is spent
//   moves — a goblin stands up, disengages, hides behind the wall; not in the open
//   second — Rage and Hunter's Mark are not offered twice; a blow whose target has gone finds another
//   menus — what the level 5 heroes (or the creatures named) are offered

import { build } from "esbuild";
import { writeFileSync } from "node:fs";

const [out, part = "menus", ...names] = process.argv.slice(2);
const result = await build({
  stdin: {
    contents: `export { snapshot, roleOf } from "./src/snapshot";
export { describeMenu, validateChoice, fallbackChoice } from "./src/menu";
export { callCompanions, carryOut } from "./src/act";
export { hold, holdAttack, readiedDone, readyVerb, watchReady } from "./src/ready";
export { restJourney, restNight, restParty, wearyVerb } from "./src/rests";
export { inWords } from "./src/turn";
export { watchSummons, calledBy, catchUp } from "./src/summons";
export { groundOf, walkToStrike } from "./src/party/battle";
export { nearestGood, wayTo } from "./src/party/field";`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  format: "iife",
  globalName: "NoodlrTurn",
  target: "es2022",
  write: false,
  logLevel: "error",
});

/* eslint-disable no-undef -- the function below runs in Foundry's page */
/** Runs in the page. `NoodlrTurn`, PART and NAMES are in scope. */
async function probe(NoodlrTurn, PART, NAMES) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const NAME = "Noodlr test range";
  const g = 100;
  const log = [];
  const said = [];
  const pressed = [];
  const home = canvas.scene;
  const until = Date.now() + 120_000;
  const chat = new Set(game.messages.map((m) => m.id));
  const mine = (n) => String(n).startsWith("Probe ");

  const sweep = async () => {
    for (const s of game.scenes.filter((x) => x.name === NAME)) {
      for (const c of game.combats.filter((x) => x.scene?.id === s.id)) await c.delete();
      await s.delete();
    }
    const ids = game.actors.filter((a) => mine(a.name)).map((a) => a.id);
    if (ids.length) await Actor.implementation.deleteDocuments(ids);
  };

  for (const k of ["log", "warn"]) {
    const orig = console[k];
    console[k] = (...a) => {
      if (String(a[0]).startsWith("Noodlr | tools")) said.push(a.slice(1).join(" ").slice(0, 420));
      orig(...a);
    };
  }
  // Nobody sits at this screen: roll dialogs get their default button, reactions are declined.
  const clicker = setInterval(() => {
    for (const a of foundry.applications.instances.values()) {
      const n = a.constructor.name;
      if (!a.rendered || a.probeDone) continue;
      if (
        !/(RollConfiguration|RollChoice|Reaction|Automation|RollModify)Dialog/.test(n) &&
        !/^Mastery/.test(a.title ?? "") &&
        n !== "DialogApp"
      )
        continue;
      a.probeDone = true;
      const b = [...(a.element?.querySelectorAll("button") ?? [])].filter(
        (x) => !x.closest(".window-header"),
      );
      const text = (x) => x?.textContent.trim() ?? "";
      const pick =
        b.find((x) => x.autofocus || x.classList.contains("default")) ??
        b.find((x) => /normal|^no$|cancel/i.test(text(x))) ??
        b.at(-1);
      pressed.push(`${n} "${a.title ?? ""}" -> ${/Reaction/.test(n) ? "declined" : text(pick)}`);
      if (/Reaction/.test(n)) a.close();
      else pick?.click();
    }
  }, 400);

  let scene = null;
  let combat = null;
  try {
    await sweep();
    scene = await Scene.implementation.create({
      name: NAME,
      active: false,
      navigation: false,
      width: 40 * g,
      height: 30 * g,
      padding: 0,
      grid: { type: 1, size: g, distance: 5, units: "ft" },
      tokenVision: false,
      environment: { globalLight: { enabled: true } },
      // One wall to hide behind, east of the goblin's corner.
      walls: [{ c: [30 * g, 2 * g, 30 * g, 9 * g] }],
    });
    await scene.view();
    for (let i = 0; i < 40 && !(canvas.ready && canvas.scene?.id === scene.id); i++)
      await sleep(250);
    if (canvas.scene?.id !== scene.id) throw new Error("the test scene did not open");
    await sleep(1000);

    const packs = {
      mm: game.packs.get("dnd-monster-manual.actors"),
      heroes: game.packs.get("dnd5e.actors24"),
    };
    const bring = async (from, name, i, j, disposition, data = null) => {
      let source = data;
      if (!source) {
        const e = packs[from].index.find((x) => x.name === name);
        if (!e) throw new Error(`no ${name} in ${from}`);
        source = (await packs[from].getDocument(e._id)).toObject();
      }
      delete source._id;
      const [actor] = await Actor.implementation.createDocuments([
        { ...source, name: `Probe ${source.name}` },
      ]);
      const token = await actor.getTokenDocument({
        name: source.name,
        x: i * g,
        y: j * g,
        disposition,
        hidden: false,
        actorLink: false,
      });
      const [t] = await scene.createEmbeddedDocuments("Token", [token.toObject()]);
      await sleep(500);
      return t;
    };
    const fight = async (tokens) => {
      combat = await Combat.implementation.create({ scene: scene.id, active: true });
      await TokenDocument.implementation.createCombatants(tokens, { combat });
      await combat.updateEmbeddedDocuments(
        "Combatant",
        combat.combatants.map((c, k) => ({ _id: c.id, initiative: 20 - k })),
      );
      await combat.startCombat();
      await sleep(1000);
    };
    const read = (t) =>
      NoodlrTurn.snapshot(
        combat.combatants.find((c) => c.tokenId === t.id),
        () => true,
        { yields: false },
      );
    const key = (s, re) => s.npc.activities.find((a) => re.test(a.label))?.key;
    const hp = (list) =>
      list.map((t) => `${t.name} ${t.actor.system.attributes.hp.value}`).join(", ");
    const take = async (t) => {
      const turn = combat.turns.findIndex((c) => c.tokenId === t.id);
      await combat.update({ turn }, { turnEvents: false });
      await sleep(300);
    };
    const play = async (t, raw, what, watch) => {
      if (Date.now() > until) return void log.push(`${what}: skipped, out of time`);
      await take(t);
      const s = read(t);
      const before = hp(watch);
      const t0 = Date.now();
      const slow = setTimeout(() => {
        const open = [...foundry.applications.instances.values()]
          .filter((a) => a.rendered && /Dialog|Placement/.test(a.constructor.name))
          .map((a) => `${a.constructor.name} "${a.title}"`);
        log.push(`   12 s into ${what}, open: ${open.join("; ") || "nothing"}`);
      }, 12_000);
      try {
        const c = NoodlrTurn.validateChoice(typeof raw === "function" ? raw(s) : raw, s.npc);
        await NoodlrTurn.carryOut(c, s, new AbortController().signal);
        const ms = Date.now() - t0;
        await sleep(1500);
        log.push(
          `${what}: ${NoodlrTurn.inWords(c, s)} (${ms} ms)\n   before ${before}\n   after  ${hp(watch)}`,
        );
      } catch (e) {
        log.push(`${what}: REFUSED ${e.message}`);
      } finally {
        clearTimeout(slow);
      }
    };

    if (PART === "areas") {
      const mage = await bring("mm", "Mage", 5, 10, -1);
      const dragon = await bring("mm", "Young Red Dragon", 4, 20, -1);
      const near = [];
      for (const [i, j] of [
        [14, 9],
        [14, 11],
        [16, 10],
      ])
        near.push(await bring("mm", "Knight", i, j, 1));
      const far = [];
      for (const [i, j] of [
        [9, 20],
        [9, 22],
      ])
        far.push(await bring("mm", "Knight", i, j, 1));
      const pal = await bring("mm", "Goblin Warrior", 24, 20, -1);
      await fight([mage, dragon, ...near, ...far, pal]);
      const everyone = [...near, ...far, pal, mage];
      const uses = (re) => {
        const f = mage.actor.items.find((i) => i.name === "Spellcasting");
        const c = [...f.system.activities].find((a) =>
          re.test(`${a.name} ${a.cachedSpell?.name ?? ""}`),
        );
        return c ? `${c.uses.value}/${c.uses.max}` : "?";
      };
      log.push(
        `roles: Mage ${NoodlrTurn.roleOf(mage).role}, dragon ${NoodlrTurn.roleOf(dragon).role}`,
      );
      log.push(`Fireball uses ${uses(/fireball/i)}`);
      await play(mage, (s) => ({ action: { use: key(s, /^Fireball/) } }), "Fireball", everyone);
      log.push(`Fireball uses ${uses(/fireball/i)}`);
      const breath = () => dragon.actor.items.find((i) => i.name === "Fire Breath").system.uses;
      await play(
        dragon,
        (s) => ({ action: { use: key(s, /Fire Breath/) } }),
        "Fire Breath",
        everyone,
      );
      log.push(`Fire Breath uses ${breath().value}/${breath().max}`);
      await play(
        mage,
        (s) => ({ action: { use: key(s, /Cone of Cold/) } }),
        "Cone of Cold (60 ft)",
        everyone,
      );
      await play(
        mage,
        (s) => ({
          action: {
            use: key(s, /Arcane Burst.*range/),
            targets: [s.npc.creatures.find((c) => c.side === "enemy" && c.state !== "down").name],
          },
        }),
        "Arcane Burst, one named",
        everyone,
      );
      await sleep(6000);
      const marks = scene.regions.map((r) => {
        const flags = Object.entries(r.flags).map(
          ([k, v]) => `${k}: ${Object.keys(v ?? {}).join("/")}`,
        );
        return `${r.name} {${flags.join("; ")}} activity ${r.flags?.dnd5e?.activity ?? "-"}`;
      });
      log.push(`areas left on the ground: ${marks.length}\n   ${marks.join("\n   ")}`);
    }

    if (PART === "moves") {
      const goblin = await bring("mm", "Goblin Boss", 27, 5, -1);
      const knight = await bring("mm", "Knight", 26, 5, 1);
      await fight([goblin, knight]);
      await goblin.actor.toggleStatusEffect("prone", { active: true });
      await sleep(600);
      const s = read(goblin).npc;
      log.push(
        `prone: speed ${s.speedFt}, stands ${s.stands}, bonus ${s.bonusMoves}, cover ${s.hideFt} ft, multi ${JSON.stringify(s.multi)}, unusable ${s.unusable}`,
      );
      const spots = (l) => (l ?? []).map((w) => `${w.x / g},${w.y / g}`).join(" > ");
      const asked = goblin.move.bind(goblin);
      goblin.move = (way, opts) => {
        log.push(`   asked: ${spots(Array.isArray(way) ? way : [way])}`);
        return asked(way, opts).then((r) => {
          log.push(`   answered ${r}, now ${goblin._source.x / g},${goblin._source.y / g}`);
          return r;
        });
      };
      Hooks.on("preMoveToken", (d, m) => {
        if (d.id === goblin.id)
          log.push(
            `   pre:   ${spots(m.passed?.waypoints)} | pending ${spots(m.pending?.waypoints)}`,
          );
      });
      Hooks.on("moveToken", (d, m) => {
        if (d.id === goblin.id)
          log.push(`   moved: ${spots(m.passed?.waypoints)} | constrained ${m.constrained}`);
      });
      const at = () =>
        `${goblin._source.x / g},${goblin._source.y / g} [${goblin.actor.effects.map((e) => e.name).join(", ")}]`;
      await play(
        goblin,
        (x) => ({
          action: { use: key(x, /Scimitar/), targets: ["Knight"] },
          bonus: { use: "disengage" },
          move: { away_from: "Knight", when: "after" },
        }),
        "strike, disengage, leave",
        [knight, goblin],
      );
      log.push(`goblin at ${at()}`);
      const way = [
        [29, 5],
        [29, 6],
        [29, 7],
        [29, 8],
        [29, 9],
        [30, 9],
      ].map(([x, y]) => ({ x: x * g, y: y * g }));
      const redrawn = (points) => spots(goblin.object.createTerrainMovementPath(points));
      log.push(`   route redrawn for regions: ${redrawn(way)}`);
      for (let k = 1; k < way.length; k++)
        log.push(`   step ${k} redrawn: ${redrawn(way.slice(k - 1, k + 1))}`);
      await play(goblin, { action: { use: "hide" } }, "hide", [goblin]);
      log.push(`goblin at ${at()}, hiding ${goblin.actor.statuses.has("hiding")}`);
    }

    // Copies of the world's own characters, each playing a turn its class is known for.
    if (PART === "heroes") {
      const copy = (n, i, j) => bring("", n, i, j, 1, game.actors.getName(n).toObject());
      const warlock = await copy("PT Warlock", 5, 5);
      const paladin = await copy("PT Paladin", 12, 5);
      const barbarian = await copy("PT Barbarian", 12, 9);
      const monk = await copy("PT Monk", 12, 13);
      const druid = await copy("PT Druid", 8, 17);
      const foes = [];
      for (const [i, j] of [
        [13, 5],
        [13, 9],
        [13, 13],
        [13, 17],
      ])
        foes.push(await bring("mm", "Ogre", i, j, -1));
      await fight([warlock, paladin, barbarian, monk, druid, ...foes]);
      const name = (s, t) => [...s.creatures].find(([, d]) => d.id === t.id)[0];
      const slots = (t) =>
        Object.entries(t.actor.system.spells)
          .filter(([, v]) => v.max > 0)
          .map(([k, v]) => `${k} ${v.value}/${v.max}`)
          .join(", ");
      const go = async (t, foe, what, act) => {
        const chatBefore = game.messages.size;
        const slotsBefore = slots(t);
        await play(t, (s) => act(s, name(s, foe)), what, [foe, t]);
        const cards = game.messages.contents
          .slice(chatBefore)
          .map((m) => m.getAssociatedItem?.()?.name ?? m.flavor ?? "")
          .filter(Boolean);
        log.push(`   slots ${slotsBefore} -> ${slots(t)}; cards: ${cards.join(", ")}`);
      };
      await go(warlock, foes[0], "Warlock", (s, foe) => ({
        action: { use: key(s, /^Eldritch Blast/), targets: [foe] },
      }));
      await go(paladin, foes[0], "Paladin", (s, foe) => ({
        action: { use: key(s, /^Longsword/), targets: [foe] },
        bonus: { use: key(s, /^Divine Smite \[/) },
      }));
      await go(barbarian, foes[1], "Barbarian", (s, foe) => ({
        action: { use: key(s, /^Greataxe/), targets: [foe] },
        bonus: { use: key(s, /^Rage/) },
      }));
      log.push(`   barbarian: ${barbarian.actor.effects.map((e) => e.name).join(", ")}`);
      await go(monk, foes[2], "Monk", (s, foe) => ({
        action: { use: key(s, /^Quarterstaff/), targets: [foe] },
        bonus: { use: key(s, /Flurry/), targets: [foe] },
      }));
      await go(druid, foes[3], "Druid", (s, foe) => ({
        action: { use: key(s, /^Thorn Whip/), targets: [foe] },
      }));
    }

    // What a turn does when its choice comes to nothing, and boons and marks that are at work already.
    if (PART === "second") {
      const copy = (n, i, j) => bring("", n, i, j, 1, game.actors.getName(n).toObject());
      const barbarian = await copy("PT Barbarian", 12, 9);
      const ranger = await copy("PT Ranger", 5, 14);
      const ogre = await bring("mm", "Ogre", 13, 9, -1);
      const other = await bring("mm", "Ogre", 12, 14, -1);
      await fight([barbarian, ranger, ogre, other]);
      const name = (s, t) => [...s.creatures].find(([, d]) => d.id === t.id)[0];
      const has = (t, re) => read(t).npc.activities.some((a) => re.test(a.label));
      const effects = (t) => t.actor.effects.map((e) => e.name).join(", ") || "none";
      await play(
        barbarian,
        (s) => ({
          action: { use: key(s, /^Greataxe/), targets: [name(s, ogre)] },
          bonus: { use: key(s, /^Rage/) },
        }),
        "Rage and strike",
        [ogre, other],
      );
      log.push(
        `   effects ${effects(barbarian)}; Rage offered again: ${has(barbarian, /^Rage/)}; said active: ${read(barbarian).npc.active}`,
      );
      await play(
        ranger,
        (s) => ({
          action: { use: key(s, /^Longbow/), targets: [name(s, other)] },
          bonus: { use: key(s, /^Hunter's Mark/), targets: [name(s, other)] },
        }),
        "Hunter's Mark and shoot",
        [ogre, other],
      );
      log.push(
        `   ranger concentrates on ${[...(ranger.actor.concentration?.items ?? [])].map((i) => i.name)}; ogre: ${effects(other)}; offered again: ${has(ranger, /^Hunter/)}`,
      );
      // Its foe is gone between the choice and the blow: the other one is in reach.
      await play(
        barbarian,
        (s) => {
          const raw = { action: { use: key(s, /^Greataxe/), targets: [name(s, ogre)] } };
          ogre.updateSource({ x: 36 * g, y: 26 * g });
          return raw;
        },
        "strike at a foe that has gone",
        [ogre, other],
      );
      log.push(`   barbarian at ${barbarian._source.x / g},${barbarian._source.y / g}`);
    }

    // A foe standing off its square is still struck; a cube leaves its caster out with a foe beside it;
    // Hold Person is for humanoids; with no enemy in view one runs to the fight, not to a friend.
    if (PART === "third") {
      const copy = (n, i, j) => bring("", n, i, j, 1, game.actors.getName(n).toObject());
      const barbarian = await copy("PT Barbarian", 12, 9);
      const cleric = await copy("PT Cleric", 6, 14);
      const fighter = await copy("PT Fighter", 4, 26);
      const hexer = await bring("mm", "Goblin Hexer", 7, 14, -1);
      const ogre = await bring("mm", "Ogre", 13, 9, -1);
      const friend = await bring("mm", "Knight", 20, 26, 1);
      await fight([barbarian, cleric, fighter, hexer, ogre, friend]);
      const name = (s, t) => [...s.creatures].find(([, d]) => d.id === t.id)[0];
      await ogre.move({ x: 13.2 * g, y: 9.1 * g, action: "displace" }, { animate: false });
      await sleep(500);
      log.push(`ogre at ${ogre._source.x / g},${ogre._source.y / g}`);
      await play(
        barbarian,
        (s) => ({ action: { use: "Greataxe", targets: [name(s, ogre)] } }),
        "strike one off its square, by name",
        [ogre],
      );
      await play(
        hexer,
        (s) => ({ action: { use: key(s, /^Faerie Fire/) } }),
        "Faerie Fire with the Cleric beside it",
        [cleric, hexer],
      );
      await take(cleric);
      const offered = read(cleric).npc.activities.map((a) => a.label);
      log.push(
        `   cleric is offered: ${offered.filter((l) => /person|undead|guiding/i.test(l)).join(", ") || "none of them"}`,
      );
      // The Fighter sees his friend only; the goblin is the nearest of the fighting.
      await take(fighter);
      const s = NoodlrTurn.snapshot(
        combat.combatants.find((c) => c.tokenId === fighter.id),
        (_, t) => t.id === friend.id,
        { yields: false },
      );
      log.push(`   fighter's menu: ${NoodlrTurn.describeMenu(s.npc).match(/\(No enemy.*/)?.[0]}`);
      const c = NoodlrTurn.validateChoice(
        { action: { use: "dash" }, move: { toward: "Knight" } },
        s.npc,
      );
      await NoodlrTurn.carryOut(c, s, new AbortController().signal);
      await sleep(800);
      log.push(`   fighter from 4,26 to ${fighter._source.x / g},${fighter._source.y / g}`);
    }

    // Ready: a blow before the blow of whoever walks up; a fireball paid for in advance; a friend's attack; a
    // trigger only the model can judge; and what is held until the next turn is lost.
    if (PART === "ready") {
      NoodlrTurn.watchReady();
      const own = (n) => ({ ...game.actors.getName(n).toObject(), ownership: { default: 0 } });
      const knight = await bring("mm", "Knight", 10, 10, 1);
      const wizard = await bring("", "PT Wizard", 5, 16, 1, own("PT Wizard"));
      const archer = await bring("mm", "Knight", 4, 20, 1);
      const ogre = await bring("mm", "Ogre", 16, 10, -1);
      const second = await bring("mm", "Ogre", 22, 20, -1);
      const third = await bring("mm", "Ogre", 25, 21, -1);
      await fight([knight, wizard, archer, ogre, second, third]);
      const held = (t) => t.flags?.["noodlr-tools-dnd5e"]?.ready?.label ?? "nothing";
      const slots = () =>
        Object.entries(wizard.actor.system.spells)
          .filter(([, v]) => v.max > 0)
          .map(([k, v]) => `${k} ${v.value}/${v.max}`)
          .join(" ");
      const option = (t, re) =>
        [
          ...NoodlrTurn.snapshot({ token: t, actor: t.actor }, () => true, {
            yields: false,
          }).options.values(),
        ].find((o) => re.test(o.snap.label) && o.snap.timing === "action");
      const all = [knight, wizard, archer, ogre, second, third];
      const since = (n) =>
        game.messages.contents
          .slice(n)
          .filter((m) => m.type === "usage")
          .map((m) => `${m.speaker.alias}: ${m.getAssociatedItem?.()?.name}`)
          .join("; ") || "nothing";
      const state = () =>
        `${hp(all)}; knight holds ${held(knight)}, wizard holds ${held(wizard)}, archer holds ${held(archer)}`;

      await take(knight);
      const sword = option(knight, /^Greatsword/);
      await NoodlrTurn.holdAttack(knight, sword.snap, sword.activity);
      await sleep(600);
      log.push(`1 before: ${state()}`);
      let n = game.messages.size;
      await play(
        ogre,
        (s) => ({
          action: {
            use: key(s, /^Greatclub/),
            targets: [[...s.creatures].find(([, d]) => d.id === knight.id)[0]],
          },
        }),
        "the Ogre walks up to the Knight and strikes",
        [ogre, knight],
      );
      log.push(
        `   used in this order: ${since(n)}; ${state()}; the Knight's reaction used: ${MidiQOL.hasUsedReaction(knight.actor)}`,
      );

      await take(wizard);
      const ball = option(wizard, /^Fireball/);
      log.push(
        `2 slots ${slots()}; Fireball ${ball ? `reaches ${ball.snap.area?.reachFt} ft` : "not offered"}`,
      );
      if (ball) {
        const undo = await NoodlrTurn.hold(
          wizard,
          {
            kind: "option",
            label: ball.snap.label,
            uuid: ball.activity.uuid,
            rangeFt: 80,
            melee: false,
            aims: "enemy",
            target: null,
            on: "approaches",
            who: "enemy",
            text: "an ogre comes within 80 feet",
          },
          ball.activity,
          true,
        );
        await sleep(800);
        log.push(
          `   held: slots ${slots()}; concentrates on ${[...wizard.actor.concentration.items].map((i) => i.name)}; undo ${undo.length} steps`,
        );
        n = game.messages.size;
        await take(second);
        await second.move({ x: 18 * g, y: 20 * g });
        await sleep(1000);
        await NoodlrTurn.readiedDone();
        await sleep(1500);
        log.push(
          `   the second Ogre at 18,20: ${since(n)}; slots ${slots()}; concentrates on ${[...wizard.actor.concentration.items].map((i) => i.name).join() || "nothing"}; ${state()}`,
        );
      }

      await take(archer);
      const bow = option(archer, /^Heavy Crossbow|^Longbow|^Light Crossbow/) ?? option(archer, /./);
      // Beside the Ogre, so that its sword reaches when its friend strikes.
      await archer.move(
        { x: ogre._source.x - g, y: ogre._source.y + g, action: "displace" },
        { animate: false },
      );
      await sleep(600);
      await NoodlrTurn.hold(
        archer,
        {
          kind: "option",
          label: bow.snap.label,
          uuid: bow.activity.uuid,
          rangeFt: bow.snap.rangeFt ?? 5,
          melee: Boolean(bow.snap.melee),
          aims: "enemy",
          target: null,
          on: "attacks",
          who: "ally",
          text: "a friend attacks someone",
        },
        bow.activity,
      );
      await sleep(600);
      log.push(`3 the archer holds ${held(archer)} (range ${bow.snap.rangeFt})`);
      n = game.messages.size;
      await play(
        knight,
        (s) => ({
          action: {
            use: key(s, /^Greatsword/),
            targets: [[...s.creatures].find(([, d]) => d.id === ogre.id)[0]],
          },
        }),
        "the Knight strikes at the Ogre",
        [ogre],
      );
      await NoodlrTurn.readiedDone();
      await sleep(1500);
      const last = game.messages.contents.filter((m) => m.type === "usage").at(-1);
      log.push(
        `   ${since(n)}; ${state()}; targets on a card: ${JSON.stringify(last?.system?.targets ?? last?.flags?.dnd5e?.targets ?? null)?.slice(0, 160)}`,
      );

      await MidiQOL.removeReactionUsed(archer.actor, true);
      await archer.update({ "flags.noodlr-tools-dnd5e.ready": null });
      await take(archer);
      await NoodlrTurn.hold(archer, {
        kind: "words",
        label: "blows the horn",
        rangeFt: 30,
        melee: false,
        aims: "any",
        target: null,
        on: "other",
        who: "anyone",
        text: "an ogre strikes at somebody",
      });
      await sleep(500);
      n = game.messages.size;
      await play(
        ogre,
        (s) => ({
          action: {
            use: key(s, /^Greatclub/),
            targets: [[...s.creatures].find(([, d]) => d.id === knight.id)[0]],
          },
        }),
        "the Ogre strikes again",
        [knight],
      );
      await NoodlrTurn.readiedDone();
      log.push(
        `4 by the model's judgement: archer holds ${held(archer)}; said: ${
          game.messages.contents
            .slice(n)
            .filter((m) => /horn/.test(m.content))
            .map((m) => m.content)
            .join() || "nothing"
        }`,
      );

      await take(wizard);
      const ray = option(wizard, /^(Ray of Frost|Fire Bolt|Chill Touch|Shocking Grasp)/);
      await NoodlrTurn.hold(
        wizard,
        {
          kind: "option",
          label: ray.snap.label,
          uuid: ray.activity.uuid,
          rangeFt: 5,
          melee: false,
          aims: "enemy",
          target: null,
          on: "approaches",
          who: "enemy",
          text: "someone comes near",
        },
        ray.activity,
      );
      await sleep(600);
      const before = `${held(wizard)}, concentrating ${wizard.actor.concentration.items.size}`;
      for (let k = 0; k < all.length; k++) {
        await combat.nextTurn();
        await sleep(500);
        if (combat.combatant.tokenId === wizard.id) break;
      }
      await NoodlrTurn.readiedDone();
      await sleep(500);
      const t1 = Date.now();
      while (wizard.actor.concentration.items.size && Date.now() - t1 < 8000) await sleep(200);
      log.push(`   concentration gone after ${Date.now() - t1} ms more`);
      log.push(
        `5 held ${before}; at its next turn ${held(wizard)}, concentrating ${wizard.actor.concentration.items.size}, effects ${wizard.actor.effects.map((e) => e.name).join(", ") || "none"}`,
      );

      const guest = game.users.find((u) => /^Guest/.test(u.name));
      await wizard.actor.update({ ownership: { default: 0, [guest.id]: 3 } });
      await sleep(400);
      const ask = async (args) => {
        try {
          const ctx = { scene, user: guest, speakers: [] };
          const r = await NoodlrTurn.readyVerb.execute(args, ctx);
          const f = wizard.flags["noodlr-tools-dnd5e"].ready;
          log.push(
            `6 ${JSON.stringify(args)}: ${r.summary} [${f.kind}, ${f.on}, ${f.who === third.id ? "the third ogre" : f.who}, ${f.rangeFt} ft]`,
          );
        } catch (e) {
          log.push(`6 ${JSON.stringify(args)}: REFUSED ${e.message}`);
        }
      };
      await ask({ action: "cast Fireball", trigger: "when they bunch up", on: "approaches" });
      await ask({ action: "Misty Step", trigger: "when it comes near", on: "approaches" });
      await ask({
        action: "move away",
        trigger: "if an ogre comes close",
        on: "approaches",
        within_ft: 10,
      });
      await ask({ action: "pull the lever", trigger: "when the door opens", on: "opens_door" });
      await ask({ action: "Wish", trigger: "when it attacks", on: "attacks" });
    }

    // A large creature and a medium one on one side of the wall, their friend on the other.
    if (PART === "wall") {
      const friend = await bring("mm", "Knight", 31, 5, 1);
      const move = CONFIG.Canvas.polygonBackends.move;
      for (const [what, i, j] of [
        ["Ogre", 28, 5],
        ["Goblin Warrior", 29, 7],
        ["Ogre", 27, 4],
      ]) {
        const t = await bring("mm", what, i, j, 1);
        const gr = NoodlrTurn.groundOf(t);
        const to = NoodlrTurn.nearestGood(gr.field, gr.stand, (c) => c.i >= 30 && c.j <= 8);
        const spots = (list) => list.map((c) => `${c.i},${c.j}`).join(" ");
        log.push(
          `${what} ${t.width}x${t.height} at ${t._source.x / g},${t._source.y / g}, flies ${gr.motion.fly}; way to the far side: ${to ? spots(NoodlrTurn.wayTo(gr.field, to.cell)) : "none"}`,
        );
        const line = (a, b) =>
          `${a.x / g},${a.y / g}->${b.x / g},${b.y / g} ${move.testCollision(a, b, { type: "move", mode: "any" })}`;
        const c = gr.centre({ i, j });
        log.push(
          `   collisions: ${[
            [1, 0],
            [1, 1],
            [2, 0],
            [1.02, 1.02],
          ]
            .map(([x, y]) => line(c, { x: c.x + x * g, y: c.y + y * g }))
            .join("; ")}`,
        );
        const real = t.move.bind(t);
        t.move = async (way, opts) => {
          const r = await real(way, opts);
          log.push(
            `   move ${[way]
              .flat()
              .map((p) => `${p.x / g},${p.y / g}${p.action ? ` ${p.action}` : ""}`)
              .join(
                " ",
              )} ${JSON.stringify(opts ?? {})} -> ${r}, at ${t._source.x / g},${t._source.y / g}; passed ${(t.movement?.passed?.waypoints ?? []).map((w) => `${w.x / g},${w.y / g}`).join(" ")}`,
          );
          return r;
        };
        const feet = await NoodlrTurn.walkToStrike(t, friend, {
          rangeFt: 10,
          melee: true,
          speedFt: 1000,
        });
        await sleep(1500);
        log.push(
          `   walked ${feet} ft to ${t._source.x / g},${t._source.y / g}; constrained ${t.movement?.constrained}, ${t.movement?.state}; passed ${(t.movement?.passed?.waypoints ?? []).map((w) => `${w.x / g},${w.y / g}`).join(" ")}`,
        );
        await t.delete();
      }
    }

    // Rests: denied near a hostile; a short one, a long one, no second long one; all of it undone. And the
    // companions a Paladin and an Artificer set out with. The world's clock is not touched.
    if (PART === "rests") {
      const copy = (n, i, j) => bring("", n, i, j, 1, game.actors.getName(n).toObject());
      const wizard = await copy("PT Wizard", 5, 5);
      const monk = await copy("PT Monk", 7, 5);
      const paladin = await copy("PT Paladin", 5, 8);
      const artificer = await copy("PT Artificer", 8, 8);
      const party = [wizard, monk, paladin, artificer];
      const ogre = await bring("mm", "Ogre", 15, 6, -1);
      const time = game.time;
      let clock = 0;
      const own = Object.prototype.hasOwnProperty.call(time, "advance");
      const real = time.advance;
      time.advance = async (s) => void (clock += s);
      const old = new Set(game.actors.map((a) => a.id));
      try {
        for (const t of party) {
          const a = t.actor;
          const spells = Object.fromEntries(
            Object.entries(a.system.spells ?? {})
              .filter(([, v]) => v.max > 0)
              .map(([k]) => [`system.spells.${k}.value`, 0]),
          );
          await a.update({ "system.attributes.hp.value": 5, ...spells });
        }
        const look = () =>
          party
            .map((t) => {
              const { hp, hd } = t.actor.system.attributes;
              const slots = Object.values(t.actor.system.spells ?? {}).filter((v) => v.max > 0);
              return `${t.name} hp ${hp.value}/${hp.max} dice ${hd?.value}/${hd?.max} slots ${slots.map((v) => `${v.value}/${v.max}`).join(" ") || "-"}`;
            })
            .join("; ");
        const start = look();
        log.push(`before: ${start}`);
        const ops = [];
        const ask = async (kind, what) => {
          const t0 = Date.now();
          try {
            const r = await NoodlrTurn.restParty(wizard, kind, { hitDice: true });
            ops.push(...r.undo);
            log.push(`${what}: ${r.summary} (${Date.now() - t0} ms, ${r.undo.length} undo steps)`);
          } catch (e) {
            log.push(`${what}: REFUSED ${e.message}`);
          }
          log.push(
            `   ${look()}; ${ogre.actor.system.attributes.hp.value} hp left to the ogre; clock +${clock / 3600} h`,
          );
        };
        await ask("short", "an ogre 50 ft away");
        // Far enough away now, and hurt: the hours pass for it too.
        await ogre.move({ x: 30 * g, y: 25 * g, action: "displace" }, { animate: false });
        await ogre.actor.update({ "system.attributes.hp.value": 9 });
        const brute = () =>
          `ogre hp ${ogre.actor.system.attributes.hp.value}/${ogre.actor.system.attributes.hp.max} dice ${ogre.actor.system.attributes.hd?.value}`;
        const bruteBefore = brute();
        await sleep(500);
        await ask("short", "short rest");
        await ask("short", "the same again at once");
        const classes = () =>
          paladin.actor.items
            .filter((i) => i.type === "class")
            .map((i) => `${i.name} ${i.system.levels}: ${JSON.stringify(i._source.system.hd)}`)
            .join("; ");
        log.push(`   Paladin's classes ${classes()}`);
        const heard = Hooks.on("dnd5e.preRestCompleted", (a, r) => {
          if (a === paladin.actor)
            log.push(
              `   dnd5e gives the Paladin ${JSON.stringify(r.updateItems.filter((u) => a.items.get(u._id)?.type === "class"))} dice ${JSON.stringify(r.deltas)}`,
            );
        });
        await ask("long", "long rest");
        Hooks.off("dnd5e.preRestCompleted", heard);
        log.push(`   Paladin's classes ${classes()}`);
        const now = Date.now;
        Date.now = () => now() + 200_000;
        try {
          await ask("long", "another long rest");
        } finally {
          Date.now = now;
        }
        for (const op of [...ops].reverse()) {
          const parent = await fromUuid(op.uuid ?? op.parentUuid);
          if (op.op === "update") await parent.update(op.data);
          else await parent.createEmbeddedDocuments(op.documentName, [op.data], { keepId: true });
        }
        log.push(
          `undone: ${look() === start ? "as before" : `DIFFERENT: ${look()}`}; ${bruteBefore} then, ${brute()} now`,
        );
        const level = () => monk.actor.system.attributes.exhaustion;
        const tired = [];
        for (let n = 0; n < 2; n++)
          tired.unshift(await NoodlrTurn.wearyVerb.execute({ actor: monk.actor.uuid }));
        log.push(
          `no sleep: ${tired
            .map((x) => x.summary)
            .reverse()
            .join(" ")} now ${level()}`,
        );
        for (const op of tired.flatMap((x) => x.undo)) {
          const doc = await fromUuid(op.uuid);
          if (op.op === "update") await doc.update(op.data);
          else await doc.delete();
        }
        await sleep(500);
        log.push(`   undone: exhaustion ${level()}`);
        // Six days and nights: the last level kills; and all of it is taken back.
        const days = [];
        for (let n = 0; n < 6; n++)
          days.unshift(await NoodlrTurn.wearyVerb.execute({ actor: monk.actor.uuid }));
        await sleep(800);
        const end = () =>
          `exhaustion ${level()}, hp ${monk.actor.system.attributes.hp.value}, dead ${monk.actor.statuses.has("dead")}`;
        log.push(`six days awake: ${days[0].summary} ${end()}`);
        for (const op of days.flatMap((x) => [...x.undo].reverse())) {
          const doc = await fromUuid(op.uuid ?? op.actorUuid ?? op.parentUuid);
          if (op.op === "update") await doc.update(op.data);
          else if (op.op === "delete") await doc?.delete();
          else if (op.op === "status")
            await doc.toggleStatusEffect(op.statusId, { active: op.active });
          else await doc.createEmbeddedDocuments(op.documentName, [op.data], { keepId: true });
        }
        await sleep(800);
        log.push(`   undone: ${end()}`);
        const was = clock;
        try {
          const r = await NoodlrTurn.restNight(scene, [wizard, monk]);
          log.push(`the night: ${r.summary} clock +${(clock - was) / 3600} h; ${brute()}`);
        } catch (e) {
          log.push(`the night: REFUSED ${e.message}`);
        }
        // Three days on the road, by a Gamemaster's hand: fed, rested, no worse for it.
        await monk.actor.update({
          "system.attributes.hp.value": 0,
          "system.attributes.exhaustion": 4,
        });
        await monk.actor.toggleStatusEffect("malnutrition", { active: true });
        await wizard.actor.update({
          "system.attributes.hp.value": 3,
          "system.spells.spell1.value": 0,
        });
        await ogre.actor.update({ "system.attributes.hp.value": 9 });
        await sleep(1200);
        const road = () =>
          `monk ${end()}, hungry ${monk.actor.statuses.has("malnutrition")}; wizard hp ${wizard.actor.system.attributes.hp.value}, slots ${wizard.actor.system.spells.spell1.value}; ${brute()}`;
        // Nobody has slept yet, as far as this world's clock knows.
        for (const t of party) await t.actor.update({ "flags.noodlr-tools-dnd5e.rest": null });
        const set = road();
        log.push(`before the journey: ${set}`);
        const still = clock;
        const trip = await NoodlrTurn.restJourney(scene, 76 * 3600);
        await sleep(800);
        log.push(
          `the journey: ${trip.summary} clock moved by it ${clock - still} s`,
          `   after: ${road()}`,
        );
        for (const op of [...trip.undo].reverse()) {
          const doc = await fromUuid(op.uuid ?? op.parentUuid);
          if (op.op === "update") await doc.update(op.data);
          else if (op.op === "delete") await doc?.delete();
          else await doc.createEmbeddedDocuments(op.documentName, [op.data], { keepId: true });
        }
        await sleep(1200);
        log.push(`   the journey undone: ${road() === set ? "as before" : `DIFFERENT: ${road()}`}`);
        log.push(
          `Rest Recovery: at most ${game.settings.get("rest-recovery", "max-short-rests-per-long-rest")} short rests; clock ${game.time.worldTime}`,
        );
        await paladin.actor.update({ "system.spells.spell2.value": 2 });
        for (const t of [paladin, artificer, wizard]) {
          const came = await NoodlrTurn.callCompanions(t.id);
          log.push(
            `${t.name} sets out with ${came.join(", ") || "nobody"}; again: ${(await NoodlrTurn.callCompanions(t.id)).join(", ") || "nobody"}`,
          );
        }
        log.push(`   L2 slots of the Paladin ${paladin.actor.system.spells.spell2?.value}`);
        const pets = () =>
          scene.tokens
            .filter((t) => t.actor?.flags?.dnd5e?.summon)
            .map((t) => `${t.name} at ${t._source.x / g},${t._source.y / g}`)
            .join("; ");
        log.push(`   ${pets()}`);
        await paladin.move({ x: 15 * g, y: 8 * g });
        await artificer.move({ x: 15 * g, y: 12 * g });
        await sleep(4000);
        log.push(`   after their masters walked to 15,8 and 15,12: ${pets()}`);
        // Behind the wall at 30, which runs from 2 to 9: round it, not up to it.
        await paladin.move({ x: 31 * g, y: 5 * g, action: "displace" }, { animate: false });
        await artificer.move({ x: 32 * g, y: 6 * g, action: "displace" }, { animate: false });
        await sleep(3000);
        log.push(`   their masters behind the wall: ${pets()}`);
        for (const t of scene.tokens.filter((x) => x.actor?.flags?.dnd5e?.summon))
          NoodlrTurn.catchUp(t, /steed/i.test(t.name) ? paladin : artificer);
        await sleep(9000);
        log.push(`   and round it: ${pets()}`);
      } finally {
        if (own) time.advance = real;
        else delete time.advance;
        for (const a of game.actors.filter((a) => !old.has(a.id) && a.flags?.dnd5e?.isAutoImported))
          await a.delete().catch(() => undefined);
      }
    }

    // Flanking: round a foe to the far side of a friend; not past another foe who would strike; goblins too.
    if (PART === "flank") {
      const copy = (n, i, j) => bring("", n, i, j, 1, game.actors.getName(n).toObject());
      const fighter = await copy("PT Fighter", 9, 7);
      const friend = await bring("mm", "Knight", 11, 9, 1);
      const ogre = await bring("mm", "Ogre", 12, 9, -1);
      const rogue = await copy("PT Rogue", 22, 9);
      const guard = await bring("mm", "Knight", 24, 9, 1);
      const boss = await bring("mm", "Goblin Boss", 25, 9, -1);
      const wolf = await bring("mm", "Worg", 20, 16, -1);
      const mate = await bring("mm", "Goblin Warrior", 23, 20, -1);
      const prey = await bring("mm", "Knight", 22, 20, 1);
      // The control: the same blows with nobody to flank with.
      const loner = await copy("PT Fighter", 3, 20);
      const brute = await bring("mm", "Ogre", 6, 20, -1);
      await fight([loner, brute, fighter, friend, ogre, rogue, guard, boss, wolf, mate, prey]);
      const midi = game.settings.get("midi-qol", "ConfigSettings").optionalRules;
      log.push(
        `rule ${midi.checkFlanking}, bonus ${midi.flankingBonus}, grid type ${scene.grid.type}`,
      );
      const name = (s, t) => [...s.creatures].find(([, d]) => d.id === t.id)?.[0];
      const at = (t) => `${t.name} at ${t._source.x / g},${t._source.y / g}`;
      const strike = async (t, foe, re, what) => {
        const effects = () => t.actor.effects.map((e) => e.name).join(", ") || "none";
        const had = effects();
        const old = new Set(game.messages.map((m) => m.id));
        const from = at(t);
        const said = read(t)
          .npc.creatures.filter((c) => c.flank)
          .map((c) => c.name);
        await play(t, (s) => ({ action: { use: key(s, re), targets: [name(s, foe)] } }), what, [
          foe,
        ]);
        const dice = game.messages
          .filter((m) => !old.has(m.id))
          .flatMap((m) => m.rolls ?? [])
          .map((r) => r.formula)
          .filter((f) => /d20/.test(f));
        log.push(
          `   ${from} -> ${at(t)}; menu: can flank ${said.join(", ") || "nobody"}; dice ${dice.join(" | ") || "none"}; ${foe.name} flanked: ${foe.actor.statuses.has("flanked")}\n   effects ${had} -> ${effects()}; the fight Midi sees: ${game.combat?.id === combat.id ? "this one" : "another"}, turn of ${game.combat?.combatant?.name}`,
        );
      };
      await strike(loner, brute, /^Battleaxe/, "the control: a Fighter alone at an Ogre");
      await strike(
        fighter,
        ogre,
        /^(Longsword|Greatsword|Battleaxe|Maul|Greataxe|Scimitar|Shortsword)/,
        "the Fighter at the Ogre (far side 14,9 or 14,10)",
      );
      await strike(
        rogue,
        boss,
        /^(Rapier|Shortsword|Dagger)/,
        "the Rogue at the Goblin Boss (far side 26,9)",
      );
      await strike(wolf, prey, /^Bite/, "the Worg at the Knight (far side 21,20)");
    }

    // A Spiritual Weapon: cast, struck with again, gone with the concentration; a defender with its own turn.
    if (PART === "summons") {
      NoodlrTurn.watchSummons();
      const actorsBefore = new Set(game.actors.map((a) => a.id));
      const copy = (n, i, j) => bring("", n, i, j, 1, game.actors.getName(n).toObject());
      const cleric = await copy("PT Cleric", 5, 5);
      const artificer = await copy("PT Artificer", 5, 12);
      const wizard = await copy("PT Wizard", 9, 11);
      const ogre = await bring("mm", "Ogre", 12, 5, -1);
      const other = await bring("mm", "Ogre", 14, 7, -1);
      await fight([cleric, artificer, wizard, ogre, other]);
      for (const c of [cleric])
        for (const i of c.actor.items.filter((x) => x.name === "Spiritual Weapon"))
          log.push(
            `   ${i.name}: ${[...i.system.activities].map((a) => `${a.type}/${a.activation?.type}/conc ${a.duration?.concentration}/slot ${a.consumption?.spellSlot}`).join("; ")}`,
          );
      const name = (s, t) => [...s.creatures].find(([, d]) => d.id === t.id)[0];
      const state = (t) =>
        `   concentrates on ${[...(t.actor.concentration?.items ?? [])].map((i) => i.name).join(", ") || "nothing"}; L2 slots ${t.actor.system.spells.spell2?.value}; called: ${
          scene.tokens
            .filter((x) => NoodlrTurn.calledBy(x))
            .map((x) => `${x.name} at ${x._source.x / g},${x._source.y / g} side ${x.disposition}`)
            .join("; ") || "nobody"
        }; order: ${combat.turns.map((c) => `${c.name} ${c.initiative}`).join(", ")}`;
      const offers = (t, re) =>
        read(t)
          .npc.activities.filter((a) => re.test(a.label))
          .map((a) => `${a.key} (${a.timing})`)
          .join(", ") || "none";
      const blow = (foe) => (s) => ({
        bonus: { use: key(s, /^Spiritual Weapon/), targets: [name(s, foe)] },
      });
      log.push(`   offered: ${offers(cleric, /Spiritual/)}`);
      await play(cleric, blow(ogre), "Spiritual Weapon", [ogre, other]);
      log.push(state(cleric), `   offered next: ${offers(cleric, /Spiritual/)}`);
      await play(cleric, blow(other), "strikes again, at the other", [ogre, other]);
      log.push(state(cleric));
      await play(
        artificer,
        (s) => ({ bonus: { use: key(s, /Steel Defender/), targets: [] } }),
        "Steel Defender",
        [artificer],
      );
      log.push(state(artificer), `   offered next: ${offers(artificer, /Defender/)}`);
      const defender = scene.tokens.find((t) => /defender/i.test(t.name));
      if (defender) log.push(NoodlrTurn.describeMenu(read(defender).npc).slice(0, 900));
      await play(
        wizard,
        (s) => ({ bonus: { use: key(s, /Misty Step/), targets: [name(s, other)] } }),
        "Misty Step",
        [wizard],
      );
      log.push(`   wizard at ${wizard._source.x / g},${wizard._source.y / g}`);
      await cleric.actor.endConcentration?.();
      await sleep(2500);
      log.push(`concentration ended:`, state(cleric));
      const made = game.actors.filter((a) => !actorsBefore.has(a.id) && !mine(a.name));
      log.push(`   actors dnd5e made: ${made.map((a) => a.name).join(", ") || "none"}`);
      for (const a of made.filter((a) => a.flags?.dnd5e?.isAutoImported)) await a.delete();
      const guests = game.users.filter((u) => /^Guest/.test(u.name));
      log.push(
        `   guests may create actors: ${guests.map((u) => u.can("ACTOR_CREATE")).join(", ")}`,
      );
    }

    if (PART === "menus") {
      const list = [];
      if (NAMES.length)
        // "PT Druid": a copy of the world's own character; anything else is out of the Monster Manual.
        for (const [k, n] of NAMES.entries()) {
          const own = game.actors.getName(n);
          const spot = [3 + (k % 6) * 3, 6 + Math.floor(k / 6) * 3];
          list.push(await bring("mm", n, ...spot, own ? 1 : -1, own?.toObject() ?? null));
        }
      else {
        const all = (await packs.heroes.getDocuments()).filter((d) => d.type === "character");
        const five = all.filter((d) =>
          d.items.some((i) => i.type === "class" && i.system.levels === 5),
        );
        for (const [k, d] of five.entries())
          list.push(
            await bring(
              "heroes",
              d.name,
              3 + (k % 6) * 3,
              6 + Math.floor(k / 6) * 3,
              1,
              d.toObject(),
            ),
          );
      }
      const heroes = list.every((t) => t.disposition === 1);
      const foe = await bring("mm", "Knight", 12, 13, heroes ? -1 : 1);
      await fight([...list, foe]);
      for (const t of list) {
        const s = read(t);
        const cls = t.actor.items.find((i) => i.type === "class");
        log.push(
          `=== ${t.name}${cls ? ` (${cls.name} ${cls.system.levels})` : ""}\n${NoodlrTurn.describeMenu(s.npc)}\nHOW: ${s.tactics}`,
        );
      }
    }
  } catch (e) {
    log.push(`ERROR ${e.stack}`);
  } finally {
    clearInterval(clicker);
    if (home) await home.view().catch(() => undefined);
    await sleep(1500);
    await sweep().catch((e) => log.push(`cleanup: ${e.message}`));
    const added = game.messages.filter((m) => !chat.has(m.id)).map((m) => m.id);
    if (added.length) await ChatMessage.implementation.deleteDocuments(added);
  }
  log.push(
    `cleaned up: scenes ${game.scenes.filter((s) => s.name === NAME).length}, actors ${game.actors.filter((a) => mine(a.name)).length}, combats ${game.combats.size}`,
  );
  log.push(`dialogs: ${pressed.join("; ") || "none"}`);
  log.push(`module said:\n  ${said.join("\n  ")}`);
  return log.join("\n");
}

writeFileSync(
  out,
  `async () => {
${result.outputFiles[0].text}
return (${probe.toString()})(NoodlrTurn, ${JSON.stringify(part)}, ${JSON.stringify(names)});
}
`,
);
console.log(`wrote ${out} (${part})`);
