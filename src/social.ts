// Intimidate, Persuade and Deceive in combat (the user's design, 2026-12-18): player verbs, taken on
// the player's own turn, open only to a character proficient in the skill. The character makes a real
// skill roll with the ability the player chooses; the margin over the creature's passive Insight, its
// tier and its morale pick the outcome:
//   Intimidate — Fear (it flees, Neutral) on a success; Rage (it goes for the intimidator) on a
//                failure by 5 or more.
//   Persuade / Deceive — Join (Friendly: it fights for the party) on a big success, Flee (Neutral)
//                on a success.
// This is the one place this module reads a die: a house contest no automation module runs, chosen
// by the user as data here. Every outcome is a noodlr verb, so it is ledgered with its undo.

import { MODULE_ID } from "./constants";
import { injured, neverYields } from "./morale";
import { natureOf } from "./snapshot";

export type SocialKind = "intimidate" | "persuade" | "deceive";
export type SocialResult = "fear" | "rage" | "flee" | "join" | "none" | "immune";

export const SOCIAL: Record<SocialKind, { skill: string; abilities: string[]; label: string }> = {
  intimidate: { skill: "itm", abilities: ["str", "cha"], label: "Intimidation" },
  persuade: { skill: "per", abilities: ["int", "cha"], label: "Persuasion" },
  deceive: { skill: "dec", abilities: ["wis", "cha"], label: "Deception" },
};

/** A margin of this much over its passive Insight wins a creature over (less when it is badly hurt). */
export const JOIN_MARGIN = 10;
export const JOIN_MARGIN_HURT = 5;
/** Failing an intimidation by this much enrages the creature. */
export const RAGE_MARGIN = -5;

export interface Target {
  neverYields: boolean;
  /** Tier from Intelligence (tiers.ts). */
  tier: number;
  injured: boolean;
  hasLanguage: boolean;
}

/** The outcome of one contest: `margin` = roll total − the creature's passive Insight. */
export function socialOutcome(kind: SocialKind, margin: number, t: Target): SocialResult {
  if (t.neverYields) return "immune";
  if (kind === "intimidate") {
    if (margin >= 0) return "fear";
    return margin <= RAGE_MARGIN ? "rage" : "none";
  }
  // Talking someone round needs a mind that follows talk and a language to hear it in.
  if (t.tier < 3 || !t.hasLanguage) return "immune";
  if (margin >= (t.injured ? JOIN_MARGIN_HURT : JOIN_MARGIN)) return "join";
  return margin >= 0 ? "flee" : "none";
}

const WORDS: Record<SocialResult, (who: string, it: string) => string> = {
  fear: (who, it) => `${who}'s threat lands: ${it} breaks and turns to flee.`,
  rage: (who, it) => `${who}'s threat only enrages ${it}, who now wants ${who} above all.`,
  flee: (who, it) => `${who}'s words land: ${it} lowers its weapon and backs away from the fight.`,
  join: (who, it) => `${who} wins ${it} over: it turns on its former allies.`,
  none: (who, it) => `${it} is unmoved by ${who}.`,
  immune: (_who, it) => `${it} is beyond such words.`,
};

const used = new Set<string>();

function hasLanguage(actor: any): boolean {
  const l = actor?.system?.traits?.languages;
  return Boolean((l?.value?.size ?? l?.value?.length ?? 0) > 0 || String(l?.custom ?? "").trim());
}

function currentTurn(scene: any): { combat: any; token: any } | null {
  const combat = game.combats?.find((c: any) => c.started && c.scene?.id === scene?.id);
  const token = combat?.combatant?.token;
  return combat && token ? { combat, token } : null;
}

function refuse(message: string): never {
  const err = new Error(message) as Error & { playerMessage: string };
  err.playerMessage = message;
  throw err;
}

function socialVerb(kind: SocialKind): any {
  const s = SOCIAL[kind];
  const label = s.label;
  return {
    name: kind,
    audience: "player",
    summary: `On your turn in combat, try ${label} (${s.abilities.join(" or ").toUpperCase()}) on an enemy you can see: ${
      kind === "intimidate"
        ? "frighten it into fleeing (a bad failure enrages it)"
        : "talk it out of the fight, or even onto your side"
    }. Only if your character is proficient in ${label}.`,
    params: [
      {
        name: "target",
        type: "string",
        required: true,
        description: "the enemy, by the name you see",
      },
      {
        name: "ability",
        type: "string",
        description: `${s.abilities.join(" or ")} (default cha)`,
        maxLength: 3,
      },
    ],
    available: (ctx: any) => {
      const turn = currentTurn(ctx.scene);
      return Boolean(turn?.token?.actor?.testUserPermission?.(ctx.user, "OWNER"));
    },
    precondition: (args: Record<string, unknown>, ctx: any): string | null => {
      const turn = currentTurn(ctx.scene);
      if (!turn) return "Only during a fight.";
      if (!turn.token.actor?.testUserPermission?.(ctx.user, "OWNER"))
        return "Only on your own turn.";
      const prof = Number(turn.token.actor.system?.skills?.[s.skill]?.proficient) || 0;
      if (prof < 1) return `${turn.token.name} is not trained in ${label}.`;
      const ability = String(args.ability ?? "cha").toLowerCase();
      if (!s.abilities.includes(ability))
        return `${label} here uses ${s.abilities.join(" or ").toUpperCase()}.`;
      if (used.has(`${turn.combat.id}:${turn.combat.round}:${turn.combat.combatant.id}`))
        return "You have already tried that this turn.";
      return null;
    },
    async execute(args: Record<string, unknown>, ctx: any) {
      const { combat, token } = currentTurn(ctx.scene)!;
      const api = game.modules.get("noodlr")?.api;
      const want = String(args.target ?? "")
        .trim()
        .toLowerCase();
      const enemies = combat.combatants
        .map((c: any) => c.token)
        .filter(
          (t: any) =>
            t &&
            !t.hidden &&
            !t.actor?.hasPlayerOwner &&
            t.disposition === -1 &&
            (Number(t.actor?.system?.attributes?.hp?.value) || 0) > 0 &&
            api?.perception?.detects?.(token, t),
        );
      const named = enemies.filter((t: any) => t.name.toLowerCase() === want);
      const loose = named.length
        ? named
        : enemies.filter((t: any) => t.name.toLowerCase().includes(want));
      if (!loose.length) refuse(`${token.name} sees no enemy called "${args.target}".`);
      if (loose.length > 1) refuse(`Which one? ${loose.map((t: any) => t.name).join(", ")}.`);
      const target = loose[0];
      used.add(`${combat.id}:${combat.round}:${combat.combatant.id}`);

      const ability = String(args.ability ?? "cha").toLowerCase();
      const rolls = await token.actor.rollSkill({ skill: s.skill, ability }, { configure: false });
      const total = Number((Array.isArray(rolls) ? rolls[0] : rolls)?.total);
      if (!Number.isFinite(total)) refuse("The roll did not happen.");
      const dc = Number(target.actor.system?.skills?.ins?.passive) || 10;
      const nature = natureOf(target.actor);
      const result = socialOutcome(kind, total - dc, {
        neverYields: neverYields(nature),
        tier: nature.tier,
        injured: injured(nature.hp),
        hasLanguage: hasLanguage(target.actor),
      });

      const undo: Record<string, unknown>[] = [];
      const setDisposition = async (d: number) => {
        if (target.disposition === d) return;
        undo.push({ op: "update", uuid: target.uuid, data: { disposition: target.disposition } });
        await target.update({ disposition: d });
      };
      const setFlag = async (key: string, value: unknown) => {
        const before = target.getFlag(MODULE_ID, key);
        undo.push({
          op: "update",
          uuid: target.uuid,
          data:
            before === undefined
              ? { [`flags.${MODULE_ID}.-=${key}`]: null }
              : { [`flags.${MODULE_ID}.${key}`]: before },
        });
        await target.setFlag(MODULE_ID, key, value);
      };
      if (result === "fear" || result === "flee") {
        await setDisposition(0);
        await setFlag("fleeing", true);
      } else if (result === "join") {
        await setDisposition(1);
        await setFlag("joined", token.id);
      } else if (result === "rage") {
        await setFlag("enragedBy", token.id);
      }
      const text = WORDS[result](token.name, target.name);
      return {
        summary: `${label} (${ability.toUpperCase()}) by ${token.name} on ${target.name}: ${total} vs passive Insight ${dc} → ${result}. ${text}`,
        playerSummary: text,
        undo,
      };
    },
  };
}

/** Register Intimidate, Persuade and Deceive as player verbs (noodlr 0.18.1+). */
export function registerSocial(api: any): void {
  for (const k of Object.keys(SOCIAL) as SocialKind[]) api?.verbs?.register?.(socialVerb(k));
}
