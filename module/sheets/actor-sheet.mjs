// module/sheets/actor-sheet.mjs
// Лист персонажа V20 на ApplicationV2. Точки и шкалы — действия (data-action),
// текстовые поля — обычная форма с submitOnChange.
//
// Раскладка: шапка-«патент» с медальоном, вкладки слева от «реестра»
// (правая колонка: мораль, воля, кровь, здоровье, быстрые действия).

import { MAGE_ACTIONS } from "./actor/mage.mjs";
import { applyMood } from "../ui/mood.mjs";
import { snapState, playChanges } from "../ui/pulse.mjs";
import { morphPart } from "../ui/morph.mjs";
import { foldVitals, layerActivePane } from "../ui/vitals-fold.mjs";
import { fadeOut, layerWindow } from "../ui/win-fade.mjs";
import { smoothSet } from "../ui/smooth.mjs";
import { WRAITH_ACTIONS, arcFold } from "./actor/wraith.mjs";
import { CHANGELING_ACTIONS } from "./actor/changeling.mjs";
import { THAUM_ACTIONS } from "./actor/thaum.mjs";
import { SABBAT_ACTIONS } from "./actor/sabbat.mjs";
import { LINEAGE_ACTIONS } from "./actor/lineage.mjs";
import { powerByRef, rollRitual, rollFromSpec, rollLorePower, rollPowerRef } from "./actor/power-rolls.mjs";
export { powerByRef, rollRitual, rollPowerRef };
import { artifactsView } from "../apps/thaum-workshop.mjs";
import { changelingInfo, artsView, CHANGELING_SIGIL, kithGlyph, clGlyph } from "../apps/changeling.mjs";
import { lykeianInfo } from "../apps/lykeian.mjs";
import { agendasView } from "../apps/agenda.mjs";
import { hsienView, inanimaeView } from "../apps/fae-variants.mjs";
import { dafView, isDaf } from "../apps/dark-fae.mjs";
import { wraithInfo, arcanoiView, passionsView, setNecropolis, setPlace } from "../apps/wraith.mjs";
import * as Resolution from "../apps/resolution.mjs";
import * as Thorns from "../apps/thorns.mjs";
import { consortsView } from "../apps/consorts.mjs";
import { relicsView } from "../apps/relics.mjs";
import { spectreView } from "../apps/spectre.mjs";
import { risenView } from "../apps/risen.mjs";
import { projectorView } from "../apps/projector.mjs";
import { realmView } from "../apps/realms.mjs";
import { WEREWOLF_ACTIONS } from "./actor/werewolf.mjs";
import { ghouledView, canGhoul } from "../apps/ghouled.mjs";
import { HUNTER_ACTIONS } from "./actor/hunter.mjs";
import { INQUISITOR_ACTIONS } from "./actor/inquisitor.mjs";
import { isInquisitor, inquisitorInfo, blessingsView } from "../apps/inquisitor.mjs";
import { DEMON_ACTIONS } from "./actor/demon.mjs";
import { sheetStrategy, openStrategy } from "../ui/strategy.mjs";
import { VTM20, SYSTEM_PATH, SYSTEM_ID } from "../config.mjs";
import { Codex } from "../data/codex.mjs";
import { bogatyrOn } from "../data/bogatyr.mjs";
import { attachCombos } from "../ui/combo.mjs";
import { choosePower } from "../apps/power-choice.mjs";
import { RollDialog } from "../dice/dialog.mjs";
import { rollVirtueCheck } from "../dice/virtue-checks.mjs";
import { golcondaView, seekTeaching, suspire } from "../apps/golconda.mjs";

import { openHunt } from "../apps/night.mjs";
import { openXp } from "../apps/xp.mjs";
import { openAttack } from "../combat/combat.mjs";
import { openDiablerie } from "../apps/diablerie.mjs";
import { addBoon, toggleBoon, removeBoon, openBoons } from "../apps/boons.mjs";
import { clockBarData } from "../apps/calendar.mjs";
import { openMoney } from "../data/money.mjs";
import { toggleRitualReading, cancelRitual } from "../apps/timers.mjs";
import { enterTorpor, wakeFromTorpor, undoDeath } from "../apps/torpor.mjs";
import { makeExtra } from "../apps/extras.mjs";
import { refreshActor } from "../apps/codex-refresh.mjs";

import { diablerieMark } from "../apps/diablerie.mjs";
import { werewolfInfo, werewolfSigil, giftsView, scarView, addScar, deformityView, addDeformity, kinfolkInfo, kinAddGift, kinAddNumen, kamiInfo, kamiAdd, fetchInfo, fomorInfo, fomorBreed, fomorAdd, applySpiritTpl, spiritInfo, addCharm, fetishView, addFetish, haranoProne, addGift, addRite } from "../apps/werewolf.mjs";
import { hunterInfo, edgesView, callView, isLost } from "../apps/hunter.mjs";
import { removeBloodright, rollBloodright, toggleRitual as toggleDririRitual, rollRitual as rollDririRitual } from "../apps/dhampir.mjs";

import { togglePowerEffect } from "../apps/power-effects.mjs";
import { isTechnocrat } from "../ui/themes.mjs";
import { sorcererInfo, consorInfo, numenAbility as sorcAbility } from "../apps/sorcerer.mjs";
import { witchInfo, witchField, WITCH_ACTIONS } from "../apps/witch.mjs";
import { fealtyInfo, fealtyField, FEALTY_ACTIONS } from "../apps/fealty.mjs";
import { useRelic } from "../apps/holy.mjs";
import { mageInfo, mageSigil, spheresView, addTool } from "../apps/mage.mjs";
import { stateView, mindView } from "../apps/mage-state.mjs";
import { rollPackVinculi, openVaulderie, loyaltyConflict } from "../apps/vaulderie.mjs";
import { openCoterie } from "../apps/coterie.mjs";
import { itemCardHTML } from "../chat/item-card.mjs";
import { themeClass } from "../ui/themes.mjs";

import { ghoulify } from "../apps/embrace-ghoul.mjs";
import { embrace } from "../apps/embrace.mjs";
import { TextEditor, t, ROMAN, dots, prepareHeader, prepareTraits, prepareRegistry, prepareDisciplines, prepareLores, prepareAdvantages, prepareLineage, prepareEffects, prepareGear } from "./actor-context.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

/** Правка только этих полей не трогает Черты, Дисциплины и Биографию (_configureRenderOptions). */
const VITALS_ONLY = /^system\.(blood|willpower|health)\./;
const VITALS_SAFE_TABS = new Set(["traits", "disciplines", "bio"]);
/** Время последнего действия игрока (щелчок, клавиша, колесо) — прогрев вкладок (#warmPanes) ему не мешает. */
let lastInput = 0;
for (const ev of ["pointerdown", "keydown", "wheel"]) document.addEventListener(ev, () => { lastInput = performance.now(); }, { capture: true, passive: true });

export class VtMActorSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["vtm20", "r-sheet", "r-actor"],
    position: { width: 1120, height: 940 },
    window: { resizable: true, contentClasses: ["r-sheet-content"] },
    form: { submitOnChange: true, closeOnSubmit: false },
    actions: {
      ...MAGE_ACTIONS, ...WITCH_ACTIONS, ...FEALTY_ACTIONS, async openMartial() { const { openMartial } = await import("../apps/martial.mjs"); openMartial(this.actor); }, holyRelic(event, target) { const it = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId); return it && useRelic(this.actor, it); }, ...WEREWOLF_ACTIONS, ...HUNTER_ACTIONS, ...INQUISITOR_ACTIONS, ...DEMON_ACTIONS, ...WRAITH_ACTIONS, ...CHANGELING_ACTIONS, ...THAUM_ACTIONS, ...SABBAT_ACTIONS, ...LINEAGE_ACTIONS,
      setDots: { handler: VtMActorSheet.#onSetDots, buttons: [0, 2] },
      choosePower: VtMActorSheet.#onChoosePower,
      setHealth: { handler: VtMActorSheet.#onSetHealth, buttons: [0, 2] },
      rollTrait: VtMActorSheet.#onRollTrait,
      rollFree: VtMActorSheet.#onRollFree,
      rollInitiative: VtMActorSheet.#onRollInitiative,
      rollVirtue: VtMActorSheet.#onRollVirtue,
      golcondaSeek: VtMActorSheet.#onGolconda, golcondaSuspire: VtMActorSheet.#onGolconda,
      rollWeapon: VtMActorSheet.#onRollWeapon,
      takeDamage: VtMActorSheet.#onTakeDamage,
      bloodHeal: VtMActorSheet.#onBloodHeal, lifelike: VtMActorSheet.#onLifelike,
      boost: VtMActorSheet.#onBoost,
      clearBoosts: VtMActorSheet.#onClearBoosts,
      awaken: VtMActorSheet.#onAwaken,
      spendBlood: VtMActorSheet.#onSpendBlood,
      spendWill: VtMActorSheet.#onSpendWill,
      addClanDisciplines: VtMActorSheet.#onAddClanDisciplines,
      library: VtMActorSheet.#onLibrary,
      money: VtMActorSheet.#onMoney,
      togglePower: VtMActorSheet.#onTogglePower,
      powerSetup: VtMActorSheet.#onPowerSetup,
      endPower: VtMActorSheet.#onEndPower,
      readRitual: VtMActorSheet.#onReadRitual,
      makeExtra: VtMActorSheet.#onMakeExtra,
      refreshCodex: VtMActorSheet.#onRefreshCodex,
      torporEnter: VtMActorSheet.#onTorporEnter,
      torporWake: VtMActorSheet.#onTorporWake,
      torporWakeBlood: VtMActorSheet.#onTorporWakeBlood,
      undoDeath: VtMActorSheet.#onUndoDeath,
      cancelRitual: VtMActorSheet.#onCancelRitual,
      toggleRow: VtMActorSheet.#onToggleRow,
      toggleAll: VtMActorSheet.#onToggleAll,
      toggleVitals: VtMActorSheet.#onToggleVitals,
      clearStatus: VtMActorSheet.#onClearStatus,
      effectToggle: VtMActorSheet.#onEffectToggle,
      openRules: VtMActorSheet.#onOpenRules,
      effectDelete: VtMActorSheet.#onEffectDelete,
      powerToChat: VtMActorSheet.#onPowerToChat,
      rollPower: VtMActorSheet.#onRollPower,
ghoulify: VtMActorSheet.#onGhoulify, embrace: VtMActorSheet.#onEmbrace,
openUuid: VtMActorSheet.#onOpenUuid,
      addHouseLores: VtMActorSheet.#onAddHouseLores,
      pinPower: VtMActorSheet.#onPinPower,
      rollItemPower: VtMActorSheet.#onRollItemPower,
      itemCreate: VtMActorSheet.#onItemCreate, openPack: VtMActorSheet.#onOpenPack,
      itemEdit: VtMActorSheet.#onItemEdit,
      itemDelete: VtMActorSheet.#onItemDelete,
      itemToggle: VtMActorSheet.#onItemToggle,
      itemChat: VtMActorSheet.#onItemChat,
      addSecondary: VtMActorSheet.#onAddSecondary,
      removeSecondary: VtMActorSheet.#onRemoveSecondary,
      addBond: VtMActorSheet.#onAddBond,
      drinkBond: VtMActorSheet.#onDrinkBond,
      feedFrom: VtMActorSheet.#onFeedFrom, derangeHold: VtMActorSheet.#onDerange, derangeShow: VtMActorSheet.#onDerange, infernalToggle: VtMActorSheet.#onInfernalToggle, feedGhoul: VtMActorSheet.#onFeedGhoul,
      ghoulLife: VtMActorSheet.#onGhoulLife,
      openPath: VtMActorSheet.#onOpenPath, pathShift: VtMActorSheet.#onPathShift, pickPath: VtMActorSheet.#onPickPath, archLib: VtMActorSheet.#onArchLib,
      openCoterie: VtMActorSheet.#onOpenCoterie,
      resistBond: VtMActorSheet.#onResistBond,
      removeBond: VtMActorSheet.#onRemoveBond,
      addVinc: VtMActorSheet.#onAddVinc,
      removeVinc: VtMActorSheet.#onRemoveVinc,
      packVinc: VtMActorSheet.#onPackVinc,
      vaulderie: VtMActorSheet.#onVaulderie,
      vincConflict: VtMActorSheet.#onVincConflict,
      addBoon: VtMActorSheet.#onAddBoon,
      toggleBoon: VtMActorSheet.#onToggleBoon,
      removeBoon: VtMActorSheet.#onRemoveBoon,
      openBoons: () => openBoons(),
      addXp: VtMActorSheet.#onAddXp,
      openXp: VtMActorSheet.#onOpenXp,
      addEvent: VtMActorSheet.#onAddEvent,
      removeEvent: VtMActorSheet.#onRemoveEvent,
      removeXp: VtMActorSheet.#onRemoveXp,
      openCreator: VtMActorSheet.#onOpenCreator,
      skipCreation: VtMActorSheet.#onSkipCreation,
      hunt: VtMActorSheet.#onHunt,
      downtime: VtMActorSheet.#onDowntime,
      attack: VtMActorSheet.#onAttack,
      hazard: VtMActorSheet.#onHazard,
      diablerie: VtMActorSheet.#onDiablerie,
      clanAtlas: VtMActorSheet.#onClanAtlas,
      openCourtSeat: VtMActorSheet.#onOpenCourtSeat,
      bogMantle: VtMActorSheet.#onBogMantle, bogRegen: VtMActorSheet.#onBogRegen,
      ghToggle: VtMActorSheet.#onGhouled, ghVitae: VtMActorSheet.#onGhouled, ghHeal: VtMActorSheet.#onGhouled, ghFamilyDiscs: VtMActorSheet.#onGhouled, ghPride: VtMActorSheet.#onGhouled,
      lineAtlas: VtMActorSheet.#onLineAtlas,
      mageFold: VtMActorSheet.#onMageFold,
      openStrategy: () => openStrategy(),
      drinkVitae: VtMActorSheet.#onDrinkVitae, setVitae: VtMActorSheet.#onSetVitae, bloodrightRemove: VtMActorSheet.#onBloodrightRemove,
      bloodrightRoll: VtMActorSheet.#onBloodrightRoll, dririToggle: VtMActorSheet.#onDririToggle, dririRoll: VtMActorSheet.#onDririRoll
    }
  };

  static PARTS = {
    tabs: { template: `${SYSTEM_PATH}/templates/actor/tabs.hbs` },
    header: { template: `${SYSTEM_PATH}/templates/actor/header.hbs` },
    gate: { template: `${SYSTEM_PATH}/templates/actor/gate.hbs` },
    vitals: { template: `${SYSTEM_PATH}/templates/actor/vitals.hbs` },
    traits: { template: `${SYSTEM_PATH}/templates/actor/traits.hbs`, scrollable: [""] },
    disciplines: { template: `${SYSTEM_PATH}/templates/actor/disciplines.hbs`, scrollable: [""] },
    // смертный, маг, оборотень, подменыш, Свидетель — гуль или ревенант (apps/ghouled.mjs): витэ и Дисциплины целиком
    vitae: { template: `${SYSTEM_PATH}/templates/actor/vitae.hbs`, scrollable: [""] },
    effects: { template: `${SYSTEM_PATH}/templates/actor/effects.hbs`, scrollable: [""] },
    advantages: { template: `${SYSTEM_PATH}/templates/actor/advantages.hbs`, scrollable: [""] },
    gear: { template: `${SYSTEM_PATH}/templates/actor/gear.hbs`, scrollable: [""] },
    bio: { template: `${SYSTEM_PATH}/templates/actor/bio.hbs`, scrollable: [""] },
    foot: { template: `${SYSTEM_PATH}/templates/actor/foot.hbs` }
  };

  static TABS = {
    primary: {
      tabs: [
        { id: "traits", icon: "fa-solid fa-feather-pointed" },
        { id: "disciplines", icon: "fa-solid fa-droplet" },
        { id: "vitae", icon: "fa-solid fa-hand-holding-droplet" },
        { id: "effects", icon: "fa-solid fa-wand-sparkles" },
        { id: "advantages", icon: "fa-solid fa-scroll" },
        { id: "gear", icon: "fa-solid fa-khanda" },
        { id: "bio", icon: "fa-solid fa-book-open" }
      ],
      initial: "traits",
      labelPrefix: "VTM20.Tabs"
    }
  };

  /** Раскрытые строки (силы, ритуалы) — переживают перерисовку. */
  _open = new Set();
  /** Призрак: открытая половинка ранга в карточке Арканоса — { ключ: "уровень-вид" } (sheets/actor/wraith.mjs, wrPick). */
  _wrSel = {};
  /** Шкалы (здоровье, воля, мораль) свёрнуты — общий выбор пользователя для всех листов, хранится в браузере. */
  _vitalsClosed = (() => { try { return localStorage.getItem("vtm20.vitalsClosed") === "1"; } catch { return false; } })();

  /** Персонаж ещё не создан (все характеристики 1, способностей нет, мастер не пройден) — вместо листа ворота. */
  /** Заголовок окна: у дампира и ревенанта — свой тип вместо «Гуль». */
  /** Заголовок окна — имя: тип персонажа уже стоит в строке над именем в шапке листа. */
  get title() { return this.actor.name; }

  get needsCreation() {
    const a = this.actor, s = a.system;
    return !["creature", "spirit"].includes(a.type) && !a.getFlag(SYSTEM_ID, "created")
      && Object.values(s.attributes).every(x => x.value === 1) && Object.values(s.abilities).every(x => x.value === 0);
  }

  /** Вкладки, которые устарели: правка персонажа перерисовывает только открытую, остальные — при переходе на них. */
  _staleTabs = new Set();
  _full = false;

  /**
   * До создания рисуем только шапку и ворота. Дальше — шапка, шкалы, подвал и открытая вкладка; скрытые вкладки (две трети
   * разметки листа, а их никто не видит) строятся при первом заходе на них (changeTab). Первый показ листа — тоже так:
   * на месте скрытых вкладок пустые секции (_replaceHTML), открытие листа не строит и не раскладывает шесть вкладок разом.
   */
  _configureRenderOptions(options) {
    const asked = !!options.parts;                       // части названы явно — рисуем их как просили
    super._configureRenderOptions(options);
    if (this.needsCreation) { options.parts = ["header", "gate"]; this._full = false; return; }
    options.parts = options.parts.filter(p => p !== "gate");
    if (asked) { for (const p of options.parts) this._staleTabs.delete(p); return; }
    const full = !this.rendered || !this._full || options.force;   // первый показ, после ворот, render(true)
    if (full) { this._full = true; this._staleTabs.clear(); }
    const tabs = this.constructor.TABS.primary.tabs.map(x => x.id), active = this.tabGroups.primary ?? this.constructor.TABS.primary.initial;
    if (!tabs.includes(active)) return;
    options.parts = options.parts.filter(p => !tabs.includes(p) || p === active);
    for (const p of tabs) if (p !== active) this._staleTabs.add(p);
    if (full) return;
    // потратил кровь, получил урон, потратил Волю — меняются шапка, шкалы и подвал; Черты, Дисциплины и Биография
    // этих чисел не показывают, их не перерисовываем (вкладка — самая тяжёлая часть листа)
    if (options.renderContext === "updateActor" && options.renderData && VITALS_SAFE_TABS.has(active)) {
      const keys = Object.keys(foundry.utils.flattenObject(options.renderData)).filter(k => k !== "_id" && !k.startsWith("_stats"));
      if (keys.length && keys.every(k => VITALS_ONLY.test(k))) options.parts = options.parts.filter(p => p !== active);
    }
  }

  /** Вкладка «Витэ»: живой персонаж отмечен гулем или ревенантом (apps/ghouled.mjs). */
  get showVitae() { return canGhoul(this.actor) && !!this.actor.system.ghouled?.on; }

  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    if (!this.showVitae) delete parts.vitae;
    if (this.actor.type === "mortal" || (this.actor.type === "hunter" && !isInquisitor(this.actor) && isLost(this.actor))) delete parts.disciplines;    // у Свидетеля Граней нет
    // у Инквизитора в Тёмных веках — Благословения; у охотника H:tR — Грани
    if (isInquisitor(this.actor) && parts.disciplines) parts.disciplines = { ...parts.disciplines, template: `${SYSTEM_PATH}/templates/actor/blessings.hbs` };
    else if (this.actor.type === "hunter" && parts.disciplines) parts.disciplines = { ...parts.disciplines, template: `${SYSTEM_PATH}/templates/actor/edges.hbs` };
    // маг — вкладка «Сферы»: Сферы с рангами, фокус, ротэ
    if (this.actor.type === "mage" && parts.disciplines) parts.disciplines = { ...parts.disciplines, template: `${SYSTEM_PATH}/templates/actor/spheres.hbs` };
    // у призрака — Арканои, Страсти, Оковы и Тень
    if (this.actor.type === "wraith" && parts.disciplines) parts.disciplines = { ...parts.disciplines, template: `${SYSTEM_PATH}/templates/actor/arcanoi.hbs` };
    // у подменыша — Искусства и Царства
    if (this.actor.type === "changeling" && parts.disciplines) parts.disciplines = { ...parts.disciplines, template: `${SYSTEM_PATH}/templates/actor/arts.hbs` };
    // у оборотня — формы, Дары и ритуалы
    if (this.actor.type === "werewolf" && parts.disciplines) parts.disciplines = { ...parts.disciplines, template: `${SYSTEM_PATH}/templates/actor/gifts.hbs` };
    // у демона на месте Дисциплин — Знания и апокалиптическая форма
    if (this.actor.type === "demon" && parts.disciplines) parts.disciplines = { ...parts.disciplines, template: `${SYSTEM_PATH}/templates/actor/lores.hbs` };
    return parts;
  }

  _prepareTabs(group) {
    const tabs = super._prepareTabs(group);
    if (!this.showVitae) delete tabs.vitae;
    else if (this.actor.system.ghouled?.kind === "revenant") Object.assign(tabs.vitae, { icon: "fa-solid fa-people-roof" });
    if (this.actor.type === "mortal" || (this.actor.type === "hunter" && !isInquisitor(this.actor) && isLost(this.actor))) delete tabs.disciplines;
    if (isInquisitor(this.actor) && tabs.disciplines) Object.assign(tabs.disciplines, { label: "VTM20.Inquisitor.Blessings", icon: "fa-solid fa-cross" });
    else if (this.actor.type === "hunter" && tabs.disciplines) Object.assign(tabs.disciplines, { label: "VTM20.Hunter.Edges", icon: "fa-solid fa-eye" });
    if (this.actor.type === "mage" && tabs.disciplines) Object.assign(tabs.disciplines, { label: "VTM20.Mage.Spheres", icon: isTechnocrat(this.actor) ? "fa-solid fa-atom" : "fa-solid fa-hat-wizard" });
    if (this.actor.type === "werewolf" && tabs.disciplines) Object.assign(tabs.disciplines, { label: "VTM20.Werewolf.Gifts", icon: "fa-solid fa-paw" });
    if (this.actor.type === "wraith" && tabs.disciplines) Object.assign(tabs.disciplines, { label: "VTM20.Wraith.Arcanoi", icon: "fa-solid fa-ghost" });
    if (this.actor.type === "changeling" && tabs.disciplines) Object.assign(tabs.disciplines, isDaf(this.actor)
      ? { label: "VTM20.Fae.Daf.Dominions", icon: "fa-solid fa-sun-plant-wilt" }
      : { label: "VTM20.Changeling.Arts", icon: "fa-solid fa-wand-sparkles" });
    if (this.actor.type === "demon" && tabs.disciplines) Object.assign(tabs.disciplines, { label: "VTM20.Demon.Lores", icon: "fa-solid fa-fire-flame-curved" });
    let i = 0;
    for (const tab of Object.values(tabs)) tab.roman = ROMAN[i++];
    if (group === "primary") this._rTabIds = Object.keys(tabs);          // вкладки этого персонажа (_replaceHTML)
    return tabs;
  }

  /* ── Контекст ───────────────────────────────────────────────────────── */

  async _prepareContext(options) {
    const ctx = await super._prepareContext(options);
    await Codex.load();
    const actor = this.actor, sys = actor.system;
    Object.assign(ctx, {
      actor, system: sys, source: actor._source.system, config: VTM20,
      editable: this.isEditable, isGM: game.user.isGM,
      // длинное имя не обрезается в шапке: шрифт мельче
      nameSize: actor.name.length > 26 ? "is-xlong" : actor.name.length > 18 ? "is-long" : "",
      // охотник — смертный с Гранями: где лист смертного и охотника совпадают, работает isMortal
      diablerie: actor.type === "vampire" ? diablerieMark(actor) : null,
      isVampire: actor.type === "vampire", darkAgesEra: VTM20.isDarkAges(), isInquisitor: isInquisitor(actor), isGhoul: actor.type === "ghoul", isDhampir: actor.isDhampir, isMortal: ["mortal", "hunter", "mage"].includes(actor.type), isHunter: actor.type === "hunter", isMage: actor.type === "mage", isWerewolf: actor.type === "werewolf", isWraith: actor.type === "wraith", isChangeling: actor.type === "changeling", stratInfo: sheetStrategy(actor),
      isCreature: actor.type === "creature", isSpiritType: actor.type === "spirit", isDemon: actor.type === "demon",
      hasBlood: actor.hasBlood,
      // Видимость жизни: включена ли и сколько стоит (8 − мораль; при 8+ бесплатно)
      lifelike: actor.type === "vampire" ? { on: !!actor.statuses?.has("r-lifelike"), cost: Math.max(0, 8 - (actor.system.morality?.value ?? 0)) } : null,
      typeLabel: isInquisitor(actor) ? t("Inquisitor.TypeLabel") : isDaf(actor) ? t("Fae.Daf.TypeLabel") : actor.type === "demon" && VTM20.isDarkAges() ? t("Creator.Earthbound") : actor.type === "ghoul" && ["revenant", "dhampir", "bogatyr"].includes(actor.system.ghoulType) ? t(`GhoulType.${actor.system.ghoulType}`) : game.i18n.localize(`TYPES.Actor.${actor.type}`),
      needsCreation: this.needsCreation,
      tabs: this._prepareTabs("primary")
    });
    prepareHeader(this, ctx);
    prepareTraits(this, ctx);
    prepareRegistry(this, ctx);
    if (actor.type === "vampire") ctx.golconda = golcondaView(actor);   // Голконда (apps/golconda.mjs)
    ctx.thArt = artifactsView(actor);                                    // артефакты Тремер (apps/thaum-workshop.mjs)
    // гуль, ревенант, дампир — справочник своей линии по знаку листа (apps/atlas.mjs); отдельно от цепочки ниже:
    // гулю нужна её последняя ветка (Дисциплины, Права крови дампира)
    if (actor.type === "ghoul") ctx.lineAtlas = true;
    // гуль или ревенант среди смертных (apps/ghouled.mjs): маг и оборотень — на своих вкладках, прочие — на Преимуществах
    if (canGhoul(actor) && !["mage", "werewolf"].includes(actor.type)) { ctx.ghouledHere = true; ctx.ghouled = ghouledView(actor, dots); }
    if (actor.type === "demon") prepareLores(this, ctx);
    else if (isInquisitor(actor)) {
      ctx.inqInfo = inquisitorInfo(actor, dots); ctx.inqBlessings = blessingsView(actor, dots); ctx.lineAtlas = true;
      const osym = Codex.orderSymbol(actor.system.inquisitor?.order);
      if (osym) ctx.sigil = { ...ctx.sigil, sym: osym, rail: osym.color ? osym : null, label: ctx.inqInfo.order?.name ?? "" };
    }
    else if (actor.type === "hunter") { ctx.hunterInfo = hunterInfo(actor, dots); ctx.lineAtlas = true; ctx.edgePaths = edgesView(actor); ctx.hunterCall = callView(actor); }
    else if (actor.type === "mage") { ctx.mageInfo = mageInfo(actor, dots); ctx.mageView = spheresView(actor, dots); ctx.mageState = stateView(actor, dots); ctx.mageState.mind = await mindView(actor);
      const sg = mageSigil(actor);
      ctx.sigil = { ...ctx.sigil, sym: sg.sym, label: sg.label };
      ctx.lineAtlas = true;
      ctx.mageSeal = sg.seal;
      // свёрнутые карточки Сфер — у каждого игрока свои (память браузера); по умолчанию свёрнуты Сферы без точек
      const fold = this.#sphereFold();
      for (const sp of ctx.mageView.spheres) sp.folded = fold[sp.key] ?? true;      // как Дисциплины: свёрнуты, пока не раскроют
      ctx.mageView.allFolded = ctx.mageView.spheres.every(sp => sp.folded); }
    else if (actor.type === "werewolf") { ctx.werewolfInfo = werewolfInfo(actor, dots); ctx.ww = giftsView(actor);
      ctx.wwGhoul = ghouledView(actor, dots);       // оборотень-гуль или ревенант (apps/ghouled.mjs)
      const sg = werewolfSigil(actor);
      ctx.sigil = { ...ctx.sigil, sym: sg.sym, label: sg.label };
      ctx.lineAtlas = true;
      ctx.werewolfSeal = sg.seal;
      // ниже Обездвиженного — «Остаться в строю» за Ярость; с недостатком «Склонность к Харано» — проверка Харано
      const hp = actor.system.health;
      ctx.wwDown = hp.bashing + hp.lethal + hp.aggravated >= 7 && this.isEditable;
      ctx.haranoProne = haranoProne(actor) && this.isEditable;
      ctx.ww.fetishes = fetishView(this.actor);
      ctx.ww.scars = scarView(this.actor);
      // уродства — у метиса (и у того, кому их уже записали)
      ctx.ww.deformities = deformityView(this.actor);
      ctx.ww.showDeform = actor.system.werewolf.breed === "metis" || ctx.ww.deformities.length > 0;
      ctx.ww.needDeform = actor.system.werewolf.breed === "metis" && !ctx.ww.deformities.length;
    }
    else if (actor.type === "wraith") { ctx.wraithInfo = wraithInfo(actor, dots); ctx.arc = arcanoiView(actor, dots, this._wrSel); ctx.wp = passionsView(actor, dots, Resolution, Thorns); ctx.consorts = consortsView(actor); ctx.wrRelics = relicsView(actor);
      if (actor.system.wraith.spectre.on) { ctx.spectre = spectreView(actor, dots); ctx.typeLabel = t("Wraith.Spectre.Title"); }   // Спектр (apps/spectre.mjs): Ангст, Тёмные Арканои, Психея
      else if (actor.system.wraith.risen.on) ctx.risen = risenView(actor, dots);    // Восставший (apps/risen.mjs): тело, Проводник, свои Арканои
      else if (actor.system.wraith.projector.on || actor.system.wraith.hue) ctx.projector = projectorView(actor);   // проектор «Орфея» (apps/projector.mjs): Оттенок, Пятна
      ctx.realm = realmView(actor, dots);                                                // другое Тёмное Царство (apps/realms.mjs)
      const fold = arcFold(actor.id);
      for (const x of ctx.arc.own) x.folded = (fold[x.key] ?? true) && !x.sel;     // открытый уровень держит карточку раскрытой
      ctx.arc.allFolded = ctx.arc.own.every(x => x.folded);
      ctx.sigil = { ...ctx.sigil, img: VTM20.typeSigil("wraith"), sym: ctx.wraithInfo.legionSym ?? ctx.sigil.sym, label: ctx.wraithInfo.legion?.name ?? "" }; ctx.lineAtlas = true; }
    else if (actor.type === "changeling") { ctx.changelingInfo = changelingInfo(actor, dots); ctx.cl = artsView(actor, dots); ctx.lykeian = lykeianInfo(actor); ctx.agendas = agendasView(actor);
      // Искусства сворачиваются, как Дисциплины: карточка и правила каждого кантрипа — строки _open (art-<ключ>, art-<ключ>-<уровень>)
      for (const a of ctx.cl.own) {
        a.rowId = `art-${a.key}`; a.open = this._open.has(a.rowId);
        for (const l of a.levels) { l.rowId = `art-${a.key}-${l.level}`; l.open = this._open.has(l.rowId); }
      }
      ctx.cl.allOpen = ctx.cl.own.length > 0 && ctx.cl.own.every(a => a.open);
      ctx.hsien = hsienView(actor, dots); ctx.inan = inanimaeView(actor, dots); ctx.daf = dafView(actor, dots);
      ctx.sigil = { ...ctx.sigil, img: CHANGELING_SIGIL,
        label: ctx.daf ? (ctx.daf.court?.name ?? ctx.daf.origin?.name ?? "") : (ctx.changelingInfo.kith?.name ?? ctx.lykeian?.guise?.name ?? ""),
        sym: ctx.daf ? (ctx.daf.courtSym ?? ctx.daf.originSym) : ctx.lykeian ? clGlyph("guise", actor.system.changeling.lykeian?.guise) : kithGlyph(actor.system.changeling.kith) }; ctx.lineAtlas = true; }
    else if (actor.type !== "mortal") prepareDisciplines(this, ctx);
    // вкладка «Витэ» (гуль или ревенант среди смертных): Дисциплины тем же расчётом, что у гуля
    if (this.showVitae) { ctx.ghouled = ghouledView(actor, dots); if (!ctx.disciplines) prepareDisciplines(this, ctx); }
    prepareAdvantages(this, ctx);
    // ведьмовство Тёмных веков (Tome of Secrets): народная мудрость, заговоры, пробуждённая ведьма — apps/witch.mjs
    ctx.witchInfo = witchInfo(actor, dots);
    // сюзерен и вассалы (Tome of Secrets, гл. 3) — apps/fealty.mjs
    ctx.fealtyInfo = fealtyInfo(actor, dots);
    if (actor.type === "mortal") { ctx.sorcInfo = sorcererInfo(actor, dots); ctx.consorInfo = consorInfo(actor);
      ctx.kinInfo = kinfolkInfo(actor); ctx.kamiInfo = kamiInfo(actor); ctx.fomorInfo = fomorInfo(actor); if (actor.system.kinfolk?.on) ctx.kinInfo.fetch = fetchInfo(actor);
      // Ками, фомор, Родня, колдун — смертный особого рода: подпись в шапке, знак на печати и их шкалы рядом с Человечностью
      const s2 = actor.system, W = "VTM20.Werewolf";
      ctx.mortalKind = s2.kami?.on ? { key: "kami", icon: "fa-seedling", label: t("Werewolf.Kami.kicker"), sub: game.i18n.localize(`${W}.Kami.form.${s2.kami.kind}`),
          bars: [{ label: game.i18n.localize(`${W}.Gnosis`), dots: dots(s2.kami.gnosis, 10, { path: "system.kami.gnosis" }) },
            ...(s2.kami.rage ? [{ label: game.i18n.localize(`${W}.Rage`), dots: dots(s2.kami.rage, 10, { path: "system.kami.rage" }) }] : [])] }
        : s2.fomor?.on ? { key: "fomor", icon: "fa-biohazard", label: t("Werewolf.Fomor.kicker"), sub: ctx.fomorInfo?.breed?.name ?? "",
          bars: s2.fomor.rage ? [{ label: game.i18n.localize(`${W}.Rage`), dots: dots(s2.fomor.rage, 10, { path: "system.fomor.rage" }) }] : [] }
        : s2.kinfolk?.on ? { key: "kin", icon: "fa-paw", label: t("Werewolf.Kin.kicker"), sub: ctx.kinInfo?.tribes?.find(x => x.selected)?.label ?? "",
          bars: s2.kinfolk.gnosis ? [{ label: game.i18n.localize(`${W}.Gnosis`), dots: dots(s2.kinfolk.gnosis, 10, { path: "system.kinfolk.gnosis" }) }] : [] }
        : s2.sorcerer?.on ? { key: "sorc", icon: "fa-book-skull", label: t("Sorcerer.kicker"), sub: "", bars: [] } : null;
      if (ctx.mortalKind) { ctx.typeLabel = ctx.mortalKind.label; ctx.sigil = { ...ctx.sigil, icon: ctx.mortalKind.icon, kind: ctx.mortalKind.key, label: ctx.mortalKind.sub || ctx.mortalKind.label }; } }
    if (actor.isSpirit) ctx.spiritInfo = spiritInfo(actor, dots);
    prepareGear(this, ctx);
    prepareEffects(this, ctx);
    if (actor.type === "vampire") prepareLineage(this, ctx);
    ctx.biographyHTML = await TextEditor().enrichHTML(sys.biography ?? "", { relativeTo: actor, secrets: actor.isOwner });
    ctx.notesHTML = await TextEditor().enrichHTML(sys.notes ?? "", { relativeTo: actor, secrets: actor.isOwner });
    return ctx;
  }

  async _preparePartContext(partId, ctx) {
    ctx.tab = ctx.tabs?.[partId];
    return ctx;
  }

  /* ── Рендер ─────────────────────────────────────────────────────────── */

  /** Ведущему в шапке листа — «Сделать статистом» (план 4): короткий лист с готовыми пулами. */
  _getHeaderControls() {
    const controls = super._getHeaderControls();
    if (game.user.isGM) controls.push({ icon: "fa-solid fa-user-shield", label: "VTM20.Extra.MakeExtra", action: "makeExtra" });
    // тексты сил, ритуалов и черт на листе — заново из справочника (apps/codex-refresh.mjs)
    if (this.actor.isOwner) controls.push({ icon: "fa-solid fa-book-open-reader", label: "VTM20.Refresh.Button", action: "refreshCodex" });
    return controls;
  }
  static #onMakeExtra() { return makeExtra(this.actor); }
  static #onRefreshCodex() { return refreshActor(this.actor); }

  /**
   * Части листа — обновлять на месте, а не заменять (ui/morph.mjs): потратил кровь — у капли меняется класс, а не
   * пересобираются сотни узлов шапки и шкал. Строение разошлось (новая строка, другой набор) — часть заменяется как раньше.
   * Снимок — прошлый вывод шаблона, нетронутый: с ним сравниваем новый вывод, отличия переносим на живую разметку.
   */
  _replaceHTML(result, content, options) {
    // прокрутка вкладок: Foundry возвращает её сразу после замены части, пока картинки не догрузились и вёрстка ещё
    // короче — браузер поджимает прокрутку (глубоко в длинном списке это выглядело как сброс к началу при смене клана,
    // Натуры и т. п.). Запоминаем сами и докручиваем, когда вёрстка устоится (_onRender → #restoreScroll)
    this._rScroll = Object.fromEntries([...content.querySelectorAll("[data-application-part].r-pane")]
      .filter(el => el.scrollTop > 0).map(el => [el.dataset.applicationPart, el.scrollTop]));
    const snaps = (this._rSnap ??= {}), rest = {};
    this._rMorphed = new Set();
    for (const [id, el] of Object.entries(result)) {
      const live = options.isFirstRender ? null : content.querySelector(`[data-application-part="${id}"]`);
      if (live && morphPart(snaps[id], el, live)) { snaps[id] = el; this._rMorphed.add(id); continue; }
      snaps[id] = el.cloneNode(true);
      rest[id] = el;
    }
    if (Object.keys(rest).length) super._replaceHTML(rest, content, options);
    // скрытые вкладки, которых ещё нет в окне (первый показ, после ворот), — пустые секции на их месте: вкладка построится
    // при первом заходе (changeTab → render({ parts: [вкладка] }) заменит секцию)
    if (this.needsCreation) return;
    const foot = content.querySelector('[data-application-part="foot"]');
    for (const id of this._rTabIds ?? []) {
      if (!this._staleTabs.has(id) || content.querySelector(`[data-application-part="${id}"]`)) continue;
      const ph = document.createElement("section");
      ph.className = "tab r-pane r-pane-lazy";
      Object.assign(ph.dataset, { tab: id, group: "primary", applicationPart: id });
      if (foot) foot.before(ph); else content.append(ph);
    }
  }

  /** Вернуть прокрутку вкладок, сохранённую в _replaceHTML: сразу, на следующих кадрах и по загрузке картинок (до ~1 с) —
   *  пока вёрстка растёт, браузер поджимает scrollTop. Пользователь сам прокрутил — больше не трогаем. */
  #restoreScroll() {
    const saved = this._rScroll; this._rScroll = null;
    for (const [part, top] of Object.entries(saved ?? {})) {
      const el = this.element.querySelector(`[data-application-part="${part}"]`);
      if (!el) continue;
      let left = 12, touched = false;
      const stop = () => { touched = true; };
      el.addEventListener("wheel", stop, { once: true, passive: true });
      el.addEventListener("pointerdown", stop, { once: true, passive: true });
      const apply = () => { if (!touched && el.isConnected && Math.abs(el.scrollTop - top) > 1) el.scrollTop = top; };
      apply();
      const tick = () => { apply(); if (--left > 0 && !touched && el.scrollTop !== top) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      for (const img of el.querySelectorAll("img")) if (!img.complete) img.addEventListener("load", apply, { once: true });
      setTimeout(() => { apply(); el.removeEventListener("wheel", stop); el.removeEventListener("pointerdown", stop); }, 1000);
    }
  }

  /** Перед перерисовкой — что было заполнено, чтобы после показать изменения (ui/pulse.mjs). */
  async _preRender(context, options) {
    await super._preRender(context, options);
    this._rPulse = snapState(this.element);
  }

  _onRender(context, options) {
    super._onRender(context, options);
    // перерисованы не все части: слушатели вешаем только на свежие, иначе на нетронутых вкладках они удвоятся
    // обновлённые на месте части (_replaceHTML) — с прежними элементами и их слушателями; вешаем только на заменённые
    const fresh = (options.parts ?? []).filter(p => !this._rMorphed?.has(p)).map(p => this.element.querySelector(`[data-application-part="${p}"]`)).filter(Boolean);
    const all = sel => fresh.flatMap(root => [...root.querySelectorAll(sel)]);
    attachCombos(this.element);                         // Натура, Маска, Секта — свой список вместо <datalist>
    // имя не влезает рядом с амплуа — шрифт на ступень меньше, ещё не влезает — ещё на одну (по ширине, а не по числу букв)
    // меряем только при новом поле, другом имени или ширине окна: чтение scrollWidth заставляет браузер разложить окно заново
    // (на каждой правке крови и ран — до 50+ мс), а шапка теперь обновляется на месте и поле остаётся прежним
    const nameEl = this.element.querySelector("input.r-name");
    const nameKey = nameEl && `${nameEl.value}|${Math.round(this.position.width)}`;
    if (nameEl && (nameEl !== this._rNameEl || nameKey !== this._rNameKey)) {
      this._rNameEl = nameEl; this._rNameKey = nameKey;
      for (const cls of ["is-long", "is-xlong"]) { if (nameEl.scrollWidth <= nameEl.clientWidth + 1) break; nameEl.classList.remove("is-long"); nameEl.classList.add(cls); }
    }
    // строки-списки (Дары, ритуалы, фетиши, шрамы, Грани, Кровные права): текст свёрнут, щелчок по имени раскрывает;
    // раскрытые переживают перерисовку, как Дисциплины (ключ — имя в списке)
    for (const row of this.element.querySelectorAll(".r-edge")) {
      const name = row.querySelector(":scope > .r-edge-main > b"), text = row.querySelector(".r-edge-text");
      if (!name || !text?.textContent.trim()) continue;
      const key = `edge:${row.parentElement?.className ?? ""}:${name.textContent.trim()}`;
      row.classList.add("has-text");
      row.classList.toggle("is-open", this._open.has(key));
      if (name.dataset.rEdge) continue;
      name.dataset.rEdge = "1";
      name.addEventListener("click", () => {
        if (this._open.has(key)) this._open.delete(key); else this._open.add(key);
        smoothSet(row, this._open.has(key), on => row.classList.toggle("is-open", on));
      });
    }
    // пустой раздел вкладки (заголовок без строк) — подсказка: чем его наполнить (кнопки в заголовке) или просто «пусто»
    for (const h of this.element.querySelectorAll(".tab .r-h2")) {
      const n = h.nextElementSibling;
      if (n?.classList.contains("r-empty-auto")) continue;
      const empty = !n || n.classList.contains("r-h2") || (n.matches("ul, ol, div, section") && !n.children.length && !n.textContent.trim());
      if (!empty) continue;
      const add = h.querySelector(".r-h2-tools a, .r-h2-tools button");
      const p = document.createElement("p");
      p.className = "r-empty r-empty-auto";
      p.textContent = game.i18n.localize(add ? "VTM20.Sheet.EmptyAdd" : "VTM20.Sheet.EmptyNone");
      h.after(p);
    }
    this.element.classList.toggle("is-mortal", this.actor.type === "mortal");
    this.element.classList.toggle("is-ghoul", this.actor.type === "ghoul");
    this.element.classList.toggle("is-dhampir", !!this.actor.isDhampir);     // styles/types/dhampir.css
    this.element.classList.toggle("is-torpor", !!context.torporState);
    this.element.classList.toggle("is-dead", !!context.death);
    applyMood(this.element, this.actor);   // голод, раны, ярость — styles/r-mood.css
    playChanges(this.element, this._rPulse); this._rPulse = null;   // капля гаснет, клетка вспыхивает, точка проявляется
    this.#restoreScroll();
    // AppV2 заменяет только перерисованные части: убираем ворота после создания, лист — до него, и снятые вкладки
    const gated = this.needsCreation;
    const stale = gated ? Object.keys(this.constructor.PARTS).filter(p => !["header", "gate"].includes(p)) : [
      "gate",
      ...(!this.showVitae ? ["vitae"] : []),
      ...(this.actor.type === "mortal" || isLost(this.actor) ? ["disciplines"] : [])
    ];
    for (const part of stale) this.element.querySelector(`[data-application-part="${part}"]`)?.remove();
    if (!gated && context.tabs && this.tabGroups.primary && !(this.tabGroups.primary in context.tabs)) {
      this.changeTab("traits", "primary");
    }
    this.element.classList.toggle("is-gated", gated);
    // Подвал: ночные часы обновляются раз в 20 секунд, без перерисовки листа
    if (this._footTick) clearInterval(this._footTick);
    this._footTick = setInterval(() => {
      if (document.hidden) return;
      const foot = this.element?.querySelector("[data-r-foot]");
      if (!foot) return;
      const c = clockBarData();
      const set = (sel, v) => { const n = foot.querySelector(sel); if (n && n.textContent !== v) n.textContent = v; };
      set("[data-foot-time]", c.time); set("[data-foot-date]", c.longDate);
      set("[data-foot-rep]", c.republic); set("[data-foot-until]", c.phase.untilLabel);
    }, 20000);
    // Маг: инструмент фокуса — выбрать из списка или вписать свой (Enter)
    for (const el of all("input[data-mage-tool]")) {
      el.addEventListener("change", ev => { ev.stopPropagation(); const v = el.value.trim(); el.value = ""; if (v) return addTool(this.actor, v); });
    }
    // Щелчок по пустому месту строки Дисциплины раскрывает её (кнопки, точки и поля работают как прежде)
    for (const head of all(".r-disc-head")) {
      head.addEventListener("click", ev => {
        if (ev.target.closest("a, button, input, select, .r-dots")) return;
        head.querySelector("[data-action=toggleRow]")?.click();
      });
    }
    // Колдун: Способность Пути — выбор в строке нумины (поле без name — в форму листа не попадает)
    for (const el of all("select[data-sorc-ability]")) el.addEventListener("change", ev => { ev.stopPropagation(); sorcAbility(this.actor, el.dataset.sorcAbility, el.value); });
    for (const el of all("input[data-witch-field]")) el.addEventListener("change", ev => { ev.stopPropagation(); witchField(this.actor, el.dataset.witchField, el.value); });
    for (const el of all("[data-fealty]")) el.addEventListener("change", ev => { ev.stopPropagation(); fealtyField(this.actor, el.dataset.fealty, el.value); });
    // Призрак: Некрополь сцены — у рассказчика (apps/wraith.mjs, setNecropolis)
    for (const el of all("select.r-wr-necro")) el.addEventListener("change", async ev => { ev.stopPropagation(); await setNecropolis(el.value); this.render(); });
    for (const el of all("select.r-wr-place")) el.addEventListener("change", async ev => { ev.stopPropagation(); await setPlace(el.value); this.render(); });
    // Щелчок по шапке карточки Арканоса сворачивает и разворачивает её — как строку Дисциплины
    for (const head of all(".r-wr-arc-head")) {
      head.addEventListener("click", ev => {
        if (ev.target.closest("a, button, input, select, .r-dots")) return;
        head.querySelector("[data-action=wrFold]")?.click();
      });
    }
    // Щелчок по шапке карточки Сферы раскрывает её — как строку Дисциплины
    for (const head of all(".r-sphere-head")) {
      head.addEventListener("click", ev => {
        if (ev.target.closest("a, button, input, select, .r-dots")) return;
        head.querySelector("[data-action=mageFold]")?.click();
      });
    }
    // «Потомки» в родословной подсвечиваются, когда над ними несут персонажа
    const drop = all("[data-lin-drop]")[0];
    if (drop) {
      drop.addEventListener("dragover", () => drop.classList.add("is-over"));
      for (const ev of ["dragleave", "drop"]) drop.addEventListener(ev, () => drop.classList.remove("is-over"));
    }
    // Поля предметов прямо на листе (имя пути, уровень ритуала…)
    for (const el of all("[data-item-field]")) {
      el.addEventListener("change", ev => {
        ev.stopPropagation();
        const item = this.actor.items.get(el.dataset.itemId);
        if (!item) return;
        const val = el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) : el.value;
        item.update({ [el.dataset.itemField]: val });
      });
    }
    // Название, обрезанное многоточием, — целиком в подсказке: меряем одну строку под курсором
    if (!this.element.dataset.rTrunc) {
      this.element.dataset.rTrunc = "1";
      this.element.addEventListener("pointerenter", ev => {
        const el = ev.target?.closest?.(".r-trait-label");
        if (!el || el.dataset.tooltip || el.scrollWidth <= el.clientWidth + 1) return;
        el.dataset.tooltip = el.textContent.trim();
        game.tooltip.activate(el);
      }, true);
    }
    this.#warmPanes();
    layerActivePane(this.element);
    layerWindow(this.element);
  }

  /** Скрытые вкладки — заранее, в простое браузера, по шагу за раз и только пока игрок ничего не делает:
   *  · не построенная (пустая секция после открытия листа, _replaceHTML) — строим (render, 20–40 мс);
   *  · построенная, но ещё не разложенная — раскладываем. Скрытая вкладка — content-visibility: hidden (styles/r-sheet.css):
   *    браузер хранит её раскладку, и первый заход на Дисциплины или Преимущества не раскладывает вкладку на щелчке
   *    (замер: 60–100 мс → ~20). Заменённая при перерисовке вкладка — новый элемент без пометки, греется снова.
   *  Открытие листа так строит одну вкладку вместо семи, а к первому заходу остальные уже готовы. */
  #warmPanes() {
    if (this._rWarming) return;
    this._rWarming = true;
    // окна простоя в Foundry короткие (поле сцены рисуется каждый кадр), поэтому длинного окна не ждём: по шагу в каждом
    // простое, с паузой между ними, чтобы не нагружать кадры подряд
    const idle = cb => (window.requestIdleCallback ?? (f => setTimeout(f, 50)))(cb, { timeout: 1000 });
    const next = (ms = 250) => setTimeout(() => idle(step), ms);
    const step = async () => {
      if (!this.rendered || this.needsCreation) { this._rWarming = false; return; }
      // игрок что-то делает (щёлкнул, печатает, крутит) — шаг пришёлся бы на его действие: позже
      if (performance.now() - lastInput < 700) return next(700);
      const lazy = this.element.querySelector(".r-pane-lazy:not(.active)")?.dataset.applicationPart;
      if (lazy && this._staleTabs.has(lazy)) {
        try { await this.render({ parts: [lazy], rFresh: true }); } catch (e) { console.error(e); this._rWarming = false; return; }
        return next();
      }
      const pane = this.element.querySelector(".r-pane.tab:not(.active):not(.r-pane-lazy):not([data-r-warm])");
      if (!pane) { this._rWarming = false; return; }
      pane.classList.add("r-warm");
      void pane.offsetHeight;                             // раскладка — сейчас, пока игрок ничего не делает
      pane.classList.remove("r-warm");
      pane.dataset.rWarm = "1";
      next();
    };
    next(400);
  }

  async changeTab(tab, group, options) {
    // вкладка устарела, пока была скрыта, — сначала дорисовываем её (10–20 мс), потом показываем: появление одно
    // (styles/r-core.css, .tab.active), а не старая вкладка с подменой на новую посреди анимации
    if (group === "primary" && this._staleTabs.has(tab)) await this.render({ parts: [tab], rFresh: true });
    const r = super.changeTab(tab, group, options);
    if (group === "primary") layerActivePane(this.element);
    return r;
  }

  async close(options) {
    if (this._footTick) { clearInterval(this._footTick); this._footTick = null; }
    return super.close(await fadeOut(this, options));      // затухание вместо сжатия рамки (ui/win-fade.mjs)
  }

  /** Массивы (вторичные способности, узы, журнал опыта) из формы приходят объектами — собираем обратно. */
  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    const src = this.actor._source.system;
    // Одно поле в двух местах листа (Убежище и Возраст — в шапке и в биографии): форма отдаёт массив, и он записался бы
    // строкой «,,,». Берём то поле, которое правили, иначе первое; накопленные запятые прежних сохранений — чистим.
    const seen = new Map();
    for (const el of form.elements) if (el.name && el.type !== "radio" && el.type !== "checkbox") seen.set(el.name, [...(seen.get(el.name) ?? []), el]);
    for (const [name, els] of seen) {
      if (els.length < 2 || !Array.isArray(foundry.utils.getProperty(data, name))) continue;
      const pick = els.includes(event?.target) ? event.target : els[0];
      foundry.utils.setProperty(data, name, /^,+$/.test(pick.value) ? "" : pick.value);
    }
    // Дисциплины исходного клана (Дети Осириса, Киасиды — V20 DA): два списка → массив; сменили исходный клан — выбор заново
    const od = data.system?.originDisciplines;
    if (od && !Array.isArray(od)) data.system.originDisciplines = [od[0] ?? "", od[1] ?? ""].filter((k, i, a) => k && a.indexOf(k) === i);
    if (data.system && "clanOrigin" in data.system && data.system.clanOrigin !== src.clanOrigin) data.system.originDisciplines = [];
    for (const key of ["secondary", "bonds", "vinculi", "boons", "timeline"]) {
      const v = data.system?.[key];
      if (v && !Array.isArray(v)) {
        const arr = foundry.utils.deepClone(src[key]);
        for (const [i, row] of Object.entries(v)) arr[Number(i)] = foundry.utils.mergeObject(arr[Number(i)] ?? {}, row);
        data.system[key] = arr;
      }
    }
    // призрак: Страсти, Оковы, Тёмные Страсти и Шипы — списки строк с полями ввода
    const wr = data.system?.wraith;
    for (const path of ["passions", "fetters", "consorts", "shadow.darkPassions", "shadow.thorns", "spectre.psyche.passions"]) {
      const v = wr ? foundry.utils.getProperty(wr, path) : null;
      if (v && !Array.isArray(v)) {
        const arr = foundry.utils.deepClone(foundry.utils.getProperty(src.wraith, path) ?? []);
        for (const [i, row] of Object.entries(v)) arr[Number(i)] = foundry.utils.mergeObject(arr[Number(i)] ?? {}, row);
        foundry.utils.setProperty(wr, path, arr);
      }
    }
    // подменыш: Агенды и Реды ликийца — строки с полями ввода
    const cl = data.system?.changeling;
    for (const path of ["agendas", "lykeian.redes"]) {
      const v = cl ? foundry.utils.getProperty(cl, path) : null;
      if (v && !Array.isArray(v)) {
        const arr = foundry.utils.deepClone(foundry.utils.getProperty(src.changeling, path) ?? []);
        for (const [i, row] of Object.entries(v)) arr[Number(i)] = foundry.utils.mergeObject(arr[Number(i)] ?? {}, row);
        foundry.utils.setProperty(cl, path, arr);
      }
    }
    const log = data.system?.experience?.log;
    if (log && !Array.isArray(log)) {
      const arr = foundry.utils.deepClone(src.experience.log);
      for (const [i, row] of Object.entries(log)) arr[Number(i)] = foundry.utils.mergeObject(arr[Number(i)] ?? {}, row);
      data.system.experience.log = arr;
    }
    return data;
  }

  /* ── Действия: точки и шкалы ────────────────────────────────────────── */

  /** Выбрать (или сменить) силу уровня, где их несколько. */
  static async #onChoosePower(event, target) {
    const item = this.actor.items.get(target.dataset.itemId);
    if (item && this.isEditable) await choosePower(item, Number(target.dataset.level));
  }

  static async #onSetDots(event, target) {
    if (!this.isEditable) return;
    const path = target.dataset.path;
    const n = Number(target.dataset.n);
    const doc = target.dataset.itemId ? this.actor.items.get(target.dataset.itemId) : this.actor;
    if (!doc) return;
    const cur = Number(foundry.utils.getProperty(doc._source, path) ?? foundry.utils.getProperty(doc, path) ?? 0);
    const min = Number(target.dataset.min ?? 0);
    // правый клик или клик по последней точке — снять одну
    const next = (event.button === 2 || n === cur) ? Math.max(min, n - 1) : n;
    // точка внутри списка («system.wraith.passions.2.value»): список правится целиком — ArrayField по индексу не обновляется
    const parts = path.split("."), at = parts.findIndex(p => /^\d+$/.test(p));
    if (at > 0) {
      const head = parts.slice(0, at).join("."), list = foundry.utils.deepClone(foundry.utils.getProperty(doc._source, head));
      if (Array.isArray(list)) {
        foundry.utils.setProperty(list[Number(parts[at])] ?? {}, parts.slice(at + 1).join("."), next);
        return doc.update({ [head]: list });
      }
    }
    await doc.update({ [path]: next });
  }

  /** Здоровье: клик по клетке — цикл «пусто → / → X → ✱ → пусто» для нижней отмеченной. */
  static async #onSetHealth(event, target) {
    if (!this.isEditable) return;
    const h = this.actor._source.system.health;
    const type = target.dataset.type;
    if (event.button === 2) {
      if (h[type] > 0) await this.actor.update({ [`system.health.${type}`]: h[type] - 1 });
      return;
    }
    await this.actor.applyDamage(1, type);
  }

  /* ── Действия: броски ───────────────────────────────────────────────── */

  static #onRollTrait(event, target) {
    const p = target.dataset.trait;
    const cfg = {};
    if (p.startsWith("abilities.") || p.startsWith("secondary.") || p.startsWith("disciplines.")) {
      cfg.trait2 = p;
      cfg.trait1 = this._lastAttr ?? (p.startsWith("disciplines.") ? "attributes.wits" : "attributes.dexterity");
    } else {
      cfg.trait1 = p;
      if (p.startsWith("attributes.")) this._lastAttr = p;
    }
    if (p.startsWith("virtues.") || p.startsWith("willpower") || p.startsWith("morality")) cfg.reflexive = true;
    return RollDialog.prompt(this.actor, cfg);
  }

  static #onRollFree() { return RollDialog.prompt(this.actor, {}); }

  static async #onRollInitiative() {
    const combat = game.combat;
    if (combat) {
      const c = combat.combatants.find(x => x.actor?.id === this.actor.id) ?? null;
      if (c) return combat.rollInitiative([c.id]);
    }
    // вне боя — просто бросок в чат (04)
    const r = await new Roll("1d10 + @initiative", this.actor.getRollData()).evaluate();
    return r.toMessage({ speaker: ChatMessage.getSpeaker({ actor: this.actor }), flavor: t("Roll.Initiative") });
  }

  /** Ярость, Ротшрек, деградация — проверки Добродетелей (05, 06). */
  /** Голконда: поиск учения и Отдохновение (apps/golconda.mjs). */
  static #onGolconda(event, target) { return target.dataset.action === "golcondaSuspire" ? suspire(this.actor) : seekTeaching(this.actor); }
  static #onRollVirtue(event, target) {
    const kind = target.dataset.kind;
    const a = this.actor;
    if (kind === "frenzy" || kind === "rotschreck" || kind === "rapture") return rollVirtueCheck(a, kind);
    // деградация — с выбором греха по иерархии Пути и итогом (−1 Путь; провал — и −1 Совесть/Убеждённость)
    if (kind === "degeneration") return rollVirtueCheck(a, "degeneration", { difficulty: 8 });
    if (kind === "awakening") return RollDialog.prompt(a, { title: t("Roll.Awakening"), trait1: "morality.value", reflexive: true, difficulty: 8, lockTraits: true });
    if (kind === "willpower") return RollDialog.prompt(a, { title: t("Willpower"), trait1: "willpower.permanent", reflexive: true, difficulty: 6 });
    if (kind === "weakness") {
      const w = VTM20.weaknessChecks[a.system.clan];
      return RollDialog.prompt(a, { title: t(`Weakness.${w}`), trait1: "virtues.selfControl", reflexive: true, difficulty: 6, kind: "weakness", lockTraits: true });
    }
  }

  /** Атака оружием — окно боя с манёврами и модификаторами (04). */
  static #onRollWeapon(event, target) {
    const id = target.closest("[data-item-id]")?.dataset.itemId;
    return openAttack(this.actor, { weapon: id ?? null });
  }
  static #onAttack() { return openAttack(this.actor); }
  static async #onHazard() { return (await import("../apps/hazard.mjs")).openHazard(this.actor); }
  static #onDiablerie() { return openDiablerie(this.actor); }
  static async #onClanAtlas() { return (await import("../apps/clans.mjs")).openClans(this.actor.system.clan); }
  // должность при дворе в шапке — открыть двор этого поселения (apps/court.mjs)
  static async #onOpenCourtSeat(event, target) { return (await import("../apps/court.mjs")).openCourt(null, target.dataset.seat); }
  // Богатырь (хоумрул, apps/bogatyr.mjs): Плащ Старейшего и регенерация
  static async #onBogMantle() { return (await import("../apps/bogatyr.mjs")).toggleMantle(this.actor); }
  static async #onBogRegen() { return (await import("../apps/bogatyr.mjs")).regenerate(this.actor); }
  // маг или оборотень — гуль или ревенант (apps/ghouled.mjs)
  static async #onGhouled(event, target) {
    const G = await import("../apps/ghouled.mjs"), a = this.actor, d = target.dataset;
    switch (d.action) {
      case "ghToggle": return G.toggleGhouled(a, d.kind || "ghoul");
      case "ghVitae": return G.ghouledVitae(a, Number(d.n));
      case "ghHeal": return G.ghouledHeal(a);
      // Гримальди: не похвастаться семьёй и не унизить другие семьи Шабаша — проверка Силы воли (сл. 7)
      case "ghPride": return (await import("../dice/dialog.mjs")).RollDialog.prompt(a, { title: t("RevFlaw.Pride"), trait1: "willpower.permanent",
        difficulty: 7, lockTraits: true, diffNote: t("RevFlaw.PrideTip") });
      case "ghFamilyDiscs": return G.setGhouledFamily(a, a.system.ghouled?.family ?? "");
    }
  }
  /** Справочник мага и оборотня — на своей фракции, роде или племени (apps/atlas.mjs). */
  static async #onLineAtlas() {
    const s = this.actor.system, { openAtlas } = await import("../apps/atlas.mjs");
    if (this.actor.type === "hunter") return openAtlas("hunter", isInquisitor(this.actor) ? (s.inquisitor?.order ?? "") : s.hunter?.creed);
    if (this.actor.type === "wraith") return openAtlas("wraith", s.wraith?.guild);
    if (this.actor.type === "changeling") return openAtlas("changeling", s.changeling?.kith);
    // гуль и ревенант — справочник гулей (на семействе ревенанта), дампир — свой (на клане Предка)
    if (this.actor.type === "ghoul") return s.ghoulType === "dhampir" ? openAtlas("dhampir", s.dhampir?.antecedentClan ?? "")
      : s.ghoulType === "bogatyr" && bogatyrOn() ? openAtlas("ghoul", "bog:1") : openAtlas("ghoul", s.family ?? "");
    return this.actor.type === "mage" ? openAtlas("mage", s.mage?.faction) : openAtlas("werewolf", s.werewolf?.fera || s.werewolf?.tribe);
  }

  static async #onTakeDamage() { return (await import("../apps/damage.mjs")).openDamageDialog(this.actor); }
  static async #onOpenCreator() { const { openCreator } = await import("../apps/creator.mjs"); return openCreator(this.actor); }   // мастер — по первому открытию

  /** Заполнить лист вручную, без мастера. */
  static async #onSkipCreation() {
    await this.actor.setFlag(SYSTEM_ID, "created", true);
    this.render({ force: true });
  }
  static #onHunt() { return openHunt(this.actor); }
  /** Ночь простоя: факты биографии между сессиями — module/apps/downtime.mjs. */
  static async #onDowntime() { return (await import("../apps/downtime.mjs")).openDowntime(this.actor); }

  /* ── Действия: кровь и воля ─────────────────────────────────────────── */

  static #onBloodHeal(event, target) { return this.actor.bloodHeal(target.dataset.type || null); }
  /** Видимость жизни — кровью до конца сцены (actor.lifelike). */
  static #onLifelike() { return this.actor.lifelike(); }
  static #onBoost(event, target) { return this.actor.boostAttribute(target.dataset.attr); }
  static #onClearBoosts() { return this.actor.clearBoosts(); }
  static #onAwaken() { return this.actor.awaken({ willpower: game.settings.get(SYSTEM_ID, "nightlyWillpower") }); }
  static #onSpendBlood() { return this.actor.spendBlood(1, { reason: t("Notify.ReasonManual") }); }
  static #onSpendWill() { return this.actor.spendWillpower(1); }

  /* ── Действия: Дисциплины ───────────────────────────────────────────── */

  /** Библиотека справочника: Дисциплины, пути, ритуалы, черты, факты биографии, психозы. */
  static #onMoney() { return openMoney(this.actor); }
  static #onTogglePower(event, target) { return togglePowerEffect(this.actor, target.dataset.power); }
  /** Настройка силы рядом с её кнопкой: форма зуло (apps/zulo.mjs) или формы гангрела (apps/power-effects.mjs). */
  static async #onPowerSetup(event, target) {
    if (target.dataset.power === "vicissitude:4") return (await import("../apps/zulo.mjs")).configureZulo(this.actor);
    return (await import("../apps/power-effects.mjs")).reshapeRevisitedForms(this.actor);
  }
  static #onEndPower(event, target) {
    const e = this.actor.effects.get(target.dataset.effectId);
    if (e) return this.actor.endPower(e);
  }
  /** Ритуал читается временем (план 7): 5 минут × уровень по часам хроники, бросок — когда время выйдет. */
  static #onReadRitual(event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (item) return toggleRitualReading(this.actor, item);
  }
  /** Торпор (план 9): уйти по своей воле, проснуться за 1 кровь по сроку, разбудить кровью раньше. */
  static async #onTorporEnter() {
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: t("Torpor.Enter") },
      content: `<p>${t("Torpor.EnterConfirm", { span: VTM20.torporDuration[this.actor.system.morality?.value] ?? "" })}</p>`, rejectClose: false });
    if (ok) return enterTorpor(this.actor, "will");
  }
  static #onTorporWake() { return wakeFromTorpor(this.actor); }
  static #onTorporWakeBlood() { return wakeFromTorpor(this.actor, { byBlood: true }); }
  static #onUndoDeath() { return undoDeath(this.actor); }
  static #onCancelRitual(event, target) {
    const e = this.actor.effects.get(target.dataset.effectId);
    if (e) return cancelRitual(this.actor, e);
  }

  /** Смена Пути на листе — библиотека Путей (этика, Столп, иерархия грехов). */
  static async #onPickPath() { return (await import("../apps/library.mjs")).openLibrary({ actor: this.actor, kind: "moralPath" }); }
  /** Натура и Маска — из библиотеки архетипов (щелчок внутри подписи поля — без фокуса на поле и выпадающего списка). */
  static async #onArchLib(event) { event.preventDefault(); event.stopPropagation(); return (await import("../apps/library.mjs")).openLibrary({ actor: this.actor, kind: "archetype" }); }

  static async #onLibrary(event, target) {
    return (await import("../apps/library.mjs")).openLibrary({ actor: this.actor, kind: target.dataset.kind, discipline: target.dataset.discipline });
  }

  async #createDiscipline(key, value = 1) {
    if (!Codex.discipline(key)) return;
    const { LibraryItems } = await import("../apps/library.mjs");
    const [item] = await this.actor.createEmbeddedDocuments("Item", [LibraryItems.discipline(key, value)]);
    this._open.add(item.id);
    return item;
  }

  static async #onAddClanDisciplines() {
    const owned = new Set(this.actor.items.filter(i => i.type === "discipline").map(i => i.system.key));
    for (const k of this.actor.clanDisciplines) if (!owned.has(k)) await this.#createDiscipline(k, 0);
  }

  /** Справочник правил V20 (компендий-журнал). */
  static #onOpenRules(event, target) {
    const name = target?.dataset?.rules === "dhampir" ? "dhampir-rules" : this.actor.type === "hunter" ? "hunter-rules" : this.actor.type === "mage" ? "mage-books" : this.actor.type === "wraith" ? "wraith-books" : this.actor.type === "changeling" ? "changeling-books" : this.actor.type === "werewolf" ? "werewolf-rules" : "rules";
    const pack = game.packs.get(`${SYSTEM_ID}.${name}`);
    if (pack) pack.render(true);
    else ui.notifications.warn(t("Sheet.RulesMissing"));
  }

  /** Прочий эффект на актёре: включить/выключить, удалить. */
  static async #onEffectToggle(event, target) {
    const e = this.actor.effects.get(target.dataset.effectId);
    if (e) await e.update({ disabled: !e.disabled });
  }
  static async #onEffectDelete(event, target) {
    await this.actor.effects.get(target.dataset.effectId)?.delete();
  }

  /** Снять состояние со значка на портрете. */
  static async #onClearStatus(event, target) {
    if (target.dataset.status) await this.actor.toggleStatusEffect(target.dataset.status, { active: false });
  }

  /** Раскрыть все Дисциплины (Знания демона, Искусства подменыша), а если все уже раскрыты — свернуть. */
  static #onToggleAll() {
    const ids = this.actor.type === "changeling"
      ? Object.entries(this.actor.system.changeling?.arts ?? {}).filter(([, v]) => v > 0).map(([k]) => `art-${k}`)
      : this.actor.items.filter(i => i.type === (this.actor.type === "demon" ? "lore" : "discipline")).map(i => i.id);
    const open = ids.every(id => this._open.has(id));
    for (const id of ids) open ? this._open.delete(id) : this._open.add(id);
    this.render();
  }

  static #onToggleRow(event, target) {
    const id = target.dataset.rowId;
    if (this._open.has(id)) this._open.delete(id); else this._open.add(id);
    const wrap = target.closest(".r-row-wrap");
    if (wrap) smoothSet(wrap, this._open.has(id), on => wrap.classList.toggle("is-open", on));
  }

  /** Бросок силы из справочника: пул и сложность разобраны из текста книги. */
  static #onRollPower(event, target) { return rollPowerRef(this.actor, target.dataset.ref); }

  static #onGhoulify() { return ghoulify(this.actor); }
  static #onEmbrace() { return embrace(this.actor); }
  #sphereFold() { try { return JSON.parse(localStorage.getItem(`vtm20.spheres.${this.actor.id}`) ?? "{}"); } catch { return {}; } }
  #sphereFoldSave(v) { try { localStorage.setItem(`vtm20.spheres.${this.actor.id}`, JSON.stringify(v)); } catch { /* память браузера недоступна — просто не запомним */ } }
  /** Свернуть или развернуть карточку Сферы (ранги и специализации); «все» — разом. */
  static #onMageFold(event, target) {
    const fold = this.#sphereFold(), k = target.dataset.key;
    if (k) {                                             // одна строка — сразу классом, без перерисовки листа
      fold[k] = !(fold[k] ?? true);
      this.#sphereFoldSave(fold);
      const card = target.closest(".r-sphere");
      if (card) smoothSet(card, !fold[k], on => { card.classList.toggle("is-shut", !on); card.classList.toggle("is-open", on); });
      return card;
    }
    const to = target.dataset.to === "1"; for (const x of VTM20.mageSpheres) fold[x] = to;
    this.#sphereFoldSave(fold);
    return this.render();
  }

  /** Дампир (apps/dhampir.mjs): Кровные права — добавить в библиотеке (library-picks.mjs), убрать, бросок силы; ритуалы Дриримантии. */
  static #onDrinkVitae() { return this.actor.drinkVitae(1); }

  static #onSetVitae(event, target) {
    const v = Math.max(0, (this.actor.system.dhampir?.vitae ?? 0) + Number(target.dataset.n));
    return this.actor.update({ "system.dhampir.vitae": v });
  }
  static #onBloodrightRemove(event, target) { return removeBloodright(this.actor, target.dataset.key); }
  static #onBloodrightRoll(event, target) { return rollBloodright(this.actor, target.dataset.key, Number(target.dataset.level)); }
  static #onDririToggle(event, target) { return toggleDririRitual(this.actor, target.dataset.key); }
  static #onDririRoll(event, target) { return rollDririRitual(this.actor, target.dataset.key); }
  /** Открыть лист по uuid (хозяин слуги и т. п.). */
  static async #onOpenUuid(event, target) { (await fromUuid(target.dataset.uuid))?.sheet?.render(true); }

  static async #onAddHouseLores() {
    const a = this.actor, have = new Set(a.items.filter(i => i.type === "lore").map(i => i.system.key));
    const { createLore } = await import("../apps/library-picks.mjs");
    return createLore(a, (Codex.house(a.system.house)?.lores ?? []).filter(k => !have.has(k)));
  }

  /** Сила в HUD и обратно (до шести — флаг hudPowers персонажа). */
  static async #onPinPower(event, target) {
    const ref = target.dataset.ref, pins = [...(this.actor.getFlag(SYSTEM_ID, "hudPowers") ?? [])];
    const i = pins.indexOf(ref);
    if (i >= 0) pins.splice(i, 1);
    else if (pins.length >= 6) return ui.notifications.warn(t("Hud.PinsFull"));
    else pins.push(ref);
    await this.actor.setFlag(SYSTEM_ID, "hudPowers", pins);
  }

  /** Бросок записанной силы или ритуала (предмета). */
  static #onRollItemPower(event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (!item) return;
    if (item.type === "ritual") return rollRitual(this.actor, item);
    if (item.type === "lorePower") return rollLorePower(this.actor, item);
    const sub = item.system.path || Codex.disciplineLabel(item.system.discipline) || "";
    const magic = VTM20.pathDisciplines.includes(item.system.discipline);
    return VtMActorSheet.#rollFromSpec(this.actor, item.system.roll ?? {}, { title: item.name, subtitle: sub, effect: item.system.description,
      kind: magic ? "magic" : "check", magic: magic ? { disc: item.system.discipline, level: item.system.level, path: item.system.path } : null,
      power: { disc: item.system.discipline, level: item.system.level, path: item.system.path, name: item.name } });
  }

  /** Бросок по описанию силы: черты, сложность, цена; фиксированный пул (Тауматургическая защита); «чистая» характеристика (Колдовство). */
  static #rollFromSpec(actor, r, opts) { return rollFromSpec(actor, r, opts); }

  /** Описание силы — в чат. */
  static async #onPowerToChat(event, target) {
    const { disc, level, name, pathId } = target.dataset;
    let p;
    if (pathId) {
      const it = this.actor.items.get(pathId);
      p = Codex.bloodPath(it.system.discipline, it.name)?.powers.find(x => x.name === name);
    } else if (disc?.startsWith("lore:")) p = Codex.lore(disc.slice(5))?.powers.find(x => x.name === name);
    else p = Codex.discipline(disc)?.powers.find(x => x.name === name && (String(x.level) === level || x.anyLevel));   // anyLevel — взята на 6–9
    if (!p) return;
    const dname = pathId ? this.actor.items.get(pathId).name : disc.startsWith("lore:") ? Codex.lore(disc.slice(5))?.name : Codex.disciplineLabel(disc);
    const r = p.roll ?? {};
    const pool = r.trait1 ? [r.trait1, r.trait2].filter(Boolean).map(x => this.actor.traitLabel(x)).join(" + ") : (r.dice ? `${r.dice}d10` : "");
    ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      content: await itemCardHTML({ kind: "power", typeClass: themeClass(this.actor),
        img: disc?.startsWith("lore:") ? `systems/${SYSTEM_ID}/assets/ui/fallen-sigil.svg` : Codex.disciplineIcon(pathId ? this.actor.items.get(pathId).system.discipline : disc),
        kicker: dname, name: p.name, en: p.en, body: p.html, facts: [
          { label: t("Item.level"), value: ROMAN[(p.anyLevel ? Number(level) : p.level) - 1] ?? p.level },
          { label: t("ItemSheet.Roll"), value: pool },
          r.difficulty && { label: t("Roll.Difficulty"), value: r.difficulty },
          r.blood && { label: t("ItemSheet.Cost"), value: `${r.blood} <i class="fa-solid fa-droplet"></i>`, hot: true },
          r.willpower && { label: t("Willpower"), value: "1", hot: true },
          p.source && { label: t("Item.source"), value: p.source }] })
    });
  }

  /* ── Действия: предметы ─────────────────────────────────────────────── */

  /** Компендий системы (ритуалы и реликвии падших): перетащить нужное на лист. */
  static #onOpenPack(event, target) {
    const pack = game.packs.get(`${SYSTEM_ID}.${target.dataset.pack}`);
    if (!pack) return ui.notifications.warn(t("Sheet.PackMissing"));
    pack.render(true);
    ui.notifications.info(t("Sheet.PackDrag"));
  }

  static async #onItemCreate(event, target) {
    const type = target.dataset.type;
    const [item] = await this.actor.createEmbeddedDocuments("Item", [{
      name: game.i18n.format("DOCUMENT.New", { type: game.i18n.localize(`TYPES.Item.${type}`) }), type,
      img: `systems/${SYSTEM_ID}/assets/icons/${type}.svg`
    }]);
    item?.sheet.render(true);
  }

  static #itemOf(target) { return this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId); }

  static #onItemEdit(event, target) { VtMActorSheet.#itemOf.call(this, target)?.sheet.render(true); }

  static async #onItemDelete(event, target) {
    const item = VtMActorSheet.#itemOf.call(this, target);
    if (!item) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Confirm.DeleteTitle") }, content: `<p>${t("Confirm.Delete", { name: foundry.utils.escapeHTML(item.name ?? "") })}</p>`
    });
    if (ok) await item.delete();
  }

  static async #onItemToggle(event, target) {
    const item = VtMActorSheet.#itemOf.call(this, target);
    const field = target.dataset.field;
    if (item && field) await item.update({ [field]: !foundry.utils.getProperty(item, field) });
  }

  static #onItemChat(event, target) { VtMActorSheet.#itemOf.call(this, target)?.toChat(); }

  /* ── Действия: списки ───────────────────────────────────────────────── */

  static async #onAddSecondary(event, target) {
    const list = foundry.utils.deepClone(this.actor._source.system.secondary);
    list.push({ name: "", group: target.dataset.group ?? "talents", value: 1, specialty: "" });
    await this.actor.update({ "system.secondary": list });
  }
  static async #onRemoveSecondary(event, target) {
    const list = foundry.utils.deepClone(this.actor._source.system.secondary);
    list.splice(Number(target.dataset.index), 1);
    await this.actor.update({ "system.secondary": list });
  }
  static async #onAddBond() {
    const list = foundry.utils.deepClone(this.actor._source.system.bonds ?? []);
    list.push({ name: "", rating: 1, role: "regnant", drinks: 1, last: "" });
    await this.actor.update({ "system.bonds": list });
  }
  /** Узы крови (05): глоток витэ сюзерена и попытка сопротивляться — module/apps/bonds.mjs. */
  static async #onDrinkBond(event, target) {
    const { drinkVitae } = await import("../apps/bonds.mjs");
    return drinkVitae(this.actor, Number(target.dataset.index));
  }
  static #onOpenCoterie() { return openCoterie(this.actor); }
  /** Лист Пути: запись компендиума «Пути Просветления» (шапка, иерархия грехов, описание); нет — текст справочника. */
  /** Переход с Человечности на Путь Просветления в игре (V20, гл. 7). */
  static async #onPathShift() { return (await import("../apps/path-shift.mjs")).openPathShift(this.actor); }

  static async #onOpenPath() {
    const p = Codex.path(this.actor.system.morality?.path);
    if (!p) return;
    const pack = game.packs.get(`${SYSTEM_ID}.enlightenment-paths`);
    const entry = pack?.index.find(e => e.name === p.name);
    if (entry) return (await pack.getDocument(entry._id))?.sheet.render(true);
    return foundry.applications.api.DialogV2.prompt({ window: { title: p.name, icon: "fa-solid fa-book-open" }, classes: ["vtm20", "r-dialog"],
      position: { width: 560 }, content: `<div class="r-path-text">${p.html ?? ""}</div>`, ok: { label: t("Common.Close") }, rejectClose: false });
  }
  /** Жизнь гуля на витэ: неделя ломки, отказ от витэ, галлюцинации, извержение, потеря Дисциплины. */
  static async #onGhoulLife(event, target) {
    const L = await import("../apps/ghoul-life.mjs");
    const fn = { week: L.withdrawalWeek, refuse: L.refuseVitae, hall: L.hallucinations, purge: L.purge, lose: L.loseDiscipline }[target.dataset.op];
    return fn?.(this.actor);
  }
  /** Инфернализм на листе: показать блок Вложений и договоров (или скрыть пустой) — флаг infernal. */
  static async #onInfernalToggle() { return this.actor.setFlag(SYSTEM_ID, "infernal", !this.actor.getFlag(SYSTEM_ID, "infernal")); }
  /** Расстройство: «Сдержать» — 1 Воля, расстройство не проявляется до конца сцены; «Проявилось» — напоминание на сцену. */
  static async #onDerange(event, target) {
    const item = this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (item) return (await import("../apps/derangements.mjs")).derangementScene(this.actor, item, target.dataset.action === "derangeHold");
  }
  static async #onFeedGhoul() { return (await import("../apps/bonds.mjs")).feedGhoul(this.actor); }
  static async #onFeedFrom() {
    const { feedFrom } = await import("../apps/bonds.mjs");
    return feedFrom(this.actor);
  }
  static async #onResistBond(event, target) {
    const { resistBond } = await import("../apps/bonds.mjs");
    return resistBond(this.actor, Number(target.dataset.index));
  }
  /** Винкулум (module/apps/vaulderie.mjs): строка вручную, бросок к стае при создании, Братание, конфликт верностей. */
  static async #onAddVinc() {
    const list = foundry.utils.deepClone(this.actor._source.system.vinculi ?? []);
    list.push({ name: "", rating: 1 });
    await this.actor.update({ "system.vinculi": list });
  }
  static async #onRemoveVinc(event, target) {
    const list = foundry.utils.deepClone(this.actor._source.system.vinculi ?? []);
    list.splice(Number(target.dataset.index), 1);
    await this.actor.update({ "system.vinculi": list });
  }
  static #onPackVinc() { return rollPackVinculi(this.actor); }
  static #onVaulderie() { return openVaulderie(this.actor); }
  static #onVincConflict(event, target) { return loyaltyConflict(this.actor, Number(target.dataset.index)); }
  static async #onRemoveBond(event, target) {
    const list = foundry.utils.deepClone(this.actor._source.system.bonds ?? []);
    list.splice(Number(target.dataset.index), 1);
    await this.actor.update({ "system.bonds": list });
  }
  /** Свернуть или развернуть шкалы — без перерисовки листа, плавно и без подвисаний (module/ui/vitals-fold.mjs). */
  static #onToggleVitals(event, target) {
    this._vitalsClosed = !this._vitalsClosed;
    try { localStorage.setItem("vtm20.vitalsClosed", this._vitalsClosed ? "1" : "0"); } catch { /* приватный режим */ }
    foldVitals(this.element.querySelector(".r-vitals-wrap"), this._vitalsClosed);
    target.dataset.tooltip = t(this._vitalsClosed ? "Sheet.VitalsOpen" : "Sheet.VitalsClose");
  }

  /**
   * Запись из компендиев оборотня (flags.ww) — не отдельным предметом, а ключом в списки листа: Дары, ритуалы, фетиши,
   * шрамы и уродства — оборотню; Чары и образец — духу; Дары и нумины — Родне; силы — Ками и фомору.
   * Тотем ложится на лист котерии (group-sheet.mjs), каэрн — справочная запись.
   */
  async _onDropItem(event, item) {
    // Силы призраков и подменышей (компендии wraith-powers, changeling-powers): flags.pick — вид библиотеки и запись
    const pick = item?.flags?.[SYSTEM_ID]?.pick;
    if (pick) {
      const { PICKS } = await import("../apps/library-picks.mjs");
      if (PICKS[pick.kind]) {
        if (!this.actor.isOwner) return null;
        const res = await PICKS[pick.kind].take(this.actor, pick.id);
        if (res === null) return ui.notifications.warn(game.i18n.format("VTM20.Library.Pick.WrongSheet", { name: item.name }));
        return ui.notifications.info(game.i18n.format("VTM20.Library.Added", { name: item.name }));
      }
    }
    const ww = item?.flags?.[SYSTEM_ID]?.ww;
    if (!ww) return super._onDropItem(event, item);
    if (!this.actor.isOwner) return null;
    const a = this.actor, s = a.system, garou = a.type === "werewolf";
    const add = {
      gift: garou && addGift, rite: garou && addRite, fetish: garou && addFetish, scar: garou && addScar, deformity: garou && addDeformity,
      charm: s.spirit?.on && addCharm, spirit: s.spirit && applySpiritTpl,
      kinGift: s.kinfolk?.on && kinAddGift, numen: s.kinfolk?.on && kinAddNumen,
      kami: s.kami?.on && kamiAdd, fomorPower: s.fomor?.on && fomorAdd, fomorBreed: s.fomor?.on && fomorBreed
    }[ww.kind];
    if (!add) {
      ui.notifications.warn(game.i18n.format(`VTM20.Werewolf.DropNo.${ww.kind === "totem" || ww.kind === "caern" ? ww.kind : "other"}`, { name: item.name }));
      return null;
    }
    return add(a, ww.key);
  }

  /** Перетащили персонажа на «потомки» — он становится потомком этого Сородича. */
  async _onDropActor(event, actor) {
    // вампир на карточку «Домитор» вкладки «Витэ» — домитор и его клан (apps/ghouled.mjs)
    if (event.target?.closest?.("[data-gh-domitor]") && actor?.type === "vampire") return (await import("../apps/ghouled.mjs")).setDomitor(this.actor, actor);
    if (event.target?.closest?.("[data-lin-drop]") && actor && actor.id !== this.actor.id) {
      if (!actor.isOwner) return ui.notifications.warn(t("Lineage.NoRights"));
      await actor.update({ "system.details.sire": this.actor.name });
      ui.notifications.info(t("Lineage.ChildSet", { child: actor.name, sire: this.actor.name }));
      this.render();                                   // поменялся чужой лист — свой перерисовываем сами
      return true;
    }
    return super._onDropActor(event, actor);
  }

  /** Престация (module/apps/boons.mjs): новая услуга в колонку, погасить или вернуть, вычеркнуть. */
  static async #onAddBoon(event, target) { return addBoon(this.actor, target.dataset.dir); }
  static async #onToggleBoon(event, target) { return toggleBoon(this.actor, Number(target.dataset.index)); }
  static async #onRemoveBoon(event, target) { return removeBoon(this.actor, Number(target.dataset.index)); }
  /** Хроника: новое событие в конец списка (по порядку дат). */
  static async #onAddEvent() {
    const list = foundry.utils.deepClone(this.actor._source.system.timeline ?? []);
    list.push({ date: "", text: "" });
    await this.actor.update({ "system.timeline": list });
    this.element.querySelector(".r-tl-row:last-child .r-tl-date")?.focus();
  }
  static async #onRemoveEvent(event, target) {
    const list = foundry.utils.deepClone(this.actor._source.system.timeline ?? []);
    list.splice(Number(target.dataset.index), 1);
    await this.actor.update({ "system.timeline": list });
  }

  static #onOpenXp() { return openXp(this.actor); }
  static async #onAddXp() {
    const s = this.actor._source.system.experience;
    const log = foundry.utils.deepClone(s.log);
    log.unshift({ amount: 1, reason: "", date: new Date().toLocaleDateString("ru-RU") });
    await this.actor.update({ "system.experience.log": log, "system.experience.total": s.total + 1 });
    await this.actor.shareXpWithRetainers(1);
  }
  static async #onRemoveXp(event, target) {
    const s = this.actor._source.system.experience;
    const log = foundry.utils.deepClone(s.log);
    const [row] = log.splice(Number(target.dataset.index), 1);
    const upd = { "system.experience.log": log };
    if (row?.amount > 0) upd["system.experience.total"] = Math.max(0, s.total - row.amount);
    await this.actor.update(upd);
  }

}

// Повтор той же Дисциплины, факта биографии, достоинства или недостатка у персонажа — не добавлять, а предупредить
// (библиотека, перетаскивание из компендия, «Своё» с тем же именем).
const UNIQUE_TYPES = ["discipline", "lore", "background", "merit", "flaw", "derangement", "thaumPath", "ritual", "demonRitual"];
Hooks.on("preCreateItem", (item, data, options, userId) => {
  const actor = item.parent;
  if (!(actor instanceof Actor) || !UNIQUE_TYPES.includes(item.type) || options.allowDuplicate) return;
  const same = actor.items.find(i => i.type === item.type     // новый предмет ещё не в коллекции (а его _id может совпасть при копировании)
    &&(["discipline", "lore"].includes(item.type) ? i.system.key && i.system.key === item.system.key : i.name === item.name)
    && (!["thaumPath", "ritual"].includes(item.type) || i.system.discipline === item.system.discipline));   // один путь бывает в разных школах
  if (!same) return;
  if (userId === game.user.id) ui.notifications.warn(game.i18n.format("VTM20.Sheet.DuplicateItem", { name: same.name }));
  return false;
});
