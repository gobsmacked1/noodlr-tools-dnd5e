// Bundles each test file with esbuild (extensionless TypeScript imports) and runs node --test on
// the output. Only pure logic is testable: nothing here has Foundry's globals.

import { build } from "esbuild";
import { readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const outdir = join(here, "..", ".test-build");
rmSync(outdir, { recursive: true, force: true });

const entryPoints = readdirSync(here)
  .filter((name) => name.endsWith(".test.ts"))
  .map((name) => join(here, name));
if (entryPoints.length === 0) {
  console.log("no test files");
  process.exit(0);
}
await build({
  entryPoints,
  outdir,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node20",
  sourcemap: "inline",
  packages: "external",
  logLevel: "warning",
});
const built = readdirSync(outdir)
  .filter((name) => name.endsWith(".js"))
  .map((name) => join(outdir, name));
const result = spawnSync(process.execPath, ["--test", ...built], { stdio: "inherit" });
process.exit(result.status ?? 1);
