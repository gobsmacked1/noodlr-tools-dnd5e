// The Help action, as the 2024 rules have it (user, 2026-12-19): one use does one of three things.
//   attack    — an enemy within 5 ft of the helper: the next attack roll against it has advantage,
//               until the start of the helper's next turn;
//   check     — an ally: advantage on its next check with a skill the helper is proficient in,
//               until the start of the helper's next turn;
//   first_aid — a creature at 0 hit points within 5 ft: a DC 10 Wisdom (Medicine) check; on a success
//               it is stabilized.
// For players it is a player verb (Polly), ledgered; NPCs use the attack form from their menu.

import { helpAgainst, helpCheck, stabilize } from "./effects";
import { stands } from "./reach";
import { actionTaken, combatantNamed, markAction, refuse, shownName } from "./social";

export const FIRST_AID_DC = 10;

/** Feet between two tokens' nearest squares, by the scene's own measure. */
export function gapFt(a: any, b: any): number {
  const scene = a?.parent;
  const gridFt = Number(scene?.grid?.distance) || 5;
  const size = (t: any) => Math.max(Number(t.width) || 1, Number(t.height) || 1);
  if (!a?.parent || !b?.parent) return Infinity;
  // From where they stand, not from where their pictures have slid to so far: a creature that had
  // just walked up used to find its target "out of reach".
  const px = Number(scene?.grid?.size) || 100;
  const mid = (t: any) => {
    const s = stands(t);
    return {
      x: s.x + (s.width * px) / 2,
      y: s.y + (s.height * px) / 2,
      elevation: Number(t._source?.elevation ?? t.elevation) || 0,
    };
  };
  const ca = mid(a);
  const cb = mid(b);
  const d = Number(canvas.grid?.measurePath?.([ca, cb])?.distance);
  const centre = Number.isFinite(d)
    ? d
    : (Math.hypot(ca.x - cb.x, ca.y - cb.y) / (Number(scene?.grid?.size) || 100)) * gridFt;
  return Math.max(gridFt, Math.round(centre - ((size(a) + size(b)) / 2 - 1) * gridFt));
}

/** A skill key from what a player said ("athletics", "Athletics", "ath"). */
export function skillKey(said: string): string | null {
  const s = said.trim().toLowerCase();
  const skills = CONFIG.DND5E?.skills ?? {};
  if (s in skills) return s;
  for (const [k, v] of Object.entries<any>(skills))
    if (String(v?.label ?? "").toLowerCase() === s) return k;
  return null;
}

function myCombatTurn(scene: any, user: any): { combat: any; token: any } | null {
  const combat = game.combats?.find((c: any) => c.started && c.scene?.id === scene?.id);
  const token = combat?.combatant?.token;
  return combat && token?.actor?.testUserPermission?.(user, "OWNER") ? { combat, token } : null;
}

export const helpVerb = {
  name: "help",
  audience: "player",
  summary:
    "Take the Help action (one of three, on your turn in combat): 'attack' — an enemy within 5 ft of you: your allies' next attack on it has advantage; 'check' — an ally: advantage on their next check with a skill you are proficient in; 'first_aid' — a creature at 0 hit points within 5 ft: a DC 10 Wisdom (Medicine) check to stabilize it.",
  params: [
    { name: "kind", type: "string", required: true, description: "attack, check or first_aid" },
    {
      name: "target",
      type: "string",
      required: true,
      description: "the creature, by the name you see",
    },
    { name: "skill", type: "string", description: "for check: the skill you help with" },
  ],
  available: (ctx: any) => Boolean(myCombatTurn(ctx.scene, ctx.user)),
  precondition: (args: Record<string, unknown>, ctx: any): string | null => {
    const turn = myCombatTurn(ctx.scene, ctx.user);
    if (!turn) return "Only on your own turn in a fight.";
    if (!["attack", "check", "first_aid"].includes(String(args.kind)))
      return "Help is attack, check or first_aid.";
    if (actionTaken(turn.combat)) return "You have already used your action this turn.";
    return null;
  },
  async execute(args: Record<string, unknown>, ctx: any) {
    const { combat, token } = myCombatTurn(ctx.scene, ctx.user)!;
    const kind = String(args.kind);
    const undo: Record<string, unknown>[] = [];
    if (kind === "attack") {
      const enemy = combatantNamed(
        combat,
        token,
        String(args.target ?? ""),
        (t: any) => !t.actor?.hasPlayerOwner,
      );
      if (gapFt(token, enemy) > 5) refuse(`${enemy.name} is not within 5 feet of ${token.name}.`);
      markAction(combat);
      const uuid = await helpAgainst(token, enemy);
      if (uuid) undo.push({ op: "delete", uuid });
      const text = `${token.name} feints at ${enemy.name}: the next attack on it has advantage.`;
      return {
        summary: text,
        playerSummary: `${token.name} feints at ${shownName(enemy)}: the next attack on it has advantage.`,
        undo,
      };
    }
    if (kind === "check") {
      const skill = skillKey(String(args.skill ?? ""));
      if (!skill) refuse("Say which skill you help with.");
      if ((Number(token.actor.system?.skills?.[skill!]?.proficient) || 0) < 1)
        refuse(`${token.name} is not proficient in that skill.`);
      const ally = combatantNamed(
        combat,
        token,
        String(args.target ?? ""),
        (t: any) => t.disposition === token.disposition,
      );
      markAction(combat);
      const uuid = await helpCheck(token, ally, skill!);
      if (uuid) undo.push({ op: "delete", uuid });
      const label = String(CONFIG.DND5E?.skills?.[skill!]?.label ?? skill);
      const text = `${token.name} helps ${ally.name}: advantage on their next ${label} check.`;
      return { summary: text, playerSummary: text, undo };
    }
    // First aid.
    const hurt = combatantNamed(
      combat,
      token,
      String(args.target ?? ""),
      (t: any) =>
        (Number(t.actor?.system?.attributes?.hp?.value) || 0) <= 0 &&
        Boolean(t.actor?.system?.attributes?.death),
    );
    if (gapFt(token, hurt) > 5) refuse(`${hurt.name} is not within 5 feet of ${token.name}.`);
    if (hurt.actor.statuses?.has?.("stable")) refuse(`${hurt.name} is already stable.`);
    markAction(combat);
    const rolls = await token.actor.rollSkill(
      { skill: "med", ability: "wis" },
      { configure: false },
    );
    const total = Number((Array.isArray(rolls) ? rolls[0] : rolls)?.total);
    if (!Number.isFinite(total)) refuse("The roll did not happen.");
    const ok = total >= FIRST_AID_DC;
    if (ok) await stabilize(hurt, undo);
    const text = ok
      ? `${token.name} stabilizes ${hurt.name}.`
      : `${token.name} tries to stabilize ${hurt.name}, but it doesn't take.`;
    return {
      summary: `First aid by ${token.name} on ${hurt.name}: Medicine ${total} vs DC ${FIRST_AID_DC}. ${text}`,
      playerSummary: text,
      undo,
    };
  },
};
