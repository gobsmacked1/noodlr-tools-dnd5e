// The roadmap's seven tactical roles, read from a few facts on the sheet. A role only tells the model
// how this creature tends to fight; it never makes an option legal or illegal.

export interface RoleFacts {
  hpMax: number;
  ac: number;
  speedFt: number;
  /** Proficient in Stealth, or has a bonus action that hides it. */
  stealthy: boolean;
  /** Has a bonus action that disengages or dashes (a skirmisher's tool). */
  slippery: boolean;
  activities: {
    kind: string;
    rangeFt: number | null;
    aims: "enemy" | "ally" | "any";
    imposes: boolean;
  }[];
}

export type Role = "Artillery" | "Brute" | "Soldier" | "Skirmisher" | "Lurker" | "Controller";

export const ROLE_TACTICS: Record<Role, string> = {
  Artillery: "Keep your distance and attack from range; move away from anyone who closes in.",
  Brute: "Close in and hit hard; go for whoever is nearest or most hurt.",
  Soldier:
    "Hold your ground, stay between your enemies and your allies, and pin down whoever comes close.",
  Skirmisher: "Strike and move: hit someone exposed, then get out of reach.",
  Lurker: "Stay unseen when you can, and strike the vulnerable when the moment is right.",
  Controller: "Hinder and disable enemies (conditions, areas), especially their strongest.",
};

export const LEADER_TACTICS = "You also lead: help, heal or bolster your allies when it matters.";

export function classify(f: RoleFacts): { role: Role; leader: boolean } {
  const harmful = f.activities.filter((a) => a.aims !== "ally");
  const ranged = harmful.filter((a) => (a.rangeFt ?? 0) >= 30);
  const melee = harmful.filter((a) => a.rangeFt !== null && a.rangeFt <= 15);
  const leader = f.activities.some((a) => a.aims === "ally");
  let role: Role;
  if (
    harmful.filter((a) => a.imposes).length >= 2 ||
    (harmful.some((a) => a.imposes) && !melee.length)
  )
    role = "Controller";
  else if (ranged.length && (!melee.length || ranged.length > melee.length)) role = "Artillery";
  else if (f.stealthy && f.hpMax < 40) role = "Lurker";
  else if (f.slippery || f.speedFt >= 40) role = "Skirmisher";
  else if (f.ac >= 16) role = "Soldier";
  else role = "Brute";
  return { role, leader };
}
