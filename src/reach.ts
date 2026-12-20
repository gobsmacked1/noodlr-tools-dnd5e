// Who is close enough to deal with whom out of combat (user, 2026-12-20): the PC must stand right
// next to the NPC (squares touching, diagonals included), perceive it, and have no wall between them
// (a window, an invisible wall or a closed door included: tested as movement). Before, a dealing
// reached 30 ft through walls.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Whether two tokens' squares touch or overlap (`x`/`y` in pixels, `width`/`height` in squares). */
export function cellsTouch(a: Box, b: Box, gridSize: number): boolean {
  const g = gridSize || 100;
  const ax0 = a.x / g;
  const ay0 = a.y / g;
  const bx0 = b.x / g;
  const by0 = b.y / g;
  const gapX = Math.max(
    0,
    bx0 - (ax0 + (Number(a.width) || 1)),
    ax0 - (bx0 + (Number(b.width) || 1)),
  );
  const gapY = Math.max(
    0,
    by0 - (ay0 + (Number(a.height) || 1)),
    ay0 - (by0 + (Number(b.height) || 1)),
  );
  return gapX < 0.01 && gapY < 0.01;
}

function centre(t: any): { x: number; y: number } {
  const g = Number(t.parent?.grid?.size) || 100;
  return { x: t.x + ((Number(t.width) || 1) * g) / 2, y: t.y + ((Number(t.height) || 1) * g) / 2 };
}

/** A wall of any kind that blocks walking from one token to the other. */
export function wallBetween(a: any, b: any): boolean {
  const backend = (CONFIG as any).Canvas?.polygonBackends?.move;
  if (!backend?.testCollision) return false;
  return Boolean(backend.testCollision(centre(a), centre(b), { type: "move", mode: "any" }));
}

/**
 * Why `pc` cannot deal with `npc` from where it stands, or null when it can. `perceives` is the
 * caller's test: the player's own sight on their client, noodlr's detection on the GM's.
 */
export function whyNotWithinReach(
  pc: any,
  npc: any,
  perceives: (pc: any, npc: any) => boolean,
): "apart" | "wall" | "unseen" | null {
  if (!cellsTouch(pc, npc, Number(pc.parent?.grid?.size) || 100)) return "apart";
  if (wallBetween(pc, npc)) return "wall";
  if (!perceives(pc, npc)) return "unseen";
  return null;
}
