// module/ui/hud.mjs
// HUD «Герб» вместо панели макросов: персонаж игрока или выделенный токен — квадратный портрет с лентой имени,
// слева крыло «Жизнь и Воля», справа — запасы своего вида (кровь каплями и путь; Ярость и Гнозис; Вера и Мука;
// Убеждённость; Эссенция духа), над портретом — вкладки и дуга печатей: бой (оружие, естественное оружие формы,
// приёмы, защиты), кровь (трата, Мощь, Стремительность, лечение, охота), форма и Ярость Гару, силы (вынесенные
// с листа, облик падшего, второе зрение), прочее. В бою — монеты брони и инициативы. Цвет — по виду (rh-t-*).

import { SYSTEM_ID, VTM20 } from "../config.mjs";
import { applyMood } from "./mood.mjs";
import { snapState, playChanges } from "./pulse.mjs";
import { Codex } from "../data/codex.mjs";
import { RollDialog } from "../dice/dialog.mjs";
import { openAttack, openDefense, weaponsOf, pendingAttacks, defendFromHud, grapplesOf, breakGrapple } from "../combat/combat.mjs";
import { celerityPhaseFor, useCelerityAction } from "../combat/celerity.mjs";
import { phaseOf, declarationOf, openDeclare, declaredActions, kindLabel } from "../combat/turn.mjs";
import { movement, movedThisTurn } from "../combat/movement.mjs";
import { openHunt } from "../apps/night.mjs";
import { rollPowerRef, powerByRef } from "../sheets/actor-sheet.mjs";
import { effectTimer } from "../apps/timers.mjs";
import { W as werewolfData, feraOf, changeForm, rageActions, regenerate, stepSideways, frenzyCheck, giftOf, riteOf, useGift, rollRite } from "../apps/werewolf.mjs";
import { H as hunterData, secondSight, edgesView, useEdge } from "../apps/hunter.mjs";
import { isInquisitor, INQ, orderOf, stageOf, isCallous, HIGHER_KEYS, useOrison, useEndowment, useHolyArt, useInqRitual, prayConviction, resistCheck } from "../apps/inquisitor.mjs";
import { numenOf as sorcNumenOf, useNumen as sorcUseNumen, useRitual as sorcUseRitual } from "../apps/sorcerer.mjs";
import { paradoxOf, castEffect, castRote, sphereName, aretePool, factionOf, mt, changeQuintessence, paradoxBacklash } from "../apps/mage.mjs";
import { assumeForm } from "../apps/torment.mjs";
import { W as wraithData, shroudOf } from "../apps/wraith.mjs";
import { C as clData, inWyrd, bedlamOf } from "../apps/changeling.mjs";
import { isDaf, dafOrigin, dafCourt } from "../apps/dark-fae.mjs";
import { togglePowerEffect } from "../apps/power-effects.mjs";

const ID = "r-hud";
const t = (k, d) => d ? game.i18n.format(`VTM20.${k}`, d) : game.i18n.localize(`VTM20.${k}`);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
let frame = null;

/** Чей HUD: выделенный свой токен, иначе персонаж игрока. */
function hudActor() {
  const tok = canvas?.tokens?.controlled?.[0];
  if (tok?.actor?.isOwner) return tok.actor;
  return game.user.character ?? null;
}

const enabled = () => game.settings.get(SYSTEM_ID, "hud");

/** Касается ли документ худа: персонаж в худе, его предмет или эффект — или участник идущего боя. */
function concernsHud(doc) {
  const a = doc instanceof Actor ? doc : doc?.parent instanceof Actor ? doc.parent : doc?.parent?.parent instanceof Actor ? doc.parent.parent : null;
  if (!a) return true;
  const me = hudActor();
  if (!me || a === me || a.uuid === me.uuid || a.id === me.id) return true;
  return !!game.combat?.combatants?.some(c => c.actor === a || c.actorId === a.id);
}

function mount() {
  let el = document.getElementById(ID);
  if (el) return el;
  const bottom = document.getElementById("ui-bottom") ?? document.body;
  el = document.createElement("section");
  el.id = ID;
  el.className = "vtm20 r-hud";
  const hotbar = document.getElementById("hotbar");
  if (hotbar?.parentElement === bottom) bottom.insertBefore(el, hotbar); else bottom.appendChild(el);
  el.addEventListener("click", onClick);
  el.addEventListener("contextmenu", ev => {
    const w = ev.target.closest("[data-weapon]");
    if (!w) return;
    ev.preventDefault();
    hudActor()?.items.get(w.dataset.weapon)?.sheet.render(true);
  });
  return el;
}

/** Значок оружия по названию (у предметов один общий значок); иначе — по виду оружия. */
const WEAPON_GLYPHS = [
  [/когти|claws?/i, "fa-paw"], [/лук|арбалет|bow|crossbow/i, "fa-bow-arrow"], [/коса|scythe/i, "fa-scythe"], [/серп|sickle/i, "fa-sickle"],
  [/нож|кинжал|стилет|бритв|скальпел|knife|dagger|stiletto|razor|scalpel/i, "fa-dagger"], [/меч|сабл|шпаг|рапир|клинок|палаш|катан|sword|saber|sabre|rapier|blade|katana|foil/i, "fa-sword"],
  [/топор|секир|алебард|тесак|axe|hatchet|halberd|cleaver/i, "fa-axe"], [/молот|кувалд|hammer|maul|sledge/i, "fa-hammer-war"], [/бит[аы]|bat\b/i, "fa-baseball-bat"],
  [/булав|дубин|палиц|кистен|моргенштерн|mace|club|flail|morningstar|baton/i, "fa-mace"], [/посох|шест|копь|пика|трост|staff|spear|pike|lance|cane/i, "fa-staff"],
  [/пистол|револьвер|ружь|мушкет|винтов|карабин|автомат|пулем|дробов|обрез|pistol|revolver|musket|rifle|carbine|shotgun|smg|gun/i, "fa-gun"], [/кастет|кулак|knuckle|brass|fist/i, "fa-hand-back-fist"]
];
function weaponGlyph(w) {
  return WEAPON_GLYPHS.find(([re]) => re.test(w.name ?? ""))?.[1]
    ?? { brawl: "fa-hand-back-fist", melee: "fa-khanda", firearms: "fa-gun", thrown: "fa-bullseye" }[w.kind] ?? "fa-khanda";
}

/** Вид персонажа для HUD: свой набор запасов, действий и цвета (styles/r-hud.css, rh-t-*). */
function kindOf(a) {
  if (a.type === "ghoul" && a.system.ghoulType === "dhampir") return "dhampir";
  if (a.isSpirit) return "spirit";
  return a.type;
}

/** Вторая строка таблички: клан и поколение, племя и аугурия с Рангом, Дом и Облик, кредо… */
function subtitleOf(a, kind) {
  const s = a.system, typeName = game.i18n.localize(`TYPES.Actor.${a.type}`), lbl = x => x ? VTM20.label(x) : "";
  switch (kind) {
    case "vampire": return [Codex.clan(s.clan)?.name ?? typeName, game.i18n.format("VTM20.GenerationN", { n: s.generation })].filter(Boolean).join(" · ");
    case "dhampir": return [t("Hud.Kind.dhampir"), Codex.clan(Codex.traitClan(s.dhampir?.antecedentClan))?.name ?? ""].filter(Boolean).join(" · ");
    case "werewolf": {
      const D = werewolfData(), w = s.werewolf, fera = feraOf(a);
      const who = fera ? lbl(fera) : lbl(D.tribes.find(x => x.key === w.tribe));
      return [who, fera ? "" : lbl(D.auspices.find(x => x.key === w.auspice)), t("Hud.Rank", { n: w.rank })].filter(Boolean).join(" · ");
    }
    case "demon": { const h = Codex.house(s.house), eb = !!s.earthbound || VTM20.isDarkAges(); return [h?.name ?? (eb ? t("Creator.Earthbound") : typeName), h?.visages?.[s.visage] || (eb ? t("Demon.Earthbound") : "")].filter(Boolean).join(" · "); }
    case "hunter": {
      if (isInquisitor(a)) { const o = orderOf(s.inquisitor?.order); return [o?.name ?? t("Inquisitor.TypeLabel"), stageOf(a).name].filter(Boolean).join(" · "); }
      const c = hunterData().creeds.find(x => x.key === s.hunter?.creed); return c ? `${c.name} · ${c.who}` : typeName;
    }
    case "mage": return factionOf(a)?.name ?? typeName;
    case "wraith": {
      const w = s.wraith, D = wraithData(), legion = D.legions?.find(x => x.key === w.legion)?.name ?? "";
      if (w.spectre?.on) return [t("Wraith.Spectre.Title"), D.castes?.find(c => c.key === w.spectre.caste)?.name].filter(Boolean).join(" · ");
      if (w.projector?.on) return [t("Wraith.Proj.Title"), D.shades?.find(x => x.key === w.projector.shade)?.name].filter(Boolean).join(" · ");
      return [w.risen?.on ? t("Wraith.Risen.Title") : legion || typeName, D.arcanoi?.find(x => x.key === w.guild)?.guild].filter(Boolean).join(" · ");
    }
    case "changeling": {
      const c = s.changeling, D = clData();
      if (isDaf(a)) {
        const d = c.daf ?? {};
        return [dafOrigin(d.origin)?.name ?? t("Fae.Daf.TypeLabel"), dafCourt(d.court)?.name, d.state ? t(`Fae.Daf.State.${d.state}`) : ""].filter(Boolean).join(" · ");
      }
      return [D.kiths?.find(k => k.key === c.kith)?.name ?? typeName, D.seemings?.find(x => x.key === c.seeming)?.name, c.court ? t(`Changeling.Court.${c.court}`) : ""].filter(Boolean).join(" · ");
    }
    case "mortal": return s.kinfolk?.on ? t("Hud.Kind.kinfolk") : s.kami?.on ? t("Hud.Kind.kami") : s.fomor?.on ? t("Hud.Kind.fomor") : typeName;
    case "spirit": return [t("Hud.Kind.spirit"), s.kind].filter(Boolean).join(" · ");
    default: return s.kind || typeName;
  }
}

/* ── «Герб»: квадратный портрет в центре, крылья-знамёна по бокам (слева Жизнь и Воля, справа запасы вида),
   над ним — вкладки и дуга печатей-действий; броня и инициатива — монетами на плечах портрета, только в бою ── */

const tabOf = new Map();   // открытая вкладка печатей — своя у каждого персонажа (id актёра → ключ)
let pop = null;           // открытый над HUD список сил одной группы (ключ группы) или null

/**
 * Освоенные силы группами: Дисциплины и пути магии крови (силы до своего уровня), Знания падшего, Дары и ритуалы Гару.
 * Группа — печать во вкладке «Силы»; щелчок открывает над HUD список её сил, щелчок по силе — бросок.
 */
function powerGroups(a, kind) {
  const out = [], by = type => a.items.filter(i => i.type === type && (i.system.value ?? 0) > 0);
  for (const i of by("discipline")) {
    const k = i.system.key, d = Codex.discipline(k), rows = (d?.powers ?? []).map((p, n) => ({ p, n })).filter(x => x.p.level <= i.system.value);
    if (rows.length) out.push({ id: `d:${k}`, label: Codex.disciplineLabel(k), img: foundry.utils.getRoute(Codex.disciplineIcon(k)), lvl: i.system.value,
      rows: rows.map(x => ({ name: x.p.name, level: x.p.level, act: "power",
        icon: k === "protean" ? ({ 1: "fa-eye-low-vision", 2: "fa-paw", 3: "fa-mound", 4: "fa-paw", 5: "fa-smog" }[x.p.level] ?? "fa-wand-sparkles") : "",
        attrs: `data-ref="${esc(`${k}|${x.n}`)}"` })) });
  }
  for (const i of by("thaumPath")) {
    const k = i.system.discipline, pd = Codex.bloodPath(k, i.name), pi = (Codex.discipline(k)?.paths ?? []).indexOf(pd);
    const rows = (pd?.powers ?? []).map((p, n) => ({ p, n })).filter(x => x.p.level <= i.system.value);
    if (pi >= 0 && rows.length) out.push({ id: `p:${k}:${pi}`, label: i.name, img: foundry.utils.getRoute(Codex.disciplineIcon(k)), lvl: i.system.value,
      rows: rows.map(x => ({ name: x.p.name, level: x.p.level, act: "power", attrs: `data-ref="${esc(`${k}|path|${pi}|${x.n}`)}"` })) });
  }
  for (const i of by("lore")) {
    const L = Codex.lore(i.system.key), rows = (L?.powers ?? []).map((p, n) => ({ p, n })).filter(x => x.p.level <= i.system.value);
    if (rows.length) out.push({ id: `l:${i.system.key}`, label: L.name ?? i.name, icon: "fa-book-skull", lvl: i.system.value,
      rows: rows.map(x => ({ name: x.p.name, level: x.p.level, act: "power", attrs: `data-ref="${esc(`lore:${i.system.key}|${x.n}`)}"` })) });
  }
  if (kind === "werewolf") {
    const w = a.system.werewolf, gifts = (w.gifts ?? []).map(giftOf).filter(Boolean).sort((x, y) => x.level - y.level || x.name.localeCompare(y.name, "ru"));
    if (gifts.length) out.push({ id: "gifts", label: t("Werewolf.Gifts"), icon: "fa-paw", rows: gifts.map(g => ({ name: g.name, level: g.level, act: "gift", attrs: `data-key="${esc(g.key)}"` })) });
    const rites = (w.rites ?? []).map(k => riteOf(k)).filter(Boolean);
    if (rites.length) out.push({ id: "rites", label: t("Werewolf.Rites"), icon: "fa-hands-praying", rows: rites.map(r => ({ name: r.name, level: r.level || 0, act: "rite", attrs: `data-key="${esc(r.key)}"` })) });
  }
  // Охотник / Инквизитор: в Тёмных веках — Орисоны, Дарования, Святое Искусство и Обряды; иначе — Грани H:tR
  if (kind === "hunter" && isInquisitor(a)) {
    const D = INQ(), q = a.system.inquisitor ?? {};
    const oris = (q.orisons ?? []).map(k => D.orisons.find(x => x.key === k)).filter(Boolean);
    if (oris.length) out.push({ id: "inq:orisons", label: t("Inquisitor.Orisons"), icon: "fa-hands-praying",
      rows: oris.map(o => ({ name: o.name, level: 0, act: "inqOrison", attrs: `data-key="${esc(o.key)}"` })) });
    const ends = (q.endowments ?? []).map(k => D.endowments.find(x => x.key === k)).filter(Boolean);
    const endRows = ends.flatMap(e => HIGHER_KEYS.filter(ak => (q[ak] ?? 0) >= 1 && e.aspects?.[ak]).map(ak => ({
      name: `${e.name} · ${D.virtues?.[ak]?.name ?? ak}`, level: e.stage, act: "inqEndow", attrs: `data-key="${esc(e.key)}" data-aspect="${ak}"` })));
    if (endRows.length) out.push({ id: "inq:endow", label: t("Inquisitor.Endowments"), icon: "fa-cross", rows: endRows });
    for (const art of D.arts ?? []) {
      const v = q.arts?.[art.key] ?? 0;
      if (v > 0) out.push({ id: `inq:art:${art.key}`, label: art.name, icon: "fa-book-bible", lvl: v,
        rows: art.levels.filter(l => l.level <= v).map(l => ({ name: l.name, level: l.level, act: "inqArt", attrs: `data-path="${esc(art.key)}" data-level="${l.level}"` })) });
    }
    const rits = (q.rituals ?? []).map(k => D.rituals.find(x => x.key === k)).filter(Boolean);
    if (rits.length) out.push({ id: "inq:rituals", label: t("Inquisitor.Rituals"), icon: "fa-scroll",
      rows: rits.map(r => ({ name: r.name, level: r.level, act: "inqRitual", attrs: `data-key="${esc(r.key)}"` })) });
  } else if (kind === "hunter") for (const g of edgesView(a)) if (g.edges.length)
    out.push({ id: `e:${g.path}`, label: g.name, icon: "fa-eye", rows: g.edges.map(e => ({ name: e.name, level: e.level, act: "edge", attrs: `data-key="${esc(e.key)}"` })) });
  // Колдун: нумины — бросок Пути (Атрибут-проводник + Способность Пути) или феномена (Воля); ритуалы — тем же броском Пути
  if (a.system.sorcerer?.on) {
    const nm = a.system.sorcerer.numina.filter(n => n.dots > 0);
    if (nm.length) out.push({ id: "numina", label: t("Sorcerer.Numina"), icon: "fa-hand-sparkles",
      rows: nm.map(n => ({ name: sorcNumenOf(n.key)?.name ?? n.key, level: n.dots, act: "numen", attrs: `data-key="${esc(n.key)}"` })) });
    const rit = a.system.sorcerer.rituals;
    if (rit.length) out.push({ id: "sorcRituals", label: t("Sorcerer.Rituals"), icon: "fa-book-skull",
      rows: rit.map((r, i) => ({ name: r.name, level: r.level, act: "sorcRitual", attrs: `data-i="${i}"` })) });
  }
  // Призрак: каждый Арканос — группа, строки — известные уровни (Общий и Посвящённый); Тёмные у Спектра, свои у Восставшего,
  // местные Арканои другого Тёмного Царства
  if (kind === "wraith") {
    const w = a.system.wraith, D = wraithData(), ROM = ["I", "II", "III", "IV", "V"];
    for (const arc of D.arcanoi ?? []) {
      const r = w.arcanoi[arc.key], value = r?.value ?? 0;
      if (!value) continue;
      const known = arc.levels.filter(l => l.level <= value && (l.kind === "common" ? !r.skip.includes(l.level) : r.initiate.includes(l.level)));
      if (known.length) out.push({ id: `w:${arc.key}`, label: arc.name, icon: arc.icon, lvl: value,
        rows: known.map(l => ({ name: l.name, level: ROM[l.level - 1], act: "wrArt", icon: l.kind === "initiate" ? "fa-key" : "fa-circle",
          attrs: `data-key="${arc.key}" data-level="${l.level}" data-kind="${l.kind}"` })) });
    }
    const extra = (list, vals, act, idOf, attrsOf) => { for (const x of list ?? []) { const v = vals?.[x.key] ?? 0; if (!v) continue;
      out.push({ id: idOf(x), label: x.name, icon: x.icon ?? "fa-yin-yang", lvl: v, rows: x.levels.map((l, i) => ({ l, i })).filter(({ l }) => l.level <= v)
        .map(({ l, i }) => ({ name: l.name, level: l.level, act, attrs: attrsOf(x, l, i) })) }); } };
    if (w.spectre?.on) extra(D.darkArcanoi, w.spectre.dark, "spDark", x => `sd:${x.key}`, (x, l) => `data-key="${x.key}" data-level="${l.level}"`);
    if (w.risen?.on) extra(D.risenArcanoi, w.risen.arcanoi, "rsArt", x => `rs:${x.key}`, (x, l) => `data-key="${x.key}" data-level="${l.level}"`);
    extra(D.realmArcanoi, w.realm?.arcanoi, "rlArt", x => `rl:${x.key}`, (x, l, i) => `data-key="${x.key}" data-i="${i}"`);
  }
  // Подменыш: каждое Искусство — группа, строки — уровни до рейтинга (щелчок — окно кантрипа с этим Искусством и уровнем)
  if (kind === "changeling") {
    const c = a.system.changeling, ROM = ["I", "II", "III", "IV", "V"];
    for (const art of clData().arts ?? []) {
      const v = c.arts?.[art.key] ?? 0;
      if (!v) continue;
      out.push({ id: `cl:${art.key}`, label: art.name, icon: "fa-wand-sparkles", lvl: v,
        rows: art.levels.filter(l => l.level <= v).map(l => ({ name: l.name, level: ROM[l.level - 1], act: "clArt", icon: l.type === "wyrd" ? "fa-sun" : "fa-cloud",
          attrs: `data-key="${art.key}" data-level="${l.level}"` })) });
    }
  }
  // Сферы мага — одной группой: щелчок открывает окно чародейства с этой Сферой
  if (kind === "mage") {
    const sp = VTM20.mageSpheres.filter(k => (a.system.mage?.spheres?.[k] ?? 0) > 0);
    if (sp.length) out.push({ id: "spheres", label: t("Mage.Spheres"), icon: "fa-hat-wizard", lvl: aretePool(a),
      rows: sp.map(k => ({ name: sphereName(a, k), level: a.system.mage.spheres[k], act: "sphere", attrs: `data-key="${k}"` })) });
    // ротэ — готовые эффекты: щелчок открывает окно чародейства с уже выставленными Сферами
    const rotes = a.system.mage?.rotes ?? [];
    if (rotes.length) out.push({ id: "rotes", label: mt(a, "Rotes"), icon: "fa-scroll",
      rows: rotes.map((r, i) => ({ name: r.name || "—", level: "", act: "rote", attrs: `data-i="${i}" data-tooltip="${esc([r.spheres, r.text].filter(Boolean).join(" — "))}"`, icon: "fa-hat-wizard" })) });
  }
  return out;
}

/** Точки и клетки — как на листе: n из max, вид заливки классом. */
const dots = (n, max, fill = "") => Array.from({ length: max }, (_, i) => `<i class="d${i < n ? ` on ${fill}` : ""}"></i>`).join("");
const boxes = (n, max, fill = "") => Array.from({ length: max }, (_, i) => `<i class="b${i < n ? ` on ${fill}` : ""}"></i>`).join("");
const DROP = "M12 2C12 2 4 12 4 18a8 8 0 0 0 16 0C20 12 12 2 12 2z";
/** Капля залита на p процентов снизу (неполная — при запасе больше 20, где капля стоит несколько пунктов). */
const drop = p => `<svg class="dr" viewBox="0 0 24 30" aria-hidden="true"><defs><linearGradient id="rh-bf-${p}" x1="0" y1="1" x2="0" y2="0">
  <stop offset="0" stop-color="#7d161c"/><stop offset="${p}%" stop-color="#c4474c"/><stop offset="${p}%" stop-color="#c4474c" stop-opacity="0"/></linearGradient></defs>
  <path d="${DROP}" fill="url(#rh-bf-${p})" stroke="${p > 0 ? "#c4474c" : "rgba(196,71,76,.45)"}" stroke-width="2"/></svg>`;
const row = html => `<span class="rh-row">${html}</span>`;

/** Строка крыла: подпись (с пометками ниже), шкалы, число. */
const line = (label, rows, num, { notes = [], tip = "", act = "" } = {}) => `<span class="rh-lbl"${tip ? ` data-tooltip="${esc(tip)}"` : ""}>${esc(label)}${notes.map(n => `<small>${esc(n)}</small>`).join("")}</span>
  <${act ? `a data-act="${act}"` : "span"} class="rh-scales"${tip ? ` data-tooltip="${esc(tip)}"` : ""}>${rows.map(row).join("")}</${act ? "a" : "span"}><b class="rh-num">${num}</b>`;

/** Кровь: до 20 — капля на пункт рядами по 10, больше — 10 капель, каждая стоит запас ÷ 10 (неполная залита частично). */
/** Полоса «мой ход» над гербом: что персонажу важно в этом ходу боя — одним взглядом, без листа. */
function turnBar(a, combatant) {
  const combat = game.combat, order = combat.turns.findIndex(c => c.id === combatant.id) + 1, d = declarationOf(a, combat);
  const item = (icon, val, cap, tip, act = "", cls = "") => `<${act ? `a data-act="${act}"` : "span"} class="rh-tb ${cls}" data-tooltip="${esc(tip)}"><i class="fa-solid ${icon}"></i><b>${val}</b><small>${esc(cap)}</small></${act ? "a" : "span"}>`;
  const parts = [item("fa-list-ol", `${order}/${combat.turns.length}`, t("Hud.Turn.Order", { r: combat.round }), t("Hud.Turn.OrderTip", { r: combat.round, n: order, of: combat.turns.length }))];
  parts.push(item(d ? "fa-bullhorn" : "fa-bullhorn", esc(d ? (d.kind === "multi" ? t("Turn.MultiN", { n: d.actions }) : kindLabel(d.kind, a)) : t("Hud.Turn.NoDecl")), t("Hud.Turn.Decl"),
    d?.text ? d.text : t("Turn.DeclareTip"), "declare", d ? "" : "is-warn"));
  parts.push(item("fa-layer-group", declaredActions(a), t("Hud.Turn.Actions"), t("Hud.Turn.ActionsTip")));
  if (a.hasBlood) { const per = a.system.blood.perTurn ?? 1, sp = a.bloodSpentThisTurn ?? 0;
    parts.push(item("fa-droplet", `${sp}/${per}`, t("Hud.Turn.Blood"), t("Hud.BloodTipTurn", { n: per, spent: sp }), "", sp >= per ? "is-full" : "")); }
  const mv = movement(a);
  if (mv) { const moved = movedThisTurn(a);
    parts.push(item(mv.jog == null ? "fa-person-walking" : "fa-person-running", [mv.walk, mv.jog, mv.run].filter(n => n != null).join("/"), moved ? t("Hud.Turn.Moved") : t("Hud.Turn.Move"),
      t("Combat.Move.Tip", { w: mv.walk, j: mv.jog ?? "—", r: mv.run ?? "—" }), "", moved ? "is-moved" : "")); }
  return `<div class="rh-turnbar">${parts.join("")}</div>`;
}

function bloodLine(a) {
  const b = a.system.blood, perTurn = b.perTurn ?? 1, spent = a.bloodSpentThisTurn ?? 0, inFight = !!game.combat?.started;
  const tip = inFight ? t("Hud.BloodTipTurn", { n: perTurn, spent }) : t("Hud.BloodTip", { n: perTurn });
  let rows;
  const notes = [t("Hud.PerTurn", { n: perTurn })];
  if (b.max <= 20) {
    rows = [];
    for (let s = 0; s < b.max; s += 10) rows.push(Array.from({ length: Math.min(10, b.max - s) }, (_, i) => drop(s + i < b.value ? 100 : 0)).join(""));
  } else {
    const per = Math.ceil(b.max / 10);
    rows = [Array.from({ length: 10 }, (_, i) => drop(Math.round(Math.clamp((b.value - i * per) / per, 0, 1) * 100))).join("")];
    notes.push(t("Hud.DropIs", { n: per }));
  }
  return line(t("Hud.Blood"), rows, `${b.value}<small>/${b.max}</small>`, { notes, tip, act: "spend" });
}

/** Левое крыло: Жизнь (клетки листа с отметками урона, штраф — в подсказке) и Воля. */
function leftWing(s) {
  const last = s.health.levels.reduce((n, l, i) => l.state && l.state !== "empty" && l.state !== "none" ? i : n, -1);
  // Стан лиха (форма зуло): лишние «Синяки» перед шкалой
  const extra = (s.health.extra ?? []).map(l => `<i class="hb is-extra is-${l.state}" data-tooltip="${esc(t("Zulo.ExtraCell"))}">${l.state === "empty" ? "" : VTM20.damageTypes[l.state]?.mark ?? ""}</i>`).join("");
  const cells = extra + s.health.levels.map((l, i) => `<i class="hb is-${l.state}${i === last ? " is-current" : ""}${i === s.health.levels.length - 1 ? " is-last" : ""}" data-tooltip="${esc(game.i18n.localize(l.label))}">${l.state === "empty" || l.state === "none" ? "" : VTM20.damageTypes[l.state]?.mark ?? ""}</i>`).join("");
  const note = s.health.damage ? `${game.i18n.localize(`VTM20.Health.${s.health.status}`)}${s.health.penalty ? ` ${s.health.penalty}` : ""}` : t("Health.healthy");
  const w = s.willpower;
  return `<span class="rh-lbl">${esc(t(s.wraith ? "Wraith.Corpus" : "Sheet.Health"))}</span><span class="rh-scales"><span class="rh-row is-health">${cells}</span></span><b class="rh-num rh-wound ${s.health.damage ? "is-hurt" : ""}">${esc(note)}</b>
    ${line(t("Willpower"), [dots(w.permanent, 10, "bone"), boxes(w.temporary, w.permanent)], `${w.temporary}<small>/${w.permanent}</small>`)}`;
}

/** Правое крыло: запасы своего вида — кровь и путь, Ярость и Гнозис, Вера и Мука, Убеждённость, Эссенция духа… */
function rightWing(a, kind) {
  const s = a.system, out = [];
  const moral = () => s.morality && out.push(line(Codex.path(s.morality.path)?.name ?? t("Humanity"), [dots(s.morality.value, 10)], s.morality.value));
  if (a.hasBlood) { out.push(bloodLine(a)); moral(); }
  else if (kind === "werewolf") {
    const w = s.werewolf;
    out.push(line(t("Werewolf.Rage"), [dots(w.rage.permanent, 10, "rage"), boxes(w.rage.value, 10, "rage")], `${w.rage.value}<small>/${w.rage.permanent}</small>`, { tip: t("Hud.RageTip") }));
    out.push(line(t("Werewolf.Gnosis"), [dots(w.gnosis.permanent, 10, "gnosis"), boxes(w.gnosis.value, w.gnosis.permanent, "gnosis")], `${w.gnosis.value}<small>/${w.gnosis.permanent}</small>`, { tip: t("Hud.GnosisTip") }));
  } else if (kind === "demon") {
    out.push(line(t("Demon.Faith"), [dots(s.faith?.permanent ?? 0, 10, "gold"), boxes(s.faith?.temporary ?? 0, 10, "gold")], `${s.faith?.temporary ?? 0}<small>/${s.faith?.permanent ?? 0}</small>`));
    out.push(line(t("Demon.Torment"), [dots(s.torment?.permanent ?? 0, 10, "torment"), boxes(s.torment?.temporary ?? 0, 10, "torment")], s.torment?.permanent ?? 0, { tip: t("Hud.TormentTip", { n: s.torment?.temporary ?? 0 }) }));
  } else if (kind === "hunter" && isInquisitor(a)) {
    const q = s.inquisitor ?? {}, cal = isCallous(a);
    out.push(line(t("Inquisitor.Piety"), [dots(q.piety ?? 0, 10, "gold")], q.piety ?? 0, { tip: cal ? t("Inquisitor.CallousHint") : t("Inquisitor.PietyHint") }));
    out.push(line(t("Inquisitor.Conviction"), [dots(q.conviction ?? 0, 10, cal ? "rage" : "amber")],
      `${q.conviction ?? 0}${q.bank ? `<small> (+${q.bank})</small>` : ""}`, { tip: t("Inquisitor.ConvHint") }));
  } else if (kind === "hunter") {
    // у охотника нет Человечности — его мораль в Добродетелях: Милосердие, Прозрение, Рвение
    out.push(line(t("Hunter.Conviction"), [dots(s.hunter?.conviction ?? 0, 10, "amber")], s.hunter?.conviction ?? 0));
    const V = hunterData().virtues ?? {};
    const vk = ["mercy", "vision", "zeal"];
    out.push(line(t("Sheet.Virtues"), vk.map(k => dots(s.hunter?.[k] ?? 0, 5, "amber")), vk.map(k => s.hunter?.[k] ?? 0).join("·"),
      { tip: vk.map(k => `${V[k] ?? k}: ${s.hunter?.[k] ?? 0}`).join(", ") }));
  } else if (kind === "mage") {
    // маг: Арете — кубики магии; Квинтэссенция и Парадокс — две стороны одного колеса
    const m = s.mage;
    out.push(line(t("Mage.Arete"), [dots(m.arete, 10, "gold")], m.arete));
    out.push(line(t("Mage.Quintessence"), [boxes(Math.min(m.quintessence, 10), 10, "gold"), boxes(Math.max(0, m.quintessence - 10), 10, "gold")], `${m.quintessence}<small> · ${t("Mage.Paradox")} ${paradoxOf(a)}</small>`, { tip: t("Mage.WheelHint") }));
  } else if (kind === "wraith") {
    const w = s.wraith;
    if (w.spectre?.on) out.push(line(t("Wraith.Spectre.Angst"), [boxes(w.spectre.angst, 10, "rage")], `${w.spectre.angst}<small>/10</small>`, { tip: t("Wraith.Spectre.HealHint"), act: "wrHeal" }));
    else out.push(line(t("Wraith.Pathos"), [boxes(w.pathos.value, 10, "bone")], `${w.pathos.value}<small>/${Math.min(10, w.pathos.max ?? 10)}</small>`, { tip: t("Wraith.HealHint"), act: "wrHeal" }));
    // точный счёт Тени (и Психеи) — у рассказчика и проводника, игрок его не знает (гл. 6, гл. 10)
    if (game.user.isGM) {
      if (w.spectre?.on) out.push(line(t("Wraith.Spectre.Psyche"), [dots(w.spectre.psyche.rating, 10, "gold"), boxes(w.spectre.psyche.pool, 10, "gold")], `${w.spectre.psyche.pool}<small>/${w.spectre.psyche.rating}</small>`));
      else out.push(line(w.projector?.on ? t("Wraith.Angst") : t("Wraith.Shadow"), [dots(w.shadow.angst.permanent, 10, "torment"), boxes(w.shadow.angst.temporary, 10, "torment")],
        `${w.shadow.angst.temporary}<small>/${w.shadow.angst.permanent}</small>`, { tip: t("Wraith.AngstHint") }));
    }
  } else if (kind === "changeling" && isDaf(a)) {
    const d = s.changeling.daf ?? {};
    out.push(line(t("Fae.Daf.Mists"), [dots(d.mists?.permanent ?? 0, 10, "glamour"), boxes(d.mists?.temporary ?? 0, 10, "glamour")], `${d.mists?.temporary ?? 0}<small>/${d.mists?.permanent ?? 0}</small>`,
      { tip: t("Fae.Daf.MistsHint") }));
    out.push(line(t("Fae.Daf.Weaving"), [dots(d.weaving?.permanent ?? 0, 10, "banality"), boxes(d.weaving?.temporary ?? 0, 10, "banality")], `${d.weaving?.temporary ?? 0}<small>/${d.weaving?.permanent ?? 0}</small>`,
      { tip: t("Fae.Daf.WeavingHint") }));
    out.push(line(t("Fae.Daf.Echoes"), [boxes(Math.min(10, d.echoes ?? 0), 10, "nightmare")], `${d.echoes ?? 0}`,
      { tip: t("Fae.Daf.EchoesHint") }));
  } else if (kind === "changeling") {
    // подменыш (C20, гл. 6): Гламур — рейтинг и пул, Банальность — рейтинг и пул (выше Гламура — Туманы), Кошмар и Дисбаланс
    const c = s.changeling;
    out.push(line(t("Changeling.Glamour"), [dots(c.glamour.permanent, 10, "glamour"), boxes(c.glamour.temporary, 10, "glamour")], `${c.glamour.temporary}<small>/${c.glamour.permanent}</small>`,
      { tip: t("Changeling.Epi.Hint"), act: "clEpiphany" }));
    out.push(line(t("Changeling.Banality"), [dots(c.banality.permanent, 10, "banality"), boxes(c.banality.temporary, 10, "banality")],
      `${c.banality.permanent}${c.mists ? `<small> · ${t("Changeling.Mists")}</small>` : ""}`, { tip: t("Changeling.BanalityHint") }));
    out.push(line(t("Changeling.Nightmare"), [boxes(c.nightmare, 10, "nightmare")], `${c.nightmare}${c.imbalance ? `<small> · ${c.imbalance}</small>` : ""}`,
      { tip: [t("Changeling.NightmareHint"), c.imbalance ? `${t("Changeling.Imbalance")}: ${c.imbalance}` : ""].filter(Boolean).join(" ") }));
  } else if (kind === "spirit") {
    const sp = s.spirit, e = sp.essence;
    out.push(line(t("Hud.Essence"), [boxes(Math.round(e.value / Math.max(1, e.max) * 10), 10, "gnosis")], `${e.value}<small>/${e.max}</small>`, { tip: t("Hud.EssenceTip") }));
    out.push(line(t("Werewolf.Rage"), [dots(sp.rage, 10, "rage")], sp.rage), line(t("Werewolf.Gnosis"), [dots(sp.gnosis, 10, "gnosis")], sp.gnosis));
  } else {
    moral();
    if (s.kinfolk?.on && s.kinfolk.gnosis) out.push(line(t("Werewolf.Gnosis"), [dots(s.kinfolk.gnosis, 10, "gnosis")], s.kinfolk.gnosis));
    if (s.kami?.on) out.push(line(t("Werewolf.Gnosis"), [dots(s.kami.gnosis, 10, "gnosis")], s.kami.gnosis));
    const rage = s.kami?.on ? s.kami.rage : s.fomor?.on ? s.fomor.rage : 0;
    if (rage) out.push(line(t("Werewolf.Rage"), [dots(rage, 10, "rage")], rage));
  }
  return out.join("");
}

/** Печать действия: круглая кнопка со значком (или картинкой), подпись, точки уровня; on — включено, man — приём. */
function seal(act, icon, label, { tip = "", on = false, man = false, img = "", lvl = 0, attrs = "", badge = "", compact = false } = {}) {
  // Печать дисциплины всегда сохраняет свой символ; уровень показывается малым бейджем.
  const face = img ? `<img src="${esc(img)}" alt="">` : `<i class="fa-solid ${icon}"></i>`;
  return `<a class="rh-seal${on ? " is-on" : ""}${man ? " is-man" : ""}${compact ? " is-compact" : ""}" data-act="${act}" ${attrs} data-tooltip="${esc(tip || label)}" aria-label="${esc(tip || label)}">
    <span class="rh-knob">${face}${badge ? `<b class="rh-knob-badge">${badge}</b>` : ""}</span>
    ${compact ? "" : `<span class="rh-seal-l">${esc(label)}</span>${lvl ? `<span class="rh-lvl">${dots(lvl, 5)}</span>` : ""}`}</a>`;
}

/** Вкладки и их печати по виду персонажа. */
function tabsOf(a, kind) {
  const s = a.system, vamp = a.isVampire, tabs = [];
  // Бой: оружие, естественное оружие формы, приёмы (с естественным оружием — под «…»), защиты
  const beastForm = s.fx?.beastForm;
  const noPhysicalAction = !!(s.fx?.earthMeld || s.fx?.mistForm || s.fx?.shadowForm);
  const formWeapons = beastForm === "modified" ? weaponsOf(a).filter(w => w.naturalFormWeapon) : [];
  const weaponChoices = beastForm === "modified" ? formWeapons : (beastForm || noPhysicalAction ? [] : weaponsOf(a));
  const weapons = weaponChoices.slice(0, 3).map(w => seal("attack", weaponGlyph(w), w.name, { attrs: `data-weapon="${w.id}"`,
    tip: `${w.name} · ${w.label} · ${game.i18n.localize(VTM20.damageTypes[w.damageType]?.label ?? "")}` }));
  const natural = (s.formFx?.weapons ?? []).map((w, i) => seal("natural", w.icon ?? (/укус|клык|bite/i.test(w.name) ? "fa-tooth" : "fa-paw"), w.name,
    { attrs: `data-n="${i}"`, tip: `${w.name} · ${game.i18n.localize(VTM20.damageTypes[w.type]?.label ?? "")}` }));
  const man = (k, icon) => seal("maneuver", icon, t(`Combat.M.${k}`), { man: true, attrs: `data-man="${k}"`, tip: [t(`Combat.M.${k}`), t(`Combat.MNote.${k}`)].filter(Boolean).join(" — ") });
  const hasProteanClawItem = a.items.some(i => i.type === "weapon" && i.getFlag?.(SYSTEM_ID, "power") === "protean:2");
  const maneuvers = noPhysicalAction || beastForm === "modified" ? [] : beastForm === "wolf" ? [man("claws", "fa-paw"), man("bite", "fa-tooth")]
    : ["bat", "cobra"].includes(beastForm) ? [man("bite", "fa-tooth")]
    : natural.length ? [] : [man("punch", "fa-hand-fist"), ...(s.fx?.claws && !hasProteanClawItem ? [man("claws", "fa-paw")] : []), vamp ? man("bite", "fa-tooth") : man("clinch", "fa-people-pulling")];
  // фаза заявок: «Заявить» — первой печатью боя (у своего бойца)
  const combat = game.combat, ph = phaseOf(combat);
  const inFight = combat?.started && combat.combatants.some(c => c.actor === a);
  const declareSeal = inFight && ph?.phase === "declare" && ph.round === combat.round && a.isOwner
    ? [seal("declare", "fa-bullhorn", t("Turn.Declare"), { tip: declarationOf(a, combat) ? t("Turn.DeclareChange") : t("Turn.DeclareTip"), on: !declarationOf(a, combat) })] : [];
  // в клинче или захвате — «Вырваться» (встречная Сила + Драка)
  const grip = grapplesOf(a)[0];
  const gripSeal = grip ? [seal("breakFree", "fa-people-pulling", t("Combat.Grapple.break"), { on: true, tip: grip.effect.name })] : [];
  tabs.push({ key: "fight", label: t("Hud.Tab.fight"), seals: [...declareSeal, ...gripSeal, ...weapons, ...natural, ...maneuvers,
    ...(noPhysicalAction ? [] : [seal("attack", "fa-ellipsis", t("Hud.More"), { man: true, tip: t("Hud.AttackTip") })]),
    ...(s.fx?.earthMeld ? [] : [seal("dodge", "fa-person-running", t("Hud.Dodge"), { tip: t("Combat.Defense.dodge") }),
      seal("block", "fa-shield-halved", t("Hud.Block"), { tip: t("Combat.Defense.block") }), seal("parry", "fa-khanda", t("Hud.Parry"), { tip: t("Combat.Defense.parry") })])] });
  if (a.hasBlood) {
    // Мощь за кровь и дополнительные действия Стремительности — на этот ход (Дисциплины/06, 14)
    const pot = a.discipline("potence"), cel = a.discipline("celerity"), b = [seal("spend", "fa-droplet", t("Hud.Spend"), { tip: t("Hud.BloodTip", { n: s.blood.perTurn ?? 1 }) })];
    if (pot) b.push(seal("potence", "fa-hand-fist", Codex.disciplineLabel("potence"), { on: a.potenceActive, tip: t(a.potenceActive ? "Hud.PotenceOnTip" : "Hud.PotenceTip", { n: pot }) }));
    if (cel) b.push(seal("celerity", "fa-forward", Codex.disciplineLabel("celerity"), { on: !!a.celerityActions, badge: a.celerityActions || "", tip: t("Hud.CelerityTip", { n: cel, used: a.celerityActions }) }));
    const celerityTurn = celerityPhaseFor(a);
    if (celerityTurn) b.push(seal("celerityUse", "fa-forward-fast", t("Hud.CelerityUse"), { on: true, badge: celerityTurn.remaining, tip: t("Hud.CelerityUseTip", { n: celerityTurn.remaining }) }));
    b.push(seal("heal", "fa-hand-holding-droplet", t("Hud.Heal"), { tip: t("Sheet.HealHint") }), seal("hunt", "fa-moon", t("Hunt.Button")));
    tabs.push({ key: "blood", label: t("Hud.Tab.blood"), seals: b });
  }
  if (kind === "werewolf") {
    const w = s.werewolf, fera = feraOf(a), list = fera ? fera.forms.map(f => ({ ...f, icon: "fa-paw" })) : VTM20.garouForms;
    tabs.push({ key: "form", label: t("Hud.Form"), seals: list.map(f => seal(f.key === w.form ? "noop" : "form", f.icon ?? "fa-paw", VTM20.label(f),
      { on: f.key === w.form, attrs: `data-form="${f.key}"`, tip: f.key === w.form ? t("Hud.FormNow") : VTM20.label(f) })) });
    const rageTurn = celerityPhaseFor(a);
    tabs.push({ key: "rage", label: t("Werewolf.Rage"), seals: [
      ...(rageTurn ? [seal("celerityUse", "fa-bolt", t("Hud.CelerityUse"), { on: true, badge: rageTurn.remaining, tip: t("Hud.CelerityUseTip", { n: rageTurn.remaining }) })] : []),
      seal("wwActions", "fa-forward-fast", t("Werewolf.Actions"), { tip: t("Werewolf.ActionsHint"), badge: a.celerityActions || "" }),
      seal("wwRegen", "fa-heart-pulse", t("Werewolf.Regen"), { tip: t("Werewolf.RegenHint") }), seal("wwStep", "fa-circle-half-stroke", t("Werewolf.StepSideways"), { tip: t("Werewolf.StepHint") }),
      seal("wwFrenzy", "fa-face-angry", t("Werewolf.Frenzy"), { tip: t("Werewolf.FrenzyHint") })] });
  }
  // Маг: чародейство и колесо — сотворить, вобрать и потратить Квинтэссенцию, откат Парадокса
  if (kind === "mage") {
    const m = s.mage;
    tabs.push({ key: "magic", label: t("Hud.Tab.magic"), seals: [
      seal("mageCast", "fa-hat-wizard", mt(a, "Cast"), { tip: `${mt(a, "CastTitle")} · ${mt(a, "Arete")} ${aretePool(a)}` }),
      seal("mageQuint", "fa-plus", t("Hud.QuintIn"), { badge: String(m.quintessence), attrs: `data-d="1"`, tip: `${mt(a, "Quintessence")} +1` }),
      seal("mageQuint", "fa-minus", t("Hud.QuintOut"), { attrs: `data-d="-1"`, tip: `${mt(a, "Quintessence")} −1` }),
      seal("mageCounter", "fa-shield-halved", t("Mage.Counter"), { tip: t("Mage.CounterTip") }),
      ...((m.spheres?.spirit ?? 0) >= 3 || a.getFlag(SYSTEM_ID, "umbra") ? [seal("mageStep", "fa-circle-half-stroke", t("Mage.StepShort"), { on: !!a.getFlag(SYSTEM_ID, "umbra"), tip: t(a.getFlag(SYSTEM_ID, "umbra") ? "Mage.StepBackTip" : "Mage.StepTip") })] : []),
      seal("mageBacklash", "fa-burst", t("Mage.Paradox"), { on: paradoxOf(a) >= 10, badge: paradoxOf(a) ? String(paradoxOf(a)) : "", tip: t("Mage.BacklashHint") })] });
  }
  if (kind === "changeling") {
    const b = bedlamOf(a);
    tabs.push({ key: "changeling", label: t("Hud.Tab.changeling"), seals: [
      seal("clCast", "fa-wand-sparkles", t("Changeling.Cantrip"), { tip: t("Changeling.CantripHint") }),
      seal("clEpiphany", "fa-lightbulb", t("Changeling.Epi.Short"), { tip: t("Changeling.Epi.Hint") }),
      seal("clWyrd", "fa-sun", t("Changeling.Wyrd"), { on: inWyrd(a), tip: t("Changeling.WyrdHint") }),
      seal("clAutumn", "fa-leaf", t("Changeling.Autumn"), { tip: t("Changeling.AutumnHint") }),
      seal("clTrigger", "fa-snowflake", t("Changeling.TriggerShort"), { tip: t("Changeling.TriggerHint") }),
      ...(b ? [seal("clBedlam", "fa-masks-theater", t(`Changeling.Bedlam.${b.key}`), { on: true, badge: String(b.n), tip: t(`Changeling.BedlamText.${b.key}`, { n: b.n }) })] : [])] });
  }
  if (kind === "wraith") {
    const w = s.wraith, sh = shroudOf(a), seals = [
      seal("wrHeal", "fa-hand-sparkles", t("Hud.WrHeal"), { tip: t(w.spectre?.on ? "Wraith.Spectre.HealHint" : "Wraith.HealHint") }),
      seal("wrShroud", "fa-cloud", t("Wraith.Shroud.Label"), { badge: String(sh.value), tip: `${t("Wraith.Shroud.Label")} ${sh.value}: ${sh.text}` })];
    if (!w.spectre?.on && !w.projector?.on) seals.push(seal("wrMemoriam", "fa-candle-holder", t("Wraith.Memoriam"), { on: !w.session.memoriam, tip: t("Wraith.MemoriamHint") }));
    if (w.spectre?.on) seals.push(seal("spCatharsis", "fa-dove", t("Wraith.Catharsis"), { on: !!w.spectre.psyche.catharsis, tip: t("Wraith.Spectre.CatharsisHint") }),
      seal("spRapacity", "fa-teeth", t("Wraith.Spectre.Rapacity"), { tip: t("Wraith.Spectre.RapacityHint") }));
    else if (!w.projector?.on) seals.push(seal("wrCatharsis", "fa-mask", t("Wraith.Catharsis"), { on: !!w.shadow.catharsis, tip: t(w.shadow.catharsis ? "Wraith.CatharsisEndHint" : "Wraith.CatharsisHint") }));
    if (w.risen?.on) seals.push(w.risen.body ? seal("rsLeave", "fa-ghost", t("Wraith.Risen.ToShadowlands"), { tip: t("Wraith.Risen.ToShadowlandsHint") })
      : seal("rsBody", "fa-person-rays", t("Wraith.Risen.ToBody"), { tip: t("Wraith.Risen.ToBodyHint") }));
    if (w.projector?.on) seals.push(seal("pjProject", w.projector.projecting ? "fa-person" : "fa-person-falling-burst", t(w.projector.projecting ? "Wraith.Proj.Back" : "Wraith.Proj.Go"),
      { on: w.projector.projecting, tip: t("Wraith.Proj.ProjectHint") }));
    tabs.push({ key: "wraith", label: t("Hud.Tab.wraith"), seals });
  }
  // Силы: вынесенные булавкой с листа (знак Дисциплины и уровень точками), силы на время, свои силы вида и «Все» — вкладка сил на листе
  const powers = (a.getFlag(SYSTEM_ID, "hudPowers") ?? []).map(ref => {
    const x = powerByRef(ref);
    return x ? seal("power", x.disc.startsWith("lore:") ? "fa-book-skull" : "", x.p.name, { img: x.disc.startsWith("lore:") ? "" : foundry.utils.getRoute(Codex.disciplineIcon(x.disc)),
      badge: String(x.p.level), attrs: `data-ref="${esc(ref)}"`, compact: true,
      tip: `${x.p.name} · ${x.pathName || x.d.name} ${x.p.level}` }) : "";
  }).filter(Boolean);
  const own = kind === "demon" ? [seal("apocalyptic", "fa-dragon", t("Hud.Visage"), { on: !!s.apocalyptic, tip: t(s.apocalyptic ? "Hud.ApocOn" : "Hud.ApocOff") })]
    : kind === "hunter" && isInquisitor(a) ? [
      seal("inqPray", "fa-hands-praying", t("Inquisitor.PrayBtn"), { tip: t("Inquisitor.PrayHint") }),
      seal("inqResist", "fa-shield-halved", t("Inquisitor.ResistBtn"), { tip: t("Inquisitor.ResistHint") })
    ]
    : kind === "hunter" ? [seal("sight", "fa-eye", t("Hud.Sight"), { tip: t("Hud.SightTip") })] : [];
  const fx = (a.powerEffects ?? []).map(x => {
    const tm = effectTimer(x.effect), tip = tm ? `${x.effect.name} · ${t(x.def.mode === "night" ? "Timer.ToDawn" : "Timer.Left")} ${tm.left}` : x.effect.name;
    // У активного эффекта — знак самой силы (глаз, когти, холм, туман),
    // а не общий знак дисциплины. Значок дисциплины остаётся на кнопке группы.
    const icon = String(x.def.icon || "fa-wand-sparkles").replace(/^fa-solid\s+/, "");
    const suffix = String(x.power).split(":").slice(1).join(":");
    const level = /^\d+$/.test(suffix) ? suffix : /Модифицированный Облик Зверя|Shape of the Beast Revisited/i.test(suffix) ? "4" : "";
    return `<span class="rh-seal is-fx" data-tooltip="${esc(tip)}" aria-label="${esc(tip)}" ${tm ? `data-fx-start="${tm.start}" data-fx-until="${tm.until}"` : ""}><span class="rh-knob"><i class="fa-solid ${esc(icon)}"></i>${level ? `<b class="rh-knob-badge">${level}</b>` : ""}${tm ? `<i class="rh-fx-bar" style="width:${tm.pctW}%"></i>` : ""}</span><span class="rh-seal-l">${esc(x.effect.name)}</span></span>`;
  });
  const groups = powerGroups(a, kind).map(g => seal("pop", g.icon ?? "", g.label, { attrs: `data-pop="${esc(g.id)}"`, img: g.img ?? "", lvl: g.lvl ?? 0,
    badge: g.lvl != null ? String(g.lvl) : "", compact: g.lvl != null,
    on: pop === g.id, tip: t("Hud.PowersOf", { name: g.label }) }));
  tabs.push({ key: "powers", label: t("Hud.Powers"), seals: [...own, ...groups, ...powers, ...fx, seal("allPowers", "fa-book-open", t("Hud.AllPowers"), { man: true, compact: true, tip: t("Hud.AllPowersTip") })] });
  tabs.push({ key: "other", label: t("Hud.Tab.other"), seals: [seal("roll", "fa-dice-d10", t("Hud.Roll"), { tip: t("Hud.RollTip") }),
    seal("initRoll", "fa-bolt", t("Hud.InitShortCap"), { tip: t("Hud.InitTip") }), seal("hazard", "fa-fire-flame-curved", t("Hud.Hazard"), { tip: t("Hazard.Title") }),
    seal("sheet", "fa-book", t("Hud.Sheet"), { tip: t("Hud.SheetTip") })] });
  return tabs;
}

/** Печати встают дугой: над портретом — выше него, над крыльями — опускаются к ним (без пустоты между рядом и гербом). */
const arc = list => {
  const w = list.map(h => (/^<(a|span) class="rh-seal[^"]*is-compact/.test(h) ? 42 : 58) + 6);
  const total = w.reduce((s, x) => s + x, 0);
  let x = -total / 2;
  return list.map((h, i) => {
    const off = Math.abs(x + w[i] / 2); x += w[i];
    const drop = Math.round(Math.min(1, Math.max(0, (off - 70) / 90)) * 24);
    return h.replace(/^<(a|span) class="rh-seal/, `<$1 style="--arc:${drop}px" class="rh-seal`);
  }).join("");
};

/** HUD свёрнут (клавиша H или кнопка на панели) — остаётся язычок «показать». */
const hidden = () => game.settings.get(SYSTEM_ID, "hudHidden");
function toggleHud(force) {
  const v = typeof force === "boolean" ? force : !hidden();
  return game.settings.set(SYSTEM_ID, "hudHidden", v).then(() => renderHud());
}
const hideBtn = () => `<a class="rh-hide" data-act="hide" data-tooltip="${esc(t("Hud.Hide"))}" aria-label="${esc(t("Hud.Hide"))}"><i class="fa-solid fa-eye-slash"></i></a>`;

export function renderHud() {
  if (!enabled()) return;
  const el = mount();
  const pulse = snapState(el, "hud");   // что было заполнено — после перерисовки покажем изменения (ui/pulse.mjs)
  document.body.classList.add("r-hud-on");
  const a = hudActor();
  el.className = "vtm20 r-hud";
  applyMood(el, null);
  if (hidden()) {
    el.classList.add("is-hidden");
    el.innerHTML = `<a class="rh-show" data-act="show" data-tooltip="${esc(t("Hud.Show"))}"><i class="fa-solid fa-eye"></i><span>${esc(a?.name ?? t("Hud.ShowShort"))}</span></a>`;
    fitFirst(el); return;
  }
  if (!a) {
    el.innerHTML = `<p class="rh-empty"><i class="fa-solid fa-user-slash"></i> ${esc(t(game.user.isGM ? "Hud.PickToken" : "Hud.NoCharacter"))}${hideBtn()}</p>`;
    fitFirst(el); return;
  }
  const s = a.system, kind = kindOf(a), da = VTM20.isDarkAges(), inq = isInquisitor(a);
  el.classList.add(`rh-t-${kind}`);
  if (da) el.classList.add("is-da");
  if (inq) el.classList.add("is-inquisitor");
  applyMood(el, a);   // голод, раны, ярость — styles/r-mood.css
  if (kind === "mage") { const g = factionOf(a)?.group; if (g === "technocracy") el.classList.add("is-tech"); else if (g === "nephandi") el.classList.add("is-fallen"); }
  const tabs = tabsOf(a, kind), cur = tabs.find(x => x.key === tabOf.get(a.id)) ?? tabs[0];
  const group = cur.key === "powers" && pop ? powerGroups(a, kind).find(g => g.id === pop) : null;
  const popup = group ? `<div class="rh-pop"><header>${group.img ? `<img src="${esc(group.img)}" alt="">` : `<i class="fa-solid ${group.icon}"></i>`}<b>${esc(group.label)}</b>
      ${group.lvl ? `<span class="rh-lvl">${dots(group.lvl, 5)}</span>` : ""}<a data-act="popClose" aria-label="${esc(t("Hud.Close"))}"><i class="fa-solid fa-xmark"></i></a></header>
      <div class="rh-pop-list">${group.rows.map(r => `<a class="rh-pop-row" data-act="${r.act}" ${r.attrs}><i>${r.level || "—"}</i><span>${esc(r.name)}</span><em class="fa-solid ${esc(r.icon || "fa-dice-d10")}"></em></a>`).join("")}</div></div>` : "";

  // бой: броня и инициатива — монетами на плечах портрета; вне боя их нет (инициатива — печатью во вкладке «Прочее»)
  const combatant = game.combat?.combatants?.find(c => c.actor?.id === a.id);
  const myTurn = !!(combatant && game.combat?.started && game.combat.combatant === combatant);
  const inFight = !!game.combat && (!!combatant || game.combat.started);
  const arm = a.armor, soak = `${a.soakPool("bashing")}/${a.soakPool("lethal")}/${a.soakPool("aggravated")}`;
  const coin = (cls, act, num, cap, tip) => `<${act ? `a data-act="${act}"` : "span"} class="rh-coin ${cls}" data-tooltip="${esc(tip)}"><b>${num}</b><span>${esc(cap)}</span></${act ? "a" : "span"}>`;
  const coins = !inFight ? "" : coin("is-armor", "", arm.rating, t("Hud.ArmorCap"), `${arm.rating ? t("Hud.ArmorTip", { r: arm.rating, p: arm.penalty }) : t("Hud.NoArmor")} · ${t("Sheet.SoakHint")}: ${soak}`)
    + (combatant ? (combatant.initiative == null ? coin("is-init", "init", `<i class="fa-solid fa-dice-d10"></i>`, t("Hud.InitShort"), t("Hud.Init"))
      : coin(`is-init${myTurn ? " is-turn" : ""}`, "", Math.floor(combatant.initiative), myTurn ? t("Hud.YourTurn") : t("Hud.InitShort"), t("Sheet.Initiative")))
      : coin("is-init", "join", `<i class="fa-solid fa-swords"></i>`, t("Hud.Join"), t("Hud.Join")));

  // атаки, ждущие защиты этого персонажа — красной полосой над вкладками
  const pend = pendingAttacks(a), last = pend.at(-1)?.getFlag(SYSTEM_ID, "combat");
  const alarm = last ? `<a class="rh-alarm" data-act="defendPending" data-tooltip="${esc(t("Hud.DefendTip", { a: last.attackerName, w: last.weaponName, n: last.successes }))}">
      <i class="fa-solid fa-triangle-exclamation"></i><span>${esc(t("Hud.UnderAttack", { name: last.attackerName }))}</span>${pend.length > 1 ? `<b>×${pend.length}</b>` : ""}</a>` : "";
  // полоса «мой ход» (бой идёт, персонаж в нём): место в очереди, заявка, действия, кровь за ход, передвижение
  const turnbar = combatant && game.combat?.started ? turnBar(a, combatant) : "";
  // состояния (торпор, бешенство, Харано…) — значками на портрете
  const states = ["r-torpor", "r-staked", "r-frenzy", "r-rotschreck", "r-harano", "r-rapture"].filter(id => a.statuses?.has(id))
    .map(id => CONFIG.statusEffects.find(e => e.id === id)).filter(Boolean)
    .map(e => `<img src="${esc(e.img)}" data-tooltip="${esc(game.i18n.localize(e.name))}" alt="">`).join("");
  // цветной геральдический щит Тёмных веков над портретом (клан V20 DA или Орден Инквизитора)
  const daSym = da ? (inq ? Codex.orderSymbol(s.inquisitor?.order) : kind === "vampire" ? Codex.clanSymbol(s.clan) : null) : null;
  const daCrestTip = inq ? (orderOf(s.inquisitor?.order)?.name ?? "") : kind === "vampire" ? (a.clanLabel ?? "") : "";
  const daCrest = daSym?.color ? `<span class="rh-da-crest" data-tooltip="${esc(daCrestTip)}"><img src="${esc(daSym.src)}" alt=""></span>` : "";
  const wing = side => `<svg class="rh-banner" viewBox="0 0 340 76" preserveAspectRatio="none" aria-hidden="true"${side === "right" ? ` style="transform:scaleX(-1)"` : ""}>
      <polygon points="0,0 340,0 340,76 0,76 22,38"/><polyline points="340,5 9,5 28,38 9,71 340,71"/></svg>`;
  el.innerHTML = `
    ${popup}${alarm}${turnbar}
    <nav class="rh-tabs">${tabs.map((x, i) => `${i ? `<i class="rh-sep">◆</i>` : ""}<a class="${x === cur ? "on" : ""}" data-act="tab" data-tab="${x.key}">${esc(x.label)}</a>`).join("")}</nav>
    <div class="rh-seals">${arc(cur.seals)}</div>
    <div class="rh-crest${myTurn ? " is-turn" : ""}">
      <div class="rh-wing is-left">${wing("left")}<div class="rh-grid">${leftWing(s)}</div></div>
      <div class="rh-wing is-right">${wing("right")}<div class="rh-grid">${rightWing(a, kind)}</div></div>
      <a class="rh-frame" data-act="sheet" data-tooltip="${esc(t("Hud.SheetTip"))}"><img src="${esc(a.img)}" alt="">${states ? `<span class="rh-states">${states}</span>` : ""}${daCrest}</a>
      ${coins}${hideBtn()}
      <a class="rh-ribbon" data-act="sheet" data-tooltip="${esc(t("Hud.SheetTip"))}"><b>${esc(a.name)}</b><small>${esc(subtitleOf(a, kind))}</small></a>
    </div>`;
  el.classList.toggle("is-turn", myTurn);
  el.dataset.rActor = a.id; playChanges(el, pulse, "hud");
  fitFirst(el);
}

async function onClick(ev) {
  const el = ev.target.closest("[data-act]");
  if (!el) return;
  ev.preventDefault();
  if (el.dataset.act === "hide") return toggleHud(true);
  if (el.dataset.act === "show") return toggleHud(false);
  const a = hudActor();
  if (!a) return;
  switch (el.dataset.act) {
    case "sheet": return a.sheet.render(true);
    case "tab": tabOf.set(a.id, el.dataset.tab); pop = null; return renderHud();
    case "pop": pop = pop === el.dataset.pop ? null : el.dataset.pop; return renderHud();
    case "popClose": pop = null; return renderHud();
    // силы из списка над HUD: Дисциплины и Знания — броском силы, Дары и ритуалы Гару — своими бросками
    case "gift": pop = null; renderHud(); return useGift(a, el.dataset.key);
    case "rite": pop = null; renderHud(); return rollRite(a, el.dataset.key);
    case "edge": pop = null; renderHud(); return useEdge(a, el.dataset.key);
    case "inqOrison": pop = null; renderHud(); return useOrison(a, el.dataset.key);
    case "inqEndow": pop = null; renderHud(); return useEndowment(a, el.dataset.key, el.dataset.aspect);
    case "inqArt": pop = null; renderHud(); return useHolyArt(a, el.dataset.path, Number(el.dataset.level));
    case "inqRitual": pop = null; renderHud(); return useInqRitual(a, el.dataset.key);
    case "inqPray": return prayConviction(a);
    case "inqResist": return resistCheck(a);
    case "sphere": pop = null; renderHud(); return castEffect(a, { sphere: el.dataset.key });
    case "numen": pop = null; renderHud(); return sorcUseNumen(a, el.dataset.key);
    case "sorcRitual": pop = null; renderHud(); return sorcUseRitual(a, Number(el.dataset.i));
    case "rote": pop = null; renderHud(); return castRote(a, Number(el.dataset.i), { fast: !!ev.shiftKey });
    case "mageCast": return castEffect(a);
    case "mageQuint": return changeQuintessence(a, Number(el.dataset.d));
    case "mageBacklash": return paradoxBacklash(a);
    case "mageCounter": return import("../apps/mage-duel.mjs").then(D => D.counterMagic(a));
    case "mageStep": return import("../apps/mage-duel.mjs").then(D => D.stepSideways(a));
    // призрак (apps/wraith.mjs и режимы): уровни Арканоев, запасы, Катарсис, переходы
    case "wrArt": pop = null; renderHud(); return import("../apps/wraith.mjs").then(m => m.rollArt(a, el.dataset.key, Number(el.dataset.level), el.dataset.kind));
    case "spDark": pop = null; renderHud(); return import("../apps/spectre.mjs").then(m => m.rollDark(a, el.dataset.key, Number(el.dataset.level)));
    case "rsArt": pop = null; renderHud(); return import("../apps/risen.mjs").then(m => m.rollRisenArt(a, el.dataset.key, Number(el.dataset.level)));
    case "rlArt": pop = null; renderHud(); return import("../apps/realms.mjs").then(m => m.rollRealmArt(a, el.dataset.key, Number(el.dataset.i)));
    case "wrHeal": return import("../apps/wraith.mjs").then(m => m.pathosHeal(a));
    // подменыш (apps/changeling.mjs): кантрип (с Искусством и уровнем из «Сил»), Эпифания, Вирд, Осень, триггер Банальности
    case "clArt": pop = null; renderHud(); return import("../apps/changeling.mjs").then(m => m.castCantrip(a, { art: el.dataset.key, level: Number(el.dataset.level) }));
    case "clCast": return import("../apps/changeling.mjs").then(m => m.castCantrip(a));
    case "clEpiphany": return import("../apps/changeling.mjs").then(m => m.epiphany(a));
    case "clWyrd": return import("../apps/changeling.mjs").then(m => m.invokeWyrd(a));
    case "clAutumn": return import("../apps/changeling.mjs").then(m => m.invokeAutumn(a));
    case "clTrigger": return import("../apps/changeling.mjs").then(m => m.banalityTrigger(a));
    case "clBedlam": await a.sheet.render(true); return null;
    case "wrMemoriam": return import("../apps/wraith.mjs").then(m => m.rollMemoriam(a));
    case "wrCatharsis": return import("../apps/wraith.mjs").then(m => m.catharsis(a));
    case "wrShroud": await a.sheet.render(true); return a.sheet.changeTab?.("disciplines", "primary");
    case "spCatharsis": return import("../apps/spectre.mjs").then(m => m.psycheCatharsis(a));
    case "spRapacity": return import("../apps/spectre.mjs").then(m => m.rapacity(a));
    case "rsLeave": return import("../apps/risen.mjs").then(m => m.toShadowlands(a));
    case "rsBody": return import("../apps/risen.mjs").then(m => m.toBody(a));
    case "pjProject": return import("../apps/projector.mjs").then(m => m.project(a));
    case "noop": return;
    // все силы — вкладка сил на листе (Дисциплины, Дары, Знания, Грани)
    case "allPowers": await a.sheet.render(true); return a.sheet.changeTab?.("disciplines", "primary");
    case "declare": return openDeclare(a);
    case "breakFree": return breakGrapple(a);
    case "attack": return openAttack(a, { weapon: el.dataset.weapon ?? null });
    case "maneuver": return openAttack(a, { maneuver: el.dataset.man });
    case "natural": return openAttack(a, { natural: Number(el.dataset.n) });
    // Гару: форма, действия за Ярость, регенерация, шаг в сторону, бешенство (W20, гл. 6–7)
    case "form": return changeForm(a, el.dataset.form);
    case "wwActions": return rageActions(a);
    case "wwRegen": return regenerate(a);
    case "wwStep": return stepSideways(a);
    case "wwFrenzy": return frenzyCheck(a);
    // падший: апокалиптическая форма; охотник: второе зрение
    case "apocalyptic": return assumeForm(a);
    case "sight": return secondSight(a);
    case "roll": return RollDialog.prompt(a, {});
    case "dodge": case "block": case "parry": return openDefense(a, el.dataset.act);
    case "spend": return a.spendBlood(1, { reason: t("Notify.ReasonManual") });
    case "heal": return a.bloodHeal(null);
    case "potence": {
      const active = await a.togglePotence();
      refreshHud();
      return active;
    }
    case "celerityUse": return useCelerityAction(a);
    case "celerity": {
      if (game.combat?.getFlag?.(SYSTEM_ID, "celerityPhase")?.active) return ui.notifications.warn(t("Combat.CelerityPhaseFirst"));
      const max = a.celerityMaxBuyable;
      if (max <= a.celerityActions) return ui.notifications.warn(t("Notify.NoBlood", { name: a.name }));
      const minimum = Math.max(1, a.celerityActions + 1);
      const initial = Math.min(max, minimum);
      const bloodCost = a.celerityActions > 0 ? 0 : (a.doubleBloodCost ? 2 : 1);
      const content = `<div class="r-cel-dialog">
        <header class="r-cel-hero"><span class="r-cel-sigil"><i class="fa-solid fa-forward-fast"></i></span><div>
          <small>${esc(t("Hud.CelerityKicker"))}</small><h2>${esc(Codex.disciplineLabel("celerity"))}</h2>
          <p>${esc(t("Hud.CelerityAsk"))}</p></div></header>
        <section class="r-cel-card">
          <div class="r-cel-count-label">${esc(t("Hud.CelerityCountLabel"))}</div>
          <div class="r-cel-stepper">
            <button type="button" data-cel-step="-1" aria-label="−">−</button>
            <div class="r-cel-count"><b data-cel-count>${initial}</b><span>${esc(t("Hud.CelerityActionWord"))}</span></div>
            <button type="button" data-cel-step="1" aria-label="+">+</button>
          </div>
          <input type="hidden" name="n" value="${initial}" data-cel-value>
          <div class="r-cel-summary">
            <div><span>${esc(t("Hud.CelerityNewActions"))}</span><b data-cel-new>${initial - a.celerityActions}</b></div>
            <div><span>${esc(t("Hud.CelerityBloodCost"))}</span><b><i class="fa-solid fa-droplet"></i> <span data-cel-cost>${bloodCost}</span></b></div>
            <div><span>${esc(t("Hud.CelerityDexPenalty"))}</span><b data-cel-dex>${initial}</b></div>
          </div>
        </section>
        <p class="r-cel-footnote"><i class="fa-solid fa-circle-info"></i> ${esc(t("Hud.CelerityRuleNote", { max }))}</p>
      </div>`;
      const n = await foundry.applications.api.DialogV2.prompt({
        window: { title: Codex.disciplineLabel("celerity"), icon: "fa-solid fa-forward-fast" },
        classes: ["vtm20", "r-dialog", "r-celerity-dialog", "has-foot"], position: { width: 520 },
        content, rejectClose: false,
        render: (event, dialog) => {
          const root = dialog.element, value = root.querySelector("[data-cel-value]"), count = root.querySelector("[data-cel-count]");
          const added = root.querySelector("[data-cel-new]"), cost = root.querySelector("[data-cel-cost]"), dex = root.querySelector("[data-cel-dex]");
          const minus = root.querySelector('[data-cel-step="-1"]'), plus = root.querySelector('[data-cel-step="1"]');
          const update = () => {
            const chosen = Math.max(minimum, Math.min(max, Math.floor(Number(value.value) || minimum)));
            value.value = String(chosen); count.textContent = String(chosen);
            added.textContent = String(chosen - a.celerityActions);
            cost.textContent = String(a.celerityActions > 0 ? 0 : (a.doubleBloodCost ? 2 : 1));
            dex.textContent = String(chosen);
            minus.disabled = chosen <= minimum; plus.disabled = chosen >= max;
          };
          minus.addEventListener("click", () => { value.value = Number(value.value) - 1; update(); });
          plus.addEventListener("click", () => { value.value = Number(value.value) + 1; update(); });
          update();
        },
        ok: { label: t("Hud.CelerityBuy"), icon: "fa-solid fa-droplet", callback: (e, b) => Number(b.form.elements.n.value) || 0 }
      });
      return n ? a.buyCelerityActions(n) : null;
    }
    case "power": {
      if (pop) { pop = null; renderHud(); }
      const x = powerByRef(el.dataset.ref);
      // Первые пять точек Метаморфоз — механические эффекты, а не бросок карточки.
      // Для альтернативной 4-й точки используем английский ключ справочника,
      // чтобы маршрутизация не зависела от языка интерфейса.
      if (String(x?.disc ?? "").toLowerCase() === "protean") {
        const revisited = x.p?.en === "Shape of the Beast Revisited"
          || x.p?.name === "Модифицированный Облик Зверя";
        const key = revisited ? "protean:Модифицированный Облик Зверя"
          : (x.p?.level >= 1 && x.p.level <= 5 ? `protean:${x.p.level}` : null);
        if (key) return togglePowerEffect(a, key);
      }
      return rollPowerRef(a, el.dataset.ref);
    }
    case "hunt": return openHunt(a);
    case "hazard": return import("../apps/hazard.mjs").then(m => m.openHazard(a));
    case "defendPending": return defendFromHud(a);
    case "initRoll": {
      const r = await new Roll("1d10 + @initiative", a.getRollData()).evaluate();
      return r.toMessage({ speaker: ChatMessage.getSpeaker({ actor: a }), flavor: t("Roll.Initiative") });
    }
    case "init": {
      const c = game.combat?.combatants?.find(x => x.actor?.id === a.id);
      if (c) return game.combat.rollInitiative([c.id]);
      break;
    }
    case "join": {
      const tok = canvas.tokens.controlled.find(x => x.actor === a) ?? a.getActiveTokens()[0];
      if (tok) await tok.document.toggleCombatant();
      break;
    }
  }
}

/** Не залезать под поле чата, когда боковая панель свёрнута; если места меньше ширины герба — уменьшить его целиком. */
function fitHud() {
  const el = document.getElementById(ID), bottom = document.getElementById("ui-bottom");
  if (!el || !bottom) return;
  const chat = document.getElementById("chat-notifications");
  const r = chat?.getBoundingClientRect(), b = bottom.getBoundingClientRect();
  const input = chat?.querySelector("#chat-message");
  const busy = r && r.width > 0 && r.left < b.right && input && getComputedStyle(input).display !== "none";
  const room = busy ? Math.max(420, r.left - b.left - 12) : b.width;
  // Герб на 15% крупнее базового, но сжимается до доступной ширины, когда открыта боковая панель.
  el.style.setProperty("--rh-scale", Math.min(1.15, room / 840).toFixed(3));
}

/** Масштаб герба меряем только при первом показе: дальше его пересчитывают изменения окна и боковой панели (registerHud).
 *  Мерить при каждой перерисовке нельзя — чтение размеров заставляет браузер заново раскладывать весь экран, вместе с открытыми листами. */
function fitFirst(el) { if (!el.style.getPropertyValue("--rh-scale")) fitHud(); }

/** Перерисовать не чаще раза в кадр. */
function refreshHud() {
  if (frame) return;
  frame = requestAnimationFrame(() => { frame = null; renderHud(); });
}

export function registerHud() {
  game.settings.register(SYSTEM_ID, "hud", {
    name: "VTM20.Hud.Setting", hint: "VTM20.Hud.SettingHint",
    scope: "client", config: true, type: Boolean, default: true, requiresReload: true
  });
  game.settings.register(SYSTEM_ID, "hudHidden", { scope: "client", config: false, type: Boolean, default: false });
  game.keybindings.register(SYSTEM_ID, "toggleHud", {
    name: "VTM20.Hud.ToggleKey", editable: [{ key: "KeyH" }],
    onDown: () => { if (!enabled()) return false; toggleHud(); return true; }
  });
  Hooks.once("ready", async () => {
    if (!enabled()) return;
    await Codex.load({ texts: false, lines: Codex.worldLines() });   // прочие линии догружаются после старта (vtm20.mjs)
    renderHud();
    let fitFrame = 0;
    const scheduleFit = () => {
      if (fitFrame) return;
      fitFrame = requestAnimationFrame(() => { fitFrame = 0; fitHud(); });
    };
    Hooks.on("collapseSidebar", () => setTimeout(scheduleFit, 350));
    window.addEventListener("resize", scheduleFit);
    const right = document.getElementById("ui-right");
    if (right) new ResizeObserver(scheduleFit).observe(right);
    for (const h of ["controlToken", "createChatMessage", "deleteChatMessage", "updateCombat", "createCombat", "deleteCombat",
      "createCombatant", "updateCombatant", "deleteCombatant", "canvasReady", "updateUser"])
      Hooks.on(h, refreshHud);
    // правки персонажей, предметов, эффектов — только если они про того, кто в худе, или про участника боя (полоса хода)
    for (const h of ["updateActor", "createItem", "updateItem", "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect"])
      Hooks.on(h, doc => { if (concernsHud(doc)) refreshHud(); });
  });
}
