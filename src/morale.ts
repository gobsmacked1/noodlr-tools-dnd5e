// When an NPC may give up the fight, and how (the user's rules, 2026-12-18, as data). Whether it
// wants to is the model's choice; this only decides which of flee, surrender and mercy it is offered.

import { tierInfo } from "./tiers";

/** "Sufficiently injured": at or below a quarter of its hit points. */
export const INJURED_FRACTION = 0.25;

/** Of these types, a non-good creature of tier 2 or lower fights to the end. */
export const NEVER_YIELD_TYPES = ["construct", "elemental", "fiend", "ooze", "plant", "undead"];

export interface Nature {
  tier: number;
  /** dnd5e creature type ("undead", "humanoid"…), lowercase. */
  type: string;
  /** The sheet's alignment text ("Lawful Evil", "Unaligned"…). */
  alignment: string;
  hp: { value?: number; max?: number } | undefined;
}

const has = (s: string, word: string) => new RegExp(`\\b${word}\\b`, "i").test(s);

export function neverYields(n: Nature): boolean {
  return !has(n.alignment, "good") && n.tier <= 2 && NEVER_YIELD_TYPES.includes(n.type);
}

export function injured(hp: Nature["hp"]): boolean {
  const max = Number(hp?.max) || 0;
  const value = Number(hp?.value) || 0;
  return max > 0 && value > 0 && value <= max * INJURED_FRACTION;
}

/** Lawful of any kind, or anything not evil (unaligned included). */
export function mayShowMercy(alignment: string): boolean {
  return has(alignment, "lawful") || !has(alignment, "evil");
}

export interface MoraleOptions {
  flee: boolean;
  surrender: boolean;
  mercy: boolean;
}

/**
 * What the creature may choose besides fighting. `partyStoodDown`: no player character has attacked
 * for at least one full round (the only time mercy is offered).
 */
export function moraleOptions(n: Nature, partyStoodDown: boolean): MoraleOptions {
  const t = tierInfo(n.tier);
  if (neverYields(n)) return { flee: false, surrender: false, mercy: false };
  const hurt = injured(n.hp);
  return {
    flee: hurt,
    surrender: hurt && t.surrender,
    mercy: partyStoodDown && t.mercy && mayShowMercy(n.alignment),
  };
}
