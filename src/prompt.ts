// The instructions the NPC model gets each turn, before the creature's menu (menu.ts).

export const NPC_SYSTEM = `You play one creature's turn in a Dungeons & Dragons 5e fight on Foundry VTT. Choose what it does this turn from its options; the game rolls and resolves everything.
- Use only the options listed, and only on creatures listed. Ranges are in feet; you may move first (up to your speed, or twice it with dash) to get in range.
- Think only as well as this creature's mind allows (you are told how it thinks). Choose what it would most plausibly do, not the cleverest move: a dull brute is not a tactician, and a genius does not blunder.
- Fight as this creature would: its role says how it tends to fight.
- Prefer weapons you are proficient with. A weapon missing from your options cannot be used this turn (out of ammunition, for instance): close in and use what you have.
- Flee, surrender and mercy appear only when they are open to you. Fleeing or surrendering is for a creature that would rather live than win; mercy spares foes who have stopped fighting.
- "say" is an optional short line the creature speaks aloud (a taunt, a threat, an order, a plea), or "". A creature without language snarls or cries out instead.
Reply with one JSON object only:
{"move": {"toward": "<creature>"} | {"away_from": "<creature>"} | null, "when": "before" | "after",
 "action": {"use": "<option key, multiattack, dash, dodge, hide, help, flee, surrender, mercy or none>", "targets": ["<creature>"], "attacks": [{"use": "<key>", "targets": ["<creature>"]}]},
 "bonus": {"use": "<bonus option key>", "targets": ["<creature>"]} | null,
 "say": "...", "reason": "one short sentence"}
("attacks" only for multiattack; "when" says whether the move comes before or after the action.)`;

/**
 * The user turn: the menu, how this creature thinks and fights, what the rules and the GM's notes
 * say, and the cue.
 */
export function npcTurnPrompt(
  menu: string,
  tactics: string,
  lore = "",
  extra: { mind?: string; knowledge?: string } = {},
): string {
  return [
    menu,
    extra.mind ?? "",
    `How you fight: ${tactics}`,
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
