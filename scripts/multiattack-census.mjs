// Reads every Multiattack of a book census (noodlr-playtest probes/pregens.js; the texts stay out of the
// repo) with rules.ts and reports the ones it cannot make sense of:
//   node scripts/multiattack-census.mjs <pregens.json> [how many samples]

import { build } from "esbuild";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [file, samples = "12"] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), "rules-"));
const bundle = async (entry) => {
  const outfile = join(dir, `${entry}.mjs`);
  await build({
    entryPoints: [`src/${entry}.ts`],
    bundle: true,
    format: "esm",
    outfile,
    logLevel: "error",
  });
  return import(pathToFileURL(outfile).href);
};
const { parseMultiattack } = await bundle("rules");
const { sheetText } = await bundle("prose");
const list = JSON.parse(readFileSync(file, "utf8")).multi;

const odd = [];
const ok = [];
for (const { who, text, items } of list) {
  const names = new Map(items);
  const plain = sheetText(text, 400, {
    actor: "creature",
    item: "Multiattack",
    itemOf: (id) => names.get(id),
  });
  const m = parseMultiattack(plain, [...names.values()]);
  const total = m?.caps ? Object.values(m.caps).reduce((a, b) => a + b, 0) : 0;
  const line = `${who}: ${plain}\n      → ${m ? `${m.max}: ${m.caps ? JSON.stringify(m.caps) : "any weapon"}` : "nothing"}`;
  if (!m || !m.caps || m.max > 6 || total < m.max || (m.max < 2 && !/uses? /i.test(plain)))
    odd.push(line);
  else ok.push(line);
}
console.log(`${list.length} Multiattacks: ${ok.length} read, ${odd.length} odd`);
for (const l of odd.slice(0, 40)) console.log("  ODD", l);
for (const l of ok.filter((_, i) => i % Math.ceil(ok.length / Number(samples)) === 0))
  console.log("  ok ", l);
