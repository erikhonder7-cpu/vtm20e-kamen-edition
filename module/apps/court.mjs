// module/apps/court.mjs
// Дворы поселений: у каждого города или селения, отмеченного рассказчиком, — своя власть Сородичей.
//  · Поселение (seat): имя, форма власти (князь, барон, совет старейшин…), от кого зависит и как (вассал, союзник,
//    соперник), заметка ведущего, включён ли двор; можно привязать к месту на карте (метка или готовое место) — тогда
//    на карте кольцо двора и линия к сюзерену. Поселения заводятся вручную (по имени) или щелчком по месту на карте.
//  · Разделы двора по эпохе: в Тёмных веках — двор князя, совет старейшин; в прочих — Камарилья, примогены, Шабаш,
//    анархи; везде — «Важные Сородичи». Должность: кто занимает (лист или имя), Статус с листа, домен на карте, заметка.
//  · История назначений с датой хроники — у каждого поселения своя.
// Настройка мира «court»: { v: 2, current, seats: { id: { name, rule, liege, relation, enabled, place, lat, lng, note,
//   offices: { раздел: [...] }, history: [...] } } }. Старый общий двор (offices/history в корне) — поселение «main».
// Правит ведущий, игроки смотрят (выключенные дворы им не видны).

import { SYSTEM_ID, SYSTEM_PATH, VTM20 } from "../config.mjs";
import { Codex } from "../data/codex.mjs";
import { getClock, shortDate, nightNumber } from "./calendar.mjs";
import { citySpots, showSpotOnMap } from "../ui/city-domains.mjs";
import { registerCityExtension } from "../ui/city-ext.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const t = (k, d) => d ? game.i18n.format(`VTM20.${k}`, d) : game.i18n.localize(`VTM20.${k}`);
const esc = x => foundry.utils.escapeHTML(String(x ?? ""));

/** Должности по умолчанию: ключи строк перевода VTM20.Court.Office.*. */
const DEFAULTS = {
  camarilla: ["prince", "seneschal", "sheriff", "harpy", "scourge", "keeper", "whip", "herald"],
  primogen: ["primogen", "primogen", "primogen", "primogen", "primogen"],
  sabbat: ["archbishop", "bishop", "priscus", "paladin", "templar", "inquisitor"],
  anarch: ["baron", "sheriff", "emissary", "herald"],
  // Тёмные века (V20 Dark Ages, гл. 1): двор князя и совет старейшин; сект ещё нет
  court: ["prince", "seneschal", "sheriff", "keeper", "harpy", "scourge", "herald"],
  council: ["elder", "elder", "elder", "elder"],
  notable: []
};
/** Разделы двора по эпохе. */
const sectsFor = () => VTM20.isDarkAges() ? ["court", "council", "notable"] : ["camarilla", "primogen", "sabbat", "anarch", "notable"];
/** Форма власти поселения; sabbat и anarch — не в Тёмных веках. */
const RULES = ["prince", "baron", "council", "triumvirate", "sabbat", "anarch", "free", "custom"];
const RELATIONS = ["vassal", "ally", "rival"];
const uid = () => foundry.utils.randomID(8);

export function registerCourt() {
  game.settings.register(SYSTEM_ID, "court", {
    scope: "world", config: false, type: Object, default: {},
    onChange: () => { foundry.applications.instances.get("r-court")?.render(); Hooks.callAll("vtm20CourtChanged"); }
  });
}

export function openCourt(sect, seatId) {
  const open = foundry.applications.instances.get("r-court");
  if (open) { if (seatId) { open.seat = seatId; open.picked = null; } if (sect) open.sect = sect; open.render({ force: true }); open.bringToFront?.(); return open; }
  const app = new Court();
  if (seatId) app.seat = seatId;
  if (sect) app.sect = sect;
  return app.render({ force: true });
}

/** Новое поселение: разделы и должности по эпохе — дальше ведущий меняет их как угодно. */
const newSeat = (id, name = "", extra = {}) => ({ id, name, rule: "prince", ruleName: "", liege: "", relation: "vassal", enabled: false, place: null, lat: null, lng: null, note: "",
  groups: sectsFor().map(k => ({ id: uid(), key: k, label: "", offices: DEFAULTS[k].map(key => office(key)) })), history: [], ...extra });
const office = (key = "custom", title = "") => ({ id: uid(), key, title, actorId: "", name: "", domain: null, note: "" });
/**
 * Все поселения; старый общий двор — «main».
 * Структура власти у каждого поселения своя: groups — разделы по порядку ({ id, key?, label, icon?, offices: [...] }),
 * headGroup — главный раздел (его первая должность — глава поселения). Прежние поселения (offices по разделам эпохи)
 * читаются в разделы эпохи; должности по умолчанию — с постоянными id, пока ведущий ничего не сохранил.
 */
export function readSeats() {
  const raw = foundry.utils.deepClone(game.settings.get(SYSTEM_ID, "court") ?? {});
  if (!raw.seats) {
    const main = { ...newSeat("main", "", { history: raw.history ?? [], enabled: true }), groups: undefined, offices: raw.offices ?? {} };   // прежний общий двор игроки видели
    raw.seats = { main }; raw.current = "main"; raw.v = 2;
    delete raw.offices; delete raw.history;
  }
  for (const s of Object.values(raw.seats)) {
    s.history ??= [];
    if (!Array.isArray(s.groups)) {
      const old = s.offices ?? {};
      s.groups = sectsFor().map(k => ({ id: k, key: k, label: "",
        offices: old[k] ?? DEFAULTS[k].map((key, i) => ({ id: `${s.id}-${k}-${i}`, key, title: "", actorId: "", name: "", domain: null, note: "" })) }));
      s.headGroup ??= legacyHead(s);
      delete s.offices;
    }
    for (const g of s.groups) g.offices ??= [];
    if (!s.groups.some(g => g.id === s.headGroup)) s.headGroup = s.groups[0]?.id ?? "";
  }
  raw.current = raw.seats[raw.current] ? raw.current : Object.keys(raw.seats)[0];
  return raw;
}
/** Главный раздел прежних поселений: в Тёмных веках — двор князя, иначе по форме власти. */
const legacyHead = s => VTM20.isDarkAges() ? "court" : s.rule === "sabbat" ? "sabbat" : s.rule === "anarch" ? "anarch" : "camarilla";
/** Подпись раздела: своя, иначе — по ключу эпохи. */
const groupLabel = g => g.label || (g.key ? t(`Court.Sect.${g.key}`) : t("Court.Group.Unnamed"));
const allOffices = s => s.groups.flatMap(g => g.offices);
const headGroupOf = s => s.groups.find(g => g.id === s.headGroup) ?? s.groups[0] ?? { id: "", offices: [] };
/** Форма власти: из списка или своя (посадник, вече, игумен…). */
const ruleLabel = s => s.rule === "custom" ? (s.ruleName || t("Court.Rule.custom")) : t(`Court.Rule.${s.rule || "prince"}`);
const writeSeats = all => game.settings.set(SYSTEM_ID, "court", all);

/** Имя поселения: своё, иначе — имя города карты (для «main»). */
const seatName = s => s.name || (s.id === "main" ? citySpots().city : t("Court.Seat.Unnamed"));
/** Видимые этому пользователю поселения (игрокам — только с включённым двором). */
export function courtSeats() {
  return Object.values(readSeats().seats).filter(s => s.enabled || game.user.isGM).map(s => ({ ...s, label: seatName(s) }));
}
/** Поселение, привязанное к месту карты (kind: poi | marker). */
export const seatForPlace = (kind, id) => Object.values(readSeats().seats).find(s => s.place?.kind === kind && s.place?.id === id) ?? null;

/** Двор у места карты: есть — открыть (выключенный — включить), нет — завести поселение с именем места. */
export async function courtAtPlace(kind, it) {
  if (!game.user.isGM) { const s = seatForPlace(kind, it.id); return s?.enabled ? openCourt(null, s.id) : null; }
  const all = readSeats();
  let s = Object.values(all.seats).find(x => x.place?.kind === kind && x.place?.id === it.id);
  if (!s) { s = newSeat(uid(), it.name || "", { place: { kind, id: it.id }, lat: it.lat ?? null, lng: it.lng ?? null }); all.seats[s.id] = s; }
  all.current = s.id;
  await writeSeats(all);
  return openCourt(null, s.id);
}

const officeTitle = o => o.title || t(`Court.Office.${o.key || "custom"}`);

/** Статус персонажа — фон «Статус…» с листа (наибольший из сектантских). */
function statusOf(actor) {
  return Math.max(0, ...(actor?.items ?? []).filter(i => i.type === "background" && /^(?:статус|status)/i.test(i.name)).map(i => i.system.value ?? 0));
}
/** Глава поселения — первая должность главного раздела (князь, архиепископ, посадник…). */
function headOf(s) {
  const first = headGroupOf(s).offices[0];
  const a = first?.actorId ? game.actors.get(first.actorId) : null;
  return a?.name ?? first?.name ?? "";
}
/** Портрет и герб клана для досок: лист персонажа или только имя. */
function whoOf(o) {
  const a = o?.actorId ? game.actors.get(o.actorId) : null;
  const sym = a?.isVampire ? Codex.clanSymbol(a.system.clan) : null;
  return { id: o?.id ?? "", title: o ? officeTitle(o) : "", name: a?.name ?? o?.name ?? "", img: a && !/mystery-man/.test(a.img) ? a.img : null, actorId: a?.id ?? "",
    vacant: !a && !o?.name, crest: sym?.src ?? null, crestColor: !!sym?.color, crestLum: !!sym?.lum,
    clan: a ? (a.isVampire ? a.clanLabel : game.i18n.localize(`TYPES.Actor.${a.type}`)) : "", gen: a?.isVampire ? a.system.generation : null };
}
/** Подробно о занимающем должность — для карточки персонажа на доске: Статус, домен, заметка ведущего;
 *  происхождение (сир, секта, образ, возраст) — тем, кому лист открыт хотя бы для наблюдения. */
export function officeDetail(seatId, officeId) {
  const s = readSeats().seats[seatId], gm = game.user.isGM;
  if (!s || (!s.enabled && !gm)) return null;
  const o = allOffices(s).find(x => x.id === officeId);
  if (!o) return null;
  const a = o.actorId ? game.actors.get(o.actorId) : null;
  const see = !!a && (gm || a.testUserPermission(game.user, "OBSERVER"));
  const d = a?.system.details ?? {};
  const spots = citySpots(), dom = o.domain ? [...spots.zones, ...spots.markers].find(x => x.kind === o.domain.kind && x.id === o.domain.id) : null;
  return { ...whoOf(o), seat: seatName(s), status: a ? statusOf(a) : 0, img: a?.img ?? null, sheet: !!a && (gm || a.testUserPermission(game.user, "LIMITED")),
    domain: dom?.name ?? null, domainRef: dom ? `${o.domain.kind}:${o.domain.id}` : null, note: gm ? o.note ?? "" : "", desc: o.desc ?? "",
    bio: see ? [[game.i18n.localize("VTM20.Details.sire"), d.sire], [game.i18n.localize("VTM20.Details.sect"), d.sect], [game.i18n.localize("VTM20.Details.concept"), d.concept], [game.i18n.localize("VTM20.Details.embraced"), d.embraced], [game.i18n.localize("VTM20.Details.apparentAge"), d.apparentAge]].filter(([, v]) => v) : [] };
}
/** Сводка поселения для досок модулей (Русь: роспись дворов и грамота поселения): разделы с должностями, вассалы. */
export function seatSummary(id) {
  const all = readSeats(), s = all.seats[id], gm = game.user.isGM;
  if (!s || (!s.enabled && !gm)) return null;
  return {
    id: s.id, name: seatName(s), rule: s.rule || "prince", ruleLabel: ruleLabel(s), head: headOf(s), headWho: whoOf(headGroupOf(s).offices[0]), main: headGroupOf(s).id,
    liege: all.seats[s.liege] && (all.seats[s.liege].enabled || gm) ? { id: s.liege, name: seatName(all.seats[s.liege]) } : null,
    relation: s.relation || "vassal", relLabel: t(`Court.Rel.${s.relation || "vassal"}`), open: !!s.enabled, place: s.place, lat: s.lat, lng: s.lng,
    note: gm ? s.note : "",
    history: s.history.slice(0, 6),
    sects: s.groups.map(g => ({ key: g.id, label: groupLabel(g), rows: g.offices.map(whoOf) })).filter(x => x.rows.length),
    vassals: Object.values(all.seats).filter(x => x.liege === s.id && (x.enabled || gm)).map(x => ({ id: x.id, name: seatName(x), relation: x.relation || "vassal", rel: t(`Court.Rel.${x.relation || "vassal"}`), open: !!x.enabled,
      ruleLabel: ruleLabel(x), headWho: whoOf(headGroupOf(x).offices[0]) }))
  };
}
/** Должности персонажа во всех дворах — для шапки листа: «Шериф, Москва»; игроку — только из открытых дворов. */
export function actorOffices(actorId) {
  if (!actorId) return [];
  const gm = game.user.isGM;
  return Object.values(readSeats().seats).filter(s => s.enabled || gm)
    .flatMap(s => allOffices(s).filter(o => o.actorId === actorId).map(o => ({ seat: s.id, seatName: seatName(s), title: officeTitle(o), off: !s.enabled })));
}
/** Краткое описание того, кто на должности (ведущий) — его видят все, кому двор открыт. */
export async function setOfficeDesc(seatId, officeId, text) {
  if (!game.user.isGM) return;
  const all = readSeats(), o = all.seats[seatId] && allOffices(all.seats[seatId]).find(x => x.id === officeId);
  if (!o) return;
  o.desc = String(text ?? "").trim().slice(0, 600);
  await writeSeats(all);
}
/** Открыть двор поселения игрокам или закрыть (ведущий). */
export async function setSeatOpen(id, open) {
  if (!game.user.isGM) return;
  const all = readSeats();
  if (!all.seats[id]) return;
  all.seats[id].enabled = !!open;
  await writeSeats(all);
}
/** Новое поселение по имени (ведущий) — id нового. */
export async function addSeat(name) {
  if (!game.user.isGM || !name) return null;
  const all = readSeats(), s = newSeat(uid(), String(name).slice(0, 60));
  all.seats[s.id] = s; all.current = s.id;
  await writeSeats(all);
  return s.id;
}

/** Строка о дворе для карточки места на карте. */
export function courtLine(s) {
  const all = readSeats().seats, gm = game.user.isGM, rawLiege = all[s.liege];
  const liege = rawLiege && (rawLiege.enabled || gm) ? rawLiege : null;
  const head = headOf(s);
  return [ruleLabel(s) + (head ? `: ${head}` : ""), liege ? t(`Court.Rel.${s.relation || "vassal"}Of`, { name: seatName(liege) }) : ""].filter(Boolean).join(" · ");
}

class Court extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "r-court",
    classes: ["vtm20", "r-dialog", "r-court-app"],
    window: { title: "VTM20.Court.Title", icon: "fa-solid fa-crown", resizable: true },
    position: { width: 1120, height: 680 },
    actions: {
      sect: Court.#onSect, pick: Court.#onPick, vacate: Court.#onVacate, addOffice: Court.#onAdd,
      removeOffice: Court.#onRemove, showDomain: Court.#onShowDomain, allDomains: Court.#onAllDomains,
      openSheet: Court.#onOpenSheet, seat: Court.#onSeat, addSeat: Court.#onAddSeat, removeSeat: Court.#onRemoveSeat,
      showPlace: Court.#onShowPlace,
      // структура власти: разделы и должности как угодно
      addGroup: Court.#onAddGroup, renameGroup: Court.#onRenameGroup, removeGroup: Court.#onRemoveGroup,
      moveGroup: Court.#onMoveGroup, headGroup: Court.#onHeadGroup, moveOffice: Court.#onMoveOffice
    }
  };

  static PARTS = { body: { template: `${SYSTEM_PATH}/templates/apps/court.hbs`, scrollable: [".r-court-list", ".r-court-side-scroll", ".r-court-seats"] } };

  /** Открытое поселение и раздел. */
  seat = null;
  sect = null;
  /** Выбранная должность — справа её карточка. */
  picked = null;

  async _prepareContext() {
    await Codex.load();
    const all = readSeats(), gm = game.user.isGM, spots = citySpots();
    const visible = Object.values(all.seats).filter(s => s.enabled || gm);
    if (!this.seat || !all.seats[this.seat] || !(all.seats[this.seat].enabled || gm)) this.seat = (visible.find(s => s.id === all.current) ?? visible[0])?.id ?? null;
    const c = all.seats[this.seat];
    const spotName = d => d ? ([...spots.zones, ...spots.markers].find(x => x.kind === d.kind && x.id === d.id)?.name ?? null) : null;
    const row = o => {
      const a = o.actorId ? game.actors.get(o.actorId) : null;
      const st = statusOf(a);
      return {
        id: o.id, title: officeTitle(o), vacant: !a && !o.name, name: a?.name ?? o.name, img: a?.img ?? null, actorId: a?.id ?? "",
        clan: a ? (a.isVampire ? a.clanLabel : game.i18n.localize(`TYPES.Actor.${a.type}`)) : "",
        gen: a?.isVampire ? a.system.generation : null, noSheet: !a && !!o.name,
        status: st, dots: Array.from({ length: Math.max(5, st) }, (_, i) => ({ on: i < st })),
        domain: spotName(o.domain), domainRef: o.domain, note: gm ? o.note : "", desc: o.desc ?? "", picked: o.id === this.picked
      };
    };
    // поселения слева: выбранное, форма власти, глава, зависимость
    const seats = visible.map(s => ({ id: s.id, name: seatName(s), active: s.id === this.seat, off: !s.enabled,
      rule: ruleLabel(s), head: headOf(s), liege: all.seats[s.liege] && (all.seats[s.liege].enabled || gm) ? seatName(all.seats[s.liege]) : "",
      icon: s.relation === "vassal" && s.liege ? "fa-chess-pawn" : s.rule === "council" ? "fa-users" : s.rule === "free" ? "fa-flag" : "fa-crown" }));
    if (!c) return { gm, empty: true, seats };
    // разделы — своя структура поселения, по порядку; главный помечен короной
    if (!this.sect || (this.sect !== "history" && !c.groups.some(g => g.id === this.sect))) this.sect = c.groups[0]?.id ?? "history";
    const filled = g => g.offices.filter(o => o.actorId || o.name).length;
    const cats = c.groups.map((g, i) => ({ key: g.id, label: groupLabel(g), n: g.offices.length, filled: filled(g), active: this.sect === g.id,
      head: g.id === c.headGroup, first: i === 0, last: i === c.groups.length - 1,
      icon: g.id === c.headGroup ? "fa-crown" : { primogen: "fa-chess-rook", council: "fa-chess-rook", sabbat: "fa-cross", anarch: "fa-fire", notable: "fa-users" }[g.key] ?? "fa-folder" }));
    const history = this.sect === "history";
    const group = history ? null : c.groups.find(g => g.id === this.sect);
    const list = group ? group.offices.map((o, i, arr) => ({ ...row(o), first: i === 0, last: i === arr.length - 1 })) : [];
    const pickedRow = list.find(r => r.id === this.picked) ?? null;
    if (!pickedRow) this.picked = null;
    const offs = allOffices(c);
    const actors = game.actors.filter(a => !["creature", "spirit"].includes(a.type)).sort((x, y) => x.name.localeCompare(y.name, "ru"))
      .map(a => ({ id: a.id, name: a.name, selected: pickedRow?.actorId === a.id }));
    const da = VTM20.isDarkAges();
    const vassals = Object.values(all.seats).filter(s => s.liege === c.id && (s.enabled || gm)).map(s => ({ id: s.id, name: seatName(s), rel: t(`Court.Rel.${s.relation || "vassal"}`) }));
    return {
      gm, cats, list, history, historyList: c.history.slice(0, 80), sect: this.sect, seats,
      sectLabel: history ? t("Court.History") : groupLabel(group), groupIsHead: !!group && group.id === c.headGroup, notable: group?.key === "notable",
      moveTargets: c.groups.filter(g => g !== group).map(g => ({ value: g.id, label: groupLabel(g) })),
      seatInfo: {
        id: c.id, name: seatName(c), rawName: c.name, enabled: c.enabled, main: c.id === "main", place: !!c.place, note: gm ? c.note : "",
        rules: RULES.filter(r => !da || !["sabbat", "anarch"].includes(r)).map(r => ({ value: r, label: t(`Court.Rule.${r}`), selected: (c.rule || "prince") === r })),
        ruleLabel: ruleLabel(c), customRule: c.rule === "custom", ruleName: c.ruleName ?? "",
        lieges: Object.values(all.seats).filter(s => s.id !== c.id && (s.enabled || gm)).map(s => ({ value: s.id, label: seatName(s), selected: c.liege === s.id })),
        liegeLabel: all.seats[c.liege] && (all.seats[c.liege].enabled || gm) ? seatName(all.seats[c.liege]) : "",
        relations: RELATIONS.map(r => ({ value: r, label: t(`Court.Rel.${r}`), selected: (c.relation || "vassal") === r })),
        relLabel: t(`Court.Rel.${c.relation || "vassal"}`), vassals
      },
      picked: pickedRow, actors, city: seatName(c),
      zones: spots.zones.map(z => ({ ...z, value: `zone:${z.id}`, selected: pickedRow?.domainRef?.kind === "zone" && pickedRow.domainRef.id === z.id })),
      markers: spots.markers.map(m => ({ ...m, value: `marker:${m.id}`, selected: pickedRow?.domainRef?.kind === "marker" && pickedRow.domainRef.id === m.id })),
      hasSpots: spots.zones.length + spots.markers.length > 0,
      total: offs.length, taken: offs.filter(o => o.actorId || o.name).length
    };
  }

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    const root = this.element;
    // Поля карточки должности и поселения — по уходу из поля
    root.addEventListener("change", ev => {
      if (!game.user.isGM) return;
      const sf = ev.target.closest("[data-seat-field]");
      if (sf) return this.#setSeat(sf.dataset.seatField, sf.type === "checkbox" ? sf.checked : sf.value);
      const f = ev.target.closest("[data-field]");
      if (f && this.picked) this.#setField(this.picked, f.dataset.field, f.value);
    });
    // Перетаскивание персонажа (из каталога Foundry) на строку должности
    root.addEventListener("dragover", ev => { if (game.user.isGM && ev.target.closest("[data-office]")) ev.preventDefault(); });
    root.addEventListener("drop", async ev => {
      const rowEl = ev.target.closest("[data-office]");
      if (!rowEl || !game.user.isGM) return;
      ev.preventDefault();
      let data; try { data = JSON.parse(ev.dataTransfer.getData("text/plain")); } catch { return; }
      if (data?.type !== "Actor") return;
      const actor = await fromUuid(data.uuid);
      if (actor) { this.picked = rowEl.dataset.office; await this.#assign(rowEl.dataset.office, actor.id, ""); }
    });
    this.hook = Hooks.on("updateActor", () => this.render());
  }

  async close(options) {
    Hooks.off("updateActor", this.hook);
    return super.close(options);
  }

  /** Записать изменение открытого поселения. */
  async #seatEdit(fn) {
    const all = readSeats(), s = all.seats[this.seat];
    if (!s) return;
    fn(s, all);
    await writeSeats(all);
  }

  /** Записать изменение одной должности (и, если нужно, строку истории). */
  async #edit(id, fn, historyText = null) {
    await this.#seatEdit(c => {
      const o = allOffices(c).find(x => x.id === id);
      if (!o) return;
      fn(o, c);
      if (historyText) c.history.unshift({ date: t("Court.Date", { date: shortDate(new Date(getClock())), n: nightNumber() }), text: historyText(o) });
    });
  }

  async #assign(id, actorId, name) {
    const who = actorId ? game.actors.get(actorId)?.name : name;
    await this.#edit(id, o => { o.actorId = actorId; o.name = actorId ? "" : name; },
      o => who ? t("Court.Appointed", { who, office: officeTitle(o) }) : t("Court.Vacated", { office: officeTitle(o) }));
  }

  async #setField(id, field, value) {
    if (field === "holder") {
      const [kind, ref] = String(value).split(":");
      return kind === "actor" ? this.#assign(id, ref, "") : this.#assign(id, "", "");
    }
    if (field === "freeName") return this.#assign(id, "", String(value).trim());
    if (field === "domain") {
      const [kind, ref] = String(value).split(":");
      return this.#edit(id, o => { o.domain = ref ? { kind, id: ref } : null; });
    }
    if (field === "title") return this.#edit(id, o => { o.title = String(value).trim(); });
    if (field === "moveTo") return this.#seatEdit(c => {
      const from = c.groups.find(g => g.offices.some(o => o.id === id)), to = c.groups.find(g => g.id === value);
      if (!from || !to || from === to) return;
      const i = from.offices.findIndex(o => o.id === id);
      to.offices.push(...from.offices.splice(i, 1));
      this.sect = to.id;
    });
    if (field === "note") return this.#edit(id, o => { o.note = String(value); });
    if (field === "desc") return this.#edit(id, o => { o.desc = String(value).trim().slice(0, 600); });
  }

  /** Поле поселения: имя, форма власти, сюзерен и отношение, включён ли двор, заметка. Сюзерен — без петель. */
  async #setSeat(field, value) {
    await this.#seatEdit((s, all) => {
      if (field === "name") s.name = String(value).trim().slice(0, 60);
      else if (field === "rule" && RULES.includes(value)) s.rule = value;
      else if (field === "ruleName") s.ruleName = String(value).trim().slice(0, 60);
      else if (field === "relation" && RELATIONS.includes(value)) s.relation = value;
      else if (field === "enabled") s.enabled = !!value;
      else if (field === "note") s.note = String(value);
      else if (field === "liege") {
        // не дать стать вассалом собственного вассала (по цепочке)
        let up = all.seats[value], loop = false;
        for (let i = 0; up && i < 50; i++) { if (up.id === s.id) { loop = true; break; } up = all.seats[up.liege]; }
        if (loop) return ui.notifications.warn(t("Court.Seat.Loop"));
        s.liege = value || "";
      }
    });
  }

  static #onSect(event, target) {
    this.sect = target.dataset.sect; this.picked = null; this.render();
  }

  static #onPick(event, target) {
    this.picked = this.picked === target.dataset.office ? null : target.dataset.office;
    this.render();
  }

  /* ── Структура власти: разделы ── */

  /** Имя раздела или должности — короткое окно с полем. */
  async #askName(title, label, value = "", hint = "") {
    return foundry.applications.api.DialogV2.prompt({
      window: { title, icon: "fa-solid fa-pen" }, classes: ["vtm20", "r-dialog"], rejectClose: false,
      content: `<div class="r-form"><label class="r-field"><span>${esc(label)}</span><input type="text" name="v" value="${esc(value)}" maxlength="60" autofocus${hint ? ` placeholder="${esc(hint)}"` : ""}></label></div>`,
      ok: { label: t("Court.Save"), callback: (e, b) => b.form.elements.v.value.trim() }
    });
  }

  static async #onAddGroup() {
    const label = await this.#askName(t("Court.Group.AddTitle"), t("Court.Group.Name"), "", t("Court.Group.NameHint"));
    if (!label) return;
    const id = uid();
    this.sect = id; this.picked = null;
    await this.#seatEdit(c => { c.groups.push({ id, label, offices: [] }); if (!c.headGroup) c.headGroup = id; });
  }

  static async #onRenameGroup(event, target) {
    const all = readSeats(), g = all.seats[this.seat]?.groups.find(x => x.id === target.dataset.group);
    if (!g) return;
    const label = await this.#askName(t("Court.Group.Rename"), t("Court.Group.Name"), groupLabel(g));
    if (!label) return;
    await this.#seatEdit(c => { const x = c.groups.find(y => y.id === g.id); if (x) x.label = label; });
  }

  static async #onRemoveGroup(event, target) {
    const all = readSeats(), c = all.seats[this.seat], g = c?.groups.find(x => x.id === target.dataset.group);
    if (!g) return;
    if (g.offices.length) {
      const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: t("Court.Group.Remove") }, classes: ["vtm20", "r-dialog"], rejectClose: false,
        content: `<p>${esc(t("Court.Group.RemoveAsk", { name: groupLabel(g), n: g.offices.length }))}</p>` });
      if (!ok) return;
    }
    this.sect = null; this.picked = null;
    await this.#seatEdit(s => {
      s.groups = s.groups.filter(x => x.id !== g.id);
      if (s.headGroup === g.id) s.headGroup = s.groups[0]?.id ?? "";
    });
  }

  static async #onMoveGroup(event, target) {
    const id = target.dataset.group, d = Number(target.dataset.dir);
    await this.#seatEdit(s => {
      const i = s.groups.findIndex(g => g.id === id), j = i + d;
      if (i < 0 || j < 0 || j >= s.groups.length) return;
      [s.groups[i], s.groups[j]] = [s.groups[j], s.groups[i]];
    });
  }

  /** Главный раздел: его первая должность — глава поселения (на карте, в росписи дворов, у вассалов). */
  static async #onHeadGroup(event, target) {
    await this.#seatEdit(s => { s.headGroup = target.dataset.group; });
  }

  /** Должность выше или ниже в своём разделе (первая в главном разделе — глава). */
  static async #onMoveOffice(event, target) {
    const id = target.dataset.office ?? this.picked, d = Number(target.dataset.dir);
    await this.#seatEdit(s => {
      const g = s.groups.find(x => x.offices.some(o => o.id === id));
      if (!g) return;
      const i = g.offices.findIndex(o => o.id === id), j = i + d;
      if (j < 0 || j >= g.offices.length) return;
      [g.offices[i], g.offices[j]] = [g.offices[j], g.offices[i]];
    });
  }

  static async #onVacate(event, target) {
    await this.#assign(target.dataset.office ?? this.picked, "", "");
  }

  /** Своя должность (или важный Сородич) — в конец открытого раздела. */
  static async #onAdd() {
    if (this.sect === "history") return;
    const notable = readSeats().seats[this.seat]?.groups.find(g => g.id === this.sect)?.key === "notable";
    const title = await foundry.applications.api.DialogV2.prompt({
      window: { title: t(notable ? "Court.AddNotable" : "Court.AddTitle"), icon: "fa-solid fa-plus" },
      classes: ["vtm20", "r-dialog"],
      content: `<div class="r-form"><label class="r-field"><span>${t(notable ? "Court.NotableRole" : "Court.AddName")}</span><input type="text" name="title" autofocus></label></div>`,
      ok: { label: t("Court.Add"), callback: (e, b) => b.form.elements.title.value.trim() },
      rejectClose: false
    });
    if (!title) return;
    const id = uid(), sect = this.sect;
    this.picked = id;
    await this.#seatEdit(c => c.groups.find(g => g.id === sect)?.offices.push({ id, key: "custom", title, actorId: "", name: "", domain: null, note: "" }));
  }

  static async #onRemove() {
    const id = this.picked;
    this.picked = null;
    await this.#seatEdit(c => { for (const g of c.groups) g.offices = g.offices.filter(o => o.id !== id); });
  }

  static #onSeat(event, target) {
    this.seat = target.dataset.seat; this.picked = null;
    if (game.user.isGM) { const all = readSeats(); all.current = this.seat; writeSeats(all); }
    else this.render();
  }

  /** Своё поселение — по имени (место на карте не обязательно: двор у места заводится и из карточки места на карте). */
  static async #onAddSeat() {
    const name = await foundry.applications.api.DialogV2.prompt({
      window: { title: t("Court.Seat.AddTitle"), icon: "fa-solid fa-city" },
      classes: ["vtm20", "r-dialog"],
      content: `<div class="r-form"><label class="r-field"><span>${t("Court.Seat.Name")}</span><input type="text" name="name" autofocus placeholder="${esc(t("Court.Seat.NameHint"))}"></label>
        <p class="r-hint">${esc(t("Court.Seat.AddHint"))}</p></div>`,
      ok: { label: t("Court.Add"), callback: (e, b) => b.form.elements.name.value.trim() },
      rejectClose: false
    });
    if (!name) return;
    const all = readSeats(), s = newSeat(uid(), name.slice(0, 60));
    all.seats[s.id] = s; all.current = s.id;
    this.seat = s.id; this.picked = null; this.sect = null;
    await writeSeats(all);
  }

  static async #onRemoveSeat() {
    const all = readSeats(), s = all.seats[this.seat];
    if (!s || s.id === "main") return;
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: t("Court.Seat.Remove") }, classes: ["vtm20", "r-dialog"],
      content: `<p>${esc(t("Court.Seat.RemoveAsk", { name: seatName(s) }))}</p>`, rejectClose: false });
    if (!ok) return;
    delete all.seats[s.id];
    for (const x of Object.values(all.seats)) if (x.liege === s.id) x.liege = "";
    all.current = Object.keys(all.seats)[0];
    this.seat = all.current; this.picked = null;
    await writeSeats(all);
  }

  static async #onShowPlace() {
    const s = readSeats().seats[this.seat];
    if (!s?.place) return;
    await this.minimize();
    await showSpotOnMap(s.place.kind, s.place.id, [s.lat, s.lng]);
  }

  static async #onShowDomain(event, target) {
    const [kind, id] = String(target.dataset.domain).split(":");
    if (!kind || !id) return;
    await this.minimize();   // карта города — под окном двора
    await showSpotOnMap(kind, id);
  }

  /** «Домены на карте»: просто открыть город (зоны видны на карте). */
  static async #onAllDomains() {
    const { openCity } = await import("../ui/citymap.mjs");
    await this.minimize();
    await openCity();
  }

  static #onOpenSheet(event, target) {
    game.actors.get(target.dataset.actor)?.sheet.render(true);
  }
}

/* ── Карта: кольцо у поселения с двором, линия к сюзерену (вассал — сплошная, союзник — пунктир, соперник — красная) ── */
let mapApi = null;
const EMPTY = { type: "FeatureCollection", features: [] };
function courtGeo() {
  const seats = courtSeats().filter(s => s.lat != null), by = Object.fromEntries(seats.map(s => [s.id, s]));
  return {
    pts: { type: "FeatureCollection", features: seats.map(s => ({ type: "Feature", properties: { id: s.id, head: !s.liege || !by[s.liege] ? 1 : 0, open: s.enabled ? 1 : 0 },
      geometry: { type: "Point", coordinates: [s.lng, s.lat] } })) },
    lines: { type: "FeatureCollection", features: seats.filter(s => by[s.liege]).map(s => ({ type: "Feature", properties: { rel: s.relation || "vassal" },
      geometry: { type: "LineString", coordinates: [[s.lng, s.lat], [by[s.liege].lng, by[s.liege].lat]] } })) }
  };
}
function drawCourtLayer() {
  const map = mapApi?.map;
  if (!map?.getSource("rc-courts")) return;
  const g = courtGeo();
  map.getSource("rc-courts").setData(g.pts); map.getSource("rc-court-links").setData(g.lines);
}
registerCityExtension({
  overlays: [{ add: api => {
    mapApi = api;
    const map = api.map, z = api.zoomed;
    for (const s of ["rc-courts", "rc-court-links"]) if (!map.getSource(s)) map.addSource(s, { type: "geojson", data: EMPTY });
    const add = l => { if (!map.getLayer(l.id)) map.addLayer(l); };
    add({ id: "rc-court-links", type: "line", source: "rc-court-links", layout: { "line-cap": "round" },
      paint: { "line-color": ["match", ["get", "rel"], "rival", "#b0404c", "#c9a45c"], "line-opacity": .75, "line-width": z(6, 1.2, 12, 2.4),
        "line-dasharray": ["match", ["get", "rel"], "vassal", ["literal", [1, 0]], ["literal", [2, 2]]] } });
    add({ id: "rc-courts", type: "circle", source: "rc-courts", paint: { "circle-radius": z(6, ["case", ["==", ["get", "head"], 1], 12, 9], 12, ["case", ["==", ["get", "head"], 1], 22, 17]),   // zoom — только снаружи выражения (MapLibre)
      "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#d6b26a", "circle-stroke-width": ["case", ["==", ["get", "head"], 1], 2.6, 1.6], "circle-stroke-opacity": ["case", ["==", ["get", "open"], 1], .9, .4] } });
    drawCourtLayer();
  } }]
});
Hooks.on("vtm20CourtChanged", () => drawCourtLayer());
