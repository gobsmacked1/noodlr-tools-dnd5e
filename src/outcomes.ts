// How a fight ends early for one NPC (the user's rules, 2026-12-18), as hidden noodlr verbs: no model
// can name them, only this module's code runs them through `api.verbs.run`, so each one is checked
// and written to noodlr's action ledger with the steps that undo it.
//
//   npc_flee_start  — the creature turns to run (it will not attack again);
//   npc_flee_escape — it reached the edge: half its XP to the party, then its token leaves the scene;
//   npc_surrender   — Neutral, full XP to the party, its belongings dropped as an Item Piles pile
//                     beside it (or, without Item Piles, given to the nearest standing PC);
//   npc_mercy       — Neutral; the party's coin, held weapons and donned armour go to the creature.

import { MODULE_ID, log, warn } from "./constants";

type UndoOp = Record<string, unknown>;
const NEUTRAL = 0;

const tokenParam = [
  { name: "token", type: "string", required: true, description: "the NPC token's uuid" },
];

async function npcToken(args: Record<string, unknown>): Promise<any> {
  const doc = await (globalThis as any).fromUuid(String(args.token ?? ""));
  if (!doc?.actor || doc.documentName !== "Token") throw new Error("no such NPC token");
  return doc;
}

/** The player characters fighting this creature: player-owned combatants of its scene's combat. */
function party(token: any): any[] {
  const combat = game.combats?.find((c: any) => c.scene?.id === token.parent?.id && c.started);
  const actors = (combat?.combatants ?? [])
    .map((c: any) => c.actor)
    .filter(
      (a: any) => a?.hasPlayerOwner && a.system?.isCharacter !== false && a.type === "character",
    );
  return [...new Set(actors)];
}

/** Award `amount` XP split across the party with dnd5e's own Award; the undo restores each total. */
async function awardXp(amount: number, actors: any[]): Promise<{ undo: UndoOp[]; each: number }> {
  const Award = (globalThis as any).dnd5e?.applications?.Award;
  if (!amount || !actors.length || !Award?.awardXP) return { undo: [], each: 0 };
  const undo = actors.map((a) => ({
    op: "update",
    uuid: a.uuid,
    data: { "system.details.xp.value": Number(a.system?.details?.xp?.value) || 0 },
  }));
  await Award.awardXP(amount, actors, { each: false });
  return { undo, each: Math.floor(amount / actors.length) };
}

const physical = (i: any) =>
  typeof i?.system?.quantity === "number" &&
  !(i.type === "weapon" && i.system?.type?.value === "natural");

/** Move items from one actor to another; the undo puts them back where they were (same ids). */
async function moveItems(from: any, to: any, items: any[]): Promise<UndoOp[]> {
  if (!items.length) return [];
  const data = items.map((i) => {
    const o = i.toObject();
    delete o._id;
    return o;
  });
  const created = await to.createEmbeddedDocuments("Item", data);
  const originals = items.map((i) => i.toObject());
  await from.deleteEmbeddedDocuments(
    "Item",
    items.map((i) => i.id),
  );
  return [
    ...created.map((c: any) => ({ op: "delete", uuid: c.uuid })),
    ...originals.map((o) => ({
      op: "create",
      documentName: "Item",
      parentUuid: from.uuid,
      data: o,
    })),
  ];
}

const COINS = ["pp", "gp", "ep", "sp", "cp"];

/** Move all coin from one actor to another; the undo restores both purses. */
async function moveCoin(from: any, to: any): Promise<UndoOp[]> {
  const a = from.system?.currency ?? {};
  const b = to.system?.currency ?? {};
  if (!COINS.some((k) => Number(a[k]) > 0)) return [];
  const undo = [
    { op: "update", uuid: from.uuid, data: { "system.currency": { ...a } } },
    { op: "update", uuid: to.uuid, data: { "system.currency": { ...b } } },
  ];
  const sum = Object.fromEntries(COINS.map((k) => [k, (Number(b[k]) || 0) + (Number(a[k]) || 0)]));
  await to.update({ "system.currency": sum });
  await from.update({ "system.currency": Object.fromEntries(COINS.map((k) => [k, 0])) });
  return undo;
}

async function setFlag(token: any, key: string, undo: UndoOp[]): Promise<void> {
  const before = token.getFlag(MODULE_ID, key);
  await token.setFlag(MODULE_ID, key, true);
  undo.push({
    op: "update",
    uuid: token.uuid,
    data:
      before === undefined
        ? { [`flags.${MODULE_ID}.-=${key}`]: null }
        : { [`flags.${MODULE_ID}.${key}`]: before },
  });
}

async function standDown(token: any, undo: UndoOp[]): Promise<void> {
  if (token.disposition === NEUTRAL) return;
  undo.push({ op: "update", uuid: token.uuid, data: { disposition: token.disposition } });
  await token.update({ disposition: NEUTRAL });
}

async function announce(token: any, text: string): Promise<void> {
  await ChatMessage.create({
    content: `<p>${foundry.utils.escapeHTML(text)}</p>`,
    speaker: ChatMessage.getSpeaker({ token }),
  });
}

const verbs = [
  {
    name: "npc_flee_start",
    audience: "gm",
    hidden: true,
    summary: "An NPC turns to flee the fight (noodlr-tools-dnd5e).",
    params: tokenParam,
    async execute(args: Record<string, unknown>) {
      const token = await npcToken(args);
      const undo: UndoOp[] = [];
      await setFlag(token, "fleeing", undo);
      return { summary: `${token.name} turns to flee.`, undo };
    },
  },
  {
    name: "npc_flee_escape",
    audience: "gm",
    hidden: true,
    summary: "A fleeing NPC escapes at the scene's edge: half its XP to the party, token removed.",
    params: tokenParam,
    async execute(args: Record<string, unknown>) {
      const token = await npcToken(args);
      const xp = Math.floor((Number(token.actor.system?.details?.xp?.value) || 0) / 2);
      const pcs = party(token);
      const award = await awardXp(xp, pcs);
      const undo: UndoOp[] = [...award.undo];
      for (const c of game.combats?.contents ?? []) {
        const mine = c.combatants.filter((x: any) => x.tokenId === token.id);
        for (const x of mine) {
          undo.push({
            op: "create",
            documentName: "Combatant",
            parentUuid: c.uuid,
            data: x.toObject(),
          });
          await x.delete();
        }
      }
      // Last in the list, so undo (newest first) recreates the token before its combatant.
      const data = token.toObject();
      const scene = token.parent;
      // dnd5e can roll new hit points for every token created: give this one its own back, after the
      // token itself (steps run last-first).
      const hp = token.actorLink ? null : token.actor._source?.system?.attributes?.hp;
      if (hp)
        undo.push({
          op: "update",
          uuid: token.actor.uuid,
          data: { "system.attributes.hp": foundry.utils.deepClone(hp) },
        });
      undo.push({ op: "create", documentName: "Token", parentUuid: scene.uuid, data });
      await token.delete();
      const gained = award.each ? ` The party gains ${award.each} XP each.` : "";
      await ChatMessage.create({
        content: `<p>${foundry.utils.escapeHTML(`${data.name} escapes.${gained}`)}</p>`,
      });
      return { summary: `${data.name} fled the scene.${gained}`, undo };
    },
  },
  {
    name: "npc_surrender",
    audience: "gm",
    hidden: true,
    summary: "An NPC surrenders: Neutral, full XP to the party, its belongings to the nearest PC.",
    params: tokenParam,
    async execute(args: Record<string, unknown>) {
      const token = await npcToken(args);
      const actor = token.actor;
      const pcs = party(token);
      const undo: UndoOp[] = [];
      await standDown(token, undo);
      await setFlag(token, "surrendered", undo);
      const award = await awardXp(Number(actor.system?.details?.xp?.value) || 0, pcs);
      undo.push(...award.undo);
      const items = [...actor.items].filter(physical);
      let loot = "";
      const pile = await dropAsPile(token, items, undo);
      if (pile) {
        loot = items.length || pile.coin ? ` It drops its belongings (${pile.name}).` : "";
      } else {
        const taker = nearestStanding(token, pcs);
        if (taker) {
          undo.push(...(await moveItems(actor, taker, items)));
          undo.push(...(await moveCoin(actor, taker)));
          loot = items.length
            ? ` ${taker.name} takes ${items.map((i: any) => i.name).join(", ")}.`
            : "";
        }
      }
      const gained = award.each ? ` The party gains ${award.each} XP each.` : "";
      await announce(token, `${token.name} surrenders.${loot}${gained}`);
      return { summary: `${token.name} surrendered.${loot}${gained}`, undo };
    },
  },
  {
    name: "npc_mercy",
    audience: "gm",
    hidden: true,
    summary:
      "An NPC spares the party: Neutral; the party's coin, held weapons and armour go to it.",
    params: tokenParam,
    async execute(args: Record<string, unknown>) {
      const token = await npcToken(args);
      const actor = token.actor;
      const undo: UndoOp[] = [];
      await standDown(token, undo);
      await setFlag(token, "merciful", undo);
      const taken: string[] = [];
      for (const pc of party(token)) {
        const gear = [...pc.items].filter(
          (i: any) =>
            i.system?.equipped &&
            ((i.type === "weapon" && i.system?.type?.value !== "natural") || i.isArmor),
        );
        undo.push(...(await moveItems(pc, actor, gear)));
        undo.push(...(await moveCoin(pc, actor)));
        if (gear.length) taken.push(`${pc.name}'s ${gear.map((i: any) => i.name).join(", ")}`);
      }
      const what = taken.length ? ` It takes ${taken.join("; ")}, and every coin.` : "";
      await announce(token, `${token.name} spares you.${what}`);
      return { summary: `${token.name} showed mercy.${what}`, undo };
    },
  },
];

/**
 * With Item Piles active, a surrendering creature's belongings and coin become a pile beside it
 * (Item Piles' own API); the undo deletes the pile and gives the creature its things back. Null when
 * Item Piles is absent or refuses, so the caller hands the loot over instead.
 */
async function dropAsPile(
  token: any,
  items: any[],
  undo: UndoOp[],
): Promise<{ name: string; coin: boolean } | null> {
  const api = (globalThis as any).game?.itempiles?.API;
  if (!game.modules.get("item-piles")?.active || typeof api?.createItemPile !== "function")
    return null;
  const actor = token.actor;
  const coin = { ...(actor.system?.currency ?? {}) };
  const hasCoin = COINS.some((k) => Number(coin[k]) > 0);
  if (!items.length && !hasCoin) return { name: "nothing", coin: false };
  const g = Number(token.parent?.grid?.size) || 100;
  const name = `${token.name}'s belongings`;
  let made: any;
  try {
    made = await api.createItemPile({
      position: { x: token.x + g, y: token.y },
      sceneId: token.parent.id,
      items: items.map((i) => i.toObject()),
      tokenOverrides: { name },
    });
  } catch (err) {
    warn(`Item Piles would not make a pile for ${token.name}:`, err);
    return null;
  }
  if (!made?.tokenUuid) return null;
  undo.push({ op: "delete", uuid: made.tokenUuid });
  // Item Piles fills an unlinked pile a moment after creating it.
  await new Promise((r) => setTimeout(r, 600));
  if (hasCoin) {
    const pile = await (globalThis as any).fromUuid(made.tokenUuid);
    await pile?.actor?.update({ "system.currency": coin });
    undo.push({ op: "update", uuid: actor.uuid, data: { "system.currency": coin } });
    await actor.update({ "system.currency": Object.fromEntries(COINS.map((k) => [k, 0])) });
  }
  if (items.length) {
    const originals = items.map((i) => i.toObject());
    await actor.deleteEmbeddedDocuments(
      "Item",
      items.map((i) => i.id),
    );
    for (const o of originals)
      undo.push({ op: "create", documentName: "Item", parentUuid: actor.uuid, data: o });
  }
  return { name, coin: hasCoin };
}

function nearestStanding(token: any, pcs: any[]): any | null {
  const at = token.object?.center ?? { x: token.x, y: token.y };
  let best: any = null;
  let bestD = Infinity;
  for (const a of pcs) {
    if ((Number(a.system?.attributes?.hp?.value) || 0) <= 0) continue;
    const t = a.getActiveTokens?.()[0];
    if (!t) continue;
    const d = Math.hypot(t.center.x - at.x, t.center.y - at.y);
    if (d < bestD) {
      bestD = d;
      best = a;
    }
  }
  return best;
}

/** Register the outcome verbs with noodlr (0.18.0+); false when it cannot run them. */
export function registerOutcomes(api: any): boolean {
  if (!api?.verbs?.run || !api?.verbs?.register) return false;
  for (const v of verbs) if (!api.verbs.register(v)) warn(`could not register ${v.name}`);
  return true;
}

/** Run one outcome verb; its result (or the refusal) is logged. */
export async function runOutcome(name: string, token: any): Promise<boolean> {
  const api = game.modules.get("noodlr")?.api;
  if (!api?.verbs?.run) return false;
  const r = await api.verbs.run(
    name,
    { token: token.uuid },
    { source: MODULE_ID, scene: token.parent },
  );
  if (r?.ok) log(`${name}: ${r.summary}`);
  else warn(`${name} for ${token.name} failed: ${r?.summary ?? "no result"}`);
  return Boolean(r?.ok);
}
