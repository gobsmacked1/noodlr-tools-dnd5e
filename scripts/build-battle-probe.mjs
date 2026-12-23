// Writes a playtest probe that tries the fight's walking on the live scene without installing it:
//   node scripts/build-battle-probe.mjs <out.js>
// As the GM, combat auto-start off for the while: the west door opened, the Fighter in the doorway,
// the other PCs behind him in the building. What each would walk to strike the Worg, the walk itself
// at 30 ft, then the Worg's own walk to the Fighter and away. Door, tokens and setting put back.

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
  const taken = () => {
    const seen = {};
    for (const t of scene.tokens) if (!t.hidden) (seen[at(t)] ??= []).push(t.name);
    return Object.entries(seen).filter(([, v]) => v.length > 1).map(([k, v]) => k + ": " + v.join(" + "));
  };
  const log = [];
  try {
    await game.settings.set("noodlr", "combat.autoStart", false);
    await door.update({ ds: CONST.WALL_DOOR_STATES.OPEN });
    await sleep(2500);
    for (const [n, [x, y]] of Object.entries(spots)) await tok(n).move({ x: x * g, y: y * g, action: "displace" }, { animate: false });
    await sleep(800);
    log.push("Worg at " + at(worg) + "; Fighter in the doorway at " + at(tok("PT Fighter")));
    const sharedBefore = taken();
    for (const n of ["PT Fighter", "PT Rogue", "PT Cleric", "PT Wizard"]) {
      const t = tok(n);
      const t0 = performance.now();
      const need = NoodlrBattle.feetToStrike(NoodlrBattle.groundOf(t), worg, 5, true);
      const ms = Math.round(performance.now() - t0);
      const from = at(t);
      const feet = await NoodlrBattle.battleWalk({ tokenId: t.id, targetId: worg.id, rangeFt: 5, melee: true, speedFt: 30 });
      await sleep(1200);
      log.push(\`\${n}: \${need === null ? "no way" : need + " ft"} to strike (\${ms} ms); walked \${feet} ft, \${from} -> \${at(t)}\`);
    }
    const f = tok("PT Fighter");
    const w0 = at(worg);
    const need = NoodlrBattle.feetToStrike(NoodlrBattle.groundOf(worg), f, 5, true);
    const feet = await NoodlrBattle.battleWalk({ tokenId: worg.id, targetId: f.id, rangeFt: 5, melee: true, speedFt: 50 });
    await sleep(1200);
    log.push(\`Worg: \${need} ft to strike the Fighter; walked \${feet} ft, \${w0} -> \${at(worg)}\`);
    const w1 = at(worg);
    const back = await NoodlrBattle.battleWalk({ tokenId: worg.id, targetId: f.id, away: true, speedFt: 50 });
    await sleep(1200);
    log.push(\`Worg backs off \${back} ft, \${w1} -> \${at(worg)}\`);
    log.push("squares shared: before " + (sharedBefore.join("; ") || "none") + ", after " + (taken().join("; ") || "none"));
  } catch (e) {
    log.push("ERROR " + e.message);
  } finally {
    for (const h of homes) if (h.t.x !== h.x || h.t.y !== h.y) await h.t.move({ x: h.x, y: h.y, action: "displace" }, { animate: false });
    await door.update({ ds });
    await sleep(1000);
    await game.settings.set("noodlr", "combat.autoStart", auto);
  }
  log.push("put back: " + (homes.every((h) => h.t.x === h.x && h.t.y === h.y) && door.ds === ds && game.settings.get("noodlr", "combat.autoStart") === auto) + ", combats " + game.combats.size);
  return log;
}
`,
);
console.log(`wrote ${out}`);
