// tools/en_extract.mjs
// Извлекает все уникальные русские строки для data/en/*.json (без книг правил) и проверяет покрытие.
// Вся работа ведётся строго на диске D (внутри tools/.cache/en-work/).
// Запуск:
//   node tools/en_extract.mjs --status           — отчёт по покрытию data/en/*.json
//   node tools/en_extract.mjs --dump-mod         — извлечь module-strings.json (исходник для перевода)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = path.join(ROOT, "data");
const EN_DIR = path.join(DATA_DIR, "en");
const CYR = /[А-Яа-яЁё]/;

export const SKIP_FILES = new Set([
  "rules.json", "dark-ages-rules.json", "demon-rules.json", "werewolf-rules.json",
  "rules-ghouls.json", "rules-homerules.json", "rules-infernal.json", "strategy-guide.json",
  "mage-books.json", "changeling-books.json", "wraith-books.json", "werewolf-books.json",
  "assets.json"
]);

export const SKIP_KEYS = new Set([
  "key", "id", "ru", "en", "icon", "img", "src", "path", "kind", "line", "era",
  "trait1", "trait2", "discipline", "clan", "sect", "virtue", "order", "category",
  "aspect", "stage", "proc", "book", "attr", "ability", "breed", "auspice", "tribe", "fera",
  "lore", "house", "faction", "kith", "art", "realm", "arc", "legion", "guild", "creed",
  "color", "cls", "theme", "mode", "damageType", "roll", "mods", "set", "cost", "source"
]);

export function collectJsonStrings(node, out = new Set()) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const v of node) {
      if (typeof v === "string" && CYR.test(v)) out.add(v);
      else if (v && typeof v === "object") collectJsonStrings(v, out);
    }
    return out;
  }
  const hasEnName = typeof node.en === "string" && node.en.trim().length > 0;
  for (const [k, v] of Object.entries(node)) {
    if (SKIP_KEYS.has(k)) continue;
    if (k === "name" && hasEnName) continue;
    if (typeof v === "string" && CYR.test(v)) out.add(v);
    else if (v && typeof v === "object") collectJsonStrings(v, out);
  }
  return out;
}

/** Собрать все уникальные русские строки из встроенных таблиц module/. */
export async function collectModuleStrings() {
  globalThis.game = { i18n: { lang: "ru", localize: k => k, format: k => k, has: () => false }, settings: { get: () => "" } };
  globalThis.foundry = { utils: { escapeHTML: s => s, deepClone: x => structuredClone(x) }, applications: { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: C => C }, handlebars: {} } };
  globalThis.Hooks = { on() {}, once() {} };
  globalThis.CONFIG = {};
  const load = rel => import(pathToFileURL(path.join(ROOT, rel)).href);
  const out = new Set();
  const add = s => { if (typeof s === "string" && CYR.test(s)) out.add(s); };
  const walk = node => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { for (const v of node) typeof v === "string" ? add(v) : walk(v); return; }
    const hasEnName = typeof node.en === "string" && node.en.trim().length > 0;
    for (const [k, v] of Object.entries(node)) {
      if (SKIP_KEYS.has(k)) continue;
      if (k === "name" && hasEnName) continue;
      if (typeof v === "string") add(v);
      else if (v && typeof v === "object") walk(v);
    }
  };

  const eq = await load("module/data/equipment.mjs");
  walk(eq.WEAPON_PRESETS); walk(eq.ARMOR_PRESETS); walk(eq.GEAR_PRESETS);
  const cs = await load("module/data/changeling-societies.mjs");
  walk(cs.SOCIETIES); walk(cs.SHADOW_COURT);
  const cf = await load("module/data/changeling-foes.mjs");
  walk(cf.DAUNTAIN_BRANDS); walk(cf.RUIN); walk(cf.STIGMAS); walk(cf.BESTOWMENTS);
  const eb = await load("module/data/eb-servants.mjs");
  walk(eb.EB_POWERS); walk(eb.EB_STIGMATA);

  // revenants (both modern & darkAges overrides)
  const rev = await load("module/data/revenants.mjs");
  for (const k of Object.keys(rev.REVENANT_FAMILIES)) walk(rev.REVENANT_FAMILIES[k]);
  globalThis.game.settings.get = () => "darkAges";
  for (const k of Object.keys(rev.REVENANT_FAMILIES)) walk(rev.REVENANT_FAMILIES[k]);
  globalThis.game.settings.get = () => "";

  // merit-mods hints
  const mm = await load("module/data/merit-mods.mjs");
  for (const rules of Object.values(mm.MERIT_MODS)) {
    for (const r of Array.isArray(rules) ? rules : [rules]) add(r.hint);
  }

  // natural weapon names in effects, zulo, arcanos, bogatyr, edge, gift
  const fxFiles = [
    "module/data/effects.mjs", "module/data/zulo.mjs", "module/data/arcanos-effects.mjs",
    "module/data/bogatyr.mjs", "module/data/edge-effects.mjs", "module/data/gift-effects.mjs"
  ];
  for (const rel of fxFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    for (const m of src.matchAll(/weapon\s*:\s*\{[^}]*name\s*:\s*"([^"]+)"/g)) add(m[1]);
    for (const m of src.matchAll(/\{\s*name\s*:\s*"([^"]+)",\s*kind\s*:\s*"(?:brawl|melee|firearms|thrown)"/g)) add(m[1]);
  }

  // npc-roles & npc-build labels
  const nr = await load("module/apps/npc-roles.mjs");
  for (const r of nr.ROLES ?? []) { add(r.label); for (const s of r.subs ?? []) add(s.label); for (const s of nr.subsForEra(r, "darkAges")) add(s.label); }
  for (const p of nr.POWERS ?? []) add(p.label);
  const nbSrc = fs.readFileSync(path.join(ROOT, "module/apps/npc-build.mjs"), "utf8");
  for (const m of nbSrc.matchAll(/\{\s*key:\s*"[^"]+",[^}]*label:\s*"([^"]+)"/g)) add(m[1]);

  return [...out];
}

const args = process.argv.slice(2);
if (args.includes("--dump-mod")) {
  const workDir = path.join(ROOT, "tools", ".cache", "en-work");
  fs.mkdirSync(workDir, { recursive: true });
  const strings = await collectModuleStrings();
  fs.writeFileSync(path.join(workDir, "module-strings-src.json"), JSON.stringify(strings, null, 2), "utf8");
  console.log(`Extracted ${strings.length} unique module strings -> tools/.cache/en-work/module-strings-src.json`);
} else if (args.includes("--status") || !args.length) {
  fs.mkdirSync(EN_DIR, { recursive: true });
  const files = fs.readdirSync(DATA_DIR).filter(f => f.endsWith(".json") && !SKIP_FILES.has(f)).sort();
  let totalAll = 0, doneAll = 0;
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), "utf8"));
    const need = [...collectJsonStrings(j)];
    const enPath = path.join(EN_DIR, f);
    const have = fs.existsSync(enPath) ? JSON.parse(fs.readFileSync(enPath, "utf8")) : {};
    const done = need.filter(s => typeof have[s] === "string" && have[s].trim().length > 0 && !CYR.test(have[s])).length;
    totalAll += need.length; doneAll += done;
    const pct = need.length ? Math.round((done / need.length) * 100) : 100;
    console.log(`${f.padEnd(26)} ${String(done).padStart(5)}/${String(need.length).padEnd(5)} (${String(pct).padStart(3)}%)`);
  }
  const modNeed = await collectModuleStrings();
  const modPath = path.join(EN_DIR, "module-strings.json");
  const modHave = fs.existsSync(modPath) ? JSON.parse(fs.readFileSync(modPath, "utf8")) : {};
  const modDone = modNeed.filter(s => typeof modHave[s] === "string" && modHave[s].trim().length > 0 && !CYR.test(modHave[s])).length;
  totalAll += modNeed.length; doneAll += modDone;
  console.log(`${"module-strings.json".padEnd(26)} ${String(modDone).padStart(5)}/${String(modNeed.length).padEnd(5)} (${String(Math.round((modDone / (modNeed.length || 1)) * 100)).padStart(3)}%)`);
  const glPath = path.join(EN_DIR, "glossary.json");
  console.log(`${"glossary.json".padEnd(26)} ${fs.existsSync(glPath) ? "EXISTS" : "MISSING"}`);
  console.log(`\nTOTAL: ${doneAll}/${totalAll} (${totalAll ? Math.round((doneAll / totalAll) * 100) : 100}%)`);
}
