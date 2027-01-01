// NPCs between fights (user, 2026-12-22): emulated PCs took the friendly NPCs for statues, because
// outside combat nothing ran for them. Now every NPC on the active scene has a little life while no
// fight is on, attended or not (setting "NPC idle life", on by default):
//   — it passes the time as its description suggests: stays put, wanders, or patrols (the NPC model
//     chooses once per creature; kept on the token), walking within six squares of where it started,
//     walls and doors applying, never ending on an occupied square, drifting back home;
//   — a friendly or neutral NPC that first notices a PC near it may greet or eye them;
//   — when a PC speaks to it (an in-character line, or a hail asked of Polly), the NPC answers for
//     itself, in character, from its sheet, its GM notes and what it perceives.
// Hostiles are left to noodlr's combat entry; a hiding creature keeps still and silent.

import { describePc, knowsLanguage } from "./banter";
import { MODULE_ID, SETTINGS, log } from "./constants";
import { loreParagraph, loreWithin } from "./lore";
import { leadsIntoDanger } from "./party/terrain";
import { nearestFree, wallBetween } from "./reach";
import { npcModel } from "./settings";
import { shownName, speakerFor } from "./social";

export type Pattern = "stay" | "wander" | "patrol";

const TICK_MS = 5000;
const RADIUS = 6;
const NOTICE_SQUARES = 6;
const NOTICE_AGAIN_MS = 10 * 60_000;
const SPEAK_GAP_MS = 20_000;

export const idleOn = (): boolean => Boolean(game.settings.get(MODULE_ID, SETTINGS.npcIdle));

/** The pattern a model reply names, or null when it names none (an empty reply is asked again). */
export function parsePattern(reply: string): Pattern | null {
  const m = String(reply ?? "")
    .toLowerCase()
    .match(/\b(stay|wander|patrol)\b/);
  return (m?.[1] as Pattern) ?? null;
}

/** A wander target: a square within `radius` of home, picked by `rand` (0..1). */
export function wanderTarget(
  home: { x: number; y: number },
  g: number,
  radius: number,
  rand: () => number,
): { x: number; y: number } {
  const dx = Math.round((rand() * 2 - 1) * radius);
  const dy = Math.round((rand() * 2 - 1) * radius);
  return { x: home.x + dx * g, y: home.y + dy * g };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const api = () => game.modules.get("noodlr")?.api;
export const concealed = (a: any): boolean =>
  ["hiding", "hidden", "invisible"].some((s) => a?.statuses?.has?.(s));
const squaresBetween = (a: any, b: any, g: number) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / g;

function inFight(scene: any): boolean {
  return Boolean(game.combats?.some((c: any) => c.started && c.scene?.id === scene?.id));
}

export function npcsOf(scene: any): any[] {
  return [...(scene?.tokens ?? [])].filter((t: any) => {
    const a = t.actor;
    if (!a || a.type !== "npc" || a.hasPlayerOwner || t.hidden) return false;
    if (t.flags?.["item-piles"]?.data?.enabled || a.flags?.["item-piles"]?.data?.enabled)
      return false;
    const hp = a.system?.attributes?.hp;
    return !(a.statuses?.has?.("dead") || (Number(hp?.max) > 0 && Number(hp?.value) <= 0));
  });
}

const pcsOf = (scene: any) =>
  [...(scene?.tokens ?? [])].filter((t: any) => t.actor?.hasPlayerOwner && !t.hidden);

/**
 * Whether an NPC and a PC can interact at all (user, 2026-12-22): nothing that blocks walking between
 * them — a wall, a closed door, a window, an invisible wall — and the NPC perceives the PC. A PC once
 * talked with an NPC still behind a closed door.
 */
function canInteract(npc: any, pc: any): boolean {
  if (wallBetween(npc, pc)) return false;
  const detects = api()?.perception?.detects;
  if (typeof detects !== "function") return true;
  try {
    return Boolean(detects(npc, pc));
  } catch {
    return false;
  }
}

function sketch(npc: any): string {
  const s = npc.actor.system ?? {};
  const bio = String(s.details?.biography?.value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
  const kind = s.details?.type?.value ?? "creature";
  const mood = (
    { [-2]: "keeping out of sight", [-1]: "hostile", 0: "wary", 1: "friendly" } as Record<
      number,
      string
    >
  )[Number(npc.disposition)];
  return `${npc.name}, a ${kind} (${s.details?.alignment || "unaligned"}; ${mood ?? "wary"} towards strangers)${bio ? `. ${bio}` : ""}`;
}

async function ask(system: string, user: string, maxTokens = 250): Promise<string> {
  const complete = api()?.llm?.complete;
  if (typeof complete !== "function") return "";
  try {
    return String(
      await complete({
        model: npcModel(),
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        maxTokens,
        temperature: 0.8,
        reasoning: { effort: "low" },
        signal: AbortSignal.timeout(10_000),
      }),
    ).trim();
  } catch (err) {
    log(`idle: no answer from the NPC model (${(err as Error).message})`);
    return "";
  }
}

function oneLine(text: string): string {
  const s = String(text ?? "")
    .split("\n")
    .map((l) => l.trim())
    .find(Boolean)
    ?.replace(/^[A-Za-z' -]{1,40}:\s+/, "")
    .trim();
  return s && s.length > 300 ? `${s.slice(0, 299)}…` : (s ?? "");
}

const lastSpoke = new Map<string, number>();
const heard = new Map<string, string[]>();

async function npcSays(npc: any, line: string): Promise<void> {
  if (!line) return;
  lastSpoke.set(npc.id, Date.now());
  const emote = /^\*.*\*$/.test(line);
  await ChatMessage.create({
    content: `<p>${foundry.utils.escapeHTML(emote ? line.replace(/^\*|\*$/g, "") : line)}</p>`,
    speaker: speakerFor(npc),
    style: emote ? CONST.CHAT_MESSAGE_STYLES.EMOTE : CONST.CHAT_MESSAGE_STYLES.IC,
    flags: { noodlr: { banter: true }, [MODULE_ID]: { idle: true } },
  });
  if (!emote) api()?.speak?.(line, npc, { shared: true });
}

const VOICE =
  "Stay in character: at most two short sentences, in your own voice and wits. If you cannot speak a language, reply with an emote between asterisks (*growls and backs away*). Never reveal the Gamemaster's secrets, never describe game mechanics, and never speak for the other person. Reply with the line only.";

/** The NPC answers a PC who spoke to it. */
async function answer(npc: any, pc: any, said: string): Promise<void> {
  const who = describePc(pc.actor);
  const looks = [who.gender, who.species, who.cls].filter(Boolean).join(" ") || "stranger";
  const lore = loreParagraph(await loreWithin(npc, "idle", 3000));
  const talk = heard.get(npc.id) ?? [];
  const reply = oneLine(
    await ask(
      `You are ${sketch(npc)}. ${knowsLanguage(npc.actor) ? "" : "You speak no language. "}${VOICE}${lore ? `\n${lore}` : ""}`,
      `${talk.length ? `Earlier:\n${talk.join("\n")}\n` : ""}A ${looks} near you says: "${said.slice(0, 400)}"`,
    ),
  );
  if (!reply) return;
  heard.set(npc.id, [...talk, `They: ${said.slice(0, 200)}`, `You: ${reply}`].slice(-6));
  await npcSays(
    npc,
    knowsLanguage(npc.actor) || /^\*/.test(reply) ? reply : `*${reply.replace(/^\*|\*$/g, "")}*`,
  );
  log(`idle: ${npc.name} answers ${pc.name}`);
}

/** Who a PC is talking to: an NPC named (as the player knows it), else the nearest that perceives them. */
function addressee(pc: any, text: string): any | null {
  const scene = pc.parent;
  const g = Number(scene?.grid?.size) || 100;
  const t = text.toLowerCase();
  const near = npcsOf(scene)
    .filter((n: any) => Number(n.disposition) !== -1 && !concealed(n.actor))
    .filter((n: any) => squaresBetween(n, pc, g) <= NOTICE_SQUARES && canInteract(n, pc))
    .sort((a: any, b: any) => squaresBetween(a, pc, g) - squaresBetween(b, pc, g));
  const named = near.find((n: any) => {
    const shown = shownName(n).toLowerCase();
    return shown !== "the creature" && t.includes(shown);
  });
  return named ?? near[0] ?? null;
}

function pcOfUser(scene: any, userId: string): any | null {
  const user = game.users?.get(userId);
  const owned = pcsOf(scene).filter((t: any) => user && t.actor.testUserPermission(user, "OWNER"));
  return owned.find((t: any) => t.actor.id === user?.character?.id) ?? owned[0] ?? null;
}

// --- the pattern and the walks -------------------------------------------------------------------

const askedAt = new Map<string, number>();

async function patternOf(npc: any): Promise<{ pattern: Pattern; home: { x: number; y: number } }> {
  const kept = npc.getFlag(MODULE_ID, "idle");
  if (kept?.v === 2 && kept?.pattern && kept?.home) return kept;
  const home = kept?.home ?? { x: npc.x, y: npc.y };
  // One question per creature per five minutes; until it is answered, the creature stays.
  if (Date.now() - (askedAt.get(npc.id) ?? 0) < 5 * 60_000) return { pattern: "stay", home };
  askedAt.set(npc.id, Date.now());
  const reply = await ask(
    'You decide how a creature passes the time when nothing is happening. Reply with one word: "stay" (it keeps its post or rests: a guard at a door, a shopkeeper, a statue-still sentinel, a sleeping beast), "wander" (it ambles about: animals, idlers, the curious) or "patrol" (it walks a beat: watchmen, soldiers on duty, a hunting predator).',
    sketch(npc),
    300,
  );
  const pattern = parsePattern(reply);
  if (!pattern) {
    log(`idle: no pattern for ${npc.name} yet (the model named none)`);
    return { pattern: "stay", home };
  }
  const idle = { v: 2, pattern, home };
  await npc.setFlag(MODULE_ID, "idle", idle);
  log(`idle: ${npc.name} will ${pattern}`);
  return idle;
}

const nextWalk = new Map<string, number>();
const legs = new Map<string, number>();

async function walk(npc: any): Promise<void> {
  const { pattern, home } = await patternOf(npc);
  if (pattern === "stay") return;
  const g = Number(npc.parent?.grid?.size) || 100;
  const far = squaresBetween(npc, home, g) > RADIUS;
  let want: { x: number; y: number };
  if (far) want = home;
  else if (pattern === "patrol") {
    // A beat: home, then a point along a line from it, and back.
    const leg = (legs.get(npc.id) ?? 0) + 1;
    legs.set(npc.id, leg);
    const angle = ((npc.id.charCodeAt(0) % 8) * Math.PI) / 4;
    want =
      leg % 2
        ? {
            x: home.x + Math.round(Math.cos(angle) * 4) * g,
            y: home.y + Math.round(Math.sin(angle) * 4) * g,
          }
        : home;
  } else want = wanderTarget(home, g, RADIUS, Math.random);
  const dest = nearestFree(npc, want);
  if (!dest || (dest.x === npc.x && dest.y === npc.y) || leadsIntoDanger(npc, dest)) return;
  await Promise.race([npc.move({ x: dest.x, y: dest.y }), sleep(10_000)]);
}

// --- the tick ------------------------------------------------------------------------------------

const noticed = new Map<string, number>();
let busy = false;

async function tick(): Promise<void> {
  if (busy || !idleOn() || !game.users?.activeGM?.isSelf || game.paused) return;
  const scene = (globalThis as any).canvas?.scene;
  if (!scene?.active || inFight(scene)) return;
  busy = true;
  try {
    const g = Number(scene.grid?.size) || 100;
    const pcs = pcsOf(scene);
    const now = Date.now();
    for (const npc of npcsOf(scene)) {
      if (concealed(npc.actor)) continue;
      // Noticing: a friendly or neutral creature greets or eyes a PC it newly perceives near it.
      if (Number(npc.disposition) >= 0 && now - (lastSpoke.get(npc.id) ?? 0) > SPEAK_GAP_MS) {
        const pc = pcs.find((p: any) => {
          const key = `${npc.id}:${p.id}`;
          return (
            squaresBetween(npc, p, g) <= NOTICE_SQUARES &&
            now - (noticed.get(key) ?? 0) > NOTICE_AGAIN_MS &&
            canInteract(npc, p)
          );
        });
        if (pc) {
          noticed.set(`${npc.id}:${pc.id}`, now);
          const who = describePc(pc.actor);
          const line = oneLine(
            await ask(
              `You are ${sketch(npc)}. ${VOICE}`,
              `You notice a ${[who.gender, who.species, who.cls].filter(Boolean).join(" ") || "stranger"} approaching, about ${Math.round(squaresBetween(npc, pc, g) * 5)} feet away. React as you would: a greeting, a warning, a wary look (an emote), or nothing at all ("none").`,
              120,
            ),
          );
          if (line && !/^none\.?$/i.test(line)) await npcSays(npc, line);
          continue;
        }
      }
      // Walking: now and then, if it is not talking to someone.
      const due = nextWalk.get(npc.id) ?? now + 5000 + Math.random() * 25_000;
      if (!nextWalk.has(npc.id)) nextWalk.set(npc.id, due);
      if (now >= due && now - (lastSpoke.get(npc.id) ?? 0) > SPEAK_GAP_MS) {
        nextWalk.set(npc.id, now + 30_000 + Math.random() * 60_000);
        await walk(npc).catch((err) =>
          log(`idle: ${npc.name} could not walk (${err?.message ?? err})`),
        );
      }
    }
  } finally {
    busy = false;
  }
}

/** On the primary GM: the tick, and answers to PCs who speak to an NPC. */
export function watchIdle(): void {
  setInterval(() => void tick(), TICK_MS);
  Hooks.on("createChatMessage", (m: any) => {
    if (!idleOn() || !game.users?.activeGM?.isSelf) return;
    const scene = (globalThis as any).canvas?.scene;
    if (!scene?.active || inFight(scene)) return;
    const S = CONST.CHAT_MESSAGE_STYLES;
    // A player's own line in character (not a whisper, not a roll).
    if (
      !m.author?.isGM &&
      (m.style === S.IC || m.style === S.EMOTE) &&
      !m.whisper?.length &&
      !m.isRoll
    ) {
      const pc = scene.tokens.get(m.speaker?.token) ?? pcOfUser(scene, m.author?.id);
      const text = String(m.content ?? "")
        .replace(/<[^>]+>/g, " ")
        .trim();
      const npc = pc && text ? addressee(pc, text) : null;
      if (!npc) return;
      // Claimed, so noodlr's unattended GM does not answer the same line as well.
      void m.setFlag("noodlr", "answeredBy", MODULE_ID).catch(() => undefined);
      void answer(npc, pc, text);
      return;
    }
    // A hail asked of Polly ("I call out: 'Who goes there?'"): her answer card carries the question.
    const pb = m.flags?.noodlr?.playerBot;
    if (
      pb?.question &&
      pb.askUserId &&
      /["“”']|\b(hail|call out|greet|ask (him|her|them|it)|say to|shout)\b/i.test(pb.question)
    ) {
      const pc = pcOfUser(scene, pb.askUserId);
      const npc = pc ? addressee(pc, pb.question) : null;
      if (npc) void sleep(1500).then(() => answer(npc, pc, pb.question));
    }
  });
}
