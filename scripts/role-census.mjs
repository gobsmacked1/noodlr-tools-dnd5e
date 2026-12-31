// Sorts every creature of a sheet census (noodlr-playtest probes/sheet-census.js; the census itself is
// read from the books and stays out of the repo) into roles, and checks well-known ones:
//   node scripts/role-census.mjs <census.json> [name…]
// With names, prints each one's facts and scores.

import { build } from "esbuild";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [file, ...names] = process.argv.slice(2);
const out = join(mkdtempSync(join(tmpdir(), "roles-")), "roles.mjs");
await build({
  entryPoints: ["src/roles.ts"],
  bundle: true,
  format: "esm",
  outfile: out,
  logLevel: "error",
});
const { classify, scores } = await import(pathToFileURL(out).href);
const census = JSON.parse(readFileSync(file, "utf8"));

const HARM = ["attack", "save", "damage"];
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

/** The average of a formula of dice and numbers ("2d6 + 3"). */
const average = (formula) =>
  String(formula)
    .split("+")
    .reduce((n, part) => {
      const d = part.trim().match(/^(\d+)d(\d+)$/);
      return n + (d ? (Number(d[1]) * (Number(d[2]) + 1)) / 2 : Number(part) || 0);
    }, 0);
const damage = (a) => (a.avg ?? []).reduce((n, f) => n + average(f), 0);

function reach(i, a) {
  if (a.t === "attack") {
    // "Melee or Ranged Attack" on a stat block: a natural weapon with a range as well as a reach.
    const both = i.sub === "natural" && (i.rng ?? a.r ?? 0) >= 60;
    return a.atk === "melee" && !both ? (i.reach ?? 5) : (i.rng ?? a.r ?? 5);
  }
  if (a.ru === "touch") return 5;
  if (a.ru === "self") return Number(a.sz) || 0;
  return a.r ?? 0;
}

/** How many attacks a Multiattack makes, roughly. */
function attackCount(m) {
  const text = m.items.find((i) => /^multiattack$/i.test(i.n))?.d ?? "";
  const all = (text.match(/\b(one|two|three|four|five|six|\d)\b/gi) ?? []).map(
    (w) => NUMBERS[w.toLowerCase()] ?? Number(w),
  );
  if (!all.length) return 1;
  return /\bone\b.*\bone\b/i.test(text) && !/replace/i.test(text)
    ? all.reduce((p, q) => p + q, 0)
    : all[0];
}

/** The same facts sheet.ts reads from a live sheet. */
function factsOf(m) {
  const attacks = attackCount(m);
  const f = {
    cr: m.cr ?? 0,
    hpMax: m.hp,
    ac: m.ac,
    walkFt: m.mv[0],
    flyFt: m.mv[1],
    stealthy: m.ste > 0,
    vanishes: false,
    evades: false,
    pack: m.items.some((i) => /pack tactics/i.test(i.n)),
    shield: m.items.some((i) => i.t === "equipment" && /shield/i.test(i.n)),
    meleeDamage: 0,
    rangedDamage: 0,
    hinders: 0,
    harms: 0,
    aids: 0,
  };
  for (const i of m.items) {
    if (/^multiattack$/i.test(i.n)) continue;
    const text = `${i.n} ${i.d ?? ""}`;
    if (/flyby/i.test(i.n)) f.evades = true;
    if (
      i.t === "feat" &&
      /invisib|ambush|ethereal|shadow stealth|vanish|false appearance|camouflage/i.test(i.n)
    )
      f.vanishes = true;
    let hinders = false;
    let aids = false;
    for (const a of i.acts) {
      const main = a.on === "action" || a.on === "bonus";
      const what = `${text} ${a.n}`;
      if (a.on === "bonus" && /\b(disengage|dash|teleport|misty step|leap)\b/i.test(what))
        f.evades = true;
      if (a.on === "bonus" && /\bhide\b/i.test(what)) f.vanishes = true;
      if ((main || a.on === "special") && (a.t === "heal" || a.aff === "ally")) aids = true;
      if (!main || !HARM.includes(a.t)) continue;
      const hurt = damage(a) * (a.t === "attack" ? attacks : 1);
      const far = reach(i, a);
      const foul = a.st.some((s) => !["hiding", "invisible", "ethereal"].includes(s));
      if (a.t !== "attack" && (foul || !hurt) && (a.tpl || far >= 20)) hinders = true;
      if (far >= 60 && a.ru !== "self") f.rangedDamage = Math.max(f.rangedDamage, hurt);
      else if (a.t === "attack" && a.atk === "melee") f.meleeDamage = Math.max(f.meleeDamage, hurt);
    }
    if (hinders) f.hinders++;
    else if (
      i.acts.some((a) => ["action", "bonus"].includes(a.on) && HARM.includes(a.t) && damage(a))
    )
      f.harms++;
    if (aids) f.aids++;
  }
  return f;
}

/** Creatures whose role nobody would argue about (two where both would do). */
const EXPECT = {
  Ogre: "Brute",
  "Hill Giant": "Brute",
  Troll: "Brute",
  Zombie: "Brute",
  Tarrasque: "Brute",
  Owlbear: "Brute",
  "Polar Bear": "Brute",
  Guard: "Soldier",
  Knight: "Soldier",
  "Hobgoblin Captain": "Soldier",
  "Hobgoblin Warlord": "Soldier",
  "Guard Captain": "Soldier",
  "Warrior Veteran": "Soldier",
  "Animated Armor": "Soldier",
  Gladiator: "Soldier",
  "Hobgoblin Warrior": "Soldier",
  Mage: "Artillery",
  Archmage: "Artillery Controller",
  Scout: "Artillery",
  Flameskull: "Artillery",
  "Mind Flayer": "Controller",
  Lich: "Controller Artillery",
  Beholder: "Controller Artillery",
  "Cultist Fanatic": "Controller",
  Harpy: "Controller",
  Medusa: "Controller",
  Pixie: "Controller Lurker",
  Dryad: "Controller",
  "Goblin Boss": "Lurker",
  "Goblin Warrior": "Lurker",
  Spy: "Lurker",
  Shadow: "Lurker",
  "Phase Spider": "Lurker",
  "Invisible Stalker": "Lurker",
  Imp: "Lurker",
  Quasit: "Lurker",
  Wolf: "Skirmisher",
  "Dire Wolf": "Skirmisher",
  "Displacer Beast": "Skirmisher Brute",
  "Blink Dog": "Skirmisher",
  Worg: "Skirmisher",
  Lion: "Skirmisher",
  "Riding Horse": "Skirmisher",
};

const short = (o) =>
  Object.entries(o)
    .map(([k, v]) => `${k.slice(0, 3)} ${v.toFixed(2)}`)
    .join(", ");
const count = {};
let leaders = 0;
for (const m of census.mm) {
  const r = classify(factsOf(m));
  (count[r.role] ??= []).push(m.name);
  leaders += r.support;
}
console.log(
  `${census.mm.length} creatures:`,
  Object.entries(count)
    .map(([k, v]) => `${k} ${v.length}`)
    .join(", "),
  `| leaders ${leaders}`,
);

let right = 0;
const wrong = [];
for (const [name, role] of Object.entries(EXPECT)) {
  const m = census.mm.find((x) => x.name === name);
  if (!m) {
    wrong.push(`${name}: not in the census`);
    continue;
  }
  const f = factsOf(m);
  const got = classify(f).role;
  if (role.split(" ").includes(got)) right++;
  else
    wrong.push(
      `${name}: ${got}, expected ${role} (${short(scores(f))}; melee ${f.meleeDamage}, ranged ${f.rangedDamage}, hinders ${f.hinders})`,
    );
}
console.log(`well-known: ${right} of ${Object.keys(EXPECT).length} as expected`);
for (const w of wrong) console.log("  ", w);

for (const n of names) {
  const m = census.mm.find((x) => x.name === n) ?? census.scene.find((x) => x.token === n);
  if (m) console.log(n, classify(factsOf(m)), factsOf(m), short(scores(factsOf(m))));
}
for (const m of census.scene.filter((x) => x.type === "npc")) {
  const r = classify(factsOf(m));
  console.log(`  scene: ${m.token} → ${r.role}${r.support ? " + Support" : ""}`);
}
for (const [role, list] of Object.entries(count))
  console.log(
    `${role}: ${list.filter((_, i) => i % Math.ceil(list.length / 14) === 0).join(", ")}`,
  );
