// Areas of effect (pure): whom a cone, sphere, cube, line or emanation covers, and the best place to put
// one. Distances are in feet on a plane; a creature is in an area when its centre is. The model picks the
// spell or breath; where it lands is worked out here, so that no one has to place a template by hand.

export interface Point {
  x: number;
  y: number;
}

export type Shape = "cone" | "sphere" | "cube" | "line" | "emanation";

export interface Area {
  shape: Shape;
  /** Radius of a sphere or emanation, length of a cone or line, side of a cube. */
  size: number;
  /** A line's width. */
  width: number;
  /** Feet from the caster to where it may be centred; 0: it starts at the caster. */
  range: number;
}

export interface Aim {
  /** Where it starts: the caster for a cone, a line or a cube from oneself, else its centre. */
  at: Point;
  /** Direction in degrees, for a cone, a line or a cube from oneself. */
  angle: number;
}

/** dnd5e's area types as the shapes above; null for walls and the like. */
export function shapeOf(type: string): Shape | null {
  if (type === "cone") return "cone";
  if (["sphere", "cylinder", "circle"].includes(type)) return "sphere";
  if (["cube", "square", "rect"].includes(type)) return "cube";
  if (type === "line") return "line";
  if (["radius", "emanation"].includes(type)) return "emanation";
  return null;
}

const EPS = 0.01;

/** Whether the point lies in the area so aimed. */
export function covers(a: Area, aim: Aim, p: Point): boolean {
  const dx = p.x - aim.at.x;
  const dy = p.y - aim.at.y;
  if (a.shape === "sphere" || a.shape === "emanation") return Math.hypot(dx, dy) <= a.size + EPS;
  if (a.shape === "cube" && a.range > 0)
    return Math.max(Math.abs(dx), Math.abs(dy)) <= a.size / 2 + EPS;
  const r = (aim.angle * Math.PI) / 180;
  const along = dx * Math.cos(r) + dy * Math.sin(r);
  const across = Math.abs(-dx * Math.sin(r) + dy * Math.cos(r));
  if (along <= EPS || along > a.size + EPS) return false;
  // A cone is as wide as it is far from its point.
  if (a.shape === "cone") return across <= along / 2 + EPS;
  return across <= (a.shape === "line" ? a.width : a.size) / 2 + EPS;
}

export interface Target {
  id: string;
  at: Point;
  /** 1 for a foe, a cost below 0 for a friend. */
  worth: number;
}

export interface Best {
  aim: Aim;
  hits: string[];
  worth: number;
}

/**
 * The aim that catches the most foes and the fewest friends from \`self\`, or null when it would catch no
 * foe. \`clear\` says whether nothing solid stands between two points (cover from an area is total then).
 */
export function bestAim(
  a: Area,
  self: Point,
  targets: Target[],
  clear: (from: Point, to: Point) => boolean = () => true,
  /** Half the caster's own width: a cone or line starts at the edge of its space. */
  edge = 0,
): Best | null {
  const foes = targets.filter((t) => t.worth > 0);
  if (!foes.length) return null;
  const aims: Aim[] = [];
  const placed = a.range > 0 && (a.shape === "sphere" || a.shape === "cube");
  if (a.shape === "emanation" || (a.shape === "sphere" && !placed))
    aims.push({ at: self, angle: 0 });
  else if (placed) {
    const spots = foes.map((f) => f.at);
    for (let i = 0; i < foes.length; i++)
      for (let j = i + 1; j < foes.length; j++)
        spots.push({ x: (foes[i].at.x + foes[j].at.x) / 2, y: (foes[i].at.y + foes[j].at.y) / 2 });
    spots.push({
      x: foes.reduce((n, f) => n + f.at.x, 0) / foes.length,
      y: foes.reduce((n, f) => n + f.at.y, 0) / foes.length,
    });
    // Around each of these too, so that a friend at the edge can be left out, or the caster itself with a
    // foe right beside it: nearly the whole way from middle to edge, which for a cube is half its side
    // (0.6 of the side put the foe outside: the Hexer's Faerie Fire "caught nobody", 2026-12-31).
    const half = a.shape === "cube" ? a.size / 2 : a.size;
    const around = [-0.85, -0.5, 0, 0.5, 0.85];
    for (const s of spots)
      for (const [dx, dy] of around.flatMap((x) => around.map((y) => [x, y]))) {
        const at = { x: s.x + dx * half, y: s.y + dy * half };
        if (Math.hypot(at.x - self.x, at.y - self.y) <= a.range + EPS && clear(self, at))
          aims.push({ at, angle: 0 });
      }
  } else {
    const angles = foes.map((f) => (Math.atan2(f.at.y - self.y, f.at.x - self.x) * 180) / Math.PI);
    for (const base of angles)
      for (const turn of [0, -10, 10, -20, 20]) aims.push({ at: self, angle: base + turn });
    for (let i = 0; i < angles.length; i++)
      for (let j = i + 1; j < angles.length; j++) {
        const d = ((angles[j] - angles[i] + 540) % 360) - 180;
        aims.push({ at: self, angle: angles[i] + d / 2 });
      }
  }
  let best: Best | null = null;
  for (const raw of aims) {
    const r = (raw.angle * Math.PI) / 180;
    const aim =
      raw.at === self && ["cone", "line", "cube"].includes(a.shape)
        ? { ...raw, at: { x: self.x + Math.cos(r) * edge, y: self.y + Math.sin(r) * edge } }
        : raw;
    const hit = targets.filter((t) => covers(a, aim, t.at) && clear(aim.at, t.at));
    const worth = hit.reduce((n, t) => n + t.worth, 0);
    if (hit.some((t) => t.worth > 0) && worth > 0 && (!best || worth > best.worth + EPS))
      best = { aim, hits: hit.map((t) => t.id), worth };
  }
  return best;
}
