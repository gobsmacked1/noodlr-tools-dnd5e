// Creatures outside a fight come running (user, 2026-12-23). noodlr gives a fight an area, 60 feet
// around where it broke out; whoever is further off is not in it and moves freely. Players do that for
// themselves. For hostile creatures, while no Gamemaster is online, this does: one that can hear the
// fight dashes toward it every six seconds (a round's time) until it enters the area, where noodlr
// rolls its initiative. Hiding creatures stay where they lie in wait.

import { log, warn } from "./constants";
import { heldByFight, zoneOf } from "./fight";
import { gapFt } from "./help";
import { concealed, npcsOf } from "./idle";
import { walkToStrike } from "./party/battle";
import { npcTurnsOn } from "./settings";
import { HELD } from "./tiers";

const EVERY_MS = 6000;
/** How far off a fight is heard, from anyone in it. */
const HEARD_FT = 120;

const called = new Set<string>();
let busy = false;

/** The nearest standing character in the fight, if any of it is close enough to hear. */
function heads(doc: any, combat: any): any | null {
  const tokens = [...(combat.combatants ?? [])]
    .map((c: any) => c.token)
    .filter((t: any) => t?.actor);
  if (!tokens.some((t: any) => gapFt(doc, t) <= HEARD_FT)) return null;
  const standing = (t: any) => Number(t.actor.system?.attributes?.hp?.value) > 0;
  return (
    tokens
      .filter((t: any) => t.actor.hasPlayerOwner && standing(t))
      .sort((a: any, b: any) => gapFt(doc, a) - gapFt(doc, b))[0] ?? null
  );
}

async function tick(): Promise<void> {
  if (busy || game.paused || !npcTurnsOn()) return;
  if (!game.modules.get("noodlr")?.api?.host?.inCharge?.()) return;
  const scene = (globalThis as any).canvas?.scene;
  const combat = game.combats?.find(
    (c: any) => c.started && c.scene?.id === scene?.id && zoneOf(c),
  );
  if (!combat) return;
  busy = true;
  try {
    for (const doc of npcsOf(scene)) {
      if (Number(doc.disposition) !== -1 || heldByFight(doc) || concealed(doc.actor)) continue;
      if (HELD.some((s) => doc.actor.statuses?.has?.(s))) continue;
      const target = heads(doc, combat);
      if (!target) continue;
      const speedFt = (Number(doc.actor.system?.attributes?.movement?.walk) || 30) * 2;
      const walked = await walkToStrike(doc, target, { rangeFt: 5, melee: true, speedFt });
      const key = `${combat.id}:${doc.id}`;
      if (walked && !called.has(key)) {
        called.add(key);
        log(`${doc.name} hears the fight and comes running`);
      }
    }
  } catch (err) {
    warn("rally: a creature could not come to the fight:", err);
  } finally {
    busy = false;
  }
}

export function watchRally(): void {
  setInterval(() => void tick(), EVERY_MS);
}
