// module/data/pack-i18n.mjs
// Динамический перевод компендиумов системы на английский при lang !== "ru".
// Не дублирует 54 LevelDB-пака: использует уже существующие словари data/en/*.json и Codex (наложенный applyEnOverlay).
// В русском интерфейсе не загружается и не вешает обработчиков — нулевые накладные расходы.

import { SYSTEM_ID } from "../config.mjs";
import { Codex } from "./codex.mjs";
import { isEn, fetchEnMap } from "./i18n-data.mjs";

const CYR = /[А-Яа-яЁё]/;

/** Какие файлы data/en/<имя>.json нужны конкретному компендиуму. */
const PACK_MAPS = {
  equipment: ["module-strings", "dark-ages"],
  disciplines: ["disciplines", "disciplines-text", "dark-ages"],
  "blood-paths": ["disciplines", "disciplines-text", "dark-ages"],
  rituals: ["rituals", "rituals-text", "sabbat-ritae", "dark-ages"],
  "merits-flaws": ["merits", "dark-ages"],
  "ghoul-merits": ["merits-ghouls", "backgrounds-ghouls"],
  backgrounds: ["backgrounds", "backgrounds-ghouls", "dark-ages"],
  derangements: ["derangements"],
  investments: ["investments"],
  "enlightenment-paths": ["paths", "dark-ages"],
  "demon-lores": ["demon", "demon-earthbound", "demon-evocations"],
  "demon-houses": ["demon", "demon-hof"],
  "demon-rituals": ["demon-hof", "demon-pg"],
  "demon-relics": ["demon-hof", "demon-earthbound"],
  "demon-merits": ["demon-merits"],
  "demon-backgrounds": ["demon-backgrounds", "demon-earthbound"],
  "werewolf-merits": ["werewolf"],
  "werewolf-gifts": ["werewolf"],
  "werewolf-rites": ["werewolf"],
  "werewolf-fetishes": ["werewolf"],
  "werewolf-totems": ["werewolf"],
  "werewolf-spirits": ["werewolf"],
  "werewolf-scars": ["werewolf"],
  "werewolf-caerns": ["werewolf"],
  "werewolf-kinfolk": ["werewolf"],
  "werewolf-kami": ["werewolf"],
  "werewolf-fomori": ["werewolf"],
  "hunter-backgrounds": ["hunter", "inquisitor"],
  "hunter-merits": ["hunter", "inquisitor"],
  "dhampir-merits": ["dhampir"],
  "mage-merits": ["mage"],
  "mage-backgrounds": ["mage"],
  "mage-wonders": ["mage"],
  "wraith-arcanoi": ["wraith"],
  "wraith-backgrounds": ["wraith"],
  "wraith-relics": ["wraith"],
  "wraith-powers": ["wraith"],
  "changeling-arts": ["changeling"],
  "changeling-kiths": ["changeling"],
  "changeling-backgrounds": ["changeling"],
  "changeling-powers": ["changeling"],
  "changeling-merits": ["changeling"]
};

/** Словарь папок и общих заголовков внутри компендиумов (RU → EN). */
const FOLDER_EN = {
  "Оружие": "Weapons",
  "Броня": "Armor",
  "Снаряжение": "Gear",
  "Холодное оружие": "Melee Weapons",
  "Холодное": "Melee",
  "Огнестрельное": "Firearms",
  "Огнестрельное оружие": "Firearms",
  "Стрелковое": "Ranged Weapons",
  "Метательное": "Thrown Weapons",
  "Тёмные века": "Dark Ages",
  "Современность": "Modern Nights",
  "Физические": "Physical",
  "Социальные": "Social",
  "Умственные": "Mental",
  "Сверхъестественные": "Supernatural",
  "Клановые": "Clan",
  "Секты": "Sect",
  "Гули": "Ghouls",
  "Гули и ревенанты": "Ghouls & Revenants",
  "Общие": "General",
  "Достоинства": "Merits",
  "Недостатки": "Flaws",
  "Ритуалы": "Rituals",
  "Пути": "Paths",
  "Дисциплины": "Disciplines",
  "Тауматургия": "Thaumaturgy",
  "Некромантия": "Necromancy",
  "Колдовство": "Koldunic Sorcery",
  "Чародейство ассамитов": "Assamite Sorcery",
  "Чародейство сеттитов": "Setite Sorcery",
  "Тёмная тауматургия": "Dark Thaumaturgy",
  "Дары": "Gifts",
  "Обряды": "Rites",
  "Фетиши": "Fetishes",
  "Талены": "Talens",
  "Тотемы": "Totems",
  "Духи": "Spirits",
  "Реликвии": "Relics",
  "Чудеса": "Wonders",
  "Знания": "Lores",
  "Дома": "Houses",
  "Арканои": "Arcanoi",
  "Искусства": "Arts",
  "Киты": "Kiths",
  "Кантрипы": "Cantrips",
  "Фоны": "Backgrounds",
  "Факты биографии": "Backgrounds",
  "Расстройства": "Derangements",
  "Психозы": "Derangements",
  "Инвестиции": "Investments",
  "Уровень 1": "Level 1",
  "Уровень 2": "Level 2",
  "Уровень 3": "Level 3",
  "Уровень 4": "Level 4",
  "Уровень 5": "Level 5",
  "Ранг 1": "Rank 1",
  "Ранг 2": "Rank 2",
  "Ранг 3": "Rank 3",
  "Ранг 4": "Rank 4",
  "Ранг 5": "Rank 5"
};

const dict = new Map(Object.entries(FOLDER_EN));
const loadedMaps = new Set();
let codexIndexed = false;

/** Извлечь пары ru → en из уже наложенного Codex. */
function indexCodexTree(node, seen = new WeakSet()) {
  if (!node || typeof node !== "object" || seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const x of node) indexCodexTree(x, seen);
    return;
  }
  if (typeof node.ru === "string" && typeof node.name === "string" && CYR.test(node.ru) && !CYR.test(node.name)) {
    if (!dict.has(node.ru)) dict.set(node.ru, node.name);
  } else if (typeof node.name === "string" && typeof node.en === "string" && CYR.test(node.name) && node.en.trim() && !CYR.test(node.en)) {
    if (!dict.has(node.name)) dict.set(node.name, node.en.trim());
  }
  for (const [k, v] of Object.entries(node)) {
    if (k.startsWith("_")) continue;
    if (v && typeof v === "object") indexCodexTree(v, seen);
  }
}

/** Догрузить словари для данного компендиума (или базовый набор). */
export async function initPackDict(packName = "") {
  if (!isEn()) return dict;
  const short = String(packName ?? "").replace(`${SYSTEM_ID}.`, "");
  const want = new Set(["module-strings", ...(PACK_MAPS[short] ?? ["disciplines", "merits", "backgrounds", "dark-ages"])]);
  const todo = [...want].filter(m => !loadedMaps.has(m));
  if (todo.length) {
    const maps = await Promise.all(todo.map(m => fetchEnMap(m).then(d => [m, d])));
    for (const [m, d] of maps) {
      loadedMaps.add(m);
      if (!d || typeof d !== "object") continue;
      for (const [ru, en] of Object.entries(d)) {
        if (typeof ru === "string" && typeof en === "string" && ru && en) dict.set(ru, en);
      }
    }
  }
  if (!codexIndexed && Codex.ready) {
    codexIndexed = true;
    indexCodexTree(Codex);
  }
  return dict;
}

/** Перевести строку компендиума (имя, папку, категорию, HTML-описание). */
export function translatePackText(text) {
  if (!isEn() || typeof text !== "string" || !text || !CYR.test(text)) return text;
  const trimmed = text.trim();
  if (dict.has(text)) return dict.get(text);
  if (dict.has(trimmed)) return dict.get(trimmed);

  // Составные названия вида «Тауматургия — Путь Крови» или «Путь (Тёмные века)»
  for (const sep of [" — ", " · ", ": ", " / "]) {
    if (trimmed.includes(sep)) {
      const parts = trimmed.split(sep);
      const trParts = parts.map(p => translatePackText(p));
      if (trParts.some((p, i) => p !== parts[i])) return trParts.join(sep);
    }
  }
  const paren = /^(.+?)\s*\(([^()]+)\)$/.exec(trimmed);
  if (paren) {
    const a = translatePackText(paren[1]), b = translatePackText(paren[2]);
    if (a !== paren[1] || b !== paren[2]) return `${a} (${b})`;
  }
  // Уровень в начале строки: «1. Название» или «I. Название»
  const num = /^(\d+|[IVX]+)\.\s+(.+)$/.exec(trimmed);
  if (num) {
    const rest = translatePackText(num[2]);
    if (rest !== num[2]) return `${num[1]}. ${rest}`;
  }
  return text;
}

function translateCompendiumDom(el) {
  if (!el) return;
  for (const node of el.querySelectorAll(".folder-header h3, .folder-header .folder-name, .entry-name, .document-name")) {
    if (node.dataset.rEnDone === "1") continue;
    const raw = node.textContent;
    if (!raw || !CYR.test(raw)) continue;
    const tr = translatePackText(raw);
    if (tr !== raw) {
      node.textContent = tr;
      node.dataset.rEnDone = "1";
    }
  }
}

let registered = false;

/** Зарегистрировать динамический перевод компендиумов при английском языке интерфейса.
 *  Вызывать после i18nInit (в init язык Foundry ещё «en» до загрузки выбранного языка). */
export function registerPackI18n() {
  if (!isEn() || registered) return;
  registered = true;

  // Фоново прогреваем базовый словарь после готовности мира
  Hooks.once("ready", () => { if (isEn()) initPackDict(); });

  // 1. Окно компендиума: папки и строки списка
  Hooks.on("renderCompendium", async (app, html) => {
    if (!isEn()) return;
    const pkg = app?.collection?.metadata?.packageName;
    if (pkg !== SYSTEM_ID) return;
    await initPackDict(app.collection.metadata.name);
    const el = html instanceof HTMLElement ? html : html?.[0];
    translateCompendiumDom(el);
  });

  // 2. Просмотр карточки предмета прямо из компендиума
  const onItemRender = async (app, html) => {
    if (!isEn()) return;
    const doc = app?.document;
    if (!doc?.pack?.startsWith(`${SYSTEM_ID}.`)) return;
    await initPackDict(doc.pack);
    const el = html instanceof HTMLElement ? html : html?.[0];
    if (!el) return;
    const titleEl = el.querySelector(".window-title");
    if (titleEl && CYR.test(titleEl.textContent)) titleEl.textContent = translatePackText(titleEl.textContent);
    const nameInput = el.querySelector('input[name="name"]');
    if (nameInput && CYR.test(nameInput.value)) nameInput.value = translatePackText(nameInput.value);
    const desc = el.querySelector(".r-item-desc, .editor-content");
    if (desc && CYR.test(desc.innerHTML)) {
      const tr = translatePackText(desc.innerHTML.trim());
      if (tr !== desc.innerHTML.trim()) desc.innerHTML = tr;
    }
  };
  Hooks.on("renderVtMItemSheet", onItemRender);
  Hooks.on("renderItemSheet", onItemRender);

  // 3. Импорт предмета из системного компендиума в мир или на лист персонажа
  Hooks.on("preCreateItem", (doc, data, options) => {
    if (!isEn()) return;
    const src = data?._stats?.compendiumSource ?? options?.fromCompendium ?? "";
    const fromSys = typeof src === "string" ? src.includes(SYSTEM_ID) : !!options?.fromCompendium;
    if (!fromSys) return;
    const patch = {};
    if (typeof data.name === "string" && CYR.test(data.name)) {
      const trName = translatePackText(data.name);
      if (trName !== data.name) {
        patch.name = trName;
        patch[`flags.${SYSTEM_ID}.ruName`] = data.name;
      }
    }
    const sys = data.system ?? {};
    for (const field of ["description", "category", "group", "source"]) {
      if (typeof sys[field] === "string" && CYR.test(sys[field])) {
        const trVal = translatePackText(sys[field]);
        if (trVal !== sys[field]) patch[`system.${field}`] = trVal;
      }
    }
    if (Object.keys(patch).length) doc.updateSource(patch);
  });
}
