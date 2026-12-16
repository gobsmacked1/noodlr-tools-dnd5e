// Bundles src/module.ts -> dist/noodlr-tools-dnd5e.js (ESM). Foundry, dnd5e, Midi QoL and noodlr
// are reached at runtime through their globals and module APIs, never imported.

import { build } from "esbuild";
import { rm } from "node:fs/promises";

await rm("dist", { recursive: true, force: true });
await build({
  entryPoints: { "noodlr-tools-dnd5e": "src/module.ts" },
  outdir: "dist",
  bundle: true,
  format: "esm",
  target: "es2022",
  platform: "browser",
  sourcemap: true,
  // Readable stack traces from play are the main diagnostic channel.
  minify: false,
  logLevel: "info",
  banner: { js: "/* noodlr-tools-dnd5e for Foundry VTT. MIT. Generated bundle; edit src/. */" },
});
