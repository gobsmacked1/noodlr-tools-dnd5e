// Impossible travel, on the record (user, 2026-12-20: a goblin crossed a walled building without
// opening its door). noodlr-tools' own walks are constrained by walls (measured: a GM-side move
// stopped at the wall), so a jump comes from somewhere else: another module's automation, a swap, a
// push, a teleport. On the bot while it runs a fight, every NPC move longer than a dash, or ending on
// the far side of a wall, is logged with who moved it and how.

import { log } from "./constants";

/** Feet between two points on this scene. */
function feet(scene: any, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const g = Number(scene?.grid?.size) || 100;
  const ft = Number(scene?.grid?.distance) || 5;
  return Math.round((Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / g) * ft);
}

export function watchImpossibleMoves(): void {
  Hooks.on("moveToken", (doc: any, movement: any, _op: any, user: any) => {
    if (!game.modules.get("noodlr")?.api?.host?.inCharge?.()) return;
    const actor = doc?.actor;
    if (!actor || actor.hasPlayerOwner) return;
    if (!game.combats?.some((c: any) => c.started && c.scene?.id === doc.parent?.id)) return;
    const from = movement?.origin;
    const end = movement?.passed?.waypoints?.at?.(-1);
    if (!from || !end) return;
    const scene = doc.parent;
    const g = Number(scene?.grid?.size) || 100;
    const half = { x: ((Number(doc.width) || 1) * g) / 2, y: ((Number(doc.height) || 1) * g) / 2 };
    const ft = feet(scene, from, end);
    const speed = Number(actor.system?.attributes?.movement?.walk) || 30;
    const fly = Number(actor.system?.attributes?.movement?.fly) || 0;
    const most = Math.max(speed, fly) * 2;
    const walled = Boolean(
      (CONFIG as any).Canvas?.polygonBackends?.move?.testCollision?.(
        { x: from.x + half.x, y: from.y + half.y },
        { x: end.x + half.x, y: end.y + half.y },
        { type: "move", mode: "any" },
      ),
    );
    if (ft <= most && !walled) return;
    const how = [
      movement?.method,
      ...(movement?.passed?.waypoints ?? []).map((w: any) => w?.action),
    ]
      .filter(Boolean)
      .join("/");
    log(
      `unattended: impossible move? ${doc.name} moved ${ft} ft (speed ${speed}${fly ? `, fly ${fly}` : ""}; a dash is ${most})${walled ? ", through a wall" : ""} — by ${user?.name ?? "?"} via ${how || "?"}`,
    );
  });
}
