// noodlr gives a fight it starts an area; whoever is outside it is not in the fight and moves freely
// (noodlr 0.19). A combat without one (set up by hand, or by an older noodlr) holds everyone.

export function zoneOf(combat: any): { points: { x: number; y: number }[]; reach: number } | null {
  const z = combat?.flags?.noodlr?.zone;
  return Array.isArray(z?.points) && z.points.length ? z : null;
}

/** Whether a started fight on its scene holds this token to its turns. */
export function heldByFight(token: any, combats: any = game.combats): boolean {
  return [...(combats ?? [])].some(
    (c: any) =>
      c.started &&
      c.scene?.id === token?.parent?.id &&
      (!zoneOf(c) || [...(c.combatants ?? [])].some((x: any) => x.tokenId === token?.id)),
  );
}
