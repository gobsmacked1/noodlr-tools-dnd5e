// Out of combat, when a scene is activated: each NPC on it decides with its own judgement whether to
// hide and lie in wait. Hiding is a real Stealth roll (a Gamemaster-only card); Stealthy, when active,
// turns that roll into its Hidden effect, otherwise the system's Hiding status marks the creature.
// Code decides who may try (nobody watching, not already hidden, no fight on); the model decides
// whether it wants to.

import { log, warn } from "./constants";
import { forgetLore, loreParagraph, loreWithin } from "./lore";
import { ambushOn, launchPassDone, markLaunchPass, npcModel } from "./settings";
import { snapshot } from "./snapshot";

export const AMBUSH_SYSTEM = `You decide, for one creature in a Dungeons & Dragons 5e game, whether it hides now and waits unseen. Nobody is fighting yet and nobody can see it at the moment.
- Hostile creatures usually lie in wait when they hide well and have reason to expect intruders.
- Friendly and neutral creatures usually stay in plain view: they have nothing to hide from, unless their notes or nature give a reason (fear, a secret, a lookout's job, a trap they mean to spring).
- A creature that hides badly, guards openly, or would not think of it stays visible.
Reply with one JSON object only: {"hide": true or false, "reason": "one short sentence"}`;

export interface AmbushFacts {
  playerOwned: boolean;
  /** An Item Piles container (a chest, a pile of loot), not a creature. */
  container: boolean;
  hiddenToken: boolean;
  alreadyHidden: boolean;
  defeated: boolean;
  hasStealth: boolean;
  /** A player character perceives it right now: hiding in plain sight is not an option. */
  watched: boolean;
}

/** Why this creature cannot try to hide now, or null when it may choose. */
export function cannotHide(f: AmbushFacts): string | null {
  if (f.playerOwned) return "a player's character";
  if (f.container) return "a container";
  if (f.hiddenToken) return "hidden by the Gamemaster";
  if (f.alreadyHidden) return "already hidden";
  if (f.defeated) return "defeated";
  if (!f.hasStealth) return "no Stealth skill";
  if (f.watched) return "a player character can see it";
  return null;
}

/** The model's answer: `hide` must be a real boolean. */
export function parseAmbushReply(text: string): { hide: boolean; reason: string } {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object");
  const raw = JSON.parse(text.slice(start, end + 1));
  if (typeof raw?.hide !== "boolean") throw new Error('"hide" is not true or false');
  return { hide: raw.hide, reason: String(raw.reason ?? "").slice(0, 200) };
}

const DISPOSITION: Record<number, string> = {
  [-2]: "secret",
  [-1]: "hostile",
  0: "neutral",
  1: "friendly",
};

const CONCEALED = ["hiding", "hidden", "invisible"];
const PARALLEL = 4;
const DECISION_MS = 15_000;

let pendingScene: string | null = null;

/**
 * Run the pass on the primary Gamemaster each time a scene becomes the active one, and once per world
 * launch for the scene that is active then (a browser reload or the hosted bot's reconnect within the
 * same launch does not count: Foundry stamps `world.lastPlayed` only when the world launches).
 */
export function watchSceneActivation(): void {
  Hooks.on("updateScene", (scene: any, changes: any) => {
    if (changes?.active !== true) return;
    pendingScene = scene.id;
    // Already viewing it: no fresh canvasReady will come.
    if (canvas.ready && canvas.scene?.id === scene.id) setTimeout(() => void maybeRun(), 1_000);
  });
  Hooks.on("canvasReady", () => void maybeRun());
  // The first canvas is usually drawn before "ready", when this module starts listening.
  if (canvas.ready) setTimeout(() => void maybeRun(), 1_000);
}

async function maybeRun(): Promise<void> {
  const scene = canvas.scene;
  if (!scene || !game.users?.activeGM?.isSelf || !ambushOn()) return;
  const launch = String(game.world?.lastPlayed ?? "");
  const activated = pendingScene === scene.id;
  const launched = Boolean(scene.active && launch && launchPassDone() !== launch);
  if (!activated && !launched) return;
  if (activated) pendingScene = null;
  // Marked before the pass, so a reload halfway through does not start a second one.
  if (scene.active && launch) await markLaunchPass(launch);
  log(`ambush: ${activated ? "scene activated" : "world launched"} (${scene.name})`);
  await decideAmbushes(scene);
}

/** Every eligible NPC on `scene` (the one this canvas shows) decides; returns what each did. */
export async function decideAmbushes(scene: any = canvas.scene): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const api = game.modules.get("noodlr")?.api;
  if (!scene || canvas.scene?.id !== scene.id || !api?.llm?.complete || !game.user?.isGM) {
    log("ambush: skipped (needs a Gamemaster viewing the scene, and noodlr's model access)");
    return out;
  }
  if (game.combats?.some((c: any) => c.started && c.scene?.id === scene.id)) {
    log("ambush: skipped (a fight is on)");
    return out;
  }
  const perceives = (a: any, b: any) => Boolean(api.perception?.detects?.(a, b));
  const tokens = (scene.tokens?.contents ?? []).filter((t: any) => t.actor && t.object);
  const pcs = tokens.filter((t: any) => t.actor.hasPlayerOwner && !t.hidden);
  const scope = `ambush:${scene.id}:${Date.now()}`;
  const label = (t: any) =>
    tokens.filter((x: any) => x.name === t.name).length > 1 ? `${t.name} [${t.id}]` : t.name;

  const queue: any[] = [];
  for (const t of tokens) {
    const actor = t.actor;
    const hp = actor.system?.attributes?.hp;
    const why = cannotHide({
      playerOwned: Boolean(actor.hasPlayerOwner),
      container: Boolean(actor.flags?.["item-piles"]?.data?.enabled),
      hiddenToken: Boolean(t.hidden),
      alreadyHidden: CONCEALED.some((s) => actor.statuses?.has?.(s)),
      defeated: actor.statuses?.has?.("dead") || (Number(hp?.max) > 0 && Number(hp?.value) <= 0),
      hasStealth: Boolean(actor.system?.skills?.ste),
      watched: pcs.some((pc: any) => perceives(pc, t)),
    });
    if (why) {
      if (!actor.hasPlayerOwner) out[label(t)] = `stays (${why})`;
    } else queue.push(t);
  }

  const one = async (t: any): Promise<void> => {
    try {
      const { hide, reason } = await choose(t, scene, scope, api, perceives);
      if (hide) await hideNow(t);
      out[label(t)] = `${hide ? "hides" : "stays visible"}${reason ? ` — ${reason}` : ""}`;
    } catch (err) {
      out[label(t)] = `stays (no decision: ${(err as Error).message})`;
    }
    log(`ambush: ${label(t)} ${out[label(t)]}`);
  };
  for (let i = 0; i < queue.length; i += PARALLEL)
    await Promise.all(queue.slice(i, i + PARALLEL).map(one));
  forgetLore(scope);
  return out;
}

async function choose(
  token: any,
  scene: any,
  scope: string,
  api: any,
  perceives: (a: any, b: any) => boolean,
): Promise<{ hide: boolean; reason: string }> {
  const snap = snapshot({ token, actor: token.actor }, perceives);
  const ste = token.actor.system.skills.ste;
  const mod = Number(ste.total ?? ste.mod) || 0;
  const sees = snap?.npc.creatures.length
    ? snap.npc.creatures.map((c) => `${c.name} (${c.side}, ${c.distanceFt} ft)`).join(", ")
    : "nobody";
  const lore = loreParagraph(await loreWithin(token, scope));
  const user = [
    `You are ${token.name} (${DISPOSITION[token.disposition] ?? "neutral"}), on "${scene.name}".`,
    snap ? `How you fight: ${snap.tactics}` : "",
    `Your Stealth: ${mod >= 0 ? "+" : ""}${mod}${Number(ste.proficient) > 0 ? " (trained)" : ""}.`,
    `You can see: ${sees}.`,
    lore,
    "Do you hide now?",
  ]
    .filter(Boolean)
    .join("\n");
  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: AMBUSH_SYSTEM },
    { role: "user", content: user },
  ];
  const until = Date.now() + DECISION_MS;
  let problem = "";
  for (let attempt = 0; attempt < 2 && Date.now() < until; attempt++) {
    if (problem) messages.push({ role: "user", content: `(${problem}) One JSON object, please.` });
    const text: string = await api.llm.complete({
      model: npcModel(),
      messages,
      maxTokens: 200,
      temperature: 0.7,
      reasoning: { effort: "low" },
      signal: AbortSignal.timeout(Math.max(1, until - Date.now())),
    });
    messages.push({ role: "assistant", content: text });
    try {
      return parseAmbushReply(text);
    } catch (err) {
      problem = (err as Error).message;
    }
  }
  throw new Error(problem || "out of time");
}

/** A real Stealth roll, seen only by Gamemasters; Stealthy (if active) hides it with that total. */
async function hideNow(token: any): Promise<void> {
  const actor = token.actor;
  await actor.rollSkill({ skill: "ste" }, { configure: false }, { rollMode: "gm" });
  if (game.modules.get("stealthy")?.active) return;
  const known = (CONFIG.statusEffects ?? []).some((s: any) => s.id === "hiding");
  if (known && !actor.statuses?.has?.("hiding")) {
    try {
      await actor.toggleStatusEffect("hiding", { active: true });
    } catch (err) {
      warn(`ambush: could not mark ${token.name} hiding:`, err);
    }
  }
}
