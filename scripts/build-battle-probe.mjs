// Writes a playtest probe that tries the fight's walking on the live scene without installing it:
//   node scripts/build-battle-probe.mjs <out.js>
// As the GM, combat auto-start off for the while: the west door opened, the Fighter in the doorway and
// the Rogue behind him; the Worg walks to the Rogue with the Fighter standing, then fallen (0 hit
// points), against what dnd5e says of his square. Door, tokens, hit points and setting put back.

import { build } from "esbuild";
import { writeFileSync } from "node:fs";

const [out] = process.argv.slice(2);
const result = await build({
  stdin: {
    contents: 'export { battleWalk, feetToStrike, groundOf } from "./src/party/battle";',
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  format: "iife",
  globalName: "NoodlrBattle",
  target: "es2022",
  write: false,
});
writeFileSync(
  out,
  `async () => {
${result.outputFiles[0].text}
  const scene = canvas.scene;
  const g = scene.grid.size;
  const tok = (n) => scene.tokens.find((t) => t.name === n);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (game.combats.size) return { error: "a combat exists; not touching the scene" };
  const door = scene.walls.get("q9xllDopC8I7VkvP");
  const worg = tok("Worg");
  const spots = { "PT Fighter": [18, 27], "PT Rogue": [21, 26], "PT Cleric": [23, 24], "PT Wizard": [26, 20] };
  const all = [...Object.keys(spots).map(tok), worg];
  const homes = all.map((t) => ({ t, x: t.x, y: t.y }));
  const at = (t) => \`\${Math.round(t._source.x / g)},\${Math.round(t._source.y / g)}\`;
  const auto = game.settings.get("noodlr", "combat.autoStart");
  const ds = door.ds;
  const log = [];
  const fallen = tok("PT Fighter");
  const hp = foundry.utils.deepClone(fallen.actor._source.system.attributes.hp);
  const death = foundry.utils.deepClone(fallen.actor._source.system.attributes.death);
  const effects = new Set(fallen.actor.effects.map((e) => e.id));
  try {
    await game.settings.set("noodlr", "combat.autoStart", false);
    await door.update({ ds: CONST.WALL_DOOR_STATES.OPEN });
    await sleep(2500);
    for (const [n, [x, y]] of Object.entries(spots)) await tok(n).move({ x: x * g, y: y * g, action: "displace" }, { animate: false });
    await sleep(800);
    log.push("exempt statuses: " + ([...CONFIG.DND5E.neverBlockStatuses].join(", ") || "none") + "; movement automation " + game.settings.get("dnd5e", "movementAutomation"));
    const rogue = tok("PT Rogue");
    const blocks = () => canvas.tokens.isOccupiedGridSpaceBlocking({ i: Math.round(fallen._source.y / g), j: Math.round(fallen._source.x / g), k: 0 }, worg.object);
    const tryWalk = async (what) => {
      const need = NoodlrBattle.feetToStrike(NoodlrBattle.groundOf(worg), rogue, 5, true);
      const from = at(worg);
      const t0 = performance.now();
      const feet = await NoodlrBattle.battleWalk({ tokenId: worg.id, targetId: rogue.id, rangeFt: 5, melee: true, speedFt: 100 });
      const ms = Math.round(performance.now() - t0);
      await sleep(1500);
      log.push(what + ": dnd5e says the Fighter's square " + (blocks() ? "blocks" : "is open") + "; planned " + (need === null ? "no way" : need + " ft") + " to the Rogue, walked " + feet + " ft in " + ms + " ms, " + from + " -> " + at(worg));
    };
    await tryWalk("Fighter standing in the doorway");
    await worg.move({ x: homes.at(-1).x, y: homes.at(-1).y, action: "displace" }, { animate: false });
    await fallen.actor.update({ "system.attributes.hp.value": 0, "system.attributes.hp.temp": 0 });
    await sleep(2000);
    log.push("Fighter at 0: statuses " + [...fallen.actor.statuses].join(", "));
    await tryWalk("Fighter fallen in the doorway");
    await tryWalk("once more from there");
  } catch (e) {
    log.push("ERROR " + e.message);
  } finally {
    await fallen.actor.update({ "system.attributes.hp": hp, "system.attributes.death": death });
    await sleep(1500);
    for (const id of fallen.actor.effects.map((e) => e.id).filter((i) => !effects.has(i)))
      await fallen.actor.effects.get(id)?.delete().catch(() => undefined);
    for (const h of homes) if (h.t.x !== h.x || h.t.y !== h.y) await h.t.move({ x: h.x, y: h.y, action: "displace" }, { animate: false });
    await door.update({ ds });
    await sleep(1000);
    await game.settings.set("noodlr", "combat.autoStart", auto);
  }
  log.push("Fighter: hp " + fallen.actor.system.attributes.hp.value + ", effects as before " + (fallen.actor.effects.size === effects.size && fallen.actor.effects.every((e) => effects.has(e.id))));
  log.push("put back: " + (homes.every((h) => h.t.x === h.x && h.t.y === h.y) && door.ds === ds && game.settings.get("noodlr", "combat.autoStart") === auto) + ", combats " + game.combats.size);
  return log;
}
`,
);
console.log(`wrote ${out}`);
