// module/apps/creator/inquisitor.mjs
// Мастер создания: Инквизитор (Dark Ages: Inquisitor, гл. 4).
// 6/4/3 Атрибуты, 11/7/4 Способности (Богословие ≥ 1), 5 Фонов, 7 базовых Добродетелей + 1 Высшая Добродетель ордена,
// 1 Орисон, выбор: Дарование Послушника + Проклятие (Красный орден — 1 Святое Искусство + 1 Обряд I) ИЛИ Преимущество ордена,
// 21 свободный пункт (Атрибут 5, Способность 2, Фон 1, Добродетель 2, Благочестие 1, Воля 1, Святое Искусство 5).

import { VTM20 } from "../../config.mjs";
import { Codex } from "../../data/codex.mjs";
import { INQ, orderOf, HIGHER_KEYS, HIGHER_BASE, ART_KEYS } from "../inquisitor.mjs";

const t = (k, d) => d ? game.i18n.format(`VTM20.${k}`, d) : game.i18n.localize(`VTM20.${k}`);

export class InquisitorCreator {
  get inqOrderData() { return orderOf(this.st?.inq?.order) ?? INQ().orders?.[0] ?? null; }
  get inqPrimaryVirtue() {
    const o = this.inqOrderData;
    if (o && o.virtue !== "any") return o.virtue;
    return HIGHER_KEYS.includes(this.st?.inq?.primaryVirtue) ? this.st.inq.primaryVirtue : "faith";
  }
  get inqPureMerit() { return (this.st?.merits ?? []).some(m => m.en === "Pure" || m.name === "Чистый"); }
  get inqIsRed() { return this.st?.inq?.order === "redOrder"; }

  /** Стартовая Убеждённость = главная Высшая Добродетель (1) + её контролирующая базовая Добродетель. */
  get inqConviction() {
    const bk = HIGHER_BASE[this.inqPrimaryVirtue] ?? "conscience";
    return Math.min(10, 1 + this.value("virt", bk));
  }

  /** Свободные пункты на Святое Искусство (5 за точку). */
  get inqFreeArtSpent() {
    if (!this.isInquisitor) return 0;
    return this.sum(this.st.inq?.freeArts ?? {}) * 5;
  }

  /** Основной путь Святого Искусства при создании. */
  get inqPrimaryArt() {
    const o = this.inqOrderData;
    if (o?.primaryArt && o.primaryArt !== "any") return o.primaryArt;
    return ART_KEYS.includes(this.st.inq?.redArt) ? this.st.inq.redArt : "boniSpiritus";
  }

  /** Значение пути Святого Искусства (старт Красного ордена + свободные пункты). */
  inqArtValue(k) {
    const base = this.inqIsRed && !this.st.inq.orderBenefit && this.st.inq.redArt === k ? 1 : 0;
    return base + (this.st.inq?.freeArts?.[k] ?? 0);
  }

  inqBlessingsOk() {
    const q = this.st.inq;
    if (!q.orison) return false;
    if (q.orderBenefit) return true;
    if (this.inqIsRed) {
      if (!q.redArt || !q.redRitual) return false;
    } else if (!q.endowment) return false;
    if (!this.inqPureMerit && !q.curse) return false;
    return true;
  }

  get inqIssues() {
    const out = [], q = this.st.inq;
    if (this.value("abil", "theology") < 1) out.push(t("Inquisitor.Cr.NeedTheology"));
    if (!q.orison) out.push(t("Inquisitor.Cr.NeedOrison"));
    if (!q.orderBenefit) {
      if (this.inqIsRed) {
        if (!q.redArt) out.push(t("Inquisitor.Cr.NeedRedArt"));
        if (!q.redRitual) out.push(t("Inquisitor.Cr.NeedRedRitual"));
      } else if (!q.endowment) out.push(t("Inquisitor.Cr.NeedEndowment"));
      if (!this.inqPureMerit && !q.curse) out.push(t("Inquisitor.Cr.NeedCurse"));
    }
    if (q.orderBenefit && this.inqPureMerit) out.push(t("Inquisitor.Cr.PureConflict"));
    const prim = this.inqPrimaryArt, primVal = this.inqArtValue(prim);
    for (const k of ART_KEYS) {
      if (k !== prim && this.inqArtValue(k) > 0 && this.inqArtValue(k) >= primVal) {
        out.push(t("Inquisitor.Cr.ArtCap", { name: INQ().arts?.find(a => a.key === k)?.name ?? k }));
      }
    }
    return out;
  }

  /** Данные шагов концепции, благословений, свободных пунктов и итога для Инквизитора. */
  inquisitorContext(ctx, key) {
    const D = INQ(), q = this.st.inq, order = this.inqOrderData, pv = this.inqPrimaryVirtue;
    const osym = order ? Codex.orderSymbol(order.key) : null;
    Object.assign(ctx.patent, {
      clan: order?.name ?? "", sym: osym, sectSym: null,
      pathName: t("Inquisitor.Piety"),
      inqConv: this.inqConviction, inqVirt: `${D.virtues?.[pv]?.name ?? pv} 1`
    });

    if (key === "concept") {
      ctx.inqOrders = (D.orders ?? []).map(o => ({
        ...o, active: o.key === q.order, sym: Codex.orderSymbol(o.key),
        virtueName: o.virtue === "any" ? t("Inquisitor.AnyVirtue") : D.virtues?.[o.virtue]?.name ?? o.virtue,
        blessingName: o.blessing === "holyArt" ? t("Inquisitor.HolyArt") : D.blessingCategories?.[o.blessing]?.name ?? o.blessing,
        curseName: D.curseCategories?.[o.curse]?.name ?? o.curse
      }));
      ctx.inqCanPickVirtue = order?.virtue === "any";
      ctx.inqHigherOpts = HIGHER_KEYS.map(k => ({ key: k, name: D.virtues?.[k]?.name ?? k, active: k === pv }));
      const nat = String(this.st.nature ?? "").trim().toLowerCase();
      const autoImp = (D.impulses ?? []).find(x => x.nature.toLowerCase() === nat)?.key ?? "";
      ctx.inqImpulses = (D.impulses ?? []).map(x => ({ ...x, selected: x.key === (q.impulse || autoImp) }));
    }

    if (key === "advantages") {
      ctx.inqAdvNote = t("Inquisitor.Cr.AdvSummary", {
        virtue: D.virtues?.[pv]?.name ?? pv,
        piety: this.morality,
        conv: this.inqConviction,
        will: this.willpower
      });
    }

    if (key === "blessings") {
      ctx.inqBless = {
        order, isRed: this.inqIsRed, orderBenefit: !!q.orderBenefit, pure: this.inqPureMerit,
        orisons: ["conscience", "selfControl", "courage"].map(vk => ({
          label: game.i18n.localize(VTM20.virtues[vk].label),
          list: (D.orisons ?? []).filter(o => o.virtue === vk).map(o => ({ ...o, active: o.key === q.orison }))
        })),
        endowments: (D.endowments ?? []).filter(e => e.stage === 1 && e.category === order?.blessing)
          .map(e => ({ ...e, active: e.key === q.endowment, aspectHint: HIGHER_KEYS.map(ak => `${D.virtues?.[ak]?.name}: ${e.aspects?.[ak]?.text ?? ""}`).join(" | ") })),
        redArts: (D.arts ?? []).map(a => ({ ...a, active: a.key === q.redArt })),
        redRituals: (D.rituals ?? []).filter(r => r.level === 1).map(r => ({ ...r, active: r.key === q.redRitual })),
        curses: (D.curses ?? []).filter(c => c.stage === 1 && c.category === order?.curse)
          .map(c => ({ ...c, active: c.key === q.curse }))
      };
    }

    if (key === "freebies") {
      const prim = this.inqPrimaryArt;
      ctx.inqFreeArts = (D.arts ?? []).map(a => ({
        key: a.key, name: a.name, ru: a.ru, primary: a.key === prim,
        value: this.inqArtValue(a.key), added: q.freeArts?.[a.key] ?? 0
      }));
    }
  }

  /** Итог мастера создания для Инквизитора (вызывается после создания ctx.summary). */
  inquisitorSummary(ctx) {
    const D = INQ(), q = this.st.inq, order = this.inqOrderData, pv = this.inqPrimaryVirtue;
    ctx.inqOrderSym = order ? Codex.orderSymbol(order.key) : null;
    ctx.inqOrderName = order?.name ?? "";
    ctx.inqConviction = this.inqConviction;
    ctx.inqHigherName = `${D.virtues?.[pv]?.name ?? pv} 1`;
    ctx.summary.inqBlessings = [
      ...(q.orison ? [{ label: D.orisons?.find(o => o.key === q.orison)?.name ?? q.orison, kind: t("Inquisitor.Orison") }] : []),
      ...(!q.orderBenefit && !this.inqIsRed && q.endowment ? [{ label: D.endowments?.find(e => e.key === q.endowment)?.name ?? q.endowment, kind: t("Inquisitor.Endowment") }] : []),
      ...(!q.orderBenefit && this.inqIsRed && q.redRitual ? [{ label: D.rituals?.find(r => r.key === q.redRitual)?.name ?? q.redRitual, kind: t("Inquisitor.Ritual") }] : []),
      ...ART_KEYS.filter(k => this.inqArtValue(k) > 0).map(k => ({ label: `${D.arts?.find(a => a.key === k)?.name ?? k} ${this.inqArtValue(k)}`, kind: t("Inquisitor.HolyArt") })),
      ...(q.orderBenefit ? [{ label: t("Inquisitor.OrderBenefit"), kind: order?.name ?? "" }] : []),
      ...(!q.orderBenefit && !this.inqPureMerit && q.curse ? [{ label: D.curses?.find(c => c.key === q.curse)?.name ?? q.curse, kind: t("Inquisitor.Curse"), isCurse: true }] : [])
    ];
  }

  /** Сборка system.inquisitor при завершении мастера. */
  inqWrite() {
    const q = this.st.inq, order = this.inqOrderData, pv = this.inqPrimaryVirtue;
    const nat = String(this.st.nature ?? "").trim().toLowerCase();
    const autoImp = (INQ().impulses ?? []).find(x => x.nature.toLowerCase() === nat)?.key ?? "";
    const arts = Object.fromEntries(ART_KEYS.map(k => [k, this.inqArtValue(k)]));
    return {
      order: order?.key ?? "knightsOfAcre",
      primaryVirtue: pv,
      impulse: q.impulse || autoImp,
      orderBenefit: !!q.orderBenefit,
      piety: this.morality,
      conviction: this.inqConviction,
      bank: 0,
      faith: pv === "faith" ? 1 : 0,
      wisdom: pv === "wisdom" ? 1 : 0,
      zeal: pv === "zeal" ? 1 : 0,
      orisons: q.orison ? [q.orison] : [],
      endowments: !q.orderBenefit && !this.inqIsRed && q.endowment ? [q.endowment] : [],
      primaryArt: this.inqPrimaryArt,
      arts,
      rituals: !q.orderBenefit && this.inqIsRed && q.redRitual ? [q.redRitual] : [],
      curses: !q.orderBenefit && !this.inqPureMerit && q.curse ? [q.curse] : [],
      naturalArt: "", riskedScene: false, prayerStreak: 0, prayedDate: "", relicUsed: false
    };
  }
}

export const INQUISITOR_CR_ACTIONS = {
  inqOrder(ev, target) {
    const k = target.dataset.order;
    this.st.inq.order = k;
    this.st.inq.endowment = "";
    this.st.inq.curse = "";
    this.st.inq.freeArts = {};
    this.render();
  },
  inqVirtue(ev, target) { this.st.inq.primaryVirtue = target.dataset.key; this.render(); },
  inqOrison(ev, target) { this.st.inq.orison = target.dataset.key; this.render(); },
  inqBenefit(ev, target) { this.st.inq.orderBenefit = target.dataset.val === "1"; this.render(); },
  inqEndowment(ev, target) { this.st.inq.endowment = target.dataset.key; this.render(); },
  inqCurse(ev, target) { this.st.inq.curse = target.dataset.key; this.render(); },
  inqRedArt(ev, target) { this.st.inq.redArt = target.dataset.key; this.st.inq.freeArts = {}; this.render(); },
  inqRedRitual(ev, target) { this.st.inq.redRitual = target.dataset.key; this.render(); },
  inqFreeArt(ev, target) {
    const k = target.dataset.key, d = Number(target.dataset.d);
    const cur = this.st.inq.freeArts[k] ?? 0, val = this.inqArtValue(k);
    if (d > 0) {
      if (val >= 5) return;
      if (this.freeLeft < 5) return ui.notifications.warn(t("Creator.NoFreebies"));
      const prim = this.inqPrimaryArt;
      if (k !== prim && val + 1 >= this.inqArtValue(prim)) return ui.notifications.warn(t("Inquisitor.Cr.ArtCap", { name: INQ().arts?.find(a => a.key === k)?.name ?? k }));
      this.st.inq.freeArts[k] = cur + 1;
    } else if (cur > 0) {
      this.st.inq.freeArts[k] = cur - 1;
      if (!this.st.inq.freeArts[k]) delete this.st.inq.freeArts[k];
    }
    this.render();
  }
};
