// Out-of-combat dealings with an NPC — Bribe, Parley, Insight, Recruit (the user's rules, 2026-12-19) —
// as plain data and arithmetic. Nothing here touches Foundry.

export type Dealing = "bribe" | "parley" | "insight" | "recruit";
export type Tier = "critical-success" | "success" | "failure" | "critical-failure";

/** dnd5e skill keys: Deception, Intimidation, Insight, Persuasion. */
export const SKILL_LABEL: Record<string, string> = {
  dec: "Deception",
  itm: "Intimidation",
  ins: "Insight",
  per: "Persuasion",
};

/** Which skills open each dealing. */
export const DEALING_SKILLS: Record<Dealing, string[]> = {
  bribe: ["per", "ins", "dec"],
  parley: ["ins", "dec", "per"],
  insight: ["ins"],
  recruit: ["per", "itm", "dec"],
};

/** The DC ability for each skill: 10 + the NPC's proficiency bonus + this ability's modifier. */
export const DC_ABILITY: Record<string, string> = {
  dec: "int",
  itm: "cha",
  per: "wis",
  ins: "cha",
};

export function dealingDc(skill: string, prof: number, mods: Record<string, number>): number {
  return 10 + (Number(prof) || 0) + (Number(mods[DC_ABILITY[skill]]) || 0);
}

/** Natural 20 and natural 1 decide before the total does. */
export function tierOf(natural: number, total: number, dc: number): Tier {
  if (natural === 20) return "critical-success";
  if (natural === 1) return "critical-failure";
  return total >= dc ? "success" : "failure";
}

const DAY = 86_400;

/** Seconds of game time before the same player may try the same dealing on the same NPC again. */
export function cooldownSeconds(tier: Tier): number {
  if (tier === "critical-success") return 0;
  if (tier === "critical-failure") return 7 * DAY;
  return DAY;
}

/** The fee is paid on a success of either kind and on a critical failure (the NPC keeps it). */
export function feePaid(tier: Tier): boolean {
  return tier !== "failure";
}

/** The NPC does what it was paid for on a success of either kind. */
export function performs(tier: Tier): boolean {
  return tier === "critical-success" || tier === "success";
}

/** A creature's daily wage in silver pieces, from its challenge rating (the user's table). */
export function wageSp(cr: number): number {
  const c = Number(cr) || 0;
  if (c <= 0) return 2;
  if (c <= 0.125) return 4;
  if (c <= 0.25) return 10;
  if (c <= 0.5) return 20;
  if (c <= 1) return 30;
  return Math.round(10 * c * c);
}

export type Purse = { pp: number; gp: number; ep: number; sp: number; cp: number };
/** Copper pieces per coin (the default conversion: 1 pp = 10 gp = 20 ep = 100 sp = 1000 cp). */
export const CP: Purse = { pp: 1000, gp: 100, ep: 50, sp: 10, cp: 1 };
const ORDER: (keyof Purse)[] = ["pp", "gp", "ep", "sp", "cp"];

export function purse(raw: Partial<Record<keyof Purse, unknown>> | undefined): Purse {
  return Object.fromEntries(
    ORDER.map((k) => [k, Math.max(0, Math.floor(Number(raw?.[k]) || 0))]),
  ) as Purse;
}

export function totalCp(p: Purse): number {
  return ORDER.reduce((s, k) => s + p[k] * CP[k], 0);
}

/** Coins for `cp` copper, fewest coins first (no electrum, which nobody makes change in). */
export function coinsFor(cp: number): Purse {
  let left = Math.max(0, Math.round(cp));
  const out: Purse = { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 };
  for (const k of ["pp", "gp", "sp", "cp"] as (keyof Purse)[]) {
    out[k] = Math.floor(left / CP[k]);
    left -= out[k] * CP[k];
  }
  return out;
}

/**
 * Pay `costCp` out of `p`: the purse after paying, with change made. Null when it cannot afford it.
 * The payer keeps its own coins where it can: the smallest coins go first, then larger ones are
 * broken.
 */
export function pay(p: Purse, costCp: number): Purse | null {
  const have = totalCp(p);
  if (costCp > have) return null;
  const left = { ...p };
  let owed = costCp;
  for (const k of [...ORDER].reverse()) {
    const use = Math.min(left[k], Math.floor(owed / CP[k]));
    left[k] -= use;
    owed -= use * CP[k];
  }
  if (owed > 0) {
    // Break the smallest coin larger than what is still owed and take the change back.
    for (const k of [...ORDER].reverse()) {
      if (left[k] > 0 && CP[k] > owed) {
        left[k] -= 1;
        const change = coinsFor(CP[k] - owed);
        for (const c of ORDER) left[c] += change[c];
        owed = 0;
        break;
      }
    }
  }
  return owed > 0 ? null : left;
}

export function add(a: Purse, b: Purse): Purse {
  return Object.fromEntries(ORDER.map((k) => [k, a[k] + b[k]])) as Purse;
}

/** "3 gp 5 sp". */
export function coinText(cp: number): string {
  const c = coinsFor(cp);
  const parts = (["pp", "gp", "sp", "cp"] as (keyof Purse)[])
    .filter((k) => c[k])
    .map((k) => `${c[k]} ${k}`);
  return parts.join(" ") || "nothing";
}

/** At most `n` words. */
export function capWords(text: string, n = 50): string {
  return String(text ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, n)
    .join(" ");
}
