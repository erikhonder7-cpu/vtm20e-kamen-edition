// module/ui/city-inspector.mjs
// Боковая панель (списки персонажей, папок, зон, доменов) и инспектор/редактор выбранного объекта на карте города.

import { VTM20 } from "../config.mjs";
import { HUNTING_GROUNDS } from "../apps/night.mjs";
import { seatForPlace, courtLine } from "../apps/court.mjs";
import { whereIs, cityFlag, leaderOf, mapVisible, isHiddenOnMap, meters } from "./citychars.mjs";
import { EXT } from "./city-ext.mjs";
import { CITY_CATEGORIES, catOf, CITY_KINDS } from "./city-kinds.mjs";
import { revolution } from "./city-style.mjs";
import { L, esc, T, groundLabel, domainOwners, canEdit, placeableActors, kindOf, ownerColor, statusText } from "./city-util.mjs";
import { S, city, preset } from "./city-state.mjs";
import { domainLinkHtml, allDomains } from "./city-domains.mjs";
import { mapActors, npcActors, actorTree } from "./city-people.mjs";
import { iconOk } from "./city-icons.mjs";

const CHRONICLE = "chronicle";
const LIST_CAP = 250;

/** Подпись вида метки: свой у вида модуля, иначе — строка системы. */
export const catLabel = k => CITY_CATEGORIES[k]?.label ?? L(`Cat.${k}`);

/** Двор Сородичей у места (apps/court.mjs): включённый — строка «Князь: … · вассал: …» и «Открыть двор»; ведущему без
 *  двора — кнопка «Двор Сородичей» (заводит поселение у места одним щелчком). */
export function courtRow(kind, it) {
  let seat;
  try { seat = seatForPlace(kind, it.id); } catch { return ""; }
  if (seat?.enabled) return `<div class="rc-court-line"><i class="fa-solid fa-crown"></i><span>${esc(courtLine(seat))}</span>
    <a class="r-btn" data-act="courtHere"><i class="fa-solid fa-book-open"></i> ${esc(game.i18n.localize("VTM20.Court.Seat.MapOpen"))}</a></div>`;
  return game.user.isGM ? `<div class="rc-edit-acts"><a class="r-btn" data-act="courtHere" data-tooltip="${esc(game.i18n.localize("VTM20.Court.Seat.MapBtnHint"))}"><i class="fa-solid fa-crown"></i> ${esc(game.i18n.localize("VTM20.Court.Seat.MapBtn"))}</a></div>` : "";
}

/** Строки карточки места при наведении (Г4): кто рядом, связанная сцена и журнал. */
export function spotLines(m) {
  const out = [];
  const near = game.actors.filter(a => {
    const w = whereIs(a);
    return w && cityFlag(a)?.city === city().id && mapVisible(a) && (game.user.isGM || !isHiddenOnMap(a))
      && meters([w.lng, w.lat], [m.lng, m.lat]) < 150;
  }).map(a => a.name);
  if (near.length) out.push({ icon: "fa-user-group", text: `${L("TipNear")}: ${near.slice(0, 4).join(", ")}${near.length > 4 ? ` +${near.length - 4}` : ""}` });
  const sc = m.sceneId && game.scenes.get(m.sceneId);
  if (sc && (game.user.isGM || sc.visible)) out.push({ icon: "fa-map", text: `${L("Scene")}: ${sc.name} — ${L("TipClick")}` });
  const j = m.journalId && game.journal.get(m.journalId);
  if (j?.testUserPermission(game.user, "OBSERVER")) out.push({ icon: "fa-book-open", text: `${L("Journal")}: ${j.name}` });
  return out;
}

/** Значок и цвет места: смена категории ведущим перебивает вид объекта. */
export function looks(m) {
  if (m.preset && !m.catSet && CITY_KINDS[m.k]) {
    const [icon, cat] = CITY_KINDS[m.k];
    return { icon: iconOk[`k-${m.k}`] === false ? catOf(cat).icon : icon, color: catOf(m.cat ?? cat).color, image: `rc-k-${m.k}` };
  }
  const c = catOf(m.cat);
  return { icon: c.icon, color: m.color || c.color, image: `rc-${m.cat in CITY_CATEGORIES ? m.cat : "other"}` };
}

/** Разметка боковой панели карты: найденное, персонажи, папки меток, зоны, домены. */
export function buildBodyHtml({ view, districtName, folders, folderVisible, folderMarkers, vKey }) {
  const v = view();
  const q = m => !S.search || [m.name, m.text, m.en, m.ru, m.owner, districtName(m.d)].some(s => String(s ?? "").toLowerCase().includes(S.search));
  const row = (kind, m, icon, color) => `<li class="${S.picked?.id === m.id ? "on" : ""} ${m.deleted ? "is-deleted" : ""}" data-act="fly" data-kind="${kind}" data-id="${m.id}">
      <i class="fa-solid ${icon}" style="color:${esc(color)}"></i><span>${esc(m.name || L("Unnamed"))}</span>
      ${m.gmOnly ? `<i class="fa-solid fa-lock rc-mini" data-tooltip="${esc(L("GmOnly"))}"></i>` : ""}${m.text ? `<i class="fa-solid fa-feather rc-mini" data-tooltip="${esc(L("HasNote"))}"></i>` : ""}</li>`;

  let html = "";
  if (S.found.length) html += `<section class="rc-found"><h3 class="rc-sect">${esc(L("Found"))}<a data-act="clearFound" data-tooltip="${esc(L("Close"))}"><i class="fa-solid fa-xmark"></i></a></h3><ul>${S.found.map(r =>
    `<li class="${S.picked?.id === r.id ? "on" : ""}" data-act="fly" data-kind="found" data-id="${r.id}"><i class="fa-solid fa-magnifying-glass"></i><span>${esc(r.name)}${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</span></li>`).join("")}</ul></section>`;

  // Персонажи: на карте — выбрать; ещё нет — поставить.
  const onMap = mapActors();
  const ids = new Set(onMap.map(a => a.id));
  const off = placeableActors().filter(a => !ids.has(a.id));
  const cq = a => !S.search || a.name.toLowerCase().includes(S.search);
  const onRows = onMap.filter(cq).map(a => `<li class="${S.picked?.kind === "char" && S.picked.id === a.id ? "on" : ""} ${leaderOf(a) ? "is-crew" : ""}" draggable="true" data-drag-actor="${a.id}" data-act="pickChar" data-actor="${a.id}" style="--c:${ownerColor(a)}">
      <img src="${esc(a.img)}" alt=""><span>${esc(a.name)}<small data-eta="${a.id}">${esc(statusText(a))}</small></span>${game.user.isGM && isHiddenOnMap(a) ? `<i class="fa-solid fa-eye-slash rc-mini" data-tooltip="${esc(T("HiddenTip"))}"></i>` : ""}</li>`);
  // Не на карте: персонажи игроков и (ведущему) НПС — деревом папок каталога актёров Foundry.
  const npcIds = new Set(npcActors().map(a => a.id));
  const offAll = [...off, ...npcActors().filter(a => !ids.has(a.id) && cityFlag(a)?.city !== city().id)].filter(cq);
  const offRow = a => {
    const npc = npcIds.has(a.id);
    return `<li class="is-off" draggable="true" data-drag-actor="${a.id}" data-act="${npc ? "placeNpc" : "placeChar"}" data-actor="${a.id}" data-tooltip="${esc(T(npc ? "PlaceNpcTip" : "PlaceTip"))}">
      <img src="${esc(a.img)}" alt=""><span>${esc(a.name)}<small>${esc(kindOf(a))}</small></span><i class="fa-solid fa-location-crosshairs rc-mini"></i></li>`;
  };
  if (onRows.length || offAll.length) {
    html += `<h3 class="rc-sect">${esc(T("Characters"))} <b>${onMap.length}</b></h3>`;
    if (onRows.length) html += `<ul class="rc-chars">${onRows.join("")}</ul>`;
    if (offAll.length) html += `<div class="rc-atree"><h4 class="rc-sub">${esc(T("OffMap"))} <b>${offAll.length}</b><small>${esc(T("OffMapHint"))}</small></h4>${actorTree(offAll, offRow, v)}</div>`;
  }

  html += `<div class="rc-lists"><h3 class="rc-sect">${esc(L("Folders"))}${game.user.isGM ? `<a data-act="addFolder" data-tooltip="${esc(L("AddFolder"))}"><i class="fa-solid fa-folder-plus"></i></a>` : ""}</h3>`;
  for (const f of folders()) {
    const marks = folderMarkers(f, { all: game.user.isGM }).filter(q);
    if (S.search && !marks.length) continue;
    if (f.mine && !marks.length) continue;
    const vis = folderVisible(f);
    const open = S.search ? true : !!v.open[vKey(f)];
    const icon = f.mine ? "fa-user-pen" : f.preset ? catOf(f.cat).icon : "fa-folder";
    const color = f.preset ? catOf(f.cat).color : "#b9b1a9";
    const live = marks.filter(m => !m.deleted).length;
    const hiddenCount = marks.length - live;
    let rows = "", lastD = null;
    for (const m of marks.slice(0, LIST_CAP)) {
      if (f.preset && m.d && m.d !== lastD) { lastD = m.d; rows += `<li class="rc-dist">${esc(districtName(m.d))}</li>`; }
      const lk = looks(m);
      rows += row(m.preset ? "poi" : "marker", m, lk.icon, lk.color);
    }
    const gmMenu = game.user.isGM && !f.mine;
    const menu = S.menuFolder === f.id ? `<div class="rc-fmenu">
        <a data-act="frename" data-folder="${f.id}"><i class="fa-solid fa-pen"></i> ${esc(L("Rename"))}</a>
        <a data-act="fgm" data-folder="${f.id}"><i class="fa-solid ${f.gmOnly ? "fa-lock-open" : "fa-lock"}"></i> ${esc(L(f.gmOnly ? "FolderShow" : "FolderHide"))}</a>
        ${hiddenCount ? `<a data-act="frestore" data-folder="${f.id}"><i class="fa-solid fa-rotate-left"></i> ${esc(L("Restore", { n: hiddenCount }))}</a>` : ""}
        ${f.preset || (f.custom && f.id !== CHRONICLE) ? `<a class="rc-danger" data-act="fdel" data-folder="${f.id}"><i class="fa-solid fa-trash"></i> ${esc(L("DelFolder"))}</a>` : ""}
      </div>` : "";
    html += `<div class="rc-folder ${open ? "open" : ""} ${vis ? "" : "is-off"}">
      <header data-act="fopen" data-folder="${f.id}">
        <i class="fa-solid fa-caret-right rc-caret"></i>
        <i class="fa-solid ${icon}" style="color:${color}"></i>
        <span class="rc-fname" data-tooltip="${esc(f.name)}">${esc(f.name)}</span>
        ${f.gmOnly ? `<i class="fa-solid fa-lock rc-mini" data-tooltip="${esc(L("GmOnly"))}"></i>` : ""}<b>${live}</b>
        ${gmMenu ? `<a class="rc-fmore ${S.menuFolder === f.id ? "on" : ""}" data-act="fmenu" data-folder="${f.id}" data-tooltip="${esc(L("FolderMenu"))}"><i class="fa-solid fa-ellipsis"></i></a>` : ""}
        <a data-act="feye" data-folder="${f.id}" data-tooltip="${esc(L("FolderEye"))}"><i class="fa-solid ${vis ? "fa-eye" : "fa-eye-slash"}"></i></a>
      </header>${menu}
      ${open ? `<ul>${rows || `<li class="empty">${esc(L("NoMarkers"))}</li>`}
        ${marks.length > LIST_CAP ? `<li class="empty">${esc(L("More", { n: marks.length - LIST_CAP }))}</li>` : ""}</ul>` : ""}
    </div>`;
  }
  const zones = city().zones.filter(z => (game.user.isGM || !z.gmOnly) && q(z));
  html += `<h3 class="rc-sect">${esc(L("Zones"))} <b>${zones.length}</b></h3>
    <ul class="rc-zones">${zones.map(z => row("zone", z, "fa-draw-polygon", z.color)).join("") || `<li class="empty">${esc(L("NoZones"))}</li>`}</ul>`;
  const doms = allDomains().filter(d => q(d));
  html += `<h3 class="rc-sect">${esc(L("Domains"))} <b>${doms.length}</b></h3>
    <ul class="rc-zones">${doms.map(d => row("domain", d, "fa-crown", d.color)).join("") || `<li class="empty">${esc(L(domainOwners().length ? "NoDomainsDraw" : "NoDomains"))}</li>`}</ul></div>`;
  if (game.user.isGM) html += `<footer class="rc-foot"><a class="r-btn" data-act="home" data-tooltip="${esc(L("SetHomeHint"))}"><i class="fa-solid fa-crosshairs"></i> ${esc(L("SetHome"))}</a></footer>`;
  if (preset()) html += `<p class="rc-src">${esc(L("PresetSource", { date: preset().built ?? "" }))}</p>`;
  return html;
}

/** Редактор выбранной метки, места, зоны или найденного адреса. */
export function editorHtml(it, { api, view, districtName }) {
  const kind = S.picked.kind;
  if (kind === "found") return `<section class="rc-edit">
    <div class="rc-edit-head"><i class="fa-solid fa-magnifying-glass"></i><b>${esc(it.name)}</b><a data-act="unpick"><i class="fa-solid fa-xmark"></i></a></div>
    ${it.sub ? `<p class="rc-facts">${esc(it.sub)}</p>` : ""}
    <div class="rc-edit-acts"><a class="r-btn" data-act="pinFound"><i class="fa-solid fa-location-dot"></i> ${esc(L("PinHere"))}</a></div></section>`;

  if (EXT.kinds[kind]) return EXT.kinds[kind].editor(it, api);
  const isZone = kind === "zone", isPoi = kind === "poi";
  const edit = isZone || isPoi ? game.user.isGM : canEdit(it);
  const ro = edit ? "" : "disabled";
  const opt = (v, cur, label) => `<option value="${v}" ${v === cur ? "selected" : ""}>${esc(label)}</option>`;
  const scenes = [`<option value="">—</option>`, ...game.scenes.filter(s => s.visible || game.user.isGM).map(s => opt(s.id, it.sceneId, s.name))].join("");
  const journals = [`<option value="">—</option>`, ...game.journal.filter(j => j.testUserPermission(game.user, "OBSERVER")).map(j => opt(j.id, it.journalId, j.name))].join("");
  const groupOf = k => CITY_CATEGORIES[k].group ?? (CITY_CATEGORIES[k].chronicle ? "chronicle" : "city");
  // в Тёмных веках — без современных видов (полиция, отель, ночная жизнь…), если метка уже не стоит с таким видом
  const fits = k => !(CITY_CATEGORIES[k].modern && VTM20.isDarkAges()) || k === it.cat;
  const catGroup = g => Object.keys(CITY_CATEGORIES).filter(k => groupOf(k) === g && fits(k)).map(k => opt(k, it.cat, catLabel(k))).join("");
  const cats = `<optgroup label="${esc(L("CatChronicle"))}">${catGroup("chronicle")}</optgroup>`
    + (revolution() || ["night", "faction"].includes(groupOf(it.cat in CITY_CATEGORIES ? it.cat : "other"))
      ? `<optgroup label="${esc(L("CatNight"))}">${catGroup("night")}</optgroup><optgroup label="${esc(L("CatFaction"))}">${catGroup("faction")}</optgroup>` : "")
    + `<optgroup label="${esc(L("CatLines"))}">${catGroup("lines")}</optgroup>`
    // виды меток модулей (местность Руси…) — своими группами, сразу после хроники
    + Object.entries(EXT.catGroups).map(([g, label]) => catGroup(g) ? `<optgroup label="${esc(label)}">${catGroup(g)}</optgroup>` : "").join("")
    + `<optgroup label="${esc(L("CatCity"))}">${catGroup("city")}</optgroup>`;
  const ownFolders = city().folders.map(f => opt(f.id, it.folder ?? CHRONICLE, f.name)).join("");
  const text = edit
    ? `<textarea data-field="text" rows="4" placeholder="${esc(L("TextHint"))}">${esc(it.text)}</textarea>`
    : it.text ? `<p class="rc-text">${esc(it.text)}</p>` : "";
  const wiki = it.wiki ? (() => { const [lng, ...t] = it.wiki.split(":"); return `https://${lng}.wikipedia.org/wiki/${encodeURIComponent(t.join(":").replace(/ /g, "_"))}`; })()
    : it.wd ? `https://www.wikidata.org/wiki/${encodeURIComponent(it.wd)}` : "";
  const other = view().lang === "ru" ? it.en : it.ru;
  const facts = isPoi ? [districtName(it.d), other && other !== it.name && !it.generic ? other : "", it.addr, it.hours].filter(Boolean).map(esc).join(" · ") : "";
  const lk = isZone ? { icon: "fa-draw-polygon", color: it.color || "#b0404c" } : looks(it);
  const color = lk.color;
  return `<section class="rc-edit">
    <div class="rc-edit-head"><i class="fa-solid ${lk.icon}" style="color:${esc(color)}"></i>
      <input data-field="name" value="${esc(isPoi && !city().overrides[it.id]?.name ? "" : it.name)}" placeholder="${esc(isPoi ? it.auto : L(isZone ? "ZoneName" : "MarkerName"))}" ${ro}>
      <a data-act="unpick" data-tooltip="${esc(L("Close"))}"><i class="fa-solid fa-xmark"></i></a></div>
    ${facts || wiki ? `<p class="rc-facts">${facts}${wiki ? `${facts ? " · " : ""}<a href="${esc(wiki)}" target="_blank" rel="noopener">${esc(L(it.wiki ? "Wiki" : "Wikidata"))}</a>` : ""}</p>` : ""}
    ${isZone ? `<label>${esc(L("Owner"))}<input data-field="owner" value="${esc(it.owner)}" placeholder="${esc(L("OwnerHint"))}" ${ro}></label>
      <label>${esc(L("Grounds"))}<select data-field="grounds" ${ro}><option value="">${esc(L("GroundsNone"))}</option>${Object.entries(HUNTING_GROUNDS).map(([k, d]) => opt(k, it.grounds, `${groundLabel(k)} · ${d}`)).join("")}</select></label>
      ${domainLinkHtml(it.id)}`
      : `<label>${esc(L("Category"))}<select data-field="cat" ${ro}>${cats}</select></label>
      ${!isPoi && game.user.isGM && !it.mine ? `<label>${esc(L("Folder"))}<select data-field="folder">${ownFolders}</select></label>` : ""}`}
    ${isPoi ? "" : `<label class="rc-row">${esc(L("Color"))}<input type="color" data-field="color" value="${esc(color)}" ${ro}></label>`}
    ${text}
    <label>${esc(L("Scene"))}<select data-field="sceneId" ${ro}>${scenes}</select></label>
    <label>${esc(L("Journal"))}<select data-field="journalId" ${ro}>${journals}</select></label>
    ${game.user.isGM && !it.mine ? `<label class="rc-row rc-check"><input type="checkbox" data-field="gmOnly" ${it.gmOnly ? "checked" : ""}> ${esc(L("GmOnly"))}</label>` : ""}
    ${isZone ? "" : courtRow(kind, it)}
    <div class="rc-edit-acts">
      ${isZone && it.grounds ? `<a class="r-btn" data-act="huntZone" data-tooltip="${esc(L("HuntZoneHint"))}"><i class="fa-solid fa-moon"></i> ${esc(L("HuntZone"))}</a>` : ""}
      ${it.sceneId ? `<a class="r-btn" data-act="openScene"><i class="fa-solid fa-map"></i> ${esc(L("OpenScene"))}</a>` : ""}
      ${it.journalId ? `<a class="r-btn" data-act="openJournal"><i class="fa-solid fa-book-open"></i> ${esc(L("OpenJournal"))}</a>` : ""}
      ${game.user.isGM ? `<a class="r-btn" data-act="ping" data-tooltip="${esc(L("PingHint"))}"><i class="fa-solid fa-bullseye"></i> ${esc(L("Ping"))}</a>` : ""}
      ${isPoi && game.user.isGM && it.deleted ? `<a class="r-btn" data-act="unhide"><i class="fa-solid fa-rotate-left"></i> ${esc(L("Unhide"))}</a>`
        : edit ? `<a class="r-btn rc-danger" data-act="remove" data-tooltip="${esc(L(isPoi ? "HidePoi" : "Delete"))}"><i class="fa-solid ${isPoi ? "fa-eye-slash" : "fa-trash"}"></i></a>` : ""}
    </div>
  </section>`;
}
