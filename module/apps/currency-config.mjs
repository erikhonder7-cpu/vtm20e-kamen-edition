// module/apps/currency-config.mjs
// Окно настроек мира «Валюты мира» (только рассказчик): свои валюты хроники и их монеты. У монеты — название,
// сокращение для кошелька, металл (цвет кружка) и цена в самых мелких монетах этой валюты; монеты одной валюты
// размениваются друг на друга (module/data/money.mjs: splitUnits, payUnits). Хранится в настройке customCurrencies:
// [{ key, label, symbol, units: [{ key, name, short, metal, value }] }]. Валюта без монет — одна сумма, как доллар.

import { SYSTEM_ID, SYSTEM_PATH } from "../config.mjs";
import { normUnits, unitsRate } from "../data/money.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const t = (k, d) => d ? game.i18n.format(`VTM20.Money.Cfg.${k}`, d) : game.i18n.localize(`VTM20.Money.Cfg.${k}`);
const METALS = ["gold", "silver", "copper", "other"];
const newKey = p => `${p}${foundry.utils.randomID(6)}`;

/** Образец для пустого мира: Русь XV–XVII вв. (рубль — счётный, 200 денег; алтын — 6 денег; полушка — пол-деньги). */
const SAMPLE = () => ({ key: newKey("c"), label: "Русские деньги", symbol: "", units: [
  { key: newKey("u"), name: "Рубль", short: "р.", metal: "silver", value: 400 },
  { key: newKey("u"), name: "Гривна", short: "грив.", metal: "silver", value: 40 },
  { key: newKey("u"), name: "Алтын", short: "алт.", metal: "silver", value: 12 },
  { key: newKey("u"), name: "Деньга", short: "ден.", metal: "silver", value: 2 },
  { key: newKey("u"), name: "Полушка", short: "пол.", metal: "copper", value: 1 }] });

export class CurrencyConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "vtm20-currencies",
    classes: ["vtm20", "r-dialog", "r-currencies"],
    tag: "form",
    window: { title: "VTM20.Money.Cfg.Title", icon: "fa-solid fa-coins", resizable: true },
    position: { width: 680, height: "auto" },
    form: { handler: CurrencyConfig.#onSubmit, closeOnSubmit: true, submitOnChange: false },
    actions: {
      addCur: CurrencyConfig.#onAddCur, dropCur: CurrencyConfig.#onDropCur,
      addUnit: CurrencyConfig.#onAddUnit, dropUnit: CurrencyConfig.#onDropUnit, sample: CurrencyConfig.#onSample
    }
  };

  static PARTS = { form: { template: `${SYSTEM_PATH}/templates/apps/currencies.hbs`, scrollable: [".r-cur-list"] } };

  /** Черновик: правится в окне, в настройку пишется только по «Сохранить». */
  #draft = null;

  get draft() {
    this.#draft ??= foundry.utils.deepClone(game.settings.get(SYSTEM_ID, "customCurrencies") ?? [])
      .map(c => ({ key: c.key, label: c.label ?? "", symbol: c.symbol ?? "", units: (c.units ?? []).map(u => ({ ...u, key: u.key || newKey("u") })) }));
    return this.#draft;
  }

  /** Перенести вписанное в окне в черновик (перед перерисовкой: добавили валюту или монету). */
  #readForm() {
    const f = this.element?.elements ?? this.element?.querySelector("form")?.elements;
    if (!f) return;
    const v = name => f[name]?.value;
    for (const c of this.draft) {
      c.label = String(v(`${c.key}.label`) ?? c.label).trim();
      c.symbol = String(v(`${c.key}.symbol`) ?? c.symbol).trim();
      for (const u of c.units) {
        u.name = String(v(`${c.key}.${u.key}.name`) ?? u.name).trim();
        u.short = String(v(`${c.key}.${u.key}.short`) ?? u.short).trim();
        u.metal = v(`${c.key}.${u.key}.metal`) ?? u.metal;
        const val = Number(v(`${c.key}.${u.key}.value`));
        if (Number.isFinite(val) && val > 0) u.value = val;
      }
    }
  }

  async _prepareContext() {
    return {
      empty: !this.draft.length,
      currencies: this.draft.map(c => {
        const units = normUnits(c.units);
        return {
          key: c.key, label: c.label, symbol: c.symbol,
          rate: units.length > 1 ? unitsRate(units) : "",
          units: c.units.map(u => ({ ...u, metals: METALS.map(m => ({ value: m, label: t(`Metal.${m}`), selected: m === (u.metal || "other") })) }))
        };
      })
    };
  }

  static #onAddCur() { this.#readForm(); this.draft.push({ key: newKey("c"), label: "", symbol: "", units: [] }); this.render(); }
  static #onSample() { this.#readForm(); this.draft.push(SAMPLE()); this.render(); }
  static #onDropCur(ev, target) {
    this.#readForm();
    const i = this.draft.findIndex(c => c.key === target.dataset.cur);
    if (i >= 0) this.draft.splice(i, 1);
    this.render();
  }
  static #onAddUnit(ev, target) {
    this.#readForm();
    const c = this.draft.find(x => x.key === target.dataset.cur);
    // новая монета — мельче самой мелкой: цена 1, остальные по-прежнему считаются в самых мелких
    c?.units.push({ key: newKey("u"), name: "", short: "", metal: "copper", value: 1 });
    this.render();
  }
  static #onDropUnit(ev, target) {
    this.#readForm();
    const c = this.draft.find(x => x.key === target.dataset.cur);
    if (c) c.units = c.units.filter(u => u.key !== target.dataset.unit);
    this.render();
  }

  static async #onSubmit() {
    this.#readForm();
    const out = this.draft.filter(c => c.label).map(c => ({
      key: c.key, label: c.label.slice(0, 40), symbol: c.symbol.slice(0, 6),
      units: c.units.filter(u => u.name && u.value > 0).map(u => ({ key: u.key, name: u.name.slice(0, 30), short: (u.short || u.name).slice(0, 8), metal: u.metal, value: u.value }))
    }));
    await game.settings.set(SYSTEM_ID, "customCurrencies", out);
    // кошельки и листы — с новыми монетами
    for (const app of foundry.applications.instances.values()) if (app.rendered && app.document?.documentName === "Actor") app.render();
    ui.notifications.info(t("Saved"));
  }
}
