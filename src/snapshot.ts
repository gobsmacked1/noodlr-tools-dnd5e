// Reads an NPC's sheet and what it perceives into the menu's plain shapes (menu.ts). This is where
// dnd5e's data paths live; everything is read, nothing is changed.

import type { ActivitySnap, CreatureSnap, NpcSnap, Timing } from "./menu";
import { LEADER_TACTICS, ROLE_TACTICS, classify, type RoleFacts } from "./roles";

export interface Snapshot {
  npc: NpcSnap;
  token: any;
  activities: Map<string, any>;
  creatures: Map<string, any>;
  tactics: string;
}

const plain = (html: unknown, cap: number): string => {
  const s = String(html ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > cap ? `${s.slice(0, cap - 1)}…` : s;
};

/** What anyone can tell by looking at a creature. */
export function healthState(hp: { value?: number; max?: number } | undefined): string {
  const max = Number(hp?.max) || 0;
  const value = Number(hp?.value) || 0;
  if (!max) return "unhurt";
  if (value <= 0) return "down";
  if (value < max / 2) return "badly hurt";
  return value < max ? "hurt" : "unhurt";
}

function statusNames(actor: any): string[] {
  const effects = (CONFIG.statusEffects ?? []) as any[];
  return [...(actor?.statuses ?? [])].map((id: string) => {
    const s = effects.find((e) => e.id === id);
    return s ? game.i18n.localize(s.name) : id;
  });
}

/** Whether the sheet still has what this activity spends: uses, item uses, a spell slot. */
export function hasResources(activity: any): boolean {
  const item = activity.item;
  if (activity.uses?.max && !(activity.uses.value > 0)) return false;
  if (item?.system?.uses?.max && !(item.system.uses.value > 0)) return false;
  if (item?.type !== "spell") return true;
  const level = Number(item.system.level) || 0;
  const method = String(item.system.method ?? "spell");
  if (level === 0 || method === "atwill" || method === "innate") return true;
  if (method === "ritual") return false;
  const spells = activity.actor?.system?.spells ?? {};
  if (method === "pact") return (spells.pact?.value ?? 0) > 0 && (spells.pact?.level ?? 0) >= level;
  for (let n = level; n <= 9; n++) if ((spells[`spell${n}`]?.value ?? 0) > 0) return true;
  return false;
}

function rangeFt(activity: any): number | null {
  const item = activity.item;
  if (activity.type === "attack") {
    const melee = activity.attack?.type?.value === "melee";
    if (melee) return Number(item?.system?.range?.reach) || 5;
    return Number(activity.range?.value) || Number(item?.system?.range?.value) || null;
  }
  const units = activity.range?.units;
  if (units === "touch") return 5;
  if (units === "self" || !units) return null;
  return Number(activity.range?.value) || null;
}

function timingOf(activity: any): Timing {
  const t = activity.activation?.type;
  return t === "action" ? "action" : t === "bonus" ? "bonus" : "other";
}

/**
 * The menu for `combatant`'s turn, or null when there is nothing to offer (no token or actor on
 * the canvas). `perceives` is noodlr's detection test.
 */
export function snapshot(combatant: any, perceives: (a: any, b: any) => boolean): Snapshot | null {
  const token = combatant?.token;
  const actor = combatant?.actor;
  const scene = token?.parent;
  if (!token?.object || !actor || !scene) return null;
  const sys = actor.system ?? {};
  const g = Number(scene.grid?.size) || 100;
  const gridFt = Number(scene.grid?.distance) || 5;

  // Activities: usable now, on the action or bonus action, with the resources they spend.
  const activities = new Map<string, any>();
  const snaps: ActivitySnap[] = [];
  const facts: RoleFacts["activities"] = [];
  let multiattack: string | null = null;
  let slippery = false;
  for (const item of actor.items ?? []) {
    if (/multiattack/i.test(item.name)) {
      multiattack = plain(item.system?.description?.value, 300) || item.name;
      continue;
    }
    const list = item.system?.activities?.contents ?? [...(item.system?.activities ?? [])];
    for (const a of list) {
      const timing = timingOf(a);
      if (timing === "other" || a.canUse === false || !hasResources(a)) continue;
      // Area effects need a template placed on the map; not offered yet.
      if (a.target?.template?.type) continue;
      const affects = String(a.target?.affects?.type ?? "");
      const targeted =
        a.type === "attack" || ["creature", "enemy", "ally", "any"].includes(affects);
      const aims =
        a.type === "heal" || affects === "ally"
          ? "ally"
          : ["attack", "damage", "save"].includes(a.type) || affects === "enemy"
            ? "enemy"
            : "any";
      const range = rangeFt(a);
      const key = `a${snaps.length + 1}`;
      const label =
        a.name &&
        a.name !== item.name &&
        !/^(attack|cast|use|save|damage|heal|utility)$/i.test(a.name)
          ? `${item.name} (${a.name})`
          : item.name;
      const level = item.type === "spell" ? Number(item.system.level) || 0 : null;
      snaps.push({
        key,
        uuid: a.uuid,
        label: level === null ? label : `${label} [${level ? `level ${level} spell` : "cantrip"}]`,
        timing,
        rangeFt: range,
        targeted,
        maxTargets: targeted ? Number(a.target?.affects?.count) || 1 : 0,
        aims,
        note: a.type === "attack" ? "" : plain(item.system?.description?.value, 140),
      });
      activities.set(key, a);
      facts.push({
        kind: a.type,
        rangeFt: range,
        aims,
        imposes: a.type === "save" || (a.effects?.length ?? 0) > 0,
      });
      if (timing === "bonus" && /disengage|dash/i.test(plain(item.system?.description?.value, 400)))
        slippery = true;
    }
  }

  // Creatures it perceives: allies share its disposition, enemies are on the other side.
  const mine = token.disposition;
  const center = token.object.center;
  const size = (t: any) => Math.max(Number(t.width) || 1, Number(t.height) || 1);
  const seen = (canvas.tokens?.placeables ?? []).filter(
    (t: any) =>
      t.document !== token && !t.document.hidden && t.actor && perceives(token, t.document),
  );
  const rows = seen
    .map((t: any) => {
      const d = t.document.disposition;
      const side = d === mine ? "ally" : d * mine < 0 ? "enemy" : null;
      // Centre to centre by the scene's own diagonal rule, less the creatures' extra size.
      const measured = canvas.grid?.measurePath?.([center, t.center])?.distance;
      const centreFt = Number.isFinite(measured)
        ? measured
        : (Math.hypot(t.center.x - center.x, t.center.y - center.y) / g) * gridFt;
      const ft = Math.max(
        gridFt,
        Math.round(centreFt - ((size(token) + size(t.document)) / 2 - 1) * gridFt),
      );
      return { t, side, ft };
    })
    .filter((r: any) => r.side)
    .sort((a: any, b: any) => a.ft - b.ft);
  const creatures = new Map<string, any>();
  const count = new Map<string, number>();
  const creatureSnaps: CreatureSnap[] = rows.map((r: any) => {
    const n = (count.get(r.t.name) ?? 0) + 1;
    count.set(r.t.name, n);
    const name =
      rows.filter((x: any) => x.t.name === r.t.name).length > 1 ? `${r.t.name} ${n}` : r.t.name;
    creatures.set(name, r.t.document);
    return {
      name,
      uuid: r.t.document.uuid,
      side: r.side,
      distanceFt: r.ft,
      state: healthState(r.t.actor.system?.attributes?.hp),
      conditions: statusNames(r.t.actor),
    };
  });

  const { role, leader } = classify({
    hpMax: Number(sys.attributes?.hp?.max) || 0,
    ac: Number(sys.attributes?.ac?.value) || 10,
    speedFt: Number(sys.attributes?.movement?.walk) || 30,
    stealthy: Number(sys.skills?.ste?.proficient ?? 0) > 0,
    slippery,
    activities: facts,
  });
  const npc: NpcSnap = {
    name: token.name,
    speedFt: Number(sys.attributes?.movement?.walk) || 30,
    role: leader ? `${role}, leader` : role,
    state: healthState(sys.attributes?.hp),
    conditions: statusNames(actor),
    activities: snaps,
    multiattack,
    creatures: creatureSnaps,
  };
  return {
    npc,
    token,
    activities,
    creatures,
    tactics: `${ROLE_TACTICS[role]}${leader ? ` ${LEADER_TACTICS}` : ""}`,
  };
}
