// Short and long rests with no human Gamemaster at the table (user, 2027-01-01): the bot grants or denies
// them, moves the clock on and gives everyone their due. Never in hostile territory: a fight on, a hostile
// within 60 ft of the party's middle, harm from the surroundings. dnd5e does the resting; this decides
// whether, and for whom. A human Gamemaster who is there decides instead, as ever.

import { MODULE_ID, log, warn } from "./constants";
import { SOCKET } from "./dealings";
import { groundOf } from "./party/battle";
import { refuse } from "./social";
import { belongsTo, calledBy, isForceToken } from "./summons";

export type RestKind = "short" | "long";

/** How near to the party's middle a hostile spoils a rest. */
export const SAFE_FT = 60;
/** Hours between the end of one long rest and the next (2024). */
export const LONG_GAP_H = 16;
/** Everyone presses the button once the party has agreed: that is one rest, not four. */
const SAME_REST_MS = 120_000;
const HOUR = 3600;

export interface Sleeper {
  name: string;
  hp: number;
  dead: boolean;
  stable: boolean;
  /** Hours since its last long rest ended; null: none known. */
  sinceLongH: number | null;
}

export interface RestFacts {
  kind: RestKind;
  fighting: boolean;
  /** Feet from the party's middle to the nearest hostile still standing; null: none. */
  hostileFt: number | null;
  /** What hurts where one of them stands, or is hurting them. */
  danger: string | null;
  party: Sleeper[];
}

export type Ruling =
  { ok: false; why: string } | { ok: true; rests: string[]; left: { name: string; why: string }[] };

/** Whether the party may rest, and who gets something out of it. Never says what nobody has seen. */
export function ruling(f: RestFacts): Ruling {
  const no = (why: string): Ruling => ({ ok: false, why });
  if (f.fighting) return no("There is a fight on: nobody rests now.");
  if (f.hostileFt !== null && f.hostileFt < SAFE_FT)
    return no("This is no safe place to rest: danger is too near. Move on, or deal with it first.");
  if (f.danger) return no(`Nobody can rest here: ${f.danger}. Find safer ground first.`);
  const dying = f.party.filter((p) => !p.dead && p.hp <= 0 && !p.stable);
  if (dying.length)
    return no(`${dying.map((p) => p.name).join(", ")} is dying: help comes before rest.`);
  const rests: string[] = [];
  const left: { name: string; why: string }[] = [];
  let wait = Infinity;
  for (const p of f.party) {
    if (p.dead) left.push({ name: p.name, why: "dead" });
    else if (p.hp <= 0)
      left.push({ name: p.name, why: "unconscious: a rest starts with 1 hit point" });
    else if (f.kind === "long" && p.sinceLongH !== null && p.sinceLongH < LONG_GAP_H) {
      const h = Math.ceil(LONG_GAP_H - p.sinceLongH);
      wait = Math.min(wait, h);
      left.push({ name: p.name, why: `had a long rest too recently (${h} h to go)` });
    } else rests.push(p.name);
  }
  if (rests.length) return { ok: true, rests, left };
  return no(
    Number.isFinite(wait)
      ? `It is too soon for another long rest: ${wait} more hour(s). A short rest is possible.`
      : "Nobody is able to rest.",
  );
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

/** The characters who rest together with this one: those within 60 ft, each once. */
function partyOf(tok: any): any[] {
  const here = middle(tok);
  const seen = new Set<string>();
  return [...(tok.parent?.tokens ?? [])].filter((t: any) => {
    if (t.actor?.type !== "character" || !t.actor.hasPlayerOwner || seen.has(t.actor.uuid))
      return false;
    if (t.id !== tok.id && (t.hidden || feetApart(middle(t), here, t.parent) > SAFE_FT))
      return false;
    seen.add(t.actor.uuid);
    return true;
  });
}

/** Steeds, defenders and hirelings of these characters: they rest when their master does. */
function companionsOf(party: any[]): any[] {
  const scene = party[0]?.parent;
  return [...(scene?.tokens ?? [])].filter(
    (t: any) =>
      t.actor?.type === "npc" &&
      !isForceToken(t) &&
      Number(t.actor.system?.attributes?.hp?.value) > 0 &&
      party.some(
        (p) =>
          belongsTo(t, p.actor) || t.flags?.[MODULE_ID]?.hireling?.employerActor === p.actor.id,
      ),
  );
}

const HURTING: [string, string][] = [
  ["burning", "is on fire"],
  ["suffocation", "cannot breathe"],
];

function factsFor(kind: RestKind, party: any[]): RestFacts {
  const scene = party[0].parent;
  const mids = party.map(middle);
  const centre = {
    x: mids.reduce((s, m) => s + m.x, 0) / mids.length,
    y: mids.reduce((s, m) => s + m.y, 0) / mids.length,
  };
  const foes = [...(scene.tokens ?? [])]
    .filter((t: any) => t.actor && Number(t.disposition) === -1 && !t.actor.hasPlayerOwner)
    .filter((t: any) => Number(t.actor.system?.attributes?.hp?.value) > 0)
    .map((t: any) => feetApart(middle(t), centre, scene));
  let danger: string | null = null;
  for (const t of party) {
    const ground = groundOf(t, 1)?.danger;
    const harm = HURTING.find(([s]) => t.actor.statuses?.has?.(s));
    if (ground) danger = `${t.name} stands in ${ground}`;
    else if (harm) danger = `${t.name} ${harm[1]}`;
    if (danger) break;
  }
  const now = Number(game.time?.worldTime) || 0;
  return {
    kind,
    fighting: [...(game.combats ?? [])].some((c: any) => c.started && c.scene?.id === scene.id),
    hostileFt: foes.length ? Math.min(...foes) : null,
    danger,
    party: party.map((t) => {
      const at = Number(t.actor.flags?.[MODULE_ID]?.longRestAt);
      const a = t.actor.system?.attributes ?? {};
      return {
        name: String(t.name),
        hp: Number(a.hp?.value) || 0,
        dead: Boolean(t.actor.statuses?.has?.("dead")) || Number(a.death?.failure) >= 3,
        stable: Boolean(t.actor.statuses?.has?.("stable")) || Number(a.death?.success) >= 3,
        // A clock that was set back says nothing about when they slept.
        sinceLongH: Number.isFinite(at) && at <= now ? (now - at) / HOUR : null,
      };
    }),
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
    "system.attributes.exhaustion",
    "system.spells",
    "system.resources",
  ]) {
    const old = get(was, path);
    if (old !== undefined && !same(old, get(now, path))) data[path] = old;
  }
  const slept = get(was, `flags.${MODULE_ID}.longRestAt`) ?? null;
  if (!same(slept, get(now, `flags.${MODULE_ID}.longRestAt`) ?? null))
    data[`flags.${MODULE_ID}.longRestAt`] = slept;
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
  for (const e of was.effects ?? [])
    if (!(now.effects ?? []).some((x: any) => x._id === e._id))
      ops.push({ op: "create", documentName: "ActiveEffect", parentUuid: actor.uuid, data: e });
  return ops;
}

/** Spend hit dice while a whole one would be of use: an average roll that is not wasted. */
async function spendHitDice(actor: any): Promise<number> {
  const con = Number(actor.system?.abilities?.con?.mod) || 0;
  let spent = 0;
  for (let n = 0; n < 20; n++) {
    const { hp, hd } = actor.system.attributes;
    const largest =
      Number(String(hd?.largestAvailable ?? hd?.denomination ?? 8).replace(/\D/g, "")) || 8;
    const missing = Number(hp.effectiveMax ?? hp.max) - Number(hp.value);
    if (missing < Math.max(1, Math.floor(largest / 2) + 1 + con)) break;
    const r = await actor.rollHitDie({}, { configure: false }, {});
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
let last: { kind: RestKind; scene: string; at: number } | null = null;

/** The party around `tok` rests, if it may: what a verb returns, or a refusal. On the Gamemaster's client. */
export async function restParty(
  tok: any,
  kind: RestKind,
  hitDice = true,
): Promise<{ summary: string; playerSummary: string; undo: Record<string, unknown>[] }> {
  const scene = tok.parent;
  if (last && last.kind === kind && last.scene === scene.id && Date.now() - last.at < SAME_REST_MS)
    refuse(`The party has just taken that ${kind} rest together.`);
  const party = partyOf(tok);
  const verdict = ruling(factsFor(kind, party));
  if (!verdict.ok) {
    log(`${kind} rest denied: ${verdict.why}`);
    refuse(verdict.why);
  }
  last = { kind, scene: scene.id, at: Date.now() };
  const config = (CONFIG as any).DND5E?.restTypes?.[kind] ?? {};
  let variant = "normal";
  try {
    variant = String(game.settings.get("dnd5e", "restVariant") || "normal");
  } catch {
    // The setting is dnd5e's own; without it, the usual hours.
  }
  const minutes = Number(config.duration?.[variant]) || (kind === "long" ? 480 : 60);
  const ends = (Number(game.time?.worldTime) || 0) + minutes * 60;
  const resting = party.filter((t) => verdict.rests.includes(String(t.name)));
  const undo: Record<string, unknown>[] = [];
  const told: string[] = [];
  const rest = async (t: any): Promise<void> => {
    const actor = t.actor;
    const was = actor.toObject();
    const hp0 = Number(actor.system.attributes.hp.value);
    let line = `${t.name}: the rest failed`;
    try {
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
      const result = Boolean(begun) && (await over);
      if (!result) warn(`${t.name}: dnd5e, or a module, did not carry out the rest`);
      if (result && kind === "long" && actor.type === "character")
        await actor.update({ [`flags.${MODULE_ID}.longRestAt`]: ends });
      const hp = actor.system.attributes.hp;
      const now = hp0 === Number(hp.value) ? `${hp.value}` : `${hp0} → ${hp.value}`;
      if (result)
        line = `${t.name} ${now}/${hp.effectiveMax ?? hp.max} hit points${dice ? ` (${dice} hit dice)` : ""}`;
    } catch (err) {
      warn(`${t.name} could not rest:`, err);
    }
    told.push(line);
    // A steed may be gone by the time anyone undoes this: it would stop the others from being put back.
    if (!calledBy(t)) undo.push(...undoOf(actor, was));
  };
  // All at once, as they would: one after the other, four people's hit dice took half a minute.
  await Promise.all([...resting, ...companionsOf(resting)].map(rest));
  await game.time.advance(minutes * 60);
  last = { kind, scene: scene.id, at: Date.now() };
  const hours = minutes >= 60 ? `${minutes / 60} hour(s)` : `${minutes} minute(s)`;
  const left = verdict.left.map((x) => `${x.name} gets nothing from it: ${x.why}`);
  const text = `The party takes a ${kind} rest (${hours}). ${[...told, ...left].join("; ")}.`;
  log(text);
  return { summary: text, playerSummary: text, undo };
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
    "The party takes a short rest (1 hour) or a long rest (8 hours), when the players say they want to. Code decides whether the place is safe and who is due one, moves the clock on and restores everyone nearby; tell the players what it answers.",
  params: [
    { name: "kind", type: "string", required: true, description: "short or long" },
    {
      name: "hit_dice",
      type: "string",
      description:
        "short rest: none if the players want to keep their hit dice; else spent as needed",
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
    return restParty(tok, kindOf(args.kind), wantsDice(args.hit_dice));
  },
};

/** The same from the rest button on a sheet: run by this module only, checked and ledgered like any verb. */
export const restButtonVerb = {
  name: "party_rest",
  audience: "gm",
  hidden: true,
  summary: "The party around a character rests, asked for with the button on its sheet.",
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
  const r = await game.modules
    .get("noodlr")
    .api.verbs.run(
      "party_rest",
      { token: tok.uuid, kind: kindOf(msg.kind) },
      { source: MODULE_ID, scene: tok.parent },
    );
  const text = String(r?.playerSummary || r?.summary || "You cannot rest now.");
  reply({ text, ok: Boolean(r?.ok) });
  if (r?.ok) await ChatMessage.create({ content: `<p>${foundry.utils.escapeHTML(text)}</p>` });
}

/** Rests asked for with the button, waiting for the Gamemaster's client. */
const asked = new Map<string, (r: any) => void>();

/** On the Gamemaster's side and back: requests and answers. */
export function watchRests(): void {
  game.socket?.on(SOCKET, (msg: any, senderId: string) => {
    if (msg?.type === "rest-ask" && game.users?.activeGM?.isSelf)
      void answerButton(msg, senderId).catch((e) => warn("a rest could not be answered:", e));
    else if (
      msg?.type === "rest-answer" &&
      msg.to === game.user?.id &&
      game.users?.get(senderId)?.isGM
    )
      asked.get(String(msg.id))?.(msg);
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
      const own = () => void actor.initiateRest({ type: kind.toLowerCase(), [MODULE_ID]: true });
      // No answer: an older version on the Gamemaster's side, or none. The long one: a party's rest takes a while.
      const timer = setTimeout(() => {
        asked.delete(id);
        (globalThis as any).ui?.notifications?.warn(
          "The Gamemaster did not answer about the rest. Try again.",
        );
      }, 60_000);
      asked.set(id, (r) => {
        clearTimeout(timer);
        asked.delete(id);
        if (r.own) own();
        else if (!r.ok) (globalThis as any).ui?.notifications?.warn(String(r.text));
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
