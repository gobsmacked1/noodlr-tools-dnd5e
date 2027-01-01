// Opportunity-attack areas that Gambit's Premades leaves behind (user, 2026-12-31). As a fight starts it gives
// each combatant a map region named "<name> OA Region", and as the fight ends it takes away the one the
// combatant remembers. Any other stays on the map, attached to its token, with its scripts live: 33 of them
// on one scene, six for one Wizard. Nothing in that module clears them, so this does, when a scene is
// activated or the world loads, shortly after a fight starts (one for each creature) and after it ends.

import { log, warn } from "./constants";
import { tidyOn } from "./settings";

/** Long enough for Gambit's to have made its areas, and for a combatant to have been told of its own. */
const SETTLED_MS = 10_000;

export interface AreaFacts {
  uuid: string;
  /** The token it belongs to. */
  token: string;
}

const ofGambits = (r: any): boolean =>
  / OA Region$/.test(String(r?.name ?? "")) && Boolean(r.flags?.["gambits-premades"]);

/**
 * Which areas are left over (pure). `used` are those a combatant remembers. With a fight on, a creature
 * whose own area is not known yet keeps all it has.
 */
export function leftovers(areas: AreaFacts[], used: Set<string>, fighting: boolean): string[] {
  const settled = new Set(areas.filter((a) => used.has(a.uuid)).map((a) => a.token));
  return areas
    .filter((a) => !used.has(a.uuid) && (!fighting || settled.has(a.token)))
    .map((a) => a.uuid);
}

export async function tidyAreas(scene: any): Promise<number> {
  if (!scene || !game.users?.activeGM?.isSelf || !tidyOn()) return 0;
  if (!game.modules.get("gambits-premades")?.active) return 0;
  const regions = [...(scene.regions ?? [])].filter(ofGambits);
  if (!regions.length) return 0;
  const fights = [...(game.combats ?? [])].filter((c: any) =>
    [...(c.combatants ?? [])].some((x: any) => x.sceneId === scene.id || c.scene?.id === scene.id),
  );
  const used = new Set<string>(
    fights.flatMap((c: any) =>
      [...c.combatants].map((x: any) =>
        String(x.flags?.["gambits-premades"]?.opportunityAttackRegion ?? ""),
      ),
    ),
  );
  const gone = new Set(
    leftovers(
      regions.map((r: any) => ({
        uuid: String(r.uuid),
        token: String(r.flags["gambits-premades"].tokenUuid ?? r.attachment?.token?.uuid ?? ""),
      })),
      used,
      fights.length > 0,
    ),
  );
  const old = regions.filter((r: any) => gone.has(String(r.uuid)) && scene.regions.has(r.id));
  if (!old.length) return 0;
  try {
    await scene.deleteEmbeddedDocuments(
      "Region",
      old.map((r: any) => r.id),
    );
    log(`cleared ${old.length} old opportunity-attack area(s) on ${scene.name}`);
  } catch (err) {
    warn("could not clear old opportunity-attack areas:", err);
  }
  return old.length;
}

export function watchLeftovers(): void {
  const later = (scene: () => any, ms: number) => setTimeout(() => void tidyAreas(scene()), ms);
  const here = () => (globalThis as any).canvas?.scene;
  // The first canvasReady of a session comes before this module listens.
  later(here, SETTLED_MS);
  Hooks.on("canvasReady", () => later(here, SETTLED_MS));
  Hooks.on("updateScene", (scene: any, changes: any) => {
    if (changes?.active === true) later(() => scene, SETTLED_MS);
  });
  Hooks.on("combatStart", (combat: any) => later(() => combat?.scene ?? here(), SETTLED_MS));
  Hooks.on("deleteCombat", (combat: any) => {
    const scene = combat?.scene ?? here();
    later(() => scene, SETTLED_MS / 2);
  });
}
