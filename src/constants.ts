export const MODULE_ID = "noodlr-tools-dnd5e";

export const SETTINGS = {
  npcTurns: "npcTurns",
  npcModel: "npcModel",
} as const;

/** Fast and inexpensive: NPC turns call a model far more often than conversation does. */
export const DEFAULT_NPC_MODEL = "deepseek/deepseek-v4.1-flash-1214";

const PREFIX = "Noodlr Tools |";
export const log = (...args: unknown[]) => console.log(PREFIX, ...args);
export const warn = (...args: unknown[]) =>
  console.warn(
    PREFIX,
    ...args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack ?? ""}` : a)),
  );
