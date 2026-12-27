// module/config.mjs
// Константы V20: характеристики, способности, Добродетели, здоровье, поколения,
// цены опыта. Справочные данные (Дисциплины, кланы, ритуалы, Пути) лежат в
// data/*.json и подгружаются Codex'ом (module/data/codex.mjs).
//
// Номера в комментариях — файлы справочника books/Мир Тьмы/Вампиры/_справочник/V20_Основные_правила/.

export const SYSTEM_ID = "vtm20e-kamen-edition";
export const SYSTEM_PATH = `systems/${SYSTEM_ID}`;

const L = k => `VTM20.${k}`;

export const VTM20 = {};

/* ── Характеристики (01) ───────────────────────────────────────────────── */

VTM20.attributeGroups = {
  physical: { label: L("AttrGroup.physical"), attributes: ["strength", "dexterity", "stamina"] },
  social:   { label: L("AttrGroup.social"),   attributes: ["charisma", "manipulation", "appearance"] },
  mental:   { label: L("AttrGroup.mental"),   attributes: ["perception", "intelligence", "wits"] }
};
VTM20.attributes = Object.fromEntries(
  Object.values(VTM20.attributeGroups).flatMap(g => g.attributes).map(k => [k, { label: L(`Attr.${k}`) }])
);
/** Физические характеристики, которые можно поднять кровью (05). */
VTM20.bloodBoostable = ["strength", "dexterity", "stamina"];

/* ── Способности (01) ─────────────────────────────────────────────────── */
// В схеме данных есть все ключи; эпоха (настройка мира) решает, какие показывать.
// Эпоха «1789»: Вождение → Верховая езда, Информатика → Богословие,
// Электроника → Военное дело — правило системы, не книги.

VTM20.abilityGroups = {
  talents:    { label: L("AbilGroup.talents") },
  skills:     { label: L("AbilGroup.skills") },
  knowledges: { label: L("AbilGroup.knowledges") }
};

VTM20.abilities = {
  alertness:    { group: "talents" }, athletics:   { group: "talents" }, awareness:  { group: "talents" },
  brawl:        { group: "talents" }, empathy:     { group: "talents" }, expression: { group: "talents", earlySpecialty: true },
  intimidation: { group: "talents" }, leadership:  { group: "talents" }, streetwise: { group: "talents", era: ["modern", "revolution"] },
  subterfuge:   { group: "talents" },
  // V20 Dark Ages (гл. 1, «Способности»): Ловкость рук — Талант; Лук, Торговля — Навыки; Житейская мудрость, Сенешальство — Познания
  legerdemain:  { group: "talents", era: "darkAges" },
  archery:      { group: "skills", era: "darkAges" }, commerce: { group: "skills", era: "darkAges", earlySpecialty: true },
  hearthWisdom: { group: "knowledges", era: "darkAges" }, seneschal: { group: "knowledges", era: "darkAges" },
  intuition:    { group: "talents", only: "demon" },     // Demon: The Fallen — только у демонов
  primalUrge:   { group: "talents", only: "werewolf" },  // W20: Первобытный инстинкт, Загадки, Ритуалы — только у оборотней
  animalKen:    { group: "skills" }, crafts:   { group: "skills", earlySpecialty: true }, drive:       { group: "skills", era: "modern" },
  ride:         { group: "skills", era: ["revolution", "darkAges"] },
  etiquette:    { group: "skills" }, firearms: { group: "skills", era: ["modern", "revolution"] }, larceny: { group: "skills", era: ["modern", "revolution"] },
  melee:        { group: "skills" }, performance: { group: "skills", earlySpecialty: true }, stealth:  { group: "skills" },
  survival:     { group: "skills" },
  academics:    { group: "knowledges", earlySpecialty: true }, computer: { group: "knowledges", era: "modern" },
  theology:     { group: "knowledges", era: ["revolution", "darkAges"] },
  finance:      { group: "knowledges", era: ["modern", "revolution"] }, investigation: { group: "knowledges" }, law: { group: "knowledges", earlySpecialty: true },
  medicine:     { group: "knowledges" }, occult: { group: "knowledges" }, politics: { group: "knowledges" },
  science:      { group: "knowledges", era: ["modern", "revolution"], earlySpecialty: true }, technology: { group: "knowledges", era: "modern", earlySpecialty: true },
  warfare:      { group: "knowledges", era: "revolution" },
  religion:     { group: "knowledges", only: "demon" },
  // Загадки: у Гару, магов, призраков и подменышей; в Тёмных веках — у всех (V20 Dark Ages)
  enigmas:      { group: "knowledges", only: ["werewolf", "mage", "wraith", "changeling"], allIn: "darkAges" }, rituals: { group: "knowledges", only: "werewolf" },
  // M20: Способности, без которых не работают практики магов (правило системы: остальной список — общий для эпохи)
  meditation:   { group: "skills", only: ["mage", "wraith"] }, research: { group: "skills", only: "mage" }, martialArts: { group: "skills", only: "mage" },
  cosmology:    { group: "knowledges", only: "mage" }, esoterica: { group: "knowledges", only: "mage" },
  // Wraith 20 (гл. 4): Уклонение — Талант, Бюрократия — Знание (только у призраков)
  dodge:        { group: "talents", only: "wraith" }, bureaucracy: { group: "knowledges", only: "wraith" },
  // Dark Ages: Inquisitor (гл. 4): Допрос и Пытка — Навыки инквизитора в Тёмных веках
  interrogation: { group: "skills", era: "darkAges", only: "hunter" },
  torture:      { group: "skills", era: "darkAges", only: "hunter" },
  // C20 (гл. 3): Кеннинг — Талант (фэйское чутьё на Гламур), Гремайр — Знание (предания фэйри); Шестого чувства и Оккультизма нет
  kenning:      { group: "talents", only: "changeling" }, gremayre: { group: "knowledges", only: "changeling" }
};
for (const k of ["awareness", "occult", "finance"]) VTM20.abilities[k].not = ["changeling"];
for (const [k, a] of Object.entries(VTM20.abilities)) a.label = L(`Abil.${k}`);

/** Специализацию этих широких способностей можно указать с первой точки (01). */
VTM20.canChooseSpecialty = (group, key, rating) => Number(rating) >= 4 ||
  (group === "abilities" && Number(rating) >= 1 && !!VTM20.abilities[key]?.earlySpecialty);

VTM20.eras = {
  modern:     { label: L("Era.modern") },
  revolution: { label: L("Era.revolution") },
  darkAges:   { label: L("Era.darkAges") }
};
/** Хроника в Тёмных веках (настройка мира «Эпоха хроники» = darkAges, V20 Dark Ages). */
VTM20.isDarkAges = () => { try { return game.settings.get("vtm20e-kamen-edition", "era") === "darkAges"; } catch { return false; } };
/** Поколение без точек Факта «Поколение»: V20 — 13-е, V20 Dark Ages — 12-е (гл. 1, «Поколение»). */
VTM20.baseGeneration = () => VTM20.isDarkAges() ? 12 : 13;
/** V20 Dark Ages: создание вампира (data/dark-ages.json → creation) — 4 точки Дисциплин, кровь 1d10 + Домен + Стадо. */
VTM20.darkAgesCreation = () => globalThis.game?.vtm20Codex?.["dark-ages"]?.creation ?? { disciplines: 4, generation: 12, bloodPlus: ["Domain", "Herd"], caitiffNoStatus: true };

/** Способности текущей эпохи, по группам, в алфавитном порядке подписи. */
VTM20.abilitiesForEra = (era, type = "") => {
  const out = { talents: [], skills: [], knowledges: [] };
  for (const [k, a] of Object.entries(VTM20.abilities)) {
    if (a.era && ![].concat(a.era).includes(era)) continue;
    if (a.only && ![].concat(a.only).includes(type) && a.allIn !== era) continue;   // Интуиция и Религия — только у демонов; Загадки — у Гару и магов
    if (a.not && [].concat(a.not).includes(type) && !(era === "darkAges" && type === "changeling" && k === "occult")) continue;     // у подменыша в C20 нет Шестого чувства, Оккультизма и Финансов; в Dark Ages: Fae Оккультизм разрешён (о не-фэ)
    out[a.group].push(k);
  }
  for (const g of Object.keys(out)) {
    out[g].sort((a, b) => game.i18n.localize(VTM20.abilities[a].label).localeCompare(game.i18n.localize(VTM20.abilities[b].label), game.i18n.lang || "ru"));
  }
  return out;
};

/* ── Добродетели и мораль (01, 06) ────────────────────────────────────── */

VTM20.virtues = {
  conscience:  { label: L("Virtue.conscience"),  alt: "conviction" },
  conviction:  { label: L("Virtue.conviction"),  alt: "conscience" },
  selfControl: { label: L("Virtue.selfControl"), alt: "instinct" },
  instinct:    { label: L("Virtue.instinct"),    alt: "selfControl" },
  courage:     { label: L("Virtue.courage") }
};

/** Столп (bearing): модификатор сложности по значению морали (06). */
VTM20.bearingMod = v => v >= 10 ? -2 : v >= 8 ? -1 : v >= 4 ? 0 : v >= 2 ? 1 : 2;
/** Подпись столпа: в Тёмных веках книга зовёт его «аурой» Дороги (V20 Dark Ages, с. 113–114; шкала та же). */
VTM20.bearingLabel = () => VTM20.isDarkAges() ? "VTM20.Sheet.Aura" : "VTM20.Sheet.Bearing";

/** Срок торпора от ран по Человечности/Пути (04). */
VTM20.torporDuration = new Proxy({}, {
  get: (_, k) => /^(10|[0-9])$/.test(String(k)) ? game.i18n.localize(`VTM20.Torpor.Dur.${k}`) : undefined
});

/* ── Поколение (05) ───────────────────────────────────────────────────── */
// предел параметра, запас крови, трата за ход
VTM20.generations = {
  3:  { trait: 10, pool: 100, perTurn: 20 },  // «???» в книге — значения системы
  4:  { trait: 9, pool: 50, perTurn: 10 },
  5:  { trait: 8, pool: 40, perTurn: 8 },
  6:  { trait: 7, pool: 30, perTurn: 6 },
  7:  { trait: 6, pool: 20, perTurn: 4 },
  8:  { trait: 5, pool: 15, perTurn: 3 },
  9:  { trait: 5, pool: 14, perTurn: 2 },
  10: { trait: 5, pool: 13, perTurn: 1 },
  11: { trait: 5, pool: 12, perTurn: 1 },
  12: { trait: 5, pool: 11, perTurn: 1 },
  13: { trait: 5, pool: 10, perTurn: 1 },
  14: { trait: 5, pool: 10, perTurn: 1 },
  15: { trait: 5, pool: 10, perTurn: 1 }
};
VTM20.generationOf = g => VTM20.generations[Math.clamp(Number(g) || 13, 3, 15)];

/* ── Здоровье (04) ────────────────────────────────────────────────────── */

VTM20.healthLevels = [
  { key: "bruised",       penalty: 0 },
  { key: "hurt",          penalty: -1 },
  { key: "injured",       penalty: -1 },
  { key: "wounded",       penalty: -2 },
  { key: "mauled",        penalty: -2 },
  { key: "crippled",      penalty: -5 },
  { key: "incapacitated", penalty: null }
];
for (const h of VTM20.healthLevels) h.label = L(`Health.${h.key}`);

VTM20.damageTypes = {
  bashing:    { label: L("Damage.bashing"),    short: L("Damage.bashingShort"),    mark: "/" },
  lethal:     { label: L("Damage.lethal"),     short: L("Damage.lethalShort"),     mark: "X" },
  aggravated: { label: L("Damage.aggravated"), short: L("Damage.aggravatedShort"), mark: "✱" }
};

/** Ступени успеха (03). */
VTM20.successDegrees = { 1: "marginal", 2: "moderate", 3: "complete", 4: "exceptional", 5: "phenomenal" };

/* ── Опыт и свободные пункты (01) ─────────────────────────────────────── */

VTM20.xp = {
  newAbility: 3, newDiscipline: 10, newPath: 7,
  attribute: c => c * 4,
  ability: c => c * 2,
  clanDiscipline: c => c * 5,
  otherDiscipline: c => c * 7,
  caitiffDiscipline: c => c * 6,
  secondaryPath: c => c * 4,
  virtue: c => c * 2,
  morality: c => c * 2,
  willpower: c => c * 1
};
VTM20.freebies = { attribute: 5, ability: 2, discipline: 7, background: 1, virtue: 2, morality: 2, willpower: 1 };
VTM20.creation = {
  attributes: [7, 5, 3], abilities: [13, 9, 5], abilityCap: 3,
  disciplines: 3, backgrounds: 5, virtues: 7, freebies: 15, flawCap: 7
};

/* ── Предметы ─────────────────────────────────────────────────────────── */

VTM20.meritCategories = {
  physical:     { label: L("MeritCat.physical") },
  mental:       { label: L("MeritCat.mental") },
  social:       { label: L("MeritCat.social") },
  supernatural: { label: L("MeritCat.supernatural") },
  clan:         { label: L("MeritCat.clan") },          // клановые черты (поле clan) — отдельной категорией
  // Demon Players Guide: инфернальные, юридические, экономические
  infernal:     { label: L("MeritCat.infernal") },
  legal:        { label: L("MeritCat.legal") },
  economic:     { label: L("MeritCat.economic") }
};

/** Линия черт и Дополнений типа персонажа: вампиры, гули и смертные — общая (""), у демонов своя (data/demon-*.json). */
/**
 * Пять форм Гару (W20, гл. 6; поправки — по листу персонажа W20): сложность смены, прибавки к итогу Атрибутов, set — значение
 * ставится (Внешность в Криносе — 0). Здесь, а не в data/werewolf.json: итог черт считается при загрузке мира, до справочника.
 */
VTM20.garouForms = [
  { key: "homid", name: "Хомид", en: "Homid", icon: "fa-person", diff: 6, mods: {}, set: {} },
  { key: "glabro", name: "Глабро", en: "Glabro", icon: "fa-person-falling-burst", diff: 7, mods: { strength: 2, stamina: 2, manipulation: -2, appearance: -1 }, set: {},
    natural: { claw: "bashing" } },
  { key: "crinos", name: "Кринос", en: "Crinos", icon: "fa-claw-marks", diff: 6, mods: { strength: 4, dexterity: 1, stamina: 3, manipulation: -3 }, set: { appearance: 0 }, delirium: true,
    natural: { bite: "aggravated", claw: "aggravated" } },
  { key: "hispo", name: "Хиспо", en: "Hispo", icon: "fa-paw-claws", diff: 7, mods: { strength: 3, dexterity: 2, stamina: 3, manipulation: -3 }, set: {},
    natural: { bite: "aggravated", claw: "aggravated" } },
  { key: "lupus", name: "Лупус", en: "Lupus", icon: "fa-paw", diff: 6, mods: { strength: 1, dexterity: 2, stamina: 2, manipulation: -3 }, set: {},
    natural: { bite: "aggravated", claw: "bashing" } }
];
/** Укус и коготь Гару (W20, гл. 6): поправка к сложности 6 и урон сверх Силы. */
VTM20.garouNatural = { bite: { diff: -1, dmg: 1, icon: "fa-teeth" }, claw: { diff: 0, dmg: 1, icon: "fa-claw-marks" } };

VTM20.traitLine = type => ["demon", "hunter", "werewolf", "mage", "wraith", "changeling"].includes(type) ? type : "";
/** Подменыш (C20, гл. 4): 18 Искусств и 6 Царств; Players Guide, гл. 8 — Вливание и Сказ. Ключи data/changeling.json → arts, realms. */
VTM20.changelingArts = ["autumn", "chicanery", "chronos", "contract", "dragonsIre", "legerdemain", "metamorphosis", "naming", "oneiromancy",
  "primal", "pyretics", "skycraft", "soothsay", "sovereign", "spring", "summer", "wayfare", "winter", "infusion", "taleCraft"];
VTM20.changelingRealms = ["actor", "fae", "nature", "prop", "scene", "time"];

/** Шестнадцать Арканоев призрака (Wraith 20, гл. 5) — ключи data/wraith.json → arcanoi. */
/** Тёмные Арканои Спектров (Wraith 20, гл. 10) — ключи data/wraith.json → darkArcanoi. */
/** Арканои других Тёмных Царств (Wraith 20, гл. 13) — ключи data/wraith.json → realmArcanoi. */
VTM20.wraithRealm = ["scholar", "artisan", "farmer", "merchant", "soul", "chains", "displace", "behest", "connaissance"];
VTM20.wraithDark = ["collogue", "contaminate", "corruption", "larceny", "maleficence", "shroudrending", "tempestos", "tempestweaving"];
// osseum — Арканос Лабиринта (Book of Oblivion), без Гильдии; в конце списка
VTM20.wraithArcanoi = ["argos", "castigate", "embody", "fatalism", "flux", "inhabit", "intimation", "keening", "lifeweb", "mnemosynis", "moliate",
  "outrage", "pandemonium", "phantasm", "puppetry", "usury", "osseum"];

/** Девять Сфер мага (M20) — ключи data/mage.json → spheres. */
VTM20.mageSpheres = ["correspondence", "entropy", "forces", "life", "matter", "mind", "prime", "spirit", "time"];
/**
 * Английский интерфейс: имена записей справочника (силы, черты, факты, Дисциплины) — английские, если они есть;
 * тексты остаются русскими. altLabel — второе имя для подписи (при английском — русское, при русском — английское).
 */
VTM20.enUI = () => { const l = globalThis.game?.i18n?.lang; return !!l && !String(l).toLowerCase().startsWith("ru"); };
VTM20.label = x => String((VTM20.enUI() && x?.en) || x?.name || "");
VTM20.altLabel = x => String(VTM20.enUI() ? "" : (x?.en ?? ""));

/**
 * Кому видна черта (библиотека и мастер — одно правило). who: { type, dhampir, lost, thrall }; без type — библиотека без
 * персонажа (общие черты, гулей и «только для смертных», без падших, охотников и дампиров).
 *   · line — линия книги: «» вампиры, гули и смертные (охотник видит и её), «demon» падшие и слуги, «hunter» охотники;
 *   · ghoul — Ghouls & Revenants: гулям (не дампирам); dhampir — только дампирам; mortal — смертным и охотникам;
 *   · bystander — Свидетелям (Players Guide «Охотника»); слуге падшего — без инфернальных.
 */
VTM20.traitFor = (m, who = {}) => {
  const line = who.thrall ? "demon" : VTM20.traitLine(who.type);
  const isDafWho = who.type === "changeling" && (who.daf || VTM20.isDarkAges());
  if (m.c20Only && isDafWho) return false;
  if (m.dafOnly && !isDafWho) return false;
  if ((m.line ?? "") !== line && !(who.type === "hunter" && !m.line)) return false;
  if (who.thrall && m.category === "infernal") return false;
  if (m.ghoul && who.type && !(who.type === "ghoul" && !who.dhampir)) return false;
  if (m.vampire && who.type && who.type !== "vampire") return false;      // поколение, клыки, торпор… — не для гуля и смертного
  if (!m.line && (m.clan || m.sect) && who.type && who.type !== "vampire") return false;   // клановые и сектантские черты Сородичей — только им
  if (m.dhampir && !who.dhampir) return false;
  if (m.nephandi && !who.nephandi) return false;                           // черты прошедших Каул (Book of the Fallen) — только Нефанди
  if (m.mortal && who.type && !["mortal", "hunter"].includes(who.type)) return false;
  if (m.bystander && !who.lost) return false;
  return true;
};

/** Знак типа персонажа (корешок листа, ворота создания, мастер), когда нет герба клана или секты. */
VTM20.typeSigil = type => type === "werewolf" ? "systems/vtm20e-kamen-edition/assets/werewolf/glyph-garou.png"
  : type === "mage" ? "systems/vtm20e-kamen-edition/assets/mage/sphere-prime.webp"
  : type === "wraith" ? "systems/vtm20e-kamen-edition/assets/ui/wraith-sigil.svg"
  : type === "changeling" ? "systems/vtm20e-kamen-edition/assets/ui/changeling-sigil.svg"
  : `systems/vtm20e-kamen-edition/assets/ui/${({ demon: "fallen-sigil", ghoul: "ghoul-sigil", mortal: "mortal-sigil", hunter: "hunter-sigil" })[type] ?? "vampire-sigil"}.svg`;

/** Чем атакуют: пул «Ловкость + …» и подпись. */
VTM20.weaponKinds = {
  brawl:    { label: L("WeaponKind.brawl"),    attribute: "dexterity", ability: "brawl" },
  melee:    { label: L("WeaponKind.melee"),    attribute: "dexterity", ability: "melee" },
  // стрелковое: в Тёмных веках Огнестрела нет — лук, арбалет и праща по Стрельбе из лука (V20 Dark Ages, гл. 12)
  firearms: { label: L("WeaponKind.firearms"), attribute: "dexterity", get ability() { return VTM20.isDarkAges() ? "archery" : "firearms"; } },
  thrown:   { label: L("WeaponKind.thrown"),   attribute: "dexterity", ability: "athletics" }
};

/** Сложность по умолчанию для прочих проверок. */
VTM20.defaultDifficulty = 6;

/* ── Типы акторов ─────────────────────────────────────────────────────── */

VTM20.actorKinds = {
  vampire: { blood: true, disciplines: true, morality: true },
  ghoul:   { blood: true, disciplines: true, morality: true },
  mortal:  { blood: false, disciplines: false, morality: true }
};

/** Иконки Дисциплин (Font Awesome) — по ключу. Остальные получают общую. */
VTM20.disciplineIcons = {
  animalism: "fa-paw", auspex: "fa-eye", celerity: "fa-bolt", chimerstry: "fa-wand-magic-sparkles",
  dementation: "fa-brain", dominate: "fa-hand", fortitude: "fa-shield-halved", necromancy: "fa-skull",
  obfuscate: "fa-mask", obtenebration: "fa-moon", potence: "fa-hand-fist", presence: "fa-crown",
  protean: "fa-dog", quietus: "fa-flask-vial", serpentis: "fa-staff-snake",
  thaumaturgy: "fa-book-skull", vicissitude: "fa-person-rays", bardo: "fa-ankh", valeren: "fa-hand-holding-medical",
  visceratika: "fa-mountain", daimoinon: "fa-fire", koldunism: "fa-wind", melpominee: "fa-music",
  mytherceria: "fa-clover", obeah: "fa-hand-holding-heart", ogham: "fa-tree", flight: "fa-feather",
  sanguinus: "fa-people-group", spiritus: "fa-spa", thanatosis: "fa-bone", temporis: "fa-hourglass-half",
  assamiteSorcery: "fa-khanda", setiteSorcery: "fa-eye-low-vision", darkThaumaturgy: "fa-fire-flame-curved"
};
/** Дисциплины с путями: силы берутся из путей, а не из самой Дисциплины. */
VTM20.pathDisciplines = ["thaumaturgy", "necromancy", "koldunism", "assamiteSorcery", "setiteSorcery", "darkThaumaturgy"];
/** Дисциплины, у которых нет списка сил 1–5: точки — бонус к характеристике (04, Дисциплины/06, 13, 14). */
VTM20.physicalDisciplines = { potence: "strength", celerity: "dexterity", fortitude: "stamina" };

/** Кланы с Привлекательностью 0 (02). */
VTM20.uglyClans = ["nosferatu", "nosferatuAntitribu", "samedi", "gorguli", "predvestnikiCherepov"];
/** Кланы, чей изъян проверяется Самоконтролем/Инстинктами, сл. 6 (02): Восторг, Порок, Жестокость. */
VTM20.weaknessChecks = {
  toreador: "rapture", ravnos: "vice", ravnosAntitribu: "vice", brahmany: "vice", toreadorAntitribu: "cruelty"
};
/** Кланы под ярким светом: −1 кубик, солнце +2 повреждения (02). */
VTM20.lightBane = ["setite", "tlatsik", "zmeiSveta", "voinySeta", "daytya"];
/** Кланы с атавизмами после ярости (02). */
VTM20.atavismClans = ["gangrel", "anda", "moreplavateli", "gorodskieGangrely", "dikieGangrely"];
/** Кланы без родной земли — пулы вдвое (02). */
VTM20.soilClans = ["tzimisce", "kolduny", "staryyKlanTsimishov"];

/* ── Деньги (module/data/money.mjs) ───────────────────────────────────── */
// Ливр: 1 ливр = 20 су = 240 денье (счётная система старого режима), плюс ассигнаты.
VTM20.currencies = {
  livre:  { label: L("Money.Cur.livre"),  get symbol() { return VTM20.enUI() ? "L." : "л."; }, lsd: true },
  dollar: { label: L("Money.Cur.dollar"), symbol: "$" },
  euro:   { label: L("Money.Cur.euro"),   symbol: "€" },
  pound:  { label: L("Money.Cur.pound"),  symbol: "£" },
  rouble: { label: L("Money.Cur.rouble"), symbol: "₽" }
};

/** Факты биографии только для Сородичей (по англ. названию): гулям и смертным недоступны. Ghouls & Revenants (стр. 121) прямо
 *  запрещает гулю Поколение и Статус; Домен, Обряды, Чёрная рука и прочее — правило системы. */
VTM20.kindredOnlyBackgrounds = ["Domain", "Rituals", "Generation", "Herd", "Status", "Black Hand Membership", "Anarch Status",
  "Memento de Morte", "Clan Prestige", "Age", "Elder Status", "Elder Generation", "Pack Recognition", "Rank", "Anunnaki Status"];
/** Из Фактов Сородичей гулю всё же доступны: Стадо (книга пишет лишь, что «гулю оно не нужно», — не запрет). Смертному — нет. */
VTM20.ghoulKindredBackgrounds = ["Herd"];
/** Доступен ли факт биографии персонажу этого типа. */
// охотник — и общие факты смертных (линия ""), и свои (линия «hunter»), но не сектантские
// Факты гулей и ревенантов (Ghouls & Revenants: Домитор, Двойная жизнь, Старший в семье, Мажордом) — только гулю
/** Общие Фоны Dark Ages: Vampire, доступные фэ в Dark Ages: Fae (помимо 6 собственных Фонов книги). */
VTM20.dafSharedBackgrounds = ["Allies", "Contacts", "Influence", "Mentor", "Resources", "Status"];
VTM20.backgroundAllowed = (b, type) => {
  if (type === "changeling" && VTM20.isDarkAges()) {
    if (b?.c20Only) return false;
    if (b?.dafOnly) return true;
    return !b?.line && !b?.ghoul && !b?.dhampir && !b?.sect && !b?.sabbat && VTM20.dafSharedBackgrounds.includes(b?.en);
  }
  if (b?.dafOnly) return false;
  return (!b?.ghoul || type === "ghoul")
    && !(b?.htrOnly && VTM20.isDarkAges())
    && ((b?.line ?? "") === VTM20.traitLine(type) || (type === "hunter" && !b?.line && !b?.sect && !b?.sabbat))
    && (type === "vampire" || !!b?.line || !VTM20.kindredOnlyBackgrounds.includes(b?.en) || (type === "ghoul" && VTM20.ghoulKindredBackgrounds.includes(b?.en)));
};
