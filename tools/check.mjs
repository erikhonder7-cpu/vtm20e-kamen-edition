// tools/check.mjs — проверка перед коммитом: node tools/check.mjs
// 1) синтаксис всех модулей .mjs (в том числе повторные объявления имён — из-за такой ошибки листы
//    не открывались, а песочница её не показала); 2) тесты подсчёта броска (evaluate) и шансов (odds)
//    по правилам V20; 3) все data/*.json и lang/ru.json читаются; 4) свои значки предметов на месте;
// 5) компендии в индексе git целы и не пусты (tools/packs-check.mjs); 6) сложность и цена в строках Даров и Арканоев
//    совпадают с их текстом и с книгой призраков (tools/check-numbers.mjs); 7) старые термины в данных и интерфейсе (tools/check-terms.mjs).

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failed = 0;
const ok = (cond, msg) => { if (!cond) { failed++; console.error("✗", msg); } };

// ── 1. Синтаксис ──────────────────────────────────────────────────────────
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  e.isDirectory() ? (["node_modules", ".git", "books"].includes(e.name) ? [] : walk(path.join(dir, e.name)))
    : e.name.endsWith(".mjs") ? [path.join(dir, e.name)] : []);
const files = [path.join(ROOT, "vtm20.mjs"), ...walk(path.join(ROOT, "module")), ...walk(path.join(ROOT, "tools"))];
for (const f of files) {
  try { execFileSync(process.execPath, ["--check", f], { stdio: "pipe" }); }
  catch (e) { ok(false, `синтаксис ${path.relative(ROOT, f)}:\n${String(e.stderr).split("\n").slice(0, 4).join("\n")}`); }
}
console.log(`Синтаксис: ${files.length} модулей`);

// ── 1б. Импорты ведут к файлам в git ─────────────────────────────────────
// Правки из чужой копии (2.7.0) принесли импорт двух новых файлов, которых не было в репозитории: локально всё
// работало, а релиз 2.7.1 не загружался. Каждый относительный импорт системы — к файлу из индекса git.
const tracked = new Set(execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }).split("\n").map(x => x.trim()).filter(Boolean));
let imports = 0;
for (const f of files.filter(f => !path.relative(ROOT, f).startsWith("tools"))) {
  const src = fs.readFileSync(f, "utf8");
  for (const m of src.matchAll(/(?:import|export)\s[^"'`]*?from\s*["'](\.{1,2}\/[^"']+)["']|import\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g)) {
    const rel = path.relative(ROOT, path.resolve(path.dirname(f), m[1] ?? m[2])).split(path.sep).join("/");
    imports++;
    ok(tracked.has(rel), `импорт ${path.relative(ROOT, f).split(path.sep).join("/")} → ${rel}: файла нет в git`);
  }
}
console.log(`Импорты: ${imports}`);

// ── 2. Броски ─────────────────────────────────────────────────────────────
// roll.mjs импортирует config.mjs — ему хватает заглушек глобалов Foundry
globalThis.game = { i18n: { lang: "ru", localize: k => k, format: k => k }, settings: { get: () => "" } };
globalThis.foundry = { utils: {}, applications: { handlebars: {} } };
globalThis.Hooks = { on() {}, once() {} };
globalThis.CONFIG = {};
Math.clamp ??= (n, a, b) => Math.min(Math.max(n, a), b);
const { evaluate, odds } = await import(pathToFileURL(path.join(ROOT, "module/dice/roll.mjs")).href);

const ev = (values, o = {}) => evaluate(values, { difficulty: 6, ...o });
ok(ev([7, 8, 3]).successes === 2 && ev([7, 8, 3]).outcome === "success", "два успеха");
ok(ev([7, 1, 3]).successes === 0 && ev([7, 1, 3]).outcome === "failure", "единица отменяет успех — неудача, не провал");
ok(ev([2, 1, 3]).outcome === "botch", "ни одного успеха и единица — провал");
ok(ev([2, 1, 3], { willpower: true }).outcome === "success", "воля спасает от провала и даёт успех");
ok(ev([10, 4], { specialty: true }).successes === 2, "со специализацией 10 — два успеха");
ok(ev([10, 1], { specialty: true }).successes === 1, "специализация: 10 = 2, минус единица = 1");
ok(ev([5, 6], { difficulty: 6 }).successes === 1, "сложность 6: шестёрка — успех, пятёрка — нет");
ok(ev([1, 1, 2], { auto: 1 }).outcome === "success", "автоуспех не отменяется единицами");

const near = (a, b) => Math.abs(a - b) < 1e-9;
const o1 = odds({ pool: 1, difficulty: 6 });
ok(near(o1.success, .5) && near(o1.botch, .1) && near(o1.failure, .4) && near(o1.mean, .5), "шансы одного куба на сл. 6");
for (const pool of [1, 3, 5, 8]) for (const difficulty of [3, 6, 9]) for (const specialty of [false, true]) {
  const o = odds({ pool, difficulty, specialty });
  ok(near(o.success + o.failure + o.botch, 1), `сумма шансов = 1 (пул ${pool}, сл. ${difficulty})`);
}
ok(near(odds({ pool: 5, difficulty: 6, willpower: true }).success, 1), "с волей успех гарантирован");
ok(odds({ pool: 0 }).failure === 1, "пустой пул — неудача");
// перебор всех исходов трёх кубов совпадает с odds()
{
  let s = 0, b = 0, n = 0;
  for (let x = 1; x <= 10; x++) for (let y = 1; y <= 10; y++) for (let z = 1; z <= 10; z++) {
    const r = ev([x, y, z], { difficulty: 7, specialty: true }); n++;
    if (r.outcome === "success") s++; else if (r.outcome === "botch") b++;
  }
  const o = odds({ pool: 3, difficulty: 7, specialty: true });
  ok(near(o.success, s / n) && near(o.botch, b / n), "odds() совпадает с полным перебором evaluate() (3 куба, сл. 7, специализация)");
}
console.log("Броски: evaluate и odds проверены");

// ── 3. Данные ─────────────────────────────────────────────────────────────
for (const f of [...fs.readdirSync(path.join(ROOT, "data")).filter(f => f.endsWith(".json")).map(f => path.join(ROOT, "data", f)), path.join(ROOT, "lang/ru.json"), path.join(ROOT, "system.json")]) {
  try { JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { ok(false, `JSON ${path.relative(ROOT, f)}: ${e.message}`); }
}
console.log("Данные: JSON читаются");

// ── 3б. Перевод: в en.json те же ключи, что в ru.json, и те же подстановки {name} ──
{
  const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => v && typeof v === "object" && !Array.isArray(v) ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v]]);
  const lang = l => Object.fromEntries(flat(JSON.parse(fs.readFileSync(path.join(ROOT, `lang/${l}.json`), "utf8"))));
  const ru = lang("ru"), en = lang("en");
  const holes = s => JSON.stringify(s ?? "").match(/\{\w+\}/g)?.sort().join() ?? "";
  const miss = Object.keys(ru).filter(k => !(k in en)), extra = Object.keys(en).filter(k => !(k in ru));
  const ph = Object.keys(ru).filter(k => k in en && holes(ru[k]) !== holes(en[k]));
  const show = a => a.slice(0, 5).join(", ") + (a.length > 5 ? ` … и ещё ${a.length - 5}` : "");
  ok(!miss.length, `en.json: нет перевода (${miss.length}): ${show(miss)}`);
  ok(!extra.length, `en.json: лишние ключи (${extra.length}): ${show(extra)}`);
  ok(!ph.length, `en.json: подстановки не совпадают с ru.json (${ph.length}): ${show(ph)}`);
  console.log(`Перевод: ${Object.keys(ru).length} строк, ru и en совпадают`);
  // 3в. Ключи перевода, записанные в коде и шаблонах целиком ("VTM20.Раздел.Ключ"), есть в ru.json.
  // Ключи, собранные по частям (`VTM20.Mage.${k}`), сканер не видит — их ловят автотесты в браузере.
  const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  const tree = JSON.parse(fs.readFileSync(path.join(ROOT, "lang/ru.json"), "utf8")), has = k => k.split(".").reduce((o, x) => o == null ? o : o[x], tree) !== undefined;
  const lost = new Map();
  for (const f of [...walk(path.join(ROOT, "module")).filter(f => f.endsWith(".mjs")), path.join(ROOT, "vtm20.mjs"), ...walk(path.join(ROOT, "templates")).filter(f => f.endsWith(".hbs"))]) {
    const txt = fs.readFileSync(f, "utf8"), rel = path.relative(ROOT, f);
    for (const m of txt.matchAll(/["'`](VTM20\.[A-Za-z0-9_.]*[A-Za-z0-9_])["'`]/g)) if (!has(m[1])) lost.set(m[1], rel);
    if (f.endsWith(".mjs")) {
      // И префиксные хелперы уровня модуля вида: const t = k => game.i18n.localize(`VTM20.Раздел.${k}`)
      const prefMap = new Map(), dupFns = new Set();
      for (const line of txt.split("\n")) {
        const pm = /^const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>[^`]*`(VTM20\.(?:[A-Za-z0-9_]+\.)*)\$\{/.exec(line);
        if (!pm) continue;
        if (prefMap.has(pm[1])) dupFns.add(pm[1]);
        else prefMap.set(pm[1], pm[2]);
      }
      for (const [fn, pref] of prefMap) {
        if (dupFns.has(fn)) continue;
        // пропускаем файлы, где локальная переменная с тем же именем переобъявлена внутри функции
        if (new RegExp(`\\n[ \\t]+.*\\b${fn}\\s*=\\s*[^=]`).test(txt)) continue;
        const callRe = new RegExp(`(?<![.\\w$])${fn}\\(\\s*["']([A-Za-z0-9_.]+)["']`, "g");
        for (const cm of txt.matchAll(callRe)) {
          const full = pref + cm[1];
          if (!has(full)) lost.set(full, rel);
        }
      }
    }
  }
  ok(!lost.size, `ключи перевода без строки в ru.json (${lost.size}): ${show([...lost].map(([k, f]) => `${k} — ${f}`))}`);
  console.log("Ключи перевода в коде и шаблонах: все на месте");
  // 3г. Строки перевода, которые нигде не используются: последнее звено ключа не встречается ни в коде, ни в шаблонах,
  // ни в данных — и не собирается по частям («Раздел.${k}», «Bond${n}», «"KindSub"» строкой). Чтобы не копились остатки старых окон.
  let src = [...walk(path.join(ROOT, "module")).filter(f => /\.(mjs|hbs)$/.test(f)), ...walk(path.join(ROOT, "templates")).filter(f => f.endsWith(".hbs")),
    path.join(ROOT, "vtm20.mjs"), path.join(ROOT, "system.json")].map(f => fs.readFileSync(f, "utf8")).join("\n");
  for (const f of fs.readdirSync(path.join(ROOT, "data"))) if (f.endsWith(".json") && fs.statSync(path.join(ROOT, "data", f)).size < 400000) src += fs.readFileSync(path.join(ROOT, "data", f), "utf8");
  const re = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const unused = Object.keys(ru).filter(k => {
    const parts = k.split("."), leaf = parts.at(-1), parent = parts.at(-2) ?? "", num = leaf.match(/^(.*?)\d+$/)?.[1];
    if (src.includes(leaf)) return false;
    if (new RegExp(`${re(parent)}\\.\\$\\{`).test(src) || new RegExp(`["'\`]${re(parts.slice(1, -1).join("."))}\\.["'\`]`).test(src)) return false;
    if (new RegExp(`["'\`]${re(parent)}["'\`]`).test(src)) return false;
    if (num && src.includes(`${num}\${`)) return false;
    const suffix = leaf.match(/[A-Z][a-z]+$/)?.[0];
    return !(suffix && new RegExp(`\\}${re(suffix)}\``).test(src));
  });
  ok(!unused.length, `строки перевода нигде не используются (${unused.length}) — удалите из ru.json и en.json: ${show(unused)}`);
  console.log("Строки перевода: неиспользуемых нет");
}

// ── 3а. Тексты сил и черт: «Описание» + «Система» (tools/text_structure.py) ──
{
  const { mergeTexts } = await import(pathToFileURL(path.join(ROOT, "module/data/text-split.mjs")).href);
  const raw = f => JSON.parse(fs.readFileSync(path.join(ROOT, "data", f), "utf8"));
  const read = f => f === "disciplines.json" ? mergeTexts("disciplines", raw(f), raw("disciplines-text.json")) : raw(f);
  const plain = h => String(h ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const SEC = /<h4[^>]*>\s*Описание\s*<\/h4>([\s\S]*)<h4[^>]*>\s*Система\s*<\/h4>([\s\S]*)$/;
  const SERVICE = /Полный текст исходной записи|Стандартная активация:|Параметры, внесённые|Статус записи:|Параметры JSON/;
  const bad = { noSections: [], service: [], repeat: [], empty: [] };
  const look = (where, html) => {
    const m = String(html ?? "").match(SEC);
    if (!m) return bad.noSections.push(where);
    if (SERVICE.test(html)) bad.service.push(where);
    const [d, s] = [plain(m[1]), plain(m[2])];
    if (!d || !s) bad.empty.push(where);
    else if (s.replace(/\s/g, "").startsWith(d.replace(/\s/g, ""))) bad.repeat.push(where);   // система повторяет описание
  };
  let n = 0;
  for (const [k, d] of Object.entries(read("disciplines.json")))
    for (const p of [...(d.powers ?? []), ...(d.paths ?? []).flatMap(x => x.powers ?? [])]) { n++; look(`${k}: ${p.name}`, p.html); }
  for (const f of ["merits.json", "merits-ghouls.json", "demon-merits.json"])
    for (const m of read(f)) { n++; look(`${f}: ${m.name}`, m.html); }
  // черты магов (tools/mage_data.py) и уровни Арканоев призраков (tools/wraith_data.py) — тот же вид
  for (const m of read("mage.json").merits) { n++; look(`mage.json: ${m.name}`, m.html); }
  for (const a of read("wraith.json").arcanoi) for (const l of a.levels) { n++; look(`wraith.json: ${a.name} ${l.level} ${l.name}`, l.html); }
  // Дары оборотней (tools/werewolf_text.py): W20 и Тёмных веков
  { const ww = read("werewolf.json"); for (const g of [...ww.gifts, ...(ww.darkAges?.newGifts ?? [])]) { n++; look(`werewolf.json: ${g.name}`, g.text); } }
  const show = a => a.slice(0, 5).join("; ") + (a.length > 5 ? ` … и ещё ${a.length - 5}` : "");
  ok(!bad.noSections.length, `без разделов «Описание»/«Система» (${bad.noSections.length}): ${show(bad.noSections)}`);
  ok(!bad.service.length, `служебные пометки справочника в тексте (${bad.service.length}): ${show(bad.service)}`);
  ok(!bad.empty.length, `пустое «Описание» или «Система» (${bad.empty.length}): ${show(bad.empty)}`);
  ok(!bad.repeat.length, `«Система» повторяет «Описание» (${bad.repeat.length}): ${show(bad.repeat)}`);
  console.log(`Тексты: ${n} сил и черт — «Описание» и «Система»`);
}

// ── 3в. Цифры в строках справочников: сложность и цена Даров и Арканоев совпадают с текстом и книгой (tools/check-numbers.mjs) ──
try {
  const out = execFileSync(process.execPath, [path.join(ROOT, "tools/check-numbers.mjs")], { encoding: "utf8", stdio: "pipe" });
  console.log(`Цифры: ${out.split("\n")[0].replace(/\.$/, "")} — расхождений нет`);
} catch (e) { ok(false, `цифры в строках справочников:\n${String(e.stdout ?? e.message).trim()}`); }

// ── 3г. Термины: слова листа системы, а не старых переводов (tools/check-terms.mjs) ──
try {
  const out = execFileSync(process.execPath, [path.join(ROOT, "tools/check-terms.mjs")], { encoding: "utf8", stdio: "pipe" });
  console.log(out.trim());
} catch (e) { ok(false, `старые термины (node tools/check-terms.mjs --verbose):\n${String(e.stdout ?? e.message).trim()}`); }

// ── 4. Свои значки предметов ──────────────────────────────────────────────
{
  const { OWN_ICON_FILES } = await import(pathToFileURL(path.join(ROOT, "module/data/icons.mjs")).href);
  const miss = OWN_ICON_FILES.filter(p => !fs.existsSync(path.join(ROOT, p)));
  ok(!miss.length, `нет значков: ${miss.join(", ")}`);
  console.log(`Значки: ${OWN_ICON_FILES.length} файлов`);
}

// ── 5. Компендии в индексе git ────────────────────────────────────────────
{
  const { checkPacks } = await import(pathToFileURL(path.join(ROOT, "tools/packs-check.mjs")).href);
  const { problems, counts, opened } = await checkPacks(ROOT);
  for (const p of problems) ok(false, `компендий ${p}`);
  console.log(opened ? `Компендии: ${Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(", ")}`
    : "Компендии: состав файлов (classic-level из Foundry не найден — базы не открывались)");
}

if (failed) { console.error(`\nПРОВАЛЕНО проверок: ${failed}`); process.exit(1); }
console.log("\nВсё в порядке.");
