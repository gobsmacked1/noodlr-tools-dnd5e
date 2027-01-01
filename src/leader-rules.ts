// Who leads a band of hostile creatures, in which language it gives its orders, and what an order is
// (pure; the user's rules, 2026-12-31). What it orders is the model's judgement; who may lead, who hears
// it and what an order may say are decided here.

import type { Choice, NpcSnap } from "./menu";

// --- languages ---------------------------------------------------------------------------------

export interface Tongues {
  speaks: Set<string>;
  /** What it understands: all it speaks, and more for a creature that cannot speak. */
  hears: Set<string>;
}

export const COMMON = "common";
const EVERY = "ALL";
const slug = (s: string): string => s.trim().toLowerCase().replace(/[\s']/g, "_");

/** The languages on a sheet (`system.traits.languages`), its free text included. */
export function tonguesOf(languages: any): Tongues {
  const speaks = new Set<string>();
  const hears = new Set<string>();
  for (const l of languages?.value ?? []) speaks.add(l === EVERY ? EVERY : slug(String(l)));
  for (const part of String(languages?.custom ?? "").split(";")) {
    const text = part.trim();
    if (!text || /telepathy/i.test(text)) continue;
    const mute = text.match(/understands (.+?)(?: but|$)/i);
    if (mute) {
      for (const l of mute[1].split(/,| and /)) if (l.trim()) hears.add(slug(l));
      continue;
    }
    const usual = text.match(/usually (\w+)/i)?.[1];
    // "Common plus one other language": the named one; nobody knows which the other is.
    const named = usual ?? text.replace(/,? ?\bplus\b.*$/i, "");
    if (named.trim() && !/language/i.test(named)) speaks.add(slug(named));
  }
  for (const l of speaks) hears.add(l);
  return { speaks, hears };
}

export const understands = (t: Tongues, lang: string): boolean =>
  t.hears.has(lang) || t.hears.has(EVERY);

/**
 * What a leader shouts in: the language most of its band understands, one of their own before Common.
 * Null when nobody would understand it. Sign language is not shouted.
 */
export function tongueFor(leader: Tongues, band: Tongues[]): string | null {
  let best: { lang: string; heard: number } | null = null;
  for (const lang of leader.speaks) {
    if (lang === EVERY || lang === "sign") continue;
    const heard = band.filter((t) => understands(t, lang)).length;
    if (!heard) continue;
    if (!best || heard > best.heard || (heard === best.heard && best.lang === COMMON))
      best = { lang, heard };
  }
  return best?.lang ?? null;
}

/** What it taunts its foes in: Common when it can, else its own language. Null: it cannot speak. */
export function tongueToFoes(t: Tongues): string | null {
  if (t.speaks.has(COMMON) || t.speaks.has(EVERY)) return COMMON;
  return [...t.speaks].find((l) => l !== "sign") ?? null;
}

// --- the election ------------------------------------------------------------------------------

/** The least Intelligence that gives orders (tier 3). */
export const LEAST_INT = 6;

export interface Candidate {
  id: string;
  cr: number;
  int: number;
  cha: number;
  hpMax: number;
  tongues: Tongues;
  /** The Gamemaster's word on its token: it leads, or never does. */
  set?: "yes" | "no";
  /** It can do nothing at the moment (stunned, held by a Hypnotic Pattern). */
  helpless?: boolean;
}

/** Challenge rating counts most, then wits (Intelligence and Charisma), then hit points. */
export function standing(c: Candidate, band: Candidate[]): number {
  const share = (f: (x: Candidate) => number) => f(c) / Math.max(1e-6, ...band.map(f));
  return 3 * share((x) => x.cr) + 2 * share((x) => x.int + x.cha) + share((x) => x.hpMax);
}

/** The band's leader, or null when nobody in it can lead. Equals draw lots. */
export function elect(band: Candidate[], random: () => number = Math.random): string | null {
  const able = band.filter(
    (c) =>
      c.set !== "no" &&
      (c.set === "yes" || c.int >= LEAST_INT) &&
      tongueFor(
        c.tongues,
        band.filter((x) => x !== c).map((x) => x.tongues),
      ),
  );
  const chosen = able.filter((c) => c.set === "yes");
  const willing = chosen.length ? chosen : able;
  // Nobody takes over who cannot act, while there is another (one who leads already keeps the role).
  const awake = willing.filter((c) => !c.helpless);
  const pool = awake.length ? awake : willing;
  if (!pool.length) return null;
  const top = Math.max(...pool.map((c) => standing(c, band)));
  const equals = pool.filter((c) => standing(c, band) > top - 1e-9);
  return equals[Math.min(equals.length - 1, Math.floor(random() * equals.length))].id;
}

// --- orders ------------------------------------------------------------------------------------

export const STANCES = ["attack", "hinder", "hold", "protect", "hide", "fall back"] as const;
export type Stance = (typeof STANCES)[number];

export interface Order {
  who: string;
  stance: Stance;
  whom: string | null;
}

export interface Plan {
  /** The foe they should all go for. */
  target: string | null;
  orders: Order[];
  shout: string;
  /** What it means to do itself. */
  plan: string;
}

export const LEADER_SYSTEM = `You lead a band of creatures in a Dungeons & Dragons 5e (2024) fight. Decide what your band does this round and shout it to them.
- Think only as well as your mind allows (you are told how you think), and use only what you can see. Fight to win: gang up where it counts, use each of your band for what it is good at, use the ground, protect whoever is worth protecting, surprise your foes.
- "target" is the foe the band goes for: everyone without an order of their own attacks it. So give an order only to those who should do something else: attack another foe (whom), hinder a foe with a spell or trick (whom), hold (stand its ground), protect (whom: one of the band, or "me"), hide, or fall back.
- Choose the target as a veteran commander would, and spare nobody. First whoever does great harm and can take little (a caster or archer in no armour or light armour); when that one is down, whoever heals the others; then whoever hinders your band; those in heavy armour last. Judge by what they wear, hold and have been seen to do. Stay on your target until it is down, and go back to it if it is healed. Leave it for a round only when none of your band can get at it, or when another foe is nearly down and easy to finish.
- The target is only half a plan. Use what each of them can do: keep a caster busy while the rest strike elsewhere, send the hidden ones round, pull back whoever is nearly down, hold a doorway, set up a blow for the next round.
- The shout is what everyone hears: one sentence of at most 15 words, in your own voice, saying the most important of these orders in plain words. Promise nothing you cannot do yourself. PG-13.
Reply with one JSON object only:
{"target": "<foe>" | null, "orders": [{"who": "<one of your band>", "stance": "attack" | "hinder" | "hold" | "protect" | "hide" | "fall back", "whom": "<creature>" | null}], "shout": "<one sentence>", "plan": "<one short sentence: what you do yourself>"}`;

/** The model's plan, cut down to what makes sense; throws when nothing of it does. */
export function readPlan(raw: any, foes: string[], band: string[], self: string): Plan {
  const find = (n: unknown, list: string[]) => {
    const want = String(n ?? "")
      .trim()
      .toLowerCase();
    return want ? (list.find((x) => x.toLowerCase() === want) ?? null) : null;
  };
  const target = find(raw?.target, foes);
  const orders: Order[] = [];
  for (const o of Array.isArray(raw?.orders) ? raw.orders : []) {
    const who = find(o?.who, band);
    const stance = STANCES.find((s) => s === String(o?.stance ?? "").toLowerCase());
    if (!who || !stance || orders.some((x) => x.who === who)) continue;
    const me = /^(me|myself|you|yourself)$/i.test(String(o?.whom ?? "").trim());
    const whom =
      stance === "protect" ? (me ? self : find(o?.whom, [...band, self])) : find(o?.whom, foes);
    // Attack nobody in particular is the common target; protecting nobody is no order.
    if (stance === "attack" && !whom && !target) continue;
    if (stance === "hinder" && !whom && !target) continue;
    if (stance === "protect" && (!whom || whom === who)) continue;
    // To go for the common target needs no order of its own.
    if (stance === "attack" && target && (whom ?? target) === target) continue;
    const at = stance === "attack" || stance === "hinder" ? (whom ?? target) : null;
    orders.push({ who, stance, whom: stance === "protect" ? whom : at });
  }
  if (!target && !orders.length) throw new Error("no order names a foe or one of your band");
  const line = (v: unknown, cap: number) =>
    String(v ?? "")
      .replace(/\s+/g, " ")
      .replace(/^["“']+|["”']+$/g, "")
      .trim()
      .slice(0, cap);
  return { target, orders, shout: line(raw?.shout, 160), plan: line(raw?.plan, 200) };
}

/** An order as the one it is given to understands it. */
export function orderWords(stance: Stance, whom: string | null): string {
  switch (stance) {
    case "attack":
      return `attack ${whom}`;
    case "hinder":
      return `hinder ${whom} with a spell or trick`;
    case "hold":
      return "hold your ground";
    case "protect":
      return `stay by ${whom} and keep foes off them`;
    case "hide":
      return "get out of sight and hide";
    case "fall back":
      return "fall back out of their reach";
  }
}

/** Whether a turn did as it was told; null when that cannot be read from the choice. */
export function obeyed(stance: Stance, whom: string | null, c: Choice, n: NpcSnap): boolean | null {
  const uses = [c.action, ...(c.action.attacks ?? []), ...(c.bonus ? [c.bonus] : [])];
  switch (stance) {
    case "attack":
    case "hinder":
      return uses.some(
        (u) =>
          u.targets?.includes(whom ?? "") ||
          n.activities.find((a) => a.key === u.use)?.area?.hits?.includes(whom ?? ""),
      );
    case "hide":
      return uses.some((u) => u.use === "hide");
    case "fall back":
      return Boolean(c.move?.awayFrom) || uses.some((u) => u.use === "disengage");
    default:
      return null;
  }
}
