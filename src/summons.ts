// What a creature or character calls to its side in a fight (user, 2027-01-01): a beast, a steed, a defender
// that fights for it, on its side, with a turn right after its own (2024 rules); or a force with no will of
// its own (a Spiritual Weapon), which has no turn and strikes when its caster says so. dnd5e makes the
// creature, Midi QoL takes it away with the spell; where it appears is worked out here, not clicked.

import { log, warn } from "./constants";
import { SOCKET } from "./dealings";
import { heldByFight } from "./fight";
import { gapFt } from "./help";
import { walkToStrike } from "./party/battle";
import { wallBetween } from "./reach";

/** Forces: they strike for their caster, and are no creatures. */
const FORCE = /^(spiritual weapon|mordenkainen's sword|arcane sword)\b/i;
/** Summonings with no place in a fight. */
const AIDS =
  /^(dancing lights|mage hand|minor illusion|silent image|major image|unseen servant|find familiar|wild companion|arcane eye|clairvoyance|.*floating disk|continual flame|conjure ferryman)\b/i;

export const isForce = (item: any): boolean => FORCE.test(String(item?.name ?? ""));

export interface Calling {
  profile: string;
  uuid: string;
  name: string;
  force: boolean;
  rangeFt: number;
}

/**
 * What this activity would bring into a fight, or null: nothing for a fight, or the system would have to
 * ask which creature (one "of challenge rating 0 or less"), which nobody is there to answer.
 */
export function callingOf(item: any, activity: any): Calling | null {
  if (activity?.type !== "summon" || AIDS.test(String(item?.name ?? ""))) return null;
  if (activity.summon?.mode === "cr") return null;
  const p = [...(activity.profiles ?? [])].find((x: any) => x?.uuid);
  if (!p) return null;
  return {
    profile: String(p._id ?? ""),
    uuid: String(p.uuid),
    name: String(p.name || item.name),
    force: isForce(item),
    rangeFt: Number(activity.range?.value) || 5,
  };
}

/** The item a token was summoned with ("Actor.x.Item.y"), or "". */
export const calledBy = (token: any): string =>
  String(token?.actor?.flags?.dnd5e?.summon?.origin ?? "");

const alive = (t: any): boolean => Number(t?.actor?.system?.attributes?.hp?.value ?? 1) > 0;

/**
 * The standing creature (or force) this item has called already, or null. The same spell may be on a sheet
 * twice (prepared, and given by a feature): a Paladin called two steeds (2027-01-01).
 */
export const calledWith = (scene: any, item: any): any | null => {
  const uuid = String(item?.uuid ?? "");
  const owner = String(item?.actor?.uuid ?? item?.parent?.uuid ?? "");
  const same = (origin: string): boolean =>
    origin === uuid ||
    (Boolean(owner) &&
      origin.startsWith(`${owner}.`) &&
      (globalThis as any).fromUuidSync?.(origin, { strict: false })?.name === item.name);
  return (
    [...(scene?.tokens ?? [])].find((t: any) => calledBy(t) && alive(t) && same(calledBy(t))) ??
    null
  );
};

export const isForceToken = (token: any): boolean => {
  const origin = calledBy(token);
  return Boolean(origin) && isForce((globalThis as any).fromUuidSync?.(origin, { strict: false }));
};

/** Whether `token` was called by `actor`. */
export const belongsTo = (token: any, actor: any): boolean =>
  Boolean(actor?.uuid) && calledBy(token).startsWith(`${actor.uuid}.`);

/** Who called this creature, by name, or "". */
export function callerName(token: any): string {
  const origin = calledBy(token);
  return origin
    ? String((globalThis as any).fromUuidSync?.(origin, { strict: false })?.actor?.name ?? "")
    : "";
}

/** The copy of `uuid` dnd5e would use for `user` without making one, as its own fetchExisting looks for it. */
const copyOf = (uuid: string, itemUuid: string, user: any): any =>
  game.actors?.find(
    (a: any) =>
      a.flags?.dnd5e?.isAutoImported &&
      a.testUserPermission(user, "OWNER") &&
      (a._stats?.compendiumSource === uuid || a._stats?.duplicateSource === uuid) &&
      (!a.prototypeToken?.actorLink || a.flags?.dnd5e?.summon?.origin === itemUuid),
  );

/**
 * dnd5e brings the creature into the world first, which takes the right to create actors. A player without
 * it asks the client of the Gamemaster. True once the system can go ahead.
 */
export async function readyToCall(activity: any, uuid: string): Promise<boolean> {
  const item = String(activity.item?.uuid);
  const have = () => Boolean(game.user?.can?.("ACTOR_CREATE") || copyOf(uuid, item, game.user));
  if (have()) return true;
  game.socket?.emit(SOCKET, { type: "summon-copy", activity: activity.uuid, uuid });
  for (let n = 0; n < 25 && !have(); n++) await new Promise((r) => setTimeout(r, 200));
  return have();
}

/** On the client of the Gamemaster: the copy a player's summoning names, owned by that player. */
async function makeCopy(msg: any, senderId: string): Promise<void> {
  const user = game.users?.get(senderId);
  const a: any = await (globalThis as any).fromUuid(String(msg.activity ?? ""));
  const uuid = String(msg.uuid ?? "");
  // Only what the sheet of that player summons: never an actor of the sender's choosing.
  if (!user || a?.type !== "summon" || !a.actor?.testUserPermission(user, "OWNER")) return;
  if (![...(a.profiles ?? [])].some((p: any) => p.uuid === uuid)) return;
  const item = String(a.item?.uuid);
  if (copyOf(uuid, item, user)) return;
  const source: any = await (globalThis as any).fromUuid(uuid);
  if (source?.documentName !== "Actor") return;
  const data = source.pack ? game.actors.fromCompendium(source) : source.toObject();
  delete data._id;
  data.ownership = { default: 0, [user.id]: 3 };
  data.folder = a.actor.folder?.id ?? null;
  foundry.utils.setProperty(data, "flags.dnd5e.isAutoImported", true);
  foundry.utils.setProperty(data, "flags.dnd5e.summon.origin", item);
  if (!source.pack) foundry.utils.setProperty(data, "_stats.duplicateSource", uuid);
  await CONFIG.Actor.documentClass.create(data);
  log(`${a.actor.name}: ${source.name} brought into the world for ${user.name} to summon`);
}

export function watchSummons(): void {
  game.socket?.on(SOCKET, (msg: any, senderId: string) => {
    if (msg?.type === "summon-copy" && game.users?.activeGM?.isSelf)
      void makeCopy(msg, senderId).catch((e) => warn("a summoned creature could not be made:", e));
  });
  // Into the fight of its caller at once, also one a Gamemaster set up by hand.
  Hooks.on("createToken", (t: any) => {
    if (!game.users?.activeGM?.isSelf || !calledBy(t) || isForceToken(t)) return;
    const fight = game.combats?.find(
      (c: any) =>
        c.started &&
        c.scene?.id === t.parent?.id &&
        c.combatants.some((x: any) => belongsTo(t, x.actor)) &&
        !c.combatants.some((x: any) => x.tokenId === t.id),
    );
    if (fight)
      void CONFIG.Token.documentClass
        .createCombatants([t], { combat: fight })
        .catch((e: any) => warn(`${t.name} could not join the fight:`, e));
  });
  // It fights on its caller's side, whatever the book's token says.
  Hooks.on("dnd5e.summonToken", (activity: any, _profile: any, tokenData: any) => {
    const caller =
      activity?.getUsageToken?.()?.document ?? activity?.actor?.getActiveTokens?.()?.[0]?.document;
    const side = Number(caller?.disposition);
    if (Number.isFinite(side)) tokenData.disposition = side;
  });
  // Into the fight right behind its caller; a force not at all.
  Hooks.on("preCreateCombatant", (c: any) => {
    const token = c?.token;
    if (!calledBy(token)) return undefined;
    if (isForceToken(token)) return false;
    const caller = c.parent?.combatants?.find?.((x: any) => belongsTo(token, x.actor));
    if (caller && Number.isFinite(caller.initiative) && c.initiative === null)
      c.updateSource({ initiative: caller.initiative - 0.001 });
    return undefined;
  });
  // Out of a fight a companion keeps up with its master, when there is nobody to move it.
  Hooks.on("moveToken", (moved: any) => {
    if (!game.users?.activeGM?.isSelf || heldByFight(moved) || calledBy(moved)) return;
    keepUp(moved);
  });
}

function keepUp(master: any): void {
  for (const t of [...(master.parent?.tokens ?? [])])
    if (belongsTo(t, master.actor) && !isForceToken(t) && alive(t)) catchUp(t, master);
}

/** Companions on their way, and whether their master has gone on since. */
const walking = new Map<string, boolean>();
/** One after the other, so that two of them do not choose the same square. */
let queue: Promise<unknown> = Promise.resolve();
/** A companion stays within this of its master. */
const HEEL_FT = 10;

/**
 * Out of a fight, walk after `master`, round walls and through doorways: in a straight line a Steel Defender
 * stopped at the first corner and stayed there (2027-01-01). One walk at a time; a master who goes on
 * meanwhile is followed again afterwards.
 */
export function catchUp(t: any, master: any): void {
  if (walking.has(t.id)) return void walking.set(t.id, true);
  walking.set(t.id, false);
  void (async () => {
    for (let again = true, n = 0; again && n < 20; n++) {
      walking.set(t.id, false);
      // While the hook of a move runs, the master still stands where it set out from.
      await new Promise((r) => setTimeout(r, 400));
      if (!t.parent?.tokens?.has(t.id) || heldByFight(t) || heldByFight(master)) break;
      if (gapFt(t, master) > HEEL_FT || wallBetween(t, master)) {
        const walk = queue.then(() =>
          walkToStrike(t, master, { rangeFt: HEEL_FT, melee: true, speedFt: 1000 }),
        );
        queue = walk.catch(() => undefined);
        await walk;
      }
      again = Boolean(walking.get(t.id));
    }
  })()
    .catch((err: any) => log(`${t.name}: could not keep up (${err?.message ?? err})`))
    .finally(() => walking.delete(t.id));
}
/** How far a force moves before it strikes again. */
const FORCE_FT = 20;

/** Bring a force next to `target`; whether it is there. */
export async function bringForce(
  force: any,
  target: any,
  spot: { x: number; y: number } | null,
): Promise<boolean> {
  if (gapFt(force, target) <= 5) return true;
  if (!spot || gapFt(force, target) > FORCE_FT + 5) return false;
  const there = () => force._source.x === spot.x && force._source.y === spot.y;
  await force.move({ ...spot, action: "fly" });
  // A move can stop short, or not begin, without a word (seen in a probe): a force is put there then.
  if (!there()) {
    log(`${force.name} did not fly to ${target.name}; put there`);
    await force.move({ ...spot, action: "displace" }, { animate: false });
  }
  return there();
}
