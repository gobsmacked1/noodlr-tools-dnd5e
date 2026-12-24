// Reads an NPC's sheet and what it perceives into the menu's plain shapes (menu.ts). This is where
// dnd5e's data paths live; everything is read, nothing is changed.

import { MODULE_ID } from "./constants";
import type { ActivitySnap, CreatureSnap, NpcSnap, Timing } from "./menu";
import { moraleOptions, type Nature } from "./morale";
import { feetToStrike, groundOf } from "./party/battle";
import { LEADER_TACTICS, ROLE_TACTICS, classify, type RoleFacts } from "./roles";
import { speedOf, tierFor, tierInfo, type Tier } from "./tiers";

export interface Snapshot {
  npc: NpcSnap;
  token: any;
  activities: Map<string, any>;
  creatures: Map<string, any>;
  tactics: string;
  tier: Tier;
  nature: Nature;
}

/** The creature's tier and nature, from its sheet (dnd5e paths, omitted when absent). */
export function natureOf(actor: any): Nature {
  const sys = actor?.system ?? {};
  return {
    tier: tierFor(Number(sys.abilities?.int?.value)),
    type: String(sys.details?.type?.value ?? "").toLowerCase(),
    alignment: String(sys.details?.alignment ?? ""),
    hp: sys.attributes?.hp,
  };
}

/** It casts spells: spell items, or a spell slot with charges left. */
export function castsSpells(actor: any): boolean {
  if (
    [...(actor?.items ?? [])].some((i: any) => i.type === "spell" && Number(i.system?.level) >= 0)
  )
    return true;
  const spells = actor?.system?.spells ?? {};
  return Object.values(spells).some((s: any) => Number(s?.max) > 0);
}

/** dnd5e's size label ("Medium"), or "" when the sheet has none. */
function sizeLabel(actor: any): string {
  const key = actor?.system?.traits?.size;
  return key ? String(CONFIG.DND5E?.actorSizes?.[key]?.label ?? key) : "";
}

/** Sheet prose as plain text, with dnd5e's inline references rendered as their words. */
export function plain(
  html: unknown,
  cap: number,
  names: { actor?: string; item?: string } = {},
): string {
  const s = String(html ?? "")
    .replace(/\[\[lookup @name\]\]/gi, names.actor ?? "it")
    .replace(/\[\[lookup @item\.name\]\]/gi, names.item ?? "it")
    .replace(/\[\[\/item ([^\]]+)\]\]/gi, "$1")
    .replace(/@\w+\[[^\]]*\]\{([^}]*)\}/g, "$1")
    .replace(/\[\[[^\]]*\]\]/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
  return s.length > cap ? `${s.slice(0, cap - 1)}…` : s;
}

/**
 * Activities an automation module added for its own use, or that grant (dis)advantage: whether a
 * creature has advantage is the system's and the automation modules' ruling, never a choice.
 */
export function isHelperActivity(a: {
  name?: string;
  midiProperties?: { automationOnly?: boolean };
}): boolean {
  return (
    Boolean(a.midiProperties?.automationOnly) || /\b(dis)?advantage\b/i.test(String(a.name ?? ""))
  );
}

/** What anyone can tell by looking at a creature. */
export function healthState(hp: { value?: number; max?: number } | undefined): string {
  const max = Number(hp?.max) || 0;
  const value = Number(hp?.value) || 0;
  if (!max) return "unhurt";
  if (value <= 0) return "down";
  if (value < max / 2) return "badly hurt";
  return value < max ? "hurt" : "unhurt";
}

/** The creature's dnd5e conditions and statuses (other modules' markers left out), by name. */
function statusNames(actor: any): string[] {
  const effects = (CONFIG.statusEffects ?? []) as any[];
  const dnd = { ...(CONFIG.DND5E?.conditionTypes ?? {}), ...(CONFIG.DND5E?.statusEffects ?? {}) };
  return [...(actor?.statuses ?? [])]
    .filter((id: string) => id in dnd)
    .map((id: string) => {
      const s = effects.find((e) => e.id === id);
      return s ? game.i18n.localize(s.name) : id;
    });
}

/**
 * Whether an ammunition weapon can be fired with nobody at the keyboard: it needs ammunition to
 * load (dnd5e's own `ammunitionOptions`), and Midi must not be set to ask the GM to confirm it.
 */
export function canFireUnattended(
  item: any,
  midiConfig: { gmConfirmAmmunition?: boolean } = {},
): boolean {
  const props = item?.system?.properties;
  const usesAmmo =
    props instanceof Set ? props.has("amm") : Array.isArray(props) && props.includes("amm");
  if (!usesAmmo) return true;
  const loadable = (item.system.ammunitionOptions ?? []).filter((o: any) => !o.disabled);
  return loadable.length > 0 && !midiConfig.gmConfirmAmmunition;
}

/**
 * Midi refuses a two-handed attack while a shield is equipped (its "check two-handed" setting): a
 * weapon whose default attack mode is two-handed is not an option then.
 */
export function blockedByShield(
  item: any,
  actor: any,
  midiConfig: { checkTwoHanded?: boolean } = {},
): boolean {
  if (!midiConfig.checkTwoHanded) return false;
  const mode = item?.system?.attackModes?.[0]?.value;
  return (
    ["twoHanded", "offhand"].includes(mode) && Number(actor?.system?.attributes?.ac?.shield) > 0
  );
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

/**
 * A later step of a spell, not a casting of its own: Aid is a "cast" that spends the slot and a "heal"
 * that spends nothing. Used on its own it is a free spell (an emulated Cleric healed the party thirteen
 * times with it, 2026-12-23).
 */
export function isFollowUpStep(activity: any): boolean {
  const item = activity?.item;
  if (item?.type !== "spell" || !(Number(item.system?.level) > 0)) return false;
  if (activity.consumption?.spellSlot !== false) return false;
  const all = item.system.activities?.contents ?? [...(item.system.activities ?? [])];
  return all.some((a: any) => a !== activity && a.consumption?.spellSlot === true);
}

function rangeFt(activity: any): number | null {
  const item = activity.item;
  if (activity.type === "attack") {
    const melee = activity.attack?.type?.value === "melee";
    if (melee) return Number(item?.system?.range?.reach) || 5;
    // An attack activity's prepared range is the weapon's long range; offer its normal range.
    if (!activity.range?.override && Number(item?.system?.range?.value))
      return Number(item.system.range.value);
    return Number(activity.range?.value) || null;
  }
  const units = activity.range?.units;
  if (units === "touch") return 5;
  if (units === "self" || !units) return null;
  return Number(activity.range?.value) || null;
}

/**
 * The ranged form of a stat block's "Melee or Ranged Attack" (dnd5e: a natural weapon with a thrown
 * mode), or null. The Goblin Hexer ran into reach turn after turn with a Hex Stick that strikes at
 * 60 ft. Real thrown weapons are left out: one thrown is gone from the hand, which nothing tracks.
 */
export function rangedForm(item: any, activity: any): { rangeFt: number; mode: string } | null {
  if (activity?.attack?.type?.value !== "melee" || item?.system?.type?.value !== "natural")
    return null;
  const mode = (item.system.attackModes ?? []).find((m: any) => m?.value === "thrown")?.value;
  const rangeFt = Number(item.system.range?.value) || 0;
  return mode && rangeFt > 5 ? { rangeFt, mode } : null;
}

function timingOf(activity: any): Timing {
  const t = activity.activation?.type;
  return t === "action" ? "action" : t === "bonus" ? "bonus" : "other";
}

/**
 * Whether Midi QoL rates `target` as behind total cover from `attacker` (its own cover rules, e.g.
 * Simple Cover 5e): Midi then refuses any use on it without starting a workflow. False without Midi.
 * Two tests, because Midi has two: the cover bonus, and its range check, which measures through
 * walls its own way ("walls block range") and refused the Hobgoblin Captain's longbow six turns
 * running where the cover bonus saw no total cover.
 */
export function totalCover(attacker: any, target: any, activity?: any): boolean {
  const midi = (globalThis as any).MidiQOL;
  if (!midi || !attacker || !target) return false;
  try {
    if (midi.computeCoverBonus?.(attacker, target, activity) === Infinity) return true;
  } catch {
    // fall through to the range check
  }
  // The range check's wall test is `getDistance` with these options; -1 is "blocked". (Its public
  // wrapper, checkActivityRange, drops the reason, so it cannot tell a wall from a long shot.)
  if (typeof midi.getDistance !== "function") return false;
  try {
    const rules = (game.settings.get("midi-qol", "ConfigSettings") as any)?.optionalRules ?? {};
    const ignore = Boolean(activity?.midiProperties?.ignoreFullCover);
    if (!rules.wallsBlockRange || rules.wallsBlockRange === "none" || ignore) return false;
    return midi.getDistance(attacker, target, { wallsBlock: true, includeCover: true }) === -1;
  } catch {
    return false;
  }
}

/**
 * The menu for `combatant`'s turn, or null when there is nothing to offer (no token or actor on
 * the canvas). `perceives` is noodlr's detection test.
 */
export function snapshot(
  combatant: any,
  perceives: (a: any, b: any) => boolean,
  opts: { partyStoodDown?: boolean; yields?: boolean } = {},
): Snapshot | null {
  const token = combatant?.token;
  const actor = combatant?.actor;
  const scene = token?.parent;
  if (!token?.object || !actor || !scene) return null;
  const sys = actor.system ?? {};
  const nature = natureOf(actor);
  const tier = tierInfo(nature.tier);
  const g = Number(scene.grid?.size) || 100;
  const gridFt = Number(scene.grid?.distance) || 5;

  // Activities: usable now, on the action or bonus action, with the resources they spend.
  let midiConfig: { gmConfirmAmmunition?: boolean; checkTwoHanded?: boolean } = {};
  try {
    midiConfig = game.settings.get("midi-qol", "ConfigSettings") ?? {};
  } catch {
    // Midi absent: NPC turns never get this far without it.
  }
  const activities = new Map<string, any>();
  const snaps: ActivitySnap[] = [];
  const unusable = new Set<string>();
  const facts: RoleFacts["activities"] = [];
  let multiattack: string | null = null;
  let slippery = false;
  for (const item of actor.items ?? []) {
    const names = { actor: token.name, item: item.name };
    if (/multiattack/i.test(item.name)) {
      multiattack = plain(item.system?.description?.value, 300, names) || item.name;
      continue;
    }
    // Ammunition is what a weapon fires, never an action of its own (the Goblin Boss "used" its
    // Arrows item, a Midi utility, when Midi would not let it fire its two-handed Shortbow).
    if (item.type === "consumable" && item.system?.type?.value === "ammo") continue;
    // A mind below tier 3 does not think to use what it carries.
    if (item.type === "consumable" && !tier.items) continue;
    const list = item.system?.activities?.contents ?? [...(item.system?.activities ?? [])];
    for (const a of list) {
      const timing = timingOf(a);
      if (timing === "other" || a.canUse === false || isHelperActivity(a) || !hasResources(a))
        continue;
      if (isFollowUpStep(a)) continue;
      if (
        a.type === "attack" &&
        (!canFireUnattended(item, midiConfig) || blockedByShield(item, actor, midiConfig))
      ) {
        unusable.add(item.name);
        continue;
      }
      // Area effects need a template placed on the map; not offered yet.
      if (a.target?.template?.type) continue;
      // Nor what has to be summoned: it waits for someone to place it (Minor Illusion, 40 s).
      if (a.type === "summon") continue;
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
        !/^(midi )?(attack|cast|use|save|damage|heal|utility|check)$/i.test(a.name)
          ? `${item.name} (${a.name})`
          : item.name;
      const level = item.type === "spell" ? Number(item.system.level) || 0 : null;
      snaps.push({
        key,
        uuid: a.uuid,
        label: level === null ? label : `${label} [${level ? `level ${level} spell` : "cantrip"}]`,
        timing,
        rangeFt: range,
        melee:
          (a.type === "attack" && a.attack?.type?.value === "melee") || a.range?.units === "touch",
        targeted,
        maxTargets: targeted ? Number(a.target?.affects?.count) || 1 : 0,
        aims,
        note: a.type === "attack" ? "" : plain(item.system?.description?.value, 140, names),
        proficient: item.type === "weapon" ? item.system?.proficiencyMultiplier !== 0 : undefined,
        consumable: item.type === "consumable" || undefined,
      });
      activities.set(key, a);
      facts.push({
        kind: a.type,
        rangeFt: range,
        aims,
        imposes: a.type === "save",
      });
      // "Melee or Ranged Attack": the same attack from a distance is a choice of its own.
      const far = a.type === "attack" ? rangedForm(item, a) : null;
      if (far) {
        const farKey = `a${snaps.length + 1}`;
        snaps.push({
          ...snaps[snaps.length - 1],
          key: farKey,
          label: `${label} (at range)`,
          rangeFt: far.rangeFt,
          melee: false,
          mode: far.mode,
        });
        activities.set(farKey, a);
        facts.push({ kind: a.type, rangeFt: far.rangeFt, aims, imposes: false });
      }
      if (
        timing === "bonus" &&
        /disengage|dash/i.test(`${a.name} ${plain(item.system?.description?.value, 400)}`)
      )
        slippery = true;
    }
  }

  // Creatures it perceives: allies share its disposition, enemies are on the other side.
  // Cover depends on the weapon or spell (Midi QoL with Simple Cover 5e rated a longbow shot as
  // total cover where the first, melee, attack was not): test each targeted option.
  const targetedKeys = snaps.filter((s) => s.targeted).map((s) => s.key);
  const mine = token.disposition;
  const center = token.object.center;
  const ground = groundOf(token);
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
      // What it would have to walk, around walls and enemies, to use each option on this creature.
      const walkFt: Record<string, number | null> = {};
      if (ground)
        for (const s of snaps)
          if (s.targeted && s.rangeFt !== null)
            walkFt[s.key] = feetToStrike(ground, t.document, s.rangeFt, Boolean(s.melee));
      // A window or invisible wall lets it see a creature it cannot walk up to.
      const walkable = ground
        ? feetToStrike(ground, t.document, gridFt, true) !== null
        : !CONFIG.Canvas?.polygonBackends?.move?.testCollision?.(center, t.center, {
            type: "move",
            mode: "any",
          });
      const blocked = targetedKeys.filter((k) => totalCover(token.object, t, activities.get(k)));
      const all = targetedKeys.length > 0 && blocked.length === targetedKeys.length;
      return { t, side, ft, walkable, walkFt, totalCover: all, blocked };
    })
    .filter((r: any) => r.side)
    .sort((a: any, b: any) => a.ft - b.ft);
  // Limits set by the party's skill actions (effects.ts): whom it may not target this turn, whom it
  // insists on, whom it fears.
  const tf = token.flags?.[MODULE_ID] ?? {};
  const noTarget = (tf.noTarget ?? {}) as Record<string, unknown>;
  const insist = tf.insistOn?.pc as string | undefined;
  const insistHere = Boolean(
    insist &&
    rows.some((r: any) => r.t.document.id === insist && r.side === "enemy" && !r.totalCover),
  );
  const creatures = new Map<string, any>();
  const count = new Map<string, number>();
  const creatureSnaps: CreatureSnap[] = rows.map((r: any) => {
    const id = r.t.document.id;
    const untargetable =
      id in noTarget
        ? "you have been talked out of it, distracted or charmed"
        : insistHere && r.side === "enemy" && id !== insist
          ? "you are set on someone else"
          : undefined;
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
      walkable: r.walkable,
      walkFt: ground ? r.walkFt : undefined,
      totalCover: r.totalCover || undefined,
      blocked: !r.totalCover && r.blocked.length ? r.blocked : undefined,
      state: healthState(r.t.actor.system?.attributes?.hp),
      conditions: statusNames(r.t.actor),
      untargetable,
      insisted: insistHere && id === insist ? true : undefined,
      feared: tf.afraidOf === id && actor.statuses?.has?.("frightened") ? true : undefined,
      size: tier.sizes ? sizeLabel(r.t.actor) || undefined : undefined,
      caster: tier.casters && r.side === "enemy" ? castsSpells(r.t.actor) || undefined : undefined,
    };
  });

  const { role, leader } = classify({
    hpMax: Number(sys.attributes?.hp?.max) || 0,
    ac: Number(sys.attributes?.ac?.value) || 10,
    speedFt: speedOf(actor),
    stealthy: Number(sys.skills?.ste?.proficient ?? 0) > 0,
    slippery,
    activities: facts,
  });
  const npc: NpcSnap = {
    name: token.name,
    speedFt: speedOf(actor),
    role: leader ? `${role}, leader` : role,
    state: healthState(sys.attributes?.hp),
    conditions: statusNames(actor),
    activities: snaps,
    multiattack,
    unusable: [...unusable],
    creatures: creatureSnaps,
    canHelp:
      tier.items &&
      creatureSnaps.some((c) => c.side === "ally") &&
      creatureSnaps.some((c) => c.side === "enemy" && c.distanceFt <= 5 && !c.untargetable),
    morale:
      opts.yields === false
        ? { flee: false, surrender: false, mercy: false }
        : moraleOptions(nature, Boolean(opts.partyStoodDown)),
  };
  return {
    npc,
    token,
    activities,
    creatures,
    tactics: `${ROLE_TACTICS[role]}${leader ? ` ${LEADER_TACTICS}` : ""}`,
    tier,
    nature,
  };
}
