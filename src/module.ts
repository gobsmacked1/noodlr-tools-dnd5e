// Entry point: settings at init; at ready, offer to play NPC turns through noodlr's turn-controller
// API and watch for scene activations (NPC ambushes). Without the dnd5e system or noodlr 0.15+, the
// module does nothing and says why once.

import { watchAggression } from "./aggression";
import { decideAmbushes, watchSceneActivation } from "./ambush";
import { MODULE_ID, log, warn } from "./constants";
import { forgetKnowledge } from "./knowledge";
import { forgetLore } from "./lore";
import { registerOutcomes } from "./outcomes";
import { registerSettings } from "./settings";
import { takeTurn } from "./turn";

Hooks.once("init", () => {
  registerSettings();
});

Hooks.once("ready", () => {
  if (game.system?.id !== "dnd5e") {
    warn(`the active system is "${game.system?.id}", not dnd5e; nothing to do`);
    return;
  }
  const noodlr = game.modules.get("noodlr");
  const api = noodlr?.active ? noodlr.api : null;
  if (!api?.combat?.registerTurnController) {
    warn("noodlr 0.15.0 or later is needed; NPC turns stay on noodlr's turn timer");
    return;
  }
  if (api.combat.registerTurnController({ id: MODULE_ID, takeTurn }))
    log("ready to play NPC turns");
  if (!api.memory?.recall) log("noodlr 0.17.0 or later lets NPCs read their Gamemaster notes");
  if (!registerOutcomes(api))
    log("noodlr 0.18.0 or later lets NPCs flee, surrender or show mercy (ledgered, with Undo)");
  watchAggression();
  Hooks.on("deleteCombat", (combat: any) => {
    forgetLore(`combat:${combat.id}`);
    forgetKnowledge(`combat:${combat.id}`);
  });
  watchSceneActivation();
  const mod = game.modules.get(MODULE_ID);
  if (mod) mod.api = { decideAmbushes: () => decideAmbushes() };
});
