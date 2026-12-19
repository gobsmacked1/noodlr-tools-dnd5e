// NPC Banter (the user's design, 2026-12-18/19): an occasional, model-written taunt from a hostile NPC
// at a player character it can see, at the start of its turn or when it takes a reaction. How often
// is the user's formula on the NPC's own stat block:
//
//   score  = INT mod + 2 × CHA mod − 2 × WIS mod, clamped to 0…20
//   chance = score × 5 %   (0: never)
//
// — the chatty clever, the boisterous charming and the unwise speak up; the wise keep quiet. Only a
// creature that knows a language banters. The line is ≤ one sentence, snarky but PG-13, aimed at the
// PC by species, class and gender; it goes to public chat with the NPC as the speaker and is read
// aloud through Noodlr (the actor's voice, else its creature type's, else the default voice).

import { MODULE_ID, log } from "./constants";
import { banterOn, npcModel } from "./settings";
import { speakerFor } from "./social";

export const BANTER_STEP = 5;

/** The user's formula: INT + 2·CHA − 2·WIS (modifiers), clamped to 0…20. */
export function banterScore(intMod: number, chaMod: number, wisMod: number): number {
  const raw = (Number(intMod) || 0) + 2 * (Number(chaMod) || 0) - 2 * (Number(wisMod) || 0);
  return Math.min(20, Math.max(0, Math.round(raw)));
}

/** The chance in percent that the creature banters at a trigger. */
export function banterChance(intMod: number, chaMod: number, wisMod: number): number {
  return banterScore(intMod, chaMod, wisMod) * BANTER_STEP;
}

export function knowsLanguage(actor: any): boolean {
  const l = actor?.system?.traits?.languages;
  return Boolean((l?.value?.size ?? l?.value?.length ?? 0) > 0 || String(l?.custom ?? "").trim());
}

/** Who the taunt is aimed at: species, primary class (most levels) and gender, from the sheet. */
export function describePc(actor: any): {
  name: string;
  species: string;
  cls: string;
  gender: string;
} {
  const d = actor?.system?.details ?? {};
  const race = d.race;
  const species = String(
    (typeof race === "object" && race ? race.name : "") ||
      [...(actor?.items ?? [])].find((i: any) => i.type === "race")?.name ||
      (typeof race === "string" ? race : "") ||
      "",
  );
  const classes = [...(actor?.items ?? [])]
    .filter((i: any) => i.type === "class")
    .sort((a: any, b: any) => (Number(b.system?.levels) || 0) - (Number(a.system?.levels) || 0));
  return {
    name: String(actor?.name ?? ""),
    species,
    cls: String(classes[0]?.name ?? ""),
    gender: String(d.gender ?? "").trim(),
  };
}

/** The banter line from the model's reply: one line, no quotes or speaker tag, at most 220 chars. */
export function cleanLine(text: string): string {
  let s =
    String(text ?? "")
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l.length > 0) ?? "";
  s = s
    .replace(/^[A-Za-z' -]{1,40}:\s+/, "")
    .replace(/^["“'«]+|["”'»]+$/g, "")
    .trim();
  return s.length > 220 ? `${s.slice(0, 219)}…` : s;
}

const SYSTEM = `You write one line of combat banter for a creature in a Dungeons & Dragons fight: a snarky curse, taunt or insult shouted at one enemy. At most one sentence, PG-13 (no slurs, nothing sexual, no real-world groups), in the creature's own voice and wits: a dim brute is crude, a clever one cutting. Mention what the target is (their kind, class or look) when it lands better. Reply with the line only.`;

/**
 * Maybe banter (the formula's chance) from `token` at one of the PCs it perceives. Hostile NPCs that
 * know a language only. Posts the line and speaks it; returns it, or "" when it stayed quiet.
 */
export async function maybeBanter(
  token: any,
  perceivedPcs: any[],
  when: "turn" | "reaction",
): Promise<string> {
  if (!banterOn() || token?.disposition !== -1) return "";
  const actor = token.actor;
  if (!actor || actor.hasPlayerOwner || !knowsLanguage(actor)) return "";
  const ab = actor.system?.abilities ?? {};
  const chance = banterChance(ab.int?.mod, ab.cha?.mod, ab.wis?.mod);
  if (!chance || Math.random() * 100 >= chance) return "";
  const pcs = perceivedPcs.filter((t) => t?.actor?.hasPlayerOwner);
  if (!pcs.length) return "";
  const pc = pcs[Math.floor(Math.random() * pcs.length)];
  const who = describePc(pc.actor);
  const api = game.modules.get("noodlr")?.api;
  if (!api?.llm?.complete) return "";
  const type = String(actor.system?.details?.type?.value ?? "creature");
  const mods = `INT ${ab.int?.mod ?? 0}, WIS ${ab.wis?.mod ?? 0}, CHA ${ab.cha?.mod ?? 0}`;
  const target = [who.gender, who.species, who.cls].filter(Boolean).join(" ") || "adventurer";
  let line: string;
  try {
    const text: string = await api.llm.complete({
      model: npcModel(),
      messages: [
        { role: "system", content: SYSTEM },
        {
          role: "user",
          content: `You are ${token.name}, a ${type} (${mods}). ${when === "reaction" ? "You have just reacted in the fight." : "Your turn is starting."} Taunt ${pc.name}, a ${target}.`,
        },
      ],
      maxTokens: 300,
      temperature: 0.9,
      reasoning: { effort: "low" },
      signal: AbortSignal.timeout(8_000),
    });
    line = cleanLine(text);
  } catch (err) {
    log(`${token.name}: no banter (${(err as Error).message})`);
    return "";
  }
  if (!line) return "";
  await ChatMessage.create({
    content: `<p>${foundry.utils.escapeHTML(line)}</p>`,
    speaker: speakerFor(token),
    style: CONST.CHAT_MESSAGE_STYLES.IC,
    // Noodlr's in-character reader skips flagged lines; this one is spoken below, once, for everyone.
    flags: { noodlr: { banter: true }, [MODULE_ID]: { banter: { at: pc.id, chance } } },
  });
  api.speak?.(line, token, { shared: true });
  log(`${token.name} banters (${chance} %) at ${pc.name}: ${line}`);
  return line;
}

/**
 * A hostile NPC that takes a reaction (a "usage" card for an activity with a reaction activation)
 * may banter too (primary GM only).
 */
export function watchReactionBanter(): void {
  Hooks.on("createChatMessage", (m: any) => {
    if (!game.users?.activeGM?.isSelf || m?.type !== "usage") return;
    const activity = m.getAssociatedActivity?.();
    if (activity?.activation?.type !== "reaction") return;
    const token = (globalThis as any).fromUuidSync?.(
      `Scene.${m.speaker?.scene}.Token.${m.speaker?.token}`,
    );
    if (!token || token.actor?.hasPlayerOwner) return;
    const api = game.modules.get("noodlr")?.api;
    const pcs = (token.parent?.tokens ?? []).filter(
      (t: any) => t.actor?.hasPlayerOwner && !t.hidden && api?.perception?.detects?.(token, t),
    );
    void maybeBanter(token, pcs, "reaction");
  });
}
