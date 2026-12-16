// Writes a playtest probe that reads an NPC's menu on the live world without installing the module:
//   node scripts/build-probe.mjs <out.js> "<token name>"
// The probe changes nothing; every token counts as perceived.

import { build } from "esbuild";
import { writeFileSync } from "node:fs";

const [out, tokenName = "Goblin Boss"] = process.argv.slice(2);
const result = await build({
  entryPoints: ["scripts/probe-entry.ts"],
  bundle: true,
  format: "iife",
  globalName: "NoodlrToolsProbe",
  target: "es2022",
  write: false,
});
const bundle = result.outputFiles[0].text;
writeFileSync(
  out,
  `async () => {
${bundle}
  const scene = canvas.scene;
  const token = scene.tokens.find((t) => t.name === ${JSON.stringify(tokenName)});
  if (!token) return { error: "no such token on the viewed scene" };
  const snap = NoodlrToolsProbe.snapshot({ token, actor: token.actor }, () => true);
  const midi = game.settings.get("midi-qol", "ConfigSettings") ?? {};
  return {
    npc: snap?.npc,
    menu: snap ? NoodlrToolsProbe.describeMenu(snap.npc) : null,
    tactics: snap?.tactics,
    fallback: snap ? NoodlrToolsProbe.fallbackChoice(snap.npc) : null,
    midi: { autoApplyDamage: midi.autoApplyDamage, gmAutoAttack: midi.gmAutoAttack, gmAutoDamage: midi.gmAutoDamage, gmAutoFastForward: midi.gmAutoFastForward, playerRollSaves: midi.playerRollSaves, playerSaveTimeout: midi.playerSaveTimeout },
  };
}
`,
);
console.log(`wrote ${out}`);
