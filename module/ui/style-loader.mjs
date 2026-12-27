// module/ui/style-loader.mjs
// Условная загрузка таблиц стилей системы:
//  · стили линеек (styles/types/*.css, ~358 КБ) грузятся только для существ, присутствующих в мире или открываемых в окнах;
//  · стили Тёмных веков (styles/r-dark-ages*.css, ~188 КБ) — только при эпохе darkAges (а silver — только при стиле «Серебро»).
// Порядок каскада сохраняется строго:
//  1) system.json (@layer system) → 2) якорь types (@layer system) → 3) якорь da (@layer system)
//  → 4) якорь da-silver (@layer system) → 5) якорь unlayered (r-dark-ages-ui*, поверх шкуры Foundry).

import { SYSTEM_ID, SYSTEM_PATH } from "../config.mjs";
import { versionedUrl } from "../data/i18n-data.mjs";

export const LINE_CSS = {
  vampire: [],
  ghoul: ["styles/types/dhampir.css"],
  mortal: ["styles/types/mortal.css"],
  hunter: ["styles/types/hunter.css"],
  demon: ["styles/types/demon.css", "styles/types/earthbound.css"],
  mage: ["styles/types/mage.css"],
  werewolf: ["styles/types/werewolf.css", "styles/types/spirit.css"],
  wraith: ["styles/types/wraith.css"],
  changeling: ["styles/types/changeling.css"],
  spirit: ["styles/types/spirit.css"],
  creature: []
};

export const DA_LINE_CSS = {
  werewolf: "styles/r-dark-ages-werewolf.css",
  hunter: "styles/r-dark-ages-inquisitor.css",
  changeling: "styles/r-dark-ages-fae.css",
  mage: "styles/r-dark-ages-mage.css",
  wraith: "styles/r-dark-ages-wraith.css",
  demon: "styles/r-dark-ages-demon.css"
};

const loaded = new Set();
const activeLines = new Set();
let anchors = null;

function ensureAnchors() {
  if (anchors || typeof document === "undefined" || !document.head) return anchors;
  const mk = name => {
    const c = document.createComment(`vtm20-css:${name}`);
    document.head.appendChild(c);
    return c;
  };
  anchors = {
    types: mk("types"),
    da: mk("da"),
    daSilver: mk("da-silver"),
    unlayered: mk("unlayered")
  };
  return anchors;
}

function cssHref(relPath) {
  const base = `${SYSTEM_PATH}/${relPath}`;
  const routed = globalThis.foundry?.utils?.getRoute ? foundry.utils.getRoute(base) : base;
  return versionedUrl(routed);
}

/** Вставить таблицу стилей в указанный слот каскада (один раз). */
function loadSheet(relPath, slot = "types", { layered = true } = {}) {
  if (!relPath || loaded.has(relPath) || typeof document === "undefined" || !document.head) return false;
  if (document.querySelector(`[data-r-css="${relPath}"], link[href*="${relPath}"]`)) {
    loaded.add(relPath);
    return false;
  }
  const a = ensureAnchors();
  const anchor = a?.[slot];
  const href = cssHref(relPath);
  let node;
  if (layered) {
    // @import ... layer(system) кладёт условный CSS ровно в тот же @layer system, что и system.json,
    // не позволяя ему перебить внеслоевые стили (r-dark-ages-ui.css и модули).
    node = document.createElement("style");
    node.dataset.rCss = relPath;
    node.textContent = `@import url("${href}") layer(system);`;
  } else {
    node = document.createElement("link");
    node.rel = "stylesheet";
    node.dataset.rCss = relPath;
    node.href = href;
  }
  if (anchor?.parentNode) anchor.parentNode.insertBefore(node, anchor);
  else document.head.appendChild(node);
  loaded.add(relPath);
  return true;
}

function isDarkAges() {
  try { return game.settings.get(SYSTEM_ID, "era") === "darkAges"; } catch { return false; }
}

function isSilver() {
  try { return game.settings.get(SYSTEM_ID, "daStyle") !== "gold"; } catch { return true; }
}

/** Подключить CSS конкретной сверхъестественной линейки (и её тему Тёмных веков, если активна эпоха darkAges). */
export function ensureLineStyles(line) {
  if (!line) return;
  const key = line === "inquisitor" ? "hunter" : line === "dhampir" ? "ghoul" : line === "earthbound" ? "demon" : line;
  activeLines.add(key);
  for (const f of LINE_CSS[key] ?? []) loadSheet(f, "types", { layered: true });
  if (isDarkAges() && DA_LINE_CSS[key]) loadSheet(DA_LINE_CSS[key], "da", { layered: true });
}

/** Подключить CSS всех линеек (для Мастера создания, Генератора и Атласа, где можно переключиться на любую линейку). */
export function ensureAllLineStyles() {
  for (const k of Object.keys(LINE_CSS)) ensureLineStyles(k);
}

/** Подключить CSS эпохи Тёмных веков (и стиля «Серебро»), если они включены. */
export function syncEraStyles() {
  if (!isDarkAges()) return;
  loadSheet("styles/r-dark-ages.css", "da", { layered: true });
  loadSheet("styles/r-dark-ages-ui.css", "unlayered", { layered: false });
  if (isSilver()) {
    loadSheet("styles/r-dark-ages-silver.css", "daSilver", { layered: true });
    loadSheet("styles/r-dark-ages-ui-silver.css", "unlayered", { layered: false });
  }
  for (const k of activeLines) {
    if (DA_LINE_CSS[k]) loadSheet(DA_LINE_CSS[k], "da", { layered: true });
  }
}

/** Просканировать актёров мира и подключить стили только для присутствующих линеек. */
export function syncWorldLineStyles() {
  const seen = new Set();
  for (const a of game.actors ?? []) {
    if (a?.type) seen.add(a.type);
    if (a?.type === "mortal" && (a.system?.kinfolk?.on || a.system?.kami?.on || a.system?.fomor?.on)) seen.add("werewolf");
    if (a?.type === "mortal" && (a.system?.spirit?.on)) seen.add("spirit");
    if (a?.type === "mortal" && a.system?.thrall?.on) seen.add("demon");
  }
  for (const k of seen) ensureLineStyles(k);
}

/** Зарегистрировать хуки подгрузки стилей при создании актёров, открытии листов и рендере карточек чата. */
export function registerStyleLoader() {
  Hooks.on("createActor", a => ensureLineStyles(a?.type));
  Hooks.on("renderVtMActorSheet", app => ensureLineStyles(app?.document?.type));
  Hooks.on("renderSpiritSheet", () => ensureLineStyles("spirit"));
  Hooks.on("renderChatMessageHTML", (_msg, html) => {
    const el = html instanceof HTMLElement ? html : html?.[0];
    if (!el) return;
    const m = el.innerHTML?.match(/\br-type-([a-z]+)\b/);
    if (m) ensureLineStyles(m[1]);
  });
}

/** Диагностика загруженных условных таблиц стилей. */
export function loadedStyleStats() {
  return { count: loaded.size, files: [...loaded], lines: [...activeLines] };
}
