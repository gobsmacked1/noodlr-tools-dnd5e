// When the party last attacked, per combat: an NPC may show mercy only to a party that has ceased all
// aggression for at least one full round. A player character's attack or damage roll (dnd5e 6 records
// the kind as the chat message's type) counts as aggression in the round it is rolled.

const lastAttack = new Map<string, number>();
const AGGRESSIVE = new Set(["attack", "damage"]);

export function watchAggression(): void {
  Hooks.on("createChatMessage", (m: any) => {
    if (!AGGRESSIVE.has(String(m?.type))) return;
    const actor = ChatMessage.getSpeakerActor?.(m.speaker);
    const combat = game.combat;
    if (!actor?.hasPlayerOwner || !combat?.started) return;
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
