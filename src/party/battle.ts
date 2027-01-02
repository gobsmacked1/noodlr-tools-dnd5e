// Walking in a fight (user, 2026-12-20: RAW movement). Creatures used to walk a straight line and stop
// at the first wall: three of four characters never got through the door their fighter stood in. Here
// a creature walks the squares around walls, corners and enemies: through an ally's space but never
// an enemy's, never ending on anyone's square, no further than its speed. Works for an NPC on the GM's
// client and for a player's own token on theirs.

import { overlaps, stands, wallBetween } from "../reach";
import { isForceToken } from "../summons";
import { type Field, bestWithin, cut, fieldFrom, nearestGood, wayTo } from "./field";
import { log, warn } from "../constants";
import { doorBetween, stepKey, worksDoors } from "./doorway";
import { type Space, apart, flanks, provokes } from "./flank";
import { type Cell, type Grid, key } from "./grid";
import {
  type Motion,
  heightFor,
  heightOf,
  leapsFrom,
  motionOf,
  profile,
  tallFt,
  withHeight,
} from "./motion";
import { RISK, terrainOf } from "./terrain";

/** How far off its square a token may stand and still count as on it (less than half a square). */
export const OFF_SQUARE_FT = 2;

/** How far ahead a route is looked for (200 ft on a 5-ft grid): several turns' walk. */
const HORIZON = 40;

let edges: { scene: string; w: number; h: number; map: Map<string, boolean> } | null = null;
let watching = false;

/** Forget the known edges when a wall or door changes (registered on first use, in Foundry only). */
function watchWalls(): void {
  if (watching) return;
  watching = true;
  for (const hook of ["updateWall", "createWall", "deleteWall"])
    Hooks.on(hook, () => (edges = null));
}

const size = (t: any) => ({ w: Number(t.width) || 1, h: Number(t.height) || 1 });

interface Ground {
  doc: any;
  g: number;
  ft: number;
  field: Field;
  stand: (c: Cell) => boolean;
  centre: (c: Cell) => { x: number; y: number };
  /** Closed doors it may open on its way, by the step that goes through them. */
  doors: Map<string, any>;
  /** What makes the square it stands on dangerous, or null. */
  danger: string | null;
  motion: Motion;
  /** Whether it can be at any height there: flying, or clinging to a wall it touches. */
  free(c: Cell): boolean;
  /** How high it has to be to pass over whoever is there (0: nobody). */
  over(c: Cell): number;
  /** It goes under that square: someone stands there, or it hurts. */
  under(c: Cell): boolean;
}

/** The fight on this scene, if one is under way. */
const fightOn = (scene: any): any =>
  game.combats?.find?.((c: any) => c.started && (c.scene?.id ?? scene.id) === scene.id) ?? null;

/** In which turn each creature last opened a door: one a turn is free, a second is not. */
const opened = new Map<string, string>();
const turnOf = (doc: any): string | null => {
  const c = fightOn(doc.parent);
  const inIt = c?.combatants?.some?.((x: any) => x.tokenId === doc.id);
  return inIt ? `${c.id}:${c.round}:${c.turn}` : null;
};

/** Whether it may open a door now: in a fight, able to work a latch, and not done so this turn. */
function opensDoors(doc: any): boolean {
  const a = doc.actor;
  if (!a || !fightOn(doc.parent)) return false;
  const now = turnOf(doc);
  if (now && opened.get(String(doc.id)) === now) return false;
  if (a.type === "character") return true;
  return worksDoors({
    int: Number(a.system?.abilities?.int?.value) || 0,
    type: String(a.system?.details?.type?.value ?? ""),
    armed: [...(a.items ?? [])].some(
      (i: any) => i.type === "weapon" && i.system?.equipped && i.system?.type?.value !== "natural",
    ),
  });
}

/** Open a door, and wait until the way from `a` to `b` is clear (other modules move walls of their own). */
async function openDoor(
  doc: any,
  wall: any,
  a: { x: number; y: number },
  b: { x: number; y: number },
): Promise<boolean> {
  const now = turnOf(doc);
  if (now && opened.get(String(doc.id)) === now) return false;
  const OPEN = (globalThis as any).CONST?.WALL_DOOR_STATES?.OPEN ?? 1;
  try {
    if (wall.ds !== OPEN) await wall.update({ ds: OPEN });
  } catch (err) {
    warn(`${doc.name}: could not open a door:`, err);
    return false;
  }
  if (now) opened.set(String(doc.id), now);
  log(`${doc.name}: opens a door`);
  const move = (CONFIG as any).Canvas?.polygonBackends?.move;
  for (let n = 0; n < 10; n++) {
    edges = null;
    if (!move?.testCollision?.(a, b, { type: "move", mode: "any" })) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  warn(`${doc.name}: opened a door, and something else still bars the way`);
  return false;
}

/** Whether dnd5e stops walks at other creatures (its "movement automation" setting). */
function tokensBlock(): boolean {
  try {
    return (
      game.settings.get("dnd5e", "movementAutomation") === "full" &&
      typeof (globalThis as any).canvas?.tokens?.isOccupiedGridSpaceBlocking === "function"
    );
  } catch {
    return false;
  }
}

/** Where a way turns, rises differently or changes its manner, and its end: the places in `way` of those points. */
export function corners(
  way: { x: number; y: number; elevation?: number; action?: string }[],
): number[] {
  const leg = (n: number) => {
    const [a, b] = [way[n - 1], way[n]];
    const d = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) || 1;
    const rise = (b.elevation ?? 0) - (a.elevation ?? 0);
    return `${(b.x - a.x) / d},${(b.y - a.y) / d},${rise / d},${b.action ?? ""}`;
  };
  const out: number[] = [];
  for (let n = 1; n < way.length; n++)
    if (n === way.length - 1 || leg(n) !== leg(n + 1)) out.push(n);
  return out;
}

/** Two pixels past `b`, coming from `a`. */
export function beyond(
  a: { x: number; y: number },
  b: { x: number; y: number },
): { x: number; y: number } {
  const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { x: b.x + ((b.x - a.x) / d) * 2, y: b.y + ((b.y - a.y) / d) * 2 };
}

/** The ground around a creature: where it can walk, and where it may stop. Null off the canvas. */
export function groundOf(doc: any, horizon = HORIZON): Ground | null {
  const scene = doc?.parent;
  const canvas = (globalThis as any).canvas;
  if (!scene || canvas?.scene?.id !== scene.id) return null;
  watchWalls();
  const g = Number(scene.grid?.size) || 100;
  const ft = Number(scene.grid?.distance) || 5;
  const { w, h } = size(doc);
  const centre = (c: Cell) => ({ x: c.i * g + (w * g) / 2, y: c.j * g + (h * g) / 2 });
  if (!edges || edges.scene !== scene.id || edges.w !== w || edges.h !== h)
    edges = { scene: scene.id, w, h, map: new Map() };
  const known = edges.map;
  const move = (CONFIG as any).Canvas?.polygonBackends?.move;
  const doors = new Map<string, any>();
  const D = (globalThis as any).CONST ?? {};
  // What stops a walk: every wall but the open doors. A closed door in sight may be opened.
  const walls = opensDoors(doc)
    ? [...(scene.walls ?? [])]
        .filter((x: any) => x.move !== (D.WALL_MOVEMENT_TYPES?.NONE ?? 0))
        .filter((x: any) => !(x.door && x.ds === (D.WALL_DOOR_STATES?.OPEN ?? 1)))
        // Perceptive lays a wall of its own over a door, for its keyhole, and moves it away when the door
        // opens: a Flumph sat behind one all night (2027-01-01).
        .filter((x: any) => !x.flags?.perceptive?.isLockpeekingWallFlag)
        .map((x: any) => ({
          c: x.c,
          wall: x,
          openable:
            x.door === (D.WALL_DOOR_TYPES?.DOOR ?? 1) && x.ds === (D.WALL_DOOR_STATES?.CLOSED ?? 0),
        }))
    : [];
  const canOpen = walls.some((x) => x.openable);
  const start = { i: Math.round(doc._source.x / g), j: Math.round(doc._source.y / g) };
  const online = [w, h].some((n) => Math.round(n) === n && n % 2 === 0);
  const grid: Grid = {
    cols: Math.ceil((Number(scene.dimensions?.width) || 0) / g),
    rows: Math.ceil((Number(scene.dimensions?.height) || 0) / g),
    blocked(a, b) {
      // The middle of a creature two squares wide lies on the grid's lines, where walls run: a step that
      // begins or ends on a wall does not cross it, so two of them took a steed to the other side
      // (2027-01-01). A little further at both ends, then, and each way for itself.
      const k = online || key(a) < key(b) ? `${key(a)}|${key(b)}` : `${key(b)}|${key(a)}`;
      let v = known.get(k);
      const from = online && key(a) !== key(start) ? beyond(centre(b), centre(a)) : centre(a);
      const to = online ? beyond(centre(a), centre(b)) : centre(b);
      if (v === undefined) {
        v = Boolean(move?.testCollision?.(from, to, { type: "move", mode: "any" }));
        if (!online || key(a) !== key(start)) known.set(k, v);
      } // Straight through a doorway only: nobody rounds a door post.
      if (v && canOpen && (a.i === b.i || a.j === b.j)) {
        const door = doorBetween(centre(a), to, walls);
        if (door) {
          doors.set(stepKey(a, b), door.wall);
          return false;
        }
      }
      return v;
    },
  };
  const others = [...(scene.tokens ?? [])].filter((t: any) => t.id !== doc.id && !t.hidden);
  const foes = others.filter(
    (t: any) => t.actor && Number(t.disposition) * Number(doc.disposition) < 0,
  );
  const on = (list: any[], c: Cell) =>
    list.some((t) => overlaps({ x: c.i * g, y: c.j * g, width: w, height: h }, stands(t), g));
  // A fallen creature's space can be crossed (dead, or at 0 hit points).
  const isDown = (t: any) => {
    const hp = t.actor?.system?.attributes?.hp;
    return Number(hp?.max) > 0 && Number(hp?.value) <= 0;
  };
  const up = foes.filter((t: any) => !isDown(t));
  const down = others.filter(isDown);
  // dnd5e stops a walk at creatures by its own rules (neutral ones too; not tiny or far larger ones):
  // plan with the same answer, or the walk is refused where the plan went on. It also stops at a
  // fallen creature that carries no "unconscious" status, so walk() turns its test off.
  const systemBlocks = tokensBlock() ? canvas.tokens : null;
  const k = Math.floor((Number(doc._source.elevation) || 0) / ft + 1e-8);
  const motion = motionOf(doc);
  const over = (c: Cell): number =>
    Math.max(0, ...others.filter((t: any) => on([t], c)).map((t: any) => heightOf(t) + tallFt(t)));
  const barred = (c: Cell): boolean => {
    // Over their heads, where there is room; under their feet.
    if (motion.fly) return over(c) > motion.high;
    if (motion.burrow) return false;
    if (!systemBlocks || !doc.object) return on(up, c);
    if (!on(others, c) || on(down, c)) return false;
    for (let x = 0; x < w; x++)
      for (let y = 0; y < h; y++)
        if (systemBlocks.isOccupiedGridSpaceBlocking({ i: c.j + y, j: c.i + x, k }, doc.object))
          return true;
    return false;
  };
  // The margin around the map is not ground: nobody walks out into it. A creature that stands there
  // already may cross it, but only stops on the map.
  const r = scene.dimensions?.sceneRect;
  const onMap = (c: Cell) =>
    !r ||
    (c.i * g >= r.x - 1 &&
      c.j * g >= r.y - 1 &&
      (c.i + w) * g <= r.x + r.width + 1 &&
      (c.j + h) * g <= r.y + r.height + 1);
  const outside = !onMap(start);
  // Whether a wall runs through the space it would take up: between any two of its squares side by side.
  const split = new Map<string, boolean>();
  const astride = (c: Cell): boolean => {
    if (w < 2 && h < 2) return false;
    let v = split.get(key(c));
    if (v !== undefined) return v;
    const mid = (x: number, y: number) => ({ x: (c.i + x + 0.5) * g, y: (c.j + y + 0.5) * g });
    const wall = (p: { x: number; y: number }, q: { x: number; y: number }) =>
      Boolean(move?.testCollision?.(p, q, { type: "move", mode: "any" }));
    v = false;
    for (let x = 0; x < w && !v; x++)
      for (let y = 0; y < h && !v; y++)
        v =
          (x + 1 < w && wall(mid(x, y), mid(x + 1, y))) ||
          (y + 1 < h && wall(mid(x, y), mid(x, y + 1)));
    split.set(key(c), v);
    return v;
  };
  const squeezed = astride(start);
  const land = terrainOf(doc, centre);
  // Another creature's space is difficult ground to whoever squeezes through it (dnd5e's own answer).
  const crowded = (c: Cell): boolean =>
    Boolean(
      systemBlocks &&
      doc.object &&
      on(others, c) &&
      systemBlocks.isOccupiedGridSpaceDifficult?.({ i: c.j, j: c.i, k }, doc.object),
    );
  const under = (c: Cell): boolean =>
    !motion.fly && motion.burrow > 0 && (on(up, c) || Boolean(land.danger(c)));
  const weigh = (c: Cell) => {
    const cost = land.cost(c);
    if (motion.fly) return { cost, risk: land.danger(c) ? RISK : 0 };
    if (under(c)) return { cost: motion.burrow, risk: 0.5 };
    return { cost: cost < 2 && crowded(c) ? cost + 1 : cost, risk: land.danger(c) ? RISK : 0 };
  };
  // Over a pit or a strip of fire, with a run-up of two squares; half as far from standing.
  const pit = (c: Cell) => land.cost(c) === Infinity || Boolean(land.danger(c));
  const leaps = (c: Cell, steps: number) =>
    motion.fly || motion.leapFt < 10
      ? []
      : leapsFrom(
          c,
          steps >= 2 ? motion.leapFt : motion.leapFt / 2,
          pit,
          (at) => onMap(at) && !on(others, at),
          (a, b) => !move?.testCollision?.(centre(a), centre(b), { type: "move", mode: "any" }),
        );
  return {
    doc,
    g,
    ft,
    centre,
    doors,
    danger: land.danger(start),
    motion,
    over,
    under,
    free: (c) =>
      motion.fly ||
      (motion.clings &&
        [
          { i: c.i + 1, j: c.j },
          { i: c.i - 1, j: c.j },
          { i: c.i, j: c.j + 1 },
          { i: c.i, j: c.j - 1 },
        ].some((n) => grid.blocked(c, n))),
    // Nobody ends a walk where it hurts, nor astride a wall, unless it is squeezed in already.
    stand: (c) => onMap(c) && !on(others, c) && !land.danger(c) && (squeezed || !astride(c)),
    field: fieldFrom(
      grid,
      start,
      horizon,
      (c) => (outside || onMap(c)) && !barred(c),
      weigh,
      leaps,
    ),
  };
}

/** Feet from `c`, at height `z`, to `other`, as the menu measures it (centres, less the extra size). */
function feet(gr: Ground, c: Cell, other: any, z = gr.motion.z): number {
  const a = { ...gr.centre(c), elevation: z };
  const o = size(other);
  const s = stands(other);
  const b = {
    x: s.x + (o.w * gr.g) / 2,
    y: s.y + (o.h * gr.g) / 2,
    elevation: heightOf(other),
  };
  const m = Number((globalThis as any).canvas?.grid?.measurePath?.([a, b])?.distance);
  const d = Number.isFinite(m) ? m : (Math.hypot(a.x - b.x, a.y - b.y) / gr.g) * gr.ft;
  const mine = size(gr.doc);
  const extra = ((Math.max(mine.w, mine.h) + Math.max(o.w, o.h)) / 2 - 1) * gr.ft;
  return Math.max(gr.ft, Math.round(d - extra));
}

/** The height to strike `other` from over `c`, or null: it is too far above or below. */
const strikeHeight = (gr: Ground, c: Cell, other: any, rangeFt: number): number | null =>
  heightFor(gr.motion, heightOf(other), rangeFt, gr.free(c));

/** Whether it could strike `other` from `c`: in range, and no wall between (none that blocks sight, for a ranged attack). */
function strikes(gr: Ground, c: Cell, other: any, rangeFt: number, melee: boolean): boolean {
  const z = strikeHeight(gr, c, other, rangeFt);
  if (z === null || feet(gr, c, other, z) > rangeFt + OFF_SQUARE_FT) return false;
  const o = size(other);
  const type = melee ? "move" : "sight";
  const backend = (CONFIG as any).Canvas?.polygonBackends?.[type];
  return !backend?.testCollision?.(
    gr.centre(c),
    { x: stands(other).x + (o.w * gr.g) / 2, y: stands(other).y + (o.h * gr.g) / 2 },
    { type, mode: "any" },
  );
}

/** Feet it must walk to be able to strike `other` (0 = from where it stands), or null: no way there. */
export function feetToStrike(
  gr: Ground,
  other: any,
  rangeFt: number,
  melee: boolean,
): number | null {
  const at = nearestGood(gr.field, gr.stand, (c) => strikes(gr, c, other, rangeFt, melee));
  if (!at) return null;
  const z = strikeHeight(gr, at.cell, other, rangeFt) ?? gr.motion.z;
  return Math.round(withHeight(at.steps, gr.motion.z, z)) * gr.ft;
}

/**
 * Walk these cells (the first is where it stands), to end at height `to` where it may; returns the feet it
 * has gone. Fliers rise over whoever is in the way.
 */
async function walk(gr: Ground, path: Cell[], to?: number): Promise<number> {
  const { doc, g } = gr;
  const z0 = heightOf(doc);
  const end1 = path.at(-1);
  const z1 = end1 && to !== undefined && gr.free(end1) ? to : z0;
  if (path.length < 2 && z1 === z0) return 0;
  // A closed door on the way: up to it, open it, and on with what is left of the walk.
  const k = path.findIndex((c, n) => n > 0 && gr.doors.has(stepKey(path[n - 1], c)));
  if (k > 0) {
    const step = stepKey(path[k - 1], path[k]);
    const walked = await walk(gr, path.slice(0, k));
    const now = { i: Math.round(doc._source.x / g), j: Math.round(doc._source.y / g) };
    if (key(now) !== key(path[k - 1])) return walked;
    const door = gr.doors.get(step);
    if (!(await openDoor(doc, door, gr.centre(path[k - 1]), gr.centre(path[k])))) return walked;
    gr.doors.delete(step);
    return walked + (await walk(gr, path.slice(k - 1), to));
  }
  const cells = path.slice(1);
  const heights = gr.motion.fly
    ? profile(cells.length, z0, z1, Math.max(z0, ...cells.map(gr.over)))
    : profile(cells.length, z0, z1, z0);
  const how = (c: Cell, n: number): { action?: string } => {
    const from = path[n] ?? c;
    if (Math.max(Math.abs(c.i - from.i), Math.abs(c.j - from.j)) > 1) return { action: "jump" };
    if (gr.motion.fly) return { action: "fly" };
    if (gr.under(c)) return { action: "burrow" };
    return z1 !== z0 ? { action: "climb" } : {};
  };
  const points = heights.map((elevation, n) => {
    const c = cells[n] ?? path.at(-1)!;
    return { x: c.i * g, y: c.j * g, elevation, ...how(c, n) };
  });
  const fallen = () =>
    !doc.parent?.tokens?.has?.(doc.id) || Number(doc.actor?.system?.attributes?.hp?.value) <= 0;
  const upright = !fallen();
  // The way was planned around everyone who bars it; dnd5e's own test would also stop at the fallen.
  const go = (way: { x: number; y: number }[], extra: object = {}) =>
    Promise.race([
      // Struck down on its way (an opportunity attack), it lies where it fell: Foundry trips over the walk
      // that was never finished (a Pixie, 2027-01-01).
      Promise.resolve(doc.move(way, { constrainOptions: { ignoreTokens: true }, ...extra })).catch(
        (err) => {
          if (!fallen()) throw err;
        },
      ),
      new Promise((r) => setTimeout(r, 12_000)),
    ]);
  const here = () => {
    const c = { i: Math.round(doc._source.x / g), j: Math.round(doc._source.y / g) };
    return path.findIndex((p) => key(p) === key(c));
  };
  const onSquare = () => doc._source.x % g === 0 && doc._source.y % g === 0;
  // Foundry drops the corners of a way that touches a map region (every fighter has one here: Gambit's
  // opportunity attacks) and goes straight: into a wall, or through a foe or a fire the plan went round. Leg
  // by leg, then: a straight one has no corners to lose.
  const ends = corners([{ x: path[0].i * g, y: path[0].j * g, elevation: z0 }, ...points]);
  const drawn = doc.object?.createTerrainMovementPath?.([
    { x: doc._source.x, y: doc._source.y, elevation: z0 },
    ...points,
  ]);
  const keeps = (n: number) =>
    drawn?.some?.((p: any) => p.x === points[n - 1].x && p.y === points[n - 1].y);
  if (ends.length < 2 || !drawn || ends.every(keeps)) await go(points);
  else
    for (let k = 0, from = 0; k < ends.length; from = ends[k++]) {
      await go(points.slice(from, ends[k]));
      const p = points[ends[k] - 1];
      if (doc._source.x !== p.x || doc._source.y !== p.y || (upright && fallen())) break;
    }
  if (upright && fallen()) return Math.max(0, here()) * gr.ft;
  // Foundry redraws a way that crosses map regions before it checks it against walls (every fighter has
  // one here: Gambit's opportunity attacks), and can bend it into a corner the plan went round: a goblin
  // on its way behind a wall stopped in front of it (2026-12-30). Then on, square by square. A walk
  // stopped for any other reason (a trap, a creature that holds it) stays stopped.
  const cut = here();
  const stopped = Boolean(doc.movement?.constrained);
  const spot = (k: number) => [
    { x: path[k].i * g, y: path[k].j * g, elevation: points[Math.max(0, k - 1)]?.elevation ?? z0 },
  ];
  // Stopped between squares, on the very last one too: onto the square of its way that it had reached.
  if (cut >= 0 && !onSquare())
    await go(spot(cut), { constrainOptions: { ignoreWalls: true, ignoreTokens: true } });
  if (stopped && cut >= 0) {
    for (let k = cut + 1; k < path.length && onSquare() && here() === k - 1; k++) await go(spot(k));
  }
  const at = here();
  const end =
    at >= 0 ? path[at] : { i: Math.round(doc._source.x / g), j: Math.round(doc._source.y / g) };
  // What it took of its movement: more than the squares it crossed, over difficult ground.
  const spent = gr.field.steps.get(key(end)) ?? path.length - 1;
  const squares = Math.max(0, spent - (gr.field.steps.get(key(path[0])) ?? 0));
  return Math.round(withHeight(squares, z0, heightOf(doc))) * gr.ft;
}

/** Whether nobody in `watchers` has a line of sight to it where it stands now. */
export function isUnseen(doc: any, watchers: any[]): boolean {
  const gr = groundOf(doc);
  if (!gr) return false;
  const g = gr.g;
  const at = { i: Math.round(doc._source.x / g), j: Math.round(doc._source.y / g) };
  return unseenAt(gr, at, watchers);
}

/** As near to height `z` as `budget` squares of movement take it. */
const within = (gr: Ground, z: number, budget: number): number =>
  Math.min(gr.motion.z + budget * 5, Math.max(gr.motion.z - budget * 5, z));

/** Whether flanking is worth anything at this table: Midi QoL's rule is on, on a square grid. */
function flankingOn(scene: any): boolean {
  if (Number(scene?.grid?.type) !== 1) return false;
  try {
    const rule = (game.settings.get("midi-qol", "ConfigSettings") as any)?.optionalRules
      ?.checkFlanking;
    return Boolean(rule && rule !== "off");
  } catch {
    return false;
  }
}

const HELPLESS = ["incapacitated", "stunned", "paralyzed", "unconscious", "petrified", "dead"];
const canAct = (t: any): boolean =>
  Number(t.actor?.system?.attributes?.hp?.value) > 0 &&
  !HELPLESS.some((s) => t.actor.statuses?.has?.(s));

/** How far it strikes with what it has in hand, in squares. */
const reachOf = (t: any, ft: number): number =>
  Math.max(
    1,
    ...[...(t.actor?.items ?? [])]
      .filter(
        (i: any) =>
          i.type === "weapon" && (i.system?.equipped || i.system?.type?.value === "natural"),
      )
      .map((i: any) =>
        Math.floor(
          (Number(i.system?.range?.reach) || (i.system?.properties?.has?.("rch") ? 10 : 5)) / ft,
        ),
      ),
  );

/**
 * The square nearest on foot, within `budget` squares of movement, from which it has `other` between itself
 * and a friend, and to which it gets without leaving anyone's reach. Null: none, or no use here.
 */
export function flankSquare(
  gr: Ground,
  other: any,
  budget: number,
): { cell: Cell; steps: number } | null {
  const { doc, g } = gr;
  if (!flankingOn(doc.parent) || !(Number(doc.disposition) * Number(other.disposition) < 0))
    return null;
  const space = (t: any): Space => {
    const s = stands(t);
    const whole = (n: number) => Math.max(1, Math.round(n));
    return {
      i: Math.round(s.x / g),
      j: Math.round(s.y / g),
      w: whole(s.width),
      h: whole(s.height),
    };
  };
  const foe = space(other);
  const seen = [...(doc.parent.tokens ?? [])].filter(
    (t: any) => t.id !== doc.id && !t.hidden && t.actor && canAct(t),
  );
  // Level with it: nobody flanks a flier from the ground below.
  const level = (t: any) => Math.abs(heightOf(t) - heightOf(other)) < 5;
  const friends = seen
    .filter(
      (t: any) =>
        Number(t.disposition) === Number(doc.disposition) &&
        !isForceToken(t) &&
        // Who is flanked is no help in flanking (Midi's "no conga").
        !t.actor.statuses?.has?.("flanked") &&
        level(t) &&
        apart(space(t), foe) === 1 &&
        !wallBetween(t, other),
    )
    .map(space);
  if (!friends.length) return null;
  const free = doc.actor?.effects?.some?.((e: any) => e.name === "Disengage" && !e.disabled);
  const watchers = free
    ? []
    : seen
        .filter((t: any) => Number(t.disposition) * Number(doc.disposition) < 0)
        .map((t: any) => ({ space: space(t), reach: reachOf(t, gr.ft) }));
  const mine = space(doc);
  for (const [n, c] of gr.field.cells.entries()) {
    const steps = gr.field.steps.get(key(c)) ?? Infinity;
    if (steps > budget || (n > 0 && !gr.stand(c))) continue;
    const here = { ...mine, i: c.i, j: c.j };
    if (apart(here, foe) !== 1 || !friends.some((f) => flanks(here, f, foe))) continue;
    if (!strikes(gr, c, other, gr.ft, true)) continue;
    if (provokes(wayTo(gr.field, c), mine, watchers)) continue;
    return { cell: c, steps };
  }
  return null;
}

/**
 * Before a blow: step round to flank `other`, if that is open. `thrifty`: only when it takes no more movement
 * than walking up does, for one that means to move on afterwards. Returns the feet walked.
 */
export async function walkToFlank(
  doc: any,
  other: any,
  speedFt: number,
  thrifty: boolean,
): Promise<number> {
  const gr = groundOf(doc);
  if (!gr) return 0;
  const to = flankSquare(gr, other, Math.floor(speedFt / gr.ft));
  if (!to || !to.steps) return 0;
  if (thrifty && to.steps * gr.ft > (feetToStrike(gr, other, gr.ft, true) ?? 0)) return 0;
  const z = strikeHeight(gr, to.cell, other, gr.ft) ?? gr.motion.z;
  // Height takes movement too: not where the climb would leave it short.
  if (withHeight(to.steps, gr.motion.z, z) * gr.ft > speedFt) return 0;
  const feetGone = await walk(gr, wayTo(gr.field, to.cell), z);
  log(`${doc.name}: goes round to flank ${other.name} (${feetGone} ft)`);
  return feetGone;
}

/**
 * Walk toward `other` until it can be struck, as far as `speedFt` allows; with no way there, as near
 * as it can get. Returns the feet walked.
 */
export async function walkToStrike(
  doc: any,
  other: any,
  o: { rangeFt: number; melee: boolean; speedFt: number },
): Promise<number> {
  const gr = groundOf(doc);
  if (!gr) return 0;
  const budget = Math.floor(o.speedFt / gr.ft);
  const goal = nearestGood(gr.field, gr.stand, (c) => strikes(gr, c, other, o.rangeFt, o.melee));
  const near = (c: Cell): number =>
    strikeHeight(gr, c, other, Math.max(5, o.rangeFt)) ?? gr.motion.z;
  const target = goal
    ? goal.cell
    : bestWithin(gr.field, budget, gr.stand, (c) => feet(gr, c, other, near(c)));
  return walk(
    gr,
    cut(wayTo(gr.field, target), budget, gr.stand, gr.field),
    within(gr, near(target), budget),
  );
}

/**
 * Walk away from `other`: the farthest square from it within `speedFt`, of those from which `keep` can
 * still be struck when it means to attack afterwards. Returns the feet walked.
 */
export async function walkAway(
  doc: any,
  other: any,
  speedFt: number,
  keep?: { target: any; rangeFt: number; melee: boolean },
): Promise<number> {
  const gr = groundOf(doc);
  if (!gr) return 0;
  const budget = Math.floor(speedFt / gr.ft);
  const fits = (c: Cell) =>
    gr.stand(c) && (!keep || strikes(gr, c, keep.target, keep.rangeFt, keep.melee));
  // A flier gets away upwards too, but no higher than it can still strike from.
  const up = within(gr, gr.motion.high, budget);
  const height = (c: Cell): number => {
    if (!gr.free(c)) return gr.motion.z;
    for (let z = up; keep && z > gr.motion.low; z -= 5)
      if (feet(gr, c, keep.target, z) <= keep.rangeFt) return z;
    return keep ? gr.motion.z : up;
  };
  const target = bestWithin(gr.field, budget, fits, (c) => -feet(gr, c, other, height(c)));
  return walk(gr, cut(wayTo(gr.field, target), budget, gr.stand, gr.field), height(target));
}

/**
 * Where to come out of a teleport of up to `rangeFt`: beside `other`, away from the rest of `foes`; without
 * `other`, as far from all of them as it gets, out of their sight for preference. Only where it can see, and
 * nowhere dangerous. Null: no such place.
 */
export function landingSpot(
  doc: any,
  other: any | null,
  rangeFt: number,
  foes: any[],
): { x: number; y: number } | null {
  const gr = groundOf(doc, 1);
  if (!gr) return null;
  const here = gr.field.cells[0];
  const far = Math.min(40, Math.floor(rangeFt / gr.ft));
  const rest = foes.filter((f) => f.id !== other?.id);
  const sight = (CONFIG as any).Canvas?.polygonBackends?.sight;
  const spots: { c: Cell; worth: number }[] = [];
  for (let di = -far; di <= far; di++)
    for (let dj = -far; dj <= far; dj++) {
      const c = { i: here.i + di, j: here.j + dj };
      if ((!di && !dj) || c.i < 0 || c.j < 0 || !gr.stand(c)) continue;
      if (other && !strikes(gr, c, other, gr.ft, true)) continue;
      const near = rest.length ? Math.min(...rest.map((f) => feet(gr, c, f))) : 0;
      const hid = !other && near > gr.ft * 2 && unseenAt(gr, c, foes) ? 30 : 0;
      // Of equal places the nearest: no further than it has to.
      spots.push({ c, worth: near + hid - Math.max(Math.abs(di), Math.abs(dj)) / 100 });
    }
  spots.sort((a, b) => b.worth - a.worth);
  const seen = spots.find(
    ({ c }) =>
      !sight?.testCollision?.(gr.centre(here), gr.centre(c), { type: "sight", mode: "any" }),
  );
  return seen ? { x: seen.c.i * gr.g, y: seen.c.j * gr.g } : null;
}

/** How high a flier goes to be out of everyone's reach below. */
const PERCH_FT = 20;

/**
 * A flier with movement left rises out of reach, unless someone stands next to it, who would strike as it
 * leaves. Returns the feet risen.
 */
export async function riseUp(doc: any, foes: any[], leftFt: number): Promise<number> {
  const gr = groundOf(doc, 1);
  if (!gr?.motion.fly || leftFt < gr.ft || !foes.length) return 0;
  const here = gr.field.cells[0];
  if (foes.some((f) => feet(gr, here, f) <= 10)) return 0;
  const want = Math.min(gr.motion.high, gr.motion.low + PERCH_FT);
  const z = within(gr, want, Math.floor(leftFt / gr.ft));
  return z > gr.motion.z ? walk(gr, [here], z) : 0;
}

/** Whether nobody in `watchers` has a line of sight to a creature of this size standing on `c`. */
function unseenAt(gr: Ground, c: Cell, watchers: any[]): boolean {
  const sight = (CONFIG as any).Canvas?.polygonBackends?.sight;
  if (!sight?.testCollision) return false;
  const here = gr.centre(c);
  return watchers.every((t) => {
    const s = stands(t);
    const eye = { x: s.x + (s.width * gr.g) / 2, y: s.y + (s.height * gr.g) / 2 };
    return sight.testCollision(eye, here, { type: "sight", mode: "any" });
  });
}

/**
 * Feet to the nearest square where none of `watchers` can see it, 0 when it stands on one, null when
 * there is none within `limitFt`. 2024 rules: one hides out of every enemy's line of sight, not in
 * front of them (goblins used to vanish in the open, 2026-12-23).
 */
export function feetToCover(gr: Ground, watchers: any[], limitFt: number): number | null {
  const at = nearestGood(
    gr.field,
    gr.stand,
    (c) => (gr.field.steps.get(key(c)) ?? Infinity) * gr.ft <= limitFt && unseenAt(gr, c, watchers),
  );
  return at ? at.steps * gr.ft : null;
}

/** Walk out of the sight of `watchers`; returns the feet walked, or null with no such place in reach. */
export async function walkToCover(
  doc: any,
  watchers: any[],
  speedFt: number,
): Promise<number | null> {
  const gr = groundOf(doc);
  if (!gr) return null;
  const at = nearestGood(
    gr.field,
    gr.stand,
    (c) => (gr.field.steps.get(key(c)) ?? Infinity) * gr.ft <= speedFt && unseenAt(gr, c, watchers),
  );
  if (!at) return null;
  return at.steps ? walk(gr, wayTo(gr.field, at.cell)) : 0;
}

/** Whether a creature of `w` by `h` squares standing on `c` touches the edge of the map. */
export function atEdge(
  c: Cell,
  w: number,
  h: number,
  g: number,
  r: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    c.i * g <= r.x + 1 ||
    c.j * g <= r.y + 1 ||
    (c.i + w) * g >= r.x + r.width - 1 ||
    (c.j + h) * g >= r.y + r.height - 1
  );
}

/** Far enough to find the way off any map a fight is on. */
const WAY_OUT = 200;

/**
 * The way off the map: the walk to the nearest square at its edge, around walls and enemies, or null
 * when there is none (shut in, or cut off). Creatures used to run straight at the nearest edge and
 * stop at the first wall, and the fight went on around them.
 */
function wayOut(doc: any): { gr: Ground; path: Cell[] } | null {
  const gr = groundOf(doc, WAY_OUT);
  if (!gr) return null;
  const s = doc.parent;
  const r = s.dimensions?.sceneRect ?? { x: 0, y: 0, width: s.width, height: s.height };
  const { w, h } = size(doc);
  const at = nearestGood(gr.field, gr.stand, (c) => atEdge(c, w, h, gr.g, r));
  return at ? { gr, path: wayTo(gr.field, at.cell) } : null;
}

export const canGetAway = (doc: any): boolean => wayOut(doc) !== null;

/** Whether it can walk up to any of these creatures, however far it is. */
export function canReachAny(doc: any, others: any[]): boolean {
  const gr = groundOf(doc, WAY_OUT);
  return !gr || others.some((o) => feetToStrike(gr, o, gr.ft, true) !== null);
}

/** Run for the edge: the feet still to go after this walk (0 = there), or null with no way out. */
export async function runForEdge(doc: any, speedFt: number): Promise<number | null> {
  const out = wayOut(doc);
  if (!out) return null;
  const { gr, path } = out;
  const walked = await walk(gr, cut(path, Math.floor(speedFt / gr.ft), gr.stand, gr.field));
  return Math.max(0, (gr.field.steps.get(key(path.at(-1)!)) ?? path.length - 1) * gr.ft - walked);
}

/** The same for a player's own token, or a token named by id, from another client's script. */
export async function battleWalk(o: {
  tokenId: string;
  targetId: string;
  away?: boolean;
  rangeFt?: number;
  melee?: boolean;
  speedFt: number;
}): Promise<number> {
  const scene = (globalThis as any).canvas?.scene;
  const doc = scene?.tokens?.get?.(o.tokenId);
  const other = scene?.tokens?.get?.(o.targetId);
  if (!doc || !other) return 0;
  return o.away
    ? walkAway(doc, other, o.speedFt)
    : walkToStrike(doc, other, {
        rangeFt: o.rangeFt ?? 5,
        melee: o.melee ?? true,
        speedFt: o.speedFt,
      });
}
