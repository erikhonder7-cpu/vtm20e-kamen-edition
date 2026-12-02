// module/apps/session-panel.mjs
// Ширма Рассказчика (бывшая «Панель сессии», id: r-session-panel):
//   · вкладка «Стол»: персонажи по сценам, раны, запасы всех 7 линеек (включая Тёмные века: Мгла/Плетение DA: Fae,
//     Благочестие Инквизитора, Мука Привязанных, Дорога вампиров), состояния, быстрый урон, скрытый бросок за игрока,
//     пакетный запрос броска всем в чат («Запросить бросок») и строка заголовка главы на экране паузы;
//   · вкладка «Шпаргалка»: справочные таблицы V20 и Тёмных веков (Дороги и Аура, Инквизитор, DA: Fae, Привязанные,
//     Маги/Оборотни/Призраки 1242, средневековый бой, сложности, ранения, Безумие/Ротшрек, огонь/солнце).

import { VTM20, SYSTEM_ID, SYSTEM_PATH } from "../config.mjs";
import { torporOf } from "./torpor.mjs";
import { RollDialog } from "../dice/dialog.mjs";
import { openDamageDialog } from "./damage.mjs";
import { isInquisitor } from "./inquisitor.mjs";
import { isDaf } from "./dark-fae.mjs";
import { gmPromptPresets, gmScreenTables } from "../data/gm-screen.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const t = (k, d) => d ? game.i18n.format(`VTM20.${k}`, d) : game.i18n.localize(`VTM20.${k}`);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const ID = "r-session-panel";
const PEOPLE = ["vampire", "ghoul", "mortal", "demon", "hunter", "werewolf", "mage", "wraith", "changeling"];
const ROLLS = [
  { key: "notice", icon: "fa-eye", t1: "attributes.perception", t2: "abilities.alertness" },
  { key: "dodge", icon: "fa-person-running", t1: "attributes.dexterity", t2: "abilities.athletics" },
  { key: "resist", icon: "fa-brain", t1: "willpower.permanent", t2: "" }
];
const STATES = ["r-torpor", "r-staked", "r-frenzy", "r-rotschreck", "r-harano", "r-rapture", "r-lifelike", "r-obfuscate", "r-hungry", "r-blood-bond", "r-possessed", "r-warded", "r-bedlam", "r-delirium", "r-stunned", "r-held", "r-prone"];

export function openSessionPanel(tab = null) {
  if (!game.user.isGM) { ui.notifications.warn(t("Notify.GMOnly")); return null; }
  const open = foundry.applications.instances.get(ID);
  if (open) {
    if (tab) open.tab = tab;
    open.render({ force: true }); open.bringToFront?.(); return open;
  }
  const app = new SessionPanel();
  if (tab) app.tab = tab;
  app.render({ force: true });
  return app;
}
export const openGmScreen = () => openSessionPanel();

export function registerSessionPanel() {
  const redraw = foundry.utils.debounce(() => foundry.applications.instances.get(ID)?.render(), 250);
  for (const h of ["updateActor", "createToken", "deleteToken", "updateToken", "createActiveEffect", "deleteActiveEffect", "canvasReady", "updateScene"])
    Hooks.on(h, () => { if (foundry.applications.instances.get(ID)) redraw(); });
}

function pool(key, value, max, icon, { warnHigh = false } = {}) {
  if (max == null || max <= 0) return null;
  const v = Math.max(0, value ?? 0);
  const low = warnHigh ? v >= Math.max(8, max - 2) : v <= Math.max(1, Math.floor(max / 4));
  return { key, label: t(`Session.Pool.${key}`), icon, value: v, max, low, pct: Math.round(Math.min(1, v / max) * 100) };
}

function placesOf(a) {
  return game.scenes.contents.flatMap(s => s.tokens.filter(tk => tk.actorId === a.id).map(tk => ({ scene: s, token: tk })));
}

function row(a) {
  const s = a.system, places = placesOf(a), torpor = torporOf(a);
  const inq = isInquisitor(a), daf = isDaf(a);
  const hurt = (s.health?.bashing ?? 0) + (s.health?.lethal ?? 0) + (s.health?.aggravated ?? 0), levels = 7 + (s.formFx?.health ?? 0);
  const pools = [
    a.system.hasBlood ? pool("blood", s.blood?.value, s.blood?.max, "fa-droplet") : null,
    pool("will", s.willpower?.temporary, s.willpower?.permanent, "fa-shield-heart"),
    a.type === "werewolf" ? pool("rage", s.werewolf?.rage?.value, s.werewolf?.rage?.permanent, "fa-fire") : null,
    a.type === "werewolf" ? pool("gnosis", s.werewolf?.gnosis?.value, s.werewolf?.gnosis?.permanent, "fa-moon") : null,
    inq ? pool("piety", s.inquisitor?.piety, 10, "fa-cross") : null,
    a.type === "hunter" ? pool("conviction", s.hunter?.conviction, 10, "fa-sun") : null,
    a.type === "demon" ? pool("faith", s.faith?.temporary, s.faith?.permanent, "fa-hand-sparkles") : null,
    a.type === "demon" && (s.earthbound || VTM20.isDarkAges()) ? pool("torment", s.torment?.permanent, 10, "fa-fire-flame-curved", { warnHigh: true }) : null,
    a.type === "mage" ? pool("quint", s.mage?.quintessence, 20, "fa-sun") : null,
    a.type === "wraith" ? pool("pathos", s.wraith?.pathos?.value, 10, "fa-droplet") : null,
    a.type === "wraith" ? pool("corpus", s.wraith?.corpus, 10, "fa-ghost") : null,
    daf ? pool("mists", s.changeling?.daf?.mists, 10, "fa-cloud-moon") : null,
    daf ? pool("weaving", s.changeling?.daf?.weaving, s.changeling?.daf?.mists || 10, "fa-wand-sparkles") : null,
    a.type === "changeling" && !daf ? pool("glamour", s.changeling?.glamour?.temporary, s.changeling?.glamour?.permanent, "fa-wand-sparkles") : null
  ].filter(Boolean);
  const rolls = ROLLS.map(r => ({ ...r, label: t(`Session.Roll.${r.key}`), n: (a.traitValue?.(r.t1) ?? 0) + (r.t2 ? a.traitValue?.(r.t2) ?? 0 : 0) }));
  const info = [{ icon: "fa-bolt", label: t("Session.Roll.init"), n: Number(s.initiative) || 0 },
    { icon: "fa-shield-halved", label: t("Session.Roll.soak"), n: a.soakPool?.("lethal") ?? s.attributes?.stamina?.total ?? 0 }];
  const states = STATES.filter(id => a.statuses?.has(id) || (id === "r-torpor" && torpor))
    .map(id => ({ id, label: game.i18n.localize(CONFIG.statusEffects.find(e => e.id === id)?.name ?? id), img: CONFIG.statusEffects.find(e => e.id === id)?.img }));
  const owner = game.users.find(u => !u.isGM && a.testUserPermission(u, "OWNER"));
  const typeLabel = inq ? t("Inquisitor.Type") : daf ? t("Changeling.Daf.Type")
    : a.type === "demon" && s.earthbound ? t("Demon.EarthboundType") : game.i18n.localize(`TYPES.Actor.${a.type}`);
  return {
    id: a.id, name: a.name, img: a.img, type: typeLabel, player: owner?.name ?? "", color: owner?.color?.css ?? "",
    places: places.map(p => ({ scene: p.scene.id, token: p.token.id, name: p.scene.navName || p.scene.name, active: p.scene.active, viewed: p.scene.isView })),
    hurt, levels, hurtPct: Math.round(Math.min(1, hurt / levels) * 100), hurtLow: hurt >= levels - 2, pools, states, rolls, info,
    alert: pools.some(p => p.low) || hurt >= levels - 2 || states.length > 0
  };
}

/** Обработчик нажатия кнопки «Бросить» на карточке запроса броска от Рассказчика в чате. */
export async function rollFromGmPrompt(message) {
  const p = message.getFlag(SYSTEM_ID, "checkPrompt");
  if (!p) return null;
  const actor = canvas?.tokens?.controlled?.[0]?.actor ?? game.user.character
    ?? game.actors.find(a => !game.user.isGM && a.isOwner && PEOPLE.includes(a.type))
    ?? game.actors.find(a => a.isOwner && PEOPLE.includes(a.type));
  if (!actor) return ui.notifications.warn(t("Session.PromptNoActor"));
  return RollDialog.prompt(actor, {
    title: p.label || t("Session.PromptHead"),
    trait1: p.t1 || "", trait2: p.t2 || "",
    difficulty: Number(p.diff) || 6
  });
}

class SessionPanel extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: ID,
    classes: ["vtm20", "r-dialog", "r-session-app"],
    window: { title: "VTM20.Session.Title", icon: "fa-solid fa-scroll", resizable: true },
    position: { width: 960, height: 640 },
    actions: {
      spTab: SessionPanel.#onTab, sheet: SessionPanel.#onSheet, token: SessionPanel.#onToken,
      filter: SessionPanel.#onFilter, roll: SessionPanel.#onRoll, blindRoll: SessionPanel.#onBlindRoll,
      damage: SessionPanel.#onDamage, toggleState: SessionPanel.#onToggleState,
      promptPreset: SessionPanel.#onPromptPreset, sendPrompt: SessionPanel.#onSendPrompt,
      editChapter: SessionPanel.#onEditChapter, openLineage: SessionPanel.#onOpenLineage
    }
  };
  static PARTS = { body: { template: `${SYSTEM_PATH}/templates/apps/session-panel.hbs`, scrollable: [".r-sp-scroll"] } };

  tab = "table";
  filter = "players";
  promptDiff = 6;
  promptT1 = "attributes.perception";
  promptT2 = "abilities.alertness";
  refQuery = "";

  async _prepareContext() {
    const darkAges = VTM20.isDarkAges();
    const onScene = new Set(game.scenes.contents.flatMap(s => s.tokens.map(tk => tk.actorId)));
    const list = game.actors.filter(a => PEOPLE.includes(a.type) && (this.filter === "scene" ? onScene.has(a.id) : a.hasPlayerOwner));
    let rows = list.map(row);
    if (this.filter === "alert") rows = rows.filter(r => r.alert);
    rows.sort((x, y) => (y.alert - x.alert) || x.name.localeCompare(y.name, "ru"));
    const groups = new Map();
    for (const r of rows) {
      const key = r.places[0]?.scene ?? "";
      if (!groups.has(key)) {
        const sc = game.scenes.get(key);
        groups.set(key, { key, name: sc ? sc.navName || sc.name : t("Session.NoScene"), active: !!sc?.active, rows: [] });
      }
      groups.get(key).rows.push(r);
    }
    const scenes = [...groups.values()].sort((x, y) => (y.active - x.active) || (!x.key - !y.key) || x.name.localeCompare(y.name, "ru"));
    const era = game.settings.get(SYSTEM_ID, "era");
    const abil = VTM20.abilitiesForEra(era, "vampire");
    const t1Opts = [
      ...Object.keys(VTM20.attributes).map(k => ({ value: `attributes.${k}`, label: game.i18n.localize(VTM20.attributes[k].label), selected: this.promptT1 === `attributes.${k}` })),
      { value: "willpower.permanent", label: t("Willpower"), selected: this.promptT1 === "willpower.permanent" },
      { value: "virtues.selfControl", label: game.i18n.localize("VTM20.Virtue.selfControl"), selected: this.promptT1 === "virtues.selfControl" },
      { value: "virtues.courage", label: game.i18n.localize("VTM20.Virtue.courage"), selected: this.promptT1 === "virtues.courage" }
    ];
    const t2Opts = [
      { value: "", label: "—", selected: !this.promptT2 },
      ...Object.values(abil).flat().map(k => ({ value: `abilities.${k}`, label: game.i18n.localize(VTM20.abilities[k].label), selected: this.promptT2 === `abilities.${k}` }))
    ];
    const q = this.refQuery.trim().toLowerCase();
    const tables = gmScreenTables(darkAges).filter(tb => !q || tb.title.toLowerCase().includes(q)
      || tb.rows.some(r => r.some(c => c.toLowerCase().includes(q))));
    let pauseChapter = "";
    try { pauseChapter = game.settings.get(SYSTEM_ID, "pauseChapter") ?? ""; } catch {}
    return {
      darkAges, tab: this.tab, isTable: this.tab === "table", isRef: this.tab === "ref",
      tabs: [
        { key: "table", icon: "fa-users", label: t("Session.TabTable"), active: this.tab === "table" },
        { key: "ref", icon: "fa-book-open", label: t("Session.TabRef"), active: this.tab === "ref" }
      ],
      scenes, total: rows.length, alerts: rows.filter(r => r.alert).length,
      filters: ["players", "scene", "alert"].map(k => ({ key: k, label: t(`Session.Filter.${k}`), active: this.filter === k })),
      presets: gmPromptPresets(), t1Opts, t2Opts, promptDiff: this.promptDiff,
      tables, refQuery: this.refQuery, pauseChapter
    };
  }

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    this.element.addEventListener("change", ev => {
      const el = ev.target;
      if (el.name === "promptT1") this.promptT1 = el.value;
      else if (el.name === "promptT2") this.promptT2 = el.value;
      else if (el.name === "promptDiff") this.promptDiff = Math.clamp(Number(el.value) || 6, 2, 10);
    });
    this.element.addEventListener("input", ev => {
      if (ev.target.name === "refQuery") {
        this.refQuery = ev.target.value;
        this.render();
      }
    });
  }

  static #onTab(event, target) { this.tab = target.dataset.tab; this.render(); }
  static #onSheet(event, target) { game.actors.get(target.dataset.id)?.sheet.render(true); }
  static #onDamage(event, target) {
    const a = game.actors.get(target.dataset.id);
    if (a) openDamageDialog(a);
  }
  static #onRoll(event, target) {
    const a = game.actors.get(target.dataset.id), r = ROLLS.find(x => x.key === target.dataset.roll);
    if (!a || !r) return null;
    return RollDialog.prompt(a, { title: `${t(`Session.Roll.${r.key}`)}: ${a.name}`, trait1: r.t1, ...(r.t2 ? { trait2: r.t2 } : {}), difficulty: 6 });
  }
  static #onBlindRoll(event, target) {
    const a = game.actors.get(target.dataset.id);
    if (!a) return null;
    return RollDialog.prompt(a, {
      title: `${t("Session.BlindRoll")}: ${a.name}`,
      trait1: "attributes.perception", trait2: "abilities.alertness",
      difficulty: 6, messageMode: "blindroll"
    });
  }
  static async #onToggleState(event, target) {
    const a = game.actors.get(target.dataset.id);
    if (!a) return;
    const opts = STATES.map(id => {
      const def = CONFIG.statusEffects.find(e => e.id === id);
      const on = !!a.statuses?.has(id);
      return `<label class="r-check"><input type="checkbox" name="${id}" ${on ? "checked" : ""}> ${esc(game.i18n.localize(def?.name ?? id))}</label>`;
    }).join("");
    const res = await foundry.applications.api.DialogV2.prompt({
      window: { title: `${t("Session.StatesTitle")}: ${a.name}`, icon: "fa-solid fa-bolt" },
      classes: ["vtm20", "r-dialog"],
      content: `<div class="r-sp-state-grid">${opts}</div>`,
      ok: {
        label: t("Session.Apply"),
        callback: (ev, btn, dlg) => new foundry.applications.ux.FormDataExtended(dlg.element.querySelector("form")).object
      }
    }).catch(() => null);
    if (!res) return;
    for (const id of STATES) {
      const want = !!res[id], has = !!a.statuses?.has(id);
      if (want !== has) await a.toggleStatusEffect?.(id, { active: want });
    }
    this.render();
  }
  static async #onPromptPreset(event, target) {
    const p = gmPromptPresets().find(x => x.key === target.dataset.preset);
    if (!p) return;
    this.promptT1 = p.t1; this.promptT2 = p.t2; this.promptDiff = p.diff;
    await SessionPanel.#postPrompt(p.label, p.t1, p.t2, p.diff);
    this.render();
  }
  static async #onSendPrompt() {
    const l1 = this.promptT1.startsWith("attributes.") ? game.i18n.localize(VTM20.attributes[this.promptT1.split(".")[1]]?.label ?? "")
      : this.promptT1 === "willpower.permanent" ? t("Willpower")
      : game.i18n.localize(`VTM20.Virtue.${this.promptT1.split(".")[1]}`);
    const l2 = this.promptT2 ? game.i18n.localize(VTM20.abilities[this.promptT2.split(".")[1]]?.label ?? "") : "";
    const label = l2 ? `${l1} + ${l2}` : l1;
    await SessionPanel.#postPrompt(label, this.promptT1, this.promptT2, this.promptDiff);
  }
  static async #postPrompt(label, t1, t2, diff) {
    const content = `<div class="r-roll-card r-prompt-card">
      <header class="r-card-head">
        <div class="r-card-titles">
          <span class="r-card-title"><i class="fa-solid fa-dice-d10"></i> ${esc(t("Session.PromptHead"))}</span>
          <span class="r-card-sub">${esc(label)} · ${esc(t("Roll.Vs"))} <b>${Number(diff) || 6}</b></span>
        </div>
      </header>
      <div class="r-card-buttons">
        <button type="button" data-r-action="gmPromptRoll"><i class="fa-solid fa-dice-d10"></i> ${esc(t("Session.PromptBtn"))}</button>
      </div>
    </div>`;
    await ChatMessage.create({
      speaker: { alias: t("Session.Title") }, content,
      flags: { [SYSTEM_ID]: { checkPrompt: { label, t1, t2, diff: Number(diff) || 6 } } }
    });
  }
  static async #onEditChapter() {
    const curCh = game.settings.get(SYSTEM_ID, "pauseChapter") ?? "";
    const curQ = game.settings.get(SYSTEM_ID, "pauseQuote") ?? "";
    const res = await foundry.applications.api.DialogV2.prompt({
      window: { title: t("Pause.ChapterEditTitle"), icon: "fa-solid fa-moon" },
      classes: ["vtm20", "r-dialog"],
      content: `<div class="r-roll-form">
        <label class="r-field"><span>${esc(t("Pause.ChapterLabel"))}</span><input type="text" name="chapter" value="${esc(curCh)}" placeholder="${esc(t("Pause.ChapterPlaceholder"))}"></label>
        <label class="r-field"><span>${esc(t("Pause.QuoteLabel"))}</span><input type="text" name="quote" value="${esc(curQ)}" placeholder="${esc(t("Pause.QuotePlaceholder"))}"></label>
      </div>`,
      ok: {
        label: t("Session.Save"),
        callback: (ev, btn, dlg) => new foundry.applications.ux.FormDataExtended(dlg.element.querySelector("form")).object
      }
    }).catch(() => null);
    if (!res) return;
    await game.settings.set(SYSTEM_ID, "pauseChapter", String(res.chapter ?? "").trim());
    await game.settings.set(SYSTEM_ID, "pauseQuote", String(res.quote ?? "").trim());
    this.render();
  }
  static #onOpenLineage() {
    import("./lineage-tree.mjs").then(m => m.openLineageTree());
  }
  static #onFilter(event, target) { this.filter = target.dataset.filter; this.render(); }
  static async #onToken(event, target) {
    const sc = game.scenes.get(target.dataset.scene), tk = sc?.tokens.get(target.dataset.token);
    if (!sc || !tk) return;
    if (!sc.isView) await sc.view();
    for (let i = 0; i < 30 && canvas.scene?.id !== sc.id; i++) await new Promise(r => setTimeout(r, 100));
    const obj = tk.object;
    if (obj) { obj.control({ releaseOthers: true }); canvas.animatePan({ x: obj.center.x, y: obj.center.y, duration: 400 }); }
  }
}
