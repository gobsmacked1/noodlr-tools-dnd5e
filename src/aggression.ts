// When the party last attacked, per combat: an NPC may show mercy only to a party that has ceased all
// aggression for at least one full round. A player character's attack counts in the round it is made:
// with Midi QoL, an attack and its damage ride inside the activity's "usage" card (dnd5e 6), so a usage
// card whose activity attacks, deals damage or forces a save counts; a plain attack or damage roll
// card (no Midi) counts too.

const lastAttack = new Map<string, number>();
const AGGRESSIVE_ROLLS = new Set(["attack", "damage"]);
const AGGRESSIVE_ACTIVITIES = new Set(["attack", "damage", "save"]);

/** Whether this chat message is a player character attacking someone. */
export function isAggression(m: any): boolean {
  const type = String(m?.type ?? "");
  if (AGGRESSIVE_ROLLS.has(type)) return true;
  if (type !== "usage") return false;
  const activity = m.getAssociatedActivity?.();
  return Boolean(activity && AGGRESSIVE_ACTIVITIES.has(String(activity.type)));
}

export function watchAggression(): void {
  Hooks.on("createChatMessage", (m: any) => {
    const combat = game.combat;
    if (!combat?.started || !isAggression(m)) return;
    const actor = ChatMessage.getSpeakerActor?.(m.speaker);
    if (!actor?.hasPlayerOwner) return;
    lastAttack.set(combat.id, Number(combat.round) || 0);
  });
  Hooks.on("deleteCombat", (c: any) => lastAttack.delete(c.id));
}

/** No player character has attacked for at least one full round of `combat`. */
export function partyStoodDown(combat: any): boolean {
  const round = Number(combat?.round) || 0;
  const last = lastAttack.get(combat?.id) ?? 0;
  return round - last >= 2;
}
