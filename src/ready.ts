// Ready (2024): an action held back for a trigger, let go as a reaction before one's next turn. A player tells
// Polly the action and the trigger, and she judges whether the rules allow it (user, 2027-01-01); creatures
// and emulated characters hold an attack only when they can reach nobody. What is held is a flag on the
// token, written on its owner's client; the Gamemaster's client watches the fight for the trigger. Common
// triggers are watched in code; any other is put to the cheap model as things happen. The player is asked
// when it comes, and without an answer nothing goes off (user). A spell's slot is spent as it is readied,
// and the caster concentrates on it until then.

import { release } from "./act";
import { MODULE_ID, log, warn } from "./constants";
import { SOCKET } from "./dealings";
import { gapFt } from "./help";
import type { ActivitySnap } from "./menu";
import { walkAway, walkToStrike } from "./party/battle";
import { wallBetween } from "./reach";
import { playerOf } from "./rests";
import { npcModel } from "./settings";
import { snapshot } from "./snapshot";
import { actionTaken, combatantNamed, markAction, refuse, shownName } from "./social";
import { speedOf } from "./tiers";

export const TRIGGERS = [
  "approaches",
  "appears",
  "moves",
  "attacks",
  "casts",
  "opens_door",
  "falls",
  "turn",
  "other",
] as const;
export type Trigger = (typeof TRIGGERS)[number];

export interface Held {
  id: string;
  /** An option of the sheet; a walk; or something only words describe (pull the lever, shout). */
  kind: "option" | "move" | "words";
  label: string;
  /** The activity, for an option. */
  uuid?: string;
  /** How far it reaches; for a melee attack nothing solid may stand between. */
  rangeFt: number;
  melee: boolean;
  aims: "enemy" | "ally" | "any";
  /** Whom it is for (a token id), or null: whoever sets it off. */
  target: string | null;
  away?: boolean;
  on: Trigger;
  /** Whose doing it is: a token id, or a side as the holder sees it. */
  who: string;
  text: string;
  /** A spell: the effect its caster concentrates with until it goes off. */
  focus?: string;
  /** Its slot is spent. */
  paid?: boolean;
}

/** Something that happened in the fight. */
export interface Happening {
  on: Exclude<Trigger, "other" | "approaches" | "appears">;
  /** Who did it, or to whom it happened; null for a door. */
  by: any | null;
  targets?: any[];
  words: string;
}

const side = (a: any, b: any): number => Number(a?.disposition) * Number(b?.disposition);

/** Whether `t` is who the trigger speaks of, as `holder` sees sides. */
export function means(who: string, holder: any, t: any): boolean {
  if (!t || t.id === holder.id) return false;
  if (who === "anyone") return true;
  if (who === "enemy") return side(holder, t) < 0;
  if (who === "ally") return side(holder, t) > 0;
  return t.id === who;
}

/** What is new in `now` against `before`. */
export const newIn = (before: Set<string>, now: string[]): string[] =>
  now.filter((id) => !before.has(id));

/** Which slot pays for a spell of `level`: the lowest that will do. Null: none left. */
export function slotFor(spells: any, level: number): string | null {
  for (let l = level; l <= 9; l++) if (Number(spells?.[`spell${l}`]?.value) > 0) return `spell${l}`;
  const pact = spells?.pact;
  return Number(pact?.value) > 0 && Number(pact?.level) >= level ? "pact" : null;
}

const perceives = (a: any, b: any): boolean =>
  Boolean(game.modules.get("noodlr")?.api?.perception?.detects?.(a, b));
const heldBy = (token: any): Held | null => token?.flags?.[MODULE_ID]?.ready ?? null;
const hp = (t: any): number => Number(t?.actor?.system?.attributes?.hp?.value) || 0;
const fightOf = (token: any): any =>
  game.combats?.find(
    (c: any) => c.started && c.combatants.some((x: any) => x.tokenId === token.id),
  ) ?? null;
const INCAPABLE = ["incapacitated", "stunned", "paralyzed", "unconscious", "petrified", "dead"];
const post = (content: string, token: any) =>
  ChatMessage.create({
    content: `<p>${foundry.utils.escapeHTML(content)}</p>`,
    speaker: { alias: shownName(token) },
  });

// --- holding it ------------------------------------------------------------------------------------

/**
 * Concentrate on a spell held back. dnd5e does it only for spells that need it once cast (a Fireball does not),
 * so the effect is made here the way it makes its own. Returns its id.
 */
async function concentrate(actor: any, activity: any): Promise<string> {
  const id = String(CONFIG.specialStatusEffects?.CONCENTRATING ?? "concentrating");
  const all: any[] = Object.values(CONFIG.statusEffects ?? {});
  const status = all.find((s) => s?.id === id) ?? {};
  const item = activity.item;
  const [effect] = await actor.createEmbeddedDocuments("ActiveEffect", [
    {
      name: `Holding: ${item.name}`,
      img: status.img ?? item.img,
      origin: item.uuid,
      statuses: [id, ...(status.statuses ?? [])],
      system: { type: "concentrating" },
      flags: {
        dnd5e: {
          activity: { type: activity.type, id: activity.id, uuid: activity.uuid },
          item: { type: item.type, id: item.id, uuid: item.uuid },
          spellLevel: item.system?.level,
        },
      },
    },
  ]);
  return String(effect.id);
}

/** Hold an action back, on the client of the token's owner: pays for a spell. Returns the steps that undo it. */
export async function hold(
  token: any,
  held: Omit<Held, "id" | "focus" | "paid">,
  activity: any = null,
  slot = false,
): Promise<Record<string, unknown>[]> {
  const undo: Record<string, unknown>[] = [
    { op: "update", uuid: token.uuid, data: { [`flags.${MODULE_ID}.ready`]: null } },
  ];
  const actor = token.actor;
  const item = activity?.item;
  const spell = item?.type === "spell";
  let paid = false;
  let focus: string | undefined;
  if (spell) {
    if (slot) {
      const key = slotFor(actor.system?.spells, Number(item.system?.level) || 1);
      if (!key) throw new Error(`no spell slot is left for ${item.name}`);
      const value = Number(actor.system.spells[key].value);
      await actor.update({ [`system.spells.${key}.value`]: value - 1 });
      undo.push({
        op: "update",
        uuid: actor.uuid,
        data: { [`system.spells.${key}.value`]: value },
      });
      paid = true;
    }
    await actor.endConcentration?.();
    focus = await concentrate(actor, activity);
    undo.push({ op: "delete", uuid: `${actor.uuid}.ActiveEffect.${focus}` });
  }
  await token.update({
    [`flags.${MODULE_ID}.ready`]: { ...held, id: foundry.utils.randomID(), focus, paid },
  });
  log(
    `${token.name}: readies ${held.label} (${held.on}, ${held.who}${held.text ? `: "${held.text}"` : ""})${paid ? "; the slot is spent" : ""}`,
  );
  return undo;
}

/** The engine's own Ready (menu.ts): an attack for the first foe who comes within its reach. */
export const holdAttack = (token: any, o: ActivitySnap, activity: any): Promise<unknown> =>
  hold(
    token,
    {
      kind: "option",
      label: o.label,
      uuid: activity.uuid,
      rangeFt: o.area ? o.area.reachFt : (o.rangeFt ?? 5),
      melee: Boolean(o.melee),
      aims: "enemy",
      target: null,
      on: "approaches",
      who: "enemy",
      text: "a foe comes within reach",
    },
    activity,
    Boolean(o.slot),
  );

async function letGo(token: any, held: Held): Promise<void> {
  await token.update({ [`flags.${MODULE_ID}.ready`]: null });
  watched.delete(token.id);
  if (!held.focus || !token.actor?.effects?.has(held.focus)) return;
  await token.actor.endConcentration(held.focus);
  // dnd5e ends only what it counts as concentration at that moment.
  await token.actor.effects.get(held.focus)?.delete();
}

// --- watching for the trigger, on the Gamemaster's client ------------------------------------------

/** By holder: who was within reach, and in view, when last looked; and how often it was asked about. */
const watched = new Map<
  string,
  { id: string; near: Set<string>; seen: Set<string>; asked: number; judged: number }
>();
/** Questions to the model for one held action, and to its player. */
const MAX_JUDGED = 15;
const MAX_ASKED = 4;

const others = (holder: any): any[] =>
  [...(holder.parent?.tokens ?? [])].filter((t: any) => t.id !== holder.id && t.actor && !t.hidden);

function within(holder: any, held: Held, t: any): boolean {
  if (gapFt(holder, t) > held.rangeFt) return false;
  return !wallBetween(holder, t, held.melee ? "move" : "sight") && perceives(holder, t);
}

function look(holder: any, held: Held): { near: string[]; seen: string[] } {
  const all = others(holder).filter((t) => hp(t) > 0 && means(held.who, holder, t));
  return {
    near: all.filter((t) => within(holder, held, t)).map((t) => t.id),
    seen: all.filter((t) => perceives(holder, t)).map((t) => t.id),
  };
}

function watchOf(holder: any, held: Held) {
  let w = watched.get(holder.id);
  if (!w || w.id !== held.id) {
    const now = look(holder, held);
    w = { id: held.id, near: new Set(now.near), seen: new Set(now.seen), asked: 0, judged: 0 };
    watched.set(holder.id, w);
  }
  return w;
}

/** Whether what happened is a trigger nobody wrote code for: the cheap model says. */
async function judged(holder: any, held: Held, what: string): Promise<boolean> {
  const api = game.modules.get("noodlr")?.api;
  if (!api?.llm?.complete) return false;
  const text = await api.llm
    .complete({
      model: npcModel(),
      messages: [
        {
          role: "system",
          content:
            'A D&D character has readied an action for a trigger. Say whether what just happened IS that trigger, by its plain meaning; when in doubt, no. Reply with JSON only: {"yes": true} or {"yes": false}.',
        },
        {
          role: "user",
          content: `${holder.name}'s trigger: "${held.text}"\nWhat just happened: ${what}`,
        },
      ],
      maxTokens: 60,
      temperature: 0,
      reasoning: { enabled: false },
      signal: AbortSignal.timeout(6000),
    })
    .catch(() => "");
  const yes = /"yes"\s*:\s*true/.test(String(text));
  log(
    `${holder.name}: is "${what}" what it waits for ("${held.text}")? ${text ? (yes ? "yes" : "no") : "no answer"}`,
  );
  return yes;
}

/** Who sets the held action off now, or null. */
async function setOff(holder: any, held: Held, h: Happening): Promise<{ by: any } | null> {
  const w = watchOf(holder, held);
  const tokens = holder.parent?.tokens;
  if (held.on === "approaches" || held.on === "appears") {
    if (!["moves", "opens_door"].includes(h.on)) return null;
    const now = look(holder, held);
    const key = held.on === "approaches" ? "near" : "seen";
    const [first] = newIn(w[key], now[key]);
    w.near = new Set(now.near);
    w.seen = new Set(now.seen);
    return first ? { by: tokens.get(first) } : null;
  }
  // A trigger is something one can perceive.
  if (h.by && h.by.id !== holder.id && !perceives(holder, h.by)) return null;
  if (held.on === "other") {
    if (h.by?.id === holder.id || w.judged >= MAX_JUDGED) return null;
    w.judged++;
    return (await judged(holder, held, h.words)) ? { by: h.by } : null;
  }
  if (held.on !== h.on) return null;
  return held.on === "opens_door" || means(held.who, holder, h.by) ? { by: h.by } : null;
}

const questions = new Map<string, { user: string; done: (yes: boolean) => void }>();
const ASK_MS = 15_000;

/** Ask the player whether to act now; no answer is no (user, 2027-01-01). */
function askPlayer(user: any, holder: any, held: Held, what: string): Promise<boolean> {
  return new Promise((resolve) => {
    const id = foundry.utils.randomID();
    const done = (yes: boolean) => {
      clearTimeout(timer);
      questions.delete(id);
      resolve(yes);
    };
    const timer = setTimeout(() => done(false), ASK_MS + 2000);
    questions.set(id, { user: user.id, done });
    game.socket?.emit(SOCKET, {
      type: "ready-ask",
      id,
      to: user.id,
      name: holder.name,
      label: held.label,
      trigger: held.text,
      what,
    });
  });
}

async function consider(holder: any, h: Happening): Promise<void> {
  const held = heldBy(holder);
  if (!held || !fightOf(holder)) return;
  const actor = holder.actor;
  if (hp(holder) <= 0 || INCAPABLE.some((s) => actor?.statuses?.has?.(s))) {
    log(`${holder.name}: can no longer act on what it readied`);
    return letGo(holder, held);
  }
  if (held.focus && !actor.effects.has(held.focus)) {
    log(`${holder.name}: lost its concentration on ${held.label}; the spell is gone`);
    return letGo(holder, held);
  }
  const off = await setOff(holder, held, h);
  if (!off) return;
  if (MidiQOL?.hasUsedReaction?.(actor)) {
    log(`${holder.name}: ${held.label} would go off, but its reaction is used`);
    return;
  }
  const tokens = holder.parent?.tokens;
  const named = held.target ? tokens.get(held.target) : null;
  const foe = (t: any) => t && side(holder, t) < 0;
  // "When my friend strikes at someone, I do too": then it is for whom the friend went for.
  const target =
    named ?? (held.aims === "enemy" && !foe(off.by) ? (h.targets ?? []).find(foe) : off.by) ?? null;
  const w = watchOf(holder, held);
  if (actor.hasPlayerOwner) {
    const user = playerOf(actor) ?? ownerOnline(actor);
    if (!user || w.asked >= MAX_ASKED) return;
    w.asked++;
    const what = off.by ? h.words.replaceAll(String(off.by.name), shownName(off.by)) : h.words;
    if (!(await askPlayer(user, holder, held, what))) {
      log(`${holder.name}: lets the moment for ${held.label} pass`);
      return;
    }
    // It may have been let go, or its turn may have come, while the question stood.
    if (heldBy(holder)?.id !== held.id) return;
  }
  log(`${holder.name}: ${held.label} goes off: ${h.words}`);
  await letGo(holder, held);
  let done: boolean;
  if (held.kind === "words") {
    const who = shownName(holder).replace(/^the/, "The");
    await post(`${who} acts as planned: ${held.label}.`, holder);
    done = true;
  } else if (held.kind === "move") {
    const speedFt = speedOf(actor);
    const feet = !target
      ? 0
      : held.away
        ? await walkAway(holder, target, speedFt)
        : await walkToStrike(holder, target, { rangeFt: 5, melee: true, speedFt });
    done = feet > 0;
  } else done = await release(holder, held.uuid!, target, Boolean(held.paid), perceives);
  if (!done) {
    // Not within its power after all (out of reach, cover): it may still come to it before its turn.
    log(`${holder.name}: ${held.label} could not be done then; it waits on`);
    if (!held.focus) await holder.update({ [`flags.${MODULE_ID}.ready`]: held });
    return;
  }
  if (!MidiQOL?.hasUsedReaction?.(actor)) await MidiQOL?.setReactionUsed?.(actor);
}

/** An owner at the table, for a character that is nobody's own (a guest may play two). */
const ownerOnline = (actor: any): any | null =>
  [...(game.users ?? [])].find(
    (u: any) => u.active && !u.isGM && actor.testUserPermission(u, "OWNER"),
  ) ?? null;

let chain: Promise<unknown> = Promise.resolve();

/** Until every readied action has had its say: a creature that walked up waits with its blow. */
export const readiedDone = (): Promise<unknown> =>
  Promise.race([chain, new Promise((r) => setTimeout(r, 45_000))]);

function happens(scene: any, h: Happening, after?: Promise<unknown>): void {
  if (!game.users?.activeGM?.isSelf) return;
  const holders = [...(scene?.tokens ?? [])].filter((t: any) => heldBy(t));
  if (!holders.length) return;
  chain = chain
    .then(() => after)
    .then(async () => {
      for (const t of holders) await consider(t, h);
    })
    .catch((e) => warn("a readied action could not be judged:", e));
}

/** When this actor's use of something is over (Midi says so here, or a few seconds have gone by). */
function overFor(actor: any): Promise<void> {
  return new Promise((resolve) => {
    const end = () => {
      Hooks.off("midi-qol.RollComplete", hook);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(end, 6000);
    const hook = Hooks.on("midi-qol.RollComplete", (w: any) => {
      if (w?.actor?.uuid === actor?.uuid) end();
    });
  });
}

function showAsk(msg: any): void {
  let said = false;
  const say = (yes: boolean) => {
    if (said) return;
    said = true;
    game.socket?.emit(SOCKET, { type: "ready-answer", id: msg.id, yes });
  };
  const esc = (s: unknown) => foundry.utils.escapeHTML(String(s ?? ""));
  const dialog = new foundry.applications.api.DialogV2({
    window: { title: "Your readied action" },
    content: `<p>${esc(msg.name)} has readied <strong>${esc(msg.label)}</strong> for this: "${esc(msg.trigger)}".</p><p>${esc(msg.what)}</p><p>Act now? It takes your reaction.</p>`,
    buttons: [
      { action: "yes", label: "Act now", default: true },
      { action: "no", label: "Not yet" },
    ],
    submit: (answer: string) => say(answer === "yes"),
  });
  void dialog.render({ force: true });
  setTimeout(() => {
    say(false);
    void dialog.close();
  }, ASK_MS);
}

export function watchReady(): void {
  game.socket?.on(SOCKET, (msg: any, senderId: string) => {
    if (msg?.type === "ready-ask" && msg.to === game.user?.id && game.users?.get(senderId)?.isGM)
      showAsk(msg);
    else if (msg?.type === "ready-answer") {
      const q = questions.get(String(msg.id));
      if (q?.user === senderId) q.done(msg.yes === true);
    }
  });
  // Who is near and in view as it is readied: only who comes after that sets it off.
  Hooks.on("updateToken", (t: any, changes: any) => {
    if (!game.users?.activeGM?.isSelf) return;
    const held = heldBy(t);
    if (held && changes?.flags?.[MODULE_ID]?.ready) watchOf(t, held);
  });
  Hooks.on("moveToken", (t: any) => {
    const settled = new Promise((r) => setTimeout(r, 300));
    happens(t.parent, { on: "moves", by: t, words: `${t.name} moves.` }, settled);
  });
  Hooks.on("updateWall", (w: any, changes: any) => {
    if (changes?.ds !== CONST.WALL_DOOR_STATES?.OPEN) return;
    happens(w.parent, { on: "opens_door", by: null, words: "A door opens." });
  });
  Hooks.on("updateActor", (a: any, changes: any) => {
    if (changes?.system?.attributes?.hp?.value !== 0) return;
    const t = a.token ?? a.getActiveTokens?.(false, true)?.[0];
    if (t) happens(t.parent, { on: "falls", by: t, words: `${t.name} falls.` });
  });
  Hooks.on("createChatMessage", (m: any) => {
    if (String(m?.type ?? "") !== "usage" || !game.users?.activeGM?.isSelf) return;
    const activity = m.getAssociatedActivity?.();
    const t = canvas.scene?.tokens?.get(m.speaker?.token);
    if (!activity || !t) return;
    const spell = activity.item?.type === "spell";
    if (!spell && activity.type !== "attack") return;
    const over = overFor(t.actor);
    const targets = (m.system?.targets ?? m.flags?.dnd5e?.targets ?? [])
      // dnd5e 6 names the actor of each target, older cards its token.
      .map((x: any) => (globalThis as any).fromUuidSync?.(x?.uuid ?? x?.actor, { strict: false }))
      .map((x: any) =>
        x?.documentName === "Actor" ? (x.token ?? x.getActiveTokens?.(false, true)?.[0]) : x,
      )
      .filter((x: any) => x?.parent);
    const at = targets.length ? ` at ${targets.map((x: any) => x.name).join(", ")}` : "";
    const words = `${t.name} ${spell ? "casts" : "attacks with"} ${activity.item.name}${at}.`;
    if (spell) happens(t.parent, { on: "casts", by: t, targets, words }, over);
    if (activity.type === "attack")
      happens(t.parent, { on: "attacks", by: t, targets, words }, over);
  });
  Hooks.on("combatTurnChange", (combat: any) => {
    const t = combat?.combatant?.token;
    if (!t || !game.users?.activeGM?.isSelf) return;
    const held = heldBy(t);
    // Its own turn has come: what it held is over, and a readied spell is lost.
    if (held)
      chain = chain
        .then(() => (heldBy(t)?.id === held.id ? letGo(t, held) : undefined))
        .then(() => log(`${t.name}: the moment for ${held.label} never came`))
        .catch((e) => warn(`${t.name}: could not let go of ${held.label}:`, e));
    happens(t.parent, { on: "turn", by: t, words: `${t.name}'s turn begins.` });
  });
}

// --- a player's Ready, through Polly ---------------------------------------------------------------

const SIDES = ["enemy", "ally", "anyone"];

export const readyVerb = {
  name: "ready",
  audience: "player",
  summary:
    "Take the Ready action on your turn in combat: hold one action, or a move, for a trigger; it goes off as your reaction before your next turn, if you say so when it comes. You are the judge of whether the rules allow it (D&D 2024): the trigger must be something the character can perceive; one action or a move up to their speed, not both, no bonus action; a spell must have a casting time of one action, its slot is spent now, and it takes concentration. Refuse what is not possible, and say why. If the player has not said both what and when, ask.",
  params: [
    {
      name: "action",
      type: "string",
      required: true,
      description:
        "the weapon, spell or feature by its name on the sheet; or 'move to' / 'move away'; or, for anything else an action can do, a few words (pull the lever)",
    },
    {
      name: "trigger",
      type: "string",
      required: true,
      description: "the trigger in the player's own words",
    },
    {
      name: "on",
      type: "string",
      required: true,
      description:
        "the kind of trigger: approaches (comes within range), appears (comes into view), moves, attacks, casts, opens_door, falls (drops to 0 hit points), turn (starts its turn), or other",
    },
    {
      name: "who",
      type: "string",
      description: "whose doing it is: enemy (default), ally, anyone, or a creature by its name",
    },
    {
      name: "target",
      type: "string",
      description: "whom the action is for, by name; leave out for whoever sets it off",
    },
    {
      name: "within_ft",
      type: "number",
      description: "for approaches: how close, if the player says so",
    },
  ],
  available: (ctx: any) => Boolean(myTurn(ctx)),
  precondition: (_args: Record<string, unknown>, ctx: any): string | null => {
    const turn = myTurn(ctx);
    if (!turn) return "Only on your own turn in a fight.";
    if (actionTaken(turn.combat)) return "You have already used your action this turn.";
    return null;
  },
  async execute(args: Record<string, unknown>, ctx: any) {
    const { combat, token } = myTurn(ctx)!;
    const said = String(args.action ?? "").trim();
    const on = String(args.on ?? "other") as Trigger;
    if (!TRIGGERS.includes(on)) refuse("That is no trigger I can watch for.");
    const text = String(args.trigger ?? "")
      .trim()
      .slice(0, 200);
    if (!said || !text) refuse("Say what you ready, and for what.");
    const whom = (x: unknown) => combatantNamed(combat, token, String(x), () => true);
    const w = String(args.who ?? "enemy").trim();
    const who = SIDES.includes(w.toLowerCase()) ? w.toLowerCase() : String(whom(w).id);
    const target = args.target ? String(whom(args.target).id) : null;
    const closer = Number(args.within_ft) || 0;
    const base = { target, on, who, text, aims: "any" as const };
    let undo: Record<string, unknown>[];
    let label = said.slice(0, 120);
    if (/^(move|walk|run|step|go)\b/i.test(said)) {
      const away = /\b(away|back|from)\b/i.test(said);
      label = away ? "moving away" : "moving up";
      const held = { ...base, kind: "move" as const, label, rangeFt: closer || 30, melee: false };
      undo = await hold(token, { ...held, away });
    } else {
      const found = optionFor(token, said);
      if (found) {
        const { snap: o, activity } = found;
        label = o.label;
        const reach = o.area ? o.area.reachFt : (o.rangeFt ?? 5);
        undo = await hold(
          token,
          {
            ...base,
            kind: "option",
            label,
            uuid: activity.uuid,
            // Closer if the player says so, never further than it reaches.
            rangeFt: closer ? Math.min(closer, reach) : reach,
            melee: Boolean(o.melee),
            aims: o.aims,
          },
          activity,
          Boolean(o.slot),
        );
      } else {
        // Something an action can do without the sheet: a few words, not the name of a spell it has not got.
        if (/^(cast|attack|shoot|throw)\b/i.test(said) || !/\s/.test(said))
          refuse(`${token.name} has no "${said}" to ready.`);
        undo = await hold(token, {
          ...base,
          kind: "words",
          label,
          rangeFt: closer || 30,
          melee: false,
        });
      }
    }
    markAction(combat);
    const line = `${token.name} readies ${label} for this: "${text}".`;
    return { summary: line, playerSummary: line, undo };
  },
};

function myTurn(ctx: any): { combat: any; token: any } | null {
  const combat = game.combats?.find((c: any) => c.started && c.scene?.id === ctx.scene?.id);
  const token = combat?.combatant?.token;
  return token?.actor?.testUserPermission?.(ctx.user, "OWNER") ? { combat, token } : null;
}

/** The option of the sheet that `said` names, if it can be readied; null: no such thing on the sheet. */
function optionFor(token: any, said: string): { snap: ActivitySnap; activity: any } | null {
  const s = snapshot({ token, actor: token.actor }, perceives, { yields: false });
  const want = said.toLowerCase().replace(/^(attack with|cast|use)\s+(my\s+|the\s+|a\s+)?/, "");
  const all = [...(s?.options.values() ?? [])];
  const named = all.filter((o) => {
    const names = [o.snap.label, o.snap.item ?? "", String(o.activity.item?.name ?? "")];
    return names.some(
      (n) => n && (n.toLowerCase().includes(want) || want.includes(n.toLowerCase())),
    );
  });
  const good = named.filter(
    (o) => o.snap.timing === "action" && !o.snap.afterHit && !o.snap.calls && !o.snap.teleportFt,
  );
  if (good.length) {
    const exact = good.find((o) => String(o.activity.item?.name).toLowerCase() === want);
    return exact ?? good[0];
  }
  if (named.length)
    refuse(`${named[0].snap.label} cannot be readied: it is not an action of its own.`);
  const own = [...(token.actor?.items ?? [])].find(
    (i: any) => String(i.name).toLowerCase() === want,
  );
  if (own)
    refuse(`${own.name} cannot be used now: no slot or use left, not prepared, or not in hand.`);
  return null;
}
