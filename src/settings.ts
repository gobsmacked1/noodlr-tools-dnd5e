import { DEFAULT_NPC_MODEL, MODULE_ID, SETTINGS } from "./constants";

export function registerSettings(): void {
  game.settings.register(MODULE_ID, SETTINGS.npcTurns, {
    name: "NOODLR_TOOLS.Settings.NpcTurns.Name",
    hint: "NOODLR_TOOLS.Settings.NpcTurns.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, SETTINGS.npcModel, {
    name: "NOODLR_TOOLS.Settings.NpcModel.Name",
    hint: "NOODLR_TOOLS.Settings.NpcModel.Hint",
    scope: "world",
    config: true,
    type: String,
    default: DEFAULT_NPC_MODEL,
  });
  game.settings.register(MODULE_ID, SETTINGS.npcAmbush, {
    name: "NOODLR_TOOLS.Settings.NpcAmbush.Name",
    hint: "NOODLR_TOOLS.Settings.NpcAmbush.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, SETTINGS.npcMorale, {
    name: "NOODLR_TOOLS.Settings.NpcMorale.Name",
    hint: "NOODLR_TOOLS.Settings.NpcMorale.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, SETTINGS.npcBanter, {
    name: "NOODLR_TOOLS.Settings.NpcBanter.Name",
    hint: "NOODLR_TOOLS.Settings.NpcBanter.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, SETTINGS.npcIdle, {
    name: "NOODLR_TOOLS.Settings.NpcIdle.Name",
    hint: "NOODLR_TOOLS.Settings.NpcIdle.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, SETTINGS.npcRoles, {
    name: "NOODLR_TOOLS.Settings.NpcRoles.Name",
    hint: "NOODLR_TOOLS.Settings.NpcRoles.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, SETTINGS.npcNotes, {
    name: "NOODLR_TOOLS.Settings.NpcNotes.Name",
    hint: "NOODLR_TOOLS.Settings.NpcNotes.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
  });
  game.settings.register(MODULE_ID, SETTINGS.npcLeaders, {
    name: "NOODLR_TOOLS.Settings.NpcLeaders.Name",
    hint: "NOODLR_TOOLS.Settings.NpcLeaders.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, SETTINGS.surprise, {
    name: "NOODLR_TOOLS.Settings.Surprise.Name",
    hint: "NOODLR_TOOLS.Settings.Surprise.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, SETTINGS.tidyAreas, {
    name: "NOODLR_TOOLS.Settings.TidyAreas.Name",
    hint: "NOODLR_TOOLS.Settings.TidyAreas.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, SETTINGS.noSleep, {
    name: "NOODLR_TOOLS.Settings.NoSleep.Name",
    hint: "NOODLR_TOOLS.Settings.NoSleep.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, SETTINGS.nightRest, {
    name: "NOODLR_TOOLS.Settings.NightRest.Name",
    hint: "NOODLR_TOOLS.Settings.NightRest.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  game.settings.register(MODULE_ID, SETTINGS.journeyRest, {
    name: "NOODLR_TOOLS.Settings.JourneyRest.Name",
    hint: "NOODLR_TOOLS.Settings.JourneyRest.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: true,
  });
  /** The last night that has been slept through or let go, in world time; -1: none yet. */
  game.settings.register(MODULE_ID, SETTINGS.nightDone, {
    scope: "world",
    config: false,
    type: Number,
    default: -1,
  });
  /** When each player left the table, in world time. */
  game.settings.register(MODULE_ID, SETTINGS.restAway, {
    scope: "world",
    config: false,
    type: Object,
    default: {},
  });
  game.settings.register(MODULE_ID, SETTINGS.ambushLaunch, {
    scope: "world",
    config: false,
    type: String,
    default: "",
  });
}

export const ambushOn = (): boolean => Boolean(game.settings.get(MODULE_ID, SETTINGS.npcAmbush));

export const moraleOn = (): boolean => Boolean(game.settings.get(MODULE_ID, SETTINGS.npcMorale));

export const banterOn = (): boolean => Boolean(game.settings.get(MODULE_ID, SETTINGS.npcBanter));

/** The world launch (its `lastPlayed` stamp) whose ambush pass has already run. */
export const launchPassDone = (): string =>
  String(game.settings.get(MODULE_ID, SETTINGS.ambushLaunch) ?? "");

export async function markLaunchPass(launch: string): Promise<void> {
  await game.settings.set(MODULE_ID, SETTINGS.ambushLaunch, launch);
}

export const npcTurnsOn = (): boolean => Boolean(game.settings.get(MODULE_ID, SETTINGS.npcTurns));

export const surpriseOn = (): boolean => Boolean(game.settings.get(MODULE_ID, SETTINGS.surprise));

export const tidyOn = (): boolean => Boolean(game.settings.get(MODULE_ID, SETTINGS.tidyAreas));

export const leadersOn = (): boolean => Boolean(game.settings.get(MODULE_ID, SETTINGS.npcLeaders));

/** Noodlr's own chat model, Polly's: what a request that names no model gets. */
export const POLLYS_MODEL = "";

/** The model slug for NPC turns; blank falls back to the default, never to Polly's chat model (a leader has that). */
export function npcModel(): string {
  return String(game.settings.get(MODULE_ID, SETTINGS.npcModel) ?? "").trim() || DEFAULT_NPC_MODEL;
}
