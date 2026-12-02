// module/apps/creator/calc.mjs
// Мастер создания: расчёты — числа создания, значения черт, остатки очков, цены опыта, проверки шагов.
// Примесь к VtMCreator (module/apps/creator.mjs): методы и геттеры работают с this мастера.

import { VTM20 } from "../../config.mjs";
import { Codex } from "../../data/codex.mjs";
import { matchBgName } from "../../data/i18n-data.mjs";
import { checkTraits } from "../../data/trait-rules.mjs";
import { RULES, DEMON_FAITH, SECT_RULES, CAMARILLA_BANNED, HUNTER_SLOTS, LOST_SLOTS, EXTRA_DISC_MERIT, preview } from "./rules.mjs";
import { M as mageData } from "../mage.mjs";
import { REVENANT_FAMILIES } from "../../data/revenants.mjs";
import { H as hunterData } from "../hunter.mjs";
import { plainBody } from "../../data/text.mjs";

const t = (k, d) => d ? game.i18n.format(`VTM20.${k}`, d) : game.i18n.localize(`VTM20.${k}`);
const loc = k => game.i18n.localize(k);

/** Суть силы одной фразой — для карточек выбора (полный текст — во всплывающей подсказке). */
const plainShort = html => { const s = plainBody(html);
  const m = /^(.{20,140}?[.!?])(\s|$)/.exec(s); return m ? m[1] : s.length > 140 ? `${s.slice(0, 137)}…` : s; };

/** Новый путь магии крови за опыт: 7, затем каждая точка — текущее × 4 (V20, гл. 1, «Опыт»; V20 Dark Ages — так же). */
export const pathXp = n => { let c = n > 0 ? 7 : 0; for (let k = 1; k < n; k++) c += k * 4; return c; };

export class CalcCreator {
  /* ── Расчёты ───────────────────────────────────────────────────────── */

  /** Числа создания: по типу персонажа, у вампира — с поправкой секты (SECT_RULES). */
  get rules() {
    if (this.isWraith) return this.wraithRules;          // призрак и его пути: Спектр, Восставший, проектор (creator/wraith.mjs)
    if (this.isEarthbound) return RULES.earthbound;
    // ликиец (C20 Players Guide, гл. 7): Искусств и Царств нет, Воля за свободные — 2
    if (this.isLykeian) return { ...this.baseRules, disc: 0, cost: { ...this.baseRules.cost, will: 2 } };
    // Хсиен, инанимае и Тёмные века (creator/changeling.mjs, VARIANT_RULES): свой слот Дисциплин и свои цены
    if (this.clVariantRules) { const v = this.clVariantRules; return { ...this.baseRules, disc: v.disc, cost: { ...this.baseRules.cost, ...v.cost } }; }
    if (this.isThrall) return RULES.thrall;
    // колдун (M20 Sorcerer, гл. 3): 5 точек нумин, Путь за свободные пункты — 7
    if (this.isSorcerer) return { ...this.baseRules, disc: 5, cost: { ...this.baseRules.cost, disc: 7 } };
    // Инквизитор (Dark Ages: Inquisitor, гл. 4): 6/4/3, 11/7/4, Фоны 5, базовые Добродетели 7, 21 свободный
    if (this.isInquisitor) return RULES.inquisitor;
    // Свидетель: 7 точек Добродетелей (1–5), свободными — по 2; Убеждённость 10 не покупается
    if (this.isLost) return { ...this.baseRules, virt: 7, cost: { ...this.baseRules.cost, virt: 2, morality: 0 } };
    // опытный охотник (Players Guide, гл. 2): рассказчик даёт 3–6 очков Добродетелей сверх трёх
    if (this.isHunter) return { ...this.baseRules, virt: this.baseRules.virt + (this.st?.hunterExtra ?? 0) };
    // ревенант (V20, гл. 7): Добродетелей 5 вместо 7
    if (this.isRevenant) return { ...this.baseRules, virt: 5 };
    // дампир (Accursed Heirs, гл. 4): как гуль, но 18 свободных пунктов и Кровное право 1 (дальше — 5 за точку)
    if (this.isDhampir) {
      const strong = !!this.st?.dhStrong, abil = strong ? [12, 8, 4] : [...this.baseRules.abil];
      if (this.st?.dhNoRights) abil[2] += 1;
      return { ...this.baseRules, free: 18, attr: strong ? [7, 4, 3] : this.baseRules.attr, abil,
        disc: this.baseRules.disc + (this.st?.dhSwap ? 1 : 0) + (strong ? 1 : 0) };
    }
    if (this.type === "vampire" && VTM20.isDarkAges()) return { ...this.baseRules, disc: VTM20.darkAgesCreation().disciplines };   // V20 Dark Ages, гл. 1
    return this.type === "vampire" ? { ...this.baseRules, ...(SECT_RULES[this.st?.sectKey] ?? {}) } : this.baseRules;
  }
  /** Особый смертный для шаблона: варианты, поля и силы. */
  markView() {
    const W = Codex.werewolf ?? {}, st = this.st, lbl = x => VTM20.label(x);
    const fb = (W.fomori?.breeds ?? []).find(b => b.key === st.fomorBreed);
    const own = new Set((fb?.powers ?? []).filter(k => !k.startsWith("~")));
    return {
      mark: st.mark,
      // плитки: «обычный человек» и пять особых — значок, название, суть одной строкой
      tiles: [["", "fa-user"], ["sorcerer", "fa-book-skull"], ["consor", "fa-user-group"], ["kinfolk", "fa-paw"], ["kami", "fa-leaf"], ["fomor", "fa-biohazard"]]
        .map(([k, icon]) => ({ key: k, icon, label: t(`Creator.Mark.${k || "plain"}`), short: t(`Creator.Mark.${k || "plain"}Short`), active: (st.mark || "") === k })),
      affiliations: st.mark === "sorcerer" ? this.sorcAffiliations() : [],
      hint: st.mark ? t(`Creator.Mark.${st.mark}Hint`) : t("Creator.Mark.none"),
      tribes: (W.tribes ?? []).map(x => ({ key: x.key, label: lbl(x), selected: x.key === st.markTribe })),
      kamiKinds: ["human", "animal", "plant"].map(k => ({ key: k, label: loc(`VTM20.Werewolf.Kami.form.${k}`), selected: k === st.kamiKind })),
      kamiPowers: (W.kami?.powers ?? []).filter(x => x.kind === "kami" || (st.kamiKind === "plant" && x.kind === "immobile"))
        .map(x => ({ key: x.key, label: lbl(x), text: preview(x.text, 700), short: plainShort(x.text), on: st.kamiPowers.includes(x.key),
          full: !st.kamiPowers.includes(x.key) && st.kamiPowers.length >= 3 })),
      kamiPicked: st.kamiPowers.length, kamiCap: 3,
      fomorBreeds: (W.fomori?.breeds ?? []).map(b => ({ key: b.key, label: lbl(b), selected: b.key === st.fomorBreed })),
      fomorText: fb ? String(fb.text ?? "").replace(/<[^>]+>/g, "").slice(0, 400) : "",
      fomorPowers: (W.fomori?.powers ?? []).map(x => ({ key: x.key, label: lbl(x), text: preview(x.text, 700), short: plainShort(x.text),
        own: own.has(x.key), on: own.has(x.key) || st.fomorPowers.includes(x.key), full: !own.has(x.key) && !st.fomorPowers.includes(x.key) && st.fomorPowers.length >= 2 }))
        .sort((a, b) => (b.own - a.own) || (b.on - a.on)),
      fomorPicked: st.fomorPowers.length, fomorCap: 2
    };
  }

  /** Падший создаётся Привязанным к Земле (переключатель на шаге Дома; в Тёмных веках — всегда). */
  get isEarthbound() { return this.type === "demon" && (!!this.st?.earthbound || VTM20.isDarkAges()); }
  /** Смертный создаётся слугой падшего (переключатель на шаге концепции). */
  get isThrall() { return this.type === "mortal" && !!this.st?.thrall; }
  /** Инквизитор (Dark Ages: Inquisitor — тип hunter в эпохе darkAges). */
  get isInquisitor() { return this.type === "hunter" && VTM20.isDarkAges(); }
  /** Охотник (Hunter: The Reckoning). */
  get isHunter() { return this.type === "hunter" && !this.isInquisitor; }
  /** Дампир (Accursed Heirs: Dhampirs) — гуль с типом «dhampir» (выбирается в шапке листа). */
  get isDhampir() { return this.type === "ghoul" && (this.st?.ghoulType ?? this.actor.system.ghoulType) === "dhampir"; }
  /** Ревенант (V20, гл. 7): семейные Дисциплины — «клановые», Добродетелей 5. */
  get isRevenant() { return this.type === "ghoul" && this.st?.ghoulType === "revenant"; }
  get revenantFamily() { return this.isRevenant ? REVENANT_FAMILIES[this.st.family] ?? null : null; }
  /** Дисциплины клана домитора (вассал), null — клан не выбран. */
  get domitorClanDiscs() { const c = this.st?.domitorClan ? Codex.clan(this.st.domitorClan) : null; return c?.disciplines?.length ? c.disciplines : null; }
  /** «Клановые» Дисциплины гуля для цены опыта (× 15): дампир — клана Предка, ревенант — семейные, вассал — клана домитора, иначе — физические. */
  get ghoulClanDiscs() {
    if (this.isDhampir) return this.dhampirClanDiscs;
    if (this.revenantFamily) return ["potence", ...this.revenantFamily.disciplines];
    if (this.st?.ghoulType === "vassal" && this.domitorClanDiscs) return ["potence", ...this.domitorClanDiscs];
    return ["potence", "fortitude", "celerity"];
  }
  /** Предел уровня Дисциплины гуля: по поколению донора (V20, гл. 7); дампир — 1 (Accursed Heirs: пока не гуль и без Истечения 4+). */
  get ghoulDiscCap() {
    if (this.isDhampir) return 1;
    const g = Number(this.st?.domitorGeneration) || 13;
    return g >= 8 ? 1 : g === 7 ? 2 : g === 6 ? 3 : g === 5 ? 4 : 5;
  }
  get isMage() { return this.type === "mage"; }
  // маг, Гару и Фера, охотник и дампир — примеси из creator/*.mjs (см. конец файла)

  get isWerewolf() { return this.type === "werewolf"; }

  /** Дисциплина закрыта сектой: Камарилья не учит внеклановым Дисциплинам независимых и Шабаша. */
  bannedDisc(k) { return this.type === "vampire" && !VTM20.isDarkAges() && this.st.sectKey === "camarilla" && CAMARILLA_BANNED.includes(k) && !this.inClan(k); }
  /** Подсказка о правилах выбранной секты (шаги концепции, Дисциплин, преимуществ и свободных пунктов). */
  get sectRule() {
    const k = this.type === "vampire" && !VTM20.isDarkAges() ? this.st.sectKey : "";   // в Тёмных веках сект нет
    if (k === "camarilla") return t("Creator.SectRule.camarilla", { list: CAMARILLA_BANNED.map(d => Codex.disciplineLabel(d)).join(", ") });
    return k === "sabbat" || k === "anarchs" ? t(`Creator.SectRule.${k}`) : "";
  }

  get clanData() { return this.type === "vampire" ? Codex.clan(this.st.clan) : null; }
  get houseData() { return this.type === "demon" ? Codex.house(this.st.house) : null; }
  get isDemon() { return this.type === "demon"; }
  get pathData() { return Codex.path(this.st.path); }
  get altVirtues() { return (this.pathData?.virtues ?? []).filter(v => v === "conviction" || v === "instinct"); }
  /** Вампир Тёмных веков на Дороге (V20 Dark Ages): Добродетели — по 1 точке в каждой, Дорога — до 10, без правил Путей просветления. */
  get isDaRoad() { return this.type === "vampire" && VTM20.isDarkAges() && this.pathData?.era === "darkAges"; }
  /** Пути магии крови для выбора основного: в Тёмных веках — только из книг Тёмных веков, в V20 — без них (Codex.bloodPathsFor). */
  pathOptions(k) { return Codex.bloodPathsFor(k); }      // Тёмные века и V20 разведены (data/codex.mjs → bloodPathsFor)
  /** Основной путь по умолчанию: V20 — Путь Крови и Путь Склепа; Тёмные века — малый путь Тремера и путь клана (гл. 9–10). */
  defaultPath(k) { return Codex.defaultBloodPath(k, this.st.clan); }
  /** Выбранный основной путь (st.paths) или путь по умолчанию. */
  chosenPath(k) { return this.pathOptions(k).find(p => p.name === this.st.paths?.[k]) ?? this.defaultPath(k); }
  /** Краины V20 Dark Ages (Codex.krainaRule): точки Колдовства делятся между краинами, отдельной цены у краин нет. */
  krainaOn(k) { return Codex.krainaRule(k, this.chosenPath(k)); }
  /**
   * Раздел точек краин: основной — всё, что не ушло другим краинам (st.kr = {disc: {имя: точки}}), но не меньше 1 — первая точка
   * всегда её. Лишнее (Дисциплину убавили) срезается с конца списка.
   */
  krainaSplit(k) {
    const v = Math.min(5, this.value("disc", k)), main = this.chosenPath(k)?.name;
    if (!this.krainaOn(k) || v < 1) return { primary: v, extra: {} };
    const ok = new Set(this.pathOptions(k).filter(p => Codex.isKraina(p)).map(p => p.name));
    let budget = v - 1;
    const extra = {};
    for (const [name, n] of Object.entries(this.st.kr?.[k] ?? {})) {
      if (name === main || !ok.has(name) || n < 1 || budget < 1) continue;
      extra[name] = Math.min(n, budget); budget -= extra[name];
    }
    return { primary: v - this.sum(extra), extra };
  }
  /**
   * Ритуалы при создании (вся магия крови с ритуалами). V20: первая точка даёт один ритуал 1-го уровня (Дисциплины, гл. 8, 15–16).
   * V20 Dark Ages: каждая точка даёт ритуал её уровня или ниже (гл. 9) — ячейка n принимает ритуал до n-го уровня.
   */
  ritualSlots(k) {
    // магия крови с ритуалами: Тауматургия, Некромантия, Колдовство, Чародейства Ассамитов и Сетитов, Тёмная Тауматургия
    if (!VTM20.pathDisciplines.includes(k) || !Codex.rituals[k]?.rituals?.length) return [];
    const v = Math.min(5, this.value("disc", k));
    if (v < 1) return [];
    return VTM20.isDarkAges() ? Array.from({ length: v }, (_, i) => i + 1) : [1];
  }
  /** Ритуалы на выбор — все видимые ритуалы Дисциплины: и V20, и Тёмных веков (ритуалы по эпохам не разводятся — решение пользователя). */
  ritualOptions(k) { return (Codex.rituals[k]?.rituals ?? []).filter(r => Codex.visible(r)); }
  /** Ячейки ритуалов для карточки Дисциплины: ритуалы по уровням до уровня ячейки, кроме выбранных в других ячейках. */
  ritualSlotView(k) {
    const opts = this.ritualOptions(k).sort((a, b) => (a.level - b.level) || a.name.localeCompare(b.name, "ru"));
    const chosen = this.chosenRituals(k).map(r => r?.name ?? "");
    return this.ritualSlots(k).map((max, i) => {
      const own = opts.filter(r => r.level <= max && (r.name === chosen[i] || !chosen.includes(r.name)));
      const levels = [...new Set(own.map(r => r.level))];
      return { i, max, groups: levels.map(l => ({ level: l, options: own.filter(r => r.level === l).map(r => ({ value: r.name, label: r.name, selected: r.name === chosen[i] })) })) };
    });
  }
  /** Выбранные ритуалы Дисциплины по ячейкам (st.rituals[k][n]) — записи справочника. */
  chosenRituals(k) {
    const opts = this.ritualOptions(k), pick = this.st.rituals?.[k] ?? {};
    return this.ritualSlots(k).map((max, i) => opts.find(r => r.name === pick[i] && r.level <= max) ?? null);
  }
  virtueBase(slot) {
    if (this.isHunter) return 0;                        // Добродетели охоты — с нуля
    if (slot === "courage" || this.isDaRoad) return 1;  // V20 DA, гл. 1, шаг 4: «по 1 точке в каждой + 7»
    return this.altVirtues.includes(slot === "conscience" ? "conviction" : "instinct") ? 0 : 1;
  }
  get ugly() { return this.type === "vampire" && VTM20.uglyClans.includes(this.st.clan); }

  /** Взято ли достоинство «Дополнительная Дисциплина» (только Сородичу; каитифам и пандерам — нельзя, V20, Appendix). */
  get extraDiscMerit() { return this.type === "vampire" && this.st.merits.some(m => m.en === EXTRA_DISC_MERIT); }
  /** Дисциплина, выбранная по этому достоинству («» — ещё не выбрана). */
  get extraDisc() { return this.extraDiscMerit && this.baseClanDisciplines ? this.st.extraDisc || "" : ""; }
  /** Клановые Дисциплины по крови, без достоинства; null — любые. */
  get baseClanDisciplines() {
    const c = this.clanData;
    if (!c || !c.disciplines.length) return null;
    const origin = c.choice?.includes("original") ? (this.st.originDiscs ?? []).slice(0, 2) : [];
    return [...c.disciplines, ...(c.choice?.includes(this.st.clanChoice) ? [this.st.clanChoice] : []), ...origin];
  }
  /** Выбор клана сделан: «одна из» Дисциплин — выбрана; «две Дисциплины исходного клана» — выбраны обе. */
  get clanChoiceDone() {
    const c = this.clanData;
    if (!c?.choice?.length) return true;
    if (c.choice.includes("original")) return !!this.st.clanOrigin && (this.st.originDiscs ?? []).length === 2;
    return !!this.st.clanChoice;
  }
  /** Что можно выбрать по «Дополнительной Дисциплине»: любая видимая не из клана и не закрытая сектой. */
  get extraDiscOptions() {
    const base = this.baseClanDisciplines ?? [];
    const banned = k => this.st.sectKey === "camarilla" && CAMARILLA_BANNED.includes(k);
    return Object.values(Codex.disciplines).filter(d => !base.includes(d.key) && Codex.visible(d) && !banned(d.key))
      .map(d => ({ value: d.key, label: d.name, selected: d.key === this.st.extraDisc })).sort((a, b) => a.label.localeCompare(b.label, "ru"));
  }

  /** Клановые Дисциплины; null — любые (каитиф, пандеры, гуль). */
  get clanDisciplines() {
    if (this.isRevenant) return this.revenantFamily ? [...new Set(["potence", ...this.revenantFamily.disciplines])] : null;   // Мощь даром и семейные
    // вассал: Мощь и Дисциплины клана домитора (вторая точка — только из них, V20, гл. 7); клан не выбран — любые
    if (this.type === "ghoul" && this.st?.ghoulType === "vassal" && this.domitorClanDiscs) return ["potence", ...this.domitorClanDiscs.filter(k => k !== "potence")];
    if (this.type === "ghoul") return null;
    if (this.isSorcerer) return this.sorcKeys;
    if (this.isMage) return VTM20.mageSpheres;
    if (this.isWraith) return this.wraithArcanoiKeys;
    if (this.isLykeian) return [];                                   // ликиец: Реды вместо Искусств и Царств
    if (this.clMagicKeys) return this.clMagicKeys;                   // Хсиен — школы Ву Тань, инанимае — Слайверы, Тёмные века — Домены
    if (this.isChangeling) return [...VTM20.changelingArts, ...VTM20.changelingRealms];
    if (this.isDemon) return [...(this.houseData?.lores ?? []), ...(Codex.demon?.common ?? []),        // Знания Дома и общие
      ...(this.isEarthbound ? Codex.lores.filter(l => l.dark).map(l => l.key) : [])];                     // Привязанному — и Тёмные
    const base = this.baseClanDisciplines;
    if (!base) return null;
    return this.extraDisc && !base.includes(this.extraDisc) ? [...base, this.extraDisc] : base;
  }
  inClan(k) { const c = this.clanDisciplines; return c ? c.includes(k) : false; }

  attrGroupOf(k) { return Object.entries(VTM20.attributeGroups).find(([, g]) => g.attributes.includes(k))[0]; }
  attrLimit(g) { return this.rules.attr[this.st.attrPrio.indexOf(g)]; }
  abilLimit(g) { return this.rules.abil[this.st.abilPrio.indexOf(g)]; }
  sum(o, f = () => true) { return Object.entries(o).filter(([k]) => f(k)).reduce((s, [, v]) => s + (v || 0), 0); }

  base(kind, k) {
    if (kind === "attr") return (k === "appearance" && this.ugly) ? 0 : 1;
    if (kind === "virt") return this.virtueBase(k);
    // гуль — Мощь 1 даром; дампир клана может взять вместо неё Дисциплину клана Предка (Accursed Heirs, гл. 3)
    if (kind === "disc" && this.isWraith) return this.wraithDiscBase(k);
    if (kind === "disc" && this.isChangeling) return this.clDiscBase(k);   // школа стихии Хсиен, Слайвер склонности Глэйдлинга   // Сговор Спектра, Воплощение и Паутина проектора — даром
    if (kind === "disc") return this.type === "ghoul" && k === "potence" && !(this.isDhampir && this.st.dhSwap) ? 1 : 0;
    return 0;
  }
  /** Текущее имя Фона (RU или EN) в справочнике по каноническому русскому названию. */
  bgKey(name) {
    if (name in (this.st?.bg ?? {}) || name in (this.st?.free?.bg ?? {}) || name in (this.st?.xp?.bg ?? {})) return name;
    const hit = (Codex.backgrounds ?? []).find(b => matchBgName(b.name, name) || matchBgName(b.ru, name) || matchBgName(b.en, name));
    if (hit) return hit.name;
    const existing = [...Object.keys(this.st?.bg ?? {}), ...Object.keys(this.st?.free?.bg ?? {}), ...Object.keys(this.st?.xp?.bg ?? {})]
      .find(x => matchBgName(x, name));
    return existing ?? name;
  }
  /** Без опыта — то, что видит шаг свободных пунктов. */
  valueBeforeXp(kind, k) {
    const st = this.st, key = kind === "bg" ? this.bgKey(k) : k;
    const alloc = (kind === "attr" ? st.attr : kind === "abil" ? st.abil : kind === "disc" ? st.disc : kind === "bg" ? st.bg : st.virt)[key] ?? 0;
    return this.base(kind, key) + alloc + (st.free[kind]?.[key] ?? 0);
  }
  value(kind, k) { const key = kind === "bg" ? this.bgKey(k) : k; return this.valueBeforeXp(kind, key) + (this.st.xp[kind]?.[key] ?? 0); }

  get moralityBase() {
    if (this.isWerewolf || this.isWraith) return 0;    // у Гару и призрака морали нет
    if (this.isMage) return Math.min(mageData().creation?.areteMax ?? 3, (mageData().creation?.arete ?? 1) + this.st.free.morality);   // у мага — Арете
    if (this.isChangeling) return Math.min(this.clMoralityCap, this.clGlamourBase + this.st.free.morality);                   // у подменыша — Гламур
    if (this.isDemon) return Math.min(10, (this.isEarthbound ? 4 : DEMON_FAITH) + this.st.free.morality);   // у падшего — Вера
    if (this.isThrall) return Math.min(5, 1 + this.st.free.morality);                                        // у слуги — Вера слуги
    if (this.isInquisitor) return Math.min(10, this.value("virt", "conscience") + this.value("virt", "selfControl") + this.st.free.morality);
    if (this.isLost) return 10;                                                                              // у Свидетеля — 10, рассудок
    if (this.isHunter) return Math.min(8, (this.creedData?.conviction ?? 3) + this.st.free.morality);         // у охотника — Убеждённость
    // Добродетели — с опытом мастера: стартовый опыт («Возраст в Крови») тратится при создании и считается его частью
    // (правило системы); правило V20 «опыт на Добродетель не меняет Человечность и Волю» — для опыта, полученного в игре
    const v = this.value("virt", "conscience") + this.value("virt", "selfControl") + this.st.free.morality;
    return this.st.path === "humanity" || this.isDaRoad ? Math.min(10, v) : Math.min(5, v);
  }
  get morality() { return Math.min(this.isThrall || this.isHsienCr ? 5 : 10, this.moralityBase + this.st.xp.morality); }
  get willpowerBase() {
    // у падшего Воля — сумма двух высших Добродетелей (гл. 6), у охотника — 3, у прочих — Смелость
    if (this.isInquisitor) return Math.min(10, this.value("virt", "courage") + (this.inqPrimaryVirtue === "zeal" ? 1 : 0) + this.st.free.will);
    if (this.isHunter) return Math.min(10, 3 + this.st.free.will);
    if (this.isMage) return Math.min(10, (mageData().creation?.willpower ?? 5) + this.st.free.will);
    if (this.isChangeling) return Math.min(10, this.clWillBase + this.st.free.will);              // Воля 4 и поправка ступени (C20, гл. 3)
    if (this.isWraith) return Math.min(10, (this.wrNums.willpower ?? 5) + this.st.free.will);     // Воля призрака 5 (гл. 4)
    if (this.isSorcerer) return Math.min(10, 5 + this.st.free.will);                       // колдун: Воля 5 (M20 Sorcerer, гл. 3)
    if (this.isWerewolf) return Math.min(10, this.garouBase.will + this.st.free.will);   // Воля Гару — по племени (у Фера — по роду)
    const base = this.isDemon || this.isThrall ? ["conscience", "selfControl", "courage"].map(k => this.value("virt", k)).sort((x, y) => y - x).slice(0, 2).reduce((x, y) => x + y, 0)
      : this.value("virt", "courage");                          // со стартовым опытом — он часть создания (см. moralityBase)
    return Math.min(10, base + this.st.free.will);
  }
  get willpower() { return Math.min(10, this.willpowerBase + this.st.xp.will); }

  /* Договор слуги (Damned and Deceived, гл. 4): до половины Веры слуги (вверх) — хозяину, остальное — на дары;
     дары-прибавки: Характеристики — 2 точки за пункт, Способности — до 5 точек за пункт */
  get pactShareMax() { return Math.ceil(this.morality / 2); }
  get pactShare() { const s = this.st.pact.share; return s < 0 ? this.pactShareMax : Math.min(s, this.pactShareMax); }
  get giftPoints() { return Math.max(0, this.morality - this.pactShare); }
  get giftUsed() { const p = this.st.pact; return Math.ceil(this.sum(p.attr) / 2) + Math.ceil(this.sum(p.abil) / 5); }

  get flawPoints() { return Math.min(VTM20.creation.flawCap, this.st.flaws.reduce((s, f) => s + (Number(f.cost) || 0), 0)); }
  get meritPoints() { return this.st.merits.reduce((s, m) => s + (Number(m.cost) || 0), 0); }
  get freeSpent() {
    const c = this.rules.cost, f = this.st.free;
    return this.sum(f.attr) * c.attr + this.sum(f.abil) * c.abil + (this.isChangeling ? this.clDiscFreeCost + this.clExtraFree : this.sum(f.disc) * c.disc) + this.bgPoints(f.bg) * c.bg
      + this.sum(f.virt) * c.virt + f.morality * c.morality + f.will * c.will + this.bloodrightExtra * 5
      + (this.isWerewolf ? f.rage * c.rage + f.gnosis * c.gnosis + this.st.ww.extra.length * c.gift : 0)
      + (this.isMage ? (f.quint ?? 0) * c.quint + this.mageResCost : 0)
      + (this.isWraith ? (f.pathos ?? 0) * c.pathos + this.sum(f.pas ?? {}) * c.pas + this.sum(f.fet ?? {}) * c.fet + this.risenDiscSpent : 0)
      + this.inqFreeArtSpent
      + this.bloodMagicFreeCost;
  }
  /**
   * V20 Dark Ages (гл. 1, «Цены свободных очков»): путь магии крови — 4 за точку, ритуал — по его уровню; путь и ритуал не выше
   * рейтинга Дисциплины (гл. 9). Только в Тёмных веках — в V20 такой цены нет. st.bm = { paths: {disc: {имя: точки}}, rituals: {disc: [имена]} }.
   */
  get bloodMagicFree() { return VTM20.isDarkAges() && !this.isMage && !this.isWraith && !this.isChangeling && !this.isDemon; }
  get bloodMagicFreeCost() {
    if (!this.bloodMagicFree || !this.st.bm) return 0;
    let cost = 0;
    for (const [k, paths] of Object.entries(this.st.bm.paths ?? {})) cost += this.sum(paths) * 4;
    for (const [k, names] of Object.entries(this.st.bm.rituals ?? {})) {
      const opts = this.ritualOptions(k);
      for (const n of names) cost += opts.find(r => r.name === n)?.level ?? 0;
    }
    return cost;
  }
  /** Дисциплины с путями и ритуалами, в которых у персонажа есть точки (для покупки путей и ритуалов). */
  get bloodMagicDiscs() { return VTM20.pathDisciplines.filter(k => this.value("disc", k) > 0 && Codex.discipline(k)?.paths?.length); }
  // призрак: торг с Тенью — её очки взаймы прибавляются к своим (или свои уходят на урезание её пула)
  get freeTotal() { return this.rules.free + this.flawPoints + (this.isWraith ? this.wraithTrade : 0); }
  get freeLeft() { return this.freeTotal - this.meritPoints - this.freeSpent; }

  /** Цена опыта за n точек сверх значения from (01, гули — 07). */
  xpCostOf(kind, k, from, n) {
    let total = 0;
    for (let i = 0; i < n; i++) {
      const c = from + i;
      // охотник при росте за опыт (Players Guide, гл. 2): основная Добродетель — новое × 3, прочие — × 5, начальная Убеждённость — × 5
      if (this.isInquisitor && kind === "morality") { total += Math.max(1, c); continue; } // Благочестие: ТР × 1
      if (this.isLost && kind === "virt") { total += Math.max(1, c) * 2; continue; }       // Свидетель: текущее × 2
      if (this.isHunter && (kind === "virt" || kind === "morality")) {
        total += kind === "virt" ? (c + 1) * (HUNTER_SLOTS[k] === this.creedData?.virtue ? 3 : 5) : (c + 1) * 5;
        continue;
      }
      if (this.isEarthbound) {
        const L = Codex.lore(k), near = kind === "disc" && (this.inClan(k) && !L?.dark);
        total += kind === "attr" ? c * 5 : kind === "abil" ? (c === 0 ? 4 : c * 3) : kind === "disc" ? (c === 0 ? (near ? 6 : 8) : c * 4)
          : kind === "bg" ? Math.max(1, c) * 4 : kind === "virt" ? c * 2 : kind === "morality" ? c * 6 : kind === "will" ? c : 0;
        continue;
      }
      if (this.isWerewolf) {                           // опыт Гару (W20, гл. 4): Ярость — текущее, Гнозис — текущее × 2
        total += kind === "attr" ? c * 4 : kind === "abil" ? (c === 0 ? 3 : c * 2) : kind === "rage" ? c : kind === "gnosis" ? c * 2 : kind === "will" ? c : 0;
        continue;
      }
      if (this.isWraith) {                             // опыт призрака (гл. 8): Арканос новый 7, далее × 3; Воля — текущее
        total += kind === "attr" ? c * 4 : kind === "abil" ? (c === 0 ? 3 : c * 2) : kind === "disc" ? (c === 0 ? 7 : c * 3) : kind === "will" ? c : 0;
        continue;
      }
      if (this.isChangeling) { total += this.clXp(kind, k, c); continue; }   // опыт подменыша (C20, гл. 3)
      if (this.isThrall) {                             // опыт слуги (Damned and Deceived): Вера слуги × 10
        total += kind === "attr" ? c * 4 : kind === "abil" ? (c === 0 ? 3 : c * 2) : kind === "virt" ? c * 2 : kind === "morality" ? c * 10 : kind === "will" ? c : 0;
        continue;
      }
      if (kind === "attr") total += c * 4;
      else if (kind === "abil") total += c === 0 ? 3 : c * 2;
      else if (kind === "disc" && this.isDemon) total += c === 0 ? (this.inClan(k) ? 7 : 10) : c * 5;   // гл. 6
      else if (kind === "morality" && this.isDemon) total += c * 7;                                     // Вера
      else if (kind === "morality" && this.isMage) total += c * 8;                                      // Арете
      else if (kind === "disc" && this.isMage) total += c === 0 ? 10 : c * (k === this.st.mg.affinity ? 7 : 8);   // Сфера: новая 10, родовая × 7
      else if (kind === "disc") {
        if (this.type === "ghoul") total += c === 0 ? 20 : c * (this.ghoulClanDiscs.includes(k) ? 15 : 25);
        else if (c === 0) total += 10;
        else if (this.st.clan === "caitiff" || this.st.clan === "pandery") total += c * 6;
        else total += c * (this.inClan(k) ? 5 : 7);
      } else if (kind === "virt" || kind === "morality") total += c * 2;
      else if (kind === "will") total += c;
    }
    return total;
  }
  get xpSpent() {
    const x = this.st.xp;
    let s = 0;
    for (const kind of ["attr", "abil", "disc", "virt"]) for (const [k, n] of Object.entries(x[kind])) if (n) s += this.xpCostOf(kind, k, this.valueBeforeXp(kind, k), n);
    s += this.xpCostOf("morality", "", this.moralityBase, x.morality);
    s += this.xpCostOf("will", "", this.willpowerBase, x.will);
    // Хсиен — Инь, Тёмные века — Плетение (второй Темпер)
    if (this.isChangeling) s += this.xpCostOf("yin", "", this.clYinBase + (this.st.free.yin ?? 0), x.yin ?? 0) + this.xpCostOf("weave", "", this.clWeaveBase + (this.st.free.weave ?? 0), x.weave ?? 0);
    if (this.isWerewolf) {
      s += this.xpCostOf("rage", "", this.garouBase.rage + this.st.free.rage, x.rage);
      s += this.xpCostOf("gnosis", "", this.garouBase.gnosis + this.st.free.gnosis, x.gnosis);
    }
    return s + this.bloodMagicXpCost;
  }
  /** Магия крови за опыт (st.xbm): у кого вообще есть пути и ритуалы (не маг, призрак, подменыш, демон). */
  get bloodMagicXp() { return !this.isMage && !this.isWraith && !this.isChangeling && !this.isDemon; }
  /** Пути (V20 и Тёмные века) и ритуалы (только Тёмные века: уровень × 2; в V20 ритуалы опытом не покупаются) за опыт. */
  get bloodMagicXpCost() {
    if (!this.bloodMagicXp || !this.st.xbm) return 0;
    let cost = 0;
    for (const paths of Object.values(this.st.xbm.paths ?? {})) for (const n of Object.values(paths)) cost += pathXp(n);
    if (VTM20.isDarkAges()) for (const [k, names] of Object.entries(this.st.xbm.rituals ?? {})) {
      const opts = this.ritualOptions(k);
      for (const n of names) cost += (opts.find(r => r.name === n)?.level ?? 0) * 2;
    }
    return cost;
  }
  get xpLeft() { return this.st.xpTotal - this.xpSpent; }

  remaining() {
    const st = this.st;
    return {
      attr: Object.fromEntries(Object.keys(VTM20.attributeGroups).map(g => [g, this.attrLimit(g) - this.sum(st.attr, k => this.attrGroupOf(k) === g)])),
      abil: Object.fromEntries(Object.keys(VTM20.abilityGroups).map(g => [g, this.abilLimit(g) - this.sum(st.abil, k => VTM20.abilities[k]?.group === g)])),
      disc: this.rules.disc - this.sum(st.disc), bg: this.rules.bg - this.bgPoints(st.bg), virt: this.rules.virt - this.sum(st.virt),
      free: this.freeLeft, xp: this.xpLeft
    };
  }

  stepOk(key, rem) {
    switch (key) {
      case "concept": return !!this.st.name && !(this.isRevenant && !this.revenantFamily);
      case "clan": return !!this.clanData && this.clanChoiceDone;
      case "house": return !!this.houseData && !!this.st.visage;
      case "garou": return !this.garouIssues.length;
      case "mage": return !this.mageIssues.length;
      case "wraith": return !this.wraithIssues.length;
      case "changeling": return !this.clIssues.length;
      case "passions": return !this.passionIssues.length;
      case "shadow": return !this.shadowIssues.length;
      case "gifts": return !this.giftIssues.length;
      case "attributes": return Object.values(rem.attr).every(v => v === 0);
      case "abilities": return Object.values(rem.abil).every(v => v === 0) && !this.garouAbilIssues.length;
      case "disciplines": return rem.disc === 0 && !(this.isMage && this.sphereIssues.length) && !(this.isWraith && this.arcanoiIssues.length) && !(this.isChangeling && this.clArtIssues.length);
      case "bloodrights": return this.bloodrightDots >= this.bloodrightBase;
      case "advantages": return rem.bg === 0 && rem.virt === 0 && (!this.isWerewolf || !this.renownIssues.length && !this.garouRuleIssues.length);
      case "freebies": return rem.free === 0;
      case "xp": return rem.xp >= 0;
      // итог отмечен, только когда записывать уже можно — нечего распределять и нет ошибок
      case "summary": return !this.problems(rem).length;
      case "pact": return !!this.st.pact.master && this.giftUsed <= this.giftPoints;
      case "edges": return this.st.edges.every(k => !this.edgeIssues(k).length);
      case "blessings": return this.inqBlessingsOk();
      default: return true;
    }
  }

  problems(rem) {
    const out = [];
    const msg = (what, v) => out.push(t(v > 0 ? "Creator.Left" : "Creator.Over", { what, n: Math.abs(v) }));
    for (const [g, v] of Object.entries(rem.attr)) if (v) msg(loc(VTM20.attributeGroups[g].label), v);
    for (const [g, v] of Object.entries(rem.abil)) if (v) msg(loc(VTM20.abilityGroups[g].label), v);
    if (rem.disc && this.rules.disc) msg(this.discLabel, rem.disc);
    if (rem.bg) msg(this.bgLabel, rem.bg);
    if (rem.virt) msg(t("Sheet.Virtues"), rem.virt);
    if (rem.free) msg(t("Creator.Freebies"), rem.free);
    if (rem.xp < 0) msg(t("Sheet.Experience"), rem.xp);
    if (this.type === "vampire" && this.st.path !== "humanity" && !this.isDaRoad && this.willpower < 5) out.push(t("Creator.PathWill"));
    for (const k of Object.keys({ ...this.st.disc, ...this.st.free.disc, ...this.st.xp.disc }))
      if (this.bannedDisc(k) && this.value("disc", k) > this.base("disc", k)) out.push(t("Creator.SectBanned", { name: Codex.disciplineLabel(k) }));
    if (this.type === "vampire" && !this.clanChoiceDone) out.push(t(this.clanData.choice.includes("original") ? "Creator.NeedOrigin" : "Creator.NeedChoice"));
    // «Дополнительная Дисциплина»: нужен выбор; каитифам и пандерам черта недоступна (V20, Appendix)
    if (this.extraDiscMerit && !this.baseClanDisciplines) out.push(t("Creator.ExtraDiscCaitiff"));
    else if (this.extraDiscMerit && !this.st.extraDisc) out.push(t("Creator.ExtraDiscNeed"));
    // начальные точки — только в клановые (V20, гл. 1); внеклановые — свободными пунктами и опытом
    if (this.type === "vampire" && this.clanDisciplines)
      for (const [k, n] of Object.entries(this.st.disc)) if (n > 0 && !this.inClan(k)) out.push(t("Creator.InitialOutOfClan", { name: Codex.disciplineLabel(k) }));
    if (this.isSorcerer) out.push(...this.sorcIssues);
    // гуль: уровень Дисциплины не выше предела донора (дампир — 1)
    if (this.type === "ghoul") for (const k of new Set([...Object.keys(this.st.disc), ...Object.keys(this.st.free.disc), ...Object.keys(this.st.xp.disc), "potence"]))
      if (this.value("disc", k) > this.ghoulDiscCap) out.push(t("Creator.GhoulDiscCap", { name: Codex.disciplineLabel(k), n: this.ghoulDiscCap }));
    // ревенант: семья обязательна, вторая точка Дисциплины — только семейная (V20, гл. 7)
    if (this.isRevenant && !this.revenantFamily) out.push(t("Creator.NeedFamily"));
    if (this.revenantFamily) for (const [k, n] of Object.entries(this.st.disc))
      if (n > 0 && !this.revenantFamily.disciplines.includes(k)) out.push(t("Creator.FamilyOnly", { name: Codex.disciplineLabel(k) }));
    if (this.isDemon && !this.st.visage) out.push(t("Creator.NeedVisage"));
    if (this.isEarthbound && this.value("bg", "Поклонение") > 0 && this.value("bg", "Культ") < 1) out.push(t("Creator.WorshipNeedsCult"));
    if (this.isThrall && !this.st.pact.master) out.push(t("Creator.PactNoMaster"));
    if (this.isInquisitor) out.push(...this.inqIssues);
    if (this.isLost) {
      for (const [slot, k] of Object.entries(LOST_SLOTS)) if (this.value("virt", slot) < 1)
        out.push(t("Creator.LostVirtueMin", { v: hunterData().bystander?.virtues?.[k] ?? k }));
    } else if (this.isHunter) {
      const pv = this.creedData?.virtue, H = hunterData();
      for (const v of ["mercy", "vision", "zeal"]) if (pv && v !== pv && this.hunterVirtue(v) > this.hunterVirtue(pv))
        out.push(t("Creator.HunterPrimary", { v: H.virtues[v], p: H.virtues[pv] }));
      for (const k of this.st.edges) for (const why of this.edgeIssues(k)) out.push(`${H.edges.find(x => x.key === k)?.name ?? k}: ${why}`);
    }
    if (this.isThrall && this.giftUsed > this.giftPoints) out.push(t("Creator.PactOver", { n: this.giftUsed - this.giftPoints }));
    if (this.isWerewolf) out.push(...this.garouIssues, ...this.giftIssues, ...this.renownIssues, ...this.garouRuleIssues, ...this.garouAbilIssues);
    if (this.isMage) out.push(...this.mageIssues, ...this.sphereIssues);
    if (this.isWraith) out.push(...this.wraithAllIssues);
    if (this.isChangeling) out.push(...this.clIssues, ...this.clArtIssues);
    if (this.isDhampir) {
      if (this.st.dhSwap && !this.dhampirClanDiscs.slice(1).some(k => this.value("disc", k) > 0))
        out.push(t("Creator.DhSwapNeedsClan"));
      if (this.bloodrightDots < this.bloodrightBase) out.push(t("Creator.BloodrightsLeft", { n: this.bloodrightBase - this.bloodrightDots }));
      for (const [k, n] of Object.entries(this.st.bloodrights)) {
        const r = Codex.dhampir?.bloodrights?.find(x => x.key === k);
        if (r?.req && !this.brReqOk(r)) out.push(t("Creator.BloodrightReq", { name: r.name, d: Codex.disciplineLabel(r.req) }));
        if (n > 3) out.push(t("Creator.BloodrightMax", { name: r?.name ?? k }));
      }
    }
    for (const c of this.traitIssues) out.push(t(`Creator.Trait${c.key}`, c.data));
    return out;
  }

  /** Подпись шага: у падшего Знания вместо Дисциплин и Дополнения вместо фактов биографии. */
  stepName(k) {
    if (this.isWerewolf && k === "advantages") return "advantagesGarou";      // у Гару справа Слава, а не Добродетели
    if (this.isMage) return { disciplines: "spheres", advantages: "advantagesMage" }[k] ?? k;
    if (this.isChangeling) return { disciplines: this.clStepName, advantages: "advantagesWraith" }[k] ?? k;   // «Фоны»: у подменыша Добродетелей нет
    if (this.isWraith) return { disciplines: "arcanoi", advantages: "advantagesWraith",
      shadow: this.wrPath === "spectre" ? "psyche" : this.wrPath === "projector" ? "stains" : "shadow" }[k] ?? k;
    return this.isDemon ? ({ disciplines: "lores", advantages: "advantagesDemon" }[k] ?? k) : k;
  }
  /** «Факты биографии» или «Дополнения» (у падшего). */
  get bgLabel() { return this.isDemon ? t("Demon.Backgrounds") : t("Sheet.Backgrounds"); }
  /** «Дисциплины» или «Знания» (у падшего). */
  get discLabel() { return this.isChangeling ? (this.clVariant ? this.clDiscLabel : loc("VTM20.ClCr.ArtsRealms")) : this.isWraith ? loc("VTM20.Wraith.Arcanoi") : this.isSorcerer ? loc("VTM20.SorcCr.Numina") : this.isMage ? loc("VTM20.Mage.Spheres") : this.isDemon ? t("Demon.Lores") : t("Sheet.Disciplines"); }
  /** Сила справочника по ключу: Дисциплина или Знание падшего. */
  discData(k) { return this.isChangeling ? this.clTrait(k) : this.isWraith ? this.wraithArcanos(k) : this.isSorcerer ? this.sorcNumen(k) : this.isMage ? this.mageSphere(k) : this.isDemon ? Codex.lore(k) : Codex.discipline(k); }

  /** Противоречия выбранных достоинств и недостатков. */
  get traitIssues() {
    return checkTraits([...this.st.merits, ...this.st.flaws].map(x => x.name), { sectKey: this.st.sectKey });
  }
}
