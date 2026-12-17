// Asks the NPC model for a turn from a real menu, several times, and validates each reply with the
// module's own code. Changes nothing in any world.
//   node scripts/try-choice.mjs <bundle-out.mjs>        builds the runnable bundle
//   node <bundle-out.mjs> <probe-result.json> [model] [tries]   (OPENROUTER_API_KEY in the env)

import { build } from "esbuild";

const [out] = process.argv.slice(2);
await build({
  stdin: {
    contents: `
import { readFileSync } from "node:fs";
import { NPC_SYSTEM, npcTurnPrompt, parseReply } from "./src/prompt";
import { describeMenu, validateChoice } from "./src/menu";
const [file, model = "deepseek/deepseek-v4.1-flash-1214", tries = "3"] = process.argv.slice(2);
const probe = JSON.parse(readFileSync(file, "utf8"));
const messages = [
  { role: "system", content: NPC_SYSTEM },
  { role: "user", content: npcTurnPrompt(describeMenu(probe.npc), probe.tactics) },
];
for (let i = 0; i < Number(tries); i++) {
  const t0 = Date.now();
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { authorization: "Bearer " + process.env.OPENROUTER_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({ model, messages, max_tokens: 500, temperature: 0.7, usage: { include: true },
      ...(process.env.REASONING ? { reasoning: JSON.parse(process.env.REASONING) } : {}) }),
  });
  const body = await res.json();
  const text = body.choices?.[0]?.message?.content ?? JSON.stringify(body.error ?? body);
  let verdict;
  try { verdict = "VALID " + JSON.stringify(validateChoice(parseReply(text), probe.npc)); }
  catch (e) { verdict = "INVALID: " + e.message; }
  console.log("#" + (i + 1), (Date.now() - t0) + " ms", "$" + Number(body.usage?.cost ?? 0).toFixed(5));
  console.log("  " + verdict);
}
`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: out,
  logLevel: "warning",
});
console.log(`wrote ${out}`);
