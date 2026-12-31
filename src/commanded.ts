// The Command spell on a creature this module plays. Gambit's Premades keeps the chosen word on the spell's
// effect and, as the creature's turn starts, takes the effect away and says "Goblin Hexer must now Halt";
// doing it is left to whoever plays the creature. The Hexer went on to attack twice (2026-12-31).

import { log } from "./constants";
import { walkAway, walkToStrike } from "./party/battle";
import { speedOf } from "./tiers";

export const WORDS = ["Approach", "Drop", "Flee", "Grovel", "Halt"] as const;
export type Word = (typeof WORDS)[number];

/** How long after its effect went a word still counts: the turn starts as the effect goes. */
const FRESH_MS = 15_000;

/** The word an effect holds, or null (another effect, or a word of the caster's own invention). */
export function wordOf(effect: any): Word | null {
  const said = String(effect?.flags?.["gambits-premades"]?.commandWord ?? "");
  return WORDS.find((w) => w === said) ?? null;
}

interface Given {
  word: Word;
  /** The spell's uuid: its owner is the caster. */
  origin: string;
}

const gone = new Map<string, Given & { at: number }>();

/** The word this creature is under on the turn it is starting, once. */
export function takeCommand(actor: any, now = Date.now()): Given | null {
  const uuid = String(actor?.uuid ?? "");
  const past = gone.get(uuid);
  gone.delete(uuid);
  for (const e of actor?.effects ?? []) {
    const word = wordOf(e);
    if (word) return { word, origin: String(e.origin ?? "") };
  }
  return past && now - past.at < FRESH_MS ? { word: past.word, origin: past.origin } : null;
}

function casterOf(combat: any, origin: string): any | null {
  return (
    [...(combat?.combatants ?? [])]
      .map((c: any) => c.token)
      .find((t: any) => t?.actor?.uuid && origin.startsWith(t.actor.uuid)) ?? null
  );
}

/**
 * Do as the word says (2024 rules); it is the whole turn. Drop: it lets go of what it holds and its turn
 * ends; picking that up again is free on its next turn, so its sheet is left alone.
 */
export async function obeyCommand(combat: any, token: any, { word, origin }: Given): Promise<void> {
  const caster = casterOf(combat, origin);
  const speed = speedOf(token.actor);
  let walked = 0;
  if (word === "Grovel") await token.actor.toggleStatusEffect("prone", { active: true });
  else if (word === "Approach" && caster)
    walked = await walkToStrike(token, caster, { rangeFt: 5, melee: true, speedFt: speed });
  // By the fastest means it has: it dashes.
  else if (word === "Flee" && caster) walked = await walkAway(token, caster, speed * 2);
  log(
    `${token.name}: commanded to ${word}${["Approach", "Flee"].includes(word) ? ` (${caster ? `${walked} ft` : "the caster is not in the fight"})` : ""}; that is its turn`,
  );
}

export function watchCommands(): void {
  Hooks.on("deleteActiveEffect", (effect: any) => {
    const word = wordOf(effect);
    const actor = effect?.parent;
    // Only as its own turn starts: a word lifted earlier has no hold on it.
    if (!word || !actor?.uuid) return;
    if (!game.combats?.some((c: any) => c.started && c.combatant?.actor?.uuid === actor.uuid))
      return;
    gone.set(actor.uuid, { word, origin: String(effect.origin ?? ""), at: Date.now() });
  });
}
