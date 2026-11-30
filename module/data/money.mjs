// module/data/money.mjs
// Деньги персонажа: монета (сумма в основной единице валюты) и, в 1789-м, ассигнаты.
//
// Ливр старого режима делится по-каролингски: 1 ливр = 20 су = 240 денье; сумма хранится
// в ливрах и округляется до денье, показывается «12 л. 8 с. 9 д.». Ассигнаты — бумага
// с номиналом в ливрах: держатся отдельно, а в монету переводятся по курсу, который
// задаёт рассказчик (настройка мира «Курс ассигната», % от номинала) — книги курса не дают.
// Валюта мира — настройка «Валюта»; «по эпохе» — ливры в 1789-м, доллары в наше время.

import { VTM20, SYSTEM_ID } from "../config.mjs";

const esc = x => foundry.utils.escapeHTML(String(x ?? ""));
const L = (k, d) => d ? game.i18n.format(`VTM20.Money.${k}`, d) : game.i18n.localize(`VTM20.Money.${k}`);

/** Монеты валюты мира в порядке от крупной к мелкой; value — сколько в монете самых мелких (у мелкой — 1). */
export function normUnits(units) {
  const list = (units ?? []).filter(u => u?.name && Number(u.value) > 0)
    .map(u => ({ key: u.key || u.name, name: String(u.name), short: String(u.short || u.name), metal: ["gold", "silver", "copper", "other"].includes(u.metal) ? u.metal : "other", value: Number(u.value) }));
  if (!list.length) return [];
  const min = Math.min(...list.map(u => u.value));
  return list.map(u => ({ ...u, value: u.value / min })).sort((a, b) => b.value - a.value);
}

/** Валюты мира, заведённые рассказчиком (настройка customCurrencies, окно «Валюты мира»):
 *  { ключ: { label, symbol, custom, units? } }; units — набор монет, которые размениваются друг на друга. */
export function customCurrencies() {
  let list = [];
  try { list = game.settings.get(SYSTEM_ID, "customCurrencies") ?? []; } catch { list = []; }
  return Object.fromEntries(list.filter(c => c?.key && c.label).map(c => {
    const units = normUnits(c.units);
    return [c.key, { label: c.label, symbol: c.symbol || units[0]?.short || c.label, custom: true, ...(units.length > 1 ? { units } : {}) }];
  }));
}
/** Монеты валюты (только у валюты мира с набором монет), иначе null. */
export const unitsOf = cur => customCurrencies()[cur]?.units ?? null;
const topValue = units => units[0].value;

/** Разложить сумму (в крупной монете) на монеты — сколько каких, от крупной (жадно). */
export function splitUnits(amount, units) {
  let v = Math.round((Number(amount) || 0) * topValue(units));
  const out = {};
  for (const u of units) { out[u.key] = Math.floor(v / u.value); v -= out[u.key] * u.value; }
  return out;
}
const unitsTotal = (p, units) => units.reduce((sum, u) => sum + (p[u.key] || 0) * u.value, 0);   // в самых мелких
/** Монеты кошелька в валюте мира; старый кошелёк без монет — разложить сумму. */
function piecesOf(m, units) {
  const p = m?.pieces ?? {};
  const has = units.some(u => (p[u.key] || 0) > 0);
  return has || !(m?.amount > 0) ? Object.fromEntries(units.map(u => [u.key, p[u.key] || 0])) : splitUnits(m.amount, units);
}
/** Заплатить v самых мелких: сперва мелочь, потом крупнее; сдача — мелкими монетами. null — не хватает. */
function payUnits(p, v, units) {
  v = Math.round(v);
  if (v > unitsTotal(p, units)) return null;
  const out = { ...p };
  for (const u of [...units].reverse()) {
    if (v <= 0) break;
    const use = Math.min(out[u.key] || 0, Math.ceil(v / u.value));
    out[u.key] = (out[u.key] || 0) - use; v -= use * u.value;
  }
  if (v < 0) { let back = -v; for (const u of units) { const n = Math.floor(back / u.value); if (n) { out[u.key] = (out[u.key] || 0) + n; back -= n * u.value; } } }
  return out;
}
const pieceUpdate = (p, units) => ({ "system.money.pieces": p, "system.money.amount": unitsTotal(p, units) / topValue(units) });
/** «1 рубль = 200 денег · 1 алтын = 6 денег» — подсказка размена. */
export function unitsRate(units) {
  const low = units.at(-1);
  return units.slice(0, -1).map(u => `1 ${u.short} = ${+u.value.toFixed(2)} ${low.short}`).join(" · ");
}
/** Все валюты: встроенные и валюты мира. */
export const allCurrencies = () => ({ ...VTM20.currencies, ...customCurrencies() });

/** Валюта хроники: из настройки или по эпохе. */
export function worldCurrency() {
  const c = game.settings.get(SYSTEM_ID, "currency");
  if (allCurrencies()[c]) return c;
  return ["revolution", "darkAges"].includes(game.settings.get(SYSTEM_ID, "era")) ? "livre" : "dollar";
}

/** Валюта персонажа (своя или хроники). */
export const currencyOf = actor => {
  const c = actor?.system?.money?.currency;
  return allCurrencies()[c] ? c : worldCurrency();
};

/** Курс ассигната: доля номинала, которую дают монетой (0…1). */
export const assignatRate = () => Math.clamp(Number(game.settings.get(SYSTEM_ID, "assignatRate")) || 0, 0, 100) / 100;

/** Округлить сумму до мельчайшей монеты валюты (денье, цент, копейка, монета валюты мира). */
export function roundMoney(amount, cur) {
  const units = unitsOf(cur);
  const step = units ? topValue(units) : allCurrencies()[cur]?.lsd ? 240 : 100;
  return Math.round((Number(amount) || 0) * step) / step;
}

/** Ливры, су, денье из суммы в ливрах. */
function toLsd(amount) {
  const total = Math.round((Number(amount) || 0) * 240);
  return { l: Math.floor(total / 240), s: Math.floor((total % 240) / 12), d: total % 12 };
}

/** Сумма с единицами: «12 л. 8 с. 9 д.», «$ 1 250». */
export function fmtMoney(amount, cur = worldCurrency()) {
  const c = allCurrencies()[cur] ?? VTM20.currencies.dollar;
  const lang = game.i18n.lang;
  if (c.lsd) {
    const { l, s, d } = toLsd(amount);
    const parts = [l && `${l.toLocaleString(lang)} ${L("L")}`, s && `${s} ${L("S")}`, d && `${d} ${L("D")}`].filter(Boolean);
    return parts.length ? parts.join(" ") : `0 ${L("L")}`;
  }
  if (c.units) {
    const p = splitUnits(amount, c.units);
    const parts = c.units.filter(u => p[u.key]).map(u => `${p[u.key].toLocaleString(lang)} ${u.short}`);
    return parts.length ? parts.join(" ") : `0 ${c.units.at(-1).short}`;
  }
  const n = Number(amount) || 0;
  return `${c.symbol} ${n.toLocaleString(lang, { maximumFractionDigits: Number.isInteger(n) ? 0 : 2 })}`;
}


/** Монеты кошелька (ливры, су, денье); старый кошелёк без монет — по сумме. */
function coinsOf(m) {
  const c = m?.coins ?? {};
  const has = (c.l || 0) + (c.s || 0) + (c.d || 0) > 0;
  return has || !(m?.amount > 0) ? { l: c.l || 0, s: c.s || 0, d: c.d || 0 } : toLsd(m.amount);
}
const value = c => c.l + c.s / 20 + c.d / 240;
const add = (a, b) => ({ l: a.l + b.l, s: a.s + b.s, d: a.d + b.d });

/**
 * Заплатить столько-то денье: сперва денье, потом су, потом ливры; размен — только когда без него не обойтись
 * (сдача — су и денье). null — не хватает.
 */
function payCoins(c, deniers) {
  let { l, s, d } = c, v = Math.round(deniers);
  if (v > l * 240 + s * 12 + d) return null;
  const useD = Math.min(d, v); d -= useD; v -= useD;
  if (v > 0) { const useS = Math.min(s, Math.ceil(v / 12)); s -= useS; v -= useS * 12; }
  if (v > 0) { const useL = Math.ceil(v / 240); l -= useL; v -= useL * 240; }
  if (v < 0) { const back = -v; s += Math.floor(back / 12); d += back % 12; }
  return { l, s, d };
}

/** Записать монеты кошелька (и их общую цену). */
const coinUpdate = c => ({ "system.money.coins": c, "system.money.amount": roundMoney(value(c), "livre") });

/**
 * Списать или начислить монету (delta < 0 — списание).
 * @returns {Promise<boolean>} false — не хватило
 */
export async function changeMoney(actor, delta, { force = false } = {}) {
  const m = actor?.system?.money;
  if (!m) return false;
  const cur = currencyOf(actor);
  // валюта мира с набором монет — так же, как ливры: доход монетами, трата с мелочи, сдача мелкими
  const units = unitsOf(cur);
  if (units) {
    const p = piecesOf(m, units);
    if (delta >= 0) { const add2 = splitUnits(delta, units); await actor.update(pieceUpdate(Object.fromEntries(units.map(u => [u.key, (p[u.key] || 0) + (add2[u.key] || 0)])), units)); return true; }
    const paid = payUnits(p, -delta * topValue(units), units);
    if (!paid) { if (!force) return false; await actor.update(pieceUpdate(Object.fromEntries(units.map(u => [u.key, 0])), units)); return true; }
    await actor.update(pieceUpdate(paid, units));
    return true;
  }
  // ливры: монеты отдельно — доход ложится монетами, трата — с разменом лишь по необходимости
  if (allCurrencies()[cur]?.lsd) {
    const c = coinsOf(m);
    if (delta >= 0) { await actor.update(coinUpdate(add(c, toLsd(delta)))); return true; }
    const paid = payCoins(c, -delta * 240);
    if (!paid) { if (!force) return false; await actor.update(coinUpdate({ l: 0, s: 0, d: 0 })); return true; }
    await actor.update(coinUpdate(paid));
    return true;
  }
  const next = roundMoney(m.amount + delta, cur);
  if (next < 0 && !force) return false;
  await actor.update({ "system.money.amount": Math.max(0, next) });
  return true;
}

/** Для листа: строка кошелька, ассигнаты и их цена монетой. */
export function moneyView(actor) {
  const m = actor.system.money, cur = currencyOf(actor);
  const lsd = !!allCurrencies()[cur]?.lsd, units = unitsOf(cur);
  const rate = assignatRate();
  const pieces = units ? piecesOf(m, units) : null;
  return {
    text: units ? `${fmtMoney(unitsTotal(pieces, units) / topValue(units), cur)} · ${unitsRate(units)}` : fmtMoney(m.amount, cur), currency: cur, lsd,
    coins: units ? units.map(u => ({ n: pieces[u.key] ? pieces[u.key].toLocaleString(game.i18n.lang) : 0, unit: u.short, metal: u.metal })) : lsd ? (({ l, s, d }) => [
      { n: l.toLocaleString(game.i18n.lang), unit: L("L"), metal: "gold" },
      { n: s, unit: L("S"), metal: "silver" },
      { n: d, unit: L("D"), metal: "copper" }
    ])(coinsOf(m)) : null,
    paper: lsd && m.paper > 0 ? fmtMoney(m.paper, cur) : "",
    paperCoin: lsd && m.paper > 0 ? fmtMoney(roundMoney(m.paper * rate, cur), cur) : "",
    rate: Math.round(rate * 100),
    // другие валюты кошелька (вписаны игроком или рассказчиком)
    extra: (m.extra ?? []).filter(x => x.name).map(x => ({ name: x.name, symbol: x.symbol, amount: extraText(x.amount) }))
  };
}

/** Сумма другой валюты: целое — без дробной части. */
const extraText = n => (Number(n) || 0).toLocaleString(game.i18n.lang, { maximumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2 });

/** Подсказки названий валют: встроенные и валюты мира. */
const currencyNames = () => Object.values(allCurrencies()).map(c => game.i18n.localize(c.label));

/**
 * Другие валюты и валюты мира — разделы окна кошелька. У каждой своей валюты в кошельке — поле суммы и «убрать»;
 * новая — название (с подсказками) и сумма. Рассказчику — валюты мира: их видят все в подсказках и в выборе основной валюты.
 */
function extraFields(m) {
  const rows = (m.extra ?? []).map((x, i) => `<div class="r-money-xrow">
      <span class="r-money-xname"><i class="fa-solid fa-coins"></i> ${esc(x.name)}${x.symbol ? ` <small>${esc(x.symbol)}</small>` : ""}</span>
      <input type="number" name="x${i}" value="${Number(x.amount) || 0}" min="0" step="any">
      <label class="r-money-xdel" data-tooltip="${esc(L("ExtraDrop"))}"><input type="checkbox" name="xdel${i}"><i class="fa-solid fa-trash"></i></label></div>`).join("");
  const list = `<datalist id="r-money-curlist">${currencyNames().map(n => `<option value="${esc(n)}">`).join("")}</datalist>`;
  const gm = game.user.isGM ? `
      <details class="r-money-more">
        <summary><i class="fa-solid fa-globe"></i> ${L("WorldCur")} <em>${Object.keys(customCurrencies()).length || ""}</em></summary>
        <p class="r-money-note">${L("WorldCurHint")} <a data-r-open-currencies><i class="fa-solid fa-sliders"></i> ${L("WorldCurSetup")}</a></p>
        ${Object.entries(customCurrencies()).map(([k, c]) => `<div class="r-money-xrow"><span class="r-money-xname"><i class="fa-solid fa-landmark"></i> ${esc(c.label)} <small>${esc(c.symbol)}</small></span>
          <span></span><label class="r-money-xdel" data-tooltip="${esc(L("WorldDrop"))}"><input type="checkbox" name="wdel-${esc(k)}"><i class="fa-solid fa-trash"></i></label></div>`).join("")}
        <div class="r-money-xnew"><input type="text" name="wname" placeholder="${esc(L("WorldName"))}"><input type="text" name="wsym" placeholder="${esc(L("WorldSym"))}" maxlength="6"></div>
      </details>` : "";
  return `
      <details class="r-money-more"${(m.extra ?? []).length ? " open" : ""}>
        <summary><i class="fa-solid fa-coins"></i> ${L("Extra")} <em>${(m.extra ?? []).length || ""}</em></summary>
        ${rows}
        <div class="r-money-xnew"><input type="text" name="xname" list="r-money-curlist" placeholder="${esc(L("ExtraName"))}"><input type="number" name="xamount" min="0" step="any" placeholder="${esc(L("Amount"))}"></div>
        ${list}
      </details>${gm}`;
}

/** Применить разделы «Другие валюты» и «Валюты мира». */
async function applyExtra(actor, form) {
  const m = actor.system.money, f = form.elements, val = k => f[k]?.value;
  const extra = (m.extra ?? []).map((x, i) => ({ ...x, amount: Math.max(0, Number(val(`x${i}`)) || 0) })).filter((x, i) => !f[`xdel${i}`]?.checked);
  const name = String(val("xname") ?? "").trim().slice(0, 40);
  if (name) {
    const known = Object.values(allCurrencies()).find(c => game.i18n.localize(c.label).toLowerCase() === name.toLowerCase());
    const same = extra.find(x => x.name.toLowerCase() === name.toLowerCase());
    const add = Math.max(0, Number(val("xamount")) || 0);
    if (same) same.amount += add; else extra.push({ name, symbol: known?.symbol ?? "", amount: add });
  }
  const changed = JSON.stringify(extra) !== JSON.stringify((m.extra ?? []).map(x => ({ ...x })));
  if (changed) await actor.update({ "system.money.extra": extra });
  if (!game.user.isGM) return;
  // валюты мира — только рассказчик
  let world = (game.settings.get(SYSTEM_ID, "customCurrencies") ?? []).filter(c => !f[`wdel-${c.key}`]?.checked);
  const wname = String(val("wname") ?? "").trim().slice(0, 40);
  if (wname && !world.some(c => c.label.toLowerCase() === wname.toLowerCase())) {
    world = [...world, { key: `c${foundry.utils.randomID(6)}`, label: wname, symbol: String(val("wsym") ?? "").trim().slice(0, 6) || wname }];
  }
  if (JSON.stringify(world) !== JSON.stringify(game.settings.get(SYSTEM_ID, "customCurrencies") ?? [])) await game.settings.set(SYSTEM_ID, "customCurrencies", world);
}

/** Окно «Кошелёк»: прибавить, убавить, задать; обмен ассигнатов на монету по курсу. */
export async function openMoney(actor) {
  if (!actor?.system?.money) return;
  const m = actor.system.money, cur = currencyOf(actor);
  const lsd = !!allCurrencies()[cur]?.lsd, units = unitsOf(cur);
  const rate = assignatRate();
  const opts = Object.entries(allCurrencies())
    .map(([k, c]) => `<option value="${esc(k)}" ${k === cur ? "selected" : ""}>${esc(game.i18n.localize(c.label))}</option>`).join("");
  const view = moneyView(actor);
  const have = coinsOf(m);
  // Сейчас в кошельке — монетами, как на листе (ливры, су, денье) или одной суммой
  const now = units
    ? `<div class="r-coins r-money-coins">${view.coins.map(c => `<span class="r-coin is-${c.metal}"><i></i><b>${c.n}</b> ${esc(c.unit)}</span>`).join("")}</div><p class="r-money-note">${esc(unitsRate(units))}</p>`
    : lsd
    ? `<div class="r-coins r-money-coins">${view.coins.map(c => `<span class="r-coin is-${c.metal}"><i></i><b>${c.n}</b> ${c.unit}</span>`).join("")}</div>`
    : `<div class="r-money-sum">${fmtMoney(m.amount, cur)}</div>`;
  const coinInput = (name, metal, unit) => `<label class="r-money-in is-${metal}"><i></i><input type="number" name="${name}" min="0" step="1" placeholder="0"><span>${unit}</span></label>`;
  const amountFields = units
    ? `<div class="r-money-lsd">${units.map(u => coinInput(`u-${u.key}`, u.metal, esc(u.name))).join("")}</div>`
    : lsd
    ? `<div class="r-money-lsd">${coinInput("l", "gold", L("Livres"))}${coinInput("s", "silver", L("Sous"))}${coinInput("d", "copper", L("Deniers"))}</div>`
    : `<label class="r-money-in is-gold is-wide"><i></i><input type="number" name="amount" min="0" step="any" placeholder="0"><span>${L("Amount")}</span></label>`;
  const ops = [["1", "fa-plus", L("Add")], ["-1", "fa-minus", L("Sub")], ["0", "fa-equals", L("Set")]]
    .map(([v, icon, label], k) => `<label class="r-tile is-flat r-money-op${k ? "" : " is-active"}"><input type="radio" name="op" value="${v}"${k ? "" : " checked"}><i class="fa-solid ${icon}"></i><span>${label}</span></label>`).join("");
  // ассигнаты — Революция (с 1789); в Тёмных веках только ливры, су и денье
  const paperFields = lsd && !VTM20.isDarkAges() ? `
      <details class="r-money-more"${m.paper > 0 ? " open" : ""}>
        <summary><i class="fa-solid fa-scroll"></i> ${L("Assignats")} <em>${L("RateNow", { rate: Math.round(rate * 100) })}</em>${m.paper > 0 ? `<b>${fmtMoney(m.paper, cur)}</b>` : ""}</summary>
        ${m.paper > 0 ? `<p class="r-money-note">≈ ${fmtMoney(roundMoney(m.paper * rate, cur), cur)} ${L("InCoin")}</p>` : ""}
        <label class="r-money-in is-paper is-wide"><i class="fa-solid fa-scroll"></i><input type="number" name="paper" min="0" step="1" placeholder="0"><span>${L("PaperShort")}</span></label>
        <label class="r-check"><input type="checkbox" name="exchange"><span>${L("Exchange")}</span></label>
      </details>` : "";
  const res = await foundry.applications.api.DialogV2.wait({
    window: { title: `${L("Title")}: ${actor.name}`, icon: "fa-solid fa-coins" },
    classes: ["vtm20", "r-dialog", "r-money-dialog"],
    position: { width: 440 },
    content: `<div class="r-form r-money-form">
      <div class="r-money-purse"><span class="r-money-kicker">${L("Now")}</span>${now}</div>
      <div class="r-tiles r-money-ops" style="--cols: 3">${ops}</div>
      ${amountFields}
      ${paperFields}
      ${extraFields(m)}
      <details class="r-money-more">
        <summary><i class="fa-solid fa-sliders"></i> ${L("Currency")} <em>${esc(game.i18n.localize(allCurrencies()[cur]?.label ?? cur))}</em></summary>
        <select name="currency">${opts}</select>
      </details>
      <p class="r-hint">${L(lsd ? "HintLsd" : "Hint")}</p>
    </div>`,
    render: (ev, dlg) => {
      // плитки действия подсвечиваются по выбору
      const el = dlg.element;
      el.addEventListener("change", e => {
        if (e.target.name !== "op") return;
        el.querySelectorAll(".r-money-op").forEach(t => t.classList.toggle("is-active", t.querySelector("input").checked));
      });
      el.querySelector("input[type=number]")?.focus();
      el.querySelector("[data-r-open-currencies]")?.addEventListener("click", async () => { const { CurrencyConfig } = await import("../apps/currency-config.mjs"); new CurrencyConfig().render({ force: true }); });
    },
    buttons: [
      { action: "apply", icon: "fa-solid fa-check", label: L("Apply"), default: true,
        // другие валюты и валюты мира пишутся сразу; основная валюта — ниже, как раньше
        callback: async (e, b) => { await applyExtra(actor, b.form); return { op: Number(b.form.elements.op.value), ...read(b.form, lsd), lsdIn: lsd ? readLsd(b.form) : null, unitsIn: units ? readUnits(b.form, units) : null }; } }
    ],
    rejectClose: false
  });
  if (!res) return;
  const update = {};
  if (res.currency !== m.currency) update["system.money.currency"] = res.currency;
  // валюта мира с монетами: как ливры — прибавить, отнять (с мелочи, сдача мелкими), задать ровно
  if (res.unitsIn) {
    if (res.unitsIn.any) {
      const have2 = piecesOf(m, units);
      let p;
      if (res.op === 0) p = res.unitsIn.p;
      else if (res.op > 0) p = Object.fromEntries(units.map(u => [u.key, (have2[u.key] || 0) + (res.unitsIn.p[u.key] || 0)]));
      else { p = payUnits(have2, unitsTotal(res.unitsIn.p, units), units); if (!p) return ui.notifications.warn(L("NotEnough")); }
      Object.assign(update, pieceUpdate(p, units));
    }
    if (Object.keys(update).length) await actor.update(update);
    return;
  }
  // ливры: монеты как внесены — прибавить, отнять (размен только при нехватке мелочи), задать ровно
  if (res.lsdIn && !res.exchange) {
    let c = have;
    if (res.lsdIn.any) {
      if (res.op === 0) c = res.lsdIn.c;
      else if (res.op > 0) c = add(c, res.lsdIn.c);
      else { c = payCoins(c, res.lsdIn.c.l * 240 + res.lsdIn.c.s * 12 + res.lsdIn.c.d); if (!c) return ui.notifications.warn(L("NotEnough")); }
      Object.assign(update, coinUpdate(c));
    }
    let paper = m.paper ?? 0;
    if (Number.isFinite(res.paper)) paper = res.op === 0 ? res.paper : paper + res.op * res.paper;
    if (paper < 0) return ui.notifications.warn(L("NotEnough"));
    if (paper !== (m.paper ?? 0)) update["system.money.paper"] = Math.round(paper);
    if (Object.keys(update).length) await actor.update(update);
    return;
  }
  let coin = m.amount, paper = m.paper ?? 0;
  if (Number.isFinite(res.amount)) coin = res.op === 0 ? res.amount : coin + res.op * res.amount;
  if (Number.isFinite(res.paper)) {
    if (res.exchange) {
      // Обмен у менялы: ассигнаты уходят, монета приходит по курсу
      paper -= res.paper;
      coin += res.paper * rate;
    } else paper = res.op === 0 ? res.paper : paper + res.op * res.paper;
  }
  if (coin < 0 || paper < 0) return ui.notifications.warn(L("NotEnough"));
  if (coin !== m.amount) {
    if (lsd) {
      const delta = coin - m.amount;
      const next = delta >= 0 ? add(have, toLsd(delta)) : payCoins(have, Math.round(-delta * 240));
      if (!next) return ui.notifications.warn(L("NotEnough"));
      Object.assign(update, coinUpdate(next));
    } else update["system.money.amount"] = roundMoney(coin, res.currency);
  }
  if (paper !== (m.paper ?? 0)) update["system.money.paper"] = Math.round(paper);
  if (Object.keys(update).length) await actor.update(update);
}

/** Монеты валюты мира из окна — как вписаны, без размена. */
function readUnits(form, units) {
  const raw = u => form.elements[`u-${u.key}`]?.value;
  const any = units.some(u => raw(u) !== "" && raw(u) != null);
  return { any, p: Object.fromEntries(units.map(u => [u.key, Math.max(0, Math.floor(Number(raw(u)) || 0))])) };
}

/** Ливры, су, денье из окна — как вписаны, без размена. */
function readLsd(form) {
  const n = k => Math.max(0, Math.floor(Number(form.elements[k]?.value) || 0));
  const any = ["l", "s", "d"].some(k => form.elements[k]?.value !== "" && form.elements[k]?.value != null);
  return { any, c: { l: n("l"), s: n("s"), d: n("d") } };
}

function read(form, lsd) {
  const n = name => { const v = form.elements[name]?.value; return v === "" || v == null ? NaN : Number(v); };
  const coin = lsd
    ? ([n("l"), n("s"), n("d")].every(Number.isNaN) ? NaN : (n("l") || 0) + (n("s") || 0) / 20 + (n("d") || 0) / 240)
    : n("amount");
  return { amount: coin, paper: n("paper"), exchange: !!form.elements.exchange?.checked, currency: form.elements.currency.value };
}
