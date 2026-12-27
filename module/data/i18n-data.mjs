// module/data/i18n-data.mjs
// Двуязычный слой данных системы: при английском языке интерфейса (game.i18n.lang === "en")
// подгружает поверх data/<имя>.json наложение data/en/<имя>.json и подставляет английские имена
// (из поля .en и словаря), сохраняя русские имена в .ru для обратной совместимости со старыми персонажами.
// Для русского интерфейса накладных расходов нет — data/en/ вообще не запрашивается.

import { SYSTEM_ID, SYSTEM_PATH } from "../config.mjs";

/* ── Сетевой профиль (Radmin VPN / HTTP/1.1), устойчивый fetch и IndexedDB-кэш справочников ── */

const DATA_DB_NAME = "vtm20-kamen-data-cache";
const DATA_DB_VER = 1;
const DATA_STORE = "json";

const sysVer = () => String(globalThis.game?.system?.version || "dev");

/**
 * Определяет сетевой режим клиента:
 *  · `26.x.x.x` — подсеть Radmin VPN;
 *  · удалённый plain HTTP (`http://IP:30000`) — жёсткий лимит 6 HTTP/1.1-сокетов, высокий RTT, нет CacheStorage;
 *  · клиентская настройка `networkMode` (`auto` / `radmin` / `normal`) позволяет принудительно включить/выключить.
 */
export function getNetworkProfile() {
  const loc = globalThis.location;
  const host = String(loc?.hostname || "");
  const proto = String(loc?.protocol || "");
  const isLocalhost = !host || /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/i.test(host);
  const isRadminHost = /^26\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
  const isRemoteHttp = !isLocalhost && proto === "http:";
  const conn = globalThis.navigator?.connection;
  const saveData = Boolean(conn?.saveData || conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g");
  let mode = "auto";
  try {
    const v = globalThis.game?.settings?.get?.(SYSTEM_ID, "networkMode");
    if (v === "radmin" || v === "normal" || v === "auto") mode = v;
  } catch {}
  const radmin = mode === "radmin" || (mode === "auto" && (isRadminHost || isRemoteHttp || saveData));
  const useIdbCache = radmin || !isLocalhost;
  return {
    mode,
    radmin,
    isRadminHost,
    isRemoteHttp,
    isLocalhost,
    saveData,
    useIdbCache,
    maxConcurrent: radmin ? 3 : 6,
    timeoutMs: radmin ? 25000 : 12000,
    retries: radmin ? 3 : 2,
    deferUnusedLines: radmin,
    lazySounds: radmin
  };
}

export const isRadminMode = () => getNetworkProfile().radmin;

/** Добавляет версию системы (?v=...) к локальному пути, чтобы кэш браузера безопасно переживал F5 и сбрасывался на релизе. */
export function versionedUrl(url) {
  const s = String(url ?? "");
  if (!s || s.includes("?") || /^https?:\/\//i.test(s) || s.startsWith("data:")) return s;
  const v = sysVer();
  return v && v !== "dev" ? `${s}?v=${encodeURIComponent(v)}` : s;
}

const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * Устойчивый fetch с таймаутом и повторными попытками (экспоненциальный бэкофф + джиттер).
 * Переживает кратковременные обрывы/потери пакетов в Radmin VPN; 404 и отмену вызывающего не повторяет.
 */
export async function fetchResilient(url, { timeoutMs, retries, signal, ...init } = {}) {
  const prof = getNetworkProfile();
  const maxRetries = Math.max(0, retries ?? prof.retries);
  const perAttemptMs = Math.max(2000, timeoutMs ?? prof.timeoutMs);
  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const ctrl = new AbortController();
    const onParentAbort = () => ctrl.abort();
    signal?.addEventListener?.("abort", onParentAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(), perAttemptMs);
    try {
      const resp = await fetch(url, { ...init, signal: ctrl.signal });
      if (resp.ok || !RETRY_STATUS.has(resp.status) || attempt === maxRetries) return resp;
      lastErr = new Error(`HTTP ${resp.status} for ${url}`);
    } catch (err) {
      if (signal?.aborted) throw err;
      lastErr = err;
      if (attempt === maxRetries) throw err;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onParentAbort);
    }
    const base = 350 * (2 ** attempt);
    await sleep(base + Math.round(Math.random() * 250));
  }
  throw lastErr ?? new Error(`Fetch failed for ${url}`);
}

// Планировщик HTTP/1.1 для data/*.json: в режиме Radmin VPN держит <= 3 параллельных запроса,
// оставляя 3 из 6 сокетов браузера свободными для сцен, чата, портретов и Socket.IO.
let _netActive = 0;
const _netQueue = [];
function _pumpDataNet() {
  const cap = getNetworkProfile().maxConcurrent;
  while (_netActive < cap && _netQueue.length > 0) {
    const job = _netQueue.shift();
    _netActive++;
    Promise.resolve().then(job.fn).then(job.res, job.rej).finally(() => {
      _netActive = Math.max(0, _netActive - 1);
      _pumpDataNet();
    });
  }
}
export function scheduleDataNet(fn) {
  return new Promise((res, rej) => {
    _netQueue.push({ fn, res, rej });
    _pumpDataNet();
  });
}

// Постоянный локальный IndexedDB-кэш справочников (работает и на http://26.x.x.x:30000, где CacheStorage отключён!).
let _dbPromise = null;
let _dbDisabled = false;
const _pendingPut = new Map();
let _flushTimer = 0;

function openDataDb() {
  if (_dbDisabled) return Promise.resolve(null);
  if (_dbPromise) return _dbPromise;
  if (typeof indexedDB === "undefined") { _dbDisabled = true; return Promise.resolve(null); }
  _dbPromise = new Promise(resolve => {
    try {
      const req = indexedDB.open(DATA_DB_NAME, DATA_DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DATA_STORE)) db.createObjectStore(DATA_STORE, { keyPath: "k" });
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { try { db.close(); } catch {} _dbPromise = null; };
        resolve(db);
        setTimeout(() => purgeOldDataVersions(db), 1200);
      };
      req.onerror = () => { _dbDisabled = true; resolve(null); };
      req.onblocked = () => resolve(null);
    } catch {
      _dbDisabled = true;
      resolve(null);
    }
  });
  return _dbPromise;
}

function purgeOldDataVersions(db) {
  if (!db || _dbDisabled) return;
  const prefix = `${sysVer()}:`;
  try {
    const tx = db.transaction(DATA_STORE, "readwrite");
    const os = tx.objectStore(DATA_STORE);
    const curReq = os.openKeyCursor();
    curReq.onsuccess = () => {
      const cur = curReq.result;
      if (!cur) return;
      if (typeof cur.key === "string" && !cur.key.startsWith(prefix)) os.delete(cur.key);
      cur.continue();
    };
  } catch {}
}

async function flushDataDbWrites() {
  clearTimeout(_flushTimer);
  _flushTimer = 0;
  if (_dbDisabled || !_pendingPut.size) return;
  const batch = [..._pendingPut.values()];
  _pendingPut.clear();
  const db = await openDataDb();
  if (!db) return;
  await new Promise(resolve => {
    try {
      const tx = db.transaction(DATA_STORE, "readwrite");
      const os = tx.objectStore(DATA_STORE);
      for (const rec of batch) os.put(rec);
      tx.oncomplete = resolve;
      tx.onerror = resolve;
      tx.onabort = resolve;
    } catch { resolve(); }
  });
}

async function idbGetText(rawKey) {
  const k = `${sysVer()}:${rawKey}`;
  const queued = _pendingPut.get(k);
  if (queued) return queued.v;
  const db = await openDataDb();
  if (!db) return null;
  return new Promise(resolve => {
    try {
      const req = db.transaction(DATA_STORE, "readonly").objectStore(DATA_STORE).get(k);
      req.onsuccess = () => resolve(typeof req.result?.v === "string" ? req.result.v : null);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

function idbPutText(rawKey, text) {
  if (_dbDisabled || typeof text !== "string" || !text.length) return;
  const k = `${sysVer()}:${rawKey}`;
  _pendingPut.set(k, { k, v: text, sz: text.length, ts: Date.now() });
  if (_pendingPut.size >= 16) flushDataDbWrites();
  else if (!_flushTimer) _flushTimer = setTimeout(flushDataDbWrites, 300);
}

export async function idbHasDataKey(rawKey) {
  if (!getNetworkProfile().useIdbCache) return false;
  const k = `${sysVer()}:${rawKey}`;
  if (_pendingPut.has(k)) return true;
  const db = await openDataDb();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const req = db.transaction(DATA_STORE, "readonly").objectStore(DATA_STORE).count(k);
      req.onsuccess = () => resolve(req.result > 0);
      req.onerror = () => resolve(false);
    } catch { resolve(false); }
  });
}

export async function getDataCacheStats() {
  await flushDataDbWrites();
  const db = await openDataDb();
  if (!db) return { available: false, count: 0, bytes: 0, version: sysVer() };
  return new Promise(resolve => {
    try {
      const prefix = `${sysVer()}:`;
      let count = 0, bytes = 0;
      const req = db.transaction(DATA_STORE, "readonly").objectStore(DATA_STORE).openCursor();
      req.onsuccess = () => {
        const cur = req.result;
        if (!cur) return resolve({ available: true, count, bytes, version: sysVer() });
        if (typeof cur.value?.k === "string" && cur.value.k.startsWith(prefix)) {
          count++;
          bytes += Number(cur.value.sz) || cur.value.v?.length || 0;
        }
        cur.continue();
      };
      req.onerror = () => resolve({ available: true, count: 0, bytes: 0, version: sysVer() });
    } catch { resolve({ available: false, count: 0, bytes: 0, version: sysVer() }); }
  });
}

export async function clearDataCache() {
  _pendingPut.clear();
  clearTimeout(_flushTimer);
  _flushTimer = 0;
  _enCache.clear();
  _jsonInFlight.clear();
  const db = await openDataDb();
  if (!db) return false;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(DATA_STORE, "readwrite");
      tx.objectStore(DATA_STORE).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch { resolve(false); }
  });
}

const _jsonInFlight = new Map();

/**
 * Загрузить системный JSON-файл с IndexedDB-кэшем (на Radmin VPN / удалённом клиенте — 0 байт на повторных визитах),
 * HTTP/1.1-планировщиком и автоповторами при сбоях сети.
 */
export async function fetchJsonCached(relPath, { cacheKey = relPath, allow404 = false } = {}) {
  const prof = getNetworkProfile();
  if (prof.useIdbCache) {
    const hit = await idbGetText(cacheKey);
    if (hit) {
      try { return JSON.parse(hit); } catch {}
    }
  }
  let p = _jsonInFlight.get(cacheKey);
  if (!p) {
    const url = versionedUrl(`${SYSTEM_PATH}/${relPath}`);
    p = scheduleDataNet(async () => {
      const r = await fetchResilient(url, { cache: prof.useIdbCache ? "force-cache" : "default" });
      if (!r.ok) {
        if (allow404 && r.status === 404) return null;
        throw new Error(`HTTP ${r.status} loading ${relPath}`);
      }
      const txt = await r.text();
      const parsed = JSON.parse(txt);
      if (prof.useIdbCache) idbPutText(cacheKey, txt);
      return parsed;
    }).finally(() => { _jsonInFlight.delete(cacheKey); });
    _jsonInFlight.set(cacheKey, p);
  }
  return p;
}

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

/** Загрузить словарь перевода data/en/<name>.json (кэшируется в RAM + IndexedDB; при 404 возвращает null). */
export async function fetchEnMap(name) {
  if (_enCache.has(name)) return _enCache.get(name);
  const p = fetchJsonCached(`data/en/${name}.json`, { cacheKey: `en:${name}`, allow404: true })
    .catch(() => { _enCache.delete(name); return null; });
  _enCache.set(name, p);
  return p;
}

/**
 * Загрузить data/<name>.json; при английском языке — наложить data/en/<name>.json и .en-имена.
 * Используется в Codex.load() и Codex.loadTexts().
 */
export async function fetchData(name) {
  const baseReq = fetchJsonCached(`data/${name}.json`, { cacheKey: `base:${name}` });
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

/** Совпадает ли имя Фона (RU или EN) с заданным каноническим ключом («Поколение», «Generation», «Домен»…). */
export function matchBgName(actual, ruOrEn) {
  const a = norm(actual), b = norm(ruOrEn);
  if (!a || !b) return false;
  if (a === b) return true;
  return Boolean(BG_ALIASES[b]?.includes(a) || BG_ALIASES[a]?.includes(b));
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
