// NPC reaction prompts while nobody else can answer them (user, 2026-12-19). With no human GM online
// Midi QoL shows an NPC's reaction prompt (Shield, Parry, Redirect Attack…) on the hosted bot, which
// owns the NPCs; until now it ran down its countdown and the reaction never happened. On the bot, in
// charge, for creatures no player owns: the NPC model chooses one option or none within the prompt's
// own countdown, and the choice goes through the dialog's own buttons (submit / close). With a human
// GM online, they answer as before.

import { MODULE_ID, log } from "./constants";
import { npcModel } from "./settings";

const SAFETY_MS = 1500;

/** The option the model named (case-insensitive), or null for none / anything unrecognised. */
export function pickReaction(reply: string, options: string[]): string | null {
  let said: string;
  try {
    const s = String(reply);
    said = String(JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1))?.choice ?? "");
  } catch {
    said = String(reply ?? "").split("\n")[0];
  }
  const want = said.trim().toLowerCase();
  if (!want || want === "none") return null;
  return options.find((o) => o.toLowerCase() === want) ?? null;
}

function hpState(actor: any): string {
  const hp = actor?.system?.attributes?.hp;
  const v = Number(hp?.value);
  const m = Number(hp?.max);
  if (!Number.isFinite(v) || !m) return "";
  const f = v / m;
  return f <= 0.25 ? "badly hurt" : f <= 0.5 ? "bloodied" : f < 1 ? "lightly hurt" : "unhurt";
}

async function answer(app: any): Promise<void> {
  const started = Date.now();
  const actor = app.data?.actor;
  const entries = Object.entries<any>(app.data?.buttons ?? {}).filter(([, b]) => !b?.decline);
  if (!actor || !entries.length) return;
  const options = entries.map(([, b]) => String(b?.name ?? b?.value ?? "?"));
  const budget = Math.max(1500, (Number(app.data?.timeout) || 6) * 1000 - SAFETY_MS);
  const trigger = String(app.data?.content ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);
  const api = game.modules.get("noodlr")?.api;
  let choice: string | null = null;
  let why: string;
  try {
    const reply: string = await api.llm.complete({
      model: npcModel(),
      messages: [
        {
          role: "system",
          content:
            'You decide whether a creature in a D&D 5e (2024) fight uses a reaction now. A reaction is spent until its next turn, so use one only when it helps now. Reply with JSON only: {"choice": "<one option exactly as listed, or none>", "why": "<under 12 words>"}.',
        },
        {
          role: "user",
          content: `${actor.name}, a ${actor.system?.details?.type?.value ?? "creature"}${hpState(actor) ? `, ${hpState(actor)}` : ""}.\n${trigger ? `What just happened: ${trigger}\n` : ""}Options:\n${options.map((o) => `- ${o}`).join("\n")}\n- none`,
        },
      ],
      maxTokens: 300,
      temperature: 0.4,
      reasoning: { effort: "low" },
      signal: AbortSignal.timeout(budget),
    });
    choice = pickReaction(reply, options);
    try {
      why = String(
        JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1))?.why ?? "",
      );
    } catch {
      why = "";
    }
  } catch (err) {
    why = `no decision (${(err as Error).message}); declined`;
  }
  if (!app.rendered) {
    log(`${actor.name}: reaction prompt closed before a decision (${Date.now() - started} ms)`);
    return;
  }
  const picked = entries.find(([, b]) => String(b?.name ?? b?.value) === choice);
  log(
    `${actor.name} reaction: ${picked ? choice : "none"} of [${options.join(" / ")}]${why ? ` — ${why}` : ""} (${Date.now() - started} ms)`,
  );
  if (picked) await app.submit(picked[1]);
  else await app.close();
}

export function watchNpcReactions(): void {
  Hooks.on("renderApplicationV2", (app: any) => {
    const api = game.modules.get("noodlr")?.api;
    if (!api?.host?.inCharge?.()) return;
    if (app?.constructor?.name !== "ReactionDialog") return onBotDialog(app);
    if (app[MODULE_ID] || !api?.llm?.complete) return;
    const actor = app.data?.actor;
    if (!actor || actor.hasPlayerOwner) return;
    app[MODULE_ID] = true;
    void answer(app).catch((err) =>
      log(`${actor.name}: reaction prompt not answered (${err?.message ?? err})`),
    );
  });
  Hooks.on("closeApplicationV2", (app: any) => {
    const at = opened.get(app);
    if (at === undefined) return;
    opened.delete(app);
    const ms = Date.now() - at;
    if (ms > 2000)
      log(`unattended: ${app?.constructor?.name} "${app?.title}" closed after ${ms} ms`);
  });
}

const opened = new Map<any, number>();

function buttonsOf(app: any): HTMLButtonElement[] {
  const el: HTMLElement | null = app?.element ?? null;
  return [...(el?.querySelectorAll?.("button") ?? [])].filter(
    (b: any) => !b.closest(".window-header"),
  ) as HTMLButtonElement[];
}

function label(b: HTMLButtonElement): string {
  return (b.textContent ?? "").replace(/\s+/g, " ").trim() || b.dataset.action || b.name || "?";
}

const isRemoveSelected = (b: HTMLButtonElement): boolean => b.dataset.action === "removeSelected";

/**
 * Any other dialog on the bot while it runs the table: nobody sees it. A roll configuration dialog
 * gets its default button, as a GM would press it; anything else is logged (class, title, buttons,
 * how long it stayed open) so what the unattended table waits on shows in the journal.
 */
function onBotDialog(app: any): void {
  const RollDialog = (globalThis as any).dnd5e?.applications?.dice?.RollConfigurationDialog;
  const name = String(app?.constructor?.name ?? "");
  const isRoll = Boolean(RollDialog && app instanceof RollDialog);
  const dialogLike =
    isRoll ||
    app instanceof foundry.applications.api.DialogV2 ||
    /Dialog|Prompt/.test(name) ||
    app?.options?.classes?.includes?.("dialog");
  if (!dialogLike || opened.has(app)) return;
  opened.set(app, Date.now());
  const title = String(app.title ?? name);
  setTimeout(() => {
    if (!app.rendered) return;
    const list = buttonsOf(app);
    if (isRoll) {
      const pick =
        list.find(
          (b) => b.autofocus || b.hasAttribute("autofocus") || b.classList.contains("default"),
        ) ??
        list.find((b) => /normal/i.test(label(b))) ??
        list.at(-1);
      log(`unattended: ${name} "${title}" → ${pick ? label(pick) : "no button"}`);
      pick?.click();
      return;
    }
    // DDB Importer offers to clear away the areas of spells that have ended, all ticked: its default.
    const tidy = name === "RegionExpiryDialog" && list.find(isRemoveSelected);
    if (tidy) {
      log(`unattended: ${name} "${title}" → ${label(tidy)}`);
      tidy.click();
      return;
    }
    // "Goblin Hexer | Opportunity Attack" [Pause / Yes / No]: an automation asks its owner.
    if (list.some((b) => /^yes$/i.test(label(b))) && list.some((b) => /^no$/i.test(label(b)))) {
      void chooseOnBot(app, name, title, list);
      return;
    }
    if (/ChoiceDialog$/.test(name) && list.length) {
      void chooseOnBot(app, name, title, list);
      return;
    }
    // "Knight - AC 18" [? / Parry (+2) / Cancel]: a creature may spend something to change a roll.
    if (name === "RollModifyDialog" && app.data?.actor && !app.data.actor.hasPlayerOwner) {
      void chooseOnBot(app, name, title, list, {
        who: String(app.data.actor.name),
        cancel: list.find((b) => /^cancel$/i.test(label(b))),
      });
      return;
    }
    log(`unattended: a dialog nobody answers: ${name} "${title}" [${list.map(label).join(" / ")}]`);
  }, 800);
}

/** Tick the first choice of every radio group left empty: such a form ignores its buttons otherwise. */
function fillRequired(app: any): void {
  const radios = [
    ...(app?.element?.querySelectorAll?.('input[type="radio"]') ?? []),
  ] as HTMLInputElement[];
  for (const name of new Set(radios.map((r) => r.name))) {
    const group = radios.filter((r) => r.name === name);
    if (!group.some((r) => r.checked)) group[0].click();
  }
}

/**
 * A choice Midi asks of the GM in the middle of an NPC's action (which effect of a spell with two,
 * e.g. Blindness/Deafness): the NPC whose turn it is picks with the NPC model, else the first option.
 * With `offer`, a creature is offered something it may decline (Parry): none, or no answer, cancels.
 */
async function chooseOnBot(
  app: any,
  name: string,
  title: string,
  list: HTMLButtonElement[],
  offer?: { who: string; cancel?: HTMLButtonElement },
): Promise<void> {
  const options = list.map(label).filter((l) => !/^(cancel|close|pause|\?)$/i.test(l));
  // A yes/no prompt names whose it is ("Goblin Hexer | Opportunity Attack"), often not whose turn it is.
  const [owner, about] = title.includes(" | ") ? title.split(" | ") : [null, title];
  const who = offer?.who ?? owner ?? game.combat?.combatant?.actor?.name ?? "the creature";
  // A neutral creature is not in the fight: it does not lash out at whoever passes (the Giant Badger
  // went for the party, 2026-12-23).
  const mine = game.combat?.combatants?.find?.((c: any) => owner && c.name === owner)?.token;
  if (mine && Number(mine.disposition) === 0) {
    const no = list.find((b) => /^no$/i.test(label(b)));
    log(`unattended: ${name} "${title}" → No (it keeps out of the fight)`);
    no?.click();
    return;
  }
  fillRequired(app);
  let pick: string | null;
  try {
    const reply: string = await game.modules.get("noodlr")?.api?.llm?.complete?.({
      model: npcModel(),
      messages: [
        {
          role: "system",
          content:
            'You decide for a creature in a D&D 5e (2024) fight. Pick the option that serves it best now. Reply with JSON only: {"choice": "<one option exactly as listed>"}.',
        },
        {
          role: "user",
          content: offer
            ? `${who} may change a roll (${about}), at the cost of the ability named. Options:\n${options.map((o) => `- ${o}`).join("\n")}\n- none`
            : `${owner ? `${who} may use ${about}` : `${who} is using ${about}`}. Options:\n${options.map((o) => `- ${o}`).join("\n")}`,
        },
      ],
      maxTokens: 200,
      temperature: 0.4,
      reasoning: { effort: "low" },
      // Midi closes the offer by itself after about 7 s, and this starts 0.8 s in.
      signal: AbortSignal.timeout(offer ? 4500 : 6000),
    });
    pick = pickReaction(reply, options);
  } catch {
    pick = null;
  }
  if (offer && !pick) {
    if (!app.rendered) return;
    log(`unattended: ${name} "${title}" → none of [${options.join(" / ")}]`);
    offer.cancel?.click();
    return;
  }
  const chosen = pick ?? options[0];
  const btn = list.find((b) => label(b) === chosen);
  if (!app.rendered || !btn) return;
  log(`unattended: ${name} "${title}" → ${chosen}${pick ? " (NPC model)" : " (first option)"}`);
  btn.click();
}
