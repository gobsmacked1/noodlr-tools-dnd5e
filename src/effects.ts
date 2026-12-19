// Timed effects the social actions and Help apply (the user's rules, 2026-12-19), and their expiry.
//
// - A condition "until the end of its next turn" (Frightened, Paralyzed, Charmed, Restrained): the
//   system's own status, unless the creature is immune; DAE's `turnEnd` special duration when DAE is
//   active, and this module's own expiry (below) either way.
// - "Rage" for one minute: advantage on Strength checks and saves (Midi QoL flags), +2 melee damage,
//   resistance to bludgeoning, piercing and slashing — ten rounds.
// - Targeting limits on an NPC's token: it cannot target a given PC until the end of its next turn,
//   or it insists on targeting one PC for a minute. Enforced in the NPC's menu (snapshot.ts).
//
// The expiry runs on the primary GM at every turn change: an "end of next turn" mark is armed when the
// creature's turn begins and removed when it ends; a "rounds" mark is removed once the round passes.
// Everything this module marked is removed when the fight ends.

import { MODULE_ID, warn } from "./constants";

type UndoOp = Record<string, unknown>;

export interface Expiry {
  /**
   * "turn": until the end of `tokenId`'s next turn; "start": until the start of `tokenId`'s next turn
   * (Help); "rounds": until round `untilRound` ends.
   */
  type: "turn" | "start" | "rounds";
  tokenId?: string;
  seen?: boolean;
  untilRound?: number;
}

const daeActive = () => Boolean(game.modules.get("dae")?.active);

/** The creature is immune to a condition (dnd5e's condition immunities). */
export function immuneTo(actor: any, statusId: string): boolean {
  const ci = actor?.system?.traits?.ci?.value;
  return Boolean(ci?.has?.(statusId) || (Array.isArray(ci) && ci.includes(statusId)));
}

/**
 * Give `target` the system's `statusId` until the end of its next turn. Returns false when it is
 * immune. The undo deletes the effect.
 */
export async function conditionUntilNextTurnEnd(
  target: any,
  statusId: string,
  undo: UndoOp[],
): Promise<boolean> {
  const actor = target.actor;
  if (immuneTo(actor, statusId)) return false;
  if (actor.statuses?.has?.(statusId)) return true;
  await actor.toggleStatusEffect(statusId, { active: true });
  const effect = actor.effects.find((e: any) => e.statuses?.has?.(statusId));
  if (!effect) return false;
  await effect.update({
    [`flags.${MODULE_ID}.expiry`]: {
      type: "turn",
      tokenId: target.id,
      seen: false,
    } satisfies Expiry,
    ...(daeActive() ? { "flags.dae.specialDuration": ["turnEnd"] } : {}),
  });
  undo.push({ op: "delete", uuid: effect.uuid });
  return true;
}

/** The changes of the "Rage" effect (Midi QoL keys for advantage; dnd5e keys for damage and resistance). */
export function rageChanges(): { key: string; mode: number; value: string }[] {
  const OVERRIDE = 5;
  const ADD = 2;
  return [
    { key: "flags.midi-qol.advantage.ability.check.str", mode: OVERRIDE, value: "1" },
    { key: "flags.midi-qol.advantage.ability.save.str", mode: OVERRIDE, value: "1" },
    { key: "system.bonuses.mwak.damage", mode: ADD, value: "+2" },
    { key: "system.traits.dr.value", mode: ADD, value: "bludgeoning" },
    { key: "system.traits.dr.value", mode: ADD, value: "piercing" },
    { key: "system.traits.dr.value", mode: ADD, value: "slashing" },
  ];
}

/** Ten rounds of Rage on `target` (refreshed if it already rages). The undo removes it. */
export async function applyRage(target: any, combat: any, undo: UndoOp[]): Promise<void> {
  const actor = target.actor;
  const round = Number(combat?.round) || 0;
  const expiry: Expiry = { type: "rounds", untilRound: round + 10 };
  const existing = actor.effects.find((e: any) => e.getFlag?.(MODULE_ID, "rage"));
  if (existing) {
    undo.push({
      op: "update",
      uuid: existing.uuid,
      data: { [`flags.${MODULE_ID}.expiry`]: existing.getFlag(MODULE_ID, "expiry") },
    });
    await existing.update({ [`flags.${MODULE_ID}.expiry`]: expiry });
    return;
  }
  const [made] = await actor.createEmbeddedDocuments("ActiveEffect", [
    {
      name: "Rage",
      img: "icons/svg/explosion.svg",
      changes: rageChanges(),
      duration: {
        rounds: 10,
        seconds: 60,
        startRound: round,
        startTurn: Number(combat?.turn) || 0,
      },
      flags: { [MODULE_ID]: { rage: true, expiry } },
    },
  ]);
  if (made) undo.push({ op: "delete", uuid: made.uuid });
}

/** Set a token flag, recording how to put it back. */
export async function setTokenFlag(
  token: any,
  key: string,
  value: unknown,
  undo: UndoOp[],
): Promise<void> {
  const before = token.getFlag(MODULE_ID, key);
  undo.push({
    op: "update",
    uuid: token.uuid,
    data:
      before === undefined
        ? { [`flags.${MODULE_ID}.-=${key}`]: null }
        : { [`flags.${MODULE_ID}.${key}`]: before },
  });
  await token.setFlag(MODULE_ID, key, value);
}

/** Hostile, if it was not already. */
export async function turnHostile(token: any, undo: UndoOp[]): Promise<void> {
  if (token.disposition === -1) return;
  undo.push({ op: "update", uuid: token.uuid, data: { disposition: token.disposition } });
  await token.update({ disposition: -1 });
}

/** It cannot target `pcTokenId` until the end of its next turn. */
export async function cannotTarget(token: any, pcTokenId: string, undo: UndoOp[]): Promise<void> {
  const now = { ...(token.getFlag(MODULE_ID, "noTarget") ?? {}) };
  now[pcTokenId] = { seen: false };
  await setTokenFlag(token, "noTarget", now, undo);
}

/** It insists on targeting `pcTokenId` for the next minute (ten rounds). */
export async function insistOn(
  token: any,
  pcTokenId: string,
  combat: any,
  undo: UndoOp[],
): Promise<void> {
  await setTokenFlag(
    token,
    "insistOn",
    { pc: pcTokenId, untilRound: (Number(combat?.round) || 0) + 10 },
    undo,
  );
}

/**
 * Help an ally's next attack against `enemy` (2024 Help, assist an attack roll): the next attack
 * roll against it has advantage, until the start of `helper`'s next turn. Midi QoL's "grants"
 * advantage flag, expired by DAE/Midi on the first attack or the helper's turn, and by this module
 * at the helper's turn either way. Returns the effect's uuid.
 */
export async function helpAgainst(helper: any, enemy: any): Promise<string | null> {
  const [made] = await enemy.actor.createEmbeddedDocuments("ActiveEffect", [
    {
      name: `Helped against (${helper.name})`,
      img: "icons/svg/upgrade.svg",
      origin: helper.actor?.uuid,
      changes: [{ key: "flags.midi-qol.grants.advantage.attack.all", mode: 5, value: "1" }],
      duration: { rounds: 1 },
      flags: {
        dae: { specialDuration: ["isAttacked", "turnStartSource"] },
        [MODULE_ID]: { expiry: { type: "start", tokenId: helper.id } satisfies Expiry },
      },
    },
  ]);
  return made?.uuid ?? null;
}

/**
 * Help an ally's next check with `skill` (2024 Help, assist an ability check): advantage on it, until
 * the start of `helper`'s next turn. Returns the effect's uuid.
 */
export async function helpCheck(helper: any, ally: any, skill: string): Promise<string | null> {
  const label = String(CONFIG.DND5E?.skills?.[skill]?.label ?? skill);
  const [made] = await ally.actor.createEmbeddedDocuments("ActiveEffect", [
    {
      name: `Helped: ${label} (${helper.name})`,
      img: "icons/svg/upgrade.svg",
      origin: helper.actor?.uuid,
      changes: [{ key: `flags.midi-qol.advantage.skill.${skill}`, mode: 5, value: "1" }],
      duration: { rounds: 1, seconds: 6 },
      flags: {
        dae: { specialDuration: [`isSkill.${skill}`, "turnStartSource"] },
        [MODULE_ID]: { expiry: { type: "start", tokenId: helper.id } satisfies Expiry },
      },
    },
  ]);
  return made?.uuid ?? null;
}

/**
 * Stabilize a creature at 0 hit points as dnd5e does on a third death-save success: its death saves
 * reset and it gains the system's Stable status. The undo restores both.
 */
export async function stabilize(target: any, undo: UndoOp[]): Promise<void> {
  const actor = target.actor;
  const death = actor.system?.attributes?.death ?? {};
  undo.push({
    op: "update",
    uuid: actor.uuid,
    data: {
      "system.attributes.death.success": Number(death.success) || 0,
      "system.attributes.death.failure": Number(death.failure) || 0,
    },
  });
  await actor.update({
    "system.attributes.death.success": 0,
    "system.attributes.death.failure": 0,
  });
  if (!actor.statuses?.has?.("stable")) {
    await actor.toggleStatusEffect("stable", { active: true });
    undo.push({ op: "status", actorUuid: actor.uuid, statusId: "stable", active: false });
  }
}

/** Effects and token marks whose time is up, at a turn change (primary GM). */
async function expire(combat: any): Promise<void> {
  const current = combat?.combatant?.token?.id;
  const round = Number(combat?.round) || 0;
  for (const c of combat?.combatants ?? []) {
    const token = c.token;
    if (!token?.actor) continue;
    try {
      for (const e of [...token.actor.effects]) {
        const x = e.getFlag?.(MODULE_ID, "expiry") as Expiry | undefined;
        if (!x) continue;
        if (x.type === "rounds" && round > Number(x.untilRound)) await e.delete();
        else if (x.type === "start" && current === x.tokenId) await e.delete();
        else if (x.type === "turn" && x.tokenId === token.id) {
          if (current === token.id && !x.seen)
            await e.setFlag(MODULE_ID, "expiry", { ...x, seen: true });
          else if (current !== token.id && x.seen) await e.delete();
        }
      }
      const noTarget = token.getFlag(MODULE_ID, "noTarget") as
        Record<string, { seen: boolean }> | undefined;
      if (noTarget) {
        const next: Record<string, { seen: boolean }> = {};
        for (const [pc, v] of Object.entries(noTarget)) {
          if (current === token.id) next[pc] = { seen: true };
          else if (!v.seen) next[pc] = v;
        }
        if (JSON.stringify(next) !== JSON.stringify(noTarget)) {
          // Unset first: setting an object flag merges into the old one rather than replacing it.
          await token.unsetFlag(MODULE_ID, "noTarget");
          if (Object.keys(next).length) await token.setFlag(MODULE_ID, "noTarget", next);
        }
      }
      const insist = token.getFlag(MODULE_ID, "insistOn") as { untilRound: number } | undefined;
      if (insist && round > Number(insist.untilRound)) await token.unsetFlag(MODULE_ID, "insistOn");
    } catch (err) {
      warn(`could not expire ${token.name}'s effects:`, err);
    }
  }
}

/** Everything this module put on the fight's creatures goes when the fight ends (primary GM). */
export async function clearTimed(combat: any): Promise<void> {
  for (const c of combat?.combatants ?? []) {
    const actor = c.token?.actor;
    if (!actor) continue;
    const ours = actor.effects
      .filter((e: any) => e.getFlag?.(MODULE_ID, "expiry"))
      .map((e: any) => e.id);
    if (ours.length)
      await actor.deleteEmbeddedDocuments("ActiveEffect", ours).catch(() => undefined);
  }
}

export function watchExpiry(): void {
  Hooks.on("updateCombat", (combat: any, changes: any) => {
    if (!("turn" in (changes ?? {})) && !("round" in (changes ?? {}))) return;
    if (!game.users?.activeGM?.isSelf) return;
    void expire(combat);
  });
}
