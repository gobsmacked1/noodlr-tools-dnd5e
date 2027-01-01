// A fall with no Gamemaster to see to it (user, 2027-01-01). dnd5e marks a creature in the air that can no
// longer fly as "falling" and leaves the rest to a button: down to the ground, the damage rolled on a card,
// and the card's damage applied. In a fight the bot runs, it presses them, for creatures and characters
// alike. A creature that clings to a wall is not falling, whatever the system makes of it.

import { log, warn } from "./constants";
import { motionOf } from "./party/motion";

const FALLING = "falling";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What the system's card for this fall comes to, or 0: posted after `since`, for this token. */
export function fallDamage(messages: any[], since: number, tokenUuid: string): number {
  const card = [...messages]
    .reverse()
    .find(
      (m) =>
        Number(m.timestamp) >= since &&
        m.flags?.dnd5e?.context?.fall &&
        [...(m.system?.targets ?? [])].some((t: any) => (t.token ?? t.uuid) === tokenUuid),
    );
  return (card?.rolls ?? []).reduce((n: number, r: any) => n + (Number(r?.total) || 0), 0);
}

async function comeDown(token: any): Promise<void> {
  const actor = token.actor;
  // The blow that took it out of the air may still be at work.
  await sleep(1200);
  if (!actor?.statuses?.has?.(FALLING)) return;
  if (motionOf(token).clings) {
    await actor.toggleStatusEffect(FALLING, { active: false });
    return;
  }
  if (typeof token.plummet !== "function") return;
  const since = Date.now() - 500;
  const from = Number(token._source?.elevation) || 0;
  await token.plummet();
  await sleep(600);
  const ft = from - (Number(token._source?.elevation) || 0);
  if (ft <= 0) return;
  const hurt = fallDamage(game.messages?.contents ?? [], since, String(token.uuid));
  log(`${token.name}: falls ${ft} ft${hurt ? ` and takes ${hurt} bludgeoning damage` : ""}`);
  if (!hurt) return;
  const type = CONFIG.DND5E?.falling?.damageType ?? "bludgeoning";
  const before = Number(actor.system?.attributes?.hp?.value) || 0;
  await actor.applyDamage([{ value: hurt, type }]);
  // One who is hurt by a fall lands prone.
  if ((Number(actor.system?.attributes?.hp?.value) || 0) < before && !actor.statuses.has("prone"))
    await actor.toggleStatusEffect("prone", { active: true });
}

export function watchFalls(): void {
  Hooks.on("createActiveEffect", (effect: any) => {
    if (!effect?.statuses?.has?.(FALLING)) return;
    if (!game.modules.get("noodlr")?.api?.host?.inCharge?.()) return;
    const actor = effect.parent;
    const combat = game.combats?.find((c: any) =>
      c.started ? c.combatants.some((x: any) => x.actor?.uuid === actor?.uuid) : false,
    );
    const token = combat?.combatants.find((x: any) => x.actor?.uuid === actor?.uuid)?.token;
    if (token)
      void comeDown(token).catch((err) => warn(`${token.name}: the fall was not seen to:`, err));
  });
}
