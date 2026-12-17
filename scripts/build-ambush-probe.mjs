// Writes a playtest probe that runs the ambush pass on the viewed scene without installing the module:
//   node scripts/build-ambush-probe.mjs <out.js> [keep]
// Real decisions and real Stealth rolls; afterwards every concealment the pass added is removed and
// its roll cards deleted, unless "keep" is given.

import { build } from "esbuild";
import { writeFileSync } from "node:fs";

const [out, keep] = process.argv.slice(2);
const stubSettings = {
  name: "stub-settings",
  setup(b) {
    b.onResolve({ filter: /\/settings$/ }, () => ({ path: "settings", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents: `export const ambushOn = () => true; export const npcTurnsOn = () => true;
        export const npcModel = () => "deepseek/deepseek-v4.1-flash-1214";`,
      loader: "js",
    }));
  },
};
const result = await build({
  stdin: {
    contents: 'export { decideAmbushes } from "./src/ambush";',
    resolveDir: ".",
    loader: "ts",
  },
  bundle: true,
  format: "iife",
  globalName: "NoodlrToolsAmbush",
  target: "es2022",
  write: false,
  plugins: [stubSettings],
});
writeFileSync(
  out,
  `async () => {
${result.outputFiles[0].text}
  const scene = canvas.scene;
  const concealing = (e) => [...(e.statuses ?? [])].some((s) => ["hiding", "hidden", "invisible"].includes(s));
  const before = new Map(scene.tokens.filter((t) => t.actor).map((t) => [t.id, new Set(t.actor.effects.filter(concealing).map((e) => e.id))]));
  const since = Date.now();
  const t0 = performance.now();
  const decisions = await NoodlrToolsAmbush.decideAmbushes(scene);
  const ms = Math.round(performance.now() - t0);
  await new Promise((r) => setTimeout(r, 1500));
  const added = [];
  for (const t of scene.tokens.filter((t) => t.actor)) {
    const fresh = t.actor.effects.filter((e) => concealing(e) && !before.get(t.id)?.has(e.id));
    if (fresh.length) added.push({ token: t, name: t.name, effects: fresh.map((e) => ({ name: e.name, stealth: e.flags?.stealthy?.stealth ?? null })) });
  }
  const cards = game.messages.filter((m) => m.timestamp >= since && m.type === "check" && m.system?.skill === "ste");
  const report = { ms, decisions, hidden: added.map(({ name, effects }) => ({ name, effects })), rollCards: cards.map((m) => ({ alias: m.speaker?.alias, total: m.rolls?.[0]?.total, whisper: m.whisper?.length ?? 0, blind: m.blind })) };
  if (${JSON.stringify(keep !== "keep")}) {
    for (const a of added) await a.token.actor.deleteEmbeddedDocuments("ActiveEffect", a.token.actor.effects.filter(concealing).map((e) => e.id).filter((id) => !before.get(a.token.id)?.has(id)));
    if (cards.length) await ChatMessage.deleteDocuments(cards.map((m) => m.id));
    report.restored = true;
  }
  return report;
}
`,
);
console.log(`wrote ${out}`);
