// How clever an NPC is, from its Intelligence score: nine tiers (the user's table, 2026-12-18). A tier
// decides what the creature is offered (items, surrender, mercy), what it is told about its foes
// (sizes, who casts spells, a look at some of their sheets) and how it is told to think. Every tier
// still chooses with the model; a lower tier is simply given less to work with.

export interface Tier {
  tier: number;
  label: string;
  /** How this creature thinks, for the prompt. */
  mind: string;
  /** May use items from its inventory (potions and the like). */
  items: boolean;
  /** Understands surrender. */
  surrender: boolean;
  /** Understands mercy (alignment permitting). */
  mercy: boolean;
  /** Notices how big each foe is. */
  sizes: boolean;
  /** Notices which foes cast spells. */
  casters: boolean;
  /** How many enemy characters' sheets it gets a look at (the rules memory included). */
  insightPcs: number;
}

/** INT 1 | 2–5 | 6–9 | 10–12 | 13–15 | 16–18 | 19–20 | 21–22 | 23+. */
export function tierFor(int: number): number {
  const n = Number.isFinite(int) ? int : 10;
  if (n <= 1) return 1;
  if (n <= 5) return 2;
  if (n <= 9) return 3;
  if (n <= 12) return 4;
  if (n <= 15) return 5;
  if (n <= 18) return 6;
  if (n <= 20) return 7;
  if (n <= 22) return 8;
  return 9;
}

const MINDS: Record<number, [string, string]> = {
  1: [
    "insect-level",
    "You have an insect's mind. Act on reflex: move, strike whatever is nearest, use a special ability or recharged feature when it is ready, call to your kind for help, and flee when badly hurt. You make no plans.",
  ],
  2: [
    "animal",
    "You have animal instincts only. As an insect would, plus: go for the smallest foe, the one that looks weakest, and keep at it.",
  ],
  3: [
    "child-like",
    "You think like a child. As an animal would, plus: back away from foes that look stronger than you, use the items you carry, help a companion, and you understand giving up when the fight is lost.",
  ],
  4: [
    "average",
    "You have ordinary human wits. As a child would, plus: use your skills (hiding, deceiving), your fighting techniques and your spells well, heal yourself when hurt (a potion, a spell), step out of reach of melee when you can do it without being struck, end your turn in cover when you can, and you understand showing mercy if your nature allows it.",
  ],
  5: [
    "veteran",
    "You think like a seasoned veteran. As an ordinary person would, plus: look after your companions — heal or bolster them, and stand between your foes and a hurt ally.",
  ],
  6: [
    "sharp",
    "You are sharper than most. As a veteran would, plus: think a few moves ahead — find the foes who do the most harm (spellcasters especially) and bring them down first.",
  ],
  7: [
    "genius",
    "You are a genius. As a sharp mind would, plus: work on your foes' minds — sow doubt, curse, charm or dominate, and make them waste their strength or turn on each other.",
  ],
  8: [
    "supra-genius",
    "You have a supra-genius, alien mind. As a genius would, plus: play the long game — draw your foes onto ground that favours you, or into a trap.",
  ],
  9: [
    "god-like",
    "Your mind borders on omniscience. As a supra-genius would, plus: every move serves a scheme far larger than this fight.",
  ],
};

export function tierInfo(tier: number): Tier {
  const t = Math.min(9, Math.max(1, Math.round(tier)));
  const [label, mind] = MINDS[t];
  return {
    tier: t,
    label,
    mind,
    items: t >= 3,
    surrender: t >= 3,
    mercy: t >= 4,
    sizes: t >= 2,
    casters: t >= 6,
    insightPcs: t >= 4 ? t - 3 : 0,
  };
}

/** Conditions that keep a creature from running anywhere. */
export const HELD = [
  "restrained",
  "grappled",
  "paralyzed",
  "stunned",
  "unconscious",
  "incapacitated",
  "petrified",
];

/** How far a creature gets in a turn, in feet: on foot or flying, whichever is faster (a Flumph crawls 5). */
export function speedOf(actor: any): number {
  const m = actor?.system?.attributes?.movement ?? {};
  // 0 is an answer: grappled or restrained, it goes nowhere (it used to get the default 30).
  if (m.walk === undefined && m.fly === undefined) return 30;
  return Math.max(Number(m.walk) || 0, Number(m.fly) || 0);
}
