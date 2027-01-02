// Entry point: settings at init; at ready, offer to play NPC turns through noodlr's turn-controller
// API and watch for scene activations (NPC ambushes). Without the dnd5e system or noodlr 0.15+, the
// module does nothing and says why once.

import { watchAggression } from "./aggression";
import { watchReactionBanter } from "./banter";
import { decideAmbushes, watchSceneActivation } from "./ambush";
import { watchCommands } from "./commanded";
import { MODULE_ID, log, warn } from "./constants";
import { watchDeeds } from "./deeds";
import { forceDoorVerb, pickLockVerb, searchVerb, setDoorDcs, watchDoorDcs } from "./doors";
import { clearTimed, watchExpiry } from "./effects";
import { handleDealing, watchDealings, type DealingRequest } from "./dealings";
import { helpVerb } from "./help";
import { dealingVerb, hirelingEndVerb, hirelingRenewVerb, watchHirelings } from "./hirelings";
import { forgetKnowledge } from "./knowledge";
import { forgetLore } from "./lore";
import { registerOutcomes } from "./outcomes";
import { watchFalls } from "./fall";
import { watchIdle } from "./idle";
import { battleWalk } from "./party/battle";
import { partyRoles } from "./party/roles";
import {
  doorState,
  followTrail,
  goTo,
  leaderStep,
  memberFacts,
  resetParty,
  skipDoor,
} from "./party/runtime";
import { watchImpossibleMoves } from "./moves";
import { watchRally } from "./rally";
import { watchNpcReactions } from "./reactions";
import { watchLeaders } from "./leader";
import { tellNews, watchRoles } from "./rolecard";
import { roleOf } from "./snapshot";
import { registerSettings } from "./settings";
import { registerSocial } from "./social";
import { PC_SYSTEM } from "./prompt";
import { markSurprised } from "./surprise";
import {
  journeyVerb,
  nightVerb,
  restButtonVerb,
  restVerb,
  watchRestButtons,
  watchRests,
  wearyVerb,
} from "./rests";
import { readyVerb, watchReady } from "./ready";
import { callCompanions } from "./act";
import { watchSummons } from "./summons";
import { watchLeftovers } from "./tidy";
import { playTurn, readTurn, takeTurn } from "./turn";

const FIGHT_FLAGS = [
  "fleeing",
  "enragedBy",
  "joined",
  "surrendered",
  "merciful",
  "noTarget",
  "insistOn",
  "afraidOf",
  "ready",
];

async function clearFightFlags(combat: any): Promise<void> {
  for (const c of combat?.combatants ?? []) {
    const t = c.token;
    const mine = t?.flags?.[MODULE_ID] ?? {};
    const keys = FIGHT_FLAGS.filter((k) => k in mine);
    if (!keys.length) continue;
    try {
      await t.update(Object.fromEntries(keys.map((k) => [`flags.${MODULE_ID}.-=${k}`, null])));
    } catch (err) {
      warn(`could not clear ${t.name}'s fight marks:`, err);
    }
  }
}

watchRestButtons();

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
  if (
    api.combat.registerTurnController({ id: MODULE_ID, takeTurn, beforeInitiative: markSurprised })
  )
    log("ready to play NPC turns");
  if (!api.memory?.recall) log("noodlr 0.17.0 or later lets NPCs read their Gamemaster notes");
  if (!registerOutcomes(api))
    log("noodlr 0.18.0 or later lets NPCs flee, surrender or show mercy (ledgered, with Undo)");
  if (api.verbs?.register) {
    registerSocial(api, [helpVerb, searchVerb, pickLockVerb, forceDoorVerb, restVerb, readyVerb]);
    for (const v of [
      dealingVerb,
      hirelingEndVerb,
      hirelingRenewVerb,
      restButtonVerb,
      wearyVerb,
      nightVerb,
      journeyVerb,
    ])
      api.verbs.register(v);
    watchRests();
    watchReady();
    watchDealings();
    watchHirelings();
  }
  watchAggression();
  Hooks.on("deleteCombat", (combat: any) => {
    forgetLore(`combat:${combat.id}`);
    forgetKnowledge(`combat:${combat.id}`);
    // Marks that belong to one fight (fleeing, enraged, joined, stood down) end with it; the
    // creature keeps the disposition the fight left it with.
    if (game.users?.activeGM?.isSelf) {
      void clearFightFlags(combat);
      void clearTimed(combat);
    }
  });
  watchExpiry();
  watchReactionBanter();
  watchNpcReactions();
  watchImpossibleMoves();
  watchDoorDcs();
  watchIdle();
  watchRally();
  watchRoles();
  watchCommands();
  watchDeeds();
  watchFalls();
  watchSummons();
  watchLeftovers();
  watchLeaders(tellNews);
  // The first canvasReady of a session fires before `ready`, and right after `ready` this client may
  // not yet count as the active GM: set the active scene's door DCs a few seconds in.
  setTimeout(() => {
    const here = (globalThis as any).canvas?.scene;
    if (game.users?.activeGM?.isSelf && here?.active)
      void setDoorDcs(here).catch((err) => warn("doors: could not set DCs:", err));
  }, 5000);
  watchSceneActivation();
  const mod = game.modules.get(MODULE_ID);
  if (mod)
    mod.api = {
      decideAmbushes: () => decideAmbushes(),
      /** For tests on a GM client: what the dealings dialog sends once the player has rolled. */
      dealing: (req: DealingRequest) => handleDealing({ ...req, type: "dealing" }),
      /**
       * The party controller, in a player's own client for their own token: the leader's step
       * (contact / door / walk / search / done), a follower's step along the leader's trail, and who
       * in the party picks, forces, searches and talks.
       */
      party: {
        leaderStep,
        followTrail,
        goTo,
        doorState,
        skipDoor,
        /** A walk in a fight, around walls and enemies: toward a creature until in reach, or away. */
        battleWalk,
        /** Before setting out: a character calls the companions that stay (a steed, a Steel Defender). */
        callCompanions,
        reset: resetParty,
        roles: (tokenIds: string[]) => partyRoles(memberFacts(tokenIds)),
      },
      /**
       * A character's turn by the same rules and the same menu as a creature's, on its owner's client:
       * `read` gives what it can do, `play` carries out a reply in the menu's own form (null: the
       * careful default). For the playtest's emulated players; people play their own.
       */
      turns: { read: readTurn, play: playTurn, rules: PC_SYSTEM },
      /** A creature's archetype: `{role, support, set}`. */
      roleOf,
    };
});
