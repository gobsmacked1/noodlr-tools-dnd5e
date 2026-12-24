// An NPC's options on its turn, as plain data, and the check of a model's choice against them.
// Nothing here touches Foundry: snapshot.ts reads the sheet and the scene into these shapes.
//
// The menu says what the creature *can* do — activities with uses left, targets it could reach
// this turn. Whether an attack hits, what a save does, what a condition means: Midi QoL and dnd5e
// decide, never this module.

export type Timing = "action" | "bonus" | "other";

export interface ActivitySnap {
  /** Short key the model uses ("a1"). */
  key: string;
  uuid: string;
  label: string;
  timing: Timing;
  /** Feet; null when the activity has no reach to speak of (self, touch-less utilities). */
  rangeFt: number | null;
  /** A melee attack or touch: it needs a clear walk up to the target. */
  /** dnd5e attack mode to use, when not the weapon's own default ("thrown"). */
  mode?: string;
  melee?: boolean;
  /** Needs a creature to target (attacks, single-target spells and heals). */
  targeted: boolean;
  /** How many creatures one use may target (an area or self has 0). */
  maxTargets: number;
  /** Whom it is meant for: enemies, allies (heals, buffs) or either. */
  aims: "enemy" | "ally" | "any";
  /** A short description from the sheet, so the model can judge what it does. */
  note: string;
  /** False for a weapon the creature is not proficient with (dnd5e's proficiency multiplier 0). */
  proficient?: boolean;
  /** Used up when used (a potion, a scroll). */
  consumable?: boolean;
}

export interface CreatureSnap {
  name: string;
  uuid: string;
  side: "enemy" | "ally";
  distanceFt: number;
  /** A straight walk to it is clear of walls (false: seen through a window or invisible wall). */
  walkable?: boolean;
  /**
   * Per option key: feet to walk (around walls and enemies) to be able to use it on this creature,
   * 0 from where it stands, null when there is no way. Absent for an option not measured.
   */
  walkFt?: Record<string, number | null>;
  /** Midi QoL rates it as behind total cover from here for every option: nothing can target it. */
  totalCover?: boolean;
  /** Option keys Midi QoL would refuse on it for total cover (cover depends on the weapon or spell). */
  blocked?: string[];
  /** "unhurt", "hurt", "badly hurt", "down": what a creature can tell by looking. */
  state: string;
  conditions: string[];
  /** Its size ("Small", "Medium"…), when this creature's mind notices sizes. */
  size?: string;
  /** It casts spells, when this creature's mind notices that. */
  caster?: boolean;
  /** It may not be targeted this turn, and why (persuaded, distracted, charmed, or fixed on another). */
  untargetable?: string;
  /** This creature insists on fighting it. */
  insisted?: boolean;
  /** This creature is frightened of it: it will not move closer. */
  feared?: boolean;
}

export interface NpcSnap {
  name: string;
  speedFt: number;
  role: string;
  state: string;
  conditions: string[];
  activities: ActivitySnap[];
  /** Multiattack text when the sheet has one: lets one action make several attacks. */
  multiattack: string | null;
  /** Weapons on the sheet it cannot use now (a bow behind a shield, no arrows): said, or it tries. */
  unusable?: string[];
  creatures: CreatureSnap[];
  /** Ways out of the fight it is offered this turn (morale.ts). */
  morale?: { flee: boolean; surrender: boolean; mercy: boolean };
  /** It may take the Help action (tier 3+, an ally in sight): on an enemy within 5 ft. */
  canHelp?: boolean;
}

/** Standard actions every creature has, carried out without an activity on the sheet. */
export const STANDARD = ["dash", "dodge", "hide"] as const;
export type Standard = (typeof STANDARD)[number];

/** Ways out of the fight, offered only when morale.ts allows them. */
export const YIELDS = ["flee", "surrender", "mercy"] as const;
export type Yield = (typeof YIELDS)[number];

export interface Use {
  /** An activity key, "multiattack", a standard action, or "none". */
  use: string;
  targets?: string[];
  /** Multiattack only: the attacks it makes, in order. */
  attacks?: { use: string; targets: string[] }[];
}

export interface Choice {
  move: { toward?: string; awayFrom?: string; when: "before" | "after" } | null;
  action: Use;
  bonus: Use | null;
  say: string;
  reason: string;
}

/** The most attacks a Multiattack choice may list; the model reads the count from the sheet text. */
export const MAX_MULTIATTACK = 4;

/** Within reach this turn: already in range, or in range after a move of up to `speedFt`. */
export function reachable(a: ActivitySnap, c: CreatureSnap, speedFt: number): boolean {
  if (a.rangeFt === null || c.untargetable) return false;
  const walk = c.walkFt?.[a.key];
  // Cover is rated from where it stands now; a melee attack is made after walking around the wall.
  if (a.melee && walk !== undefined) return walk !== null && walk <= speedFt;
  if (c.totalCover || c.blocked?.includes(a.key)) return false;
  if (walk !== undefined) return walk !== null && walk <= speedFt;
  if (a.melee && c.walkable === false) return false;
  return c.distanceFt <= a.rangeFt + speedFt;
}

function fits(a: ActivitySnap, c: CreatureSnap): boolean {
  return a.aims === "any" || a.aims === c.side;
}

/** Validate a parsed model reply against the menu. Throws an Error the model can be told. */
export function validateChoice(raw: any, npc: NpcSnap): Choice {
  const str = (v: unknown, cap: number) =>
    String(v ?? "")
      .trim()
      .slice(0, cap);
  const named = (n: unknown) => {
    const want = str(n, 80).toLowerCase();
    const c = npc.creatures.find((x) => x.name.toLowerCase() === want);
    if (!c) throw new Error(`"${n}" is not a creature you can see`);
    return c;
  };
  const byKey = new Map(npc.activities.map((a) => [a.key, a]));
  const budget = npc.speedFt * (String(raw?.action?.use ?? "").toLowerCase() === "dash" ? 2 : 1);

  const checkUse = (u: any, timing: Timing): Use => {
    const use = str(u?.use, 40).toLowerCase();
    if (!use || use === "none") return { use: "none" };
    if (timing === "action" && (STANDARD as readonly string[]).includes(use)) return { use };
    if (timing === "action" && use === "help") {
      if (!npc.canHelp) throw new Error("you cannot help anyone now");
      const t = named((Array.isArray(u.targets) ? u.targets : [u.targets])[0]);
      if (t.side !== "enemy" || t.distanceFt > 5 || t.untargetable)
        throw new Error("help needs an enemy within 5 feet");
      return { use, targets: [t.name] };
    }
    if (timing === "action" && (YIELDS as readonly string[]).includes(use)) {
      if (!npc.morale?.[use as Yield]) throw new Error(`"${use}" is not open to you now`);
      return { use };
    }
    if (timing === "action" && use === "multiattack") {
      if (!npc.multiattack) throw new Error("you have no Multiattack");
      const list = Array.isArray(u.attacks) ? u.attacks : [];
      if (!list.length) throw new Error("multiattack needs its attacks listed");
      if (list.length > MAX_MULTIATTACK) throw new Error(`at most ${MAX_MULTIATTACK} attacks`);
      return {
        use,
        attacks: list.map((x: any) => checkUse(x, "action")) as {
          use: string;
          targets: string[];
        }[],
      };
    }
    const a = byKey.get(use);
    if (!a) throw new Error(`"${u?.use}" is not one of your options`);
    if (a.timing !== timing)
      throw new Error(`${a.label} is not a${timing === "bonus" ? " bonus" : "n"} action`);
    if (!a.targeted) return { use };
    const targets: string[] = (Array.isArray(u.targets) ? u.targets : [u.targets])
      .filter(Boolean)
      .map((t: unknown) => {
        const c = named(t);
        if (!fits(a, c)) throw new Error(`${a.label} is not meant for ${c.name}`);
        if (!reachable(a, c, budget))
          throw new Error(`${c.name} is out of reach for ${a.label} this turn`);
        return c.name;
      });
    if (!targets.length) throw new Error(`${a.label} needs a target`);
    if (a.maxTargets > 0 && targets.length > a.maxTargets)
      throw new Error(`${a.label} takes at most ${a.maxTargets} target(s)`);
    return { use, targets };
  };

  const action = checkUse(raw?.action, "action");
  const bonus = raw?.bonus ? checkUse(raw.bonus, "bonus") : null;
  let move: Choice["move"] = null;
  const m = raw?.move;
  if (m && (m.toward || m.away_from || m.awayFrom)) {
    const when = m.when === "after" ? "after" : "before";
    if (m.toward && named(m.toward).feared)
      throw new Error(`you are too frightened of ${named(m.toward).name} to move closer`);
    move = m.toward
      ? { toward: named(m.toward).name, when }
      : { awayFrom: named(m.away_from ?? m.awayFrom).name, when };
  }
  return {
    move,
    action,
    bonus: bonus?.use === "none" ? null : bonus,
    say: str(raw?.say, 160),
    reason: str(raw?.reason, 300),
  };
}

/**
 * The turn a careful default would take when the model cannot answer in time: the first attack
 * that reaches the nearest enemy (moving up first), else close in on it, else dodge.
 */
export function fallbackChoice(npc: NpcSnap): Choice {
  const enemies = npc.creatures
    .filter((c) => c.side === "enemy" && c.state !== "down")
    .sort((a, b) => a.distanceFt - b.distanceFt);
  const strikes = (c: CreatureSnap) =>
    npc.activities.some(
      (a) =>
        a.timing === "action" && a.targeted && a.aims !== "ally" && reachable(a, c, npc.speedFt),
    );
  const nearest =
    enemies.find((c) => c.insisted && (strikes(c) || !c.totalCover)) ??
    enemies.find(strikes) ??
    enemies.find((c) => !c.totalCover && !c.untargetable) ??
    enemies[0];
  const none: Choice = {
    move: null,
    action: { use: "dodge" },
    bonus: null,
    say: "",
    reason: "fallback",
  };
  if (!nearest) return none;
  const attacks = npc.activities.filter(
    (a) =>
      a.timing === "action" &&
      a.targeted &&
      a.aims !== "ally" &&
      reachable(a, nearest, npc.speedFt),
  );
  const attack = attacks.find((a) => a.proficient !== false) ?? attacks[0];
  if (attack) {
    const walk = nearest.walkFt?.[attack.key];
    const needsMove =
      walk !== undefined
        ? (walk ?? 0) > 0
        : attack.rangeFt !== null && nearest.distanceFt > attack.rangeFt;
    return {
      ...none,
      move: needsMove ? { toward: nearest.name, when: "before" } : null,
      action: { use: attack.key, targets: [nearest.name] },
    };
  }
  return { ...none, move: { toward: nearest.name, when: "before" }, action: { use: "dash" } };
}

/** The menu as the model reads it. */
export function describeMenu(npc: NpcSnap): string {
  const lines: string[] = [];
  lines.push(
    `You are ${npc.name} (${npc.role}). You are ${npc.state}${npc.conditions.length ? `; conditions: ${npc.conditions.join(", ")}` : ""}. Speed ${npc.speedFt} ft.`,
  );
  lines.push("", "Creatures you can see (distance now):");
  for (const c of npc.creatures) {
    const looks = [
      c.size?.toLowerCase(),
      c.caster ? "casts spells" : "",
      c.insisted ? "you insist on fighting them" : "",
      c.untargetable ? `you will not target them: ${c.untargetable}` : "",
      c.feared ? "you are frightened of them: you will not move closer" : "",
      c.blocked?.length
        ? `a wall blocks ${c.blocked
            .map((k) => {
              const a = npc.activities.find((x) => x.key === k);
              return a ? `${a.label} (${k})` : k;
            })
            .join(", ")} at them: not a target for that from here`
        : "",
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(
      `- ${c.name} — ${c.side}${looks ? ` (${looks})` : ""}, ${c.distanceFt} ft, ${c.state}${c.conditions.length ? `, ${c.conditions.join(", ")}` : ""}${c.totalCover ? " (behind total cover: cannot be targeted from here)" : c.walkable === false ? " (beyond a wall or window: no way to walk up to it)" : ""}`,
    );
  }
  if (!npc.creatures.length) lines.push("- none");
  const list = (t: Timing) =>
    npc.activities
      .filter((a) => a.timing === t)
      .map((a) => {
        const range = a.rangeFt === null ? "" : `, range ${a.rangeFt} ft`;
        const tgt = a.targeted
          ? `, targets ${a.maxTargets || "any number of"} ${a.aims === "any" ? "creature" : a.aims}(s)`
          : "";
        const prof = a.proficient === false ? " (not proficient)" : "";
        const walled = a.targeted
          ? npc.creatures
              .filter((c) => !c.totalCover && c.blocked?.includes(a.key))
              .map((c) => c.name)
          : [];
        // Who it can be used on this turn, worked out here: the model used to guess at reach.
        const measured =
          a.targeted && npc.creatures.some((c) => fits(a, c) && c.walkFt?.[a.key] !== undefined);
        if (measured) {
          const who = npc.creatures
            .filter((c) => fits(a, c) && c.state !== "down" && reachable(a, c, npc.speedFt))
            .map((c) => {
              const ft = c.walkFt?.[a.key];
              return ft ? `${c.name} (after walking ${ft} ft)` : c.name;
            });
          const can = who.length
            ? `can be used on: ${who.join(", ")}`
            : "nobody in reach this turn";
          return `- ${a.key}: ${a.label}${prof}${range}${tgt}${a.note ? ` — ${a.note}` : ""} — ${can}`;
        }
        const wall = walled.length ? ` — a wall blocks it at ${walled.join(", ")}` : "";
        return `- ${a.key}: ${a.label}${prof}${range}${tgt}${a.note ? ` — ${a.note}` : ""}${wall}`;
      });
  const actions = list("action");
  lines.push("", "Actions (one per turn):", ...actions);
  if (!npc.activities.some((a) => a.timing === "action" && a.targeted && a.aims !== "ally")) {
    lines.push("- (no attack you can make: nothing in reach to use, or no ammunition)");
  }
  if (npc.multiattack) lines.push(`- multiattack: ${npc.multiattack}`);
  if (npc.unusable?.length) lines.push(`- (not usable now: ${npc.unusable.join(", ")})`);
  lines.push(
    "- dash: move up to twice your speed this turn",
    "- dodge: take the Dodge action",
    "- hide: try to hide (a Stealth roll)",
  );
  if (npc.canHelp)
    lines.push(
      "- help: feint at an enemy within 5 ft (targets: that enemy) so your allies' next attack on it has advantage",
    );
  if (npc.morale?.flee)
    lines.push(
      "- flee: give up the fight and run for the edge of the area (you will not attack again)",
    );
  if (npc.morale?.surrender)
    lines.push(
      "- surrender: lay down your arms and yield to your foes (they take your belongings)",
    );
  if (npc.morale?.mercy)
    lines.push(
      "- mercy: your foes have stopped fighting: spare them, taking their weapons, armour and coin",
    );
  const bonus = list("bonus");
  lines.push("", "Bonus actions (at most one):", ...(bonus.length ? bonus : ["- none"]));
  return lines.join("\n");
}
