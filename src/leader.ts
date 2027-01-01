// The leader of a band of hostile creatures, in a fight (user, 2026-12-31). Elected in code as the fight
// starts (leader-rules.ts), again when it falls or gives up, and when a stronger one arrives. On its turn it
// orders its band about: one model call, made during the turn before so that nobody waits for it. Those
// who hear the shout and understand its language find the order in their own turn's prompt, as advice: the
// menu still says what is legal, and their own wits whether they do it. Kept in memory on the client that
// plays the creatures; a reload in mid-fight only costs the current orders.

import { MODULE_ID, log, warn } from "./constants";
import { deedsIn, looksOf } from "./deeds";
import { gapFt } from "./help";
import { knownFoes } from "./knowledge";
import {
  LEADER_SYSTEM,
  elect,
  obeyed,
  orderWords,
  readPlan,
  tongueFor,
  tonguesOf,
  understands,
  type Candidate,
  type Stance,
} from "./leader-rules";
import type { Choice } from "./menu";
import { neverYields } from "./morale";
import { parseReply } from "./prompt";
import { ROLE_SUMMARY } from "./roles";
import { POLLYS_MODEL, leadersOn, npcModel, npcTurnsOn } from "./settings";
import { readSheet } from "./sheet";
import { healthState, natureOf, roleOf, snapshot, type Snapshot } from "./snapshot";
import { shout } from "./speech";

/** How far a shouted order carries. */
const SHOUT_FT = 120;
/** The longest its plan may take, and how long its own turn waits for one that is not ready. */
const PLAN_MS = 25_000;
const WAIT_MS = 8_000;
/** The highest tier that is shaken when its leader falls (user: weak minds only). */
const SHAKEN_TIER = 3;

/** A plan by token ids: the names in it are the leader's own, and others count alike creatures differently. */
interface Plotted {
  target: string | null;
  orders: { who: string; stance: Stance; whom: string | null }[];
  shout: string;
  plan: string;
}

interface Command {
  leader: string | null;
  /** Everyone who has been in the band: a newcomer may outrank the leader. */
  known: Set<string>;
  plan: Promise<Plotted | null> | null;
  given: (Plotted & { round: number; heard: Set<string> }) | null;
  /** The last orders shouted: the same again is not shouted again. */
  said: string;
  /** The last orders in words, for its next plan. */
  words: string;
  shaken: Set<string>;
}

const commands = new Map<string, Command>();

const alive = (t: any): boolean => Number(t?.actor?.system?.attributes?.hp?.value) > 0;
const has = (t: any, ...s: string[]): boolean => s.some((x) => t?.actor?.statuses?.has?.(x));

/** The hostile creatures still fighting: not down, not running, not standing down. */
function bandOf(combat: any): any[] {
  return [...(combat?.combatants ?? [])]
    .map((c: any) => c.token)
    .filter((t: any) => t?.actor && !t.actor.hasPlayerOwner && Number(t.disposition) === -1)
    .filter((t: any) => {
      const f = t.flags?.[MODULE_ID] ?? {};
      return alive(t) && !f.surrendered && !f.merciful && !f.fleeing;
    });
}

function candidate(t: any): Candidate {
  const sys = t.actor.system ?? {};
  const set = t.flags?.[MODULE_ID]?.lead;
  return {
    id: String(t.id),
    cr: Number(sys.details?.cr) || 0,
    int: Number(sys.abilities?.int?.value) || 0,
    cha: Number(sys.abilities?.cha?.value) || 0,
    hpMax: Number(sys.attributes?.hp?.max) || 0,
    tongues: tonguesOf(sys.traits?.languages),
    set: set === "yes" || set === "no" ? set : undefined,
    helpless: has(t, "incapacitated", "paralyzed", "stunned", "unconscious", "petrified"),
  };
}

/** Who leads now, after whatever has happened since the last look. `news`: say so to the Gamemasters. */
export function leaderOf(combat: any): { token: any; news: string | null } | null {
  if (!combat?.id || !leadersOn()) return null;
  let c = commands.get(combat.id);
  const first = !c;
  if (!c) {
    c = {
      leader: null,
      known: new Set(),
      plan: null,
      given: null,
      said: "",
      words: "",
      shaken: new Set(),
    };
    commands.set(combat.id, c);
  }
  const band = bandOf(combat);
  const people = band.map(candidate);
  const was = c.leader;
  const old = was ? people.find((p) => p.id === was) : undefined;
  const fresh = people.filter((p) => !c.known.has(p.id));
  for (const p of people) c.known.add(p.id);
  let now: string | null;
  if (!old || old.set === "no" || people.some((p) => p.set === "yes" && p !== old))
    now = elect(people);
  else if (!fresh.length) now = was;
  else {
    // A newcomer takes over only when it stands above the leader; the old one wins a draw.
    const best = elect(people, () => 0);
    now = best && fresh.some((p) => p.id === best) ? best : was;
  }
  const token = now ? band.find((t) => t.id === now) : null;
  if (now === was) return token ? { token, news: null } : null;
  c.leader = now;
  c.plan = null;
  c.given = null;
  c.said = "";
  c.words = "";
  const before = [...combat.combatants].find((x: any) => x.tokenId === was)?.token;
  const fallen = was && !old ? before : null;
  if (fallen && !alive(fallen))
    for (const t of band) {
      const n = natureOf(t.actor);
      if (n.tier <= SHAKEN_TIER && !neverYields(n)) c.shaken.add(String(t.id));
    }
  const shaken = [...c.shaken].map((id) => band.find((t) => t.id === id)?.name).filter(Boolean);
  log(
    `leader: ${token ? `${token.name} leads` : "nobody leads"}${was ? ` (after ${before?.name ?? "one who is gone"}${fallen ? "" : ", outranked"})` : ""}${shaken.length ? `; shaken: ${shaken.join(", ")}` : ""}`,
  );
  if (!token) return null;
  return { token, news: first ? null : `${token.name} leads them now.` };
}

/** Its band, as the leader knows it: by the names its own view of the fight gives them. */
function membersFor(leader: any, snap: Snapshot, combat: any): Map<string, any> {
  const out = new Map<string, any>();
  for (const t of bandOf(combat)) {
    if (t.id === leader.id) continue;
    const seen = [...snap.creatures].find(([, x]) => x.id === t.id)?.[0];
    const name = seen ?? String(t.name);
    if (!out.has(name)) out.set(name, t);
  }
  return out;
}

/** What a creature can do now, by its sheet and Midi QoL's own rules on weapons. */
function optionsOf(t: any) {
  let midi: any = {};
  try {
    midi = game.settings.get("midi-qol", "ConfigSettings") ?? {};
  } catch {
    // Midi absent: creatures' turns never get this far without it.
  }
  return readSheet(t.actor, { midi }).options.map((x) => x.snap);
}

/** Whether it can shoot: a Captain told a Warrior to, whose bow is no use behind his shield (2026-12-31). */
function armsOf(t: any): string {
  const far = optionsOf(t)
    .filter((a) => a.weapon && !a.melee && a.timing === "action")
    .map((a) => a.rangeFt ?? 0);
  return far.length ? `; shoots to ${Math.max(...far)} ft` : "; fights only up close, cannot shoot";
}

/** What one of its band can do besides plain blows, for whoever plans: "; can use Faerie Fire, Blindness". */
function tricksOf(t: any): string {
  const names = optionsOf(t)
    .filter((a) => !a.weapon && (a.imposes?.length || a.saveOnly || a.area || a.aims === "ally"))
    .map((a) => a.label.replace(/ \[[^\]]*\]$/, ""));
  const few = [...new Set(names)].slice(0, 5);
  return few.length ? `; can use ${few.join(", ")}` : "";
}

async function plot(combat: any, combatant: any): Promise<Plotted | null> {
  const api = game.modules.get("noodlr")?.api;
  const leader = combatant.token;
  const perceives = (a: any, b: any) => Boolean(api?.perception?.detects?.(a, b));
  const snap = snapshot(combatant, perceives, { yields: false });
  if (!snap || !api?.llm?.complete) return null;
  const foes = snap.npc.creatures.filter((x) => x.side === "enemy" && x.state !== "down");
  const band = membersFor(leader, snap, combat);
  if (!foes.length || !band.size) return null;
  const foeLines = foes.map((f) => {
    const doc = snap.creatures.get(f.name);
    const near = [...band].map(([n, t]) => `${n} ${gapFt(t, doc)} ft`);
    const looks = doc?.actor ? looksOf(doc.actor, deedsIn(combat.id, doc.actor.uuid)) : "";
    return `- ${f.name}: ${looks ? `${looks}; ` : ""}${f.distanceFt} ft from you, ${f.state}${f.caster ? ", casts spells" : ""}${f.conditions.length ? `, ${f.conditions.join(", ")}` : ""}${f.totalCover ? ", behind cover from you" : ""}${near.length ? `; from your band: ${near.join(", ")}` : ""}`;
  });
  const bandLines = [...band].map(([n, t]) => {
    const { role } = roleOf(t);
    return `- ${n}: ${role} (${ROLE_SUMMARY[role]}), ${healthState(t.actor.system?.attributes?.hp)}, ${gapFt(leader, t)} ft from you${has(t, "hiding", "hidden") ? ", hidden" : ""}${armsOf(t)}${tricksOf(t)}`;
  });
  const last = commands.get(combat.id)?.words;
  const known = await knownFoes(leader, `combat:${combat.id}`);
  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: LEADER_SYSTEM },
    {
      role: "user",
      content: `You are ${snap.npc.name} (${roleOf(leader).role}), ${snap.npc.state}${armsOf(leader)}${tricksOf(leader) || "; you have weapons only: no spells, no healing"}.\nHow you think (${snap.tier.label} mind): ${snap.tier.mind}\n\nFoes you can see:\n${foeLines.join("\n")}${known.length ? `\nWhat you have worked out about some of them:\n${known.map((x) => `- ${x}`).join("\n")}` : ""}\n\nYour band:\n${bandLines.join("\n")}${last ? `\n\nYour last orders were: ${last}. Did they work?` : ""}\n\nYour orders for this round?`,
    },
  ];
  const until = Date.now() + PLAN_MS;
  let think = true;
  for (let attempt = 0; attempt < 2 && until - Date.now() > 3_000; attempt++) {
    const started = Date.now();
    let text = "";
    try {
      text = await api.llm.complete({
        // A leader thinks with Polly's model (user, 2026-12-31); if that is slow or slips, the fast one.
        model: attempt ? npcModel() : POLLYS_MODEL,
        messages,
        maxTokens: 2000,
        temperature: 0.8,
        reasoning: think ? { effort: "medium" } : { enabled: false },
        signal: AbortSignal.timeout(Math.min(think ? 17_000 : 10_000, until - Date.now())),
      });
      const p = readPlan(
        parseReply(text),
        foes.map((f) => f.name),
        [...band.keys()],
        snap.npc.name,
      );
      log(
        `${leader.name}: orders ready in ${Date.now() - started} ms (${attempt ? "the NPC model" : "Polly's model"})`,
      );
      const idOf = (n: string | null) => {
        if (!n) return null;
        const t = band.get(n) ?? snap.creatures.get(n) ?? (n === snap.npc.name ? leader : null);
        return t ? String(t.id) : null;
      };
      return {
        target: idOf(p.target),
        orders: p.orders.map((o) => ({ ...o, who: idOf(o.who)!, whom: idOf(o.whom) })),
        shout: p.shout,
        plan: p.plan,
      };
    } catch (err) {
      const why = (err as Error).message;
      log(`${leader.name}: orders asked again: ${why}`);
      think = false;
      if (text.trim())
        messages.push(
          { role: "assistant", content: text },
          { role: "user", content: `That will not do (${why}). One JSON object, please.` },
        );
    }
  }
  return null;
}

const nameIn = (snap: Snapshot, id: string | null): string | null =>
  id ? ([...snap.creatures].find(([, t]) => t.id === id)?.[0] ?? null) : null;

/** The leader's turn: give the orders out. Returns what it is told about them for its own choice. */
async function command(combat: any, combatant: any, snap: Snapshot): Promise<string> {
  const c = commands.get(combat.id)!;
  const leader = combatant.token;
  // Nobody lying in wait gives itself away with a shout, and nobody shouts in magical silence.
  if (has(leader, "hiding", "hidden") || has(leader, "silenced")) {
    c.plan = null;
    log(
      `${leader.name}: leads, but keeps silent (${has(leader, "silenced") ? "silenced" : "hidden"})`,
    );
    return "";
  }
  const plan = await Promise.race([
    c.plan ?? plot(combat, combatant),
    new Promise<null>((r) => setTimeout(() => r(null), WAIT_MS)),
  ]).catch(() => null);
  c.plan = null;
  if (!plan) return "";
  // The fight has gone on since the plan was made: whoever fell, or is out of its sight, is left out.
  const tokens = combat.scene?.tokens ?? leader.parent?.tokens;
  const up = (id: string | null) => Boolean(id && alive(tokens?.get(id)));
  const target = up(plan.target) && nameIn(snap, plan.target) ? plan.target : null;
  const orders = plan.orders
    .map((o) =>
      ["attack", "hinder"].includes(o.stance) && !up(o.whom) ? { ...o, whom: target } : o,
    )
    .filter(
      (o) => up(o.who) && (o.stance === "attack" || o.stance === "protect" ? up(o.whom) : true),
    );
  if (!target && !orders.length) return "";
  const band = bandOf(combat).filter((t) => t.id !== leader.id);
  const mine = tonguesOf(leader.actor.system?.traits?.languages);
  const theirs = (t: any) => tonguesOf(t.actor.system?.traits?.languages);
  const near = band.filter(
    (t) => gapFt(leader, t) <= SHOUT_FT && !has(t, "deafened", "unconscious"),
  );
  const lang = tongueFor(mine, near.map(theirs));
  if (!lang) return "";
  const heard = new Set(near.filter((t) => understands(theirs(t), lang)).map((t) => String(t.id)));
  c.given = { ...plan, target, orders, round: Number(combat.round) || 0, heard };
  const called = (id: string | null) =>
    id === leader.id
      ? String(leader.name)
      : (nameIn(snap, id) ?? String((id && tokens?.get(id)?.name) || "someone"));
  const words = [
    target ? `all on ${called(target)}` : "",
    ...orders.map((o) => `${called(o.who)}: ${orderWords(o.stance, o.whom && called(o.whom))}`),
  ].filter(Boolean);
  c.words = words.join("; ");
  const key = JSON.stringify([target, orders]);
  const again = key === c.said;
  c.said = key;
  log(
    `${leader.name}: orders (${lang}, heard by ${heard.size}): ${words.join("; ")}${again ? " (as before)" : plan.shout ? ` — "${plan.shout}"` : ""}`,
  );
  if (!again && plan.shout)
    await shout(leader, plan.shout, lang, { orders: true }).catch((err) =>
      warn("leader: could not shout the orders:", err),
    );
  return `You lead this band. You have just ordered: ${words.join("; ")}.${plan.plan ? ` Your own part: ${plan.plan}` : ""}`;
}

/** What `token` has been ordered to do, while the order stands. */
function orderFor(combat: any, token: any) {
  const c = commands.get(combat?.id);
  const g = c?.given;
  if (!g || !g.heard.has(String(token.id)) || Number(combat.round) - g.round > 1) return null;
  const own = g.orders.find((o) => o.who === token.id);
  const tokens = token.parent?.tokens;
  if (own?.whom && !alive(tokens?.get(own.whom))) return null;
  if (own) return { stance: own.stance, whom: own.whom };
  return g.target && alive(tokens?.get(g.target))
    ? { stance: "attack" as Stance, whom: g.target }
    : null;
}

/**
 * What leading or being led adds to a hostile creature's turn: a paragraph for its prompt, and whether it
 * is shaken by its leader's fall (this turn only).
 */
export async function underCommand(
  combat: any,
  combatant: any,
  snap: Snapshot,
): Promise<{ text: string; shaken: boolean; news: string | null; leads: boolean; spoke: boolean }> {
  const none = { text: "", shaken: false, news: null, leads: false, spoke: false };
  const token = combatant.token;
  if (Number(token?.disposition) !== -1) return none;
  const lead = leaderOf(combat);
  const c = commands.get(combat?.id);
  if (!c) return none;
  const news = lead?.news ?? null;
  const shaken = c.shaken.delete(String(token.id));
  if (lead?.token.id === token.id) {
    const text = await command(combat, combatant, snap);
    return { text, shaken, news, leads: true, spoke: Boolean(text) };
  }
  if (shaken)
    return {
      text: "Your leader has just fallen before your eyes. You are shaken: nobody tells you what to do, and running away looks good to you.",
      shaken,
      news,
      leads: false,
      spoke: false,
    };
  const o = lead ? orderFor(combat, token) : null;
  if (!o) return { ...none, news };
  const whom = o.whom
    ? (nameIn(snap, o.whom) ?? `${token.parent?.tokens?.get(o.whom)?.name} (out of your sight)`)
    : null;
  return {
    text: `Your leader, ${lead!.token.name}, has shouted an order to you: ${orderWords(o.stance, whom)}. Do it if you can this turn, in the way you fight, as far as your wits and courage go; what cannot be done or is plain folly you may ignore.`,
    shaken,
    news,
    leads: false,
    spoke: false,
  };
}

/** For the log: whether the turn did as ordered. "" when there was no order, or it cannot be told. */
export function obedience(combat: any, token: any, snap: Snapshot, choice: Choice): string {
  if (commands.get(combat?.id)?.leader === token.id) return "";
  const o = orderFor(combat, token);
  if (!o) return "";
  const did = obeyed(o.stance, nameIn(snap, o.whom), choice, snap.npc);
  return did === null ? ` [ordered: ${o.stance}]` : did ? " [as ordered]" : " [not as ordered]";
}

/** The next turn is the leader's: have its orders ready by then. */
function prepare(combat: any): void {
  if (!game.users?.activeGM?.isSelf || !combat?.started || !npcTurnsOn()) return;
  if (!game.modules.get("noodlr")?.api?.host?.inCharge?.()) return;
  const lead = leaderOf(combat);
  const c = commands.get(combat.id);
  const turns = combat.turns ?? [];
  if (!lead || !c || c.plan || !turns.length) return;
  const next = turns[(Number(combat.turn) + 1) % turns.length];
  if (next?.tokenId !== lead.token.id || has(lead.token, "hiding", "hidden", "silenced")) return;
  c.plan = plot(combat, next).catch((err) => {
    warn(`${lead.token.name}: no orders:`, err);
    return null;
  });
}

export function watchLeaders(onNews: (text: string) => void): void {
  Hooks.on("combatTurnChange", (combat: any) => {
    if (!game.users?.activeGM?.isSelf) return;
    const news = leaderOf(combat)?.news;
    if (news) onNews(news);
    prepare(combat);
  });
  Hooks.on("deleteCombat", (combat: any) => commands.delete(combat?.id));
}
