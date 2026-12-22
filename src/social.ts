// In-combat skill actions (the user's revised rules, 2026-12-19): player verbs, taken on the player's
// own turn, open only to a character proficient in the skill. The character rolls the skill; the DC is
// 10 + the target's proficiency bonus + one of its ability modifiers; a total of at least the DC wins.
//
//   action      skill            DC ability  success                          failure
//   intimidate  Intimidation     CHA         Frightened until its next turn   Hostile + Rage (1 min)
//   persuade    Persuasion       WIS         can't target the PC (next turn)  insists on the PC (1 min)
//   deceive     Deception        INT         Paralyzed until its next turn    Hostile + Rage (1 min)
//   perform     Performance      CHA         Charmed until its next turn      insists on the PC (1 min)
//   ambush      Stealth          WIS         Restrained until its next turn   insists on the PC (1 min)
//   distract    Sleight of Hand  INT         can't target the PC (next turn)  Hostile + Rage (1 min)
//
// A condition the creature is immune to does nothing. This is a place this module reads a die: a house
// contest no automation module runs, chosen by the user as data here. Every outcome is a noodlr verb,
// so it is ledgered with its undo.

import {
  applyRage,
  cannotTarget,
  conditionUntilNextTurnEnd,
  insistOn,
  setTokenFlag,
  turnHostile,
} from "./effects";
import { wallBetween } from "./reach";

export type SocialKind = "intimidate" | "persuade" | "deceive" | "perform" | "ambush" | "distract";
export type Effect =
  | { kind: "condition"; status: string }
  | { kind: "noTarget" }
  | { kind: "insist" }
  | { kind: "rage" };

export interface SocialRule {
  skill: string;
  label: string;
  dcAbility: string;
  success: Effect;
  failure: Effect;
}

export const SOCIAL: Record<SocialKind, SocialRule> = {
  intimidate: {
    skill: "itm",
    label: "Intimidation",
    dcAbility: "cha",
    success: { kind: "condition", status: "frightened" },
    failure: { kind: "rage" },
  },
  persuade: {
    skill: "per",
    label: "Persuasion",
    dcAbility: "wis",
    success: { kind: "noTarget" },
    failure: { kind: "insist" },
  },
  deceive: {
    skill: "dec",
    label: "Deception",
    dcAbility: "int",
    success: { kind: "condition", status: "paralyzed" },
    failure: { kind: "rage" },
  },
  perform: {
    skill: "prf",
    label: "Performance",
    dcAbility: "cha",
    success: { kind: "condition", status: "charmed" },
    failure: { kind: "insist" },
  },
  ambush: {
    skill: "ste",
    label: "Stealth",
    dcAbility: "wis",
    success: { kind: "condition", status: "restrained" },
    failure: { kind: "insist" },
  },
  distract: {
    skill: "slt",
    label: "Sleight of Hand",
    dcAbility: "int",
    success: { kind: "noTarget" },
    failure: { kind: "rage" },
  },
};

/** 10 + proficiency bonus + the ability's modifier. */
export function socialDc(prof: number, abilityMod: number): number {
  return 10 + (Number(prof) || 0) + (Number(abilityMod) || 0);
}

/** What one contest does: the rule's success effect at or above the DC, its failure effect below. */
export function socialEffect(kind: SocialKind, total: number, dc: number): Effect {
  return total >= dc ? SOCIAL[kind].success : SOCIAL[kind].failure;
}

const PRESENT: Record<string, string> = {
  frightened: "frightened",
  paralyzed: "paralyzed with confusion",
  charmed: "charmed",
  restrained: "caught and restrained",
};

const used = new Set<string>();
const actionKey = (combat: any) => `${combat.id}:${combat.round}:${combat.combatant?.id}`;

/** The current combatant already spent its action on a skill action or Help this turn. */
export function actionTaken(combat: any): boolean {
  return used.has(actionKey(combat));
}

export function markAction(combat: any): void {
  used.add(actionKey(combat));
}

function currentTurn(scene: any): { combat: any; token: any } | null {
  const combat = game.combats?.find((c: any) => c.started && c.scene?.id === scene?.id);
  const token = combat?.combatant?.token;
  return combat && token ? { combat, token } : null;
}

/**
 * The name a player may read for `t`: its own when its nameplate shows to everyone (hover or always),
 * else "the creature" — an outcome line must not reveal a name the player cannot see.
 */
export function shownName(t: any): string {
  const modes = (globalThis as any).CONST?.TOKEN_DISPLAY_MODES ?? {};
  const known = [modes.HOVER, modes.ALWAYS].includes(t?.displayName) || t?.actor?.hasPlayerOwner;
  return known ? String(t.name) : "the creature";
}

/** A chat speaker for `token` that names it only as the players see it. */
export function speakerFor(token: any): Record<string, unknown> {
  const speaker = ChatMessage.getSpeaker({ token });
  const seen = shownName(token);
  return seen === "the creature" ? { ...speaker, alias: "Unknown creature" } : speaker;
}

export function refuse(message: string): never {
  const err = new Error(message) as Error & { playerMessage: string };
  err.playerMessage = message;
  throw err;
}

/** The combatant `want` names, among those `token` perceives (fails closed on a tie). */
export function combatantNamed(
  combat: any,
  token: any,
  want: string,
  keep: (t: any) => boolean,
): any {
  const api = game.modules.get("noodlr")?.api;
  const w = want.trim().toLowerCase();
  // Perceived (sight, or another sense such as hearing through a wall) is not enough to act on a
  // creature: nothing may stand between them — no wall, window, closed door (user, 2026-12-22).
  const pool = combat.combatants
    .map((c: any) => c.token)
    .filter(
      (t: any) =>
        t &&
        t !== token &&
        !t.hidden &&
        keep(t) &&
        api?.perception?.detects?.(token, t) &&
        !wallBetween(token, t),
    );
  // Polly may name a creature by the ref her briefing gave it (its token id), for one whose name
  // the player cannot see; it still has to be one this character perceives.
  const byRef = /^[A-Za-z0-9]{16}$/.test(want.trim())
    ? pool.filter((t: any) => t.id === want.trim())
    : [];
  const exact = byRef.length ? byRef : pool.filter((t: any) => t.name.toLowerCase() === w);
  const found = exact.length ? exact : pool.filter((t: any) => t.name.toLowerCase().includes(w));
  if (!found.length) refuse(`${token.name} sees no one called "${want}" here.`);
  if (found.length > 1) refuse(`Which one? ${found.map((t: any) => shownName(t)).join(", ")}.`);
  return found[0];
}

const livingEnemy = (t: any) =>
  !t.actor?.hasPlayerOwner && (Number(t.actor?.system?.attributes?.hp?.value) || 0) > 0;

function socialVerb(kind: SocialKind): any {
  const s = SOCIAL[kind];
  const effectWords = (e: Effect) =>
    e.kind === "condition"
      ? `${e.status} until the end of its next turn`
      : e.kind === "noTarget"
        ? "it cannot target you until the end of its next turn"
        : e.kind === "insist"
          ? "it insists on targeting you for a minute"
          : "it turns hostile and rages for a minute";
  return {
    name: kind,
    audience: "player",
    summary: `On your turn in combat, if trained in ${s.label}: roll it against an enemy you can see. Success: ${effectWords(s.success)}. Failure: ${effectWords(s.failure)}.`,
    params: [
      {
        name: "target",
        type: "string",
        required: true,
        description: "the enemy, by the name you see",
      },
    ],
    available: (ctx: any) => {
      const turn = currentTurn(ctx.scene);
      return Boolean(turn?.token?.actor?.testUserPermission?.(ctx.user, "OWNER"));
    },
    precondition: (_args: Record<string, unknown>, ctx: any): string | null => {
      const turn = currentTurn(ctx.scene);
      if (!turn) return "Only during a fight.";
      if (!turn.token.actor?.testUserPermission?.(ctx.user, "OWNER"))
        return "Only on your own turn.";
      if ((Number(turn.token.actor.system?.skills?.[s.skill]?.proficient) || 0) < 1)
        return `${turn.token.name} is not trained in ${s.label}.`;
      if (actionTaken(turn.combat)) return "You have already used your action this turn.";
      return null;
    },
    async execute(args: Record<string, unknown>, ctx: any) {
      const { combat, token } = currentTurn(ctx.scene)!;
      const target = combatantNamed(combat, token, String(args.target ?? ""), livingEnemy);
      markAction(combat);
      const rolls = await token.actor.rollSkill({ skill: s.skill }, { configure: false });
      const total = Number((Array.isArray(rolls) ? rolls[0] : rolls)?.total);
      if (!Number.isFinite(total)) refuse("The roll did not happen.");
      const sys = target.actor.system ?? {};
      const dc = socialDc(sys.attributes?.prof, sys.abilities?.[s.dcAbility]?.mod);
      const effect = socialEffect(kind, total, dc);
      const undo: Record<string, unknown>[] = [];
      let text: string;
      if (effect.kind === "condition") {
        const took = await conditionUntilNextTurnEnd(target, effect.status, undo);
        // Charmed: it cannot attack its charmer; frightened: it will not close on the source.
        if (took && effect.status === "charmed") await cannotTarget(target, token.id, undo);
        if (took && effect.status === "frightened")
          await setTokenFlag(target, "afraidOf", token.id, undo);
        text = took
          ? `§ is ${PRESENT[effect.status] ?? effect.status} until the end of its next turn.`
          : `§ shrugs it off: it cannot be ${effect.status}.`;
      } else if (effect.kind === "noTarget") {
        await cannotTarget(target, token.id, undo);
        text = `§ will not go after ${token.name} on its next turn.`;
      } else if (effect.kind === "insist") {
        await insistOn(target, token.id, combat, undo);
        text = `§ fixes on ${token.name} and means to go after them for a minute.`;
      } else {
        await turnHostile(target, undo);
        await applyRage(target, combat, undo);
        text = `§ flies into a rage.`;
      }
      // The GM's record names the creature; the player reads only the name they can see.
      const seen = shownName(target);
      const forPlayer = text.replaceAll("§", seen).replace(/^the creature/, "The creature");
      return {
        summary: `${s.label} by ${token.name} on ${target.name}: ${total} vs DC ${dc} (10 + prof + ${s.dcAbility.toUpperCase()}) → ${total >= dc ? "success" : "failure"}. ${text.replaceAll("§", target.name)}`,
        playerSummary: forPlayer,
        undo,
      };
    },
  };
}

/** Register the six in-combat skill actions and Help as player verbs (noodlr 0.18.1+). */
export function registerSocial(api: any, extra: any[] = []): void {
  for (const k of Object.keys(SOCIAL) as SocialKind[]) api?.verbs?.register?.(socialVerb(k));
  for (const v of extra) api?.verbs?.register?.(v);
}
