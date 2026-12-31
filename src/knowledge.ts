// What an NPC knows going into its turn, from noodlr's rules memory (the system_rules silo): the rules
// text for its own options, and — from tier 4 — a look at some enemy characters' sheets (one at tier
// 4, one more per tier above; the user's rule, 2026-12-18). Fetched once per creature per fight and
// cached, so a turn never waits on memory twice.

import { log } from "./constants";
import { notesNaming } from "./lore";

const RULE_NAMES = 5;
const RULE_CHARS = 300;
const PC_NOTABLES = 4;
const PC_RULES = 2;
/** A turn never waits longer than this for the rules; the creature acts on its sheet alone. */
export const KNOWLEDGE_WAIT_MS = 3_000;

/** "Scimitar (Midi Attack)" → "Scimitar"; "Fire Bolt [cantrip]" → "Fire Bolt". */
export function baseName(label: string): string {
  return label
    .replace(/\s*\[[^\]]*\]\s*/g, " ")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Up to `n` distinct option names worth a rules lookup. */
export function lookupNames(labels: string[], n = RULE_NAMES): string[] {
  const out: string[] = [];
  for (const l of labels) {
    const b = baseName(l);
    if (b.length > 2 && !out.some((x) => x.toLowerCase() === b.toLowerCase())) out.push(b);
    if (out.length >= n) break;
  }
  return out;
}

async function rulesFor(names: string[], limit = 2): Promise<string[]> {
  const recall = game.modules.get("noodlr")?.api?.memory?.recall;
  if (!recall || !names.length) return [];
  const found = await Promise.all(
    names.map((n) =>
      Promise.resolve(recall(n, { silos: ["system_rules"], limit }))
        .then((texts: string[]) => notesNaming(texts ?? [], [n]).slice(0, 1))
        .then((t) => t.map((x) => `${n}: ${x.slice(0, RULE_CHARS)}`))
        .catch(() => [] as string[]),
    ),
  );
  return found.flat();
}

/** A character's notable sheet entries: class and level, then its spells and equipped weapons. */
export function notables(actor: any, n = PC_NOTABLES): { who: string; names: string[] } {
  const items = [...(actor?.items ?? [])];
  const classes = items
    .filter((i: any) => i.type === "class")
    .map((i: any) => `${i.name} ${Number(i.system?.levels) || ""}`.trim());
  const spells = items
    .filter((i: any) => i.type === "spell")
    .sort((a: any, b: any) => (Number(b.system?.level) || 0) - (Number(a.system?.level) || 0))
    .map((i: any) => i.name);
  const weapons = items
    .filter((i: any) => i.type === "weapon" && i.system?.equipped)
    .map((i: any) => i.name);
  return {
    who: classes.length ? classes.join(" / ") : "",
    names: [...new Set([...spells, ...weapons])].slice(0, n),
  };
}

export interface Knowledge {
  /** Rules text for its own options. */
  own: string[];
  /** One line (plus rules text) per enemy character it has sized up. */
  foes: string[];
}

const cache = new Map<string, Promise<Knowledge>>();

/**
 * The creature's knowledge for this fight (`scope` = the combat), fetched on first use.
 * `ownLabels` are its option labels; `foes` the enemy characters' tokens it might size up.
 */
export function knowledgeFor(
  token: any,
  scope: string,
  ownLabels: string[],
  foes: any[],
  insightPcs: number,
): Promise<Knowledge> {
  const key = `${scope}|${token?.uuid}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const picked = [...foes].sort(() => Math.random() - 0.5).slice(0, Math.max(0, insightPcs));
  const work = (async (): Promise<Knowledge> => {
    const own = await rulesFor(lookupNames(ownLabels));
    const foesOut: string[] = [];
    for (const f of picked) {
      const { who, names } = notables(f.actor);
      const rules = await rulesFor(names.slice(0, PC_RULES), 1);
      foesOut.push(
        `${f.name}${who ? `, a ${who}` : ""}${names.length ? `; carries or knows ${names.join(", ")}` : ""}` +
          (rules.length ? `\n  ${rules.join("\n  ")}` : ""),
      );
    }
    return { own, foes: foesOut };
  })().catch((err) => {
    log(`no rules knowledge for ${token?.name} (${(err as Error).message})`);
    return { own: [], foes: [] };
  });
  cache.set(key, work);
  return work;
}

export function knowledgeWithin(
  token: any,
  scope: string,
  ownLabels: string[],
  foes: any[],
  insightPcs: number,
  ms = KNOWLEDGE_WAIT_MS,
): Promise<Knowledge> {
  return Promise.race([
    knowledgeFor(token, scope, ownLabels, foes, insightPcs),
    new Promise<Knowledge>((r) => setTimeout(() => r({ own: [], foes: [] }), ms)),
  ]);
}

/** Whom it has sized up already in this fight, without the rules texts; fetches nothing. */
export async function knownFoes(token: any, scope: string): Promise<string[]> {
  const hit = cache.get(`${scope}|${token?.uuid}`);
  if (!hit) return [];
  const none: Knowledge = { own: [], foes: [] };
  const k = await Promise.race([
    hit,
    new Promise<Knowledge>((r) => setTimeout(() => r(none), 500)),
  ]);
  return k.foes.map((x) => x.split("\n")[0]);
}

export function forgetKnowledge(scope: string): void {
  for (const key of cache.keys()) if (key.startsWith(`${scope}|`)) cache.delete(key);
}

/** The prompt paragraphs, or "" with nothing known. */
export function knowledgeParagraph(k: Knowledge): string {
  const parts: string[] = [];
  if (k.own.length)
    parts.push(`What the rules say about your options:\n${k.own.map((x) => `- ${x}`).join("\n")}`);
  if (k.foes.length)
    parts.push(
      `What you have worked out about some of your foes:\n${k.foes.map((x) => `- ${x}`).join("\n")}`,
    );
  return parts.join("\n\n");
}
