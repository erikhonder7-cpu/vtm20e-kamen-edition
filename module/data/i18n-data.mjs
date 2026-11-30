// module/data/i18n-data.mjs
// Двуязычный слой данных системы: при английском языке интерфейса (game.i18n.lang === "en")
// подгружает поверх data/<имя>.json наложение data/en/<имя>.json и подставляет английские имена
// (из поля .en и словаря), сохраняя русские имена в .ru для обратной совместимости со старыми персонажами.
// Для русского интерфейса накладных расходов нет — data/en/ вообще не запрашивается.

import { SYSTEM_PATH } from "../config.mjs";

/** Английский режим интерфейса (русский — только при явном lang === "ru"). */
export const isEn = () => {
  const lang = globalThis.game?.i18n?.lang;
  return !!lang && !String(lang).toLowerCase().startsWith("ru");
};

/** Простая двуязычная строка для небольших таблиц в коде (equipment, glossary, effects…). */
export const tr = (ru, en) => (isEn() ? en : ru);

let _modMap = null;
let _glossaryEn = null;

/** Установить загруженный словарь data/en/module-strings.json (вызывает Codex.load при lang=en). */
export function setModEnMap(m) { _modMap = m && typeof m === "object" ? m : null; }
/** Установить загруженный глоссарий data/en/glossary.json (вызывает Codex.load при lang=en). */
export function setGlossaryEn(g) { _glossaryEn = g && typeof g === "object" ? g : null; }
export function getGlossaryEn() { return _glossaryEn; }

/** Перевести строку из встроенных таблиц кода через data/en/module-strings.json. */
export const tData = s => (isEn() && typeof s === "string" && _modMap && s in _modMap) ? _modMap[s] : s;

const _proxyCache = new WeakMap();
/**
 * Прозрачный Proxy поверх массивов/объектов данных в module/:
 * при RU возвращает оригинал без накладных расходов; при EN подставляет переводы из module-strings.json и поля .en.
 */
export function localized(target) {
  if (!target || typeof target !== "object") return target;
  if (_proxyCache.has(target)) return _proxyCache.get(target);
  const p = new Proxy(target, {
    get(obj, prop, receiver) {
      const val = Reflect.get(obj, prop, receiver);
      if (!isEn() || typeof prop === "symbol") return val;
      if (typeof val === "function") return val.bind(receiver);
      if (prop === "name" && typeof val === "string" && CYR.test(val)) {
        if (_modMap && val in _modMap) return _modMap[val];
        if (typeof obj.en === "string" && obj.en.trim()) return obj.en.trim();
        return val;
      }
      if (typeof val === "string") {
        if (SKIP_KEYS.has(prop)) return val;
        return (_modMap && val in _modMap) ? _modMap[val] : val;
      }
      if (val && typeof val === "object") return localized(val);
      return val;
    }
  });
  _proxyCache.set(target, p);
  return p;
}

/** Поля-идентификаторы, которые никогда не подлежат текстовой замене при наложении data/en/. */
const SKIP_KEYS = new Set([
  "key", "id", "ru", "en", "icon", "img", "src", "path", "kind", "line", "era",
  "trait1", "trait2", "discipline", "clan", "sect", "virtue", "order", "category",
  "aspect", "stage", "proc", "book", "attr", "ability", "breed", "auspice", "tribe", "fera",
  "lore", "house", "faction", "kith", "art", "realm", "arc", "legion", "guild", "creed",
  "color", "cls", "theme", "mode", "damageType", "roll", "mods", "set", "cost", "source"
]);

const CYR = /[А-Яа-яЁё]/;

/**
 * Применить английское наложение map ({ [ru]: en }) к дереву данных на месте.
 * 1) Объекты с .en и русским .name получают .ru = прежнее .name, а .name = map[ru] || .en.
 * 2) Все прочие строковые значения (кроме SKIP_KEYS) заменяются через map[val], если перевод есть.
 */
export function applyEnOverlay(node, map = null) {
  if (!node || typeof node !== "object") return node;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const v = node[i];
      if (typeof v === "string") {
        if (map && v in map) node[i] = map[v];
      } else if (v && typeof v === "object") {
        applyEnOverlay(v, map);
      }
    }
    return node;
  }
  // сначала сохраняем русское имя и переносим .en → .name
  if (typeof node.name === "string" && CYR.test(node.name)) {
    const orig = node.name;
    if (map && orig in map) {
      node.ru ??= orig;
      node.name = map[orig];
    } else if (typeof node.en === "string" && node.en.trim()) {
      node.ru ??= orig;
      node.name = node.en.trim();
    }
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === "name" || SKIP_KEYS.has(k)) continue;
    if (typeof v === "string") {
      if (map && v in map) node[k] = map[v];
    } else if (v && typeof v === "object") {
      applyEnOverlay(v, map);
    }
  }
  return node;
}

const _enCache = new Map();

/** Загрузить словарь перевода data/en/<name>.json (кэшируется; при 404 возвращает null). */
export async function fetchEnMap(name) {
  if (_enCache.has(name)) return _enCache.get(name);
  const p = fetch(`${SYSTEM_PATH}/data/en/${name}.json`)
    .then(r => (r.ok ? r.json() : null))
    .catch(() => null);
  _enCache.set(name, p);
  return p;
}

/**
 * Загрузить data/<name>.json; при английском языке — наложить data/en/<name>.json и .en-имена.
 * Используется в Codex.load() и Codex.loadTexts().
 */
export async function fetchData(name) {
  const baseReq = fetch(`${SYSTEM_PATH}/data/${name}.json`).then(r => {
    if (!r.ok) throw new Error(`HTTP ${r.status} loading data/${name}.json`);
    return r.json();
  });
  if (!isEn()) return baseReq;
  const [raw, enMap] = await Promise.all([baseReq, fetchEnMap(name)]);
  return applyEnOverlay(raw, enMap);
}

/**
 * Каноническое соответствие ключевых Фонов (RU ↔ EN) для механики (Поколение, Домен, Стадо,
 * Богатство, Влияние, Убежище, Святые реликвии, Договоры, Поклонение, Культ и т.д.).
 */
export const BG_ALIASES = {
  "поколение": ["поколение", "generation"],
  "домен": ["домен", "domain"],
  "стадо": ["стадо", "herd"],
  "богатство": ["богатство", "ресурсы", "resources"],
  "ресурсы": ["ресурсы", "богатство", "resources"],
  "влияние": ["влияние", "influence"],
  "союзники": ["союзники", "allies"],
  "информаторы": ["информаторы", "связи", "contacts"],
  "связи": ["связи", "информаторы", "contacts"],
  "подручные": ["подручные", "retainers"],
  "убежище": ["убежище", "haven"],
  "общее убежище": ["общее убежище", "shared haven"],
  "слава": ["слава", "fame"],
  "статус": ["статус", "status"],
  "наставник": ["наставник", "ментор", "mentor"],
  "ментор": ["ментор", "наставник", "mentor"],
  "судьба": ["судьба", "destiny"],
  "родня": ["родня", "kinfolk"],
  "тотем": ["тотем", "totem"],
  "обиталище": ["обиталище", "haunt"],
  "договоры": ["договоры", "pacts"],
  "запасы": ["запасы", "hoard"],
  "поклонение": ["поклонение", "worship"],
  "культ": ["культ", "cult"],
  "святые реликвии": ["святые реликвии", "holy relics"],
  "паства": ["паства", "flock"],
  "капитул": ["капитул", "chapter house"],
  "раскрытие": ["раскрытие", "exposure"],
  "сан": ["сан", "rank"],
  "аватар": ["аватар", "avatar", "гений", "genius"],
  "оболочка": ["оболочка", "husk"],
  "древность": ["древность", "antiquity"],
  "мемориум": ["мемориум", "memoriam"],
  "эйдолон": ["эйдолон", "eidolon"],
  "наследие": ["наследие", "legacy"],
  "реликвия": ["реликвия", "relic"],
  "артефакт": ["артефакт", "artifact"]
};

const norm = s => String(s ?? "").toLowerCase().replace(/ё/g, "е").trim();

/** Совпадает ли имя Фона (RU или EN) с заданным русским ключом («Поколение», «Домен»…). */
export function matchBgName(actual, ruOrEn) {
  const a = norm(actual), b = norm(ruOrEn);
  if (!a || !b) return false;
  if (a === b) return true;
  const list = BG_ALIASES[b];
  return !!list && list.includes(a);
}

/** Все варианты имени Фона (RU + EN) для поиска по объекту/словарю (st.bg, pools…). */
export function bgVariants(name) {
  const k = norm(name);
  const base = BG_ALIASES[k] ?? [k];
  return [...new Set([name, ...base])];
}

/** Значение Фона у актёра по каноническому имени (узнаёт и RU, и EN). */
export function actorBgDots(actor, ruOrEn) {
  let max = 0;
  for (const i of actor?.items ?? []) {
    if (i.type !== "background") continue;
    if (matchBgName(i.name, ruOrEn) || matchBgName(i.system?.en, ruOrEn) || matchBgName(i.system?.source, ruOrEn)) {
      max = Math.max(max, Number(i.system?.value) || 0);
    }
  }
  return max;
}
