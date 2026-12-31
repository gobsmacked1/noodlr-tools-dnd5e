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

/** Whether two footprints overlap (pixels; touching edges do not). */
export function overlaps(a: Box, b: Box, gridSize: number): boolean {
  const g = gridSize || 100;
  const aw = (Number(a.width) || 1) * g;
  const ah = (Number(a.height) || 1) * g;
  const bw = (Number(b.width) || 1) * g;
  const bh = (Number(b.height) || 1) * g;
  return a.x < b.x + bw - 1 && b.x < a.x + aw - 1 && a.y < b.y + bh - 1 && b.y < a.y + ah - 1;
}

/**
 * RAW movement (user, 2026-12-20): a move may pass through an ally's space but never ends in an
 * occupied one. The nearest square to `want` (within three squares) where `doc` would stand on no one
 * (hidden creatures included) and that it can walk to in a straight line, or null.
 */
export function nearestFree(
  doc: any,
  want: { x: number; y: number },
): { x: number; y: number } | null {
  const scene = doc.parent;
  const g = Number(scene?.grid?.size) || 100;
  const others = [...(scene?.tokens ?? [])].filter((t: any) => t.id !== doc.id).map(stands);
  const box = (p: { x: number; y: number }) => ({
    x: p.x,
    y: p.y,
    width: doc.width,
    height: doc.height,
  });
  const free = (p: { x: number; y: number }) => !others.some((t: any) => overlaps(box(p), t, g));
  const backend = (CONFIG as any).Canvas?.polygonBackends?.move;
  const here = centre(doc);
  const reachable = (p: { x: number; y: number }) =>
    !backend?.testCollision?.(
      here,
      { x: p.x + ((Number(doc.width) || 1) * g) / 2, y: p.y + ((Number(doc.height) || 1) * g) / 2 },
      { type: "move", mode: "any" },
    );
  const rect = scene?.dimensions?.sceneRect;
  const inside = (p: { x: number; y: number }) =>
    !rect ||
    (p.x >= rect.x && p.y >= rect.y && p.x < rect.x + rect.width && p.y < rect.y + rect.height);
  const cands: { x: number; y: number }[] = [];
  for (let r = 0; r <= 3; r++)
    for (let dx = -r; dx <= r; dx++)
      for (let dy = -r; dy <= r; dy++)
        if (Math.max(Math.abs(dx), Math.abs(dy)) === r)
          cands.push({ x: want.x + dx * g, y: want.y + dy * g });
  return (
    cands
      .filter((p) => inside(p) && free(p) && reachable(p))
      .sort(
        (a, b) => Math.hypot(a.x - want.x, a.y - want.y) - Math.hypot(b.x - want.x, b.y - want.y),
      )[0] ?? null
  );
}

/**
 * Where a token stands, or is about to: while it slides, a TokenDocument's own x/y lag behind its
 * source data. Reading them mid-slide made the party's leader "one step short" of a door he stood at,
 * and give up on it (2026-12-23).
 */
export function stands(t: any): Box {
  const s = t?._source ?? t;
  return {
    x: Number(s.x ?? t.x),
    y: Number(s.y ?? t.y),
    width: Number(t.width) || 1,
    height: Number(t.height) || 1,
  };
}

function centre(doc: any): { x: number; y: number } {
  const g = Number(doc.parent?.grid?.size) || 100;
  const t = stands(doc);
  return { x: t.x + ((Number(t.width) || 1) * g) / 2, y: t.y + ((Number(t.height) || 1) * g) / 2 };
}

/** A wall of any kind that blocks walking (or, with "sight", seeing) from one token to the other. */
export function wallBetween(a: any, b: any, type: "move" | "sight" = "move"): boolean {
  const backend = (CONFIG as any).Canvas?.polygonBackends?.[type];
  if (!backend?.testCollision) return false;
  return Boolean(backend.testCollision(centre(a), centre(b), { type, mode: "any" }));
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
