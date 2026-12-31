// What the 2024 rules allow on a turn, as far as a menu has to know it before anything is rolled (pure).
// Hits, damage, saves and conditions stay with dnd5e and Midi QoL; this only keeps a creature or an
// emulated character from doing what no one at the table could: a third attack where the stat block
// gives two, two spells from slots in one turn, hiding in plain sight.

/** How many attacks one Attack or Multiattack action makes, and with what. */
export interface Multi {
  /** Attacks (and other named uses) in all. */
  max: number;
  /** Uses allowed by option name, lower case; null: any weapon attack (a character's Extra Attack). */
  caps: Record<string, number> | null;
}

const NUMBERS: Record<string, number> = {
  one: 1,
  a: 1,
  an: 1,
  two: 2,
  twice: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
};
const NUMBER = "(one|two|three|four|five|six|seven|eight|twice|\\d+)";
const numberOf = (word: string): number => NUMBERS[word.toLowerCase()] ?? (Number(word) || 1);

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** An option's name as a Multiattack mentions it: "Rend (Hybrid Form Only)" is "rend". */
export const bareName = (n: string): string =>
  n
    .toLowerCase()
    .replace(/\s*\([^)]*\)/g, "")
    .trim();

/**
 * A stat block's Multiattack, read from its text ("makes two attacks, using Scimitar or Shortbow in any
 * combination"; "makes three Rend attacks. It can replace one attack with a use of Fire Breath") and
 * the names of what else is on the sheet. Null when the text makes no sense: then no Multiattack.
 */
export function parseMultiattack(text: string, names: string[]): Multi | null {
  const plain = text.replace(/\s+/g, " ").trim();
  if (!plain) return null;
  // Longest first, so "Radiant Flame" is not taken for "Flame"; each mention counts once.
  const known = [...new Set(names.map(bareName).filter((n) => n.length > 2))]
    .sort((a, b) => b.length - a.length)
    .map((n) => ({ n, re: new RegExp(`(?<![\\w-])${escape(n)}s?(?![\\w-])`, "gi") }));
  const mentions = (part: string): { name: string; at: number; end: number }[] => {
    const found: { name: string; at: number; end: number }[] = [];
    for (const { n, re } of known)
      for (const m of part.matchAll(re)) {
        const at = m.index ?? 0;
        const end = at + m[0].length;
        if (!found.some((f) => at < f.end && f.at < end)) found.push({ name: n, at, end });
      }
    return found.sort((a, b) => a.at - b.at);
  };
  const caps: Record<string, number> = {};
  const allow = (name: string, n: number) => (caps[name] = Math.max(caps[name] ?? 0, n));
  let max = 0;
  for (const sentence of plain.split(/(?<=[.;])\s+/)) {
    const swap = sentence.match(
      new RegExp(`replace(?:s)? (?:up to )?${NUMBER}?[^.]*?attacks? with`, "i"),
    );
    if (/\breplace/i.test(sentence)) {
      const n = swap?.[1] ? numberOf(swap[1]) : /any of|any number/i.test(sentence) ? max || 1 : 1;
      for (const m of mentions(sentence)) allow(m.name, n);
      continue;
    }
    const mix = sentence.match(
      new RegExp(`${NUMBER} attacks?,? using (.+?) in any combination(.*)`, "i"),
    );
    if (mix) {
      const n = numberOf(mix[1]);
      for (const m of mentions(mix[2])) allow(m.name, n);
      max = Math.max(max, n);
      // "… in any combination, and it uses Dreadful Glare."
      for (const m of mentions(mix[3])) {
        allow(m.name, 1);
        max += 1;
      }
      continue;
    }
    let before = 0;
    let total = 0;
    for (const m of mentions(sentence)) {
      const lead = sentence.slice(before, m.at);
      const tail = sentence.slice(m.end, m.end + 24);
      const near = lead.match(new RegExp(`${NUMBER}(?: \\w+){0,2} $`, "i"));
      const times = tail.match(new RegExp(`^ (?:attacks? )?(?:${NUMBER} times|(twice))`, "i"));
      const n = times ? numberOf(times[1] ?? "two") : near ? numberOf(near[1]) : 1;
      allow(m.name, n);
      // "three Earthen Maul attacks or two Earth Burst attacks": either, not both.
      if (before && /\bor\b/i.test(lead) && !/\band\b/i.test(lead)) total = Math.max(total, n);
      else total += n;
      before = m.end;
    }
    // "It also uses Life-Draining Root" comes on top of the attacks.
    if (/\balso\b/i.test(sentence) && max) max += total;
    else max = Math.max(max, total);
    // A Hydra bites once for each head; it starts with five.
    if (/as many .+ as it has heads/i.test(sentence)) {
      max = 5;
      for (const m of mentions(sentence)) allow(m.name, 5);
    }
    if (!total && !max) {
      const n = sentence.match(new RegExp(`${NUMBER}(?: \\w+){0,3} attacks?`, "i"));
      if (n) max = numberOf(n[1]);
    }
  }
  if (!max) return null;
  if (!Object.keys(caps).length) return { max, caps: null };
  // A use mentioned twice in one text ("use Spellcasting to cast Spellcasting") is still one use.
  return {
    max: Math.min(
      max,
      Object.values(caps).reduce((a, b) => a + b, 0),
    ),
    caps,
  };
}

/** A character's Extra Attack, from the names of its features. */
export function extraAttack(features: string[]): Multi | null {
  const has = (re: RegExp) => features.some((f) => re.test(f));
  const max = has(/^three extra attacks$/i)
    ? 4
    : has(/^two extra attacks$/i)
      ? 3
      : has(/^(extra attack|thirsting blade|martial training)$/i)
        ? 2
        : 1;
  return max > 1 ? { max, caps: null } : null;
}

/** What the validation of a turn needs to know of an option. */
export interface OptionFacts {
  key: string;
  /** The item it comes from ("Scimitar"), and the feature that casts it ("Spellcasting"). */
  item: string;
  via?: string;
  /** A weapon attack: what Extra Attack is made with. */
  weapon?: boolean;
  /** Spends a spell slot. */
  slot?: boolean;
  /** A Light weapon; the extra attack made with a second one (a bonus action). */
  light?: boolean;
  offhand?: boolean;
}

/** How many of its attacks an action may still make with this option, given what it has so far. */
export function roomFor(multi: Multi, soFar: OptionFacts[], o: OptionFacts): number {
  const left = multi.max - soFar.length;
  if (left <= 0) return 0;
  if (!multi.caps) return o.weapon ? left : 0;
  const namesOf = (x: OptionFacts) => [x.item, x.via ?? ""].filter(Boolean).map(bareName);
  const names = namesOf(o).filter((n) => n in multi.caps!);
  if (!names.length) return 0;
  const used = soFar.filter((s) => namesOf(s).includes(names[0]));
  return Math.min(left, multi.caps[names[0]] - used.length);
}

/** Why a turn's options cannot go together, or null. */
export function clash(action: OptionFacts[], bonus: OptionFacts | null): string | null {
  if (bonus?.slot && action.some((a) => a.slot))
    return "only one spell a turn may use a spell slot";
  if (bonus?.offhand) {
    const first = action.find((a) => a.light && a.weapon);
    if (!first) return "the extra attack needs an attack with another Light weapon first";
    if (first.key === bonus.key) return "the extra attack is made with a different weapon";
  }
  return null;
}

/** The Stealth total a creature needs to hide (2024: DC 15). */
export const HIDE_DC = 15;

/** What a bonus-action feature lets a creature do of the common actions ("takes the Disengage or Hide action"). */
export function commonActions(text: string): ("dash" | "disengage" | "hide")[] {
  if (!/\bactions?\b/i.test(text)) return [];
  return (["dash", "disengage", "hide"] as const).filter((k) =>
    new RegExp(`\\b${k}\\b`, "i").test(text),
  );
}
