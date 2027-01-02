// A sheet's options for a turn, read into the menu's plain shapes: weapons, features and spells it can use
// now, with what the 2024 rules need to know of each (rules.ts), and the facts its role is read from
// (roles.ts). dnd5e's data paths live here and in snapshot.ts; everything is read, nothing is changed.
// It serves creatures and the playtest's characters alike.

import { calledWith, callingOf, isForce } from "./summons";
import { shapeOf, type Shape } from "./area";
import type { ActivitySnap, CommonAction, Timing } from "./menu";
import { sheetText, type ProseNames } from "./prose";
import { bareName, commonActions, extraAttack, parseMultiattack, type Multi } from "./rules";
import type { RoleFacts } from "./roles";

export interface MidiConfig {
  gmConfirmAmmunition?: boolean;
  checkTwoHanded?: boolean;
}

/** One option with what it takes to use it. */
export interface SheetOption {
  snap: ActivitySnap;
  activity: any;
  /** The feature's activity that casts this spell and pays for it (a stat block's Spellcasting). */
  cast?: any;
}

export interface Sheet {
  options: SheetOption[];
  multi: Multi | null;
  multiText: string | null;
  bonusMoves: CommonAction[];
  unusable: string[];
  /** Its own boons at work already (alreadyOn), left out of the options. */
  active: string[];
  facts: RoleFacts;
}

const listOf = (item: any): any[] =>
  item?.system?.activities?.contents ?? [...(item?.system?.activities ?? [])];

const hasProp = (item: any, p: string): boolean => {
  const props = item?.system?.properties;
  return props instanceof Set ? props.has(p) : Array.isArray(props) && props.includes(p);
};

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

/**
 * Whether an ammunition weapon can be fired with nobody at the keyboard: it needs ammunition to
 * load (dnd5e's own `ammunitionOptions`), and Midi must not be set to ask the GM to confirm it.
 */
export function canFireUnattended(item: any, midiConfig: MidiConfig = {}): boolean {
  if (!hasProp(item, "amm")) return true;
  const loadable = (item.system.ammunitionOptions ?? []).filter((o: any) => !o.disabled);
  return loadable.length > 0 && !midiConfig.gmConfirmAmmunition;
}

/**
 * Midi refuses a two-handed attack while a shield is equipped (its "check two-handed" setting): a
 * weapon whose default attack mode is two-handed is not an option then.
 */
export function blockedByShield(item: any, actor: any, midiConfig: MidiConfig = {}): boolean {
  if (!midiConfig.checkTwoHanded) return false;
  const mode = item?.system?.attackModes?.[0]?.value;
  return (
    ["twoHanded", "offhand"].includes(mode) && Number(actor?.system?.attributes?.ac?.shield) > 0
  );
}

const usesLeft = (uses: any): boolean => !uses?.max || uses.value > 0;

/**
 * The feature's activity a stat block's spell is cast through, or null: dnd5e keeps such spells as items
 * marked `cachedFor` ("a Mage casts Fireball twice a day"), and the uses belong to the feature.
 */
export function castThrough(item: any, actor: any): any | null {
  const ref = String(item?.flags?.dnd5e?.cachedFor ?? "");
  const m = ref.match(/Item\.([^.]+)\.Activity\.([^.]+)/);
  if (!m) return null;
  return actor?.items?.get?.(m[1])?.system?.activities?.get?.(m[2]) ?? null;
}

/**
 * Whether what it spends from another item is there: Land's Aid takes a use of Wild Shape, and a Druid was
 * offered it with none left (2026-12-31). dnd5e refuses the use as well when that item is missing.
 */
function othersPay(activity: any): boolean {
  const items = (activity.actor ?? activity.item?.actor)?.items;
  for (const t of activity.consumption?.targets ?? []) {
    if (!t?.target || !["itemUses", "material"].includes(t.type)) continue;
    const from = items?.get?.(t.target);
    const has = t.type === "material" ? from?.system?.quantity : from?.system?.uses?.value;
    // A cost that is a formula counts as one.
    const cost = Number(t.value);
    if ((Number(has) || 0) < (Number.isFinite(cost) ? cost : 1)) return false;
  }
  return true;
}

/** Whether the sheet still has what this activity spends: uses, item uses, a spell slot. */
export function hasResources(activity: any, cast: any = null): boolean {
  const item = activity.item;
  if (!othersPay(activity)) return false;
  if (!usesLeft(activity.uses) || !usesLeft(item?.system?.uses)) return false;
  if (item?.type !== "spell") return true;
  if (cast) return usesLeft(cast.uses) && usesLeft(cast.item?.system?.uses);
  // Cast through a feature that is not there (a copy left behind): nothing pays for it.
  if (item.flags?.dnd5e?.cachedFor) return false;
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
 * Whether a character has this spell ready: prepared or always prepared. An imported sheet can list its
 * whole class list (122 spells on the test Cleric, 16 of them prepared); an emulated player cast from all
 * of it. Creatures' spells come through a feature and are always ready.
 */
export function isReady(item: any, actor: any): boolean {
  if (item?.type !== "spell" || actor?.type !== "character" || item.flags?.dnd5e?.cachedFor)
    return true;
  if (["atwill", "innate"].includes(String(item.system?.method))) return true;
  return Number(item.system?.prepared) > 0;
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
  return listOf(item).some((a: any) => a !== activity && a.consumption?.spellSlot === true);
}

/** Spells that move their caster in an instant, where the sheet has them as a plain use: how far, in feet. */
const BLINKS: [RegExp, number][] = [
  [/^misty step\b/i, 30],
  [/^fey step\b/i, 30],
  [/^shadow step\b/i, 60],
  [/^far step\b/i, 60],
  [/^dimension door\b/i, 500],
];

/** How far this takes the one who uses it, in an instant, or 0: it is no teleport of its own. */
export function teleportFtOf(item: any, activity: any): number {
  if (activity.type === "teleport") {
    const far = Number(activity.teleport?.value ?? activity.range?.value);
    return Number.isFinite(far) && far > 0 ? far : 0;
  }
  if (activity.type !== "utility") return 0;
  return BLINKS.find(([re]) => re.test(String(item.name)))?.[1] ?? 0;
}

/** Spells that bring back the dead; every other healing needs a living creature. */
const RAISES = /^(revivify|raise dead|(true )?resurrection|reincarnate)\b/i;

function rangeFt(activity: any): number | null {
  const item = activity.item;
  if (activity.type === "attack") {
    const melee = activity.attack?.type?.value === "melee";
    // A melee spell attack can reach far (Thorn Whip, 30 ft).
    if (melee && item?.type === "spell")
      return activity.range?.units === "touch" ? 5 : Number(activity.range?.value) || 5;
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
 * The ranged form of a stat block's "Melee or Ranged Attack" (dnd5e: a natural weapon with a "ranged"
 * mode in the 2024 books, "thrown" on some imported sheets), or null. The Goblin Hexer ran into reach
 * turn after turn with a Hex Stick that strikes at 60 ft. Real thrown weapons are left out: one thrown
 * is gone from the hand, which nothing tracks.
 */
export function rangedForm(item: any, activity: any): { rangeFt: number; mode: string } | null {
  if (activity?.attack?.type?.value !== "melee" || item?.system?.type?.value !== "natural")
    return null;
  const modes = (item.system.attackModes ?? []).map((m: any) => m?.value);
  const mode = ["ranged", "thrown"].find((m) => modes.includes(m));
  const far = Number(item.system.range?.value) || 0;
  return mode && far > 5 ? { rangeFt: far, mode } : null;
}

function timingOf(activity: any): Timing {
  const t = activity?.activation?.type;
  return t === "action" ? "action" : t === "bonus" ? "bonus" : "other";
}

/** The average of a damage formula of dice and numbers ("2d6 + 3"). */
export function averageOf(formula: unknown): number {
  return String(formula ?? "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/-/g, "+-")
    .split("+")
    .reduce((n, part) => {
      const d = part.replace(/\s/g, "").match(/^(-?\d*)d(\d+)/);
      if (d) return n + (Number(d[1] || 1) * (Number(d[2]) + 1)) / 2;
      return n + (Number(part.replace(/\s/g, "")) || 0);
    }, 0);
}

const damageOf = (a: any): number =>
  (a.labels?.damages ?? a.labels?.damage ?? []).reduce?.(
    (n: number, d: any) => n + averageOf(d?.formula),
    0,
  ) ?? 0;

/** The conditions that hinder someone; other statuses (raging, hiding, marked) are bookkeeping. */
const CONDITIONS = [
  "blinded",
  "charmed",
  "deafened",
  "frightened",
  "grappled",
  "incapacitated",
  "paralyzed",
  "petrified",
  "poisoned",
  "prone",
  "restrained",
  "stunned",
  "unconscious",
];

/** Conditions a harmful activity's effects impose, by status id. */
function statusesOf(a: any): string[] {
  if (!["attack", "damage", "save"].includes(a.type)) return [];
  const out = new Set<string>();
  for (const e of a.effects ?? [])
    for (const s of e.effect?.statuses ?? []) if (CONDITIONS.includes(s)) out.add(String(s));
  return [...out];
}

/**
 * How many attacks one casting makes. The system has a player press the button once for each beam or ray;
 * a table's caster would never stop at the first.
 */
export function volleysOf(item: any, actor: any): number {
  if (item?.type !== "spell") return 1;
  const level = Number(actor?.system?.details?.level) || Number(actor?.system?.details?.cr) || 1;
  if (/^eldritch blast/i.test(item.name))
    return level >= 17 ? 4 : level >= 11 ? 3 : level >= 5 ? 2 : 1;
  return /^scorching ray/i.test(item.name) ? 3 : 1;
}

/** Cast in the moment after a hit (2024: Divine Smite and its kin, a bonus action). */
const isSmite = (item: any): boolean => item?.type === "spell" && /\bsmite\b/i.test(item.name);

/** Areas that stay on the ground and need tending each round: nothing does that unattended yet. */
const LINGERS =
  /\b(web|grease|cloud|fog|wall|darkness|silence|guardians|aura|entangle|spike|moonbeam|bonfire|sphere of|storm|zone|tentacles|plant growth|sleet|insect plague)\b/i;

/** The area an activity covers, in feet, or null: none, or one that cannot simply be aimed. */
export function areaOf(
  a: any,
): { shape: Shape; size: number; width: number; range: number } | null {
  const t = a.target?.template;
  const shape = shapeOf(String(t?.type ?? ""));
  const size = Number(t?.size) || 0;
  if (!shape || !size) return null;
  const range = a.range?.units === "self" || !a.range?.units ? 0 : Number(a.range?.value) || 0;
  return { shape, size, width: Number(t?.width) || 5, range };
}

/**
 * Marks and curses laid on an enemy: neither a blow nor a save, so by their data alone they read as boons
 * for a friend, and a Ranger's Hunter's Mark was refused on the goblin it was meant for (2026-12-30).
 */
const MARKS = /^(hunter['’]s mark|hex|vow of enmity|hexblade['’]s curse|slayer['’]s prey)\b/i;

/** The actor is concentrating on this very spell. */
const concentratesOn = (actor: any, item: any): boolean =>
  [...(actor?.concentration?.items ?? [])].some((i: any) => i === item || i?.name === item.name);

const TYPES =
  /\b(aberration|beast|celestial|construct|dragon|elemental|fey|fiend|giant|humanoid|monstrosity|ooze|plant|undead)s?\b/gi;

/** Spells and features that say in their text alone which creatures they work on. */
const ONLY_ON: [RegExp, string[]][] = [
  [/^(hold|charm|dominate) person\b|^calm emotions\b/i, ["humanoid"]],
  [/^(animal friendship|dominate beast)\b/i, ["beast"]],
  [/\b(turn|sear|destroy) undead\b/i, ["undead"]],
  [/\bturn the unholy\b/i, ["fiend", "undead"]],
];

/**
 * The creature types an option works on, or null for any. A Cleric turned goblins as if they were undead
 * and a Warlock held a Worg with Hold Person (2026-12-31): neither the system nor Midi QoL minds. Read from
 * the activity's own target text, its name ("vs Fiends or Undead") or Midi's condition, else by name.
 */
export function onlyOn(item: any, a: any): string[] | null {
  const typesIn = (s: unknown) => [
    ...new Set([...String(s ?? "").matchAll(TYPES)].map((m) => m[1].toLowerCase())),
  ];
  const special = String(a?.target?.affects?.special ?? "");
  if (!/\b(not|non|except|other than)\b/i.test(special)) {
    const said = typesIn(special);
    if (said.length) return said;
  }
  const versus = String(a?.name ?? "").match(/\bvs\.? (.*)$/i);
  if (versus && typesIn(versus[1]).length) return typesIn(versus[1]);
  const midi = String(a?.useCondition ?? "").match(/^\s*(\[[^\]]*\])\.includes\(raceOrType\)\s*$/);
  if (midi && typesIn(midi[1]).length) return typesIn(midi[1]);
  const full = `${item?.name ?? ""} ${a?.name ?? ""}`.trim();
  return ONLY_ON.find(([re]) => re.test(full) || re.test(String(a?.name ?? "")))?.[1] ?? null;
}

/** A creature's type ("fey"); a character without one is humanoid. */
export const typeOf = (actor: any): string =>
  String(actor?.system?.details?.type?.value ?? "").toLowerCase() || "humanoid";

/** Things with no place in a fight, whatever their activity says. */
const IDLE =
  /^(light|dancing lights|message|mending|prestidigitation|druidcraft|thaumaturgy|elementalism|guidance|resistance|minor illusion|mage hand|friends|detect |identify|comprehend|tongues|disguise|alter self|enhance ability|speak with|locate|find |oil|stonecunning|tremorsense|arcane recovery|ritual|memorize|scholar|create or destroy|purify|gentle repose|divine order|tinderbox|torch|rope)/i;

/**
 * Whether an option belongs in a fight's menu: it hurts, heals or hinders, or puts an effect on someone.
 * A real sheet lists rations, ink and rope as actions; an effect-less "utility" would waste the turn; a
 * teleport waits for someone to click where to.
 */
export function isForFights(item: any, a: any): boolean {
  if (IDLE.test(String(item.name))) return false;
  if (["attack", "damage", "save", "heal"].includes(a.type)) return true;
  if (a.type !== "utility" || !(a.effects?.length > 0)) return false;
  if (["tool", "loot", "container", "equipment"].includes(item.type)) return false;
  return (
    item.type !== "consumable" || ["potion", "scroll", "wand"].includes(item.system?.type?.value)
  );
}

/**
 * Whether a boon is at work on its owner already: an effect it made, or one by the same name as an effect
 * it gives. The Barbarian spent a Rage on each of three rounds running (2026-12-30).
 */
export function alreadyOn(actor: any, a: any): boolean {
  const gives = new Set((a?.effects ?? []).map((e: any) => e.effect?.name).filter(Boolean));
  const from = [a?.uuid, a?.item?.uuid].filter(Boolean);
  return [...(actor?.effects ?? [])].some(
    (e: any) =>
      !e.disabled &&
      !e.transfer &&
      !e.duration?.expired &&
      (gives.has(e.name) || from.includes(e.origin)),
  );
}

const ABILITY: Record<string, string> = {
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma",
};

/** What an option does, from its data: the books' prose is full of looked-up numbers. */
function effectNote(a: any, harm: number): string {
  const save = a.save?.ability ? [...a.save.ability].map((k: string) => ABILITY[k] ?? k)[0] : "";
  const amount = Math.round(harm);
  if (a.type === "heal") {
    const heals = Math.round(averageOf(a.labels?.healing?.[0]?.formula ?? a.healing?.formula));
    return heals ? `heals about ${heals}` : "heals";
  }
  return [save ? `${save} save` : "", amount ? `about ${amount} damage` : ""]
    .filter(Boolean)
    .join(", ");
}

const LABEL_NOISE = /^(midi )?(attack|cast|use|save|damage|heal|utility|check|expend use)$/i;

/** Read what `actor` can do on a turn. `items`: whether it thinks to use what it carries. */
export function readSheet(
  actor: any,
  o: { midi?: MidiConfig; items?: boolean; name?: string; paid?: string } = {},
): Sheet {
  const midi = o.midi ?? {};
  const sys = actor?.system ?? {};
  const all: any[] = [...(actor?.items ?? [])];
  const nameOf = new Map<string, string>(all.map((i) => [String(i.id), String(i.name)]));
  const names = (item: any): ProseNames => ({
    actor: "creature",
    item: item.name,
    itemOf: (id) => nameOf.get(id),
  });
  const options: SheetOption[] = [];
  const unusable = new Set<string>();
  const active = new Set<string>();
  const bonusMoves = new Set<CommonAction>();
  let multi: Multi | null = null;
  let multiText: string | null = null;
  const facts: RoleFacts = {
    // A character is about a match for a creature of half its level.
    cr: Number(sys.details?.cr) || (Number(sys.details?.level) || 0) / 2,
    hpMax: Number(sys.attributes?.hp?.max) || 0,
    ac: Number(sys.attributes?.ac?.value) || 10,
    walkFt: Number(sys.attributes?.movement?.walk) || 0,
    flyFt: Number(sys.attributes?.movement?.fly) || 0,
    stealthy: Number(sys.skills?.ste?.proficient ?? 0) > 0,
    vanishes: false,
    evades: false,
    pack: false,
    shield: Number(sys.attributes?.ac?.shield) > 0,
    meleeDamage: 0,
    rangedDamage: 0,
    hinders: 0,
    harms: 0,
    aids: 0,
  };
  // Counted, not taken from the list's length: a twin weapon is taken off the list again below, and the
  // next option then got a key that was in use (a Rogue's shortsword and its second one, 2026-12-31).
  let count = 0;
  const push = (snap: Omit<ActivitySnap, "key">, activity: any, cast?: any) =>
    options.push({ snap: { ...snap, key: `a${++count}` }, activity, cast });

  for (const item of all) {
    if (/^multiattack\b/i.test(item.name)) {
      multiText = sheetText(item.system?.description?.value, 300, names(item)) || null;
      multi = multiText
        ? parseMultiattack(
            multiText,
            all.filter((i) => i !== item).map((i) => String(i.name)),
          )
        : null;
      continue;
    }
    if (/pack tactics/i.test(item.name)) facts.pack = true;
    if (/flyby/i.test(item.name)) facts.evades = true;
    if (
      item.type === "feat" &&
      /invisib|ambush|ethereal|shadow stealth|vanish|false appearance|camouflage/i.test(item.name)
    )
      facts.vanishes = true;
    // Ammunition is what a weapon fires, never an action of its own.
    if (item.type === "consumable" && item.system?.type?.value === "ammo") continue;
    if (item.type === "consumable" && o.items === false) continue;
    if (!isReady(item, actor)) continue;

    const list = listOf(item);
    // "takes the Disengage or Hide action" as a bonus action: common actions, not options of their own.
    if (item.type === "feat" && list.some((a) => timingOf(a) === "bonus")) {
      const text = sheetText(item.system?.description?.value, 600, names(item));
      const common = commonActions(
        `${text} ${list.map((a) => a.name).join(" ")}${/action/i.test(text) ? "" : " action"}`,
      );
      const free = list.every((a) => usesLeft(a.uses)) && usesLeft(item.system?.uses);
      if (common.length && free && !(item.system?.uses?.max || list.some((a) => a.uses?.max))) {
        for (const k of common) bonusMoves.add(k);
        if (common.includes("hide")) facts.vanishes = true;
        if (common.some((k) => k !== "hide")) facts.evades = true;
        continue;
      }
    }
    const cast = item.type === "spell" ? castThrough(item, actor) : null;
    let hinders = false;
    let harms = false;
    for (const a of list) {
      // A feature's own "cast" only stands for the spell, which is listed itself.
      if (a.type === "cast") continue;
      // Conjuring the flame is a bonus action; hurling it is not (imported sheets have it as one).
      const hurled = a.type === "attack" && /^produce flame/i.test(item.name);
      const timing = hurled ? "action" : timingOf(cast ?? a);
      const statuses = statusesOf(a);
      const affects = String(a.target?.affects?.type ?? "");
      const forAllies = a.type === "heal" || affects === "ally" || affects === "willing";
      if (
        item.type !== "consumable" &&
        (timing !== "other" || a.activation?.type === "special") &&
        (affects === "ally" || (a.type === "heal" && affects !== "self"))
      )
        facts.aids++;
      if (timing === "other" || a.canUse === false || isHelperActivity(a)) continue;
      const area = areaOf(a);
      const harmful = ["attack", "damage", "save"].includes(a.type);
      const harm = damageOf(a);
      const range = rangeFt(a);
      if (timing === "bonus" && /\b(teleport|misty step|leap)\b/i.test(`${item.name} ${a.name}`))
        facts.evades = true;
      if (harmful) {
        const far = area ? area.range + area.size : (range ?? 0);
        if (a.type !== "attack" && (statuses.length || !harm) && (area || far >= 20))
          hinders = true;
        else if (harm) harms = true;
      }
      // A Spiritual Weapon already there strikes again for nothing but the bonus action.
      const scene = (globalThis as any).canvas?.scene;
      const there = calledWith(scene, item);
      const strikesOn = Boolean(there) && isForce(item) && a.type === "attack";
      const spent = o.paid !== undefined && a.uuid === o.paid;
      if (!strikesOn && !spent && (!hasResources(a, cast) || isFollowUpStep(a))) continue;
      const calling = callingOf(item, a);
      if (calling) {
        if (there || concentratesOn(actor, item)) {
          active.add(item.name);
          continue;
        }
        if (a.canSummon === false) continue;
        const level = item.type === "spell" ? Number(item.system.level) || 0 : 0;
        const method = String(item.system?.method ?? "");
        push(
          {
            uuid: a.uuid,
            label: level ? `${item.name} [level ${level} spell]` : item.name,
            timing,
            rangeFt: null,
            targeted: false,
            maxTargets: 0,
            aims: "ally",
            note: "",
            calls: { name: calling.name, rangeFt: calling.rangeFt, force: calling.force },
            item: item.name,
            via: cast?.item?.name,
            slot: Boolean(level && !cast && ["spell", "pact", ""].includes(method)) || undefined,
            concentration:
              Boolean(a.duration?.concentration || hasProp(item, "concentration")) || undefined,
            limited: Boolean(a.uses?.max || item.system?.uses?.max || cast?.uses?.max) || undefined,
          },
          a,
          cast,
        );
        continue;
      }
      if (
        a.type === "attack" &&
        (!canFireUnattended(item, midi) || blockedByShield(item, actor, midi))
      ) {
        unusable.add(item.name);
        continue;
      }
      const blink = teleportFtOf(item, a);
      if (blink) {
        const level = item.type === "spell" ? Number(item.system.level) || 0 : 0;
        const method = String(item.system?.method ?? "");
        push(
          {
            uuid: a.uuid,
            label: level ? `${item.name} [level ${level} spell]` : item.name,
            timing,
            rangeFt: null,
            targeted: false,
            maxTargets: 0,
            aims: "ally",
            note: "",
            teleportFt: blink,
            item: item.name,
            via: cast?.item?.name,
            slot: Boolean(level && !cast && ["spell", "pact", ""].includes(method)) || undefined,
            limited: Boolean(a.uses?.max || item.system?.uses?.max || cast?.uses?.max) || undefined,
          },
          a,
          cast,
        );
        continue;
      }
      // Rations and rope; and what waits for someone to place it (a summoning).
      if (!isForFights(item, a)) continue;
      if (a.target?.template?.type && (!area || !harmful || LINGERS.test(item.name))) continue;
      const targeted =
        !area &&
        (a.type === "attack" ||
          ["creature", "enemy", "ally", "any", "willing", "creatureOrObject"].includes(affects) ||
          (harmful && !affects && range !== null));
      // It hurts, but no creature in particular (Heat Metal wants a metal object): nothing to choose.
      if (harmful && !area && !targeted) continue;
      const mark = a.type === "utility" && targeted && MARKS.test(item.name);
      // Moving a mark waits for the marked one to fall: the system does not say when that is.
      if (mark && /^move\b/i.test(String(a.name))) continue;
      if (
        mark
          ? concentratesOn(actor, item)
          : // Casting Bane again on the same foes every round only ends the Bane that is on them.
            targeted && !strikesOn && concentratesOn(actor, item)
            ? true
            : a.type === "utility" && !targeted && alreadyOn(actor, a)
      ) {
        active.add(item.name);
        continue;
      }
      const volleys = a.type === "attack" ? volleysOf(item, actor) : 1;
      const level = item.type === "spell" ? Number(item.system.level) || 0 : null;
      const label =
        a.name && a.name !== item.name && !LABEL_NOISE.test(a.name)
          ? `${item.name} (${a.name})`
          : item.name;
      const method = String(item.system?.method ?? "");
      const weapon = item.type === "weapon";
      const base: Omit<ActivitySnap, "key"> = {
        uuid: a.uuid,
        label: level === null ? label : `${label} [${level ? `level ${level} spell` : "cantrip"}]`,
        timing,
        rangeFt: area ? null : range,
        melee:
          (a.type === "attack" && a.attack?.type?.value === "melee") || a.range?.units === "touch",
        targeted,
        maxTargets: targeted ? Number(a.target?.affects?.count) || 1 : 0,
        // What neither hurts nor calls for a save is a boon: not for foes (Invisibility was).
        aims: (forAllies || !harmful) && !mark ? "ally" : "enemy",
        raises: RAISES.test(String(item.name)) || undefined,
        mark: mark || undefined,
        only: (harmful && onlyOn(item, a)) || undefined,
        note:
          harmful || a.type === "heal"
            ? effectNote(a, harm)
            : sheetText(item.system?.description?.value, 110, names(item)),
        proficient: weapon ? item.system?.proficiencyMultiplier !== 0 : undefined,
        consumable: item.type === "consumable" || undefined,
        item: item.name,
        via: cast?.item?.name,
        weapon: (weapon && a.type === "attack") || undefined,
        light: (weapon && hasProp(item, "lgt")) || undefined,
        slot:
          Boolean(level && !cast && !strikesOn && ["spell", "pact", ""].includes(method)) ||
          undefined,
        concentration:
          (!strikesOn && Boolean(a.duration?.concentration || hasProp(item, "concentration"))) ||
          undefined,
        force: strikesOn || undefined,
        limited: Boolean(a.uses?.max || item.system?.uses?.max || cast?.uses?.max) || undefined,
        imposes: statuses.length ? statuses : undefined,
        saveOnly: (a.type === "save" && !harm) || undefined,
        harm: harm * volleys || undefined,
        volleys: volleys > 1 ? volleys : undefined,
        afterHit: (timing === "bonus" && harmful && isSmite(item)) || undefined,
        area: area
          ? {
              shape: area.shape,
              sizeFt: area.size,
              reachFt: area.range ? area.range + area.size : area.size,
              fromFt: area.range || area.size,
            }
          : undefined,
      };
      push(base, a, cast);
      // "Melee or Ranged Attack": the same attack from a distance is a choice of its own.
      const far = a.type === "attack" ? rangedForm(item, a) : null;
      if (far)
        push(
          {
            ...base,
            label: `${label} (at range)`,
            rangeFt: far.rangeFt,
            melee: false,
            mode: far.mode,
          },
          a,
          cast,
        );
    }
    if (hinders) facts.hinders++;
    else if (harms) facts.harms++;
  }

  // Two Light weapons: the extra attack with the second one (a bonus action, 2024).
  const light = options.filter(
    (x) =>
      x.snap.light &&
      x.snap.weapon &&
      x.snap.timing === "action" &&
      x.snap.melee &&
      (x.activity.item?.system?.attackModes ?? []).some((m: any) => m?.value === "offhand"),
  );
  // Two of the same weapon are one choice (the second of a Light pair comes back below).
  const twin = (x: SheetOption) =>
    options.find(
      (y) =>
        y !== x &&
        y.snap.weapon &&
        y.snap.label === x.snap.label &&
        y.snap.timing === x.snap.timing &&
        options.indexOf(y) < options.indexOf(x),
    );
  for (const x of options.filter((o) => o.snap.weapon && twin(o)))
    options.splice(options.indexOf(x), 1);
  if (actor?.type === "character" && light.length > 1) {
    const second = light[1];
    push(
      {
        ...second.snap,
        label: `${second.snap.label} (second Light weapon)`,
        timing: "bonus",
        offhand: true,
        mode: "offhand",
      },
      second.activity,
    );
  }
  if (!multi && actor?.type === "character") multi = extraAttack(all.map((i) => String(i.name)));
  // A round's worth of damage, for the role: the best attack as often as the sheet makes it.
  const often = multi?.max ?? 1;
  const capOf = (n: string, weapon?: boolean) =>
    multi?.caps?.[bareName(n)] ?? (multi && !multi.caps && weapon ? often : 1);
  let melee = 0;
  let ranged = 0;
  for (const { snap } of options) {
    if (!snap.harm || snap.aims === "ally" || snap.timing !== "action") continue;
    const n = snap.targeted ? Math.max(1, capOf(snap.item ?? "", snap.weapon)) : 1;
    if ((snap.rangeFt ?? 0) >= 60) ranged = Math.max(ranged, snap.harm * n);
    else if (snap.weapon && snap.melee) {
      const flexible = options.some(
        (x) => x.snap.item === snap.item && (x.snap.rangeFt ?? 0) >= 60,
      );
      if (!flexible) melee = Math.max(melee, snap.harm * n);
    }
  }
  facts.meleeDamage = melee;
  facts.rangedDamage = ranged;
  return {
    options,
    multi,
    multiText,
    bonusMoves: [...bonusMoves],
    unusable: [...unusable],
    active: [...active],
    facts,
  };
}
