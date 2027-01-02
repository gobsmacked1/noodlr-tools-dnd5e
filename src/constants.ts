export const MODULE_ID = "noodlr-tools-dnd5e";

export const SETTINGS = {
  npcTurns: "npcTurns",
  npcModel: "npcModel",
  npcAmbush: "npcAmbush",
  ambushLaunch: "ambushLaunch",
  npcMorale: "npcMorale",
  npcBanter: "npcBanter",
  npcIdle: "npcIdle",
  npcRoles: "npcRoles",
  npcNotes: "npcNotes",
  npcLeaders: "npcLeaders",
  tidyAreas: "tidyAreas",
  surprise: "surprise",
  noSleep: "noSleep",
  nightRest: "nightRest",
  nightDone: "nightDone",
  journeyRest: "journeyRest",
  restAway: "restAway",
} as const;

/** Fast and inexpensive: NPC turns call a model far more often than conversation does. */
export const DEFAULT_NPC_MODEL = "deepseek/deepseek-v4.1-flash-1214";

// noodlr's prefix, so the hosted bot's service forwards these lines to its journal.
const PREFIX = "Noodlr | tools:";
export const log = (...args: unknown[]) => console.log(PREFIX, ...args);
export const warn = (...args: unknown[]) =>
  console.warn(
    PREFIX,
    ...args.map((a) => (a instanceof Error ? `${a.message}\n${a.stack ?? ""}` : a)),
  );
