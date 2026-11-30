// module/apps/library.mjs
// Библиотека: выбор Дисциплины, пути магии крови, ритуала, достоинства, недостатка,
// факта биографии или психоза из справочника — карточками с полным текстом книги.
//
// Доступное стоит выше недоступного; поиск и фильтры (уровень, цена, категория,
// «только доступные») работают прямо в списке, без перерисовки.
//
// Правила V20: новая Дисциплина — 10 опыта (гулю 20), новый путь — 7; уровень ритуала
// не выше точек Дисциплины, ритуалы добываются сюжетом и опытом не покупаются;
// путь требует самой Дисциплины. «Даром» — награда рассказчика или правка листа.

import { VTM20, SYSTEM_PATH, SYSTEM_ID } from "../config.mjs";
import { isTechnocrat, isNephandus } from "../ui/themes.mjs";
import { Codex } from "../data/codex.mjs";
import { baseEdition } from "../data/editions.mjs";
import { blockerFor } from "../data/trait-rules.mjs";
import { traitIcon, backgroundIcon } from "../data/icons.mjs";
import { ritualFields } from "../data/ritual-text.mjs";
import { investmentLimit, sealInvestment, pactDialog } from "./infernal.mjs";
import { W as werewolfData, addGift, addRite, ownGift } from "./werewolf.mjs";
import { smoothSet } from "../ui/smooth.mjs";
import { edgeReasons, poolLabel, takeEdge, growth as hunterGrowth, edgeXp, isLost, H as hunterData } from "./hunter.mjs";
import { PICKS } from "./library-picks.mjs";
import { plainText } from "../data/text.mjs";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;
const t = (k, d) => d ? game.i18n.format(`VTM20.${k}`, d) : game.i18n.localize(`VTM20.${k}`);
const L = (k, d) => t(`Library.${k}`, d);
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
const plain = html => plainText(html);
/** Статус по аудиту справочника (поле status, tools/text_structure.py): старая редакция, путь другой традиции,
 *  неподтверждённые сведения; подсказка — полная пометка аудитора. */
const statusTags = x => {
  const s = String(x.status ?? ""), tip = x.sourceNote || s;
  return [/^legacy/i.test(s) && { label: L("Status.legacy"), tip },
    /^cross-tradition/i.test(s) && { label: L("Status.cross"), tip },
    /unresolved|unconfirmed|unverified/i.test(s) && { label: L("Status.check"), tip, red: true }].filter(Boolean);
};
/** Метки записи: редакция (если не основа эпохи; Тёмные века и V20 друг для друга — красным), книга (кроме основной V20),
 *  статус по аудиту. Записи вне редакций — прежняя пометка «Тёмные века». */
const edTag = x => {
  const e = Codex.editionLabelOf(x);
  if (!e) return x.era === "darkAges" && { label: L("Filter.DarkAges"), red: true };
  return e !== baseEdition() && { label: game.i18n.localize(`VTM20.Editions.Short.${e}`), tip: game.i18n.localize(`VTM20.Editions.Name.${e}`), red: e === "v20" || e === "v20da" };
};
const sourceTags = x => [edTag(x),
  x.era === "elder-only" && { label: L("Filter.ElderOnly"), tip: L("Filter.ElderOnlyTip") },
  x.source && x.source !== "V20" && { label: x.source, tip: x.sourceNote }, ...statusTags(x)].filter(Boolean);
/** Пометка у силы в списке: старая редакция (Revised) или старый путь — мелко после названия. */
const powerMark = p => p.edition === "Revised" || /^legacy/i.test(p.status ?? "") ? L("Status.revisedShort") : "";
const statusLine = p => {
  const tags = [p.edition === "Revised" && L("Status.revised"), ...statusTags(p).map(x => x.label)].filter(Boolean);
  return tags.length ? `<p class="r-lib-status"><i class="fa-solid fa-circle-info"></i> ${tags.join(" · ")}</p>` : "";
};
const norm = s => s.toLowerCase().replace(/ё/g, "е");
/**
 * Вид источника для фильтра. С редакцией: основа эпохи — «Основная» (книга эпохи: V20 или V20 Dark Ages) и «Дополнения»,
 * другие редакции — своим именем (module/data/editions.mjs). Без редакции: основная книга, дополнение, Тёмные века, фанатское.
 */
const CORE_BOOK = /^(|—|V20|V20 Core.*|Vampire: The Masquerade 20th Anniversary Edition.*|V20, основная.*|V20 Dark Ages)$/;
const srcKind = x => {
  const e = Codex.editionLabelOf(x);
  if (e) return e !== baseEdition() ? (e === "da" ? "daOld" : e) : CORE_BOOK.test(String(x.source ?? "").trim()) ? "core" : "ext";
  return x.source === "Demon: The Fallen" ? "core" : x.fan ? "fan" : x.era === "darkAges" ? "da" : (x.source && !/^V20(,|$)/.test(x.source.trim())) ? "ext" : "core";   // «V20 The Black Hand» — дополнение
};
const SRC_KINDS = ["core", "ext", "v20", "v20da", "revised", "classic", "daOld", "da", "fan"];
/** Редакция записи Колдовства (поле edition пути или источник ритуала) — подпись группы и порядок: V20, дополнения, Тёмные века, Revised. */
export const EDITIONS = [
  [/^V20$/, "V20"], [/Rites of the Blood/, "Rites of the Blood"], [/Black Hand/, "Чёрная рука"], [/^V20 Dark Ages$/, "Тёмные века V20"],
  [/Tome of Secrets/, "Тёмные века V20: Tome of Secrets"], [/классика/, "Тёмные века (классика)"], [/Secrets of Thaumaturgy/, "Revised: Secrets of Thaumaturgy"],
  [/Clanbook/, "Revised: Clanbook Tzimisce"], [/^Revised$/, "Revised"]];
export const editionOf = x => {
  const raw = String(x.edition ?? x.source ?? "").trim() || "V20";
  const i = EDITIONS.findIndex(([re]) => re.test(raw));
  return { key: raw, label: i < 0 ? raw : EDITIONS[i][1], order: i < 0 ? EDITIONS.length : i };
};
const BY_EDITION = new Set(["koldunism"]);
/** Силы карточки — строками по уровням: «VI: Любовь · Парализующий взор». */
const byLevel = powers => {
  const rows = [];
  for (const p of powers) {
    const row = rows.find(r => r.roman === p.roman) ?? rows[rows.push({ roman: p.roman, items: [] }) - 1];
    row.items.push(p);
  }
  for (const r of rows) { r.wide = r.items.length > 1; r.elder = !["I", "II", "III", "IV", "V"].includes(String(r.roman)); }   // несколько сил на уровне — на всю ширину; VI+ — силы старейшин
  return rows;
};
const ICON = type => `systems/${SYSTEM_ID}/assets/icons/${type}.svg`;
const KINDS = ["discipline", "path", "ritual", "combo", "merit", "flaw", "background", "derangement", "investment", "pact", "edge", "gift", "rite"];

/** Возможные цены черты: «1 / 3» → [1, 3], «1–6» → [1…6], «2» → [2]. */
function costsOf(m) {
  const raw = String(m.cost ?? "");
  if (/[–-]/.test(raw)) return Array.from({ length: m.max - m.min + 1 }, (_, i) => m.min + i);
  const list = raw.split("/").map(x => Number(x.trim())).filter(Number.isFinite);
  return list.length ? list : [m.min || 1];
}

/* ── Данные предметов (общие для листа и библиотеки) ─────────────────── */

export const LibraryItems = {
  discipline(key, value = 1) {
    const d = Codex.discipline(key);
    // «Клановость» считается по клану на лету; флаг inClan — только ручное исключение
    return { name: d?.name ?? key, type: "discipline", img: Codex.disciplineIcon(key), system: { key, value, inClan: false } };
  },
  path(disc, name, primary) {
    const pd = Codex.bloodPath(disc, name);
    return { name, type: "thaumPath", img: Codex.disciplineIcon(disc), system: { discipline: disc, value: 1, primary, description: pd?.html ?? "" } };
  },
  ritual(disc, r) {
    return { name: r.name, type: "ritual", img: Codex.disciplineIcon(disc), system: { discipline: disc, level: r.level, ...ritualFields(r), source: r.en, ...(r.roll ? { roll: r.roll } : {}) } };
  },
  /** Комбинированная Дисциплина — запись силы у первой из нужных Дисциплин. */
  combo(c) {
    const first = c.requires?.[0] ?? {};
    return { name: c.name, type: "power", img: Codex.disciplineIcon(first.key), system: {
      discipline: first.key ?? "", path: "", level: first.level ?? 1, description: c.html ?? "", source: c.en ?? "", ...(c.roll ? { roll: c.roll } : {}) } };
  },
  investment(x) {
    return { name: x.name, type: "investment", img: `${SYSTEM_PATH}/assets/icons/investment.svg`, system: { tier: x.tier, rating: x.rating, xp: x.xp,
      cost: x.cost, costNote: x.costNote ?? "", source: x.en, description: x.html ?? "", ...(x.roll ? { roll: x.roll } : {}) } };
  },
  background(b, value = 1) {
    return { name: b.name, type: "background", img: backgroundIcon(b.en) ?? ICON("background"), system: { value, description: b.html ?? "", source: b.en ?? "" } };
  },
  trait(m, cost) {
    return { name: m.name, type: m.kind, img: traitIcon(m.category, m.kind === "flaw"), system: { cost: cost ?? m.min ?? 1, category: m.category ?? "physical",
      clan: m.clan ?? "", sect: m.sect ?? "", description: m.html ?? "", source: m.en ?? "" } };
  },
  derangement(d) {
    return { name: d.name, type: "derangement", img: ICON("derangement"), system: { permanent: false, description: d.html ?? "", source: d.en ?? "" } };
  }
};

export class VtMLibrary extends HandlebarsApplicationMixin(ApplicationV2) {
  /**
   * @param {object} o
   * @param {Actor}  o.actor
   * @param {string} o.kind         discipline | path | ritual | merit | flaw | background | derangement
   * @param {string} [o.discipline] для путей и ритуалов
   */
  constructor(o = {}) {
    super({ id: `r-library-${o.actor?.id ?? "free"}-${o.kind}-${o.discipline ?? "all"}` });
    this.o = o;
    this.search = "";
    this.filters = { avail: false, level: 0, cat: "", scope: "", src: "" };
    try { this.compact = localStorage.getItem("vtm20.library.compact") === "1"; } catch { this.compact = false; }
  }

  static DEFAULT_OPTIONS = {
    classes: ["vtm20", "r-library"],
    window: { title: "VTM20.Library.Title", icon: "fa-solid fa-book-skull", resizable: true },
    position: { width: 780, height: 760 },
    actions: {
      take: VtMLibrary.#onTake,
      buy: VtMLibrary.#onBuy,
      peek: VtMLibrary.#onPeek,
      fold: VtMLibrary.#onFold,
      setFilter: VtMLibrary.#onSetFilter,
      toggleCompact: VtMLibrary.#onToggleCompact,
      unfoldAll: VtMLibrary.#onUnfoldAll,
      pickAct: VtMLibrary.#onPickAct
    }
  };

  static PARTS = { body: { template: `${SYSTEM_PATH}/templates/apps/library.hbs`, scrollable: [".r-lib-list"] } };

  get title() {
    const pick = PICKS[this.o.kind];
    if (pick) return pick.title?.(this.o) ?? L(`Kinds.${this.o.kind}`);
    const disc = this.o.discipline ? ` · ${Codex.disciplineLabel(this.o.discipline)}` : "";
    return `${L(`Kinds.${this.o.kind}`)}${disc}`;
  }

  get actor() { return this.o.actor ?? null; }
  itemsOf(type) { return this.actor?.items.filter(i => i.type === type) ?? []; }
  dotsOf(key) { return this.itemsOf("discipline").find(i => i.system.key === key)?.system.value ?? 0; }

  async _prepareContext() {
    await Codex.load();
    const { kind } = this.o;
    const build = {
      discipline: () => this.#disciplines(), path: () => this.#paths(), ritual: () => this.#rituals(), combo: () => this.#combos(),
      merit: () => this.#traits("merit"), flaw: () => this.#traits("flaw"),
      background: () => this.#backgrounds(), derangement: () => this.#derangements(), investment: () => this.#investments(),
      pact: () => this.#pacts(), edge: () => this.#edges(), gift: () => this.#gifts(), rite: () => this.#rites()
    }[kind];
    const pick = PICKS[kind];
    const entries = pick ? this.#picks(pick) : build?.() ?? [];

    // Группы (категории черт) — с заголовком; внутри и без групп доступное выше
    const grouped = entries.some(e => e.group);
    entries.sort((a, b) => (grouped ? (a.groupOrder - b.groupOrder) : 0)
      || (b.canTake - a.canTake) || (a.has - b.has) || (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, "ru"));
    let last = null;
    for (const e of entries) { e.groupHead = grouped && e.group !== last; last = e.group; }

    const f = this.filters;
    const chip = (key, value, label, icon) => ({ key, value, label, icon, active: f[key] === value });
    let chips = null;
    if (kind === "ritual") {
      const top = Math.max(5, ...entries.map(e => e.level || 0));          // у Тауматургии есть ритуалы до X
      chips = Array.from({ length: top + 1 }, (_, v) => chip("level", v, v ? ROMAN[v - 1] ?? v : L("Filter.All")));
    }
    else if (kind === "merit" || kind === "flaw") {
      // только категории, что есть в списке этого персонажа: вампиру — без инфернальных, юридических и экономических
      // черт падших, падшему — без клановых и сектантских
      const has = new Set(entries.map(e => e.cat));
      chips = [chip("cat", "", L("Filter.All")), ...Object.entries(VTM20.meritCategories)
        .filter(([k]) => k !== "clan" && has.has(k)).map(([k, c]) => chip("cat", k, game.i18n.localize(c.label))),   // «Клановые» — кнопкой ниже
        ...(has.has("ghoul") ? [chip("cat", "ghoul", L("Filter.GhoulTraits"))] : []),
        ...(has.has("sect") ? [chip("cat", "sect", L("Filter.SectTraits"))] : []),
        ...(has.has("clan") ? [chip("cat", "clan", L("Filter.Clan"))] : [])];
    } else if (kind === "discipline" && this.actor?.type === "vampire") {
      chips = [chip("scope", "", L("Filter.All")), chip("scope", "clan", L("Filter.Clan"), "fa-droplet")];
    }
    // Источник — если в списке больше одного вида (основная книга, дополнения, Тёмные века, фанатское)
    const srcSeen = SRC_KINDS.filter(k => entries.some(e => e.src === k));
    const srcChips = srcSeen.length > 1 && !BY_EDITION.has(this.o.discipline) ? [chip("src", "", L("Filter.AllSources")), ...srcSeen.map(k => chip("src", k, ["core", "ext", "da", "fan"].includes(k) ? L(`Filter.Src.${k}`) : game.i18n.localize(`VTM20.Editions.Short.${k === "daOld" ? "da" : k}`)))] : null;
    // Виды из library-picks.mjs: группы — кнопками (если их от 2 до 16), уровни — отдельным рядом
    let levelChips = null;
    if (kind === "path" && BY_EDITION.has(this.o.discipline)) {
      const groups = [...new Map(entries.filter(e => e.group).map(e => [e.group, e.groupName])).entries()];
      if (groups.length > 1) chips = [chip("cat", "", L("Filter.All")), ...groups.map(([k, n]) => chip("cat", k, n))];
    }
    if (pick) {
      const groups = [...new Map(entries.filter(e => e.group).map(e => [e.group, e.groupName])).entries()];
      if (groups.length > 1 && groups.length <= 16) chips = [chip("cat", "", L("Filter.All")), ...groups.map(([k, n]) => chip("cat", k, n))];
      const lv = [...new Set(entries.map(e => e.level).filter(Boolean))].sort((x, y) => x - y);
      if (pick.levelChips && lv.length > 1) levelChips = [chip("level", 0, L("Filter.AnyLevel")), ...lv.map(v => chip("level", v, ROMAN[v - 1] ?? String(v)))];
    }
    const costChips = (kind === "merit" || kind === "flaw")
      ? [chip("level", 0, L("Filter.AnyCost")), ...[1, 2, 3, 4, 5, 6, 7].map(v => chip("level", v, String(v)))] : null;

    const xp = this.actor?.system?.experience;
    return {
      kind, entries, chips, costChips, levelChips, srcChips, avail: f.avail, compact: this.compact,
      availCount: entries.filter(e => e.canTake).length, total: entries.length,
      rule: pick?.rule?.(this.o) ?? L(`Rule.${kind}`),
      takeLabel: pick?.takeLabel?.(this.o) ?? L("Take"), ownedLabel: pick?.ownedLabel?.(this.o) ?? L("Owned"),
      info: this.o.discipline && !pick ? { name: Codex.disciplineLabel(this.o.discipline), dots: this.dotsOf(this.o.discipline) } : null,
      xpAvailable: xp && !pick?.noXp ? xp.available : null,
      search: this.search, isGM: game.user.isGM
    };
  }

  /* ── Записи по видам ─────────────────────────────────────────────────── */

  #entry(x) {
    const reasons = x.reasons ?? [];
    const text = plain(x.text);
    return {
      group: "", groupOrder: 0, level: 0, levels: "", tags: [], powers: null, variants: null, xp: 0,
      ...x, reasons,
      // сворачиваем только длинные тексты (таблицы точек, подробные правила)
      long: !!x.long && (text.length > 280 || /<table/.test(x.text)),
      single: x.variants?.length === 1,
      src: x.src ?? "core",
      powerRows: x.powers?.length ? byLevel(x.powers) : null,
      elderCount: (x.powers ?? []).filter(p => !["I", "II", "III", "IV", "V"].includes(String(p.roman))).length,
      canTake: !x.has && !reasons.length,
      search: norm(`${x.name} ${x.en ?? ""} ${text}`)
    };
  }

  /** Записи вида из library-picks.mjs; уровни силы — строками, текст уровня — по щелчку (#onPeek). */
  #picks(pick) {
    this.peeks = new Map();
    return pick.entries(this.actor, this.o).map(x => {
      const powers = (x.ranks ?? []).map((l, i) => {
        const ref = `pick|${x.id}|${i}`, r = ROMAN[l.level - 1] ?? String(l.level ?? "");
        this.peeks.set(ref, { roman: r, name: l.name, en: l.en, html: l.html ?? "" });
        return { roman: r, name: l.name, en: l.en, ref, mark: l.mark ?? "" };
      });
      return this.#entry({ ...x, ranks: undefined, powers, cat: x.cat ?? x.group ?? "",
        tags: (x.tags ?? []).filter(Boolean), acts: x.acts ?? null, xp: x.xp ?? 0 });
    });
  }

  #disciplines() {
    const a = this.actor;
    const clanD = a?.clanDisciplines ?? [];
    const have = new Set(this.itemsOf("discipline").map(i => i.system.key));
    const xp = a ? a.xpCost("discipline", 0) : 0;
    return Object.values(Codex.disciplines).filter(d => Codex.visible(d)).map(d => {
      const sym = Codex.disciplineSymbol(d.key);
      const inClan = clanD.includes(d.key);
      const paths = (d.paths ?? []).filter(p => Codex.visible(p));
      return this.#entry({
        id: d.key, name: d.name, en: d.en, sym, inClan, has: have.has(d.key), xp, order: inClan ? 0 : 1, src: srcKind(d),
        scope: inClan ? "clan" : "",
        tags: [inClan && { label: t("Sheet.InClan"), red: true }, paths.length && { label: L("PathsN", { n: paths.length }) }].filter(Boolean),
        // вводный текст: раздел без заголовка; если все с заголовками («Общие правила Танатозиса») — только первый: второй
        // заголовок попадал в затемнение обрезки и резался пополам. Заголовок раздела не ставится, если текст сам начинается
        // с подписей («Источник: … Доступна: …» под заголовком «Источник и доступность» — одно и то же дважды)
        text: d.rules?.find(r => !r.title && r.html)?.html
          ?? (d.rules ?? []).filter(r => r.html).slice(0, 1).map(r => `${r.title && !/^\s*<p>\s*<(strong|b)>/i.test(r.html) ? `<h4 class="r-sec">${foundry.utils.escapeHTML(r.title)}</h4>` : ""}${r.html}`).join("") ?? "", long: true,
        powers: (d.powers ?? []).map((p, i) => [p, i]).filter(([p]) => Codex.visible(p))
          .map(([p, i]) => ({ roman: p.anyLevel ? "VI–IX" : ROMAN[p.level - 1] ?? p.level, name: p.name, en: p.en, ref: `${d.key}|${i}`, mark: powerMark(p) })),
        // пути: у Колдовства — числом по редакциям, у прочих — первые шесть и «ещё N» (длинный список на карточке нечитаем)
        pathNames: BY_EDITION.has(d.key)
          ? [...paths.reduce((m, p) => { const e = editionOf(p), c = m.get(e.label) ?? { n: 0, o: e.order }; c.n++; m.set(e.label, c); return m; }, new Map())]
            .sort((x, y) => x[1].o - y[1].o).map(([l, c]) => `${l} — ${c.n}`).join(" · ")
          : paths.length > 6 ? `${paths.slice(0, 6).map(p => p.name).join(" · ")} · ${L("PathsMore", { n: paths.length - 6 })}` : paths.map(p => p.name).join(" · ")
      });
    });
  }

  #paths() {
    const disc = this.o.discipline;
    const d = Codex.discipline(disc);
    const mine = this.itemsOf("thaumPath").filter(p => p.system.discipline === disc).map(p => p.name);
    const dots = this.dotsOf(disc);
    const xp = this.actor ? this.actor.xpCost("path", 0) : 0;
    // id — номер в полном списке пути (по нему берётся запись при добавлении), поэтому фильтруем после нумерации
    const era = new Set(Codex.bloodPathsFor(disc).map(p => p.name));      // Тёмные века и V20 разведены
    return (d?.paths ?? []).map((p, pi) => [p, pi]).filter(([p]) => era.has(p.name)).map(([p, pi]) => this.#entry({
      id: String(pi), name: p.name, en: p.en, has: mine.includes(p.name), xp, sym: Codex.disciplineSymbol(disc), src: srcKind(p),
      ...(BY_EDITION.has(disc) ? (e => ({ group: e.key, groupName: e.label, groupOrder: e.order, cat: e.key }))(editionOf(p)) : {}),
      reasons: dots < 1 ? [L("NeedDiscipline", { name: d.name })] : [],
      tags: [!mine.length && { label: L("Primary"), red: true }, ...sourceTags(p)].filter(Boolean),
      text: p.html ?? "",
      powers: (p.powers ?? []).map((x, i) => ({ roman: ROMAN[x.level - 1] ?? x.level, name: x.name, en: x.en, ref: `${disc}|path|${pi}|${i}`, mark: powerMark(x) }))
    }));
  }

  #rituals() {
    const disc = this.o.discipline;
    // Мистика Бездны: уровень ритуала — не выше Оккультизма (V20 Rites of the Blood, V20 Dark Ages); в V20 DA ещё Оккультизм 3
    const occ = this.actor?.system.abilities?.occult?.value ?? 0, occL = game.i18n.localize("VTM20.Abil.occult");
    const abyssNeed = lv => disc !== "obtenebration" ? [] : [lv > occ && L("NeedLevel", { name: occL, level: lv }),
      VTM20.isDarkAges() && occ < 3 && L("NeedLevel", { name: occL, level: 3 })];
    const mine = new Set(this.itemsOf("ritual").map(r => r.name));
    const dots = this.dotsOf(disc);
    return (Codex.rituals[disc]?.rituals ?? []).map((r, i) => [r, i]).filter(([r]) => Codex.visible(r)).map(([r, i]) => this.#entry({
      id: String(i), name: r.name, en: r.en, level: r.level, levels: String(r.level), order: r.level,
      roman: ROMAN[r.level - 1] ?? r.level, has: mine.has(r.name), text: r.html ?? "", long: true, tags: sourceTags(r), src: srcKind(r),
      ...(BY_EDITION.has(disc) ? (e => ({ group: e.key, groupName: e.label, groupOrder: e.order }))(editionOf(r)) : {}),
      reasons: [r.level > dots && L("NeedLevel", { name: Codex.disciplineLabel(disc), level: r.level }), ...abyssNeed(r.level)].filter(Boolean)
    }));
  }

  /** Комбинированные Дисциплины: нужны все перечисленные Дисциплины нужного уровня; цена в опыте — из книги. */
  #combos() {
    const mine = new Set(this.itemsOf("power").map(p => p.name));
    const groupIdx = [...new Set((Codex.combos ?? []).map(c => c.requires?.[0]?.key ?? ""))]
      .sort((a, b) => Codex.disciplineLabel(a).localeCompare(Codex.disciplineLabel(b), "ru"));
    return (Codex.combos ?? []).map((c, i) => [c, i]).filter(([c]) => Codex.visible(c)).map(([c, i]) => {
      const miss = (c.requires ?? []).filter(r => this.dotsOf(r.key) < r.level)
        .map(r => L("NeedLevel", { name: Codex.disciplineLabel(r.key), level: r.level }));
      // группа — первая из нужных Дисциплин: так легче найти «всё, что строится на Ясновидении»
      const first = c.requires?.[0]?.key ?? "";
      return this.#entry({
        id: String(i), name: c.name, en: c.en, has: mine.has(c.name), text: c.html ?? "", long: true,
        xp: c.xp ?? 0, order: 0, reasons: this.actor ? miss : [], src: srcKind(c),
        group: `combo:${first}`, groupName: Codex.disciplineLabel(first) || "—", groupOrder: groupIdx.indexOf(first),
        tags: [{ label: c.requiresText }, ...sourceTags(c)]
      });
    });
  }

  #traits(kind) {
    const mine = this.itemsOf("merit").concat(this.itemsOf("flaw")).map(i => i.name);
    const cats = Object.keys(VTM20.meritCategories);
    // Клановые и сектантские черты — своими группами после общих категорий; свой клан и своя секта — первыми
    const myClan = Codex.traitClan(this.actor?.system?.clan ?? "");
    const mySect = Codex.sectKey(this.actor?.system?.details?.sect ?? "");
    const clanOrder = [...new Set(Codex.merits.filter(m => m.clan).map(m => m.clan))];
    const sectOrder = ["camarilla", "sabbat", "anarchs"];
    const place = m => {
      if (m.ghoul) return { group: "ghoul", cat: "ghoul", groupName: L("Filter.GhoulTraits"), groupOrder: -1 };
      if (m.clan) return { group: `clan:${m.clan}`, cat: "clan", groupName: `${L("Filter.Clan")}: ${Codex.clanName(m.clan)}`,
        // свой клан — сразу наверху (во «Всех» иначе теряется за сотнями общих черт), чужие — в конце
        groupOrder: m.clan === myClan ? -0.5 : 201 + clanOrder.indexOf(m.clan) };
      if (m.sect) return { group: `sect:${m.sect}`, cat: "sect", groupName: `${L("Filter.SectTraits")}: ${t(`Sect.${m.sect}`)}`,
        groupOrder: 100 + (m.sect === mySect ? 0 : 1 + sectOrder.indexOf(m.sect)) };
      return { group: m.category, cat: m.category, groupOrder: cats.indexOf(m.category),
        groupName: game.i18n.localize(VTM20.meritCategories[m.category]?.label ?? m.category) };
    };
    // кому видна черта — VTM20.traitFor (то же правило, что в мастере создания)
    const who = { type: this.actor?.type, dhampir: !!this.actor?.isDhampir, lost: isLost(this.actor), nephandi: isNephandus(this.actor) };
    // повторы одной черты из разных редакций прячет Codex.visible (module/data/editions.mjs)
    return Codex.merits.filter(m => m.kind === kind && Codex.visible(m) && VTM20.traitFor(m, who)).map(m => {
      const costs = costsOf(m);
      const blocker = blockerFor(m.name, mine);
      const clanKey = this.actor?.type === "vampire" ? this.actor.system.clan : "";
      const banned = !!clanKey && (m.notClan ?? []).includes(clanKey);
      return this.#entry({
        id: String(Codex.merits.indexOf(m)), name: m.name, en: m.en, has: mine.includes(m.name), text: m.html ?? "", long: true,
        flaw: kind === "flaw", cost: m.cost, order: costs[0], src: srcKind(m),
        ...place(m),
        levels: costs.join(","),
        tags: sourceTags(m),
        variants: costs.map(c => ({ value: c, label: String(c) })),
        reasons: [...(blocker ? [L("Blocked", { name: blocker })] : []), ...(banned ? [L("ClanBanned", { clan: Codex.clanName(clanKey) })] : [])]
      });
    });
  }

  #backgrounds() {
    const mine = new Set(this.itemsOf("background").map(i => i.name));
    // id — номер в полном списке; Факты биографии Тёмных веков — только с настройкой «Контент из Dark Ages»
    // гулям и смертным — без фактов только для Сородичей (Поколение, Стадо, Статус…)
    const type = this.actor?.type ?? "vampire", lost = isLost(this.actor);   // Свидетелю — без Судьбы и Покровителей
    return Codex.backgrounds.map((b, i) => [b, i]).filter(([b]) => Codex.visible(b) && VTM20.backgroundAllowed(b, type) && !(lost && b.noBystander) && (!b.dhampir || !!this.actor?.isDhampir) && !(b.ghoul && this.actor?.isDhampir) && !(b.technocracy && type === "mage" && !isTechnocrat(this.actor))).map(([b, i]) => this.#entry({
      id: String(i), name: b.name, en: b.en, has: mine.has(b.name), text: b.html ?? "", long: true, src: srcKind(b),
      tags: [b.sabbat && { label: t("Sect.sabbat"), red: true }, b.sect && { label: t(`Sect.${b.sect}`), red: true }, b.source && b.source !== "V20" && { label: b.source }].filter(Boolean),
      variants: [1, 2, 3, 4, 5].map(v => ({ value: v, label: "●".repeat(v) }))
    }));
  }

  /** Инфернальные Вложения (data/investments.json): V20 — 3 опыта, не больше постоянной Воли; старые — даром, цену назначает рассказчик. */
  #investments() {
    const mine = new Set(this.itemsOf("investment").map(i => i.name));
    const lim = this.actor ? investmentLimit(this.actor) : { v20: 0, max: 99 };
    return (Codex.investments ?? []).map((x, i) => this.#entry({
      id: String(i), name: x.name, en: x.en, has: mine.has(x.name), text: x.html ?? "", long: true,
      group: x.tier, groupName: L(`InvTier.${x.tier}`), groupOrder: x.tier === "v20" ? 0 : 1,
      level: x.rating, levels: String(x.rating), order: x.rating, roman: x.rating ? String(x.rating) : "",
      xp: x.tier === "v20" ? x.xp : 0, src: x.tier === "v20" ? "core" : "ext",
      tags: [{ label: x.source }],
      reasons: x.tier === "v20" && lim.v20 >= lim.max ? [L("InvLimit", { n: lim.max })] : []
    }));
  }

  /**
   * Дары Гару (data/werewolf.json): группами — породы, аугурии, племена (свои — первыми); Дар выше Ранга — с причиной.
   * Чужие списки взять можно (учит дух по сюжету, W20, гл. 4) — они ниже и с пометкой.
   */
  #gifts() {
    const a = this.actor, w = a?.type === "werewolf" ? a.system.werewolf : null, mine = new Set(w?.gifts ?? []), D = werewolfData();
    const names = { breed: D.breeds, auspice: D.auspices, tribe: D.tribes };
    const kindOrder = ["breed", "auspice", "tribe", "outsider", "fera"];
    const idx = new Map(), seen = gr => { const k = `${gr.kind}:${gr.key}`; if (!idx.has(k)) idx.set(k, idx.size); return idx.get(k); };
    D.gifts.forEach(g => g.groups.forEach(seen));
    const head = { breed: "Breed", auspice: "Auspice", tribe: "Tribe", outsider: "Outsiders", fera: "Fera" };
    const own = g => ownGift(w, g);
    return D.gifts.map((g, i) => {
      const mineFera = x => x.kind === "fera" && x.key === w?.fera && (!x.sub || w.feraSub?.[x.sub.split(":")[0]] === x.sub.split(":")[1]);
      // w.fera у Гару — пустая строка: «w?.fera && …» дал бы "" (не null) и съел бы запасные варианты ниже
      const gr = (w?.fera ? (g.groups.find(mineFera) ?? g.groups.find(x => x.kind === "fera" && x.key === w.fera)) : null)
        ?? (w && !w.fera && g.groups.find(x => x.kind !== "fera" && [w.breed, w.auspice, w.tribe].includes(x.key))) ?? g.groups[0];
      const label = gr.label ?? (names[gr.kind] ?? []).find(x => x.key === gr.key)?.name ?? game.i18n.localize(`VTM20.Werewolf.Outsider.${gr.key}`);
      const pool = g.roll ? [g.roll.trait1, g.roll.trait2].map(t => a?.traitLabel?.(t) ?? t.split(".").pop()).join(" + ") : "";
      return this.#entry({
        id: String(i), name: g.name, en: g.en, has: mine.has(g.key), long: true,
        text: pool ? `<p><em>${pool}</em></p>${g.text}` : g.text,
        group: `${gr.kind}:${gr.key}`, groupName: `${game.i18n.localize(`VTM20.Werewolf.${head[gr.kind] ?? "Outsiders"}`)}: ${label}`,
        groupOrder: (own(g) ? 0 : 1000) + kindOrder.indexOf(gr.kind) * 100 + seen(gr) % 100,
        level: g.level, levels: String(g.level), order: g.level, roman: ROMAN[g.level - 1],
        tags: [...(own(g) || !w ? [] : [{ label: game.i18n.localize("VTM20.Werewolf.OtherList") }]), ...(g.source && g.source !== "W20" ? [{ label: g.source }] : [])],
        xp: w ? a.xpCost("gift", 0, { level: g.level, own: own(g) }) : 0,
        reasons: w && !mine.has(g.key) && g.level > Math.max(1, w.rank) ? [game.i18n.format("VTM20.Werewolf.NeedRank", { n: g.level })] : []
      });
    });
  }

  /** Ритуалы Гару: группами по видам; уровень выше «Ритуалов» — с причиной. */
  #rites() {
    const a = this.actor, w = a?.type === "werewolf" ? a.system.werewolf : null, mine = new Set(w?.rites ?? []), D = werewolfData();
    const kinds = [...new Set(D.rites.map(r => r.kind))];
    const skill = a?.system.abilities?.rituals?.value ?? 0;
    return D.rites.map((r, i) => this.#entry({
      id: String(i), name: r.name, en: r.en, has: mine.has(r.key), text: r.text, long: true,
      group: r.kind, groupName: r.kindName, groupOrder: kinds.indexOf(r.kind),
      tags: r.source && !r.source.startsWith("Werewolf") && r.source !== "W20" ? [{ label: r.source }] : [],
      level: r.level, levels: String(r.level), order: r.level, roman: r.level ? ROMAN[r.level - 1] : "—",
      reasons: w && !mine.has(r.key) && r.level > Math.max(1, skill) ? [game.i18n.format("VTM20.Werewolf.NeedRituals", { n: r.level })] : []
    }));
  }

  /** Грани охотника (data/hunter.json): по путям кредо; свой путь — первым; причины, если взять нельзя. */
  #edges() {
    const a = this.actor, mine = new Set(a?.system.hunter?.edges ?? []), creed = a?.system.hunter?.creed;
    const H = hunterData(), order = H.creeds.map(c => c.key);
    return H.edges.map((e, i) => {
      const c = H.creeds.find(x => x.key === e.path);
      const cost = (e.conviction ? ` · ${game.i18n.format("VTM20.Hunter.CostShort", { n: e.conviction })}` : "")
        + (a?.type === "hunter" && hunterGrowth() === "xp" ? ` · ${game.i18n.format("VTM20.Hunter.XpShort", { n: edgeXp(a, e) })}` : "");
      return this.#entry({
        id: String(i), name: e.name, has: mine.has(e.key), text: `<p><em>${a ? poolLabel(a, e) : ""}${cost}</em></p><p>${e.text}</p>`,
        group: e.path, groupName: `${c?.name ?? e.path} · ${H.virtues[e.virtue]}`, groupOrder: e.path === creed ? -1 : order.indexOf(e.path),
        level: e.level, levels: String(e.level), order: e.level, roman: ROMAN[e.level - 1],
        tags: [{ label: H.virtues[e.virtue] }, ...(e.book ? [{ label: e.book }] : [])], reasons: a?.type === "hunter" && !mine.has(e.key) ? edgeReasons(a, e.key) : []
      });
    });
  }

  /** Готовые договоры (data/pact-templates.json): образцы справочника и домашние заготовки; «Взять» — диалог договора. */
  #pacts() {
    const mine = new Set((this.actor?.system.pacts ?? []).map(p => p.terms));
    const W = game.i18n.localize("VTM20.Infernal.Who");
    return (Codex["pact-templates"] ?? []).map((x, i) => this.#entry({
      id: String(i), name: x.name, en: x.sub, has: mine.has(x.terms), text: x.html ?? "",
      group: x.origin, groupName: L(`PactOrigin.${x.origin}`), groupOrder: x.origin === "doc" ? 0 : 1,
      tags: [{ label: game.i18n.localize(`VTM20.Infernal.Forms.${x.form}`) }, { label: `${W}: ${L(`PactWho.${x.who}`)}` },
        ...(x.thrall ? [{ label: game.i18n.localize("VTM20.Infernal.ThrallShort"), red: true }] : [])]
    }));
  }

  #derangements() {
    const mine = new Set(this.itemsOf("derangement").map(i => i.name));
    // id — номер в полном списке; расстройства Тёмных веков — только с настройкой «Контент из Dark Ages»
    return (Codex.derangements ?? []).map((d, i) => [d, i]).filter(([d]) => Codex.visible(d)).map(([d, i]) => this.#entry({
      id: String(i), name: d.name, en: d.en, has: mine.has(d.name), text: d.html ?? "", long: true, tags: sourceTags(d), src: srcKind(d)
    }));
  }

  /* ── Рендер и фильтры ────────────────────────────────────────────────── */

  _onRender(context, options) {
    super._onRender(context, options);
    const input = this.element.querySelector("[data-search]");
    input?.addEventListener("input", () => { this.search = norm(input.value.trim()); this.#applyFilter(); });
    for (const id of this._folded) this.element.querySelector(`[data-entry="${CSS.escape(id)}"]`)?.classList.add("is-unfold");
    for (const id of this._opened) this.element.querySelector(`[data-entry="${CSS.escape(id)}"]`)?.classList.add("is-open");
    this.#syncUnfoldChip();
    this.#applyFilter();
  }

  #applyFilter() {
    const f = this.filters;
    let shown = 0;
    for (const card of this.element.querySelectorAll("[data-entry]")) {
      const d = card.dataset;
      const ok = (!this.search || d.search.includes(this.search))
        && (!f.level || d.levels.split(",").map(Number).includes(f.level))
        && (!f.cat || d.cat === f.cat)
        && (!f.scope || d.scope === f.scope)
        && (!f.src || d.src === f.src)
        && (!f.avail || d.can === "1");
      card.hidden = !ok;
      if (ok) shown++;
    }
    for (const head of this.element.querySelectorAll("[data-group-head]")) {
      head.hidden = !this.element.querySelector(`[data-entry][data-group="${CSS.escape(head.dataset.groupHead ?? "")}"]:not([hidden])`);
    }
    // Черта между доступным и недоступным — если видны обе части
    const cards = [...this.element.querySelectorAll("[data-entry]:not([hidden]):not([data-group])")];
    cards.forEach((c, i) => c.classList.toggle("is-first-locked", c.dataset.can !== "1" && i > 0 && cards[i - 1].dataset.can === "1"));
    const empty = this.element.querySelector("[data-empty]");
    if (empty) empty.hidden = shown > 0;
    const count = this.element.querySelector("[data-count]");
    if (count) count.textContent = String(shown);
    this.#syncUnfoldChip();
  }

  static #onSetFilter(event, target) {
    const { key } = target.dataset;
    const raw = target.dataset.value;
    if (key === "avail") this.filters.avail = !this.filters.avail;
    else this.filters[key] = key === "level" ? Number(raw) : raw;
    for (const b of this.element.querySelectorAll(`[data-action=setFilter][data-key="${key}"]`)) {
      const v = key === "level" ? Number(b.dataset.value) : b.dataset.value;
      b.classList.toggle("is-active", key === "avail" ? this.filters.avail : v === this.filters[key]);
    }
    this.#applyFilter();
  }

  /** «Кратко»: только названия (длинные списки — ритуалы, достоинства); запоминается в браузере. */
  static #onToggleCompact(event, target) {
    this.compact = !this.compact;
    try { localStorage.setItem("vtm20.library.compact", this.compact ? "1" : "0"); } catch {}
    this.element.querySelector(".r-lib")?.classList.toggle("is-compact", this.compact);
    target.classList.toggle("is-active", this.compact);
    this.#syncUnfoldChip();
  }

  /** Текст силы — под списком сил карточки, по запросу (полный справочник в DOM не кладём). */
  static #onPeek(event, target) {
    const card = target.closest("[data-entry]");
    const box = card.querySelector("[data-peek]");
    const ref = target.dataset.ref;
    const was = target.classList.contains("is-active");
    for (const a of card.querySelectorAll("[data-action=peek]")) a.classList.remove("is-active");
    if (was) { box.hidden = true; return; }
    if (ref.startsWith("pick|")) {
      const p = this.peeks?.get(ref);
      if (!p) return;
      target.classList.add("is-active");
      box.innerHTML = `<h4>${p.roman} · ${p.name ?? ""}${p.en ? ` <em>${p.en}</em>` : ""}</h4>${p.html}`;
      box.hidden = false;
      return;
    }
    const [k, a, b, c] = ref.split("|");
    const d = Codex.discipline(k);
    const p = a === "path" ? d?.paths[Number(b)]?.powers[Number(c)] : d?.powers[Number(a)];
    if (!p) return;
    target.classList.add("is-active");
    box.innerHTML = `<h4>${ROMAN[p.level - 1] ?? p.level} · ${p.name}${p.en ? ` <em>${p.en}</em>` : ""}</h4>${statusLine(p)}${p.html ?? ""}`;
    box.hidden = false;
  }

  /**
   * Карточка целиком — по щелчку. «Кратко»: свёрнутая (только название) раскрывается с текстом, силами и путями;
   * в обычном виде длинная карточка (текст под маской) раскрывается во всю длину. Свёрнутую раскрывает щелчок в любом
   * месте карточки, раскрытую сворачивает только щелчок по заголовку — чтобы она не схлопывалась, пока текст читают или
   * выделяют. Кнопки и ссылки внутри работают как обычно. Раскрытые переживают перерисовку (_folded, _opened).
   */
  _folded = new Set();
  _opened = new Set();
  static #onFold(event, target) {
    const card = target.closest("[data-entry]"), id = card?.dataset.entry;
    if (!id || event.target.closest("a, button, input, select, textarea, summary, label")) return;
    if (window.getSelection?.()?.toString()) return;                 // выделяют текст — не трогаем
    const onTitle = !!event.target.closest(".r-lib-title");
    if (this.compact) {
      const open = this._folded.has(id);
      if (open && !onTitle) return;
      if (open) this._folded.delete(id); else this._folded.add(id);
      smoothSet(card, !open, on => card.classList.toggle("is-unfold", on));
    } else {
      if (!card.classList.contains("is-long")) return;
      const open = card.classList.contains("is-open");
      if (open && !onTitle) return;
      if (open) this._opened.delete(id); else this._opened.add(id);
      smoothSet(card, !open, on => card.classList.toggle("is-open", on));
    }
    this.#syncUnfoldChip();
  }

  /** «Развернуть все» / «Свернуть все»: все видимые (прошедшие фильтр) карточки разом. */
  static #onUnfoldAll() {
    const cards = [...this.element.querySelectorAll(".r-lib-card[data-entry]")].filter(c => !c.hidden && c.offsetParent !== null);
    const set = this.compact ? this._folded : this._opened, cls = this.compact ? "is-unfold" : "is-open";
    const pool = this.compact ? cards : cards.filter(c => c.classList.contains("is-long"));
    const open = !pool.some(c => c.classList.contains(cls));
    for (const c of pool) { c.classList.toggle(cls, open); if (open) set.add(c.dataset.entry); else set.delete(c.dataset.entry); }
    this.#syncUnfoldChip();
  }

  /** Подпись кнопки: есть раскрытые — «Свернуть все», иначе «Развернуть все»; в обычном виде без длинных карточек — скрыта. */
  #syncUnfoldChip() {
    const chip = this.element?.querySelector(".r-lib-unfold");
    if (!chip) return;
    const cls = this.compact ? "is-unfold" : "is-open";
    const pool = [...this.element.querySelectorAll(this.compact ? ".r-lib-card" : ".r-lib-card.is-long")].filter(c => !c.hidden);
    chip.hidden = !pool.length;
    const any = pool.some(c => c.classList.contains(cls));
    chip.classList.toggle("is-active", any);
    chip.querySelector("span").textContent = game.i18n.localize(`VTM20.Library.${any ? "FoldAll" : "UnfoldAll"}`);
    chip.querySelector("i").className = `fa-solid ${any ? "fa-down-left-and-up-right-to-center" : "fa-up-right-and-down-left-from-center"}`;
  }

  /* ── Взять и купить ──────────────────────────────────────────────────── */

  /** Данные предмета по карточке; value — точки факта биографии или цена черты. */
  #itemFor(target) {
    const card = target.closest("[data-entry]");
    const id = card.dataset.entry;
    const value = Number(target.dataset.value) || undefined;
    const disc = this.o.discipline;
    switch (this.o.kind) {
      case "discipline": return LibraryItems.discipline(id, 1);
      case "path": {
        const p = Codex.discipline(disc)?.paths[Number(id)];
        const first = !this.itemsOf("thaumPath").some(x => x.system.discipline === disc);
        return p ? LibraryItems.path(disc, p.name, first) : null;
      }
      case "ritual": { const r = Codex.rituals[disc]?.rituals[Number(id)]; return r ? LibraryItems.ritual(disc, r) : null; }
      case "combo": { const c = Codex.combos?.[Number(id)]; return c ? LibraryItems.combo(c) : null; }
      case "merit": case "flaw": { const m = Codex.merits[Number(id)]; return m ? LibraryItems.trait(m, value) : null; }
      case "background": { const b = Codex.backgrounds[Number(id)]; return b ? LibraryItems.background(b, value ?? 1) : null; }
      case "derangement": { const d = Codex.derangements[Number(id)]; return d ? LibraryItems.derangement(d) : null; }
      case "investment": { const x = Codex.investments?.[Number(id)]; return x ? LibraryItems.investment(x) : null; }
    }
    return null;
  }

  static async #onTake(event, target) {
    const pick = PICKS[this.o.kind];
    if (pick) {
      const card = target.closest("[data-entry]"), id = card?.dataset.entry;
      if (!id || (!this.actor && !pick.free)) return;
      await pick.take(this.actor, id, { value: Number(target.dataset.value) || undefined }, this.o);
      if (pick.closeOnTake) return this.close();
      if (pick.quiet) return this.render();
      ui.notifications.info(L("Added", { name: card.querySelector(".r-lib-name b")?.textContent ?? id }));
      return this.render();
    }
    if (this.o.kind === "gift" || this.o.kind === "rite") {
      const D = werewolfData(), x = (this.o.kind === "gift" ? D.gifts : D.rites)[Number(target.closest("[data-entry]")?.dataset.entry)];
      if (!x || this.actor?.type !== "werewolf") return;
      await (this.o.kind === "gift" ? addGift : addRite)(this.actor, x.key);
      ui.notifications.info(L("Added", { name: x.name }));
      return this.render();
    }
    if (this.o.kind === "edge") {
      const e = hunterData().edges[Number(target.closest("[data-entry]")?.dataset.entry)];
      if (!e || this.actor?.type !== "hunter") return;
      if (await takeEdge(this.actor, e.key)) ui.notifications.info(L("Added", { name: e.name }));
      return this.render();
    }
    if (this.o.kind === "pact") {
      const x = Codex["pact-templates"]?.[Number(target.closest("[data-entry]")?.dataset.entry)];
      if (x && this.actor) await pactDialog(this.actor, null, x);
      return this.render();
    }
    const data = this.#itemFor(target);
    if (!data || !this.actor) return;
    await this.actor.createEmbeddedDocuments("Item", [data]);
    ui.notifications.info(L("Added", { name: data.name }));
    return this.#after(data);
  }

  /** Новая Дисциплина или путь за опыт (V20, гл. 01, таблица опыта). */
  static async #onBuy(event, target) {
    if (this.o.kind === "gift") return this.#buyGift(target);
    if (PICKS[this.o.kind]) return this.#buyPick(target);
    const data = this.#itemFor(target);
    const actor = this.actor;
    if (!data || !actor) return;
    const cost = Number(target.dataset.xp ?? 0);
    const xp = actor.system.experience;
    if (xp.available < cost) return ui.notifications.warn(t("Notify.NoXp", { cost, have: xp.available }));
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Xp.BuyTitle") }, content: `<p>${L("BuyConfirm", { name: data.name, cost })}</p>`
    });
    if (!ok) return;
    const log = foundry.utils.deepClone(actor._source.system.experience.log);
    log.unshift({ amount: -cost, reason: L("Learned", { name: data.name }), date: new Date().toLocaleDateString("ru-RU") });
    await actor.update({ "system.experience.spent": actor._source.system.experience.spent + cost, "system.experience.log": log });
    await actor.createEmbeddedDocuments("Item", [data]);
    ui.notifications.info(L("Added", { name: data.name }));
    return this.#after(data);
  }

  /** Дар Гару за опыт: списать опыт с записью в журнал и добавить Дар. */
  async #buyGift(target) {
    const g = werewolfData().gifts[Number(target.closest("[data-entry]")?.dataset.entry)], actor = this.actor;
    if (!g || actor?.type !== "werewolf") return;
    const cost = Number(target.dataset.xp ?? 0), xp = actor.system.experience;
    if (xp.available < cost) return ui.notifications.warn(t("Notify.NoXp", { cost, have: xp.available }));
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Xp.BuyTitle") }, content: `<p>${L("BuyConfirm", { name: g.name, cost })}</p>`
    });
    if (!ok) return;
    const log = foundry.utils.deepClone(actor._source.system.experience.log);
    log.unshift({ amount: -cost, reason: L("Learned", { name: g.name }), date: new Date().toLocaleDateString("ru-RU") });
    await actor.update({ "system.experience.spent": actor._source.system.experience.spent + cost, "system.experience.log": log });
    await addGift(actor, g.key);
    ui.notifications.info(L("Added", { name: g.name }));
    return this.render();
  }

  /**
   * Запись вида из library-picks.mjs за опыт: buy === true — списать опыт карточки с записью в журнал и взять;
   * buy — функция — она сама списывает опыт (Дары Родни, силы Ками).
   */
  async #buyPick(target) {
    const pick = PICKS[this.o.kind], actor = this.actor, card = target.closest("[data-entry]"), id = card?.dataset.entry;
    if (!pick?.buy || !actor || !id) return;
    const name = card.querySelector(".r-lib-name b")?.textContent ?? id;
    const cost = Number(target.dataset.xp ?? 0), xp = actor.system.experience;
    if (xp.available < cost) return ui.notifications.warn(t("Notify.NoXp", { cost, have: xp.available }));
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: t("Xp.BuyTitle") }, content: `<p>${L("BuyConfirm", { name: foundry.utils.escapeHTML(name), cost })}</p>`
    });
    if (!ok) return;
    if (typeof pick.buy === "function") await pick.buy(actor, id);
    else {
      const log = foundry.utils.deepClone(actor._source.system.experience.log);
      log.unshift({ amount: -cost, reason: L("Learned", { name }), date: new Date().toLocaleDateString("ru-RU") });
      await actor.update({ "system.experience.spent": actor._source.system.experience.spent + cost, "system.experience.log": log });
      await pick.take(actor, id);
    }
    ui.notifications.info(L("Added", { name }));
    return this.render();
  }

  /** Своя кнопка карточки вида (например, «Создать обрядом» у фетиша). */
  static async #onPickAct(event, target) {
    const fn = PICKS[this.o.kind]?.act?.[target.dataset.op], id = target.closest("[data-entry]")?.dataset.entry;
    if (!fn || !id || !this.actor) return;
    await fn(this.actor, id);
    return this.render();
  }

  /** Новая Тауматургия или Некромантия — сразу выбрать первичный путь; Вложение — скрепить сделку злодеянием. */
  async #after(data) {
    if (data.type === "investment") {
      const item = this.actor?.items.find(i => i.type === "investment" && i.name === data.name);
      if (item) return sealInvestment(this.actor, item);
    }
    const key = data.type === "discipline" ? data.system.key : null;
    if (key && VTM20.pathDisciplines.includes(key) && Codex.discipline(key)?.paths?.length) {
      await this.close();
      return openLibrary({ actor: this.actor, kind: "path", discipline: key });
    }
    this.render();
  }
}

/** Открыть библиотеку (одно окно на персонажа и вид записей). */
export function openLibrary(o) {
  if (!KINDS.includes(o.kind) && !PICKS[o.kind]) return null;
  const app = new VtMLibrary(o);
  const existing = foundry.applications.instances.get(app.id);
  if (existing) { existing.o = app.o; existing.render({ force: true }); return existing; }
  app.render({ force: true });
  return app;
}
