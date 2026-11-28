// module/apps/path-shift.mjs
// Переход с Человечности на Путь Просветления в игре (V20, гл. 7, «Переход с Человечности на Путь»):
// условия — Человечность ≤ 3 и заменяемые Добродетели (Совесть и/или Самоконтроль) = 1; наставник с этого Пути,
// не меньше года обучения и испытание с чудовищным поступком — их отмечает рассказчик. Проверка Воли: сложность 8 при
// Человечности 3, 7 при 2, 6 при 1, Воля на автоуспех запрещена. Успех — Путь 1 (3+ успеха — Путь 2), новые Добродетели по 1;
// неудача — −1 Человечность, повторить через месяц; провал — повторить только через год; 0 — Зверь победил.

import { VTM20 } from "../config.mjs";
import { Codex } from "../data/codex.mjs";
import { RollDialog } from "../dice/dialog.mjs";

const t = (k, d) => d ? game.i18n.format(`VTM20.PathShift.${k}`, d) : game.i18n.localize(`VTM20.PathShift.${k}`);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const V = k => game.i18n.localize(VTM20.virtues[k]?.label ?? k);

/** Что мешает перейти на этот Путь (Человечность и заменяемые Добродетели), пустой список — можно. */
export function pathBlockers(actor, path) {
  const s = actor.system, out = [];
  if ((s.morality?.value ?? 10) > 3) out.push(t("NeedHumanity", { n: s.morality.value }));
  if (path.virtues.includes("conviction") && s.virtues.conscience.value !== 1) out.push(t("NeedVirtue", { v: V("conscience"), n: s.virtues.conscience.value }));
  if (path.virtues.includes("instinct") && s.virtues.selfControl.value !== 1) out.push(t("NeedVirtue", { v: V("selfControl"), n: s.virtues.selfControl.value }));
  return out;
}

/** Переход: без key — библиотека Путей (этика и грехи каждого), с key — условия и проверка Воли для этого Пути. */
export async function openPathShift(actor, key = "") {
  if (VTM20.isDarkAges()) return openRoadChange(actor, key);
  const s = actor.system;
  if (!actor.isVampire || (s.morality?.path ?? "humanity") !== "humanity") return ui.notifications.warn(t("OnlyHumanity"));
  if (!key) return (await import("./library.mjs")).openLibrary({ actor, kind: "moralPath", mode: "shift" });
  const path = Codex.path(key);
  if (!path || key === "humanity") return;
  const h = s.morality.value, diff = h >= 3 ? 8 : h === 2 ? 7 : 6;
  const story = ["mentor", "year", "trial"];
  const content = `<div class="r-form r-pathshift">
    <div class="r-pathshift-path"><b>${esc(path.name)}</b><span>${path.virtues.map(V).join(" · ")}${path.bearing ? ` · ${esc(path.bearing)}` : ""}</span>
      <a data-repick><i class="fa-solid fa-book-open"></i> ${t("Other")}</a></div>
    <p>${t("Lead", { n: h, d: diff })}</p>
    <p class="r-note" data-why></p>
    <fieldset class="r-pathshift-story"><legend>${t("Story")}</legend>
      ${story.map(k => `<label class="r-check"><input type="checkbox" name="${k}"> ${t(`Cond.${k}`)}</label>`).join("")}</fieldset>
  </div>`;
  const ok = await foundry.applications.api.DialogV2.wait({
    window: { title: t("Title", { name: actor.name }), icon: "fa-solid fa-route" }, classes: ["vtm20", "r-dialog"], position: { width: 520 }, rejectClose: false, content,
    buttons: [{ action: "roll", label: t("Roll", { d: diff }), icon: "fa-solid fa-dice-d10", default: true }, { action: "cancel", label: game.i18n.localize("VTM20.Common.Cancel") }],
    render: (ev, dlg) => {
      const root = dlg.element, why = root.querySelector("[data-why]"), btn = root.querySelector("button[data-action=roll]");
      root.querySelector("[data-repick]")?.addEventListener("click", () => { dlg.close(); openPathShift(actor); });
      const upd = () => {
        const b = pathBlockers(actor, path), done = story.every(k => root.querySelector(`input[name=${k}]`).checked);
        why.innerHTML = b.length ? `<i class="fa-solid fa-ban"></i> ${b.map(esc).join("<br>")}` : esc(t("Ready"));
        btn.disabled = !!b.length || !done;
      };
      root.addEventListener("change", upd); upd();
    }
  });
  if (ok !== "roll") return null;
  return RollDialog.prompt(actor, { title: t("RollTitle", { path: path.name }), trait1: "willpower.permanent", reflexive: true, difficulty: diff, noWillpower: true, lockTraits: true,
    diffNote: `<i class="fa-solid fa-route"></i> ${esc(t("RollNote"))}`, onRolled: res => settle(actor, path, res) });
}

/* ── Тёмные века: смена Дороги (V20 Dark Ages, гл. 3 «Смена Дороги», с. 112; «Пути», с. 114) ──────────────────
   Шаг 1 — ослабить Добродетели: если у новой Дороги другая Добродетель (Совесть ↔ Убеждённость, Самоконтроль ↔ Инстинкт),
   старая должна дойти до 1 (грехами, теряя точки Добродетели вместо Дороги). Шаг 2 — сбиться с пути: старая Дорога — 1.
   Шаг 3 — момент истины (и наставник с новой Дороги): продолжительный бросок Воли — каждый бросок стоит пункт Воли,
   кубиков — постоянная Воля, сложность — 10 минус сумма оставшихся Добродетелей, нужно 10 успехов. Неудачный бросок
   не прерывает; кончилась Воля — Дорога падает до 0, персонаж потерян для Зверя; провал — ещё пункт Воли. Первая точка
   новой Дороги бесплатна; сменивший Дорогу — Отступник.
   Путь своей же Дороги (поле road у пути) — в любой момент истины, тот же бросок, но нужно 5 успехов; неудачный бросок —
   −1 точка Дороги, провал — −2 (поэтому потерять себя целиком почти невозможно). */

/** Дорога, к которой относится запись: у пути — его Дорога (поле road — имя Дороги), у Дороги — она сама. По имени:
    у Дороги Небес и Дороги Крови по две записи (разные издания), а путь хранит только имя. */
const family = p => p?.road ?? p?.name;

/** Что мешает сменить Дорогу (пусто — можно бросать). Путь своей Дороги — без условий. */
export function roadBlockers(actor, from, to) {
  if (family(from) === family(to)) return [];
  const s = actor.system, out = [];
  if ((s.morality?.value ?? 0) > 1) out.push(t("Road.NeedRating", { n: s.morality.value }));
  // слоты Добродетелей: первая — Совесть/Убеждённость, вторая — Самоконтроль/Инстинкт (как на листе)
  [["conscience", 0], ["selfControl", 1]].forEach(([slot, i]) => {
    if (from.virtues?.[i] !== to.virtues?.[i] && s.virtues[slot].value !== 1)
      out.push(t("NeedVirtue", { v: V(from.virtues?.[i] ?? slot), n: s.virtues[slot].value }));
  });
  return out;
}

async function openRoadChange(actor, key) {
  const s = actor.system;
  if (!actor.isVampire) return ui.notifications.warn(t("Road.OnlyVampire"));
  if (!key) return (await import("./library.mjs")).openLibrary({ actor, kind: "moralPath", mode: "shift" });
  const from = Codex.path(s.morality?.path ?? "humanity") ?? Codex.path("humanity"), to = Codex.path(key);
  if (!to || to.key === from?.key) return;
  const toPath = family(from) === family(to), need = toPath ? 5 : 10;
  const virt = () => (s.virtues.conscience.value ?? 0) + (s.virtues.selfControl.value ?? 0) + (s.virtues.courage.value ?? 0);
  const diff = Math.clamp(10 - virt(), 2, 10);
  const story = toPath ? ["truth"] : ["mentor", "truth"];
  const content = `<div class="r-form r-pathshift">
    <div class="r-pathshift-path"><b>${esc(to.name)}</b><span>${(to.virtues ?? []).map(V).join(" · ")}${to.bearing ? ` · ${esc(to.bearing)}` : ""}</span>
      <a data-repick><i class="fa-solid fa-book-open"></i> ${t("Other")}</a></div>
    <p>${t(toPath ? "Road.PathLead" : "Road.Lead", { from: esc(from?.name ?? ""), n: s.morality.value, d: diff, need })}</p>
    <p class="r-note" data-why></p>
    <fieldset class="r-pathshift-story"><legend>${t("Story")}</legend>
      ${story.map(k => `<label class="r-check"><input type="checkbox" name="${k}"> ${t(`Road.Cond.${k}`)}</label>`).join("")}</fieldset>
  </div>`;
  const ok = await foundry.applications.api.DialogV2.wait({
    window: { title: t("Road.Title", { name: actor.name }), icon: "fa-solid fa-route" }, classes: ["vtm20", "r-dialog"], position: { width: 540 }, rejectClose: false, content,
    buttons: [{ action: "go", label: t("Road.Start", { d: diff, need }), icon: "fa-solid fa-dice-d10", default: true }, { action: "cancel", label: game.i18n.localize("VTM20.Common.Cancel") }],
    render: (ev, dlg) => {
      const root = dlg.element, why = root.querySelector("[data-why]"), btn = root.querySelector("button[data-action=go]");
      root.querySelector("[data-repick]")?.addEventListener("click", () => { dlg.close(); openRoadChange(actor, ""); });
      const upd = () => {
        const b = roadBlockers(actor, from, to), done = story.every(k => root.querySelector(`input[name=${k}]`).checked);
        why.innerHTML = b.length ? `<i class="fa-solid fa-ban"></i> ${b.map(esc).join("<br>")}` : esc(t("Ready"));
        btn.disabled = !!b.length || !done;
      };
      root.addEventListener("change", upd); upd();
    }
  });
  if (ok !== "go") return null;
  return rollRoadChange(actor, from, to, { diff, need, toPath });
}

/** Продолжительный бросок Воли момента истины: по броску за пункт Воли, пока не набрано нужное или не кончилась Воля. */
async function rollRoadChange(actor, from, to, { diff, need, toPath }) {
  const { rollPool } = await import("../dice/roll.mjs");
  const say = (html, warn = false) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="r-notice ${warn ? "is-warn" : ""}"><i class="fa-solid fa-route"></i> ${html}</div>` });
  const name = esc(actor.name);
  let total = 0, rolls = 0;
  for (;;) {
    const s = actor.system;
    const act = await foundry.applications.api.DialogV2.wait({
      window: { title: t("Road.RollTitle", { path: to.name }), icon: "fa-solid fa-route" }, classes: ["vtm20", "r-dialog"], position: { width: 460 }, rejectClose: false,
      content: `<div class="r-form r-pathshift"><p>${t("Road.Progress", { got: total, need, d: diff, w: s.willpower.temporary, pool: s.willpower.permanent })}</p>
        <p class="r-note">${t(toPath ? "Road.PathNote" : "Road.RoadNote")}</p></div>`,
      buttons: [{ action: "roll", label: t("Road.RollBtn"), icon: "fa-solid fa-dice-d10", default: true }, { action: "stop", label: t("Road.Stop") }]
    });
    if (act !== "roll") return say(t("Road.Stopped", { name, got: total, need }));
    // Воля кончилась: смена Дороги — Зверь берёт своё; путь своей Дороги — попытка просто не удалась
    if (s.willpower.temporary < 1) {
      if (toPath) return say(t("Road.PathOut", { name }), true);
      await actor.update({ "system.morality.value": 0 });
      return say(`${t("Road.Beast", { name })}<br>${game.i18n.localize("VTM20.Degen.Beast")}`, true);
    }
    if (!(await actor.spendWillpower(1))) return null;
    rolls++;
    const res = await rollPool({ actor, pool: s.willpower.permanent, difficulty: diff, title: t("Road.RollTitle", { path: to.name }),
      subtitle: t("Road.RollSub", { n: rolls, got: total, need }) });
    if (res?.outcome === "botch") {
      if (actor.system.willpower.temporary > 0) await actor.update({ "system.willpower.temporary": actor.system.willpower.temporary - 1 });
      if (toPath) { const n = Math.max(0, actor.system.morality.value - 2); await actor.update({ "system.morality.value": n }); await say(t("Road.PathBotch", { name, n }), true); }
      else await say(t("Road.Botch", { name }), true);
      continue;
    }
    if (!(res?.successes > 0)) {
      if (toPath) { const n = Math.max(0, actor.system.morality.value - 1); await actor.update({ "system.morality.value": n }); await say(t("Road.PathFail", { name, n }), true); }
      continue;
    }
    total += res.successes;
    if (total < need) continue;
    // удалось: смена Дороги — новая Дорога 1 (первая точка бесплатна), Отступник; путь своей Дороги — точки сохраняются
    const upd = { "system.morality.path": to.key };
    if (!toPath) upd["system.morality.value"] = 1;
    await actor.update(upd);
    return say(t(toPath ? "Road.PathDone" : "Road.Done", { name, path: esc(to.name), from: esc(from?.name ?? ""), n: actor.system.morality.value }));
  }
}

export async function settle(actor, path, res) {
  const say = (html, warn = false) => ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="r-notice ${warn ? "is-warn" : ""}"><i class="fa-solid fa-route"></i> ${html}</div>` });
  const name = esc(actor.name);
  if (res?.outcome === "botch") return say(t("Botch", { name }), true);
  if (!(res?.successes > 0)) {
    const n = Math.max(0, actor.system.morality.value - 1);
    await actor.update({ "system.morality.value": n });
    return say(`${t("Fail", { name, n })}${n === 0 ? `<br>${game.i18n.localize("VTM20.Degen.Beast")}` : ""}`, true);
  }
  // успех: Путь 1 (3+ успеха — 2), новые Добродетели — по 1 (Смелость остаётся)
  const value = res.successes >= 3 ? 2 : 1, upd = { "system.morality.path": path.key, "system.morality.value": value };
  if (path.virtues.includes("conviction")) upd["system.virtues.conscience.value"] = 1;
  if (path.virtues.includes("instinct")) upd["system.virtues.selfControl.value"] = 1;
  await actor.update(upd);
  return say(t("Done", { name, path: esc(path.name), n: value }));
}
