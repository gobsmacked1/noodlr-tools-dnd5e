// Settling a dealing, and hirelings (the user's rules, 2026-12-19).
//
//   npc_dealing      — hidden verb: the fee from the PC's purse to the NPC (when it is paid), the
//                      cooldown for this PC and dealing, and for a successful Recruit the contract: the
//                      NPC turns Friendly and follows its employer for 24 hours of game time.
//   npc_hireling_end — hidden verb: the contract is over; the hireling goes back where it came from.
//
// A hireling walks to stay within two squares of its employer after each of their moves out of combat,
// joins any fight its employer is in, and fights for the party. When its 24 hours are up, its employer
// is asked whether to pay for another day; without an answer, or the coin, it leaves.

import { MODULE_ID, log, warn } from "./constants";
import {
  add,
  coinsFor,
  cooldownSeconds,
  feePaid,
  pay,
  performs,
  purse,
  type Dealing,
  type Tier,
} from "./dealings-rules";
import { SOCKET, cooldownKey, hirelingOf } from "./dealings";
import { heldByFight } from "./fight";

type UndoOp = Record<string, unknown>;
const DAY = 86_400;
const FRIENDLY = 1;

async function doc(uuid: unknown): Promise<any> {
  return (globalThis as any).fromUuid(String(uuid ?? ""));
}

async function setFlag(target: any, key: string, value: unknown, undo: UndoOp[]): Promise<void> {
  const before = target.getFlag(MODULE_ID, key);
  undo.push({
    op: "update",
    uuid: target.uuid,
    data:
      before === undefined
        ? { [`flags.${MODULE_ID}.-=${key}`]: null }
        : { [`flags.${MODULE_ID}.${key}`]: before },
  });
  if (value === undefined) await target.unsetFlag(MODULE_ID, key);
  else await target.setFlag(MODULE_ID, key, value);
}

/** Move `fee` copper from `payer` to `payee`, making change; false when the payer cannot afford it. */
async function payFee(payer: any, payee: any, fee: number, undo: UndoOp[]): Promise<boolean> {
  const from = purse(payer.system?.currency);
  const after = pay(from, fee);
  if (!after) return false;
  const to = purse(payee.system?.currency);
  undo.push({ op: "update", uuid: payer.uuid, data: { "system.currency": { ...from } } });
  undo.push({ op: "update", uuid: payee.uuid, data: { "system.currency": { ...to } } });
  await payer.update({ "system.currency": after });
  await payee.update({ "system.currency": add(to, coinsFor(fee)) });
  return true;
}

export const dealingVerb = {
  name: "npc_dealing",
  audience: "gm",
  hidden: true,
  summary:
    "Settle a dealing with an NPC: the fee, the cooldown, and a hireling's contract (noodlr-tools-dnd5e).",
  params: [
    { name: "npc", type: "string", required: true, description: "NPC token uuid" },
    { name: "pc", type: "string", required: true, description: "PC token uuid" },
    {
      name: "dealing",
      type: "string",
      required: true,
      description: "bribe, parley, insight, recruit",
    },
    { name: "tier", type: "string", required: true, description: "the roll's result" },
    { name: "fee", type: "number", required: true, description: "copper pieces" },
    { name: "user", type: "string", required: true, description: "the player's user id" },
  ],
  async execute(args: Record<string, unknown>) {
    const npc = await doc(args.npc);
    const pc = await doc(args.pc);
    if (!npc?.actor || !pc?.actor) throw new Error("no such tokens");
    const dealing = String(args.dealing) as Dealing;
    const tier = String(args.tier) as Tier;
    const fee = Math.max(0, Math.floor(Number(args.fee) || 0));
    const undo: UndoOp[] = [];
    let paid = false;
    if (fee && feePaid(tier)) {
      paid = await payFee(pc.actor, npc.actor, fee, undo);
      if (!paid) throw new Error(`${pc.name} cannot pay the fee`);
    }
    const now = Number(game.time?.worldTime) || 0;
    const wait = dealing === "insight" ? DAY : cooldownSeconds(tier);
    if (wait) {
      const cds = { ...(npc.getFlag(MODULE_ID, "cooldowns") ?? {}) };
      cds[cooldownKey(dealing, pc.actor.id)] = now + wait;
      await setFlag(npc, "cooldowns", cds, undo);
    }
    let hired = false;
    if (dealing === "recruit" && performs(tier)) {
      if (hirelingOf(String(args.user))) throw new Error("that player already has a hireling");
      await setFlag(
        npc,
        "hireling",
        {
          employerUser: String(args.user),
          employerActor: pc.actor.id,
          until: now + DAY,
          fee,
          origin: { sceneId: npc.parent.id, x: npc.x, y: npc.y, disposition: npc.disposition },
        },
        undo,
      );
      if (npc.disposition !== FRIENDLY) {
        undo.push({ op: "update", uuid: npc.uuid, data: { disposition: npc.disposition } });
        await npc.update({ disposition: FRIENDLY });
      }
      hired = true;
    }
    return {
      summary: `${pc.name} → ${npc.name}: ${dealing}, ${tier}${paid ? `, paid ${fee} cp` : ""}${hired ? `; hired for a day` : ""}.`,
      undo,
    };
  },
};

export const hirelingEndVerb = {
  name: "npc_hireling_end",
  audience: "gm",
  hidden: true,
  summary:
    "A hireling's contract ends: it turns back to its old disposition and goes back where it came from.",
  params: [
    { name: "token", type: "string", required: true, description: "the hireling's token uuid" },
  ],
  async execute(args: Record<string, unknown>) {
    const t = await doc(args.token);
    const h = t?.getFlag?.(MODULE_ID, "hireling");
    if (!t || !h) throw new Error("not a hireling");
    const undo: UndoOp[] = [];
    await setFlag(t, "hireling", undefined, undo);
    if (t.disposition !== h.origin?.disposition) {
      undo.push({ op: "update", uuid: t.uuid, data: { disposition: t.disposition } });
      await t.update({ disposition: Number(h.origin?.disposition ?? 0) });
    }
    const home = game.scenes?.get(h.origin?.sceneId);
    if (home && home.id === t.parent.id) {
      undo.push({ op: "update", uuid: t.uuid, data: { x: t.x, y: t.y } });
      await t.move({ x: h.origin.x, y: h.origin.y, action: "displace" }, { animate: false });
    } else if (home) {
      // Back to the scene it was hired on: a new token there, this one gone.
      const data = t.toObject();
      const [made] = await home.createEmbeddedDocuments("Token", [
        { ...data, _id: undefined, x: h.origin.x, y: h.origin.y },
      ]);
      if (made) undo.push({ op: "delete", uuid: made.uuid });
      undo.push({ op: "create", documentName: "Token", parentUuid: t.parent.uuid, data });
      await t.delete();
    }
    return { summary: `${t.name}'s contract is over; it leaves.`, undo };
  },
};

/** Every hireling token in the world. */
function hirelings(): any[] {
  const out: any[] = [];
  for (const s of game.scenes ?? [])
    for (const t of s.tokens ?? []) if (t.getFlag?.(MODULE_ID, "hireling")) out.push(t);
  return out;
}

/** After an employer's move out of combat, the hireling walks to within two squares of them. */
async function follow(moved: any, movement: any): Promise<void> {
  const scene = moved.parent;
  if (heldByFight(moved)) return;
  const g = Number(scene.grid?.size) || 100;
  // While the hook runs the document still holds the start of the move; where it got to is the last
  // waypoint it passed.
  const end = movement?.passed?.waypoints?.at?.(-1) ?? moved;
  const at = { x: Number(end.x ?? moved.x), y: Number(end.y ?? moved.y) };
  for (const t of scene.tokens ?? []) {
    const h = t.getFlag?.(MODULE_ID, "hireling");
    if (!h || h.employerActor !== moved.actor?.id || t.id === moved.id || heldByFight(t)) continue;
    const dx = t.x - at.x;
    const dy = t.y - at.y;
    const squares = Math.hypot(dx, dy) / g;
    if (squares <= 2) continue;
    // Stop one square short of the employer, on the side the hireling is coming from.
    const k = g / Math.hypot(dx, dy);
    const dest = t.getSnappedPosition?.({ x: at.x + dx * k, y: at.y + dy * k }) ?? {
      x: at.x + g,
      y: at.y,
    };
    try {
      await t.move({ x: dest.x, y: dest.y });
    } catch (err) {
      warn(`${t.name} could not follow:`, err);
    }
  }
}

/** A fight its employer is in: the hireling joins it, on the party's side. */
async function joinFight(combat: any): Promise<void> {
  const pcs = new Set(combat.combatants.map((c: any) => c.actor?.id));
  const scene = combat.scene;
  const add = [...(scene?.tokens ?? [])].filter(
    (t: any) =>
      t.getFlag?.(MODULE_ID, "hireling") &&
      pcs.has(t.getFlag(MODULE_ID, "hireling").employerActor) &&
      !combat.combatants.some((c: any) => c.tokenId === t.id),
  );
  if (!add.length) return;
  await CONFIG.Token.documentClass.createCombatants(add, { combat });
  const ids = combat.combatants
    .filter((c: any) => add.some((t: any) => t.id === c.tokenId))
    .map((c: any) => c.id);
  if (ids.length) await combat.rollInitiative(ids);
  log(`hirelings join the fight: ${add.map((t: any) => t.name).join(", ")}`);
}

const offered = new Set<string>();

/** At the end of 24 hours: ask the employer to renew (pay another day), else the hireling leaves. */
async function checkContracts(): Promise<void> {
  const now = Number(game.time?.worldTime) || 0;
  const api = game.modules.get("noodlr")?.api;
  for (const t of hirelings()) {
    const h = t.getFlag(MODULE_ID, "hireling");
    if (Number(h.until) > now || offered.has(t.uuid)) continue;
    const employer = game.users?.get(h.employerUser);
    if (!employer?.active) {
      await api?.verbs?.run?.(
        "npc_hireling_end",
        { token: t.uuid },
        { source: MODULE_ID, scene: t.parent },
      );
      continue;
    }
    offered.add(t.uuid);
    game.socket?.emit(SOCKET, {
      type: "renew-offer",
      to: employer.id,
      token: t.uuid,
      name: t.name,
      fee: h.fee,
    });
    // No answer within two minutes of real time: the hireling leaves.
    setTimeout(() => {
      if (!offered.has(t.uuid)) return;
      offered.delete(t.uuid);
      void api?.verbs?.run?.(
        "npc_hireling_end",
        { token: t.uuid },
        { source: MODULE_ID, scene: t.parent },
      );
    }, 120_000);
  }
}

export const hirelingRenewVerb = {
  name: "npc_hireling_renew",
  audience: "gm",
  hidden: true,
  summary: "A hireling's employer pays for another day of service.",
  params: [
    { name: "token", type: "string", required: true, description: "the hireling's token uuid" },
  ],
  async execute(args: Record<string, unknown>) {
    const t = await doc(args.token);
    const h = t?.getFlag?.(MODULE_ID, "hireling");
    const employer = h ? game.actors?.get(h.employerActor) : null;
    if (!t || !h || !employer) throw new Error("not a hireling with an employer");
    const undo: UndoOp[] = [];
    if (!(await payFee(employer, t.actor, Number(h.fee) || 0, undo)))
      throw new Error(`${employer.name} cannot pay another day`);
    await setFlag(t, "hireling", { ...h, until: (Number(game.time?.worldTime) || 0) + DAY }, undo);
    return { summary: `${t.name} stays on another day for ${employer.name}.`, undo };
  },
};

async function renew(tokenUuid: string, userId: string, yes: boolean): Promise<void> {
  if (!offered.delete(tokenUuid)) return;
  const t = await doc(tokenUuid);
  const h = t?.getFlag?.(MODULE_ID, "hireling");
  const api = game.modules.get("noodlr")?.api;
  if (!t || !h || h.employerUser !== userId) return;
  const run = (verb: string) =>
    api?.verbs?.run?.(verb, { token: t.uuid }, { source: MODULE_ID, scene: t.parent });
  const kept = yes ? await run("npc_hireling_renew") : null;
  if (!kept?.ok) await run("npc_hireling_end");
}

/** The employer's side of a renewal offer. */
async function askRenewal(msg: any): Promise<void> {
  if (msg.to !== game.user?.id) return;
  const DialogV2 = foundry.applications.api.DialogV2;
  const { coinText } = await import("./dealings-rules");
  const yes = await DialogV2.confirm({
    window: { title: `${msg.name}'s day is up` },
    content: `<p>${foundry.utils.escapeHTML(msg.name)} will stay on another day for <strong>${coinText(Number(msg.fee) || 0)}</strong>.</p>`,
    yes: { label: "Pay for another day" },
    no: { label: "Let them go" },
    rejectClose: false,
  }).catch(() => false);
  game.socket?.emit(SOCKET, {
    type: "renew-answer",
    userId: game.user!.id,
    token: msg.token,
    yes: Boolean(yes),
  });
}

export function watchHirelings(): void {
  Hooks.on("moveToken", (moved: any, movement: any) => {
    if (game.users?.activeGM?.isSelf && moved?.actor?.hasPlayerOwner) void follow(moved, movement);
  });
  Hooks.on("combatStart", (combat: any) => {
    if (game.users?.activeGM?.isSelf)
      void joinFight(combat).catch((e) => warn("hirelings could not join:", e));
  });
  Hooks.on("updateWorldTime", () => {
    if (game.users?.activeGM?.isSelf) void checkContracts();
  });
  game.socket?.on(SOCKET, (msg: any) => {
    if (msg?.type === "renew-offer") void askRenewal(msg);
    else if (msg?.type === "renew-answer" && game.users?.activeGM?.isSelf)
      void renew(msg.token, msg.userId, Boolean(msg.yes));
  });
}
