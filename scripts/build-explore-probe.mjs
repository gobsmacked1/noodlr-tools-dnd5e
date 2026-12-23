// Writes a playtest probe that explores the live scene with this source's party controller, doors
// opened as they are reached (as Polly does), without installing anything:
//   node scripts/build-explore-probe.mjs <out.js> [steps]
// As the GM, combat auto-start off for the while. It ends at the west door (the way to the hostiles),
// or reports the first step where the controller gave up on a walk: who stands on the way to that
// door, and what Foundry does with the same walk. Doors, tokens and the setting are put back.

import { build } from "esbuild";
import { writeFileSync } from "node:fs";

const [out, steps = "30"] = process.argv.slice(2);
const result = await build({
  stdin: {
    contents:
      'export { doorState, followTrail, leaderStep, resetParty, skipDoor } from "./src/party/runtime"; export { groundOf } from "./src/party/battle"; export { wayTo } from "./src/party/field";',
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  format: "iife",
  globalName: "NoodlrParty",
  target: "es2022",
  write: false,
});
writeFileSync(
  out,
  `async () => {
${result.outputFiles[0].text}
  const WEST = "q9xllDopC8I7VkvP";
  const scene = canvas.scene;
  const g = scene.grid.size;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  if (game.combats.size) return { error: "a combat exists; not touching the scene" };
  const pcs = scene.tokens.filter((t) => t.actor?.hasPlayerOwner);
  const lead = pcs.find((t) => /fighter/i.test(t.name)) ?? pcs[0];
  const rest = pcs.filter((t) => t !== lead);
  const homes = pcs.map((t) => ({ t, x: t.x, y: t.y }));
  const doors = scene.walls.filter((w) => w.door).map((w) => ({ w, ds: w.ds }));
  const auto = game.settings.get("noodlr", "combat.autoStart");
  const at = (t) => \`\${Math.round(t._source.x / g)},\${Math.round(t._source.y / g)}\`;
  const log = [];
  let gaveUp = false;
  const why = async () => {
    const gr = NoodlrParty.groundOf(lead);
    const goal = { i: 18, j: 27 };
    if (!gr.field.steps.has("18,27")) return log.push("  the west door's square: no route from " + at(lead));
    const path = NoodlrParty.wayTo(gr.field, goal);
    const onWay = path.slice(1).flatMap((c) => scene.tokens.filter((t) => t.id !== lead.id && c.i * g < t.x + t.width * g - 1 && t.x < (c.i + 1) * g - 1 && c.j * g < t.y + t.height * g - 1 && t.y < (c.j + 1) * g - 1).map((t) => \`\${t.name} (disposition \${t.disposition}, \${t.hidden ? "hidden" : "shown"}) at \${c.i},\${c.j}\`));
    log.push(\`  route to the west door: \${path.length - 1} steps; standing on it: \${onWay.join("; ") || "nobody"}\`);
    for (const n of [6, 3, 1]) {
      const before = at(lead);
      const r = await Promise.race([lead.move(path.slice(1, n + 1).map((c) => ({ x: c.i * g, y: c.j * g }))), sleep(8000).then(() => "timeout")]);
      await sleep(600);
      log.push(\`  Foundry, first \${n} step(s): \${r}, \${before} -> \${at(lead)}\`);
      if (at(lead) !== before) break;
    }
  };
  try {
    await game.settings.set("noodlr", "combat.autoStart", false);
    NoodlrParty.resetParty();
    for (let n = 0; n < ${Number(steps)}; n++) {
      const r = await NoodlrParty.leaderStep({ heading: "west", tokenId: lead.id });
      log.push(\`\${n + 1}: \${r.kind}\${r.squares ? " " + r.squares : ""}\${r.direction ? " " + r.direction + " " + r.state : ""} @\${at(lead)}\`);
      if (r.kind === "walk") for (let k = 0; k < rest.length; k++) await NoodlrParty.followTrail(r.trail, k + 1, rest[k].id);
      if (r.kind === "door") {
        if (r.wallId === WEST) {
          log.push("REACHED THE WEST DOOR");
          break;
        }
        if (r.state === "closed") await scene.walls.get(r.wallId).update({ ds: CONST.WALL_DOOR_STATES.OPEN });
        else NoodlrParty.skipDoor(r.wallId);
        await sleep(1500);
      }
      if (r.kind === "search" && !gaveUp) {
        gaveUp = true;
        await why();
      }
      if (r.kind === "done" || r.kind === "error") break;
    }
  } catch (e) {
    log.push("ERROR " + e.message);
  } finally {
    for (const h of homes) if (h.t.x !== h.x || h.t.y !== h.y) await h.t.move({ x: h.x, y: h.y, action: "displace" }, { animate: false });
    for (const d of doors) if (d.w.ds !== d.ds) await d.w.update({ ds: d.ds });
    await sleep(800);
    await game.settings.set("noodlr", "combat.autoStart", auto);
  }
  log.push("put back: " + (homes.every((h) => h.t.x === h.x && h.t.y === h.y) && doors.every((d) => d.w.ds === d.ds)));
  log.push("others in the building: " + scene.tokens.filter((t) => !pcs.includes(t) && t.x >= 18 * g && t.x < 34 * g && t.y >= 14 * g && t.y < 30 * g).map((t) => t.name + " " + at(t)).join("; "));
  return log;
}
`,
);
console.log(`wrote ${out}`);
