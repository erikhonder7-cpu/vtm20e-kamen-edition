// tests/setup.mjs
// Минимальные заглушки глобалов Foundry VTT v14 для быстрых модульных тестов (node:test, без запуска сервера).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ruTree = JSON.parse(fs.readFileSync(path.join(ROOT, "lang/ru.json"), "utf8"));
const enTree = JSON.parse(fs.readFileSync(path.join(ROOT, "lang/en.json"), "utf8"));

if (typeof Math.clamp !== "function") {
  Math.clamp = (v, min, max) => Math.min(max, Math.max(min, v));
}

function getProp(obj, key) {
  return String(key ?? "").split(".").reduce((o, p) => (o && typeof o === "object" ? o[p] : undefined), obj);
}

const settingsStore = new Map([
  ["vtm20e-kamen-edition.era", "revolution"],
  ["vtm20e-kamen-edition.reckoning", "ad"],
  ["vtm20e-kamen-edition.currency", "auto"],
  ["vtm20e-kamen-edition.assignatRate", 100],
  ["vtm20e-kamen-edition.customCurrencies", []],
  ["vtm20e-kamen-edition.latitude", 48.86],
  ["vtm20e-kamen-edition.longitude", 2.35],
  ["vtm20e-kamen-edition.utcOffset", 1],
  ["vtm20e-kamen-edition.clock", {}]
]);

const hookHandlers = new Map();

export function setSetting(key, value, scope = "vtm20e-kamen-edition") {
  settingsStore.set(`${scope}.${key}`, value);
}

export function setLang(lang) {
  globalThis.game.i18n.lang = lang;
  globalThis.game.i18n.translations = String(lang).toLowerCase().startsWith("ru") ? ruTree : enTree;
}

export function getRegisteredHooks(name) {
  return hookHandlers.get(name) ?? [];
}

export function clearRegisteredHooks() {
  hookHandlers.clear();
}

export function installFoundryStubs() {
  if (globalThis.__VTM20_TEST_STUBS__) return;
  globalThis.__VTM20_TEST_STUBS__ = true;

  class StubApp {}
  globalThis.foundry = {
    applications: {
      api: {
        ApplicationV2: StubApp,
        HandlebarsApplicationMixin: Base => class extends Base {},
        DialogV2: { prompt: async () => null, confirm: async () => false, wait: async () => null }
      },
      sheets: { ActorSheetV2: StubApp, ItemSheetV2: StubApp }
    },
    abstract: { TypeDataModel: class {} },
    data: { fields: {} },
    utils: {
      getProperty: getProp,
      escapeHTML: s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
      getRoute: p => p,
      deepClone: x => structuredClone(x),
      debounce: fn => fn
    }
  };

  globalThis.Hooks = {
    on(name, fn) {
      if (!hookHandlers.has(name)) hookHandlers.set(name, []);
      hookHandlers.get(name).push(fn);
      return fn;
    },
    once(name, fn) { return this.on(name, fn); },
    callAll() {}
  };

  globalThis.CONFIG = { Actor: { dataModels: {} }, Item: { dataModels: {} }, ChatMessage: {}, statusEffects: [] };
  globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 } };
  globalThis.Combat = class {};
  globalThis.Actor = class {};
  globalThis.Item = class {};
  globalThis.ui = { notifications: { info() {}, warn() {}, error() {} } };

  globalThis.game = {
    system: { id: "vtm20e-kamen-edition", version: "6.2.1" },
    user: { id: "gm", isGM: true, name: "GM" },
    users: { activeGM: null, get: () => null },
    actors: [],
    scenes: new Map(),
    time: { serverTime: null },
    i18n: {
      lang: "ru",
      translations: ruTree,
      _fallback: enTree,
      has(k) { return getProp(this.translations, k) !== undefined || getProp(this._fallback, k) !== undefined; },
      localize(k) {
        const v = getProp(this.translations, k) ?? getProp(this._fallback, k);
        return typeof v === "string" ? v : k;
      },
      format(k, data = {}) {
        let s = this.localize(k);
        for (const [dk, dv] of Object.entries(data)) s = s.replaceAll(`{${dk}}`, String(dv));
        return s;
      }
    },
    settings: {
      settings: settingsStore,
      get(scope, key) { return settingsStore.get(`${scope}.${key}`); },
      async set(scope, key, val) { settingsStore.set(`${scope}.${key}`, val); },
      register() {}
    }
  };
}

installFoundryStubs();
