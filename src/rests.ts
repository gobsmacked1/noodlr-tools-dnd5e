// Short and long rests with no human Gamemaster at the table (user, 2027-01-01): the bot grants or denies
// them, moves the clock on and gives everyone their due. Never in hostile territory: a fight on, a hostile
// within 60 ft of the party's middle, harm from the surroundings.
// The hours pass for everybody, so everybody on the scene rests, the hostiles too. A player whose character
// is elsewhere in the world, or who would rather stay up, is asked; the clock moves on all the same. Two
// short rests a day, none of them owed; a day without a long rest costs a level of exhaustion, and the sixth
// is death. At one in the morning everyone sleeps, asked or not. Eight hours for every species (user).
// What a rest gives back is dnd5e's business, and Rest Recovery's where it is on. A human Gamemaster who is
// there decides instead, as ever.

import { MODULE_ID, SETTINGS, log, warn } from "./constants";
import { SOCKET } from "./dealings";
import { groundOf } from "./party/battle";
import { refuse } from "./social";
import { calledBy, isForceToken } from "./summons";

export type RestKind = "short" | "long";

/** How near to the party's middle a hostile spoils a rest. */
export const SAFE_FT = 60;
/** Hours between the end of one long rest and the next (2024). */
export const LONG_GAP_H = 16;
/** Short rests a day, unless Rest Recovery sets its own number. */
export const SHORT_RESTS = 2;
/** Everyone presses the button once the party has agreed: that is one rest, not four. */
const SAME_REST_MS = 120_000;
/** How long a player has to say whether they rest too. */
const JOIN_MS = 30_000;
/** When the night's rest comes by itself, and how long until it is tried again, in game time. */
export const NIGHT_HOUR = 1;
export const RETRY_S = 600;
const HOUR = 3600;
const DAY_H = 24;

/** Kept on each character: world times, in seconds. */
export interface RestLog {
  /** When its last long rest ended. */
  long?: number;
  /** When its short rests since then ended. */
  shorts?: number[];
  /** Since when it has gone without a long rest, or without the last level of exhaustion for that. */
  awake?: number;
}

export interface Dangers {
  fighting: boolean;
  /** Feet from the party's middle to the nearest hostile still standing; null: none. */
  hostileFt: number | null;
  /** What hurts where one of them stands, or is hurting them. */
  danger: string | null;
  dying: string[];
}

/** Why nobody rests here, or null. Never says what nobody has seen. */
export function unsafe(d: Dangers): string | null {
  if (d.fighting) return "There is a fight on: nobody rests now.";
  if (d.hostileFt !== null && d.hostileFt < SAFE_FT)
    return "This is no safe place to rest: danger is too near. Move on, or deal with it first.";
  if (d.danger) return `Nobody can rest here: ${d.danger}. Find safer ground first.`;
  if (d.dying.length) return `${d.dying.join(", ")} is dying: help comes before rest.`;
  return null;
}

/** Why this creature gets nothing out of such a rest now, or null. `now`: the world's clock. */
export function notDue(
  kind: RestKind,
  c: { hp: number; dead?: boolean; log?: RestLog | null },
  now: number,
  maxShort = SHORT_RESTS,
): string | null {
  if (c.dead) return "dead";
  if (c.hp <= 0) return "unconscious: a rest starts with 1 hit point";
  const at = c.log ?? {};
  // A clock that was set back says nothing about when they slept.
  if (kind === "long") {
    const h = at.long === undefined || at.long > now ? Infinity : (now - at.long) / HOUR;
    return h < LONG_GAP_H
      ? `too soon after the last long rest (${Math.ceil(LONG_GAP_H - h)} h to go)`
      : null;
  }
  return shortsToday(at, now) >= maxShort ? `has had ${maxShort} short rests today already` : null;
}

/** Short rests within the last day and since the last long rest. */
export const shortsToday = (at: RestLog, now: number): number =>
  (at.shorts ?? []).filter((s) => s <= now && now - s < DAY_H * HOUR && s >= (at.long ?? -Infinity))
    .length;

/** What is noted after a rest that ends at `end`. */
export function noted(at: RestLog, kind: RestKind, end: number): RestLog {
  return kind === "long"
    ? { long: end, shorts: [], awake: end }
    : {
        ...at,
        shorts: [...(at.shorts ?? []).filter((s) => end - s < DAY_H * HOUR && s <= end), end],
      };
}

/**
 * Whether a day without a long rest has gone by: `tires` for a level of exhaustion, and what is noted. Once
 * for each time the clock moves, however far: a Gamemaster who skips a month has not kept them awake.
 */
export function weariness(at: RestLog, now: number): { tires: boolean; awake: number } {
  const since = at.awake;
  if (since === undefined || since === null || since > now) return { tires: false, awake: now };
  if (now - since < DAY_H * HOUR) return { tires: false, awake: since };
  const next = since + DAY_H * HOUR;
  return { tires: true, awake: now - next < DAY_H * HOUR ? next : now };
}

const ft = (scene: any): number => Number(scene?.grid?.distance) || 5;
const middle = (t: any) => {
  const g = Number(t.parent?.grid?.size) || 100;
  const s = t._source ?? t;
  return {
    x: Number(s.x) + ((Number(t.width) || 1) * g) / 2,
    y: Number(s.y) + ((Number(t.height) || 1) * g) / 2,
  };
};
const feetApart = (a: { x: number; y: number }, b: { x: number; y: number }, scene: any): number =>
  (Math.hypot(a.x - b.x, a.y - b.y) / (Number(scene?.grid?.size) || 100)) * ft(scene);

const HURTING: [string, string][] = [
  ["burning", "is on fire"],
  ["suffocation", "cannot breathe"],
];

const hpOf = (actor: any): number => Number(actor?.system?.attributes?.hp?.value) || 0;
const restLog = (actor: any): RestLog => actor?.flags?.[MODULE_ID]?.rest ?? {};
const worldNow = (): number => Number(game.time?.worldTime) || 0;
const isDead = (actor: any): boolean =>
  Boolean(actor.statuses?.has?.("dead")) || Number(actor.system?.attributes?.death?.failure) >= 3;

/** The player at the table who plays this character: its own, or an owner who has no character set. */
export function playerOf(actor: any): any | null {
  const on = [...(game.users ?? [])].filter((u: any) => u.active && !u.isGM);
  return (
    on.find((u: any) => u.character?.id === actor?.id) ??
    on.find((u: any) => !u.character && actor?.testUserPermission?.(u, "OWNER")) ??
    null
  );
}

/** One token for each character that is being played, wherever in the world it stands. */
function played(): any[] {
  const out = new Map<string, any>();
  for (const s of game.scenes ?? [])
    for (const t of s.tokens ?? [])
      if (t.actor?.type === "character" && playerOf(t.actor))
        if (!out.has(t.actor.uuid) || s.active) out.set(t.actor.uuid, t);
  return [...out.values()];
}

/** The characters around this one, within 60 ft: whose middle and footing decide whether a place is safe. */
function around(tok: any): any[] {
  const here = middle(tok);
  return [...(tok.parent?.tokens ?? [])].filter(
    (t: any) =>
      t.actor?.type === "character" &&
      t.actor.hasPlayerOwner &&
      (t.id === tok.id || (!t.hidden && feetApart(middle(t), here, t.parent) <= SAFE_FT)),
  );
}

/** Whether a fight is on that concerns these players: on the scene, or with any of their characters in it. */
function fightOn(scene: any): boolean {
  const theirs = new Set(played().map((t) => t.actor.uuid));
  return [...(game.combats ?? [])].some(
    (c: any) =>
      c.started &&
      (c.scene?.id === scene.id || c.combatants?.some?.((x: any) => theirs.has(x.actor?.uuid))),
  );
}

function dangersFor(tok: any): Dangers {
  const scene = tok.parent;
  const party = around(tok);
  const mids = party.map(middle);
  const centre = {
    x: mids.reduce((s, m) => s + m.x, 0) / mids.length,
    y: mids.reduce((s, m) => s + m.y, 0) / mids.length,
  };
  const foes = [...(scene.tokens ?? [])]
    .filter((t: any) => t.actor && Number(t.disposition) === -1 && !t.actor.hasPlayerOwner)
    .filter((t: any) => hpOf(t.actor) > 0)
    .map((t: any) => feetApart(middle(t), centre, scene));
  let danger: string | null = null;
  for (const t of party) {
    const ground = groundOf(t, 1)?.danger;
    const harm = HURTING.find(([s]) => t.actor.statuses?.has?.(s));
    if (ground) danger = `${t.name} stands in ${ground}`;
    else if (harm) danger = `${t.name} ${harm[1]}`;
    if (danger) break;
  }
  return {
    fighting: fightOn(scene),
    hostileFt: foes.length ? Math.min(...foes) : null,
    danger,
    dying: party
      .filter((t) => {
        const death = t.actor.system?.attributes?.death ?? {};
        const stable = t.actor.statuses?.has?.("stable") || Number(death.success) >= 3;
        return hpOf(t.actor) <= 0 && !isDead(t.actor) && !stable;
      })
      .map((t) => String(t.name)),
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The steps that put an actor back as it was before its rest (`was`: its data then). */
export function undoOf(actor: any, was: any): Record<string, unknown>[] {
  const now = actor.toObject();
  const ops: Record<string, unknown>[] = [];
  const data: Record<string, unknown> = {};
  const get = (o: any, path: string) => path.split(".").reduce((x, k) => x?.[k], o);
  for (const path of [
    "system.attributes.hp",
    "system.attributes.hd",
    "system.attributes.death",
    "system.spells",
    "system.resources",
  ]) {
    const old = get(was, path);
    if (old !== undefined && !same(old, get(now, path))) data[path] = old;
  }
  const hunger = get(was, "flags.rest-recovery");
  if (hunger && !same(hunger, get(now, "flags.rest-recovery")))
    data["flags.rest-recovery"] = hunger;
  const kept = get(was, `flags.${MODULE_ID}.rest`) ?? null;
  if (!same(kept, get(now, `flags.${MODULE_ID}.rest`) ?? null))
    data[`flags.${MODULE_ID}.rest`] = kept;
  if (Object.keys(data).length) ops.push({ op: "update", uuid: actor.uuid, data });
  for (const old of was.items ?? []) {
    const item = (now.items ?? []).find((i: any) => i._id === old._id);
    if (!item) {
      ops.push({ op: "create", documentName: "Item", parentUuid: actor.uuid, data: old });
      continue;
    }
    const d: Record<string, unknown> = {};
    for (const path of ["system.uses.spent", "system.hd.spent", "system.quantity"]) {
      const v = get(old, path);
      if (v !== undefined && !same(v, get(item, path))) d[path] = v;
    }
    for (const [id, a] of Object.entries<any>(old.system?.activities ?? {})) {
      const v = a?.uses?.spent;
      if (v !== undefined && !same(v, item.system?.activities?.[id]?.uses?.spent))
        d[`system.activities.${id}.uses.spent`] = v;
    }
    if (Object.keys(d).length)
      ops.push({ op: "update", uuid: `${actor.uuid}.Item.${old._id}`, data: d });
  }
  // dnd5e 6 keeps exhaustion as an effect with a level.
  const tired = (e: any) => (e.statuses ?? []).includes("exhaustion");
  for (const e of was.effects ?? []) {
    const left = (now.effects ?? []).find((x: any) => x._id === e._id);
    if (!left)
      ops.push({ op: "create", documentName: "ActiveEffect", parentUuid: actor.uuid, data: e });
    else if (tired(e) && !same(e.system?.level, left.system?.level))
      ops.push({
        op: "update",
        uuid: `${actor.uuid}.ActiveEffect.${e._id}`,
        data: { "system.level": e.system?.level },
      });
  }
  for (const e of now.effects ?? [])
    if (tired(e) && !(was.effects ?? []).some((x: any) => x._id === e._id))
      ops.push({ op: "delete", uuid: `${actor.uuid}.ActiveEffect.${e._id}` });
  return ops;
}

/** Spend hit dice while a whole one would be of use: an average roll that is not wasted. Creatures roll unseen. */
async function spendHitDice(actor: any): Promise<number> {
  const con = Number(actor.system?.abilities?.con?.mod) || 0;
  const quiet = actor.type === "character" ? {} : { create: false };
  let spent = 0;
  for (let n = 0; n < 20; n++) {
    const { hp, hd } = actor.system.attributes;
    if (!(Number(hd?.value) > 0)) break;
    const size =
      Number(String(hd.largestAvailable ?? hd.denomination ?? 8).replace(/\D/g, "")) || 8;
    const missing = Number(hp.effectiveMax ?? hp.max) - Number(hp.value);
    if (missing < Math.max(1, Math.floor(size / 2) + 1 + con)) break;
    const r = await actor.rollHitDie({}, { configure: false }, quiet);
    if (!r || (Array.isArray(r) && !r.length)) break;
    spent++;
  }
  return spent;
}

/**
 * Until this actor's rest is really over. Rest Recovery takes a rest over from dnd5e and finishes it on its
 * own time: what it gave was missing from the account and from the undo. Both say so with the same hook.
 * Call it before the rest begins.
 */
function restOver(actor: any): Promise<boolean> {
  return new Promise((resolve) => {
    const end = (ok: boolean) => {
      Hooks.off("dnd5e.restCompleted", hook);
      clearTimeout(timer);
      // What listens to the same hook (food eaten, items that are gone) gets a moment.
      setTimeout(() => resolve(ok), ok ? 400 : 0);
    };
    const timer = setTimeout(() => end(false), 15_000);
    const hook = Hooks.on("dnd5e.restCompleted", (a: any) => {
      if (a?.uuid === actor.uuid) end(true);
    });
  });
}

/** Short rests a day at this table: Rest Recovery's number where it has one. */
function maxShorts(): number {
  try {
    if (game.modules.get("rest-recovery")?.active)
      return (
        Number(game.settings.get("rest-recovery", "max-short-rests-per-long-rest")) || SHORT_RESTS
      );
  } catch {
    // An older or newer Rest Recovery without that setting.
  }
  return SHORT_RESTS;
}

/** One creature's rest, carried out by dnd5e (and Rest Recovery). Returns what it gave, in words, or null. */
async function restOne(
  actor: any,
  name: string,
  kind: RestKind,
  hitDice: boolean,
  end: number,
  undo: Record<string, unknown>[],
  summoned: boolean,
  nights = 0,
): Promise<string | null> {
  const was = actor.toObject();
  const hp0 = hpOf(actor);
  let line: string | null = null;
  try {
    if (nights) await feed(actor);
    const dice = kind === "short" && hitDice ? await spendHitDice(actor) : 0;
    const over = restOver(actor);
    const begun = await actor.initiateRest({
      type: kind,
      dialog: false,
      chat: false,
      advanceTime: false,
      advanceBastionTurn: false,
      autoHD: false,
      [MODULE_ID]: true,
    });
    if (begun && (await over)) {
      // Every night of a journey takes a level of exhaustion away; the rest itself was the first.
      const tired = Number(actor.system?.attributes?.exhaustion) || 0;
      if (nights > 1 && tired > 0) await setExhaustion(actor, Math.max(0, tired - (nights - 1)));
      if (actor.type === "character")
        await actor.update({ [`flags.${MODULE_ID}.rest`]: noted(restLog(actor), kind, end) });
      const hp = actor.system.attributes.hp;
      const now = hp0 === Number(hp.value) ? `${hp.value}` : `${hp0} → ${hp.value}`;
      line = `${name} ${now}/${hp.effectiveMax ?? hp.max} hit points${dice ? ` (${dice} hit dice)` : ""}`;
    } else warn(`${name}: dnd5e, or a module, did not carry out the rest`);
  } catch (err) {
    warn(`${name} could not rest:`, err);
  }
  // A steed may be gone by the time anyone undoes this: it would stop the others from being put back.
  if (!summoned) undo.push(...undoOf(actor, was));
  return line;
}

/** Set a level of exhaustion and wait for it: dnd5e writes it to an effect, after the update has come back. */
async function setExhaustion(actor: any, level: number): Promise<void> {
  await actor.update({ "system.attributes.exhaustion": level });
  for (let n = 0; n < 20 && Number(actor.system.attributes.exhaustion) !== level; n++)
    await new Promise((r) => setTimeout(r, 150));
}

/** Food and water were to be had: no hunger, no thirst, and Rest Recovery's days without food forgotten. */
async function feed(actor: any): Promise<void> {
  const ids = [...(actor.effects ?? [])]
    .filter((e: any) => ["malnutrition", "dehydration"].some((s) => e.statuses?.has?.(s)))
    .map((e: any) => e.id);
  if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
  const kept = Object.entries<any>(actor.flags?.["rest-recovery"] ?? {});
  const hungry = kept.filter(([, v]) => Number(v?.starvation) > 0);
  if (hungry.length)
    await actor.update(
      Object.fromEntries(hungry.map(([k]) => [`flags.rest-recovery.${k}.starvation`, 0])),
    );
}

type Answer = "dice" | "keep" | "no";

/** Players asked whether they rest too, by question. */
const joining = new Map<string, { user: string; done: (a: Answer) => void }>();

/** Ask a player whether their character rests. No answer: it does, and keeps its hit dice. */
function askToJoin(user: any, name: string, kind: RestKind, hours: number): Promise<Answer> {
  return new Promise((resolve) => {
    const id = foundry.utils.randomID();
    const done = (a: Answer) => {
      clearTimeout(timer);
      joining.delete(id);
      resolve(a);
    };
    const timer = setTimeout(() => done("keep"), JOIN_MS + 5000);
    joining.set(id, { user: user.id, done });
    game.socket?.emit(SOCKET, { type: "rest-join", id, to: user.id, name, kind, hours });
  });
}

let last: { kind: RestKind; at: number } | null = null;
let busy = false;

interface Asked {
  /** The one who asked has said how: no question for them. Absent: they are asked about their hit dice. */
  hitDice?: boolean;
}

interface Outcome {
  summary: string;
  playerSummary: string;
  undo: Record<string, unknown>[];
}

/** The world rests, asked for by the player of `tok`, if it may: what a verb returns, or a refusal. */
export async function restParty(tok: any, kind: RestKind, o: Asked = {}): Promise<Outcome> {
  if (busy) refuse("The party is settling down to rest already.");
  if (last && last.kind === kind && Date.now() - last.at < SAME_REST_MS)
    refuse(`The party has just taken that ${kind} rest together.`);
  busy = true;
  try {
    return await rest(tok, kind, o);
  } finally {
    busy = false;
  }
}

/** How long such a rest takes at this table: 8 hours and 1, unless dnd5e's rest variant says otherwise. */
function restMinutes(kind: RestKind): number {
  let variant = "normal";
  try {
    variant = String(game.settings.get("dnd5e", "restVariant") || "normal");
  } catch {
    // The setting is dnd5e's own; without it, the usual hours.
  }
  return (
    Number((CONFIG as any).DND5E?.restTypes?.[kind]?.duration?.[variant]) ||
    (kind === "long" ? 480 : 60)
  );
}

const whyNot = (kind: RestKind, actor: any): string | null =>
  notDue(
    kind,
    { hp: hpOf(actor), dead: isDead(actor), log: restLog(actor) },
    worldNow(),
    maxShorts(),
  );

async function rest(tok: any, kind: RestKind, o: Asked): Promise<Outcome> {
  const scene = tok.parent;
  const due = (actor: any) => whyNot(kind, actor);
  const deny = (why: string): never => {
    log(`${kind} rest denied: ${why}`);
    return refuse(why);
  };
  const threat = unsafe(dangersFor(tok));
  if (threat) deny(threat);
  const mine = due(tok.actor);
  if (mine) deny(`${tok.name} cannot take a ${kind} rest: ${mine}.`);

  const minutes = restMinutes(kind);
  // Who else is being played: asked, unless it would do them no good.
  const left: string[] = [];
  const rests = new Map<string, { t: any; dice: boolean }>();
  const others = played().filter((t) => t.actor.uuid !== tok.actor.uuid);
  const askMe = o.hitDice === undefined && kind === "short" ? playerOf(tok.actor) : null;
  const table = [...others, ...(askMe ? [tok] : [])];
  if (!askMe) rests.set(tok.actor.uuid, { t: tok, dice: Boolean(o.hitDice) });
  await Promise.all(
    table.map(async (t) => {
      const no =
        due(t.actor) ??
        (t.parent.id === scene.id ? null : unsafe(dangersFor(t)) && "in no safe place");
      if (no) return void left.push(`${t.name} gets nothing from it: ${no}`);
      const a = await askToJoin(playerOf(t.actor), String(t.name), kind, minutes / 60);
      if (a === "no") left.push(`${t.name} stays up`);
      else rests.set(t.actor.uuid, { t, dice: a === "dice" });
    }),
  );
  if (!rests.has(tok.actor.uuid)) deny(`${tok.name} would rather not rest after all.`);
  // They had half a minute to answer: a fight may have begun.
  const since = unsafe(dangersFor(tok));
  if (since) deny(since);

  return settle(scene, kind, minutes, rests, left, [tok, ...others]);
}

/**
 * The hours go by: `rests` get what they are due, and so does everyone else on the scene but the `known`
 * characters, who have had their say.
 */
async function settle(
  scene: any,
  kind: RestKind,
  minutes: number,
  rests: Map<string, { t: any; dice: boolean }>,
  left: string[],
  known: any[],
): Promise<Outcome> {
  const end = worldNow() + minutes * 60;
  const undo: Record<string, unknown>[] = [];
  const told: string[] = [];
  const jobs = [...rests.values()].map(({ t, dice }) => async () => {
    const line = await restOne(t.actor, String(t.name), kind, dice, end, undo, false);
    told.push(line ?? `${t.name}: the rest failed`);
  });
  // Friend and foe: the hours pass for them too.
  const seen = new Set([...rests.keys(), ...known.map((t) => t.actor.uuid)]);
  let more = 0;
  for (const t of scene.tokens ?? []) {
    const a = t.actor;
    if (!a || !["npc", "character"].includes(a.type) || seen.has(a.uuid) || isForceToken(t))
      continue;
    seen.add(a.uuid);
    if (!(Number(a.system?.attributes?.hp?.max) > 0) || whyNot(kind, a)) continue;
    more++;
    // Hit dice belong to a character's player; a creature has nobody else to spend them.
    jobs.push(async () => {
      await restOne(a, String(t.name), kind, a.type === "npc", end, undo, Boolean(calledBy(t)));
    });
  }
  await allOf(jobs);
  await game.time.advance(minutes * 60);
  last = { kind, at: Date.now() };
  const h = minutes / 60;
  const long = `${Number.isInteger(h) ? h : h.toFixed(1)} hour${h === 1 ? "" : "s"}`;
  const text = `A ${kind} rest: ${long} ${h === 1 ? "goes" : "go"} by. ${[...told, ...left].join("; ")}.`;
  log(`${text} ${more} others on the scene rested`);
  return {
    // Without a number: this reaches the players, and some of those who slept are hidden from them.
    summary: text,
    playerSummary: text,
    undo,
  };
}

/** Eight at a time: one after the other, four people's hit dice alone took half a minute. */
async function allOf(jobs: (() => Promise<void>)[]): Promise<void> {
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) await job();
    }),
  );
}

/** From how far on a move of the clock is a Gamemaster's, and no clock that ticks or round of a fight. */
export const JUMP_S = 600;

/**
 * What it means when a human Gamemaster moves the clock on (user, 2027-01-01): a story's uneventful time, never
 * a punishment. Eight hours or more: everyone has eaten and slept. Less: it does not count against anyone.
 */
export const jumpOf = (dt: number): "slept" | "skipped" | null =>
  dt >= 8 * HOUR ? "slept" : dt >= JUMP_S ? "skipped" : null;

/** "3 days and 4 hours", "9 hours". */
export function spanOf(seconds: number): string {
  const n = (x: number, what: string) => (x ? `${x} ${what}${x === 1 ? "" : "s"}` : "");
  const hours = Math.round(seconds / HOUR);
  return (
    [n(Math.floor(hours / DAY_H), "day"), n(hours % DAY_H, "hour")].filter(Boolean).join(" and ") ||
    "a while"
  );
}

/** That time has gone by already, safely: everyone alive on the scene is fed and has slept. */
export async function restJourney(scene: any, seconds: number): Promise<Outcome> {
  const now = worldNow();
  const nights = Math.max(1, Math.floor(seconds / (DAY_H * HOUR)));
  const undo: Record<string, unknown>[] = [];
  const told: string[] = [];
  const seen = new Set<string>();
  const jobs: (() => Promise<void>)[] = [];
  let more = 0;
  for (const t of scene.tokens ?? []) {
    const a = t.actor;
    if (!a || !["npc", "character"].includes(a.type) || seen.has(a.uuid) || isForceToken(t))
      continue;
    seen.add(a.uuid);
    const pc = a.type === "character";
    // A creature at 0 hit points is dead; a character who was not is on their feet again by now.
    if (!(Number(a.system?.attributes?.hp?.max) > 0) || isDead(a) || (!pc && hpOf(a) <= 0))
      continue;
    // The Gamemaster ran a rest, and that is what moved the clock.
    const at = restLog(a).long;
    if (at !== undefined && at <= now && at >= now - seconds) continue;
    if (!pc) more++;
    jobs.push(async () => {
      const line = await restOne(
        a,
        String(t.name),
        "long",
        false,
        now,
        undo,
        Boolean(calledBy(t)),
        nights,
      );
      if (pc && playerOf(a)) told.push(line ?? `${t.name}: the rest failed`);
    });
  }
  await allOf(jobs);
  const text = `${spanOf(seconds)} ${/^1 \w+$/.test(spanOf(seconds)) ? "goes" : "go"} by without incident. Everyone has eaten and slept.${told.length ? ` ${told.join("; ")}.` : ""}`;
  log(`${text} ${jobs.length} rested, ${more} of them creatures`);
  return { summary: text, playerSummary: text, undo };
}

/** The night's rest, which nobody asked for: `pcs` lie down, those of them who are due one. */
export async function restNight(scene: any, pcs: any[]): Promise<Outcome> {
  if (busy) refuse("The party is settling down to rest already.");
  busy = true;
  try {
    const rests = new Map<string, { t: any; dice: boolean }>();
    const left: string[] = [];
    for (const t of pcs) {
      const no = whyNot("long", t.actor);
      if (no) left.push(`${t.name} gets nothing from it: ${no}`);
      else rests.set(t.actor.uuid, { t, dice: false });
    }
    if (!rests.size) refuse("Nobody is due a long rest.");
    return await settle(scene, "long", restMinutes("long"), rests, left, pcs);
  } finally {
    busy = false;
  }
}

/** The world time at which it last struck `NIGHT_HOUR`, from the calendar's own reading of `now`. */
export function lastNight(
  now: number,
  at: { hour: number; minute: number; second: number },
  days: { hoursPerDay?: number; minutesPerHour?: number; secondsPerMinute?: number } = {},
): number {
  const minute = days.secondsPerMinute || 60;
  const hour = (days.minutesPerHour || 60) * minute;
  const day = (days.hoursPerDay || 24) * hour;
  const into = at.hour * hour + at.minute * minute + at.second;
  return now - ((into - NIGHT_HOUR * hour + day) % day);
}
const inCharge = (): boolean => Boolean(game.modules.get("noodlr")?.api?.host?.inCharge?.());
const kindOf = (x: unknown): RestKind =>
  /long|night|sleep/i.test(String(x ?? "")) ? "long" : "short";
const wantsDice = (x: unknown): boolean => !/^(none|no|false|0)$/i.test(String(x ?? "").trim());

/** What a player asks for in words, through Polly. */
export const restVerb = {
  name: "take_rest",
  audience: "player",
  summary:
    "A short rest (1 hour) or a long rest (8 hours), when the players say they want one. Code decides whether the place is safe and who is due one, asks the other players, moves the clock on for everybody and restores who rested; tell the players what it answers.",
  params: [
    { name: "kind", type: "string", required: true, description: "short or long" },
    {
      name: "hit_dice",
      type: "string",
      description:
        "short rest: none if this player wants to keep their hit dice; else spent as needed",
    },
    {
      name: "character",
      type: "string",
      description: "which of your characters, if you play several",
    },
  ],
  available: (ctx: any) => Boolean(ctx.scene),
  async execute(args: Record<string, unknown>, ctx: any) {
    if (!inCharge()) refuse("Your Gamemaster is here, and decides when you rest: ask them.");
    const owned = [...(ctx.scene?.tokens ?? [])].filter(
      (t: any) => t.actor?.type === "character" && t.actor.testUserPermission(ctx.user, "OWNER"),
    );
    const tok =
      owned.find((t: any) => (ctx.speakers ?? []).some((s: any) => s?.id === t.id)) ??
      owned.find((t: any) => t.actor.id === ctx.user?.character?.id) ??
      owned[0];
    if (!tok) refuse("You have no character on this scene.");
    return restParty(tok, kindOf(args.kind), { hitDice: wantsDice(args.hit_dice) });
  },
};

/** The same from the rest button on a sheet: run by this module only, checked and ledgered like any verb. */
export const restButtonVerb = {
  name: "party_rest",
  audience: "gm",
  hidden: true,
  summary: "A rest asked for with the button on a character's sheet.",
  params: [
    { name: "token", type: "string", required: true, description: "the character's token uuid" },
    { name: "kind", type: "string", required: true, description: "short or long" },
  ],
  async execute(args: Record<string, unknown>) {
    const tok = await (globalThis as any).fromUuid(String(args.token));
    if (!tok?.actor) throw new Error("no such character");
    return restParty(tok, kindOf(args.kind));
  },
};

/** A day without a long rest: one level of exhaustion, in the ledger like anything else. */
export const wearyVerb = {
  name: "no_sleep",
  audience: "gm",
  hidden: true,
  summary: "A character has gone a day without a long rest: one level of exhaustion.",
  params: [{ name: "actor", type: "string", required: true, description: "the actor's uuid" }],
  async execute(args: Record<string, unknown>) {
    const actor = await (globalThis as any).fromUuid(String(args.actor));
    if (actor?.type !== "character") throw new Error("no such character");
    const was = actor.toObject();
    const level = (Number(actor.system?.attributes?.exhaustion) || 0) + 1;
    await setExhaustion(actor, level);
    const undo = undoOf(actor, was);
    const text = `${actor.name} has gone a day without a long rest: exhaustion ${level}.`;
    if (level < deadly()) return { summary: text, playerSummary: text, undo };
    // The last level is death (user, 2027-01-01: the players should know better). dnd5e only counts.
    await actor.update({ "system.attributes.hp.value": 0, "system.attributes.death.failure": 3 });
    await actor.toggleStatusEffect("dead", { active: true, overlay: true });
    const end = `${text} ${actor.name} dies of it.`;
    return {
      summary: end,
      playerSummary: end,
      undo: [
        ...undoOf(actor, was),
        { op: "status", actorUuid: actor.uuid, statusId: "dead", active: false },
      ],
    };
  },
};

/** The level of exhaustion that kills. */
const deadly = (): number => Number((CONFIG as any).DND5E?.conditionTypes?.exhaustion?.levels) || 6;

/** It is one in the morning, or as soon after as it is safe: the whole scene sleeps. Run by this module only. */
export const nightVerb = {
  name: "night_rest",
  audience: "gm",
  hidden: true,
  summary: "One in the morning: everyone on the active scene takes a long rest.",
  params: [],
  async execute() {
    const scene = game.scenes?.active;
    if (!scene) throw new Error("no active scene");
    return restNight(scene, nightPcs(scene));
  },
};

/** The characters being played, those on this scene first; elsewhere only where it is safe to sleep. */
const nightPcs = (scene: any): any[] => {
  const all = played();
  const here = all.filter((t) => t.parent?.id === scene.id);
  return [...here, ...all.filter((t) => t.parent?.id !== scene.id && !unsafe(dangersFor(t)))];
};

/** A human Gamemaster has moved the clock on by a night or more. Run by this module only. */
export const journeyVerb = {
  name: "time_passed",
  audience: "gm",
  hidden: true,
  summary: "A Gamemaster moved the clock on: everyone on the active scene has eaten and slept.",
  params: [{ name: "seconds", type: "number", required: true, description: "how far it moved" }],
  async execute(args: Record<string, unknown>) {
    const scene = game.scenes?.active;
    if (!scene) throw new Error("no active scene");
    return restJourney(scene, Number(args.seconds));
  },
};

/** Whether this client is the hosted bot, in charge or not (noodlr-host marks its browser). */
const isBot = (): boolean => {
  try {
    return globalThis.localStorage?.getItem("noodlr.hostedBot") === "1";
  } catch {
    return false;
  }
};

/** A human Gamemaster moved the clock on by `dt` seconds: nobody is the worse for it. */
async function afterJump(dt: number): Promise<void> {
  const kind = jumpOf(dt);
  if (!kind) return;
  // A rest of dnd5e's own moves the clock a moment before it is done and noted.
  await new Promise((r) => setTimeout(r, 5000));
  const now = worldNow();
  const scene = game.scenes?.active;
  const rested =
    kind === "slept" &&
    Boolean(game.settings.get(MODULE_ID, SETTINGS.journeyRest)) &&
    scene &&
    !fightOn(scene);
  if (rested) {
    const r = await runVerb("time_passed", { seconds: dt }, scene);
    if (r?.ok) await post(String(r.playerSummary || r.summary));
    else warn(`the time that passed gave nobody any rest: ${r?.summary}`);
  }
  // Wherever they are, the hours that were skipped are not held against them.
  for (const a of game.actors ?? []) {
    const awake = a.type === "character" ? restLog(a).awake : undefined;
    if (awake === undefined || awake === null || awake >= now) continue;
    await a.update({
      [`flags.${MODULE_ID}.rest.awake`]: kind === "slept" ? now : Math.min(now, awake + dt),
    });
  }
  if (kind === "slept")
    await game.settings.set(
      MODULE_ID,
      SETTINGS.nightDone,
      lastNight(now, game.time.components, game.time.calendar?.days),
    );
}

const runVerb = (name: string, args: Record<string, unknown>, scene?: any): Promise<any> =>
  game.modules.get("noodlr").api.verbs.run(name, args, { source: MODULE_ID, scene });

const post = (text: string) =>
  ChatMessage.create({ content: `<p>${foundry.utils.escapeHTML(text)}</p>` });

let checking: Promise<void> = Promise.resolve();

/** As the clock moves: who has been up for a day. With a human Gamemaster there it is only noted. */
async function checkWeary(): Promise<void> {
  const now = worldNow();
  const applies = inCharge() && Boolean(game.settings.get(MODULE_ID, SETTINGS.noSleep));
  for (const t of played()) {
    const actor = t.actor;
    if (isDead(actor)) continue;
    const at = restLog(actor);
    const w = weariness(at, now);
    if (w.awake === at.awake) continue;
    await actor.update({ [`flags.${MODULE_ID}.rest.awake`]: w.awake });
    const level = Number(actor.system?.attributes?.exhaustion) || 0;
    const immune = actor.system?.traits?.ci?.value?.has?.("exhaustion");
    if (!w.tires || !applies || immune || level >= deadly()) continue;
    const r = await runVerb("no_sleep", { actor: actor.uuid }, t.parent);
    log(String(r?.summary));
    if (r?.ok) await post(String(r.playerSummary || r.summary));
  }
}

/** When the night's rest is tried again. */
let nextTry = 0;

/**
 * As the clock moves: at one in the morning everyone on the active scene takes a long rest (user, 2027-01-01),
 * with no human Gamemaster there and the game running. Not in a fight, near a hostile, or within sixteen
 * hours of the last one: then again every ten minutes of game time, until it can be done.
 */
async function checkNight(): Promise<void> {
  if (!inCharge() || game.paused || !game.settings.get(MODULE_ID, SETTINGS.nightRest)) return;
  const now = worldNow();
  const scene = game.scenes?.active;
  const night = lastNight(now, game.time.components, game.time.calendar?.days);
  const done = Number(game.settings.get(MODULE_ID, SETTINGS.nightDone) ?? NaN);
  const settled = () => game.settings.set(MODULE_ID, SETTINGS.nightDone, night);
  // The first look at this clock, or it was set back: the night that has passed is not made up for.
  if (!Number.isFinite(done) || done < 0 || done > now) return void (await settled());
  if (night <= done) return;
  const pcs = played().filter((t) => scene && t.parent?.id === scene.id && !isDead(t.actor));
  if (!pcs.length) return;
  // They have slept since, of their own accord.
  if (pcs.every((t) => (restLog(t.actor).long ?? -1) > night)) return void (await settled());
  if (now < nextTry && nextTry - now <= RETRY_S) return;
  const threat = pcs.map((t) => unsafe(dangersFor(t))).find(Boolean);
  const why =
    threat ?? (pcs.every((t) => whyNot("long", t.actor)) ? "nobody is due one yet" : null);
  if (why) {
    nextTry = now + RETRY_S;
    log(`the night's rest has to wait: ${why}`);
    return;
  }
  const r = await runVerb("night_rest", {}, scene);
  if (!r?.ok) {
    nextTry = now + RETRY_S;
    return void warn(`the night's rest did not happen: ${r?.summary}`);
  }
  await settled();
  await post(
    `The night is far gone, and the party sleeps. ${String(r.playerSummary || r.summary)}`,
  );
}

/** While nobody plays a character, it sleeps when it should: the time away is not held against it. */
async function awayAndBack(user: any, connected: boolean): Promise<void> {
  const actor = user?.character;
  if (!actor || user.isGM) return;
  const away = { ...((game.settings.get(MODULE_ID, SETTINGS.restAway) as object) ?? {}) } as Record<
    string,
    number
  >;
  const left = away[user.id];
  if (!connected) away[user.id] = worldNow();
  else if (left === undefined) return;
  else {
    delete away[user.id];
    const gone = worldNow() - left;
    const awake = restLog(actor).awake;
    if (gone > 0 && awake !== undefined)
      await actor.update({ [`flags.${MODULE_ID}.rest.awake`]: Math.min(worldNow(), awake + gone) });
  }
  await game.settings.set(MODULE_ID, SETTINGS.restAway, away);
}

/** On the Gamemaster's client: answer a player's rest button. */
async function answerButton(msg: any, senderId: string): Promise<void> {
  const reply = (r: Record<string, unknown>) =>
    game.socket?.emit(SOCKET, { type: "rest-answer", id: msg.id, to: senderId, ...r });
  // A human Gamemaster is there: dnd5e's own rest, as the table is used to.
  if (!inCharge()) return void reply({ own: true });
  const user = game.users?.get(senderId);
  const tok: any = await (globalThis as any).fromUuid(String(msg.token ?? ""));
  if (!user || tok?.actor?.type !== "character" || !tok.actor.testUserPermission(user, "OWNER"))
    return;
  const r = await runVerb("party_rest", { token: tok.uuid, kind: kindOf(msg.kind) }, tok.parent);
  const text = String(r?.playerSummary || r?.summary || "You cannot rest now.");
  reply({ text, ok: Boolean(r?.ok) });
  if (r?.ok) await post(text);
}

/** On a player's client: does your character rest too? */
function showJoin(msg: any): void {
  let said = false;
  const say = (answer: Answer) => {
    if (said) return;
    said = true;
    game.socket?.emit(SOCKET, { type: "rest-joined", id: msg.id, answer });
  };
  const short = msg.kind === "short";
  const name = foundry.utils.escapeHTML(String(msg.name ?? "Your character"));
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: short ? "A short rest" : "A long rest" },
    content: short
      ? `<p>The party takes a short rest. Does ${name} rest too? The hour goes by either way, and nobody has more than ${maxShorts()} a day.</p>`
      : `<p>The party takes a long rest. Does ${name} rest too? The night goes by either way; a day without a long rest costs a level of exhaustion.</p>`,
    buttons: short
      ? [
          { action: "dice", label: "Rest and spend hit dice as needed", default: true },
          { action: "keep", label: "Rest and keep my hit dice" },
          { action: "no", label: "Stay up" },
        ]
      : [
          { action: "keep", label: "Rest", default: true },
          { action: "no", label: "Stay up" },
        ],
    submit: (answer: Answer) => say(answer),
  });
  void dialog.render({ force: true });
  setTimeout(() => {
    say("keep");
    void dialog.close();
  }, JOIN_MS);
}

/** Rests asked for with the button, waiting for the Gamemaster's client. */
const asked = new Map<string, (r: any) => void>();

/** Requests and answers between the players' clients and the Gamemaster's, and the clock. */
export function watchRests(): void {
  game.socket?.on(SOCKET, (msg: any, senderId: string) => {
    const fromGm = Boolean(game.users?.get(senderId)?.isGM);
    if (msg?.type === "rest-ask" && game.users?.activeGM?.isSelf)
      void answerButton(msg, senderId).catch((e) => warn("a rest could not be answered:", e));
    else if (msg?.type === "rest-answer" && msg.to === game.user?.id && fromGm)
      asked.get(String(msg.id))?.(msg);
    else if (msg?.type === "rest-join" && msg.to === game.user?.id && fromGm) showJoin(msg);
    else if (msg?.type === "rest-joined") {
      const q = joining.get(String(msg.id));
      if (q?.user === senderId)
        q.done(["dice", "no"].includes(msg.answer) ? (msg.answer as Answer) : "keep");
    }
  });
  Hooks.on("updateWorldTime", (_now: number, dt: number, _o: unknown, userId: string) => {
    if (!game.users?.activeGM?.isSelf) return;
    const mover = game.users.get(userId);
    // Moved by hand, from any Gamemaster's client, also one who only watches; not by a rest of ours.
    if (jumpOf(dt) && mover?.isGM && !busy && !(mover.isSelf && isBot())) {
      checking = checking
        .then(() => afterJump(dt))
        .catch((e) => warn("the time that was skipped could not be judged:", e));
      return;
    }
    checking = checking
      .then(checkNight)
      .catch((e) => warn("the night's rest could not be judged:", e))
      .then(checkWeary)
      .catch((e) => warn("who is tired could not be told:", e));
  });
  Hooks.on("userConnected", (user: any, connected: boolean) => {
    if (!game.users?.activeGM?.isSelf) return;
    checking = checking
      .then(() => awayAndBack(user, connected))
      .catch((e) => warn(`${user?.name}'s time away was not noted:`, e));
  });
  // A rest a human Gamemaster ran, or a player with one at the table: noted where it was carried out.
  Hooks.on("dnd5e.restCompleted", (actor: any, result: any, config: any) => {
    if (config?.[MODULE_ID] === true || actor?.type !== "character" || !actor.isOwner) return;
    const kind = result?.type ?? config?.type;
    if (kind !== "short" && kind !== "long") return;
    void actor
      .update({ [`flags.${MODULE_ID}.rest`]: noted(restLog(actor), kind, worldNow()) })
      .catch((e: any) => warn(`${actor.name}'s rest was not noted:`, e));
  });
}

/**
 * The rest buttons on a player's sheets. Called as the module loads: Rest Recovery answers the same hook with a
 * dialog of its own and lets nobody after it have a word.
 */
export function watchRestButtons(): void {
  for (const kind of ["Short", "Long"] as const)
    Hooks.on(`dnd5e.pre${kind}Rest`, (actor: any, config: any) => {
      // Asked for by a Gamemaster, run by this module, or nobody there to ask: dnd5e's own rest.
      if (game.user?.isGM || config?.[MODULE_ID] || config?.request) return undefined;
      const tok = actor?.token ?? actor?.getActiveTokens?.(false, true)?.[0];
      if (!game.users?.activeGM || actor?.type !== "character" || !tok) return undefined;
      const id = foundry.utils.randomID();
      // Let through by a human Gamemaster's client: not ours, so it is noted when it is done.
      const own = () => void actor.initiateRest({ type: kind.toLowerCase(), [MODULE_ID]: "own" });
      const notify = (text: string) => (globalThis as any).ui?.notifications?.warn(text);
      // The others are asked first, and a whole scene's rest takes a while.
      const timer = setTimeout(() => {
        asked.delete(id);
        notify("The Gamemaster did not answer about the rest. Try again.");
      }, 120_000);
      asked.set(id, (r) => {
        clearTimeout(timer);
        asked.delete(id);
        if (r.own) own();
        else if (!r.ok) notify(String(r.text));
      });
      game.socket?.emit(SOCKET, {
        type: "rest-ask",
        id,
        token: tok.uuid,
        kind: kind.toLowerCase(),
      });
      return false;
    });
}
