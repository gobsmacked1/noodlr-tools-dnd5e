// What each role does in a fight (pure). A role used to be one general sentence the model could ignore;
// here it becomes advice on this very turn, with names and distances, worked out from what the creature
// sees. The same reading says afterwards whether a turn was played in role, and picks the careful
// default. A role never makes an option legal or illegal: the rules do that (rules.ts, menu.ts).

import { reachable, type ActivitySnap, type Choice, type CreatureSnap, type NpcSnap } from "./menu";
import type { Role } from "./roles";

const standing = (c: CreatureSnap) => c.state !== "down";
const foes = (n: NpcSnap) => n.creatures.filter((c) => c.side === "enemy" && standing(c));
const friends = (n: NpcSnap) => n.creatures.filter((c) => c.side === "ally" && standing(c));
const nearest = (l: CreatureSnap[]) => [...l].sort((a, b) => a.distanceFt - b.distanceFt)[0];
const WORN: Record<string, number> = { "badly hurt": 2, hurt: 1, unhurt: 0 };
const weakest = (l: CreatureSnap[]) =>
  [...l].sort(
    (a, b) => (WORN[b.state] ?? 0) - (WORN[a.state] ?? 0) || a.distanceFt - b.distanceFt,
  )[0];

const harmful = (n: NpcSnap) =>
  n.activities.filter((a) => a.aims !== "ally" && (a.targeted || a.area));
const ranged = (a: ActivitySnap) => (a.rangeFt ?? 0) >= 30 && !a.melee;
/** Hinders: it imposes a condition, or makes them save and does no damage. */
export const hinders = (a: ActivitySnap) =>
  !a.weapon &&
  !/^unarmed/i.test(a.item ?? a.label) &&
  (Boolean(a.imposes?.length) || Boolean(a.saveOnly));

const list = (cs: CreatureSnap[]) => cs.map((c) => c.name).join(", ");

/** Advice for this turn, most important first. */
export function advise(role: Role, leader: boolean, n: NpcSnap): string[] {
  const out: string[] = [];
  const near = nearest(foes(n));
  if (!near) return ["Nobody to fight is in sight: go where the fighting is, or lie in wait."];
  const beside = foes(n).filter((c) => c.distanceFt <= 5);
  const reach = (c: CreatureSnap) =>
    harmful(n).some((a) => a.targeted && reachable(a, c, n.speedFt));
  const soft = weakest(foes(n).filter(reach)) ?? near;
  const slip = n.bonusMoves?.includes("disengage")
    ? "Disengage as your bonus action"
    : "they strike at you as you leave, unless you use your action to Disengage";
  const area = n.activities.filter((a) => a.area?.hits?.length);
  const many = area.find((a) => (a.area!.hits!.length ?? 0) >= 2);
  switch (role) {
    case "Artillery": {
      const shots = harmful(n).filter(ranged);
      if (beside.length && shots.length)
        out.push(
          `${list(beside)} stands right next to you, which spoils your aim (disadvantage): get away first (${slip}), then shoot.`,
        );
      else if (shots.length)
        out.push(`Stay where you are or further back, and shoot; nobody is next to you.`);
      if (near.distanceFt <= 30 && !beside.length)
        out.push(
          `${near.name} is only ${near.distanceFt} ft away: end your turn further from them.`,
        );
      break;
    }
    case "Brute":
      out.push(
        `Go straight for ${near.name} (${near.distanceFt} ft) and hit as often as you can; do not hang back or hide.`,
      );
      break;
    case "Soldier": {
      const ward = friends(n).find((c) => c.state === "badly hurt" || c.caster);
      out.push(
        beside.length
          ? `Hold your ground against ${list(beside)}: if they leave your reach, you strike at them.`
          : `Close with ${near.name} and stay on them.`,
      );
      if (ward) out.push(`${ward.name} needs shielding: fight whoever is nearest to them.`);
      break;
    }
    case "Skirmisher":
      out.push(
        `Strike ${soft.name} (${soft.state}), then get out of everyone's reach with the rest of your movement (${slip}). Do not end your turn next to a foe.`,
      );
      break;
    case "Lurker": {
      const hidden = n.conditions.some((c) => /hid/i.test(c));
      out.push(
        hidden
          ? `You are hidden: strike ${soft.name} now, with advantage; it gives you away.`
          : n.hideFt === null || n.hideFt === undefined || n.hideFt > n.speedFt
            ? `There is nowhere to hide from here: strike ${soft.name} and make for cover.`
            : `Strike ${soft.name}, then go behind cover${n.hideFt ? ` (${n.hideFt} ft away)` : ""} and hide${n.bonusMoves?.includes("hide") ? " as your bonus action" : " next turn"}.`,
      );
      break;
    }
    case "Controller": {
      const tricks = harmful(n).filter(hinders);
      const strong =
        foes(n).find((c) => c.caster) ?? foes(n).find((c) => c.state === "unhurt") ?? near;
      if (tricks.length)
        out.push(
          `Hinder rather than hurt: use ${tricks.map((a) => `${a.label} (${a.key})`).join(" or ")}, on ${strong.name} if you can; not on someone it already holds.`,
        );
      else out.push(`Your tricks are spent: fight from a distance if you can.`);
      break;
    }
  }
  if (many)
    out.push(`${many.label} (${many.key}) would catch ${many.area!.hits!.join(", ")} at once.`);
  if (leader) {
    const hurt = weakest(friends(n).filter((c) => WORN[c.state]));
    const aid = n.activities.filter((a) => a.aims === "ally");
    if (aid.length && hurt)
      out.push(
        `You lead: ${hurt.name} is ${hurt.state}; ${aid.map((a) => `${a.label} (${a.key})`).join(" or ")} would help them.`,
      );
    else if (friends(n).length)
      out.push(
        `You lead: stay within 10 ft of ${list(friends(n).slice(0, 3))} and pick the foe they should all go for.`,
      );
  }
  return out;
}

/** Whether this turn was played as the role would: null when there was nothing to go by. */
export function inRole(role: Role, n: NpcSnap, c: Choice): boolean | null {
  if (!foes(n).length || ["flee", "surrender", "mercy"].includes(c.action.use)) return null;
  const used = [c.action.use, ...(c.action.attacks ?? []).map((a) => a.use)]
    .map((k) => n.activities.find((a) => a.key === k))
    .filter((a): a is ActivitySnap => Boolean(a));
  const slips =
    c.bonus?.use === "disengage" || c.bonus?.use === "hide" || c.action.use === "disengage";
  const strikes = used.some((a) => a.aims !== "ally");
  switch (role) {
    case "Artillery":
      return used.some(ranged) || used.some((a) => a.area) || Boolean(c.move?.awayFrom) || slips;
    case "Brute":
      return strikes || c.action.use === "dash";
    case "Soldier":
      return strikes || c.action.use === "dodge" || c.action.use === "dash";
    case "Skirmisher":
      return strikes && (slips || c.move?.when === "after" || !used.some((a) => a.melee));
    case "Lurker":
      return (
        n.conditions.some((x) => /hid/i.test(x)) ||
        c.action.use === "hide" ||
        c.bonus?.use === "hide" ||
        slips
      );
    case "Controller":
      return used.some(hinders) || !n.activities.some((a) => a.aims !== "ally" && hinders(a));
  }
}
