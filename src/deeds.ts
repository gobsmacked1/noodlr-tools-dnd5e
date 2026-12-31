// What anyone on the battlefield can tell of a character: what it wears and holds, and what it has been seen
// to do in this fight. For a leader choosing whom to go for (user, 2026-12-31: the glass cannon first,
// then the healer, then the controller): it judges by this, not by a look at the sheet.

export interface Deeds {
  healed: number;
  /** Spells that hurt, and spells that hinder without hurting. */
  blasted: number;
  hindered: number;
}

export type Deed = keyof Deeds;

const seen = new Map<string, Map<string, Deeds>>();

/** What using this activity looks like to an onlooker, or null for nothing worth noting. */
export function deedOf(activity: any): Deed | null {
  const item = activity?.item;
  if (!item || item.type === "consumable") return null;
  if (activity.type === "heal") return "healed";
  if (item.type !== "spell") return null;
  const hurts = activity.type === "attack" || Boolean(activity.damage?.parts?.length);
  if (hurts) return "blasted";
  return activity.type === "save" ? "hindered" : null;
}

export function note(combatId: string, actorUuid: string, deed: Deed): void {
  const fight = seen.get(combatId) ?? new Map<string, Deeds>();
  seen.set(combatId, fight);
  const d = fight.get(actorUuid) ?? { healed: 0, blasted: 0, hindered: 0 };
  d[deed]++;
  fight.set(actorUuid, d);
}

const ARMOUR: Record<string, string> = {
  light: "light armour",
  medium: "medium armour",
  heavy: "heavy armour",
};

/** "no armour, holds Quarterstaff; has healed others, has hurled harmful spells (2 times)". */
export function looksOf(actor: any, deeds?: Deeds): string {
  const worn = [...(actor?.items ?? [])].filter((i: any) => i.system?.equipped);
  const kind = (i: any) => String(i.system?.type?.value ?? "");
  const armour = worn.map((i: any) => i.type === "equipment" && ARMOUR[kind(i)]).find(Boolean);
  const shield = worn.some((i: any) => i.type === "equipment" && kind(i) === "shield");
  const held = worn.filter((i: any) => i.type === "weapon").map((i: any) => String(i.name));
  const times = (n: number) => (n > 1 ? ` (${n} times)` : "");
  const did = deeds
    ? [
        deeds.healed ? `has healed${times(deeds.healed)}` : "",
        deeds.blasted ? `has hurled harmful spells${times(deeds.blasted)}` : "",
        deeds.hindered ? `has hindered you with spells${times(deeds.hindered)}` : "",
      ].filter(Boolean)
    : [];
  return [
    `${armour || "no armour"}${shield ? " and a shield" : ""}`,
    held.length ? `holds ${[...new Set(held)].slice(0, 2).join(" and ")}` : "",
    ...did,
  ]
    .filter(Boolean)
    .join(", ");
}

export const deedsIn = (combatId: string, actorUuid: string): Deeds | undefined =>
  seen.get(combatId)?.get(actorUuid);

export function watchDeeds(): void {
  Hooks.on("createChatMessage", (m: any) => {
    const combat = game.combat;
    if (!combat?.started || String(m?.type ?? "") !== "usage") return;
    const actor = ChatMessage.getSpeakerActor?.(m.speaker);
    const deed = actor?.hasPlayerOwner ? deedOf(m.getAssociatedActivity?.()) : null;
    if (deed) note(combat.id, actor.uuid, deed);
  });
  Hooks.on("deleteCombat", (c: any) => seen.delete(c?.id));
}
