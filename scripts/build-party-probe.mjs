// Writes a playtest probe that walks the party controller on the live world without installing it:
//   node scripts/build-party-probe.mjs <out.js> [steps]
// As the GM: the Fighter leads (by token id), the other PCs follow; up to `steps` leader steps, no
// door is opened (each is reported and skipped), ending when only wall searches are left; it lists the
// squares stopped on more than once (pacing); every token is put back where it started.

import { build } from "esbuild";
import { writeFileSync } from "node:fs";

const [out, steps = "8"] = process.argv.slice(2);
const result = await build({
  entryPoints: ["scripts/party-probe-entry.ts"],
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
  const scene = canvas.scene;
  const g = scene.grid.size;
  const pcs = scene.tokens.filter((t) => t.actor?.hasPlayerOwner);
  const lead = pcs.find((t) => /fighter/i.test(t.name)) ?? pcs[0];
  const rest = pcs.filter((t) => t !== lead);
  const homes = pcs.map((t) => ({ t, x: t.x, y: t.y }));
  const log = [];
  const at = (t) => \`\${t.name} @\${Math.round(t.x / g)},\${Math.round(t.y / g)}\`;
  const visits = {};
  NoodlrParty.resetParty();
  log.push("roles: " + JSON.stringify(Object.fromEntries(Object.entries(NoodlrParty.partyRoles(NoodlrParty.memberFacts(pcs.map((t) => t.id)))).map(([k, v]) => [k, v?.name ?? null]))));
  try {
    for (let n = 0; n < ${Number(steps)}; n++) {
      const t0 = performance.now();
      const r = await NoodlrParty.leaderStep({ heading: "west", tokenId: lead.id });
      const ms = Math.round(performance.now() - t0);
      log.push(\`step \${n + 1} (\${ms} ms): \${r.kind}\${r.squares ? " " + r.squares + " squares" : ""}\${r.direction ? " door to the " + r.direction + " (" + r.state + ")" : ""}\${r.creatures ? " " + r.creatures.map((c) => c.name + "/" + c.disposition + "@" + c.squares).join(", ") : ""} — \${at(lead)}\`);
      if (r.kind === "walk")
        for (let k = 0; k < rest.length; k++) {
          const s = await NoodlrParty.followTrail(r.trail, k + 1, rest[k].id);
          log.push(\`   \${at(rest[k])} (\${s} squares)\`);
        }
      if (r.kind === "walk") visits[at(lead)] = (visits[at(lead)] ?? 0) + 1;
      if (r.kind === "door") NoodlrParty.skipDoor(r.wallId);
      if (["search", "done", "error", "fight"].includes(r.kind)) break;
    }
  } finally {
    for (const h of homes) if (h.t.x !== h.x || h.t.y !== h.y) await h.t.move({ x: h.x, y: h.y, action: "displace" }, { animate: false });
  }
  log.push("squares stopped on more than once: " + (Object.entries(visits).filter(([, n]) => n > 1).map(([k, n]) => k + " x" + n).join(", ") || "none"));
  log.push("back: " + homes.every((h) => h.t.x === h.x && h.t.y === h.y));
  return log;
}
`,
);
console.log(`wrote ${out}`);
