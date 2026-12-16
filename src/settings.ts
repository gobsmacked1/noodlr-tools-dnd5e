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
}

export const npcTurnsOn = (): boolean => Boolean(game.settings.get(MODULE_ID, SETTINGS.npcTurns));

/** The model slug for NPC turns; blank falls back to the default, never to Polly's chat model. */
export function npcModel(): string {
  return String(game.settings.get(MODULE_ID, SETTINGS.npcModel) ?? "").trim() || DEFAULT_NPC_MODEL;
}
