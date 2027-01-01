// The party controller in a player's own client (user, 2026-12-22), for that player's own token:
// what the party has seen comes from this character's sight, moves are this player's own (walls and
// doors apply), and nothing leaves the scene's bounds. The leader's step: a creature newly in view →
// stop and say so; else the best goal — an unexplored frontier or the near side of a closed door —
// by steps and progress toward the heading, walked up to `maxSteps` squares ("door" on arrival);
// nothing left → an unsearched stretch of wall toward the heading ("search"); else "done".
// A follower's step: walk to its marching place on the leader's trail.

import { nearestFree, overlaps, stands } from "../reach";
import { type Heading, extendTrail, marchingSlots } from "./explore";
import { fieldFrom, wayTo } from "./field";
import { terrainOf } from "./terrain";
import { type Cell, type Grid, distances, key, neighbours, route } from "./grid";

const SIGHT_SQUARES = 12;
const CONTACT_SQUARES = 10;
const SEARCH_SQUARES = 3;

const C = () => (globalThis as any).canvas;
const W = () => (globalThis as any).CONST?.WALL_DOOR_TYPES ?? { NONE: 0, DOOR: 1, SECRET: 2 };
const DS = () => (globalThis as any).CONST?.WALL_DOOR_STATES ?? { CLOSED: 0, OPEN: 1, LOCKED: 2 };

interface Frame {
  g: number;
  x0: number;
  y0: number;
  cols: number;
  rows: number;
}

function frame(scene: any): Frame {
  const g = Number(scene.grid?.size) || 100;
  const r = scene.dimensions?.sceneRect ?? { x: 0, y: 0, width: scene.width, height: scene.height };
  return { g, x0: r.x, y0: r.y, cols: Math.floor(r.width / g), rows: Math.floor(r.height / g) };
}

const centreOf = (f: Frame, c: Cell) => ({
  x: f.x0 + c.i * f.g + f.g / 2,
  y: f.y0 + c.j * f.g + f.g / 2,
});
const topLeft = (f: Frame, c: Cell) => ({ x: f.x0 + c.i * f.g, y: f.y0 + c.j * f.g });
const cellOf = (f: Frame, doc: any): Cell => {
  const at = stands(doc);
  return { i: Math.round((at.x - f.x0) / f.g), j: Math.round((at.y - f.y0) / f.g) };
};

/** The same ground, with the squares this creature knows to be dangerous closed to it (but not once in one). */
function safeGrid(doc: any, f: Frame, grid: Grid): Grid {
  const land = terrainOf(doc, (c) => centreOf(f, c));
  const bad = (c: Cell) => Boolean(land.danger(c)) || land.cost(c) === Infinity;
  return { ...grid, blocked: (a, b) => grid.blocked(a, b) || (bad(b) && !bad(a)) };
}

// One grid per scene; a step's answer is cached until a wall or door changes.
let cached: { scene: string; grid: Grid; edges: Map<string, boolean> } | null = null;
Hooks.on("updateWall", () => (cached = null));
Hooks.on("createWall", () => (cached = null));
Hooks.on("deleteWall", () => (cached = null));

function gridOf(scene: any): Grid {
  const hit = cached;
  if (hit && hit.scene === scene.id) return hit.grid;
  const f = frame(scene);
  const backend = (CONFIG as any).Canvas?.polygonBackends?.move;
  const edges = new Map<string, boolean>();
  const grid: Grid = {
    cols: f.cols,
    rows: f.rows,
    blocked(a, b) {
      const k = key(a) < key(b) ? `${key(a)}|${key(b)}` : `${key(b)}|${key(a)}`;
      let v = edges.get(k);
      if (v === undefined) {
        v = Boolean(
          backend?.testCollision?.(centreOf(f, a), centreOf(f, b), { type: "move", mode: "any" }),
        );
        edges.set(k, v);
      }
      return v;
    },
  };
  cached = { scene: scene.id, grid, edges };
  return grid;
}

// What this client's character has seen, per scene; the creatures it has already stopped for.
const seen = new Map<string, Set<string>>();
const met = new Set<string>();
const searched = new Set<string>();
const skipped = new Set<string>();
/** Frontier cells already walked to (or as near as someone standing there allowed): not goals again. */
const tried = new Set<string>();
/** Goal (a door's id or a cell) → walks toward it that moved nobody. */
const failed = new Map<string, number>();
/** A goal is set aside after this many failed walks, and all are tried again this many times over. */
const FAILS = 3;
let secondLooks = 0;
const SECOND_LOOKS = 2;

function look(scene: any, doc: any): Set<string> {
  const f = frame(scene);
  const set = seen.get(scene.id) ?? new Set<string>();
  seen.set(scene.id, set);
  const me = cellOf(f, doc);
  const eye = centreOf(f, me);
  const sight = (CONFIG as any).Canvas?.polygonBackends?.sight;
  for (let i = me.i - SIGHT_SQUARES; i <= me.i + SIGHT_SQUARES; i++)
    for (let j = me.j - SIGHT_SQUARES; j <= me.j + SIGHT_SQUARES; j++) {
      if (i < 0 || j < 0 || i >= f.cols || j >= f.rows) continue;
      const k = `${i},${j}`;
      if (set.has(k)) continue;
      const blocked = sight?.testCollision?.(eye, centreOf(f, { i, j }), {
        type: "sight",
        mode: "any",
      });
      if (!blocked) set.add(k);
    }
  return set;
}

/** The two cells either side of a door's midpoint (the one nearer `from` first). */
function doorSides(f: Frame, w: any, from: Cell): [Cell, Cell] {
  const [x0, y0, x1, y1] = w.c;
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const len = Math.hypot(x1 - x0, y1 - y0) || 1;
  const nx = -(y1 - y0) / len;
  const ny = (x1 - x0) / len;
  const at = (s: number): Cell => ({
    i: Math.floor((mx + nx * s * f.g * 0.5 - f.x0) / f.g),
    j: Math.floor((my + ny * s * f.g * 0.5 - f.y0) / f.g),
  });
  const a = at(1);
  const b = at(-1);
  const d = (c: Cell) => Math.hypot(c.i - from.i, c.j - from.j);
  return d(a) <= d(b) ? [a, b] : [b, a];
}

const HEAD: Record<Heading, Cell> = {
  north: { i: 0, j: -1 },
  south: { i: 0, j: 1 },
  east: { i: 1, j: 0 },
  west: { i: -1, j: 0 },
  "north-east": { i: 1, j: -1 },
  "north-west": { i: -1, j: -1 },
  "south-east": { i: 1, j: 1 },
  "south-west": { i: -1, j: 1 },
};

function myToken(tokenId?: string): any | null {
  if (tokenId) return C()?.scene?.tokens?.get?.(tokenId) ?? null;
  const user = game.user;
  const mine = (C()?.tokens?.placeables ?? []).filter((t: any) =>
    t.actor?.testUserPermission?.(user, "OWNER"),
  );
  return (mine.find((t: any) => t.actor?.id === user?.character?.id) ?? mine[0])?.document ?? null;
}

/** Walk along `path` (cells), at most `max` steps, ending on a free square. Returns squares walked. */
async function walkPath(doc: any, f: Frame, path: Cell[], max: number): Promise<number> {
  const steps = path.slice(1, max + 1);
  if (!steps.length) return 0;
  const last = topLeft(f, steps.at(-1)!);
  const free = nearestFree(doc, last);
  const points = steps.slice(0, -1).map((c) => topLeft(f, c));
  if (free) points.push(free);
  if (!points.length) return 0;
  const before = { x: doc._source.x, y: doc._source.y };
  await Promise.race([
    doc.move(points.map((p) => ({ x: p.x, y: p.y }))),
    new Promise((r) => setTimeout(r, 15_000)),
  ]);
  return Math.round(
    Math.max(Math.abs(doc._source.x - before.x), Math.abs(doc._source.y - before.y)) / f.g,
  );
}

/** Whether another token stands on this cell. */
function occupied(scene: any, f: Frame, c: Cell, exceptId: string): boolean {
  const p = topLeft(f, c);
  const box = { x: p.x, y: p.y, width: 1, height: 1 };
  return [...(scene.tokens ?? [])].some(
    (t: any) => t.id !== exceptId && overlaps(box, stands(t), f.g),
  );
}

/** A started combat on this scene: exploring stops (moves are turns now). */
function fightOn(scene: any): boolean {
  return Boolean(game.combats?.some((c: any) => c.started && c.scene?.id === scene?.id));
}

export type StepResult =
  | { kind: "fight" }
  /** A walk that moved nobody: what it was after, and what was in the way. Try again shortly. */
  | { kind: "blocked"; why: string; trail: Cell[] }
  | {
      kind: "contact";
      creatures: { id: string; name: string; disposition: number; squares: number }[];
    }
  | { kind: "walk"; squares: number; to: Cell; trail: Cell[] }
  | { kind: "door"; wallId: string; state: "closed" | "locked"; direction: string; trail: Cell[] }
  | { kind: "search"; at: Cell; trail: Cell[] }
  | { kind: "done"; trail: Cell[] }
  | { kind: "error"; reason: string };

const trail: Cell[] = [];

function compass(from: Cell, to: Cell): string {
  const a = ((Math.atan2(to.j - from.j, to.i - from.i) * 180) / Math.PI + 360) % 360;
  return ["east", "south-east", "south", "south-west", "west", "north-west", "north", "north-east"][
    Math.round(a / 45) % 8
  ];
}

/** The leader's next step. */
export async function leaderStep(
  opts: { heading?: Heading; maxSteps?: number; pull?: number; tokenId?: string } = {},
): Promise<StepResult> {
  const doc = myToken(opts.tokenId);
  const scene = C()?.scene;
  if (!doc || !scene) return { kind: "error", reason: "no token of mine on this scene" };
  if (fightOn(scene)) return { kind: "fight" };
  const f = frame(scene);
  const grid = safeGrid(doc, f, gridOf(scene));
  const me = cellOf(f, doc);
  if (!trail.length || key(trail.at(-1)!) !== key(me)) trail.push(me);
  const view = look(scene, doc);
  // A square one can step into is known from here, whether or not its centre is in a clear line of
  // sight: otherwise two squares beside a wall stay "unexplored" for ever and the leader paces
  // between them (2026-12-22).
  for (const n of neighbours(grid, me)) view.add(key(n));
  tried.add(key(me));

  // A creature newly in view stops the party: shown on this client and in an unbroken line of sight
  // (a GM client shows every token; nothing is "in view" through a wall).
  const eyeOf = centreOf(f, me);
  const sightLine = (CONFIG as any).Canvas?.polygonBackends?.sight;
  const fresh = (C()?.tokens?.placeables ?? [])
    .filter(
      (t: any) =>
        t.visible &&
        !sightLine?.testCollision?.(eyeOf, t.center, { type: "sight", mode: "any" }) &&
        !t.document.hidden &&
        t.actor &&
        !t.actor.hasPlayerOwner &&
        // A chest is no one to talk to (a Bard wished one well, 2026-12-31).
        Number(t.actor.system?.attributes?.hp?.max) > 0 &&
        !met.has(t.id) &&
        Math.max(Math.abs(t.document.x - doc.x), Math.abs(t.document.y - doc.y)) / f.g <=
          CONTACT_SQUARES,
    )
    .map((t: any) => ({
      id: t.id,
      name: t.document.displayName >= 30 ? t.name : "an unknown creature",
      disposition: Number(t.document.disposition),
      squares: Math.round(
        Math.max(Math.abs(t.document.x - doc.x), Math.abs(t.document.y - doc.y)) / f.g,
      ),
    }));
  if (fresh.length) {
    for (const c of fresh) met.add(c.id);
    return { kind: "contact", creatures: fresh };
  }

  const reach = distances(grid, me);
  const h = opts.heading ? HEAD[opts.heading] : null;
  const pull = opts.pull ?? 1.5;
  const progress = (c: Cell) => (h ? (c.i - me.i) * h.i + (c.j - me.j) * h.j : 0);
  type Goal = { cell: Cell; score: number; door?: any; far?: Cell };
  const goals: Goal[] = [];
  // Frontiers: seen, reachable cells that border unseen ones.
  for (const k of reach.keys()) {
    if (!view.has(k)) continue;
    const [i, j] = k.split(",").map(Number);
    const c = { i, j };
    if (tried.has(k)) continue;
    if (neighbours(grid, c).some((n) => !view.has(key(n))))
      goals.push({ cell: c, score: (reach.get(k) ?? 0) - pull * progress(c) });
  }
  // Closed doors this character knows of, reachable on its side, leading somewhere unreached.
  for (const w of scene.walls ?? []) {
    if (w.door !== W().DOOR || w.ds === DS().OPEN || skipped.has(w.id)) continue;
    const [near, far] = doorSides(f, w, me);
    if (!reach.has(key(near)) || reach.has(key(far))) continue;
    goals.push({
      cell: near,
      far,
      door: w,
      score: (reach.get(key(near)) ?? 0) - pull * progress(far) - 1,
    });
  }
  goals.sort((a, b) => a.score - b.score);
  const goalKey = (x: Goal) => (x.door ? String(x.door.id) : key(x.cell));
  const best = goals.find((x) => (failed.get(goalKey(x)) ?? 0) < FAILS);
  // Everything else is done: what a walk failed to reach before may be free now.
  if (!best && goals.length && secondLooks < SECOND_LOOKS) {
    secondLooks++;
    failed.clear();
    return {
      kind: "blocked",
      why: "looking again at what could not be reached",
      trail: [...trail],
    };
  }
  if (best) {
    // At the door, or right beside its square when someone else stands on it.
    const atDoor =
      key(best.cell) === key(me) ||
      (Math.max(Math.abs(best.cell.i - me.i), Math.abs(best.cell.j - me.j)) <= 1 &&
        !grid.blocked(me, best.cell) &&
        occupied(scene, f, best.cell, doc.id));
    if (best.door && atDoor) {
      return {
        kind: "door",
        wallId: best.door.id,
        state: best.door.ds === DS().LOCKED ? "locked" : "closed",
        direction: compass(me, best.far!),
        trail: [...trail],
      };
    }
    // Around the others where there is a way, else straight through (someone may step aside).
    const strangers = [...(scene.tokens ?? [])].filter(
      (t: any) => t.id !== doc.id && !t.hidden && !t.actor?.hasPlayerOwner,
    );
    const clear = (c: Cell) => {
      const p = topLeft(f, c);
      return !strangers.some((t: any) => overlaps({ ...p, width: 1, height: 1 }, stands(t), f.g));
    };
    const around = fieldFrom(grid, me, Infinity, clear);
    const path = around.steps.has(key(best.cell))
      ? wayTo(around, best.cell)
      : route(grid, me, best.cell);
    if (path) {
      // After a failed walk, shorter ones: as far as the way is open.
      const misses = failed.get(goalKey(best)) ?? 0;
      const most = Math.max(1, Math.floor((opts.maxSteps ?? 6) / (misses + 1)));
      const squares = await walkPath(doc, f, path, most);
      // Walked as far as this goal goes (or not at all): someone may stand on it, so do not come back.
      if (!best.door && squares && path.length - 1 <= most) tried.add(key(best.cell));
      const now = cellOf(f, doc);
      trail.splice(0, trail.length, ...extendTrail(trail, path, now));
      if (squares) {
        failed.delete(goalKey(best));
        return { kind: "walk", squares, to: now, trail: [...trail] };
      }
      failed.set(goalKey(best), misses + 1);
      const what = (x: Goal) =>
        `${x.door ? "door" : "edge"} ${key(x.cell)} (score ${Math.round(x.score * 10) / 10})`;
      return {
        kind: "blocked",
        why: `no step from ${key(me)} toward ${what(best)} by ${path.slice(0, 4).map(key).join(" > ")}; next goals: ${
          goals
            .filter((x) => x !== best)
            .slice(0, 3)
            .map(what)
            .join(", ") || "none"
        }`,
        trail: [...trail],
      };
    }
  }

  // Nothing left to explore: search walls, nearest unsearched first, toward the heading.
  const walls = [...reach.keys()]
    .map((k) => {
      const [i, j] = k.split(",").map(Number);
      return { i, j };
    })
    .filter(
      (c) =>
        !searched.has(key(c)) &&
        c.i > 0 &&
        c.j > 0 &&
        c.i < f.cols - 1 &&
        c.j < f.rows - 1 &&
        neighbours(grid, c).length < 8,
    )
    .sort(
      (a, b) =>
        (reach.get(key(a)) ?? 0) -
        pull * progress(a) -
        ((reach.get(key(b)) ?? 0) - pull * progress(b)),
    );
  const spot = walls[0];
  if (spot) {
    for (let i = spot.i - SEARCH_SQUARES; i <= spot.i + SEARCH_SQUARES; i++)
      for (let j = spot.j - SEARCH_SQUARES; j <= spot.j + SEARCH_SQUARES; j++)
        searched.add(`${i},${j}`);
    const path = route(grid, me, spot);
    if (path) await walkPath(doc, f, path, 12);
    const now = cellOf(f, doc);
    trail.splice(0, trail.length, ...extendTrail(trail, path ?? [], now));
    return { kind: "search", at: now, trail: [...trail] };
  }
  return { kind: "done", trail: [...trail] };
}

/** A follower's step: walk to place `slot` (1 = right behind the leader) on the leader's trail. */
export async function followTrail(
  leaderTrail: Cell[],
  slot: number,
  tokenId?: string,
): Promise<number> {
  const doc = myToken(tokenId);
  const scene = C()?.scene;
  if (!doc || !scene || !leaderTrail.length || fightOn(scene)) return 0;
  const f = frame(scene);
  const grid = safeGrid(doc, f, gridOf(scene));
  const target = marchingSlots(leaderTrail, slot).at(-1)!;
  const path = route(grid, cellOf(f, doc), target);
  return path ? walkPath(doc, f, path, 30) : 0;
}

/** A member steps up to a cell (a door's near side), to act there. */
export async function goTo(cell: Cell, tokenId?: string): Promise<number> {
  const doc = myToken(tokenId);
  const scene = C()?.scene;
  if (!doc || !scene || fightOn(scene)) return 0;
  const f = frame(scene);
  const path = route(safeGrid(doc, f, gridOf(scene)), cellOf(f, doc), cell);
  return path ? walkPath(doc, f, path, 30) : 0;
}

/** The state of a door, as this client sees it. */
export function doorState(wallId: string): "open" | "closed" | "locked" | "gone" {
  const w = C()?.scene?.walls?.get?.(wallId);
  if (!w) return "gone";
  return w.ds === DS().OPEN ? "open" : w.ds === DS().LOCKED ? "locked" : "closed";
}

/** Give up on a door the party cannot get through. */
export function skipDoor(wallId: string): void {
  skipped.add(wallId);
}

/** The facts `partyRoles` needs, read from these tokens' sheets (a GM client, or each owner's). */
export function memberFacts(tokenIds: string[]): import("./roles").MemberFacts[] {
  const scene = C()?.scene;
  return tokenIds
    .map((id) => scene?.tokens?.get?.(id))
    .filter((t: any) => t?.actor)
    .map((t: any) => {
      const s = t.actor.system ?? {};
      const skill = (k: string) => Number(s.skills?.[k]?.total ?? s.skills?.[k]?.mod) || 0;
      return {
        id: t.id,
        name: t.name,
        thievesTools: t.actor.items.some(
          (i: any) => i.type === "tool" && i.system?.type?.baseItem === "thief",
        ),
        dex: Number(s.abilities?.dex?.mod) || 0,
        athletics: skill("ath"),
        perception: skill("prc"),
        persuasion: skill("per"),
      };
    });
}

/** Forget everything (a new expedition). */
export function resetParty(): void {
  seen.clear();
  met.clear();
  searched.clear();
  skipped.clear();
  tried.clear();
  failed.clear();
  secondLooks = 0;
  trail.length = 0;
}
