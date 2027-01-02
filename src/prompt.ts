// The instructions the model gets each turn, before the menu (menu.ts): for a creature, and for a
// character played by the playtest's emulated players. The rules part is the same for both.

const RULES = `- You have one action, at most one bonus action, and your movement: before the action, or after it ("when"). Use the bonus action whenever one of your bonus options helps.
- Use only the options listed, and only on creatures listed. Ranges are in feet; you may move first (up to your speed, or twice it with dash) to get in range.
- If you have a multiattack, use all of its attacks; they may go to different targets. Only one spell a turn may use a spell slot.
- An option with an area is aimed for you: name it, give no targets. Mind the allies it says it would catch.
- Walking out of an enemy's reach lets it strike at you, unless you disengage first. Someone next to you spoils your ranged attacks.
- Finish what is nearly down before starting on what is unhurt, unless your way of fighting says otherwise. Do not waste a turn: dodge, or do nothing, only when there is truly nothing better.`;

const FORM = (
  extra: string,
) => `{"move": {"toward": "<creature>"} | {"away_from": "<creature>"} | null, "when": "before" | "after",
 "action": {"use": "<option key, multiattack, dash, disengage, dodge, hide, ready${extra} or none>", "targets": ["<creature>"], "attacks": [{"use": "<key>", "targets": ["<creature>"]}], "ready": "<key>"},
 "bonus": {"use": "<bonus option>", "targets": ["<creature>"]} | null,
 "reason": "one short sentence"}
("attacks" only for multiattack; "ready" only for ready, which is there only when you can reach nobody; "when" says whether the move comes before or after the action.)`;

export const NPC_SYSTEM = `You play one creature's turn in a Dungeons & Dragons 5e (2024) fight on Foundry VTT. Choose what it does this turn from its options; the game rolls and resolves everything.
${RULES}
- Think only as well as this creature's mind allows (you are told how it thinks). Choose what it would most plausibly do, not the cleverest move: a dull brute is not a tactician, and a genius does not blunder.
- Fight in this creature's role: "How you fight" says what that means this turn. Depart from it only for a good reason.
- Prefer weapons you are proficient with. A weapon missing from your options cannot be used this turn (out of ammunition, for instance): close in and use what you have.
- Flee, surrender and mercy appear only when they are open to you. Fleeing or surrendering is for a creature that would rather live than win; mercy spares foes who have stopped fighting.
Reply with one JSON object only:
${FORM(", help, flee, surrender, mercy")}`;

export const PC_SYSTEM = `You play one player character's turn in a Dungeons & Dragons 5e (2024) fight on Foundry VTT, as a capable, experienced player would. Choose from the character's options; the game rolls and resolves everything.
${RULES}
- Fight for the party: bring a fallen companion back with a heal if you can, protect those who are badly hurt, and gang up on one enemy at a time. Spend your spell slots and limited features in a hard fight; that is what they are for.
Reply with one JSON object only:
${FORM("")}
You may add "say": "<a short battle line>".`;

/**
 * The user turn: the menu, how this creature thinks and fights, what the rules and the GM's notes
 * say, and the cue.
 */
export function npcTurnPrompt(
  menu: string,
  tactics: string,
  lore = "",
  extra: { mind?: string; knowledge?: string; orders?: string } = {},
): string {
  return [
    menu,
    extra.mind ?? "",
    `How you fight: ${tactics}`,
    extra.orders ?? "",
    extra.knowledge ?? "",
    lore,
    "Your turn.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** A parsed reply: the first JSON object in the text, with a top-level "when" folded into the move. */
export function parseReply(text: string): any {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object");
  const raw = JSON.parse(text.slice(start, end + 1));
  if (raw.when && raw.move) raw.move.when = raw.when;
  return raw;
}
