// module/apps/inquisitor.mjs
// Тёмные века: Инквизитор (Dark Ages: Inquisitor, 2002; справочник — data/inquisitor.json).
// Работает на типе актёра «hunter» при эпохе darkAges (как у вампиров V20 Dark Ages):
//   · 5 Орденов (Рыцари Акры, Красный орден, Сёстры св. Иоанна, Дом Мурнау, Oculi Dei)
//   · Благочестие (0–10), Убеждённость (0–10) + накопление в копилку (bank), Чёрствость (Убеждённость > Благочестия)
//   · Базовые Добродетели (Совесть, Самоконтроль, Мужество 1–5) + Высшие Добродетели (Вера, Мудрость, Рвение 0–5, ≤ базовой)
//   · Благословения: Орисоны (9), Дарования (20 × 3 аспекта), Святое Искусство (3 пути × 5 уровней) + Обряды (8)
//   · Проклятия (25 в 5 ветвях), ступени Послушника/Заступника/Судьи и Коцит (сумма ступеней Проклятий ≥ Благочестия + Высших Добродетелей).

import { VTM20, SYSTEM_ID } from "../config.mjs";
import { Codex } from "../data/codex.mjs";
import { rollPool } from "../dice/roll.mjs";
import { registerCardBlock } from "../ui/themes.mjs";

const t = (k, d) => d ? game.i18n.format(`VTM20.Inquisitor.${k}`, d) : game.i18n.localize(`VTM20.Inquisitor.${k}`);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const notice = (actor, icon, html, cls = "") => ChatMessage.create({
  speaker: ChatMessage.getSpeaker({ actor }),
  content: `<div class="r-notice r-type-hunter is-inquisitor ${cls}"><i class="fa-solid ${icon}"></i> ${html}</div>`
});

export const HIGHER_KEYS = ["faith", "wisdom", "zeal"];
export const HIGHER_BASE = { faith: "conscience", wisdom: "selfControl", zeal: "courage" };
export const ART_KEYS = ["sophiaPatris", "sedulitasFilius", "boniSpiritus"];
const ROMAN = ["", "I", "II", "III", "IV", "V"];

/** Актёр сейчас работает в режиме Инквизитора Тёмных веков. */
export const isInquisitor = actor => actor?.type === "hunter" && VTM20.isDarkAges();
export const INQ = () => Codex.inquisitor ?? { orders: [], virtues: {}, stages: [], pietySins: [], impulses: [], orisons: [], endowments: [], arts: [], rituals: [], curses: [], curseTable: [], blessingCategories: {}, curseCategories: {} };

export const orderOf = key => INQ().orders.find(o => o.key === key) ?? null;
export const orisonOf = key => INQ().orisons.find(o => o.key === key) ?? null;
export const endowmentOf = key => INQ().endowments.find(e => e.key === key) ?? null;
export const artOf = key => INQ().arts.find(a => a.key === key) ?? null;
export const ritualOf = key => INQ().rituals.find(r => r.key === key) ?? null;
export const curseOf = key => INQ().curses.find(c => c.key === key) ?? null;

/** Главная Высшая Добродетель: у Дома Мурнау выбирается игроком, у прочих задана орденом. */
export function primaryHigherVirtue(actor) {
  const q = actor?.system?.inquisitor ?? {}, o = orderOf(q.order);
  if (o && o.virtue !== "any") return o.virtue;
  return HIGHER_KEYS.includes(q.primaryVirtue) ? q.primaryVirtue : "faith";
}

/** Сумма Высших Добродетелей. */
export function higherTotal(actor) {
  const q = actor?.system?.inquisitor ?? {};
  return HIGHER_KEYS.reduce((s, k) => s + (q[k] ?? 0), 0);
}

/** Ступень Инквизитора (0 Слуга, 1 Послушник, 2 Заступник, 3 Судья) по сумме Высших Добродетелей. */
export function stageOf(actor) {
  const n = higherTotal(actor), list = INQ().stages ?? [];
  return list.find(s => n >= s.min && n <= s.max) ?? list[0] ?? { key: "servant", stage: 0, name: "Слуга", trueFaith: 1 };
}

/** Сумма ступеней Проклятий персонажа. */
export function curseStages(actor) {
  return (actor?.system?.inquisitor?.curses ?? []).reduce((s, k) => s + (curseOf(k)?.stage ?? 1), 0);
}

/** Чёрствость: Убеждённость > Благочестия (или ≥ при Проклятии «Агнец Божий»). */
export function isCallous(actor) {
  const q = actor?.system?.inquisitor ?? {};
  const eq = (q.curses ?? []).some(k => curseOf(k)?.callousEq);
  return eq ? (q.conviction ?? 0) >= (q.piety ?? 0) : (q.conviction ?? 0) > (q.piety ?? 0);
}

/** Коцит: сумма ступеней Проклятий ≥ Благочестия + суммы Высших Добродетелей (и есть хоть одно Проклятие). */
export function isCocytus(actor) {
  const cs = curseStages(actor);
  if (!cs) return false;
  return cs >= (actor?.system?.inquisitor?.piety ?? 0) + higherTotal(actor);
}

/** Основной путь Святого Искусства (по ордену или выбранный игроком). */
export function primaryArtOf(actor) {
  const q = actor?.system?.inquisitor ?? {}, o = orderOf(q.order);
  if (o?.primaryArt && o.primaryArt !== "any") return o.primaryArt;
  return ART_KEYS.includes(q.primaryArt) ? q.primaryArt : (ART_KEYS.find(k => (q.arts?.[k] ?? 0) > 0) ?? "");
}

/** Есть ли Достоинство «Природный теург» для выбранного пути Святого Искусства. */
function isNaturalArt(actor, pathKey) {
  const hasMerit = actor.items.some(i => i.type === "merit" && /Природный теург|Holy Art Natural/i.test(i.name));
  if (!hasMerit) return false;
  const nat = actor.system.inquisitor?.naturalArt;
  return !nat || nat === pathKey;
}

/** Стоимость опыта для Инквизитора (гл. 4): Благочестие ТР×1, Святое Искусство — новый 10 (8), основной ×5 (×4), вторичный ×7 (×4). */
export function inqXpCost(actor, kind, current, key) {
  if (!isInquisitor(actor)) return null;
  if (kind === "inqPiety") return current >= 10 ? null : Math.max(1, current);
  if (kind === "inqArt") {
    if (current >= 5) return null;
    const prim = primaryArtOf(actor), arts = actor.system.inquisitor?.arts ?? {};
    if (prim && key !== prim && current + 1 >= (arts[prim] ?? 0)) return null; // вторичный путь строго ниже основного
    const nat = isNaturalArt(actor, key);
    if (current === 0) return nat ? 8 : 10;
    if (nat) return current * 4;
    return current * (!prim || key === prim ? 5 : 7);
  }
  return null;
}

/** Максимальный рейтинг любого известного пути Святого Искусства (для Обрядов). */
export function maxArtRating(actor) {
  const arts = actor?.system?.inquisitor?.arts ?? {};
  return Math.max(0, ...ART_KEYS.map(k => arts[k] ?? 0));
}

/** Подпись пула для Орисона / аспекта Дарования. */
export function inqPoolLabel(actor, roll) {
  if (!roll) return t("Passive");
  const parts = [roll.trait1, roll.trait2].filter(Boolean).map(p => actor.traitLabel(p));
  return `${parts.join(" + ")}, ${t("Diff", { n: roll.difficulty ?? 6 })}`;
}

/** Оформление формы диалога в стиле r-edge-form (как у Охотников). */
const inqForm = ({ kicker, text, pool, fields = [], extra = "", notes = [] }) => `<div class="r-edge-form">
  ${kicker ? `<span class="r-kicker">${esc(kicker)}</span>` : ""}
  ${text ? `<p class="r-edge-text">${esc(text)}</p>` : ""}
  ${pool ? `<div class="r-edge-pool"><span class="r-edge-lab">${esc(t("PoolLine"))}</span><div>${pool}</div></div>` : ""}
  ${fields.length ? `<div class="r-edge-nums">${fields.map(f => `<label class="r-edge-num"><span class="r-edge-lab">${esc(f.label)}</span>
    <input type="number" name="${f.name}" value="${f.value}" min="${f.min}" max="${f.max}">${f.sub ? `<em>${esc(f.sub)}</em>` : ""}</label>`).join("")}</div>` : ""}
  ${extra}
  ${notes.filter(Boolean).length ? `<div class="r-edge-notes">${notes.filter(Boolean).map(n => `<p>${esc(n)}</p>`).join("")}</div>` : ""}
</div>`;

/** Списание Убеждённости с учётом Коцита (в Коците любая трата вне накопления также вычитает из банка). */
function spendConvictionUpdate(actor, amount) {
  const q = actor.system.inquisitor ?? {};
  const next = Math.max(0, (q.conviction ?? 0) - amount);
  const upd = { "system.inquisitor.conviction": next };
  if (amount > 0 && isCocytus(actor)) upd["system.inquisitor.bank"] = Math.max(0, (q.bank ?? 0) - amount);
  return upd;
}

/** Применить исход риска Убеждённостью (1–3 пункта раз за сцену): успех +1 сверх возврата, неудача −риск, провал — вся Убеждённость до 0. */
async function applyConvictionRisk(actor, baseConv, risk, outcome, label) {
  if (risk <= 0) return null;
  let delta, next;
  if (outcome === "botch") { delta = -baseConv; next = 0; }
  else if (outcome === "failure") { delta = -risk; next = Math.max(0, baseConv - risk); }
  else { delta = 1; next = Math.min(10, baseConv + 1); }
  const upd = { "system.inquisitor.conviction": next, "system.inquisitor.riskedScene": true };
  if (delta < 0 && isCocytus(actor)) upd["system.inquisitor.bank"] = Math.max(0, (actor.system.inquisitor?.bank ?? 0) + delta);
  await actor.update(upd);
  return { risk, outcome, delta, now: next, label };
}

/* ── Контекст листа ─────────────────────────────────────────────────────── */

/** Контекст шапки и правой колонки Инквизитора. */
export function inquisitorInfo(actor, dots) {
  const D = INQ(), q = actor.system.inquisitor ?? {};
  const order = orderOf(q.order) ?? D.orders[0] ?? null;
  const pv = primaryHigherVirtue(actor);
  const callous = isCallous(actor);
  const stg = stageOf(actor);
  const cs = curseStages(actor), thresh = (q.piety ?? 0) + higherTotal(actor);
  const cocytus = cs > 0 && cs >= thresh;
  // Автоподбор Импульса по Натуре, если ещё не задан
  const nat = String(actor.system.details?.nature ?? "").trim().toLowerCase();
  const autoImp = D.impulses.find(x => x.nature.toLowerCase() === nat);
  const impKey = q.impulse || autoImp?.key || "";
  const impulse = D.impulses.find(x => x.key === impKey) ?? null;

  return {
    order,
    orders: D.orders.map(o => ({ key: o.key, name: o.name, selected: o.key === q.order, tip: `${o.text} ${o.benefit}` })),
    canPickVirtue: order?.virtue === "any",
    higherOptions: HIGHER_KEYS.map(k => ({ key: k, name: D.virtues[k]?.name ?? k, selected: k === pv })),
    impulses: D.impulses.map(x => ({ key: x.key, name: x.name, nature: x.nature, selected: x.key === impKey })),
    impulse,
    orderBenefit: !!q.orderBenefit,
    benefitTip: order ? `${t("BenefitLabel")}: ${order.benefit}\n${t("FlawLabel")}: ${order.flaw}` : "",
    piety: q.piety ?? 0,
    pietyDots: dots(q.piety ?? 0, 10, { path: "system.inquisitor.piety" }),
    conviction: q.conviction ?? 0,
    convDots: dots(q.conviction ?? 0, 10, { path: "system.inquisitor.conviction" }),
    bank: q.bank ?? 0,
    callous,
    cocytus,
    curseStages: cs,
    curseThreshold: thresh,
    stage: stg,
    higherTotal: higherTotal(actor),
    riskedScene: !!q.riskedScene,
    noPrayer: (q.curses ?? []).some(k => curseOf(k)?.noPrayer),
    // Три пары: Базовая Добродетель (1–5) + Высшая Добродетель (0–5)
    virtuePairs: HIGHER_KEYS.map(hk => {
      const bk = HIGHER_BASE[hk], vd = D.virtues[hk] ?? {};
      const bv = actor.system.virtues?.[bk]?.value ?? 1;
      const hv = q[hk] ?? 0;
      return {
        hKey: hk, bKey: bk,
        bLabel: game.i18n.localize(VTM20.virtues[bk].label),
        hLabel: vd.name ?? hk,
        bValue: bv, hValue: hv,
        primary: hk === pv,
        rank: hv > 0 ? vd.ranks?.[hv - 1] ?? "" : "",
        tip: `${vd.text ?? ""} ${vd.resist ?? ""}`.trim(),
        bDots: dots(bv, 5, { path: `system.virtues.${bk}.value` }),
        hDots: dots(hv, 5, { path: `system.inquisitor.${hk}` }),
        bXp: actor.xpCost("virtue", bv),
        over: hv > bv
      };
    })
  };
}

/** Контекст вкладки II «Благословения» (Орисоны, Дарования, Святое Искусство и Обряды, Проклятия). */
export function blessingsView(actor, dots) {
  const D = INQ(), q = actor.system.inquisitor ?? {}, primArt = primaryArtOf(actor);
  const ownOrisons = (q.orisons ?? []).map(orisonOf).filter(Boolean).map(o => ({
    ...o,
    virtueName: game.i18n.localize(VTM20.virtues[o.virtue]?.label ?? ""),
    pool: inqPoolLabel(actor, o.roll)
  }));

  const ownEndowments = (q.endowments ?? []).map(endowmentOf).filter(Boolean);
  const endCats = [...new Set(ownEndowments.map(e => e.category))].map(ck => ({
    key: ck,
    name: D.blessingCategories?.[ck]?.name ?? ck,
    list: ownEndowments.filter(e => e.category === ck).sort((a, b) => a.stage - b.stage).map(e => ({
      ...e,
      aspects: HIGHER_KEYS.map(ak => {
        const a = e.aspects?.[ak];
        if (!a) return null;
        const unlocked = (q[ak] ?? 0) >= 1;
        return {
          key: ak, label: D.virtues[ak]?.name ?? ak, unlocked,
          conviction: a.conviction ?? 0, hasRoll: !!a.roll,
          pool: inqPoolLabel(actor, a.roll), text: a.text
        };
      }).filter(Boolean)
    }))
  }));

  const arts = D.arts.map(a => {
    const val = q.arts?.[a.key] ?? 0;
    const poolBase = (actor.system.attributes?.[a.attr]?.total ?? 0) + val;
    const poolVal = a.faithBonus ? Math.min(q.piety ?? 0, poolBase + (q.faith ?? 0)) : poolBase;
    return {
      ...a, value: val, primary: a.key === primArt,
      dots: dots(val, 5, { path: `system.inquisitor.arts.${a.key}` }),
      xp: inqXpCost(actor, "inqArt", val, a.key),
      poolHint: `${actor.traitLabel(`attributes.${a.attr}`)} + ${a.name}${a.faithBonus ? ` (+ ${D.virtues.faith?.name ?? "Вера"} ≤ ${t("Piety")})` : ""} = ${poolVal}`,
      levels: a.levels.map(l => ({ ...l, unlocked: l.level <= val }))
    };
  });

  const ownRituals = (q.rituals ?? []).map(ritualOf).filter(Boolean).sort((a, b) => a.level - b.level).map(r => ({
    ...r, canCast: maxArtRating(actor) >= r.level
  }));

  const ownCurses = (q.curses ?? []).map(curseOf).filter(Boolean).sort((a, b) => a.stage - b.stage).map(c => ({
    ...c, catName: D.curseCategories?.[c.category]?.name ?? c.category
  }));

  return {
    orisons: ownOrisons,
    endowmentCats: endCats,
    hasEndowments: ownEndowments.length > 0,
    arts,
    rituals: ownRituals,
    curses: ownCurses,
    curseStages: curseStages(actor),
    curseThreshold: (q.piety ?? 0) + higherTotal(actor),
    cocytus: isCocytus(actor),
    maxArt: maxArtRating(actor)
  };
}

/* ── Применение сил (с риском Убеждённостью) ────────────────────────────── */

async function runBlessingRoll(actor, { title, kicker, text, cost = 0, pool = 0, poolDesc = "", diff = 6, noRoll = false, notes = [] }) {
  const q = actor.system.inquisitor ?? {}, conv = q.conviction ?? 0;
  if (conv <= 0) return ui.notifications.warn(t("ZeroConviction"));
  if (cost > conv) return ui.notifications.warn(t("NoConviction", { n: cost }));
  if (noRoll) {
    if (cost) await actor.update(spendConvictionUpdate(actor, cost));
    return notice(actor, "fa-cross", `<b>${esc(title)}</b>${cost ? ` <em>(−${cost} ${t("ConvShort")})</em>` : ""} — ${esc(text)}`);
  }
  const maxRisk = q.riskedScene ? 0 : Math.min(3, conv - cost);
  const fields = [
    { name: "diff", label: t("DiffLabel"), value: diff, min: 2, max: 10 },
    { name: "mod", label: t("ModLabel"), value: 0, min: -10, max: 10 },
    ...(maxRisk > 0 ? [{ name: "risk", label: t("RiskLabel"), value: 0, min: 0, max: maxRisk, sub: t("RiskSub", { max: maxRisk }) }] : [])
  ];
  const allNotes = [...notes, q.riskedScene ? t("RiskUsed") : maxRisk > 0 ? t("RiskHint") : ""];
  const v = await foundry.applications.api.DialogV2.prompt({
    window: { title }, classes: ["vtm20", "r-dialog", "r-type-hunter"], position: { width: 460 },
    content: inqForm({ kicker, text, pool: `${esc(poolDesc)} (${pool})`, fields, notes: allNotes }),
    ok: { label: t("RollBtn"), callback: (ev, btn) => { const f = btn.form.elements;
      return { diff: Number(f.diff?.value) || diff, mod: Number(f.mod?.value) || 0, risk: Math.clamp(Number(f.risk?.value) || 0, 0, maxRisk) }; } }
  }).catch(() => null);
  if (!v) return null;

  if (cost) await actor.update(spendConvictionUpdate(actor, cost));
  const afterCost = Math.max(0, conv - cost);
  const totalPool = Math.max(1, pool + v.mod + v.risk);
  const res = await rollPool({
    actor, pool: totalPool, difficulty: v.diff,
    label: `${title}${v.risk ? ` (+${v.risk} ${t("RiskTag")})` : ""}`,
    detail: `${poolDesc}${v.mod ? ` ${v.mod > 0 ? "+" : ""}${v.mod}` : ""}${v.risk ? ` + ${t("RiskTag")} ${v.risk}` : ""}`,
    flags: v.risk ? { inqRisk: { pending: true, risk: v.risk } } : {}
  });
  if (!res) return null;
  if (v.risk > 0) {
    const riskData = await applyConvictionRisk(actor, afterCost, v.risk, res.outcome, title);
    if (res.message && riskData) await res.message.setFlag(SYSTEM_ID, "inqRisk", riskData);
  }
  return res;
}

export function useOrison(actor, key) {
  const o = orisonOf(key);
  if (!o) return null;
  const r = o.roll;
  const pool = r ? [r.trait1, r.trait2].filter(Boolean).reduce((s, p) => s + actor.traitValue(p), 0) : 0;
  return runBlessingRoll(actor, {
    title: o.name, kicker: t("Orison"), text: o.text, cost: o.conviction ?? 0,
    noRoll: !r, pool, poolDesc: r ? inqPoolLabel(actor, r) : "", diff: r?.difficulty ?? 6
  });
}

export function useEndowment(actor, key, aspect) {
  const e = endowmentOf(key), a = e?.aspects?.[aspect];
  if (!e || !a) return null;
  const q = actor.system.inquisitor ?? {};
  if ((q[aspect] ?? 0) < 1) return ui.notifications.warn(t("NeedHigher", { v: INQ().virtues[aspect]?.name ?? aspect }));
  const r = a.roll;
  const pool = r ? [r.trait1, r.trait2].filter(Boolean).reduce((s, p) => s + actor.traitValue(p), 0) : 0;
  const vName = INQ().virtues[aspect]?.name ?? aspect;
  return runBlessingRoll(actor, {
    title: `${e.name} · ${vName}`, kicker: `${e.stageLabel} · ${INQ().blessingCategories?.[e.category]?.name ?? ""}`,
    text: a.text, cost: a.conviction ?? 0, noRoll: !r, pool,
    poolDesc: r ? inqPoolLabel(actor, r) : "", diff: r?.difficulty ?? 6
  });
}

export function useHolyArt(actor, pathKey, level) {
  const a = artOf(pathKey), lv = a?.levels?.find(x => x.level === Number(level));
  if (!a || !lv) return null;
  const q = actor.system.inquisitor ?? {}, rating = q.arts?.[pathKey] ?? 0;
  if (rating < lv.level) return ui.notifications.warn(t("NeedArtLevel", { n: lv.level }));
  const attrKey = lv.attrOverride || a.attr;
  const attrVal = actor.system.attributes?.[attrKey]?.total ?? 0;
  let pool = attrVal + rating;
  let poolDesc = `${actor.traitLabel(`attributes.${attrKey}`)} (${attrVal}) + ${a.name} (${rating})`;
  if (a.faithBonus && (q.faith ?? 0) > 0) {
    const cap = q.piety ?? 0;
    pool = Math.min(cap, pool + q.faith);
    poolDesc += ` + ${INQ().virtues.faith?.name ?? "Вера"} (${q.faith}) [≤ ${t("Piety")} ${cap}]`;
  }
  return runBlessingRoll(actor, {
    title: `${a.name} ${ROMAN[lv.level]} · ${lv.name}`, kicker: t("HolyArt"), text: lv.text,
    cost: lv.conviction ?? 0, noRoll: !lv.diff, pool, poolDesc, diff: lv.diff || 6
  });
}

export function useInqRitual(actor, key) {
  const r = ritualOf(key);
  if (!r) return null;
  const art = maxArtRating(actor);
  if (art < r.level) return ui.notifications.warn(t("NeedArtForRitual", { n: r.level }));
  const intel = actor.system.attributes?.intelligence?.total ?? 0;
  const pool = intel + art;
  const poolDesc = `${actor.traitLabel("attributes.intelligence")} (${intel}) + ${t("HolyArt")} (${art})`;
  return runBlessingRoll(actor, {
    title: `${r.name} (${ROMAN[r.level]})`, kicker: `${t("Ritual")} · ${r.time}`, text: r.text,
    cost: r.conviction ?? 0, pool, poolDesc, diff: r.diff || (4 + r.level)
  });
}

/* ── Молитва, Победа, Накопление, Сопротивление, Благочестие, Проклятие ── */

/** Восстановление Убеждённости молитвой (Святая земля / Святые мощи / Паства; не выше Благочестия). */
export async function prayConviction(actor) {
  const q = actor.system.inquisitor ?? {};
  if ((q.curses ?? []).some(k => curseOf(k)?.noPrayer)) return ui.notifications.warn(t("NoPrayerCurse"));
  const bgVal = en => actor.items.find(i => i.type === "background" && (i.system.source === en || i.name === en))?.system.value ?? 0;
  const flock = bgVal("Flock") || bgVal("Паства"), relic = bgVal("Holy Relics") || bgVal("Святые мощи");
  const streak = q.prayerStreak ?? 0;
  const content = inqForm({
    kicker: t("PrayTitle"), text: t("PrayDesc", { piety: q.piety ?? 0 }),
    fields: [
      { name: "rating", label: t("PrayPool"), value: Math.max(1, flock, relic), min: 1, max: 10, sub: t("PrayPoolSub", { flock, relic }) },
      { name: "hours", label: t("PrayHours"), value: 1, min: 1, max: 5, sub: t("PrayHoursSub") },
      { name: "streak", label: t("PrayStreak"), value: streak, min: 0, max: 5, sub: t("PrayStreakSub") }
    ],
    extra: `<label class="r-check"><input type="checkbox" name="fasting"> <span>${esc(t("PrayFasting"))}</span></label>`
  });
  const v = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("PrayTitle") }, classes: ["vtm20", "r-dialog", "r-type-hunter"], position: { width: 460 }, content,
    ok: { label: t("RollBtn"), callback: (ev, btn) => { const f = btn.form.elements;
      return { rating: Number(f.rating.value) || 1, hours: Number(f.hours.value) || 1, streak: Number(f.streak.value) || 0, fasting: !!f.fasting.checked }; } }
  }).catch(() => null);
  if (!v) return null;

  const diff = Math.clamp(7 - Math.max(0, v.hours - 1) + v.streak - (v.fasting ? 2 : 0), 3, 10);
  const res = await rollPool({ actor, pool: v.rating, difficulty: diff, label: t("PrayTitle"),
    detail: `${t("PrayPool")} ${v.rating}, ${v.hours} ч.${v.fasting ? `, ${t("FastingShort")}` : ""}` });
  if (!res) return null;
  const gained = res.successes > 0 ? Math.max(0, Math.min(q.piety ?? 0, (q.conviction ?? 0) + res.successes) - (q.conviction ?? 0)) : 0;
  await actor.update({ "system.inquisitor.conviction": Math.min(10, (q.conviction ?? 0) + gained), "system.inquisitor.prayerStreak": v.streak + 1 });
  if (gained > 0) await notice(actor, "fa-hands-praying", t("PrayGained", { name: esc(actor.name), n: gained }));
  return res;
}

/** Победа над врагом: главная Высшая Добродетель + её базовая (сложность 7) → +1 Убеждённость (провал −1). */
export async function victoryConviction(actor) {
  const q = actor.system.inquisitor ?? {}, hv = primaryHigherVirtue(actor), bv = HIGHER_BASE[hv];
  const pool = (actor.system.virtues?.[bv]?.value ?? 1) + (q[hv] ?? 0);
  const res = await rollPool({ actor, pool: Math.max(1, pool), difficulty: 7, label: t("VictoryTitle"),
    detail: `${actor.traitLabel(`virtues.${bv}`)} + ${INQ().virtues[hv]?.name ?? hv}` });
  if (!res) return null;
  if (res.successes > 0) {
    const next = Math.min(10, (q.conviction ?? 0) + 1);
    await actor.update({ "system.inquisitor.conviction": next });
    await notice(actor, "fa-sun", t("VictoryGain", { name: esc(actor.name), n: next }));
  } else if (res.outcome === "botch") {
    await actor.update(spendConvictionUpdate(actor, 1));
    await notice(actor, "fa-cloud-bolt", t("VictoryBotch", { name: esc(actor.name) }), "is-sin");
  }
  return res;
}

/** Накопление и обмен Убеждённости (отложить в копилку или повысить Высшую Добродетель за 10). */
export async function bankConviction(actor) {
  const q = actor.system.inquisitor ?? {}, D = INQ(), total = (q.conviction ?? 0) + (q.bank ?? 0);
  const coc = isCocytus(actor);
  const virtOpts = HIGHER_KEYS.map(k => {
    const cur = q[k] ?? 0, cap = actor.system.virtues?.[HIGHER_BASE[k]]?.value ?? 1;
    return `<option value="${k}" ${cur >= cap || cur >= 5 ? "disabled" : ""}>${esc(D.virtues[k]?.name ?? k)} (${cur} → ${cur + 1}, макс. ${cap})</option>`;
  }).join("");
  const content = `<div class="r-edge-form">
    <p class="r-edge-text">${esc(t("BankDesc", { conv: q.conviction ?? 0, bank: q.bank ?? 0 }))}</p>
    ${coc ? `<p class="r-note is-warn">${esc(t("CocytusBankWarn"))}</p>` : ""}
    <div class="r-fields">
      <label class="r-f"><span>${esc(t("BankAction"))}</span><select name="mode">
        <option value="store">${esc(t("BankStore"))}</option>
        <option value="virtue" ${total < 10 ? "disabled" : ""}>${esc(t("BankBuyVirtue"))}</option>
      </select></label>
      <label class="r-f"><span>${esc(t("BankAmount"))}</span><input type="number" name="amount" value="1" min="1" max="${Math.max(1, q.conviction ?? 1)}"></label>
      <label class="r-f"><span>${esc(t("BankVirtuePick"))}</span><select name="virtue">${virtOpts}</select></label>
    </div>
  </div>`;
  const v = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("BankTitle") }, classes: ["vtm20", "r-dialog", "r-type-hunter"], position: { width: 460 }, content,
    ok: { label: t("ApplyBtn"), callback: (ev, btn) => { const f = btn.form.elements;
      return { mode: f.mode.value, amount: Number(f.amount.value) || 0, virtue: f.virtue.value }; } }
  }).catch(() => null);
  if (!v) return;

  if (v.mode === "store") {
    const take = Math.clamp(v.amount, 0, q.conviction ?? 0);
    if (!take) return;
    await actor.update({ "system.inquisitor.conviction": (q.conviction ?? 0) - take, "system.inquisitor.bank": (q.bank ?? 0) + take });
    return notice(actor, "fa-vault", t("BankStored", { name: esc(actor.name), n: take, total: (q.bank ?? 0) + take }));
  }
  if (v.mode === "virtue") {
    const k = v.virtue, cur = q[k] ?? 0, cap = actor.system.virtues?.[HIGHER_BASE[k]]?.value ?? 1;
    if (cur >= cap || cur >= 5) return ui.notifications.warn(t("HigherCapErr"));
    if (total < 10) return ui.notifications.warn(t("NoBankTotal", { need: 10, have: total }));
    const fromBank = Math.min(q.bank ?? 0, 10), fromConv = 10 - fromBank;
    await actor.update({
      "system.inquisitor.bank": (q.bank ?? 0) - fromBank,
      "system.inquisitor.conviction": Math.max(0, (q.conviction ?? 0) - fromConv),
      [`system.inquisitor.${k}`]: cur + 1
    });
    return notice(actor, "fa-sun", t("BankRaised", { name: esc(actor.name), v: esc(D.virtues[k]?.name ?? k), n: cur + 1 }));
  }
}

/** Сопротивление порабощению, потере памяти, ужасу или Импульсу (в Чёрствости). */
export async function resistCheck(actor) {
  const q = actor.system.inquisitor ?? {}, D = INQ();
  const exp = actor.items.find(i => i.type === "background" && (i.system.source === "Exposure" || i.name === "Столкновение"))?.system.value ?? 0;
  const redFlaw = q.order === "redOrder" && isCallous(actor) ? 1 : 0;
  const kinds = [
    { key: "enslavement", label: t("Resist.enslavement"), bv: "selfControl", hv: "wisdom", diff: 6 },
    { key: "memory",      label: t("Resist.memory"),      bv: "selfControl", hv: "wisdom", diff: 6 },
    { key: "terror",      label: t("Resist.terror"),      bv: "courage",     hv: "zeal",   diff: 6 },
    { key: "terrorSuper", label: t("Resist.terrorSuper", { exp }), bv: "courage", hv: "zeal", diff: Math.max(3, 8 - exp) },
    { key: "impulse",     label: t("Resist.impulse"),     bv: "conscience",  hv: "faith",  diff: 6 + redFlaw }
  ];
  const content = `<div class="r-edge-form">
    <div class="r-fields">
      <label class="r-f is-wide"><span>${esc(t("ResistKind"))}</span><select name="kind">${kinds.map(k => `<option value="${k.key}">${esc(k.label)}</option>`).join("")}</select></label>
      <label class="r-f"><span>${esc(t("DiffLabel"))}</span><input type="number" name="diff" value="0" min="0" max="10" placeholder="авто"></label>
    </div>
    <p class="r-note">${esc(t("ResistAutoHint"))}</p>
  </div>`;
  const v = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("ResistTitle") }, classes: ["vtm20", "r-dialog", "r-type-hunter"], position: { width: 460 }, content,
    ok: { label: t("RollBtn"), callback: (ev, btn) => ({ kind: btn.form.elements.kind.value, diff: Number(btn.form.elements.diff.value) || 0 }) }
  }).catch(() => null);
  if (!v) return null;

  const k = kinds.find(x => x.key === v.kind) ?? kinds[0];
  const hv = q[k.hv] ?? 0, bv = actor.system.virtues?.[k.bv]?.value ?? 1;
  if (k.key !== "impulse" && hv === 0) {
    if ((q.conviction ?? 0) < 1) return ui.notifications.warn(t("NoConvForResist"));
    await actor.update(spendConvictionUpdate(actor, 1));
  }
  const diff = v.diff || k.diff;
  const res = await rollPool({ actor, pool: Math.max(1, bv + hv), difficulty: diff, label: k.label,
    detail: `${actor.traitLabel(`virtues.${k.bv}`)} (${bv}) + ${D.virtues[k.hv]?.name ?? k.hv} (${hv})${hv === 0 && k.key !== "impulse" ? ` · −1 ${t("ConvShort")}` : ""}` });
  if (res && res.outcome === "botch" && k.key !== "impulse") {
    await notice(actor, "fa-skull", t("ResistBotch", { name: esc(actor.name), kind: esc(k.label) }), "is-sin");
  }
  return res;
}

/** Проверка Благочестия по Иерархии грехов (Совесть + Вера, сложность 6 или 7 в Чёрствости). */
export async function pietyCheck(actor) {
  const q = actor.system.inquisitor ?? {}, D = INQ(), callous = isCallous(actor);
  const diffBase = (callous ? 7 : 6) + (q.order === "knightsOfAcre" ? 1 : 0);
  const sins = D.pietySins.map(s => `<option value="${s.rating}" ${s.rating === q.piety ? "selected" : ""}>${s.rating}. ${esc(s.sin)}</option>`).join("");
  const content = `<div class="r-edge-form">
    <p class="r-edge-text">${esc(t("PietyCheckDesc", { piety: q.piety ?? 0, diff: diffBase }))}</p>
    <div class="r-fields">
      <label class="r-f is-wide"><span>${esc(t("SinSelect"))}</span><select name="sin">${sins}</select></label>
      <label class="r-f"><span>${esc(t("DiffLabel"))}</span><input type="number" name="diff" value="${diffBase}" min="2" max="10"></label>
    </div>
  </div>`;
  const v = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("PietyCheckTitle") }, classes: ["vtm20", "r-dialog", "r-type-hunter"], position: { width: 520 }, content,
    ok: { label: t("RollBtn"), callback: (ev, btn) => ({ sin: Number(btn.form.elements.sin.value), diff: Number(btn.form.elements.diff.value) || diffBase }) }
  }).catch(() => null);
  if (!v) return null;

  const bv = actor.system.virtues?.conscience?.value ?? 1, hv = q.faith ?? 0;
  const sinRow = D.pietySins.find(s => s.rating === v.sin);
  const res = await rollPool({ actor, pool: Math.max(1, bv + hv), difficulty: v.diff, label: t("PietyCheckTitle"),
    detail: `${actor.traitLabel("virtues.conscience")} (${bv}) + ${D.virtues.faith?.name ?? "Вера"} (${hv}) · ${sinRow?.sin ?? ""}` });
  if (!res) return null;

  if (res.successes > 0) {
    await actor.update(spendConvictionUpdate(actor, 1));
    await notice(actor, "fa-scale-balanced", t("PietyRepent", { name: esc(actor.name) }));
  } else {
    const next = Math.max(0, (q.piety ?? 0) - 1);
    await actor.update({ "system.inquisitor.piety": next });
    await notice(actor, "fa-heart-crack", t(res.outcome === "botch" ? "PietyBotch" : "PietyLost", { name: esc(actor.name), n: next }), "is-sin");
    if (res.outcome === "botch") await curseRoll(actor, { primaryBotch: true });
  }
  return res;
}

/** Бросок по таблице обретения Проклятия (1d10 + модификаторы). */
export async function curseRoll(actor, preset = {}) {
  const q = actor.system.inquisitor ?? {}, D = INQ();
  const callous = isCallous(actor) ? 1 : 0;
  const heavyCurses = (q.curses ?? []).filter(k => (curseOf(k)?.stage ?? 1) > 1).length;
  const murnau = q.order === "houseMurnau" ? 1 : 0;
  const allThree = HIGHER_KEYS.every(k => (q[k] ?? 0) >= 1) ? -1 : 0;
  const fives = -HIGHER_KEYS.filter(k => (q[k] ?? 0) >= 5).length;
  const autoMod = callous + heavyCurses + murnau + allThree + fives;

  const content = `<div class="r-edge-form">
    <p class="r-edge-text">${esc(t("CurseRollDesc", { mod: autoMod >= 0 ? `+${autoMod}` : autoMod }))}</p>
    <ul class="r-fifth-list">
      <li><label><input type="checkbox" name="primary" ${preset.primaryBotch ? "checked" : ""}> ${esc(t("CurseMod.primary"))}</label></li>
      <li><label><input type="checkbox" name="other"> ${esc(t("CurseMod.other"))}</label></li>
      <li><label><input type="checkbox" name="newCat" ${preset.newCat ? "checked" : ""}> ${esc(t("CurseMod.newCat"))}</label></li>
      <li><label><input type="checkbox" name="nonMurnau" ${preset.nonMurnau ? "checked" : ""}> ${esc(t("CurseMod.nonMurnau"))}</label></li>
    </ul>
  </div>`;
  const v = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("CurseRollTitle") }, classes: ["vtm20", "r-dialog", "r-type-hunter"], position: { width: 480 }, content,
    ok: { label: t("RollBtn"), callback: (ev, btn) => { const f = btn.form.elements;
      return (f.primary.checked ? 1 : 0) + (f.other.checked ? -1 : 0) + (f.newCat.checked ? 1 : 0) + (f.nonMurnau.checked ? 1 : 0); } }
  }).catch(() => null);
  if (v == null) return null;

  const r = await (new Roll("1d10")).evaluate();
  const total = r.total + autoMod + v;
  const row = D.curseTable.find(x => total <= x.max) ?? D.curseTable.at(-1);
  if (total <= 0) await actor.update({ "system.inquisitor.conviction": Math.min(10, (q.conviction ?? 0) + 1) });
  else if (total >= 4 && total <= 6) await actor.update(spendConvictionUpdate(actor, 2));
  await notice(actor, "fa-bolt", `<b>${esc(t("CurseRollTitle"))}</b>: 1d10 (${r.total}) ${autoMod + v >= 0 ? "+" : "−"} ${Math.abs(autoMod + v)} = <b>${total}</b> — ${esc(row?.result ?? "")}`, total >= 7 ? "is-sin" : "");
  return total;
}

/** Использовать Святые мощи раз за историю (сложность 6) для восстановления Убеждённости до Благочестия. */
export async function relicRestore(actor) {
  const q = actor.system.inquisitor ?? {};
  const relic = actor.items.find(i => i.type === "background" && (i.system.source === "Holy Relics" || i.name === "Святые мощи"))?.system.value ?? 0;
  if (!relic) return ui.notifications.warn(t("NoRelicBg"));
  if (q.relicUsed && !game.user.isGM) return ui.notifications.warn(t("RelicAlreadyUsed"));
  const res = await rollPool({ actor, pool: relic, difficulty: 6, label: t("RelicRestoreTitle"), detail: `${t("RelicBgName")} (${relic})` });
  if (!res) return null;
  const gained = res.successes > 0 ? Math.max(0, Math.min(q.piety ?? 0, (q.conviction ?? 0) + res.successes) - (q.conviction ?? 0)) : 0;
  await actor.update({ "system.inquisitor.conviction": Math.min(10, (q.conviction ?? 0) + gained), "system.inquisitor.relicUsed": true });
  await notice(actor, "fa-cross", t("RelicRestored", { name: esc(actor.name), n: gained }));
  return res;
}

/* ── Добавление из Библиотеки ───────────────────────────────────────────── */

async function payConvictionOrFree(actor, cost, title, allowCocytus = false) {
  if (game.user.isGM) return true;
  if (isCocytus(actor) && !allowCocytus) { ui.notifications.warn(t("CocytusNoBlessing")); return false; }
  const q = actor.system.inquisitor ?? {}, total = (q.conviction ?? 0) + (q.bank ?? 0);
  if (total < cost) { ui.notifications.warn(t("NoBankTotal", { need: cost, have: total })); return false; }
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title }, content: `<p>${t("BuyWithConv", { name: esc(title), cost, bank: q.bank ?? 0, conv: q.conviction ?? 0 })}</p>`
  });
  if (!ok) return false;
  const fromBank = Math.min(q.bank ?? 0, cost), fromConv = cost - fromBank;
  await actor.update({ "system.inquisitor.bank": (q.bank ?? 0) - fromBank, "system.inquisitor.conviction": Math.max(0, (q.conviction ?? 0) - fromConv) });
  return true;
}

export async function takeInqOrison(actor, key) {
  const o = orisonOf(key), q = actor.system.inquisitor ?? {};
  if (!o || (q.orisons ?? []).includes(key)) return false;
  if (!(await payConvictionOrFree(actor, 10, o.name))) return false;
  await actor.update({ "system.inquisitor.orisons": [...new Set([...(q.orisons ?? []), key])] });
  return true;
}

export async function takeInqEndowment(actor, key) {
  const e = endowmentOf(key), q = actor.system.inquisitor ?? {};
  if (!e || (q.endowments ?? []).includes(key)) return false;
  const cost = e.stage === 1 ? 15 : e.stage === 2 ? 25 : 35;
  const myStage = stageOf(actor).stage;
  if (e.stage > myStage + 1 && !game.user.isGM) { ui.notifications.warn(t("EndowmentTooHigh")); return false; }
  if (!(await payConvictionOrFree(actor, cost, e.name))) return false;
  const hadCat = (q.endowments ?? []).some(k => endowmentOf(k)?.category === e.category);
  await actor.update({ "system.inquisitor.endowments": [...new Set([...(q.endowments ?? []), key])] });
  if (e.stage > myStage) {
    await notice(actor, "fa-skull-crossbones", t("EndowmentOverStage", { name: esc(actor.name), stage: e.stageLabel }), "is-sin");
  } else if (e.category === "legacies" && q.order !== "houseMurnau") {
    await curseRoll(actor, { nonMurnau: true, newCat: !hadCat });
  }
  return true;
}

export async function takeInqRitual(actor, key) {
  const r = ritualOf(key), q = actor.system.inquisitor ?? {};
  if (!r || (q.rituals ?? []).includes(key)) return false;
  if (maxArtRating(actor) < r.level && !game.user.isGM) { ui.notifications.warn(t("NeedArtForRitual", { n: r.level })); return false; }
  await actor.update({ "system.inquisitor.rituals": [...new Set([...(q.rituals ?? []), key])] });
  return true;
}

export async function takeInqCurse(actor, key) {
  const c = curseOf(key), q = actor.system.inquisitor ?? {};
  if (!c || (q.curses ?? []).includes(key)) return false;
  await actor.update({ "system.inquisitor.curses": [...new Set([...(q.curses ?? []), key])] });
  if (isCocytus(actor)) await notice(actor, "fa-fire-flame-curved", t("CocytusEntered", { name: esc(actor.name) }), "is-sin");
  return true;
}

/** Регистрация карточки риска Убеждённостью и сброса за сцену/сессию. */
export function registerInquisitor() {
  registerCardBlock("inqRisk", (message, f) => {
    if (!f || f.pending) return "";
    const cls = f.outcome === "botch" ? "is-botch" : f.outcome === "failure" ? "is-fail" : "is-win";
    const msg = f.outcome === "botch" ? t("RiskCard.botch")
      : f.outcome === "failure" ? t("RiskCard.fail", { n: f.risk, now: f.now })
      : t("RiskCard.win", { now: f.now });
    return `<div class="r-card-extra r-inq-risk ${cls}"><i class="fa-solid fa-cross"></i> ${esc(msg)}</div>`;
  });
  Hooks.on("vtm20NewSession", async () => {
    if (!game.users.activeGM?.isSelf || !VTM20.isDarkAges()) return;
    for (const a of game.actors.filter(x => x.type === "hunter")) {
      const q = a.system.inquisitor ?? {};
      if (q.riskedScene || q.prayerStreak) await a.update({ "system.inquisitor.riskedScene": false, "system.inquisitor.prayerStreak": 0 });
    }
  });
}
