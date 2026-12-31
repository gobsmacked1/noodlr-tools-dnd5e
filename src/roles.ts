// The seven tactical roles (the user's list, 2026-12-13), read from the sheet: Artillery, Brute, Soldier,
// Skirmisher, Lurker, Controller, and Support on top of any of them (who leads is leader.ts). Each role scores what speaks for it,
// against what is usual for the creature's challenge rating (an AC of 17 makes a CR 1/8 guard a Soldier,
// and says nothing about a CR 15 one); the highest wins. Tuned on the 504 creatures of the 2024 Monster
// Manual (scripts/role-census.mjs). What a role does in a fight is doctrine.ts.

export interface RoleFacts {
  cr: number;
  hpMax: number;
  ac: number;
  walkFt: number;
  flyFt: number;
  /** Proficient in Stealth. */
  stealthy: boolean;
  /** Can drop out of sight as part of its turn: a bonus-action Hide, turning invisible or ethereal. */
  vanishes: boolean;
  /** Gets away freely: a bonus-action Disengage, Dash or teleport, or Flyby. */
  evades: boolean;
  /** Pack Tactics: it hunts with others. */
  pack: boolean;
  /** Carries a shield. */
  shield: boolean;
  /** Average damage of a round of its best attack that works only up close, and of its best from 60 ft on. */
  meleeDamage: number;
  rangedDamage: number;
  /** Options that hinder a foe from a distance or in an area (a condition, or a save with no damage). */
  hinders: number;
  /** Options that simply hurt a foe. */
  harms: number;
  /** Options meant for allies: heals, blessings, rallying auras. */
  aids: number;
}

export type Role = "Artillery" | "Brute" | "Soldier" | "Skirmisher" | "Lurker" | "Controller";

/** Hit points and armour class usual for a challenge rating: medians of the 2024 Monster Manual. */
const USUAL: [cr: number, hp: number, ac: number][] = [
  [0, 3, 12],
  [0.125, 7, 12],
  [0.25, 13, 12],
  [0.5, 19, 12],
  [1, 26, 13],
  [2, 45, 13],
  [3, 65, 14],
  [4, 71, 15],
  [5, 93, 15],
  [6, 110, 15],
  [7, 126, 16],
  [8, 136, 16],
  [9, 152, 17],
  [10, 178, 17],
  [12, 189, 18],
  [14, 195, 18],
  [16, 243, 19],
  [20, 333, 20],
  [23, 481, 22],
  [30, 697, 25],
];

/** Damage a round usual for a challenge rating (about 5 plus 6 for each point of it). */
const usualDamage = (cr: number): number => 5 + 6 * cr;

function usual(cr: number): { hp: number; ac: number } {
  const row = [...USUAL].reverse().find(([c]) => cr >= c) ?? USUAL[0];
  return { hp: row[1], ac: row[2] };
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** How strongly each role shows on the sheet. */
export function scores(f: RoleFacts): Record<Role, number> {
  const u = usual(f.cr);
  const tough = f.hpMax / u.hp;
  const armour = f.ac - u.ac;
  const best = Math.max(f.meleeDamage, f.rangedDamage, 1);
  const shoots = f.rangedDamage / best;
  const strikes = f.meleeDamage / best;
  const hard = best / usualDamage(f.cr);
  const fast = f.walkFt >= 50 || f.flyFt >= 50;
  return {
    // Its best blow lands from afar (a giant's rock is not that: its club hits harder).
    Artillery:
      (shoots > strikes ? 1.6 + (strikes < 0.6 ? 0.6 : 0) : shoots * 0.8) + (tough < 1 ? 0.1 : 0),
    // Hinders foes from where they cannot reach it, and does so more than it simply hurts them.
    Controller: f.hinders
      ? 1.15 + Math.min(3, f.hinders - 1) * 0.4 + (f.hinders >= f.harms ? 0.7 : 0)
      : 0,
    // A big bag of hit points that hits hard and does not guard itself well.
    Brute:
      strikes * 0.6 + clamp(tough - 0.9, -0.4, 0.9) + clamp(hard - 0.8, -0.4, 0.9) - armour * 0.12,
    // Better armoured than its kind, and it fights up close.
    Soldier: strikes * 0.8 + clamp(armour * 0.4, -1, 1.2) + (f.shield ? 0.45 : 0),
    // In and out: quick, able to slip away, or hunting as a pack.
    Skirmisher:
      strikes * 0.4 +
      (f.evades ? 1.1 : 0) +
      (fast ? 0.95 : f.walkFt >= 40 ? 0.35 : 0) +
      (f.pack ? 0.6 : 0),
    // Unseen until it strikes.
    Lurker: (f.stealthy ? 0.8 : 0) + (f.vanishes ? 1.75 : 0) + (tough < 1 ? 0.15 : 0),
  };
}

/** Its role; and support, on top of any role: it has something to do for its allies. */
export function classify(f: RoleFacts): { role: Role; support: boolean } {
  const s = Object.entries(scores(f)) as [Role, number][];
  const role = s.reduce((a, b) => (b[1] > a[1] + 1e-9 ? b : a))[0];
  return { role, support: f.aids > 0 };
}

/** One line on each role, for the Gamemaster's card. */
export const ROLE_SUMMARY: Record<Role, string> = {
  Artillery: "keeps its distance and shoots",
  Brute: "charges the nearest foe and hits hard",
  Soldier: "holds the line and shields its allies",
  Skirmisher: "strikes and slips away",
  Lurker: "strikes from hiding, then vanishes",
  Controller: "hinders the strongest foes",
};
