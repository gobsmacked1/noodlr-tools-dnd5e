// Doors the party must work at (user, 2026-12-20): secret doors are found, locked doors picked or
// forced, by the player's own check against the scene's DC. The DC is the user's formula, set on every
// door when the active scene loads: 10 + the higher of the scene's highest NPC challenge rating and
// its highest PC level (a level-3 party in a CR 13 archmage's tower meets DC 23 locks).
// Lock & Key and Perceptive, when active, get the same DCs in their own flags (their pick / break DCs,
// their passive and active spotting DCs), so their own tools agree; without them the DC is ours.
// The verbs are the user's sanctioned exception to "a verb never reads a die", as the combat skill
// actions are: the roll is the player's, the verb compares it with the DC and opens the way.

import { MODULE_ID, log } from "./constants";

const D = () => (globalThis as any).CONST?.WALL_DOOR_TYPES ?? { NONE: 0, DOOR: 1, SECRET: 2 };
const S = () => (globalThis as any).CONST?.WALL_DOOR_STATES ?? { CLOSED: 0, OPEN: 1, LOCKED: 2 };

/** The user's formula: 10 + the higher of the highest CR and the highest PC level (at least 10). */
export function dcFor(crs: number[], levels: number[]): number {
  const top = Math.max(0, ...crs.filter(Number.isFinite), ...levels.filter(Number.isFinite));
  return 10 + Math.floor(top);
}

export function sceneDc(scene: any): number {
  const tokens = [...(scene?.tokens ?? [])].filter((t: any) => t.actor);
  return dcFor(
    tokens
      .filter((t: any) => !t.actor.hasPlayerOwner && t.actor.type === "npc")
      .map((t: any) => Number(t.actor.system?.details?.cr) || 0),
    tokens
      .filter((t: any) => t.actor.hasPlayerOwner)
      .map((t: any) => Number(t.actor.system?.details?.level) || 0),
  );
}

/** Set the DC on every door of the scene (ours, and Lock & Key's / Perceptive's where active). */
export async function setDoorDcs(scene: any): Promise<number> {
  const dc = sceneDc(scene);
  const lnk = game.modules.get("LocknKey")?.active;
  const per = game.modules.get("perceptive")?.active;
  const updates: any[] = [];
  for (const w of scene?.walls ?? []) {
    if (w.door === D().NONE) continue;
    const u: any = { _id: w.id };
    if (w.flags?.[MODULE_ID]?.dc !== dc) u[`flags.${MODULE_ID}.dc`] = dc;
    if (lnk && (w.ds === S().LOCKED || w.flags?.LocknKey?.LockableFlag)) {
      if (w.flags?.LocknKey?.LockDCFlag !== dc) u["flags.LocknKey.LockDCFlag"] = dc;
      if (w.flags?.LocknKey?.LockBreakDCFlag !== dc) u["flags.LocknKey.LockBreakDCFlag"] = dc;
    }
    if (per && w.door === D().SECRET) {
      if (w.flags?.perceptive?.canbeSpottedFlag !== true)
        u["flags.perceptive.canbeSpottedFlag"] = true;
      if (w.flags?.perceptive?.PPDCFlag !== dc) u["flags.perceptive.PPDCFlag"] = dc;
      if (w.flags?.perceptive?.APDCFlag !== dc) u["flags.perceptive.APDCFlag"] = dc;
    }
    if (Object.keys(u).length > 1) updates.push(u);
  }
  if (updates.length) {
    await scene.updateEmbeddedDocuments("Wall", updates);
    log(`doors: DC ${dc} on ${updates.length} door(s) of ${scene.name}`);
  }
  return dc;
}

/** On the primary GM, when the active scene's canvas loads (world launch, scene activation). */
export function watchDoorDcs(): void {
  Hooks.on("canvasReady", () => {
    const scene = (globalThis as any).canvas?.scene;
    if (!game.users?.activeGM?.isSelf || !scene?.active) return;
    void setDoorDcs(scene).catch((err) => log(`doors: could not set DCs (${err?.message ?? err})`));
  });
}

// --- the player's verbs ----------------------------------------------------------------------------

function refuse(message: string): never {
  const err: any = new Error(message);
  err.playerMessage = message;
  throw err;
}

/** The character the player acts with: a speaking token they own, else their character's token. */
function actingToken(ctx: any): any {
  const scene = ctx.scene ?? (globalThis as any).canvas?.scene;
  const owned = [...(scene?.tokens ?? [])].filter(
    (t: any) => t.actor?.hasPlayerOwner && t.actor.testUserPermission(ctx.user, "OWNER"),
  );
  const spoken = owned.find((t: any) => (ctx.speakers ?? []).some((s: any) => s?.id === t.id));
  const tok =
    spoken ?? owned.find((t: any) => t.actor.id === ctx.user?.character?.id) ?? owned[0] ?? null;
  if (!tok) refuse("You have no character on this scene.");
  return tok;
}

function inFight(scene: any): boolean {
  return Boolean(game.combats?.some((c: any) => c.started && c.scene?.id === scene?.id));
}

function centreOf(t: any): { x: number; y: number } {
  const g = Number(t.parent?.grid?.size) || 100;
  return { x: t.x + ((Number(t.width) || 1) * g) / 2, y: t.y + ((Number(t.height) || 1) * g) / 2 };
}

/** Distance from a point to a wall segment, in pixels, and the segment's nearest point. */
export function toSegment(
  p: { x: number; y: number },
  c: number[],
): { d: number; at: { x: number; y: number } } {
  const [x0, y0, x1, y1] = c;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = dx * dx + dy * dy || 1;
  const k = Math.max(0, Math.min(1, ((p.x - x0) * dx + (p.y - y0) * dy) / len));
  const at = { x: x0 + k * dx, y: y0 + k * dy };
  return { d: Math.hypot(p.x - at.x, p.y - at.y), at };
}

/** Nothing but the door itself between the character and it (tested to a point just short of it). */
function inSight(from: { x: number; y: number }, at: { x: number; y: number }, g: number): boolean {
  const d = Math.hypot(at.x - from.x, at.y - from.y) || 1;
  const short = {
    x: at.x - ((at.x - from.x) / d) * g * 0.15,
    y: at.y - ((at.y - from.y) / d) * g * 0.15,
  };
  const sight = (CONFIG as any).Canvas?.polygonBackends?.sight;
  return !sight?.testCollision?.(from, short, { type: "sight", mode: "any" });
}

/** Doors near the character that it can see, nearest first, with their distance in squares. */
function doorsNear(tok: any, squares: number, keep: (w: any) => boolean): any[] {
  const scene = tok.parent;
  const g = Number(scene?.grid?.size) || 100;
  const from = centreOf(tok);
  return [...(scene?.walls ?? [])]
    .filter((w: any) => w.door !== D().NONE && keep(w))
    .map((w: any) => ({ w, ...toSegment(from, w.c) }))
    .filter((r: any) => r.d <= squares * g && inSight(from, r.at, g))
    .sort((a: any, b: any) => a.d - b.d)
    .map((r: any) => r.w);
}

const doorDc = (w: any) => Number(w.flags?.[MODULE_ID]?.dc) || sceneDc(w.parent);

async function rolled(r: any): Promise<number> {
  const roll = Array.isArray(r) ? r[0] : r;
  const total = Number(roll?.total);
  if (!Number.isFinite(total)) refuse("The roll did not happen.");
  return total;
}

const common = {
  audience: "player",
  params: [
    {
      name: "character",
      type: "string",
      description: "which of your characters, if you play several",
    },
  ],
  available: (ctx: any) => Boolean(ctx.scene) && !inFight(ctx.scene),
};

export const searchVerb = {
  ...common,
  name: "search",
  summary:
    "Search the walls around your character for hidden doors: a Wisdom (Perception) check, or Intelligence (Investigation) if the player says so. Finds secret doors within 15 feet that the character can see.",
  params: [
    ...common.params,
    { name: "skill", type: "string", description: "perception (default) or investigation" },
  ],
  async execute(args: Record<string, unknown>, ctx: any) {
    const tok = actingToken(ctx);
    if (inFight(tok.parent)) refuse("Not during a fight.");
    const skill = /invest/i.test(String(args.skill ?? "")) ? "inv" : "prc";
    const total = await rolled(await tok.actor.rollSkill({ skill }, { configure: false }));
    const found = doorsNear(tok, 3, (w) => w.door === D().SECRET).filter((w) => total >= doorDc(w));
    const undo: Record<string, unknown>[] = [];
    for (const w of found) {
      undo.push({ op: "update", uuid: w.uuid, data: { door: D().SECRET } });
      await w.update({ door: D().DOOR });
    }
    const label = skill === "inv" ? "Investigation" : "Perception";
    return found.length
      ? {
          summary: `${tok.name} searched (${label} ${total}) and found ${found.length} hidden door(s).`,
          playerSummary: `${tok.name} finds a hidden door!`,
          undo,
        }
      : {
          summary: `${tok.name} searched (${label} ${total}) and found nothing.`,
          playerSummary: `${tok.name} searches but finds nothing unusual.`,
          undo,
        };
  },
};

function lockedDoorFor(tok: any): any {
  const door = doorsNear(tok, 1, (w) => w.door === D().DOOR && w.ds === S().LOCKED)[0];
  if (!door) refuse(`There is no locked door right next to ${tok.name}.`);
  return door;
}

export const pickLockVerb = {
  ...common,
  name: "pick_lock",
  summary:
    "Pick the lock of a locked door right next to your character: a Dexterity check with thieves' tools (the character must carry them).",
  async execute(_args: Record<string, unknown>, ctx: any) {
    const tok = actingToken(ctx);
    if (inFight(tok.parent)) refuse("Not during a fight.");
    const door = lockedDoorFor(tok);
    const tools = tok.actor.items.find(
      (i: any) => i.type === "tool" && i.system?.type?.baseItem === "thief",
    );
    if (!tools) refuse(`${tok.name} has no thieves' tools.`);
    const total = await rolled(
      await tok.actor.rollToolCheck(
        { tool: "thief", ability: tools.system?.ability || "dex", item: tools },
        { configure: false },
      ),
    );
    const dc = doorDc(door);
    if (total < dc)
      return {
        summary: `${tok.name} failed to pick a lock (${total} vs DC ${dc}).`,
        playerSummary: "The lock holds.",
        undo: [],
      };
    await door.update({ ds: S().CLOSED });
    return {
      summary: `${tok.name} picked a lock (${total} vs DC ${dc}).`,
      playerSummary: `${tok.name} picks the lock. The door is unlocked.`,
      undo: [{ op: "update", uuid: door.uuid, data: { ds: S().LOCKED } }],
    };
  },
};

export const forceDoorVerb = {
  ...common,
  name: "force_door",
  summary:
    "Force a locked door right next to your character: a Strength (Athletics) check. On a success the door bursts open, noisily.",
  async execute(_args: Record<string, unknown>, ctx: any) {
    const tok = actingToken(ctx);
    if (inFight(tok.parent)) refuse("Not during a fight.");
    const door = lockedDoorFor(tok);
    const total = await rolled(await tok.actor.rollSkill({ skill: "ath" }, { configure: false }));
    const dc = doorDc(door);
    if (total < dc)
      return {
        summary: `${tok.name} failed to force a door (${total} vs DC ${dc}).`,
        playerSummary: "The door does not give.",
        undo: [],
      };
    await door.update({ ds: S().OPEN });
    return {
      summary: `${tok.name} forced a door open (${total} vs DC ${dc}).`,
      playerSummary: `${tok.name} forces the door open with a crash.`,
      undo: [{ op: "update", uuid: door.uuid, data: { ds: S().LOCKED } }],
    };
  },
};
