// Who is surprised as a fight starts (user, 2027-01-01). 2024 rules: a surprised creature has disadvantage
// on its initiative roll, and no more; dnd5e applies that itself to whoever carries its "surprised"
// status, so this only says who. It is judged creature by creature, from what each perceives at that
// moment: noodlr's detection, where Stealthy has already set every hider's Stealth against the
// onlooker's passive Perception. Whoever has noticed a foe warns the companions around it.

import { MODULE_ID, log, warn } from "./constants";
import { gapFt } from "./help";
import { surpriseOn } from "./settings";

/** How far a warning carries before the fight has started: a hiss, a raised hand. */
export const WARN_FT = 30;

export interface Onlooker {
  id: string;
  /** It has noticed at least one foe itself. */
  aware: boolean;
  /** Companions near enough to warn it. */
  near: string[];
}

/** Those who have noticed nobody and whom nobody near them could warn (pure). */
export function surprised(people: Onlooker[]): string[] {
  const aware = new Set(people.filter((p) => p.aware).map((p) => p.id));
  return people.filter((p) => !p.aware && !p.near.some((n) => aware.has(n))).map((p) => p.id);
}

export interface Cause {
  kind: "met" | "ambush" | "turned";
  attackerId?: string;
}

const STATUS = "surprised";
const sideOf = (t: any): number => (t.actor?.hasPlayerOwner ? 1 : Number(t.disposition) || 0);
const SENSELESS = ["unconscious", "petrified", "dead"];
const senseless = (t: any): boolean => SENSELESS.some((s) => t.actor?.statuses?.has?.(s));

/** The combatants caught out, by what each perceives now. */
export function caughtOut(
  tokens: any[],
  cause: Cause,
  perceives: (viewer: any, target: any) => boolean,
): any[] {
  // Bystanders take no side: nobody is their foe.
  const sided = tokens.filter((t) => t?.actor && Math.abs(sideOf(t)) === 1);
  const striker = cause.kind === "ambush" ? sided.find((t) => t.id === cause.attackerId) : null;
  const people = sided.map((t): Onlooker => {
    const foes = sided.filter((x) => sideOf(x) !== sideOf(t));
    return {
      id: t.id,
      // The one who struck from ambush was not noticed until the blow fell, and knew whom it struck.
      aware: t === striker || (!senseless(t) && foes.some((f) => f !== striker && perceives(t, f))),
      near: sided
        .filter(
          (x) => x !== t && sideOf(x) === sideOf(t) && !senseless(x) && gapFt(x, t) <= WARN_FT,
        )
        .map((x) => x.id),
    };
  });
  const ids = new Set(surprised(people));
  return sided.filter((t) => ids.has(t.id));
}

/** Say who was caught out: the players' characters to all, the creatures to the Gamemasters. */
async function tell(caught: any[], foes: number): Promise<void> {
  const esc = (s: string): string => foundry.utils.escapeHTML(s);
  const post = (text: string, whisper: string[] = []) =>
    ChatMessage.create({
      content: `<p>${text}</p>`,
      whisper,
      speaker: { alias: game.i18n.localize("NOODLR_TOOLS.Surprise.Speaker") },
      flags: { noodlr: { combatEntry: true }, [MODULE_ID]: { surprise: true } },
    });
  const names = (l: any[]): string => l.map((t) => esc(String(t.name))).join(", ");
  const pcs = caught.filter((t) => t.actor.hasPlayerOwner);
  const npcs = caught.filter((t) => !t.actor.hasPlayerOwner);
  if (pcs.length)
    await post(game.i18n.format("NOODLR_TOOLS.Surprise.Characters", { names: names(pcs) }));
  const hostile = npcs.filter((t) => Number(t.disposition) === -1);
  if (foes && hostile.length === foes) await post(game.i18n.localize("NOODLR_TOOLS.Surprise.Foes"));
  if (npcs.length)
    await post(
      game.i18n.format("NOODLR_TOOLS.Surprise.Creatures", { names: names(npcs) }),
      (game.users ?? []).filter((u: any) => u.isGM).map((u: any) => String(u.id)),
    );
}

/** noodlr's `beforeInitiative`: mark the surprised; the function returned takes the marks off again. */
export async function markSurprised(
  _combat: any,
  tokens: any[],
  cause: Cause,
): Promise<(() => Promise<void>) | void> {
  const detects = game.modules.get("noodlr")?.api?.perception?.detects;
  if (!surpriseOn() || !detects) return;
  const caught = caughtOut(tokens, cause, (a, b) => Boolean(detects(a, b)));
  log(
    `surprise (${cause.kind}): ${caught.length ? caught.map((t) => t.name).join(", ") : "nobody"}`,
  );
  if (!caught.length) return;
  const marked: any[] = [];
  for (const t of caught) {
    if (t.actor.statuses?.has?.(STATUS)) continue;
    try {
      await t.actor.toggleStatusEffect(STATUS, { active: true });
      marked.push(t.actor);
    } catch (err) {
      warn(`surprise: could not mark ${t.name}:`, err);
    }
  }
  const foes = tokens.filter((t) => Number(t.disposition) === -1 && !t.actor?.hasPlayerOwner);
  void tell(caught, foes.length).catch((err) => warn("surprise: could not say so:", err));
  return async () => {
    for (const a of marked)
      await a
        .toggleStatusEffect(STATUS, { active: false })
        .catch((err: unknown) => warn(`surprise: could not clear ${a.name}:`, err));
  };
}
