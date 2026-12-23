// Writes a playtest probe that tries a fleeing creature's way out on the live scene:
//   node scripts/build-flee-probe.mjs <out.js>
// Combat auto-start off for the while: who can get off the map from where they stand (doors as they
// are), then two creatures dash for the edge until they are there; nothing escapes, all put back.

import { build } from "esbuild";
import { writeFileSync } from "node:fs";

const [out] = process.argv.slice(2);
const result = await build({
  stdin: {
    contents: 'export { canGetAway, runForEdge } from "./src/party/battle";',
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  format: "iife",
  globalName: "NoodlrFlee",
  target: "es2022",
  write: false,
});
writeFileSync(
  out,
  `async () => {
${result.outputFiles[0].text}
  const scene = canvas.scene;
  const g = scene.grid.size;
  const at = (t) => Math.round(t._source.x / g) + "," + Math.round(t._source.y / g);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (game.combats.size) return { error: "a combat exists; not touching the scene" };
  const auto = game.settings.get("noodlr", "combat.autoStart");
  const npcs = scene.tokens.filter((t) => t.actor?.type === "npc" && !t.hidden);
  const log = ["way out: " + npcs.map((t) => t.name + " " + at(t) + " " + (NoodlrFlee.canGetAway(t) ? "yes" : "no")).join("; ")];
  const runners = ["Guard", "Worg"].map((n) => npcs.find((t) => t.name === n));
  const homes = runners.map((t) => ({ t, x: t.x, y: t.y }));
  try {
    await game.settings.set("noodlr", "combat.autoStart", false);
    for (const t of runners) {
      const steps = [at(t)];
      for (let i = 0; i < 8; i++) {
        const left = await NoodlrFlee.runForEdge(t, 60);
        await sleep(900);
        steps.push(at(t) + " (" + (left === null ? "no way out" : left + " ft to go") + ")");
        if (!left) break;
      }
      log.push(t.name + ": " + steps.join(" -> "));
    }
  } finally {
    for (const h of homes) await h.t.move({ x: h.x, y: h.y, action: "displace" }, { animate: false });
    await sleep(800);
    await game.settings.set("noodlr", "combat.autoStart", auto);
  }
  log.push("put back: " + (homes.every((h) => h.t.x === h.x && h.t.y === h.y) && game.settings.get("noodlr", "combat.autoStart") === auto) + ", combats " + game.combats.size);
  return log;
}
`,
);
console.log(`wrote ${out}`);
