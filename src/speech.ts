// What a creature shouts in a fight: public chat, in the language it speaks. With Polyglot (used when it is
// there, never required) each player whose character does not know that language sees it garbled. A
// line in another language than Common is not read aloud: that would give the words away.

import { MODULE_ID } from "./constants";
import { COMMON } from "./leader-rules";
import { speakerFor } from "./social";

export async function shout(
  token: any,
  line: string,
  lang: string,
  marks: Record<string, unknown>,
): Promise<void> {
  const polyglot = Boolean(game.modules.get("polyglot")?.active);
  await ChatMessage.create({
    content: `<p>${foundry.utils.escapeHTML(line)}</p>`,
    speaker: speakerFor(token),
    style: CONST.CHAT_MESSAGE_STYLES.IC,
    flags: {
      // Noodlr's in-character reader skips flagged lines; this one is spoken below, once, for everyone.
      noodlr: { banter: true },
      [MODULE_ID]: marks,
      ...(polyglot ? { polyglot: { language: lang } } : {}),
    },
  });
  if (!polyglot || lang === COMMON)
    game.modules.get("noodlr")?.api?.speak?.(line, token, { shared: true });
}
