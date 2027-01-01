import { test } from "node:test";
import assert from "node:assert/strict";
import { leftovers, tidyAreas } from "../src/tidy";

const area = (uuid: string, token: string) => ({ uuid, token });

test("outside a fight every opportunity-attack area is a leftover; in one, all but the one in use", () => {
  const areas = [area("w1", "wizard"), area("w2", "wizard"), area("g1", "goblin")];
  assert.deepEqual(leftovers(areas, new Set(), false), ["w1", "w2", "g1"]);
  assert.deepEqual(
    leftovers(areas, new Set(["w2"]), true),
    ["w1"],
    "the goblin's is not known yet",
  );
  assert.deepEqual(leftovers(areas, new Set(["w2", "g1"]), true), ["w1"]);
  assert.deepEqual(leftovers([], new Set(), false), []);
});

test("only Gambit's own areas are cleared, and only by the active Gamemaster", async () => {
  const g = globalThis as any;
  const region = (id: string, name: string, flags: any) => ({ id, uuid: `R.${id}`, name, flags });
  const mine = { "gambits-premades": { tokenUuid: "T.worg" } };
  const regions: any = new Map(
    [
      region("a", "Worg OA Region", mine),
      region("b", "Worg OA Region", mine),
      region("c", "Trap door", {}),
      region("d", "Secret OA Region", {}),
      region("e", "Fireball", { "gambits-premades": { area: true } }),
    ].map((r) => [r.id, r]),
  );
  regions[Symbol.iterator] = () => regions.values();
  const deleted: string[] = [];
  const scene = {
    id: "s",
    name: "Staging",
    regions,
    deleteEmbeddedDocuments: async (_: string, ids: string[]) => void deleted.push(...ids),
  };
  g.game = {
    users: { activeGM: { isSelf: false } },
    modules: new Map([["gambits-premades", { active: true }]]),
    settings: { get: () => true },
    combats: [],
  };
  assert.equal(await tidyAreas(scene), 0);
  g.game.users.activeGM.isSelf = true;
  assert.equal(await tidyAreas(scene), 2);
  assert.deepEqual(deleted, ["a", "b"]);
  deleted.length = 0;
  const flags = { "gambits-premades": { opportunityAttackRegion: "R.b" } };
  g.game.combats = [{ scene, combatants: [{ sceneId: "s", flags }] }];
  assert.equal(await tidyAreas(scene), 1);
  assert.deepEqual(deleted, ["a"], "the one the fight uses stays");
});
