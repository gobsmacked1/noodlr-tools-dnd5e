// The archetypes, where a Gamemaster can see and set them (user, 2026-12-23: nobody could tell they were
// applied). Three places, none of them shown to players:
//   — as a fight starts, a whisper to the Gamemasters lists each creature's role and what it will try;
//     latecomers are added as they join;
//   — on request (a setting, off by default), a whisper each turn: what the creature does, and why;
//   — on a creature's token HUD, its role, with a choice to overrule the one read from the sheet.

import { MODULE_ID, SETTINGS, warn } from "./constants";
import { leaderOf } from "./leader";
import type { Choice } from "./menu";
import { ROLE_SUMMARY, type Role } from "./roles";
import { roleOf, type Snapshot } from "./snapshot";
import { tierFor, tierInfo } from "./tiers";

const esc = (s: string): string => foundry.utils.escapeHTML(s);
const on = (key: string): boolean => Boolean(game.settings.get(MODULE_ID, key));
const gms = (): string[] =>
  (game.users ?? []).filter((u: any) => u.isGM).map((u: any) => String(u.id));

async function whisper(content: string): Promise<void> {
  try {
    await ChatMessage.create({
      content,
      whisper: gms(),
      speaker: { alias: game.i18n.localize("NOODLR_TOOLS.Roles.Speaker") },
      // noodlr's own readers of the table's chat leave this alone.
      flags: { noodlr: { combatEntry: true }, [MODULE_ID]: { roles: true } },
    });
  } catch (err) {
    warn("roles: could not tell the Gamemasters:", err);
  }
}

/** A new leader in mid-fight, for the Gamemasters. */
export function tellNews(text: string): void {
  if (on(SETTINGS.npcRoles)) void whisper(`<p><strong>${esc(text)}</strong></p>`);
}

function lineFor(token: any, leads: boolean): string {
  const { role, support, set } = roleOf(token);
  const tier = tierInfo(tierFor(Number(token.actor?.system?.abilities?.int?.value)));
  const side =
    Number(token.disposition) === -1 ? "" : Number(token.disposition) === 1 ? " (friendly)" : "";
  return `<li><strong>${esc(token.name)}</strong>${side}: <strong>${leads ? "Leader, " : ""}${role}${support ? " + Support" : ""}</strong>${set ? " (set by you)" : ""}, ${esc(ROLE_SUMMARY[role])}${support ? "; aids its allies" : ""}${leads ? "; orders the others about" : ""}. <em>${esc(tier.label)} mind</em></li>`;
}

const told = new Map<string, Set<string>>();
let waiting: ReturnType<typeof setTimeout> | null = null;

/** Tell the Gamemasters about everyone in the fight they have not been told about yet. */
async function tell(combat: any): Promise<void> {
  if (!on(SETTINGS.npcRoles) || !game.users?.activeGM?.isSelf || !combat?.started) return;
  const known = told.get(combat.id) ?? new Set<string>();
  const first = !told.has(combat.id);
  told.set(combat.id, known);
  // Neutral creatures keep out of the fight, so they have no part to play in it.
  const fresh = [...(combat.combatants ?? [])]
    .map((c: any) => c.token)
    .filter((t: any) => t?.actor && !t.actor.hasPlayerOwner && Number(t.disposition) !== 0)
    .filter((t: any) => !known.has(t.id));
  if (!fresh.length) return;
  for (const t of fresh) known.add(t.id);
  const head = game.i18n.localize(first ? "NOODLR_TOOLS.Roles.Start" : "NOODLR_TOOLS.Roles.Join");
  const lead = leaderOf(combat);
  const lines = fresh.map((t: any) => lineFor(t, lead?.token.id === t.id)).join("");
  await whisper(`<p><strong>${esc(head)}</strong></p><ul>${lines}</ul>`);
  if (lead?.news) tellNews(lead.news);
}

function tellSoon(combat: any): void {
  if (waiting) clearTimeout(waiting);
  waiting = setTimeout(() => {
    waiting = null;
    void tell(combat);
  }, 1500);
}

/** A creature's turn, for the Gamemasters: its role, what it does and why. */
export function noteTurn(token: any, snap: Snapshot, choice: Choice, words: string): void {
  if (!on(SETTINGS.npcNotes)) return;
  void whisper(
    `<p><strong>${esc(token.name)}</strong> (${esc(snap.npc.role)}): ${esc(words)}${choice.reason && choice.reason !== "fallback" ? `<br><em>${esc(choice.reason)}</em>` : ""}</p>`,
  );
}

const ROLES = Object.keys(ROLE_SUMMARY) as Role[];

/** The role on a creature's token HUD, for Gamemasters: read from the sheet, or the one they set. */
function hudRole(hud: any, html: any): void {
  if (!game.user?.isGM) return;
  const doc = hud?.document ?? hud?.object?.document;
  if (doc?.actor?.type !== "npc") return;
  const root: HTMLElement | null = html instanceof HTMLElement ? html : (html?.[0] ?? null);
  const col = root?.querySelector(".col.left") ?? root?.querySelector(".left");
  if (!col) return;
  const now = roleOf(doc);
  // Foundry's own pattern (movement actions, levels): a button that opens the list of the same name. A
  // bare dropdown stood here before, and the Gamemaster could not find it (user, 2026-12-31).
  const PALETTE = `${MODULE_ID}-role`;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "control-icon";
  button.dataset.action = "togglePalette";
  button.dataset.palette = PALETTE;
  const from = now.set ? "NOODLR_TOOLS.Roles.Set" : "NOODLR_TOOLS.Roles.Auto";
  const tip = `${game.i18n.localize("NOODLR_TOOLS.Roles.Hud")}: ${now.role}. ${game.i18n.localize(from)}.`;
  button.dataset.tooltip = tip;
  button.setAttribute("aria-label", tip);
  button.innerHTML = `<i class="fa-solid fa-chess-knight" inert></i>`;
  const list = document.createElement("div");
  list.className = "palette palette-list";
  list.dataset.palette = PALETTE;
  const add = (text: string, hint: string, chosen: boolean, pick: () => Promise<unknown>) => {
    const entry = document.createElement("a");
    entry.className = `palette-list-entry${chosen ? " active" : ""}`;
    if (hint) entry.dataset.tooltip = hint;
    const span = document.createElement("span");
    span.textContent = text;
    entry.appendChild(span);
    entry.addEventListener("click", () => {
      void Promise.resolve(pick())
        .then(() => (hud.document === doc ? hud.render() : undefined))
        .catch((err) => warn("roles: could not set the role:", err));
    });
    list.appendChild(entry);
  };
  const auto = game.i18n.localize("NOODLR_TOOLS.Roles.Auto");
  add(now.set ? auto : `${auto}: ${now.role}`, "", !now.set, () =>
    doc.unsetFlag(MODULE_ID, "role"),
  );
  for (const r of ROLES)
    add(r, ROLE_SUMMARY[r], now.set && now.role === r, () =>
      doc.setFlag(MODULE_ID, "role", { role: r }),
    );
  // Whether it leads its band: elected as a fight starts, unless one of these is picked (again: cleared).
  const lead = doc.getFlag(MODULE_ID, "lead");
  for (const v of ["yes", "no"]) {
    const key = v === "yes" ? "NOODLR_TOOLS.Roles.Leads" : "NOODLR_TOOLS.Roles.NeverLeads";
    add(game.i18n.localize(key), game.i18n.localize(`${key}Hint`), lead === v, () =>
      lead === v ? doc.unsetFlag(MODULE_ID, "lead") : doc.setFlag(MODULE_ID, "lead", v),
    );
  }
  col.append(button, list);
}

export function watchRoles(): void {
  Hooks.on("combatTurnChange", (combat: any) => {
    if (!told.has(combat?.id)) tellSoon(combat);
  });
  Hooks.on("createCombatant", (c: any) => {
    if (c?.parent?.started) tellSoon(c.parent);
  });
  Hooks.on("deleteCombat", (combat: any) => told.delete(combat?.id));
  Hooks.on("renderTokenHUD", (hud: any, html: any) => {
    try {
      hudRole(hud, html);
    } catch (err) {
      warn("roles: token HUD:", err);
    }
  });
}
