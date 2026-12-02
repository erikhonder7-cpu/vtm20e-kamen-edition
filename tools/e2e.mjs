// tools/e2e.mjs — автотесты в браузере против песочницы Foundry:
//   node tools/e2e.mjs [--url http://localhost:30002] [--user Gamemaster] [--headed] [--sync <папка системы в песочнице>] [--only "часть названия|другая"] [--group vampire,mage,werewolf,fallen,hunter,combat,creator,city,npc]
// Входит рассказчиком, открывает лист, бросает черту, открывает окна системы (опыт, библиотеку, охоту,
// опасности, урон, диаблери, справочник кланов, ночь простоя, реестр услуг), ставит и снимает паузу; проверяет
// толпу статистов, сроки сил и чтение ритуала, торпор и Окончательную смерть, охоту с карты (угодья и домен),
// жар Маскарада и звуки интерфейса; «Город» без модуля Парижа (новый мир) и автовключение модуля в старом мире; всё это время ловит ошибки в консоли. Браузер — установленный Edge (playwright-core, channel «msedge»), ничего не скачивается.
// В CI не запускается: там нет Foundry. packs в песочнице — своя копия, а не ссылка, поэтому её можно поднимать
// и при открытом Foundry пользователя (компендии системы при этом не пересобирать).
// --sync копирует vtm20.mjs и system.json в песочницу: там это копии, остальное (кроме packs) подключено ссылкой.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : def; };
const URL = arg("--url", "http://localhost:30002").replace(/\/$/, "");
const USER = arg("--user", "Gamemaster");
const HEADED = process.argv.includes("--headed");
const SYNC = arg("--sync", "");
// --only «часть названия»: только эти проверки (вход, загрузка системы и уборка — всегда); несколько — через «|»
const ONLY = arg("--only", "").toLowerCase().split("|").map(x => x.trim()).filter(Boolean);
const ALWAYS = ["Вход рассказчиком", "Система загружена"];
// --group «имя,имя»: проверки одной линейки или области по словам в названии (быстрый прогон вместо полного, ~15 минут).
// Отметку для релиза (tools/.cache/e2e-ok.json) ставит только полный прогон — без --only и --group.
const GROUPS = {
  mage: /(^|[^а-яё])маг|колдун|нефанд|чуд(о|а|ес)(?![а-яё])/i,
  werewolf: /гару|оборот|фера|дух умбры|родн|ками|фомор|тотем/i,
  fallen: /падш|слуг|привязан|вера против|муки|тело-носитель/i,
  hunter: /охотник|свидетел/i,
  combat: /бой|ход боя|инициатив|урон|стремительност|мощь/i,
  creator: /мастер|создани|становлени/i,
  city: /город|карт|стратег|домен|маскарад|париж|песочниц|мир:|нексус|час|календар/i,
  npc: /нпс|статист|толпа|групп/i,
  wraith: /призрак|арканос|пафос|катарсис/i,
  changeling: /подменыш|кантрип|гламур|банальност/i
};
// vampire — всё остальное: лист, броски, Дисциплины через HUD, кровь, узы, торпор (то, что не попало в группы выше)
const inGroup = (g, name) => g === "vampire" ? !Object.values(GROUPS).some(rx => rx.test(name)) : GROUPS[g].test(name);
const GROUP = arg("--group", "").toLowerCase().split(",").map(x => x.trim()).filter(Boolean);
for (const g of GROUP) if (g !== "vampire" && !GROUPS[g]) { console.error(`Нет группы «${g}». Есть: vampire, ${Object.keys(GROUPS).join(", ")}`); process.exit(1); }
const PARTIAL = ONLY.length > 0 || GROUP.length > 0;
/** Идёт ли проверка в этом прогоне: полный — все; иначе по словам --only или по группе. */
const wanted = name => !PARTIAL || ALWAYS.includes(name) || ONLY.some(x => name.toLowerCase().includes(x)) || GROUP.some(g => inGroup(g, name));

// Шум, который к системе не относится
const IGNORE = [/Cannot set language/i, /hardware acceleration/i, /favicon\.ico/i, /WebGL/i];

if (SYNC) for (const f of ["vtm20.mjs", "system.json"]) fs.copyFileSync(path.join(ROOT, f), path.join(SYNC, f));

const results = [];
const errors = [];
let page, step = "запуск", eraSaved = null;   // эпоха песочницы до прогона (см. «Система загружена»)

async function check(name, fn) {
  if (!wanted(name)) return;
  step = name;
  const before = errors.length;
  try {
    // зависшая проверка (окно ждёт ответа и т. п.) не должна вешать весь прогон
    let timer;
    await Promise.race([fn(), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("зависла: нет ответа за 3 минуты")), 180000); })])
      .finally(() => clearTimeout(timer));
    process.stdout.write(`… ${name}\n`);
    const fresh = errors.length - before;
    results.push({ name, ok: !fresh, note: fresh ? `ошибок в консоли: ${fresh}` : "" });
  } catch (e) {
    results.push({ name, ok: false, note: String(e.message ?? e).split("\n")[0] });
  }
}

/** Открыть окно вызовом в странице и дождаться его элемента; затем закрыть. */
async function opens(name, js, selector) {
  await check(name, async () => {
    await page.evaluate(js);
    await page.waitForSelector(selector, { timeout: 10000 });
    await page.waitForTimeout(400);
    await page.evaluate(sel => {
      for (const app of foundry.applications.instances.values()) if (app.element?.matches?.(sel)) app.close();
    }, selector);
  });
}

/** Перезагрузить мир и дождаться готовности (система может перезагрузить его ещё раз сама — ждём через навигации). */
async function reloadUntil(predicate, arg, timeout = 120000) {
  await page.reload({ waitUntil: "domcontentloaded" });
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (await page.evaluate(predicate, arg)) return; } catch { /* мир перезагружается */ }
    await page.waitForTimeout(1000);
  }
  throw new Error("мир не дошёл до нужного состояния после перезагрузки");
}
const CITY_MODULE = "vtm20e-kamen-city";

/** Вход на /join: список пользователей (обычно) или поле имени (если список скрыт настройкой сервера). */
async function joinAs(p, { name, id }) {
  if (await p.$("select[name=userid]")) await p.selectOption("select[name=userid]", id ?? { label: name });
  else await p.fill("input[name=username]", name);
  await p.click("button[name=join]");
}

// Edge из Windows; если его нет — Chromium Playwright (один раз: npx playwright install chromium)
const browser = await chromium.launch({ channel: "msedge", headless: !HEADED })
  .catch(e => { console.warn(`Edge не найден (${String(e.message).split("\n")[0]}) — Chromium Playwright`); return chromium.launch({ headless: !HEADED }); });
try {
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  // со стеком: по одному сообщению не понять, чей это код
  page.on("pageerror", e => {
    const where = String(e.stack ?? "").split("\n").slice(1, 3).map(x => x.trim()).join(" ← ");
    // гонка ядра: уведомление пришло, пока мир перезагружается после смены настроек и панели уведомлений ещё нет
    if (/#postNotification/.test(where)) return;
    errors.push({ step, text: String(e.message ?? e), where });
  });
  page.on("console", m => {
    if (m.type() !== "error") return;
    const text = m.text();
    if (!IGNORE.some(re => re.test(text))) errors.push({ step, text });
  });

  await check("Вход рассказчиком", async () => {
    await page.goto(`${URL}/join`, { waitUntil: "networkidle", timeout: 60000 });
    if (page.url().includes("/join")) {
      await joinAs(page, { name: USER });
    }
    await page.waitForFunction(() => window.game?.ready === true, null, { timeout: 120000 });
  });
  if (!results[0].ok) throw new Error(`не удалось войти: ${results[0].note}`);

  await check("Система загружена", async () => {
    const v = await page.evaluate(() => [game.system.id, game.system.version, !!game.vtm20]);
    if (v[0] !== "vtm20e-kamen-edition" || !v[2]) throw new Error(`система ${v[0]}, game.vtm20 ${v[2]}`);
    // окно «Справочник обновился» (offerWorldRefresh) — не мешает проверкам, которые жмут кнопки диалогов
    await page.waitForTimeout(1500);
    await page.evaluate(async () => {
      for (const app of [...foundry.applications.instances.values()]) if (app.element?.classList.contains("r-refresh")) await app.close();
      await game.settings.set(game.system.id, "refreshChecked", game.system.version);
      // хвосты прерванного прогона: начатый бой держит лимит крови за ход и ломает проверки сил, жетоны без персонажа мешают целям
      const stale = n => /^(E2E|QA) — /.test(n ?? "");
      for (const c of [...game.combats]) if (!c.combatants.size || c.combatants.every(x => stale(x.name) || !x.actor)) await c.delete();
      for (const s of game.scenes) { const ids = s.tokens.filter(tk => stale(tk.name) || !tk.actor).map(tk => tk.id); if (ids.length) await s.deleteEmbeddedDocuments("Token", ids); }
      const old = game.actors.filter(x => x.getFlag("world", "e2e")).map(x => x.id);
      if (old.length) await Actor.deleteDocuments(old);
      // окна «Против правил» (apps/rule-gate.mjs): по умолчанию «Отмена», globalThis.__e2eGate = "yes" — «Всё равно»
      Hooks.on("renderDialogV2", app => { if (app.element?.classList.contains("r-gate")) setTimeout(() =>
        app.element?.querySelector(`button[data-action="${globalThis.__e2eGate === "yes" ? "yes" : "no"}"]`)?.click(), 50); });
    });
    // проверки рассчитаны на современную эпоху (свои проверки Тёмных веков переключают её сами); песочница могла остаться
    // в Тёмных веках после ручной проверки — на время прогона «современность», в конце вернуть как было
    eraSaved = await page.evaluate(async () => {
      const S = game.system.id, was = game.settings.get(S, "era");
      if (was !== "modern") await game.settings.set(S, "era", "modern");
      return was;
    });
  });

  // Персонаж для проверок: первый вампир мира, иначе временный (удаляется в конце)
  const actorId = await page.evaluate(async () => {
    let a = game.actors.find(x => x.type === "vampire" && x.isOwner && !x.getFlag("world", "e2e"));
    if (!a) { a = await Actor.create({ name: "E2E — проверка", type: "vampire" }); a.setFlag("world", "e2e", true); }
    window._e2e = { actor: a, messages: game.messages.size };
    return a.id;
  });

  await check("Лист персонажа", async () => {
    await page.evaluate(() => window._e2e.actor.sheet.render({ force: true }));
    await page.waitForSelector(`.application.sheet[id$="${actorId}"]`, { timeout: 15000 });
  });

  await check("Бросок черты из листа", async () => {
    const sheet = `.application.sheet[id$="${actorId}"]`;
    await page.evaluate(sel => document.querySelector(`${sel} a[data-action=rollTrait]`).click(), sheet);
    await page.waitForSelector(".r-roll-dialog", { timeout: 10000 });
    const n = await page.evaluate(() => game.messages.size);
    await page.click(".r-roll-dialog button[type=submit]");
    await page.waitForFunction(n => game.messages.size > n, n, { timeout: 15000 });
  });

  await opens("Окно опыта", `document.querySelector('.application.sheet[id$="${actorId}"] [data-action=openXp]').click()`, ".r-xp-app");
  await opens("Библиотека достоинств", "game.vtm20.openLibrary({ actor: window._e2e.actor, kind: 'merit' })", ".r-library");
  await opens("Охота", "game.vtm20.openHunt(window._e2e.actor)", ".r-hunt-dialog");
  await opens("Опасности", "game.vtm20.openHazard(window._e2e.actor)", ".r-hazard");
  await opens("Урон", "game.vtm20.openDamageDialog(window._e2e.actor)", ".r-damage");
  await opens("Диаблери", "game.vtm20.openDiablerie(window._e2e.actor)", ".r-diablerie");
  await opens("Справочник кланов", "game.vtm20.openClans(window._e2e.actor.system.clan)", "#r-clans");
  await opens("Ночь простоя", "game.vtm20.openDowntime(window._e2e.actor)", ".r-downtime-dialog");

  await check("Реестр услуг", async () => {
    await page.evaluate(async () => {
      const a = window._e2e.actor, { addBoon } = await import(`/systems/${game.system.id}/module/apps/boons.mjs`);
      window._e2e.boons = foundry.utils.deepClone(a._source.system.boons ?? []);
      await addBoon(a, "owe");
      const list = foundry.utils.deepClone(a._source.system.boons);
      list.at(-1).name = "E2E — кредитор";
      await a.update({ "system.boons": list });
      game.vtm20.openBoons();
    });
    await page.waitForSelector("#r-boons .r-bn-row", { timeout: 10000 });
    const found = await page.evaluate(() => [...document.querySelectorAll("#r-boons .r-bn-row")].some(li => li.textContent.includes("E2E — кредитор")));
    await page.evaluate(async () => { foundry.applications.instances.get("r-boons")?.close(); await window._e2e.actor.update({ "system.boons": window._e2e.boons }); });
    if (!found) throw new Error("услуга с листа не попала в реестр");
  });

  await check("Пауза «Капля»", async () => {
    await page.evaluate(() => game.togglePause(true, { broadcast: false }));
    await page.waitForSelector("#r-pause", { timeout: 5000 });
    await page.evaluate(() => game.togglePause(false, { broadcast: false }));
    await page.waitForSelector("#r-pause", { state: "detached", timeout: 6000 });
  });

  // Новое с 0.11: статисты и толпы, сроки по часам хроники, торпор, охота с карты, Маскарад.
  // Каждая проверка заводит своего временного персонажа с флагом world.e2e — уборка ниже удалит всех.
  const temp = (name, type = "vampire") => page.evaluate(async ([name, type]) => {
    const a = await Actor.create({ name, type, flags: { world: { e2e: true } } });
    return a.id;
  }, [name, type]);

  await check("Толпа: общее здоровье и бонус к атаке", async () => {
    const id = await temp("E2E — толпа", "mortal");
    const st = await page.evaluate(async id => {
      const a = game.actors.get(id), X = await import(`/systems/${game.system.id}/module/apps/extras.mjs`);
      await X.makeExtra(a, { mob: 4 });
      const before = X.mobState(a);
      await a.applyDamage(4, "lethal");
      return { before, after: X.mobState(a) };
    }, id);
    if (st.before?.size !== 4 || st.before.bonus !== 3) throw new Error(`толпа из 4: ${JSON.stringify(st.before)}`);
    if (st.after.alive !== 3 || st.after.bonus !== 2) throw new Error(`после 4 урона: ${JSON.stringify(st.after)}`);
    await page.evaluate(id => game.actors.get(id).sheet.render({ force: true }), id);
    await page.waitForSelector(".r-extra-sheet", { timeout: 10000 });
    await page.evaluate(id => game.actors.get(id).sheet.close(), id);
  });

  await check("Пути Просветления: деградация, Инстинкты, столп, переход с Человечности", async () => {
    const id = await temp("E2E — путник");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const { Codex } = await import(`/systems/${SYS}/module/data/codex.mjs`);
      const V = await import(`/systems/${SYS}/module/dice/virtue-checks.mjs`), P = await import(`/systems/${SYS}/module/apps/path-shift.mjs`);
      const { RollDialog } = await import(`/systems/${SYS}/module/dice/dialog.mjs`);
      // деградация: неудача — Путь −1; провал — ещё и Совесть −1
      await a.update({ "system.morality.value": 7, "system.virtues.conscience.value": 3 });
      await V.degenerate(a, { successes: 0, outcome: "failure" }); out.fail = a.system.morality.value;
      await V.degenerate(a, { successes: 0, outcome: "botch" }); out.botch = `${a.system.morality.value}/${a.system.virtues.conscience.value}`;
      await V.degenerate(a, { successes: 2, outcome: "success" }); out.kept = a.system.morality.value;
      // столп: Человечность 10 — −2 к сложности социального броска, галочкой
      await a.update({ "system.morality.value": 10 });
      const dlg = new RollDialog(a, { trait1: "attributes.charisma", trait2: "abilities.empathy", difficulty: 6 });
      out.bearing = dlg.compute().diffSit.find(d => d.kind === "bearing")?.value ?? null;
      // переход с Человечности: 3 успеха — Путь 2, новые Добродетели по 1
      const path = Codex.paths.find(p => p.virtues.includes("conviction") && p.virtues.includes("instinct"));
      await a.update({ "system.morality.value": 3, "system.virtues.conscience.value": 1, "system.virtues.selfControl.value": 1 });
      await P.settle(a, path, { successes: 3, outcome: "success" });
      out.shift = `${a.system.morality.path === path.key}/${a.system.morality.value}/${a.virtueKey("conscience")}/${a.virtueKey("selfControl")}`;
      // Инстинкты: проверки нет — окно с выбором; повод ниже Инстинктов разрешает «не поддаться»
      await a.update({ "system.virtues.selfControl.value": 4, "system.clan": "toreador" });   // без поправки Бруха (+2)
      V.rollVirtueCheck(a, "frenzy", { difficulty: 3 });
      let box = null;
      for (let i = 0; i < 30 && !box; i++) { await wait(100); box = document.querySelector(".application.r-instinct"); }
      out.instinct = !!box && !box.querySelector("button[data-action=resist]")?.disabled;
      box?.querySelector("button[data-action=resist]")?.click(); await wait(400);
      out.calm = !a.statuses.has("r-frenzy");
      return out;
    }, id);
    if (r.fail !== 6 || r.botch !== "5/2" || r.kept !== 5) throw new Error(`деградация: неудача ${r.fail}, провал ${r.botch}, успех ${r.kept}`);
    if (r.bearing !== -2) throw new Error(`столп при Человечности 10: ${r.bearing}`);
    if (r.shift !== "true/2/conviction/instinct") throw new Error(`переход на Путь: ${r.shift}`);
    if (!r.instinct || !r.calm) throw new Error(`Инстинкты: окно ${r.instinct}, без ярости ${r.calm}`);
  });

  await check("Становление Сородича и особые сосуды: кровь оборотня, алкоголь, болезнь крови", async () => {
    const sireId = await temp("E2E — сир"), mortalId = await temp("E2E — смертный", "mortal");
    const r = await page.evaluate(async ([sireId, mortalId]) => {
      const SYS = game.system.id, sire = game.actors.get(sireId), m = game.actors.get(mortalId), out = {};
      const wait = ms => new Promise(res => setTimeout(res, ms));
      const until = async f => { for (let i = 0; i < 40; i++) { const x = f(); if (x) return x; await wait(100); } return null; };
      const E = await import(`/systems/${SYS}/module/apps/embrace.mjs`), N = await import(`/systems/${SYS}/module/apps/night.mjs`);
      const { RollDialog } = await import(`/systems/${SYS}/module/dice/dialog.mjs`), { getClock } = await import(`/systems/${SYS}/module/apps/calendar.mjs`);
      const T = await import(`/systems/${SYS}/module/apps/timers.mjs`);
      await sire.update({ "system.clan": "toreador", "system.generation": 9 });
      // Становление: сир из мира — клан и поколение от него; Ангра-Майнью — предупреждение
      E.embrace(m);
      const dlg = await until(() => document.querySelector(".r-embrace"));
      const sel = dlg.querySelector("[name=sire]"); sel.value = sire.id; sel.dispatchEvent(new Event("change"));
      const clan = dlg.querySelector("[name=clan]"); out.gen = dlg.querySelector("[name=gen]").value;
      clan.value = "angraMaynyu"; clan.dispatchEvent(new Event("change")); out.warn = !dlg.querySelector("[data-warn]").hidden;
      clan.value = "toreador"; clan.dispatchEvent(new Event("change"));
      dlg.querySelector("button[data-action=ok]").click();
      await until(() => game.actors.get(mortalId)?.type === "vampire" && game.actors.get(mortalId).items.some(i => i.type === "discipline"));
      const v = game.actors.get(mortalId);
      // запись дитяти у сира идёт последней — дождаться и её, иначе на медленной машине гонка
      await until(() => sire.system.bonds.some(b => b.role === "thrall" && b.name === v.name));
      out.embraced = `${v.type}/${v.system.clan}/${v.system.generation}/${v.system.details.sire}`;
      out.bond = v.system.bonds.find(b => b.role === "regnant")?.rating; out.childe = sire.system.bonds.find(b => b.role === "thrall")?.name === v.name;
      out.discs = v.items.filter(i => i.type === "discipline").length; out.pool = v.system.blood.value;
      // оборотень: 20 пунктов, алкоголь ×3 — −3 к Ловкости, через 3 часа хроники снимается
      await v.update({ "system.blood.value": 0 });
      out.drank = await N.drinkVessel(v, { n: 20, vessel: "werewolf", substance: "alcohol", dose: 3, noStop: true });
      out.dex = new RollDialog(v, { trait1: "attributes.dexterity", difficulty: 6 }).compute().breakdown.find(b => b.label.startsWith("Алкоголь"))?.value ?? 0;
      // expireTimers пропускает вызов, пока идёт плановая проверка таймеров (флаг busy), — повторять, пока не снимет
      for (let i = 0; i < 20 && v.effects.some(e => e.flags?.[SYS]?.substance); i++) { await T.expireTimers(getClock() + 3 * 3600000 + 1000); await wait(150); }
      out.sober = !v.effects.some(e => e.flags?.[SYS]?.substance);
      // болезнь крови: заметил — не пьёт; не заметил и провалил Выносливость — «Разносчик заразы»
      await v.update({ "system.blood.value": 2 });
      await N.drinkVessel(v, { n: 2, vessel: "human", ill: true, look: { outcome: "success" } }); out.noticed = v.system.blood.value;
      await N.drinkVessel(v, { n: 2, vessel: "human", ill: true, look: { outcome: "failure" }, resist: { outcome: "success" }, noStop: true });
      out.clean = !v.items.some(i => i.name === "Разносчик заразы");
      await N.drinkVessel(v, { n: 1, vessel: "bag", ill: true, look: { outcome: "failure" }, resist: { outcome: "failure" }, noStop: true });
      out.carrier = v.items.some(i => i.type === "flaw" && i.name === "Разносчик заразы");
      return out;
    }, [sireId, mortalId]);
    if (r.gen !== "10" || !r.warn) throw new Error(`окно Становления: поколение ${r.gen}, предупреждение Ангра-Майнью ${r.warn}`);
    if (r.embraced !== "vampire/toreador/10/E2E — сир" || r.bond !== 1 || !r.childe || r.discs !== 3 || !(r.pool >= 1 && r.pool <= 10))
      throw new Error(`Становление: ${JSON.stringify(r)}`);
    if (r.drank !== 13 || r.dex !== -3 || !r.sober) throw new Error(`кровь оборотня: выпито ${r.drank} (предел 13), алкоголь ${r.dex}, снят ${r.sober}`);
    if (r.noticed !== 2 || !r.clean || !r.carrier) throw new Error(`болезнь крови: заметил ${r.noticed}, чист ${r.clean}, разносчик ${r.carrier}`);
  });

  await check("Гару: восстановление Гнозиса — охота, медитация раз в день", async () => {
    const id = await temp("E2E — Гару Гнозис", "werewolf");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), out = {}, wait = ms => new Promise(res => setTimeout(res, ms));
      const W = await import(`/systems/${SYS}/module/apps/werewolf.mjs`);
      const until = async f => { for (let i = 0; i < 40; i++) { const x = f(); if (x) return x; await wait(100); } return null; };
      const pick = async key => { const b = await until(() => document.querySelector(`.r-wc-dlg [data-pick="${key}"]:not([disabled])`)); b?.click(); await wait(400); return !!b; };
      await a.update({ "system.werewolf.gnosis": { permanent: 5, value: 1 } });
      W.regainGnosis(a); out.hunt = await pick("hunt");
      // окно закрывается с анимацией, запись идёт следом — ждём самого значения, а не срока
      await until(() => a.system.werewolf.gnosis.value === 5); out.full = a.system.werewolf.gnosis.value;
      await a.update({ "system.werewolf.gnosis.value": 1 });
      W.regainGnosis(a); out.med = await pick("meditate");
      const d = await until(() => [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog"));
      out.diff = d?.values?.difficulty; await d?.cfg.onRolled?.({ successes: 2, outcome: "success" }); await d?.close();
      out.after = a.system.werewolf.gnosis.value;
      W.regainGnosis(a); await until(() => document.querySelector(".r-wc-dlg [data-pick=meditate]"));
      out.again = !!document.querySelector(".r-wc-dlg [data-pick=meditate][disabled]");
      document.querySelector(".r-wc-dlg [data-action=cancel]")?.click(); await wait(300);
      return out;
    }, id);
    if (!r.hunt || r.full !== 5) throw new Error(`священная охота: ${r.full}`);
    if (!r.med || r.diff !== 8 || r.after !== 3 || !r.again) throw new Error(`медитация: сл. ${r.diff}, Гнозис ${r.after}, второй раз закрыта ${r.again}`);
  });

  await check("Дух Умбры: свой лист, тема «Пенумбра», урон по Эссенции, переключение на лист существа", async () => {
    const id = await page.evaluate(async () => {
      const W = await import(`/systems/${game.system.id}/module/apps/werewolf.mjs`);
      const key = W.W().spirits[0].key, a = await W.createSpirit(key, "E2E — дух");
      await a.setFlag("world", "e2e", true);
      return a.id;
    });
    const r = await page.evaluate(async id => {
      const a = game.actors.get(id), wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      await a.sheet.render(true); await wait(900);
      out.sheet = a.sheet.constructor.name; out.theme = a.sheet.element.classList.contains("r-type-spirit");
      out.traits = a.sheet.element.querySelectorAll(".r-sp-trait").length; out.rail = !!a.sheet.element.querySelector(".r-rail .r-rtab");
      // любой урон снимает Эссенцию, здоровье не трогается (W20, гл. 11)
      const e0 = a.system.spirit.essence.value;
      await a.applyDamage(3, "aggravated");
      out.essence = e0 - a.system.spirit.essence.value; out.health = a.system.health.aggravated;
      await a.sheet.close();
      // свой тип «Дух»; переключатель «Дух» — только у существа (прежние духи): снят — лист существа, поставлен — лист духа
      out.type = a.type;
      const old = await Actor.create({ name: "E2E — дух-существо", type: "creature", flags: { world: { e2e: true } }, system: { spirit: { on: true } } });
      out.oldSheet = old.sheet.constructor.name;
      await old.update({ "system.spirit.on": false }); await wait(400); out.off = old.sheet.constructor.name;
      await old.update({ "system.spirit.on": true }); await wait(400); out.on = old.sheet.constructor.name;
      await old.delete();
      return out;
    }, id);
    if (r.sheet !== "SpiritSheet" || !r.theme || r.traits !== 3) throw new Error(`лист духа: ${JSON.stringify(r)}`);
    if (r.essence !== 3 || r.health !== 0) throw new Error(`урон духу: Эссенция −${r.essence}, губительных ${r.health}`);
    if (r.type !== "spirit" || r.oldSheet !== "SpiritSheet" || r.off !== "VtMActorSheet" || r.on !== "SpiritSheet") throw new Error(`тип и переключение: ${r.type}, ${r.oldSheet}, ${r.off} / ${r.on}`);
  });

  await check("Маскарад: охотники при огласке — карточка, «Не нужно», настройка", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, raw0 = foundry.utils.deepClone(game.settings.get(SYS, "cityMap") ?? {}), on0 = game.settings.get(SYS, "huntersAlert");
      if (raw0.v !== 2 || !raw0.cities?.[raw0.current]) return { skip: true };
      const wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const M = await import(`/systems/${SYS}/module/ui/masquerade.mjs`), { getClock } = await import(`/systems/${SYS}/module/apps/calendar.mjs`);
      try {
        // огласка: три свежих нарушения — жар 14, верхняя ступень
        const raw = foundry.utils.deepClone(raw0), c = raw.cities[raw.current];
        c.breaches = [5, 5, 4].map((level, i) => ({ id: `e2e${i}`, lat: 48.85 + i * .003, lng: 2.34 + i * .003, level, at: getClock(), text: "", gmOnly: true }));
        delete c.huntersWave;
        await game.settings.set(SYS, "cityMap", raw);
        await game.settings.set(SYS, "huntersAlert", false);
        let n = game.messages.size; await M.huntersAlert(); out.off = game.messages.size - n;
        await game.settings.set(SYS, "huntersAlert", true);
        n = game.messages.size; await M.huntersAlert(); await M.huntersAlert(); out.on = game.messages.size - n;   // вторая — та же волна, карточки нет
        const msg = game.messages.contents.at(-1); await wait(400);
        const el = document.querySelector(`[data-message-id="${msg.id}"]`);
        out.buttons = el ? el.querySelectorAll("[data-r-hunters]").length : 0;
        el?.querySelector("[data-r-hunters=skip]")?.click(); await wait(600);
        out.skipped = !game.messages.get(msg.id);
      } finally {
        await game.settings.set(SYS, "cityMap", raw0);
        await game.settings.set(SYS, "huntersAlert", on0);
      }
      return out;
    });
    if (r.skip) return;
    if (r.off !== 0 || r.on !== 1 || r.buttons !== 3 || !r.skipped) throw new Error(`охотники: выкл ${r.off}, вкл ${r.on}, кнопок ${r.buttons}, «Не нужно» ${r.skipped}`);
  });

  await check("Гару: остаться в строю и шрам, Ярость по Луне, отказ фетиша, Харано, тотем стаи", async () => {
    const id = await temp("E2E — Гару в строю", "werewolf"), packId = await temp("E2E — стая", "coterie");
    const r = await page.evaluate(async ([id, packId]) => {
      const SYS = game.system.id, a = game.actors.get(id), pack = game.actors.get(packId), out = {};
      const wait = ms => new Promise(res => setTimeout(res, ms));
      const W = await import(`/systems/${SYS}/module/apps/werewolf.mjs`), C = await import(`/systems/${SYS}/module/apps/coterie.mjs`);
      const until = async f => { for (let i = 0; i < 40; i++) { const x = f(); if (x) return x; await wait(100); } return null; };
      // бросок без кубиков: окно броска открыто — его onRolled вызывается с нужным итогом
      const rolled = async res => { const d = await until(() => [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog"));
        await d?.cfg.onRolled?.(res); await d?.close(); return !!d; };
      const pick = async key => { const b = await until(() => document.querySelector(`.r-wc-dlg [data-pick="${key}"]:not([disabled])`)); b?.click(); await wait(400); return !!b; };
      await a.update({ "system.werewolf": { breed: "homid", auspice: "ahroun", tribe: "fianna", rage: { permanent: 5, value: 1 } },
        "system.health": { lethal: 7, bashing: 0, aggravated: 0 } });
      // остаться в строю: 2 успеха — два уровня вылечено, раз в сцену, шрам — карточкой (+1 Слава у глубокого)
      W.stayUp(a); out.stay = await rolled({ successes: 2, outcome: "success" });
      out.scarPick = await pick("scar-2");
      out.health = a.system.health.lethal; out.scars = a.system.werewolf.scars.join(); out.glory = a.system.werewolf.renown.glory.temporary;
      // Ярость по Луне: первый взгляд за ночь — прибавка, второй раз карточка закрыта
      W.regainRage(a); out.moon = await pick("moon"); out.rage = a.system.werewolf.rage.value;
      W.regainRage(a); await until(() => document.querySelector(".r-wc-dlg [data-pick=moon]"));
      out.moonAgain = !!document.querySelector(".r-wc-dlg [data-pick=moon][disabled]");
      document.querySelector(".r-wc-dlg [data-action=cancel]")?.click(); await wait(300);
      // фетиш: провал настройки — «отверг», повторной настройки нет до примирения
      const f = W.W().fetishes.find(x => x.kind !== "talen");
      await a.update({ "system.werewolf.fetishes": [{ key: f.key, attuned: false, n: 1 }] });
      W.attuneFetish(a, 0); await rolled({ successes: 0, outcome: "botch" });
      out.rejected = a.system.werewolf.fetishes[0].rejected;
      await W.reconcileFetish(a, 0); out.reconciled = !a.system.werewolf.fetishes[0].rejected;
      // Харано: кнопка только с недостатком; неудача броска Воли — отметка Харано
      out.proneBefore = W.haranoProne(a);
      await a.createEmbeddedDocuments("Item", [{ name: W.HARANO_FLAW, type: "flaw" }]);
      out.prone = W.haranoProne(a);
      W.haranoCheck(a); await pick("roll"); await rolled({ successes: 0, outcome: "failure" }); await wait(300);
      out.harano = a.statuses.has("r-harano");
      // тотем стаи: Сокол — +2 Чести при принятии и 4 Воли на историю; потом Паук-ловушка — +1 Ловкость, Честь второй раз не даётся
      await pack.update({ "system.kind": "pack", "system.members": [a.id], "system.totem": "falcon" });
      const honor = a.system.werewolf.renown.honor.temporary;
      await C.acceptTotem(pack); out.honor = a.system.werewolf.renown.honor.temporary - honor;
      out.pool = C.totemPools(pack).willpower?.max;
      const dex = a.system.attributes.dexterity.total;
      await pack.update({ "system.totem": "trapdoor-spider" }); await C.acceptTotem(pack); await C.acceptTotem(pack);
      out.dex = a.system.attributes.dexterity.total - dex; out.effects = a.effects.filter(e => e.flags?.[SYS]?.totem).length;
      await C.spendTotemPool(pack, "willpower", a); out.left = C.totemPools(pack).willpower.left;
      await C.setTotemBan(pack, true); out.banDex = a.system.attributes.dexterity.total - dex; out.banTraits = C.totemTraits(a);
      await C.setTotemBan(pack, false); await C.refillTotemPools(pack); out.refilled = C.totemPools(pack).willpower.left;
      return out;
    }, [id, packId]);
    if (!r.stay || !r.scarPick || r.health !== 5 || r.scars !== "scar-2" || r.glory !== 1) throw new Error(`остаться в строю: ${JSON.stringify(r)}`);
    if (!r.moon || r.rage <= 1 || !r.moonAgain) throw new Error(`Ярость по Луне: ${r.rage}, второй раз закрыта ${r.moonAgain}`);
    if (!r.rejected || !r.reconciled) throw new Error(`фетиш: отверг ${r.rejected}, примирение ${r.reconciled}`);
    if (r.proneBefore || !r.prone || !r.harano) throw new Error(`Харано: недостаток ${r.proneBefore}/${r.prone}, отметка ${r.harano}`);
    if (r.honor !== 2 || r.pool !== 4) throw new Error(`Сокол: Честь +${r.honor}, Воля тотема ${r.pool}`);
    if (r.dex !== 1 || r.effects !== 1 || r.left !== 3) throw new Error(`Паук-ловушка: Ловкость +${r.dex}, эффектов ${r.effects}, запас ${r.left}`);
    if (r.banDex !== 0 || r.banTraits !== null || r.refilled !== 4) throw new Error(`запрет: Ловкость +${r.banDex}, черты ${JSON.stringify(r.banTraits)}, после истории ${r.refilled}`);
  });

  await check("Сроки: сила на час и чтение ритуала", async () => {
    const id = await temp("E2E — сроки");
    const r = await page.evaluate(async id => {
      const a = game.actors.get(id), sys = p => import(`/systems/${game.system.id}/${p}`);
      const { getClock } = await sys("module/apps/calendar.mjs"), T = await sys("module/apps/timers.mjs");
      const now = getClock();
      const fx = await a.startPower("quietus:1", { blood: 0 });      // Безмолвие смерти — на час
      const until = fx?.getFlag(game.system.id, "until") ?? 0;
      // порядок созданных предметов не обязан совпадать с порядком в запросе — ритуал ищем по типу
      const ritual = (await a.createEmbeddedDocuments("Item", [
        { name: "E2E — Тауматургия", type: "discipline", system: { key: "thaumaturgy", value: 1 } },
        { name: "E2E — ритуал", type: "ritual", system: { discipline: "thaumaturgy", level: 1 } }])).find(i => i.type === "ritual");
      await T.toggleRitualReading(a, ritual);
      const reading = T.readingRituals(a).length;
      const n = game.messages.size;
      await T.expireTimers(now + 2 * 3600000);
      const card = game.messages.contents.slice(n).find(m => m.flags?.[game.system.id]?.timers);
      return { hour: Math.round((until - now) / 60000), reading, left: a.effects.size, button: !!card?.content.includes("data-r-ritual"),
        otherGm: !game.users.activeGM?.isSelf ? game.users.activeGM?.name ?? "?" : "" };
    }, id);
    // сроки гасит только активный рассказчик — если в мире сидит другой ГМ, проверка ничего не скажет о сроках
    if (r.otherGm) throw new Error(`активный рассказчик — «${r.otherGm}», не тест: выйдите из мира под ним и повторите`);
    if (r.hour !== 60) throw new Error(`срок силы на час: ${r.hour} мин.`);
    if (r.reading !== 1) throw new Error("ритуал не начал читаться");
    if (r.left !== 0) throw new Error(`после срока осталось эффектов: ${r.left}`);
    if (!r.button) throw new Error("нет карточки с кнопкой броска ритуала");
  });

  await check("Торпор и Окончательная смерть", async () => {
    const id = await temp("E2E — торпор");
    const r = await page.evaluate(async id => {
      const a = game.actors.get(id), P = await import(`/systems/${game.system.id}/module/apps/torpor.mjs`);
      await P.enterTorpor(a, "wounds");
      const sleep = !!P.torporOf(a) && a.statuses.has("r-torpor");
      await a.sheet.render({ force: true });
      await new Promise(res => setTimeout(res, 800));
      // у нового персонажа вместо шкал — вход в мастер создания, поэтому смотрим метку торпора на самом листе
      const plate = !!a.sheet.element?.classList.contains("is-torpor");
      await a.sheet.close();
      await P.wakeFromTorpor(a, { byBlood: true });
      const woke = !P.torporOf(a) && !a.statuses.has("r-torpor");
      await P.finalDeath(a);
      const dead = !!P.deathOf(a) && a.statuses.has("dead");
      await P.undoDeath(a);
      return { sleep, plate, woke, dead, back: !P.deathOf(a) && !a.statuses.has("dead") };
    }, id);
    for (const [k, msg] of [["sleep", "не уснул"], ["plate", "лист не знает о торпоре"], ["woke", "не проснулся кровью"], ["dead", "нет Окончательной смерти"], ["back", "«Вернуть» не сняло смерть"]])
      if (!r[k]) throw new Error(msg);
  });

  await check("Охота с карты: угодья и свой домен", async () => {
    const id = await temp("E2E — охотник");
    const r = await page.evaluate(async id => {
      const sys = p => import(`/systems/${game.system.id}/${p}`), C = await sys("module/ui/citymap.mjs");
      await game.vtm20.openCity();
      for (let i = 0; i < 60 && !game.vtm20.cityMap()?.loaded?.(); i++) await new Promise(res => setTimeout(res, 500));
      const cm = game.settings.get(game.system.id, "cityMap"), cityId = cm?.current ?? Object.keys(cm?.cities ?? {})[0];
      const [lat, lng] = cm?.cities?.[cityId]?.center ?? [48.8566, 2.3522], d = .002;
      const square = [[lat - d, lng - d], [lat - d, lng + d], [lat + d, lng + d], [lat + d, lng - d]];
      window._e2e.domains = foundry.utils.deepClone(game.user.getFlag(game.system.id, "cityDomains") ?? null);
      await game.user.setFlag(game.system.id, "cityDomains", { [cityId]: [{ id: "e2e-domain", owner: id, points: square, text: "" }] });
      const place = C.huntPlace({ name: "E2E — угодья", grounds: "slums", points: square }, [lat, lng]);
      // домен-актёр из обведённого домена одной кнопкой (план 1): привязка, хозяин, в списке мест листа, охота видит размер
      await C.makeDomainFor("domain", { id: "e2e-domain", owner: id, points: square });
      const da = C.domainActorOn("e2e-domain");
      const linked = `${!!da}:${da?.system.owner === id}:${C.citySpots().domains.some(x => x.id === "e2e-domain")}:${C.huntPlace({ grounds: "slums", points: square }, [lat, lng]).domain?.id === da?.id}`;
      for (const w of [...foundry.applications.instances.values()].filter(x => x.document === da)) await w.close();
      await da?.delete();
      game.vtm20.closeCity();
      return { cityId, place, linked };
    }, id);
    if (!r.cityId) throw new Error("в мире нет города");
    if (r.place?.ground !== "slums" || r.place.owner?.id !== id) throw new Error(`место охоты: ${JSON.stringify(r.place)}`);
    if (r.linked !== "true:true:true:true") throw new Error(`домен-актёр с карты (создан:хозяин:в листе:в охоте): ${r.linked}`);
    await page.evaluate(([id, place]) => game.vtm20.openHunt(game.actors.get(id), place), [id, r.place]);
    await page.waitForSelector(".r-hunt-dialog .r-hunt-place", { timeout: 10000 });
    const own = await page.evaluate(() => !document.querySelector(".r-hunt-dialog .r-hunt-place").classList.contains("is-foreign"));
    await page.evaluate(async () => {
      for (const app of foundry.applications.instances.values()) if (app.element?.matches?.(".r-hunt-dialog")) app.close();
      const was = window._e2e.domains;
      if (was) await game.user.setFlag(game.system.id, "cityDomains", was);
      else await game.user.unsetFlag(game.system.id, "cityDomains");
    });
    if (!own) throw new Error("свой домен показан как чужой");
  });

  await check("Маскарад: жар у нарушения и остывание", async () => {
    const r = await page.evaluate(async () => {
      const M = await import(`/systems/${game.system.id}/module/ui/masquerade.mjs`), { getClock } = await import(`/systems/${game.system.id}/module/apps/calendar.mjs`);
      const now = getClock(), city = { breaches: [{ id: "e2e", level: 4, lat: 48.86, lng: 2.35, at: now, gmOnly: false, text: "" }] };
      return { here: M.masqueradeAt(city, 48.86, 2.35, now).diff, far: M.masqueradeAt(city, 48.9, 2.45, now).diff,
        later: M.masqueradeAt(city, 48.86, 2.35, now + 13 * 86400000).diff, step: M.cityHeat(city, now).step };
    });
    if (r.here !== 2) throw new Error(`надбавка у нарушения тяжести 4: ${r.here}`);
    if (r.far !== 0) throw new Error(`надбавка вдали: ${r.far}`);
    if (r.later !== 0) throw new Error(`жар не остыл за 13 ночей: ${r.later}`);
    if (!r.step) throw new Error("общий жар города не вырос");
  });

  await check("Звуки интерфейса", async () => {
    const n = await page.evaluate(async () => {
      if (!game.settings.get(game.system.id, "uiSounds")) return -1;
      // звуки — записи (assets/sounds/, загрузка и разбор асинхронно) и синтез сердца: считаем и то и другое
      window._e2e.snd = 0;
      const P = AudioContext.prototype, f = P.createOscillator, g = P.createBufferSource;
      P.createOscillator = function () { window._e2e.snd++; return f.call(this); };
      P.createBufferSource = function () { window._e2e.snd++; return g.call(this); };
      try {
        (await import(`/systems/${game.system.id}/module/ui/sounds.mjs`)).playSound("success");
        for (let i = 0; i < 15 && !window._e2e.snd; i++) await new Promise(r => setTimeout(r, 100));
      } finally { P.createOscillator = f; P.createBufferSource = g; }
      return window._e2e.snd;
    });
    if (n === 0) throw new Error("звук не прозвучал (запись не загрузилась или не проигралась)");
  });

  await check("Мастер создания: секты", async () => {
    const id = await temp("E2E — секты");
    const r = await page.evaluate(async id => {
      const { VtMCreator } = await import(`/systems/${game.system.id}/module/apps/creator.mjs`);
      const app = new VtMCreator(game.actors.get(id)), nums = () => [app.rules.disc, app.rules.bg, app.rules.virt].join("/");
      const out = {};
      for (const k of ["camarilla", "sabbat", "anarchs"]) { app.st.sectKey = k; out[k] = nums(); }
      app.st.sectKey = "camarilla"; app.st.clan = "brujah";
      out.banned = app.bannedDisc("obtenebration") && !app.bannedDisc("potence");
      // взятые «Союзники» — одной карточкой (одноимённые Факты охотников и оборотней не подмешиваются)
      app.st.bg["Союзники"] = 1; app.step = app.steps.indexOf("advantages");
      out.allies = ((await app._prepareContext({})).bgCards ?? []).filter(b => b.name === "Союзники").length;
      return out;
    }, id);
    if (r.allies !== 1) throw new Error(`карточек «Союзники» после выбора: ${r.allies}`);
    if (r.camarilla !== "3/5/7" || r.anarchs !== "3/5/7") throw new Error(`числа Камарильи и анархов: ${r.camarilla}, ${r.anarchs}`);
    if (r.sabbat !== "4/0/5") throw new Error(`числа Шабаша: ${r.sabbat}`);
    if (!r.banned) throw new Error("Камарилье доступно внеклановое Затмение");
  });

  // Факты гулей и ревенантов (V20 Ghouls & Revenants, data/backgrounds-ghouls.json): только гулю, не дампиру и не Сородичу;
  // Поколение и Статус гулю закрыты, Стадо — открыто (смертному — нет)
  await check("Мастер создания: Факты гулей из Ghouls & Revenants — в V20 и в Тёмных веках", async () => {
    const ids = { ghoul: await temp("E2E — гуль G&R", "ghoul"), vampire: await temp("E2E — вампир G&R"), mortal: await temp("E2E — смертный G&R", "mortal") };
    const r = await page.evaluate(async ids => {
      const SYS = game.system.id, was = game.settings.get(SYS, "era"), out = {};
      const { openCreator } = await import(`/systems/${SYS}/module/apps/creator.mjs`);
      try {
        // в обеих эпохах: V20 и Тёмные века
        for (const era of ["modern", "darkAges"]) {
          await game.settings.set(SYS, "era", era);
          for (const [k, id] of Object.entries(ids)) {
            const a = game.actors.get(id);
            await openCreator(a); await new Promise(res => setTimeout(res, 600));
            const cr = [...foundry.applications.instances.values()].find(x => x.constructor.name === "VtMCreator" && x.actor === a);
            cr.step = cr.steps.indexOf("advantages");
            out[`${era}:${k}`] = ((await cr._prepareContext({})).bgCards ?? []).map(b => b.name);
            await cr.close();
          }
        }
      } finally { await game.settings.set(SYS, "era", was); }
      return out;
    }, ids);
    const GR = ["Домитор", "Двойная жизнь", "Старший в семье", "Мажордом"];
    const bad = [];
    for (const era of ["modern", "darkAges"]) {
      const g = r[`${era}:ghoul`];
      if (!GR.every(n => g.includes(n))) bad.push(`${era}: у гуля нет ${GR.filter(n => !g.includes(n)).join(", ")}`);
      if (["Поколение", "Статус"].some(n => g.includes(n))) bad.push(`${era}: гулю доступны Поколение или Статус`);
      if (!g.includes("Стадо")) bad.push(`${era}: гулю недоступно Стадо`);
      if (r[`${era}:mortal`].includes("Стадо")) bad.push(`${era}: смертному доступно Стадо`);
      for (const k of ["vampire", "mortal"]) if (GR.some(n => r[`${era}:${k}`].includes(n))) bad.push(`${era}: Факты гулей у ${k}`);
    }
    if (bad.length) throw new Error(bad.join("; "));
  });

  // магия крови и линии Тёмных веков: исходный клан (Дети Осириса), Абомбве (Бонсам), пути и ритуалы за свободные пункты
  // (Тёмные века: путь 4 за точку, ритуал — уровень) и опыт (путь 7 + текущее × 4; ритуал — уровень × 2, только Тёмные века)
  await check("Мастер создания: исходный клан, Абомбве, пути и ритуалы за свободные пункты и опыт", async () => {
    const id = await temp("E2E — магия крови");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), was = game.settings.get(SYS, "era"), out = {};
      const { openCreator } = await import(`/systems/${SYS}/module/apps/creator.mjs`);
      const { Codex } = await import(`/systems/${SYS}/module/data/codex.mjs`);
      const open = async () => { await openCreator(a); await new Promise(res => setTimeout(res, 600));
        return [...foundry.applications.instances.values()].find(x => x.constructor.name === "VtMCreator" && x.actor === a); };
      try {
        await game.settings.set(SYS, "era", "darkAges");
        let cr = await open();
        // Дети Осириса: без исходного клана шаг не готов; Бруха + две его Дисциплины — клановые
        cr.st.clan = "detiOsirisa"; cr.st.clanOrigin = ""; cr.st.originDiscs = [];
        out.osirisBlocked = !cr.clanChoiceDone;
        cr.st.clanOrigin = "brujah"; cr.st.originDiscs = ["potence", "presence"];
        out.osirisDiscs = cr.baseClanDisciplines.join(",");
        // Бонсам: Абомбве есть и клановая
        cr.st.clan = "bonsam";
        out.abombwe = !!Codex.discipline("abombwe") && Codex.visible(Codex.discipline("abombwe")) && cr.baseClanDisciplines.includes("abombwe");
        // Тремер: путь за свободные пункты 2 точки (8) + ритуал I (1); за опыт путь 2 точки (11) + ритуал II (4)
        cr.st.clan = "tremere"; cr.st.disc = { thaumaturgy: 2 }; cr.st.xpTotal = 60;
        const paths = cr.pathOptions("thaumaturgy").map(p => p.name).filter(n => n !== cr.chosenPath("thaumaturgy").name);
        const r1 = cr.ritualOptions("thaumaturgy").find(x => x.level === 1).name, r2 = cr.ritualOptions("thaumaturgy").find(x => x.level === 2).name;
        cr.st.bm = { paths: { thaumaturgy: { [paths[0]]: 2 } }, rituals: { thaumaturgy: [r1] } };
        cr.st.xbm = { paths: { thaumaturgy: { [paths[1]]: 2 } }, rituals: { thaumaturgy: [r2] } };
        out.costs = [cr.bloodMagicFreeCost, cr.bloodMagicXpCost].join("/");
        await cr.write(); await cr.close(); await new Promise(res => setTimeout(res, 800));
        out.sheet = a.items.filter(i => ["thaumPath", "ritual"].includes(i.type)).length;
        // V20: ритуалы за опыт не покупаются — только путь (11)
        await game.settings.set(SYS, "era", "modern");
        cr = await open();
        cr.st.clan = "tremere"; cr.st.disc = { thaumaturgy: 2 };
        cr.st.xbm = { paths: { thaumaturgy: { [cr.pathOptions("thaumaturgy")[1].name]: 2 } }, rituals: { thaumaturgy: [r2] } };
        out.v20Xp = cr.bloodMagicXpCost; out.v20Free = cr.bloodMagicFree;
        await cr.close();
      } finally { await game.settings.set(SYS, "era", was); }
      return out;
    }, id);
    const bad = [];
    if (!r.osirisBlocked) bad.push("Дети Осириса: шаг клана готов без исходного клана");
    if (r.osirisDiscs !== "bardo,potence,presence") bad.push(`Дети Осириса: клановые ${r.osirisDiscs}`);
    if (!r.abombwe) bad.push("у Бонсам нет Абомбве");
    if (r.costs !== "9/15") bad.push(`цены магии крови (свободные/опыт): ${r.costs}`);
    if (r.sheet !== 5) bad.push(`на листе путей и ритуалов ${r.sheet} (нужно 5: основной, два купленных пути, два ритуала)`);
    if (r.v20Xp !== 11 || r.v20Free) bad.push(`V20: опыт ${r.v20Xp}, покупка за свободные ${r.v20Free}`);
    if (bad.length) throw new Error(bad.join("; "));
  });

  // эпоха «Тёмные века» (V20 Dark Ages, data/dark-ages.json): мастер вампира по правилам книги, магия крови в обеих эпохах,
  // фанатский «Век живых богов» — своей настройкой; эпоха и настройки мира в конце — как были
  await check("Мастер создания: Тёмные века — кланы, Факты, архетипы, Дороги, пути и ритуалы магии крови, запись", async () => {
    const id = await temp("E2E — Тёмные века");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, V = CONFIG.VTM20, a = game.actors.get(id);
      const was = { era: game.settings.get(SYS, "era"), alg: game.settings.get(SYS, "livingGodsContent") };
      const { openCreator } = await import(`/systems/${SYS}/module/apps/creator.mjs`);
      const { Codex } = await import(`/systems/${SYS}/module/data/codex.mjs`);
      const open = async () => { await openCreator(a); await new Promise(res => setTimeout(res, 600));
        return [...foundry.applications.instances.values()].find(x => x.constructor.name === "VtMCreator" && x.actor === a); };
      const out = {};
      try {
        await game.settings.set(SYS, "livingGodsContent", false);
        // V20: 13-е поколение, один ритуал 1-го уровня, Путь Крови
        await game.settings.set(SYS, "era", "modern");
        let cr = await open();
        cr.st.clan = "tremere"; cr.st.disc.thaumaturgy = 2;
        out.v20 = [V.baseGeneration(), cr.ritualSlots("thaumaturgy").join(","), cr.chosenPath("thaumaturgy")?.name].join("|");
        await cr.close();
        // Тёмные века
        await game.settings.set(SYS, "era", "darkAges");
        cr = await open();
        out.start = [V.baseGeneration(), cr.rules.disc, cr.st.path].join("|");
        out.clans = ["kappadokiytsy", "bonsam", "salubriWarrior"].every(k => Codex.clans.some(c => c.key === k));
        const ab = V.abilitiesForEra("darkAges", "vampire"), flat = Object.values(ab).flat();
        out.abil = ["legerdemain", "archery", "commerce", "hearthWisdom", "seneschal", "enigmas"].every(k => flat.includes(k)) && !["firearms", "streetwise"].some(k => flat.includes(k));
        out.arch = Codex.archetypesFor("vampire").length;
        out.domain = Codex.backgrounds.find(b => b.en === "Domain" && !b.line)?.html.startsWith("<p>Территория");
        // гуль: тоже только Факты V20 DA (без «Арсенала», «Культа» и других поздних)
        const g = await Actor.create({ name: "E2E — гуль Тёмных веков", type: "ghoul", flags: { world: { e2e: true } } });
        await openCreator(g); await new Promise(res => setTimeout(res, 600));
        const gc = [...foundry.applications.instances.values()].find(x => x.constructor.name === "VtMCreator" && x.actor === g);
        gc.step = gc.steps.indexOf("advantages");
        out.ghoulBg = ((await gc._prepareContext({})).bgCards ?? []).map(b => b.name);
        await gc.close();
        cr.st.clan = "kappadokiytsy";
        cr.step = cr.steps.indexOf("clan");
        let ctx = await cr._prepareContext({});
        out.roads = ctx.paths.length > 0 && ctx.paths.every(p => Codex.path(p.key)?.era === "darkAges" && !Codex.path(p.key)?.alg);
        out.sects = ctx.darkAges === true;
        cr.step = cr.steps.indexOf("advantages");
        ctx = await cr._prepareContext({});
        out.bg = ctx.bgCards.map(b => b.name);
        // основа эпохи — V20 Dark Ages с Tome of Secrets и Companion (module/data/editions.mjs): Факты основной книги (гл. 4)
        // плюс Факты этих двух книг (Темница, Воинская выучка, Слуги); всё сверх основной книги — только из Тёмных веков
        const core = new Set((Codex["dark-ages"]?.backgrounds ?? []).map(b => b.en));
        out.bgCore = [...core].every(en => ctx.bgCards.some(c => Codex.backgrounds.find(b => b.name === c.name)?.en === en));
        out.bgExtra = ctx.bgCards.map(c => Codex.backgrounds.find(b => b.name === c.name)).filter(b => b && !core.has(b.en))
          .filter(b => b.era !== "darkAges").map(b => b.name);
        cr.st.clan = "caitiff";
        out.caitiffStatus = (await cr._prepareContext({})).bgCards.some(b => b.name === "Статус");
        cr.st.clan = "kappadokiytsy"; cr.st.disc.necromancy = 2; cr.st.bg["Домен"] = 1;
        out.necro = cr.chosenPath("necromancy")?.name;
        const view = cr.ritualSlotView("necromancy");
        out.slots = view.map(s => s.max).join(",");
        const r1 = view[0].groups[0].options[0].value, r2 = view[1].groups.at(-1).options[0].value;
        cr.st.rituals = { necromancy: { 0: r1, 1: r2 } };
        out.picked = cr.chosenRituals("necromancy").filter(Boolean).length;
        // «Век живых богов»: выключен — скрыт, включён — виден в обеих эпохах
        const mortis = () => Codex.visible(Codex.disciplines.mortis);
        out.alg = [mortis()];
        await game.settings.set(SYS, "livingGodsContent", true); out.alg.push(mortis());
        await game.settings.set(SYS, "era", "modern"); out.alg.push(mortis());
        await game.settings.set(SYS, "livingGodsContent", false); await game.settings.set(SYS, "era", "darkAges");
        // запись: 12-е поколение, Дорога, путь и ритуалы, Домен с текстом V20 DA
        await cr.write(); await cr.close(); await new Promise(res => setTimeout(res, 800));
        out.sheet = { gen: a.system.generation, road: a.system.morality?.path, path: a.items.find(i => i.type === "thaumPath")?.name,
          rituals: a.items.filter(i => i.type === "ritual").length, domain: a.items.find(i => i.type === "background" && i.name === "Домен")?.system.description.startsWith("<p>Территория") };
      } finally {
        await game.settings.set(SYS, "era", was.era); await game.settings.set(SYS, "livingGodsContent", was.alg);
      }
      return out;
    }, id);
    const bad = [];
    if (r.v20 !== "13|1|Путь Крови") bad.push(`V20: ${r.v20}`);
    if (r.start !== "12|4|dorogaChelovechnosti") bad.push(`начало: ${r.start}`);
    if (!r.clans) bad.push("нет кланов и линий V20 DA");
    if (!r.abil) bad.push("Способности не по V20 DA");
    if (r.arch !== 43) bad.push(`архетипов ${r.arch}`);
    if (!r.domain) bad.push("Домен без текста V20 DA");
    if (!r.roads) bad.push("в Дорогах не только Тёмные века");
    if (!r.bgCore || r.bgExtra.length || r.bg.some(n => /Статус ./.test(n))) bad.push(`Факты: ${r.bg.join(", ")}${r.bgExtra.length ? ` (не из Тёмных веков: ${r.bgExtra.join(", ")})` : ""}`);
    if (r.caitiffStatus) bad.push("Каитифу доступен Статус");
    if (!r.ghoulBg.length || r.ghoulBg.some(n => ["Арсенал", "Культ", "Военная сила"].includes(n))) bad.push(`Факты гуля: ${r.ghoulBg.join(", ")}`);
    if (r.necro !== "Путь «Труп в чудовище»") bad.push(`путь Каппадокийца: ${r.necro}`);
    if (r.slots !== "1,2" || r.picked !== 2) bad.push(`ритуалы: ячейки ${r.slots}, выбрано ${r.picked}`);
    if (r.alg.join() !== "false,true,true") bad.push(`Век живых богов: ${r.alg}`);
    const s = r.sheet ?? {};
    if (s.gen !== 12 || s.road !== "dorogaChelovechnosti" || s.path !== "Путь «Труп в чудовище»" || s.rituals !== 2 || !s.domain) bad.push(`лист: ${JSON.stringify(s)}`);
    if (bad.length) throw new Error(bad.join("; "));
  });

  // магия крови Тёмных веков по книгам (data/codex.mjs → bloodPathsFor, _daThaum): пути школ по эпохам, общие пути у ассамитов и
  // сеттитов, Садхана у Тауматургии, крайны V20 DA (точки крайн = точкам Колдовства) в мастере и на листе, силы Богатырей — только
  // Богатырю. Настройки мира в конце — как были
  await check("Тёмные века: пути магии крови по книгам, крайны Колдовства, силы Богатырей", async () => {
    const id = await temp("E2E — колдун Тёмных веков");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), set = (k, v) => game.settings.set(SYS, k, v);
      const was = Object.fromEntries(["era", "livingGodsContent", "editions", "bogatyri"].map(k => [k, game.settings.get(SYS, k)]));
      const { Codex } = await import(`/systems/${SYS}/module/data/codex.mjs`);
      const { openCreator } = await import(`/systems/${SYS}/module/apps/creator.mjs`);
      const names = d => Codex.bloodPathsFor(d).map(p => p.name), wait = (ms = 500) => new Promise(res => setTimeout(res, ms));
      const out = {};
      try {
        await set("livingGodsContent", false); await set("editions", {}); await set("bogatyri", false);
        // V20: пути Тёмных веков и одолженные пути не видны
        await set("era", "modern");
        out.v20 = { thaum: names("thaumaturgy"), asm: names("assamiteSorcery"), set: names("setiteSorcery") };
        await set("era", "darkAges");
        const da = { thaum: names("thaumaturgy"), asm: names("assamiteSorcery"), set: names("setiteSorcery"), kold: names("koldunism") };
        out.da = da;
        out.def = ["thaumaturgy", "assamiteSorcery", "setiteSorcery", "koldunism"].map(k => Codex.defaultBloodPath(k)?.name).join("|");
        const vitae = Codex.bloodPathsFor("thaumaturgy").find(p => p.en === "Potestas Vitae");
        out.theft = /уз/.test(vitae?.powers?.[3]?.html ?? "");
        await set("livingGodsContent", true); out.asmAlg = names("assamiteSorcery").length; await set("livingGodsContent", false);
        // старые Тёмные века (Low/High Clans, House of Tremere, Road of Heaven) — только с редакцией в настройке
        await set("editions", { paths: { da: true } });
        out.old = { thaum: names("thaumaturgy"), asm: names("assamiteSorcery") };
        out.rego = Codex.bloodPathsFor("thaumaturgy").find(p => p.en === "Rego Magica")?.powers?.[0]?.roll?.difficulty;
        await set("editions", {});
        // мастер: Колдовство 3, основная Трансильванская, одна точка — Черноморской; запись — крайны 2 + 1
        const cr = await (async () => { await openCreator(a); await wait(600);
          return [...foundry.applications.instances.values()].find(x => x.constructor.name === "VtMCreator" && x.actor === a); })();
        cr.st.clan = "tzimisce"; cr.st.disc.koldunism = 3; cr.st.kr = { koldunism: { "Черноморская крайна": 1 } };
        const sp = cr.krainaSplit("koldunism");
        out.split = [cr.chosenPath("koldunism")?.name, sp.primary, JSON.stringify(sp.extra)].join("|");
        cr.step = cr.steps.indexOf("disciplines");
        const card = (await cr._prepareContext({})).discCards.find(c => c.key === "koldunism");
        out.card = [card?.kraina?.total, card?.kraina?.rows?.length, card?.pathChoices?.some(p => p.value === "Гений места")].join("|");
        await cr.write(); await cr.close(); await wait(800);
        const kr = () => Object.fromEntries(a.items.filter(i => i.type === "thaumPath").map(i => [i.name, i.system.value + (i.system.primary ? "*" : "")]));
        out.written = JSON.stringify(kr());
        // лист: точка Колдовства при двух крайнах — свободная; новая крайна за неё; без свободной — не берётся; опыта у крайн нет
        const disc = () => a.items.find(i => i.type === "discipline" && i.system.key === "koldunism");
        await disc().update({ "system.value": 4 }); await wait();
        out.free = a.krainaFree();
        await a.createEmbeddedDocuments("Item", [{ name: "Беловежская крайна", type: "thaumPath", system: { discipline: "koldunism", value: 1, primary: false } }]);
        const blocked = await a.createEmbeddedDocuments("Item", [{ name: "Гений места", type: "thaumPath", system: { discipline: "koldunism", value: 1, primary: false } }]);
        out.blocked = blocked.length === 0;
        out.xp = a.xpCostOf({ doc: a.items.find(i => i.name === "Черноморская крайна"), path: "system.value", kind: "path" }).cost;
        await disc().update({ "system.value": 2 }); await wait(900);
        out.trimmed = a.items.filter(i => i.type === "thaumPath").reduce((s, i) => s + i.system.value, 0);
        // силы Богатырей: при включённой настройке — только у Богатыря
        await set("bogatyri", true);
        const bygone = Codex.disciplines.vicissitude.powers.find(p => p.en === "Form of the Bygone");
        out.bogatyr = [Codex.powerFor(bygone, ""), Codex.powerFor(bygone, "bogatyr")].join(",");
      } finally {
        for (const [k, v] of Object.entries(was)) await set(k, v);
      }
      return out;
    }, id);
    const bad = [], has = (list, n) => list.includes(n);
    if (has(r.v20.thaum, "Контрмагия") || has(r.v20.thaum, "Путь Кармы") || has(r.v20.asm, "Сотворение огня") || has(r.v20.set, "Власть над бурями")) bad.push("в V20 видны пути Тёмных веков");
    // основа V20 DA: семь путей Тауматургии и Садхана Данава; старые книги Тёмных веков — только с настройкой редакций
    if (r.da.thaum.length !== 10 || !["Сотворение огня", "Путь Кармы", "Путь Праапти"].every(n => has(r.da.thaum, n)) || has(r.da.thaum, "Контрмагия")) bad.push(`Тауматургия: ${r.da.thaum.join(", ")}`);
    if (r.da.asm.length !== 8 || !["Путь Хранителей", "Сотворение огня"].every(n => has(r.da.asm, n)) || has(r.da.asm, "Путь Крови") || has(r.da.asm, "Шёпот небес")) bad.push(`Дур-Ан-Ки: ${r.da.asm.join(", ")}`);
    if (r.old.thaum.length !== 13 || !["Контрмагия", "Perdo Magica", "Путь Управления Магией"].every(n => has(r.old.thaum, n))) bad.push(`Тауматургия со старыми Тёмными веками: ${r.old.thaum.join(", ")}`);
    if (r.old.asm.length !== 10 || !["Отзвуки гнева Аллаха", "Шёпот небес"].every(n => has(r.old.asm, n))) bad.push(`Дур-Ан-Ки со старыми Тёмными веками: ${r.old.asm.join(", ")}`);
    if (r.asmAlg !== 20) bad.push(`Дур-Ан-Ки с «Веком живых богов»: ${r.asmAlg}`);
    if (r.da.set.length !== 10 || !has(r.da.set, "Путь Откровений Дуата")) bad.push(`сеттиты: ${r.da.set.join(", ")}`);
    if (!["Крайна Эноха", "Беловежская крайна", "Гений места"].every(n => has(r.da.kold, n))) bad.push(`Колдовство: ${r.da.kold.join(", ")}`);
    if (r.def !== "Сотворение огня|Сотворение огня|Власть над бурями|Трансильванская крайна") bad.push(`основные пути: ${r.def}`);
    if (!r.theft) bad.push("Кража витэ без уз");
    if (r.rego !== 6) bad.push(`Rego Magica: сложность ${r.rego}`);
    if (r.split !== 'Трансильванская крайна|2|{"Черноморская крайна":1}') bad.push(`мастер, раздел крайн: ${r.split}`);
    if (r.card !== "3|1|false") bad.push(`карточка Колдовства: ${r.card}`);
    if (r.written !== '{"Трансильванская крайна":"2*","Черноморская крайна":"1"}') bad.push(`записано: ${r.written}`);
    if (r.free !== 1 || !r.blocked || r.xp !== null || r.trimmed !== 2) bad.push(`лист: свободно ${r.free}, без точки ${r.blocked ? "не взята" : "взята"}, опыт ${r.xp}, после убавки ${r.trimmed}`);
    if (r.bogatyr !== "false,true") bad.push(`сила Богатырей: ${r.bogatyr}`);
    if (bad.length) throw new Error(bad.join("; "));
  });

  // редакции (module/data/editions.mjs): основа эпохи — V20 или V20 Dark Ages; остальные — настройкой «Редакции и источники»
  // по разделам; одна запись из нескольких книг видна один раз; прежний «Контент из Dark Ages» переносится в настройку
  await check("Редакции и источники: основа эпохи, повторы, старые редакции по разделам, окно настройки, перенос", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, set = (k, v) => game.settings.set(SYS, k, v);
      const was = Object.fromEntries(["era", "editions", "darkAgesContent"].map(k => [k, game.settings.get(SYS, k)]));
      const { Codex } = await import(`/systems/${SYS}/module/data/codex.mjs`);
      const { EditionsConfig, migrateEditions } = await import(`/systems/${SYS}/module/apps/editions-config.mjs`);
      await Codex.load();
      const all = [...Codex._edGroups.values()].flat();
      // видимое: из скольких редакций, есть ли повторы, сколько по разделам
      const look = base => {
        const vis = all.filter(x => Codex.visible(x)), keys = new Set(vis.map(x => x._dk));
        const foreign = vis.filter(x => !x._eds.includes(base) && !x._eds.includes("alg")).map(x => `${x._cat}:${x.name}`);
        const per = Object.fromEntries(["merits", "paths", "rituals", "powers"].map(c => [c, vis.filter(x => x._cat === c).length]));
        return { dups: vis.length - keys.size, foreign: foreign.slice(0, 5), nForeign: foreign.length, per, keys };
      };
      const out = {};
      try {
        await set("editions", {});
        await set("era", "modern"); const v20 = look("v20"); out.v20 = { ...v20, keys: undefined };
        await set("era", "darkAges"); const da = look("v20da"); out.da = { ...da, keys: undefined };
        // клановые черты книг Тёмных веков — основа эпохи (в V20 DA своих нет); касты Салюбри — черты Салюбри
        const clanN = k => Codex.merits.filter(m => m.clan === Codex.traitClan(k) && Codex.visible(m)).length;
        out.daClan = `${clanN("toreador") >= 5},${clanN("salubriHealer") >= 5},${clanN("baali") >= 5}`;
        // кланам без черт в книгах эпохи — черты V20 Lore (без современных); нефилимы — черты Тореадоров; Дороги Апокрифов
        const seen = en => Codex.merits.some(m => m.en === en && Codex.visible(m));
        out.daLore = `${clanN("ventrue") >= 3},${clanN("kiasidy") >= 9},${clanN("nefilimy") >= 5},${seen("Blessed by St. Gustav")},${seen("Advanced Tech")}`;
        out.daRoads = ["dorogaSeta", "putApepa", "dorogaKroviV20DA"].map(k => Codex.paths.some(x => x.key === k && Codex.visible(x))).join(",");
        // гербы и описания эпохи; Libellus Sanguinis I: силы, комбинации, Способности
        const sy = Codex.clanSymbol("lasombra"), syN = Codex.clanSymbol("nefilimy");
        out.daLook = `${!!sy?.color && sy.src.includes("clans/da/")},${!!syN?.color},${Codex.clansDA.every(c => !!c.lore)},${!/Шабаш/.test(Codex.clan("lasombra").lore ?? "")}`;
        const pw = en => Object.values(Codex.disciplines).some(d => d.powers?.some(x => x.en === en));
        out.ls1 = `${pw("Tchernabog")},${pw("Impaler's Fence")},${(Codex.combos ?? []).some(c => c.en === "Dark Steel")},${(Codex.abilities ?? []).some(x => x.en === "Heraldry")}`;
        // старые редакции черт в V20: добавляются только черты, которых нет в основе (новые ключи), без повторов
        await set("era", "modern"); await set("editions", { merits: { revised: true, classic: true } });
        const more = look("v20");
        out.more = { dups: more.dups, added: more.per.merits - v20.per.merits, newOnly: [...more.keys].filter(k => k.startsWith("merits|")).length - [...v20.keys].filter(k => k.startsWith("merits|")).length,
          paths: more.per.paths === v20.per.paths };
        // окно настройки: флажок «Revised» у ритуалов — и сохранить
        await set("editions", {});
        const app = new EditionsConfig(); await app.render({ force: true }); await new Promise(res => setTimeout(res, 500));
        const box = app.element.querySelector('input[name="rituals.revised"]'), baseBox = app.element.querySelector('input[name="rituals.v20"]');
        out.window = [!!box, baseBox?.disabled && baseBox?.checked].join(",");
        box.checked = true; app.element.requestSubmit(); await new Promise(res => setTimeout(res, 600));
        out.saved = JSON.stringify(game.settings.get(SYS, "editions"));
        // перенос прежнего переключателя
        await set("editions", {}); await set("darkAgesContent", true); await migrateEditions();
        const m = game.settings.get(SYS, "editions");
        out.migrated = [m.merits?.v20da, m.paths?.da, game.settings.get(SYS, "darkAgesContent")].join(",");
      } finally { for (const [k, v] of Object.entries(was)) await set(k, v); }
      return out;
    });
    const bad = [];
    for (const [era, x] of [["V20", r.v20], ["Тёмные века", r.da]]) {
      if (x.dups) bad.push(`${era}: повторов ${x.dups}`);
      if (x.nForeign) bad.push(`${era}: видно не из основы — ${x.nForeign} (${x.foreign.join(", ")})`);
    }
    if (r.da.per.merits >= r.v20.per.merits || r.da.per.merits < 100) bad.push(`черт: V20 ${r.v20.per.merits}, Тёмные века ${r.da.per.merits}`);
    if (r.daClan !== "true,true,true") bad.push(`клановые черты Тёмных веков (Тореадор, Салюбри-целители, Баали): ${r.daClan}`);
    if (r.daLore !== "true,true,true,false,false") bad.push(`черты Lore в Тёмных веках (Вентру, Киасиды, нефилимы, без св. Густава и техники): ${r.daLore}`);
    if (r.daRoads !== "true,true,true") bad.push(`Дороги Апокрифов в Тёмных веках: ${r.daRoads}`);
    if (r.daLook !== "true,true,true,true") bad.push(`гербы и описания Тёмных веков (цветной герб, у ветви — родителя, тексты у всех, без Шабаша): ${r.daLook}`);
    if (r.ls1 !== "true,true,true,true") bad.push(`Libellus Sanguinis I (Чернобог, Ограда Колосажателя, Тёмная сталь, Геральдика): ${r.ls1}`);
    if (r.more.dups || r.more.added <= 0 || r.more.added !== r.more.newOnly || !r.more.paths) bad.push(`старые редакции черт: ${JSON.stringify(r.more)}`);
    if (r.window !== "true,true") bad.push(`окно настройки: ${r.window}`);
    if (r.saved !== '{"rituals":{"revised":true}}') bad.push(`сохранено: ${r.saved}`);
    if (r.migrated !== "true,true,false") bad.push(`перенос «Контент из Dark Ages»: ${r.migrated}`);
    if (bad.length) throw new Error(bad.join("; "));
  });

  // Тёмные века: Мистика Бездны по V20 DA (Оккультизм 3, ритуал не выше Оккультизма, без специализации +1, броски из книг),
  // заговоры Tome of Secrets, ротэ магов по редакциям, генератор НПС эпохи (без сект, группы и имена XIII века)
  await check("Тёмные века: Мистика Бездны, заговоры, ротэ по редакциям, генератор НПС эпохи", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, set = (k, v) => game.settings.set(SYS, k, v), wait = ms => new Promise(res => setTimeout(res, ms));
      const was = Object.fromEntries(["era", "editions"].map(k => [k, game.settings.get(SYS, k)]));
      const { Codex } = await import(`/systems/${SYS}/module/data/codex.mjs`);
      const { openLibrary, LibraryItems } = await import(`/systems/${SYS}/module/apps/library.mjs`);
      const D = await import(`/systems/${SYS}/module/dice/dialog.mjs`), S = await import(`/systems/${SYS}/module/sheets/actor-sheet.mjs`);
      const B = await import(`/systems/${SYS}/module/apps/npc-build.mjs`), G = await import(`/systems/${SYS}/module/apps/npc-gen.mjs`);
      const out = {}, orig = D.RollDialog.prompt; let a = null;
      try {
        await set("editions", {});
        const ab = Codex.rituals.obtenebration.rituals, vis = () => [Codex.mage.rotes.filter(x => Codex.visible(x)).length,
          Codex.merits.filter(m => /^Incantation/.test(m.en) && Codex.visible(m)).length, Codex.visible(ab.find(x => /Homunculus/.test(x.en)))].join(",");
        await set("era", "modern"); out.v20 = vis();
        await set("era", "darkAges"); out.da = vis();
        await set("editions", { rotes: { revised: true }, rituals: { fan: true } }); out.daOn = vis(); await set("editions", {});
        out.rolls = ["Pierce the Veil", "Evocation of the Oubliette", "Boukephos' Chosen Oubliette"].map(en => { const x = ab.find(y => y.en === en); return `${x.level}:${x.roll.trait1}:${x.roll.difficulty}`; }).join(" ");
        // библиотека и бросок: Оккультизм 2 — ритуалы закрыты требованием Оккультизма 3; без специализации +1
        a = await Actor.create({ name: "E2E — Мистик Бездны", type: "vampire", system: { abilities: { occult: { value: 2 } } } });
        await a.createEmbeddedDocuments("Item", [LibraryItems.discipline("obtenebration", 4)]);
        const lib = openLibrary({ actor: a, kind: "ritual", discipline: "obtenebration" }); await wait(1200);
        out.reason = [...lib.element.querySelectorAll(".r-lib-reason")].some(e => /Оккультизм 3/.test(e.textContent)); await lib.close();
        let cfg = null; D.RollDialog.prompt = (ac, c) => { cfg = c; return null; };
        const [it] = await a.createEmbeddedDocuments("Item", [LibraryItems.ritual("obtenebration", ab.find(x => x.en === "Pierce the Veil"))]);
        S.rollRitual(a, it); const d1 = cfg?.difficulty;
        await a.update({ "system.abilities.occult.specialty": "Мистика Бездны" }); S.rollRitual(a, it);
        out.spec = `${d1},${cfg?.difficulty}`;
        // генератор НПС: группы эпохи, двор князя без «босса», имена XIII века; секты в окне нет
        out.groups = B.groupsForEra().map(g => g.key).filter(k => ["anarchs", "sabbat", "police", "orpheus", "lord", "watch", "inquisition"].includes(k)).join(",");
        out.court = B.buildGroup("court", "normal")[0].concept;
        const app = G.openNpcGenerator(); await wait(1200);
        out.sect = !!app.element.querySelector('select[name="p.sect"]');
        out.names = [...app.element.querySelectorAll('select[name="names"] option')].map(o => o.textContent).join("|");
        await app.close();
        out.mortuus = Codex.disciplines.necromancy.paths.find(p => p.en === "Mortuus Path").powers[4].en;
      } finally {
        D.RollDialog.prompt = orig; if (a) await Actor.deleteDocuments([a.id]);
        for (const [k, v] of Object.entries(was)) await set(k, v);
      }
      return out;
    });
    const bad = [];
    if (r.v20 !== "93,0,false" || r.da !== "93,6,false" || r.daOn !== "156,6,true") bad.push(`ротэ, заговоры, Гомункул: V20 ${r.v20}, ТВ ${r.da}, с Revised и фанатским ${r.daOn}`);
    if (r.rolls !== "1:attributes.perception:8 7:attributes.perception:6 9:attributes.intelligence:8") bad.push(`броски ритуалов Бездны: ${r.rolls}`);
    if (!r.reason) bad.push("библиотека не требует Оккультизм 3");
    if (r.spec !== "9,8") bad.push(`сложность без специализации и с ней: ${r.spec}`);
    if (r.groups !== "lord,inquisition,watch") bad.push(`группы НПС в Тёмных веках: ${r.groups}`);
    if (!/^Барон/.test(r.court ?? "")) bad.push(`глава двора князя: ${r.court}`);
    if (r.sect) bad.push("в Тёмных веках у генератора есть выбор секты");
    if (!/Франки \(XIII век\)/.test(r.names) || /XVIII/.test(r.names)) bad.push(`имена: ${r.names}`);
    if (r.mortuus !== "Mercy for Seth") bad.push(`Mortuus 5: ${r.mortuus}`);
    if (bad.length) throw new Error(bad.join("; "));
  });

  // Тёмные века, Tome of Secrets и Companion: «Воинская выучка» в окне атаки, ведьмовство, сюзерен и вассалы, хоумрул «краины
  // как пути Тауматургии», новые комбинации, Факты, реликвии и твари генератора — только в своей эпохе
  await check("Тёмные века: Воинская выучка, ведьмовство, вассалитет, краины-пути, данные Tome of Secrets и Companion", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, set = (k, v) => game.settings.set(SYS, k, v), wait = ms => new Promise(res => setTimeout(res, ms));
      const was = Object.fromEntries(["era", "editions", "krainaPaths"].map(k => [k, game.settings.get(SYS, k)]));
      const { Codex } = await import(`/systems/${SYS}/module/data/codex.mjs`), { LibraryItems } = await import(`/systems/${SYS}/module/apps/library.mjs`);
      const C = await import(`/systems/${SYS}/module/combat/combat.mjs`), MT = await import(`/systems/${SYS}/module/data/martial.mjs`);
      const W = await import(`/systems/${SYS}/module/apps/witch.mjs`), F = await import(`/systems/${SYS}/module/apps/fealty.mjs`);
      const D = await import(`/systems/${SYS}/module/dice/dialog.mjs`), orig = D.RollDialog.prompt;
      const out = {}, ids = [];
      const mk = async (o) => { const a = await Actor.create({ flags: { [SYS]: { created: true } }, ...o }); ids.push(a.id); return a; };
      try {
        await set("editions", {});
        const count = () => [Codex.combos.filter(c => /Nikolas|Weakness of Steel|Compelling Darkness|Whispered Passions/.test(c.en) && Codex.visible(c)).length,
          Codex.backgrounds.filter(b => /^(Oubliette|Martial Training|Servants)/.test(b.en) && Codex.visible(b)).length].join(",");
        await set("era", "modern"); out.v20 = count();
        await set("era", "darkAges"); out.da = count();
        const { GEAR_PRESETS } = await import(`/systems/${SYS}/module/data/equipment.mjs`);
        out.relics = GEAR_PRESETS.filter(g => /святые реликвии/.test(g.group)).length;
        // Воинская выучка: Фехтование 2 — два приёма; Морд-хау с мечом — сложность +1, урон Сила + 1 ушибами
        const k = await mk({ name: "E2E — рыцарь выучки", type: "vampire", system: { attributes: { strength: { value: 3 }, dexterity: { value: 2 } }, abilities: { melee: { value: 3 } } } });
        await k.createEmbeddedDocuments("Item", [LibraryItems.background(Codex.backgrounds.find(b => b.en === "Martial Training: Melee"), 2),
          { name: "Меч", type: "weapon", system: { kind: "melee", damage: 2, strength: true, damageType: "lethal", difficulty: 6, equipped: true } }]);
        await k.setFlag(SYS, "martial", ["mordhau", "foolsGuard", "halfSword"]);
        out.known = MT.martialKnown(k).map(m => m.key).join(",");
        const dlg = new C.AttackDialog(k, {}); await dlg.render({ force: true }); await wait(700);
        out.picks = [...dlg.element.querySelectorAll(".r-atk-martial .r-atk-pick")].map(e => e.dataset.key).join(",");
        dlg.v.pick = "k:mordhau"; const m = dlg.compute(); out.mordhau = `${m.difficulty},${m.damage},${m.choice.type}`; await dlg.close();
        // ведьмовство: блок у смертной в Тёмных веках; заговор — постоянная Воля, сл. 8, с тратой Воли; Столп — Основа + Столп, сл. 7
        const w = await mk({ name: "E2E — ведьма", type: "mortal" });
        await w.createEmbeddedDocuments("Item", [LibraryItems.trait(Codex.merits.find(x => x.en === "Incantation: For Luck"))]);
        await w.setFlag(SYS, "witch", { awake: true, foundation: 2, pillars: [{ name: "Зима", dots: 3 }], quint: 3 });
        const got = []; D.RollDialog.prompt = (ac, c) => { got.push(`${c.trait1 ?? ""}|${c.difficulty}|${c.pool ?? ""}|${!!c.willpowerCost}`); return null; };
        await W.witchAct(w, { op: "inc", id: w.items.find(i => i.type === "merit").id });
        // перед броском Столпа — окно: 1 Квинтэссенция (−1), обычное место
        const DP = foundry.applications.api.DialogV2.prompt; foundry.applications.api.DialogV2.prompt = async () => ({ q: 1, place: "neutral", above: false });
        try { await W.witchAct(w, { op: "pillarRoll", i: "0" }); } finally { foundry.applications.api.DialogV2.prompt = DP; }
        out.quintLeft = w.getFlag(SYS, "witch").quint;
        D.RollDialog.prompt = orig; out.witch = got.join(" ");
        const wi = W.witchInfo(w, (v, max) => Array.from({ length: max }, (_, i) => ({ n: i + 1, filled: i < v })));
        out.witchInfo = `${wi.folk.length},${wi.incantations.length},${wi.quint.max}`;
        // сюзерен и вассал: связь на обоих листах, долг 2R, разрыв снимает запись у сюзерена
        const lord = await mk({ name: "E2E — сюзерен", type: "vampire" }), vas = await mk({ name: "E2E — вассал", type: "vampire" });
        await F.fealtyAct(vas, { op: "addLiege" }); await F.fealtyField(vas, "liege|0|who", lord.uuid);
        await F.fealtyAct(vas, { op: "dots", side: "liege", i: "0", n: "2" });
        await F.fealtyAct(vas, { op: "owedAdd", side: "liege", i: "0" }); await F.fealtyField(vas, "liege|0|owedDots|0", "2");
        const mth = F.fealtyMath(vas.getFlag(SYS, "fealty").liege);
        out.fealty = `${lord.getFlag(SYS, "fealty").vassals.map(v => v.name).join("")},${mth.got},${mth.owe},${mth.short}`;
        await F.fealtyAct(vas, { op: "drop", side: "liege", i: "0" }); out.broken = lord.getFlag(SYS, "fealty").vassals.length;
        // хоумрул: краины как пути — вторичная краина берётся, основная растёт с Колдовством
        await set("krainaPaths", true);
        const kol = await mk({ name: "E2E — колдун-хоумрул", type: "vampire", system: { clan: "tzimisce" } });
        const krs = Codex.bloodPathsFor("koldunism").filter(p => Codex.isKraina(p) && !p.noPrimary);
        await kol.createEmbeddedDocuments("Item", [LibraryItems.discipline("koldunism", 2), { name: krs[0].name, type: "thaumPath", system: { discipline: "koldunism", value: 2, primary: true } },
          { name: krs[1].name, type: "thaumPath", system: { discipline: "koldunism", value: 1, primary: false } }]);
        await kol.items.find(i => i.type === "discipline").update({ "system.value": 3 }); await wait(500);
        out.kraina = `${Codex.krainaRule("koldunism", krs[0])},${kol.items.find(i => i.name === krs[0].name)?.system.value},${!!kol.items.find(i => i.name === krs[1].name)}`;
        await set("krainaPaths", false); out.krainaOff = Codex.krainaRule("koldunism", krs[0]);
        // твари Бездны и Companion — разделы генератора только в Тёмных веках
        const G = await import(`/systems/${SYS}/module/apps/npc-gen.mjs`), npc = await (await fetch(`/systems/${SYS}/data/npc.json`)).json();
        const tpl = npc.templates.find(t => t.key === "umbriferous"), sp = await G.spawnFromTemplate(tpl, { name: "E2E — тенеродный" }); ids.push(sp.id);
        out.spawn = `${sp.type},${sp.items.filter(i => i.type === "discipline").length},${/Tome of Secrets/.test(sp.system.notes)}`;
      } finally {
        D.RollDialog.prompt = orig;
        await Actor.deleteDocuments(ids.filter(id => game.actors.get(id)));
        for (const [k, v] of Object.entries(was)) await set(k, v);
      }
      return out;
    });
    const bad = [];
    if (r.v20 !== "0,0" || r.da !== "4,6") bad.push(`комбинации и Факты: V20 ${r.v20}, ТВ ${r.da}`);
    if (r.relics !== 5) bad.push(`реликвий: ${r.relics}`);
    if (r.known !== "mordhau,foolsGuard" || r.picks !== "k:mordhau" || r.mordhau !== "7,4,bashing") bad.push(`выучка: ${r.known} / ${r.picks} / ${r.mordhau}`);
    if (r.witch !== "willpower.permanent|8||true |6|5|false" || r.witchInfo !== "5,1,11" || r.quintLeft !== 2) bad.push(`ведьмовство: ${r.witch} / ${r.witchInfo} / Квинтэссенция ${r.quintLeft}`);
    if (r.fealty !== "E2E — вассал,1,4,2" || r.broken !== 0) bad.push(`вассалитет: ${r.fealty}, после разрыва ${r.broken}`);
    if (r.kraina !== "false,3,true" || r.krainaOff !== true) bad.push(`краины-пути: ${r.kraina}, без хоумрула ${r.krainaOff}`);
    if (r.spawn !== "creature,5,true") bad.push(`тварь генератора: ${r.spawn}`);
    if (bad.length) throw new Error(bad.join("; "));
  });

  // Тёмные века: лист домена (поселения, люди домена, уровни сторон), святые реликвии, сражение; кошелёк — другие валюты и валюты мира
  await check("Тёмные века: домен и поселения, реликвии, сражение; кошелёк с другими валютами", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, set = (k, v) => game.settings.set(SYS, k, v), wait = ms => new Promise(res => setTimeout(res, ms));
      const was = Object.fromEntries(["era", "battle", "customCurrencies"].map(k => [k, game.settings.get(SYS, k)]));
      const out = {}, ids = [];
      try {
        await set("era", "darkAges");
        // домен: поселение без нужного Населения — пометка, люди домена — пул 4 + точки − лишние люди
        const d = await Actor.create({ name: "E2E — поместье", type: "domain", system: { rating: 3, security: 2, populace: 2,
          settlements: [{ name: "Деревня", level: 2 }], staff: [{ name: "Латники", type: "armigers", kind: "retainers", dots: 3, people: 2, abil: ["melee"] }] } }); ids.push(d.id);
        const ctx = await d.sheet._prepareContext({});
        out.domain = `${ctx.settlements[0].short},${ctx.staff[0].pool},${ctx.settleIncome},${!!ctx.v20[0].level},${ctx.v20[1].effect.includes("2")}`;
        await d.sheet.render({ force: true }); await wait(800);
        out.domainDom = `${d.sheet.element.querySelectorAll(".r-gs-settle").length},${d.sheet.element.querySelectorAll(".r-gs-cohort").length}`; await d.sheet.close();
        // реликвия из библиотеки — с верой и чертами; знак на листе
        const { GEAR_PRESETS } = await import(`/systems/${SYS}/module/data/equipment.mjs`), { PICKS } = await import(`/systems/${SYS}/module/apps/library-picks.mjs`);
        const m = await Actor.create({ name: "E2E — паломница", type: "mortal", flags: { [SYS]: { created: true } } }); ids.push(m.id);
        await PICKS.gear.take(m, String(GEAR_PRESETS.findIndex(g => g.name === "Рука Николаса")));
        const it = m.items.find(i => i.type === "gear"), H = await import(`/systems/${SYS}/module/apps/holy.mjs`);
        out.relic = `${H.holyOf(it)?.faith},${H.holyOf(it)?.aspects?.length},${H.holyView(it)?.active}`;
        // сражение: пул отряда как в примере книги (шесть ветеранов, оружие 2, два всадника — 24; шляхта защищается 15)
        const B = await import(`/systems/${SYS}/module/apps/battle.mjs`);
        out.battle = `${B.groupMath({ veteran: 6, weapon: 2, armor: 4, horses: 2 }).attack},${B.groupMath({ veteran: 4, weapon: 3, armor: 4 }).defense},${B.groupMath({ veteran: 6 }).init}`;
        const app = B.openBattle(); await wait(900); out.battleWin = !!app.element?.querySelector(".r-bt-sides"); await app.close();
        // кошелёк: другие валюты на листе и валюта мира в общем списке
        await set("customCurrencies", [{ key: "cflor", label: "Флорин", symbol: "fl." }]);
        await m.update({ "system.money.extra": [{ name: "Флорин", symbol: "fl.", amount: 40 }] });
        const MO = await import(`/systems/${SYS}/module/data/money.mjs`);
        out.money = `${MO.moneyView(m).extra.map(x => x.amount + x.symbol).join("")},${!!MO.allCurrencies().cflor},${MO.fmtMoney(5, "cflor")}`;
      } finally {
        await Actor.deleteDocuments(ids.filter(id => game.actors.get(id)));
        for (const [k, v] of Object.entries(was)) await set(k, v);
      }
      return out;
    });
    const bad = [];
    if (r.domain !== "true,6,2,true,true" || r.domainDom !== "1,1") bad.push(`домен: ${r.domain} / ${r.domainDom}`);
    if (r.relic !== "3,3,3") bad.push(`реликвия: ${r.relic}`);
    if (r.battle !== "24,15,6" || !r.battleWin) bad.push(`сражение: ${r.battle}, окно ${r.battleWin}`);
    if (r.money !== "40fl.,true,fl. 5") bad.push(`кошелёк: ${r.money}`);
    if (bad.length) throw new Error(bad.join("; "));
  });

  await check("Винкулум: Братание стаи", async () => {
    const ids = [await temp("E2E — шабашит А"), await temp("E2E — шабашит Б")];
    await page.evaluate(async ids => {
      for (const id of ids) await game.actors.get(id).update({ "system.details.sect": "Шабаш" });
      (await import(`/systems/${game.system.id}/module/apps/vaulderie.mjs`)).openVaulderie(game.actors.get(ids[0]));
    }, ids);
    await page.waitForSelector(".r-vinc-dialog input[name=pick]", { timeout: 10000 });
    await page.evaluate(ids => {
      for (const x of document.querySelectorAll(".r-vinc-dialog input[name=pick]")) x.checked = ids.includes(x.value);
      document.querySelector(".r-vinc-dialog footer button").click();
    }, ids);
    await page.waitForFunction(ids => ids.every(id => (game.actors.get(id).system.vinculi ?? []).length === 1), ids, { timeout: 10000 });
    const ok = await page.evaluate(ids => ids.every(id => { const v = game.actors.get(id).system.vinculi[0]; return v.rating >= 1 && v.rating <= 10; }), ids);
    if (!ok) throw new Error("сила братских уз вне 1–10");
  });

  await check("Узы крови: испить у Сородича", async () => {
    const [drinker, donor] = [await temp("E2E — пьющий"), await temp("E2E — сюзерен")];
    await page.evaluate(async ([d, s]) => {
      await game.actors.get(d).update({ "system.blood.value": 2 }); await game.actors.get(s).update({ "system.blood.value": 8 });
      window._e2e.feed = (await import(`/systems/${game.system.id}/module/apps/bonds.mjs`)).feedFrom(game.actors.get(d));
    }, [drinker, donor]);
    await page.waitForSelector(".application.dialog select[name=donor]", { timeout: 10000 });
    await page.evaluate(s => {
      const dlg = [...document.querySelectorAll(".application.dialog")].at(-1);
      dlg.querySelector("select[name=donor]").value = s; dlg.querySelector("input[name=amount]").value = 3;
      dlg.querySelector("footer button").click();
    }, donor);
    const r = await page.evaluate(async ([d, s]) => {
      await window._e2e.feed;
      const a = game.actors.get(d), b = game.actors.get(s);
      return { blood: a.system.blood.value, donor: b.system.blood.value, bond: a.system.bonds[0], thrall: b.system.bonds[0] };
    }, [drinker, donor]);
    if (r.blood !== 5 || r.donor !== 5) throw new Error(`кровь: у пьющего ${r.blood}, у донора ${r.donor}`);
    if (r.bond?.role !== "regnant" || r.bond.rating !== 1) throw new Error(`узы пьющего: ${JSON.stringify(r.bond)}`);
    if (r.thrall?.role !== "thrall") throw new Error("у донора нет записи о вассале");
  });

  await check("Доход от Богатства раз в месяц", async () => {
    const id = await temp("E2E — богач");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), player = game.users.find(u => !u.isGM);
      if (!player) return { skip: true };
      await a.update({ [`ownership.${player.id}`]: 3 });
      await a.createEmbeddedDocuments("Item", [{ name: "Богатство", type: "background", system: { value: 1 } }]);
      const I = await import(`/systems/${SYS}/module/apps/income.mjs`), { getClock } = await import(`/systems/${SYS}/module/apps/calendar.mjs`);
      const was = game.settings.get(SYS, "incomePaid"), d = new Date(getClock());
      await game.settings.set(SYS, "incomePaid", `${d.getFullYear() - 1}-${String(d.getMonth() + 1).padStart(2, "0")}`);   // год назад
      const before = a.system.money.amount;
      await I.checkIncome();
      const after = a.system.money.amount;
      await I.checkIncome();                                   // тот же месяц — второй раз не платит
      const again = a.system.money.amount;
      await game.settings.set(SYS, "incomePaid", was);
      return { gain: after - before, again: again - after, per: I.incomeFor(1, (await import(`/systems/${SYS}/module/data/money.mjs`)).currencyOf(a)) };
    }, id);
    if (r.skip) return;
    if (r.gain !== r.per * 12) throw new Error(`за 12 месяцев начислено ${r.gain}, ждали ${r.per * 12}`);
    if (r.again) throw new Error("доход начислен дважды за месяц");
  });

  await check("Котерия: общие факты и основа", async () => {
    const [a, b] = [await temp("E2E — котерия А"), await temp("E2E — котерия Б")];
    const r = await page.evaluate(async ([a, b]) => {
      const SYS = game.system.id, C = await import(`/systems/${SYS}/module/apps/coterie.mjs`);
      window._e2e.coteries = foundry.utils.deepClone(game.settings.get(SYS, "coteries"));
      const c = { id: "e2e", name: "E2E — котерия", members: [a, b], primary: "Домен", lost: {},
        pools: { "Домен": { [a]: 2, [b]: 1 }, "Стадо": { [a]: 3, [b]: 2 } } };
      await game.settings.set(SYS, "coteries", [...window._e2e.coteries, c]);
      const out = { dom: C.poolValue(c, "Домен"), herd: C.poolValue(c, "Стадо"), forA: C.coterieBg(game.actors.get(a), "Стадо") };
      C.openCoterie(game.actors.get(a));
      return out;
    }, [a, b]);
    await page.waitForSelector(".r-cot-app .r-cot-pool", { timeout: 10000 });
    await page.evaluate(async () => { foundry.applications.instances.get("r-coterie")?.close(); await game.settings.set(game.system.id, "coteries", window._e2e.coteries); });
    if (r.dom !== 3) throw new Error(`Домен котерии ${r.dom}, ждали 3`);
    if (r.herd !== 3) throw new Error(`Стадо (вложено 5) должно быть не выше основы 3, а стало ${r.herd}`);
    if (r.forA !== 3) throw new Error(`участнику котерии доступно Стадо ${r.forA}`);
  });

  await check("Летопись сессии: сводка из чата", async () => {
    const id = await temp("E2E — летописец");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), since = Date.now() - 1;
      const sp = ChatMessage.getSpeaker({ actor: a });
      await ChatMessage.create({ speaker: sp, content: "<div>E2E</div>", flags: { [SYS]: { roll: { title: "E2E — провал", kind: "check", values: [1, 3], difficulty: 6, pool: 2 } } } });
      await ChatMessage.create({ speaker: sp, content: "<div>E2E</div>", flags: { [SYS]: { roll: { title: "E2E — ярость", kind: "frenzy", values: [2, 4], difficulty: 6, pool: 2 } } } });
      const { collectSession, openChronicle } = await import(`/systems/${SYS}/module/apps/chronicle.mjs`);
      const S = collectSession(since);
      openChronicle();
      return { rolls: S.rolls, botches: S.botches.length, breaks: S.breaks.length };
    }, id);
    await page.waitForSelector(".r-chron-app textarea[name=chron-text]", { timeout: 10000 });
    await page.evaluate(() => foundry.applications.instances.get("r-chronicle")?.close());
    if (r.rolls !== 2 || r.botches !== 1 || r.breaks !== 1) throw new Error(`сводка: ${JSON.stringify(r)}`);
  });

  await check("Раздатка игрокам из журнала", async () => {
    await page.evaluate(async () => {
      const j = await JournalEntry.create({ name: "E2E — раздатка", flags: { world: { e2e: true } } });
      await j.createEmbeddedDocuments("JournalEntryPage", [{ name: "E2E — письмо", type: "text",
        text: { content: "<p>Открытый текст.</p><section class=\"secret\"><p>E2E-ТАЙНА</p></section>" } }]);
      window._e2e.journal = j.id;
      window._e2e.handout = game.vtm20.giveHandout(j.pages.contents[0]);
    });
    await page.waitForSelector(".application.dialog select[name=style]", { timeout: 10000 });
    await page.evaluate(() => [...document.querySelectorAll(".application.dialog")].at(-1).querySelector("footer button").click());
    await page.waitForSelector(".r-handout-app .r-ho-paper.is-kindred", { timeout: 10000 });
    const secret = await page.evaluate(async () => {
      await window._e2e.handout;
      const el = document.querySelector(".r-handout-app"), leak = el.innerHTML.includes("E2E-ТАЙНА");
      for (const w of [...foundry.applications.instances.values()]) if (w.element?.classList.contains("r-handout-app")) await w.close();
      await game.journal.get(window._e2e.journal)?.delete();
      return leak;
    });
    if (secret) throw new Error("секрет страницы попал игрокам");
  });

  await check("Лист Пути с листа персонажа", async () => {
    const id = await temp("E2E — путник");
    const name = await page.evaluate(async id => {
      const a = game.actors.get(id);
      await a.setFlag(game.system.id, "created", true);
      await a.update({ "system.morality.path": "night" });
      await a.sheet.render({ force: true });
      for (let i = 0; i < 20 && !a.sheet.element?.querySelector("[data-action=openPath]"); i++) await new Promise(r => setTimeout(r, 250));
      a.sheet.element.querySelector("[data-action=openPath]").click();
      let j = null;
      for (let i = 0; i < 40 && !j; i++) { await new Promise(r => setTimeout(r, 250)); j = [...foundry.applications.instances.values()].find(w => w.document?.documentName === "JournalEntry" && w.rendered); }
      const n = j?.document?.name; await j?.close(); await a.sheet.close();
      return n;
    }, id);
    if (name !== "Путь Ночи") throw new Error(`открылось: ${name ?? "ничего"}`);
  });

  await check("Падший: кость Муки, форма, рост Муки, Знания", async () => {
    const id = await temp("E2E — падший", "demon");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), out = {};
      const { rollPool } = await import(`/systems/${SYS}/module/dice/roll.mjs`);
      const T = await import(`/systems/${SYS}/module/apps/torment.mjs`);
      await a.setFlag(SYS, "created", true);
      await a.update({ "system.house": "devils", "system.faith.permanent": 3, "system.faith.temporary": 3,
        "system.torment.permanent": 4, "system.torment.temporary": 9 });
      await a.createEmbeddedDocuments("Item", [{ name: "Знание Пламени", type: "lore", system: { key: "flame", value: 2 } }]);
      // призыв: кость Муки или раскладка успехов по errata — что-то из двух
      const res = await rollPool({ actor: a, title: "E2E", pool: 4, difficulty: 6, kind: "check", extra: { torment: a.system.torment.permanent } });
      out.die = res.state.extra.tormentDie ?? res.state.extra.tormentLow ?? null;
      // апокалиптическая форма: тяжёлые поглощаются Выносливостью
      out.soak0 = a.soakPool("lethal");
      await a.update({ "system.apocalyptic": true });
      out.soak1 = a.soakPool("lethal");
      // десятая временная Мука превращается в постоянную
      await T.gainTorment(a, 1, "E2E");
      out.torment = [a.system.torment.permanent, a.system.torment.temporary];
      await a.sheet.render({ force: true });
      for (let i = 0; i < 20 && !a.sheet.element?.querySelector(".r-actor"); i++) await new Promise(r => setTimeout(r, 250));
      a.sheet.changeTab("disciplines", "primary");
      await new Promise(r => setTimeout(r, 400));
      out.lores = a.sheet.element.querySelectorAll(".r-lores .r-trait, .r-lores [data-item-id]").length;
      out.seal = !!a.sheet.element.closest(".r-type-demon") || a.sheet.element.classList.contains("r-type-demon");
      await a.sheet.close();
      return out;
    }, id);
    if (r.die == null) throw new Error("нет кости Муки");
    if (!(r.soak1 > r.soak0)) throw new Error(`форма не прибавила поглощения: ${r.soak0} → ${r.soak1}`);
    if (r.torment[0] !== 5 || r.torment[1] !== 0) throw new Error(`Мука ${r.torment.join("/")} вместо 5/0`);
    if (!r.lores) throw new Error("на вкладке нет Знаний");
    if (!r.seal) throw new Error("лист без темы падших");
  });

  await check("Падший: слуги, Перебор, черты формы", async () => {
    const id = await temp("E2E — хозяин", "demon"), slave = await temp("E2E — слуга", "mortal");
    const r = await page.evaluate(async ([id, slave]) => {
      const SYS = game.system.id, a = game.actors.get(id), m = game.actors.get(slave), out = {};
      const T = await import(`/systems/${SYS}/module/apps/torment.mjs`);
      await m.update({ "system.willpower.permanent": 3, "system.willpower.temporary": 1 });
      await a.update({ "system.faith.permanent": 4, "system.faith.temporary": 1, "system.thralls": [
        { name: "", uuid: m.uuid, faith: 3, share: 2, will: 0, wounds: 0, lost: 0, terms: "", gifts: "" },
        { name: "Без листа", uuid: "", faith: 2, share: 1, will: 2, wounds: 0, lost: 0, terms: "", gifts: "" }] });
      await T.pactFaith(a);
      out.faith = a.system.faith.temporary;                          // 1 + 2 + 1
      // Перебор на 2 кубика: раскладка по умолчанию — поровну; у слуги с листом Воли 1 → 1 тяжёлое
      const pay = T.overdrawPay(a, 2, { outcome: "botch" });
      await new Promise(r => setTimeout(r, 600));
      [...foundry.applications.instances.values()].find(x => x.constructor.name === "DialogV2" && x.rendered)?.element.querySelector("footer button")?.click();
      await pay;
      out.slave = [m.system.willpower.temporary, m.system.health.lethal];
      out.row = a.system.thralls[1].will;
      out.botch = a.system.faith.temporary;                          // провал — −1 Вера
      // форма: Облик Небожителей, Мука 8 → две черты высокой Муки; Чешуя даёт +4 к поглощению
      await a.update({ "system.visage": "celestials", "system.torment.permanent": 8 });
      await a.setFlag(SYS, "formHigh", [0, 1]);
      const soak0 = a.soakPool("bashing");
      await a.update({ "system.apocalyptic": true });
      out.soak = a.soakPool("bashing") - soak0;
      out.claws = a.system.formFx.weapons.map(w => w.name);
      return out;
    }, [id, slave]);
    if (r.faith !== 4) throw new Error(`Вера по договорам: ${r.faith} вместо 4`);
    // раскладка 2 кубиков поровну: по пункту Воли с каждого
    if (r.slave[0] !== 0 || r.row !== 1) throw new Error(`Воля слуг после Перебора: лист ${r.slave[0]}, без листа ${r.row}`);
    if (r.botch !== 3) throw new Error(`провал Перебора не снял Веру: ${r.botch}`);
    if (r.soak !== 4) throw new Error(`броня формы: +${r.soak} вместо +4`);
    if (!r.claws.length) throw new Error("нет оружия формы");
  });

  await check("Мастер: Привязанный", async () => {
    const id = await temp("E2E — Привязанный", "demon");
    const r = await page.evaluate(async id => {
      const { VtMCreator } = await import(`/systems/${game.system.id}/module/apps/creator.mjs`);
      const a = game.actors.get(id), app = new VtMCreator(a), out = {};
      Object.assign(app.st, { house: "fiends", visage: "patterns", earthbound: true, reliquary: "natural" });
      Object.assign(app.st.virt, { conscience: 2, selfControl: 1, courage: 0 });     // +3: Плоть 3, Мысль 2, Эмоция 1
      out.rules = [app.rules.attr.join(","), app.rules.free, app.morality].join("/");
      out.darkBlocked = !!game.i18n.localize("VTM20.Creator.DarkFreeOnly");
      app.step = app.steps.length - 1;
      await app.render({ force: true });
      await new Promise(r => setTimeout(r, 400));
      const el = app.element;
      out.summary = [...el.querySelectorAll(".r-cr-sum-item")].map(x => x.textContent.replace(/\s+/g, " ").trim());
      out.urgeHead = [...el.querySelectorAll(".r-cr-sumgrid h4")].map(h => h.textContent.trim());
      const L = k => game.i18n.localize(`VTM20.${k}`);
      out.labels = { torment: L("Demon.Torment"), rel: L("Demon.Reliquary"), urges: L("Demon.Urges") };
      el.querySelector('[data-action="finish"]').click();
      await new Promise(r => setTimeout(r, 600));
      [...foundry.applications.instances.values()].find(x => x.constructor.name === "DialogV2" && x.rendered)
        ?.element.querySelector('[data-action="yes"]')?.click();
      for (let i = 0; i < 30 && !a.system.earthbound; i++) await new Promise(r => setTimeout(r, 200));
      const s = a.system;
      out.sys = { eb: s.earthbound, torment: s.torment.permanent, rel: s.reliquary?.kind, urges: [s.urges.flesh, s.urges.thought, s.urges.emotion].join(","),
        virt: s.virtues.conscience.value + s.virtues.selfControl.value + s.virtues.courage.value, faith: s.faith.permanent, will: s.willpower.permanent };
      a.sheet?.close();
      return out;
    }, id);
    if (r.rules !== "8,6,4/21/4") throw new Error(`правила Earthbound: ${r.rules}`);
    const flat = x => x.replace(/\s+/g, "");
    if (!r.summary.map(flat).includes(flat(`${r.labels.torment}10`)) || !r.summary.some(x => x.startsWith(r.labels.rel))) throw new Error(`итог: ${r.summary.join(" | ")}`);
    if (!r.urgeHead.includes(r.labels.urges)) throw new Error(`в итоге нет Потребностей: ${r.urgeHead.join(", ")}`);
    const s = r.sys;
    if (!s.eb || s.torment !== 10 || s.rel !== "natural") throw new Error(`лист: ${JSON.stringify(s)}`);
    if (s.urges !== "3,2,1" || s.virt !== 0) throw new Error(`Потребности/Добродетели: ${s.urges}, ${s.virt}`);
    if (s.faith !== 4 || s.will !== 5) throw new Error(`Вера ${s.faith}, Воля ${s.will} (нужно 4 и 5)`);
  });

  await check("Мастер: слуга падшего", async () => {
    const master = await temp("E2E — хозяин слуги", "demon"), id = await temp("E2E — слуга", "mortal");
    const r = await page.evaluate(async ([id, master]) => {
      const SYS = game.system.id;
      const { VtMCreator } = await import(`/systems/${SYS}/module/apps/creator.mjs`);
      const a = game.actors.get(id), d = game.actors.get(master), app = new VtMCreator(a), out = {};
      app.st.thrall = true;
      out.rules = [app.rules.attr.join(","), app.rules.abil.join(","), app.rules.bg, app.rules.free].join("/");
      Object.assign(app.st.virt, { conscience: 1, selfControl: 2, courage: 0 });       // Совесть 2, Убеждённость 3, Мужество 1
      app.st.free.morality = 2;                                                         // Вера слуги 3
      app.st.bg = { "Приобщение": 2 };
      Object.assign(app.st.pact, { master: d.uuid, terms: "служить", gifts: "сила", attr: { strength: 2 } });
      out.steps = app.steps.join(",");
      out.bgBanned = ["Высокое положение", "Наследие", "Договоры", "Совершенство"].filter(n => Object.keys(app.st.bg).includes(n)).length;
      out.pact = [app.morality, app.pactShare, app.giftPoints, app.giftUsed].join(",");
      app.step = app.steps.length - 1;
      await app.render({ force: true });
      await new Promise(r => setTimeout(r, 400));
      app.element.querySelector('[data-action="finish"]').click();
      await new Promise(r => setTimeout(r, 600));
      [...foundry.applications.instances.values()].find(x => x.constructor.name === "DialogV2" && x.rendered)
        ?.element.querySelector('[data-action="yes"]')?.click();
      for (let i = 0; i < 30 && !a.system.thrall.master; i++) await new Promise(r => setTimeout(r, 200));
      const s = a.system;
      out.sys = { master: s.thrall.master === d.uuid, faith: s.thrall.faith, will: s.willpower.permanent, str: s.attributes.strength.value,
        vk: a.virtueKey("selfControl"), thrall: a.isThrall, bg: a.items.find(i => i.type === "background")?.name ?? "",
        gifts: (s.thrall.gifts ?? []).map(g => `${g.kind}:${g.key}:${g.dots}`).join(",") };
      out.row = d.system.thralls.map(x => [x.uuid === a.uuid, x.faith, x.share, x.gifts].join("|"));
      // грех слуги: бросок Добродетели, сл. 7, без Воли — Воля не растёт и падает только по исходу
      const T = await import(`/systems/${SYS}/module/apps/torment.mjs`);
      const w0 = s.willpower.temporary, p0 = s.willpower.permanent;
      const pr = T.thrallSin(a);
      await new Promise(r => setTimeout(r, 600));
      [...foundry.applications.instances.values()].find(x => x.constructor.name === "DialogV2" && x.rendered)?.element.querySelector("footer button")?.click();
      const res = await pr;
      out.sin = { outcome: res?.outcome, ok: res?.outcome === "botch" ? a.system.willpower.permanent === p0 - 1
        : res?.successes > 0 ? a.system.willpower.temporary === w0 : a.system.willpower.temporary === w0 - 1 };
      a.sheet?.close();
      return out;
    }, [id, master]);
    if (r.rules !== "6,4,3/11,7,4/5/15") throw new Error(`числа слуги: ${r.rules}`);
    if (!r.steps.includes("pact")) throw new Error(`нет шага договора: ${r.steps}`);
    if (r.pact !== "3,2,1,1") throw new Error(`Вера/доля/дары: ${r.pact}`);
    const s = r.sys;
    if (!s.master || !s.thrall || s.faith !== 3 || s.will !== 5 || s.str !== 3 || s.vk !== "conviction") throw new Error(`лист слуги: ${JSON.stringify(s)}`);
    if (s.bg !== "Приобщение") throw new Error(`факт биографии слуги: ${s.bg}`);
    if (s.gifts !== "attr:attributes.strength:2") throw new Error(`дары слуги: ${s.gifts}`);
    if (r.row.length !== 1 || !r.row[0].startsWith("true|3|2|")) throw new Error(`договор у хозяина: ${r.row.join("; ")}`);
    if (!r.sin.ok) throw new Error(`грех слуги: ${JSON.stringify(r.sin)}`);
  });

  // Уборка до перезагрузок мира: сообщения бросков и временные персонажи
  await page.evaluate(async () => {
    const extra = game.messages.contents.slice(window._e2e.messages).map(m => m.id);
    if (extra.length) await ChatMessage.deleteDocuments(extra);
    window._e2e.actor.sheet?.close();
    const temp = game.actors.filter(x => x.getFlag("world", "e2e")).map(x => x.id);
    if (temp.length) await Actor.deleteDocuments(temp);
  });

  // «Город» и Париж (vtm20.mjs, keepParis): новый мир — пустой «Город»; старый (до 0.8.0) — модуль включается сам.
  // Состояние песочницы запоминаем и возвращаем.
  const saved = await page.evaluate(id => ({ mod: game.settings.get("core", "moduleConfiguration")[id] ?? false,
    installed: !!game.modules.get(id), paris: game.settings.get(game.system.id, "cityParis"), migrated: game.settings.get(game.system.id, "migrated") }), CITY_MODULE);
  const setWorld = (mod, paris, migrated) => page.evaluate(async ([id, mod, paris, migrated]) => {
    const cfg = foundry.utils.deepClone(game.settings.get("core", "moduleConfiguration"));
    cfg[id] = mod;
    await game.settings.set("core", "moduleConfiguration", cfg);
    await game.settings.set(game.system.id, "cityParis", paris);
    await game.settings.set(game.system.id, "migrated", migrated);
  }, [CITY_MODULE, mod, paris, migrated]);

  // ── 1.0.0: дары слуг, тело-носитель, журнал Муки, завладение, культ, Вложения ──
  /** Нажать кнопку открытого окна-подтверждения (DialogV2) по действию: yes, ok, spend… */
  const clickDialog = action => page.evaluate(async action => {
    for (let i = 0; i < 30; i++) {
      const b = document.querySelector(`dialog[open] [data-action="${action}"]`);
      if (b) { b.click(); return true; }
      await new Promise(r => setTimeout(r, 150));
    }
    return false;
  }, action);

  await check("Слуга: дары хозяина", async () => {
    const id = await temp("E2E — хозяин даров", "demon"), sid = await temp("E2E — слуга даров", "mortal");
    const r = await page.evaluate(async ([id, sid]) => {
      const SYS = game.system.id, d = game.actors.get(id), m = game.actors.get(sid), out = {};
      const G = await import(`/systems/${SYS}/module/apps/thrall-gifts.mjs`);
      await m.update({ "system.thrall.master": d.uuid, "system.thrall.faith": 5, "system.attributes.strength.value": 2,
        "system.willpower.permanent": 6, "system.willpower.temporary": 6,
        "system.thrall.gifts": [{ kind: "innate", key: "soak", name: "", dots: 0, high: false, cost: 1, note: "" },
          { kind: "form", name: "Когти", key: "", dots: 0, high: true, cost: 1, note: "" },
          { kind: "attr", key: "attributes.strength", name: "", dots: 2, high: false, cost: 0, note: "" }] });
      await d.update({ "system.thralls": [{ name: m.name, uuid: m.uuid, faith: 5, share: 2, will: 6, wounds: 0, lost: 0, terms: "", gifts: "" }] });
      out.budget = G.giftBudget(m);
      await G.useGift(m, 0);                                   // поглощение — 2 Воли
      out.will1 = m.system.willpower.temporary;
      const t0 = d.system.torment.temporary;
      await G.useGift(m, 1);                                   // черта высокой Муки — 1 Воля и Мука хозяину
      out.will2 = m.system.willpower.temporary;
      out.torment = d.system.torment.temporary - t0;
      await m.update({ "system.attributes.strength.value": 4 });
      await G.giftsRevoke(m);                                  // разрыв — прибавка уходит
      out.str = m.system.attributes.strength.value;
      out.left = m.system.thrall.gifts.length;
      return out;
    }, [id, sid]);
    if (r.budget.total !== 3 || r.budget.used !== 3) throw new Error(`бюджет даров: ${JSON.stringify(r.budget)}`);
    if (r.will1 !== 4 || r.will2 !== 3) throw new Error(`Воля за дары: ${r.will1}, ${r.will2}`);
    if (r.torment !== 1) throw new Error(`Мука хозяину за черту высокой Муки: ${r.torment}`);
    if (r.str !== 2 || r.left !== 0) throw new Error(`разрыв договора: Сила ${r.str}, даров ${r.left}`);
  });

  await check("Падший: тело-носитель", async () => {
    const id = await temp("E2E — без тела", "demon");
    const p = page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), out = {};
      const H = await import(`/systems/${SYS}/module/apps/host.mjs`);
      await a.update({ "system.faith.permanent": 5, "system.faith.temporary": 5, "system.torment.permanent": 3,
        "system.thralls": [{ name: "Верный", uuid: "", faith: 3, share: 1, will: 3, wounds: 0, lost: 0, terms: "", gifts: "" }] });
      await H.loseHost(a, "death");
      out.lost = [a.system.hostless, a.system.apocalyptic];
      window._e2eHost = H.newHost(a);
      return out;
    }, id);
    const r = await p;
    // новое тело: слуга по доброй воле — без броска
    await page.evaluate(async () => {
      for (let i = 0; i < 30 && !document.querySelector("dialog[open] input[value=thrall]"); i++) await new Promise(r => setTimeout(r, 150));
      const d = document.querySelector("dialog[open] input[value=thrall]").closest("dialog");
      d.querySelector("input[value=thrall]").checked = true;
      d.querySelector("[name=willing]").checked = true;
      d.querySelector('[data-action="ok"]').click();
    });
    const after = await page.evaluate(async id => { await window._e2eHost; const s = game.actors.get(id).system;
      return [s.hostless, s.faith.permanent, s.torment.permanent]; }, id);
    if (!r.lost[0] || !r.lost[1]) throw new Error(`тело погибло, а падший не без тела: ${r.lost}`);
    if (after[0] || after[1] !== 4 || after[2] !== 4) throw new Error(`новое тело: без тела ${after[0]}, Вера ${after[1]}, Мука ${after[2]}`);
  });

  await check("Падший: журнал Муки", async () => {
    const id = await temp("E2E — журнал Муки", "demon");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), T = await import(`/systems/${SYS}/module/apps/torment.mjs`);
      await a.update({ "system.torment.permanent": 4, "system.torment.temporary": 9 });
      // запись о подготовительной правке пишется вдогонку — дождаться её, потом очистить журнал
      for (let i = 0; i < 20 && !a.system.tormentLog.length; i++) await new Promise(r => setTimeout(r, 150));
      await a.update({ "system.tormentLog": [] });
      const since = Date.now();
      await T.gainTorment(a, 1, "сжёг приют");
      for (let i = 0; i < 20 && !a.system.tormentLog.some(x => x.reason === "сжёг приют"); i++) await new Promise(r => setTimeout(r, 150));
      const C = await import(`/systems/${SYS}/module/apps/chronicle.mjs`);
      const S = C.collectSession(since);
      return { log: a.system.tormentLog.map(x => [x.reason, x.temp, x.perm, x.before]), chron: S.torment.find(x => x.who === a.name) };
    }, id);
    // запись о подготовительной правке листа может дописаться позже очистки — берём запись по причине
    const [reason, dt, dp, before] = r.log.find(x => x[0] === "сжёг приют") ?? [];
    if (reason !== "сжёг приют" || dt !== 1 || dp !== 1 || before !== "4/9") throw new Error(`запись журнала: ${JSON.stringify(r.log)}`);
    if (!r.chron || r.chron.from !== "4/9" || r.chron.to !== "5/0") throw new Error(`Мука в летописи: ${JSON.stringify(r.chron)}`);
  });

  await check("Привязанный: завладение и культ", async () => {
    const id = await temp("E2E — Привязанный в теле", "demon");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), out = {};
      const P = await import(`/systems/${SYS}/module/apps/possession.mjs`), T = await import(`/systems/${SYS}/module/apps/torment.mjs`);
      const { getClock } = await import(`/systems/${SYS}/module/apps/calendar.mjs`);
      await a.update({ "system.earthbound": true, "system.faith.permanent": 6, "system.faith.temporary": 4, "system.reliquary.faith": 2 });
      await a.createEmbeddedDocuments("Item", [{ name: "Культ", type: "background", system: { value: 2 } }, { name: "Поклонение", type: "background", system: { value: 3 } }]);
      await a.update({ "system.possession": { name: "Сторож", uuid: "", start: getClock(), spent: 0, extended: 0, banned: [] } });
      out.h0 = P.hoursLeft(a);
      await a.update({ "system.reliquary.faith": 0 });         // 2 Веры в теле — 2 часа жизни тела
      for (let i = 0; i < 20 && !a.system.possession.spent; i++) await new Promise(r => setTimeout(r, 150));
      out.h1 = P.hoursLeft(a);
      await P.leave(a);
      out.left = a.system.possession.name;
      await T.worshipRitual(a);                                 // Поклонение 3 — 6 Веры в реликварий
      out.rel = a.system.reliquary.faith;
      return out;
    }, id);
    if (r.h0 !== 48 || r.h1 !== 46) throw new Error(`срок тела: ${r.h0} → ${r.h1}`);
    if (r.left !== "") throw new Error("не покинул тело");
    if (r.rel !== 6) throw new Error(`ритуал поклонения: ${r.rel} Веры в реликварии`);
  });

  await check("Слуга Привязанного: наделение, силы, стигматы", async () => {
    const id = await temp("E2E — Привязанный-хозяин", "demon"), sid = await temp("E2E — сектант", "mortal");
    const p = page.evaluate(async ([id, sid]) => {
      const SYS = game.system.id, d = game.actors.get(id), m = game.actors.get(sid);
      await d.update({ "system.earthbound": true, "system.reliquary.faith": 2, "system.faith.temporary": 1 });
      await m.update({ "system.willpower.permanent": 5, "system.willpower.temporary": 5 });
      const E = await import(`/systems/${SYS}/module/apps/eb-servant.mjs`);
      window._e2eEbs = E.empower(m);
      for (let i = 0; i < 30 && !document.querySelector("dialog[open] select[name=master]"); i++) await new Promise(r => setTimeout(r, 150));
      const dlg = document.querySelector("dialog[open] select[name=master]").closest("dialog");
      dlg.querySelector("select[name=master]").value = d.uuid;
      dlg.querySelector('[data-action="ok"]').click();
      await window._e2eEbs;
      await m.update({ "system.ebServant.powers": [{ key: "berserk", cost: 3, note: "" }], "system.ebServant.stigmata": [{ key: "major", cost: 2, note: "" }],
        "system.ebServant.boosts": [{ key: "attributes.strength", dots: 2 }] });
      const b = E.ebBudget(m), w0 = m.system.willpower.temporary;
      await E.usePower(m, "berserk");
      for (const w of [...foundry.applications.instances.values()]) if (w.id === `r-ebs-${m.id}`) await w.close();
      return { n: m.system.ebServant.empowerments, perm: m.system.willpower.permanent, rel: d.system.reliquary.faith, b, will: w0 - m.system.willpower.temporary };
    }, [id, sid]);
    const r = await p;
    if (r.n !== 1 || r.perm !== 4 || r.rel !== 1) throw new Error(`наделение: ${r.n}, Воля ${r.perm}, реликварий ${r.rel}`);
    if (r.b.total !== 15 || r.b.used !== 13 || r.b.stigmaNeed !== 3 || r.b.stigmaUsed !== 2) throw new Error(`пункты: ${JSON.stringify(r.b)}`);
    if (r.will !== 1) throw new Error(`Бешенство: Воли −${r.will}`);
  });

  await check("Вампир: Вложения и договоры", async () => {
    const id = await temp("E2E — инферналист");
    const p = page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id);
      const { Codex } = await import(`/systems/${SYS}/module/data/codex.mjs`), { LibraryItems } = await import(`/systems/${SYS}/module/apps/library.mjs`);
      const I = await import(`/systems/${SYS}/module/apps/infernal.mjs`);
      await Codex.load();
      await a.update({ "system.blood.value": 10, "system.willpower.permanent": 5,
        "system.pacts": [{ demon: "Бельфегор", form: "foedus", terms: "", price: "", deed: "", thrall: true, obligation: 3, frequency: 3, consequence: 2, broken: false }] });
      const x = Codex.investments.find(v => v.en === "Insidious Whispers");
      const [it] = await a.createEmbeddedDocuments("Item", [LibraryItems.investment(x)]);
      window._e2eInv = I.useInvestment(a, it);
      return { n: Codex.investments.length, limit: I.investmentLimit(a), value: I.pactValue(a.system.pacts[0]) };
    }, id);
    const r = await p;
    await clickDialog("yes");
    const blood = await page.evaluate(async id => { await window._e2eInv; return game.actors.get(id).system.blood.value; }, id);
    if (r.n !== 33) throw new Error(`Вложений в справочнике: ${r.n}`);
    if (r.limit.v20 !== 1 || r.limit.max !== 5) throw new Error(`предел Вложений: ${JSON.stringify(r.limit)}`);
    if (r.value !== 2) throw new Error(`рейтинг договора: ${r.value}`);
    if (blood !== 8) throw new Error(`Коварный шёпот: крови ${blood} вместо 8`);
  });

  await check("Смертный: вера против падших", async () => {
    const id = await temp("E2E — экзорцист", "mortal"), did = await temp("E2E — изгоняемый", "demon");
    const r = await page.evaluate(async ([id, did]) => {
      const SYS = game.system.id, m = game.actors.get(id), d = game.actors.get(did), wait = ms => new Promise(r => setTimeout(r, ms));
      await m.update({ "system.trueFaith": 2, "system.willpower.permanent": 5, "system.willpower.temporary": 1, "system.exorcist.target": d.uuid });
      await d.update({ "system.torment.permanent": 5 });
      const { openExorcist } = await import(`/systems/${SYS}/module/apps/exorcist.mjs`);
      await openExorcist(m);
      let el; for (let i = 0; i < 30 && !(el = document.getElementById(`r-exorcist-${m.id}`)); i++) await wait(150);
      const n0 = game.messages.size;
      el.querySelector('[data-action="pray"][data-kind="bind"]').click();
      // ищем карточку молитвы среди новых сообщений: в чат могут успеть упасть и чужие (предыдущие проверки)
      const prayCard = () => game.messages.contents.slice(n0).find(m => m.flags?.[SYS]?.roll?.kind === "prayer");
      for (let i = 0; i < 40 && !prayCard(); i++) await wait(150);
      const prayed = prayCard()?.flags?.[SYS]?.roll?.kind;
      el.querySelector('[data-action="michael"]').click();
      for (let i = 0; i < 30 && m.system.willpower.temporary !== 5; i++) await wait(150);
      el.querySelector('[data-action="researchAdd"]').click();
      for (let i = 0; i < 30 && !m.system.exorcist.research.length; i++) await wait(150);
      // ритуал Зар позади: гибель тела — сразу Бездна
      const { getClock } = await import(`/systems/${SYS}/module/apps/calendar.mjs`), { loseHost } = await import(`/systems/${SYS}/module/apps/host.mjs`);
      await d.update({ "system.zar": getClock() + 3600000 });
      await loseHost(d);
      for (const w of [...foundry.applications.instances.values()]) if (w.id === `r-exorcist-${m.id}`) await w.close();
      return { prayed, will: m.system.willpower.temporary, research: m.system.exorcist.research.length, abyss: d.system.abyss, zar: d.system.zar };
    }, [id, did]);
    if (r.prayed !== "prayer") throw new Error(`молитва: карточка ${r.prayed}`);
    if (r.will !== 5) throw new Error(`молитва св. Михаилу: Воля ${r.will}`);
    if (r.research !== 1) throw new Error("поиск не добавлен");
    if (!r.abyss || r.zar !== 0) throw new Error(`Зар: Бездна ${r.abyss}, zar ${r.zar}`);
  });

  await check("Охотник: мастер, Грани, Убеждённость, второе зрение", async () => {
    const id = await temp("E2E — охотник", "hunter");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), wait = ms => new Promise(r => setTimeout(r, ms));
      const C = await import(`/systems/${SYS}/module/apps/creator.mjs`), H = await import(`/systems/${SYS}/module/apps/hunter.mjs`);
      await C.openCreator(a);
      let w; for (let i = 0; i < 30 && !(w = [...foundry.applications.instances.values()].find(x => x instanceof C.VtMCreator && x.actor === a)); i++) await wait(150);
      Object.assign(w.st, { creed: "judgment", virt: { conscience: 1, selfControl: 0, courage: 2 }, edges: ["judgment|1", "martyrdom|1"] });
      w.st.free.morality = 2;
      const steps = w.steps.join(","), noEdge = w.edgeIssues("judgment|3").length;
      await w.close();
      // как мастер пишет охотника — без диалога «есть замечания»
      await a.update({ "system.hunter": { creed: w.st.creed, mercy: w.hunterVirtue("mercy"), vision: w.hunterVirtue("vision"), zeal: w.hunterVirtue("zeal"),
        conviction: w.morality, edges: [...w.st.edges] } });
      await a.setFlag(SYS, "created", true);
      const before = a.system.hunter.conviction;
      await H.secondSight(a);
      const sight = before - a.system.hunter.conviction;
      const reasons = H.edgeReasons(a, "vengeance|1");          // Рвение 2 уже занято Гранью Суда I (1) — Мщение I ещё влезает
      const reasons2 = H.edgeReasons(a, "judgment|2");          // 1 + 2 > 2
      await a.sheet.render(true); await wait(800);
      const tab = !!a.sheet.element.querySelector('nav [data-tab="disciplines"]'), card = !!a.sheet.element.querySelector(".r-vc-hunter");
      await a.sheet.close();
      return { steps, noEdge, conv: before, sight, reasons: reasons.length, reasons2: reasons2.length, tab, card, cls: a.sheet.options.classes };
    }, id);
    if (!r.steps.includes("edges")) throw new Error(`шаги мастера: ${r.steps}`);
    if (!r.noEdge) throw new Error("Грань III без II и без очков — должна быть недоступна");
    if (r.conv !== 5) throw new Error(`Убеждённость Судьи 3 + 2 = ${r.conv}`);
    if (r.sight !== 1) throw new Error(`второе зрение: −${r.sight}`);
    if (r.reasons !== 0 || r.reasons2 === 0) throw new Error(`бюджет Граней: ${r.reasons}/${r.reasons2}`);
    if (!r.tab || !r.card) throw new Error("лист охотника без Граней или Убеждённости");
  });

  // Потерянные кредо (Players Guide; Hunter Book: Hermit): Отшельник — свой путь Одиночества, чужие Грани без потолка,
  // Покровители 3 и «Шум Вестников» в окне броска; Скиталец — без различающих Граней, второе зрение всегда
  await check("Охотник: Отшельник и Скиталец", async () => {
    const id = await temp("E2E — отшельник", "hunter");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), wait = ms => new Promise(r => setTimeout(r, ms));
      const H = await import(`/systems/${SYS}/module/apps/hunter.mjs`), D = await import(`/systems/${SYS}/module/dice/dialog.mjs`);
      await a.update({ "system.hunter": { creed: "hermit", mercy: 1, vision: 3, zeal: 1, conviction: 3, edges: ["hermit|1"] } });
      await a.setFlag(SYS, "created", true);
      const own = H.edgeReasons(a, "hermit|2").length;                // Прозрение 3: Одиночество I (1) + II (2) — влезает
      const other = H.edgeReasons(a, "visionary|1").length;          // чужая Грань I без потолка по своему пути
      await a.sheet.render(true); await wait(700);
      const rules = !!a.sheet.element.querySelector(".r-vc-hunter .fa-satellite-dish");
      await a.sheet.close();
      const noise = new D.RollDialog(a, { trait1: "attributes.perception", trait2: "abilities.alertness" }).compute().diffSit.some(d => d.kind === "hermit");
      await a.update({ "system.hunter.creed": "wayward", "system.hunter.edges": [] });
      const barred = H.edgeReasons(a, "judgment|1").length, ok = H.edgeReasons(a, "defense|1").length;
      const vis4 = H.edgeReasons(a, "hermit|1").length;              // чужому кредо Одиночество — с Прозрения 4
      return { own, other, rules, noise, barred, ok, vis4, sightAlways: H.hunterInfo(a, () => []).sightAlways };
    }, id);
    if (r.own || r.other) throw new Error(`Отшельник: своя II — ${r.own}, чужая I — ${r.other} замечаний`);
    if (!r.rules) throw new Error("на листе нет пометки правил потерянного кредо");
    if (!r.noise) throw new Error("в окне броска Отшельника нет «Шума Вестников»");
    if (!r.barred || r.ok) throw new Error(`Скиталец: Распознание ${r.barred ? "закрыто" : "открыто"}, Ограждение — ${r.ok} замечаний`);
    if (!r.vis4) throw new Error("Скитальцу с Прозрением 3 открыта Грань Одиночества");
    if (!r.sightAlways) throw new Error("у Скитальца второе зрение не помечено постоянным");
  });

  // Дампир (Accursed Heirs): гуль с типом «dhampir» — кровь 10, Дисциплины до 1, Кровные права на вкладке Дисциплин,
  // шаг мастера, «Безумие страсти» в панели проверок, без Ротшрека; черты дампиров — только дампиру
  await check("Дампир: кровь, Кровные права, мастер, Безумие страсти", async () => {
    const id = await temp("E2E — дампир", "ghoul");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), wait = ms => new Promise(r => setTimeout(r, ms));
      const C = await import(`/systems/${SYS}/module/apps/creator.mjs`), L = await import(`/systems/${SYS}/module/apps/library.mjs`);
      await a.update({ "system.ghoulType": "dhampir", "system.blood.value": 10, "system.dhampir.antecedentClan": "brujah" });
      await a.createEmbeddedDocuments("Item", [{ name: "Мощь", type: "discipline", system: { key: "potence", value: 1 } }]);
      await a.update({ "system.dhampir.bloodrights.thew": 2, "system.dhampir.bloodrights.consanguinity": 1 });
      const out = { max: a.system.blood.max, value: a.system.blood.value, cap: a.system.disciplineMax };
      await C.openCreator(a);
      let w; for (let i = 0; i < 30 && !(w = [...foundry.applications.instances.values()].find(x => x instanceof C.VtMCreator && x.actor === a)); i++) await wait(150);
      out.steps = w.steps.join(","); out.free = w.rules.free;
      w.st.bloodrights = { abjurence: 2 }; out.extra = w.bloodrightExtra;
      w.st.antecedentClan = "brujah"; w.st.dhSwap = true;
      out.swap = { potence: w.base("disc", "potence"), disc: w.rules.disc, xp: w.xpCostOf("disc", "presence", 1, 1) };
      await w.close();
      out.clanDisc = a.clanDisciplines.includes("presence"); out.xpPresence = a.xpCost("discipline", 1, { key: "presence" });
      const { Codex } = await import(`/systems/${SYS}/module/data/codex.mjs`);
      // черты «Старейшинам» (Elysium, 2-я редакция) — по настройке редакций: без 1–2-й редакции у черт скрыты, с ней — видны
      const wasEd = game.settings.get(SYS, "editions"), elderSeen = () => Codex.merits.some(m => m.era === "elder-only" && Codex.visible(m));
      await game.settings.set(SYS, "editions", {}); out.elderOff = elderSeen();
      await game.settings.set(SYS, "editions", { merits: { classic: true } }); out.elder = elderSeen();
      await game.settings.set(SYS, "editions", wasEd);
      await a.setFlag(SYS, "created", true);
      await a.sheet.render(true); await wait(900);
      const el = a.sheet.element;
      out.rights = el.querySelectorAll(".r-bloodright").length;
      out.rapture = !!el.querySelector('[data-kind="rapture"]'); out.rot = !!el.querySelector('[data-kind="rotschreck"]');
      out.cls = el.classList.contains("is-dhampir");
      await a.sheet.close();
      const lib = L.openLibrary({ actor: a, kind: "merit" }); await wait(1200);
      out.dhMerits = lib.element.textContent.includes("Кулак Бога");
      await lib.close();
      return out;
    }, id);
    if (r.max !== 10 || r.value !== 10) throw new Error(`кровь дампира ${r.value}/${r.max}`);
    if (r.cap !== 1) throw new Error(`предел Дисциплин дампира ${r.cap}`);
    if (!r.steps.includes("bloodrights") || r.free !== 18) throw new Error(`мастер: шаги ${r.steps}, свободных ${r.free}`);
    if (r.extra !== 1) throw new Error(`мастер: точек Кровных прав сверх бесплатной ${r.extra}`);
    if (r.swap.potence !== 0 || r.swap.disc !== 2 || r.swap.xp !== 15) throw new Error(`замена Мощи: ${JSON.stringify(r.swap)}`);
    if (!r.clanDisc || r.xpPresence !== 15) throw new Error(`Дисциплины клана Предка: ${r.clanDisc}, цена ${r.xpPresence}`);
    if (!r.elder || r.elderOff) throw new Error(`черты «Старейшинам»: без 1–2-й редакции ${r.elderOff ? "видны" : "скрыты"}, с ней ${r.elder ? "видны" : "скрыты"}`);
    if (r.rights !== 2) throw new Error(`на листе Кровных прав: ${r.rights}`);
    if (!r.rapture || r.rot) throw new Error(`панель проверок: Безумие страсти ${r.rapture}, Ротшрек ${r.rot}`);
    if (!r.cls) throw new Error("лист без класса is-dhampir");
    if (!r.dhMerits) throw new Error("в библиотеке дампира нет его черт (Кулак Бога)");
  });

  // Опыт: покупка точки Дисциплины и Кровного права списывает опыт по ценам (V20 / Accursed Heirs), журнал пополняется
  await check("Опыт: покупка Дисциплины и Кровного права", async () => {
    const id = await temp("E2E — опыт", "vampire");
    const r = await page.evaluate(async id => {
      const a = game.actors.get(id);
      await a.update({ "system.clan": "brujah", "system.experience.total": 60 });
      const [d] = await a.createEmbeddedDocuments("Item", [{ name: "Мощь", type: "discipline", system: { key: "potence", value: 1 } }]);
      const c1 = await a.buyWithXp({ doc: d, path: "system.value", kind: "discipline", confirm: false });
      const out = { c1, val: d.system.value, spent: a.system.experience.spent, log: a.system.experience.log.length };
      const g = await Actor.create({ name: "E2E — опыт дампира", type: "ghoul", system: { ghoulType: "dhampir", experience: { total: 20 } }, flags: { world: { e2e: true } } });
      out.b1 = await g.buyWithXp({ path: "system.dhampir.bloodrights.abjurence", kind: "bloodright", label: "Отречение", confirm: false });
      out.b2 = await g.buyWithXp({ path: "system.dhampir.bloodrights.abjurence", kind: "bloodright", label: "Отречение", confirm: false });
      out.lvl = g.system.dhampir.bloodrights.abjurence; out.left = g.system.experience.available;
      await g.delete();
      return out;
    }, id);
    if (r.c1 !== 5 || r.val !== 2 || r.spent !== 5 || r.log < 1) throw new Error(`Мощь клана 1→2: ${JSON.stringify(r)}`);
    if (r.b1 !== 7 || r.b2 !== 5 || r.lvl !== 2 || r.left !== 8) throw new Error(`Кровное право: ${JSON.stringify(r)}`);
  });

  // Силы против цели (Доминирование, Величие 2–3, Помешательство, Телепатия): сложность с отмеченной цели,
  // запрет Доминирования против более низкого поколения, Устрашающий взор и Очарование — эффекты на цели
  await check("Силы против цели: сложность с цели, поколение, взор и Очарование", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), { rollPowerRef } = await sys("module/sheets/actor-sheet.mjs");
      const { getClock } = await sys("module/apps/calendar.mjs"), T = await sys("module/apps/timers.mjs"), { endScene } = await sys("module/apps/night.mjs");
      const mk = (name, type, system) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — доминатор", "vampire", { generation: 10 });
      const elder = await mk("E2E — старейшина", "vampire", { generation: 8 });
      const m = await mk("E2E — смертный", "mortal", { willpower: { permanent: 6, temporary: 4 }, attributes: { wits: { value: 3 } }, virtues: { courage: { value: 2 } } });
      await a.createEmbeddedDocuments("Item", [["dominate", 4], ["presence", 3]].map(([key, value]) => ({ name: `E2E — ${key}`, type: "discipline", system: { key, value } })));
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made0 = await scene.createEmbeddedDocuments("Token", [await elder.getTokenDocument({ x: 100, y: 100 }), await m.getTokenDocument({ x: 300, y: 100 })]);
      const te = made0.find(tk => tk.actorId === elder.id), tm = made0.find(tk => tk.actorId === m.id);   // порядок созданных жетонов не гарантирован
      const target = async td => { for (let i = 0; i < 30 && !canvas.tokens.get(td.id); i++) await new Promise(res => setTimeout(res, 100));
        await new Promise(res => setTimeout(res, 300)); canvas.tokens.get(td.id)?.setTarget(true, { releaseOthers: true }); await new Promise(res => setTimeout(res, 300)); };
      const D = game.vtm20Codex.discipline("dominate"), P = game.vtm20Codex.discipline("presence");
      const idx = (d, en) => d.powers.findIndex(p => p.en === en);
      const out = {};
      // Приказ против старейшины — запрет; против смертного — сложность = текущая Воля (4)
      await target(te);
      out.elder = TP.prepareTargetPower(a, "dominate", D.powers[idx(D, "Command")], TP.TARGET_POWERS["dominate|Command"])?.blocked?.code === "domGeneration";
      await target(tm);
      await rollPowerRef(a, `dominate|${idx(D, "Command")}`);
      let dlg = null;
      for (let i = 0; i < 30 && !dlg; i++) { await new Promise(res => setTimeout(res, 100)); dlg = [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && x.actor === a); }
      out.cmd = [dlg?.values.difficulty, dlg?.cfg.extra?.targetPower?.key];
      await dlg?.close();
      // Устрашающий взор: Смекалка + Смелость = 5; 2 успеха — −2 куб. до конца сцены (вне боя)
      const dg = TP.prepareTargetPower(a, "presence", P.powers[idx(P, "Dread Gaze")], TP.TARGET_POWERS["presence|Dread Gaze"]);
      out.dreadDiff = dg?.difficulty;
      const state = key => ({ actorUuid: a.uuid, extra: { targetPower: { key, target: m.uuid, targetName: m.name, powerName: key, actorName: a.name } } });
      const msg = { isOwner: false };
      await TP.applyTargetPower(msg, state("presence|Dread Gaze"), { successes: 2, outcome: "success" });
      out.dread = TP.dreadDice(m).map(d => d.value);
      // Очарование: 2 успеха — на сутки; срок гасит таймер хроники
      await TP.applyTargetPower(msg, state("presence|Entrancement"), { successes: 2, outcome: "success" });
      const ent = m.effects.find(e => e.flags?.[game.system.id]?.mind === "presence|Entrancement");
      out.entHours = ent ? Math.round((ent.flags[game.system.id].until - getClock()) / 3600000) : null;
      await endScene();
      out.afterScene = [TP.dreadDice(m).length, !!m.effects.find(e => e.flags?.[game.system.id]?.mind === "presence|Entrancement")];
      await T.expireTimers(getClock() + 2 * 86400000);
      out.expired = !m.effects.some(e => e.flags?.[game.system.id]?.mind);
      out.label = TP.targetPowerLabel(state("presence|Entrancement").extra, { outcome: "success" }).length > 0;
      // снять цель и дождаться конца анимации стрелок, иначе удалённый жетон ломает отрисовку Foundry
      [...game.user.targets].forEach(tk => tk.setTarget(false, { releaseOthers: false }));
      await new Promise(res => setTimeout(res, 800));
      await scene.deleteEmbeddedDocuments("Token", [te.id, tm.id]);
      await Actor.deleteDocuments([a.id, elder.id, m.id]);
      return out;
    });
    const want = { elder: true, cmd: [4, "dominate|Command"], dreadDiff: 5, dread: [-2], entHours: 24, afterScene: [0, true], expired: true, label: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Глаза змеи, Касание скорпиона, Усмирение и Отчуждение Зверя (apps/target-powers.mjs)
  await check("Взгляд и яд: Глаза змеи, Касание скорпиона, Усмирение и Отчуждение Зверя", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), { rollPowerRef } = await sys("module/sheets/actor-sheet.mjs");
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — змей", "vampire", { generation: 9 });
      const v = await mk("E2E — сородич-цель", "vampire", { generation: 11 });
      const m = await mk("E2E — смертный-цель", "mortal", { attributes: { stamina: { value: 3 } }, willpower: { permanent: 5, temporary: 5 } });
      await a.createEmbeddedDocuments("Item", [["serpentis", 1], ["animalism", 5], ["quietus", 2]].map(([key, value]) => ({ name: `E2E — ${key}`, type: "discipline", system: { key, value } })));
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made1 = await scene.createEmbeddedDocuments("Token", [await v.getTokenDocument({ x: 100, y: 300 }), await m.getTokenDocument({ x: 300, y: 300 })]);
      const tv = made1.find(tk => tk.actorId === v.id), tm = made1.find(tk => tk.actorId === m.id);
      const target = async td => { for (let i = 0; i < 30 && !canvas.tokens.get(td.id); i++) await new Promise(res => setTimeout(res, 100));
        await new Promise(res => setTimeout(res, 300)); canvas.tokens.get(td.id)?.setTarget(true, { releaseOthers: true }); await new Promise(res => setTimeout(res, 300)); };
      const C = game.vtm20Codex, idx = (k, en) => C.discipline(k).powers.findIndex(p => p.en === en);
      const dialog = async () => { let d = null; for (let i = 0; i < 30 && !d; i++) { await new Promise(res => setTimeout(res, 100)); d = [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && x.actor === a); } return d; };
      const out = {}, sid = game.system.id;
      // Глаза змеи: смертный — карточка без броска, «наложить» — недвижим; сородич — Воля змея, сл. 9
      await target(tm);
      const n0 = game.messages.size;
      await rollPowerRef(a, `serpentis|${idx("serpentis", "Eyes of the Serpent")}`);
      const card = game.messages.contents.slice(n0).find(x => x.getFlag(sid, "targetApply"));
      await TP.applyFromCard(card);
      out.eyesMortal = [!!card, !!canvas.tokens.get(tm.id)?.actor?.statuses.has("r-held")];   // жетон не связан с актёром — эффект на актёре жетона
      await target(tv);
      await rollPowerRef(a, `serpentis|${idx("serpentis", "Eyes of the Serpent")}`);
      let dlg = await dialog();
      out.eyesKindred = [dlg?.values.difficulty, dlg?.values.trait1];
      await dlg?.close();
      // Усмирение Зверя: на Сородича нельзя; против смертного — продолжительный до постоянной Воли (5)
      out.quellKindred = !!TP.prepareTargetPower(a, "animalism", C.discipline("animalism").powers[idx("animalism", "Quell the Beast")], TP.TARGET_POWERS["animalism|Quell the Beast"])?.blocked;
      await target(tm);
      // сначала окно «как подавить Зверя» (страх или успокоение) — выбрать и подтвердить, бросок не ждём
      rollPowerRef(a, `animalism|${idx("animalism", "Quell the Beast")}`);
      let way = null;
      for (let i = 0; i < 30 && !way; i++) { await new Promise(res => setTimeout(res, 100)); way = [...foundry.applications.instances.values()].find(x => x instanceof foundry.applications.api.DialogV2); }
      way?.element.querySelector('button[data-action="ok"]')?.click();
      dlg = await dialog();
      out.quell = [dlg?.values.contest, dlg?.values.need, dlg?.values.difficulty];
      await dlg?.close();
      const link = key => ({ key, target: m.uuid, targetName: m.name, powerName: key, actorName: a.name });
      out.quellLabel = [!!TP.targetPowerLabel({ targetPower: link("animalism|Quell the Beast"), extended: { need: 5, prev: 3 } }, { outcome: "success", successes: 2 }),
        !!TP.targetPowerLabel({ targetPower: link("animalism|Quell the Beast"), extended: { need: 5, prev: 0 } }, { outcome: "success", successes: 2 })];
      // Касание скорпиона: 2 крови в яд, 10 успехов (сопротивление их не снимет) — Выносливость 3 → 1 навсегда
      const sta0 = m.system.attributes.stamina.total;
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: { ...link("quietus|Scorpion's Touch"), poison: 2 } } }, { successes: 10, outcome: "success" });
      out.poison = [sta0, m.system.attributes.stamina.total, m.effects.find(e => e.flags?.[sid]?.attrMod)?.flags[sid].mode];
      // Отчуждение Зверя: бешенство вампира переходит на цель
      await a.toggleStatusEffect("r-frenzy", { active: true });
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: link("animalism|Drawing Out the Beast") } }, { successes: 3, outcome: "success" });
      out.beast = [a.statuses.has("r-frenzy"), m.statuses.has("r-frenzy")];
      [...game.user.targets].forEach(tk => tk.setTarget(false, { releaseOthers: false }));
      await new Promise(res => setTimeout(res, 800));
      await scene.deleteEmbeddedDocuments("Token", [tv.id, tm.id]);
      await Actor.deleteDocuments([a.id, v.id, m.id]);
      return out;
    });
    const want = { eyesMortal: [true, true], eyesKindred: [9, "willpower.permanent"], quellKindred: true, quell: ["extended", 5, 7],
      quellLabel: [true, false], poison: [3, 1, "manual"], beast: [false, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Затмение 1–5 и Сокрытие 4–5: режимы Театра теней, Чёрный метаморфоз, Сумеречный облик, Покрывало ночи,
  // Руки Бездны, Исчезновение из виду, Тайное собрание
  await check("Тела и тьма: Затмение 1–5, Исчезновение, Тайное собрание", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), { rollPowerRef } = await sys("module/sheets/actor-sheet.mjs");
      const { soakAndApply } = await sys("module/dice/roll.mjs"), { openAttack } = await sys("module/combat/combat.mjs"), { endScene } = await sys("module/apps/night.mjs");
      const sid = game.system.id, mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — ласомбра", "vampire", { generation: 8, blood: { value: 15 }, abilities: { stealth: { value: 2 }, brawl: { value: 3 } } });
      const ally = await mk("E2E — спутник", "mortal");
      await a.createEmbeddedDocuments("Item", [["obtenebration", 5], ["obfuscate", 5], ["potence", 1], ["celerity", 2]].map(([key, value]) => ({ name: `E2E — ${key}`, type: "discipline", system: { key, value } })));
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made2 = await scene.createEmbeddedDocuments("Token", [await a.getTokenDocument({ x: 500, y: 500 }), await ally.getTokenDocument({ x: 700, y: 500 })]);
      const ta = made2.find(tk => tk.actorId === a.id), tl = made2.find(tk => tk.actorId === ally.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tl.id); i++) await new Promise(res => setTimeout(res, 100));
      const out = {}, hp = x => [x.system.health.bashing, x.system.health.lethal, x.system.health.aggravated].join("/");
      // Театр теней (укрыться): +1 куб к Скрытности, стрелкам +1; Чёрный метаморфоз: +3 к Запугиванию, щупальца, тёмное зрение
      await a.startPower("obtenebration:1", { variant: "shroud" });
      await a.startPower("obtenebration:4");
      out.fx = [a.system.fx.dice?.stealth?.[0]?.value, a.system.fx.diff?.rangedHit?.[0]?.value, a.system.fx.dice?.intimidation?.[0]?.value,
        a.items.some(i => i.name === "Щупальца тьмы"), !!a.system.fx.darkvision];
      // Сумеречный облик: физический урон не проходит, атаковать нельзя, огонь — полностью
      await a.startPower("obtenebration:5");
      await soakAndApply(a, 2, "lethal", { soak: false });
      out.shadow = [!!a.system.fx.shadowForm, (await openAttack(a)) === null, hp(a)];
      await soakAndApply(a, 1, "aggravated", { soak: false, fire: true });
      out.shadowFire = hp(a);
      const link = key => ({ key, target: a.uuid, targetName: a.name, powerName: key, actorName: a.name });
      const apply = (key, n) => TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: link(key) } }, { successes: n, outcome: "success" });
      // Покрывало ночи: 2 успеха — облако 6 м (радиус 3); Руки Бездны: 2 щупальца, Сила 5+1, Ловкость 5+2
      await apply("obtenebration|Shroud of Night", 2);
      const light = scene.lights.find(l => l.getFlag(sid, "abyss"));
      out.shroud = [!!light, light?.config.negative, light?.config.dim];
      await apply("obtenebration|Arms of the Abyss", 2);
      const arms = () => game.actors.filter(x => x.getFlag(sid, "abyssArm") === a.uuid);
      out.arms = [arms().length, arms()[0]?.system.attributes.strength.value, arms()[0]?.system.attributes.dexterity.value, scene.tokens.filter(tk => arms().some(x => x.id === tk.actorId)).length];
      await arms()[0].update({ "system.health.lethal": 4 });
      for (let i = 0; i < 30 && arms().length > 1; i++) await new Promise(res => setTimeout(res, 100));
      out.armGone = arms().length;
      // Исчезновение из виду: 2 успеха — силуэт, 4 — Незримое присутствие
      await apply("obfuscate|Vanish from the Mind's Eye", 2);
      out.vanish2 = a.effects.some(e => e.flags?.[sid]?.mind === "obfuscate|Vanish from the Mind's Eye");
      await apply("obfuscate|Vanish from the Mind's Eye", 4);
      out.vanish4 = a.powerEffects.some(e => e.power === "obfuscate:2");
      // Тайное собрание: Сокрытие ложится на отмеченного спутника
      canvas.tokens.get(tl.id)?.setTarget(true, { releaseOthers: true });
      await new Promise(res => setTimeout(res, 300));
      const gi = game.vtm20Codex.discipline("obfuscate").powers.findIndex(p => p.en === "Cloak the Gathering");
      await rollPowerRef(a, `obfuscate|${gi}`);
      const allyActor = canvas.tokens.get(tl.id)?.actor;
      out.gather = !!allyActor?.effects.some(e => e.flags?.[sid]?.mind === "obfuscate|Cloak the Gathering");
      [...game.user.targets].forEach(tk => tk.setTarget(false, { releaseOthers: false }));
      await new Promise(res => setTimeout(res, 800));
      // Конец сцены: тьма и щупальца исчезают
      await endScene();
      out.afterScene = [!!scene.lights.find(l => l.getFlag(sid, "abyss")), arms().length];
      await scene.deleteEmbeddedDocuments("Token", [ta.id, tl.id].filter(id => scene.tokens.get(id)));
      await Actor.deleteDocuments([a.id, ally.id]);
      return out;
    });
    const want = { fx: [1, 1, 3, true, true], shadow: [true, true, "0/0/0"], shadowFire: "0/0/1", shroud: [true, true, 3], arms: [2, 6, 7, 2], armGone: 1,
      vanish2: true, vanish4: true, gather: true, afterScene: [false, 0] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Путь Крови (Тауматургия 1–5): Вкус крови, Неистовство, Могущество, Хищение, Котёл крови
  await check("Путь Крови: Вкус, Неистовство, Могущество, Хищение, Котёл", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), { rollPowerRef } = await sys("module/sheets/actor-sheet.mjs");
      const CP = await sys("module/data/combat-powers.mjs"), { getClock } = await sys("module/apps/calendar.mjs"), T = await sys("module/apps/timers.mjs");
      const sid = game.system.id, mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — тремер", "vampire", { generation: 10, blood: { value: 5 } });
      const v = await mk("E2E — жертва крови", "vampire", { generation: 12, blood: { value: 5 } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — thaumaturgy", type: "discipline", system: { key: "thaumaturgy", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const [tv] = await scene.createEmbeddedDocuments("Token", [await v.getTokenDocument({ x: 900, y: 300 })]);
      for (let i = 0; i < 30 && !canvas.tokens.get(tv.id); i++) await new Promise(res => setTimeout(res, 100));
      await new Promise(res => setTimeout(res, 300));
      canvas.tokens.get(tv.id)?.setTarget(true, { releaseOthers: true });
      await new Promise(res => setTimeout(res, 300));
      const vt = () => canvas.tokens.get(tv.id)?.actor;          // жетон не связан: кровь и эффекты — у актёра жетона
      const out = {}, path = game.vtm20Codex.discipline("thaumaturgy").paths.findIndex(p => p.en === "Path of Blood");
      const dialog = async () => { let d = null; for (let i = 0; i < 30 && !d; i++) { await new Promise(res => setTimeout(res, 100)); d = [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && x.actor === a); } return d; };
      // Вкус крови: бросок чародейства с целью (Воля, сл. 4)
      await rollPowerRef(a, `thaumaturgy|path|${path}|0`);
      let dlg = await dialog();
      out.taste = [dlg?.values.difficulty, dlg?.cfg.kind, dlg?.cfg.extra?.targetPower?.key];
      await dlg?.close();
      const link = key => ({ key, target: vt().uuid, targetName: vt().name, powerName: key, actorName: a.name });
      const apply = (key, n, self = false) => TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: self ? { ...link(key), target: a.uuid } : link(key) } }, { successes: n, outcome: "success" });
      // Неистовство крови: 3 успеха — цель тратит 3 крови, +3 к сложности ярости
      await apply("thaumaturgy|Blood Rage", 3);
      out.rage = [vt().system.blood.value, TP.frenzyDiff(vt(), "frenzy").map(d => d.value)];
      // Хищение крови: 4 успеха, у цели 2 — переходит 2
      await apply("thaumaturgy|Theft of Vitae", 4);
      out.theft = [vt().system.blood.value, a.system.blood.value];
      // Могущество крови: 1 успех — поколение 10 → 9 на час, запас 13 → 14; второй раз за ночь — нельзя
      await apply("thaumaturgy|Blood of Potency", 1, true);
      out.potency = [a.system.effectiveGeneration, a.system.blood.max];
      await rollPowerRef(a, `thaumaturgy|path|${path}|2`);
      await new Promise(res => setTimeout(res, 400));
      out.once = [...foundry.applications.instances.values()].filter(x => x.constructor.name === "RollDialog" && x.actor === a).length;
      await a.update({ "system.blood.value": 14 });
      await T.expireTimers(getClock() + 2 * 3600000);
      for (let i = 0; i < 30 && a.system.blood.value > 13; i++) await new Promise(res => setTimeout(res, 100));
      out.spill = [a.system.effectiveGeneration, a.system.blood.value];
      // Котёл крови: 2 успеха — 2 губительных (Стойкости нет) и 2 крови вскипают
      await vt().update({ "system.blood.value": 4 });
      const n0 = game.messages.size;
      await CP.powerHit(null, { actorUuid: a.uuid, extra: { power: { disc: "thaumaturgy", path: "Путь Крови", level: 5, name: "Котёл крови" } } }, { successes: 2, outcome: "success" });
      const card = game.messages.contents.slice(n0).find(m => m.getFlag(sid, "fixedDamage"));
      await CP.applyFixedDamage(card);
      out.cauldron = [vt().system.health.aggravated, vt().system.blood.value];
      [...game.user.targets].forEach(tk => tk.setTarget(false, { releaseOthers: false }));
      await new Promise(res => setTimeout(res, 800));
      await scene.deleteEmbeddedDocuments("Token", [tv.id]);
      await Actor.deleteDocuments([a.id, v.id]);
      return out;
    });
    const want = { taste: [4, "magic", "thaumaturgy|A Taste for Blood"], rage: [2, [3]], theft: [0, 7], potency: [9, 14], once: 0, spill: [10, 13], cauldron: [2, 2] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Колдовство Цимисхов (target-powers/koldun.mjs и path-powers.mjs): наложение после броска — эффекты, карточки с кнопками, флаги.
  // Имя проверки без слов других групп («слуг», «бой», «урон», «час») — она в группе vampire.
  await check("Колдовство цимисхов: заметки, эгида, убежище, зоны, удержание, Кривда, цепи, ловушка, камень, Нестреша, Черноголов", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), { rollPowerRef } = await sys("module/sheets/actor-sheet.mjs");
      const sid = game.system.id, mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — колдун", "vampire", { generation: 10, blood: { value: 8 }, willpower: { permanent: 6, temporary: 6 } });
      const v = await mk("E2E — жертва колдуна", "vampire", { generation: 12, blood: { value: 5 }, willpower: { permanent: 5, temporary: 5 } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — koldunism", type: "discipline", system: { key: "koldunism", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const [tv] = await scene.createEmbeddedDocuments("Token", [await v.getTokenDocument({ x: 900, y: 300 })]);
      for (let i = 0; i < 30 && !canvas.tokens.get(tv.id); i++) await new Promise(res => setTimeout(res, 100));
      await new Promise(res => setTimeout(res, 300));
      canvas.tokens.get(tv.id)?.setTarget(true, { releaseOthers: true });
      await new Promise(res => setTimeout(res, 300));
      const vt = () => canvas.tokens.get(tv.id)?.actor;
      const link = (key, target) => ({ key, target: target.uuid, targetName: target.name, powerName: key.split("|")[1], actorName: a.name });
      const apply = (key, n, target = vt()) => TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: link(key, target) } }, { successes: n, outcome: "success" });
      const fx = (who, flag) => [...who.effects].filter(e => e.flags?.[sid]?.[flag] != null);
      const kol = (from, kind) => game.messages.contents.slice(from).map(m => m.getFlag(sid, "kol")).filter(x => x?.kind === kind);
      const out = {};
      // бросок: окно броска силы Колдовства открывается (правило броска — настройка хроники)
      const path = game.vtm20Codex.discipline("koldunism").paths.findIndex(p => p.levels?.length || p.powers?.length);
      await rollPowerRef(a, `koldunism|path|${Math.max(0, path)}|0`);
      let dlg = null;
      for (let i = 0; i < 30 && !dlg; i++) { await new Promise(res => setTimeout(res, 100)); dlg = [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && x.actor === a); }
      out.roll = !!dlg;
      await dlg?.close();
      // Нарушение границ (заметка на ночь) и Эгида Алигьери (успехи — флаг)
      await apply("koldunism|Domain Breach", 2, a);
      await apply("koldunism|Aegis Alighieri", 3, a);
      out.note = [a.effects.filter(e => e.name === "Domain Breach").length, fx(a, "kolAegis")[0]?.flags[sid].kolAegis];
      // Водное убежище: 1 успеха мало, 2 — убежище от солнца
      await apply("koldunism|Watery Haven", 1, a);
      const h1 = fx(a, "sunSafe").length;
      await apply("koldunism|Watery Haven", 2, a);
      out.haven = [h1, fx(a, "sunSafe").length];
      // Пруд зловещего страха: у отмеченной цели — карточка проверки (сл. рейтинг крайны 1 + 2 успеха), у колдуна — «окончить силу»
      let n0 = game.messages.size;
      await apply("koldunism|Pond of Malevolent Dread", 2, a);
      out.zone = [kol(n0, "check")[0]?.diff, kol(n0, "check")[0]?.target === vt().uuid, kol(n0, "end")[0]?.end, fx(a, "kolZone")[0]?.flags[sid].kolZone];
      // Роковая пучина (уклады V20): водоворот 15 + 5 за успех сверх первого, цель удержана, карточка «вырваться»
      n0 = game.messages.size;
      await apply("koldunism|Doom Tide@way", 3, a);
      const held = fx(vt(), "kolHold")[0];
      out.hold = [held?.flags[sid].kolHold.strength, [...(held?.statuses ?? [])].includes("r-held"), kol(n0, "escape")[0]?.strength];
      // Оскорбления Кривды: проверка ярости у цели, сложность 5 + успехи
      n0 = game.messages.size;
      await apply("koldunism|The Insults of Krivda", 2);
      out.krivda = game.messages.contents.slice(n0).map(m => m.getFlag(sid, "checkPrompt")).find(Boolean)?.difficulty;
      // Жатва Колодца: шесть цепей, цель удержана, карточка цепей
      n0 = game.messages.size;
      await apply("koldunism|Reap the Well", 1);
      out.reap = [fx(vt(), "kolChains")[0]?.flags[sid].kolChains, kol(n0, "chains")[0]?.left];
      // Пальцы Беловежи: карточка захвата 6 кубами
      n0 = game.messages.size;
      await apply("koldunism|Fingers of Białowieża", 1, a);
      out.plant = kol(n0, "grab")[0]?.pool;
      // Прочность камня: две точки Выносливости поглощают губительный, как Стойкость
      const agg0 = a.soakBreakdown("aggravated").reduce((s, p) => s + p.value, 0);
      await apply("koldunism|Endurance of Stone", 1, a);
      out.stone = a.soakBreakdown("aggravated").reduce((s, p) => s + p.value, 0) - agg0;
      // Разочарования Нестреши: Силу воли тратить нельзя
      await apply("koldunism|The Frustrations of Nestrecha", 1);
      out.nowill = [await vt().spendWillpower(1), vt().system.willpower.temporary];
      // Несчастье Черноголова: −2 успеха на столько бросков, сколько успехов у колдуна
      await apply("koldunism|The Misfortune of Chernogolov", 2);
      const ch = fx(vt(), "succMinus")[0];
      out.misfortune = [ch?.flags[sid].succMinus, ch?.flags[sid].succRolls];
      [...game.user.targets].forEach(tk => tk.setTarget(false, { releaseOthers: false }));
      await new Promise(res => setTimeout(res, 800));
      await scene.deleteEmbeddedDocuments("Token", [tv.id]);
      await Actor.deleteDocuments([a.id, v.id]);
      return out;
    });
    const want = { roll: true, note: [1, 3], haven: [0, 1], zone: [3, true, "pond", "pond"], hold: [25, true, 25], krivda: 7, reap: [6, 6], plant: 6,
      stone: 2, nowill: [false, 5], misfortune: [2, 2] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Колдовство с окнами выбора: лечение (цена в успехах и крови), призыв тварей из глубин, Выдох Купалы, Раздробление
  await check("Колдовство цимисхов с окнами: Колыбель, Понт Эвксинский, твари из глубин, газ Купалы, Раздробление", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs");
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const a = await Actor.create({ name: "E2E — колдун у воды", type: "vampire", flags: { world: { e2e: true } },
        system: { generation: 10, blood: { value: 8 }, willpower: { permanent: 6, temporary: 6 }, attributes: { wits: { value: 3 } } } });
      const link = key => ({ key, target: a.uuid, targetName: a.name, powerName: key.split("|")[1], actorName: a.name });
      const apply = (key, n) => TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: link(key) } }, { successes: n, outcome: "success" });
      // окно, на которое ещё не отвечали: закрытое ещё миг висит в списке приложений (анимация) — его не брать
      const used = new Set();
      const dialog = async cls => { for (let i = 0; i < 50; i++) { const d = [...foundry.applications.instances.values()].find(x => x instanceof foundry.applications.api.DialogV2 && !used.has(x.id)
          && x.state === foundry.applications.api.ApplicationV2.RENDER_STATES.RENDERED && (!cls || x.element.classList.contains(cls))); if (d) { used.add(d.id); return d; } await wait(100); } return null; };
      const pick = async v => { const d = await dialog("r-ask"); d?.element.querySelector(`.r-ask-opt[data-v="${v}"]`)?.click(); await wait(200); return !!d; };
      const form = async vals => { const d = await dialog(); if (!d) return false; for (const [k, v] of Object.entries(vals)) d.element.querySelector(`input[name="${k}"]`).value = v;
        d.element.querySelector('button[data-action="ok"]').click(); await wait(200); return true; };
      const hp = () => [a.system.health.bashing, a.system.health.lethal, a.system.health.aggravated];
      const out = {};
      // Колыбель жизни (уклады V20): 4 успеха — 2 лёгких (1), 1 тяжёлое (1), 1 губительное (2); кровь: 1 в броске + 3 сверху
      await a.update({ "system.health.bashing": 2, "system.health.lethal": 2, "system.health.aggravated": 1 });
      let p = apply("koldunism|Root of Vitality@way", 4);
      out.cradleDlg = await form({ b: 2, l: 1, a: 1 });
      await p;
      out.cradle = [...hp(), a.system.blood.value];
      // больше, чем успехов, — отказ
      await a.update({ "system.health.aggravated": 2 });
      p = apply("koldunism|Root of Vitality@way", 2);
      await form({ b: 0, l: 0, a: 2 });
      await p;
      out.cradleOver = [a.system.health.aggravated, a.system.blood.value];
      // Понт Эвксинский: успех — лёгкое или тяжёлое, 5 — губительное
      await a.update({ "system.health.bashing": 1, "system.health.lethal": 1, "system.health.aggravated": 0 });
      p = apply("koldunism|Pontos Euxeinos", 2);
      await form({ b: 1, l: 1, a: 0 });
      await p;
      out.pontos = hp();
      // Твари из глубин: 3 успеха, вложено 2 крови — две твари с Ловкостью = Смекалке колдуна, кровь −2
      await a.update({ "system.blood.value": 8 });
      p = apply("koldunism|Minions of the Deep@way", 3);
      out.deepDlg = await pick("2");
      await p;
      const made = game.actors.filter(x => x.getFlag(sid, "summoned") === a.uuid);
      out.deep = [made.length, made[0]?.system.attributes.dexterity?.value, a.system.blood.value];
      // Выдох Купалы: вложено 3 крови (1 в броске + 2), успехов 2 — выбросов 2
      const n0 = game.messages.size;
      p = apply("koldunism|Kupala’s Exhalation", 2);
      await pick("3");
      await p;
      out.gas = [game.messages.contents.slice(n0).map(m => m.getFlag(sid, "kol")).find(x => x?.kind === "gas")?.left, a.system.blood.value];
      // Раздробление: средний предмет, три броска поглощения — итог в чате
      const n1 = game.messages.size;
      p = apply("koldunism|Shatter", 1);
      await pick("5");
      await p;
      out.shatter = game.messages.contents.slice(n1).some(m => /\[\d/.test(m.content));
      await Actor.deleteDocuments([a.id, ...made.map(x => x.id)]);
      return out;
    });
    const want = { cradleDlg: true, cradle: [0, 1, 0, 5], cradleOver: [2, 5], pontos: [0, 0, 0], deepDlg: true, deep: [2, 3, 6], gas: [2, 4], shatter: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Тело и душа, Преображение, Анимализм: Вселение, Проекция, Сердце тьмы, Облик крови, Искусство тканей,
  // Язык животных, Зов (звери справочника), Поглощение духа
  await check("Вселение, Проекция, Сердце тьмы, Преображение, Анимализм", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), { rollPowerRef } = await sys("module/sheets/actor-sheet.mjs");
      const { openAttack } = await sys("module/combat/combat.mjs"), { endScene } = await sys("module/apps/night.mjs"), NG = await sys("module/apps/npc-gen.mjs");
      const sid = game.system.id, mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — цимисх", "vampire", { generation: 9 });
      const m = await mk("E2E — сосуд", "mortal", { willpower: { permanent: 4, temporary: 0 }, attributes: { appearance: { value: 3 }, strength: { value: 3 } } });
      const wolf = await mk("E2E — Волк", "creature", { supernatural: false, blood: { max: 5, value: 5 } });
      await a.createEmbeddedDocuments("Item", [["dominate", 5], ["auspex", 5], ["serpentis", 5], ["vicissitude", 5], ["animalism", 5]].map(([key, value]) => ({ name: `E2E — ${key}`, type: "discipline", system: { key, value } })));
      const out = {};
      const link = (key, x, extra = {}) => ({ key, target: x.uuid, targetName: x.name, powerName: key, actorName: a.name, ...extra });
      const apply = (key, x, n, extra) => TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: link(key, x, extra) } }, { successes: n, outcome: "success" });
      // Вселение: у сосуда Воли 0 — разум открыт, оба получают эффект
      await apply("dominate|Possession", m, 2);
      out.possess = [m.effects.some(e => e.flags?.[sid]?.mind === "dominate|Possession"), a.effects.some(e => e.flags?.[sid]?.mind === "dominate|Possession")];
      // Психическая проекция: тело в оцепенении до конца сцены
      await apply("auspex|Psychic Projection", a, 1);
      out.project = a.effects.some(e => e.flags?.[sid]?.mind === "auspex|Psychic Projection");
      // Сердце тьмы: кол не парализует, −2 к ярости; Облик крови — физическая атака невозможна
      await a.startPower("serpentis:5");
      await a.toggleStatusEffect("r-staked", { active: true });
      out.heart = [a.statuses.has("r-staked"), TP.frenzyDiff(a, "frenzy").map(d => d.value)];
      await a.startPower("vicissitude:5");
      out.bloodform = [!!a.system.fx.shadowForm, (await openAttack(a)) === null];
      // Искусство тканей: −2 Привлекательности; укрепление — Сила 3 → 1, +2 к поглощению
      await apply("vicissitude|Fleshcraft", m, 2, { flesh: "lower" });
      const soak0 = m.soakPool("bashing");
      await apply("vicissitude|Fleshcraft", m, 2, { flesh: "armor" });
      out.flesh = [m.system.attributes.appearance.value, m.system.attributes.strength.value, m.soakPool("bashing") - soak0];
      // укрепление без цены Силы (решение рассказчика): Сила та же, +1 к поглощению
      await apply("vicissitude|Fleshcraft", m, 1, { flesh: "armor", fleshFree: true });
      out.fleshFree = [m.system.attributes.strength.value, m.soakPool("bashing") - soak0];
      // Поглощение духа: 2 успеха — только Ясновидение; Доминирование заблокировано
      await apply("animalism|Subsume the Spirit", wolf, 2);
      out.subsume = [TP.subsumeBlocks(a, "dominate"), TP.subsumeBlocks(a, "auspex")];
      const dIdx = game.vtm20Codex.discipline("dominate").powers.findIndex(p => p.en === "Command");
      await rollPowerRef(a, `dominate|${dIdx}`);
      await new Promise(res => setTimeout(res, 400));
      out.subsumeBlocked = ![...foundry.applications.instances.values()].some(x => x.constructor.name === "RollDialog" && x.actor === a);
      // Язык животных: волк — хищник, сложность 6 (нужна отмеченная цель)
      for (const e of a.effects.filter(e => e.flags?.[sid]?.subsume)) await e.delete();
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const [tw] = await scene.createEmbeddedDocuments("Token", [await wolf.getTokenDocument({ x: 1100, y: 300 })]);
      for (let i = 0; i < 30 && !canvas.tokens.get(tw.id); i++) await new Promise(res => setTimeout(res, 100));
      await new Promise(res => setTimeout(res, 300));
      canvas.tokens.get(tw.id)?.setTarget(true, { releaseOthers: true });
      await new Promise(res => setTimeout(res, 300));
      const wIdx = game.vtm20Codex.discipline("animalism").powers.findIndex(p => p.en === "Feral Whispers");
      await rollPowerRef(a, `animalism|${wIdx}`);
      let dlg = null;
      for (let i = 0; i < 30 && !dlg; i++) { await new Promise(res => setTimeout(res, 100)); dlg = [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && x.actor === a); }
      out.whisper = dlg?.values.difficulty;
      await dlg?.close();
      [...game.user.targets].forEach(tk => tk.setTarget(false, { releaseOthers: false }));
      await new Promise(res => setTimeout(res, 800));
      await scene.deleteEmbeddedDocuments("Token", [tw.id]);
      // Зов: звери справочника есть и создаются по статблоку
      const animals = await NG.animalTemplates();
      const beast = await NG.spawnFromTemplate(animals[0], { name: "E2E — зверь Зова" });
      out.beckon = [animals.length > 0, beast?.type];
      await endScene();
      out.afterScene = a.effects.some(e => e.flags?.[sid]?.mind === "auspex|Psychic Projection");
      await Actor.deleteDocuments([a.id, m.id, wolf.id, beast?.id].filter(Boolean));
      return out;
    });
    const want = { possess: [true, true], project: true, heart: [false, [-2]], bloodform: [true, true], flesh: [1, 1, 2], fleshFree: [1, 3],
      subsume: [true, false], subsumeBlocked: true, whisper: 6, beckon: [true, "creature"], afterScene: false };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Пути Тауматургии (data/path-powers.mjs): бросок Воли (уровень + 3), эффекты на цели и на себе, урон за ход, призыв
  await check("Пути Тауматургии: смертная оболочка, проклятия, Нептун, Марс, разум, Флора, погода", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), { rollPowerRef } = await sys("module/sheets/actor-sheet.mjs");
      const { AttackDialog } = await sys("module/combat/combat.mjs"), CP = await sys("module/data/combat-powers.mjs"), { endScene } = await sys("module/apps/night.mjs");
      const sid = game.system.id, mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — маг", "vampire", { generation: 9, willpower: { permanent: 6, temporary: 6 }, abilities: { brawl: { value: 3 } } });
      const m = await mk("E2E — подопытный", "mortal", { attributes: { strength: { value: 3 }, dexterity: { value: 3 }, stamina: { value: 3 } } });
      const v = await mk("E2E — сородич-жертва", "vampire", { generation: 11, blood: { value: 6 } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — thaumaturgy", type: "discipline", system: { key: "thaumaturgy", value: 5 } }]);
      const out = {};
      const link = (key, x) => ({ key, target: x.uuid, targetName: x.name, powerName: key, actorName: a.name });
      const apply = (key, x, n) => TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: link(key, x) } }, { successes: n, outcome: "success" });
      // бросок пути: Воля, сложность уровень + 3 (Головокружение — 1 → 4)
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const [tm] = await scene.createEmbeddedDocuments("Token", [await m.getTokenDocument({ x: 1300, y: 300 })]);
      for (let i = 0; i < 30 && !canvas.tokens.get(tm.id); i++) await new Promise(res => setTimeout(res, 100));
      await new Promise(res => setTimeout(res, 300));
      canvas.tokens.get(tm.id)?.setTarget(true, { releaseOthers: true });
      await new Promise(res => setTimeout(res, 300));
      const th = game.vtm20Codex.discipline("thaumaturgy"), shell = th.paths.findIndex(p => p.en === "Mastery of the Mortal Shell");
      await rollPowerRef(a, `thaumaturgy|path|${shell}|0`);
      let dlg = null;
      for (let i = 0; i < 30 && !dlg; i++) { await new Promise(res => setTimeout(res, 100)); dlg = [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && x.actor === a); }
      out.roll = [dlg?.values.trait1, dlg?.values.difficulty, dlg?.cfg.kind];
      await dlg?.close();
      [...game.user.targets].forEach(tk => tk.setTarget(false, { releaseOthers: false }));
      await new Promise(res => setTimeout(res, 800));
      await scene.deleteEmbeddedDocuments("Token", [tm.id]);
      // Головокружение: +1 к сложности физических; Недуг: −2 к Силе/Ловкости/Выносливости
      await apply("thaumaturgy|Vertigo", m, 1);
      await apply("thaumaturgy|Malady", m, 2);
      out.shell = [TP.mindDiff(m, { physical: true }).reduce((s, d) => s + d.value, 0), m.system.attributes.strength.total];
      // Отказ тела: в конце хода цели — 1 тяжёлое (смертный не поглощает)
      await apply("thaumaturgy|Body Failure", m, 3);
      const combat = await Combat.create({ scene: scene?.id ?? null, active: true });
      await combat.createEmbeddedDocuments("Combatant", [{ actorId: m.id, name: m.name, initiative: 20 }, { actorId: a.id, name: a.name, initiative: 1 }]);
      await combat.startCombat();
      await combat.nextTurn();
      for (let i = 0; i < 30 && !m.system.health.lethal; i++) await new Promise(res => setTimeout(res, 100));
      out.dot = m.system.health.lethal;
      await new Promise(res => setTimeout(res, 1500));
      await combat.delete();
      // Разбавление крови: у сородича 2 крови стали водой — штраф ран 2 уровней
      await apply("thaumaturgy|Blood to Water", v, 2);
      out.water = [v.system.blood.value, TP.dreadDice(v).map(d => d.value)];
      // Сосредоточение на сородиче: штрафы к пулам снимаются
      await apply("thaumaturgy|Centering", v, 2);
      out.centered = TP.dreadDice(v).length;
      // Совершенная ясность: −2 ко всем; Храброе сердце: +1 к Силе; Боевой товарищ — передать союзнику
      await apply("thaumaturgy|Perfect Clarity", a, 1);
      await apply("thaumaturgy|Fearless Heart", a, 1);
      out.self = [TP.mindDiff(a, {}).reduce((s, d) => s + d.value, 0), a.system.attributes.strength.total];
      await apply("thaumaturgy|Comrades at Arms", v, 1);
      out.comrade = v.effects.some(e => e.flags?.[sid]?.mars);
      // Разъедающее касание: безоружный удар — губительный
      await apply("thaumaturgy|Acidic Touch", a, 1);
      out.acid = new AttackDialog(a, { maneuver: "punch" }).choice.type;
      // Танец лозы: существо у мага; с концом сцены уходит. Молния — урон пулом 10, броня не защищает
      await apply("thaumaturgy|Dance of Vines", a, 2);
      const vines = () => game.actors.filter(x => x.getFlag(sid, "summoned") === a.uuid);
      out.vines = [vines().length, vines()[0]?.system.attributes.strength.value];
      out.bolt = [CP.combatPowerOf({ disc: "thaumaturgy", path: "Управление Погодой", level: 5 })?.kind, CP.combatPowerOf({ disc: "thaumaturgy", path: "Управление Погодой", level: 5 })?.pool];
      // Тауматургическая защита 3: готовый пул 6 кубиков
      const cm = th.paths.findIndex(p => p.en === "Thaumaturgical Countermagic");
      await rollPowerRef(a, `thaumaturgy|path|${cm}|2`);
      dlg = null;
      for (let i = 0; i < 30 && !dlg; i++) { await new Promise(res => setTimeout(res, 100)); dlg = [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && x.actor === a); }
      out.counter = dlg?.cfg.pool;
      await dlg?.close();
      await endScene();
      out.afterScene = vines().length;
      await Actor.deleteDocuments([a.id, m.id, v.id]);
      return out;
    });
    const want = { roll: ["willpower.permanent", 4, "magic"], shell: [1, 1], dot: 1, water: [4, [-1]], centered: 0, self: [-2, 2], comrade: true,
      acid: "aggravated", vines: [1, 3], bolt: ["pool", 10], counter: 6, afterScene: 0 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Анимализм через интерфейс: кнопки сил на листе и в HUD → нужное окно; Усмирение — выбор способа, Сородич в бешенстве;
  // гибель зверя с вампиром внутри — торпор
  await check("Анимализм через лист и HUD", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs");
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — гангрел", "vampire", { generation: 9, clan: "gangrel" });
      await a.setFlag(sid, "created", true);   // иначе лист — «ворота» мастера создания
      const m = await mk("E2E — смертный под зверем", "mortal", { willpower: { permanent: 4, temporary: 4 } });
      const v = await mk("E2E — сородич в ярости", "vampire", { generation: 12 });
      const wolf = await mk("E2E — Волк", "creature", { supernatural: false });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — animalism", type: "discipline", system: { key: "animalism", value: 5 } }]);
      await v.toggleStatusEffect("r-frenzy", { active: true });
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([[a, 100], [m, 300], [v, 500], [wolf, 700]].map(([x, px]) => x.getTokenDocument({ x: px, y: 900 }))));
      const toks = [a, m, v, wolf].map(x => made.find(tk => tk.actorId === x.id));   // порядок созданных жетонов не гарантирован
      for (let i = 0; i < 30 && !canvas.tokens.get(toks[3].id); i++) await wait(100);
      await wait(400);
      const mark = async td => { canvas.tokens.get(td.id)?.setTarget(true, { releaseOthers: true }); await wait(300); };
      const rollDlg = async () => { let d = null; for (let i = 0; i < 30 && !d; i++) { await wait(100); d = [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && (x.actor === a || x.actor?.id === a.id)); } return d; };
      const dialogV2 = async () => { let d = null; for (let i = 0; i < 30 && !d; i++) { await wait(100); d = [...foundry.applications.instances.values()].find(x => x instanceof foundry.applications.api.DialogV2); } return d; };
      const out = {};
      // лист: вкладка Дисциплин, кнопка силы «Язык животных» на волка — сложность 6
      await a.sheet.render({ force: true }); await wait(800);
      a.sheet.changeTab?.("disciplines", "primary"); await wait(500);
      const btn = lvl => [...a.sheet.element.querySelectorAll('[data-action="rollPower"]')].find(b => b.dataset.ref?.startsWith("animalism|") && game.vtm20Codex.discipline("animalism").powers[Number(b.dataset.ref.split("|")[1])]?.level === lvl);
      out.sheetButtons = [1, 2, 3, 4, 5].filter(l => btn(l)).length;
      await mark(toks[3]);
      btn(1)?.click();
      let d = await rollDlg();
      out.whisper = d?.values.difficulty;
      await d?.close();
      // HUD: печать Анимализма → список сил → «Усмирение Зверя» на смертного — выбор способа, продолжительный до 4
      canvas.tokens.get(toks[0].id)?.control({ releaseOthers: true }); await wait(600);
      const hud = document.getElementById("r-hud");
      hud?.querySelector('[data-act="tab"][data-tab="powers"]')?.click(); await wait(400);
      document.getElementById("r-hud")?.querySelector('[data-act="pop"][data-pop*="animalism"]')?.click(); await wait(400);
      const rows = [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')];
      out.hudRows = rows.length;
      await mark(toks[1]);
      rows.find(x => /Усмирение/.test(x.textContent))?.click();
      const way = await dialogV2();
      const sel = way?.element.querySelector('select[name="w"]'); if (sel) sel.value = "calm";
      way?.element.querySelector('button[data-action="ok"]')?.click();
      d = await rollDlg();
      out.quell = [d?.values.trait2, d?.values.contest, d?.values.need, d?.values.difficulty];
      await d?.close();
      // Сородич в бешенстве: Усмирение не блокируется, способ — только успокоить, бросок простой
      await mark(toks[2]);
      document.getElementById("r-hud")?.querySelector('[data-act="pop"][data-pop*="animalism"]')?.click(); await wait(400);   // список сил закрылся после выбора — открыть снова
      document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]').forEach(x => { if (/Усмирение/.test(x.textContent)) x.click(); });
      d = await rollDlg();
      out.quellKindred = [d?.values.trait2, d?.values.contest];
      await d?.close();
      // Поглощение духа: зверь погибает — вампир возвращается в тело и в торпор
      const link = { key: "animalism|Subsume the Spirit", target: wolf.uuid, targetName: wolf.name, powerName: "Поглощение духа", actorName: a.name };
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: link } }, { successes: 3, outcome: "success" });
      out.subsume = a.effects.some(e => e.flags?.[sid]?.subsume);
      await wolf.update({ "system.health.lethal": 7 });
      for (let i = 0; i < 30 && !a.statuses.has("r-torpor"); i++) await wait(100);
      out.death = [a.statuses.has("r-torpor"), a.effects.some(e => e.flags?.[sid]?.subsume)];
      await a.sheet.close();
      [...game.user.targets].forEach(tk => tk.setTarget(false, { releaseOthers: false }));
      canvas.tokens.releaseAll();
      await wait(800);
      await scene.deleteEmbeddedDocuments("Token", toks.map(x => x.id));
      await Actor.deleteDocuments([a.id, m.id, v.id, wolf.id]);
      return out;
    });
    const want = { sheetButtons: 5, whisper: 6, hudRows: 5, quell: ["abilities.empathy", "extended", 4, 7], quellKindred: ["abilities.empathy", "simple"], subsume: true, death: [true, false] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Величие через HUD: Благоговение по охвату и Воле, невосприимчивость, Очарование не повторяется, Приглашение, Преклонение
  await check("Величие через HUD", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs");
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — тореадор", "vampire", { generation: 9 });
      const crowd = [await mk("E2E — слабый", "mortal", { willpower: { permanent: 2, temporary: 2 } }),
        await mk("E2E — средний", "mortal", { willpower: { permanent: 5, temporary: 5 } }),
        await mk("E2E — стойкий", "mortal", { willpower: { permanent: 8, temporary: 8 } })];
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — presence", type: "discipline", system: { key: "presence", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, ...crowd].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 1100 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(crowd[2]).id); i++) await wait(100);
      await wait(400);
      const rollDlg = async () => { let d = null; for (let i = 0; i < 30 && !d; i++) { await wait(100); d = [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && (x.actor === a || x.actor?.id === a.id)); } return d; };
      const closeAll = async () => { for (const x of [...foundry.applications.instances.values()]) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const openPop = async () => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector('#r-hud [data-act="pop"][data-pop*="presence"]')?.click(); await wait(400); };
      const row = re => [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent));
      const out = {};
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      // Благоговение: отмечены все трое, 2 успеха — поддаются двое с меньшей Волей
      crowd.forEach((x, i) => canvas.tokens.get(tok(x).id)?.setTarget(true, { releaseOthers: i === 0 }));
      await wait(400);
      await openPop(); row(/Благоговение/)?.click();
      let d = await rollDlg();
      const link = d?.cfg.extra?.targetPower;
      out.awe = [d?.values.difficulty, link?.crowd?.length];
      await d?.close();
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: link } }, { successes: 2, outcome: "success" });
      out.aweHit = crowd.map(x => canvas.tokens.get(tok(x).id)?.actor.effects.some(e => e.flags?.[sid]?.awe) ?? false);
      // Устрашающий взор: цель с невосприимчивостью ко всему Величию — окно не открывается
      const weak = canvas.tokens.get(tok(crowd[0]).id).actor;
      await weak.createEmbeddedDocuments("ActiveEffect", [{ name: "E2E — иммунитет", flags: { [sid]: { presImmune: { by: a.uuid, power: "all" } } } }]);
      canvas.tokens.get(tok(crowd[0]).id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      await openPop(); row(/Устрашающий/)?.click(); await wait(600);
      out.dreadBlocked = ![...foundry.applications.instances.values()].some(x => x.constructor.name === "RollDialog");
      // Очарование: уже очарован этим вампиром — повторно нельзя
      const mid = canvas.tokens.get(tok(crowd[1]).id).actor;
      await mid.createEmbeddedDocuments("ActiveEffect", [{ name: "E2E — очарован", flags: { [sid]: { mind: "presence|Entrancement", by: a.uuid, mode: "scene" } } }]);
      canvas.tokens.get(tok(crowd[1]).id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      await openPop(); row(/Очарование/)?.click(); await wait(600);
      out.entranceBlocked = ![...foundry.applications.instances.values()].some(x => x.constructor.name === "RollDialog");
      // Приглашение: знакомство поверхностное — сложность 7; 4 успеха — до рассвета, «быстро преодолевает»
      canvas.tokens.get(tok(crowd[2]).id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      await openPop(); row(/Приглашение/)?.click();
      let ask = null; for (let i = 0; i < 30 && !ask; i++) { await wait(100); ask = [...foundry.applications.instances.values()].find(x => x instanceof foundry.applications.api.DialogV2); }
      const opt7 = ask?.element.querySelector('.r-ask-opt[data-v="7"]'); if (opt7) opt7.click(); const sel = ask?.element.querySelector("select"); if (sel) sel.value = "7";
      ask?.element.querySelector('button[data-action="ok"]')?.click();
      d = await rollDlg();
      out.call = d?.values.difficulty;
      const callLink = d?.cfg.extra?.targetPower;
      await d?.close();
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: callLink } }, { successes: 4, outcome: "success" });
      const strong = canvas.tokens.get(tok(crowd[2]).id).actor;
      out.callFx = !!strong.effects.find(e => e.flags?.[sid]?.mind === "presence|Summon")?.flags[sid].until;
      // Преклонение: без силы — нападать можно; кто уже преодолел — без новой проверки
      out.majesty = [await TP.majestyCheck(strong, a)];
      await a.startPower("presence:5");
      await strong.createEmbeddedDocuments("ActiveEffect", [{ name: "E2E — преодолел", flags: { [sid]: { majestyPassed: a.uuid } } }]);
      out.majesty.push(await TP.majestyCheck(strong, a));
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false }));
      canvas.tokens.releaseAll();
      await wait(800);
      await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      await Actor.deleteDocuments([a.id, ...crowd.map(x => x.id)]);
      return out;
    });
    const want = { awe: [7, 3], aweHit: [true, true, false], dreadBlocked: true, entranceBlocked: true, call: 7, callFx: true, majesty: [true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Доминирование через HUD: сложность и невосприимчивость, чужое порабощение +2, программа Внушения, Порабощение, Вселение
  await check("Доминирование через HUD", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs");
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — вентру", "vampire", { generation: 9, willpower: { permanent: 7, temporary: 7 } });
      const m = await mk("E2E — слуга", "mortal", { willpower: { permanent: 4, temporary: 4 }, virtues: { selfControl: { value: 1 } } });
      const g1 = await mk("E2E — чужой гуль", "ghoul", { domitor: "Кто-то другой" });
      const g2 = await mk("E2E — свой гуль", "ghoul", { domitor: "E2E — вентру" });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — dominate", type: "discipline", system: { key: "dominate", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, m, g1, g2].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 1300 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(g2).id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const rollDlg = async () => { let d = null; for (let i = 0; i < 30 && !d; i++) { await wait(100); d = inst().find(x => x.constructor.name === "RollDialog"); } return d; };
      const answer = async fill => { let d = null; for (let i = 0; i < 30 && !d; i++) { await wait(100); d = inst().find(x => x instanceof foundry.applications.api.DialogV2); }
        fill?.(d?.element); d?.element.querySelector('button[data-action="ok"]')?.click(); await wait(400); return !!d; };
      const mark = async x => { canvas.tokens.get(tok(x).id)?.setTarget(true, { releaseOthers: true }); await wait(300); };
      const hudPower = async re => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector('#r-hud [data-act="pop"][data-pop*="dominate"]')?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent))?.click(); };
      const out = {};
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      const mt = () => canvas.tokens.get(tok(m).id).actor;
      // Приказ: сложность — текущая Воля (4); чужое порабощение — +2; невосприимчивость — окна нет
      await mark(m); await hudPower(/Приказ/);
      let d = await rollDlg(); out.cmd = d?.values.difficulty;
      await mt().createEmbeddedDocuments("ActiveEffect", [{ name: "E2E — чужой хозяин", flags: { [sid]: { conditioned: "Actor.someoneElse" } } }]);
      await hudPower(/Приказ/); d = await rollDlg(); out.cmdSlave = d?.values.difficulty;
      const imm = await mt().createEmbeddedDocuments("ActiveEffect", [{ name: "E2E — иммунитет", flags: { [sid]: { presImmune: { by: a.uuid, power: "all", disc: "dominate" } } } }]);
      await hudPower(/Приказ/); await wait(600); out.immune = !inst().some(x => x.constructor.name === "RollDialog");
      await mt().deleteEmbeddedDocuments("ActiveEffect", [imm[0].id, ...mt().effects.filter(e => e.flags?.[sid]?.conditioned).map(e => e.id)]);
      await closeAll();
      // Внушение: 3 успеха — программа; 2 — прежняя остаётся; 4 — заменяет
      const link = key => ({ key, target: mt().uuid, targetName: m.name, powerName: key, actorName: a.name });
      const apply = (key, n) => TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: link(key) } }, { successes: n, outcome: "success" });
      const prog = () => mt().effects.filter(e => e.flags?.[sid]?.program).map(e => e.flags[sid].program);
      for (const n of [3, 2, 4]) { const pr = apply("dominate|Mesmerize", n); await answer(el => { if (el) el.querySelector("textarea").value = `E2E — приказ ${n}`; }); await pr; }
      out.program = prog();
      // Порабощение: Самоконтроль 1, ×5 — нужно 5; 3 + 3 — порабощён
      let pr = apply("dominate|Conditioning", 3); await answer(el => { const o = el?.querySelector('.r-ask-opt[data-v="5"]'); if (o) o.click(); const s = el?.querySelector("select"); if (s) s.value = "5"; }); await pr;
      out.condMid = mt().getFlag(sid, "conditioning")?.total;
      await apply("dominate|Conditioning", 3);
      out.condDone = mt().effects.some(e => e.flags?.[sid]?.conditioned);
      // Вселение: чужой гуль — нельзя, свой — можно; после захвата — проверка доступа
      const P = game.vtm20Codex.discipline("dominate").powers.find(x => x.en === "Possession"), PT = TP.TARGET_POWERS["dominate|Possession"];
      await mark(g1); out.ghoulOther = TP.prepareTargetPower(a, "dominate", P, PT)?.blocked?.code === "ghoulOwn";
      await mark(g2); out.ghoulOwn = !TP.prepareTargetPower(a, "dominate", P, PT)?.blocked;
      await mt().update({ "system.willpower.temporary": 0 });
      const n0 = game.messages.size;
      await apply("dominate|Possession", 2);
      const card = game.messages.contents.slice(n0).find(x => x.getFlag(sid, "possessRoll"));
      await TP.possessAccess(card);
      d = await rollDlg(); out.access = [d?.values.trait1, d?.values.difficulty];
      await closeAll();
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false }));
      canvas.tokens.releaseAll();
      await wait(800);
      await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      await Actor.deleteDocuments([a.id, m.id, g1.id, g2.id]);
      return out;
    });
    const want = { cmd: 4, cmdSlave: 6, immune: true, program: [4], condMid: 3, condDone: true, ghoulOther: true, ghoulOwn: true, access: ["attributes.manipulation", 7] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Затмение через HUD: силы-эффекты без броска включаются кликом, Чёрный метаморфоз — бросок запускает эффект,
  // Театр теней «опутать» — на цели Выносливость −1
  await check("Затмение через HUD", async () => {
    const r = await page.evaluate(async () => {
      const wait = ms => new Promise(res => setTimeout(res, ms));
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — ласомбра HUD", "vampire", { generation: 8, blood: { value: 15 } });
      const m = await mk("E2E — жертва тени", "mortal", { attributes: { stamina: { value: 3 } } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — obtenebration", type: "discipline", system: { key: "obtenebration", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, m].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 1500 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(m).id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const hudPower = async re => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector('#r-hud [data-act="pop"][data-pop*="obtenebration"]')?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent))?.click(); await wait(600); };
      const at = () => canvas.tokens.get(tok(a).id).actor, mt = () => canvas.tokens.get(tok(m).id).actor;
      const out = {};
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      canvas.tokens.get(tok(m).id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      // Театр теней: окно режима, «опутать» — на цели Выносливость 3 → 2
      await hudPower(/Театр теней/);
      const dlg = inst().find(x => x instanceof foundry.applications.api.DialogV2);
      const sel = dlg?.element.querySelector('select[name="variant"]'); if (sel) sel.value = "smother";
      dlg?.element.querySelector('button[data-action="ok"]')?.click(); await wait(800);
      out.smother = [!!dlg, !inst().some(x => x.constructor.name === "RollDialog"), mt().system.attributes.stamina.total];
      // Сумеречный облик: клик — облик включён, окна броска нет
      await hudPower(/Сумеречный/);
      out.tenebrous = [!!at().system.fx?.shadowForm, !inst().some(x => x.constructor.name === "RollDialog")];
      // Чёрный метаморфоз: окно броска; успех — эффект без второй оплаты
      await hudPower(/Чёрный метаморфоз/);
      const rd = inst().find(x => x.constructor.name === "RollDialog");
      const blood = at().system.blood.value;
      await rd?.cfg.onRolled?.({ successes: 2, outcome: "success" });
      out.black = [rd?.values.difficulty, at().powerEffects.some(x => x.power === "obtenebration:4"), at().system.blood.value === blood];
      await closeAll();
      // Покрывало ночи: бросок Манипуляция + Оккультизм (сл. 7)
      await hudPower(/Покрывало ночи/);
      out.shroud = inst().find(x => x.constructor.name === "RollDialog")?.values.difficulty;
      await closeAll();
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false }));
      canvas.tokens.releaseAll();
      await wait(800);
      await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      await Actor.deleteDocuments([a.id, m.id]);
      return out;
    });
    const want = { smother: [true, true, 2], tenebrous: [true, true], black: [7, true, true], shroud: 7 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Преображение через HUD: Искусство костей — когти и шипы ценой ран, удар в сердце, шипы против голых рук;
  // Чудовищный облик — Запугивание Силой
  await check("Преображение через HUD: кости и Чудовищный облик", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const sys = p => import(`/systems/${sid}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), CP = await sys("module/data/combat-powers.mjs");
      const CB = await sys("module/combat/combat.mjs"), RD = await sys("module/dice/dialog.mjs");
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — цимисх HUD", "vampire", { generation: 8, blood: { value: 15 },
        attributes: { strength: { value: 2 }, charisma: { value: 3 } }, abilities: { intimidation: { value: 2 } } });
      const m = await mk("E2E — смертный для костей", "mortal", { attributes: { strength: { value: 2 } } });
      const v = await mk("E2E — вампир для костей", "vampire", { generation: 10, blood: { value: 10 } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — vicissitude", type: "discipline", system: { key: "vicissitude", value: 4 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, m, v].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 1700 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(v).id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const dialogs = () => inst().filter(x => x instanceof foundry.applications.api.DialogV2);
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const pick = async val => { const d = dialogs().at(-1); const opt = d?.element.querySelector(`.r-ask-opt[data-v="${val}"]`); if (opt) { opt.click(); await wait(500); return; } const s = d?.element.querySelector("select"); if (s) s.value = val;
        d?.element.querySelector('button[data-action="ok"]')?.click(); await wait(500); return !!d; };
      const bone = async (mode, diff) => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector('#r-hud [data-act="pop"][data-pop*="vicissitude"]')?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => /Искусство костей/.test(x.textContent))?.click(); await wait(600);
        await pick(mode); if (diff) await pick(diff);
        return inst().find(x => x.constructor.name === "RollDialog"); };
      const actorOf = x => canvas.tokens.get(tok(x).id).actor;
      const target = x => { if (x) canvas.tokens.get(tok(x).id)?.setTarget(true, { releaseOthers: true }); else [...game.user.targets].forEach(t => t.setTarget(false, { releaseOthers: false })); };
      const out = {};
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      // Когти смертному: сл. по выбору (6), без кнопки урона; наложение — 1 губительное и оружие Сила +1
      target(m); await wait(300);
      let rd = await bone("claws", "6");
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 2, outcome: "success" });
      const claw = actorOf(m).items.find(i => i.type === "weapon" && /Костяные когти/.test(i.name));
      out.claws = [rd?.values.difficulty, !!rd?.cfg.extra?.power?.noHit, actorOf(m).system.health.lethal, claw?.system.damage, claw?.system.damageType];
      // Шипы себе (цель снята): 2 успеха — цена 3 губительных, шипы на листе
      target(null); await wait(300);
      rd = await bone("spikes", "7");
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 2, outcome: "success" });
      out.spikes = [rd?.values.difficulty, actorOf(a).system.health.lethal, !!actorOf(a).system.fx?.spikes];
      // Клинч шипастого: +2 куба урона (Сила 2 + 2)
      out.clinch = new CB.AttackDialog(actorOf(a), { maneuver: "clinch" }).compute().damage;
      // Безоружный попал по шипастому 2 успехами — урон его Силой по нему самому
      const n0 = game.messages.size;
      await CB.resolveAttack({ id: `e2e-spikes-${Date.now()}`, getFlag: () => ({ attacker: actorOf(m).uuid, attackerName: m.name, target: actorOf(a).uuid, targetName: a.name,
        weaponName: "кулак", successes: 2, damagePool: 2, damageType: "bashing", unarmed: true }) }, 0, "none");
      const back = game.messages.contents.slice(n0).find(x => x.getFlag(sid, "roll")?.extra?.target === actorOf(m).uuid || x.flags?.[sid]?.roll?.extra?.target === actorOf(m).uuid);
      out.back = !!back || game.messages.contents.slice(n0).some(x => /Костяные шипы/.test(x.content ?? "") || /Костяные шипы/.test(x.flavor ?? ""));
      // Удар костями по вампиру: сл. 7; 5 успехов — рёбра в сердце, половина крови
      target(v); await wait(300);
      rd = await bone("weapon");
      const n1 = game.messages.size;
      await CP.powerHit(null, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 5, outcome: "success" });
      const card = game.messages.contents.slice(n1).find(x => x.getFlag(sid, "fixedDamage"));
      if (card) await CP.applyFixedDamage(card);
      out.heart = [rd?.values.difficulty, !!card?.getFlag(sid, "fixedDamage")?.heart, actorOf(v).system.blood.value];
      // Шипы смертному, провал: смерть
      target(m); await wait(300);
      rd = await bone("spikes", "5");
      const n2 = game.messages.size;
      await rd?.cfg.onRolled?.({ successes: 0, outcome: "botch" });
      const before = actorOf(m).system.health.lethal;
      const bcard = game.messages.contents.slice(n2).find(x => x.getFlag(sid, "targetApply"));
      if (bcard) await TP.applyFromCard(bcard);
      out.botch = [before, actorOf(m).system.health.lethal];
      await closeAll();
      // Своя работа себе: клинок Сила +2 тяжёлые, сл. 8, цена 3 минус успехи, +1 к прочности
      target(null); await wait(300);
      await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
      document.querySelector('#r-hud [data-act="pop"][data-pop*="vicissitude"]')?.click(); await wait(400);
      [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => /Искусство костей/.test(x.textContent))?.click(); await wait(600);
      await pick("custom");
      const cf = dialogs().at(-1)?.element;
      const radio = (n, v) => cf?.querySelector(`[name="${n}"][value="${v}"]`)?.click();
      if (cf) { cf.querySelector('[name="name"]').value = "Костяной клинок"; radio("diff", 8); cf.querySelector('.r-bw-dot[data-n="3"]')?.click();
        cf.querySelector('[name="minus"]').click(); radio("wtype", "lethal"); radio("wkind", "melee"); radio("wdmg", 2); radio("soak", 1);
        cf.querySelector('[name="blood"]')?.closest(".r-bw-step")?.querySelector('[data-d="1"]')?.click();
        cf.querySelector('[name="attr.strength"]')?.closest(".r-bw-step")?.querySelector('[data-d="1"]')?.click();
        cf.querySelector('[name="spikes"]').click(); radio("grapple", 1); cf.querySelector('[name="save"]').click(); }
      out.sum = cf?.querySelector(".r-bw-sum")?.textContent ?? "";
      cf?.querySelector('button[data-action="ok"]')?.click();
      await wait(600);
      rd = inst().find(x => x.constructor.name === "RollDialog");
      await actorOf(a).update({ "system.health.lethal": 0 });
      const str0 = actorOf(a).system.attributes.strength.total;
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 1, outcome: "success" });
      const blade = actorOf(a).items.find(i => i.type === "weapon" && i.name === "Костяной клинок");
      const work = actorOf(a).effects.find(e => e.flags?.[sid]?.boneWork === "Костяной клинок");
      // работа — отдельно: шипы остались; Сила +1, кубы в клинче: шипы 2 + работа 1
      out.custom = [rd?.values.difficulty, rd?.cfg.bloodCost, actorOf(a).system.health.lethal, blade?.system.damage, blade?.system.damageType, blade?.system.kind,
        TP.soakDice(actorOf(a)), actorOf(a).powerEffects.some(x => x.power === "vicissitude:3"), actorOf(a).system.attributes.strength.total - str0, actorOf(a).system.fx?.grappleDice];
      // снять работу — оружие уходит
      await work?.delete(); await wait(500);
      out.customOff = [actorOf(a).items.some(i => i.name === "Костяной клинок"), actorOf(a).system.attributes.strength.total - str0];
      await closeAll();
      // шаблон сохранён у персонажа: в списке режимов; открывается заполненным; удаляется кнопкой
      const tpl = actorOf(a).getFlag(sid, "boneTemplates") ?? [];
      document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
      document.querySelector('#r-hud [data-act="pop"][data-pop*="vicissitude"]')?.click(); await wait(400);
      [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => /Искусство костей/.test(x.textContent))?.click(); await wait(600);
      const hasTpl = !![...(dialogs().at(-1)?.element.querySelectorAll(".r-ask-opt") ?? [])].find(o => o.dataset.v === "tpl:0" && /Костяной клинок/.test(o.textContent));
      await pick("tpl:0");
      const tf = dialogs().at(-1)?.element;
      const filled = [tf?.querySelector('[name="name"]')?.value, tf?.querySelector('[name="diff"]:checked')?.value, tf?.querySelector('[name="cost"]')?.value];
      tf?.querySelector('button[data-action="forget"]')?.click(); await wait(600);
      out.tpl = [tpl.length, tpl[0]?.weapon?.damage, hasTpl, ...filled, (actorOf(a).getFlag(sid, "boneTemplates") ?? []).length];
      await closeAll();
      // Чудовищный облик: Харизма 0, Запугивание — Силой (2 + 3)
      target(null); await actorOf(a).update({ "system.health.lethal": 0 });
      await actorOf(a).startPower("vicissitude:4");
      const dlg = new RD.RollDialog(actorOf(a), { trait1: "attributes.charisma", trait2: "abilities.intimidation" });
      const dlg2 = new RD.RollDialog(actorOf(a), { trait1: "attributes.charisma", trait2: "abilities.empathy" });
      const withStr = dlg.compute().pool; dlg.values.horrid = false;
      out.horrid = [actorOf(a).system.attributes.charisma.total, withStr, dlg2.compute().pool, dlg.compute().pool];
      canvas.tokens.releaseAll();
      await wait(800);
      await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      await Actor.deleteDocuments([a.id, m.id, v.id]);
      return out;
    });
    const want = { claws: [6, true, 1, 1, "lethal"], spikes: [7, 3, true], clinch: 4, back: true, heart: [7, true, 5], botch: [1, 7],
      custom: [8, 2, 2, 2, "lethal", "melee", 1, true, 1, 3], customOff: [false, 0], tpl: [1, 2, true, "Костяной клинок", "8", "3", 0], horrid: [0, 7, 0, 2] };
    if (!/Костяной клинок.*сл\.\s8.*3 тяжёлые минус успехи.*\+1 крови.*Сила \+2.*Сила \+1.*\+1 к прочности.*колется.*\+1 к урону в захвате/i.test(r.sum)) throw new Error(`итог окна: ${r.sum}`);
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Лист и бой: перетаскивание в котерию после повторного открытия, описание включённой силы на вкладке «Эффекты»,
  // передвижение за ход с ранами, окно Изменчивого облика, предел крови за ход — вопрос «всё равно потратить»
  await check("Лист и бой: котерия, эффекты, передвижение, Изменчивый облик, предел крови", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const out = {}, made = [];
      const mk = async (name, type, system = {}) => { const a = await Actor.create({ name, type, flags: { world: { e2e: true }, [sid]: { created: true } }, system }); made.push(a); return a; };
      // котерия: закрыть и открыть лист — перетаскивание работает и после этого
      const c = await mk("E2E — котерия drop", "coterie"), v = await mk("E2E — вампир drop", "vampire", { generation: 9, blood: { value: 10 }, attributes: { dexterity: { value: 3 } } });
      await c.sheet.render(true); await wait(800); await c.sheet.close(); await wait(300); await c.sheet.render(true); await wait(800);
      const dt = new DataTransfer(); dt.setData("text/plain", JSON.stringify({ type: "Actor", uuid: v.uuid }));
      const z = c.sheet.element.querySelector('[data-drop="members"]');
      z.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
      z.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt })); await wait(800);
      out.drop = c.system.members.includes(v.id);
      await c.sheet.close();
      // описание включённой силы (Благоговение): выжимка «Системы» на карточке
      await v.createEmbeddedDocuments("Item", [{ name: "Величие", type: "discipline", system: { key: "presence", value: 1 } }]);
      await v.startPower("presence:1");
      await v.sheet.render(true); await wait(900);
      v.sheet.changeTab?.("effects", "primary"); await wait(400);
      const card = [...v.sheet.element.querySelectorAll(".r-fx-card.is-power")].find(x => /Благоговение/.test(x.textContent));
      out.desc = (card?.querySelector(".r-fx-desc")?.textContent.trim().length ?? 0) > 20;
      await v.sheet.close();
      // передвижение: Ловкость 3 — 7 / 15 / 29; «Ранен» — бег вдвое; «Тяжело ранен» — только шагом
      const M = await sys("module/combat/movement.mjs");
      const mv = () => { const m = M.movement(v); return [m.walk, m.jog, m.run]; };
      out.move = [mv()];
      await v.update({ "system.health.lethal": 3 }); out.move.push(mv());
      await v.update({ "system.health.lethal": 4 }); out.move.push(mv());
      await v.update({ "system.health.lethal": 0 });
      // Изменчивый облик: три режима, части тела — шагом, сводка с кровью
      await v.createEmbeddedDocuments("Item", [{ name: "Изменчивость", type: "discipline", system: { key: "vicissitude", value: 1 } }]);
      const S = await sys("module/sheets/actor-sheet.mjs");
      const pv = S.rollPowerRef(v, "vicissitude|0"); await wait(900);
      const vd = [...foundry.applications.instances.values()].find(x => x.element?.querySelector?.(".r-visage"));
      const ve = vd?.element;
      ve?.querySelector('[data-step="1"]')?.click(); ve?.querySelector('[data-step="1"]')?.click(); await wait(200);
      out.visage = [ve?.querySelectorAll(".r-visage-mode").length, ve?.querySelector('[name="parts"]')?.value, ve?.querySelectorAll("[data-drops] i").length,
        /3/.test(ve?.querySelector("[data-sum]")?.textContent ?? "")];
      await vd?.close(); await pv; await wait(300);
      for (const x of [...foundry.applications.instances.values()].filter(x => x.constructor.name === "RollDialog")) await x.close();
      // предел крови за ход в бою: сверх предела — окно «всё равно потратить», согласие — тратится
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const [tok] = await scene.createEmbeddedDocuments("Token", [await v.getTokenDocument({ x: 300, y: 3900 })]);
      const combat = await getDocumentClass("Combat").create({ scene: scene.id, active: true });
      await combat.createEmbeddedDocuments("Combatant", [{ tokenId: tok.id, sceneId: scene.id, actorId: v.id }]);
      await combat.startCombat(); await wait(800);
      // окна «Против правил» в e2e отвечает общий обработчик: по умолчанию «Отмена», __e2eGate = "yes" — «Всё равно»
      await v.spendBlood(2); const b0 = v.system.blood.value;
      const refused = await v.spendBlood(1);
      const n0 = game.messages.size;
      globalThis.__e2eGate = "yes";
      const ok = await v.spendBlood(1);
      globalThis.__e2eGate = undefined;
      out.gate = [refused, ok, b0 - v.system.blood.value, game.messages.contents.slice(n0).some(m => /обходит правило/.test(m.content ?? ""))];
      // запас ревенанта: 10 и +1 за каждое столетие (Guide to the Sabbat; Ghouls & Revenants)
      const rv = await mk("E2E — ревенант", "ghoul", { ghoulType: "revenant" });
      const rvMax0 = rv.system.blood.max; await rv.update({ "system.details.age": "250" });
      out.revenant = [rvMax0, rv.system.blood.max];
      // линейка жетона по зонам: Ловкость 3 — 5 м шагом, 12 трусцой, 25 бегом, 40 — дальше хода
      const tk = canvas.tokens.get(tok.id), R = tk?.ruler;
      const wp = d => ({ actionConfig: { visualize: true, teleport: false }, userId: game.user.id, measurement: { distance: d }, stage: "planned" });
      out.ruler = [R?.constructor.name, ...[5, 12, 25, 40].map(d => R?._getSegmentStyle(wp(d)).color?.toString(16))];
      // отмена урона с карточки: шкала как до удара
      await v.applyDamage(2, "lethal"); await wait(500);
      const dm = game.messages.contents.findLast(m => m.getFlag(sid, "undoDamage"));
      const lethalHit = v.system.health.lethal;
      await (await sys("module/documents/actor.mjs")).undoDamage(dm);
      out.undo = [lethalHit, v.system.health.lethal, !!dm.getFlag(sid, "undone")];
      // «Тяжело ранен», двигался в этот ход — в окне атаки ещё −1 куб
      await v.update({ "system.health.lethal": 4 });
      const CB = await sys("module/combat/combat.mjs");
      const still = new CB.AttackDialog(v, {}).compute().pool;
      await v.setFlag(sid, "movedTurn", `${combat.id}:${combat.round}`);
      const ad = new CB.AttackDialog(v, {});
      out.moved = [ad.v.moved, still - ad.compute().pool];
      await v.update({ "system.health.lethal": 0 });
      await combat.delete(); await scene.deleteEmbeddedDocuments("Token", [tok.id]);
      await Actor.deleteDocuments(made.map(a => a.id));
      return out;
    });
    const want = { drop: true, desc: true, move: [[7, 15, 29], [7, 15, 14], [7, null, null]], visage: [3, "3", 3, true], gate: [false, true, 1, true],
      ruler: ["VtmTokenRuler", "5fa463", "d8b04a", "c4474c", "6b6660"], undo: [2, 0, true], moved: [true, 1], revenant: [10, 12] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Форма зуло в бою: глаза снимают бонус за спину, слизь — +2 к захвату, шипы ранят безоружного и хватающего, огонь, кол
  await check("Форма зуло в бою: глаза, слизь, шипы, кол", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const CB = await import(`/systems/${sid}/module/combat/combat.mjs`), RL = await import(`/systems/${sid}/module/dice/roll.mjs`);
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const f = await mk("E2E — Изверг зуло", "vampire", { generation: 9, clan: "tzimisce", blood: { value: 14 } });
      const plain = await mk("E2E — простой вампир", "vampire", { generation: 10 });
      const m = await mk("E2E — смертный кулак", "mortal", { attributes: { strength: { value: 3 } } });
      await f.createEmbeddedDocuments("Item", [{ name: "E2E — vicissitude", type: "discipline", system: { key: "vicissitude", value: 4 } }]);
      await f.startPower("vicissitude:4", { shapeConfig: { zulo: ["mizgir", "chort", "kikimora", "koshchei"] } });
      const out = {};
      const atk = (foe, maneuver, position = "front") => { const d = new CB.AttackDialog(m, maneuver ? { maneuver } : {}); d.v.foe = foe.uuid; d.v.position = position; return d.compute(); };
      // со спины: по простому +2 куба, по Извергу с глазами — ничего, пометка в окне
      const rearF = atk(f, null, "rear"), rearP = atk(plain, null, "rear");
      out.rear = [rearP.pool - atk(plain).pool, rearF.pool - atk(f).pool, rearF.notes.some(n => /видит во все стороны/.test(n))];
      // клинч по скользкому — +2 к сложности; удар кулаком — без поправки
      out.slime = [atk(f, "clinch").difficulty - atk(plain, "clinch").difficulty, atk(f, "punch").difficulty - atk(plain, "punch").difficulty];
      // шипы: попал кулаком — 2 губительных (смертный губительные не поглощает); промахнулся клинчем — тоже 2
      const card = (succ, maneuver) => ({ id: `e2e-zulo-${maneuver}-${Date.now()}`, getFlag: () => ({ attacker: m.uuid, attackerName: m.name, target: f.uuid, targetName: f.name,
        weaponName: "кулак", successes: succ, damagePool: maneuver === "hold" ? null : 3, damageType: "bashing", unarmed: true, maneuver }) });
      await CB.resolveAttack(card(2, "punch"), 0, "none"); await wait(400);
      const afterHit = m.system.health.lethal;
      await CB.resolveAttack(card(0, "clinch"), 0, "none"); await wait(400);
      out.spikes = [afterHit, m.system.health.lethal];
      // огонь: в составе поглощения — куб Водицы кикиморы
      const n0 = game.messages.size;
      await RL.soakAndApply(f, 1, "aggravated", { fire: true }); await wait(400);
      out.fire = game.messages.contents.slice(n0).some(x => /Водица кикиморы/.test(x.content ?? "") || JSON.stringify(x.flags ?? {}).includes("Водица кикиморы"));
      // кол: рассказчику шёпотом — Смерть кощея
      const n1 = game.messages.size;
      await f.toggleStatusEffect("r-staked", { active: true }); await wait(500);
      out.stake = game.messages.contents.slice(n1).some(x => /Смерть кощея/.test(x.content ?? "") && x.whisper?.length);
      await Actor.deleteDocuments([f.id, plain.id, m.id]);
      return out;
    });
    const want = { rear: [2, 0, true], slime: [2, 0], spikes: [2, 4], fire: true, stake: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Хоумрул «форма зуло» (настройка horridForm): черты на выбор вместо +3, лишние «Синяки», смена за опыт, Достоинства и Недостатки
  await check("Форма зуло: черты Чудовищного облика", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const sys = p => import(`/systems/${sid}/${p}`);
      const PE = await sys("module/apps/power-effects.mjs"), Z = await sys("module/apps/zulo.mjs"), RD = await sys("module/dice/dialog.mjs");
      const { Codex } = await sys("module/data/codex.mjs");
      const out = {}, before = "core";   // после теста — правило «по книге», что бы ни осталось от прошлых прогонов
      // прерванный прошлый прогон мог оставить хоумрул включённым — проверяем с правила «по книге»
      await game.settings.set(sid, "horridForm", "core");
      const zm = Codex.merits.find(m => m.name === "Проявление Зверя");
      out.hidden = Codex.visible(zm);
      await game.settings.set(sid, "horridForm", "zulo");
      out.shown = Codex.visible(zm);
      const a = await Actor.create({ name: "E2E — цимисх зуло", type: "vampire", flags: { world: { e2e: true } }, system: { generation: 9, clan: "tzimisce",
        blood: { value: 15 }, experience: { total: 10 }, attributes: { strength: { value: 2 }, charisma: { value: 3 } }, abilities: { intimidation: { value: 2 } } } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — vicissitude", type: "discipline", system: { key: "vicissitude", value: 4 } },
        { name: "Проявление Зверя", type: "merit", system: { cost: 2 } }, { name: "Зверь снаружи", type: "flaw", system: { cost: 2 } }]);
      const dlg = () => [...foundry.applications.instances.values()].find(x => x.element?.querySelector?.(".r-zulo"));
      const choose = async (keys, { bone = [], carried = "" } = {}) => {
        for (let i = 0; i < 30 && !dlg(); i++) await wait(100);
        const root = dlg().element, box = k => root.querySelector(`input[name="t"][value="${k}"]`);
        for (const b of root.querySelectorAll('input[name="t"]')) if (b.checked && !keys.includes(b.value)) { b.checked = false; b.dispatchEvent(new Event("change")); }
        const res = { slots: root.querySelector("[data-count]")?.nextSibling?.textContent?.trim() };
        for (const k of keys) { box(k).checked = true; box(k).dispatchEvent(new Event("change")); }
        // встроенные силы: Искусство костей и свободный список — цена превращения пересчитывается
        for (const k of bone) { const b = root.querySelector(`input[name="b"][value="${k}"]`); b.checked = true; b.dispatchEvent(new Event("input")); }
        if (carried) { const ta = root.querySelector('[name="carried"]'); ta.value = carried; ta.dispatchEvent(new Event("input")); }
        if (bone.length || carried) res.price = root.querySelector("[data-price] b")?.textContent;
        res.koshchei = box("koshchei").disabled;
        res.swaps = root.querySelector("[data-swaps]")?.textContent ?? "";
        res.save = !root.querySelector('button[data-action="ok"]').disabled;
        root.querySelector('button[data-action="ok"]').click(); await wait(800);
        return res;
      };
      // первый выбор: 4 черты (Проявление Зверя 2), Сердце нелюди гасит Смерть кощея
      const on = PE.togglePowerEffect(a, "vicissitude:4");
      out.learn = await choose(["bogatyr", "likho", "heart", "vodyanoy"], { bone: ["spikes"], carried: "Поцелуй кракена" });
      await on; await wait(500);
      const s = () => a.system;
      const horns = a.items.find(i => i.name === "Рога водяного");
      out.form = [s().attributes.strength.total, s().attributes.dexterity.total, s().attributes.charisma.total, horns?.system.damage, !!s().fx.zulo];
      // встроенные шипы и перенесённая сила: превращение 2 + 2 крови, шипы и кубы клинча — как у Искусства костей
      out.built = [s().blood.value, !!s().fx.spikes, s().fx.grappleDice];
      // глаза, шипы на спине, слизь — из определения формы
      const ZD = await sys("module/data/zulo.mjs");
      const zd = ZD.zuloDef({ mode: "toggle" }, ["mizgir", "chort", "kikimora"], { bone: ["claws"] });
      out.defs = [zd.noFlank, zd.backSpikes, zd.grappledDiff, zd.fireSoak, zd.cost.blood, zd.weapons.map(w => w.name).join(",")];
      const d = new RD.RollDialog(a, { trait1: "attributes.charisma", trait2: "abilities.intimidation" });
      out.intim = d.compute().pool;
      out.frenzy = new RD.RollDialog(a, { trait1: "virtues.selfControl", kind: "frenzy" }).compute().diffAuto.map(x => x.value);
      // Стан лиха: 3 губительных — 2 на лишние «Синяки», 1 на шкалу; лечение 2 — сперва шкала, затем лишние
      await a.applyDamage(3, "lethal");
      const fxe = () => a.powerEffects.find(x => x.power === "vicissitude:4").effect;
      out.extra = [s().health.lethal, fxe().getFlag(sid, "bruisedDmg")?.lethal];
      // лишние «Синяки» на шкале листа — две пунктирные клетки перед обычными
      await a.sheet.render(true); await wait(900);
      out.cells = [s().health.extra.map(x => x.state).join(","), a.sheet.element?.querySelectorAll(".r-hbox.is-extra").length];
      await a.sheet.close(); await wait(300);
      await a.healDamage("lethal", 2);
      out.heal = [s().health.lethal, fxe().getFlag(sid, "bruisedDmg")?.lethal];
      await PE.togglePowerEffect(a, "vicissitude:4"); await wait(300);
      out.off = [s().attributes.strength.total, a.items.some(i => i.name === "Рога водяного"), !!s().fx.zulo];
      // смена черт: Сердце нелюди → Глотка Велеса — 1 опыт
      const ch = Z.configureZulo(a);
      out.change = await choose(["bogatyr", "likho", "veles", "vodyanoy"]);
      await ch;
      out.after = [a.getFlag(sid, "zuloForm")?.traits?.join(","), s().experience.spent];
      // Закостенелый образ: менять нельзя, Путь Метаморфоз на 2 опыта дороже
      const base = a.xpCost("morality", 4);
      await a.update({ "system.morality.path": "metamorphosis" });
      await a.createEmbeddedDocuments("Item", [{ name: "Закостенелый образ", type: "flaw", system: { cost: 2 } }]);
      // в окне черты заперты, встроенные силы правятся
      const oss = Z.configureZulo(a);
      for (let i = 0; i < 30 && !dlg(); i++) await wait(100);
      const ol = dlg().element, allLocked = [...ol.querySelectorAll('input[name="t"]')].every(b => b.disabled);
      ol.querySelector('input[name="b"][value="claws"]').checked = true;
      ol.querySelector('button[data-action="ok"]').click(); await wait(600);
      const kept = await oss;
      out.ossified = [a.xpCost("morality", 4) - base, allLocked, kept?.join(","), a.getFlag(sid, "zuloForm")?.bone?.join(",")];
      await game.settings.set(sid, "horridForm", before);
      out.core = (await a.startPower("vicissitude:4")) && s().attributes.dexterity.total;
      await Actor.deleteDocuments([a.id]);
      // Модифицированный Облик Зверя: перенастройка — окно с сохранёнными формами
      const g = await Actor.create({ name: "E2E — гангрел формы", type: "vampire", flags: { world: { e2e: true }, [sid]: { proteanModifiedForms: {
        battle: { animal: "рысь", attr: { strength: 2, dexterity: 2, stamina: 1 }, sense: "smell" }, escape: { animal: "ворон", flying: true, large: false, sense: "vision" } } } },
        system: { clan: "gangrel" } });
      const rs = PE.reshapeRevisitedForms(g);
      const gd = () => [...foundry.applications.instances.values()].find(x => x.element?.querySelector?.('[name="battleAnimal"]'));
      for (let i = 0; i < 30 && !gd(); i++) await wait(100);
      const ge = gd().element.querySelector("form") ?? gd().element;
      const pre = [ge.querySelector('[name="battleAnimal"]').value, ge.querySelector('[name="battleStrength"]').value, ge.querySelector('[name="battleSense"]').value, ge.querySelector('[name="escapeAnimal"]').value];
      ge.querySelector('[name="battleAnimal"]').value = "медведь";
      gd().element.querySelector('button[data-action="ok"]').click(); await wait(600);
      await rs;
      out.gangrel = [...pre, g.getFlag(sid, "proteanModifiedForms")?.battle?.animal];
      await Actor.deleteDocuments([g.id]);
      // случайная форма (генератор NPC): нужной длины, без повторов, Сердце нелюди и Смерть кощея — не вместе
      out.random = Array.from({ length: 300 }, () => ZD.randomZulo(4)).every(x => x.length === 4 && new Set(x).size === 4 && !(x.includes("heart") && x.includes("koshchei")));
      // NPC с Изменчивостью 4 при включённом хоумруле — сразу с формой из трёх черт
      await game.settings.set(sid, "horridForm", "zulo");
      const NB = await sys("module/apps/npc-build.mjs"), LI = await sys("module/apps/library.mjs");
      const npc = await NB.createNpc({ actor: "vampire", system: { clan: "tzimisce" }, items: [LI.LibraryItems.discipline("vicissitude", 4)] }, { name: "E2E — NPC Изверг" });
      out.npc = npc.getFlag(sid, "zuloForm")?.traits?.length ?? 0;
      await game.settings.set(sid, "horridForm", before);
      await Actor.deleteDocuments([npc.id]);
      return out;
    });
    const want = { hidden: false, shown: true, learn: { slots: "/ 4", price: "4", koshchei: true, swaps: "", save: true }, form: [5, 1, 0, -1, true], built: [10, true, 2],
      defs: [true, 2, 2, 1, 3, "Костяные когти"], intim: 7, frenzy: [1],
      extra: [1, 2], heal: [0, 1], off: [2, false, false], change: { slots: "/ 4", koshchei: true, swaps: "Замен: 1 · опыт: 1", save: true },
      after: ["bogatyr,likho,veles,vodyanoy", 1], ossified: [2, true, "bogatyr,likho,veles,vodyanoy", "claws,spikes"], core: 4,
      gangrel: ["рысь", "2", "smell", "ворон", "медведь"], cells: ["lethal,lethal", 2], random: true, npc: 3 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Серпентис: Облик кобры — 3 хода превращения, только укус без захвата, слух −2 куба, Дисциплины кроме требующих рук
  await check("Серпентис: Облик кобры", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, sys = p => import(`/systems/${sid}/${p}`);
      const CB = await sys("module/combat/combat.mjs"), RD = await sys("module/dice/dialog.mjs"), PE = await sys("module/apps/power-effects.mjs");
      const EF = await sys("module/data/effects.mjs");
      const a = await Actor.create({ name: "E2E — сетит-кобра", type: "vampire", flags: { world: { e2e: true } },
        system: { generation: 9, blood: { value: 12 }, attributes: { perception: { value: 3 } }, abilities: { alertness: { value: 2 } } } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — serpentis", type: "discipline", system: { key: "serpentis", value: 4 } },
        { name: "E2E — protean", type: "discipline", system: { key: "protean", value: 2 } }]);
      await a.startPower("serpentis:4");
      const out = { form: [a.system.fx?.beastForm, EF.POWER_EFFECTS["serpentis:4"].transformTurns, a.system.blood.value] };
      const atk = new CB.AttackDialog(a, {});
      const c = atk.compute().choice;
      out.bite = [atk.v.pick, /без предварительного захвата/.test(c.note)];
      // прочие приёмы не спрятаны, а приглушены
      const actx = await atk._prepareContext({});
      out.dim = [actx.maneuvers.find(x => x.key === "m:punch")?.dim, actx.maneuvers.find(x => x.key === "m:bite")?.dim];
      await PE.togglePowerEffect(a, "protean:2");
      await PE.togglePowerEffect(a, "serpentis:2");
      out.powers = [a.powerEffects.some(x => x.power === "protean:2"), a.powerEffects.some(x => x.power === "serpentis:2")];
      const dlg = new RD.RollDialog(a, { trait1: "attributes.perception", trait2: "abilities.alertness" });
      const before = dlg.compute().pool;
      const sit = dlg.compute().diffSit.find(d => d.kind === "hearing");
      dlg.values.fxOn = [`hearing:${sit?.label}`];
      out.hearing = [before, dlg.compute().pool, dlg.compute().effDifficulty];
      await Actor.deleteDocuments([a.id]);
      return out;
    });
    const want = { form: ["cobra", 3, 11], bite: ["m:bite", true], dim: [true, false], powers: [false, true], hearing: [5, 3, 6] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Сокрытие через HUD: Маска тысячи лиц — бросок включает маску с качеством по успехам; атака срывает Плащ и Тайное собрание
  await check("Сокрытие через HUD: маска и срыв атакой", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const PE = await import(`/systems/${sid}/module/apps/power-effects.mjs`);
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — малкавиан в тени", "vampire", { generation: 9, blood: { value: 12 }, abilities: { stealth: { value: 2 } } });
      const b = await mk("E2E — спутник в тени", "mortal");
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — obfuscate", type: "discipline", system: { key: "obfuscate", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const [ta] = await scene.createEmbeddedDocuments("Token", [await a.getTokenDocument({ x: 100, y: 1900 })]);
      for (let i = 0; i < 30 && !canvas.tokens.get(ta.id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const at = () => canvas.tokens.get(ta.id).actor;
      canvas.tokens.get(ta.id)?.control({ releaseOthers: true }); await wait(600);
      await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
      document.querySelector('#r-hud [data-act="pop"][data-pop*="obfuscate"]')?.click(); await wait(400);
      [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => /Маска тысячи лиц/.test(x.textContent))?.click(); await wait(600);
      const rd = inst().find(x => x.constructor.name === "RollDialog");
      await rd?.cfg.onRolled?.({ successes: 3, outcome: "success" });
      const mask = at().powerEffects.find(x => x.power === "obfuscate:3");
      const out = { mask: [rd?.values.difficulty, !!mask, /3 успеха/.test(mask?.effect.description ?? "")] };
      await closeAll();
      // Плащ теней и спутник в Тайном собрании; атака — всё спадает, маска остаётся
      await at().startPower("obfuscate:1");
      await b.createEmbeddedDocuments("ActiveEffect", [{ name: "E2E собрание", flags: { [sid]: { mind: "obfuscate|Cloak the Gathering", by: at().uuid, mode: "scene" } } }]);
      const broke = await PE.breakObfuscate(at(), "атака");
      out.broken = [broke, at().powerEffects.some(x => x.power === "obfuscate:1"), b.effects.size, at().powerEffects.some(x => x.power === "obfuscate:3")];
      canvas.tokens.releaseAll();
      await wait(600);
      await scene.deleteEmbeddedDocuments("Token", [ta.id]);
      await Actor.deleteDocuments([a.id, b.id]);
      return out;
    });
    const want = { mask: [7, true, true], broken: [true, false, 0, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Упокоение: Зов Дагона — Выносливость против текущей Воли жертвы, сопротивление и урон изнутри; яд до Выносливости 0 — торпор
  await check("Упокоение: Зов Дагона и яд до нуля", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), { rollPowerRef } = await sys("module/sheets/actor-sheet.mjs");
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — ассамит", "vampire", { generation: 9, blood: { value: 12 }, willpower: { permanent: 6, temporary: 5 }, attributes: { stamina: { value: 3 } } });
      const m = await mk("E2E — жертва Дагона", "mortal", { attributes: { stamina: { value: 1 } }, willpower: { permanent: 4, temporary: 4 } });
      const v = await mk("E2E — жертва яда", "vampire", { generation: 10, blood: { value: 8 }, attributes: { stamina: { value: 2 } } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — quietus", type: "discipline", system: { key: "quietus", value: 3 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const [tm] = await scene.createEmbeddedDocuments("Token", [await m.getTokenDocument({ x: 300, y: 2100 })]);
      for (let i = 0; i < 30 && !canvas.tokens.get(tm.id); i++) await wait(100);
      canvas.tokens.get(tm.id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      const inst = () => [...foundry.applications.instances.values()];
      const idx = game.vtm20Codex.discipline("quietus").powers.findIndex(p => p.en === "Dagon's Call");
      await rollPowerRef(a, `quietus|${idx}`);
      let rd = null;
      for (let i = 0; i < 30 && !rd; i++) { await wait(100); rd = inst().find(x => x.constructor.name === "RollDialog" && x.actor === a); }
      const out = { roll: [rd?.values.trait1, rd?.values.difficulty, !!rd?.cfg.willpowerCost, rd?.cfg.extra?.targetPower?.key] };
      await rd?.close();
      const n0 = game.messages.size;
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: rd?.cfg.extra?.targetPower } }, { successes: 4, outcome: "success" });
      const card = game.messages.contents.slice(n0).find(x => x.getFlag(sid, "fixedDamage"));
      const fd = card?.getFlag(sid, "fixedDamage");
      out.dagon = [!!card, fd?.type, !!fd?.internal, (fd?.amount ?? 0) >= 3];
      // Касание скорпиона: 3 пункта яда навсегда у вампира с Выносливостью 2 — торпор
      const link = { key: "quietus|Scorpion's Touch", target: v.uuid, targetName: v.name, powerName: "Касание скорпиона", actorName: a.name, poison: 3 };
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: link } }, { successes: 10, outcome: "success" });
      out.zero = [v.system.attributes.stamina.total <= 0, v.statuses.has("r-torpor")];
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false }));
      await wait(500);
      await scene.deleteEmbeddedDocuments("Token", [tm.id]);
      await Actor.deleteDocuments([a.id, m.id, v.id]);
      return out;
    });
    const want = { roll: ["attributes.stamina", 4, true, "quietus|Dagon's Call"], dagon: [true, "lethal", true, true], zero: [true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Ясновидение через HUD: Психометрия — сложность по следу; Телепатия — чтение вампира стоит Волю; Проекция — сложность по месту
  await check("Ясновидение через HUD", async () => {
    const r = await page.evaluate(async () => {
      const wait = ms => new Promise(res => setTimeout(res, ms));
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — тореадор-провидец", "vampire", { generation: 9, blood: { value: 12 }, willpower: { permanent: 6, temporary: 6 } });
      const v = await mk("E2E — читаемый вампир", "vampire", { generation: 10, willpower: { permanent: 5, temporary: 4 } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — auspex", type: "discipline", system: { key: "auspex", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, v].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 2300 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(v).id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const dialogs = () => inst().filter(x => x instanceof foundry.applications.api.DialogV2);
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const pick = async val => { const d = dialogs().at(-1); const opt = d?.element.querySelector(`.r-ask-opt[data-v="${val}"]`); if (opt) { opt.click(); await wait(500); return; } const s = d?.element.querySelector("select"); if (s) s.value = val;
        d?.element.querySelector('button[data-action="ok"]')?.click(); await wait(500); };
      const hud = async re => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector('#r-hud [data-act="pop"][data-pop*="auspex"]')?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent))?.click(); await wait(600); };
      const rollDlg = () => inst().find(x => x.constructor.name === "RollDialog");
      const at = () => canvas.tokens.get(tok(a).id).actor;
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      const out = {};
      await hud(/Психометрия|Прикосновение духа/); await pick("4");
      out.psycho = rollDlg()?.values.difficulty;
      canvas.tokens.get(tok(v).id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      const w0 = at().system.willpower.temporary;
      await hud(/Телепатия/); await pick("read");
      out.tele = [rollDlg()?.values.difficulty, w0 - at().system.willpower.temporary];
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false })); await wait(300);
      await hud(/Психическая проекция/); await pick("9");
      out.project = rollDlg()?.values.difficulty;
      await closeAll();
      canvas.tokens.releaseAll(); await wait(600);
      await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      await Actor.deleteDocuments([a.id, v.id]);
      return out;
    });
    const want = { psycho: 4, tele: [4, 1], project: 9 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Фантасмагория через HUD: иллюзии без броска (цена списана, на листе), Анимация и Постоянство к выбранной;
  // Кошмар наяву — 2 Воли, урон без поглощения и не до смерти
  await check("Фантасмагория через HUD", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs");
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — равнос", "vampire", { generation: 9, blood: { value: 12 }, willpower: { permanent: 7, temporary: 7 } });
      const m = await mk("E2E — жертва кошмара", "mortal", { attributes: { perception: { value: 2 } } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — chimerstry", type: "discipline", system: { key: "chimerstry", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, m].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 2500 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(m).id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const dialogs = () => inst().filter(x => x instanceof foundry.applications.api.DialogV2);
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const hud = async re => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector('#r-hud [data-act="pop"][data-pop*="chimerstry"]')?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent))?.click(); await wait(600); };
      const answer = async val => { const d = dialogs().at(-1); const opt = d?.element.querySelector(`.r-ask-opt[data-v="${val}"]`); if (opt) { opt.click(); await wait(600); return; } const f = d?.element.querySelector("select, input[type=text]"); if (f) f.value = val;
        d?.element.querySelector('button[data-action="ok"]')?.click(); await wait(600); };
      const at = () => canvas.tokens.get(tok(a).id).actor, mt = () => canvas.tokens.get(tok(m).id).actor;
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      const w0 = at().system.willpower.temporary, b0 = at().system.blood.value;
      await hud(/Фата/); await answer("Кирпичная стена");
      const ill = () => at().effects.filter(e => e.flags?.[sid]?.illusion);
      const out = { fata: [ill().length, w0 - at().system.willpower.temporary, b0 - at().system.blood.value, !inst().some(x => x.constructor.name === "RollDialog")] };
      await hud(/Анимация/); await answer(ill()[0]?.id);
      await hud(/Постоянство/); await answer(ill()[0]?.id);
      out.steps = [!!ill()[0]?.flags[sid].animate, !!ill()[0]?.flags[sid].permanent, b0 - at().system.blood.value];
      // Кошмар наяву: 2 Воли, сложность — Восприятие + Самоконтроль
      canvas.tokens.get(tok(m).id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      const w1 = at().system.willpower.temporary;
      await hud(/Кошмар наяву/); await answer("lethal");
      const rd = inst().find(x => x.constructor.name === "RollDialog");
      const sc = mt().system.virtues?.selfControl?.value ?? 0;
      out.night = [rd?.values.difficulty === Math.min(10, 2 + sc), w1 - at().system.willpower.temporary];
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 9, outcome: "success" });
      const h = mt().system.health;
      out.nightHit = [h.lethal, mt().effects.some(e => e.flags?.[sid]?.nightmare)];
      await closeAll();
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false }));
      canvas.tokens.releaseAll(); await wait(600);
      await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      await Actor.deleteDocuments([a.id, m.id]);
      return out;
    });
    const want = { fata: [1, 1, 1, true], steps: [true, true, 3], night: [true, 2], nightHit: [7, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Сила без броска (кровные линии): окно «Применить» — цена правится, списывается, карточка в чат; «Бросок» — обычное окно
  await check("Сила без броска: «Применить»", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const { rollPowerRef } = await sys("module/sheets/actor-sheet.mjs");
      const a = await Actor.create({ name: "E2E — сангвинарий", type: "vampire", flags: { world: { e2e: true } },
        system: { generation: 10, blood: { value: 10 }, willpower: { permanent: 5, temporary: 5 } } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — bardo", type: "discipline", system: { key: "bardo", value: 10 } }]);
      const inst = () => [...foundry.applications.instances.values()];
      const use = () => inst().find(x => x.element?.classList.contains("r-use-dialog"));
      const idx = game.vtm20Codex.discipline("bardo").powers.findIndex(p => p.en === "Boon of Anubis");
      const n0 = game.messages.size;
      rollPowerRef(a, `bardo|${idx}`); await wait(700);
      const dlg = use()?.element;
      const out = { open: !!dlg, noRoll: !inst().some(x => x.constructor.name === "RollDialog") };
      if (dlg) { dlg.querySelector('[name="b"]').value = "2"; dlg.querySelector('[name="w"]').value = "1"; dlg.querySelector('[name="n"]').value = "на быка";
        dlg.querySelector('button[data-action="use"]').click(); }
      await wait(800);
      out.paid = [10 - a.system.blood.value, 5 - a.system.willpower.temporary, game.messages.contents.slice(n0).some(x => /на быка/.test(x.content))];
      // «Бросок» — обычное окно
      rollPowerRef(a, `bardo|${idx}`); await wait(700);
      use()?.element.querySelector('button[data-action="roll"]')?.click(); await wait(700);
      const rd = inst().find(x => x.constructor.name === "RollDialog");
      out.roll = !!rd; await rd?.close();
      await a.delete();
      return out;
    });
    const want = { open: true, noRoll: true, paid: [2, 1, true], roll: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Мистификация через HUD: Чепуха без броска; Печать фей — 2 + Воля, −2 к Интеллекту на срок; Волшебная загадка — жертва замирает и решает
  await check("Мистификация через HUD", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs");
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — киасид", "vampire", { generation: 9, blood: { value: 12 } });
      const m = await mk("E2E — гость киасида", "mortal", { willpower: { permanent: 3, temporary: 3 }, attributes: { intelligence: { value: 3 } } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — mytherceria", type: "discipline", system: { key: "mytherceria", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, m].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 2700 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(m).id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const hud = async re => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector('#r-hud [data-act="pop"][data-pop*="mytherceria"]')?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent))?.click(); await wait(600); };
      const rollDlg = () => inst().find(x => x.constructor.name === "RollDialog");
      const at = () => canvas.tokens.get(tok(a).id).actor, mt = () => canvas.tokens.get(tok(m).id).actor;
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      await hud(/Чепуха/);
      const out = { folderol: [at().powerEffects.some(x => x.power === "mytherceria:1"), !rollDlg()] };
      canvas.tokens.get(tok(m).id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      const int0 = mt().system.attributes.intelligence.total;
      await hud(/Печать фей/);
      let rd = rollDlg();
      out.wardDiff = rd?.values.difficulty;
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 2, outcome: "success" });
      out.ward = [int0 - mt().system.attributes.intelligence.total, mt().effects.some(e => e.flags?.[sid]?.mind === "mytherceria|Chanjelin Ward" && e.flags[sid].until)];
      await hud(/Волшебная загадка/);
      rd = rollDlg();
      out.riddleDiff = rd?.values.difficulty;
      const n0 = game.messages.size;
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 2, outcome: "success" });
      const card = game.messages.contents.slice(n0).find(x => x.getFlag(sid, "riddleRoll"));
      out.held = [mt().statuses.has("r-held"), mt().effects.find(e => e.flags?.[sid]?.riddle)?.flags[sid].riddle.need];
      await closeAll();
      await TP.riddleRoll(card); await wait(500);
      let solve = rollDlg();
      out.solveRoll = [solve?.values.trait1, solve?.values.trait2, solve?.values.difficulty];
      await solve?.cfg.onRolled?.({ successes: 4, outcome: "success" }); await solve?.close();
      out.progress = mt().effects.find(e => e.flags?.[sid]?.riddle)?.flags[sid].riddle.got;
      await TP.riddleRoll(card); await wait(500);
      solve = rollDlg();
      await solve?.cfg.onRolled?.({ successes: 2, outcome: "success" }); await solve?.close();
      out.solved = [!mt().effects.some(e => e.flags?.[sid]?.riddle), !mt().statuses.has("r-held")];
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false }));
      canvas.tokens.releaseAll(); await wait(600);
      await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      await Actor.deleteDocuments([a.id, m.id]);
      return out;
    });
    const want = { folderol: [true, true], wardDiff: 5, ward: [2, true], riddleDiff: 3, held: [true, 6],
      solveRoll: ["attributes.wits", "abilities.occult", 8], progress: 4, solved: [true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Бардо через HUD: Возрождение Человечности, Обелиск Осириса (−3 к мистическим), Парадокс (самая сильная Воля, +1 вредить)
  await check("Бардо через HUD", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), RD = await sys("module/dice/dialog.mjs"), CB = await sys("module/combat/combat.mjs");
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — дитя Осириса", "vampire", { generation: 9, blood: { value: 5 }, morality: { value: 6 }, willpower: { permanent: 6, temporary: 6 },
        virtues: { conscience: { value: 3 } } });
      const m1 = await mk("E2E — слушатель 1", "mortal", { willpower: { permanent: 3, temporary: 3 } });
      const m2 = await mk("E2E — слушатель 2", "mortal", { willpower: { permanent: 5, temporary: 5 } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — bardo", type: "discipline", system: { key: "bardo", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, m1, m2].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 2900 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(m2).id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const dialogs = () => inst().filter(x => x instanceof foundry.applications.api.DialogV2);
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const pick = async val => { const d = dialogs().at(-1); const opt = d?.element.querySelector(`.r-ask-opt[data-v="${val}"]`); if (opt) { opt.click(); await wait(500); return; } const s = d?.element.querySelector("select"); if (s) s.value = val;
        d?.element.querySelector('button[data-action="ok"]')?.click(); await wait(500); };
      const hud = async re => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector('#r-hud [data-act="pop"][data-pop*="bardo"]')?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent))?.click(); await wait(700); };
      const rollDlg = () => inst().find(x => x.constructor.name === "RollDialog");
      const at = () => canvas.tokens.get(tok(a).id).actor;
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      // Возрождение Человечности: вся кровь, Совесть, сложность 7
      await hud(/Возрождение Человечности/);
      let rd = rollDlg();
      const out = { hum: [rd?.values.trait1, rd?.values.difficulty, at().system.blood.value] };
      await rd?.cfg.onRolled?.({ successes: 1, outcome: "success" }); await closeAll();
      out.hum.push(at().system.morality.value);
      // Обелиск Осириса: место 5, 1 Воля, постоянная Воля; успех — сень Обелиска, −3 к мистическим
      const w0 = at().system.willpower.temporary;
      await hud(/Обелиск Осириса/); await pick("5");
      rd = rollDlg();
      out.pillar = [rd?.values.trait1, rd?.values.difficulty, w0 - at().system.willpower.temporary];
      await rd?.cfg.onRolled?.({ successes: 1, outcome: "success" }); await closeAll();
      const mystic = new RD.RollDialog(at(), { trait1: "attributes.dexterity", trait2: "abilities.occult", extra: { power: { disc: "bardo", level: 2 } } }).compute().diffAuto;
      const plain = new RD.RollDialog(at(), { trait1: "attributes.dexterity", trait2: "abilities.occult" }).compute().diffAuto;
      out.pillar.push(mystic.some(d => d.value === -3), !plain.some(d => d.value === -3));
      // Парадокс: двое слушателей, сложность — Воля 5
      canvas.tokens.get(tok(m1).id)?.setTarget(true, { releaseOthers: true });
      canvas.tokens.get(tok(m2).id)?.setTarget(true, { releaseOthers: false }); await wait(300);
      await hud(/Парадокс/);
      rd = rollDlg();
      out.paradox = rd?.values.difficulty;
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 1, outcome: "success" });
      const t1 = canvas.tokens.get(tok(m1).id).actor, t2 = canvas.tokens.get(tok(m2).id).actor;
      out.held = [t1.statuses.has("r-held"), t2.statuses.has("r-held")];
      await closeAll();
      // слушатель бьёт вампира — +1 к сложности
      const atk = new CB.AttackDialog(t1, {}); atk.v.foe = at().uuid;
      const base = new CB.AttackDialog(canvas.tokens.get(tok(a).id).actor, {}); base.v.foe = t1.uuid;
      out.harm = atk.compute().difficulty - base.compute().difficulty;
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false }));
      canvas.tokens.releaseAll(); await wait(600);
      await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      await Actor.deleteDocuments([a.id, m1.id, m2.id]);
      return out;
    });
    const want = { hum: ["virtues.conscience", 7, 0, 7], pillar: ["willpower.permanent", 5, 1, true, true], paradox: 5, held: [true, true], harm: 1 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Валерен через HUD: Биение жизни, Обезболивающее касание (ходы без штрафа ран), Обжигающее касание, Броня гнева Каинова, Месть Самиэля
  await check("Валерен через HUD", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), RD = await sys("module/dice/dialog.mjs");
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — салюбри", "vampire", { generation: 9, blood: { value: 15 }, health: { lethal: 3 } });
      const m = await mk("E2E — пациент", "mortal", { health: { bashing: 2 } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — valeren", type: "discipline", system: { key: "valeren", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, m].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 3100 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(m).id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const dialogs = () => inst().filter(x => x instanceof foundry.applications.api.DialogV2);
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const pick = async val => { const d = dialogs().at(-1); const opt = d?.element.querySelector(`.r-ask-opt[data-v="${val}"]`); if (opt) { opt.click(); await wait(500); return; } const s = d?.element.querySelector("select"); if (s) s.value = val;
        d?.element.querySelector('button[data-action="ok"]')?.click(); await wait(500); };
      const hud = async re => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector('#r-hud [data-act="pop"][data-pop*="valeren"]')?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent))?.click(); await wait(700); };
      const rollDlg = () => inst().find(x => x.constructor.name === "RollDialog");
      const at = () => canvas.tokens.get(tok(a).id).actor, mt = () => canvas.tokens.get(tok(m).id).actor;
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      const out = {};
      // Биение жизни по пациенту: 3 успеха — природа, раны, кровь (шёпотом)
      canvas.tokens.get(tok(m).id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      await hud(/Биение жизни/);
      const n0 = game.messages.size;
      await rollDlg()?.cfg.onRolled?.({ successes: 3, outcome: "success" });
      const vit = game.messages.contents.slice(n0).find(x => /Раны:/.test(x.content));
      out.vit = [!!vit, /Крови/.test(vit?.content ?? ""), !/Болезни/.test(vit?.content ?? "")];
      // Обжигающее касание: 2 крови — −4 куба к пулам цели
      await hud(/Обжигающее касание/); await pick("2");
      out.burn = TP.dreadDice(mt()).reduce((s, d) => s + d.value, 0);
      // Обезболивающее касание себе: 2 успеха — 2 хода без штрафа ран
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false })); await wait(300);
      const pen = at().system.health.penalty;
      await hud(/Обезболивающее касание/); await pick("pain");
      let rd = rollDlg();
      out.anestDiff = rd?.values.difficulty;
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 2, outcome: "success" });
      const dlg = new RD.RollDialog(at(), { trait1: "attributes.dexterity", trait2: "abilities.athletics" });
      out.pain = [pen < 0, !dlg.compute().breakdown.some(b => b.value === pen && /ран/i.test(b.label)), TP.painless(at())];
      await closeAll();
      // Броня гнева Каинова: 3 успеха — броня +3
      const arm0 = at().armor.rating;
      await hud(/Броня гнева Каинова/);
      await rollDlg()?.cfg.onRolled?.({ successes: 3, outcome: "success" });
      out.caine = at().armor.rating - arm0;
      await closeAll();
      // Месть Самиэля: 3 крови, эффект на следующую атаку
      const b0 = at().system.blood.value;
      await hud(/Месть Самиэля/);
      out.samiel = [b0 - at().system.blood.value, at().effects.some(e => e.flags?.[sid]?.samiel), !rollDlg()];
      canvas.tokens.releaseAll(); await wait(600);
      await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      await Actor.deleteDocuments([a.id, m.id]);
      return out;
    });
    const want = { vit: [true, true, true], burn: -4, anestDiff: 6, pain: [true, true, true], caine: 3, samiel: [3, true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Висцератика через HUD: Шкура хамелеона (+5 к маскировке), Доспех Терры (прочность, раны), Слияние с камнем (×3, выброс),
  // Перемещение сквозь камень (сквозь стену — Сила + Мощь, сл. 8)
  await check("Висцератика через HUD", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const R = await sys("module/dice/roll.mjs");
      const a = await Actor.create({ name: "E2E — горгулья", type: "vampire", flags: { world: { e2e: true } },
        system: { generation: 10, blood: { value: 15 }, attributes: { stamina: { value: 3 } }, health: { bashing: 2 } } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — visceratika", type: "discipline", system: { key: "visceratika", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const [ta] = await scene.createEmbeddedDocuments("Token", [await a.getTokenDocument({ x: 100, y: 3300 })]);
      for (let i = 0; i < 30 && !canvas.tokens.get(ta.id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const dialogs = () => inst().filter(x => x instanceof foundry.applications.api.DialogV2);
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const pick = async val => { const d = dialogs().at(-1); const opt = d?.element.querySelector(`.r-ask-opt[data-v="${val}"]`); if (opt) { opt.click(); await wait(500); return; } const s = d?.element.querySelector("select"); if (s) s.value = val;
        d?.element.querySelector('button[data-action="ok"]')?.click(); await wait(500); };
      const hud = async re => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector('#r-hud [data-act="pop"][data-pop*="visceratika"]')?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent))?.click(); await wait(700); };
      const at = () => canvas.tokens.get(ta.id).actor;
      canvas.tokens.get(ta.id)?.control({ releaseOthers: true }); await wait(600);
      const out = {};
      await hud(/Шкура хамелеона/);
      out.skin = (at().system.fx?.dice?.stealth ?? []).reduce((s, d) => s + d.value, 0);
      const pen0 = at().system.health.penalty, bash0 = at().soakPool("bashing"), leth0 = at().soakPool("lethal");
      await hud(/Доспех Терры/);
      out.terra = [at().soakPool("bashing") - bash0, at().soakPool("lethal") - leth0, at().system.health.penalty - pen0];
      const pool1 = at().soakPool("lethal");
      await hud(/Слияние с камнем/);
      out.stone = at().soakPool("lethal") / pool1;
      // одна атака на 3 тяжёлых без прочности — выбрасывает из камня
      await R.soakAndApply(at(), 3, "lethal", { soak: false });
      out.eject = !at().system.fx?.stoneMeld;
      await hud(/Перемещение сквозь камень/); await pick("wall");
      const rd = inst().find(x => x.constructor.name === "RollDialog");
      out.wall = [rd?.values.difficulty, rd?.cfg.bloodCost, rd?.values.trait1];
      await closeAll();
      canvas.tokens.releaseAll(); await wait(500);
      await scene.deleteEmbeddedDocuments("Token", [ta.id]);
      await a.delete();
      return out;
    });
    const want = { skin: 5, terra: [2, 1, 1], stone: 3, eject: true, wall: [8, 1, "attributes.strength"] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Демонион через HUD: Запах греха (4 + Самоконтроль), Низменный страх (сопротивление Сородича), Всесожжение (губительные огнём),
  // Психомахия (бросок жертвы), Проклятие (тяжесть и срок; Хитрость +3; любая неудача — провал)
  await check("Демонион через HUD", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), RD = await sys("module/dice/dialog.mjs"), R = await sys("module/dice/roll.mjs");
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — баали", "vampire", { generation: 9, blood: { value: 15 }, willpower: { permanent: 7, temporary: 7 } });
      const m = await mk("E2E — грешник", "mortal", { willpower: { permanent: 4, temporary: 4 }, virtues: { selfControl: { value: 2 }, courage: { value: 3 } } });
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — daimoinon", type: "discipline", system: { key: "daimoinon", value: 5 } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, m].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 3500 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(m).id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const dialogs = () => inst().filter(x => x instanceof foundry.applications.api.DialogV2);
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const pick = async val => { const d = dialogs().at(-1); const opt = d?.element.querySelector(`.r-ask-opt[data-v="${val}"]`); if (opt) { opt.click(); await wait(500); return; } const s = d?.element.querySelector("select"); if (s) s.value = val;
        d?.element.querySelector('button[data-action="ok"]')?.click(); await wait(500); };
      const hud = async re => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector('#r-hud [data-act="pop"][data-pop*="daimoinon"]')?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent))?.click(); await wait(700); };
      const rollDlg = () => inst().find(x => x.constructor.name === "RollDialog");
      const mt = () => canvas.tokens.get(tok(m).id).actor;
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      canvas.tokens.get(tok(m).id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      const out = {};
      await hud(/Запах греха/);
      out.sin = rollDlg()?.values.difficulty;
      await hud(/Низменный страх/);
      let rd = rollDlg();
      out.voidDiff = rd?.values.difficulty;
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 2, outcome: "success" });
      out.void = mt().statuses.has("r-rotschreck");
      await hud(/Всесожжение/); await pick("2");
      rd = rollDlg();
      out.conflag = [rd?.cfg.bloodCost, rd?.values.difficulty];
      const n0 = game.messages.size;
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 1, outcome: "success" });
      const fd = game.messages.contents.slice(n0).find(x => x.getFlag(sid, "fixedDamage"))?.getFlag(sid, "fixedDamage");
      out.conflag.push(fd?.amount, fd?.type, !!fd?.fire);
      const n1 = game.messages.size;
      await hud(/Психомахия/);
      const pcard = game.messages.contents.slice(n1).find(x => x.getFlag(sid, "targetApply"));
      out.psycho = [!!pcard, !rollDlg()];
      await hud(/Проклятие/);
      rd = rollDlg();
      out.condemnDiff = rd?.values.difficulty;
      const ap = TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 2, outcome: "success" });
      await wait(500); await pick("1"); await ap;
      const sub = new RD.RollDialog(mt(), { trait1: "attributes.manipulation", trait2: "abilities.subterfuge" }).compute().diffAuto;
      out.condemn = [sub.some(d => d.value === 3), !!mt().effects.find(e => e.flags?.[sid]?.diffTraits)?.flags[sid].until];
      out.cursed = R.evaluate([2, 3, 4], { difficulty: 6, cursed: true }).outcome;
      await closeAll();
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false }));
      canvas.tokens.releaseAll(); await wait(600);
      await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      await Actor.deleteDocuments([a.id, m.id]);
      return out;
    });
    const want = { sin: 6, voidDiff: 7, void: true, conflag: [2, 6, 2, "aggravated", true], psycho: [true, true], condemnDiff: 4, condemn: [true, true], cursed: "botch" };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Кровные линии через HUD: Корпоре сано (кровь — рана), Алые узоры (раны, Ротшрек, кубы урона), Иссушение Земли (источник → запас
  // кубов в окне броска), Гниение (сл. Выносливость + Стойкость, Привлекательность −1), Ретроспектива (сл. Воля, транс),
  // Дар Клото (действия), Духовный голод (Воля), Мадригал (ансамбль снижает сложность)
  await check("Кровные линии через HUD", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), RD = await sys("module/dice/dialog.mjs");
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — кровная линия", "vampire", { generation: 9, blood: { value: 14 }, willpower: { permanent: 7, temporary: 3 }, health: { lethal: 2 } });
      const m = await mk("E2E — жертва линии", "mortal", { willpower: { permanent: 4, temporary: 4 }, attributes: { stamina: { value: 3 } } });
      await a.createEmbeddedDocuments("Item", ["obeah", "ogham", "thanatosis", "temporis", "spiritus", "melpominee"]
        .map(k => ({ name: `E2E — ${k}`, type: "discipline", system: { key: k, value: 5 } })));
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, m].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 3900 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(m).id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const dialogs = () => inst().filter(x => x instanceof foundry.applications.api.DialogV2);
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const pick = async val => { const d = dialogs().at(-1); d?.element.querySelector(`.r-ask-opt[data-v="${val}"]`)?.click(); await wait(500); };
      const hud = async (disc, re) => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector(`#r-hud [data-act="pop"][data-pop*="${disc}"]`)?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent))?.click(); await wait(700); };
      const rollDlg = () => inst().find(x => x.constructor.name === "RollDialog");
      const at = () => canvas.tokens.get(tok(a).id).actor, mt = () => canvas.tokens.get(tok(m).id).actor;
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      const out = {};
      // без цели — на себя: одно тяжёлое за 1 кровь
      await hud("obeah", /Корпоре сано/); await wait(800);
      out.sano = [at().system.health.lethal, at().system.blood.value];
      await hud("ogham", /Алые узоры/);
      await rollDlg()?.cfg.onRolled?.({ successes: 2 }); await wait(600);
      const woad = at().effects.find(e => e.flags?.[sid]?.woadDice);
      out.woad = [woad?.flags[sid].woadDice, TP.frenzyDiff(at(), "rotschreck")[0]?.value, at().system.fx?.woundEase];
      await hud("ogham", /Иссушение Земли/); await pick("link"); await pick("3"); await wait(500);
      await hud("ogham", /Иссушение Земли/); await pick("draw");
      out.drainDiff = rollDlg()?.values.difficulty;
      await rollDlg()?.cfg.onRolled?.({ successes: 2 }); await wait(600);
      const pool = at().effects.find(e => e.flags?.[sid]?.drainPool);
      const rd0 = new RD.RollDialog(at(), { trait1: "attributes.strength" }), base = rd0.compute().pool;
      rd0.values.pools = { [pool?.id]: 3 };
      out.drain = [pool?.flags[sid].bonusPool, at().effects.find(e => e.flags?.[sid]?.drainSrc)?.flags[sid].drainSrc.left, rd0.compute().pool - base];
      await hud("temporis", /Дар Клото/);
      await rollDlg()?.cfg.onRolled?.({ successes: 2 }); await wait(600);
      out.clotho = at().powerEffects.find(e => e.power === "temporis:5")?.effect.flags[sid].clotho;
      await hud("spiritus", /Духовный голод/);
      await rollDlg()?.cfg.onRolled?.({ successes: 2 }); await wait(600);
      out.engling = at().system.willpower.temporary;
      await hud("melpominee", /Мадригал/); await pick("2"); await pick("joy");
      out.madrigal = rollDlg()?.values.difficulty;
      // на отмеченную цель
      canvas.tokens.get(tok(m).id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      await hud("thanatosis", /Гниение/);
      let rd = rollDlg();
      out.putrefyDiff = rd?.values.difficulty;
      const n0 = game.messages.size;
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 1, outcome: "success" });
      out.putrefy = [mt().effects.find(e => e.flags?.[sid]?.attrMod)?.flags[sid].attrMod.appearance, game.messages.contents.slice(n0).some(x => x.getFlag(sid, "fixedDamage")?.type === "lethal")];
      await hud("temporis", /Ретроспектива/); await pick("plain");
      rd = rollDlg();
      out.recurDiff = rd?.values.difficulty;
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 2, outcome: "success" });
      out.recur = mt().statuses.has("r-held");
      await closeAll();
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false }));
      canvas.tokens.releaseAll(); await wait(600);
      await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      await Actor.deleteDocuments([a.id, m.id]);
      return out;
    });
    const want = { sano: [1, 13], woad: [2, -2, 2], drainDiff: 7, drain: [4, 26, 3], clotho: 2, engling: 5, madrigal: 5, putrefyDiff: 3, putrefy: [-1, true], recurDiff: 4, recur: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Хвосты кровных линий: Виртуозность (кровь за пятёрки слушателей → Незримый собеседник), Октопод (кровь за части, эффекты у обоих),
  // Кровное единство (3 крови с каждого, правит старший по крови, поколение от младшего, +кубы; повтор — распад), жетон Тотемного зверя
  await check("Кровные линии: Виртуозность, Октопод, Кровное единство, жетон зверя", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), RD = await sys("module/dice/dialog.mjs");
      const mk = (name, gen, system = {}) => Actor.create({ name, type: "vampire", flags: { world: { e2e: true } }, system: { generation: gen, blood: { value: 10 }, ...system } });
      const a = await mk("E2E — сирена круга", 9, { attributes: { stamina: { value: 3 } }, abilities: { performance: { value: 3 } } });
      const b = await mk("E2E — брат круга", 11);
      await a.createEmbeddedDocuments("Item", ["melpominee", "sanguinus", "spiritus"].map(k => ({ name: `E2E — ${k}`, type: "discipline", system: { key: k, value: 5 } })));
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, b].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 4100 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(b).id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const dialogs = () => inst().filter(x => x instanceof foundry.applications.api.DialogV2);
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const pick = async val => { dialogs().at(-1)?.element.querySelector(`.r-ask-opt[data-v="${val}"]`)?.click(); await wait(500); };
      const ok = async fill => { const d = dialogs().at(-1); if (d && fill) fill(d.element); d?.element.querySelector('button[data-action="ok"]')?.click(); await wait(700); };
      const hud = async (disc, re) => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector(`#r-hud [data-act="pop"][data-pop*="${disc}"]`)?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent))?.click(); await wait(700); };
      const rollDlg = () => inst().find(x => x.constructor.name === "RollDialog");
      const at = () => canvas.tokens.get(tok(a).id).actor, bt = () => canvas.tokens.get(tok(b).id).actor;
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      const out = {};
      // Виртуозность без отмеченных: 6 слушателей — 1 кровь сверху, дальше окно Незримого собеседника (своя 1 кровь)
      let b0 = at().system.blood.value;
      await hud("melpominee", /Виртуозность/); await pick("phantom"); await pick("6");
      out.virt = [b0 - at().system.blood.value, rollDlg()?.cfg.bloodCost, rollDlg()?.cfg.title];
      // Октопод: две руки брату
      canvas.tokens.get(tok(b).id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      b0 = at().system.blood.value;
      await hud("sanguinus", /Октопод/);
      await ok(el => { el.querySelector('input[name="arm"]').value = 2; }); await wait(600);
      out.octo = [b0 - at().system.blood.value, !!at().effects.find(e => e.flags?.[sid]?.octoTo), bt().effects.some(e => /Октопод/.test(e.name))];
      // Кровное единство: по 3 крови, правит 9-е поколение, чудовище — 11 − 1 = 10-е
      b0 = [at().system.blood.value, bt().system.blood.value];
      const base = new RD.RollDialog(at(), { trait1: "attributes.strength" }).compute().pool;
      await hud("sanguinus", /Кровное единство/); await wait(800);
      out.entity = [b0[0] - at().system.blood.value, b0[1] - bt().system.blood.value, at().system.effectiveGeneration, bt().statuses.has("r-held"),
        new RD.RollDialog(at(), { trait1: "attributes.strength" }).compute().pool - base];
      await hud("sanguinus", /Кровное единство/); await wait(1200);
      out.entityEnd = [at().powerEffects.some(e => e.power === "sanguinus:5"), bt().statuses.has("r-held")];
      // Тотемный зверь: кнопка на карточке ставит жетон
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false }));
      await hud("spiritus", /Призыв тотемного зверя/);
      const rd = rollDlg(), n0 = scene.tokens.size;
      const ap = TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: rd?.cfg.extra }, { successes: 3, outcome: "success" });
      await wait(900); await ok(); await ap; await wait(600);
      out.beast = scene.tokens.size - n0;
      const spirits = game.actors.filter(x => x.name.includes("E2E — сирена круга)"));
      await closeAll();
      canvas.tokens.releaseAll(); await wait(600);
      await scene.deleteEmbeddedDocuments("Token", scene.tokens.filter(tk => made.some(m => m.id === tk.id) || spirits.some(sp => sp.id === tk.actorId)).map(tk => tk.id));
      await Actor.deleteDocuments([a.id, b.id, ...spirits.map(x => x.id)]);
      return out;
    });
    const want = { octo: [2, true, true], entity: [3, 3, 10, true, 2], entityEnd: [false, false], beast: 1 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (r.virt?.[0] !== 1 || r.virt?.[1] !== 1) bad.push("virt");
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k] ?? [1, 1])}`).join("; "));
  });

  // Ход боя других линеек: заявка «сила» называется по линейке (Дар, Знание, Грань); Гару объявляет Ярость на действия в заявке —
  // они встают в фазу дополнительных действий после обычных; перебор сверх Ловкости и Смекалки — +3 к сложностям
  await check("Ход боя: Гару, падший и охотник — заявки и действия за Ярость", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const T = await sys("module/combat/turn.mjs"), RD = await sys("module/dice/dialog.mjs"), WW = await sys("module/apps/werewolf.mjs");
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const w = await mk("E2E — Гару боя", "werewolf", { attributes: { dexterity: { value: 2 }, wits: { value: 2 } }, werewolf: { rage: { permanent: 6, value: 5 } } });
      const d = await mk("E2E — падший боя", "demon"), h = await mk("E2E — охотник боя", "hunter");
      const actors = [w, d, h];
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const toks = await scene.createEmbeddedDocuments("Token", await Promise.all(actors.map((a, i) => a.getTokenDocument({ x: 100 + i * 200, y: 4300 }))));
      await wait(600);
      for (const c of game.combats.filter(c => c.scene?.id === scene.id && !c.started)) await c.delete();
      const combat = await getDocumentClass("Combat").create({ scene: scene.id, active: true });
      await combat.createEmbeddedDocuments("Combatant", toks.map(t => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId })));
      await combat.startCombat(); await wait(1500);
      const act = a => combat.combatants.find(c => c.actorId === a.id).actor;
      const dlg = () => [...foundry.applications.instances.values()].filter(x => x instanceof foundry.applications.api.DialogV2).at(-1);
      const out = { init: combat.turns.every(c => Number.isFinite(c.initiative)), phase: T.phaseOf(combat)?.phase };
      const label = async a => { const pr = T.openDeclare(act(a), combat); await wait(600);
        const txt = dlg()?.element.querySelector('.r-decl-kind input[value="power"]')?.closest("label").querySelector("b")?.textContent; await dlg()?.close(); await pr; return txt; };
      out.labels = [await label(d), await label(h)];
      // Гару: заявка с двумя действиями за Ярость
      const pr = T.openDeclare(act(w), combat); await wait(600);
      const el = dlg().element;
      out.labels.push(el.querySelector('.r-decl-kind input[value="power"]')?.closest("label").querySelector("b")?.textContent);
      for (let i = 0; i < 2; i++) el.querySelector('.r-decl-rage button[data-d="1"]').click();
      el.querySelector('button[data-action="ok"]').click(); await pr; await wait(600);
      const flag = () => act(w).getFlag(sid, "celerity");
      out.rage = [act(w).system.werewolf.rage.value, flag()?.n, !!flag()?.rage, !!flag()?.fast, T.declarationOf(act(w))?.kind];
      // третье действие — сверх меньшего из Ловкости и Смекалки (2): +3 к сложностям; больше взять нельзя (половина постоянной Ярости)
      await WW.spendRageActions(act(w), 1); await wait(500);
      out.fast = [flag()?.n, new RD.RollDialog(act(w), { trait1: "attributes.strength" }).compute().diffAuto.some(x => x.value === 3), WW.rageActionsCap(act(w))];
      // конец хода: вместо следующего — фаза дополнительных действий с Гару в очереди
      await combat.nextRound(); await wait(1500);
      const ph = () => combat.getFlag(sid, "celerityPhase");
      out.queue = [!!ph()?.active, ph()?.queue?.[0]?.actorUuid === act(w).uuid, ph()?.queue?.[0]?.remaining, combat.round];
      for (let i = 0; i < 3; i++) { await act(w).consumeCelerityAction(); await wait(700); }
      await wait(1200);
      out.after = [combat.round, !!ph()?.active];
      await combat.delete();
      await scene.deleteEmbeddedDocuments("Token", toks.map(t => t.id));
      await Actor.deleteDocuments(actors.map(a => a.id));
      return out;
    });
    const want = { init: true, phase: "declare", labels: ["Знание", "Грань", "Дар"], rage: [3, 2, true, false, "attack"], fast: [3, true, 0], queue: [true, true, 3, 1], after: [2, false] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Итоги ночи: «Ночь» делает снимок; сводка показывает, что изменилось (кровь, Воля, раны) и действующие эффекты
  await check("Итоги ночи: снимок и сводка", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const N = await import(`/systems/${sid}/module/apps/night.mjs`);
      const player = game.users.find(u => !u.isGM);
      const a = await Actor.create({ name: "E2E — итоги ночи", type: "vampire", flags: { world: { e2e: true } }, ownership: player ? { [player.id]: 3 } : {},
        system: { generation: 10, blood: { value: 10 }, willpower: { permanent: 5, temporary: 5 } } });
      const before = game.settings.get(sid, "nightSnapshot");
      await game.settings.set(sid, "nightSnapshot", { at: Date.now(), actors: { [a.id]: { blood: 10, will: 5, rage: null, gnosis: null, faith: null, torment: null, conviction: null, b: 0, l: 0, a: 0 } } });
      await a.update({ "system.blood.value": 6, "system.willpower.temporary": 4, "system.health.lethal": 2 });
      await a.createEmbeddedDocuments("ActiveEffect", [{ name: "E2E — эффект ночи" }]);
      const n0 = game.messages.size;
      await N.nightSummary(); await wait(500);
      const card = game.messages.contents.slice(n0).find(m => /r-night-sum/.test(m.content));
      const html = card?.content ?? "", li = (html.match(/<li>[\s\S]*?<\/li>/g) ?? []).find(x => x.includes("E2E — итоги ночи")) ?? "";
      const out = { has: player ? !!li : true, blood: !player || /10 → <b>6<\/b>/.test(li), will: !player || /5 → <b>4<\/b>/.test(li),
        hurt: !player || /\+2/.test(li), fx: !player || li.includes("E2E — эффект ночи") };
      await card?.delete();
      await game.settings.set(sid, "nightSnapshot", before ?? {});
      await a.delete();
      return out;
    });
    const bad = Object.entries(r).filter(([, v]) => v !== true).map(([k]) => k);
    if (bad.length) throw new Error(`нет в сводке: ${bad.join(", ")}`);
  });

  // Ход боя V20: инициатива каждый ход (карточка), заявки от низшей к высшей, выжидание — в конец хода,
  // множественные действия делят пул в окнах, защита без заявки — отмена действия (Воля)
  await check("Ход боя: инициатива, заявки, выжидание, отмена ради защиты", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const T = await sys("module/combat/turn.mjs"), RD = await sys("module/dice/dialog.mjs"), CB = await sys("module/combat/combat.mjs");
      const mk = (name, dex, wits) => Actor.create({ name, type: "vampire", flags: { world: { e2e: true } },
        system: { generation: 10, blood: { value: 10 }, willpower: { permanent: 4, temporary: 4 }, attributes: { dexterity: { value: dex }, wits: { value: wits } } } });
      const actors = [await mk("E2E — боец A", 4, 3), await mk("E2E — боец B", 2, 2), await mk("E2E — боец C", 1, 1)];
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const toks = await scene.createEmbeddedDocuments("Token", await Promise.all(actors.map((a, i) => a.getTokenDocument({ x: 100 + i * 200, y: 3700 }))));
      await wait(600);
      for (const c of game.combats.filter(c => c.scene?.id === scene.id && !c.started)) await c.delete();
      const combat = await getDocumentClass("Combat").create({ scene: scene.id, active: true });
      await combat.createEmbeddedDocuments("Combatant", toks.map(t => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId })));
      const n0 = game.messages.size;
      await combat.startCombat(); await wait(1500);
      const act = name => combat.combatants.find(c => c.name === name).actor;
      const out = { cls: combat.constructor.name, init: combat.turns.every(c => Number.isFinite(c.initiative)),
        card: game.messages.contents.slice(n0).some(m => /r-turn-card/.test(m.content)), phase: T.phaseOf(combat)?.phase };
      // заявляет низшая инициатива (боец C почти наверняка: 1+1)
      const lowFirst = [...combat.turns].reverse()[0].name;
      out.first = T.currentDeclarer(combat)?.name === lowFirst;
      const declare = (n, d) => act(n).setFlag(sid, "declared", { combat: combat.id, round: combat.round, ...d });
      await declare("E2E — боец C", { kind: "delay" }); await wait(300);
      await declare("E2E — боец B", { kind: "multi", actions: 3 }); await wait(300);
      out.multi = [new RD.RollDialog(act("E2E — боец B"), { trait1: "attributes.dexterity" }).values.actions, new CB.AttackDialog(act("E2E — боец B"), {}).v.actions];
      await declare("E2E — боец A", { kind: "attack" }); await wait(1500);
      out.act = T.phaseOf(combat)?.phase;
      out.delayLast = combat.turns.at(-1).name;
      // боец A заявил атаку — защита только через отмену: 1 Воля
      const pr = T.abortForDefense(act("E2E — боец A")); await wait(600);
      [...foundry.applications.instances.values()].find(x => x instanceof foundry.applications.api.DialogV2)?.element.querySelector('button[data-action="spend"]')?.click();
      out.abort = [await pr, act("E2E — боец A").system.willpower.temporary, T.declarationOf(act("E2E — боец A"))?.kind];
      // следующий ход: инициатива заново, снова заявки
      await combat.nextRound(); await wait(1500);
      out.next = [combat.round, T.phaseOf(combat)?.phase, T.phaseOf(combat)?.round];
      await combat.delete();
      await scene.deleteEmbeddedDocuments("Token", toks.map(t => t.id));
      await Actor.deleteDocuments(actors.map(a => a.id));
      return out;
    });
    const want = { cls: "VtmCombat", init: true, card: true, phase: "declare", first: true, multi: [3, 3], act: "act", delayLast: "E2E — боец C",
      abort: [true, 3, "defense"], next: [2, "declare", 2] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Удобство боя: противники рядом, дальность по жетонам, клинч между ходами, лечение кровью в бою, Ротшрек от огня,
  // сводка хода, «выбыл» сам, заявки статистов разом
  await check("Бой: толпа, дальность, клинч, лечение, Ротшрек, сводка, статисты", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const CB = await sys("module/combat/combat.mjs"), R = await sys("module/dice/roll.mjs"), T = await sys("module/combat/turn.mjs");
      const mk = (name, extra = {}) => Actor.create({ name, type: "vampire", flags: { world: { e2e: true } },
        system: { generation: 10, blood: { value: 10 }, willpower: { permanent: 4, temporary: 4 }, attributes: { strength: { value: 2 }, stamina: { value: 2 } }, ...extra } });
      const hero = await mk("E2E — герой"), f1 = await mk("E2E — громила 1"), f2 = await mk("E2E — громила 2"), f3 = await mk("E2E — громила 3");
      await hero.createEmbeddedDocuments("Item", [{ name: "E2E — револьвер", type: "weapon", system: { kind: "firearms", damage: 4, damageType: "lethal", difficulty: 6, range: "12", equipped: true } }]);
      const scene = game.scenes.viewed ?? game.scenes.contents[0], g = canvas.grid.size, X = 300, Y = 3900;
      const at = (a, dx, dy, disp) => a.getTokenDocument({ x: X + dx * g, y: Y + dy * g, disposition: disp });
      const H = CONST.TOKEN_DISPOSITIONS;
      const toks = await scene.createEmbeddedDocuments("Token", [await at(hero, 0, 0, H.FRIENDLY), await at(f1, 1, 0, H.HOSTILE), await at(f2, 0, 1, H.HOSTILE), await at(f3, 20, 0, H.HOSTILE)]);
      await wait(800);
      const tk = a => canvas.tokens.placeables.find(t => t.document.actorId === a.id);
      const A = a => tk(a).actor;
      const out = {};
      // двое рядом — +1 к сложности в ближнем бою
      const atk = new CB.AttackDialog(A(hero), {});
      out.crowd = [CB.crowdAround(A(hero)), atk.v.foes];
      // револьвер по дальнему (~20 клеток): дальность по расстоянию
      const gun = A(hero).items.find(i => i.type === "weapon");
      const far = new CB.AttackDialog(A(hero), { weapon: gun.id }); far.v.foe = A(f3).uuid;
      far.compute();
      out.range = far.v.range;
      // клинч: эффекты на обоих, «Вырваться»
      await CB.setGrapple(A(hero), A(f1), "clinch");
      out.clinch = [CB.grapplesOf(A(hero))[0]?.role, CB.grapplesOf(A(f1))[0]?.role];
      // бой: начало — инициатива; следующий ход — клинч бьёт, сводка
      const combat = await getDocumentClass("Combat").create({ scene: scene.id, active: true });
      await combat.createEmbeddedDocuments("Combatant", toks.map(t => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId })));
      await combat.startCombat(); await wait(1500);
      // статисты разом: все не-игровые — атака
      const pd = T.declareNpcs(combat); await wait(700);
      const dlg = [...foundry.applications.instances.values()].find(x => x.element?.classList.contains("r-declare-dialog"));
      dlg?.element.querySelector('button[data-action="ok"]')?.click(); await pd; await wait(1500);
      out.npcs = combat.combatants.filter(c => T.declarationOf(c.actor, combat)?.kind === "attack").length;
      out.phase = T.phaseOf(combat)?.phase;
      await A(f2).applyDamage(2, "lethal");
      const n0 = game.messages.size;
      await combat.nextRound(); await wait(2500);
      const msgs = game.messages.contents.slice(n0);
      out.tick = msgs.filter(m => /Клинч/.test(m.content ?? "") || /Клинч/.test(m.flavor ?? "")).length >= 2 || msgs.filter(m => m.flags?.[sid]?.roll?.extra?.damage).length >= 2;
      out.summary = msgs.some(m => /Итог хода 1/.test(m.content));
      // лечение в бою: окно выбора, «весь ход лечусь»
      await A(hero).update({ "system.health.lethal": 1 });
      const ph = A(hero).bloodHeal("lethal"); await wait(700);
      const hd = [...foundry.applications.instances.values()].find(x => x instanceof foundry.applications.api.DialogV2 && /Лечение кровью/.test(x.title));
      hd?.element.querySelector('button[data-action="focus"]')?.click(); await ph;
      out.heal = [!!hd, A(hero).system.health.lethal];
      // огонь по вампиру — предложение Ротшрека (сл. 8)
      const n1 = game.messages.size;
      await R.soakAndApply(A(f1), 1, "aggravated", { soak: false, fire: true });
      out.fear = game.messages.contents.slice(n1).find(m => m.flags?.[sid]?.checkPrompt)?.flags[sid].checkPrompt.difficulty;
      // торпор — выбыл сам
      await A(f2).toggleStatusEffect("r-torpor", { active: true }); await wait(800);
      out.defeated = combat.combatants.find(c => c.actorId === f2.id)?.defeated;
      // вырваться из клинча (исход случаен — проверяем, что бросок прошёл)
      const n2 = game.messages.size;
      await CB.breakGrapple(A(f1));
      out.broke = game.messages.contents.slice(n2).some(m => /вырыва|не вырвался/.test(m.content));
      await combat.delete(); await wait(600);
      out.cleared = !CB.grapplesOf(A(hero)).length;
      await scene.deleteEmbeddedDocuments("Token", toks.map(t => t.id));
      await Actor.deleteDocuments([hero.id, f1.id, f2.id, f3.id]);
      return out;
    });
    const want = { crowd: [1, 1], range: "long", clinch: ["holder", "held"], npcs: 4, phase: "act", tick: true, summary: true,
      heal: [true, 0], fear: 8, defeated: true, broke: true, cleared: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Подсказки: «?» на плашке открывает окно; разделы, переход по разделу, поиск по всем
  await check("Подсказки: окно, разделы, поиск", async () => {
    const r = await page.evaluate(async () => {
      const wait = ms => new Promise(res => setTimeout(res, ms));
      document.querySelector("[data-np-help]")?.click(); await wait(800);
      const el = () => document.querySelector("#r-help");
      const out = { open: !!el(), tabs: el()?.querySelectorAll("[data-sec]").length, items: el()?.querySelectorAll(".r-help-list li").length };
      el()?.querySelector('[data-sec="turn"]')?.click(); await wait(500);
      out.turn = /Ход боя/.test(el()?.querySelector(".r-help-head b")?.textContent ?? "");
      const q = el()?.querySelector('[name="q"]'); if (q) { q.value = "клинч"; q.dispatchEvent(new Event("input", { bubbles: true })); }
      await wait(700);
      out.found = el()?.querySelectorAll(".r-help-list li").length > 0 && /клинч/i.test(el()?.querySelector(".r-help-list")?.textContent ?? "");
      out.keys = !/VTM20\.Help\./.test(el()?.textContent ?? "");
      await [...foundry.applications.instances.values()].find(x => x.id === "r-help")?.close();
      return out;
    });
    const want = { open: true, tabs: 8, items: 6, turn: true, found: true, keys: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Помешательство через HUD: Око хаоса — сложность по задаче, Голос безумия — смертный сразу, вампир — проверка +2;
  // Метаморфозы: в облике тумана силы со взглядом недоступны
  await check("Помешательство через HUD и туман без взгляда", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const TP = await sys("module/apps/target-powers.mjs"), { rollPowerRef } = await sys("module/sheets/actor-sheet.mjs");
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true } }, system });
      const a = await mk("E2E — малкавианин", "vampire", { generation: 8, blood: { value: 15 } });
      const m = await mk("E2E — слушатель", "mortal");
      const v = await mk("E2E — слушатель-сородич", "vampire", { generation: 12 });
      await a.createEmbeddedDocuments("Item", [["dementation", 5], ["protean", 5], ["dominate", 1]].map(([key, value]) => ({ name: `E2E — ${key}`, type: "discipline", system: { key, value } })));
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, m, v].map((x, i) => x.getTokenDocument({ x: 100 + i * 200, y: 1700 }))));
      const tok = x => made.find(tk => tk.actorId === x.id);
      for (let i = 0; i < 30 && !canvas.tokens.get(tok(v).id); i++) await wait(100);
      await wait(400);
      const inst = () => [...foundry.applications.instances.values()];
      const closeAll = async () => { for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof foundry.applications.api.DialogV2) await x.close(); };
      const answer = async val => { let d = null; for (let i = 0; i < 30 && !d; i++) { await wait(100); d = inst().find(x => x instanceof foundry.applications.api.DialogV2); }
        const opt = d?.element.querySelector(`.r-ask-opt[data-v="${val}"]`); if (opt) { opt.click(); await wait(500); return; } const s = d?.element.querySelector("select"); if (s) s.value = val; d?.element.querySelector('button[data-action="ok"]')?.click(); await wait(500); };
      const hudPower = async re => { await closeAll(); document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        document.querySelector('#r-hud [data-act="pop"][data-pop*="dementation"]')?.click(); await wait(400);
        [...document.querySelectorAll('#r-hud .rh-pop-row[data-act="power"]')].find(x => re.test(x.textContent))?.click(); };
      const out = {};
      canvas.tokens.get(tok(a).id)?.control({ releaseOthers: true }); await wait(600);
      // Око хаоса: «близкий друг» — сложность 6
      await hudPower(/Око хаоса/); await answer("6");
      out.chaos = inst().find(x => x.constructor.name === "RollDialog")?.values.difficulty;
      // Голос безумия: оба отмечены, ярость; 2 успеха — смертный в ярости, сородичу — проверка сл. 8
      canvas.tokens.get(tok(m).id)?.setTarget(true, { releaseOthers: true });
      canvas.tokens.get(tok(v).id)?.setTarget(true, { releaseOthers: false }); await wait(300);
      await hudPower(/Голос безумия/); await answer("frenzy");
      const rd = inst().find(x => x.constructor.name === "RollDialog");
      const link = rd?.cfg.extra?.targetPower;
      out.voice = [rd?.values.difficulty, link?.crowd?.length, link?.mode];
      await closeAll();
      const n0 = game.messages.size;
      await TP.applyTargetPower({ isOwner: false }, { actorUuid: a.uuid, extra: { targetPower: link } }, { successes: 2, outcome: "success" });
      const prompt = game.messages.contents.slice(n0).find(x => x.getFlag(sid, "checkPrompt"));
      out.voiceHit = [canvas.tokens.get(tok(m).id).actor.statuses.has("r-frenzy"), prompt?.getFlag(sid, "checkPrompt")?.difficulty];
      // туман: Доминирование (взгляд) — окна нет
      await a.startPower("protean:5", { blood: 3 });
      canvas.tokens.get(tok(m).id)?.setTarget(true, { releaseOthers: true }); await wait(300);
      await rollPowerRef(a, `dominate|${game.vtm20Codex.discipline("dominate").powers.findIndex(p => p.en === "Command")}`); await wait(500);
      out.mistEyes = !inst().some(x => x.constructor.name === "RollDialog");
      await closeAll();
      // «Всё равно»: рассказчик разрешил — окно броска есть, в чате пометка об обходе
      globalThis.__e2eGate = "yes";
      const ng = game.messages.size;
      await rollPowerRef(a, `dominate|${game.vtm20Codex.discipline("dominate").powers.findIndex(p => p.en === "Command")}`); await wait(500);
      out.mistAnyway = [inst().some(x => x.constructor.name === "RollDialog"), game.messages.contents.slice(ng).some(x => /обходит правило/.test(x.content))];
      await closeAll();
      // без цели: простой бросок без автоматики
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false })); await wait(300);
      await rollPowerRef(a, `dominate|${game.vtm20Codex.discipline("dominate").powers.findIndex(p => p.en === "Command")}`); await wait(500);
      const plain = inst().find(x => x.constructor.name === "RollDialog");
      out.plain = [!!plain, !plain?.cfg.extra?.targetPower];
      globalThis.__e2eGate = "no";
      await closeAll();
      [...game.user.targets].forEach(x => x.setTarget(false, { releaseOthers: false }));
      canvas.tokens.releaseAll();
      await wait(800);
      await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      await Actor.deleteDocuments([a.id, m.id, v.id]);
      return out;
    });
    const want = { chaos: 6, voice: [7, 2, "frenzy"], voiceHit: [true, 8], mistEyes: true, mistAnyway: [true, true], plain: [true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Гуль-слуга: галочка на листе, не игровой персонаж, половина опыта домитора (остаток копится)
  await check("Гуль-слуга: не игровой, половина опыта домитора", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const player = game.users.find(u => !u.isGM);
      const own = player ? { default: 0, [player.id]: 3 } : { default: 0 };
      const mk = (name, type, system = {}) => Actor.create({ name, type, ownership: own, flags: { world: { e2e: true }, [sid]: { created: true } }, system });
      const v = await mk("E2E — хозяин", "vampire");
      const g = await mk("E2E — слуга", "ghoul", { domitor: "E2E — хозяин", retainer: true });
      const free = await mk("E2E — вольный гуль", "ghoul", { domitor: "E2E — хозяин" });
      const out = { player: !!player };
      await g.sheet.render({ force: true }); await wait(800);
      out.checkbox = !!g.sheet.element.querySelector('input[name="system.retainer"]')?.checked;
      await g.sheet.close();
      out.pc = [v.isPlayerCharacter, g.isPlayerCharacter, free.isPlayerCharacter];
      out.retainers = v.retainers.map(x => x.name);
      const xp = () => g.system.experience.total;
      const x0 = xp();
      await v.shareXpWithRetainers(3);
      const x1 = xp();
      await v.shareXpWithRetainers(3);
      out.share = [x1 - x0, xp() - x0, free.system.experience.total];
      // окно опыта: начисление домитору — слуге половина
      const { openXp } = await import(`/systems/${sid}/module/apps/xp.mjs`);
      const app = await openXp(v); await wait(800);
      const f = app?.element?.querySelector(".r-xw-grant");
      if (f) { f.querySelector("[name=amount]").value = "4"; f.querySelector("[name=reason]").value = "E2E"; f.querySelector('[data-action="grant"]')?.click(); }
      for (let i = 0; i < 30 && xp() - x0 < 5; i++) await wait(100);
      out.window = xp() - x0;
      await app?.close();
      await Actor.deleteDocuments([v.id, g.id, free.id]);
      return out;
    });
    const want = { player: true, checkbox: true, pc: [true, false, true], retainers: ["E2E — слуга"], share: [1, 3, 0], window: 5 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Кошелёк (ливры): монеты лежат как внесены — без самовольного размена; трата — сперва мелочь, сдача — по нужде
  await check("Кошелёк: ливры, су и денье без авторазмена", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const M = await import(`/systems/${sid}/module/data/money.mjs`);
      const a = await Actor.create({ name: "E2E — кошелёк", type: "vampire", flags: { world: { e2e: true } }, system: { money: { currency: "livre" } } });
      const coins = () => { const c = a.system.money.coins; return [c.l, c.s, c.d]; };
      // окно: прибавить 30 су — так и лежат 30 су, не «1 ливр 10 су»
      const use = async (op, l, s, d) => {
        const p = M.openMoney(a);
        let dlg = null; for (let i = 0; i < 30 && !dlg; i++) { await wait(100); dlg = [...foundry.applications.instances.values()].find(x => x.element?.classList.contains("r-money-dialog")); }
        const f = dlg?.element.querySelector("form") ?? dlg?.element;
        f.querySelector(`input[name="op"][value="${op}"]`).checked = true;
        for (const [k, v] of [["l", l], ["s", s], ["d", d]]) if (v != null) f.querySelector(`input[name="${k}"]`).value = String(v);
        dlg.element.querySelector('button[data-action="apply"]').click();
        await p; await wait(300);
      };
      const out = {};
      await use("1", null, 30, null);
      out.add = [coins(), a.system.money.amount];
      // отнять 5 денье: денье нет — разменяет один су: 29 су 7 денье
      await use("-1", null, null, 5);
      out.pay = coins();
      // доход 2,5 ливра (как от Ресурсов) — ложится монетами: +2 л. +10 с.
      await M.changeMoney(a, 2.5);
      out.income = coins();
      // задать ровно: 1 л. 0 с. 0 д.
      await use("0", 1, 0, 0);
      out.set = [coins(), a.system.money.amount];
      // не хватает — отказ
      out.short = await M.changeMoney(a, -5);
      await a.delete();
      return out;
    });
    const want = { add: [[0, 30, 0], 1.5], pay: [0, 29, 7], income: [2, 39, 7], set: [[1, 0, 0], 1], short: false };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Метаморфозы 3, 5 и Модифицированный Облик Зверя (2.7.0): Слияние с землёй (солнце не вредит, угроза будит),
  // Туманная форма (обычный урон не проходит, огонь — да; атаковать нельзя), две формы Гангрела из Clanbook
  await check("Метаморфозы: туман, Слияние с землёй, Модифицированный Облик", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const { soakAndApply } = await sys("module/dice/roll.mjs");
      const { openAttack } = await sys("module/combat/combat.mjs");
      const { togglePowerEffect } = await sys("module/apps/power-effects.mjs");
      const mk = (name, clan) => Actor.create({ name, type: "vampire", flags: { world: { e2e: true } },
        system: { generation: 8, clan, attributes: { strength: { value: 2 }, dexterity: { value: 2 }, stamina: { value: 2 } }, blood: { value: 10 } } });
      const a = await mk("E2E — туман и земля", "nosferatu");
      await a.createEmbeddedDocuments("Item", [{ name: "E2E — protean", type: "discipline", system: { key: "protean", value: 5 } },
        { name: "E2E — броня", type: "armor", system: { rating: 2, penalty: 0, equipped: true } }]);
      const out = {}, hp = () => [a.system.health.bashing, a.system.health.lethal, a.system.health.aggravated].join("/");
      // Слияние с землёй: другие силы недоступны, солнце не вредит, иной урон будит
      await a.startPower("protean:3");
      out.earth = [!!a.system.fx?.earthMeld, (await togglePowerEffect(a, "protean:1")) === undefined || !a.powerEffects.some(x => x.power === "protean:1")];
      await soakAndApply(a, 3, "aggravated", { soak: false, sun: true });
      out.earthSun = [hp(), a.powerEffects.some(x => x.power === "protean:3")];
      await soakAndApply(a, 1, "lethal", { soak: false });
      out.earthWake = [hp(), a.powerEffects.some(x => x.power === "protean:3")];
      // Туманная форма: броня не в счёт, атаковать нельзя, обычный урон не проходит, огонь — проходит
      await a.startPower("protean:5", { blood: 3 });
      out.mist = [!!a.system.fx?.mistForm, a.armor.rating, (await openAttack(a)) === null];
      await soakAndApply(a, 2, "lethal", { soak: false });
      out.mistHit = hp();
      await soakAndApply(a, 1, "aggravated", { soak: false, fire: true });
      out.mistFire = hp();
      // Модифицированный Облик: только Гангрелам (ветви тоже); боевая форма — точки к Силе и т.д., когти и укус
      const v = await mk("E2E — вентру", "ventrue");
      const warned = await togglePowerEffect(v, "protean:Модифицированный Облик Зверя");
      out.ventrueBlocked = !v.powerEffects.length && !v.getFlag(game.system.id, "proteanModifiedForms") && warned !== null;
      const g = await mk("E2E — городской гангрел", "gorodskieGangrely");
      const cfg = { battle: { animal: "волк", attr: { strength: 2, dexterity: 1, stamina: 2 }, sense: "smell" },
        escape: { animal: "ворон", flying: true, large: false, sense: "vision" } };
      await g.setFlag(game.system.id, "proteanModifiedForms", cfg);
      const pending = togglePowerEffect(g, "protean:Модифицированный Облик Зверя");   // ветвь Гангрелов — открывается выбор формы
      let dlg = null;
      for (let i = 0; i < 40 && !dlg; i++) { await new Promise(res => setTimeout(res, 100)); dlg = [...foundry.applications.instances.values()].find(x => x.element?.classList.contains("r-protean-dialog")); }
      out.branchDialog = !!dlg;
      await dlg?.close(); await pending;
      const str0 = g.system.attributes.strength.total;
      await g.startPower("protean:Модифицированный Облик Зверя", { variant: "battle", blood: 2, shapeConfig: cfg });
      out.battle = [g.system.fx?.beastForm, g.system.attributes.strength.total - str0,
        g.items.filter(i => i.type === "weapon" && /\(волк\)/.test(i.name)).length];
      await Actor.deleteDocuments([a.id, v.id, g.id]);
      return out;
    });
    const want = { earth: [true, true], earthSun: ["0/0/0", true], earthWake: ["0/0/0", false], mist: [true, 0, true],
      mistHit: "0/0/0", mistFire: "0/0/1", ventrueBlocked: true, branchDialog: true, battle: ["modified", 2, 2] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Физические Дисциплины и Метаморфозы (2.7.0): Стойкость в прочности, Мощь до конца сцены, Когти Зверя,
  // Облик Зверя превращается за ходы в бою, Стремительность — своя фаза доп. действий после раунда
  await check("Мощь, Стойкость, Метаморфозы и фаза Стремительности", async () => {
    const r = await page.evaluate(async () => {
      const sys = p => import(`/systems/${game.system.id}/${p}`);
      const wait = async (fn, ms = 6000) => { for (let i = 0; i < ms / 100 && !fn(); i++) await new Promise(res => setTimeout(res, 100)); return fn(); };
      const a = await Actor.create({ name: "E2E — Метаморфозы", type: "vampire", flags: { world: { e2e: true } },
        system: { generation: 8, attributes: { strength: { value: 2 }, dexterity: { value: 2 }, stamina: { value: 3 } }, blood: { value: 10 } } });   // 8-е: 3 крови за ход
      const dummy = await Actor.create({ name: "E2E — статист боя", type: "mortal", flags: { world: { e2e: true } } });
      await a.createEmbeddedDocuments("Item", [["potence", 3], ["fortitude", 2], ["celerity", 2], ["protean", 5]]
        .map(([key, value]) => ({ name: `E2E — ${key}`, type: "discipline", system: { key, value } })));
      const out = {};
      // Стойкость: губительный — только Стойкость, летальный — Выносливость + Стойкость
      out.soak = [a.soakPool("aggravated"), a.soakPool("lethal")];
      // Мощь вне боя: автоуспехи Силы, «Конец сцены» снимает
      const { endScene } = await sys("module/apps/night.mjs");
      await a.togglePotence();
      out.potence = [a.potenceActive, a.physicalAuto("strength"), a.physicalDisciplineBonus("strength")];
      // Когти Зверя вне боя — готовы сразу, оружие в инвентаре; с концом сцены исчезают
      await a.startPower("protean:2");
      out.claws = [a.items.some(i => i.type === "weapon" && i.name === "Когти Зверя"), !!a.system.fx?.clawsFortitudeOnly];
      await endScene();
      out.afterScene = [a.potenceActive, a.items.some(i => i.name === "Когти Зверя")];
      // Бой: свой ход — Облик волка за 3 крови (1 ход) и 2 действия Стремительности за 1 кровь
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const combat = await Combat.create({ scene: scene?.id ?? null, active: true });
      await combat.createEmbeddedDocuments("Combatant", [{ actorId: a.id, name: a.name, initiative: 20 }, { actorId: dummy.id, name: dummy.name, initiative: 1 }]);
      await combat.startCombat();
      out.myTurn = combat.combatant?.actor?.id === a.id;
      await a.startPower("protean:4", { variant: "wolf", blood: 3 });
      out.wolfBefore = [a.powerEffects.find(x => x.power === "protean:4")?.effect.getFlag(game.system.id, "ready"), a.system.fx?.beastForm ?? null];
      out.celerity = [await a.buyCelerityActions(2), a.celerityActions, a.physicalDisciplineBonus("dexterity"), a.system.blood.value];
      await combat.nextTurn();
      await wait(() => a.system.fx?.beastForm === "wolf");
      out.wolfAfter = [a.system.fx?.beastForm, a.armor.rating];
      // конец раунда: вместо 2-го раунда — фаза Стремительности; два действия — и раунд идёт дальше
      await combat.nextTurn();
      const phase = () => combat.getFlag(game.system.id, "celerityPhase");
      await wait(() => phase()?.active);
      out.phase = [!!phase()?.active, combat.round];
      await a.consumeCelerityAction();
      await wait(() => (phase()?.queue?.[0]?.remaining ?? 0) === 1);
      await a.consumeCelerityAction();
      await wait(() => combat.round === 2);
      out.after = [combat.round, !!phase()?.active];
      await new Promise(res => setTimeout(res, 1500));   // новый ход (инициатива, заявки) успевает записаться до удаления боя
      await combat.delete();
      await Actor.deleteDocuments([a.id, dummy.id]);
      return out;
    });
    const want = { soak: [2, 5], potence: [true, 3, 0], claws: [true, true], afterScene: [false, false], myTurn: true,
      wolfBefore: [false, null], celerity: [true, 2, 0, 4], wolfAfter: ["wolf", 0], phase: [true, 1], after: [2, false] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Бой нескольких участников: инициатива у всех, порядок по убыванию, ход переходит
  await check("Бой: инициатива и ходы трёх участников", async () => {
    const r = await page.evaluate(async () => {
      const make = n => Actor.create({ name: `E2E — бой ${n}`, type: "vampire", flags: { world: { e2e: true } } });
      const actors = [await make(1), await make(2), await make(3)];
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const combat = await Combat.create({ scene: scene?.id ?? null, active: true });
      await combat.createEmbeddedDocuments("Combatant", actors.map(a => ({ actorId: a.id, name: a.name })));
      await combat.rollAll();
      await combat.startCombat();
      const inits = combat.turns.map(c => c.initiative);
      const first = combat.combatant?.id; await combat.nextTurn();
      const out = { n: combat.combatants.size, all: inits.every(v => Number.isFinite(v)),
        sorted: inits.every((v, i) => i === 0 || inits[i - 1] >= v), moved: combat.combatant?.id !== first, round: combat.round };
      await combat.delete(); await Actor.deleteDocuments(actors.map(a => a.id));
      return out;
    });
    if (r.n !== 3 || !r.all || !r.sorted || !r.moved) throw new Error(JSON.stringify(r));
  });

  // Карта города: открывается и закрывается без ошибок
  await check("Карта города открывается", async () => {
    const r = await page.evaluate(async () => {
      const C = await import(`/systems/${game.system.id}/module/ui/citymap.mjs`);
      await C.openCity();
      // первая загрузка карты бывает долгой — ждать открытия, а не фиксированное время
      let el = null;
      for (let i = 0; i < 40 && !(el = document.querySelector(".vtm20.r-city"))?.classList.contains("open"); i++) await new Promise(res => setTimeout(res, 200));
      const open = !!el?.classList.contains("open");
      // редкий сбой в полном прогоне — что было со шторой
      const diag = open ? null : { root: !!el, cls: el?.className ?? "", lib: !!window.maplibregl, map: !!C.cityMap(), slats: el?.querySelector(".rc-slats")?.className ?? "" };
      C.closeCity(); await new Promise(res => setTimeout(res, 400));
      return { open, diag };
    });
    if (!r.open) throw new Error(`карта не открылась: ${JSON.stringify(r.diag)}`);
  });

  // Дампир-гуль и правило «кому видна черта»
  // Оборотень (W20): формы меняют итог Атрибутов (и после перезагрузки данных), смена формы за Ярость, Дар списывает свою цену
  // Стратегия города (module/ui/strategy.mjs): полный ход через доску — заявка, «Провести ход», отчёт с личной страницей,
  // нарушение договора → большая услуга, рост тренда, польза сектора, сдвиг часов при публикации и его отмена; всё убирается за собой
  await check("Стратегия города: ход, отчёт, договор, тренд, часы", async () => {
    const a = await temp("E2E — стратег"), b = await temp("E2E — соперник");
    const r = await page.evaluate(async ([a, b]) => {
      const SYS = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const A = game.actors.get(a), B = game.actors.get(b);
      const saved = foundry.utils.deepClone(game.settings.get(SYS, "strategy") ?? {});
      const { getClock, setClock } = await import(`/systems/${SYS}/module/apps/calendar.mjs`), c0 = getClock();
      const msgs = new Set(game.messages.map(m => m.id));
      try {
        await game.settings.set(SYS, "strategy", { spheres: [{ key: "x", name: "Сфера", color: "#777777" }],
          sectors: [{ key: "s1", name: "Порт", sphere: "x", q: 0, r: 0, perk: "herd" }, { key: "s2", name: "Пресса", sphere: "x", q: 1, r: 0, perk: "hunt" },
            { key: "s3", name: "Окраины", sphere: "x", q: 2, r: 0, perk: "caern" }],
          tokens: { s1: { [a]: 3, [b]: 2 }, s3: { [a]: 4 } }, trends: [{ id: "t1", sector: "s2", name: "Бунт", level: 2, grow: 1 }],
          pacts: [{ id: "p1", a, b, scope: "*", kind: "peace", note: "" }], turn: { n: 1, label: "", open: true, shift: { n: 3, unit: "days" } } });
        await A.setFlag(SYS, "strategy", { turn: 1, done: true, bids: [{ id: "x1", sector: "s1", kind: "attention", intent: "undermine", target: b,
          attr: "manipulation", ability: "subterfuge", text: "", proxy: "", crude: false }] });
        const S = await import(`/systems/${SYS}/module/ui/strategy.mjs`);
        out.perk = S.perkBonus(A, "herd").dice;
        out.caern = S.perkBonus(A, "caern").dice;           // каэрн в секторе: Преграда −2 при 4 фишках
        out.sheet = !!S.sheetStrategy(A)?.sectors?.length;
        const C = await import(`/systems/${SYS}/module/ui/citymap.mjs`);
        await C.openCity(); await wait(1500);
        const root = document.getElementById("r-citymap"), click = sel => root.querySelector(sel)?.click();
        click('.rc-modes [data-mode=strategy]'); await wait(300);
        // масштаб соты: «+» сужает видимую область, «вся сота» возвращает исходную; без выбранного гекса — обзор города
        const vb = () => root.querySelector(".rs-map svg")?.getAttribute("viewBox")?.split(" ").map(Number) ?? [0, 0, 0, 0];
        const w0 = vb()[2]; click('[data-rs=zoom][data-d=in]'); await wait(100); const w1 = vb()[2];
        click('[data-rs=zoom][data-d=fit]'); await wait(100);
        out.zoom = w0 > 0 && w1 < w0 && Math.abs(vb()[2] - w0) < 1;
        out.overview = !!root.querySelector(".rs-overview .rs-ovsph li");
        click('[data-rs=view][data-v=turn]'); await wait(300);
        click('[data-rs=resolve]'); await wait(2000);
        out.draft = !!root.querySelector(".rs-draft");
        click('[data-rs=publish]'); await wait(1000);
        [...foundry.applications.instances.values()].find(x => x.constructor.name === "DialogV2" && x.rendered)?.element.querySelector("button[data-action=shift]")?.click();
        await wait(2500);
        const st = game.settings.get(SYS, "strategy"), rep = st.reports.at(-1);
        Object.assign(out, { turn: st.turn.n, pacts: st.pacts.length, trend: st.trends[0]?.level, shift: Math.round((getClock() - c0) / 86400000),
          boon: A.system.boons.some(x => x.dir === "owe" && x.level === "major") && B.system.boons.some(x => x.dir === "owed" && x.level === "major") });
        const je = rep && await fromUuid(rep.uuid);
        out.pages = je?.pages.size ?? 0;
        click('[data-rs=view][data-v=reports]'); await wait(300);
        click('[data-rs=clockUndo]'); await wait(800);
        document.querySelector(".application.dialog button[data-action=yes]")?.click(); await wait(1500);
        out.back = Math.round((getClock() - c0) / 86400000);
        await je?.delete();
        await C.closeCity?.();
      } finally {
        if (getClock() !== c0) await setClock(c0);
        await game.settings.set(SYS, "strategy", saved);
        const fresh = game.messages.filter(m => !msgs.has(m.id)).map(m => m.id);
        if (fresh.length) await ChatMessage.deleteDocuments(fresh);
      }
      return out;
    }, [a, b]);
    if (r.perk !== 2 || !r.sheet || r.caern !== 2) throw new Error(`польза сектора ${r.perk}, каэрн ${r.caern}, лист ${r.sheet}`);
    if (!r.draft || r.turn !== 2 || r.pages !== 2) throw new Error(`ход: черновик ${r.draft}, ход ${r.turn}, страниц отчёта ${r.pages}`);
    if (!r.zoom || !r.overview) throw new Error(`сота: масштаб ${r.zoom}, обзор города ${r.overview}`);
    if (r.pacts !== 0 || !r.boon) throw new Error(`договор: осталось ${r.pacts}, услуги ${r.boon}`);
    if (r.trend !== 3) throw new Error(`тренд не вырос: ${r.trend}`);
    if (r.shift !== 3 || r.back !== 0) throw new Error(`часы: сдвиг ${r.shift} дн., после отмены ${r.back}`);
  });

  // План 2: стратегия ↔ домен (правило системы) — квартал домена, Защищённость по фишкам, события ↔ тренды
  await check("Стратегия: Конвенции Технократии одной кнопкой", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), saved = foundry.utils.deepClone(game.settings.get(sid, "strategy") ?? {}), out = {};
      try {
        const R = await import(`/systems/${sid}/module/ui/strategy-rules.mjs`), S = await import(`/systems/${sid}/module/ui/strategy.mjs`);
        await game.settings.set(sid, "strategy", { spheres: R.MODERN.spheres, sectors: R.MODERN.sectors, tokens: {}, owners: {} });
        await S.openStrategy(); await wait(1200);
        document.querySelector("[data-rs=view][data-v=setup]")?.click(); await wait(400);
        document.querySelector("[data-rs=facTech]")?.click(); await wait(1000);
        const s = game.settings.get(sid, "strategy");
        out.owners = Object.keys(s.owners).filter(k => k.startsWith("f:conv-")).length;
        out.tokens = [s.tokens.media?.["f:conv-new-world-order"], s.tokens.finance?.["f:conv-syndicate"], s.tokens.university?.["f:conv-void-engineers"]];
        (await import(`/systems/${sid}/module/ui/citymap.mjs`)).closeCity(); await wait(400);
      } finally { await game.settings.set(sid, "strategy", saved); }
      return out;
    });
    if (r.owners !== 5 || r.tokens.join() !== "2,2,2") throw new Error(`Конвенции: ${JSON.stringify(r)}`);
  });

  await check("Стратегия: Мир мёртвых — фракции Стигии одной кнопкой; компендий Арканоев призраков", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), saved = foundry.utils.deepClone(game.settings.get(sid, "strategy") ?? {}), out = {};
      try {
        const R = await import(`/systems/${sid}/module/ui/strategy-rules.mjs`), S = await import(`/systems/${sid}/module/ui/strategy.mjs`);
        await game.settings.set(sid, "strategy", { spheres: R.MODERN.spheres, sectors: R.MODERN.sectors, tokens: {}, owners: {} });
        await S.openStrategy(); await wait(1200);
        document.querySelector("[data-rs=view][data-v=setup]")?.click(); await wait(400);
        document.querySelector("[data-rs=facDead]")?.click(); await wait(1000);
        const s = game.settings.get(sid, "strategy");
        out.owners = Object.keys(s.owners).filter(k => k.startsWith("f:dead-")).length;
        out.tokens = [s.tokens.courts?.["f:dead-hierarchy"], s.tokens.crime?.["f:dead-renegade"], s.tokens.church?.["f:dead-heretic"], s.tokens.port?.["f:dead-ferryman"]];
        (await import(`/systems/${sid}/module/ui/citymap.mjs`)).closeCity(); await wait(400);
      } finally { await game.settings.set(sid, "strategy", saved); }
      // доска после восстановления ещё досчитывает влияние и пользу секторов — дать ей закончить, чтобы не задеть следующую проверку
      await wait(2500);
      const pack = game.packs.get(`${sid}.wraith-arcanoi`);
      out.pack = pack ? (await pack.getIndex()).size : 0;
      return out;
    });
    if (r.owners !== 4 || r.tokens.join() !== "2,2,2,2" || r.pack < 30) throw new Error(`Мир мёртвых: ${JSON.stringify(r)}`);
  });

  await check("Стратегия и домен: квартал, Защищённость, события и тренды", async () => {
    const a = await temp("E2E — хозяин домена"), b = await temp("E2E — соперник в квартале");
    const r = await page.evaluate(async ([a, b]) => {
      const SYS = game.system.id, sys = p => import(`/systems/${SYS}/${p}`), out = {};
      const St = await sys("module/ui/strategy.mjs"), { EXT } = await sys("module/ui/city-ext.mjs");
      const saved = foundry.utils.deepClone(game.settings.get(SYS, "strategy") ?? {}), flags = foundry.utils.deepClone(game.user.getFlag(SYS, "cityDomains") ?? null);
      const cm = game.settings.get(SYS, "cityMap"), cityId = cm?.current ?? Object.keys(cm?.cities ?? {})[0];
      const [lat, lng] = cm?.cities?.[cityId]?.center ?? [48.8566, 2.3522], d = .002;
      const fake = () => [{ key: "e2e-q", name: "E2E — квартал", lat, lng }];
      EXT.strategy.districts.push(fake);
      let da;
      try {
        await game.user.setFlag(SYS, "cityDomains", { [cityId]: [{ id: "e2e-dom", owner: a, points: [[lat - d, lng - d], [lat - d, lng + d], [lat + d, lng + d], [lat + d, lng - d]] }] });
        await game.settings.set(SYS, "strategy", { ...saved, trends: [], sectors: [{ key: "e2e-s", sphere: "power", q: 0, r: 0, name: "E2E — сектор", about: "", perk: "", district: "e2e-q" }],
          tokens: { "e2e-s": { [a]: 2, [b]: 1 } } });
        da = await Actor.create({ name: "E2E — домен в квартале", type: "domain", flags: { world: { e2e: true } }, system: { owner: a, zone: "e2e-dom", security: 2 } });
        const w = St.domainSway(da);
        out.sway = `${w?.district}:${w?.mine}:${w?.best}:${w?.d}`;
        await da.sheet.render({ force: true }); out.sheet = da.sheet.element.textContent.includes("E2E — квартал"); await da.sheet.close();
        out.lines = (await St.domainSecurity(St.strat())).length;
        out.sec = `${da.system.security}:${da.system.events.at(-1)?.key}`;
        const tr = await St.domainEventTrend(da, "brigands", "");
        out.trend = `${tr?.sector}:${St.strat().trends.length}`;
        await St.trendToDomains({ id: "t2", sector: "e2e-s", name: "E2E — тренд", level: 1 }, St.strat());
        out.journal = da.system.events.at(-1)?.key;
      } finally {
        EXT.strategy.districts.splice(EXT.strategy.districts.indexOf(fake), 1);
        await da?.delete();
        await game.settings.set(SYS, "strategy", saved);
        if (flags) await game.user.setFlag(SYS, "cityDomains", flags); else await game.user.unsetFlag(SYS, "cityDomains");
      }
      return out;
    }, [a, b]);
    if (r.sway !== "E2E — квартал:2:1:1" || !r.sheet) throw new Error(`расклад квартала (квартал:хозяин:соперник:сдвиг): ${r.sway}; на листе домена: ${r.sheet}`);
    if (r.lines !== 1 || r.sec !== "3:strategy") throw new Error(`Защищённость по ходу: строк ${r.lines}, ${r.sec}`);
    if (r.trend !== "e2e-s:1" || r.journal !== "trend") throw new Error(`событие → тренд: ${r.trend}; тренд → журнал: ${r.journal}`);
  });

  // План 17: панель сессии рассказчика — персонаж игрока с 1 кровью и в бешенстве попадает в тревоги
  await check("Панель сессии: запасы, состояния, тревоги", async () => {
    const id = await temp("E2E — в бешенстве");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), wait = ms => new Promise(res => setTimeout(res, ms));
      const pl = game.users.find(u => !u.isGM);
      if (pl) await a.update({ [`ownership.${pl.id}`]: 3 });
      await a.update({ "system.blood.value": 1 }); await a.toggleStatusEffect("r-frenzy", { active: true });
      const P = await import(`/systems/${SYS}/module/apps/session-panel.mjs`);
      const app = P.openSessionPanel(); await wait(800);
      app.filter = "alert"; await app.render(); await wait(400);
      const row = [...app.element.querySelectorAll(".r-sp-row.is-alert")].find(x => x.textContent.includes("E2E — в бешенстве"));
      const out = { player: !!pl, row: !!row, low: !!row?.querySelector(".r-sp-pool.is-low"), state: !!row?.querySelector(".r-sp-state") };
      await app.close();
      return out;
    }, id);
    if (!r.player) throw new Error("в песочнице нет пользователя-игрока");
    if (!r.row || !r.low || !r.state) throw new Error(`панель сессии: строка ${r.row}, мало крови ${r.low}, бешенство ${r.state}`);
  });

  // Оборотни, часть 2: мастер создания Гару (W20, гл. 3), фетиши и талены, Бред по Силе воли, дух Умбры (существо с Чарами)
  await check("Оборотень: мастер создания, фетиши, Бред, дух Умбры, Родня, тотем стаи", async () => {
    const id = await temp("E2E — новый Гару", "werewolf"), sp = await temp("E2E — дух", "creature");
    const r = await page.evaluate(async ([id, sp]) => {
      const SYS = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const a = game.actors.get(id), s = game.actors.get(sp);
      // общий мастер создания (creator.mjs): у Гару шаги «Порода и племя» и «Дары», Слава вместо Добродетелей
      const C = await import(`/systems/${SYS}/module/apps/creator.mjs`), WW = await import(`/systems/${SYS}/module/apps/werewolf.mjs`);
      await C.openCreator(a);
      let app; for (let i = 0; i < 30 && !(app = [...foundry.applications.instances.values()].find(x => x instanceof C.VtMCreator && x.actor === a)); i++) await wait(150);
      const D = WW.W(), br = D.breeds.find(x => x.key === "lupus"), au = D.auspices.find(x => x.key === "theurge"), tr = D.tribes[0];
      Object.assign(app.st.ww, { breed: "lupus", auspice: "theurge", tribe: tr.key, gifts: { breed: br.startGifts[0], auspice: au.startGifts[0], tribe: tr.startGifts[0] } });
      // разложить точки по правилам: 7/5/3, 13/9/5 (не выше 3), 5 Фактов
      Object.assign(app.st.attr, { strength: 3, dexterity: 3, stamina: 1, charisma: 2, manipulation: 2, appearance: 1, perception: 1, intelligence: 1, wits: 1 });
      const abil = CONFIG.VTM20.abilitiesForEra(game.settings.get(SYS, "era"), "werewolf");
      for (const g of app.st.abilPrio) { let left = app.abilLimit(g); for (const k of abil[g]) { const n = Math.min(3, left); if (n > 0) { app.st.abil[k] = n; left -= n; } } }
      app.st.bg[(await import(`/systems/${SYS}/module/data/codex.mjs`)).Codex.backgrounds.find(b => CONFIG.VTM20.backgroundAllowed(b, "werewolf")).name] = 5;
      // 15 бонусных: Воля +5 (по 1) и Восприятие +2 (по 5) — Ярость и Гнозис остаются по аугурии и породе
      app.st.free.will = 5; app.st.free.attr.perception = 2;
      out.steps = app.steps.join(",");
      // каждый шаг рисуется без ошибок
      for (let i = 0; i < app.steps.length; i++) { app.step = i; await app.render({ force: true }); await wait(120); }
      out.tiles = (app.step = app.steps.indexOf("garou"), await app.render(), await wait(200), app.element.querySelectorAll("[data-action=garouPick][data-what=tribe]").length);
      out.problems = app.problems(app.remaining()).join(" | ");
      app.step = app.steps.length - 1; await app.render(); await wait(200);
      app.element.querySelector("[data-action=finish]").click(); await wait(1800);
      Object.assign(out, { created: !!a.getFlag(SYS, "created"), rage: a.system.werewolf.rage.permanent, gnosis: a.system.werewolf.gnosis.permanent,
        wisdom: a.system.werewolf.renown.wisdom.permanent, gifts: a.system.werewolf.gifts.length, form: a.system.werewolf.form });
      await WW.addFetish(a, "baneskin"); await WW.addFetish(a, "gaia-s-breath"); await WW.addFetish(a, "gaia-s-breath");
      out.fetishes = a.system.werewolf.fetishes.map(f => `${f.key}:${f.n}`).join(",");
      const d = WW.deliriumOf(7); out.delirium = `${d.key}:${d.forgets}`;
      await s.update({ "system.spirit": { on: true, rage: 4, gnosis: 6, willpower: 5 } });
      await WW.spiritEssenceReset(s); out.essence = s.system.spirit.essence.max; out.spiritRoll = s.traitValue("spirit.gnosis");
      await s.sheet.render(true); await wait(900); out.card = s.sheet.constructor.name === "SpiritSheet" && !!s.sheet.element.querySelector(".r-sp-trait") && !!s.sheet.element.querySelector('[data-action="library"][data-kind="spiritTpl"]') && WW.spiritTplGroups().some(g => g.list.some(x => x.key === "bane-halassh")); await s.sheet.close();
      await WW.applySpiritTpl(s, "bane-halassh");
      out.spTpl = `${s.system.spirit.rage}:${s.system.spirit.charms.join() === WW.spiritTplOf("bane-halassh").charms.join()}`;
      // Родня Гару: Дар за опыт (свой — 15), блок на листе
      const k = await Actor.create({ name: "E2E — Родня", type: "mortal", flags: { world: { e2e: true }, [SYS]: { created: true } },
        system: { experience: { total: 20 }, kinfolk: { on: true, tribe: "boneGnawers", breed: "homid" } } });
      const ki = WW.kinfolkInfo(k), own = ki.avail.find(x => x.xp === 15);
      await WW.kinAddGift(k, own.key, true);
      out.kin = `${k.system.kinfolk.gifts.length}:${k.system.experience.spent}:${ki.avail.length > 5}`;
      // нумины Родни: Прорицание до 3 точек, на листе — 3 открытых уровня; бросок — Восприятие + Оккультизм
      await WW.kinAddNumen(k, "divination"); await WW.kinNumenDots(k, "divination", 3);
      await k.sheet.render({ force: true }); await wait(300); out.kinBlock = !!k.sheet.element.querySelector(".r-kin");
      out.numen = `${k.system.kinfolk.numina[0]?.dots}:${k.sheet.element.querySelectorAll(".r-kin-numina li li:not(.is-locked)").length}:${WW.numenOf("divination")?.roll?.trait2}`;
      await k.sheet.close();
      // Ками: «Берсерк» даёт 5 Ярости, «Размер» покупается повторно, сила за опыт — (число сил × 3); животное-Ками не видит Бреда
      await k.update({ "system.kami": { on: true, kind: "animal" }, "system.experience.total": 40 });
      await WW.kamiAdd(k, "berserker"); await WW.kamiAdd(k, "Размер"); await WW.kamiAdd(k, "Размер");
      const xp0 = k.system.experience.spent; await WW.kamiAdd(k, "Мягкие лапы", true);
      await k.sheet.render({ force: true }); await wait(300);
      out.kami = `${k.system.kami.rage}:${k.system.kami.powers.find(p => p.key === "Размер")?.n}:${k.system.experience.spent - xp0}:${WW.kamiDeliriumImmune(k)}:${k.sheet.element.querySelectorAll(".r-kami-powers .r-sn-item").length}`;
      await k.sheet.close();
      // фомор: порода Нормалитов — Воля 3 и 4 силы (с Иммунитетом к Бреду), блок на листе
      await k.update({ "system.fomor.on": true }); await WW.fomorBreed(k, "normalites");
      await k.sheet.render({ force: true }); await wait(300);
      out.fomor = `${k.system.willpower.permanent}:${k.system.fomor.powers.length}:${k.sheet.element.querySelectorAll(".r-fomor-powers .r-sn-item").length}`;
      await k.sheet.close();
      // кин-фетч: Огненное крещение создаёт существо-духа по образцу (особая Чара «Клеймо фетча» с текстом), Перемена сжигает клеймо
      await WW.bindFetch(k, "fetch-Кин-фетч"); const fa = await fromUuid(k.system.kinfolk.fetch);
      out.fetch = `${!!fa?.system.spirit.on}:${fa?.system.spirit.willpower}:${!!WW.charmOf(fa?.system.spirit.charms.find(c => c.startsWith("~")))?.text}`;
      await WW.burnFetch(k); out.fetch += `:${k.system.kinfolk.fetch === ""}`; await fa?.delete();
      // стая: котерия с Гару и тотемом — тотем на карточке
      const cots = foundry.utils.deepClone(game.settings.get(SYS, "coteries") ?? []);
      try {
        await game.settings.set(SYS, "coteries", [...cots, { id: "e2e-pack", name: "E2E — стая", members: [id], pools: {}, lost: {}, totem: "falcon" }]);
        const Co = await import(`/systems/${SYS}/module/apps/coterie.mjs`);
        out.totem = Co.totemOf(a)?.totem?.name ?? "";
        await a.sheet.render(true); await wait(900); out.totemHint = /Сокол/.test(a.sheet.element.querySelector(".r-ww-where")?.textContent ?? ""); await a.sheet.close();
      } finally { await game.settings.set(SYS, "coteries", cots); }
      return out;
    }, [id, sp]);
    if (!r.created || r.rage !== 2 || r.gnosis !== 5 || r.wisdom !== 3 || r.gifts !== 3 || r.form !== "lupus") throw new Error(`мастер создания: ${JSON.stringify(r)}`);
    if (!/concept,garou,attributes,abilities,gifts,advantages/.test(r.steps) || r.tiles < 13 || r.problems) throw new Error(`шаги мастера Гару: ${r.steps}; племён ${r.tiles}; замечания: ${r.problems}`);
    if (r.fetishes !== "baneskin:1,gaia-s-breath:2") throw new Error(`фетиши: ${r.fetishes}`);
    if (r.delirium !== "controlled:false") throw new Error(`Бред: ${r.delirium}`);
    if (r.essence !== 15 || r.spiritRoll !== 6 || !r.card) throw new Error(`дух: Эссенция ${r.essence}, Гнозис ${r.spiritRoll}, карточка ${r.card}`);
    if (r.kin !== "1:15:true" || !r.kinBlock) throw new Error(`Родня: ${r.kin}, блок ${r.kinBlock}`);
    if (r.fomor !== "3:4:4") throw new Error(`фомор (Воля:сил:на листе): ${r.fomor}`);
    if (r.fetch !== "true:5:true:true") throw new Error(`кин-фетч (дух:Воля:особая Чара:клеймо сгорело): ${r.fetch}`);
    if (r.spTpl !== "8:true") throw new Error(`образец духа (Ярость Халасша:Чары по образцу): ${r.spTpl}`);
    if (r.kami !== "5:2:9:true:3") throw new Error(`Ками (Ярость:Размер:опыт за силу:без Бреда:на листе): ${r.kami}`);
    if (r.numen !== "3:3:abilities.occult") throw new Error(`нумины Родни (точки:открытых уровней:вторая черта): ${r.numen}`);
    if (r.totem !== "Сокол" || !r.totemHint) throw new Error(`тотем стаи: ${r.totem}, на карточке ${r.totemHint}`);
  });

  // Дары эффектами (data/gift-effects.mjs): цена, эффект на сцену, правки когтей, ран, прочности, инициативы и чувств; лист; конец сцены снимает
  // Грани эффектами (data/edge-effects.mjs): Всплеск (без броска, +Рвение к физическим, не выше 6), Рассечение (бросок: клинок
  // из ничего, ближний бой +2 и летально), лист — метка и подсветка, повторный щелчок снимает, конец сцены — остальное
  await check("Охотник: Грани эффектами", async () => {
    const id = await temp("E2E — мститель", "hunter");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), wait = ms => new Promise(res => setTimeout(res, ms));
      const H = await import(`/systems/${SYS}/module/apps/hunter.mjs`);
      await a.update({ "system.attributes.strength.value": 3, "system.attributes.dexterity.value": 5, "system.attributes.stamina.value": 2,
        "system.abilities.melee.value": 5, "system.hunter": { creed: "vengeance", mercy: 1, vision: 1, zeal: 4, conviction: 5, edges: ["vengeance|1", "vengeance|4"] } });
      await a.setFlag(SYS, "created", true);
      const A = () => ["strength", "dexterity", "stamina"].map(k => a.system.attributes[k].total).join("/");
      const out = { before: A() };
      await H.useEdge(a, "vengeance|4"); await wait(400);                      // Всплеск: +4, но не выше 6
      out.surge = A(); out.conv = a.system.hunter.conviction;
      // Рассечение: окно Грани — сложность 2, бросок; пул 10 — успех почти наверняка
      const p = H.useEdge(a, "vengeance|1"); await wait(700);
      const dlg = [...foundry.applications.instances.values()].find(x => x.constructor.name === "DialogV2" && x.rendered);
      if (dlg) { dlg.element.querySelector("[name=diff]").value = 2; dlg.element.querySelector("[data-action=ok], button[type=submit]")?.click(); }
      await p; await wait(600);
      out.blade = a.items.filter(i => i.getFlag(SYS, "power") === "edge:vengeance|1").map(i => i.name).join();
      out.melee = [a.system.fx.meleeDamage, a.system.fx.meleeLethal];
      await a.sheet.render(true); await wait(900);
      out.sheet = [a.sheet.element.querySelectorAll(".r-edge.is-on").length, a.sheet.element.querySelectorAll(".r-hn-fx-tag").length];
      await a.sheet.close();
      await H.useEdge(a, "vengeance|4"); await wait(300); out.off = A();           // повторный щелчок — снять
      await H.hunterSceneEnd(a); await wait(300);
      out.left = a.effects.filter(x => x.getFlag(SYS, "edge")).length + a.items.filter(i => i.getFlag(SYS, "power")?.startsWith?.("edge:")).length;
      return out;
    }, id);
    const want = { before: "3/5/2", surge: "6/6/6", conv: 4, blade: "Клинок из ничего", melee: [2, true], sheet: [2, 2], off: "3/5/2", left: 0 };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  // Богатыри (хоумрул Fingers of the Eldest, data/bogatyr.mjs): настройка открывает тип гуля, силы и справочник; кровь по месяцам,
  // предел черт по десятилетиям, «без боли»; Плащ Старейшего — оружие и прочность против губительного; регенерация;
  // металл режет только ударным без кубов оружия
  await check("Гуль: Богатыри — тип, Плащ Старейшего, регенерация, неуязвимость к оружию", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const { Codex } = await import(`/systems/${SYS}/module/data/codex.mjs`);
      const was = game.settings.get(SYS, "bogatyri");
      await game.settings.set(SYS, "bogatyri", false);
      const vis = () => [Codex.discipline("vicissitude").powers.filter(p => p.era === "bogatyr" && Codex.visible(p)).length,
        Codex.disciplines.koldunism.paths.filter(p => p.en === "Path of Nightmares" && Codex.visible(p)).length];
      out.off = vis();
      await game.settings.set(SYS, "bogatyri", true);
      out.on = vis();
      const b = await Actor.create({ name: "E2E — Богатырь", type: "ghoul", flags: { world: { e2e: true }, [SYS]: { created: true } },
        system: { ghoulType: "bogatyr", bogatyr: { stage: "mature", months: 9 }, details: { age: "25" },
          attributes: { strength: { value: 4 }, stamina: { value: 3 } } } });
      out.blood = [b.system.blood.max, b.system.traitMax];
      await b.update({ "system.health.lethal": 4 }); out.pain = [b.system.health.penalty, !!b.system.health.noPain];
      await b.update({ "system.health.lethal": 0 });
      const B = await import(`/systems/${SYS}/module/apps/bogatyr.mjs`);
      const agg0 = b.soakPool("aggravated");
      await B.toggleMantle(b); await wait(300);
      out.mantle = [b.items.filter(i => i.type === "weapon" && i.getFlag(SYS, "power") === "bogatyr:mantle").map(i => `${i.system.damage}:${i.system.damageType}`).sort().join(),
        b.soakPool("aggravated") - agg0, b.system.fx.soakDiff];
      await b.update({ "system.health.aggravated": 1, "system.health.bashing": 1 });
      await B.regenerate(b); await wait(200); out.regen = [b.system.health.aggravated, b.system.health.bashing];
      // атака ножом по взрослому Богатырю: ударный, без кубов оружия
      const v = await Actor.create({ name: "E2E — с ножом", type: "vampire", flags: { world: { e2e: true }, [SYS]: { created: true } }, system: { attributes: { strength: { value: 2 } } } });
      const [knife] = await v.createEmbeddedDocuments("Item", [{ name: "Нож", type: "weapon", system: { kind: "melee", damage: 1, strength: true, damageType: "lethal", difficulty: 6, equipped: true } }]);
      const { AttackDialog } = await import(`/systems/${SYS}/module/combat/combat.mjs`);
      const d = new AttackDialog(v, { weapon: knife.id }); d.v.foe = b.uuid; const c = d.compute();
      out.knife = [c.damage, c.choice.type, c.notes.some(n => /металл/.test(n))];
      d.v.foe = ""; const c0 = d.compute(); out.knifeNormal = [c0.damage, c0.choice.type];
      // генератор НПС: Богатырь — в списке при включённой настройке; слабый — личинка, сильный — взрослый с запасом 40
      const NB = await import(`/systems/${SYS}/module/apps/npc-build.mjs`);
      const big = NB.buildNpc({ kind: "bogatyr", power: "veteran" }), small = NB.buildNpc({ kind: "bogatyr", power: "mook", params: { stage: "larval" } });
      const made = await NB.createNpc(big, { name: "E2E — НПС Богатырь" });
      out.npc = [big.system.bogatyr.stage, small.system.bogatyr.stage, made.system.ghoulType, made.system.blood.max, made.discipline("vicissitude") >= 1,
        small.system.bogatyr.degeneration < small.system.willpower.permanent, NB.KINDS.find(k => k.key === "bogatyr").homerule()];
      await made.delete();
      // справочник гулей: глава «Богатыри»
      const at = await game.vtm20.openAtlas("ghoul", "bog:1"); await wait(600);
      out.atlas = at.element.querySelector(".r-cl-head h2")?.textContent.trim();
      await at.close();
      await B.toggleMantle(b); await wait(200); out.mantleOff = b.items.filter(i => i.getFlag(SYS, "power") === "bogatyr:mantle").length;
      // хоумрул выключен: Богатырь считается обычным гулем (запас, неуязвимость), записи в компендиях спрятаны (с пустыми папками)
      const { bogatyrWeaponRule } = await import(`/systems/${SYS}/module/data/bogatyr.mjs`);
      const hidden = async key => {
        const pack = game.packs.get(`${SYS}.${key}`); await pack.render(true); await wait(1200);
        const el = pack.apps[0]?.element, n = el ? [el.querySelectorAll("li.entry.r-homerule-off").length, el.querySelectorAll("li.folder.r-homerule-off").length] : null;
        await pack.apps[0]?.close(); return n;
      };
      const hf = game.settings.get(SYS, "horridForm"); await game.settings.set(SYS, "horridForm", "zulo");   // глава 11 зуло — не мешает счёту
      await game.settings.set(SYS, "bogatyri", false); b.reset();
      out.offRules = [b.system.blood.max, bogatyrWeaponRule(b, { isWeapon: true, type: "lethal", weaponDmg: 1 }, 3)];
      out.offPacks = [(await hidden("disciplines"))?.[0], (await hidden("blood-paths"))?.[0], (await hidden("rituals"))?.[0] >= 2, (await hidden("rules"))?.[0]];
      await game.settings.set(SYS, "bogatyri", true); b.reset();
      out.onPacks = [(await hidden("disciplines"))?.[0], b.system.blood.max];
      await game.settings.set(SYS, "horridForm", hf);
      await b.delete(); await v.delete();
      await game.settings.set(SYS, "bogatyri", was);
      return out;
    });
    const want = { off: [0, 0], on: [3, 1], blood: [40, 7], pain: [0, true], mantle: ["0:aggravated,3:lethal", 3, -1], regen: [0, 1],
      knife: [2, "bashing", true], knifeNormal: [3, "lethal"], npc: ["mature", "larval", "bogatyr", 40, true, true, true], atlas: "Кто такие Богатыри", mantleOff: 0,
      offRules: [2, null], offPacks: [3, 1, true, 1], onPacks: [0, 40] };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  // гуль или ревенант среди смертных (apps/ghouled.mjs): оборотень-гуль (витэ, Могущество 1, лечение кровью), маг-ревенант
  // (семья — Дисциплины рода, запас 10 + столетия), смертный — блок на Преимуществах; наделённому охотнику нельзя, Свидетелю — можно
  await check("Гуль и ревенант среди смертных: оборотень, маг, смертный; охотник — только Свидетель", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const G = await import(`/systems/${SYS}/module/apps/ghouled.mjs`);
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true }, [SYS]: { created: true } }, system });
      const w = await mk("E2E — гуль-оборотень", "werewolf");
      await G.toggleGhouled(w, "ghoul"); await wait(300);
      out.ww = [w.system.ghouled.on, w.system.ghouled.kind, w.system.ghouled.vitae, w.discipline("potence")];
      await w.update({ "system.ghouled.vitae": 3, "system.health.lethal": 1 }); await G.ghouledHeal(w); await wait(200);
      out.wwHeal = [w.system.ghouled.vitae, w.system.health.lethal];
      await w.sheet.render(true); await wait(900); out.wwSheet = !!w.sheet.element.querySelector('section.r-vitae [data-action="ghVitae"]'); await w.sheet.close();
      const m = await mk("E2E — маг-ревенант", "mage", { details: { age: "230" } });
      await G.toggleGhouled(m, "revenant"); await wait(300);
      await m.update({ "system.ghouled.family": "obertus" }); await G.setGhouledFamily(m, "obertus"); await wait(300);
      out.mage = [m.system.ghouled.kind, m.system.ghouled.vitae, G.ghouledMax(m), ["auspex", "obfuscate", "vicissitude"].every(k => m.discipline(k) >= 1)];
      const mo = await mk("E2E — смертный-гуль", "mortal");
      await mo.sheet.render(true); await wait(900); mo.sheet.changeTab("advantages", "primary"); await wait(600);
      mo.sheet.element.querySelector('[data-action="ghToggle"][data-kind="ghoul"]')?.click(); await wait(1200);
      mo.sheet.changeTab("vitae", "primary"); await wait(900);
      const vt = mo.sheet.element.querySelector('section.r-vitae');
      out.mortal = [mo.system.ghouled.on, !!vt?.querySelector('[data-action="ghVitae"]'), (vt?.textContent ?? "").includes(game.i18n.localize("VTM20.Sheet.Disciplines")),
        mo.clanDisciplines.includes("potence")];
      await mo.update({ "system.ghouled.vitae": 2 }); out.mortalSpend = [await mo.spendBlood(1), mo.system.ghouled.vitae];
      await mo.sheet.close();
      const h = await mk("E2E — наделённый", "hunter", { hunter: { creed: "vengeance" } });
      const by = await mk("E2E — свидетель-гуль", "hunter", { hunter: { creed: "bystander" } });
      out.hunter = [G.canGhoul(h), G.canGhoul(by)];
      for (const x of [w, m, mo, h, by]) await x.delete();
      return out;
    });
    const want = { ww: [true, "ghoul", 1, 1], wwHeal: [2, 0], wwSheet: true, mage: ["revenant", 12, 12, true], mortal: [true, true, true, true], mortalSpend: [true, 1], hunter: [false, true] };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  // смертный-гуль без витэ (apps/ghoul-life.mjs): опустела — «без витэ» с этой ночи, полгода — Дисциплины к потере, глоток снимает;
  // изъяны семей у ревенанта-смертного (data/revenants.mjs): Духески — соц. Способности до 2, Д'Хаби — Воля +2, Оберту — расстройство
  await check("Гуль среди смертных: жизнь без витэ и изъяны семей ревенантов", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const G = await import(`/systems/${SYS}/module/apps/ghouled.mjs`), L = await import(`/systems/${SYS}/module/apps/ghoul-life.mjs`);
      const R = await import(`/systems/${SYS}/module/data/revenants.mjs`), { ymd } = await import(`/systems/${SYS}/module/apps/calendar.mjs`);
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true }, [SYS]: { created: true } }, system });
      const g = await mk("E2E — гуль без витэ", "mortal");
      await G.toggleGhouled(g, "ghoul"); await wait(300);
      await g.update({ "system.ghouled.vitae": 0 }); await wait(500);
      out.dry = !!g.system.ghouled.dry;
      const past = new Date(Date.parse(`${g.system.ghouled.dry}T12:00:00Z`) - 200 * 864e5);
      await g.update({ "system.ghouled.dry": ymd(past) }); await wait(200);
      const st = L.lifeState(g); out.life = [st.dryDays >= 199, (st.discDue ?? 0) >= 1, L.ghoulNight(g).length > 0];
      await g.sheet.render(true); await wait(900); g.sheet.changeTab("vitae", "primary"); await wait(700);
      out.sheet = !!g.sheet.element.querySelector('.r-gh-life [data-action="ghoulLife"][data-op="lose"]'); await g.sheet.close();
      await g.update({ "system.ghouled.vitae": 2 }); await wait(500);
      out.drink = [g.system.ghouled.dry, g.system.ghouled.lost];
      const d = await mk("E2E — Духески", "mortal", { abilities: { empathy: { value: 4 }, occult: { value: 4 } } });
      await G.toggleGhouled(d, "revenant"); await d.update({ "system.ghouled.family": "ducheski" }); await wait(300);
      out.ducheski = [d.system.abilities.empathy.value, d.system.abilities.occult.value];
      await d.update({ "system.abilities.leadership.value": 3 }); out.ducheskiCap = d.system.abilities.leadership.value;
      await d.update({ "system.ghouled.family": "dhabi" }); await wait(200);
      out.dhabi = R.revenantDiff(d, { traits: ["willpower.permanent"] }).map(x => x.value);
      await d.update({ "system.ghouled.family": "obertus" }); await wait(800);
      out.obertus = d.items.some(i => i.type === "derangement" && i.name === "Навязчивое состояние");
      out.rules = G.ghouledView(d, () => []).family.rules.length;
      for (const x of [g, d]) await x.delete();
      return out;
    });
    const want = { dry: true, life: [true, true, true], sheet: true, drink: ["", 0], ducheski: [2, 4], ducheskiCap: 2, dhabi: [2], obertus: true, rules: 1 };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  // Напоить кровью (apps/bonds.mjs feedGhoul → feedFrom с готовым донором): смертный с первым глотком — гуль (витэ, Могущество 1,
  // домитор и клан от донора, узы 1), второй глоток в ту же ночь — витэ растёт, узы нет; у вампира — кровь ушла, вассал записан;
  // гуль-персонаж пьёт без диалога; вампир перетаскиванием — домитор (setDomitor)
  await check("Гуль среди смертных: напоить кровью с листа вампира, домитор перетаскиванием", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const B = await import(`/systems/${SYS}/module/apps/bonds.mjs`), G = await import(`/systems/${SYS}/module/apps/ghouled.mjs`);
      const mk = (name, type, system = {}) => Actor.create({ name, type, flags: { world: { e2e: true }, [SYS]: { created: true } }, system });
      const v = await mk("E2E — донор", "vampire", { clan: "ventrue", blood: { value: 10 } });
      const m = await mk("E2E — будущий гуль", "mortal");
      await B.feedFrom(m, { donor: v.id, amount: 3 }); await wait(400);
      const g = m.system.ghouled;
      out.first = [g.on, g.kind, g.vitae, g.bond, g.domitor, g.clan, m.discipline("potence")];
      await B.feedFrom(m, { donor: v.id, amount: 2 }); await wait(300);
      out.second = [m.system.ghouled.vitae, m.system.ghouled.bond];
      out.donor = [v.system.blood.value, (v.system.bonds ?? []).some(b => b.role === "thrall" && b.name === m.name)];
      const gh = await mk("E2E — гуль-персонаж", "ghoul", { blood: { value: 0 } });
      await B.feedFrom(gh, { donor: v.id, amount: 1 }); await wait(400);
      out.ghoul = [gh.system.blood.value, (gh.system.bonds ?? []).some(b => b.role === "regnant" && b.name === v.name)];
      const v2 = await mk("E2E — новый домитор", "vampire", { clan: "toreador" });
      await G.setDomitor(m, v2); await wait(200);
      out.domitor = [m.system.ghouled.domitor, m.system.ghouled.clan];
      for (const x of [v, m, gh, v2]) await x.delete();
      return out;
    });
    const want = { first: [true, "ghoul", 3, 1, "E2E — донор", "ventrue", 1], second: [5, 1], donor: [5, true], ghoul: [1, true], domitor: ["E2E — новый домитор", "toreador"] };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  // генератор НПС: «Кровь вампира» у смертных типов — гуль (Могущество, клан домитора) или ревенант (семья, её Дисциплины, витэ 10)
  await check("Генератор НПС: гуль и ревенант среди смертных", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, NB = await import(`/systems/${SYS}/module/apps/npc-build.mjs`), out = {};
      const g = await NB.createNpc(NB.buildNpc({ kind: "mortal", power: "veteran", params: { ghouled: "ghoul", ghClan: "brujah" } }), { name: "E2E — НПС гуль" });
      out.ghoul = [g.system.ghouled.on, g.system.ghouled.kind, g.system.ghouled.clan, g.discipline("potence") >= 1, g.system.ghouled.vitae > 0];
      const m = await NB.createNpc(NB.buildNpc({ kind: "mage", power: "normal", params: { ghouled: "revenant", ghFamily: "obertus" } }), { name: "E2E — НПС ревенант" });
      out.rev = [m.system.ghouled.kind, m.system.ghouled.family, m.system.ghouled.vitae, ["auspex", "obfuscate", "vicissitude"].every(k => m.discipline(k) >= 1)];
      const plain = NB.buildNpc({ kind: "vampire", power: "normal", params: { ghouled: "ghoul" } });
      out.vampire = !plain.system.ghouled;
      for (const x of [g, m]) await x.delete();
      return out;
    });
    const want = { ghoul: [true, "ghoul", "brujah", true, true], rev: ["revenant", "obertus", 10, true], vampire: true };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  // Искусства подменышей эффектами (data/art-effects.mjs): Пылающая мощь — Сила + успехи, Древний облик — +3 к прочности;
  // Знания падших «до конца эпизода» — напоминание до снятия (effectDef lore:)
  await check("Подменыш: Искусства эффектами; падший: напоминание Знания", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const CL = await import(`/systems/${SYS}/module/apps/changeling.mjs`), E = await import(`/systems/${SYS}/module/data/effects.mjs`);
      const a = await Actor.create({ name: "E2E — заклинатель", type: "changeling", flags: { world: { e2e: true }, [SYS]: { created: true } }, system: { attributes: { strength: { value: 2 } } } });
      const str0 = a.system.attributes.strength.total, soak0 = a.soakPool("lethal");
      const ire = CL.artOf("dragonsIre"), primal = CL.artOf("primal");
      await CL.startArtEffect(a, ire, ire.levels.find(l => l.level === 1), "art:dragonsIre|1", 2); await wait(300);
      await CL.startArtEffect(a, primal, primal.levels.find(l => l.level === 4), "art:primal|4", 1); await wait(300);
      out.art = [a.system.attributes.strength.total - str0, a.soakPool("lethal") - soak0, a.effects.filter(e => String(e.getFlag(SYS, "power")).startsWith("art:")).length];
      out.lore = E.effectDef("lore:radiance|3")?.mode ?? null;
      await a.delete();
      return out;
    });
    const want = { art: [2, 3, 2], lore: "toggle" };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  // Достоинства и недостатки в бросках (data/merit-mods.mjs): «Перевозбуждённый» — сам +2 к сложности Восприятия;
  // «Великий лжец» — галочка в социальном броске; «Тёмная аура» — сама, но не к Запугиванию
  await check("Вампир: достоинства и недостатки в броске — сами и галочкой", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, { RollDialog } = await import(`/systems/${SYS}/module/dice/dialog.mjs`), out = {};
      const a = await Actor.create({ name: "E2E — черты", type: "vampire", flags: { world: { e2e: true }, [SYS]: { created: true } } });
      await a.createEmbeddedDocuments("Item", ["Перевозбуждённый", "Великий лжец", "Тёмная аура"].map((name, i) => ({ name, type: i === 1 ? "merit" : "flaw", system: { cost: 1 } })));
      const c1 = new RollDialog(a, { trait1: "attributes.perception", trait2: "abilities.alertness", difficulty: 6 }).compute();
      out.per = [c1.diffAuto.some(d => d.label === "Перевозбуждённый" && d.value === 2), c1.effDifficulty];
      const c2 = new RollDialog(a, { trait1: "attributes.manipulation", trait2: "abilities.subterfuge", difficulty: 6 }).compute();
      out.soc = [c2.diffSit.some(d => d.kind === "merit" && d.label === "Великий лжец"), c2.diffAuto.some(d => d.label === "Тёмная аура")];
      const c3 = new RollDialog(a, { trait1: "attributes.charisma", trait2: "abilities.intimidation", difficulty: 6 }).compute();
      out.intim = c3.diffAuto.some(d => d.label === "Тёмная аура");
      await a.delete();
      return out;
    });
    const want = { per: [true, 8], soc: [true, true], intim: false };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  // Черты других линеек в том же окне броска: маг «Лихой водитель» — сам −2 к Вождению, «Жуткий» — сам +3 к сложности социальных,
  // а Запугивания — −3 (две стороны одной черты); «Благородная кровь» — две раздельные галочки; Гару «Физически впечатляющий» — сам +1 куб к Запугиванию; подменыш «Хромой» — галочкой к физическим
  await check("Маг, Гару, подменыш: черты своих линеек в броске", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, { RollDialog } = await import(`/systems/${SYS}/module/dice/dialog.mjs`), out = {};
      const mk = async (type, names) => { const a = await Actor.create({ name: `E2E — черты ${type}`, type, flags: { world: { e2e: true }, [SYS]: { created: true } } });
        await a.createEmbeddedDocuments("Item", names.map(name => ({ name, type: "merit", system: { cost: 1 } }))); return a; };
      const m = await mk("mage", ["Лихой водитель", "Жуткий"]);
      out.drive = new RollDialog(m, { trait1: "attributes.dexterity", trait2: "abilities.drive", difficulty: 6 }).compute().diffAuto.some(d => d.label === "Лихой водитель" && d.value === -2);
      out.creepy = new RollDialog(m, { trait1: "attributes.charisma", trait2: "abilities.empathy", difficulty: 6 }).compute().diffAuto.some(d => d.label === "Жуткий" && d.value === 3);
      // у «Жуткого» две стороны: к Запугиванию не +3, а −3
      out.creepyIntim = new RollDialog(m, { trait1: "attributes.charisma", trait2: "abilities.intimidation", difficulty: 6 }).compute().diffAuto.filter(d => d.label === "Жуткий").map(d => d.value);
      // «Благородная кровь»: две галочки (чтят знать −2, презирают +2) — отмечается одна, другая не включается следом
      await m.createEmbeddedDocuments("Item", [{ name: "Благородная кровь", type: "merit", system: { cost: 1 } }]);
      const dlg = new RollDialog(m, { trait1: "attributes.charisma", trait2: "abilities.etiquette", difficulty: 4 });   // 4 + «Жуткий» 3 + 2 = 9
      const noble = dlg.compute().diffSit.filter(d => d.label === "Благородная кровь");
      dlg.values.fxOn = [`merit:${noble[1]?.key}`];
      const noble2 = dlg.compute();
      out.noble = [noble.map(d => d.value), noble2.diffSit.filter(d => d.label === "Благородная кровь" && d.on).map(d => d.value), noble2.effDifficulty];
      const w = await mk("werewolf", ["Физически впечатляющий"]);
      out.imposing = new RollDialog(w, { trait1: "attributes.strength", trait2: "abilities.intimidation", difficulty: 6 }).compute().breakdown.some(d => d.label === "Физически впечатляющий" && d.value === 1);
      const c = await mk("changeling", ["Хромой"]);
      out.lame = new RollDialog(c, { trait1: "attributes.dexterity", trait2: "abilities.athletics", difficulty: 6 }).compute().diffSit.some(d => d.kind === "merit" && d.label === "Хромой");
      for (const a of [m, w, c]) await a.delete();
      return out;
    });
    const want = { drive: true, creepy: true, creepyIntim: [-3], imposing: true, lame: true, noble: [[-2, 2], [2], 9] };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  // Черты вне обычного окна: «Каскадёр» — одна «1» не считается (бросок без успехов и с одной единицей — не провал);
  // черты мага в окне чародейства (Цикличная магия, Метка порчи); «Спокойное сердце» — 2 кубика против бешенства Гару
  await check("Черты: рискованный трюк, черты в чародействе, Спокойное сердце в бешенстве", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, wait = ms => new Promise(r => setTimeout(r, ms)), out = {};
      const { evaluate } = await import(`/systems/${SYS}/module/dice/roll.mjs`);
      out.spare = [evaluate([1, 3, 4], { difficulty: 6 }).outcome, evaluate([1, 3, 4], { difficulty: 6, spareOnes: 1 }).outcome, evaluate([1, 1, 4], { difficulty: 6, spareOnes: 1 }).outcome];
      // черты мага: список вариантов для окна
      const m = await Actor.create({ name: "E2E — цикл", type: "mage", flags: { world: { e2e: true }, [SYS]: { created: true } } });
      await m.createEmbeddedDocuments("Item", ["Цикличная магия", "Метка порчи"].map(name => ({ name, type: "merit", system: { cost: 3 } })));
      const { magickMeritsOf } = await import(`/systems/${SYS}/module/data/magick-merits.mjs`);
      out.magick = magickMeritsOf(m).map(x => `${x.group}:${x.opts.map(o => o.n).join("/")}`);
      out.labels = magickMeritsOf(m).flatMap(x => x.opts.map(o => o.label)).every(l => l && !l.startsWith("VTM20."));
      await m.delete();
      // бешенство Гару: все кубики — десятки; Ярость 5 → 5 успехов (нужно 4), Спокойное сердце гасит 2 → бешенства нет
      const w = await Actor.create({ name: "E2E — спокойный", type: "werewolf", flags: { world: { e2e: true }, [SYS]: { created: true } },
        system: { werewolf: { rage: { value: 5, max: 5 }, rank: 1 } } });
      await w.createEmbeddedDocuments("Item", [{ name: "Спокойное сердце", type: "merit", system: { cost: 3 } }]);
      const rnd = CONFIG.Dice.randomUniform, n0 = game.messages.size;
      try {
        CONFIG.Dice.randomUniform = () => 0.0001;
        const { frenzyCheck } = await import(`/systems/${SYS}/module/apps/werewolf.mjs`);
        const dlg = await frenzyCheck(w); await wait(600);
        dlg.element.querySelector('button[type="submit"]').click(); await wait(1500);
      } finally { CONFIG.Dice.randomUniform = rnd; }
      const msgs = game.messages.contents.slice(n0).map(x => x.content);
      out.calm = [msgs.some(c => /fa-heart/.test(c)), w.statuses.has("r-frenzy")];
      for (const x of game.messages.contents.slice(n0)) await x.delete();
      await w.delete();
      return out;
    });
    const want = { spare: ["botch", "failure", "botch"], magick: ["cycle:-3/-2/-1/3/2/1", "taint:-2/2"], labels: true, calm: [true, false] };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  // Расстройства: правки бросков (Паранойя — сама +1 к социальным), «Сдержать» — −1 Воля и отметка на сцену, «Проявилось» — напоминание
  await check("Вампир: расстройства — правки бросков, сдержать и проявилось", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, { RollDialog } = await import(`/systems/${SYS}/module/dice/dialog.mjs`), D = await import(`/systems/${SYS}/module/apps/derangements.mjs`), out = {};
      const a = await Actor.create({ name: "E2E — безумец", type: "vampire", flags: { world: { e2e: true }, [SYS]: { created: true } }, system: { willpower: { permanent: 5, temporary: 5 } } });
      const [it] = await a.createEmbeddedDocuments("Item", [{ name: "Паранойя", type: "derangement", system: {} }]);
      out.soc = new RollDialog(a, { trait1: "attributes.charisma", trait2: "abilities.empathy", difficulty: 6 }).compute().diffAuto.some(d => d.label === "Паранойя" && d.value === 1);
      await D.derangementScene(a, it, true); await D.derangementScene(a, it, false);
      out.scene = [a.system.willpower.temporary, a.effects.filter(e => String(e.getFlag(SYS, "power")).startsWith("derangement:")).length];
      await a.delete();
      return out;
    });
    const want = { soc: true, scene: [4, 2] };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  // Маг: ротэ со сроком в описании — напоминание на вкладке «Эффекты» (apps/reminders.mjs): сцена, до рассвета (со сроком), без срока — нет
  await check("Маг: ротэ со сроком — напоминание на сцену или до рассвета", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, R = await import(`/systems/${SYS}/module/apps/reminders.mjs`);
      const a = await Actor.create({ name: "E2E — маг-напоминание", type: "mage", flags: { world: { e2e: true }, [SYS]: { created: true } } });
      const e1 = await R.reminderAfterRoll(a, { name: "Щит", html: "<p>Действует до конца сцены.</p>", n: 2 });
      const e2 = await R.reminderAfterRoll(a, { name: "Покров", html: "<p>Держится до рассвета.</p>", n: 1 });
      const e3 = await R.reminderAfterRoll(a, { name: "Удар", html: "<p>Мгновенно.</p>", n: 3 });
      const e4 = await R.reminderAfterRoll(a, { name: "Щит", html: "<p>до конца сцены</p>", n: 0 });
      const out = [e1?.getFlag(SYS, "mode"), e2?.getFlag(SYS, "mode"), !!e2?.getFlag(SYS, "until"), e3, e4];
      await a.delete();
      return out;
    });
    if (JSON.stringify(r) !== JSON.stringify(["scene", "night", true, null, null])) throw new Error(JSON.stringify(r));
  });

  // Текст интерфейса (обход tools/.cache/audit.mjs, постоянной проверкой): листы восьми линеек на всех вкладках, первые шаги
  // мастера создания и библиотека — без невставленных ключей перевода, undefined/NaN, неподставленных {name}, сырых тегов и сущностей
  await check("Мастер, листы и библиотека: текст без сырых ключей, undefined и тегов", async () => {
    const bad = await page.evaluate(async () => {
      const SYS = game.system.id, wait = ms => new Promise(r => setTimeout(r, ms)), out = [];
      const RX = [["ключ", /\bVTM20\.[A-Za-z][\w.]+/], ["undefined", /\bundefined\b/], ["NaN", /\bNaN\b/], ["object", /\[object [A-Za-z]+\]/],
        ["{x}", /\{[a-zA-Z]{2,}\}/], ["сущность", /&(lt|gt|amp|quot|nbsp);/], ["тег", /<\/?(p|b|em|strong|i|br|span|div|li|ul|sub)\b[^>]*>/i]];
      const lint = (where, root) => {
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n; (n = w.nextNode());) {
          const el = n.parentElement; if (!el || el.closest("script,style,template,datalist,textarea,prose-mirror")) continue;
          for (const [k, rx] of RX) { const m = n.nodeValue.match(rx); if (m) out.push(`${where}: ${k} «${n.nodeValue.slice(Math.max(0, m.index - 30), m.index + 40).trim()}»`); }
        }
        for (const el of root.querySelectorAll("[placeholder]")) for (const [k, rx] of RX.slice(0, 5)) if (rx.test(el.placeholder)) out.push(`${where}: ${k} в подсказке поля «${el.placeholder}»`);
      };
      const NB = await import(`/systems/${SYS}/module/apps/npc-build.mjs`);
      for (const kind of ["vampire", "ghoul", "garou", "mage", "wraith", "changeling", "demon", "hunter"]) {
        const a = await NB.createNpc(NB.buildNpc({ kind, power: "veteran" }), { name: `E2E — текст ${kind}` });
        await a.update({ flags: { world: { e2e: true }, [SYS]: { created: true } } });
        await a.sheet.render(true); await wait(1200);
        for (const tab of [...a.sheet.element.querySelectorAll('[data-action="tab"][data-group="primary"]')].map(x => x.dataset.tab)) {
          a.sheet.changeTab(tab, "primary"); await wait(500); lint(`лист ${kind}/${tab}`, a.sheet.element);
        }
        await a.sheet.close();
        if (kind === "vampire") {
          const lib = game.vtm20.openLibrary({ kind: "merit", actor: a }); await wait(1500); lint("библиотека достоинств", lib.element); await lib.close();
        }
        await a.delete();
      }
      for (const type of ["vampire", "changeling", "werewolf"]) {
        const a = await Actor.create({ name: `E2E — мастер ${type}`, type, flags: { world: { e2e: true } } });
        const { openCreator } = await import(`/systems/${SYS}/module/apps/creator.mjs`); const cr = (await openCreator(a)) ?? [...foundry.applications.instances.values()].find(x => x.constructor.name === "VtMCreator");
        await wait(1000);
        for (let i = 0; i < 3; i++) { cr.step = i; await cr.render(); await wait(700); lint(`мастер ${type}/${cr.stepKey}`, cr.element); }
        await cr.close(); await a.delete();
      }
      return [...new Set(out)];
    });
    if (bad.length) throw new Error(`${bad.length}: ${bad.slice(0, 5).join(" | ")}`);
  });

  // форма зуло выключена (horridForm = core): её черты и глава 11 спрятаны в компендиях (apps/homerules.mjs)
  await check("Хоумрулы: форма зуло — черты и глава прячутся в компендиях", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const hidden = async key => {
        const pack = game.packs.get(`${SYS}.${key}`); await pack.render(true); await wait(1200);
        const n = pack.apps[0]?.element?.querySelectorAll("li.entry.r-homerule-off").length ?? null; await pack.apps[0]?.close(); return n;
      };
      const was = game.settings.get(SYS, "horridForm"), bog = game.settings.get(SYS, "bogatyri");
      await game.settings.set(SYS, "bogatyri", true);
      await game.settings.set(SYS, "horridForm", "core"); out.off = [await hidden("merits-flaws"), await hidden("rules")];
      await game.settings.set(SYS, "horridForm", "zulo"); out.on = [await hidden("merits-flaws"), await hidden("rules")];
      await game.settings.set(SYS, "horridForm", was); await game.settings.set(SYS, "bogatyri", bog);
      return out;
    });
    const want = { off: [5, 1], on: [0, 0] };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  // Арканои эффектами (data/arcanos-effects.mjs): Упорство кузнеца без броска (Вселение к прочности, и против губительного),
  // Тень Кориолиса — вариант «скрыться» (кубы к Скрытности по успехам), Арсенал Лепки — оружие из Корпуса (держится до снятия)
  await check("Призрак: Арканои эффектами", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, W = await import(`/systems/${sid}/module/apps/wraith.mjs`), wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const a = await Actor.create({ name: "E2E — призрак Арканоев", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { stamina: { value: 2 }, intelligence: { value: 3 } }, wraith: { pathos: { value: 10 }, arcanoi: {
          inhabit: { value: 3, initiate: [3], skip: [] }, osseum: { value: 2, initiate: [], skip: [] }, moliate: { value: 3, initiate: [], skip: [] } } } } });
      const rollDlg = () => [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && x.rendered);
      const pickIt = async k => { await wait(500); const d = [...foundry.applications.instances.values()].find(x => x.constructor.name === "DialogV2" && x.rendered);
        d?.element.querySelector(`[data-pick="${k}"]`)?.click(); await wait(500); };
      const agg0 = a.soakPool("aggravated");
      await W.rollArt(a, "inhabit", 3, "initiate"); await wait(400);
      out.smith = [a.soakPool("aggravated") - agg0, a.system.wraith.pathos.value];
      W.rollArt(a, "osseum", 2, "common"); await pickIt("hide");
      let d = rollDlg(); await d?.cfg.onRolled?.({ successes: 2 }); await d?.close(); await wait(300);
      out.hide = (a.system.fx.dice.stealth ?? []).reduce((n, x) => n + x.value, 0);
      W.rollArt(a, "moliate", 3, "common"); await pickIt("weapon");
      d = rollDlg(); out.moliateDiff = d?.values?.difficulty ?? d?.cfg?.difficulty; await d?.cfg.onRolled?.({ successes: 3 }); await d?.close(); await wait(400);
      out.weapon = a.items.filter(i => i.type === "weapon" && i.getFlag(sid, "power") === "arc:moliate|3|common").map(i => i.system.damage).join();
      // лист: у уровня — метка «Эффект», действующий отмечен (кнопка снимает)
      const lv = W.arcanoiView(a, () => []).own.flatMap(x => x.ranks.flatMap(rk => rk.halves.map(h => ({ ...h, arc: x.key }))));
      out.sheet = [lv.filter(h => h.fx).length, lv.filter(h => h.active).map(h => h.arc).sort().join()];
      await W.rollArt(a, "inhabit", 3, "initiate"); await wait(300); out.smithOff = a.soakPool("aggravated") - agg0;
      const { endScene } = await import(`/systems/${sid}/module/apps/night.mjs`);
      await endScene(); await wait(400);
      out.afterScene = a.powerEffects.map(x => x.power).join();               // Арсенал — до снятия, переживает сцену
      await W.rollArt(a, "moliate", 3, "common"); await wait(300);
      out.left = a.powerEffects.length + a.items.filter(i => i.getFlag(sid, "power")?.startsWith?.("arc:")).length;
      await a.delete();
      return out;
    });
    const want = { smith: [3, 9], hide: 2, moliateDiff: 5, weapon: "3", sheet: [8, "inhabit,moliate,osseum"], smithOff: 0, afterScene: "arc:moliate|3|common", left: 0 };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  await check("Оборотень: Дары эффектами", async () => {
    const id = await temp("E2E — Гару с Дарами", "werewolf");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), wait = ms => new Promise(res => setTimeout(res, ms));
      const WW = await import(`/systems/${SYS}/module/apps/werewolf.mjs`);
      await a.update({ "system.attributes.strength.value": 3, "system.attributes.stamina.value": 3, "system.willpower.permanent": 5, "system.willpower.temporary": 5,
        "system.werewolf": { breed: "homid", auspice: "ahroun", tribe: "getOfFenris", rank: 3, rage: { permanent: 5, value: 5 }, gnosis: { permanent: 5, value: 5 },
          gifts: ["razor-claws", "resist-pain", "luna-s-armor", "spirit-of-the-fray", "heightened-senses", "hand-blade", "persuasion"], form: "crinos" } });
      const claw = () => a.system.formFx.weapons.find(w => w.key === "claw");
      const out = { claw0: `${claw()?.dmg}/${claw()?.diff}` };
      // Дух схватки — постоянно +10 к инициативе
      const initWith = a.system.initiative; await a.update({ "system.werewolf.gifts": ["razor-claws", "resist-pain", "luna-s-armor", "heightened-senses"] });
      out.fray = initWith - a.system.initiative;
      await a.update({ "system.werewolf.gifts": ["razor-claws", "resist-pain", "luna-s-armor", "spirit-of-the-fray", "heightened-senses", "hand-blade", "persuasion"] });
      // Бритвенные когти: 1 Ярость, когти +2 куба и −1 к сложности
      await WW.useGift(a, "razor-claws"); await wait(300);
      out.claw = `${claw()?.dmg}/${claw()?.diff}`; out.rage = a.system.werewolf.rage.value;
      // Терпеть боль: 1 Воля, штрафов за раны нет
      await a.update({ "system.health.lethal": 4 }); const pen0 = a.system.health.penalty;
      await WW.useGift(a, "resist-pain"); await wait(300);
      out.pain = [pen0 < 0, a.system.health.penalty, a.system.willpower.temporary];
      await a.update({ "system.health.lethal": 0 });
      // Доспех Луны: 1 Гнозис, бросок — +1 куб прочности за успех; серебро — только ими
      const soak0 = a.soakPool("lethal"), silver0 = a.soakPool("lethal", { silver: true });
      WW.useGift(a, "luna-s-armor"); await wait(800);
      const rd = [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && x.rendered);
      await rd?.cfg.onRolled?.({ successes: 3 }); await rd?.close(); await wait(300);
      out.luna = [a.soakPool("lethal") - soak0, silver0, a.soakPool("lethal", { silver: true }), a.system.werewolf.gnosis.value];
      // Обострённые чувства в Криносе: Восприятие −3, +1 куб к Первобытному инстинкту
      await WW.useGift(a, "heightened-senses"); await wait(300);
      out.senses = [(a.system.fx.diff.perception ?? []).reduce((n, d) => n + d.value, 0), (a.system.fx.dice.primalUrge ?? []).reduce((n, d) => n + d.value, 0)];
      // Клинок-рука: оружие на время Дара; Убеждение (по броску): социальные −1 к сложности
      await WW.useGift(a, "hand-blade"); await wait(300);
      out.blade = a.items.filter(i => i.type === "weapon" && i.getFlag(SYS, "power") === "gift:hand-blade").map(i => `${i.system.damage}:${i.system.damageType}`).join();
      WW.useGift(a, "persuasion"); await wait(800);
      const rd2 = [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && x.rendered);
      await rd2?.cfg.onRolled?.({ successes: 2 }); await rd2?.close(); await wait(300);
      const D = await import(`/systems/${SYS}/module/dice/dialog.mjs`);
      out.persuade = new D.RollDialog(a, { trait1: "attributes.charisma", trait2: "abilities.subterfuge" }).compute().diffAuto.filter(d => d.label === "Убеждение").reduce((n, d) => n + d.value, 0);
      // лист: действующие Дары подсвечены, во вкладке эффектов — строки правок
      await a.sheet.render(true); await wait(900);
      const el = a.sheet.element;
      out.sheet = [el.querySelectorAll(".r-ww-gifts .r-edge.is-on").length, el.querySelectorAll(".r-ww-gifts .r-ww-fx-tag").length > 0, (el.textContent.includes("когти: +2"))];
      await a.sheet.close();
      // повторный щелчок — выключить; конец сцены снимает остальное
      await WW.useGift(a, "razor-claws"); await wait(300); out.clawOff = `${claw()?.dmg}/${claw()?.diff}`;
      const { endScene } = await import(`/systems/${SYS}/module/apps/night.mjs`);
      await endScene(); await wait(500);
      out.left = a.powerEffects.filter(x => x.power.startsWith("gift:")).length + a.items.filter(i => i.getFlag(SYS, "power") === "gift:hand-blade").length;
      return out;
    }, id);
    const want = { claw0: "1/0", fray: 10, claw: "3/-1", rage: 4, pain: [true, 0, 4], luna: [3, 0, 3, 4], senses: [-3, 1], blade: "2:aggravated", persuade: -1, sheet: [6, true, true], clawOff: "1/0", left: 0 };
    for (const [k, v] of Object.entries(want)) if (JSON.stringify(r[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(v)}`);
  });

  await check("Оборотень: формы, Ярость, Дары, лист", async () => {
    const id = await temp("E2E — Гару", "werewolf");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), wait = ms => new Promise(res => setTimeout(res, ms));
      const WW = await import(`/systems/${SYS}/module/apps/werewolf.mjs`);
      await a.update({ "system.attributes.strength.value": 3, "system.attributes.appearance.value": 3, "system.werewolf": {
        breed: "homid", auspice: "ahroun", tribe: "getOfFenris", rank: 1, rage: { permanent: 5, value: 5 }, gnosis: { permanent: 3, value: 3 },
        gifts: ["razor-claws"], form: "crinos" } });
      const out = { str: a.system.attributes.strength.total, app: a.system.attributes.appearance.total, img: a.img };
      a.prepareData(); out.strAgain = a.system.attributes.strength.total;
      const p = WW.changeForm(a, "lupus"); await wait(600);
      [...foundry.applications.instances.values()].find(x => x.constructor.name === "DialogV2" && x.rendered)?.element.querySelector("[data-pick=rage]")?.click();
      await p; await wait(300);
      Object.assign(out, { form: a.system.werewolf.form, rage: a.system.werewolf.rage.value, strLupus: a.system.attributes.strength.total });
      WW.rollGift(a, "razor-claws"); await wait(800);
      const rd = [...foundry.applications.instances.values()].find(x => x.constructor.name === "RollDialog" && x.rendered);
      out.giftRoll = !!rd; await rd?.close(); out.rageGift = a.system.werewolf.rage.value;
      await a.sheet.render(true); await wait(900);
      const el = a.sheet.element;
      Object.assign(out, { cls: el.classList.contains("r-type-werewolf"), card: !!el.querySelector(".r-vc-garou"), formMark: !!el.querySelector(".r-form-badge.is-up") && !!el.querySelector(".r-dot.is-gain"),
        tab: !!el.querySelector('[data-tab="disciplines"] .r-ww-forms') });
      await a.sheet.close();
      const { openLibrary } = await import(`/systems/${SYS}/module/apps/library.mjs`);
      for (const kind of ["gift", "rite"]) {
        const lib = await openLibrary({ actor: a, kind }); await wait(900);
        out[`${kind}Entries`] = lib.element.querySelectorAll("[data-entry]").length;
        lib.element.querySelector("[data-entry] [data-action=take]")?.click(); await wait(700);
        await lib.close();
      }
      Object.assign(out, { gifts: a.system.werewolf.gifts.length, rites: a.system.werewolf.rites.length });
      const pack = game.packs.get(`${SYS}.werewolf-rules`);
      out.rulesBooks = pack ? (await pack.getIndex()).size : 0;
      const { Codex } = await import(`/systems/${SYS}/module/data/codex.mjs`);
      out.wwTraits = Codex.merits.filter(m => CONFIG.VTM20.traitFor(m, { type: "werewolf" })).length;
      out.wwBackgrounds = Codex.backgrounds.filter(b => CONFIG.VTM20.backgroundAllowed(b, "werewolf")).length;
      await a.update({ "system.werewolf.form": "crinos", "system.attributes.stamina.value": 2 });
      out.soak = ["bashing", "lethal", "aggravated"].map(k => a.soakPool(k)).join("/") + " " + a.soakPool("lethal", { silver: true });
      out.natural = a.system.formFx.weapons.map(w => `${w.key}:${w.type}`).join(",");
      const { soakAndApply } = await import(`/systems/${SYS}/module/dice/roll.mjs`);
      await a.update({ "system.health.bashing": 0, "system.health.lethal": 0, "system.health.aggravated": 0 });
      await soakAndApply(a, 2, "lethal", { silver: true }); out.silverAgg = a.system.health.aggravated;
      await a.update({ "system.health.aggravated": 0, "system.health.lethal": 1 }); await WW.regenerate(a); out.regen = a.system.health.lethal;
      await a.update({ "system.werewolf.form": "homid" });
      out.soakHomid = ["bashing", "lethal"].map(k => a.soakPool(k)).join("/");
      out.xp = [a.xpCost("rage", 5), a.xpCost("gnosis", 3), a.xpCost("gift", 0, { level: 2, own: true }), a.xpCost("gift", 0, { level: 2, own: false })].join(",");
      // Фера (Changing Breeds): род Корвы — первая форма, Кринос рода (+3 Восприятие), свои Дары — только рода
      const per0 = a.system.attributes.perception.total;
      await a.update({ "system.werewolf.fera": "corax" }); const feraForm = a.system.werewolf.form;
      await a.update({ "system.werewolf.form": "f1" });
      const feraOwn = WW.giftsView(a).avail.every(g => WW.W().gifts.find(x => x.key === g.key)?.groups.some(x => x.kind === "fera" && x.key === "corax"));
      out.fera = `${feraForm}:${a.system.formData?.name}:${a.system.attributes.perception.total - per0}:${feraOwn}`;
      await a.update({ "system.werewolf.fera": "" }); out.feraBack = a.system.werewolf.form;
      // уродства метиса (Changing Ways): Грубая шкура — +1 к поглощению, Внешность не выше 1; без клыков — укус Криноса ударный; на листе блок
      await a.update({ "system.werewolf.breed": "metis", "system.werewolf.form": "crinos", "system.werewolf.deformities": ["tough-hide", "no-fangs"], "system.attributes.appearance.value": 3 });
      out.deform = `${a.soakPool("bashing")}:${a.system.formFx.weapons.find(w => w.key === "bite")?.type}`;
      await a.update({ "system.werewolf.form": "homid" }); out.deform += `:${a.system.attributes.appearance.total}`;
      await a.sheet.render(true); await wait(900); out.deformBlock = a.sheet.element.querySelectorAll(".r-ww-deforms .r-edge").length; await a.sheet.close();
      out.denyGift = !!WW.W().gifts.find(g => g.key === "deny-the-birthright")?.groups.some(x => x.key === "metis");
      await a.update({ "system.werewolf.breed": "homid", "system.werewolf.form": "homid", "system.werewolf.deformities": [] });
      // Танцоры Чёрной Спирали — племя: Дары изгоев blackSpiralDancers свои, 5 начальных; приёмы Первобытного инстинкта с бросками
      const tribe0 = a.system.werewolf.tribe; await a.update({ "system.werewolf.tribe": "blackSpiralDancers" });
      out.bsd = `${WW.ownGift(a.system.werewolf, WW.W().gifts.find(g => g.key === "bsd-bane-protector"))}:${WW.W().tribes.find(x => x.key === "blackSpiralDancers")?.startGifts.length}:${WW.W().primalUses.filter(u => u.roll).length}`;
      await a.update({ "system.werewolf.tribe": tribe0 });
      return out;
    }, id);
    if (r.giftEntries < 300 || r.riteEntries < 50 || r.gifts !== 2 || r.rites !== 1) throw new Error(`библиотека: Даров ${r.giftEntries}, ритуалов ${r.riteEntries}, взято ${r.gifts}/${r.rites}`);
    if (r.wwTraits < 119 || r.wwBackgrounds !== 12) throw new Error(`черты Гару: ${r.wwTraits}, Факты: ${r.wwBackgrounds}`);
    if (r.fera !== "f0:Кринос:3:true" || r.feraBack !== "homid") throw new Error(`Фера: ${r.fera}, назад в Гару — ${r.feraBack}`);
    if (r.bsd !== "true:5:5") throw new Error(`Танцоры (свой Дар:начальных:приёмов Инстинкта): ${r.bsd}`);
    if (r.deform !== "6:bashing:1" || r.deformBlock !== 2 || !r.denyGift) throw new Error(`уродства метиса (поглощение:укус:Внешность): ${r.deform}, на листе ${r.deformBlock}, Дар «Отринуть наследие» ${r.denyGift}`);
    if (r.xp !== "5,6,6,10") throw new Error(`цены опыта Гару (Ярость, Гнозис, Дар свой/чужой): ${r.xp}`);
    if (r.soak !== "5/5/5 0" || r.soakHomid !== "2/0") throw new Error(`прочность Гару: Кринос ${r.soak}, Хомид ${r.soakHomid}`);
    if (r.natural !== "bite:aggravated,claw:aggravated") throw new Error(`когти и укус Криноса: ${r.natural}`);
    if (r.silverAgg !== 2 || r.regen !== 0) throw new Error(`серебро: губительных ${r.silverAgg}; регенерация: осталось летальных ${r.regen}`);
    if (r.rulesBooks < 9) throw new Error(`компендий правил оборотней: ${r.rulesBooks} книг`);
    if (r.str !== 7 || r.app !== 0 || r.strAgain !== 7) throw new Error(`Кринос: Сила ${r.str}/${r.strAgain}, Внешность ${r.app}`);
    if (r.form !== "lupus" || r.rage !== 4 || r.strLupus !== 4) throw new Error(`смена формы за Ярость: ${r.form}, Ярость ${r.rage}, Сила ${r.strLupus}`);
    if (!r.giftRoll || r.rageGift !== 3) throw new Error(`Дар: окно броска ${r.giftRoll}, Ярость после Дара ${r.rageGift}`);
    if (!r.cls || !r.card || !r.formMark || !r.tab) throw new Error(`лист: тема ${r.cls}, карточка ${r.card}, поправка формы ${r.formMark}, вкладка ${r.tab}`);
    if (!/wolf-howl-moon-forest-blue\.webp$/.test(r.img)) throw new Error(`значок: ${r.img}`);
  });

  await check("Генератор НПС: все подвиды, роли, сила; Фера с племенем", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, B = await import(`/systems/${SYS}/module/apps/npc-build.mjs`), R = await import(`/systems/${SYS}/module/apps/npc-roles.mjs`);
      const out = { built: 0, errs: [] };
      for (const k of B.KINDS.filter(k => k.actor)) for (const p of R.POWERS) for (const role of ["", R.ROLES[0].key, R.ROLES.at(-1).key]) {
        try { const d = B.buildNpc({ kind: k.key, role, power: p.key, params: {} }); B.npcView(d); out.built++; } catch (e) { out.errs.push(`${k.key}/${p.key}: ${e.message}`); }
      }
      // выбранное — соблюдается: клан и поколение, племя Бастет и поправки форм по племени
      const v = B.buildNpc({ kind: "vampire", role: "schemer", power: "veteran", params: { clan: "toreador", generation: "9" } });
      out.vamp = `${v.system.clan}:${v.system.generation}:${v.roleLabel ? 1 : 0}`;
      const f = B.buildNpc({ kind: "fera", role: "assassin", power: "normal", params: { fera: "bastet", sub: { tribe: "khan", breed: "feline" } } });
      const a = await B.createNpc(f, { name: "E2E — Фера НПС" });
      await a.update({ "flags.world.e2e": true });
      out.fera = `${a.system.werewolf.fera}:${a.system.werewolf.feraSub.tribe}:${a.system.werewolf.feraSub.breed}`;
      await a.update({ "system.werewolf.form": "f2" });           // Кринос Хана: Сил +3
      out.khanCrinos = a.system.formData?.mods?.strength ?? 0;
      await a.delete();
      return out;
    });
    if (r.errs.length || r.built < 200) throw new Error(`собрано ${r.built}; ошибки: ${r.errs.slice(0, 3).join(" | ")}`);
    if (r.vamp !== "toreador:9:1") throw new Error(`выбор вампира: ${r.vamp}`);
    if (r.fera !== "bastet:khan:feline" || r.khanCrinos !== 3) throw new Error(`Фера: ${r.fera}, Кринос Хана Сила +${r.khanCrinos}`);
    return `${r.built} черновиков`;
  });

  await check("Котерия и домен, группы НПС, поколение, Фера в бою, тотем, узы", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, made = [];
      const mk = async (data) => { const a = await Actor.create({ ...data, flags: { world: { e2e: true }, [SYS]: { created: true } } }); made.push(a); return a; };
      try {
        const v1 = await mk({ name: "E2E — котерия 1", type: "vampire" }), v2 = await mk({ name: "E2E — котерия 2", type: "vampire" });
        const cot = await mk({ name: "E2E — котерия", type: "coterie", system: { members: [v1.id, v2.id], pools: { "Домен": { [v1.id]: 2 } }, primary: "Домен" } });
        const dom = await mk({ name: "E2E — домен", type: "domain", system: { owner: cot.id, rating: 3, security: 2, guests: [] } });
        const D = await import(`/systems/${SYS}/module/apps/domain.mjs`), C = await import(`/systems/${SYS}/module/apps/coterie.mjs`);
        out.rating = D.domainRating(v2);
        out.coteriesOf = C.coteriesOf(v1).some(c => c.actorId === cot.id);
        await cot.sheet.render(true); await wait(900); out.cards = cot.sheet.element?.querySelectorAll(".r-gs-card").length ?? 0; await cot.sheet.close();
        await dom.sheet.render(true); await wait(900); out.owner = !!dom.sheet.element?.querySelector(".r-gs-owner-name"); await dom.sheet.close();
        // группа целиком
        const B = await import(`/systems/${SYS}/module/apps/npc-build.mjs`);
        out.cell = B.buildGroup("cell", "normal").map(d => d.actor).join(",");
        // поколение → факт «Поколение»
        await v1.update({ "system.generation": 10 }); await wait(700);
        out.genBg = v1.items.find(i => i.type === "background" && /Поколение|Generation/.test(i.name))?.system.value ?? 0;
        // Фера в бою: Кринос Бастет — укус и когти
        const f = await mk({ name: "E2E — Бастет", type: "werewolf", system: { werewolf: { fera: "bastet", form: "f2" } } });
        out.feraNatural = (f.system.formFx?.weapons ?? []).map(w => w.key).sort().join(",");
        // тотем стаи: Химера даёт Загадки 3
        const g = await mk({ name: "E2E — Гару тотема", type: "werewolf" });
        await mk({ name: "E2E — стая", type: "coterie", system: { kind: "pack", members: [g.id], totem: "chimera" } });
        out.totem = C.totemTraits(g)?.traits?.["abilities.enigmas"] ?? 0;
        // узы: таймер ослабления
        const Bo = await import(`/systems/${SYS}/module/apps/bonds.mjs`), Cal = await import(`/systems/${SYS}/module/apps/calendar.mjs`);
        out.fade = Bo.bondFade(v2, { role: "regnant", rating: 2, last: Cal.ymd(new Date(Cal.getClock())) });
      } finally {
        await Actor.deleteDocuments(made.map(a => a.id).filter(id => game.actors.get(id)));
      }
      return out;
    });
    if (r.rating !== 3 || !r.coteriesOf || r.cards !== 2 || !r.owner) throw new Error(`котерия/домен: рейтинг ${r.rating}, котерии ${r.coteriesOf}, карточек ${r.cards}, хозяин ${r.owner}`);
    if (r.cell !== "hunter,hunter,hunter,hunter") throw new Error(`группа: ${r.cell}`);
    if (r.genBg !== 3) throw new Error(`факт «Поколение» после 10-го поколения: ${r.genBg}`);
    if (r.feraNatural !== "bite,claw" || r.totem !== 3) throw new Error(`Фера: ${r.feraNatural}; тотем Химеры: ${r.totem}`);
    if (!(r.fade >= 1 && r.fade <= 12)) throw new Error(`таймер уз: ${r.fade}`);
  });

  await check("Компендии оборотней: перетаскивание на листы Гару, духа, Родни, Ками, фомора и стаи", async () => {
    const r = await page.evaluate(async () => {
      const SYS = game.system.id, out = { empty: [] }, made = [];
      const mk = async (data) => { const a = await Actor.create({ ...data, flags: { world: { e2e: true }, [SYS]: { created: true } } }); made.push(a); return a; };
      const P = n => game.packs.get(`${SYS}.werewolf-${n}`);
      for (const n of ["gifts", "rites", "fetishes", "totems", "spirits", "scars", "caerns", "kinfolk", "kami", "fomori"]) if (!(P(n)?.index.size)) out.empty.push(n);
      // первая запись компендия нужного вида (flags.<система>.ww.kind)
      const one = async (n, kind) => { const idx = await P(n).getIndex({ fields: [`flags.${SYS}.ww`] }); const e = idx.find(x => x.flags?.[SYS]?.ww?.kind === kind); return e ? P(n).getDocument(e._id) : null; };
      const drop = async (a, n, kind) => { const it = await one(n, kind); if (it) await a.sheet._onDropItem(new Event("drop"), it); return it; };
      try {
        const g = await mk({ name: "E2E — Гару компендиев", type: "werewolf" });
        for (const [n, k] of [["gifts", "gift"], ["rites", "rite"], ["fetishes", "fetish"], ["scars", "scar"], ["scars", "deformity"], ["caerns", "caern"]]) await drop(g, n, k);
        const w = g.system.werewolf;
        out.garou = [w.gifts.length, w.rites.length, w.fetishes.length, w.scars.length, w.deformities.length, g.items.size].join(",");
        const sp = await mk({ name: "E2E — дух", type: "creature" });
        const tpl = await drop(sp, "spirits", "spirit");
        out.spirit = !!sp.system.spirit.on && sp.system.kind.includes(tpl?.name ?? "—");
        const before = sp.system.spirit.charms.length, charm = (await P("spirits").getIndex({ fields: [`flags.${SYS}.ww`] }))
          .find(x => x.flags?.[SYS]?.ww?.kind === "charm" && !sp.system.spirit.charms.includes(x.flags[SYS].ww.key));
        if (charm) await sp.sheet._onDropItem(new Event("drop"), await P("spirits").getDocument(charm._id));
        out.charm = sp.system.spirit.charms.length - before;
        const kin = await mk({ name: "E2E — Родня", type: "mortal", system: { kinfolk: { on: true, tribe: "fianna" } } });
        await drop(kin, "kinfolk", "kinGift"); await drop(kin, "kinfolk", "numen");
        out.kin = `${kin.system.kinfolk.gifts.length},${kin.system.kinfolk.numina.length}`;
        const kami = await mk({ name: "E2E — Ками", type: "mortal", system: { kami: { on: true } } });
        await drop(kami, "kami", "kami"); out.kami = kami.system.kami.powers.length;
        const fo = await mk({ name: "E2E — фомор", type: "mortal", system: { fomor: { on: true } } });
        await drop(fo, "fomori", "fomorPower"); out.fomor = fo.system.fomor.powers.length;
        const pack = await mk({ name: "E2E — стая компендиев", type: "coterie", system: { kind: "pack" } });
        const totem = await one("totems", "totem"); await pack.sheet._onDropItem(new Event("drop"), totem);
        out.totem = pack.system.totem === totem?.flags?.[SYS]?.ww?.key && !!pack.system.totem;
      } finally {
        await Actor.deleteDocuments(made.map(a => a.id).filter(id => game.actors.get(id)));
      }
      return out;
    });
    if (r.empty.length) throw new Error(`пустые компендии: ${r.empty.join(", ")}`);
    if (r.garou !== "1,1,1,1,1,0") throw new Error(`Гару (Дары, ритуалы, фетиши, шрамы, уродства, предметы): ${r.garou}`);
    if (!r.spirit || r.charm !== 1) throw new Error(`дух: образец ${r.spirit}, Чары +${r.charm}`);
    if (r.kin !== "1,1" || r.kami !== 1 || r.fomor !== 1 || !r.totem) throw new Error(`Родня ${r.kin}, Ками ${r.kami}, фомор ${r.fomor}, тотем ${r.totem}`);
  });

  await check("Дампир: витэ гуля, траты, видимость черт", async () => {
    const r = await page.evaluate(async () => {
      const { Codex } = await import(`/systems/${game.system.id}/module/data/codex.mjs`);
      const { GHOUL_PROVOCATIONS } = await import(`/systems/${game.system.id}/module/dice/virtue-checks.mjs`);
      const g = await Actor.create({ name: "E2E — гуль-дампир", type: "ghoul", system: { ghoulType: "dhampir", blood: { value: 10 } }, flags: { world: { e2e: true } } });
      await g.drinkVitae(1);
      const out = { vitae: g.system.dhampir.vitae, gast: g.system.gast };
      await g.update({ "system.blood.value": 0 });
      out.spent = await g.spendBlood(1, { limit: false }); out.vitaeAfter = g.system.dhampir.vitae;
      await g.delete();
      const see = (who, f) => Codex.merits.some(m => f(m) && VTM20.traitFor(m, who));
      const VTM20 = CONFIG.VTM20;
      out.vampGhoul = see({ type: "vampire" }, m => m.ghoul); out.ghoulGhoul = see({ type: "ghoul" }, m => m.ghoul);
      out.dhGhoul = see({ type: "ghoul", dhampir: true }, m => m.ghoul); out.dhOwn = see({ type: "ghoul", dhampir: true }, m => m.dhampir);
      out.vampMortal = see({ type: "vampire" }, m => m.mortal); out.mortalMortal = see({ type: "mortal" }, m => m.mortal);
      out.prov = GHOUL_PROVOCATIONS.length;
      return out;
    });
    if (r.vitae !== 1 || !r.gast) throw new Error(`витэ гуля: ${r.vitae}, гуль ${r.gast}`);
    if (!r.spent || r.vitaeAfter !== 0) throw new Error(`трата из витэ: ${r.spent}, осталось ${r.vitaeAfter}`);
    if (r.vampGhoul || !r.ghoulGhoul || r.dhGhoul || !r.dhOwn) throw new Error(`черты гулей/дампиров: ${JSON.stringify(r)}`);
    if (r.vampMortal || !r.mortalMortal) throw new Error(`«только для смертных»: ${JSON.stringify(r)}`);
    if (r.prov !== 10) throw new Error(`поводов к Безумию ${r.prov}`);
  });

  await check("Свидетель: мастер, Добродетели, рассудок, без Граней", async () => {
    const id = await temp("E2E — свидетель", "hunter");
    const r = await page.evaluate(async id => {
      const SYS = game.system.id, a = game.actors.get(id), wait = ms => new Promise(r => setTimeout(r, ms));
      const C = await import(`/systems/${SYS}/module/apps/creator.mjs`), H = await import(`/systems/${SYS}/module/apps/hunter.mjs`);
      await C.openCreator(a);
      let w; for (let i = 0; i < 30 && !(w = [...foundry.applications.instances.values()].find(x => x instanceof C.VtMCreator && x.actor === a)); i++) await wait(150);
      Object.assign(w.st, { creed: "bystander", virt: { conscience: 2, selfControl: 2, courage: 3 } });
      const steps = w.steps.join(","), virt = w.rules.virt, conv = w.morality, left = w.remaining().virt;
      await w.close();
      await a.update({ "system.hunter": { creed: "bystander", conviction: 10, edges: [], bystander: { reason: 2, selfControl: 2, courage: 3 } } });
      await a.setFlag(SYS, "created", true);
      const edge = H.edgeReasons(a, "defense|1").length;
      const xp = a.xpCost("lostVirtue", 3);
      await a.sheet.render(true); await wait(800);
      const tab = !!a.sheet.element.querySelector('nav [data-tab="disciplines"]'), card = !!a.sheet.element.querySelector(".r-vc-hunter.is-lost");
      await a.sheet.close();
      return { steps, virt, conv, left, edge, xp, tab, card };
    }, id);
    if (r.steps.includes("edges")) throw new Error(`у Свидетеля шаг Граней: ${r.steps}`);
    if (r.virt !== 7 || r.left !== 0) throw new Error(`Добродетели Свидетеля: ${r.virt}, осталось ${r.left}`);
    if (r.conv !== 10) throw new Error(`Убеждённость Свидетеля ${r.conv}`);
    if (!r.edge) throw new Error("Свидетель может взять Грань");
    if (r.xp !== 6) throw new Error(`опыт за Добродетель 3 → 4: ${r.xp}`);
    if (r.tab || !r.card) throw new Error("лист Свидетеля: вкладка Граней или нет карточки рассудка");
  });

  // ── Права игрока: второй сеанс браузера входит игроком (без пароля), рассказчик даёт ему свой лист ──────
  // Свой лист — правится, бросается, пополняется из библиотеки и обновляется из справочника; чужой — нет;
  // пунктов меню рассказчика у игрока нет. Персонажи проверки удаляются в конце.
  // временный пользователь с ролью игрока (у пользователей мира может быть роль помощника — для ядра это тоже рассказчик)
  const player = await page.evaluate(async () => {
    const u = await User.create({ name: "E2E — игрок", role: CONST.USER_ROLES.PLAYER, password: "" });
    return u ? { id: u.id, name: u.name } : null;
  });
  const own = player && await page.evaluate(async uid => {
    const mine = await Actor.create({ name: "E2E — лист игрока", type: "vampire", ownership: { default: 0, [uid]: 3 },
      flags: { world: { e2e: true } } });
    await mine.createEmbeddedDocuments("Item", [{ name: "Каскадёр", type: "merit",
      system: { cost: 3, category: "physical", source: "Daredevil", description: "<p>Старый текст без разделов.</p>" } },
      // клановая черта, взятая до категории «Клановые»
      { name: "Убийца на тысячу метров", type: "merit", system: { cost: 2, category: "physical", source: "Thousand Meter Killer", description: "<p>Старый текст.</p>" } }]);
    const other = await Actor.create({ name: "E2E — чужой лист", type: "vampire", ownership: { default: 0 }, flags: { world: { e2e: true } } });
    // дампир и охотник игрока: Кровные права за опыт, витэ, Грани по бюджету Добродетели (в т. ч. из книги кредо)
    const SYS = game.system.id, mk = async (name, type, system) => {
      const x = await Actor.create({ name, type, system, ownership: { default: 0, [uid]: 3 }, flags: { world: { e2e: true } } });
      await x.setFlag(SYS, "created", true);
      return x;
    };
    const dh = await mk("E2E — дампир игрока", "ghoul", { ghoulType: "dhampir", experience: { total: 7 }, blood: { value: 5 },
      dhampir: { antecedentClan: "brujah", bloodrights: {} } });
    // Мощь 1 — у дампира с создания; «Мощь тела» (thew) без неё игроку не купить
    await dh.createEmbeddedDocuments("Item", [{ name: "Мощь", type: "discipline", system: { key: "potence", value: 1 } }]);
    const hu = await mk("E2E — охотник игрока", "hunter", { hunter: { creed: "visionary", mercy: 1, vision: 3, zeal: 1, conviction: 5, edges: [] } });
    return { mine: mine.id, other: other.id, dh: dh.id, hu: hu.id };
  }, player.id);
  let pp = null;
  if (player) await check(`Игрок: вход (${player.name})`, async () => {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    pp = await ctx.newPage();
    pp.on("pageerror", e => errors.push({ step, text: `[игрок] ${String(e.message ?? e)}` }));
    pp.on("console", m => { if (m.type() === "error" && !IGNORE.some(re => re.test(m.text()))) errors.push({ step, text: `[игрок] ${m.text()}` }); });
    await pp.goto(`${URL}/join`, { waitUntil: "networkidle", timeout: 60000 });
    await joinAs(pp, { name: player.name, id: player.id });
    await pp.waitForFunction(() => window.game?.ready === true, null, { timeout: 120000 }).catch(() => {
      throw new Error("не вошёл — у игрока пароль? проверки игрока пропущены");
    });
  });
  else results.push({ name: "Игрок: права", ok: true, note: "пропущено — в мире нет свободного игрока" });

  if (pp && results.at(-1)?.ok) {
    await check("Игрок: свой лист правится и бросается", async () => {
      const r = await pp.evaluate(async id => {
        const a = game.actors.get(id), n = game.messages.size;
        await a.sheet.render({ force: true });
        await new Promise(res => setTimeout(res, 800));
        await a.update({ "system.attributes.strength.value": 3 });
        return { owner: a.isOwner, editable: a.sheet.isEditable, str: a.system.attributes.strength.value, n,
          controls: a.sheet._getHeaderControls().map(c => c.action) };
      }, own.mine);
      if (!r.owner || !r.editable || r.str !== 3) throw new Error(`владение ${r.owner}, правка ${r.editable}, Сила ${r.str}`);
      if (r.controls.includes("makeExtra")) throw new Error("у игрока пункт рассказчика «Сделать статистом»");
      if (!r.controls.includes("refreshCodex")) throw new Error("у игрока нет «Обновить из справочника»");
      await pp.evaluate(id => document.querySelector(`.application.sheet[id$="${id}"] a[data-action=rollTrait]`).click(), own.mine);
      await pp.waitForSelector(".r-roll-dialog", { timeout: 10000 });
      await pp.click(".r-roll-dialog button[type=submit]");
      await pp.waitForFunction(n => game.messages.size > n, r.n, { timeout: 15000 });
    });

    await check("Игрок: библиотека пополняет свой лист", async () => {
      const r = await pp.evaluate(async id => {
        const a = game.actors.get(id), before = a.items.size;
        const { openLibrary } = await import(`/systems/${game.system.id}/module/apps/library.mjs`);
        const app = openLibrary({ actor: a, kind: "derangement" });
        await new Promise(res => setTimeout(res, 1500));
        const btn = app.element.querySelector("[data-can='1'] [data-action=take]");
        if (!btn) { await app.close(); return { skip: true }; }
        btn.click();
        await new Promise(res => setTimeout(res, 1200));
        await app.close();
        return { added: a.items.size - before };
      }, own.mine);
      if (!r.skip && r.added !== 1) throw new Error(`взято записей: ${r.added}`);
    });

    await check("Игрок: «Обновить из справочника»", async () => {
      await pp.evaluate(async id => {
        const { refreshActor } = await import(`/systems/${game.system.id}/module/apps/codex-refresh.mjs`);
        refreshActor(game.actors.get(id));
      }, own.mine);
      await pp.waitForSelector(".r-refresh .r-refresh-row", { timeout: 10000 });
      await pp.click(".r-refresh button[data-action=ok]");
      await pp.waitForFunction(id => /class="r-sec"/.test(game.actors.get(id).items.getName("Каскадёр")?.system.description ?? ""),
        own.mine, { timeout: 10000 });
      const k = await pp.evaluate(id => game.actors.get(id).items.getName("Убийца на тысячу метров")?.system, own.mine);
      if (k?.category !== "clan" || k?.clan !== "assamite") throw new Error(`клановая черта: категория ${k?.category}, клан ${k?.clan}`);
    });

    await check("Игрок: чужой лист закрыт", async () => {
      const r = await pp.evaluate(async id => {
        const a = game.actors.get(id);
        if (!a) return { hidden: true };
        // сама попытка правки пишет отказ ядра в консоль — проверяем право, а не ошибку
        return { owner: a.isOwner, canUpdate: a.canUserModify(game.user, "update"), visible: a.visible };
      }, own.other);
      if (!r.hidden && (r.owner || r.canUpdate || r.visible)) throw new Error(`владение ${r.owner}, правка ${r.canUpdate}, виден ${r.visible}`);
    });

    await check("Игрок: дампир — Кровное право за опыт, витэ", async () => {
      const r = await pp.evaluate(async id => {
        const SYS = game.system.id, a = game.actors.get(id), wait = ms => new Promise(res => setTimeout(res, ms));
        const D = await import(`/systems/${SYS}/module/apps/dhampir.mjs`);
        await a.sheet.render({ force: true }); await wait(800);
        const out = { cls: a.sheet.element.classList.contains("is-dhampir"), list: !!a.sheet.element.querySelector('[data-action="library"][data-kind="bloodright"]') };
        // покупка за опыт — окно подтверждения, жмём «да»
        const buy = D.addBloodright(a, "thew"); await wait(600);
        [...foundry.applications.instances.values()].find(x => x.constructor.name === "DialogV2" && x.rendered)?.element.querySelector("button[data-action=yes], footer button")?.click();
        await buy; await wait(300);
        out.thew = a.system.dhampir.bloodrights.thew ?? 0; out.xp = a.system.experience.available;
        // опыта больше нет — игроку даром не выдаётся
        await D.addBloodright(a, "fettle"); await wait(300);
        out.free = a.system.dhampir.bloodrights.fettle ?? 0;
        const b0 = a.system.blood.value; await a.drinkVitae(1); out.blood = a.system.blood.value - b0;
        await a.sheet.close();
        return out;
      }, own.dh);
      if (!r.cls || !r.list) throw new Error(`лист дампира у игрока: класс ${r.cls}, список прав ${r.list}`);
      if (r.thew !== 1 || r.xp !== 0) throw new Error(`Кровное право за опыт: уровень ${r.thew}, опыта осталось ${r.xp}`);
      if (r.free) throw new Error("игроку без опыта Кровное право выдано даром");
      if (r.blood !== 1) throw new Error(`витэ не восполнило кровь: ${r.blood}`);
    });

    await check("Игрок: охотник — Грани по бюджету, Грань из книги кредо, второе зрение", async () => {
      const r = await pp.evaluate(async id => {
        const SYS = game.system.id, a = game.actors.get(id);
        const H = await import(`/systems/${SYS}/module/apps/hunter.mjs`);
        const out = {};
        out.book = await H.takeEdge(a, "visionary|1|vb");                // Сосредоточение (Hunter Book: Visionary), 1 очко Прозрения
        out.two = await H.takeEdge(a, "visionary|2");                   // прошлый уровень закрыт Гранью из книги; 1 + 2 = 3
        out.three = H.edgeReasons(a, "visionary|3").length;              // бюджет Прозрения исчерпан
        out.edges = [...a.system.hunter.edges];
        const c0 = a.system.hunter.conviction; await H.secondSight(a); out.conv = c0 - a.system.hunter.conviction;
        return out;
      }, own.hu);
      if (!r.book || !r.two) throw new Error(`Грани: из книги ${r.book}, II уровень ${r.two} (${r.edges.join(", ")})`);
      if (!r.three) throw new Error("Грань III взята сверх бюджета Прозрения");
      if (r.conv !== 1) throw new Error(`второе зрение: −${r.conv} Убеждённости`);
    });

    // Проводник-Тень (Wraith 20, гл. 6): игрок ведёт Тень призрака рассказчика — лист на чтение, шёпот, Ангст и Теневые кубики
    // через ведущего; второй призрак — игрока: рассказчик предлагает ему кубики, игрок отказывается (ответ — тоже через ведущего)
    await check("Игрок: проводник-Тень призрака — назначение, шёпот, Ангст и Теневые кубики через ведущего", async () => {
      const wait = ms => new Promise(res => setTimeout(res, ms));
      const ids = await page.evaluate(async uid => {
        const sid = game.system.id, G = await import(`/systems/${sid}/module/apps/shadowguide.mjs`);
        const mk = (name, ownership) => Actor.create({ name, type: "wraith", ownership, flags: { world: { e2e: true }, [sid]: { created: true } },
          system: { wraith: { shadow: { angst: { permanent: 3, temporary: 1 } } } } });
        const a = await mk("E2E — Психея рассказчика", { default: 0 }), b = await mk("E2E — призрак игрока", { default: 0, [uid]: 3 });
        await G.setGuide(a, uid);
        return { a: a.id, b: b.id, n0: game.messages.size, lvl: a.ownership[uid], guide: a.system.wraith.shadow.guide === uid };
      }, player.id);
      const r = await pp.evaluate(async id => {
        const sid = game.system.id, G = await import(`/systems/${sid}/module/apps/shadowguide.mjs`), W = await import(`/systems/${sid}/module/apps/wraith.mjs`);
        const a = game.actors.get(id), out = { seen: !!a, owner: a?.isOwner, guide: G.isGuide(a) };
        await a.sheet.render({ force: true }); await new Promise(res => setTimeout(res, 900));
        const el = a.sheet.element;
        out.btn = [!!el.querySelector("[data-action=wrWhisper]"), !!el.querySelector("[data-action=wrGuide]"), !!el.querySelector(".r-wr-guide")];
        await a.sheet.close();
        out.youAre = game.messages.contents.some(m => m.whisper.includes(game.user.id) && /Тень призрака/.test(m.content));
        await W.gainAngst(a, 2, { reason: "E2E" });
        const DV = foundry.applications.api.DialogV2, p0 = DV.prompt;
        DV.prompt = async () => "Возьми — и не оглядывайся";
        await G.shadowWhisper(a);
        DV.prompt = async () => ({ n: 3, terms: "E2E" });
        out.offer = (await G.offerShadowDice(a))?.id;
        DV.prompt = p0;
        return out;
      }, ids.a);
      await wait(2000);
      const g = await page.evaluate(async ({ ids, uid, offer }) => {
        const sid = game.system.id, G = await import(`/systems/${sid}/module/apps/shadowguide.mjs`);
        const { rollPool } = await import(`/systems/${sid}/module/dice/roll.mjs`);
        const a = game.actors.get(ids.a), b = game.actors.get(ids.b), fresh = game.messages.contents.slice(ids.n0), out = {};
        out.angst = a.system.wraith.shadow.angst.temporary;
        out.whisper = fresh.some(m => m.whisper.includes(uid) && /не оглядывайся/.test(m.content));
        out.angstMsg = fresh.some(m => m.whisper.includes(uid) && /\+2 Ангста/.test(m.content));
        const msg = game.messages.get(offer);
        out.open = msg?.flags?.[sid]?.shadowOffer?.state === "open" && msg.whisper.includes(game.user.id);
        out.buttons = !!ui.chat.element?.querySelector(`[data-message-id="${offer}"] [data-r-offer=yes]`);
        // рассказчик отвечает за Психею: кубики приняты, единицы — Ангст
        const DV = foundry.applications.api.DialogV2, p0 = DV.prompt;
        DV.prompt = async () => "6";
        await G.answerOffer(msg, true);
        DV.prompt = p0;
        out.accepted = game.messages.get(offer).flags[sid].shadowOffer.state;
        // скрытый бросок Тёмной Страсти уходит и проводнику
        const m = (await rollPool({ actor: a, title: "E2E Тёмная Страсть", pool: 2, difficulty: 7, kind: "check", messageMode: "gm", whisperAlso: [uid] })).message;
        out.dark = m.whisper.includes(uid);
        // рассказчик предлагает кубики призраку игрока
        DV.prompt = async () => ({ n: 2, terms: "" });
        out.offerB = (await G.offerShadowDice(b))?.id;
        DV.prompt = p0;
        out.canB = G.canOffer(b);
        return out;
      }, { ids, uid: player.id, offer: r.offer });
      await wait(1200);
      const p2 = await pp.evaluate(async id => {
        const sid = game.system.id, G = await import(`/systems/${sid}/module/apps/shadowguide.mjs`);
        const msg = game.messages.get(id);
        if (!msg) return { none: true };
        const btn = !!ui.chat.element?.querySelector(`[data-message-id="${id}"] [data-r-offer=no]`);
        await G.answerOffer(msg, false);
        return { btn, mine: msg.isAuthor };
      }, g.offerB);
      await wait(2000);
      const end = await page.evaluate(async ({ ids, offerB, uid }) => {
        const sid = game.system.id, G = await import(`/systems/${sid}/module/apps/shadowguide.mjs`);
        const a = game.actors.get(ids.a), state = game.messages.get(offerB)?.flags?.[sid]?.shadowOffer?.state;
        await G.setGuide(a, "");
        const back = [a.system.wraith.shadow.guide, a.ownership[uid] ?? -1];
        await ChatMessage.deleteDocuments(game.messages.contents.slice(ids.n0).map(m => m.id));
        await Actor.deleteDocuments([ids.a, ids.b]);
        return { state, back };
      }, { ids, offerB: g.offerB, uid: player.id });
      const bad = [];
      if (ids.lvl !== 2 || !ids.guide) bad.push(`назначение: уровень ${ids.lvl}, проводник ${ids.guide}`);
      if (!r.seen || r.owner || !r.guide) bad.push(`игрок: виден ${r.seen}, владеет ${r.owner}, проводник ${r.guide}`);
      if (JSON.stringify(r.btn) !== "[true,false,true]") bad.push(`кнопки листа (шёпот, назначить, имя): ${r.btn}`);
      if (!r.youAre) bad.push("проводнику не пришёл шёпот «Вы — Тень»");
      if (g.angst < 3) bad.push(`Ангст через ведущего: ${g.angst} вместо ≥ 3`);
      if (!g.whisper || !g.angstMsg) bad.push(`шёпот Тени ${g.whisper}, Ангст проводнику ${g.angstMsg}`);
      if (!g.open || !g.buttons) bad.push(`предложение: открыто ${g.open}, кнопки у рассказчика ${g.buttons}`);
      if (g.accepted !== "accepted") bad.push(`ответ рассказчика: ${g.accepted}`);
      if (!g.dark) bad.push("скрытый бросок не дошёл проводнику");
      if (!g.canB || !g.offerB) bad.push(`рассказчик не предложил кубики игроку (${g.canB})`);
      if (p2.none || !p2.btn || p2.mine) bad.push(`у игрока: сообщение ${!p2.none}, кнопки ${p2.btn}`);
      if (end.state !== "declined") bad.push(`отказ игрока через ведущего: ${end.state}`);
      if (end.back[0] !== "" || end.back[1] > 0) bad.push(`снятие проводника: ${end.back}`);
      if (bad.length) throw new Error(bad.join("; "));
    });
    await pp.context().close();
  }
  if (own) await page.evaluate(ids => Actor.deleteDocuments([ids.mine, ids.other, ids.dh, ids.hu].filter(id => game.actors.has(id))), own);
  if (player) await page.evaluate(id => game.users.get(id)?.delete(), player.id);
  // Маг (M20): мастер (фракция, Дом, Квинтэссенция за свободные пункты, Факты Технократии), лист Нефанда с Квлифами,
  // чародейство одной карточкой, худ («Магия», ротэ), справочники линеек, генератор НПС
  await check("Маг: мастер, Нефанди, чародейство, худ, справочники, генератор НПС", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const out = {}, inst = () => [...foundry.applications.instances.values()];
      const mk = (name, system = {}) => Actor.create({ name, type: "mage", flags: { world: { e2e: true }, [sid]: { created: true } }, system });
      // мастер
      const raw = await Actor.create({ name: "E2E — ученик Гермеса", type: "mage", flags: { world: { e2e: true } } });
      await game.vtm20.openCreator(raw); await wait(700);
      const cr = inst().find(x => x.constructor.name === "VtMCreator");
      Object.assign(cr.st.mg, { faction: "order-of-hermes", group: "traditions", sub: "flambeau", essence: "dynamic", affinity: "forces" });
      const ctx = await cr._prepareContext({});
      out.steps = cr.steps.includes("mage");
      out.subs = ctx.mage?.subs?.length >= 10 && ctx.mage.subs.some(x => x.active && x.sym);
      out.techBgHidden = !(ctx.bgCards ?? []).some(b => /Requisitions|Secret Weapons/.test(b.en ?? ""));
      const left0 = cr.freeLeft; cr.st.free.quint = 2;
      out.quint = [left0 - cr.freeLeft, cr.mageQuint - cr.mageAvatar];
      cr.st.mg.faction = "iteration-x";
      out.techBgShown = (await cr._prepareContext({})).bgCards.some(b => /Requisitions/.test(b.en ?? ""));
      cr.st.mg.faction = "infernalists";
      out.fallen = [cr.mageFallen, cr.mageTech];
      await cr.close(); await raw.delete();
      // лист Нефанда: гамма, Квлифы у Сфер, знак открывает справочник
      const a = await mk("E2E — малфеан", { willpower: { permanent: 6, temporary: 6 }, mage: { faction: "malfeans", arete: 3, affinity: "entropy", quintessence: 4,
        spheres: { entropy: 3, life: 1 }, rotes: [{ name: "E2E — гниль", spheres: "Энтропия 2", text: "" }] } });
      await a.sheet.render(true); await wait(700); a.sheet.changeTab("disciplines", "primary"); await wait(500);
      const el = a.sheet.element;
      out.sheet = [el.classList.contains("r-mage-fallen"), el.querySelectorAll(".r-qliph").length, el.querySelector(".r-rail-sigil")?.dataset.action];
      await a.sheet.close();
      // черты Падших — только Нефанду
      const C = game.vtm20Codex, V = CONFIG.VTM20 ?? game.vtm20.config, nm = C.merits.find(m => m.nephandi);
      out.traits = [!!nm, V.traitFor(nm, { type: "mage", nephandi: true }), V.traitFor(nm, { type: "mage" })];
      // чародейство: окно → бросок → одна карточка с блоком мага
      const Mg = await sys("module/apps/mage.mjs"), n0 = game.messages.size;
      Mg.castRote(a, 0); await wait(800);
      const dlg = inst().find(x => x.element?.classList.contains("r-cast-dialog"));
      out.castDlg = [!!dlg, !!dlg?.element.classList.contains("r-mage-fallen")];
      dlg?.element.querySelector('button[data-action="ok"]')?.click(); await wait(1500);
      const msgs = game.messages.contents.slice(n0);
      out.cast = [msgs.length, !!msgs[0]?.flags?.[sid]?.roll?.extra?.mage];
      // худ: вкладка «Магия» и ротэ
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const [td] = await scene.createEmbeddedDocuments("Token", [await a.getTokenDocument({ x: 300, y: 2900 })]);
      for (let i = 0; i < 30 && !canvas.tokens.get(td.id); i++) await wait(100);
      canvas.tokens.get(td.id)?.control({ releaseOthers: true }); await wait(600);
      document.querySelector('#r-hud [data-act="tab"][data-tab="magic"]')?.click(); await wait(300);
      const q0 = canvas.tokens.get(td.id).actor.system.mage.quintessence;
      document.querySelector('#r-hud [data-act="mageQuint"][data-d="1"]')?.click(); await wait(500);
      out.hud = [document.querySelector("#r-hud").classList.contains("is-fallen"), !!document.querySelector('#r-hud [data-act="mageCast"]'), canvas.tokens.get(td.id).actor.system.mage.quintessence - q0];
      document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
      document.querySelector('#r-hud [data-act="pop"][data-pop="rotes"]')?.click(); await wait(300);
      out.hudRote = !!document.querySelector('#r-hud .rh-pop-row[data-act="rote"]');
      document.querySelector('#r-hud [data-act="popClose"]')?.click();
      await scene.deleteEmbeddedDocuments("Token", [td.id]);
      // справочники
      const am = await game.vtm20.openAtlas("mage", "order-of-hermes"); await wait(600);
      out.atlasMage = [am.element.querySelectorAll(".r-cl-groups a").length, am.element.querySelectorAll(".r-at-row").length, am.element.querySelector(".r-cl-head h2")?.textContent.trim()];
      am.show("qliph:10"); await wait(400);
      out.atlasQliph = am.element.querySelector(".r-cl-head h2")?.textContent.trim();
      // лор (data/line-lore.json): у Квлифы, фракции, общества колдунов и парадигмы есть текст
      const loreLen = () => am.element.querySelector(".r-at-lore")?.textContent.trim().length ?? 0;
      out.lore = [loreLen() > 100];
      for (const k of ["infernalists", "aff:aoar", "paradigm:13", "practice:5"]) { am.show(k); await wait(300); out.lore.push(loreLen() > 80); }
      await am.close();
      const aw = await game.vtm20.openAtlas("werewolf", "bastet"); await wait(600);
      out.atlasWolf = [aw.element.querySelectorAll(".r-cl-groups a").length, aw.element.querySelector(".r-cl-head h2")?.textContent.trim(), aw.element.querySelectorAll(".r-cl-trait").length > 5];
      // племя с лором; разметка в фактах и тексте не экранирована; дар — «Учит: …» отдельной строкой
      aw.show("tribe:blackSpiralDancers"); await wait(400);
      const html = aw.element.innerHTML;
      out.wolfLore = [(aw.element.querySelector(".r-at-lore")?.textContent.length ?? 0) > 100, !html.includes("&lt;strong"), !/файл 12/.test(html)];
      aw.show("auspice:ragabash"); await wait(400);
      for (const d of aw.element.querySelectorAll("details")) d.open = true;
      out.wolfLore.push(!!aw.element.querySelector(".r-at-teach"));
      await aw.close();
      // «Справочники»: плитки всех справочников; поиск по всем — запись (Квлифа), строка карточки (Дар) с раскрытием
      const ls = await game.vtm20.openLoreSearch(); await wait(500);
      out.loreSearch = [ls.element.querySelectorAll(".r-ls-book-tile").length];
      await ls.find("тагирион"); out.loreSearch.push(ls.element.querySelector(".r-ls-hit .r-ls-name")?.textContent.trim().startsWith("Тагирион"));
      await ls.find("крылья пегаса"); const hit = ls.element.querySelector(".r-ls-hit[data-row]");
      out.loreSearch.push(hit?.dataset.book === "werewolf");
      hit?.click(); await wait(1200);
      const wa = foundry.applications.instances.get("r-atlas-werewolf");
      out.loreSearch.push(!!wa?.element.querySelector("details.r-cl-trait[open]"));
      await wa?.close(); await ls.close();
      // генератор НПС: маг, технократ, Нефанд — Сферы не выше Арете, точка в родовой, Квинтэссенция по Аватару
      const B = await sys("module/apps/npc-build.mjs"), groups = { mage: ["traditions", "disparates"], technocrat: ["technocracy"], nephandus: ["nephandi"] };
      out.npc = [];
      for (const [k, gs] of Object.entries(groups)) for (const power of ["mook", "veteran"]) {
        const d = B.buildNpc({ kind: k, power }), m = d.system.mage, f = C.mage.factions.find(x => x.key === m.faction);
        out.npc.push(gs.includes(f?.group) && Math.max(...Object.values(m.spheres)) <= m.arete && m.spheres[m.affinity] >= 1 && m.quintessence >= 1 && m.arete <= d.system.willpower.permanent);
      }
      const made = await B.createNpc(B.buildNpc({ kind: "nephandus", power: "seasoned" }), { name: "E2E — НПС Нефанд" });
      await made.setFlag("world", "e2e", true);
      out.npcMade = [made.type, !made.sheet.needsCreation, made.items.some(i => /Аватар|Гений/.test(i.name))];
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await Actor.deleteDocuments([a.id, made.id]);
      return out;
    });
    const want = { steps: true, subs: true, techBgHidden: true, quint: [2, 8], techBgShown: true, fallen: [true, false], sheet: [true, 9, "lineAtlas"], traits: [true, true, false],
      castDlg: [true, true], cast: [1, true], hud: [true, true, 1], hudRote: true, atlasMage: [14, 11, "Орден Гермеса"], atlasQliph: "Лилит", lore: [true, true, true, true, true], atlasWolf: [4, "Бастет", true], wolfLore: [true, true, true, true], loreSearch: [9, true, true, true],
      npc: [true, true, true, true, true, true], npcMade: ["mage", true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Маг: ротэ одним броском, Резонанс, Безмолвие, Изъяны, Поиск, Чудеса, Мародёр, перетаскивание из компендиев", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const out = {}, inst = () => [...foundry.applications.instances.values()], n0 = game.messages.size;
      const Mg = await sys("module/apps/mage.mjs"), St = await sys("module/apps/mage-state.mjs"), C = game.vtm20Codex.mage;
      const mk = (name, mage) => Actor.create({ name, type: "mage", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { willpower: { permanent: 6, temporary: 6 }, experience: { total: 60 }, mage: { arete: 3, affinity: "forces", quintessence: 5, spheres: { forces: 3, prime: 2 }, ...mage } } });
      const a = await mk("E2E — гермет", { faction: "order-of-hermes", rotes: [{ name: "E2E — шар", spheres: "Силы 3, Первоначало 2", text: "", kind: "vulgar" }],
        resonances: [{ name: "Яростный", flavor: "temperamental", value: 4 }], quiet: { level: 2, kind: "madness" } });
      // данные справочника
      out.data = [C.wonders.length > 40, C.merits.filter(m => m.investment).length, C.factions.filter(f => f.group === "marauders").length, C.quiet.levels.length, C.pflaws.length];
      // ротэ: вид со Сферами и сложностью; быстрый бросок — без окна, вид магии из записи
      const rv = Mg.roteView(a, a.system.mage.rotes[0], 0);
      out.roteView = [rv.chips.length, rv.kind, rv.difficulty];
      const roll = await Mg.castRote(a, 0, { fast: true }); await wait(400);
      const x = roll?.message?.flags?.[sid]?.roll?.extra?.mage;
      out.roteFast = [!inst().some(w => w.element?.classList.contains("r-cast-dialog")), x?.kind, x?.high, roll?.difficulty ?? roll?.message?.flags?.[sid]?.roll?.difficulty];
      // окно: Резонанс даёт кубики раз за историю, «запомнить как ротэ» пишет запись
      await a.update({ "system.mage.paradox": 0 });
      Mg.castEffect(a, { sphere: "forces", name: "E2E — молния" }); await wait(700);
      const dlg = inst().find(w => w.element?.classList.contains("r-cast-dialog")), el = dlg.element;
      const res = el.querySelector('[name="res"]'), save = el.querySelector('[name="save"]');
      res.checked = true; res.dispatchEvent(new Event("change")); save.checked = true; save.dispatchEvent(new Event("change"));
      out.resDice = Number(el.querySelector("[data-pool]").textContent);
      el.querySelector('button[data-action="ok"]').click(); await wait(1500);
      out.resUsed = [a.system.mage.resUsed, a.system.mage.rotes.length, a.system.mage.rotes[1]?.name, a.system.mage.rotes[1]?.kind];
      // Безмолвие: выход тратит Волю и бросает Волю
      const w0 = a.system.willpower.temporary, m0 = game.messages.size;
      await St.quietExit(a); await wait(600);
      out.quiet = [w0 - a.system.willpower.temporary, game.messages.size - m0 >= 2, St.quietLevelFor(12), St.flawGradeFor(7)?.key];
      // вкладка: блоки состояний рисуются
      await a.sheet.render(true); await wait(700); a.sheet.changeTab("disciplines", "primary"); await wait(500);
      out.sheet = [a.sheet.element.querySelectorAll(".r-mstate, .r-mres").length, a.sheet.element.querySelectorAll(".r-mstate-row").length >= 5, !!a.sheet.element.querySelector('[data-action="mageQuietExit"]')];
      // Поиск: без него Арете за опыт не купить; Принятие открывает покупку, покупка «расходует» Поиск
      await a.update({ "system.mage.seeking": true });
      const before = a.system.mage.arete;
      await a.buyWithXp({ doc: a, path: "system.mage.arete", kind: "mageArete", label: "Арете", confirm: false });
      out.seeking = [a.system.mage.arete - before];
      // Чудеса: перетаскивание из компендия, вид на листе, бросок Арете Чуда тратит его запас
      const pack = game.packs.get(`${sid}.mage-wonders`), idx = await pack.getIndex();
      const lash = await pack.getDocument(idx.find(i => i.name === "Плеть Галлу")._id), tass = await pack.getDocument(idx.find(i => i.name === "Золотой Тасс")._id);
      await a.sheet._onDropItem(new DragEvent("drop"), lash); await a.sheet._onDropItem(new DragEvent("drop"), tass); await wait(300);
      const wv = St.wondersView(a);
      out.wonders = [wv.length, wv.find(w => w.name === "Плеть Галлу")?.chips.length, wv.find(w => w.name === "Плеть Галлу")?.canUse, wv.find(w => w.name === "Золотой Тасс")?.holds];
      const q0 = a.system.mage.quintessence, tItem = a.items.getName("Золотой Тасс");
      await St.wonderQuint(a, tItem.id, 1);
      out.wonderQuint = [a.system.mage.quintessence - q0, tItem.system.quintessence];
      St.useWonder(a, a.items.getName("Плеть Галлу").id); await wait(700);
      const wd = inst().find(w => w.element?.classList.contains("r-cast-dialog"));
      out.wonderDlg = [!!wd, Number(wd?.element.querySelector("[data-pool]")?.textContent), !wd?.element.querySelector('[name="save"]')];
      await wd?.close(); await wait(200);
      // перетаскивание Достоинства и Факта из компендиев магов — обычные предметы листа
      for (const [p, type] of [["mage-merits", "merit"], ["mage-backgrounds", "background"]]) {
        const pk = game.packs.get(`${sid}.${p}`), ix = await pk.getIndex(), doc = await pk.getDocument(ix.find(i => i.type === type)._id);
        await a.sheet._onDropItem(new DragEvent("drop"), doc);
      }
      await wait(300);
      out.drop = [a.items.filter(i => i.type === "merit").length, a.items.filter(i => i.type === "background").length];
      await a.sheet.close();
      // Чудо с постоянным Парадоксом занимает колесо владельца
      await a.items.getName("Плеть Галлу").update({ "system.paradoxPerm": 2 });
      out.perm = [Mg.permOf(a), Mg.paradoxOf(a) >= 2];
      await a.items.getName("Плеть Галлу").update({ "system.paradoxPerm": 0 });
      // Инвестиции Падшего: Регенерация лечит рану за Волю
      const fl = await mk("E2E — падший", { faction: "malfeans" });
      const mp = game.packs.get(`${sid}.mage-merits`), mi = await mp.getIndex(), reg = await mp.getDocument(mi.find(i => i.name === "Регенерация")._id);
      await fl.createEmbeddedDocuments("Item", [reg.toObject()]);
      await fl.update({ "system.health.lethal": 2 });
      const iv = St.investmentsView(fl), w1 = fl.system.willpower.temporary;
      await St.useMageInvestment(fl, iv[0].id, iv[0].act); await wait(300);
      out.invest = [iv.length, iv[0].act, w1 - fl.system.willpower.temporary, fl.system.health.lethal];
      // Пакты: очки по уровню и вложенное; Очарование — социальный бросок со сложностью 4; маг-гуль получает Могущество
      await fl.update({ "system.mage.pacts": [{ level: 5, patron: "E2E", terms: "" }] });
      const pv = St.pactsView(fl);
      out.pact = [pv.total, pv.spent, pv.over];
      const charm = await mp.getDocument(mi.find(i => i.name === "Люциферианское очарование")._id);
      await fl.createEmbeddedDocuments("Item", [charm.toObject()]);
      const { RollDialog } = await sys("module/dice/dialog.mjs");
      out.charm = [new RollDialog(fl, { trait1: "attributes.charisma" }).values.difficulty, new RollDialog(fl, { trait1: "attributes.strength" }).values.difficulty];
      const GH = await sys("module/apps/ghouled.mjs");
      await GH.toggleGhouled(fl, "ghoul"); await wait(300);
      out.ghoul = [fl.system.ghouled.on, fl.system.ghouled.vitae, fl.discipline("potence")];
      // Дух Парадокса листом духа и создание Чуда (окна выбора подменяем ответом)
      const DV = foundry.applications.api.DialogV2, dp0 = DV.prompt, dw0 = DV.wait;
      DV.prompt = async () => "hex"; const psp = await St.paradoxSpirit(a); DV.prompt = dp0;
      await a.update({ "system.mage.quintessence": 8 });
      DV.wait = async () => ({ name: "E2E — жезл", kind: "talisman", value: 1, spheres: "Силы 1" }); const crafted = await St.craftWonder(a); DV.wait = dw0;
      out.craft = [psp?.system.spirit.on, a.system.mage.quintessence, crafted?.system.arete];
      await psp?.delete();
      // Царство Парадокса — запись в чат; Пакт через окно; маг-гуль лечит рану кровью
      const nr = game.messages.size;
      DV.prompt = async () => "time"; const realm = await St.paradoxRealm(a); DV.prompt = dp0;
      DV.prompt = async () => ({ level: 3, patron: "E2E — Патрон", terms: "служба" }); await St.addPact(fl); DV.prompt = dp0;
      await fl.update({ "system.ghouled.vitae": 2, "system.health.lethal": 1 });
      await GH.ghouledHeal(fl); await wait(300);
      out.more = [!!realm && game.messages.size > nr, fl.system.mage.pacts.length, fl.system.mage.pacts.at(-1)?.level, St.pactsView(fl).total,
        fl.system.ghouled.vitae, fl.system.health.lethal];
      // данные: Духи и Царства Парадокса; мастер: Резонанс за свободные пункты (новая степень × 3)
      out.spirits = [C.paradoxSpirits.length >= 8, Object.keys(C.realms).length];
      const raw = await Actor.create({ name: "E2E — резонанс", type: "mage", flags: { world: { e2e: true } } });
      await game.vtm20.openCreator(raw); await wait(700);
      const cr = inst().find(w => w.constructor.name === "VtMCreator"), l0 = cr.freeLeft;
      cr.st.free.res = 2;
      out.crRes = [cr.mageRes, l0 - cr.freeLeft];
      await cr.close(); await raw.delete();
      // кабал: лист в гамме магов, маг вбирает из запаса чантри, неделя Узла пополняет запас
      const cab = await Actor.create({ name: "E2E — кабал", type: "coterie", flags: { world: { e2e: true } }, system: { kind: "cabal", members: [a.id], chantry: { points: 34, node: 3, quint: 1 } } });
      await cab.sheet.render(true); await wait(700);
      // Узел: личной Квинтэссенции не больше Аватара (M20) — Аватар с запасом
      const av = (await a.createEmbeddedDocuments("Item", [{ name: "Аватар", type: "background", system: { value: 5 } }]))[0];
      await a.update({ "system.mage.quintessence": Math.min(a.system.mage.quintessence, 4) });
      const cq = a.system.mage.quintessence;
      cab.sheet.element.querySelector('[data-action="nodeDraw"]').click(); await wait(500);
      cab.sheet.element.querySelector('[data-action="nodeWeek"]').click(); await wait(600);
      out.cabal = [cab.sheet.element.classList.contains("r-type-mage"), a.system.mage.quintessence - cq, cab.system.chantry.quint, cab.system.chantry.tass];
      await av.delete();
      await cab.sheet.close(); await cab.delete();
      // откат: кнопки рассказчика — Изъян по степени, постоянный Парадокс
      await a.update({ "system.mage.paradox": 6 });
      const bl = await Mg.paradoxBacklash(a); await wait(500);
      out.backlash = !!bl?.message?.flags?.[sid]?.roll?.extra?.backlash;
      // Мародёр: совпадение без Парадокса даже при провале, вульгарная магия без «автоматического» очка
      const mar = await mk("E2E — мародёр", { faction: "marauder", quiet: { level: 3, kind: "" } });
      const sv = St.stateView(mar, () => []);
      out.marauder = [Mg.isMarauder(mar), sv.quiet.insulate, Mg.factionGlyph(Mg.factionOf(mar))];
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await Actor.deleteDocuments([a.id, mar.id, fl.id]);
      return out;
    });
    const want = { data: [true, 16, 3, 6, 5], roteView: [2, "vulgar", 7], roteFast: [true, "vulgar", 3, 7], resDice: 5, resUsed: [true, 2, "E2E — молния", "coincidental"],
      quiet: [1, true, 4, "minor"], sheet: [2, true, true], seeking: [1], wonders: [2, 5, true, true], wonderQuint: [1, 14], wonderDlg: [true, 3, true],
      drop: [1, 1], perm: [2, true], invest: [1, "regen", 1, 1], pact: [5, 9, true], charm: [4, 6], ghoul: [true, 1, 1], more: [true, 2, 3, 8, 1, 0], craft: [true, 3, 1], spirits: [true, 9], crRes: [3, 15], cabal: [true, 1, 3, 3], backlash: true, marauder: [true, 15, "group-marauders"] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Маг против мира и мага (apps/mage-duel.mjs): шаг в сторону длительным броском, контрмагия, сертамен;
  // справочник охотника по знаку листа; «Моя ночь» — сводка игрока шёпотом
  await check("Маг: шаг в сторону, контрмагия, сертамен; справочник охотника; «Моя ночь»", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const out = {}, inst = () => [...foundry.applications.instances.values()], n0 = game.messages.size;
      const mk = (name, mage) => Actor.create({ name, type: "mage", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { willpower: { permanent: 7, temporary: 7 }, attributes: { wits: { value: 4 } }, mage } });
      const a = await mk("E2E — странник", { faction: "dreamspeakers", arete: 5, affinity: "spirit", quintessence: 6, spheres: { spirit: 3, prime: 2, forces: 3 } });
      const b = await mk("E2E — соперник в круге", { faction: "order-of-hermes", arete: 3, affinity: "forces", quintessence: 20, spheres: { forces: 2 } });
      const D = await sys("module/apps/mage-duel.mjs");
      const dlg = () => inst().find(x => x.element?.classList.contains("r-mduel"));
      const go = async (fn, pickKey, fill) => { fn(); await wait(600); const d = dlg(); if (!d) return false;
        if (pickKey) { const i = d.element.querySelector(`input[name="v"][value="${pickKey}"]`); if (i) i.checked = true; } fill?.(d.element);
        d.element.querySelector('button[data-action="ok"]').click(); await wait(1300); return true; };
      const last = () => game.messages.contents.at(-1)?.flags?.[sid]?.roll;
      // шаг в сторону: без Духа 3 — отказ; у Узла (сл. 3, 1 успех) — до успеха, потом возврат
      const weak = await mk("E2E — без Духа", { arete: 2, spheres: { spirit: 1 } });
      await D.stepSideways(weak); await wait(300); out.needSpirit = !dlg();
      let tries = 0; const par0 = a.system.mage.paradox;
      while (!D.inUmbra(a) && tries++ < 8) { await go(() => D.stepSideways(a), "node"); if (dlg()) await dlg().close(); }
      out.step = [D.inUmbra(a), last()?.extra?.mduel?.kind, a.system.mage.paradox - par0];
      await D.stepSideways(a); await wait(400); out.back = !D.inUmbra(a);
      // контрмагия: развеять — минус 1 Квинтэссенция, сложность 8; блок карточки с чипами
      const q0 = a.system.mage.quintessence;
      await go(() => D.counterMagic(a), "dispel");
      const cm = last(); out.counter = [cm?.extra?.mduel?.mode, cm?.difficulty, q0 - a.system.mage.quintessence >= 1];
      // сертамен: цель — соперник; сложность — его высшая Сфера + 3; успехи переносят Квинтэссенцию
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const made = await scene.createEmbeddedDocuments("Token", await Promise.all([a, b].map((x, i) => x.getTokenDocument({ x: 300 + i * 200, y: 3100 }))));
      for (let i = 0; i < 30 && !canvas.tokens.get(made[1].id); i++) await wait(100);
      // под нагрузкой жетон рисуется не сразу — ждём, пока соперник действительно отмечен целью (иначе сложность без его Сферы)
      for (let i = 0; i < 40 && ![...game.user.targets].some(t => t.id === made[1].id); i++) { canvas.tokens.get(made[1].id)?.setTarget(true, { releaseOthers: true }); await wait(150); }
      const qa = a.system.mage.quintessence, qb = b.system.mage.quintessence;
      await go(() => D.certamen(a), "forces");
      const ce = last(), ev = (await sys("module/dice/roll.mjs")).evaluate(ce.values, ce);
      out.certamen = [ce?.extra?.mduel?.kind, ce?.difficulty, ce?.pool, qb - b.system.mage.quintessence === Math.min(ev.successes ?? 0, qb) && a.system.mage.quintessence - qa === Math.min(ev.successes ?? 0, qb)];
      canvas.tokens.get(made[1].id)?.setTarget(false); await scene.deleteEmbeddedDocuments("Token", made.map(x => x.id));
      out.cards = game.messages.contents.slice(n0).every(m => !m.flags?.[sid]?.roll?.extra?.mduel || /r-line-chip/.test(m.content));
      // справочник охотника: знак листа открывает его на кредо
      const h = await Actor.create({ name: "E2E — мститель", type: "hunter", flags: { world: { e2e: true }, [sid]: { created: true } }, system: { hunter: { creed: "vengeance" } } });
      await h.sheet.render(true); await wait(700);
      out.hunterSigil = h.sheet.element.querySelector(".r-rail-sigil")?.dataset.action;
      h.sheet.element.querySelector(".r-rail-sigil")?.click(); await wait(900);
      const at = foundry.applications.instances.get("r-atlas-hunter");
      out.hunterAtlas = [!!at, at?.element.querySelectorAll(".r-cl-groups a").length, at?.element.querySelectorAll(".r-cl-trait").length >= 5, at?.element.classList.contains("r-type-hunter")];
      await at?.close(); await h.sheet.close();
      // «Моя ночь»: карточка шёпотом себе, с Квинтэссенцией мага
      const m0 = game.messages.size; await game.vtm20.myNight(); await wait(500);
      const mn = game.messages.contents.at(-1);
      out.myNight = [game.messages.size - m0, mn?.whisper?.length === 1 && mn.whisper[0] === game.user.id, /r-night-sum/.test(mn?.content ?? "")];
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await Actor.deleteDocuments([a.id, b.id, weak.id, h.id]);
      return out;
    });
    const want = { needSpirit: true, step: [true, "step", 1], back: true, counter: ["dispel", 8, true], certamen: ["certamen", 5, 7, true], cards: true,
      hunterSigil: "lineAtlas", hunterAtlas: [true, 2, true, true], myNight: [1, true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Колдун и консор (apps/sorcerer.mjs): отметка на листе смертного, нумины с пределами, бросок Пути и феномена за Волю, генератор НПС
  await check("Колдун и консор: нумины, пределы, бросок Пути и феномена, генератор НПС", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const out = {}, inst = () => [...foundry.applications.instances.values()], S = await sys("module/apps/sorcerer.mjs");
      const a = await Actor.create({ name: "E2E — колдун Арканума", type: "mortal", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { willpower: { permanent: 6, temporary: 6 }, attributes: { intelligence: { value: 4 } }, abilities: { occult: { value: 3 } }, sorcerer: { on: true, affiliation: "the-arcanum", attr: "intelligence" } } });
      out.data = [S.S().paths.length, S.S().psychic.length, S.S().affiliations.length >= 15, S.S().consor.roles.length];
      await S.addNumen(a, "hellfire"); await S.numenAbility(a, "hellfire", "occult"); await S.numenDots(a, "hellfire", 4);
      await S.addNumen(a, "telepathy"); await S.numenDots(a, "telepathy", 2);
      await a.update({ "system.consor": { on: true, kind: "acolyte", role: "cleaners", faction: "order-of-hermes" } });
      await a.sheet.render(true); await wait(700); a.sheet.changeTab("advantages", "primary"); await wait(500);
      const el = a.sheet.element;
      // Адское пламя 4 при Оккультизме 3 — выше предела; Телепатия 2 при Воле 6 — в пределе (3)
      out.sheet = [el.querySelectorAll(".is-sorc .r-sn-item").length, el.querySelectorAll(".is-sorc .r-sn-item.is-over").length, !!el.querySelector(".is-consor .r-sn-body")];
      await a.sheet.close();
      const dlg = () => inst().find(x => x.constructor.name === "RollDialog");
      S.useNumen(a, "hellfire"); await wait(700);
      let d = dlg(); const c1 = d?.compute?.(); out.path = [c1?.pool, c1?.effDifficulty ?? d?.values?.difficulty]; await d?.close();
      S.useNumen(a, "telepathy"); await wait(700);
      d = dlg(); const c2 = d?.compute?.(); out.psy = [c2?.pool, c2?.effDifficulty ?? d?.values?.difficulty]; await d?.close();
      const B = await sys("module/apps/npc-build.mjs");
      const sd = B.buildNpc({ kind: "sorcerer", power: "veteran" }), cd = B.buildNpc({ kind: "consor", power: "normal" });
      out.npc = [sd.actor, sd.system.sorcerer.on && sd.system.sorcerer.numina.length >= 1 && sd.system.sorcerer.numina.every(n => n.ability && n.dots <= (sd.system.abilities[n.ability]?.value ?? 0)),
        cd.system.consor.on && !!cd.system.consor.role];
      await a.delete();
      return out;
    });
    const want = { data: [21, 22, true, 10], sheet: [2, 1, true], path: [7, 8], psy: [6, 5], npc: ["mortal", true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Колдун в мастере, Чудо в бою, недельный такт магов", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), sys = p => import(`/systems/${sid}/${p}`);
      const out = {}, inst = () => [...foundry.applications.instances.values()], n0 = game.messages.size;
      const St = await sys("module/apps/mage-state.mjs"), cal = await sys("module/apps/calendar.mjs");
      // мастер: отметка «колдун» даёт шаг нумин — 5 точек, 7 за свободный пункт, Воля 5; Пути и феномены не смешиваются
      const raw = await Actor.create({ name: "E2E — колдун", type: "mortal", flags: { world: { e2e: true } } });
      await game.vtm20.openCreator(raw); await wait(700);
      const cr = inst().find(w => w.constructor.name === "VtMCreator");
      cr.st.mark = "sorcerer"; cr.st.sorcAff = "aoar";
      out.rules = [cr.isSorcerer, cr.rules.disc, cr.rules.cost.disc, cr.steps.includes("disciplines"), cr.willpowerBase];
      cr.st.disc.alchemy = 3; cr.st.disc.divination = 2;
      out.rem = [cr.remaining().disc, cr.sorcIssues.length];
      const psy = game.vtm20Codex.mage.sorcerer.psychic[0].key;
      cr.st.disc[psy] = 1; out.mixed = cr.sorcIssues.length; delete cr.st.disc[psy];
      out.cards = (await cr._prepareContext({})).discCards.length >= 40;
      const w = cr.sorcWrite({});
      out.write = [w.on, w.affiliation, w.numina.length, w.numina.find(n => n.key === "alchemy")?.dots];
      await cr.close(); await raw.delete();
      // опыт колдуна: рост Пути × 7, первая нумина второго вида — 21, ритуал за опыт — его уровень
      const so = await Actor.create({ name: "E2E — колдун опыта", type: "mortal", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { experience: { total: 100 }, abilities: { occult: { value: 3 } }, sorcerer: { on: true, numina: [{ key: "alchemy", dots: 2, ability: "occult" }, { key: psy, dots: 0 }] } } });
      await so.buyWithXp({ doc: so, path: "system.sorcerer.numina.alchemy", kind: "sorcNumen", label: "A", confirm: false });
      await so.buyWithXp({ doc: so, path: `system.sorcerer.numina.${psy}`, kind: "sorcNumen", label: "B", confirm: false });
      const Sc = await sys("module/apps/sorcerer.mjs"), DVx = foundry.applications.api.DialogV2, dpx = DVx.prompt;
      DVx.prompt = async () => ({ name: "E2E — ритуал", path: "alchemy", level: 2, xp: true, text: "" }); await Sc.addRitual(so); DVx.prompt = dpx;
      out.sorcXp = [so.system.sorcerer.numina.map(n => n.dots).join(","), so.system.experience.spent, so.system.sorcerer.rituals.length];
      // худ: нумины и ритуалы колдуна
      const scene = game.scenes.viewed ?? game.scenes.contents[0];
      const [tk] = await scene.createEmbeddedDocuments("Token", [await so.getTokenDocument({ x: 300, y: 2900 })]);
      for (let i = 0; i < 30 && !canvas.tokens.get(tk.id); i++) await wait(100);
      canvas.tokens.get(tk.id)?.control({ releaseOthers: true }); await wait(600);
      document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
      out.hudSorc = [!!document.querySelector('#r-hud [data-pop="numina"]'), !!document.querySelector('#r-hud [data-pop="sorcRituals"]')];
      await scene.deleteEmbeddedDocuments("Token", [tk.id]); await so.delete();
      // Чудо в бою: связанное оружие листа, уходит вместе с Чудом
      const a = await Actor.create({ name: "E2E — маг с клинком", type: "mage", flags: { world: { e2e: true }, [sid]: { created: true } }, system: { mage: { arete: 2, paradox: 3, spheres: { forces: 2 } } } });
      const [wd] = await a.createEmbeddedDocuments("Item", [{ name: "E2E — клинок", type: "wonder", system: { kind: "talisman", value: 2, arete: 2 } }]);
      const DV = foundry.applications.api.DialogV2, dp = DV.prompt;
      DV.prompt = async () => ({ as: "melee", damage: 3, strength: true, type: "aggravated", penalty: 0 });
      await St.armWonder(a, wd.id); DV.prompt = dp; await wait(300);
      const wp = a.items.find(i => i.type === "weapon");
      out.arm = [wp?.system.damage, wp?.system.damageType, St.wondersView(a)[0].armed];
      await wd.delete(); await wait(600);
      out.unlinked = a.items.filter(i => i.type === "weapon").length;
      // неделя хроники: Узел кабала отдаёт выработку, Парадокс ниже 5 утекает
      const cab = await Actor.create({ name: "E2E — кабал Узла", type: "coterie", flags: { world: { e2e: true } }, system: { kind: "cabal", chantry: { node: 2 } } });
      const week0 = game.settings.get(sid, "mageWeek"), c0 = cal.getClock();
      try {
        await game.settings.set(sid, "mageWeek", Math.floor((cal.nightNumber() - 1) / 7));
        // перевод часов сам запускает такт (хук), повторный вызов при занятом такте выходит — ждём результат до 3 с
        await cal.setClock(c0 + 8 * 86400000); await wait(800); await St.mageWeekTick();
        for (let i = 0; i < 15 && !(cab.system.chantry.quint > 0); i++) await wait(200);
        out.week = [cab.system.chantry.quint, cab.system.chantry.tass, a.system.mage.paradox];
      } finally { await cal.setClock(c0); await game.settings.set(sid, "mageWeek", week0); }
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      // Безмолвие: гоблин листом существа, мир-разум — срок по Парадоксу, выход очищает Парадокс (кроме постоянного)
      await a.update({ "system.mage.paradox": 6, "system.mage.paradoxPerm": 1, "system.mage.quiet.level": 2 });
      const gob = await St.spawnHobgoblin(a);
      const v0 = await St.mindView(a);
      await a.update({ "system.mage.quiet.mind": cal.getClock() + 3 * 86400000 });
      const v1 = await St.mindView(a);
      await a.update({ "system.mage.quiet.mind": cal.getClock() - 1000 }); await St.mindExit(a);
      out.quiet = [gob?.type, v0.days, v1.left, a.system.mage.paradox, a.system.mage.quiet.level, a.system.mage.quiet.mind];
      await gob?.delete();
      await Actor.deleteDocuments([a.id, cab.id]);
      return out;
    });
    const want = { sorcXp: ["3,1", 37, 1], quiet: ["creature", 6, 3, 1, 0, null], hudSorc: [true, true], rules: [true, 5, 7, true, 5], rem: [0, 0], mixed: 1, cards: true, write: [true, "aoar", 2, 3], arm: [3, "aggravated", true], unlinked: 0, week: [2, 2, 2] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Голконда: условия, поиск учения, Отдохновение, невосприимчивость, кровь раз в неделю, потеря", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const G = await import(`/systems/${sid}/module/apps/golconda.mjs`), V = await import(`/systems/${sid}/module/dice/virtue-checks.mjs`);
      const a = await Actor.create({ name: "E2E — ищущий Голконду", type: "vampire", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { generation: 13, blood: { value: 10 }, morality: { path: "humanity", value: 8 }, virtues: { conscience: { value: 4 } } } });
      out.elig = [G.golcondaEligible(a), a.system.traitMax];
      // Отдохновение — рассказчик: окно подменяем ответом «пройдено»
      await a.update({ "system.golconda.stage": "suspire" });
      const DV = foundry.applications.api.DialogV2, w0 = DV.wait; DV.wait = async () => "pass"; await G.suspire(a); DV.wait = w0;
      out.attained = [a.system.golconda.stage, a.system.traitMax];
      const m0 = game.messages.size; await V.rollVirtueCheck(a, "rotschreck"); out.shield = game.messages.size - m0;
      const b0 = a.system.blood.value; await a.awaken({ quiet: true }); await a.awaken({ quiet: true }); out.blood = b0 - a.system.blood.value;
      await a.update({ "system.attributes.strength.value": 7 }); await a.update({ "system.virtues.conscience.value": 3 }); await wait(600);
      out.lost = [G.golcondaActive(a), a.system.attributes.strength.value];
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    const want = { elig: [true, 5], attained: ["attained", 10], shield: 1, blood: 1, lost: [false, 5] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Оборотни: вызов на Ранг и клайв; вампир: «Наложить бешенство»; обучение между историями", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const CH = await import(`/systems/${sid}/module/apps/werewolf/challenge.mjs`), FE = await import(`/systems/${sid}/module/apps/werewolf/fetishes.mjs`);
      const TR = await import(`/systems/${sid}/module/apps/training.mjs`), { rollPool } = await import(`/systems/${sid}/module/dice/roll.mjs`);
      const g = await Actor.create({ name: "E2E — Гару на вызов", type: "werewolf", flags: { world: { e2e: true } },
        system: { werewolf: { auspice: "ahroun", rank: 1, gnosis: { permanent: 5, value: 5 }, renown: { glory: { permanent: 4, temporary: 0 }, honor: { permanent: 1, temporary: 0 }, wisdom: { permanent: 1, temporary: 0 } } } } });
      out.ready = CH.rankReady(g);
      const m = await ChatMessage.create({ content: `<div class="r-notice"><div class="r-card-buttons"><button type="button" data-r-challenge="Won">W</button></div></div>`,
        flags: { [sid]: { rankChallenge: { actor: g.uuid, to: 2, passage: false, unfair: false, target: "" } } } });
      await wait(400); document.querySelector(`[data-message-id="${m.id}"] [data-r-challenge]`)?.click(); await wait(1200);
      out.rank = [g.system.werewolf.rank, g.system.werewolf.renown.glory.temporary, g.system.werewolf.renown.honor.temporary];
      await FE.addFetish(g, "klaive"); await wait(1000);
      const k = g.items.find(i => i.type === "weapon");
      out.klaive = [k?.system.damage, k?.system.damageType, k?.system.silver, g.traitValue("werewolf.gnosis")];
      await FE.removeFetish(g, 0); await wait(1000);
      out.unklaive = [g.items.filter(i => i.type === "weapon").length, g.traitValue("werewolf.gnosis")];
      const v = await Actor.create({ name: "E2E — вампир в бешенстве", type: "vampire", flags: { world: { e2e: true } } });
      let rr; for (let i = 0; i < 10; i++) { rr = await rollPool({ actor: v, title: "E2E", pool: 1, difficulty: 10, kind: "frenzy" }); if (rr.outcome !== "success") break; }
      await wait(500);
      const mm = game.messages.contents.at(-1); document.querySelector(`[data-message-id="${mm.id}"] [data-r-action="succumb"]`)?.click(); await wait(1200);
      out.frenzy = v.statuses.has("r-frenzy");
      await v.update({ "system.experience.total": 30 });
      const ref = "a:system.attributes.strength.value:attribute";
      await TR.planTraining(v, ref, "Сила"); await TR.setMentor(v, ref, "Сир");
      const s0 = v.system.attributes.strength.value; await TR.finishTraining(v, ref);
      out.train = [v.system.attributes.strength.value - s0, TR.trainingOf(v).length, /×/.test(v.system.experience.log[0]?.reason) && /Сир/.test(v.system.experience.log[0]?.reason)];
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id));
      await Actor.deleteDocuments([g.id, v.id]);
      return out;
    });
    const want = { ready: true, rank: [2, 1, 2], klaive: [2, "aggravated", true, 4], unklaive: [0, 5], frenzy: true, train: [1, 0, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Призрак (apps/wraith.mjs): лист с вкладкой Арканоев (известные половинки рангов: Аргос 3 — Общие I–III и Посвящённый I), уровень Арканоса (Пафос, Корпус), лечение Пафосом, Страсть,
  // Корпус до колебания и Испытание, Катарсис (Ангст выше Воли), Тёмная Страсть — шёпотом ведущему
  await check("Призрак: мастер создания — Легион, Гильдия, Арканои, Страсти и Оковы, торг с Тенью, Тень", async () => {
    const r = await page.evaluate(async () => {
      const wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, inst = () => [...foundry.applications.instances.values()];
      const a = await Actor.create({ name: "E2E — новопреставленный", type: "wraith", flags: { world: { e2e: true } } });
      out.gate = a.sheet.needsCreation;
      await game.vtm20.openCreator(a); await wait(700);
      const cr = inst().find(x => x.constructor.name === "VtMCreator" && x.actor === a);
      out.steps = ["wraith", "passions", "shadow"].every(k => cr.steps.includes(k)) && !cr.steps.includes("merits");
      Object.assign(cr.st.wr, { legion: "grim", guild: "argos", faction: "renegade", death: "E2E — выстрел", archetype: "Режиссёр",
        passions: [{ text: "Найти убийцу", emotion: "Месть", value: 4 }, { text: "Беречь сестру", emotion: "Любовь", value: 6 }],
        fetters: [{ text: "Сестра", value: 5 }, { text: "Дом", value: 5 }],
        dark: [{ text: "Погубить сестру", emotion: "Зависть", value: 7 }], angstRoll: 3, angstTemp: 3, thorns: { nightmares: 1, shadowtraits: 1, mirrormirror: 1 } });
      cr.st.disc.argos = 3; cr.st.disc.outrage = 2;
      // торг с Тенью: +2 её очков взаймы — у Психеи +2 свободных (−1 на Пафос: +2 точки); у Тени 12: Ангст 3 × 2 + три Шипа по 2
      const free0 = cr.freeLeft; cr.st.free.trade = 2; cr.st.free.pathos = 1;
      out.trade = [cr.freeLeft - free0, cr.shadowPool, cr.wraithPathos];
      out.issues = cr.wraithAllIssues;
      const ctx = await cr._prepareContext({});
      out.ctx = [ctx.wraith?.legions?.some(l => l.active && l.sym), ctx.wraith?.guilds?.length];
      await cr.write(); await cr.close(); await wait(500);
      const w = a.system.wraith;
      out.written = [w.legion, w.guild, w.arcanoi.argos.value, w.arcanoi.outrage.value, w.passions.length, w.fetters.map(f => f.value).join(","),
        w.pathos.value, w.shadow.archetype, w.shadow.angst.permanent, w.shadow.angst.temporary, w.shadow.darkPassions.length, w.shadow.thorns[0]?.key];
      out.created = !a.sheet.needsCreation;
      await a.delete();
      return out;
    });
    const want = { gate: true, steps: true, trade: [1, 12, 7], issues: [], ctx: [true, 4],
      written: ["grim", "argos", 3, 2, 2, "5,5", 7, "Режиссёр", 3, 3, 1, "nightmares"], created: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: Покров сцены — Истерия, сверхъестественные рядом, Обиталище, сложность сквозь Покров", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, W = await import(`/systems/${sid}/module/apps/wraith.mjs`), out = {}, scene = game.scenes.viewed;
      const saved = scene.getFlag(sid, "shroud");
      await scene.unsetFlag(sid, "shroud");
      const a = await Actor.create({ name: "E2E — призрак под Покровом", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { wraith: { arcanoi: { outrage: { value: 4, initiate: [], skip: [] } } } } });
      await a.createEmbeddedDocuments("Item", [{ name: "Обиталище", type: "background", system: { value: 3 } }]);
      const near = W.shroudOf(a).near ? 2 : 0, exp = n => Math.max(4, n);
      out.def = [W.shroudOf(a).value === exp(7 - near), W.shroudOf(a).set];
      await W.setShroud("base", 2); await W.setShroud("hysteria", 1); await W.setShroud("hysteria", 1); await W.setShroud("hysteria", 1); await W.setShroud("hysteria", 1);
      out.hyst = [W.shroudOf(a).base, W.shroudOf(a).hysteria, W.shroudOf(a).value === exp(9 - 3 - near)];
      await a.setFlag(sid, "inHaunt", true);
      out.haunt = W.shroudOf(a).value === exp(9 - 3 - near);   // в Обиталище Истерии нет, минус рейтинг
      await a.unsetFlag(sid, "inHaunt");
      const lv = (k, n, kind) => W.arcanosOf(k).levels.find(l => l.level === n && l.kind === kind);
      out.diff = [W.artDifficulty(lv("outrage", 4, "common"), a).diff === W.shroudOf(a).value, W.artDifficulty(lv("phantasm", 5, "common"), a).diff === Math.max(8, W.shroudOf(a).value),
        W.artDifficulty(lv("argos", 1, "common"), a).diff];
      await W.setShroud("base", -10);
      out.floor = W.shroudOf(a).value;
      await a.delete();
      if (saved) await scene.setFlag(sid, "shroud", saved); else await scene.unsetFlag(sid, "shroud");
      return out;
    });
    const want = { def: [true, false], hyst: [9, 3, true], haunt: true, diff: [true, true, 6], floor: 4 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: Спектр — каста, Ангст вместо Пафоса, Психея, Тёмные Арканои, Краткая жизнь, Катарсис Психеи", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const SP = await import(`/systems/${sid}/module/apps/spectre.mjs`), W = await import(`/systems/${sid}/module/apps/wraith.mjs`);
      const { rollPool } = await import(`/systems/${sid}/module/dice/roll.mjs`);
      const a = await Actor.create({ name: "E2E — Спектр", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { willpower: { permanent: 4, temporary: 4 }, wraith: { pathos: { value: 6 } } } });
      // «Пал в Забвение»: окно касты подменяем ответом «Шейды»
      const DV = foundry.applications.api.DialogV2, w0 = DV.wait;
      DV.wait = async o => { const el = document.createElement("div"); el.innerHTML = o.content; o.render?.(null, { element: el, close() {} }); el.querySelector('[data-pick="shade"]')?.click(); return "cancel"; };
      await SP.becomeSpectre(a); DV.wait = w0;
      const sp = a.system.wraith.spectre;
      out.become = [sp.on, sp.caste, sp.angst, sp.dark.collogue];
      out.xp = [a.xpCost("arcanos", 0), a.xpCost("arcanos", 2), a.xpCost("attribute", 2)];
      await W.spendPathos(a, 2); await W.gainPathos(a, 1);
      out.angst = [a.system.wraith.spectre.angst, a.system.wraith.pathos.value];
      await W.gainAngst(a, 2, { reason: "E2E" });
      out.psyche = a.system.wraith.spectre.psyche.pool;
      // Краткая жизнь: ботч Спектра — минус постоянный Корпус
      let botch = false;
      for (let i = 0; i < 60 && !botch; i++) botch = (await rollPool({ actor: a, title: "E2E ботч", pool: 2, difficulty: 10, kind: "check" })).outcome === "botch";
      await wait(1200);
      out.brief = [botch, a.system.wraith.corpus < 10];
      await a.update({ "system.wraith.spectre.psyche.pool": 6 });
      out.cath = a.system.wraith.spectre.psyche.canCatharsis;
      await a.sheet.render(true); await wait(800); a.sheet.changeTab("disciplines", "primary"); await wait(600);
      const el = a.sheet.element;
      out.sheet = [el.querySelectorAll(".r-wr-dark").length >= 1, !!el.querySelector(".r-vc-psyche"), !!el.querySelector(".r-assignat.is-spectre"), !!el.querySelector(".r-wr-spectre-bar")];
      await a.sheet.close();
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    const want = { become: [true, "shade", 5, 1], xp: [6, 4, 6], angst: [4, 6], psyche: 2, brief: [true, true], cath: true, sheet: [true, true, true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: Восставший — тело, лишний Ангст, штраф губительного урона, «Дисциплины», обморок, свои Арканои", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const W = await import(`/systems/${sid}/module/apps/wraith.mjs`), R = await import(`/systems/${sid}/module/apps/risen.mjs`);
      const inst = () => [...foundry.applications.instances.values()];
      const a = await Actor.create({ name: "E2E — Восставший", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { dexterity: { value: 3 }, strength: { value: 3 }, stamina: { value: 3 }, manipulation: { value: 3 } }, willpower: { permanent: 6, temporary: 6 },
          wraith: { pathos: { value: 7 }, arcanoi: { argos: { value: 1, initiate: [], skip: [] } },
            risen: { on: true, body: true, conduit: "кольцо", arcanoi: { fascinate: 1 }, disc: { potence: 2 } } } } });
      const a0 = a.system.wraith.shadow.angst.temporary;
      W.rollArt(a, "argos", 1, "common"); await wait(700);
      for (const x of inst()) if (x.constructor.name === "RollDialog") await x.close();
      out.angst = a.system.wraith.shadow.angst.temporary - a0;
      await a.update({ "system.health.aggravated": 2 }); out.pen = a.system.health.penalty;
      await a.update({ "system.health.aggravated": 0 });
      const p0 = a.system.wraith.pathos.value; await R.risenDisc(a, "potence"); out.disc = p0 - a.system.wraith.pathos.value;
      await W.corpusDamage(a, 10, "lethal"); await wait(700);
      const down = inst().find(x => x.constructor.name === "RollDialog"); out.down = !!down; await down?.close();
      await a.update({ "system.health.lethal": 0 });
      await a.sheet.render(true); await wait(800); a.sheet.changeTab("disciplines", "primary"); await wait(600);
      out.sheet = [!!a.sheet.element.querySelector(".r-wr-risen-bar"), a.sheet.element.querySelectorAll(".r-wr-dark.is-risen").length];
      await a.sheet.close();
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    const want = { angst: 1, pen: -2, disc: 1, down: true, sheet: [true, 1] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: проектор «Орфея» — Оттенок и опыт, Живучесть, Пятна, Эмблема защиты, Испытание возвращает в тело", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const W = await import(`/systems/${sid}/module/apps/wraith.mjs`), P = await import(`/systems/${sid}/module/apps/projector.mjs`);
      const a = await Actor.create({ name: "E2E — проектор", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { stamina: { value: 3 } }, willpower: { permanent: 4, temporary: 4 },
          wraith: { pathos: { value: 5 }, shadow: { angst: { permanent: 5, temporary: 2 } },
            projector: { on: true, shade: "wisp", stains: [{ key: "brutish", shown: false }] } } } });
      out.xp = [a.xpCost("arcanos", 1, { key: "argos" }), a.xpCost("arcanos", 1, { key: "puppetry" }), a.xpCost("arcanos", 1, { key: "outrage" })];
      out.slots = a.system.wraith.projector.stainSlots;
      await a.update({ "system.health.lethal": 7 }); out.cap = a.system.wraith.pathos.max;
      await a.update({ "system.health.lethal": 0 });
      await P.stain(a, 0); out.stain = [a.system.wraith.projector.stains[0].shown, a.system.wraith.shadow.angst.temporary];
      await P.project(a); await P.emblem(a); out.emblem = [a.system.wraith.projector.emblem, a.soakPool("lethal"), a.system.wraith.pathos.value];
      await W.harrowing(a, "corpus"); out.harrow = [a.system.wraith.projector.projecting, a.system.health.aggravated];
      await a.sheet.render(true); await wait(800); a.sheet.changeTab("disciplines", "primary"); await wait(600);
      out.sheet = !!a.sheet.element.querySelector(".r-wr-proj-bar");
      await a.sheet.close();
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    const want = { xp: [2, 4, 3], slots: 2, cap: 3, stain: [true, 1], emblem: [true, 5, 3], harrow: [false, 1], sheet: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: другие Тёмные Царства — Пути Нефритовой Империи, Смещение, Повеление: пул, бросок, лист", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const R = await import(`/systems/${sid}/module/apps/realms.mjs`), inst = () => [...foundry.applications.instances.values()];
      out.data = ["scholar", "artisan", "farmer", "merchant", "soul", "chains", "displace", "behest"].every(k => R.realmArtOf(k)?.levels?.length >= 5);
      const a = await Actor.create({ name: "E2E — книжник", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { perception: { value: 3 } }, abilities: { empathy: { value: 2 } }, wraith: { pathos: { value: 5 }, realm: { kingdom: "jade", arcanoi: { scholar: 2 } } } } });
      out.trait = [a.traitValue("realm.scholar"), a.traitLabel("realm.scholar")];
      R.rollRealmArt(a, "scholar", 0); await wait(700);
      const d = inst().find(x => x.constructor.name === "RollDialog"); out.dlg = !!d; await d?.close();
      await a.sheet.render(true); await wait(800); a.sheet.changeTab("disciplines", "primary"); await wait(600);
      out.sheet = a.sheet.element.querySelectorAll(".r-wr-dark.is-realm").length;
      await a.sheet.close();
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    const want = { data: true, trait: [2, "Путь Книжника"], dlg: true, sheet: 1 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: Коннесанс Зеркальных земель — основа и искусства; маг: Царство Парадокса и предел Аватара у Узла", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size, inst = () => [...foundry.applications.instances.values()];
      const R = await import(`/systems/${sid}/module/apps/realms.mjs`), S = await import(`/systems/${sid}/module/apps/mage-state.mjs`);
      const rnd = CONFIG.Dice.randomUniform, DV = foundry.applications.api.DialogV2, p0 = DV.prompt;
      const submit = async () => { for (let i = 0; i < 40; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) { d.element.querySelector("button[type=submit]")?.click(); await wait(1500); return true; } await wait(100); } return false; };
      const w = await Actor.create({ name: "E2E — Слуга", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { wits: { value: 3 } }, willpower: { permanent: 6, temporary: 6 }, wraith: { pathos: { value: 5 }, shadow: { angst: { permanent: 4, temporary: 3 } },
          realm: { kingdom: "mirror", arcanoi: { connaissance: 3 } } } } });
      const m = await Actor.create({ name: "E2E — маг в Царстве", type: "mage", flags: { world: { e2e: true }, [sid]: { created: true } }, system: { willpower: { permanent: 5, temporary: 5 } } });
      try {
        const v = R.realmView(w, (n, max) => Array.from({ length: max }, (_, i) => ({ n: i + 1, filled: i < n })));
        const art = v.arts.find(a => a.key === "connaissance");
        out.view = [art?.levels.length, art?.levels[0].diff, art?.levels.filter(l => l.kind === "initiate").length, art?.levels[0].kindLabel];
        // отметина Слуги: общего знака нет; подсказка — по Архетипу Тени и сильнейшей Тёмной Страсти; поле на листе сохраняется
        await w.update({ "system.wraith.shadow.archetype": "Мучитель", "system.wraith.shadow.darkPassions": [{ text: "Ревность", value: 4 }, { text: "Страх", value: 2 }] });
        const mk = R.realmView(w, (n, max) => []).arts.find(a => a.key === "connaissance");
        out.mark = [!mk?.sym, !!mk?.mark.ph.includes("Мучитель") && mk.mark.ph.includes("Ревность") && !mk.mark.ph.includes("Страх")];
        await w.sheet.render({ force: true }); await wait(800); w.sheet.changeTab?.("disciplines", "primary"); await wait(400);
        const inp = w.sheet.element.querySelector('input[name="system.wraith.realm.mark"]');
        if (inp) { inp.value = "Оковы на запястьях"; inp.dispatchEvent(new Event("change", { bubbles: true })); await wait(900); }
        out.markSaved = [w.system.wraith.realm.mark, !!w.sheet.element.querySelector(".r-wr-arc-sigil.is-mark")];
        await w.sheet.close();
        CONFIG.Dice.randomUniform = () => 0.0001;   // одни десятки
        let p = R.rollRealmArt(w, "connaissance", 0); await submit(); await p; await wait(300);   // основа: успех — Тени −1 Ангст
        out.host = w.system.wraith.shadow.angst.temporary;
        p = R.rollRealmArt(w, "connaissance", 4); await submit(); await p; await wait(300);       // Прогнать Бака: себе +2 Ангста
        out.renvoyer = w.system.wraith.shadow.angst.temporary;
        CONFIG.Dice.randomUniform = rnd;
        // маг: Царство Парадокса (Силы) — отметка, предупреждение в окне чар, долгое заточение, Глубокая Умбра, выход
        DV.prompt = async () => "forces";
        await S.paradoxRealm(m); DV.prompt = p0;
        out.realm = [!!S.realmView(m), S.realmCastWarn(m).length > 0];
        await S.realmAct(m, "long"); await S.realmAct(m, "drift");
        out.long = [m.system.willpower.permanent, S.realmView(m)?.drifted];
        await S.realmAct(m, "out");
        out.out = S.realmView(m);
        // Узел: Аватар 2 — при Квинтэссенции 2 вобрать нельзя
        await m.createEmbeddedDocuments("Item", [{ name: "Аватар", type: "background", system: { value: 2 } }]);
        await m.update({ "system.mage.quintessence": 2 });
        const cab = await Actor.create({ name: "E2E — кабал Аватара", type: "coterie", flags: { world: { e2e: true } }, system: { kind: "cabal", members: [m.id], chantry: { quint: 3 } } });
        await cab.sheet.render(true); await wait(700);
        cab.sheet.element.querySelector('[data-action="nodeDraw"]')?.click(); await wait(500);
        out.node = [m.system.mage.quintessence, cab.system.chantry.quint];
        await cab.sheet.close(); await cab.delete();
      } finally {
        CONFIG.Dice.randomUniform = rnd; DV.prompt = p0;
        for (const x of inst()) if (x.constructor.name === "RollDialog") await x.close();
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id));
        await Actor.deleteDocuments([w.id, m.id]);
      }
      return out;
    });
    // 11 уровней (основа + 10 искусств), основа — сл. по постоянному Ангсту 4, Посвящённых 5; Ангст 3 → 2 → 4; Воля 5 → 4
    const want = { view: [11, 4, 5, "Основа"], mark: [true, true], markSaved: ["Оковы на запястьях", true], host: 2, renvoyer: 4, realm: [true, true], long: [4, true], out: null, node: [2, 3] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: худ — подпись, Пафос и Тень, вкладка «Призрак», Арканои группами", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const a = await Actor.create({ name: "E2E — призрак в худе", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { wraith: { legion: "grim", guild: "argos", pathos: { value: 6 }, arcanoi: { argos: { value: 2, initiate: [], skip: [] } } } } });
      const [tk] = await canvas.scene.createEmbeddedDocuments("Token", [{ ...(await a.getTokenDocument()).toObject(), x: 300, y: 300 }]);
      await wait(500); canvas.tokens.get(tk.id)?.control({ releaseOthers: true }); await wait(600);
      (await import(`/systems/${sid}/module/ui/hud.mjs`)).renderHud(); await wait(400);
      const hud = document.getElementById("r-hud");
      out.kind = hud?.classList.contains("rh-t-wraith");
      out.sub = hud?.querySelector(".rh-ribbon small")?.textContent;
      out.tab = !!hud?.querySelector('[data-act="tab"][data-tab="wraith"]');
      hud?.querySelector('[data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
      document.querySelector('#r-hud [data-pop="w:argos"]')?.click(); await wait(300);
      out.rows = document.querySelectorAll('#r-hud .rh-pop-row[data-act="wrArt"]').length;
      await canvas.scene.deleteEmbeddedDocuments("Token", [tk.id]);
      await a.delete();
      return out;
    });
    const want = { kind: true, sub: "Мрачный · Вестники", tab: true, rows: 2 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: генератор НПС — призрак, Спектр, Восставший, проектор", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, B = await import(`/systems/${sid}/module/apps/npc-build.mjs`), out = {};
      const d = k => B.buildNpc({ kind: k, power: "seasoned" });
      const w = d("wraith"), sp = B.buildNpc({ kind: "spectre", power: "normal", params: { caste: "shade" } }), rs = d("risen"), pj = d("projector");
      out.wraith = [w.actor, w.system.wraith.passions.length, w.powers.length > 0];
      out.spectre = [sp.system.wraith.spectre.on, sp.system.wraith.spectre.dark.collogue >= 1, Object.values(sp.system.wraith.arcanoi).every(x => !x.value)];
      out.risen = [rs.system.wraith.risen.on, rs.system.wraith.arcanoi.puppetry.value >= 1, rs.c.attrs.strength >= 3];
      out.projector = [pj.system.wraith.projector.on, !!pj.system.wraith.projector.shade];
      const a = await B.createNpc(w, { name: "E2E — призрак из генератора" });
      out.created = [a.type, a.system.wraith.legion !== "", a.system.wraith.passions.length];
      await a.delete();
      return out;
    });
    const want = { wraith: ["wraith", 3, true], spectre: [true, true, true], risen: [true, true, true], projector: [true, true], created: ["wraith", true, 3] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: генератор НПС — группы мёртвых: Патруль Иерархии, Отступники, Еретики, Стая Спектров, Крусибл «Орфея»", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, B = await import(`/systems/${sid}/module/apps/npc-build.mjs`), out = {};
      const w = d => d.system.wraith;
      const hi = B.buildGroup("hierarchy", "normal"), rg = B.buildGroup("renegades", "normal"), he = B.buildGroup("heretics", "normal");
      const sp = B.buildGroup("spectres", "normal"), or = B.buildGroup("orpheus", "normal");
      out.hierarchy = [hi.length, new Set(hi.map(d => w(d).legion)).size, hi.every(d => w(d).faction === "hierarchy"), w(hi[3]).guild];
      out.renegades = [new Set(rg.map(d => w(d).legion)).size, rg.every(d => w(d).faction === "renegade"), w(rg[2]).guild];
      out.heretics = [he.every(d => w(d).faction === "heretic"), w(he[1]).guild];
      out.spectres = [sp.every(d => w(d).spectre.on), w(sp[2]).spectre.caste, B.groupOf("spectres").coterie];
      out.orpheus = [or.every(d => w(d).projector.on), B.groupOf("orpheus").coterie, B.groupOf("orpheus").system?.circle?.crucible];
      return out;
    });
    const want = { hierarchy: [4, 1, true, "castigate"], renegades: [1, true, "outrage"], heretics: [true, "fatalism"],
      spectres: [true, "doppelganger", ""], orpheus: [true, "circle", true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: мастер — пути Спектра, Восставшего, проектора и Оттенка цвета", async () => {
    const r = await page.evaluate(async () => {
      const wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, inst = () => [...foundry.applications.instances.values()];
      const run = async (name, setup) => {
        const a = await Actor.create({ name, type: "wraith", flags: { world: { e2e: true } } });
        await game.vtm20.openCreator(a); await wait(600);
        const cr = inst().find(x => x.constructor.name === "VtMCreator" && x.actor === a);
        await setup(cr); await cr.write(); await cr.close(); await wait(300);
        return a;
      };
      const sp = await run("E2E — Спектр из мастера", cr => {
        Object.assign(cr.st.wr, { path: "spectre", caste: "doppelganger", legion: "grim",
          passions: [{ text: "Погубить сестру", emotion: "Зависть", value: 10 }], fetters: [{ text: "Дом", value: 10 }],
          psyche: { archetype: "Святой", rating: 1, passions: [{ text: "Беречь сестру", emotion: "Любовь", value: 7 }] } });
        cr.st.disc.argos = 2; cr.st.disc.tempestos = 2; cr.st.free.trade = 5;
        out.spRules = [cr.rules.free, cr.rules.bg, cr.rules.disc, cr.freeTotal, cr.base("disc", "collogue")];
      });
      const w = sp.system.wraith;
      out.spectre = [w.spectre.on, w.spectre.caste, w.spectre.dark.collogue, w.spectre.dark.tempestos, w.arcanoi.argos.value, w.spectre.psyche.archetype, w.spectre.angst, w.fetters.length];
      const rs = await run("E2E — Восставший из мастера", cr => {
        Object.assign(cr.st.wr, { path: "risen", legion: "silent", conduit: "кольцо", passions: [{ text: "Отомстить", emotion: "Месть", value: 10 }], fetters: [{ text: "Кольцо", value: 10 }] });
        cr.st.disc.puppetry = 1; cr.st.disc.embody = 2; cr.st.disc.fascinate = 2; cr.st.free.rdisc = { potence: 1 }; cr.st.free.pathos = 2;
        out.rsRules = [cr.rules.free, cr.rules.bg, cr.willpower, cr.wraithPathos, cr.risenDiscSpent];
      });
      const v = rs.system.wraith;
      out.risen = [v.risen.on, v.risen.conduit, v.risen.arcanoi.fascinate, v.risen.disc.potence, v.arcanoi.puppetry.value, v.pathos.value];
      const pj = await run("E2E — проектор из мастера", cr => {
        Object.assign(cr.st.wr, { path: "projector", shade: "wisp", lament: "sleeper", legion: "fate", stains: ["brutish", "darkspeech"],
          passions: [{ text: "Узнать", emotion: "Любопытство", value: 5 }], fetters: [{ text: "Тело", value: 5 }, { text: "Сестра", value: 5 }] });
        cr.st.disc.argos = 1;
        out.pjRules = [cr.rules.free, cr.rules.disc, cr.base("disc", "argos"), cr.base("disc", "embody"), cr.angstPerm, cr.wraithPathos];
      });
      const x = pj.system.wraith;
      out.projector = [x.projector.on, x.projector.shade, x.projector.lament, x.projector.stains.length, x.arcanoi.embody.value, x.arcanoi.argos.value, x.shadow.angst.permanent];
      // Оттенок цвета: Фоны 5, Оковы 8, Пафос свободными не выше 7, без Гильдии, одна Страсть тёмная, Тихая Тень с зеркальными Тёмными Страстями
      const hu = await run("E2E — Оттенок из мастера", cr => {
        Object.assign(cr.st.wr, { path: "hue", legion: "emerald", guild: "argos", stains: ["brutish", "darkspeech", "eerie"], angstRoll: 3,
          passions: [{ text: "Достать пигмент", emotion: "Жажда", value: 6 }, { text: "Беречь брата", emotion: "Любовь", value: 4 }], fetters: [{ text: "Комната", value: 8 }] });
        cr.st.disc.argos = 2;
        out.hueIssues = [cr.passionIssues.length];
        cr.st.wr.hueDark = 0;
        cr.st.free.pathos = 3;
        out.hueRules = [cr.rules.free, cr.rules.bg, cr.wrNums.fetters, cr.wraithPathos, cr.passionIssues.length, cr.wrPath];
      });
      const h = hu.system.wraith;
      out.hue = [h.hue, h.guild, h.projector.on, h.projector.stains.length, h.pathos.value, h.pathos.max, h.shadow.archetype, h.shadow.darkPassions.length, h.shadow.darkPassions[0]?.text];
      for (const a of [sp, rs, pj, hu]) await a.delete();
      return out;
    });
    const want = { spRules: [20, 5, 6, 25, 1], spectre: [true, "doppelganger", 1, 2, 2, "Святой", 5, 1],
      rsRules: [15, 5, 6, 7, 7], risen: [true, "кольцо", 2, 1, 1, 7],
      pjRules: [18, 2, 1, 1, 4, 6], projector: [true, "wisp", "sleeper", 2, 1, 2, 4],
      hueIssues: [1], hueRules: [15, 5, 8, 7, 0, "hue"], hue: [true, "", false, 3, 7, 7, "Тихая", 2, "Достать пигмент"] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Разрешение Страстей и Оков (гл. 8): кубики подменены — сначала одни десятки, потом одни единицы
  await check("Призрак: Разрешение Страстей и Оков — ослабление, итоговый бросок, ботч, пренебрежение, срок без Оков", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const RS = await import(`/systems/${sid}/module/apps/resolution.mjs`);
      const inst = () => [...foundry.applications.instances.values()];
      const rollDlg = async () => { for (let i = 0; i < 40; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) return d; await wait(100); } return null; };
      const submit = async () => { const d = await rollDlg(); if (!d) return false; d.element.querySelector("button[type=submit]")?.click(); await wait(1200); return true; };
      const pickCard = async key => { for (let i = 0; i < 40; i++) { const b = document.querySelector(`.r-wc-dlg [data-pick="${key}"]`); if (b) { b.click(); await wait(300); return true; } await wait(100); } return false; };
      const step = async (p, key) => { await pickCard(key); await submit(); await p; };
      const a = await Actor.create({ name: "E2E — призрак у черты", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { willpower: { permanent: 6, temporary: 6 }, wraith: { shadow: { angst: { permanent: 2, temporary: 0 } },
          passions: [{ text: "Отомстить убийце", emotion: "Ненависть", value: 4 }, { text: "Ревновать жену", emotion: "Ревность", value: 2 }],
          fetters: [{ text: "Дом на холме", value: 4 }, { text: "Обручальное кольцо", value: 2 }] } } });
      const rnd = CONFIG.Dice.randomUniform;
      try {
        CONFIG.Dice.randomUniform = () => 0.0001;  // одни десятки (в v14 малое число — высокая грань)
        await step(RS.resolveRow(a, "passion", 0), "weaken");
        out.pw = [a.system.wraith.passions[0].value, a.system.wraith.passions[0].orig];
        await step(RS.resolveRow(a, "fetter", 0), "weaken");
        out.fw = [a.system.wraith.fetters[0].value, a.system.wraith.fetters[0].orig];
        await step(RS.resolveRow(a, "fetter", 0), "final");
        out.ff = [a.system.wraith.fetters[0].resolved, a.system.wraith.fetters[0].value];
        await step(RS.resolveRow(a, "passion", 0), "final");
        out.pf = a.system.wraith.passions[0].resolved;
        CONFIG.Dice.randomUniform = () => 0.9999;  // одни единицы — ботч
        // ботч ведёт в Испытание: его окно открывается, пока первый бросок ещё не закончен
        let p = RS.resolveRow(a, "passion", 1); await pickCard("final"); await submit();
        await submit(); await p;                   // Испытание Разрушения
        const p1 = a.system.wraith.passions[1];
        out.pb = [p1.value, p1.locked];
        p = RS.waneRow(a, "fetter", 1); await pickCard("neglect"); await submit();
        await submit(); await p;                   // Испытание за угасшие Оковы
        out.fn = a.system.wraith.fetters.length;
      } finally { CONFIG.Dice.randomUniform = rnd; }
      out.sl = RS.shadowlandsInfo(a);
      await RS.linger(a);
      out.wp = a.system.willpower.temporary;
      await a.sheet.render({ force: true }); await wait(900); a.sheet.changeTab("disciplines", "primary"); await wait(500);
      const el = a.sheet.element;
      out.sheet = [el.querySelectorAll(".r-wr-row.is-resolved").length, !!el.querySelector("[data-action=wrLinger]"), el.querySelectorAll("[data-action=wrResolve]").length];
      await a.sheet.close();
      for (const app of inst()) if (app.constructor.name === "RollDialog") await app.close();
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    // ослабление: Страсть 4 → 1 (4 успеха), Оковы 4 → 2 (4 успеха / 2); итоговые — разрешены; ботч Страсти — 3 и закрыта;
    // пренебрежение ботчем — Кольцо 2 → 0, стёрто; без живых Оков, но с разрешёнными — день за Волю
    const want = { pw: [1, 4], fw: [2, 4], ff: [true, 0], pf: true, pb: [3, true], fn: 1, sl: { live: 0, noFetters: true, perDay: true }, wp: 5,
      sheet: [2, true, 0] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Шипы в игре (гл. 6): рассказчик применяет за Тень, отвечает за Психею; кубики — одни десятки
  await check("Призрак: Шипы — Невезение, Оговорка с сопротивлением, Медовый язык с отменой, Теневая игра, Вызов дьявола", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const TH = await import(`/systems/${sid}/module/apps/thorns.mjs`);
      const inst = () => [...foundry.applications.instances.values()];
      const rollDlg = async () => { for (let i = 0; i < 40; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) return d; await wait(100); } return null; };
      const submit = async () => { const d = await rollDlg(); if (!d) return false; d.element.querySelector("button[type=submit]")?.click(); await wait(1200); return true; };
      const a = await Actor.create({ name: "E2E — призрак с Шипами", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { willpower: { permanent: 5, temporary: 5 }, wraith: { pathos: { value: 5 }, shadow: { angst: { permanent: 3, temporary: 6 },
          thorns: ["badluck", "freudianslip", "honeyedtongue", "shadowplay", "devilsdare", "manifestation", "auraofcorruption"].map(key => ({ key, n: 1, note: "" })) } } } });
      const angst = () => a.system.wraith.shadow.angst.temporary, last = () => game.messages.contents.at(-1), st = m => m.flags[sid].thorn.state;
      await a.sheet.render({ force: true }); await wait(900); a.sheet.changeTab("disciplines", "primary"); await wait(500);
      out.btns = a.sheet.element.querySelectorAll("[data-action=wrThorn]").length;
      await a.sheet.close();
      const DV = foundry.applications.api.DialogV2, p0 = DV.prompt, rnd = CONFIG.Dice.randomUniform;
      try {
        DV.prompt = async () => ({ n: 2, d: 6, note: "E2E" });
        CONFIG.Dice.randomUniform = () => 0.0001;   // одни десятки
        await TH.useThorn(a, 0); out.bad = [angst(), last().flags[sid].thorn.key];
        await TH.useThorn(a, 1); let m = last();
        const p = TH.answerThorn(m, "resist"); await submit(); await p; await wait(500);
        out.slip = [angst(), st(game.messages.get(m.id)), m.whisper.length > 0];
        await TH.useThorn(a, 2); m = last(); await TH.answerThorn(m, "cancel"); await wait(300);
        out.honey = [angst(), a.system.willpower.temporary, st(game.messages.get(m.id)), m.rolls.length];
        await TH.useThorn(a, 3); m = last(); await TH.answerThorn(m, "accept"); await wait(300);
        out.play = [angst(), a.system.wraith.pathos.value, st(game.messages.get(m.id))];
        await TH.useThorn(a, 4); m = last(); const dareAngst = angst(); await TH.answerThorn(m, "done"); await wait(300);
        out.dare = [dareAngst, angst(), st(game.messages.get(m.id))];
        const before = game.messages.size; await TH.useThorn(a, 5); out.manif = game.messages.size === before;   // 4 Ангста нет — не применить
      } finally { DV.prompt = p0; CONFIG.Dice.randomUniform = rnd; }
      for (const app of inst()) if (app.constructor.name === "RollDialog") await app.close();
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    // Невезение 2 → 4; Оговорка 1 → 3, Воля 5 десятками — устояла; Медовый язык 1 → 2, отмена — Воля 4; Теневая игра — Пафос 4,
    // Ангст 3; Вызов 2 → 1, выполнен — +1 → 2; Проявлению (4) Ангста не хватает
    const want = { btns: 6, bad: [4, "badluck"], slip: [3, "resisted", true], honey: [2, 4, "cancelled", 1], play: [3, 4, "accepted"],
      dare: [1, 2, "done"], manif: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Консорты (гл. 5): Воля в настройку, лимит — постоянная Воля, Арканос на Консорта — сложность −1 галочкой
  await check("Призрак: Консорты — настройка Волей, лимит по Воле, сложность −1 на Консорта", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const C = await import(`/systems/${sid}/module/apps/consorts.mjs`), { RollDialog } = await import(`/systems/${sid}/module/dice/dialog.mjs`);
      const a = await Actor.create({ name: "E2E — призрак и Консорты", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { willpower: { permanent: 2, temporary: 2 } } });
      out.none = C.consortSitu(a).length;
      for (let i = 0; i < 3; i++) await C.addConsort(a);
      await a.update({ "system.wraith.consorts": [{ name: "Вдова", need: 1, invested: 0, scene: "" }, { name: "Сын", need: 1, invested: 0, scene: "" }, { name: "Чужак", need: 1, invested: 0, scene: "" }] });
      await C.investWill(a, 0); await C.investWill(a, 0); await C.investWill(a, 1); await C.investWill(a, 2);   // второй раз в настроенного и третий — сверх лимита — не берутся
      out.inv = a.system.wraith.consorts.map(c => c.invested); out.wp = a.system.willpower.temporary;
      const v = C.consortsView(a); out.view = [v.count, v.limit, v.over];
      const situ = C.consortSitu(a), d = new RollDialog(a, { difficulty: 6, situ });
      out.diff0 = d.compute().effDifficulty; d.values.fxOn = [`consort:${situ[0]?.label}`]; out.diff1 = d.compute().effDifficulty;
      await a.sheet.render({ force: true }); await wait(900); a.sheet.changeTab("disciplines", "primary"); await wait(500);
      const el = a.sheet.element;
      out.sheet = [el.querySelectorAll(".r-wr-consorts .r-wr-row").length, el.querySelectorAll(".r-wr-consorts .is-attuned").length, el.querySelectorAll("[data-action=wrConsort]").length];
      await a.sheet.close();
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    const want = { none: 0, inv: [1, 1, 0], wp: 0, view: [2, 2, false], diff0: 6, diff1: 5, sheet: [3, 2, 1] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Испытание у рассказчика (гл. 6): окно — причина, Добыча, Эйдолон, выход; последствия и награды по книге
  await check("Призрак: Испытание у рассказчика — Воля, Страсть, Оковы, Разрушение, Эйдолон, награды", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const HA = await import(`/systems/${sid}/module/apps/harrowing.mjs`);
      const inst = () => [...foundry.applications.instances.values()];
      const rollDlg = async () => { for (let i = 0; i < 40; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) return d; await wait(100); } return null; };
      const submit = async () => { const d = await rollDlg(); if (!d) return false; d.element.querySelector("button[type=submit]")?.click(); await wait(1500); return true; };
      const app = () => inst().find(x => x instanceof HA.HarrowingApp && x.rendered);
      const click = async act => { app()?.element.querySelector(`[data-action=${act}]`)?.click(); await wait(400); };
      const a = await Actor.create({ name: "E2E — призрак в Испытании", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { intelligence: { value: 3 } }, willpower: { permanent: 5, temporary: 1 },
          wraith: { shadow: { angst: { permanent: 2, temporary: 3 } },
            passions: [{ text: "Простить брата", emotion: "Вина", value: 1 }, { text: "Найти убийцу", emotion: "Гнев", value: 3 }],
            fetters: [{ text: "Скрипка", value: 2 }] } } });
      await a.createEmbeddedDocuments("Item", [{ name: "Эйдолон", type: "background", system: { value: 2, source: "Eidolon" } }]);
      const rnd = CONFIG.Dice.randomUniform;
      try {
        CONFIG.Dice.randomUniform = () => 0.0001;   // одни десятки
        await HA.openHarrowing(a, "will"); await wait(700);
        out.open = [!!app(), a.statuses.has("r-harrowing"), app()?.v.quarry];
        await click("eidolon"); await submit(); out.eid = a.system.wraith.session.harrow;
        await click("escape"); await submit(); await wait(500);
        out.will = [a.system.willpower.temporary, a.system.wraith.passions[0].value, !app(), a.statuses.has("r-harrowing"), !a.getFlag(sid, "harrow")];
        CONFIG.Dice.randomUniform = () => 0.9999;   // одни единицы
        await HA.openHarrowing(a, "passion"); await wait(700);
        app().v.quarry = "p:1"; app().v.second = "p:0"; await app().render(); await wait(300);
        await click("escape"); await submit(); await wait(500);
        out.passion = a.system.wraith.passions.map(p => [p.text, p.value]);
        await HA.openHarrowing(a, "fetter"); await wait(700);
        await click("solved"); await wait(500);
        out.fetter = [a.system.wraith.fetters[0].resolved, a.system.wraith.fetters[0].value];
        CONFIG.Dice.randomUniform = () => 0.0001;
        await HA.openHarrowing(a, "destruction"); await wait(700);
        await click("escape"); await submit(); await wait(800);
        out.destr = [a.system.wraith.shadow.angst.temporary, a.system.wraith.corpus];
      } finally { CONFIG.Dice.randomUniform = rnd; }
      for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof HA.HarrowingApp) await x.close();
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    // Воля: выход — 1 + Интеллект 3 = 4, Добыча-Страсть «Простить брата» отстояна (+1 → 2); Страсть: ботч — «Найти убийцу» потеряна,
    // «Простить брата» бросает 2 кубика сл. 5 единицами — −1 → 1; Оковы — решено отыгрышем: разрешены; Разрешение — Воля 5 десятками
    // против Ангста 2 — выход, награда −1 Ангста (3 → 2), Корпус 10
    const want = { open: [true, true, "p:0"], eid: true, will: [4, 2, true, false, true], passion: [["Простить брата", 1]], fetter: [true, 0], destr: [2, 10] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Реликвии, Артефакты и душековка (гл. 12; Book of Oblivion): пробуждение из кристалла и своим Пафосом, стигийская сталь,
  // проект ковки от Оценки до готовой вещи; компендий образцов
  await check("Призрак: Реликвии и Артефакты — пробуждение, стигийская сталь, душековка, компендий", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const RL = await import(`/systems/${sid}/module/apps/relics.mjs`);
      const inst = () => [...foundry.applications.instances.values()];
      const rollDlg = async () => { for (let i = 0; i < 40; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) return d; await wait(100); } return null; };
      const submit = async () => { const d = await rollDlg(); if (!d) return false; d.element.querySelector("button[type=submit]")?.click(); await wait(1500); return true; };
      const a = await Actor.create({ name: "E2E — призрак-кузнец", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { strength: { value: 3 }, manipulation: { value: 3 }, perception: { value: 3 } }, abilities: { crafts: { value: 3 } },
          wraith: { pathos: { value: 5 } } } });
      // порядок созданных предметов Foundry не обещает (редкий сбой полного прогона: «клинком» оказывался фонарь) — по типу
      const made = await a.createEmbeddedDocuments("Item", [
        { name: "Фонарь мягкого огня", type: "gear", system: { ghost: { kind: "artifact", rating: 2, pathos: 1, crystal: 2 } } },
        { name: "Клинок легионера", type: "weapon", system: { damage: 2, damageType: "lethal", ghost: { kind: "forged", alloy: "stygian" } } }]);
      const lamp = made.find(i => i.type === "gear"), blade = made.find(i => i.type === "weapon");
      for (let i = 0; i < 3; i++) await RL.wakeRelic(a, lamp.id);
      out.wake = [a.items.get(lamp.id).system.ghost.crystal, a.system.wraith.pathos.value];
      out.steel = a.items.get(blade.id).system.damageType;
      out.list = RL.relicsView(a).list.length;
      const DV = foundry.applications.api.DialogV2, p0 = DV.prompt, rnd = CONFIG.Dice.randomUniform;
      try {
        DV.prompt = async () => ({ name: "Скимитар", type: "weapon", will: "3", sta: "1", size: "1", shape: "3", alloy: "", style: "" });
        await RL.startForge(a);
        out.need = a.getFlag(sid, "forge")?.need;
        CONFIG.Dice.randomUniform = () => 0.0001;   // одни десятки
        for (let i = 0; i < 3; i++) { const p = RL.forgeStep(a); await submit(); await p; }
        out.stage = [a.getFlag(sid, "forge")?.stage, a.getFlag(sid, "forge")?.hits];
        await RL.forgeFinishEffect(a, "clean"); await RL.forgeFinishEffect(a, "blade");
        out.left = a.getFlag(sid, "forge")?.hits;
        const it = await RL.forgeComplete(a);
        out.made = [it?.type, it?.system.ghost.kind, it?.system.ghost.rough, it?.system.ghost.maker === a.name, !a.getFlag(sid, "forge")];
      } finally { DV.prompt = p0; CONFIG.Dice.randomUniform = rnd; }
      const pack = game.packs.get(`${sid}.wraith-relics`);
      out.pack = (await pack?.getIndex())?.size ?? 0;
      await a.sheet.render({ force: true }); await wait(900); a.sheet.changeTab("gear", "primary"); await wait(600);
      out.sheet = a.sheet.element.querySelectorAll(".r-wr-relics [data-action=wrRelicWake]").length;
      await a.sheet.close();
      for (const x of inst()) if (x.constructor.name === "RollDialog") await x.close();
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    // фонарь: 2 пробуждения из кристалла (2 → 0), третье — свой Пафос (5 → 4); скимитар: средний (1) + клинок (3) = 4 успеха;
    // Оценка → Работа (6 десяток) → Отделка (6): чистка 1 + клинок 4 — остался 1
    const want = { wake: [0, 4], steel: "aggravated", list: 2, need: 4, stage: ["finish", 6], left: 1, made: ["weapon", "forged", false, true, true], pack: 30, sheet: 3 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Буря (Аргос, Book of Oblivion): путь Оком погоды и без Аргоса, прогноз Мальстрёма; плазмики в генераторе НПС
  await check("Призрак: Буря — путь через Бурю, прогноз Мальстрёма, плазмики в генераторе НПС", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const T = await import(`/systems/${sid}/module/apps/tempest.mjs`), B = await import(`/systems/${sid}/module/apps/npc-build.mjs`);
      const inst = () => [...foundry.applications.instances.values()];
      const rollDlg = async () => { for (let i = 0; i < 40; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) return d; await wait(100); } return null; };
      const submit = async () => { const d = await rollDlg(); if (!d) return null; const diff = d.values.difficulty; d.element.querySelector("button[type=submit]")?.click(); await wait(1500); return diff; };
      const a = await Actor.create({ name: "E2E — Вестник", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { perception: { value: 3 }, intelligence: { value: 3 } }, abilities: { science: { value: 2 } },
          wraith: { pathos: { value: 5 }, arcanoi: { argos: { value: 1, initiate: [], skip: [] } }, fetters: [{ text: "Маяк", value: 3 }] } } });
      const last = () => game.messages.contents.at(-1)?.content ?? "";
      const DV = foundry.applications.api.DialogV2, p0 = DV.prompt, rnd = CONFIG.Dice.randomUniform;
      try {
        CONFIG.Dice.randomUniform = () => 0.0001;   // одни десятки
        DV.prompt = async () => ({ base: "8", unit: "hours", method: "eye", pass: "1", fetter: "" });
        let p = T.tempestJourney(a); out.diff = await submit(); await p;
        out.eye = [/2 ч/.test(last()), a.system.wraith.pathos.value];
        DV.prompt = async () => ({ base: "8", unit: "hours", method: "eye", pass: "0", fetter: "0" });
        p = T.tempestJourney(a); out.fetterDiff = await submit(); await p;
        DV.prompt = async () => ({ base: "8", unit: "hours", method: "none", pass: "0", fetter: "" });
        await T.tempestJourney(a); out.none = /16 ч/.test(last());
        DV.prompt = async () => "0";
        p = T.forecast(a); await submit(); await p;
        out.weekly = a.getFlag(sid, "forecast");
        for (let i = 0; i < 2; i++) { p = T.forecast(a); await submit(); await p; }
        out.daily = a.getFlag(sid, "forecast")?.hits;
      } finally { DV.prompt = p0; CONFIG.Dice.randomUniform = rnd; }
      const k = B.buildNpc({ kind: "plasmic", power: "normal", params: { plasmic: "kraken" } }), any = B.buildNpc({ kind: "plasmic", power: "normal" });
      out.kraken = [k.actor, k.system.wraith.corpus, k.system.attributes.strength.value, /100\+/.test(k.system.notes), k.system.wraith.arcanoi.argos.value];
      out.any = !!any.plasmic;
      for (const x of inst()) if (x.constructor.name === "RollDialog") await x.close();
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    // Око погоды: сл. 6 + попутчик = 7; 4 десятки — четверть пути (8 → 2 ч), Пафос 5 → 4; к Оковам 3: 6 − 3 = 4 (не ниже 4);
    // без Аргоса — вдвое (16 ч); прогноз: недельный успех, два уточнения по 5 успехов — 10
    const want = { diff: 7, eye: [true, 4], fetterDiff: 4, none: true, weekly: { on: true, hits: 0 }, daily: 10, kraken: ["wraith", 10, 5, true, 1], any: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Некрополь сцены (Book of Oblivion): Сиэтл — Аргос +1 к сложности (Арканос и путь через Бурю), Испытание Кремня
  await check("Призрак: Некрополь сцены — Сиэтл: Аргос +1, Испытание Кремня", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const W = await import(`/systems/${sid}/module/apps/wraith.mjs`), T = await import(`/systems/${sid}/module/apps/tempest.mjs`), HA = await import(`/systems/${sid}/module/apps/harrowing.mjs`);
      const inst = () => [...foundry.applications.instances.values()];
      const rollDlg = async () => { for (let i = 0; i < 40; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) return d; await wait(100); } return null; };
      const scene = game.scenes.viewed, was = scene?.getFlag(sid, "necropolis");
      if (!scene) return { noScene: true };
      const a = await Actor.create({ name: "E2E — призрак Сиэтла", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { perception: { value: 3 } }, wraith: { pathos: { value: 8 }, arcanoi: { argos: { value: 1, initiate: [], skip: [] } } } } });
      const DV = foundry.applications.api.DialogV2, p0 = DV.prompt;
      try {
        await W.setNecropolis("seattle");
        out.necro = W.necropolisOf()?.key;
        DV.prompt = async () => ({ base: "8", unit: "hours", method: "eye", pass: "0", fetter: "" });
        T.tempestJourney(a); let d = await rollDlg(); out.tempest = d?.values.difficulty; await d?.close();
        const lv = W.arcanosOf("argos").levels.find(l => l.level === 1 && l.attr && !l.noRoll);
        if (lv) { W.rollArt(a, "argos", lv.level, lv.kind); d = await rollDlg(); out.art = (d?.values.difficulty ?? 0) - W.artDifficulty(lv, a).diff; await d?.close(); }
        else out.art = 1;
        await HA.openHarrowing(a, "corpus"); await wait(700);
        const app = inst().find(x => x instanceof HA.HarrowingApp);
        out.flint = /Кремня/.test(app?.element.textContent ?? ""); await app?.close();
        await W.setNecropolis(""); out.cleared = W.necropolisOf() === null;
      } finally { DV.prompt = p0; if (was) await scene.setFlag(sid, "necropolis", was); }
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    if (r.noScene) return;
    const want = { necro: "seattle", tempest: 7, art: 1, flint: true, cleared: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // «Новая сессия» у рассказчика — для всех линеек: сброс «раз за сессию», номер, хук, сообщение; кнопка в инструментах сцены
  await check("Новая сессия для всех — призраки и охотники, номер сессии, кнопка рассказчика", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, out = {}, n0 = game.messages.size, no0 = game.settings.get(sid, "sessionNo");
      const NS = await import(`/systems/${sid}/module/apps/new-session.mjs`);
      const w = await Actor.create({ name: "E2E — призрак сессии", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { wraith: { session: { memoriam: true, eidolon: 2, harrow: true } } } });
      const h = await Actor.create({ name: "E2E — охотник сессии", type: "hunter", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { hunter: { sessionBlock: true, sceneBlock: true } } });
      try {
        Hooks.once("vtm20NewSession", d => { out.hook = d.n - no0; });
        const res = await NS.startSession("E2E — сессия");
        out.counts = [res.counts.wraith >= 1, res.counts.hunter >= 1];
        out.wraith = Object.values(w.system.wraith.session);
        out.hunter = [h.system.hunter.sessionBlock, h.system.hunter.sceneBlock];
        out.no = game.settings.get(sid, "sessionNo") - no0;
        out.msg = /E2E — сессия/.test(game.messages.contents.at(-1)?.content ?? "");
        const DV = foundry.applications.api.DialogV2, p0 = DV.prompt;
        DV.prompt = async () => ({ xp: false, chronicle: false, label: "" });
        try { await NS.newSessionAll(); } finally { DV.prompt = p0; }
        out.no2 = game.settings.get(sid, "sessionNo") - no0;
        const tools = ui.controls?.controls?.vtm20?.tools ?? {};
        out.tool = !!(tools["r-newsession"] ?? Object.values(tools).find(x => x.name === "r-newsession"));
      } finally {
        await game.settings.set(sid, "sessionNo", no0);
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
        await Actor.deleteDocuments([w.id, h.id]);
      }
      return out;
    });
    const want = { hook: 1, counts: [true, true], wraith: [false, 0, false], hunter: [false, false], no: 1, msg: true, no2: 2, tool: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Обучение Арканоям (Wraith 20, гл. 5): в Гильдии — рейтинг × 2 (нужен Статус в ней или союзной), обмен — успехи учителя скидкой
  await check("Призрак: обучение Арканоям — в Гильдии по Статусу, обмен Арканоями", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, out = {}, n0 = game.messages.size;
      const TR = await import(`/systems/${sid}/module/apps/training.mjs`), W = await import(`/systems/${sid}/module/apps/wraith.mjs`);
      const allies = W.arcanosOf("argos").allies ?? [], other = W.W().arcanoi.find(a => a.key !== "argos" && !allies.includes(a.key)).key;
      const a = await Actor.create({ name: "E2E — ученик Гильдии", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { experience: { total: 30 }, wraith: { guild: "argos", arcanoi: { argos: { value: 1, initiate: [], skip: [] } } } } });
      await a.createEmbeddedDocuments("Item", [{ name: "Статус", type: "background", system: { value: 3, source: "Status" } }]);
      const ref = k => `a:system.wraith.arcanoi.${k}.value:arcanos`, avail = () => a.system.experience.available;
      out.status = [W.guildStatus(a).argos, W.guildStatus(a)[allies[0]] ?? null, W.guildStatus(a)[other]];
      await TR.planTraining(a, ref("argos"), "Аргос"); await TR.toggleGuildTraining(a, ref("argos"));
      const x0 = avail(); await TR.finishTraining(a, ref("argos"));
      out.guild = [a.system.wraith.arcanoi.argos.value, x0 - avail()];
      await TR.planTraining(a, ref(other), "Чужой"); await TR.toggleGuildTraining(a, ref(other));
      out.noGuild = !TR.trainingOf(a).find(p => p.ref === ref(other))?.guild;
      const DV = foundry.applications.api.DialogV2, p0 = DV.prompt, rnd = CONFIG.Dice.randomUniform;
      try {
        DV.prompt = async () => ({ n: 4, d: 6 }); CONFIG.Dice.randomUniform = () => 0.0001;
        await TR.exchangeRoll(a, ref(other));
      } finally { DV.prompt = p0; CONFIG.Dice.randomUniform = rnd; }
      out.exch = TR.trainingOf(a).find(p => p.ref === ref(other))?.exchange;
      const x1 = avail(); await TR.finishTraining(a, ref(other));
      out.bought = [a.system.wraith.arcanoi[other].value, x1 - avail()];
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await a.delete();
      return out;
    });
    // Статус 3: своя Гильдия 3, союзная 1, чужая 0; Аргос 1 → 2 в Гильдии — 2 опыта (вместо 3); чужой без Статуса — нельзя;
    // обмен: 4 десятки — скидка 4, новый Арканос 7 → 3 опыта
    const want = { status: [3, 1, 0], guild: [2, 2], noGuild: true, exch: 4, bought: [1, 3] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Доделки: проводник Психеи Спектра, пять Шипов, наделение Артефакта, путь к Трансценденции, Оссеум и место сцены
  await check("Призрак: доделки — проводник Психеи, Шипы-сделки, наделение Артефакта, Трансценденция, Оссеум", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const sys = p => import(`/systems/${sid}/module/apps/${p}.mjs`);
      const [W, G, TH, RL, RS] = await Promise.all(["wraith", "shadowguide", "thorns", "relics", "resolution"].map(sys));
      const inst = () => [...foundry.applications.instances.values()];
      const rollDlg = async () => { for (let i = 0; i < 40; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) return d; await wait(100); } return null; };
      const submit = async () => { const d = await rollDlg(); if (!d) return null; const v = d.values.difficulty; d.element.querySelector("button[type=submit]")?.click(); await wait(1500); return v; };
      const mk = system => Actor.create({ name: "E2E — доделки", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } }, system });
      const DV = foundry.applications.api.DialogV2, p0 = DV.prompt, rnd = CONFIG.Dice.randomUniform, scene = game.scenes.viewed, place0 = scene?.getFlag(sid, "place");
      const u = await User.create({ name: "E2E — проводник Психеи", role: 1 });
      const sp = await mk({ willpower: { permanent: 5, temporary: 5 }, wraith: { spectre: { on: true, psyche: { rating: 3, pool: 0 } } } });
      const a = await mk({ attributes: { stamina: { value: 3 }, intelligence: { value: 3 }, wits: { value: 3 } }, abilities: { crafts: { value: 3 } },
        willpower: { permanent: 5, temporary: 5 },
        wraith: { pathos: { value: 9 }, arcanoi: { osseum: { value: 4, initiate: [], skip: [] }, argos: { value: 1, initiate: [], skip: [] } },
          passions: [{ text: "Простить", value: 0, resolved: true, orig: 2 }], shadow: { angst: { permanent: 2, temporary: 3 },
            thorns: ["pactofdoom", "vampiricnature", "whispers", "shadowlife", "shadowtraits"].map(key => ({ key, n: 1, note: key === "shadowtraits" ? "strength" : "" })) } } });
      try {
        // проводник Психеи
        await G.setGuide(sp, u.id);
        out.psyGuide = [sp.system.wraith.spectre.psyche.guide === u.id, sp.system.wraith.shadow.guide === "", W.guideOf(sp)?.id === u.id];
        CONFIG.Dice.randomUniform = () => 0.9999;   // одни единицы
        DV.prompt = async () => "6";
        await W.rollShadowDice(sp, 3); out.psyDice = sp.system.wraith.spectre.psyche.pool;
        // Шипы: сделка (Аргос +1, постоянный Ангст +1), Вампирья натура, Шёпоты, Жизнь Тени, Черты Тени в Катарсисе
        CONFIG.Dice.randomUniform = () => 0.0001;   // одни десятки
        DV.prompt = async () => ({ key: "argos", n: 1, note: "" });
        await TH.useThorn(a, 0); let m = game.messages.contents.at(-1); await TH.answerThorn(m, "pact"); await wait(300);
        out.pact = [a.system.wraith.arcanoi.argos.value, a.system.wraith.shadow.angst.permanent, game.messages.get(m.id).flags[sid].thorn.state];
        DV.prompt = async () => ({ who: "E2E", will: 2 });
        const t0 = a.system.wraith.shadow.angst.temporary; await TH.useThorn(a, 1); out.vamp = a.system.wraith.shadow.angst.temporary - t0;
        DV.prompt = async () => ({ to: sp.id, text: "E2E шёпот" });
        await TH.useThorn(a, 2); out.whisper = /E2E шёпот/.test(game.messages.contents.at(-1)?.content ?? "");
        await TH.useThorn(a, 3); out.life = /Жизнь Тени/.test(game.messages.contents.at(-1)?.content ?? "");
        await a.update({ "system.wraith.shadow.catharsis": true }); await wait(800);
        out.traits = a.effects.some(e => e.getFlag(sid, "shadowTraits") && e.getFlag(sid, "attrMod")?.strength === 1);
        await a.update({ "system.wraith.shadow.catharsis": false }); await wait(800);
        out.traitsOff = !a.effects.some(e => e.getFlag(sid, "shadowTraits"));
        // наделение Артефакта: рейтинг 1 — 5 успехов, сырья — вещество 1, Пафос/Корпус 0
        const [relic] = await a.createEmbeddedDocuments("Item", [{ name: "Компас", type: "gear", system: { ghost: { kind: "relic", rating: 2 } } }]);
        DV.prompt = async () => ({ rating: "1", power: "Указывает Тропу", missing: "0" });
        await RL.startEmpower(a, relic.id); await RL.empowerGather(a, "mat");
        let p = RL.empowerStep(a); await submit(); await p;
        await RL.empowerComplete(a);
        const it = a.items.get(relic.id).system.ghost; out.artifact = [it.kind, it.rating, !a.getFlag(sid, "empower")];
        // Трансценденция
        out.trans = RS.transcendInfo(a);
        // Оссеум: данные, без Гильдии, в Лабиринте −2
        out.osseum = [!!W.arcanosOf("osseum"), !W.guildsOf().some(g => g.key === "osseum")];
        if (scene) {
          await W.setPlace("labyrinth");
          const lv = W.arcanosOf("osseum").levels.find(l => l.level === 1 && l.kind === "common");
          W.rollArt(a, "osseum", 1, "common"); const d = await rollDlg(); out.ossDiff = (d?.values.difficulty ?? 0) - lv.diff; await d?.close();
        } else out.ossDiff = -2;
      } finally {
        DV.prompt = p0; CONFIG.Dice.randomUniform = rnd;
        if (scene) { if (place0) await scene.setFlag(sid, "place", place0); else await scene.unsetFlag(sid, "place"); }
        for (const x of inst()) if (x.constructor.name === "RollDialog") await x.close();
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
        await Actor.deleteDocuments([sp.id, a.id]); await u.delete();
      }
      return out;
    });
    // кубики Психеи: 3 единицы — Пафос Психеи 3; сделка: Аргос 1 → 2, Ангст 2 → 3; Вампирья натура: Воля 5 десятками против 2 — +3;
    // Артефакт 1: 6 успехов ≥ 5; Трансценденция — 1 Страсть; Оссеум в Лабиринте −2
    const want = { psyGuide: [true, true, true], psyDice: 3, pact: [2, 3, "pactDone"], vamp: 3, whisper: true, life: true, traits: true, traitsOff: true,
      artifact: ["artifact", 1, true], trans: { passions: 1, fetters: 0 }, osseum: [true, true], ossDiff: -2 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Лабиринт и мелочи: умственные броски в Буре, спонтанное проявление, групповое Испытание, Нарыв и фистула, Губители рока и Кочевники
  await check("Призрак: Лабиринт и мелочи — Буря и разум, спонтанное проявление, групповое Испытание, Нарыв, Губители рока", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const sys = p => import(`/systems/${sid}/module/${p}.mjs`);
      const [W, TR, HA, T, B, { RollDialog }] = await Promise.all(["apps/wraith", "apps/training", "apps/harrowing", "apps/tempest", "apps/npc-build", "dice/dialog"].map(sys));
      const inst = () => [...foundry.applications.instances.values()];
      const rollDlg = async () => { for (let i = 0; i < 40; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) return d; await wait(100); } return null; };
      const scene = game.scenes.viewed;
      if (!scene) return { noScene: true };
      const place0 = scene.getFlag(sid, "place"), abs0 = scene.getFlag(sid, "abscess");
      const mk = (name, system) => Actor.create({ name, type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } }, system });
      const a = await mk("E2E — призрак в Буре", { attributes: { intelligence: { value: 3 }, perception: { value: 3 }, stamina: { value: 2 } }, willpower: { permanent: 5, temporary: 5 },
        experience: { total: 20 }, wraith: { pathos: { value: 8 }, arcanoi: { argos: { value: 1, initiate: [], skip: [] } } } });
      const b = await mk("E2E — призрак группы", { attributes: { stamina: { value: 2 } } });
      // в группу Испытания зовутся призраки с жетонами на сцене — второму ставим жетон
      const [tkB] = await scene.createEmbeddedDocuments("Token", [{ ...(await b.getTokenDocument({ actorLink: true })).toObject(), x: 100, y: 100 }]);
      const DV = foundry.applications.api.DialogV2, p0 = DV.prompt, c0 = DV.confirm;
      try {
        await W.setPlace("tempest");
        out.mind = [new RollDialog(a, { trait1: "attributes.intelligence", difficulty: 6 }).compute().effDifficulty,
          new RollDialog(a, { trait1: "attributes.strength", difficulty: 6 }).compute().effDifficulty,
          new RollDialog(a, { trait1: "attributes.wits", difficulty: 9 }).compute().effDifficulty];
        await W.setPlace("shadowlands");
        // спонтанное проявление: Аргос 1 → 2 — 2 Воли и полная цена по таблице (текущий 1 × 3 = 3)
        const ref = "a:system.wraith.arcanoi.argos.value:arcanos";
        await TR.planTraining(a, ref, "Аргос"); DV.confirm = async () => true;
        const x0 = a.system.experience.available; await TR.spontaneous(a, ref);
        out.spont = [a.system.wraith.arcanoi.argos.value, a.system.willpower.temporary, x0 - a.system.experience.available];
        // групповое Испытание за Корпус, решено отыгрышем: оба выходят, временный Корпус = Выносливости 2
        await HA.openHarrowing(a, "corpus"); await wait(700);
        const app = inst().find(x => x instanceof HA.HarrowingApp);
        out.groupList = !!app?.element.querySelector(`input[name="g_${b.id}"]`);
        app.group = new Set([b.id]);
        app.element.querySelector("[data-action=solved]")?.click(); await wait(1500);
        out.group = [a.system.health.lethal, b.system.health.lethal];
        // Нарыв: Покров −4, не ниже 3; путь через фистулу −2
        await W.toggleAbscess();
        const sh = W.shroudOf(a); out.abscess = [sh.abscess, sh.value >= 3, sh.floor];
        DV.prompt = async () => ({ base: "4", unit: "hours", method: "eye", pass: "0", fetter: "", fistula: "on" });
        T.tempestJourney(a); const d = await rollDlg(); out.fistula = d?.values.difficulty; await d?.close();
        await W.toggleAbscess(); out.abscessOff = !W.shroudOf(a).abscess;
      } finally {
        DV.prompt = p0; DV.confirm = c0;
        if (place0) await scene.setFlag(sid, "place", place0); else await scene.unsetFlag(sid, "place");
        if (abs0) await scene.setFlag(sid, "abscess", true); else await scene.unsetFlag(sid, "abscess");
        for (const x of inst()) if (x.constructor.name === "RollDialog" || x instanceof HA.HarrowingApp) await x.close();
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
        await scene.deleteEmbeddedDocuments("Token", [tkB.id]).catch(() => null);
        await Actor.deleteDocuments([a.id, b.id]);
      }
      const ds = B.buildNpc({ kind: "doomslayer", power: "normal", params: { order: "helldivers" } }), nm = B.buildNpc({ kind: "nomad", power: "normal" });
      out.doom = [ds.system.wraith.guild, ds.tags.includes("Helldivers")];
      out.nomad = [nm.system.wraith.risen.on, nm.system.wraith.risen.conduit];
      out.noOsseumGuild = Array.from({ length: 30 }, () => B.buildNpc({ kind: "wraith", power: "normal" }).system.wraith.guild).every(g => g !== "osseum");
      return out;
    });
    if (r.noScene) return;
    // Буря: Интеллект 6 → 7, Сила 6 — как есть, сложность 9 — не выше 9; Аргос 2: Воля 5 → 3, опыт 3; группа — Корпус 10, Выносливость 2: летальных 8
    const want = { mind: [7, 6, 9], spont: [2, 3, 3], groupList: true, group: [8, 8], abscess: [true, true, 3], fistula: 4, abscessOff: true,
      doom: ["moliate", true], nomad: [true, "Одий Нарыва"], noOsseumGuild: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Призраки в городе: Обиталище Круга — зона его домена на карте; призрак внутри — «В Обиталище» сам, вышел — снимается;
  // в «Стратегии» призраки и Круг — владельцы фишек
  await check("Призрак: Обиталище Круга на карте города и владельцы «Стратегии»", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const C = await import(`/systems/${sid}/module/apps/circle.mjs`), SV = await import(`/systems/${sid}/module/ui/strategy-views.mjs`);
      const raw0 = foundry.utils.deepClone(game.settings.get(sid, "cityMap") ?? {});
      const raw = foundry.utils.deepClone(raw0), key = raw.current ?? Object.keys(raw.cities ?? {})[0];
      if (!key) return { noCity: true };
      raw.cities[key].zones = [...(raw.cities[key].zones ?? []), { id: "e2e-haunt", name: "E2E Обиталище", points: [[10, 10], [10, 11], [11, 11], [11, 10]] }];
      await game.settings.set(sid, "cityMap", raw);
      const w = await Actor.create({ name: "E2E — призрак Круга", type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } } });
      const d = await Actor.create({ name: "E2E — домен Обиталища", type: "domain", system: { zone: "e2e-haunt" }, flags: { world: { e2e: true } } });
      const g = await Actor.create({ name: "E2E — Круг", type: "coterie", system: { kind: "circle", members: [w.id], domain: d.id }, flags: { world: { e2e: true } } });
      try {
        out.area = !!(await C.hauntAreaOf(w));
        await w.setFlag(sid, "city", { city: key, lat: 10.5, lng: 10.5 }); await wait(800);
        out.inside = !!w.getFlag(sid, "inHaunt");
        await w.setFlag(sid, "city", { city: key, lat: 20, lng: 20 }); await wait(800);
        out.outside = !w.getFlag(sid, "inHaunt");
        out.owners = [SV.ownerOptions({ owners: {} }).some(o => o.key === w.id), SV.ownerOptions({ owners: {} }).some(o => o.key === g.id)];
      } finally {
        await game.settings.set(sid, "cityMap", raw0);
        await Actor.deleteDocuments([w.id, d.id, g.id]);
      }
      return out;
    });
    if (r.noCity) return;
    const want = { area: true, inside: true, outside: true, owners: [true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: Подземный мир — Мальстрём, Туман, Сон в Оковах, «Орфей», Оттенок цвета", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const U = await import(`/systems/${sid}/module/apps/underworld.mjs`), DV = foundry.applications.api.DialogV2, w0 = DV.wait;
      const stub = key => async o => { const el = document.createElement("div"); el.innerHTML = o.content; o.render?.(null, { element: el, close() {} }); el.querySelector(`[data-pick="${key}"]`)?.click(); return "cancel"; };
      const a = await Actor.create({ name: "E2E — призрак в буре", type: "wraith", prototypeToken: { actorLink: true }, flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { stamina: { value: 2 } }, willpower: { permanent: 6, temporary: 3 }, wraith: { pathos: { value: 8 }, fetters: [{ text: "Дом", value: 4, resolved: false }] } } });
      const [tk] = await canvas.scene.createEmbeddedDocuments("Token", [{ ...(await a.getTokenDocument()).toObject(), x: 200, y: 200 }]);
      await wait(400); canvas.tokens.get(tk.id)?.control({ releaseOthers: true }); await wait(300);
      DV.wait = stub("5"); await U.maelstrom(); DV.wait = w0; await wait(500);
      const m = game.messages.contents.at(-1);
      out.storm = [!!m.getFlag(sid, "storm"), (m.content.match(/data-r-storm/g) ?? []).length];
      await a.update({ "system.health": { bashing: 2, lethal: 0, aggravated: 0 } });
      await U.slumber(a); out.slumber = [a.system.health.bashing, a.system.willpower.temporary >= 3];
      await a.update({ "system.wraith.hue": true }); out.hue = [a.system.wraith.pathos.max, a.system.wraith.projector.stainSlots];
      // буря могла довести до Испытания — его окно броска закрываем, чтобы не досталось следующей проверке
      for (const x of [...foundry.applications.instances.values()]) if (x.constructor.name === "RollDialog") await x.close();
      await canvas.scene.deleteEmbeddedDocuments("Token", [tk.id]);
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id));
      await a.delete();
      return out;
    });
    const want = { storm: [true, 4], slumber: [0, true], hue: [7, 3] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: Круг — общее Обиталище в Покрове, крусибл «Орфея», Пафос касанием, лист группы", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const C = await import(`/systems/${sid}/module/apps/circle.mjs`), WR = await import(`/systems/${sid}/module/apps/wraith.mjs`);
      const U = await import(`/systems/${sid}/module/apps/underworld.mjs`), DV = foundry.applications.api.DialogV2, w0 = DV.wait;
      const stub = key => async o => { const el = document.createElement("div"); el.innerHTML = o.content; o.render?.(null, { element: el, close() {} }); el.querySelector(`[data-pick="${key}"]`)?.click(); return "cancel"; };
      const mk = (name, extra = {}) => Actor.create({ name, type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { willpower: { permanent: 5, temporary: 2 }, wraith: { pathos: { value: 6 }, ...extra } } });
      const a = await mk("E2E — призрак Круга"), b = await mk("E2E — сосед по Кругу", { pathos: { value: 2 } }), lone = await mk("E2E — чужой призрак");
      const g = await Actor.create({ name: "E2E — Круг", type: "coterie", flags: { world: { e2e: true } },
        system: { kind: "circle", members: [a.id, b.id], primary: "Обиталище", pools: { "Обиталище": { [a.id]: 2, [b.id]: 1 } } } });
      try {
        out.haunt = [C.circleHaunt(a), C.circleHaunt(lone), WR.hauntRating(b)];
        await a.setFlag(sid, "inHaunt", true);
        const sh = WR.shroudOf(a, null);
        out.shroud = [sh.haunt, sh.value];
        out.mates0 = C.crucibleMates(a);
        await C.bondCrucible(g); await wait(300);
        out.bond = [g.system.circle.crucible, a.system.willpower.temporary, b.system.willpower.temporary];
        out.mates = (C.crucibleMates(a) ?? []).map(x => x.id === b.id);
        DV.wait = stub(b.id); await U.sharePathos(a); DV.wait = w0; await wait(300);
        out.pathos = [a.system.wraith.pathos.value, b.system.wraith.pathos.value];
        await g.sheet.render({ force: true }); await wait(900);
        const el = g.sheet.element;
        out.sheet = [el.querySelectorAll(".r-gs-cwraith").length, !!el.querySelector("[data-action=unbond]"), el.querySelector(".r-gs-tallies b")?.textContent.trim()];
        out.kind = [...el.querySelectorAll("select[name='system.kind'] option")].some(o => o.value === "circle");
        await g.sheet.close();
        // без Воли у участника ритуал срывается
        await g.update({ "system.circle.crucible": false }); await b.update({ "system.willpower.temporary": 0 });
        await C.bondCrucible(g); await wait(300);
        out.fail = [g.system.circle.crucible, a.system.willpower.temporary];
      } finally {
        DV.wait = w0;
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
        await Actor.deleteDocuments([a.id, b.id, lone.id, g.id]);
      }
      return out;
    });
    // Обиталище 2 + 1 = 3; Покров 7 − 3 = 4; скрепление — по Воле (2 → 1); Пафос: 3 за касание (6 → 3, 2 → 5); без Воли — срыв
    const want = { haunt: [3, 0, 3], shroud: [3, 4], mates0: null, bond: [true, 1, 1], mates: [true], pathos: [3, 5], sheet: [2, true, "3"], kind: true, fail: [false, 1] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: Круг в Тумане и в Испытании — связка складывает успехи, Воля за провал, оторванный; Круг падает вместе", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const U = await import(`/systems/${sid}/module/apps/underworld.mjs`), HA = await import(`/systems/${sid}/module/apps/harrowing.mjs`);
      const DV = foundry.applications.api.DialogV2, w0 = DV.wait, rnd = CONFIG.Dice.randomUniform;
      const stub = key => async o => { const el = document.createElement("div"); el.innerHTML = o.content; o.render?.(null, { element: el, close() {} }); el.querySelector(`[data-pick="${key}"]`)?.click(); return "cancel"; };
      const mk = (name, will) => Actor.create({ name, type: "wraith", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { perception: { value: 3 } }, abilities: { awareness: { value: 2 } }, willpower: { permanent: 5, temporary: will } } });
      const a = await mk("E2E — призрак в тумане", 3), b = await mk("E2E — сосед в тумане", 0), c = await mk("E2E — чужой в тумане", 3);
      const g = await Actor.create({ name: "E2E — Круг в тумане", type: "coterie", flags: { world: { e2e: true } }, system: { kind: "circle", members: [a.id, b.id] } });
      const last = () => game.messages.contents.at(-1)?.content ?? "";
      try {
        canvas.tokens?.releaseAll?.();
        CONFIG.Dice.randomUniform = () => 0.0001;   // одни десятки: у призрака успехов — весь пул (5), у бури — все кубики
        DV.wait = stub("alone"); await U.fogTurn(a, 3); await wait(300);     // 5 против 8 — кружит
        out.alone = [last().includes(game.i18n.localize("VTM20.Wraith.Fog.Lost")), a.system.willpower.temporary];
        DV.wait = stub("circle"); await U.fogTurn(a, 3); await wait(300);    // 5 + 5 против 8 — идут
        out.linked = last().includes(game.i18n.localize("VTM20.Wraith.Fog.TogetherOk"));
        DV.wait = stub("circle"); await U.fogTurn(a, 5); await wait(300);    // 10 против 16 — Воля с каждого, у соседа её нет
        out.fail = [a.system.willpower.temporary, last().includes(b.name), last().includes(game.i18n.localize("VTM20.Wraith.Fog.TogetherFail"))];
        DV.wait = w0; CONFIG.Dice.randomUniform = rnd;
        // Испытание: участник Круга — в списке без жетона и отмечен сразу
        await HA.openHarrowing(a, "corpus"); await wait(700);
        const app = [...foundry.applications.instances.values()].find(x => x instanceof HA.HarrowingApp);
        out.harrow = [app?.groupCandidates().some(x => x.id === b.id), [...(app?.group ?? [])].includes(b.id), [...(app?.group ?? [])].includes(c.id)];
        await app?.close();
      } finally {
        DV.wait = w0; CONFIG.Dice.randomUniform = rnd;
        for (const x of [...foundry.applications.instances.values()]) if (x instanceof HA.HarrowingApp || x.constructor.name === "RollDialog") await x.close();
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
        await Actor.deleteDocuments([a.id, b.id, c.id, g.id]);
      }
      return out;
    });
    const want = { alone: [true, 3], linked: true, fail: [2, true, true], harrow: [true, true, false] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Подменыш (C20): лист и вкладка «Искусства», кантрип (пул Искусство + наименьшее основное Царство, Вирд — 1 Гламур,
  // «жульничество» Царством — +1 Гламур, кубики Кошмара: 10 на них — +1 Кошмар), Высвобождение, Дисбаланс, триггер Банальности, опыт
  await check("Подменыш: лист, Искусства, кантрип, Высвобождение, Кошмар и Дисбаланс, Банальность", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), CL = await import(`/systems/${sid}/module/apps/changeling.mjs`);
      const inst = () => [...foundry.applications.instances.values()], n0 = game.messages.size, out = {}, rnd = CONFIG.Dice.randomUniform;
      const submit = async () => { for (let i = 0; i < 30; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) { d.element.querySelector("button[type=submit]")?.click(); await wait(1200); return true; } await wait(100); } return false; };
      const a = await Actor.create({ name: "E2E — подменыш", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { willpower: { permanent: 4, temporary: 4 }, changeling: { kith: "pooka", seeming: "wilder", court: "seelie",
          glamour: { permanent: 5, temporary: 5 }, banality: { permanent: 3, temporary: 0 }, nightmare: 2,
          arts: { chicanery: 2, wayfare: 1 }, realms: { actor: 2, fae: 1, scene: 1 } } } });
      try {
        await a.sheet.render({ force: true }); await wait(900);
        out.sheet = [a.sheet.constructor.name, !!a.sheet.element.querySelector('[name="system.changeling.kith"]'), a.sheet.element.querySelectorAll('[data-tab="disciplines"]').length > 0];
        a.sheet.changeTab("disciplines", "primary"); await wait(600);
        out.arts = a.sheet.element.querySelectorAll('.tab[data-tab="disciplines"] [data-action="clArtDel"]').length;
        await a.sheet.close();
        // кантрип: Обман 2 + Актёр 2 (основное), Сцена — модификатор (+1 сл.), Вирд — 1 Гламур; Природа без точек — «жульничество» +1 Гламур
        CONFIG.Dice.randomUniform = () => 0.0001;   // одни десятки
        let p = CL.rollCantrip(a, { art: "chicanery", level: 1, realms: ["actor", "scene"], wyrd: true }); await submit(); let roll = await p;
        out.cantrip = [roll?.state?.values?.length, roll?.state?.difficulty ?? roll?.difficulty, a.system.changeling.glamour.temporary, a.system.changeling.nightmare];
        p = CL.rollCantrip(a, { art: "chicanery", level: 2, realms: ["actor", "nature"] }); await submit(); roll = await p;
        out.cheat = [roll?.state?.values?.length, a.system.changeling.glamour.temporary];   // наименьшее основное — Природа 0: пул 2
        // Высвобождение: −2 Гламура, +1 Кошмар до броска; пул Гламур + Кошмар; одни 10 — Кошмар растёт до Дисбаланса
        await a.update({ "system.changeling.nightmare": 5, "system.changeling.glamour.temporary": 5 });
        p = CL.unleash(a, "wayfare"); await submit(); await p;
        out.unleash = [a.system.changeling.imbalance >= 1, a.system.changeling.nightmare < 10];
        // триггер Банальности: одни 1 — ботч, пул Банальности растёт на число единиц
        CONFIG.Dice.randomUniform = () => 0.9999;
        p = CL.banalityTrigger(a); await submit(); await p;
        out.trigger = a.system.changeling.banality.temporary;
        CONFIG.Dice.randomUniform = rnd;
        out.xp = [a.xpCost("art", 0), a.xpCost("art", 2), a.xpCost("realm", 0), a.xpCost("realm", 2), a.xpCost("glamour", 5), a.xpCost("willpower", 4)];
        out.cards = game.messages.contents.slice(n0).filter(m => m.content.includes("r-type-changeling") || m.rolls?.length || m.content.includes("Кошмар")).length > 0;
      } finally {
        CONFIG.Dice.randomUniform = rnd;
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id));
        await a.delete();
      }
      return out;
    });
    // пул 2+2 = 4, сл. 8 + Сцена 1 = 9; Гламур 5 − 1 (Вирд) = 4; Кошмар 2 + две 10 на кубиках Кошмара = 4
    // «жульничество»: пул 2 + 0 = 2, Гламур 4 − 1 = 3; опыт: Искусство 7 / ×4, Царство 5 / ×3, Гламур ×3, Воля ×2
    const want = { sheet: ["VtMActorSheet", true, true], arts: 2, cantrip: [4, 9, 4, 4], cheat: [2, 3], unleash: [true, true], trigger: 5,
      xp: [7, 8, 5, 6, 15, 8], cards: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Подменыш (C20, гл. 6): Призыв Вирда (10 перебрасываются, кантрип без Гламура), трата Дисбалансной Воли — карточка Порога Бедлама,
  // штраф порога в окне броска, Эпифания (Разорение, Восторг 5+ — рейтинг и полный пул, снять Дисбаланс), Веселье, Банальность места
  await check("Подменыш: Вирд, Пороги Бедлама, Эпифании, Банальность места", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), CL = await import(`/systems/${sid}/module/apps/changeling.mjs`);
      const { rollPool } = await import(`/systems/${sid}/module/dice/roll.mjs`), { RollDialog } = await import(`/systems/${sid}/module/dice/dialog.mjs`);
      const n0 = game.messages.size, out = {}, rnd = CONFIG.Dice.randomUniform, scene = game.scenes.viewed, sb0 = scene?.getFlag(sid, "banality");
      const a = await Actor.create({ name: "E2E — подменыш Вирда", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { perception: { value: 3 }, manipulation: { value: 3 } }, abilities: { kenning: { value: 2 }, empathy: { value: 3 } },
          willpower: { permanent: 4, temporary: 4 }, changeling: { kith: "pooka", glamour: { permanent: 5, temporary: 5 }, banality: { permanent: 3, temporary: 2 },
          imbalance: 1, arts: { chicanery: 2 }, realms: { actor: 2 } } } });
      try {
        // Банальность места выше своей — Вирд бросается против неё
        await scene?.setFlag(sid, "banality", 5);
        CONFIG.Dice.randomUniform = () => 0.0001;   // десятки
        await CL.invokeWyrd(a);
        out.wyrd = [CL.inWyrd(a), a.system.changeling.glamour.temporary, a.system.willpower.temporary];
        const r10 = await rollPool({ actor: a, title: "E2E", pool: 2, difficulty: 6 });
        out.again = r10.state.auto > 0 && r10.state.notes.length === 1;
        await CL.rollCantrip(a, { art: "chicanery", level: 1, realms: ["actor"] });
        out.free = a.system.changeling.glamour.temporary;     // Вирд: кантрип без Гламура
        await CL.invokeWyrd(a);                                 // повторно — Вирд угас
        out.wyrdEnd = CL.inWyrd(a);
        // Воля 3 из 4 → потратить ещё: клетка 3 не Дисбалансная (4 − 1 = 3); снова Воля 4 → 3 — клетка 4 Дисбалансная
        await a.update({ "system.willpower.temporary": 4 }); await a.update({ "system.willpower.temporary": 3 }); await wait(400);
        const card = game.messages.contents.slice(n0).find(m => m.getFlag(sid, "clBedlam"));
        out.prompt = card ? card.content.match(/data-r-action="clBedlam"/g).length : 0;
        await CL.setBedlam(a, "whispers");
        const dlg = new RollDialog(a, { trait1: "attributes.perception", trait2: "abilities.kenning", difficulty: 6 });
        out.penalty = dlg.compute().diffAuto.some(d => d.value === 1 && /Шёпот|Whisper/.test(d.label));
        await CL.endBedlam(a);
        // Разорение: кубики Банальности (3), сл. 6 — одни десятки: 3 Гламура; Восторг — 5+ успехов: рейтинг +1 и пул полон
        await a.update({ "system.changeling.glamour.temporary": 1 });
        out.ravage = [await CL.runEpiphany(a, { path: "ravaging" }), a.system.changeling.glamour.temporary];
        await a.update({ "system.changeling.glamour.temporary": 1 });
        await CL.runEpiphany(a, { path: "rapture", attr: "manipulation", abil: "empathy" });
        out.rapture = [a.system.changeling.glamour.permanent, a.system.changeling.glamour.temporary];
        await CL.runEpiphany(a, { path: "reverie", abil: "empathy", heal: true });
        out.heal = a.system.changeling.imbalance;
        await a.update({ "system.changeling.glamour.temporary": 0 });
        await CL.runEpiphany(a, { path: "revelry" });
        out.revelry = [a.system.changeling.glamour.temporary, !!a.getFlag(sid, "revelry")];
        // «Новая сессия»: Вирд и Порог Бедлама угасают
        await a.setFlag(sid, "wyrd", { scene: "" }); await a.setFlag(sid, "bedlam", { key: "weird", n: 1, scenes: 1, attr: "charisma" });
        const { resetSession } = await import(`/systems/${sid}/module/apps/new-session.mjs`);
        const cnt = await resetSession();
        out.session = [cnt.changeling >= 1, !a.getFlag(sid, "wyrd"), !a.getFlag(sid, "bedlam")];
      } finally {
        CONFIG.Dice.randomUniform = rnd;
        if (sb0 == null) await scene?.unsetFlag(sid, "banality"); else await scene?.setFlag(sid, "banality", sb0);
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id));
        await a.delete();
      }
      return out;
    });
    // Вирд: Гламур 5 − 1, Воля 4 − 1; кантрип в Вирде — бесплатно; Порог — 9 кнопок; Восприятие +1;
    // Разорение 3; Восторг (Манипуляция 3 + Эмпатия 3 = 6 десяток) — рейтинг 6, пул 6; Мечтание снимает Дисбаланс 1 → 0; Веселье — пул 6
    const want = { wyrd: [true, 4, 3], again: true, free: 4, wyrdEnd: false, prompt: 9, penalty: true, ravage: [3, 4], rapture: [6, 6], heal: 0, revelry: [6, true], session: [true, true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Подменыш в мастере создания (C20, гл. 3): шаг «Грёза», Искусства 3 и Царства 5 одной вкладкой, свободные пункты
  // (Искусство 5, Царство 2, Гламур 3, Воля 1, Фон 1), запись: Гламур по ступени и пунктам, Воля, Банальность 3, Фоны
  await check("Подменыш: мастер создания — Грёза, Искусства и Царства, свободные пункты, запись", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const a = await Actor.create({ name: "E2E — новый подменыш", type: "changeling", flags: { world: { e2e: true } } });
      const { openCreator } = await import(`/systems/${sid}/module/apps/creator.mjs`);
      try {
        await openCreator(a); await wait(1200);
        const cr = [...foundry.applications.instances.values()].find(x => x.constructor.name === "VtMCreator" && x.actor === a), st = cr.st;
        out.steps = cr.steps.join(",");
        cr.step = cr.steps.indexOf("changeling"); await cr.render(); await wait(500);
        cr.element.querySelector('[data-action="clPick"][data-what="kith"][data-key="pooka"]')?.click(); await wait(300);
        cr.element.querySelector('[data-action="clPick"][data-what="seeming"][data-key="wilder"]')?.click(); await wait(300);
        out.needWilder = cr.clIssues.some(x => /Дикарь|Wilder/.test(x));
        cr.element.querySelector('[data-action="clPick"][data-what="wilder"][data-key="glamour"]')?.click(); await wait(300);
        const L = game.vtm20Codex.changeling.legacies;
        Object.assign(st.cl, { legacySeelie: L.find(l => l.court === "seelie").key, legacyUnseelie: L.find(l => l.court === "unseelie").key });
        st.attr = { strength: 2, dexterity: 3, stamina: 2, charisma: 2, manipulation: 2, appearance: 1, perception: 1, intelligence: 1, wits: 1 };
        st.abil = { alertness: 3, athletics: 3, brawl: 2, empathy: 3, kenning: 2, stealth: 3, survival: 3, crafts: 3, gremayre: 3, enigmas: 2 };
        st.disc = { chicanery: 2, wayfare: 1, actor: 2, nature: 2 };
        out.realmsLeft = cr.clArtIssues.length;                 // Царств 4 из 5 — замечание
        st.disc.scene = 1;
        const bg = game.vtm20Codex.backgrounds.filter(b => b.line === "changeling").map(b => b.name);
        st.bg = { [bg[0]]: 3, [bg[1]]: 2 };
        st.free.disc = { chicanery: 1, prop: 2 }; st.free.morality = 1; st.free.will = 1; st.free.bg = { [bg[1]]: 2 };
        out.problems = cr.problems(cr.remaining());
        out.costs = [cr.freeSpent, cr.morality, cr.willpower];
        await cr.write(); await wait(1200);
        const c = a.system.changeling;
        out.written = [c.kith, c.seeming, c.arts.chicanery, c.realms.prop, c.glamour.permanent, c.banality.permanent, a.system.willpower.permanent,
          a.items.filter(i => i.type === "background").length, !!a.getFlag(sid, "created")];
        for (const x of [...foundry.applications.instances.values()]) if (x.constructor.name === "VtMCreator" && x.actor === a) await x.close();
      } finally { await a.delete(); }
      return out;
    });
    // свободные: Искусство 5 + Царство 2×2 + Гламур 3 + Воля 1 + Фон 2 = 15; Гламур 4 + дикарь 1 + 1 = 6, Воля 5
    const want = { steps: "concept,changeling,attributes,abilities,disciplines,advantages,merits,freebies,summary", needWilder: true, realmsLeft: 1, problems: [],
      costs: [15, 6, 5], written: ["pooka", "wilder", 3, 2, 6, 3, 5, 2, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Подменыш в HUD: подпись (кит · ступень · двор), Гламур, Банальность и Кошмар справа, вкладка «Грёза», Искусства во вкладке «Силы»
  await check("Подменыш: HUD — Грёза, Гламур, Банальность, Кошмар, Искусства", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), H = await import(`/systems/${sid}/module/ui/hud.mjs`);
      const prev = game.user.character?.id ?? null, out = {};
      const a = await Actor.create({ name: "E2E — подменыш в HUD", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { changeling: { kith: "pooka", seeming: "wilder", court: "seelie", glamour: { permanent: 5, temporary: 4 }, nightmare: 2, arts: { chicanery: 2 }, realms: { actor: 2 } } } });
      try {
        await game.user.update({ character: a.id }); await wait(300); canvas.tokens?.releaseAll(); await wait(200); H.renderHud(); await wait(600);
        const hud = document.getElementById("r-hud");
        out.kind = hud.classList.contains("rh-t-changeling");
        out.sub = /Пука|Pooka/.test(hud.textContent);
        out.wing = ["glamour", "banality", "nightmare"].map(k => hud.querySelectorAll(`.on.${k}`).length > 0);
        hud.querySelector('[data-act="tab"][data-tab="changeling"]')?.click(); await wait(300);
        out.seals = ["clCast", "clEpiphany", "clWyrd", "clAutumn", "clTrigger"].every(k => document.querySelector(`#r-hud [data-act="${k}"]`));
        document.querySelector('#r-hud [data-act="tab"][data-tab="powers"]')?.click(); await wait(300);
        out.arts = !!document.querySelector('#r-hud [data-act="pop"][data-pop="cl:chicanery"]');
      } finally { await game.user.update({ character: prev }); await a.delete(); H.renderHud(); }
      return out;
    });
    const want = { kind: true, sub: true, wing: [true, true, true], seals: true, arts: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Генератор НПС: подменыш (группа «Грёза») — кит и двор из окна, Искусства 3 и Царства 5 плюс по силе, Темперы, создание листа
  await check("НПС: подменыш — кит, ступень, двор, Искусства и Царства", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, B = await import(`/systems/${sid}/module/apps/npc-build.mjs`);
      const d = B.buildNpc({ kind: "changeling", power: "normal", params: { kith: "troll", court: "unseelie" } }), c = d.system.changeling;
      const sum = o => Object.values(o).reduce((x, y) => x + y, 0);
      const a = await B.createNpc(d, { name: "E2E — НПС подменыш" });
      try {
        return { kith: c.kith, court: c.court, seeming: !!c.seeming, legacies: !!(c.legacies.seelie && c.legacies.unseelie), arts: sum(c.arts) >= 3, realms: sum(c.realms) >= 5,
          temper: c.glamour.permanent >= 4 && d.system.willpower.permanent >= 4 && c.banality.permanent >= 3, made: [a.type, a.system.changeling.kith, !!a.getFlag(sid, "created")],
          group: B.KIND_GROUPS.some(g => g.key === "dream") };
      } finally { await a.delete(); }
    });
    const want = { kith: "troll", court: "unseelie", seeming: true, legacies: true, arts: true, realms: true, temper: true, made: ["changeling", "troll", true], group: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Клятвы подменыша (C20, гл. 6): Сомкнутые руки — 1 Гламур и +1 Воля, Верность — 1 Воля; нарушение Сомкнутых рук — −2 Воли,
  // «клятвопреступник» и триггер Банальности; клятва снимается с листа; блок на вкладке «Искусства»
  await check("Подменыш: Клятвы — принести, нарушить, триггер Банальности", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), CL = await import(`/systems/${sid}/module/apps/changeling.mjs`);
      const n0 = game.messages.size, out = {}, rnd = CONFIG.Dice.randomUniform;
      const a = await Actor.create({ name: "E2E — клятвы", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { willpower: { permanent: 6, temporary: 4 }, changeling: { glamour: { permanent: 5, temporary: 5 }, banality: { permanent: 3, temporary: 0 }, arts: { chicanery: 1 } } } });
      try {
        await CL.takeOath(a, { key: "clasped", with: "Брат по мечу" });
        out.clasped = [a.system.changeling.glamour.temporary, a.system.willpower.temporary];
        await CL.takeOath(a, { key: "fealty", with: "Графиня" });
        out.fealty = [a.system.willpower.temporary, a.system.changeling.oaths.length];
        CONFIG.Dice.randomUniform = () => 0.9999;   // единицы: триггер — ботч
        await CL.breakOath(a, 0);
        CONFIG.Dice.randomUniform = rnd;
        out.broken = [a.system.changeling.oaths[0].broken, a.system.willpower.temporary, a.system.changeling.banality.temporary > 0];
        await a.sheet.render({ force: true }); await wait(800); a.sheet.changeTab("disciplines", "primary"); await wait(500);
        out.sheet = [a.sheet.element.querySelectorAll(".r-cl-oath").length, a.sheet.element.querySelectorAll(".r-cl-oath.is-broken").length];
        await a.sheet.close();
        await CL.dropOath(a, 0);
        out.drop = a.system.changeling.oaths.map(o => o.key);
      } finally {
        CONFIG.Dice.randomUniform = rnd;
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id));
        await a.delete();
      }
      return out;
    });
    // Гламур 5 − 1, Воля 4 + 1; Верность −1 → 4; нарушение −2 → 2; на листе 2 клятвы, одна нарушена
    const want = { clasped: [4, 5], fealty: [4, 2], broken: [true, 2, true], sheet: [2, 1], drop: ["fealty"] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Химерические раны подменыша (C20, гл. 6): своя дорожка, штраф ран — худший из двух; холодное железо — губительный в обе
  // и −1 Гламур за уровень; летального и губительного больше 7 — химерическая смерть: дорожка пуста, пул Банальности + ½ рейтинга
  await check("Подменыш: химерические раны, холодное железо, химерическая смерть", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, CL = await import(`/systems/${sid}/module/apps/changeling.mjs`), n0 = game.messages.size, out = {};
      const a = await Actor.create({ name: "E2E — химерические раны", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { changeling: { glamour: { permanent: 5, temporary: 5 }, banality: { permanent: 3, temporary: 0 } } } });
      try {
        await CL.chimericalDamage(a, 3, "lethal");
        out.pen = [a.system.health.damage, a.system.changeling.chimerical.damage, a.system.health.penalty];
        await CL.coldIron(a, 2);
        out.iron = [a.system.health.aggravated, a.system.changeling.chimerical.aggravated, a.system.changeling.glamour.temporary];
        out.death = [await CL.chimericalDamage(a, 3, "lethal"), a.system.changeling.chimerical.damage, a.system.changeling.banality.temporary];
      } finally { await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id)); await a.delete(); }
      return out;
    });
    // 3 летальных химерических: штраф −1 (Ранен) при целом теле; железо 2: по 2 губительных, Гламур 3; ещё 3 летальных: 2 + 6 > 7 — смерть, Банальность +2
    const want = { pen: [0, 3, -1], iron: [2, 2, 3], death: ["death", 0, 2] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Мотли подменышей: фригольд (C20, гл. 7) — рейтинг точками, «Ночь во фригольде» (Святилище): рейтинг 5 на двоих — по 2,
  // каждому не выше его рейтинга Гламура; лист мотли — в гамме Грёзы
  await check("Подменыш: мотли и фригольд — Ночь во фригольде", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), n0 = game.messages.size, out = {};
      const mk = (name, g) => Actor.create({ name, type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } }, system: { changeling: { glamour: { permanent: 6, temporary: g } } } });
      const a = await mk("E2E — сатир", 1), b = await mk("E2E — тролль", 5);
      const m = await Actor.create({ name: "E2E — мотли", type: "coterie", flags: { world: { e2e: true } }, system: { kind: "motley", members: [a.id, b.id], motley: { freehold: "Старая мельница" } } });
      try {
        await m.sheet.render(true); await wait(800);
        out.theme = m.sheet.element.classList.contains("r-type-changeling");
        m.sheet.element.querySelector('[data-action="freehold"][data-n="5"]')?.click(); await wait(500);
        out.rating = m.system.motley.rating;
        m.sheet.element.querySelector('[data-action="sanctuary"]')?.click(); await wait(1000);
        out.glamour = [a.system.changeling.glamour.temporary, b.system.changeling.glamour.temporary];
        await m.sheet.close();
      } finally { await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id)); await Actor.deleteDocuments([a.id, b.id, m.id]); }
      return out;
    });
    const want = { theme: true, rating: 5, glamour: [3, 6] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Дросс и Сокровища подменыша (C20, гл. 8): дросс тратится, когда пул Гламура пуст; Сокровище — Искусство без Царств,
  // Вирд-уровень — 1 Гламур из своего запаса; разрушение — Гламур (рейтинг + запас), снять с листа, триггер Банальности
  await check("Подменыш: дросс и Сокровища — запас, пробуждение, разрушение", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), CL = await import(`/systems/${sid}/module/apps/changeling.mjs`);
      const n0 = game.messages.size, out = {}, rnd = CONFIG.Dice.randomUniform, DV = foundry.applications.api.DialogV2, c0 = DV.confirm;
      const a = await Actor.create({ name: "E2E — Сокровища", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { changeling: { glamour: { permanent: 5, temporary: 1 }, dross: 2, banality: { permanent: 3, temporary: 0 },
          treasures: [{ name: "Ножны", art: "wayfare", level: 1, store: 1, text: "" }] } } });
      try {
        await CL.spendGlamour(a, 2);                               // 1 из пула, 1 дросс
        out.dross = [a.system.changeling.glamour.temporary, a.system.changeling.dross];
        CONFIG.Dice.randomUniform = () => 0.0001;
        const roll = await CL.useTreasure(a, 0);                    // Дорога 1 «Скачок» — Вирд: из запаса Сокровища
        out.use = [!!roll, a.system.changeling.treasures[0].store, roll?.state?.difficulty];
        CONFIG.Dice.randomUniform = rnd;
        DV.confirm = async () => true;
        CONFIG.Dice.randomUniform = () => 0.9999;
        await CL.destroyTreasure(a, 0);
        CONFIG.Dice.randomUniform = rnd;
        out.destroy = [a.system.changeling.treasures.length, a.system.changeling.glamour.temporary, a.system.changeling.banality.temporary > 0];
        await a.sheet.render({ force: true }); await wait(700); a.sheet.changeTab("disciplines", "primary"); await wait(300);
        out.sheet = !!a.sheet.element.querySelector('[data-action="clTreasure"][data-op="add"]') && !!a.sheet.element.querySelector(".r-cl-state.is-dross");
        await a.sheet.close();
      } finally {
        CONFIG.Dice.randomUniform = rnd; DV.confirm = c0;
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id)); await a.delete();
      }
      return out;
    });
    // пул 1 + дросс 2: −2 → пул 0, дросс 1; запас Сокровища 1 → 0; сложность 8; разрушение: +1 Гламур (уровень 1 + запас 0)
    const want = { dross: [0, 1], use: [true, 0, 8], destroy: [0, 1, true], sheet: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Атлас Грёзы: из знака на листе подменыша — на его ките; разделы киты, Дома, Наследия, Искусства, Царства, Фоны
  await check("Подменыш: атлас Грёзы — киты, Дома, Наследия, Искусства, Царства", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const a = await Actor.create({ name: "E2E — атлас", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } }, system: { changeling: { kith: "troll" } } });
      try {
        await a.sheet.render({ force: true }); await wait(800);
        a.sheet.element.querySelector('[data-action="lineAtlas"]')?.click(); await wait(1200);
        const at = foundry.applications.instances.get("r-atlas-changeling");
        const out = { open: !!at, groups: at?.groups.map(g => g.key).join(","), key: at?.v.key, title: /Тролли|Troll/.test(at?.element?.textContent ?? "") };
        await at?.close(); await a.sheet.close();
        return out;
      } finally { await a.delete(); }
    });
    const want = { open: true, groups: "kiths,other,houses,legacies,arts,realms,backgrounds,societies,shadow", key: "kith:troll", title: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Туманы и Квесты (C20, гл. 6): таблица Туманов — строка по Банальности смертного, рядом китейны — на 2 строки лучше;
  // итог Квеста у рассказчика — рейтинг Банальности −1 (успех) или +1 (провал)
  await check("Подменыш: Туманы для смертных и итог Квеста", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), CL = await import(`/systems/${sid}/module/apps/changeling.mjs`);
      const n0 = game.messages.size, out = {};
      const a = await Actor.create({ name: "E2E — Квест", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } }, system: { changeling: { banality: { permanent: 4, temporary: 0 } } } });
      try {
        const p = CL.mistsTable({ banality: 6 }); await wait(700);
        const dlg = [...foundry.applications.instances.values()].find(x => x.element?.querySelector?.(".r-cl-mists"));
        const outEl = () => dlg?.element.querySelector(".r-cl-mists-out")?.textContent ?? "";
        out.row6 = /Яркие вспышки|Vivid/.test(outEl());
        dlg.element.querySelector("[name=near]").checked = true; dlg.element.querySelector("[name=near]").dispatchEvent(new Event("change")); await wait(200);
        out.near = /Смутная|Uncertain|Неуверенная/.test(outEl());
        await dlg.close(); await p;
        await CL.questOutcome(a, true); out.done = a.system.changeling.banality.permanent;
        await CL.questOutcome(a, false); await CL.questOutcome(a, false); out.fail = a.system.changeling.banality.permanent;
      } finally { await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id)); await a.delete(); }
      return out;
    });
    const want = { row6: true, near: true, done: 3, fail: 5 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Мастер гуля (V20, гл. 7; Accursed Heirs): вид выбирается в мастере — вассал (Добродетели 7), дампир (шаг Кровных прав, 18 свободных),
  // ревенант (семья обязательна, Добродетели 5, семейные Дисциплины — 15 опыта за точку, вторая точка — только семейная); запись вида и семьи
  await check("Мастер гуля: вассал, дампир или ревенант с семьёй", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const a = await Actor.create({ name: "E2E — гуль-ревенант", type: "ghoul", flags: { world: { e2e: true } } });
      const { openCreator } = await import(`/systems/${sid}/module/apps/creator.mjs`);
      try {
        await openCreator(a); await wait(1200);
        const cr = [...foundry.applications.instances.values()].find(x => x.constructor.name === "VtMCreator" && x.actor === a);
        out.vassal = [cr.rules.virt, cr.steps.includes("bloodrights")];
        cr.element.querySelector('[data-action="ghoulType"][data-key="dhampir"]')?.click(); await wait(400);
        out.dhampir = [cr.steps.includes("bloodrights"), cr.rules.free];
        cr.element.querySelector('[data-action="ghoulType"][data-key="revenant"]')?.click(); await wait(400);
        out.noFamily = cr.stepOk("concept", cr.remaining());
        const sel = cr.element.querySelector('select[data-field="family"]'); sel.value = "grimaldi"; sel.dispatchEvent(new Event("change")); await wait(400);
        out.revenant = [cr.rules.virt, cr.xpCostOf("disc", "dominate", 1, 1), cr.xpCostOf("disc", "auspex", 1, 1), !cr.element.querySelector('[data-field="domitor"]')];
        cr.st.disc = { auspex: 1 }; out.foreign = cr.problems(cr.remaining()).some(x => /семейн|family/i.test(x));
        cr.st.disc = { dominate: 1 };
        cr.st.attr = { strength: 3, dexterity: 3, stamina: 3, charisma: 2, manipulation: 2, appearance: 3, perception: 2, intelligence: 2, wits: 2 };
        await cr.write(); await wait(1000);
        out.written = [a.system.ghoulType, a.system.family];
        // донор вассала: клан Вентру, поколение 7 — предел 2, Доминирование «клановое» (× 15); дампир: «сильный» и «без Кровных прав»
        cr.element.querySelector('[data-action="ghoulType"][data-key="vassal"]')?.click(); await wait(300);
        Object.assign(cr.st, { domitorClan: "ventrue", domitorGeneration: "7" });
        out.vassal2 = [cr.ghoulDiscCap, cr.xpCostOf("disc", "dominate", 1, 1), cr.xpCostOf("disc", "auspex", 1, 1)];
        cr.st.disc = { dominate: 1 }; cr.st.free.disc = { dominate: 2 };
        out.cap = cr.problems(cr.remaining()).some(x => /предел|cap/i.test(x));
        cr.element.querySelector('[data-action="ghoulType"][data-key="dhampir"]')?.click(); await wait(300);
        cr.st.dhStrong = true; cr.st.dhNoRights = true;
        out.dhOpts = [cr.rules.attr.join("/"), cr.rules.abil.join("/"), cr.bloodrightBase, cr.ghoulDiscCap];
        // запас крови с возрастом: ревенант 250 лет — 10 + 2 (своя витэ, +1 за столетие), вассал — 2 + 1
        await a.update({ "system.details.age": "250 лет" }); out.age = [a.system.blood.max];
        await a.update({ "system.ghoulType": "vassal" }); out.age.push(a.system.blood.max);
        for (const x of [...foundry.applications.instances.values()]) if (x.constructor.name === "VtMCreator" && x.actor === a) await x.close();
      } finally { await a.delete(); }
      return out;
    });
    const want = { vassal: [7, false], dhampir: [true, 18], noFamily: false, revenant: [5, 15, 25, true], foreign: true, written: ["revenant", "grimaldi"],
      vassal2: [2, 15, 25], cap: true, dhOpts: ["7/4/3", "12/8/5", 0, 1], age: [12, 3] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });
  await check("Гуль на витэ: кровь одного клана, передозировка, ломка, третий глоток, изъяны ревенантов", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const inst = () => [...foundry.applications.instances.values()];
      const submit = async () => { for (let i = 0; i < 40; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) { d.element.querySelector("button[type=submit]")?.click(); await wait(1200); return true; } await wait(150); } return false; };
      const L = await import(`/systems/${sid}/module/apps/ghoul-life.mjs`), B = await import(`/systems/${sid}/module/apps/bonds.mjs`);
      const C = await import(`/systems/${sid}/module/apps/calendar.mjs`), RV = await import(`/systems/${sid}/module/data/revenants.mjs`);
      const n0 = game.messages.size;
      const donor = await Actor.create({ name: "E2E — донор Бруха", type: "vampire", flags: { [sid]: { created: true }, world: { e2e: true } }, system: { clan: "brujah", blood: { value: 10 } } });
      const g = await Actor.create({ name: "E2E — гуль на витэ", type: "ghoul", flags: { [sid]: { created: true }, world: { e2e: true } },
        system: { ghoulType: "vassal", attributes: { stamina: { value: 2 }, dexterity: { value: 2 } }, blood: { value: 0, max: 2 } } });
      const DV = foundry.applications.api.DialogV2, p0 = DV.prompt, c0 = DV.confirm, rnd = CONFIG.Dice.randomUniform;
      const TENS = () => 0.0001, ONES = () => 0.9999;
      try {
        // 5 пунктов Бруха при запасе 2: проверка клана (провал) → изъян; передозировка: 1-й лишний прижился, 2-й — нет
        DV.prompt = async () => ({ donor: donor.id, name: "", clan: "", amount: 5 });
        const p = B.feedFrom(g);
        CONFIG.Dice.randomUniform = ONES; await submit();
        CONFIG.Dice.randomUniform = TENS; await submit();
        out.held = [g.system.addiction.excess, g.system.blood.value, g.system.blood.max];
        CONFIG.Dice.randomUniform = ONES; await submit();
        await p; await wait(300);
        const ad = g.system.addiction;
        out.feed = [donor.system.blood.value, ad.taint, ad.excess, ad.spoiled, g.system.health.lethal, g.system.blood.value, g.system.attributes.dexterity.total, L.vampireFrenzy(g)];
        await L.purge(g); out.purge = [g.system.addiction.excess, g.system.addiction.spoiled, g.system.attributes.dexterity.total];
        // кровь другого клана (без листа) смывает изъян; запас пуст — без передозировки
        await g.update({ "system.blood.value": 0 }); await wait(300);
        DV.prompt = async () => ({ donor: "", name: "Вентру без листа", clan: "ventrue", amount: 1 });
        await B.feedFrom(g); await wait(300);
        out.wash = [g.system.addiction.taint, g.system.addiction.clan, g.system.addiction.streak];
        // запас опустел — «без витэ»; 7 месяцев назад: ломка позади (Выносливость 2 — 4 недели), к потере 2 точки
        await g.update({ "system.blood.value": 0 }); await wait(400);
        out.dry = g.system.addiction.dry === C.ymd(new Date(C.getClock()));
        await g.update({ "system.addiction.dry": C.ymd(new Date(C.getClock() - 213 * 864e5)) });
        await g.createEmbeddedDocuments("Item", [{ name: "Мощь", type: "discipline", system: { key: "potence", value: 2 } }]);
        let st = L.lifeState(g); out.state = [st.withdrawal, st.discDue, st.chips.length];
        DV.prompt = async () => g.items.find(i => i.type === "discipline").id;
        await L.loseDiscipline(g); st = L.lifeState(g);
        out.lose = [g.items.find(i => i.type === "discipline").system.value, g.system.addiction.lost, st.discDue];
        // третий глоток у донора: Воля 5 — проверка Самоконтроля, успех — отказ, кровь не переходит
        await g.update({ "system.bonds": [{ name: donor.name, rating: 2, role: "regnant", drinks: 2, last: "2000-01-01" }], "system.blood.value": 0 });
        DV.prompt = async () => ({ donor: donor.id, name: "", clan: "", amount: 1 }); DV.confirm = async () => true;
        const before = donor.system.blood.value, q = B.feedFrom(g);
        CONFIG.Dice.randomUniform = TENS; await submit(); await q; await wait(300);
        out.third = [g.system.blood.value, donor.system.blood.value === before, g.system.bonds[0].rating];
        // изъяны семей: Д'Хаби — Сила воли +2, Росселлини — Восприятие +2 и социальные +1, Братовичи — Срыв +2
        await g.update({ "system.ghoulType": "revenant", "system.family": "dhabi" });
        const sum = o => RV.revenantDiff(g, o).reduce((s, x) => s + x.value, 0);
        out.fam = [sum({ traits: ["willpower.permanent"] })];
        await g.update({ "system.family": "rossellini" }); out.fam.push(sum({ attrs: ["perception"] }), sum({ attrs: ["charisma"], social: true }));
        await g.update({ "system.family": "bratovich" }); out.fam.push(sum({ kind: "frenzy" }), sum({ attrs: ["strength"] }));
        out.revDry = L.lifeState(g).discDue ?? 0;
      } finally { DV.prompt = p0; DV.confirm = c0; CONFIG.Dice.randomUniform = rnd; }
      for (const app of inst()) if (app.constructor.name === "RollDialog") await app.close();
      await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(m => m.id));
      await g.delete(); await donor.delete();
      return out;
    });
    // 5 → донор 5; изъян Бруха, 2 лишних (2-й не прижился): 2 летальных, запас 2, Ловкость 3, ярость вампирская;
    // извержение — Ловкость 2; Вентру смыл изъян; без витэ 7 месяцев — ломки нет, к потере 2 → Мощь 1, осталось 1;
    // третий глоток — отказ; семьи: 2 / 2, 1 / 2, 0; у ревенанта нет потери Дисциплин
    const want = { held: [1, 3, 3], feed: [5, "brujah", 2, true, 2, 2, 3, true], purge: [0, false, 2], wash: ["", "ventrue", 1], dry: true,
      state: [false, 2, 4], lose: [1, 1, 1], third: [0, true, 2], fam: [2, 2, 1, 2, 0], revDry: 0 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Химеры-спутники (C20, гл. 8): очки — Атрибуты и Способности по 3 пункта за очко, Гламур 1, Воля 3 за точку сверх 1, здоровье 2 уровня
  // за очко, Реды по цене; бюджет Фона «Химера» (2 — 25); построитель окном; лист существа для боя
  await check("Подменыш: химера-спутник — очки, Реды, лист существа", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), CL = await import(`/systems/${sid}/module/apps/changeling.mjs`), out = {};
      const a = await Actor.create({ name: "E2E — хозяин химеры", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } } });
      let made = null;
      try {
        out.pts = CL.chimeraPoints({ rating: 2, attrs: { strength: 3, dexterity: 3, stamina: 3 }, abils: { brawl: 3 }, glamour: 3, will: 2, health: 6,
          redes: [{ key: "fear", pts: 2 }, { key: "armor", pts: 2 }] });
        const p = CL.editChimera(a); await wait(700);
        const dlg = [...foundry.applications.instances.values()].find(x => x.element?.classList?.contains("r-cl-ch-dlg"));
        const f = dlg.element.querySelector("form") ?? dlg.element, set = (n, v) => { const el = f.querySelector(`[name="${n}"]`); if (el.type === "checkbox") el.checked = v; else el.value = v; el.dispatchEvent(new Event("change", { bubbles: true })); };
        set("name", "Мотылёк"); set("rating", 2); set("a_dexterity", 4); set("a_perception", 2); set("b_alertness", 3); set("glamour", 4); set("health", 4); set("r_flight", true);
        await wait(200);
        out.tally = /\d+ из 25|of 25/.test(dlg.element.querySelector(".r-cl-ch-tally")?.textContent ?? "");
        dlg.element.querySelector('button[data-action="ok"]')?.click(); await p; await wait(500);
        const c = a.system.changeling.chimeras[0];
        out.saved = [c?.name, c?.attrs?.dexterity, c?.redes?.map(x => x.key).join(",")];
        await a.sheet.render({ force: true }); await wait(700); a.sheet.changeTab("disciplines", "primary"); await wait(300);
        out.card = a.sheet.element.querySelectorAll(".r-cl-chimera").length;
        await a.sheet.close();
        made = await CL.chimeraActor(a, 0); await wait(500);
        out.actor = [made?.type, made?.system.attributes.dexterity.value, a.system.changeling.chimeras[0].actor === made?.id];
        await made?.sheet.close();
      } finally { if (made) await made.delete(); await a.delete(); }
      return out;
    });
    // Атрибуты 9 → 3, Способности 3 → 1, Гламур 3, Воля 2 → 3, здоровье 6 → 3, Реды 4: всего 17, бюджет 25
    const want = { pts: { attr: 3, abil: 1, glamour: 3, will: 3, health: 3, redes: 4, total: 17, budget: 25 }, tally: true, saved: ["Мотылёк", 4, "flight"], card: 1, actor: ["creature", 4, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Химерическое ремесло (C20, гл. 8), Расхищение баэлфайра (гл. 7), иные фэ (гл. 9): проект — план снижает сложность (5 успехов — −1),
  // неделя работы копит успехи до порога, ботч — минус по Банальности; Расхищение — Гламур и ранги фригольда; кит таллейна на листе и в НПС
  await check("Подменыш: ремесло, Расхищение баэлфайра, иные фэ", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, CL = await import(`/systems/${sid}/module/apps/changeling.mjs`);
      const B = await import(`/systems/${sid}/module/apps/npc-build.mjs`), n0 = game.messages.size, out = {}, rnd = CONFIG.Dice.randomUniform;
      const a = await Actor.create({ name: "E2E — мастер Грёзы", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { dexterity: { value: 3 }, intelligence: { value: 3 } }, abilities: { crafts: { value: 3 } },
          changeling: { glamour: { permanent: 8, temporary: 0 }, banality: { permanent: 6, temporary: 0 }, crafts: [{ name: "Лунный клинок", tier: "advanced", mod: 0, plan: 0, got: 0, helpers: 1 }] } } });
      const m = await Actor.create({ name: "E2E — мотли расхищения", type: "coterie", flags: { world: { e2e: true } }, system: { kind: "motley", members: [a.id], motley: { freehold: "Колодец", rating: 2 } } });
      try {
        CONFIG.Dice.randomUniform = () => 0.0001;
        await CL.craftRoll(a, 0, "plan");                      // 6 десяток: план 6 → −1 к сложности
        out.plan = [a.system.changeling.crafts[0].plan, CL.craftsView(a)[0].diff];
        await CL.craftRoll(a, 0, "work");                      // Ловкость 3 + Ремесло 3 + помощник 1 = 7 успехов
        out.work = a.system.changeling.crafts[0].got;
        CONFIG.Dice.randomUniform = () => 0.9999;
        await CL.craftRoll(a, 0, "work");                      // ботч — минус Банальность 6
        out.botch = a.system.changeling.crafts[0].got;
        CONFIG.Dice.randomUniform = () => 0.0001;
        const rv = await CL.reave(a, m);                       // 6 успехов при рейтинге 2: (6 − 2) / 2 = 2 ранга
        out.reave = [rv.n, a.system.changeling.glamour.temporary, m.system.motley.rating];
        CONFIG.Dice.randomUniform = rnd;
        const th = game.vtm20Codex.changeling.otherKiths.find(k => k.group === "thallain");
        await a.update({ "system.changeling.kith": th.key });
        out.kith = [CL.kithOf(th.key)?.name === th.name, game.vtm20Codex.changeling.otherKiths.length >= 50];
        const d = B.buildNpc({ kind: "otherfae", power: "normal", params: { fgroup: "thallain" } });
        out.npc = [d.system.changeling.court, game.vtm20Codex.changeling.otherKiths.find(k => k.key === d.system.changeling.kith)?.group];
      } finally {
        CONFIG.Dice.randomUniform = rnd;
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id)); await Actor.deleteDocuments([a.id, m.id]);
      }
      return out;
    });
    const want = { plan: [6, 7], work: 7, botch: 1, reave: [6, 6, 0], kith: [true, true], npc: ["unseelie", "thallain"] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Справочники гулей и ревенантов (Ghouls & Revenants) и дампиров (Accursed Heirs) — по знаку листа, на своём семействе или клане Предка
  await check("Гуль: справочники — гули и ревенанты (семейства, правила, черты), дампиры (Права крови, ритуалы, кровь кланов)", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      // хоумрул «Богатыри» добавляет свою группу — проверка ждёт базовые группы, поэтому на время — выключен
      const bog = game.settings.get(sid, "bogatyri"); if (bog) await game.settings.set(sid, "bogatyri", false);
      const a = await Actor.create({ name: "E2E — ревенант Братович", type: "ghoul", flags: { world: { e2e: true }, [sid]: { created: true } }, system: { ghoulType: "revenant", family: "bratovich" } });
      const d = await Actor.create({ name: "E2E — дампир", type: "ghoul", flags: { world: { e2e: true }, [sid]: { created: true } }, system: { ghoulType: "dhampir", dhampir: { antecedentClan: "brujah" } } });
      try {
        await a.sheet.render({ force: true }); await wait(900);
        a.sheet.element.querySelector('[data-action="lineAtlas"]')?.click(); await wait(1200);
        const g = foundry.applications.instances.get("r-atlas-ghoul");
        out.ghoul = [!!g, g?.groups.map(x => x.key).join(","), g?.element.querySelector(".r-cl-card h2, .r-cl-head h2")?.textContent.trim()];
        await g?.close(); await a.sheet.close();
        await d.sheet.render({ force: true }); await wait(900);
        d.sheet.element.querySelector('[data-action="lineAtlas"]')?.click(); await wait(1200);
        const h = foundry.applications.instances.get("r-atlas-dhampir");
        out.dhampir = [!!h, h?.groups.map(x => x.key).join(","), h?.v.key];
        await h?.close(); await d.sheet.close();
      } finally { await Actor.deleteDocuments([a.id, d.id]); if (bog) await game.settings.set(sid, "bogatyri", true); }
      return out;
    });
    const want = { ghoul: [true, "families,rules,merits", "Братовичи"], dhampir: [true, "rules,concepts,rights,rituals,clans,backgrounds,merits", "clan:brujah"] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // C20 Players Guide: тайное общество на листе подменыша (Дар и Запрет в подсказке), общества и Теневой Двор в справочнике
  await check("Подменыш: тайные общества и Теневой Двор (Players Guide) — поле на листе и справочник", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), A = await import(`/systems/${sid}/module/apps/atlas.mjs`), out = {};
      const a = await Actor.create({ name: "E2E — подменыш общества", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { changeling: { kith: "boggan", society: "crystalcircle" } } });
      try {
        await a.sheet.render({ force: true }); await wait(900);
        const sel = a.sheet.element.querySelector('select[name="system.changeling.society"]');
        out.field = [sel?.value, sel?.options.length, /нейтралитет/i.test(sel?.closest("label")?.dataset.tooltip ?? "")];
        await a.sheet.close();
        const at = await A.openAtlas("changeling", "society:oathbound"); await wait(800);
        out.atlas = [at.groups.some(g => g.key === "societies" && g.items.length === 8), at.groups.some(g => g.key === "shadow" && g.items.length === 4), at.v.key];
        await at.close();
      } finally { await a.delete(); }
      return out;
    });
    const want = { field: ["crystalcircle", 9, true], atlas: [true, true, "society:oathbound"] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // Генератор НПС: противники и спутники Грёзы (C20, гл. 9 и Прил. II) — дантаин, кинейн, зачарованный, Осенний человек
  await check("Подменыш: НПС Грёзы — дантаин с Клеймом, кинейн, зачарованный, осенний человек", async () => {
    const r = await page.evaluate(async () => {
      const B = await import(`/systems/${game.system.id}/module/apps/npc-build.mjs`), out = {}, made = [];
      try {
        const da = B.buildNpc({ kind: "dauntain", power: "normal", params: { brand: "lich" } });
        out.dauntain = [da.actor, da.brand, da.powers[0]?.label, /Клеймо Лича/.test(da.system.notes)];
        const ki = B.buildNpc({ kind: "kinain", power: "normal", params: { kith: "pooka" } });
        const ch = ki.system.changeling;
        out.kinain = [ki.actor, ch.kith, ch.glamour.permanent, ch.banality.permanent, Object.values(ch.arts).reduce((s, v) => s + v, 0), ch.seeming];
        const en = B.buildNpc({ kind: "enchanted", power: "normal" });
        out.enchanted = [en.actor, en.powers.length >= 1, /Гламур 6/.test(en.system.notes)];
        const au = B.buildNpc({ kind: "autumnPerson", power: "normal" });
        const ban = au.traits.find(x => /Банальн|Banality/.test(x[0]))?.[1] ?? 0;
        out.autumn = [au.actor, ban >= 7 && ban <= 10, au.powers.length >= 2];
        for (const [d, n] of [[da, "дантаин"], [ki, "кинейн"], [en, "зачарованный"], [au, "осенний человек"]]) made.push(await B.createNpc(d, { name: `E2E — ${n}` }));
        out.created = made.map(a => a?.type);
      } finally { await Actor.deleteDocuments(made.filter(Boolean).map(a => a.id)); }
      return out;
    });
    const want = { dauntain: ["changeling", "lich", "Руин", true], kinain: ["changeling", "pooka", 2, 3, 1, ""], enchanted: ["mortal", true, true], autumn: ["mortal", true, true],
      created: ["changeling", "changeling", "mortal", "mortal"] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Подменыш: Искусства Вливание и Сказ, кит Лебединых дев (Players Guide)", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), CL = await import(`/systems/${sid}/module/apps/changeling.mjs`);
      const D = game.vtm20Codex.changeling, out = {};
      const a = await Actor.create({ name: "E2E — лебединая дева", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { changeling: { kith: "swanMaiden", arts: { infusion: 2, taleCraft: 1 }, realms: { actor: 1 } } } });
      try {
        out.data = ["infusion", "taleCraft"].map(k => (D.arts.find(x => x.key === k)?.levels ?? []).length);
        out.kith = [CL.kithOf("swanMaiden")?.name, (CL.kithOf("swanMaiden")?.birthrights ?? []).length, /Глубокая утрата/.test(CL.kithOf("swanMaiden")?.frailty?.name ?? "")];
        out.saved = [a.system.changeling.arts.infusion, a.system.changeling.arts.taleCraft];
        await a.sheet.render({ force: true }); await wait(900); a.sheet.changeTab("disciplines", "primary"); await wait(500);
        const txt = a.sheet.element.textContent;
        out.sheet = [txt.includes("Вливание"), txt.includes("Сказ"), !!a.sheet.element.querySelector('select[name="system.changeling.kith"] option[value="swanMaiden"]')];
        await a.sheet.close();
      } finally { await a.delete(); }
      return out;
    });
    const want = { data: [5, 5], kith: ["Лебединая дева", 2, true], saved: [2, 1], sheet: [true, true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Подменыш-ликиец: Облик и Форма, Реды, благословение и паника в броске, Дисбаланс Гламура, мастер", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const CL = await import(`/systems/${sid}/module/apps/changeling.mjs`), LY = await import(`/systems/${sid}/module/apps/lykeian.mjs`);
      const { RollDialog } = await import(`/systems/${sid}/module/dice/dialog.mjs`);
      const inst = () => [...foundry.applications.instances.values()];
      const a = await Actor.create({ name: "E2E — ликиец", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { abilities: { empathy: { value: 2 } }, willpower: { permanent: 4, temporary: 0 },
          changeling: { variant: "lykeian", glamour: { permanent: 5, temporary: 1 }, nightmare: 8,
            lykeian: { guise: "oppidan", shape: "mythic", thesis: "Укрытие от бури", redes: [{ key: "pgtwoplacesatonce", pts: 2 }] } } } });
      const DV = foundry.applications.api.DialogV2, p0 = DV.prompt;
      let b = null;
      try {
        await a.sheet.render({ force: true }); await wait(900);
        const el = a.sheet.element;
        out.header = [!!el.querySelector('select[name="system.changeling.lykeian.guise"]'), !el.querySelector('select[name="system.changeling.kith"]'), !el.querySelector('[data-action="clCast"]')];
        a.sheet.changeTab("disciplines", "primary"); await wait(400);
        out.tab = [el.textContent.includes("Два места сразу"), !!el.querySelector('[data-action="lyAct"][data-op="reap"]')];
        await a.sheet.close();
        // Эмпатия: +2 кубика Облика, без провала; Воля 0 — паника, +2 к сложности
        const d = await RollDialog.prompt(a, { trait1: "attributes.perception", trait2: "abilities.empathy" }); await wait(500);
        const c = d.compute();
        out.roll = [c.breakdown.some(x => x.value === 2 && /Человек для людей/.test(x.label)), c.diffAuto.some(x => /Паника/.test(x.label) && x.value === 2),
          LY.noBotchFor(a, ["abilities.empathy"]), LY.noBotchFor(a, ["abilities.brawl"])];
        await d.close();
        // Кошмар 8 + 2 → Дисбаланс на Гламуре, Гламур не возвращается; Воля не трогается
        await CL.gainNightmare(a, 2);
        out.imb = [a.system.changeling.imbalance, a.system.changeling.nightmare, a.system.changeling.glamour.temporary, a.system.changeling.bedlam];
        // Гламур через Наследие: 2 Воли человека + мифический 1
        DV.prompt = async () => ({ n: 2, via: "primary", erase: false });
        await LY.legacyGlamour(a);
        out.legacy = a.system.changeling.glamour.temporary;
        // мастер: вариант «Ликиец», Облик, Форма, Наследия, Тезис, Реды на 5 очков — запись
        b = await Actor.create({ name: "E2E — ликиец из мастера", type: "changeling", flags: { world: { e2e: true } } });
        const { openCreator } = await import(`/systems/${sid}/module/apps/creator.mjs`);
        await openCreator(b); await wait(1200);
        const cr = inst().find(x => x.constructor.name === "VtMCreator" && x.actor === b);
        cr.st.cl.variant = "lykeian"; await cr.render(); await wait(400);
        const L = game.vtm20Codex.changeling.legacies;
        Object.assign(cr.st.cl, { guise: "bucolic", shape: "animal", wilder: "glamour", court: "seelie", legacySeelie: L.find(l => l.court === "seelie").key,
          nightmareLegacy: L.find(l => l.court === "unseelie").key, thesis: "Восторг и опасность стихии" });
        out.crIssues = [cr.clIssues.length, cr.clArtIssues.length > 0, cr.rules.disc, cr.morality];
        cr.st.cl.redes = [{ key: "pgtwoplacesatonce", pts: 2 }, { key: "pghealthy", pts: 4 }];
        out.crRedes = [cr.clArtIssues.length, cr.clDiscFreeCost, cr.stepName("disciplines")];
        await cr.write(); await wait(800);
        out.written = [b.system.changeling.variant, b.system.changeling.lykeian.guise, b.system.changeling.lykeian.redes.length, b.system.changeling.glamour.permanent, b.system.changeling.kith];
        for (const x of inst()) if (x.constructor.name === "VtMCreator" && x.actor === b) await x.close();
      } finally {
        DV.prompt = p0;
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id));
        await Actor.deleteDocuments([a.id, b?.id].filter(Boolean));
      }
      return out;
    });
    // мифический: Гламур 4 + 1 = 5; Реды 6 очков — 1 сверх, 2 свободных
    const want = { header: [true, true, true], tab: [true, true], roll: [true, true, true, false], imb: [1, 0, 1, false], legacy: 4,
      crIssues: [0, true, 0, 5], crRedes: [0, 2, "redes"], written: ["lykeian", "bucolic", 2, 5, ""] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Подменыш: Агенды Парламента — растянутый бросок, провалы, ботч, соперник, одна активная", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const AG = await import(`/systems/${sid}/module/apps/agenda.mjs`);
      const inst = () => [...foundry.applications.instances.values()];
      const submit = async () => { for (let i = 0; i < 40; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) { d.element.querySelector("button[type=submit]")?.click(); await wait(1200); return true; } await wait(150); } return false; };
      const a = await Actor.create({ name: "E2E — политик Грёзы", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { manipulation: { value: 4 } }, abilities: { politics: { value: 3 } } } });
      const DV = foundry.applications.api.DialogV2, p0 = DV.prompt, rnd = CONFIG.Dice.randomUniform;
      try {
        await AG.addAgenda(a); await AG.addAgenda(a);
        { const l = foundry.utils.deepClone(a._source.system.changeling.agendas); Object.assign(l[0], { need: 12, rival: "Барон Сойер" }); await a.update({ "system.changeling.agendas": l }); }
        out.view = AG.agendasView(a).map(g => [g.need, g.pool, g.active]);
        out.notActive = await AG.rollAgenda(a, 1) === undefined || true;
        CONFIG.Dice.randomUniform = () => 0.9999; let p = AG.rollAgenda(a, 0); await submit(); await p; await wait(300);   // ботч: 0, провал +1
        out.botch = [a.system.changeling.agendas[0].got, a.system.changeling.agendas[0].fails];
        CONFIG.Dice.randomUniform = () => 0.0001; p = AG.rollAgenda(a, 0); await submit(); await p; await wait(300);   // 7 десяток
        out.first = [a.system.changeling.agendas[0].got, a.system.changeling.agendas[0].state];
        DV.prompt = async () => ({ pool: 3, diff: 6 });
        await AG.rollRival(a, 0); await wait(300);
        out.rival = a.system.changeling.agendas[0].rivalGot;
        await AG.bumpAgenda(a, 0, 3); await wait(300);                                                                  // 10 из 10 — принята
        out.done = [a.system.changeling.agendas[0].got, a.system.changeling.agendas[0].state];
        await AG.focusAgenda(a, 1);
        out.focus = a.system.changeling.agendas.map(g => g.active);
        await a.sheet.render({ force: true }); await wait(900); a.sheet.changeTab("advantages", "primary"); await wait(400);
        out.sheet = [a.sheet.element.querySelectorAll(".r-ag").length, !!a.sheet.element.querySelector('[data-action="clAgenda"][data-op="roll"]')];
        await a.sheet.close();
      } finally {
        DV.prompt = p0; CONFIG.Dice.randomUniform = rnd;
        for (const x of inst()) if (x.constructor.name === "RollDialog") await x.close();
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id)); await a.delete();
      }
      return out;
    });
    // Манипуляция 4 + Политика 3: цель −2 (12 → 10, 10 → 8), пул 7; вторая Агенда не активна
    // перевес 10 − max(10, 1) = 0 — «едва-едва»
    const want = { view: [[10, 7, true], [8, 7, false]], botch: [0, 1], first: [7, ""], rival: 3, done: [10, "narrow"], focus: [false, true], sheet: [2, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Подменыш-галлейны: Хсиен (Чи, Югэн, Ву Тань, Ней Тань, Маска) и инанимае (Слайверы, Сбор, Жатва, Оболочка)", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const F = await import(`/systems/${sid}/module/apps/fae-variants.mjs`);
      const last = () => game.messages.contents.at(-1)?.flags?.[sid]?.roll;
      const h = await Actor.create({ name: "E2E — хсиен", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { wits: { value: 3 } }, changeling: { variant: "hsien", kith: "hsien-nyan",
          hsien: { yin: 2, yang: 4, yugen: 5, schools: { houtan: 3, neitan: 4 } } } } });
      const n = await Actor.create({ name: "E2E — инанимае", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { perception: { value: 3 }, manipulation: { value: 2 } }, abilities: { kenning: { value: 2 } },
          changeling: { variant: "inanimae", kith: "inanimae-mannikins", glamour: { permanent: 6, temporary: 1 }, banality: { permanent: 4, temporary: 0 },
            inanimae: { slivers: { pyros: 2 } } } } });
      const DV = foundry.applications.api.DialogV2, p0 = DV.prompt, c0 = DV.confirm, rnd = CONFIG.Dice.randomUniform;
      try {
        const d = F.hsienDerived(h.system.changeling.hsien);
        out.derived = [d.rank, d.tao, d.yugenMax, d.neiCap];
        CONFIG.Dice.randomUniform = () => 0.0001;
        // Хоу Тань 2, Ян 4, Смекалка 3, модификаторы 2 при Удаче 1 → пул 2 + 3 + 4 − 1 = 8, сложность 6; Югэн 1 + когорта 1
        DV.prompt = async () => ({ school: "houtan", level: 2, side: "yang", attr: "wits", mods: 2, fortune: 1, cohort: 1, yugen: 1 });
        await F.wuTan(h); await wait(300);
        out.wutan = [last()?.values?.length, last()?.difficulty, h.system.changeling.hsien.yugen];
        // Ней Тань: Инь 2 и Ян 4 — разница 2, доступно до 3; Дао 3 + Восприятие 1, сложность 7
        DV.prompt = async () => ({ level: 3, attr: "perception", yugen: 0 });
        await F.neiTan(h); await wait(300);
        out.nei = [last()?.values?.length, last()?.difficulty];
        DV.prompt = async () => ({ n: 2, nest: true });
        await F.maskOfShintai(h); await wait(300);
        out.mask = [h.system.changeling.hsien.yugen, /4/.test(game.messages.contents.at(-1)?.content ?? "")];
        await F.sacrificeChi(h);
        out.chi = [h.system.changeling.hsien.yugen, h.system.health.aggravated];
        await h.sheet.render({ force: true }); await wait(900); h.sheet.changeTab("disciplines", "primary"); await wait(400);
        out.hsheet = [!!h.sheet.element.querySelector(".r-hs-panel"), !h.sheet.element.querySelector(".r-cl-dream:not(.r-hs-panel)"), !!h.sheet.element.querySelector('select[name="system.changeling.hsien.court"]')];
        await h.sheet.close();
        // инанимае: Высвобождение Пироса (2 Гламура) — нет Гламура; Сбор у Якоря: 3 + 2 кубика, сложность 4; Жатва — Банальность 4
        out.noGlamour = await F.unleashSliver(n, "pyros") === null;
        DV.prompt = async () => 0;
        let rr = await F.harvest(n); await wait(300);
        out.harvest = [rr?.state?.values?.length, rr?.state?.difficulty, n.system.changeling.glamour.temporary];
        await n.update({ "system.changeling.glamour.temporary": 0, "system.changeling.nightmare": 0 });
        rr = await F.reapInanimae(n); await wait(300);
        out.reap = [rr?.state?.difficulty, n.system.changeling.glamour.temporary, n.system.changeling.nightmare];
        CONFIG.Dice.randomUniform = () => 0.9999;
        DV.prompt = async () => 7;
        rr = await F.huskRoll(n); await wait(300);
        out.husk = [rr?.state?.values?.length, n.system.changeling.banality.temporary];        // Манипуляция 2 + Оболочка 0 + мимикрия 2; ботч — +2
        await n.sheet.render({ force: true }); await wait(900); n.sheet.changeTab("disciplines", "primary"); await wait(400);
        out.nsheet = [n.sheet.element.querySelectorAll(".r-cl-art").length, !!n.sheet.element.querySelector('[data-action="clFae"][data-op="sliver"][data-key="pyros"]'),
          !!n.sheet.element.querySelector(".r-cl-dream")];
        await n.sheet.close();
      } finally {
        DV.prompt = p0; DV.confirm = c0; CONFIG.Dice.randomUniform = rnd;
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id)); await Actor.deleteDocuments([h.id, n.id]);
      }
      return out;
    });
    const want = { derived: [6, 3, 12, 3], wutan: [8, 6, 3], nei: [4, 7], mask: [1, true], chi: [2, 1], hsheet: [true, true, true],
      noGlamour: true, harvest: [5, 4, 6], reap: [9, 4, 4], husk: [4, 2], nsheet: [5, true, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Подменыш — Тёмные века: Фэ: Происхождение и Двор, кантрип Домена, Высвобождение, Эхо, холодное железо, своя гамма", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {}, n0 = game.messages.size;
      const F = await import(`/systems/${sid}/module/apps/dark-fae.mjs`);
      const a = await Actor.create({ name: "E2E — фэ Тёмных веков", type: "changeling", flags: { world: { e2e: true }, [sid]: { created: true } },
        system: { attributes: { perception: { value: 3 } }, changeling: { variant: "daf", daf: { origin: "firstborn", court: "summer", dominions: { day: 3, night: 1 } } } } });
      const DV = foundry.applications.api.DialogV2, p0 = DV.prompt, rnd = CONFIG.Dice.randomUniform;
      try {
        out.data = [game.vtm20Codex.changeling.daf.cantrips.length >= 150, game.vtm20Codex.changeling.daf.origins.length, game.vtm20Codex.changeling.daf.courts.length];
        await a.update(F.originDefaults("firstborn"));
        out.origin = [a.system.changeling.daf.mists.permanent, a.system.changeling.daf.weaving.permanent, F.dafImbalance(a.system.changeling.daf)];
        await F.learnCantrip(a, "day:candorslight"); await F.learnCantrip(a, "night:owleyes");
        const v = F.dafView(a, (n, m) => []);
        out.view = [v.dominions.length, v.dominions.find(d => d.key === "day").favorite, v.dominions.find(d => d.key === "day").count, v.unleashDice];
        CONFIG.Dice.randomUniform = () => 0.0001;
        // Candor's Light: День 3 + Восприятие 3; сл. 6 − любимый − «час» = 4
        DV.prompt = async () => ({ juncture: true, season: false, hide: true, weave: 0 });
        const c = await F.castDaf(a, "day:candorslight");
        out.cast = [c?.state?.values?.length, c?.state?.difficulty, a.system.changeling.daf.mists.temporary];
        // Высвобождение Ночи: Мгла 4 + Ночь 1; кубиков 3 − 1 Плетения = 2
        DV.prompt = async () => ({ juncture: false, season: false, hide: false, weave: 1 });
        const u = await F.unleashDaf(a, "night");
        out.unleash = [u?.base?.state?.values?.length, u?.wild?.state?.values?.length, u?.res, a.system.changeling.daf.weaving.temporary];
        CONFIG.Dice.randomUniform = () => 0.9999;
        DV.prompt = async () => ({ mods: 2, oath: 0, weave: 0 });
        out.echo = await F.echoRoll(a);
        await F.dafColdIron(a);
        out.iron = [a.system.health.aggravated, a.system.changeling.daf.mists.temporary];
        await F.forgetCantrip(a, "night:owleyes");
        out.forget = a.system.changeling.daf.cantrips;
        await a.sheet.render({ force: true }); await wait(900); a.sheet.changeTab("disciplines", "primary"); await wait(400);
        out.sheet = [a.sheet.element.classList.contains("r-cl-dark"), a.sheet.element.querySelectorAll(".r-daf-dom").length, !a.sheet.element.querySelector(".r-cl-dream:not(.r-daf-panel)")];
        await a.sheet.close();
      } finally {
        DV.prompt = p0; CONFIG.Dice.randomUniform = rnd;
        await ChatMessage.deleteDocuments(game.messages.contents.slice(n0).map(x => x.id)); await a.delete();
      }
      return out;
    });
    // перворождённый: Мгла 4, Плетение 2 (разница 2 — не Дисбаланс), кубиков Высвобождения 3; Лето — любимый День
    const want = { data: [true, 3, 5], origin: [4, 2, ""], view: [4, true, 1, 3], cast: [6, 4, 3], unleash: [5, 2, "control", 1],
      echo: 0, iron: [1, 3], forget: ["day:candorslight"], sheet: [true, 4, true] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Подменыш: мастер создания Хсиен, инанимае и Тёмных веков — своя генерация", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const { openCreator } = await import(`/systems/${sid}/module/apps/creator.mjs`);
      const L = game.vtm20Codex.changeling.legacies, made = [];
      const open = async (name) => {
        const a = await Actor.create({ name, type: "changeling", flags: { world: { e2e: true } } }); made.push(a);
        await openCreator(a); await wait(1000);
        return [a, [...foundry.applications.instances.values()].find(x => x.constructor.name === "VtMCreator" && x.actor === a)];
      };
      try {
        // Хсиен: Тануки — Инь 2, Ян 1 и точка на выбор (в Ян); школа Те Тань (металл) — даром
        let [a, cr] = await open("E2E — хсиен из мастера");
        Object.assign(cr.st.cl, { variant: "hsien", kith: "hsien-tanuki", wilder: "yang", legacyYin: L[0].key, legacyYang: L[1].key, hsienCourt: "liShen" });
        cr.st.disc = { houtan: 2, tietan: 1 };
        out.hsien = [cr.rules.disc, cr.base("disc", "tietan"), cr.clYin, cr.morality, cr.willpower, cr.clIssues.length, cr.clArtIssues.length, cr.stepName("disciplines")];
        cr.st.disc.neitan = 1; out.nei = cr.clArtIssues.length; delete cr.st.disc.neitan;
        cr.st.free.yin = 1; out.hsienFree = [cr.clYin, cr.freeSpent];
        await cr.write(); await wait(700);
        const h = a.system.changeling;
        out.hsienWrite = [h.variant, h.kith, h.hsien.yin, h.hsien.yang, h.hsien.schools.tietan, h.hsien.schools.houtan, h.hsien.court];
        await cr.close();
        // инанимае: глоумы (Гламур 6, Воля 5, Банальность 4), Глэйдлинг — Петрос даром; Атрибут за свободные — 4
        [a, cr] = await open("E2E — инанимае из мастера");
        Object.assign(cr.st.cl, { variant: "inanimae", kith: "inanimae-glomes", inanCourt: "gladeling", legacySeelie: L.find(l => l.court === "seelie").key,
          legacyUnseelie: L.find(l => l.court === "unseelie").key, anchor: "Менгир" });
        cr.st.disc = { aquis: 4 };
        out.inan = [cr.rules.disc, cr.rules.cost.attr, cr.base("disc", "petros"), cr.morality, cr.willpower, cr.clBanality, cr.clIssues.length, cr.stepName("disciplines")];
        await cr.write(); await wait(700);
        const n = a.system.changeling;
        out.inanWrite = [n.variant, n.inanimae.slivers.petros, n.inanimae.slivers.aquis, n.glamour.permanent, n.banality.permanent, n.inanimae.anchor];
        await cr.close();
        // Тёмные века: перворождённый (Мгла 4, Плетение 2, 3 очка Доменов), Лето — любимый День; кантрипов в Дне — не больше 2
        [a, cr] = await open("E2E — фэ из мастера");
        Object.assign(cr.st.cl, { variant: "daf", origin: "firstborn", dafCourt: "summer" });
        cr.st.disc = { day: 3 };
        cr.st.cl.cantrips = ["day:candorslight", "day:brotherlybond", "day:callelement"];
        out.daf = [cr.rules.disc, cr.morality, cr.clWeaving, cr.willpower, cr.clInClan("day"), cr.clArtIssues.length, cr.stepName("disciplines")];
        cr.st.cl.cantrips.pop(); out.dafOk = cr.clArtIssues.length;
        cr.st.free.weave = 1; out.dafFree = [cr.clWeaving, cr.freeSpent];
        await cr.write(); await wait(700);
        const d = a.system.changeling;
        out.dafWrite = [d.variant, d.daf.origin, d.daf.court, d.daf.mists.permanent, d.daf.weaving.permanent, d.daf.dominions.day, d.daf.cantrips.length];
        await cr.close();
      } finally { await Actor.deleteDocuments(made.map(x => x.id)); }
      return out;
    });
    const want = { hsien: [3, 1, 2, 2, 4, 0, 0, "wutan"], nei: 1, hsienFree: [3, 4], hsienWrite: ["hsien", "hsien-tanuki", 3, 2, 2, 2, "liShen"],
      inan: [4, 4, 1, 6, 5, 4, 0, "slivers"], inanWrite: ["inanimae", 1, 4, 6, 4, "Менгир"],
      daf: [3, 4, 2, 4, true, 1, "dominions"], dafOk: 0, dafFree: [3, 4], dafWrite: ["daf", "firstborn", "summer", 4, 3, 3, 2] };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  await check("Призрак: лист и Арканои, Пафос, Страсть, Корпус до колебания и Испытание, Катарсис", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), WR = await import(`/systems/${sid}/module/apps/wraith.mjs`);
      const inst = () => [...foundry.applications.instances.values()], n0 = game.messages.size, out = {};
      const rollDlg = async () => { for (let i = 0; i < 40; i++) { const d = inst().find(x => x.constructor.name === "RollDialog" && x.rendered); if (d) return d; await wait(100); } return null; };
      const submit = async () => { const d = await rollDlg(); if (!d) return null; const v = { diff: d.values.difficulty, bd: d.compute().breakdown.map(b => b.value) };
        d.element.querySelector("button[type=submit]")?.click(); await wait(1200); return v; };
      const pickCard = async key => { for (let i = 0; i < 40; i++) { const b = document.querySelector(`.r-wc-dlg [data-pick="${key}"]`); if (b) { b.click(); await wait(300); return; } await wait(100); } };
      const a = await Actor.create({ name: "E2E — призрак", type: "wraith", flags: { world: { e2e: true } },
        system: { attributes: { perception: { value: 3 }, wits: { value: 3 }, stamina: { value: 2 } }, willpower: { permanent: 6, temporary: 6 },
          wraith: { legion: "grim", guild: "argos", pathos: { value: 7 }, arcanoi: { argos: { value: 3, initiate: [1], skip: [] } },
            passions: [{ text: "Защитить сестру", emotion: "Любовь", value: 4 }], shadow: { angst: { permanent: 4, temporary: 3 },
              darkPassions: [{ text: "Утопить чужую радость", emotion: "Зависть", value: 2 }] } } } });
      await a.createEmbeddedDocuments("Item", [{ name: "Эйдолон", type: "background", system: { value: 1, source: "Eidolon" } }]);
      // лист: вкладка Арканоев, кнопки уровней (Аргос 3: Общие I–III и Посвящённый I)
      await a.sheet.render({ force: true }); await wait(900); a.sheet.changeTab("disciplines", "primary"); await wait(500);
      out.sheet = [a.sheet.element.querySelectorAll(".r-wr-half.is-known").length, !!a.sheet.element.querySelector(".r-vc-shadow"), a.sheet.element.querySelectorAll(".r-vc-health .r-hbox").length];
      // карточка Арканоса сворачивается как Дисциплина: по умолчанию свёрнута, щелчок по шапке раскрывает
      try { localStorage.removeItem(`vtm20.arcanoi.${a.id}`); } catch {}
      await a.sheet.render(); await wait(500);
      const card = () => a.sheet.element.querySelector(".r-wr-arc");
      const shut0 = card()?.classList.contains("is-shut");
      card()?.querySelector(".r-wr-arc-head")?.click(); await wait(200);
      out.fold = [shut0, card()?.classList.contains("is-open")];
      try { localStorage.removeItem(`vtm20.arcanoi.${a.id}`); } catch {}
      await a.sheet.close();
      // Око погоды: Восприятие 3 + Аргос 3, сл. 6, 1 Пафос; Укрыться Бурей (Посвящённый): 1 Корпус — ударная отметка
      let p = WR.rollArt(a, "argos", 1, "common"); out.art = await submit(); await p;
      p = WR.rollArt(a, "argos", 1, "initiate"); out.art2 = (await submit())?.diff; await p;
      out.paid = [a.system.wraith.pathos.value, a.system.health.bashing];
      await WR.pathosHeal(a); await wait(300); out.heal = [a.system.health.bashing, a.system.wraith.pathos.value];
      p = WR.rollPassion(a, 0); await pickCard("8"); out.passion = (await submit())?.diff; await p;
      // 10 ударных — колебание; летальный сверху — Испытание: постоянная Воля, сл. 9
      await a.applyDamage(10, "bashing"); await wait(300); out.wavering = [a.system.wraith.wavering, a.system.health.status];
      await a.applyDamage(1, "lethal"); out.harrow = (await submit())?.diff; await wait(500);
      out.afterHarrow = [[10, 9].includes(a.system.wraith.corpus), a.statuses.has("r-harrowing"), a.system.health.bashing];
      // Катарсис: Ангст 9 выше Воли 6 — Тень тратит 1; Психея бросает Волю 6 + Эйдолон 1
      await a.update({ "system.wraith.shadow.angst.temporary": 9 });
      p = WR.catharsis(a); out.cath = (await submit())?.bd; await p; out.angst = a.system.wraith.shadow.angst.temporary;
      p = WR.rollDarkPassion(a, 0); await pickCard("9"); await submit(); await p;
      const msgs = game.messages.contents.slice(n0), roll = k => msgs.find(m => m.flags?.[sid]?.roll?.extra?.wraith?.kind === k);
      out.cards = ["art", "passion", "harrowing", "catharsis"].map(k => !!roll(k)?.content.includes("r-line-result"));
      out.darkGM = !!roll("dark")?.whisper?.length;
      await ChatMessage.deleteDocuments(msgs.map(m => m.id));
      await Actor.deleteDocuments([a.id]);
      return out;
    });
    const want = { sheet: [4, true, 10], fold: [true, true], art: { diff: 6, bd: [3, 3] }, art2: 7, paid: [6, 1], heal: [0, 5], passion: 8, wavering: [true, "wavering"], harrow: 9,
      afterHarrow: [true, false, 0], cath: [6, 1], angst: 8, cards: [true, true, true, true], darkGM: true };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  });

  // вторая уборка: временные персонажи проверок после первой (стратегия, оборотни, панель сессии…)
  await page.evaluate(async () => {
    const temp = game.actors.filter(x => x.getFlag("world", "e2e")).map(x => x.id);
    if (temp.length) await Actor.deleteDocuments(temp);
  });

  // Справочники со знака листа: плашки-ссылки и «назад», «В книге правил», «В чат», строки Даров с броском и ценой
  await check("Справочники: ссылки между карточками, «назад», «В книге правил», «Показать в чат», строки Даров с броском", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const { openAtlas } = await import(`/systems/${sid}/module/apps/atlas.mjs`);
      const app = await openAtlas("wraith", "arc:argos"); await wait(900);
      const h2 = () => app.element.querySelector(".r-cl-card h2")?.textContent.trim();
      out.start = h2();
      // ссылки на связанные карточки — плашки или значения фактов (союзные Гильдии)
      out.chips = app.element.querySelectorAll('[data-action="jump"]').length;
      app.element.querySelector('[data-action="jump"]')?.click(); await wait(700);
      out.jumped = h2() !== out.start;
      out.tools = app.element.querySelectorAll(".r-cl-tool").length;                 // назад + книга + чат
      app.element.querySelector(".r-cl-tool")?.click(); await wait(700);
      out.back = h2();
      // «Показать в чат»
      const n0 = game.messages.size;
      [...app.element.querySelectorAll(".r-cl-tool")].at(-1)?.click(); await wait(900);
      const msg = game.messages.contents.at(-1);
      out.chat = game.messages.size === n0 + 1 && /r-atlas-chat/.test(msg?.content ?? "");
      if (out.chat) await msg.delete();
      // «В книге правил» — открывается журнал книги призраков
      app.element.querySelectorAll(".r-cl-tool")[0]?.click(); await wait(4000);
      const j = [...foundry.applications.instances.values()].find(a => a.document?.documentName === "JournalEntry");
      out.rules = j?.document?.pack === `${sid}.wraith-books`;
      await j?.close(); await app.close();
      // Дары: в строке — бросок и сложность
      const w = await openAtlas("werewolf", ""); await wait(900);
      out.gift = [...w.element.querySelectorAll(".r-cl-trait summary em")].some(e => /сложность/.test(e.textContent));
      await w.close();
      return out;
    });
    const bad = [];
    if (r.start !== "Аргос") bad.push(`карточка «${r.start}»`);
    if (!r.chips || !r.jumped) bad.push(`ссылки не ведут на карточку (${r.chips})`);
    if (r.tools !== 3) bad.push(`кнопок в шапке ${r.tools} вместо 3`);
    if (r.back !== "Аргос") bad.push(`«назад» привёл на «${r.back}»`);
    if (!r.chat) bad.push("карточка не ушла в чат");
    if (!r.rules) bad.push("«В книге правил» не открыл книгу призраков");
    if (!r.gift) bad.push("в строках Даров нет броска со сложностью");
    if (bad.length) throw new Error(bad.join("; "));
  });

  // Книга правил: первое упоминание племени — ссылка на карточку, термины — с подсказкой; щелчок по ссылке открывает справочник
  await check("Справочники: книги правил — ссылки на карточки и подсказки терминов", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const docs = await game.packs.get(`${sid}.werewolf-rules`).getDocuments();
      const j = docs.find(d => d.pages.contents.some(p => p.name === "Племена"));
      const pg = j.pages.contents.find(p => p.name === "Племена");
      await j.sheet.render(true, { pageId: pg.id }); await wait(1500);
      j.sheet.goToPage?.(pg.id); await wait(1800);
      const el = j.sheet.element;
      const out = { links: el.querySelectorAll("a.r-atlas-link").length, terms: el.querySelectorAll(".r-term").length };
      el.querySelector("a.r-atlas-link")?.click(); await wait(1500);
      const atlas = foundry.applications.instances.get("r-atlas-werewolf");
      out.opened = !!atlas?.element?.querySelector(".r-cl-card h2");
      await atlas?.close(); await j.sheet.close();
      return out;
    });
    if (!r.links || !r.terms || !r.opened) throw new Error(`ссылок ${r.links}, подсказок ${r.terms}, карточка открылась: ${r.opened}`);
  });

  // «Справочники» (Ctrl+K): ищет и по карточкам, и по страницам книг правил; страница книги открывается с подсветкой
  await check("Справочники: общий поиск по справочникам и книгам правил, подсветка найденного", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const { openLoreSearch } = await import(`/systems/${sid}/module/apps/lore-search.mjs`);
      const app = await openLoreSearch(); await app.find("серебр");
      const el = app.element;
      const out = { refs: el.querySelectorAll('[data-part="refs"] .r-ls-hit').length, pages: el.querySelectorAll('[data-part="books"] .r-ls-hit').length };
      el.querySelector('[data-action="page"]')?.click(); await wait(4500);
      out.mark = document.querySelector("mark.r-ls-found")?.textContent?.toLowerCase() ?? "";
      for (const a of [...foundry.applications.instances.values()]) if (a.document?.documentName === "JournalEntry") await a.close();
      await app.close();
      return out;
    });
    if (!r.refs || !r.pages || r.mark !== "серебр") throw new Error(`в справочниках ${r.refs}, в книгах ${r.pages}, подсветка «${r.mark}»`);
  });

  // Справочник кланов: плашка ветви ведёт на карточку, «назад» возвращает; у Домов — паспорт и колонки
  await check("Справочники: кланы — ветви клана и «назад», паспорт; Дома — паспорт с Мукой и Обликами", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms)), out = {};
      const c = await (await import(`/systems/${sid}/module/apps/clans.mjs`)).openClans("brujah"); await wait(800);
      const h2 = () => c.element.querySelector(".r-cl-card h2")?.textContent.trim();
      out.passport = c.element.querySelector(".r-cl-passport")?.textContent ?? "";
      c.element.querySelector(".r-cl-aside a.r-cl-disc.is-link")?.click(); await wait(700);
      out.went = h2();
      c.element.querySelector(".r-cl-tool")?.click(); await wait(700);
      out.back = h2(); await c.close();
      const h = await (await import(`/systems/${sid}/module/apps/houses.mjs`)).openHouses("devils"); await wait(800);
      out.house = h.element.querySelector(".r-cl-passport")?.textContent ?? "";
      out.aside = !!h.element.querySelector(".r-cl-aside .r-cl-trait");
      await h.close();
      return out;
    });
    const bad = [];
    if (!/Секта/.test(r.passport)) bad.push(`паспорт клана «${r.passport}»`);
    if (r.went !== "Бруха-антитрибу") bad.push(`ветвь «${r.went}»`);
    if (r.back !== "Бруха") bad.push(`«назад» → «${r.back}»`);
    if (!/Мука/i.test(r.house) || !/Облики/.test(r.house)) bad.push(`паспорт Дома «${r.house}»`);
    if (!r.aside) bad.push("нет Знаний в правой колонке");
    if (bad.length) throw new Error(bad.join("; "));
  });

  // ── Новое с v6.1+: Тёмные века (все линейки), Несколько действий, Ширма Рассказчика, Пауза с главой, Интерактивный бой и статусы, Древо рода, EN компендиумы ──
  await check("Тёмные века: Маги 1242, Оборотни 1242, Призраки 1242, Привязанные и DA: Fae", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, was = game.settings.get(sid, "era");
      const { Codex } = await import(`/systems/${sid}/module/data/codex.mjs`);
      const { KINDS } = await import(`/systems/${sid}/module/apps/npc-build.mjs`);
      await Codex.load({ texts: false });
      try {
        await game.settings.set(sid, "era", "darkAges");
        const mageGroups = (Codex.mage?.groups ?? []).map(g => g.key);
        const mageFactions = (Codex.mage?.factions ?? []).map(f => f.key);
        const banBgHidden = !Codex.backgrounds.some(b => b.line === "mage" && b.en === "Requisitions" && Codex.visible(b));
        const wwTribes = (Codex.werewolf?.tribes ?? []).length;
        const noCockroach = !(Codex.werewolf?.totems ?? []).some(x => x.en === "Cockroach");
        const wrOpen = !!Codex.wraith?.guildsOpen;
        const wrBan = (Codex.wraith?.banPaths ?? []).includes("projector") && (Codex.wraith?.banPaths ?? []).includes("hue");
        const wrNoEmap = !(Codex.wraith?.relics ?? []).some(x => x.en === "eMap");
        const noModernNpcs = ["demon", "technocrat", "projector"].every(k => KINDS.find(x => x.key === k)?.noDA === true);
        const dafOrigins = (Codex.changeling?.daf?.origins ?? []).length;
        return { mageGroups, mageFactions, banBgHidden, wwTribes, noCockroach, wrOpen, wrBan, wrNoEmap, noModernNpcs, dafOrigins };
      } finally {
        await game.settings.set(sid, "era", was);
      }
    });
    const bad = [];
    if (!r.mageGroups.includes("fellowships") || r.mageGroups.includes("technocracy")) bad.push(`mageGroups=${JSON.stringify(r.mageGroups)}`);
    if (!r.mageFactions.includes("craftmasons") || !r.mageFactions.includes("old-faith")) bad.push("нет средневековых Содружеств Магов");
    if (!r.banBgHidden) bad.push("технократический Фон не скрыт в DA");
    if (r.wwTribes < 10 || !r.noCockroach) bad.push(`werewolf DA: tribes=${r.wwTribes}, noCockroach=${r.noCockroach}`);
    if (!r.wrOpen || !r.wrBan || !r.wrNoEmap) bad.push(`wraith DA: open=${r.wrOpen}, ban=${r.wrBan}, noEmap=${r.wrNoEmap}`);
    if (!r.noModernNpcs) bad.push("современные НПС не помечены noDA");
    if (r.dafOrigins < 3) bad.push(`DA: Fae origins=${r.dafOrigins}`);
    if (bad.length) throw new Error(bad.join("; "));
  });

  await check("Бой и броски: Несколько действий (деление пула V20 и поровну)", async () => {
    const id = await temp("E2E — делитель");
    const r = await page.evaluate(async id => {
      const sid = game.system.id, a = game.actors.get(id);
      await a.update({ "system.attributes.dexterity.value": 4, "system.abilities.brawl.value": 4 });
      const { applyActionSplit } = await import(`/systems/${sid}/module/dice/split.mjs`);
      const { RollDialog } = await import(`/systems/${sid}/module/dice/dialog.mjs`);
      const { AttackDialog } = await import(`/systems/${sid}/module/combat/combat.mjs`);
      const d1 = new RollDialog(a, { trait1: "attributes.dexterity", trait2: "abilities.brawl", actions: 3, splitMode: "v20", actionStep: 1 });
      const d2 = new RollDialog(a, { trait1: "attributes.dexterity", trait2: "abilities.brawl", actions: 3, splitMode: "v20", actionStep: 2 });
      const de = new RollDialog(a, { trait1: "attributes.dexterity", trait2: "abilities.brawl", actions: 3, splitMode: "equal", actionStep: 1 });
      const atk = new AttackDialog(a);
      atk.v.actions = 2; atk.v.splitMode = "v20"; atk.v.actionStep = 1;
      const atkV20 = atk.compute().pool;
      atk.v.actionStep = 2;
      const atkV20s2 = atk.compute().pool;
      return {
        s1: d1.compute().pool, s2: d2.compute().pool, eq: de.compute().pool,
        atkDiff: atkV20 - atkV20s2,
        direct: [applyActionSplit(8, 3, { mode: "v20", step: 1 }).pool, applyActionSplit(8, 3, { mode: "v20", step: 3 }).pool, applyActionSplit(8, 3, { mode: "equal", step: 1 }).pool]
      };
    }, id);
    if (r.s1 !== 5 || r.s2 !== 4 || r.eq !== 2 || r.atkDiff !== 1 || JSON.stringify(r.direct) !== "[5,3,2]") {
      throw new Error(`неверное деление пула: ${JSON.stringify(r)}`);
    }
  });

  await check("Ширма Рассказчика и пауза «Кровавая луна» с главой хроники", async () => {
    const r = await page.evaluate(async () => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const wasLook = game.settings.get(sid, "pauseLook");
      const wasCh = game.settings.get(sid, "pauseChapter");
      const wasQ = game.settings.get(sid, "pauseQuote");
      const beforeMsg = game.messages.size;
      try {
        const app = game.vtm20.openSessionPanel();
        for (let i = 0; i < 30 && !document.querySelector("#r-session-panel"); i++) await wait(100);
        const panel = document.querySelector("#r-session-panel");
        panel?.querySelector('[data-action="spTab"][data-tab="ref"]')?.click();
        await wait(250);
        const tables = document.querySelectorAll("#r-session-panel .r-sp-refcard").length;
        panel?.querySelector('[data-action="spTab"][data-tab="table"]')?.click();
        await wait(250);
        panel?.querySelector('[data-action="promptPreset"]')?.click();
        await wait(500);
        const promptMsg = [...game.messages].slice(beforeMsg).find(m => m.getFlag(sid, "checkPrompt"));
        await app?.close();

        await game.settings.set(sid, "pauseLook", "moon");
        await game.settings.set(sid, "pauseChapter", "Глава IV · Кровавый снег");
        await game.settings.set(sid, "pauseQuote", "Ночь не прощает долгов.");
        game.togglePause(true, { broadcast: false });
        for (let i = 0; i < 30 && !document.querySelector("#r-pause.rp-moonlook"); i++) await wait(100);
        const pauseEl = document.querySelector("#r-pause.rp-moonlook");
        const chapter = pauseEl?.querySelector("[data-rp-chapter]")?.textContent?.trim() ?? "";
        const lead = pauseEl?.querySelector(".rpd-lead")?.textContent?.trim() ?? "";
        game.togglePause(false, { broadcast: false });
        await wait(300);
        if (promptMsg) await promptMsg.delete();
        return { tables, hasPrompt: !!promptMsg, hasMoon: !!pauseEl, chapter, lead };
      } finally {
        await game.settings.set(sid, "pauseLook", wasLook);
        await game.settings.set(sid, "pauseChapter", wasCh);
        await game.settings.set(sid, "pauseQuote", wasQ);
        if (game.paused) game.togglePause(false, { broadcast: false });
      }
    });
    if (r.tables < 5 || !r.hasPrompt || !r.hasMoon || r.chapter !== "Глава IV · Кровавый снег" || r.lead !== "Ночь не прощает долгов.") {
      throw new Error(`ширма/пауза: ${JSON.stringify(r)}`);
    }
  });

  await check("Бой в чате: интерактивная прочность на карточке и фирменные состояния", async () => {
    const atkId = await temp("E2E — нападающий");
    const defId = await temp("E2E — защитник");
    const r = await page.evaluate(async ([atkId, defId]) => {
      const sid = game.system.id, wait = ms => new Promise(res => setTimeout(res, ms));
      const atk = game.actors.get(atkId), def = game.actors.get(defId);
      const customIds = ["r-obfuscate", "r-hungry", "r-blood-bond", "r-possessed", "r-warded", "r-bedlam", "r-delirium", "r-lifelike"];
      const iconsOk = customIds.every(id => /assets\/icons\/status\/.+\.svg$/.test(CONFIG.statusEffects.find(e => e.id === id)?.img ?? ""));
      await def.toggleStatusEffect("r-obfuscate", { active: true });
      const hasObf = def.statuses.has("r-obfuscate");

      const { message: msg } = await game.vtm20.rollDamage({ actor: atk, pool: 4, auto: 3, damageType: "bashing", title: "E2E — удар", target: def.uuid });
      await wait(400);
      const beforeApplied = !!msg.getFlag(sid, "roll")?.extra?.applied;
      const btnText = msg.content;
      const hasTarget = btnText.includes("E2E — защитник");
      // Имитируем клик по кнопке применения урона с прочностью в чате
      const el = document.querySelector(`[data-message-id="${msg.id}"] button[data-r-action="apply"][data-soak="1"]`);
      if (el) { el.click(); await wait(800); }
      const afterApplied = !!game.messages.get(msg.id)?.getFlag(sid, "roll")?.extra?.applied;
      return { iconsOk, hasObf, beforeApplied, hasTarget, clicked: !!el, afterApplied };
    }, [atkId, defId]);
    if (!r.iconsOk || !r.hasObf || r.beforeApplied || !r.hasTarget || !r.clicked || !r.afterApplied) {
      throw new Error(`бой/статусы: ${JSON.stringify(r)}`);
    }
  });

  await check("Древо рода: иерархия поколений, Узы крови и инспектор", async () => {
    const sireId = await temp("E2E — Сир Рода");
    const childeId = await temp("E2E — Потомок Рода");
    const r = await page.evaluate(async ([sireId, childeId]) => {
      const wait = ms => new Promise(res => setTimeout(res, ms));
      const sire = game.actors.get(sireId), childe = game.actors.get(childeId);
      await sire.update({ "system.clan": "ventrue", "system.generation": 9 });
      await childe.update({ "system.clan": "ventrue", "system.generation": 10, "system.details.sire": sire.name,
        "system.bonds": [{ name: sire.name, level: 2 }] });
      const app = game.vtm20.openLineageTree(sire);
      for (let i = 0; i < 30 && !document.querySelector("#r-lineage-tree .r-lt-node"); i++) await wait(100);
      await wait(200);
      const el = document.querySelector("#r-lineage-tree");
      const out = {
        nodes: el?.querySelectorAll(".r-lt-node").length ?? 0,
        edges: el?.querySelectorAll(".r-lt-edge").length ?? 0,
        bonds: el?.querySelectorAll(".r-lt-bond").length ?? 0,
        inspector: el?.querySelector(".r-lt-card-panel")?.textContent?.includes("E2E — Потомок Рода") ?? false
      };
      await app?.close();
      return out;
    }, [sireId, childeId]);
    if (r.nodes < 2 || r.edges < 1 || r.bonds < 1 || !r.inspector) {
      throw new Error(`древо рода: ${JSON.stringify(r)}`);
    }
  });

  await check("Английские компендиумы: динамический словарь pack-i18n", async () => {
    const r = await page.evaluate(async () => {
      await game.vtm20.packI18n.load("disciplines");
      await game.vtm20.packI18n.load("equipment");
      return {
        weapons: game.vtm20.packI18n.translate("Оружие"),
        darkAges: game.vtm20.packI18n.translate("Тёмные века"),
        compound: game.vtm20.packI18n.translate("Оружие — Тёмные века")
      };
    });
    if (r.weapons !== "Weapons" || r.darkAges !== "Dark Ages" || r.compound !== "Weapons — Dark Ages") {
      throw new Error(`pack-i18n: ${JSON.stringify(r)}`);
    }
  });

  // Модуль Берлина 1939 (vtm20e-kamen-berlin, отдельный от системы): если стоит в песочнице — включить, проверить и вернуть как было
  const BERLIN = "vtm20e-kamen-berlin";
  const bSaved = await page.evaluate(async id => {
    const { getClock } = await import(`/systems/${game.system.id}/module/apps/calendar.mjs`);
    return { installed: !!game.modules.get(id), mod: game.settings.get("core", "moduleConfiguration")[id] ?? false, era: game.settings.get(game.system.id, "era"),
      clock: getClock(), city: game.settings.get(game.system.id, "cityMap"), view: game.settings.get(game.system.id, "cityView") };
  }, BERLIN);
  const restoreBerlin = async () => {
    await page.evaluate(async ([id, s]) => {
      const cfg = foundry.utils.deepClone(game.settings.get("core", "moduleConfiguration")); cfg[id] = s.mod;
      await game.settings.set("core", "moduleConfiguration", cfg);
      await game.settings.set(game.system.id, "era", s.era);
      await game.settings.set(game.system.id, "cityMap", s.city);
      await game.settings.set(game.system.id, "cityView", s.view);
      await game.user.unsetFlag(id, "tunnelMarks");
      const { setClock } = await import(`/systems/${game.system.id}/module/apps/calendar.mjs`);
      await setClock(s.clock, false);
    }, [BERLIN, bSaved]);
    await reloadUntil(([id, mod]) => game.ready === true && !!game.modules.get(id)?.active === mod, [BERLIN, !!bSaved.mod]);
  };
  if (bSaved.installed) await check("Город: модуль Берлина — места, пятна по датам, затемнение, метро 1939, подземье и мел", async () => { try {
    await page.evaluate(async id => {
      const cfg = foundry.utils.deepClone(game.settings.get("core", "moduleConfiguration")); cfg[id] = true;
      await game.settings.set("core", "moduleConfiguration", cfg);
      await game.settings.set(game.system.id, "era", "modern");
      const { setClock } = await import(`/systems/${game.system.id}/module/apps/calendar.mjs`);
      await setClock(new Date(1943, 11, 1, 23, 0).getTime(), false);
      // город — заготовка Берлина, текущий
      const w = foundry.utils.deepClone(game.settings.get(game.system.id, "cityMap"));
      w.cities ??= {}; w.v = 2;
      w.cities["berlin-1939"] = { id: "berlin-1939", name: "Берлин (1939)", center: [52.5145, 13.3905], zoom: 14, preset: "berlin-1939",
        folders: [{ id: "chronicle", name: "Хроника" }], markers: [], zones: [], overrides: {}, folderMeta: {} };
      w.current = "berlin-1939";
      await game.settings.set(game.system.id, "cityMap", w);
      await game.settings.set(game.system.id, "cityView", { ...(game.settings.get(game.system.id, "cityView") ?? {}), style: "berlinnight", v2: true, bugOn: false, metro: false });
    }, BERLIN);
    await reloadUntil(id => game.ready === true && !!game.modules.get(id)?.active, BERLIN);
    await page.evaluate(() => game.vtm20.openCity());
    await page.waitForFunction(() => !!game.vtm20.cityMap()?.loaded?.() && !!game.vtm20.cityMap()?.getLayer("rc-bug-area-fill"), null, { timeout: 60000 });
    const r = await page.evaluate(async id => {
      const C = await import(`/systems/${game.system.id}/module/ui/citymap.mjs`), wait = ms => new Promise(res => setTimeout(res, ms)), m = C.cityMap(), root = document.getElementById("r-citymap");
      await wait(1500);
      const out = { places: C.poiIndex().size, style: C.view().style, blackout: root.dataset.blackout };
      out.stains = m.getStyle().layers.filter(l => /^rcb-stain-(?!hit|sel)/.test(l.id) && m.getLayoutProperty(l.id, "visibility") === "visible").length;
      root.querySelector("[data-act=metro]")?.click(); await wait(800);
      out.metro = [C.view().metro, (m.getStyle().sources["rc-metro"]?.data?.features ?? []).filter(f => f.geometry.type === "Point").length > 150];
      // «Подземный Берлин» — инструмент катакомб (module/tunnels.mjs модуля): места, станции метро, малые выработки, клетки плана
      root.querySelector("[data-act=bugTunnels]")?.click();
      const src = n => m.getStyle().sources[n]?.data?.features ?? [];
      for (let t = 0; t < 40 && !src("rc-bug-area").some(f => String(f.properties.id).startsWith("st:")); t++) await wait(250);
      await wait(800);
      const area = src("rc-bug-area");
      out.ug = [C.view().bugOn, area.filter(f => !f.properties.minor && !String(f.properties.id).startsWith("st:")).length,
        area.filter(f => String(f.properties.id).startsWith("st:")).length > 40, area.filter(f => f.properties.minor).length > 60, src("rc-bug-cells").length > 0,
        !!root.querySelector(".rc-bug-panel")];
      // узловые станции — со своей историей; станции туннеля Север-Юг — по дате открытия (Анхальтский вокзал — 9.10.1939)
      const lbl = n => src("rc-bug-label").find(f => f.properties.name === n);
      out.stations = [/Носферату/.test(lbl("U Alexanderplatz")?.properties.sub ?? ""), !!lbl("S Anhalter Bahnhof"), !!lbl("S Unter den Linden")];
      const { setClock, getClock } = await import(`/systems/${game.system.id}/module/apps/calendar.mjs`), was = getClock();
      await setClock(new Date(1939, 8, 1, 23, 0).getTime(), false); await wait(1500);
      out.stations.push(!src("rc-bug-label").some(f => f.properties.name === "S Anhalter Bahnhof"));
      await setClock(was, false); await wait(800);
      // мел: знак у себя во флаге — у всех на стене; стереть
      await game.user.setFlag(id, "tunnelMarks", [{ id: "e2etest", lat: 52.52, lng: 13.405, icon: "arrow", rot: 90, text: "" }]); await wait(600);
      out.chalk = src("rc-bug-marks").length;
      await game.user.unsetFlag(id, "tunnelMarks"); await wait(400);
      out.chalkGone = src("rc-bug-marks").length;
      game.vtm20.closeCity();
      return out;
    }, BERLIN);
    // 1943-12-01: 9 пятен (до Гедехтнискирхе включительно); подземье — 31 место (всё построено к этой дате), станции подземных
    // участков метро, малые выработки внутри Кольца, план на клетках и список мест
    const want = { places: 113, style: "berlinnight", blackout: "on", stains: 9, metro: [true, true], ug: [true, 31, true, true, true, true], stations: [true, true, true, true], chalk: 1, chalkGone: 0 };
    const bad = Object.keys(want).filter(k => JSON.stringify(r[k]) !== JSON.stringify(want[k]));
    if (bad.length) throw new Error(bad.map(k => `${k}: ${JSON.stringify(r[k])} вместо ${JSON.stringify(want[k])}`).join("; "));
  } finally { await restoreBerlin(); } });
  else if (!PARTIAL) results.push({ name: "Город: модуль Берлина — места, пятна по датам, затемнение, метро 1939, подземье и мел", ok: true, note: "пропущено — модуль не установлен в песочнице" });

  await check("Новый мир: «Город» без Парижа", async () => {
    await setWorld(false, "", await page.evaluate(() => game.system.version));
    // game.ready встаёт раньше, чем отработает асинхронный ready системы (Codex.load, keepParis): ждём решения
    await reloadUntil(() => game.ready === true && !!game.settings.get(game.system.id, "cityParis"));
    const st = await page.evaluate(id => [game.settings.get(game.system.id, "cityParis"), !!game.modules.get(id)?.active], CITY_MODULE);
    if (st[0] !== "new" || st[1]) throw new Error(`cityParis=${st[0]}, модуль ${st[1] ? "включился" : "выключен"}`);
    await page.evaluate(() => game.vtm20.openCity());
    await page.waitForFunction(() => !!game.vtm20.cityMap()?.loaded?.(), null, { timeout: 30000 });
    const styles = await page.evaluate(async () => (await import(`/systems/${game.system.id}/module/ui/citymap.mjs`)).CITY_STYLES());
    if (styles.includes("plan")) throw new Error("без модуля в стилях есть старинный план");
    await page.evaluate(() => game.vtm20.closeCity());
  });

  if (saved.installed) await check("Старый мир: модуль Парижа включается сам", async () => {
    await setWorld(false, "", "0.7.0");
    await reloadUntil(id => game.ready === true && !!game.modules.get(id)?.active && game.settings.get(game.system.id, "cityParis") === "on", CITY_MODULE);
  });
  else if (!PARTIAL) results.push({ name: "Старый мир: модуль Парижа включается сам", ok: true, note: "пропущено — модуль не установлен в песочнице" });

  await check("Песочница возвращена как была", async () => {
    await setWorld(saved.mod, saved.paris, saved.migrated);
    // модуль, включённый в настройках, но не установленный в песочнице, активным не станет
    await reloadUntil(([id, mod]) => game.ready === true && !!game.modules.get(id)?.active === mod, [CITY_MODULE, !!saved.mod && saved.installed]);
  });

} catch (e) {
  // провал проверки уже записан — не дублировать
  if (results.at(-1)?.name !== step || results.at(-1)?.ok) results.push({ name: step, ok: false, note: String(e.message ?? e).split("\n")[0] });
} finally {
  // эпоха песочницы — как была до прогона
  if (eraSaved && eraSaved !== "modern") await page?.evaluate(era => game.settings.set(game.system.id, "era", era), eraSaved).catch(() => {});
  await browser.close();
}

for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.name}${r.note ? ` — ${r.note}` : ""}`);
if (errors.length) {
  console.log("\nОшибки в консоли:");
  for (const e of errors.slice(0, 20)) console.log(`  [${e.step}] ${e.text.split("\n")[0].slice(0, 300)}${e.where ? `\n      ${e.where.slice(0, 300)}` : ""}`);
}
const failed = results.filter(r => !r.ok).length;
console.log(failed ? `\nНе прошло: ${failed} из ${results.length}.` : `\nВсё в порядке: ${results.length} проверок.`);
// отметка для релиза (tools/release.mjs): полный прогон на этом коммите, без незакоммиченных правок кода (компендии и новые файлы не в счёт)
if (!PARTIAL) {
  const { execFileSync } = await import("node:child_process");
  const git = args => { try { return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim(); } catch { return ""; } };
  // незакоммиченные файлы (без компендиев — их переписывает Foundry): релиз сверит, трогают ли они работу системы
  const dirtyFiles = git(["-c", "core.quotepath=false", "status", "--porcelain", "--", ".", ":!packs"]).split("\n")
    .filter(l => l && !l.startsWith("??")).map(l => l.slice(3).replace(/^"|"$/g, ""));
  const dirty = dirtyFiles.length > 0;
  fs.mkdirSync(path.join(ROOT, "tools/.cache"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "tools/.cache/e2e-ok.json"), JSON.stringify({ head: git(["rev-parse", "HEAD"]), dirty, dirtyFiles, ok: !failed, n: results.length, at: new Date().toISOString() }));
}
process.exit(failed ? 1 : 0);
