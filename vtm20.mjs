// vtm20.mjs — точка входа системы «World of Darkness 20E "Kamen&Shamil Edition"».
// Регистрирует модели данных, документы, листы, настройки и обработчики карточек чата.

import { VTM20, SYSTEM_ID, SYSTEM_PATH } from "./module/config.mjs";
import "./module/apps/mage-duel.mjs";   // блок карточки: шаг в сторону, контрмагия, сертамен
import { registerGolconda } from "./module/apps/golconda.mjs";
import { registerMageWeek, mageWeekTick, registerWonderLinks } from "./module/apps/mage-state.mjs";
import { registerDataModels } from "./module/data/models.mjs";
import { Codex } from "./module/data/codex.mjs";
import { getNetworkProfile, idbHasDataKey, clearDataCache, getDataCacheStats } from "./module/data/i18n-data.mjs";
import { VtMActor } from "./module/documents/actor.mjs";
import { VtMItem } from "./module/documents/item.mjs";
import { VtMActorSheet } from "./module/sheets/actor-sheet.mjs";
import { VtMItemSheet } from "./module/sheets/item-sheet.mjs";
import { RollDialog } from "./module/dice/dialog.mjs";
import { rollPool, evaluate, rollDamage, soakAndApply, onChatCardClick } from "./module/dice/roll.mjs";
// окна по первому открытию (dynamic import): ~240 КБ справочников, генераторов и панелей не грузятся при входе в мир
const lazy = (mod, fn) => (...a) => import(mod).then(m => m[fn](...a));
const openCreator = (...a) => { ensureAllLineStyles(); return import("./module/apps/creator.mjs").then(m => { game.vtm20.VtMCreator = m.VtMCreator; return m.openCreator(...a); }); };
const openNpcGenerator = (...a) => { ensureAllLineStyles(); return import("./module/apps/npc-gen.mjs").then(m => m.openNpcGenerator(...a)); };
const openDamageDialog = lazy("./module/apps/damage.mjs", "openDamageDialog");
const openHazard = lazy("./module/apps/hazard.mjs", "openHazard");
const openLibrary = lazy("./module/apps/library.mjs", "openLibrary");
const openLoreSearch = lazy("./module/apps/lore-search.mjs", "openLoreSearch");
const openClans = lazy("./module/apps/clans.mjs", "openClans");
const openBoons = lazy("./module/apps/boons.mjs", "openBoons");
const openDowntime = lazy("./module/apps/downtime.mjs", "openDowntime");
const openSessionXp = lazy("./module/apps/session-xp.mjs", "openSessionXp");
const openSessionPanel = lazy("./module/apps/session-panel.mjs", "openSessionPanel");
const openCourt = lazy("./module/apps/court.mjs", "openCourt");
const openWeb = lazy("./module/apps/web.mjs", "openWeb");
const openLineageTree = lazy("./module/apps/lineage-tree.mjs", "openLineageTree");
const openChronicle = lazy("./module/apps/chronicle.mjs", "openChronicle");
const newSessionAll = lazy("./module/apps/new-session.mjs", "newSessionAll");
import { openHunt, nightfall, endScene, endStory, registerNightTools } from "./module/apps/night.mjs";
import { openSceneNexus, refreshSceneNexus, execSceneTeleport, SceneNexus } from "./module/apps/scene-nexus.mjs";
import { NEXUS_SCOPE } from "./module/constants/scene-nexus.mjs";
import {
  NightCalendar, openCalendar, refreshCalendar, startNightClock, announceTime, registerNightExtras, checkDawn,
  getClock, getDate, stamp, clockBarData, nightPhase, moonPhase, republicanDate, longDate
} from "./module/apps/calendar.mjs";
import { initTopBar, removeTopBar, refreshTopBar, paintClockBar } from "./module/ui/topbar.mjs";
import { registerHud, renderHud } from "./module/ui/hud.mjs";
import { registerCombatTracker } from "./module/ui/combat-tracker.mjs";
import { registerCelerity } from "./module/combat/celerity.mjs";
import { registerTurn, VtmCombat } from "./module/combat/turn.mjs";
import { registerPowerEffectHooks } from "./module/apps/power-effects.mjs";
import { registerTargetPowers } from "./module/apps/target-powers.mjs";
import { registerBloodlines } from "./module/apps/bloodlines.mjs";
import { openAttack, openDefense, registerGrapple } from "./module/combat/combat.mjs";
import { openDiablerie, registerGeneration } from "./module/apps/diablerie.mjs";
import { registerBogatyr } from "./module/apps/bogatyr.mjs";
import { registerHomerulePacks } from "./module/apps/homerules.mjs";
import { registerPackI18n, initPackDict, translatePackText } from "./module/data/pack-i18n.mjs";
import { registerTimers, tickTimers } from "./module/apps/timers.mjs";
import { registerTorpor, checkTorpor } from "./module/apps/torpor.mjs";
import { registerIncome, checkIncome } from "./module/apps/income.mjs";
import { registerTorment } from "./module/apps/torment.mjs";
import { registerZulo } from "./module/apps/zulo.mjs";
import { registerA11y } from "./module/ui/a11y.mjs";
import { registerMoveRuler } from "./module/combat/ruler.mjs";
import { registerSettingsGroups } from "./module/ui/settings-groups.mjs";
import { registerPossession } from "./module/apps/possession.mjs";
import { registerCult } from "./module/apps/cult.mjs";
import { registerExorcist } from "./module/apps/exorcist.mjs";
import { registerHunter } from "./module/apps/hunter.mjs";
import { registerInquisitor } from "./module/apps/inquisitor.mjs";
import { registerCoterie, openCoterie } from "./module/apps/coterie.mjs";
import { registerHandouts, giveHandout } from "./module/apps/handouts.mjs";
import { registerJournalSkin } from "./module/ui/journal-skin.mjs";
import { registerAtlasLinks } from "./module/ui/atlas-links.mjs";
import { registerExtras } from "./module/apps/extras.mjs";
import { registerMasquerade } from "./module/ui/masquerade.mjs";
import { registerStrategy } from "./module/ui/strategy.mjs";
import { registerSepts } from "./module/apps/sept.mjs";
import { registerGarouLog } from "./module/apps/werewolf.mjs";
import { registerRankChallenge } from "./module/apps/werewolf/challenge.mjs";
import { registerKlaives } from "./module/apps/werewolf/fetishes.mjs";
import { CoterieSheet, DomainSheet } from "./module/sheets/group-sheet.mjs";
import { registerSpiritSheet } from "./module/sheets/spirit-sheet.mjs";
import { registerCityMap, openCity, closeCity, toggleCity, cityMap } from "./module/ui/citymap.mjs";
import { registerPause, refreshPause } from "./module/ui/pause.mjs";
import { registerThemes } from "./module/ui/themes.mjs";
import { registerDemonHooks } from "./module/apps/torment.mjs";
import { registerSounds } from "./module/ui/sounds.mjs";
import { registerHintFold } from "./module/ui/hint-fold.mjs";
import { registerTooltipTidy } from "./module/ui/tooltip-tidy.mjs";
import { registerStyleLoader, syncEraStyles, syncWorldLineStyles, ensureLineStyles, ensureAllLineStyles, loadedStyleStats } from "./module/ui/style-loader.mjs";
import * as Money from "./module/data/money.mjs";
import { EditionsConfig, migrateEditions } from "./module/apps/editions-config.mjs";
import { CurrencyConfig } from "./module/apps/currency-config.mjs";

/* ── init ──────────────────────────────────────────────────────────────── */

Hooks.once("init", () => {
  console.log("VTM20 | Liberté · Égalité · Éternité — инициализация системы V20");

  CONFIG.VTM20 = VTM20;
  game.vtm20 = {
    config: VTM20, codex: Codex,
    rollPool, evaluate, rollDamage, soakAndApply, openDamageDialog, RollDialog, openCreator,
    openHunt, nightfall, endScene, endStory, openAttack, openDefense, openHazard, openDiablerie, renderHud,
    openLibrary, openNpcGenerator, openClans, openLoreSearch, myNight: () => import("./module/apps/night.mjs").then(x => x.myNight()), openAtlas: (line, key) => { ensureLineStyles(line); return import("./module/apps/atlas.mjs").then(x => x.openAtlas(line, key)); },
    openWorkshop: (actor, mode) => import("./module/apps/thaum-workshop.mjs").then(x => x.openWorkshop(actor, mode)), openBoons, openDowntime, openSessionXp, openSessionPanel, newSession: newSessionAll, openCourt, openWeb, openLineageTree, openCoterie, openChronicle, giveHandout, money: Money, openCity, closeCity, toggleCity, cityMap, packI18n: { load: initPackDict, translate: translatePackText },
    openSceneNexus, openCalendar, announceTime, getClock, getDate, stamp, clockBarData, nightPhase, moonPhase, republicanDate, longDate,
    net: { profile: getNetworkProfile, clearCache: clearDataCache, stats: getDataCacheStats, styles: loadedStyleStats },
    apps: { SceneNexus, NightCalendar }
  };

  CONFIG.Actor.documentClass = VtMActor;
  CONFIG.Item.documentClass = VtMItem;
  registerDataModels();

  CONFIG.Actor.trackableAttributes = {
    vampire: { bar: ["health", "blood", "willpower"], value: ["morality.value", "generation"] },
    ghoul:   { bar: ["health", "blood", "willpower"], value: ["morality.value"] },
    mortal:  { bar: ["health", "willpower"], value: ["morality.value"] },
    hunter:  { bar: ["health", "willpower"], value: ["hunter.conviction", "inquisitor.piety", "inquisitor.conviction"] },
    mage:    { bar: ["health", "willpower"], value: ["mage.arete", "mage.quintessence", "mage.paradox"] },
    werewolf: { bar: ["health", "willpower", "werewolf.rage", "werewolf.gnosis"], value: ["werewolf.rank"] },
    demon:   { bar: ["health", "willpower", "faith"], value: ["torment.permanent"] },
    wraith:  { bar: ["health", "willpower", "wraith.pathos"], value: ["wraith.shadow.angst"] },
    changeling: { bar: ["health", "willpower", "changeling.glamour"], value: ["changeling.banality.permanent"] },
    creature: { bar: ["health", "blood", "willpower"], value: [] },
    spirit:  { bar: ["spirit.essence", "spirit.rage", "spirit.gnosis"], value: ["spirit.willpower"] }
  };
  CONFIG.Actor.typeIcons = { vampire: "fa-solid fa-droplet", ghoul: "fa-solid fa-hand-holding-droplet", mortal: "fa-solid fa-user", creature: "fa-solid fa-paw", spirit: "fa-solid fa-ghost", demon: "fa-solid fa-fire-flame-curved", hunter: "fa-solid fa-crosshairs", mage: "fa-solid fa-hat-wizard", werewolf: "fa-solid fa-moon", wraith: "fa-solid fa-skull", changeling: "fa-solid fa-wand-sparkles",
    coterie: "fa-solid fa-people-roof", domain: "fa-solid fa-city" };
  CONFIG.Item.typeIcons = {
    discipline: "fa-solid fa-eye", thaumPath: "fa-solid fa-book-skull", ritual: "fa-solid fa-pentagram", power: "fa-solid fa-hand-sparkles",
    lore: "fa-solid fa-fire", lorePower: "fa-solid fa-fire-flame-curved", demonRitual: "fa-solid fa-scroll", relic: "fa-solid fa-gem", investment: "fa-solid fa-handshake-slash", wonder: "fa-solid fa-star",
    background: "fa-solid fa-landmark", merit: "fa-solid fa-plus", flaw: "fa-solid fa-minus",
    derangement: "fa-solid fa-brain", weapon: "fa-solid fa-khanda", armor: "fa-solid fa-shield-halved", gear: "fa-solid fa-briefcase"
  };

  // Инициатива V20: 1d10 + Ловкость + Смекалка − штраф за раны (04)
  CONFIG.Combat.initiative = { formula: "1d10 + @initiative", decimals: 0 };
  // Ход боя V20: ничья по инициативе — выше показатель (combat/turn.mjs)
  CONFIG.Combat.documentClass = VtmCombat;
  // Свой маркер хода вокруг жетона: готическое кольцо цвета крови; медленное вращение с «дыханием»
  CONFIG.Combat.fallbackTurnMarker = `systems/${SYSTEM_ID}/assets/icons/turn-marker.svg`;
  CONFIG.Combat.settings?.addTurnMarkerAnimation?.("vtm20-blood", { label: "VTM20.TurnMarker.Blood", config: { spin: 3, pulse: { speed: 16, min: 0.96, max: 1.04 } } });

  // Состояния V20 / Мира Тьмы на токенах (04, 05) — впереди стандартных
  const S = id => `VTM20.Status.${id}`;
  const ST_ICON = n => `systems/${SYSTEM_ID}/assets/icons/status/${n}.svg`;
  CONFIG.statusEffects = [
    { id: "r-stunned", name: S("stunned"), img: "icons/svg/daze.svg" },
    { id: "r-prone", name: S("prone"), img: "icons/svg/falling.svg" },
    { id: "r-held", name: S("held"), img: "icons/svg/net.svg" },
    { id: "r-staked", name: S("staked"), img: "icons/svg/thrust.svg" },
    { id: "r-frenzy", name: S("frenzy"), img: "icons/svg/blood.svg" },
    { id: "r-harano", name: S("harano"), img: "icons/svg/downgrade.svg" },
    { id: "r-rotschreck", name: S("rotschreck"), img: "icons/svg/terror.svg" },
    { id: "r-rapture", name: S("rapture"), img: "icons/svg/aura.svg" },
    // Видимость жизни / Румянец жизни (V20, гл. 5; V20 Dark Ages) — до конца сцены
    { id: "r-lifelike", name: S("lifelike"), img: ST_ICON("blush") },
    { id: "r-torpor", name: S("torpor"), img: "icons/svg/sleep.svg" },
    // призрак в Испытании (Wraith 20, гл. 6) — до исхода броска выхода
    { id: "r-harrowing", name: S("harrowing"), img: "icons/svg/skull.svg" },
    // фирменные состояния Мира Тьмы со своими знаками
    { id: "r-obfuscate", name: S("obfuscate"), img: ST_ICON("obfuscate") },
    { id: "r-hungry", name: S("hungry"), img: ST_ICON("hungry") },
    { id: "r-blood-bond", name: S("bloodBond"), img: ST_ICON("blood-bond") },
    { id: "r-possessed", name: S("possessed"), img: ST_ICON("possessed") },
    { id: "r-warded", name: S("warded"), img: ST_ICON("warded") },
    { id: "r-bedlam", name: S("bedlam"), img: ST_ICON("bedlam") },
    { id: "r-delirium", name: S("delirium"), img: ST_ICON("delirium") },
    ...CONFIG.statusEffects.filter(e => !["stun", "prone", "restrain", "sleep", "fear"].includes(e.id))
  ];

  // Шрифты эпохи: в редакторах и рисунках на сцене. Файлы подключает CSS системы (styles/r-core.css, @font-face) —
  // здесь только имена (fonts: [] — «шрифт уже есть»). С адресами Foundry скачивал те же ~1,3 МБ второй раз, параллельно
  // с CSS, и ждал их до готовности мира (замер загрузки: каждый файл — по два запроса)
  Object.assign(CONFIG.fontDefinitions, {
    Prata: { editor: true, fonts: [] }, Forum: { editor: true, fonts: [] }, "Old Standard": { editor: true, fonts: [] },
    "IM Fell": { editor: true, fonts: [] }, "Marck Script": { editor: true, fonts: [] }
  });

  const { Actors, Items } = foundry.documents.collections;
  Actors.unregisterSheet("core", foundry.appv1.sheets.ActorSheet);
  Actors.registerSheet(SYSTEM_ID, VtMActorSheet, { makeDefault: true, label: "VTM20.Sheets.Actor",
    types: ["vampire", "ghoul", "mortal", "creature", "demon", "hunter", "werewolf", "mage", "wraith", "changeling"] });
  // котерия и домен — свои листы (module/sheets/group-sheet.mjs)
  Actors.registerSheet(SYSTEM_ID, CoterieSheet, { makeDefault: true, label: "VTM20.Sheets.Coterie", types: ["coterie"] });
  Actors.registerSheet(SYSTEM_ID, DomainSheet, { makeDefault: true, label: "VTM20.Sheets.Domain", types: ["domain"] });
  registerSpiritSheet();
  Items.unregisterSheet("core", foundry.appv1.sheets.ItemSheet);
  Items.registerSheet(SYSTEM_ID, VtMItemSheet, { makeDefault: true, label: "VTM20.Sheets.Item" });
  registerExtras();

  registerSettings();
  registerNightExtras();
  registerMageWeek();
  registerGolconda();
  registerWonderLinks();
  registerTimers();
  registerTorpor();
  registerIncome();
  registerTorment();
  registerZulo();
  registerBogatyr();
  registerHomerulePacks();
  registerSettingsGroups();
  registerPossession();
  registerCult();
  registerExorcist();
  registerHunter();
  registerInquisitor();
  registerCoterie();
  registerHandouts();
  registerJournalSkin();
  registerAtlasLinks();
  registerHelpers();
  registerNightTools();
  registerHud();
  // горячая клавиша единого поиска по справочникам и автообновление открытой панели сессии (без раннего импорта окон)
  game.keybindings.register(SYSTEM_ID, "loreSearch", {
    name: "VTM20.LoreSearch.Key", editable: [{ key: "KeyK", modifiers: ["Control"] }],
    onDown: () => { openLoreSearch(); return true; }
  });
  const redrawSessionPanel = foundry.utils.debounce(() => foundry.applications.instances.get("r-session-panel")?.render(), 250);
  for (const h of ["updateActor", "createToken", "deleteToken", "updateToken", "createActiveEffect", "deleteActiveEffect", "canvasReady", "updateScene"])
    Hooks.on(h, () => { if (foundry.applications.instances.get("r-session-panel")) redrawSessionPanel(); });
  registerCombatTracker();
  registerCelerity();
  registerTurn();
  registerGrapple();
  registerMoveRuler();   // линейка жетона по зонам шаг / трусца / бег (combat/ruler.mjs)
  registerPowerEffectHooks();
  registerTargetPowers();
  registerBloodlines();
  registerCityMap();
  registerMasquerade();
  registerStrategy();
  registerSepts();
  registerGarouLog();
  registerRankChallenge();
  registerKlaives();
  registerGeneration();
  game.settings.register(SYSTEM_ID, "npcPresets", { scope: "world", config: false, type: Array, default: [] });   // заготовки генератора (apps/npc-gen.mjs)
  registerPause();
  registerThemes();
  registerDemonHooks();
  registerSounds();
  registerHintFold();
  registerTooltipTidy();
  registerStyleLoader();
  foundry.applications.handlebars.loadTemplates({
    rDots: `${SYSTEM_PATH}/templates/actor/parts/dots.hbs`,
    rGhouled: `${SYSTEM_PATH}/templates/actor/parts/ghouled.hbs`,
    rDiscBody: `${SYSTEM_PATH}/templates/actor/parts/disciplines-body.hbs`,
    rPower: `${SYSTEM_PATH}/templates/actor/parts/power.hbs`,
    rItemHead: `${SYSTEM_PATH}/templates/item/parts/head.hbs`,
    rItemRoll: `${SYSTEM_PATH}/templates/item/parts/roll.hbs`,
    rItemGhost: `${SYSTEM_PATH}/templates/item/parts/ghost.hbs`,
    rItemThaum: `${SYSTEM_PATH}/templates/item/parts/thaum.hbs`,
    crAddDisc: `${SYSTEM_PATH}/templates/apps/parts/creator-add-disc.hbs`,
    crExtraDisc: `${SYSTEM_PATH}/templates/apps/parts/creator-extra-disc.hbs`
  });
  foundry.applications.handlebars.loadTemplates([
    `${SYSTEM_PATH}/templates/apps/nexus.hbs`, `${SYSTEM_PATH}/templates/apps/nexus-card.hbs`,
    `${SYSTEM_PATH}/templates/apps/calendar.hbs`, `${SYSTEM_PATH}/templates/chat/time-card.hbs`
  ]);
});

Hooks.once("i18nInit", () => {
  registerPackI18n();
});

Hooks.once("setup", () => {
  ensureStyles(["styles/r-foundry.css", "styles/r-hud.css", "styles/r-city.css", "styles/r-pause.css"]);
  document.body.classList.toggle("r-skin", game.settings.get(SYSTEM_ID, "uiSkin"));
  document.body.classList.toggle("r-theme-light", game.settings.get(SYSTEM_ID, "sheetTheme") === "light");
  document.body.classList.toggle("r-da-gold", game.settings.get(SYSTEM_ID, "daStyle") === "gold");   // стиль Тёмных веков
  document.body.classList.toggle("r-era-dark-ages", game.settings.get(SYSTEM_ID, "era") === "darkAges");   // тема эпохи: styles/r-dark-ages.css
  syncEraStyles();   // условные стили Тёмных веков грузятся только при era === "darkAges"
});

// Список игроков: «[Ведущий]» или «[персонаж]» из имени — отдельной подписью, без скобок
Hooks.on("renderPlayers", (app, html) => {
  if (!document.body.classList.contains("r-skin")) return;
  for (const el of html.querySelectorAll(".player-name")) {
    const m = el.textContent.match(/^(.*\S)\s\[(.+)\]$/);
    if (!m) continue;
    const tag = document.createElement("span");
    tag.className = "r-pl-tag";
    tag.textContent = m[2];
    el.textContent = m[1];
    el.append(tag);
  }
});

Hooks.once("ready", async () => {
  migrateEditions();          // «Контент из Dark Ages» → «Редакции и источники» (один раз, рассказчик)
  syncWorldLineStyles();      // условные стили линеек (styles/types/*.css) — только для видов существ в мире
  // объём капель крови на листе и в худе: общий градиент, на него ссылается CSS (fill: url(#r-gloss-blood))
  if (!document.getElementById("r-gloss-blood")) document.body.insertAdjacentHTML("beforeend",
    `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><linearGradient id="r-gloss-blood" x1=".15" y1="0" x2=".85" y2="1">`
    + `<stop offset="0" stop-color="#ee7a80"/><stop offset=".3" stop-color="#b8262d"/><stop offset=".72" stop-color="#7a1016"/><stop offset="1" stop-color="#36070a"/>`
    + `</linearGradient></defs></svg>`);
  // кнопки системы с клавиатуры и для дикторов (module/ui/a11y.mjs) — после загрузки перевода
  registerA11y();
  // маркер хода системы — по умолчанию один раз (рассказчик может сменить в настройках трекера боя)
  if (game.user.isGM && !game.settings.get(SYSTEM_ID, "turnMarkerSet")) {
    try {
      const cfg = foundry.utils.deepClone(game.settings.get("core", "combatTrackerConfig"));
      if (!cfg.turnMarker?.src && (cfg.turnMarker?.animation ?? "spin") === "spin") {
        cfg.turnMarker = { ...(cfg.turnMarker ?? {}), enabled: true, animation: "vtm20-blood" };
        await game.settings.set("core", "combatTrackerConfig", cfg);
      }
      await game.settings.set(SYSTEM_ID, "turnMarkerSet", true);
    } catch (e) { console.warn("VTM20 | маркер хода", e); }
  }
  // один раз в мире: жетоны персонажей связаны с актёрами (новые актёры — сразу, documents/actor.mjs);
  // и у уже поставленных на сцену; существа-статисты остаются копиями
  if (game.users.activeGM?.isSelf && !game.settings.get(SYSTEM_ID, "tokenLinkAll")) {
    try {
      const pcs = game.actors.filter(a => !["creature", "spirit", "coterie", "domain"].includes(a.type));
      const proto = pcs.filter(a => !a.prototypeToken.actorLink).map(a => ({ _id: a.id, "prototypeToken.actorLink": true }));
      if (proto.length) await Actor.updateDocuments(proto);
      for (const sc of game.scenes) {
        const tk = sc.tokens.filter(t => !t.actorLink && pcs.some(a => a.id === t.actorId)).map(t => ({ _id: t.id, actorLink: true }));
        if (tk.length) await sc.updateEmbeddedDocuments("Token", tk);
      }
      await game.settings.set(SYSTEM_ID, "tokenLinkAll", true);
    } catch (e) { console.warn("VTM20 | связь жетонов", e); }
  }
  // старт ждёт только оглавление справочника и линии, которые в мире есть (Codex.worldLines: в мире одних вампиров — без
  // оборотней, магов, призраков… ~4,7 МБ данных). В режиме Radmin VPN (26.x / удалённый HTTP) не качаем неиспользуемые
  // линейки в фоне при входе (они подгрузятся по требованию при открытии мастера/библиотеки и сохранятся в IndexedDB),
  // а тексты сил и ритуалов прогреваем бережно со случайным разбросом, чтобы 5 игроков не забивали канал ведущего разом.
  await Codex.load({ texts: false, lines: Codex.worldLines() });
  const netProf = getNetworkProfile();
  const idle = (f, delay = 2500) => setTimeout(() => (window.requestIdleCallback ?? (g => setTimeout(g, 0)))(f, { timeout: 4000 }), delay);
  if (netProf.deferUnusedLines) {
    const textsCached = (await idbHasDataKey("base:disciplines-text")) && (await idbHasDataKey("base:rituals-text"));
    const jitter = textsCached ? 1800 : (game.user.isGM ? 3500 : Math.round(6000 + Math.random() * 10000));
    idle(() => Codex.loadTexts().catch(e => console.error("VTM20 | догрузка текстов справочника:", e)), jitter);
  } else {
    idle(() => Codex.load({ texts: false }).catch(e => console.error("VTM20 | догрузка линий справочника:", e))
      .finally(() => idle(() => Codex.loadTexts().catch(e => console.error("VTM20 | догрузка текстов справочника:", e)))));
  }
  // черты апокалиптической формы считаются по справочнику — пересчитать падших в форме, загруженных до него
  for (const a of game.actors.filter(x => x.type === "demon" && x.system.apocalyptic)) a.reset();
  // и Фера и метисы с уродствами: поправки их форм и уродств тоже из справочника
  for (const a of game.actors.filter(x => x.type === "werewolf" && (x.system.werewolf?.fera || x.system.werewolf?.deformities?.length))) a.reset();
  // до миграции: она запишет новую версию, а старый мир узнаём по старой
  if (await keepParis()) return;
  await migrateWorld();
  // старые миры: записи на листах со старыми текстами — предложить обновить из справочника (раз на версию)
  import("./module/apps/codex-refresh.mjs").then(m => m.offerWorldRefresh()).catch(e => console.error(e));
  // Нексус вместо ленты сцен и ночные часы (порт из vtm5e-kamen-edition)
  const mountPanels = () => { if (game.settings.get(SYSTEM_ID, "nexusNav")) initTopBar(); };
  mountPanels();
  Hooks.on("canvasReady", mountPanels);
  startNightClock(() => { foundry.applications.instances.get("r-calendar")?._paintClock?.(); paintClockBar(); checkDawn(); tickTimers(); checkTorpor(); checkIncome(); mageWeekTick(); });
  checkIncome();   // запомнить месяц сразу (иначе при стоящих часах первая смена месяца не платила)
  warmTemplates();
});

/**
 * Прогрев шаблонов. Handlebars компилирует шаблон при первом показе, и первое за сессию открытие листа подвисало на
 * четверть секунды. Делаем это заранее, по одному шаблону в простое браузера: загрузить, один раз прогнать вхолостую.
 */
function warmTemplates() {
  const netProf = getNetworkProfile();
  const idle = window.requestIdleCallback ? fn => window.requestIdleCallback(fn, { timeout: 3000 }) : fn => setTimeout(fn, 250);
  const files = [
    ...["tabs", "header", "vitals", "traits", "disciplines", "effects", "advantages", "gear", "bio", "foot", "gate",
      { vampire: [], ghoul: [], mortal: [], hunter: ["edges"], mage: ["spheres"], werewolf: ["gifts"], demon: ["lores"], wraith: ["arcanoi"], changeling: ["arts"] }]
      .flatMap(x => typeof x === "string" ? [x] : [...new Set(game.actors.map(a => a.type))].flatMap(type => x[type] ?? [])).map(f => `templates/actor/${f}.hbs`),
    "templates/dice/roll-dialog.hbs", "templates/chat/roll-card.hbs",
    ...(netProf.radmin ? [] : ["templates/apps/creator.hbs", "templates/apps/library.hbs"])
  ];
  const dry = fn => { try { fn({}, { allowProtoMethodsByDefault: true, allowProtoPropertiesByDefault: true }); } catch (e) { /* пустой контекст — шаблону нечего рисовать */ } };
  const step = async () => {
    const f = files.shift();
    if (!f) { for (const p of ["rDots", "rPower"]) { const fn = Handlebars.partials[p]; if (typeof fn === "function") dry(fn); } return; }
    try { dry(await foundry.applications.handlebars.getTemplate(`${SYSTEM_PATH}/${f}`)); } catch (e) { /* шаблона нет — откроется как обычно */ }
    if (netProf.radmin) setTimeout(() => idle(step), 120);
    else idle(step);
  };
  const startDelay = netProf.radmin ? Math.round(5000 + Math.random() * 6000) : 2500;
  setTimeout(() => idle(step), startDelay);
}

/* ── Нексус: перенос токенов через флаги User ──────────────────────────── */

Hooks.on("updateUser", async (user, changes) => {
  try { refreshSceneNexus(); } catch (e) {}
  try {
    const req = foundry.utils.getProperty(changes, `flags.${NEXUS_SCOPE}.nexusReq`);
    if (req && game.user === game.users.activeGM) {
      await user.unsetFlag(NEXUS_SCOPE, "nexusReq");
      await execSceneTeleport({
        fromSceneId: req.fromSceneId, toSceneId: req.toSceneId, tokenIds: req.tokenIds,
        preserveCoords: !!req.preserveCoords, alpha: req.alpha, bypassOpen: !!req.bypassOpen
      }, user);
    }
    const goto = foundry.utils.getProperty(changes, `flags.${NEXUS_SCOPE}.nexusGoto`);
    if (goto && user.id === game.user.id) {
      await game.user.unsetFlag(NEXUS_SCOPE, "nexusGoto");
      if (goto.toSceneId) { try { await game.scenes.get(goto.toSceneId)?.view(); } catch (e) {} }
      if (goto.msg) ui.notifications?.[goto.msg.kind === "error" ? "error" : goto.msg.kind === "info" ? "info" : "warn"](goto.msg.text);
    }
  } catch (e) { console.error("VTM20 | Нексус updateUser:", e); }
});
Hooks.on("controlToken", () => refreshSceneNexus());
Hooks.on("updateScene", () => refreshSceneNexus());
Hooks.on("canvasReady", () => refreshSceneNexus());
Hooks.on("renderPlayerList", () => refreshSceneNexus());

/* ── Инструменты сцены: нексус и ночные часы ───────────────────────────── */

Hooks.on("getSceneControlButtons", controls => {
  const isGM = !!game.user?.isGM;
  const tools = {
    "r-nexus": { name: "r-nexus", title: "VTM20.Nexus.Title", icon: "fa-solid fa-diagram-project", order: 1, visible: true, button: true, onChange: () => openSceneNexus() },
    "r-calendar": { name: "r-calendar", title: "VTM20.Calendar.Title", icon: "fa-solid fa-moon", order: 2, visible: isGM, button: true, onChange: () => openCalendar() },
    "r-npc": { name: "r-npc", title: "VTM20.NpcGen.Title", icon: "fa-solid fa-users-viewfinder", order: 3, visible: isGM, button: true, onChange: () => openNpcGenerator() },
    "r-court": { name: "r-court", title: "VTM20.Court.Title", icon: "fa-solid fa-crown", order: 4, visible: true, button: true, onChange: () => openCourt() },
    "r-web": { name: "r-web", title: "VTM20.Web.Title", icon: "fa-solid fa-circle-nodes", order: 5, visible: true, button: true, onChange: () => openWeb() },
    "r-lineage": { name: "r-lineage", title: "VTM20.LineageTree.Title", icon: "fa-solid fa-sitemap", order: 12, visible: true, button: true, onChange: () => openLineageTree() },
    "r-chronicle": { name: "r-chronicle", title: "VTM20.Chronicle.Tool", icon: "fa-solid fa-book-open", order: 7, visible: isGM, button: true, onChange: () => openChronicle() },
    "r-newsession": { name: "r-newsession", title: "VTM20.NewSession.Title", icon: "fa-solid fa-hourglass-start", order: 8, visible: isGM, button: true, onChange: () => newSessionAll() },
    "r-xp": { name: "r-xp", title: "VTM20.SessionXp.Title", icon: "fa-solid fa-star", order: 6, visible: isGM, button: true, onChange: () => openSessionXp() },
    "r-session": { name: "r-session", title: "VTM20.Session.Title", icon: "fa-solid fa-table-list", order: 0, visible: isGM, button: true, onChange: () => openSessionPanel() },
    // все справочники одним окном: плитки и поиск сразу по всем (Ctrl+K)
    "r-lore": { name: "r-lore", title: "VTM20.LoreSearch.Title", icon: "fa-solid fa-book-atlas", order: 10, visible: true, button: true, onChange: () => openLoreSearch() },
    // сражение Тёмных веков (Tome of Secrets, «Средневековая война»): цели сторон, отряды, долгие ходы
    "r-battle": { name: "r-battle", title: "VTM20.Battle.Title", icon: "fa-solid fa-chess-board", order: 11, visible: isGM && VTM20.isDarkAges(), button: true,
      onChange: () => import("./module/apps/battle.mjs").then(x => x.openBattle()) },
    "r-thaum": { name: "r-thaum", title: "VTM20.Artifact.Title", icon: "fa-solid fa-staff-snake", order: 9, visible: isGM, button: true,
      onChange: () => import("./module/apps/thaum-workshop.mjs").then(x => x.openWorkshop()) }
  };
  const group = { name: "vtm20", title: "VTM20.Controls.Title", icon: "fa-solid fa-landmark-flag", order: 99, visible: true, tools, onChange: () => {} };
  if (Array.isArray(controls)) controls.push({ ...group, tools: Object.values(tools).map(t => ({ ...t, onClick: t.onChange, onChange: undefined })) });
  else controls[group.name] = group;
});

/**
 * Разовые миграции данных мира (только рассказчик).
 * 0.2.0 — «клановость» Дисциплин считается по клану на лету: старые автоматические
 * отметки inClan снимаются, иначе после смены клана лишние Дисциплины оставались клановыми.
 */
/**
 * Париж 1789 года (план, места, секции, пятна крови, свеча, влияние, Собрание, катакомбы) с 0.8.0 живёт в модуле
 * vtm20e-kamen-city. В мирах, созданных раньше, всё должно остаться как было: рассказчику модуль включается сам,
 * один раз. Новый мир получает пустой «Город». Нет модуля — предупреждение, данные мира целы и вернутся с модулем.
 * @returns {Promise<boolean>} true — включили модуль и перезагружаем мир
 */
const CITY_MODULE = "vtm20e-kamen-city";
async function keepParis() {
  if (!game.user.isGM) return false;
  let state = game.settings.get(SYSTEM_ID, "cityParis");
  if (!state) {
    const done = game.settings.get(SYSTEM_ID, "migrated") || "0.0.0";
    state = done !== "0.0.0" && foundry.utils.isNewerVersion("0.8.0", done) ? "pending" : "new";
    await game.settings.set(SYSTEM_ID, "cityParis", state);
  }
  if (state !== "pending") return false;
  const mod = game.modules.get(CITY_MODULE);
  if (mod?.active) { await game.settings.set(SYSTEM_ID, "cityParis", "on"); return false; }
  if (!mod) {
    ui.notifications.warn(game.i18n.localize("VTM20.City.ParisMissing"));
    return false;
  }
  const cfg = foundry.utils.deepClone(game.settings.get("core", "moduleConfiguration"));
  cfg[CITY_MODULE] = true;
  await game.settings.set("core", "moduleConfiguration", cfg);
  await game.settings.set(SYSTEM_ID, "cityParis", "on");
  ui.notifications.info(game.i18n.localize("VTM20.City.ParisEnabled"));
  game.socket.emit("reload");
  foundry.utils.debouncedReload();
  return true;
}

async function migrateWorld() {
  if (!game.user.isGM) return;
  const done = game.settings.get(SYSTEM_ID, "migrated") || "0.0.0";
  if (!foundry.utils.isNewerVersion(game.system.version, done)) return;
  let changed = false;
  // 0.2.0: «клановость» Дисциплин считается на лету — снять сохранённые флаги
  if (foundry.utils.isNewerVersion("0.2.0", done)) {
    for (const a of game.actors) {
      const upd = a.items.filter(i => i.type === "discipline" && i.system.inClan).map(i => ({ _id: i.id, "system.inClan": false }));
      if (upd.length) { await a.updateEmbeddedDocuments("Item", upd); changed = true; }
    }
  }
  // 0.3.0: Дисциплины, пути и ритуалы — жетон со знаком своей Дисциплины вместо общего значка
  if (foundry.utils.isNewerVersion("0.3.0", done)) {
    const generic = ["discipline", "path", "ritual"].map(n => `${SYSTEM_PATH}/assets/icons/${n}.svg`);
    const iconFor = i => {
      const key = i.type === "discipline" ? i.system.key : ["thaumPath", "ritual"].includes(i.type) ? i.system.discipline : null;
      if (!key || !generic.includes(i.img)) return null;
      const img = Codex.disciplineIcon(key);
      return img === i.img ? null : img;
    };
    for (const a of game.actors) {
      const upd = a.items.map(i => ({ i, img: iconFor(i) })).filter(x => x.img).map(x => ({ _id: x.i.id, img: x.img }));
      if (upd.length) { await a.updateEmbeddedDocuments("Item", upd); changed = true; }
    }
    const world = game.items.map(i => ({ i, img: iconFor(i) })).filter(x => x.img).map(x => ({ _id: x.i.id, img: x.img }));
    if (world.length) { await Item.updateDocuments(world); changed = true; }
    // Компендиумы системы, собранные до жетонов: поправить значки через Foundry
    // (файлы открытого компендиума скрипт сборки не трогает)
    for (const pack of game.packs.filter(p => p.metadata.packageType === "system" && p.metadata.packageName === SYSTEM_ID && p.documentName === "Item")) {
      try {
        const docs = await pack.getDocuments();
        const upd = docs.map(i => ({ i, img: iconFor(i) })).filter(x => x.img).map(x => ({ _id: x.i.id, img: x.img }));
        if (!upd.length) continue;
        const wasLocked = pack.locked;
        if (wasLocked) await pack.configure({ locked: false });
        await Item.updateDocuments(upd, { pack: pack.collection });
        if (wasLocked) await pack.configure({ locked: true });
        changed = true;
      } catch (e) { console.warn(`VTM20 | Не удалось обновить значки в ${pack.collection}`, e); }
    }
  }
  // 0.6.1: вместо картинок из библиотеки Foundry (их ставила 0.6.0) — свои значки системы
  if (foundry.utils.isNewerVersion("0.6.1", done)) {
    const { restoreSystemIcons } = await import("./module/data/icons.mjs");
    if (await restoreSystemIcons()) changed = true;
  }
  // Знания и призывы падших, ритуалы и реликвии — свои значки вместо общих (жетон Дисциплины, ритуал, снаряжение)
  const ICONS = { lore: "lore", lorePower: "lorePower", demonRitual: "demonRitual", relic: "relic" };
  const OLD = ["discipline", "ritual", "gear"].map(n => `systems/${SYSTEM_ID}/assets/icons/${n}.svg`);
  for (const a of game.actors) {
    const upd = a.items.filter(i => ICONS[i.type] && OLD.includes(i.img)).map(i => ({ _id: i.id,
      img: `systems/${SYSTEM_ID}/assets/icons/${Codex.lore(i.system.key ?? i.system.lore)?.dark ? "darkLore" : ICONS[i.type]}.svg` }));
    if (upd.length) { await a.updateEmbeddedDocuments("Item", upd); changed = true; }
  }
  // Ритуалы у персонажей и в мире — текст по разделам справочника (описание, компоненты, эффект, прочие разделы, источник);
  // трогаем только ритуалы без разделов, чьё имя есть в справочнике своей школы
  {
    const { hasParts, ritualFields } = await import("./module/data/ritual-text.mjs");
    const fresh = i => {
      if (i.type !== "ritual" || hasParts(i.system)) return null;
      const r = Codex.rituals[i.system.discipline]?.rituals?.find(x => x.name === i.name && x.parts);
      return r ? Object.fromEntries(Object.entries(ritualFields(r)).map(([k, v]) => [`system.${k}`, v])) : null;
    };
    for (const a of game.actors) {
      const upd = a.items.map(i => ({ i, u: fresh(i) })).filter(x => x.u).map(x => ({ _id: x.i.id, ...x.u }));
      if (upd.length) { await a.updateEmbeddedDocuments("Item", upd); changed = true; }
    }
    const world = game.items.map(i => ({ i, u: fresh(i) })).filter(x => x.u).map(x => ({ _id: x.i.id, ...x.u }));
    if (world.length) { await Item.updateDocuments(world); changed = true; }
  }
  // Папка компендиев вампиров: Foundry создал её по первому манифесту («VTM20 «Liberté»») и сам не переименовывает
  for (const f of game.folders.filter(f => f.type === "Compendium" && f.name === "VTM20 «Liberté»")) {
    await f.update({ name: "Vampire: The Masquerade" }); changed = true;
  }
  if (foundry.utils.isNewerVersion(game.system.version, done) || changed) {
    await game.settings.set(SYSTEM_ID, "migrated", game.system.version);
    console.log("VTM20 | Миграция данных мира до", game.system.version);
  }
}

/* ── Карточки чата ─────────────────────────────────────────────────────── */

Hooks.on("renderChatMessageHTML", (message, html) => {
  // Бросок инициативы трекера — карточкой системы: имя, итог, кость и прибавка (вместо «rolls for initiative!» и формулы)
  if (message.flags?.core?.initiativeRoll && message.rolls?.[0] && message.isContentVisible) {
    const r = message.rolls[0], die = r.dice?.[0]?.results?.[0]?.result ?? "", mod = r.total - (Number(die) || 0);
    const actor = ChatMessage.getSpeakerActor(message.speaker);
    const box = html.querySelector(".message-content");
    if (box) box.innerHTML = `<div class="r-roll-card r-init-card"><header class="r-card-head">${actor?.img ? `<img class="r-card-img" src="${foundry.utils.escapeHTML(actor.img)}" alt="">` : ""}<div class="r-card-titles"><span class="r-card-title">${game.i18n.localize("VTM20.Sheet.Initiative")}</span><span class="r-card-sub">${foundry.utils.escapeHTML(message.speaker.alias ?? actor?.name ?? "")}</span></div><span class="r-card-pool"><b>${r.total}</b></span></header><div class="r-dice-tray"><span class="r-die is-hit"><span>${die}</span></span><span>+ ${mod}</span></div></div>`;
    html.querySelector(".flavor-text")?.remove();
  }
  // Броски, карточки атаки и итога, урон силы без броска, командная работа, деградация — у всех есть кнопки
  const f = message.flags?.[SYSTEM_ID] ?? {};
  if (!(f.roll || f.combat || f.combatResult || f.fixedDamage || f.team || f.checkPrompt || f.undoDamage || f.degeneration)) return;
  html.addEventListener("click", onChatCardClick);
});

/* ── Настройки ─────────────────────────────────────────────────────────── */

function registerSettings() {
  game.settings.register(SYSTEM_ID, "refreshChecked", { scope: "world", config: false, type: String, default: "" });
  game.settings.register(SYSTEM_ID, "turnMarkerSet", { scope: "world", config: false, type: Boolean, default: false });
  // настройки лениво загружаемых окон (двор, паутина, сражение, опыт, летопись, сессия) — чтобы не тянуть сами модули на старте
  game.settings.register(SYSTEM_ID, "court", {
    scope: "world", config: false, type: Object, default: {},
    onChange: () => { foundry.applications.instances.get("r-court")?.render(); Hooks.callAll("vtm20CourtChanged"); }
  });
  game.settings.register(SYSTEM_ID, "webLayout", { scope: "world", config: false, type: Object, default: {} });
  game.settings.register(SYSTEM_ID, "battle", {
    scope: "world", config: false, type: Object,
    default: { turn: 1, sides: [{ name: "", final: "", finalDone: "", objectives: [] }, { name: "", final: "", finalDone: "", objectives: [] }], groups: [], fighters: [] },
    onChange: () => foundry.applications.instances.get("vtm20-battle")?.render()
  });
  game.settings.register(SYSTEM_ID, "xpSessions", { scope: "world", config: false, type: Array, default: [] });
  game.settings.register(SYSTEM_ID, "chronicleMark", { scope: "world", config: false, type: Number, default: 0 });
  game.settings.register(SYSTEM_ID, "chronicleJournal", { scope: "world", config: false, type: String, default: "" });
  game.settings.register(SYSTEM_ID, "sessionNo", { scope: "world", config: false, type: Number, default: 0 });
  // снимок персонажей на начало ночи — для «Итогов ночи» (apps/night.mjs)
  game.settings.register(SYSTEM_ID, "nightSnapshot", { scope: "world", config: false, type: Object, default: {} });
  game.settings.register(SYSTEM_ID, "tokenLinkAll", { scope: "world", config: false, type: Boolean, default: false });
  // Летоисчисление хроники (apps/calendar.mjs → longDate): от Рождества Христова или от сотворения мира (византийская эра)
  game.settings.register(SYSTEM_ID, "reckoning", {
    name: "VTM20.Settings.Reckoning.Name", hint: "VTM20.Settings.Reckoning.Hint",
    scope: "world", config: true, type: String, default: "ad",
    choices: { ad: "VTM20.Settings.Reckoning.ad", am: "VTM20.Settings.Reckoning.am" },
    onChange: () => { for (const app of foundry.applications.instances.values()) if (app.rendered) app.render(); refreshPause(); }
  });
  game.settings.register(SYSTEM_ID, "era", {
    name: "VTM20.Settings.Era.Name", hint: "VTM20.Settings.Era.Hint",
    scope: "world", config: true, type: String, default: "revolution",
    choices: Object.fromEntries(Object.entries(VTM20.eras).map(([k, v]) => [k, v.label])),
    onChange: v => {
      document.body.classList.toggle("r-era-dark-ages", v === "darkAges");
      syncEraStyles();
      for (const app of foundry.applications.instances.values()) if (app.document?.documentName === "Actor") app.render();
      refreshCalendar(); paintClockBar(); renderHud(); refreshPause();   // от эпохи зависят дата, подпись «год Свободы», тема HUD и вид паузы
    }
  });
  // прежний переключатель «Контент из Dark Ages» — заменён настройкой «Редакции и источники»; хранится, чтобы перенести
  // включённый в неё (migrateEditions) — в окне настроек больше не показывается
  game.settings.register(SYSTEM_ID, "darkAgesContent", { scope: "world", config: false, type: Boolean, default: false });
  // «Редакции и источники» (module/data/editions.mjs): какие редакции видны сверх основы эпохи — по разделам справочника
  game.settings.register(SYSTEM_ID, "editions", {
    scope: "world", config: false, type: Object, default: {},
    onChange: () => {
      for (const app of foundry.applications.instances.values()) if (app.rendered) app.render();
    }
  });
  game.settings.registerMenu(SYSTEM_ID, "editionsMenu", {
    name: "VTM20.Editions.Title", label: "VTM20.Editions.Open", hint: "VTM20.Editions.Hint",
    icon: "fa-solid fa-books", type: EditionsConfig, restricted: true
  });
  // «Vampire: Age of the Living Gods» (фанатское): Дисциплина Мортис, Пути, Способности и Статусы — по умолчанию скрыты
  // в любой эпохе; включённые видны и в V20, и в Тёмных веках (Codex.visible, пометка alg)
  game.settings.register(SYSTEM_ID, "livingGodsContent", {
    name: "VTM20.Settings.LivingGods.Name", hint: "VTM20.Settings.LivingGods.Hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => {
      for (const app of foundry.applications.instances.values()) if (app.rendered) app.render();
    }
  });
  // Деньги: валюта хроники и курс ассигната (% номинала, задаёт рассказчик)
  // валюты мира, заведённые рассказчиком в окне кошелька (module/data/money.mjs): [{ key, label, symbol }]
  game.settings.register(SYSTEM_ID, "customCurrencies", { scope: "world", config: false, type: Array, default: [],
    onChange: () => { for (const app of foundry.applications.instances.values()) if (app.document instanceof Actor && app.rendered) app.render(); } });
  // «Валюты мира»: свои валюты хроники и их монеты с разменом (module/apps/currency-config.mjs)
  game.settings.registerMenu(SYSTEM_ID, "currenciesMenu", {
    name: "VTM20.Money.Cfg.Title", label: "VTM20.Money.Cfg.Open", hint: "VTM20.Money.Cfg.Hint",
    icon: "fa-solid fa-coins", type: CurrencyConfig, restricted: true
  });
  game.settings.register(SYSTEM_ID, "currency", {
    name: "VTM20.Settings.Currency.Name", hint: "VTM20.Settings.Currency.Hint",
    scope: "world", config: true, type: String, default: "auto",
    choices: { auto: "VTM20.Settings.Currency.auto", ...Object.fromEntries(Object.entries(VTM20.currencies).map(([k, v]) => [k, v.label])) }
  });
  game.settings.register(SYSTEM_ID, "assignatRate", {
    name: "VTM20.Settings.AssignatRate.Name", hint: "VTM20.Settings.AssignatRate.Hint",
    scope: "world", config: true, type: Number, default: 100, range: { min: 1, max: 100, step: 1 }
  });
  game.settings.register(SYSTEM_ID, "migrated", { scope: "world", config: false, type: String, default: "0.0.0" });
  // Париж в модуле (0.8.0): "" — ещё не решено, new — новый мир, pending — старый мир ждёт модуль, on — включён
  game.settings.register(SYSTEM_ID, "cityParis", { scope: "world", config: false, type: String, default: "" });
  // Нексус сцен и ночные часы
  game.settings.register(SYSTEM_ID, "nexusNav", {
    name: "VTM20.Settings.NexusNav.Name", hint: "VTM20.Settings.NexusNav.Hint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: v => { if (v) initTopBar(); else removeTopBar(); }
  });
  game.settings.register(SYSTEM_ID, "sceneGroups", {
    scope: "world", config: false, type: Array, default: [],
    onChange: () => { try { refreshSceneNexus(); } catch (e) {} }
  });
  for (const [key, def] of [["latitude", 48.86], ["longitude", 2.35], ["utcOffset", 1]]) {
    const K = key[0].toUpperCase() + key.slice(1);
    game.settings.register(SYSTEM_ID, key, {
      name: `VTM20.Settings.${K}.Name`, hint: `VTM20.Settings.${K}.Hint`,
      scope: "world", config: true, type: Number, default: def,
      onChange: () => { refreshCalendar(); refreshTopBar(); }
    });
  }
  game.settings.register(SYSTEM_ID, "clock", { scope: "world", config: false, type: Object, default: {}, onChange: () => { refreshCalendar(); paintClockBar(); } });
  game.settings.register(SYSTEM_ID, "chronicleStart", { scope: "world", config: false, type: Number, default: 0, onChange: () => { refreshCalendar(); refreshTopBar(); } });
  game.settings.register(SYSTEM_ID, "sceneStart", { scope: "world", config: false, type: Number, default: 0, onChange: () => { refreshCalendar(); refreshTopBar(); } });
  // огласка Маскарада — карточка рассказчику об охотниках (ui/masquerade.mjs); выключить — рассказчик решает сам
  game.settings.register(SYSTEM_ID, "huntersAlert", {
    name: "VTM20.Settings.HuntersAlert.Name", hint: "VTM20.Settings.HuntersAlert.Hint",
    scope: "world", config: true, type: Boolean, default: true
  });
  game.settings.register(SYSTEM_ID, "nightlyWillpower", {
    name: "VTM20.Settings.NightlyWillpower.Name", hint: "VTM20.Settings.NightlyWillpower.Hint",
    scope: "world", config: true, type: Boolean, default: false
  });
  game.settings.register(SYSTEM_ID, "sheetTheme", {
    name: "VTM20.Settings.SheetTheme.Name", hint: "VTM20.Settings.SheetTheme.Hint",
    scope: "client", config: true, type: String, default: "dark",
    choices: { dark: "VTM20.Settings.SheetTheme.dark", light: "VTM20.Settings.SheetTheme.light" },
    onChange: v => document.body.classList.toggle("r-theme-light", v === "light")
  });
  // Стиль Тёмных веков: «Серебро и бордо» (основной; styles/r-dark-ages*-silver.css, tools/make_da_silver.mjs) или «Золото и кровь»
  game.settings.register(SYSTEM_ID, "daStyle", {
    name: "VTM20.Settings.DaStyle.Name", hint: "VTM20.Settings.DaStyle.Hint",
    scope: "client", config: true, type: String, default: "silver",
    choices: { silver: "VTM20.Settings.DaStyle.silver", gold: "VTM20.Settings.DaStyle.gold" },
    onChange: v => { document.body.classList.toggle("r-da-gold", v === "gold"); syncEraStyles(); }
  });
  game.settings.register(SYSTEM_ID, "uiSkin", {
    name: "VTM20.Settings.UiSkin.Name", hint: "VTM20.Settings.UiSkin.Hint",
    scope: "client", config: true, type: Boolean, default: true,
    onChange: v => document.body.classList.toggle("r-skin", !!v)
  });
  game.settings.register(SYSTEM_ID, "networkMode", {
    name: "VTM20.Settings.NetworkMode.Name", hint: "VTM20.Settings.NetworkMode.Hint",
    scope: "client", config: true, type: String, default: "auto",
    choices: {
      auto: "VTM20.Settings.NetworkMode.auto",
      radmin: "VTM20.Settings.NetworkMode.radmin",
      normal: "VTM20.Settings.NetworkMode.normal"
    }
  });
}

/**
 * Подключить таблицы стилей, которых нет на странице. Новые файлы из system.json Foundry
 * подхватывает только после перезапуска сервера, а код системы — уже после F5.
 */
function ensureStyles(files) {
  for (const f of files) {
    if (document.querySelector(`link[href*="${f}"]`)) continue;
    const link = document.createElement("link");
    link.rel = "stylesheet"; link.href = foundry.utils.getRoute(`${SYSTEM_PATH}/${f}`);
    document.head.appendChild(link);
  }
}

/** Римские цифры — для поколений, уровней сил и глав листа. */
function toRoman(n) {
  n = Number(n);
  if (!Number.isInteger(n) || n <= 0) return String(n ?? "");
  const map = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, r] of map) while (n >= v) { out += r; n -= v; }
  return out;
}

/* ── Помощники шаблонов ───────────────────────────────────────────────── */

function registerHelpers() {
  Handlebars.registerHelper("rSigned", n => (Number(n) > 0 ? `+${n}` : Number(n) < 0 ? `−${Math.abs(Number(n))}` : `${n}`));
  Handlebars.registerHelper("rEq", (a, b) => a === b);
  Handlebars.registerHelper("rRoman", n => toRoman(n));
  // Имя записи справочника: при английском интерфейсе — английское (en), если оно есть; rAlt — второе имя для подписи
  Handlebars.registerHelper("rName", x => VTM20.label(x));
  Handlebars.registerHelper("rAlt", x => VTM20.altLabel(x));
  // Знак (герб, секта, Дисциплина) золотой маской: {{rSym sym "доп-класс"}}
  // Кому видно бросок: ряд значков вместо выпадающего списка; у выбранного — подпись. {{rModes messageModes}}
  Handlebars.registerHelper("rModes", list => {
    const esc = Handlebars.escapeExpression;
    const items = (list ?? []).map(m => {
      const icon = m.value === "ic" ? "fa-solid fa-masks-theater" : CONFIG.ChatMessage?.modes?.[m.value]?.icon ?? "fa-solid fa-comment";
      const key = `VTM20.Mode.${m.value}`, label = game.i18n.has(key) ? game.i18n.localize(key) : m.label;
      return `<label class="r-mode-opt${m.selected ? " is-active" : ""}" data-tooltip="${esc(label)}"><input type="radio" name="messageMode" value="${esc(m.value)}"${m.selected ? " checked" : ""}><i class="${esc(icon)}"></i><span>${esc(label)}</span></label>`;
    }).join("");
    return new Handlebars.SafeString(`<div class="r-mode r-modes" role="radiogroup">${items}</div>`);
  });
  Handlebars.registerHelper("rSym", (sym, cls) => {
    if (!sym?.src) return "";
    // класс заливки может прийти и с самим знаком (sym.cls: «r-mg» у Сфер в общем шаблоне мастера)
    const extra = [typeof cls === "string" ? cls : "", sym.cls ?? ""].filter(Boolean).map(c => ` ${Handlebars.escapeExpression(c)}`).join("");
    const src = Handlebars.escapeExpression(sym.src);
    return new Handlebars.SafeString(`<span class="r-sym${sym.lum ? " is-lum" : ""}${sym.wide ? " is-wide" : ""}${sym.color ? " is-color" : ""}${extra}" style="--sym: url('${src}')" aria-hidden="true"></span>`);
  });
}
