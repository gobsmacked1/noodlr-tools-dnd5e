// What the GM's notes say about one creature (noodlr's gm_npc_state memory): personality, goals,
// loyalties. Never rules text. Looked up once per creature per fight (or per ambush decision) so a
// turn does not wait on memory twice.

import { log } from "./constants";

const MAX_NOTES = 3;
const NOTE_CHARS = 400;
/** A turn never waits longer than this for memory; the creature acts on its sheet alone. */
export const LORE_WAIT_MS = 3_000;

/**
 * Keep only notes that name this creature (its token's or its actor's name), so one goblin's lore
 * never becomes another's, and trim each to a short paragraph.
 */
export function notesNaming(texts: string[], names: string[]): string[] {
  const wanted = [...new Set(names.map((n) => n.trim().toLowerCase()).filter((n) => n.length > 2))];
  if (!wanted.length) return [];
  return texts
    .filter((t) => {
      const low = t.toLowerCase();
      return wanted.some((n) => low.includes(n));
    })
    .slice(0, MAX_NOTES)
    .map((t) => {
      const flat = t.replace(/\s+/g, " ").trim();
      return flat.length > NOTE_CHARS ? `${flat.slice(0, NOTE_CHARS - 1)}…` : flat;
    });
}

const cache = new Map<string, Promise<string[]>>();

/** The creature's notes, fetched once per `scope` (a combat id, or an ambush pass). */
export function loreFor(token: any, scope: string): Promise<string[]> {
  const key = `${scope}|${token?.uuid}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const recall = game.modules.get("noodlr")?.api?.memory?.recall;
  const names = [token?.name, token?.actor?.name].filter((n): n is string => Boolean(n));
  const found: Promise<string[]> = recall
    ? Promise.resolve(recall(`${names.join(" ")}: personality, goals, loyalties`, { limit: 6 }))
        .then((texts: string[]) => notesNaming(texts ?? [], names))
        .catch((err: unknown) => {
          log(`no notes for ${token?.name} (${(err as Error).message})`);
          return [];
        })
    : Promise.resolve([]);
  cache.set(key, found);
  return found;
}

/** Waits for the notes at most `ms`; an empty list when memory is slow. */
export function loreWithin(token: any, scope: string, ms = LORE_WAIT_MS): Promise<string[]> {
  return Promise.race([
    loreFor(token, scope),
    new Promise<string[]>((r) => setTimeout(() => r([]), ms)),
  ]);
}

/** Forget a finished fight's (or pass's) notes. */
export function forgetLore(scope: string): void {
  for (const key of cache.keys()) if (key.startsWith(`${scope}|`)) cache.delete(key);
}

/** The prompt paragraph, or "" when there are no notes. */
export function loreParagraph(notes: string[]): string {
  if (!notes.length) return "";
  return `What the Gamemaster's notes say about you (who you are, not rules; never reveal their secrets aloud):\n${notes.map((n) => `- ${n}`).join("\n")}`;
}
