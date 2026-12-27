// module/apps/creator.mjs
// Мастер создания персонажа V20 — по образцу мастера Становления из vtm5e-kamen-edition.
// Правила: V20_Основные_правила/01 (Сородич), 07 (гуль); смертный — числа гуля без Дисциплин
// (правило системы); падший — Demon: The Fallen, гл. 6 (шаг «Дом» вместо клана, Знания вместо Дисциплин,
// Вера вместо морали, Воля — две высшие Добродетели, Мука — по Дому).
//
// Шаги: концепция и возраст → клан и поколение → характеристики (7/5/3) → способности (13/9/5) →
// Дисциплины → факты биографии и Добродетели → достоинства и недостатки → свободные пункты →
// опыт (если персонаж старше птенца) → итог.
//
// Значение черты = база + распределение + свободные пункты + опыт. Всё пишется в персонажа
// разом в конце; до того лист показывает плашку «создайте по правилам».

import { SYSTEM_ID, SYSTEM_PATH, VTM20 } from "../config.mjs";
import { Codex } from "../data/codex.mjs";
import { attachCombos } from "../ui/combo.mjs";
import { ensureAllLineStyles } from "../ui/style-loader.mjs";
import { RULES, mix } from "./creator/rules.mjs";
import { MageCreator } from "./creator/mage.mjs";
import { GarouCreator } from "./creator/garou.mjs";
import { HunterCreator } from "./creator/hunter.mjs";
import { InquisitorCreator, INQUISITOR_CR_ACTIONS } from "./creator/inquisitor.mjs";
import { SorcererCreator } from "./creator/sorcerer.mjs";
import { WraithCreator, WRAITH_CR_ACTIONS } from "./creator/wraith.mjs";
import { ChangelingCreator, CHANGELING_CR_ACTIONS } from "./creator/changeling.mjs";
import { CalcCreator } from "./creator/calc.mjs";
import { ContextCreator } from "./creator/context.mjs";
import { ACTIONS, setExtraDisc } from "./creator/actions.mjs";
import { WriteCreator } from "./creator/write.mjs";


const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const t = (k, d) => d ? game.i18n.format(`VTM20.${k}`, d) : game.i18n.localize(`VTM20.${k}`);

export function openCreator(actor) {
  ensureAllLineStyles();
  const existing = [...foundry.applications.instances.values()].find(a => a instanceof VtMCreator && a.actor === actor);
  if (existing) return existing.render({ force: true });
  return new VtMCreator(actor).render({ force: true });
}

export class VtMCreator extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["vtm20", "r-dialog", "r-creator"],
    window: { title: "VTM20.Creator.Title", icon: "fa-solid fa-feather-pointed", resizable: true },
    position: { width: 1260, height: 880 },
    actions: { ...ACTIONS, ...WRAITH_CR_ACTIONS, ...CHANGELING_CR_ACTIONS, ...INQUISITOR_CR_ACTIONS, resetDraft: VtMCreator.#onResetDraft }
  };

  static PARTS = { body: { template: `${SYSTEM_PATH}/templates/apps/creator.hbs`, scrollable: [".r-cr-body"] } };

  constructor(actor) {
    super({ window: { title: t("Creator.TitleFor", { name: actor.name }) } });
    this.actor = actor;
    const s = actor.system;
    this.type = actor.type in RULES ? actor.type : "mortal";
    this.baseRules = RULES[this.type];
    this.step = 0;
    this.st = {
      name: actor.name, concept: s.details.concept, nature: s.details.nature, demeanor: s.details.demeanor,
      sire: s.details.sire, sect: s.details.sect || "", sectKey: Codex.sectKey(s.details.sect),
      clan: s.clan ?? "brujah", clanChoice: s.clanChoice ?? "", weaknessNote: s.weaknessNote ?? "",
      clanOrigin: s.clanOrigin ?? "", originDiscs: [...(s.originDisciplines ?? [])],
      domitor: s.domitor ?? "", path: actor.type === "vampire" && VTM20.isDarkAges() && Codex.path?.("dorogaChelovechnosti") ? "dorogaChelovechnosti" : "humanity",
      // вид гуля (V20, гл. 7): вассал, независимый, ревенант (семья), дампир (Accursed Heirs) — выбирается в мастере
      ghoulType: s.ghoulType || "vassal", family: s.family || "",
      // донор гуля (V20, гл. 7): клан домитора задаёт «клановые» Дисциплины вассала, поколение — предел уровня Дисциплины
      domitorClan: s.domitorClan || "", domitorGeneration: s.domitorGeneration || 13,
      // варианты дампира (Accursed Heirs): «сильный» — 7/4/3, 12/8/4 и ещё точка Дисциплины клана Предка; «без Кровных прав» — +1 третичной Способности
      dhStrong: false, dhNoRights: false, tier: "fledgling", xpTotal: 0, hunterExtra: 0,
      house: s.house || "devils", visage: s.visage ?? "", faction: VTM20.isDarkAges() ? "" : (s.faction ?? ""),
      earthbound: !!s.earthbound || (actor.type === "demon" && VTM20.isDarkAges()), reliquary: s.reliquary?.kind || "ideal",
      names: { celestial: s.names?.celestial ?? "", trueName: s.names?.trueName ?? "" },
      attrPrio: ["physical", "social", "mental"], abilPrio: ["talents", "skills", "knowledges"],
      attr: {}, abil: {}, disc: {}, bg: {},
      virt: { conscience: 0, selfControl: 0, courage: 0 },
      merits: [], flaws: [],
      extraDisc: "",                    // Дисциплина, ставшая клановой по достоинству «Дополнительная Дисциплина» (V20, Appendix)
      free: { attr: {}, abil: {}, disc: {}, bg: {}, virt: {}, morality: 0, will: 0, rage: 0, gnosis: 0, pathos: 0, trade: 0, pas: {}, fet: {}, rdisc: {}, yin: 0, weave: 0 },
      xp: { attr: {}, abil: {}, disc: {}, virt: {}, morality: 0, will: 0, rage: 0, gnosis: 0, yin: 0, weave: 0 },
      blood: null,
      // слуга: «Танец с Дьяволом» — хозяин (uuid демона), доля Веры хозяину (−1 — наибольшая), условия, дары словами и прибавками
      pact: { master: "", share: -1, terms: "", gifts: "", attr: {}, abil: {} },
      // охотник: кредо и Грани (ключи «путь|уровень»); инквизитор Тёмных веков: орден, Орисон, Дарование, Святое Искусство, Проклятие
      creed: s.hunter?.creed || "defense", edges: [...(s.hunter?.edges ?? [])],
      inq: {
        order: s.inquisitor?.order || "knightsOfAcre", primaryVirtue: s.inquisitor?.primaryVirtue || "faith",
        impulse: s.inquisitor?.impulse || "", orderBenefit: !!s.inquisitor?.orderBenefit,
        orison: s.inquisitor?.orisons?.[0] || "", endowment: s.inquisitor?.endowments?.[0] || "",
        curse: s.inquisitor?.curses?.[0] || "", redArt: s.inquisitor?.primaryArt || "boniSpiritus",
        redRitual: s.inquisitor?.rituals?.[0] || "", freeArts: {}
      },
      // дампир (Accursed Heirs): концепция, клан Предка, Кровные права (ключ → точки)
      dhConcept: s.dhampir?.concept ?? "", dhSwap: false, antecedent: s.dhampir?.antecedent ?? "", antecedentClan: s.dhampir?.antecedentClan ?? "",
      bloodrights: { ...(s.dhampir?.bloodrights ?? {}) },
      // особый смертный (W20 Kinfolk, W20 Umbra, Book of the Wyrm): Родня Гару, Ками, фомор — отметки на листе смертного
      mark: s.kinfolk?.on ? "kinfolk" : s.kami?.on ? "kami" : s.fomor?.on ? "fomor" : "",
      sorcAff: s.sorcerer?.affiliation || "", markTribe: s.kinfolk?.tribe || "", kamiKind: s.kami?.kind || "human", kamiGeas: s.kami?.geas || "",
      kamiPowers: (s.kami?.powers ?? []).map(x => x.key), fomorBreed: s.fomor?.breed || "", fomorPowers: [],
      // Гару (W20, гл. 3) и Фера (W20 Changing Breeds): порода, аугурия, племя или род с выбором внутри рода, Дары по ячейкам,
      // Дары сверх трёх (7 бонусных), уродство метиса, Слава (у Рагабаша и Фера — 3 точки на выбор)
      // Маг (M20): фракция, Сущность, родовая Сфера, фокус (парадигма и практика); Сферы — в disc, Арете — в morality
      mg: { faction: s.mage?.faction || "", sub: s.mage?.sub || "", essence: s.mage?.essence || "", resName: s.mage?.resonances?.[0]?.name || "", affinity: s.mage?.affinity || "", group: "",
        paradigm: s.mage?.paradigm || "", practice: s.mage?.practice || "" },
      // Призрак (Wraith 20, гл. 4, 6): Легион, Гильдия, фракция, смерть; Страсти и Оковы (очки создания); Тень — архетип,
      // бросок Ангста, Тёмные Страсти, Ангст и Шипы за свободные очки Тени
      wr: { legion: s.wraith?.legion || "", guild: s.wraith?.guild || "", faction: s.wraith?.faction || "", death: s.wraith?.death || "",
        passions: [{ text: "", emotion: "", value: 0 }, { text: "", emotion: "", value: 0 }, { text: "", emotion: "", value: 0 }],
        fetters: [{ text: "", value: 0 }, { text: "", value: 0 }, { text: "", value: 0 }],
        dark: [{ text: "", emotion: "", value: 0 }, { text: "", emotion: "", value: 0 }],
        archetype: s.wraith?.shadow?.archetype || "", angstRoll: 0, angstDice: "", angstTemp: 0, angstExtra: 0, thorns: {},
        // путь: «» — призрак, spectre (каста, Психея), risen (Проводник), projector (Оттенок, скиммер/спящий, Пятна)
        path: "", caste: "", shade: "", lament: "skimmer", conduit: "", stains: [],
        psyche: { archetype: "", rating: 1, passions: [{ text: "", emotion: "", value: 0 }, { text: "", emotion: "", value: 0 }] } },
      // Подменыш (C20, гл. 3): кит, ступень (у дикаря — +1 Гламур или Воля), двор, Дом, Наследия, Порог, Антитеза
      cl: { kith: s.changeling?.kith || "", seeming: s.changeling?.seeming || "", wilder: "", court: s.changeling?.court || "seelie", house: s.changeling?.house || "",
        legacySeelie: s.changeling?.legacies?.seelie || "", legacyUnseelie: s.changeling?.legacies?.unseelie || "",
        threshold: s.changeling?.threshold || "", antithesis: s.changeling?.antithesis || "",
        // ликиец (Players Guide, гл. 7): Облик, Форма (у животного — +1 Воля или Гламур — поле wilder), Тезис, Аналог, Кошмар-Наследие, Реды
        variant: VTM20.isDarkAges() ? "daf" : (s.changeling?.variant || ""), guise: s.changeling?.lykeian?.guise || "", shape: s.changeling?.lykeian?.shape || "",
        thesis: s.changeling?.lykeian?.thesis || "", analog: s.changeling?.lykeian?.analog || "", nightmareLegacy: s.changeling?.lykeian?.nightmareLegacy || "",
        redes: foundry.utils.deepClone(s.changeling?.lykeian?.redes ?? []),
        // Хсиен: двор, Наследия Инь и Ян; инанимае: двор, Якорь, Оболочка; Тёмные века: Происхождение, Двор, кантрипы, Черты мьена, доп. Эхо
        hsienCourt: s.changeling?.hsien?.court || "", legacyYin: s.changeling?.hsien?.legacyYin || "", legacyYang: s.changeling?.hsien?.legacyYang || "",
        inanCourt: s.changeling?.inanimae?.court || "gladeling", anchor: s.changeling?.inanimae?.anchor || "", husk: s.changeling?.inanimae?.husk || "",
        origin: s.changeling?.daf?.origin || (VTM20.isDarkAges() ? "changeling" : ""), dafCourt: s.changeling?.daf?.court || "",
        cantrips: [...(s.changeling?.daf?.cantrips ?? [])], dafFeatures: foundry.utils.deepClone(s.changeling?.daf?.features ?? []), dafExtraEcho: 0 },
      ww: { breed: s.werewolf?.breed || "homid", auspice: s.werewolf?.auspice || "ragabash", tribe: s.werewolf?.tribe || "boneGnawers",
        fera: s.werewolf?.fera || "", sub: {}, gifts: {}, extra: [], deform: "", renown: { glory: 0, honor: 0, wisdom: 0 }, beast: {} }
    };
    this.ui = { clanGroup: "clan", mfTab: "merit", mfCat: "all", mfSearch: "", open: new Set() };
    this._defaultSt = foundry.utils.deepClone(this.st);
    this._finished = false;
    this._draftRestored = this._loadDraft();
    this._saveFlagDebounced = foundry.utils.debounce(() => this._saveFlag(), 700);
    this._onBeforeUnload = () => this._saveLocal();
    window.addEventListener("beforeunload", this._onBeforeUnload);
  }

  get _draftStorageKey() { return `vtm20.creatorDraft.${this.actor?.uuid || this.actor?.id || "tmp"}`; }

  _draftPayload() {
    return {
      v: 1, type: this.type, era: VTM20.isDarkAges() ? "darkAges" : "std",
      step: this.step, ts: Date.now(),
      st: foundry.utils.deepClone(this.st),
      ui: { clanGroup: this.ui.clanGroup, mfTab: this.ui.mfTab, mfCat: this.ui.mfCat }
    };
  }

  _saveLocal() {
    if (this._finished || !this.actor) return;
    try { localStorage.setItem(this._draftStorageKey, JSON.stringify(this._draftPayload())); } catch { /* quota / private mode */ }
  }

  async _saveFlag() {
    if (this._finished || !this.actor?.isOwner) return;
    try {
      await this.actor.setFlag(SYSTEM_ID, "creatorDraft", this._draftPayload());
    } catch { /* ignore transient disconnect */ }
  }

  saveDraft(immediate = false) {
    if (this._finished) return;
    this._saveLocal();
    if (immediate) this._saveFlag();
    else this._saveFlagDebounced?.();
  }

  async clearDraft() {
    this._finished = true;
    try { localStorage.removeItem(this._draftStorageKey); } catch { /* ignore */ }
    if (this.actor?.isOwner && this.actor.getFlag(SYSTEM_ID, "creatorDraft")) {
      try { await this.actor.unsetFlag(SYSTEM_ID, "creatorDraft"); } catch { /* ignore */ }
    }
  }

  _loadDraft() {
    let local = null;
    try { const raw = localStorage.getItem(this._draftStorageKey); if (raw) local = JSON.parse(raw); } catch { /* ignore */ }
    const flag = this.actor?.getFlag?.(SYSTEM_ID, "creatorDraft") ?? null;
    const ok = d => d && typeof d === "object" && d.st && d.type === this.type;
    const pick = ok(local) && ok(flag) ? ((local.ts ?? 0) >= (flag.ts ?? 0) ? local : flag) : ok(local) ? local : ok(flag) ? flag : null;
    if (!pick) return false;
    this.st = foundry.utils.mergeObject(this.st, pick.st, { inplace: false, insertKeys: true, insertValues: true });
    if (this.type === "demon" && VTM20.isDarkAges()) { this.st.earthbound = true; this.st.faction = ""; }
    if (this.type === "changeling" && VTM20.isDarkAges()) { this.st.cl.variant = "daf"; this.st.cl.origin ||= "changeling"; }
    if (pick.ui && typeof pick.ui === "object") {
      if (pick.ui.clanGroup) this.ui.clanGroup = pick.ui.clanGroup;
      if (pick.ui.mfTab) this.ui.mfTab = pick.ui.mfTab;
      if (pick.ui.mfCat) this.ui.mfCat = pick.ui.mfCat;
    }
    const maxStep = Math.max(0, this.steps.length - 1);
    this.step = Math.clamp(Number(pick.step) || 0, 0, maxStep);
    return true;
  }

  _getHeaderControls() {
    const controls = super._getHeaderControls();
    controls.push({ icon: "fa-solid fa-rotate-left", label: "VTM20.Creator.ResetDraft", action: "resetDraft" });
    return controls;
  }

  static async #onResetDraft() {
    const yes = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Creator.ResetDraft"), icon: "fa-solid fa-rotate-left" },
      content: `<p>${t("Creator.ResetDraftConfirm")}</p>`,
      rejectClose: false, modal: true
    });
    if (!yes) return;
    try { localStorage.removeItem(this._draftStorageKey); } catch { /* ignore */ }
    if (this.actor?.isOwner && this.actor.getFlag(SYSTEM_ID, "creatorDraft")) {
      try { await this.actor.unsetFlag(SYSTEM_ID, "creatorDraft"); } catch { /* ignore */ }
    }
    this.st = foundry.utils.deepClone(this._defaultSt);
    this.step = 0;
    this.ui = { clanGroup: "clan", mfTab: "merit", mfCat: "all", mfSearch: "", open: new Set() };
    this.render();
  }

  async close(options = {}) {
    window.removeEventListener("beforeunload", this._onBeforeUnload);
    if (!this._finished) this.saveDraft(true);
    return super.close(options);
  }

  /* ── Шаги ──────────────────────────────────────────────────────────── */

  get steps() {
    const s = ["concept"];
    if (this.type === "vampire") s.push("clan");
    if (this.type === "demon") s.push("house");
    if (this.isWerewolf) s.push("garou");                   // порода, аугурия, племя — или род Фера
    if (this.isMage) s.push("mage");                        // фракция, Сущность, родовая Сфера, фокус
    if (this.isWraith) s.push("wraith");                    // Легион, Гильдия, фракция, смерть
    if (this.isChangeling) s.push("changeling");            // кит, ступень, двор, Дом, Наследия
    s.push("attributes", "abilities");
    if (this.rules.disc > 0) s.push("disciplines");
    if (this.isWerewolf) s.push("gifts");                   // три Дара 1-го уровня
    s.push("advantages");
    if (this.isWraith) s.push("passions");                  // Страсти и Оковы — по 10 очков
    if (this.isHunter && !this.isLost) s.push("edges");     // Грани — на очки Добродетелей охоты; у Свидетеля Граней нет
    if (this.isInquisitor) s.push("blessings");             // Орисон, Дарование/Святое Искусство и Проклятие Инквизитора
    if (this.isDhampir) s.push("bloodrights");              // Кровные права дампира (Accursed Heirs, гл. 4)
    if (!this.isWraith) s.push("merits");                   // у призраков Wraith 20 достоинств и недостатков нет
    s.push("freebies");
    if (this.isWraith) s.push("shadow");                    // Тень — после торга свободными очками (гл. 6)
    if (this.st.xpTotal > 0) s.push("xp");
    if (this.isThrall) s.push("pact");                 // «Танец с Дьяволом»: хозяин, доля, дары
    s.push("summary");
    return s;
  }
  get stepKey() { return this.steps[Math.min(this.step, this.steps.length - 1)]; }

  /** Начало описания для превью карточки; многоточие — только если текст обрезан. */
  /* ── Поля ──────────────────────────────────────────────────────────── */

  _onRender(context, options) {
    super._onRender(context, options);
    if (this._draftRestored) {
      this._draftRestored = false;
      ui.notifications.info(t("Creator.DraftRestored"));
    } else {
      this.saveDraft();
    }
    this.element.classList.toggle("r-earthbound", this.isEarthbound);
    this.element.classList.toggle("r-type-hunter", this.type === "hunter");
    // новый шаг мастера проявляется (styles/r-apps.css, .r-step-in); щелчки внутри шага — без анимации
    const body = this.element.querySelector(".r-cr-body");
    if (body && this._shownStep !== undefined && this._shownStep !== this.step) {
      body.classList.add("r-step-in"); setTimeout(() => body.classList.remove("r-step-in"), 400);
    }
    this._shownStep = this.step;      // огненная палитра Привязанного (styles/types/demon.css)
    attachCombos(this.element);                         // Натура и Маска — список с поиском, можно вписать свой архетип
    // короткие списки выбора (до 12 вариантов) — рядом плиток: всё видно сразу, выбор одним щелчком; длинные — списком
    for (const sel of this.element.querySelectorAll(".r-cr-body select[data-field]")) {
      if (sel.options.length < 2 || sel.options.length > 12 || "list" in sel.dataset) continue;   // data-list — всегда списком
      const row = document.createElement("div");
      row.className = "r-cr-seltiles";
      for (const o of sel.options) {
        const chip = document.createElement("a"), none = !o.value;
        chip.className = `r-cr-opt${o.selected ? " is-active" : ""}${none ? " is-none" : ""}`;
        chip.textContent = none ? game.i18n.localize("VTM20.Creator.NoChoice") : o.textContent.trim();
        const tip = o.dataset.tooltip || o.title;
        if (tip) chip.dataset.tooltip = tip;
        chip.addEventListener("click", ev => {
          ev.preventDefault();
          if (sel.disabled || o.selected) return;
          sel.value = o.value; sel.dispatchEvent(new Event("change", { bubbles: true }));
        });
        row.append(chip);
      }
      sel.hidden = true; sel.after(row);
    }
    this.element.querySelectorAll("[data-field]").forEach(el => el.addEventListener("change", () => {
      const f = el.dataset.field;
      // список с ключами (Путь): берём ключ выбранного варианта, а не подпись
      const v = el.dataset.combo && "key" in el.dataset ? el.dataset.key : el.type === "number" ? Number(el.value) : el.value;
      if (f === "xpTotal") { this.st.xpTotal = Math.max(0, v); this.st.tier = "custom"; return this.render(); }
      if (f === "hunterExtra") { this.st.hunterExtra = Math.clamp(Number(v) || 0, 0, 6); return this.render(); }
      if (f === "extraDisc") { setExtraDisc.call(this, v); return this.render(); }
      // Тёмные века: купить путь магии крови (1 точка) или ритуал за свободные пункты (creator/calc.mjs → bloodMagicFreeCost)
      // то же за опыт — st.xbm (поля xbmPath / xbmRit)
      // краины V20 DA: новая краина — первая сила за свободную точку Колдовства (creator/calc.mjs → krainaSplit)
      const krM = /^krAdd\.(.+)$/.exec(f);
      if (krM) {
        if (!v) return;
        ((this.st.kr ??= {})[krM[1]] ??= {})[v] = 1;
        return this.render();
      }
      const bmM = /^(x?)bm(Path|Rit)\.(.+)$/.exec(f);
      if (bmM) {
        if (!v) return;
        const bag = bmM[1] ? (this.st.xbm ??= { paths: {}, rituals: {} }) : (this.st.bm ??= { paths: {}, rituals: {} }), k = bmM[3];
        bag.paths ??= {}; bag.rituals ??= {};
        if (bmM[2] === "Path") (bag.paths[k] ??= {})[v] = 1;
        else (bag.rituals[k] ??= []).push(v);
        return this.render();
      }
      foundry.utils.setProperty(this.st, f, v);
      if (f === "path") this.st.virt = { conscience: 0, selfControl: 0, courage: 0 };
      if (f === "clanOrigin") this.st.originDiscs = [];          // другой исходный клан — Дисциплины выбрать заново
      this.render();
    }));
    // мгновенный бэкап в localStorage при вводе текста (без перерисовки, чтобы не терять фокус) — спасает даже при вылете
    this.element.querySelectorAll("input[data-field], textarea[data-field]").forEach(el => {
      if (el.type === "checkbox" || el.type === "radio" || el.type === "number") return;
      el.addEventListener("input", () => {
        const f = el.dataset.field;
        if (!f || /^(x?)bm|^krAdd\./.test(f) || f === "extraDisc") return;
        foundry.utils.setProperty(this.st, f, el.value);
        this._saveLocal();
      });
    });
    const search = this.element.querySelector("[data-mf-search]");
    if (search) {
      search.addEventListener("input", foundry.utils.debounce(() => { this.ui.mfSearch = search.value; this._focusSearch = true; this.render(); }, 300));
      if (this._focusSearch) { search.focus(); search.setSelectionRange(search.value.length, search.value.length); this._focusSearch = false; }
    }
  }

  /* ── Кнопки — creator/actions.mjs; запись — creator/write.mjs ── */

  /** Требование Кровного права: Дисциплина I (с учётом точек мастера), Дриримантия — любая магия крови. */
  brReqOk(r) {
    if (!r.req) return true;
    const has = k => this.value("disc", k) > 0;
    if (r.key === "dririmancy") return ["thaumaturgy", "necromancy", "assamiteSorcery", "setiteSorcery", "koldunism", "darkThaumaturgy"].some(has);
    return has(r.req);
  }
}

// линейки: геттеры и куски контекста мага, Гару и Фера, охотника и дампира
for (const Part of [CalcCreator, ContextCreator, WriteCreator, MageCreator, GarouCreator, HunterCreator, InquisitorCreator, SorcererCreator, WraithCreator, ChangelingCreator]) mix(VtMCreator, Part);
