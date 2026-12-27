// module/data/models/shared.mjs
// Общие строительные блоки и базовые модели (BaseActorData, BaseItemData) для TypeDataModel (Foundry v14).

import { VTM20, SYSTEM_ID } from "../../config.mjs";
import { effectMods } from "../effects.mjs";

const { SchemaField, NumberField, StringField, BooleanField, ArrayField, HTMLField, ObjectField } = foundry.data.fields;

/* ── Строительные блоки ─────────────────────────────────────────────────── */

export const int = (initial = 0, min = 0, max = undefined) =>
  new NumberField({ required: true, integer: true, min, max, initial, nullable: false });
export const str = (initial = "") => new StringField({ required: true, blank: true, initial });

/** Характеристика: точки и специализация (обычно при 4+; исключения — файл 01). */
export const traitField = (initial, max = 10) => new SchemaField({ value: int(initial, 0, max), specialty: str() });

export const xpEntryField = () => new SchemaField({ amount: int(0, -999), reason: str(), date: str() });

/**
 * Гуль или ревенант среди смертных — смертный, охотник, маг, оборотень, подменыш (apps/ghouled.mjs).
 */
export const ghouledField = () => new SchemaField({ on: new BooleanField({ initial: false }), kind: str("ghoul"), family: str(), domitor: str(), clan: str(),
  vitae: int(0, 0, 20), bond: int(0, 0, 3),
  dry: str(), lost: int(0, 0, 50),
  lastNight: str() });

/** Пул проверки, записанный в силе или ритуале: две черты и сложность. */
export const rollField = () => new SchemaField({
  trait1: str(), trait2: str(),
  difficulty: int(0, 0, 10),
  blood: int(0, 0, 10),
  willpower: new BooleanField({ initial: false }),
  note: str()
});

/* ── Общая часть ───────────────────────────────────────────────────────── */

export class BaseActorData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      attributes: new SchemaField(Object.fromEntries(Object.keys(VTM20.attributes).map(k => [k, traitField(1)]))),
      abilities: new SchemaField(Object.fromEntries(Object.keys(VTM20.abilities).map(k => [k, traitField(0)]))),
      // Хобби / Профессия / Квалификация (01)
      secondary: new ArrayField(new SchemaField({
        name: str(), group: str("talents"), value: int(1, 0, 10), specialty: str()
      })),
      virtues: new SchemaField({
        conscience:  new SchemaField({ value: int(1, 0, 5) }),   // или Решимость — по Пути
        selfControl: new SchemaField({ value: int(1, 0, 5) }),   // или Инстинкты — по Пути
        courage:     new SchemaField({ value: int(1, 0, 5) })
      }),
      morality: new SchemaField({
        path:  str("humanity"),
        value: int(7, 0, 10)
      }),
      willpower: new SchemaField({
        permanent: int(3, 0, 10),
        temporary: int(3, 0, 10)
      }),
      health: new SchemaField({
        bashing:    int(0, 0, 7),
        lethal:     int(0, 0, 7),
        aggravated: int(0, 0, 7)
      }),
      details: new SchemaField({
        player: str(), chronicle: str(), concept: str(),
        nature: str(), demeanor: str(),
        sire: str(), sect: str(), haven: str(),
        age: str(), apparentAge: str(), born: str(), embraced: str()
      }),
      // Кошелёк: монета в основной единице валюты, ассигнаты (номинал в ливрах), своя валюта
      money: new SchemaField({
        amount: new NumberField({ required: true, min: 0, initial: 0 }),
        paper: new NumberField({ required: true, min: 0, initial: 0 }),
        // ливры, су, денье — как лежат в кошельке, без самовольного размена (amount — их общая цена)
        coins: new SchemaField({ l: int(0, 0, 999999999), s: int(0, 0, 999999), d: int(0, 0, 999999) }),
        // монеты валюты мира с набором монет (настройка «Валюты мира»): { ключ монеты: сколько } — как лежат в кошельке
        pieces: new ObjectField({ initial: {} }),
        currency: str(),
        // другие валюты в кошельке — вписывает игрок или рассказчик (флорины, безанты, дирхемы…): название, знак, сумма
        extra: new ArrayField(new SchemaField({ name: str(), symbol: str(), amount: new NumberField({ required: true, min: 0, initial: 0 }) }))
      }),
      experience: new SchemaField({
        total: int(0), spent: int(0),
        log: new ArrayField(xpEntryField())
      }),
      biography: new HTMLField({ required: true, blank: true, initial: "" }),
      notes: new HTMLField({ required: true, blank: true, initial: "" }),
      // Хроника персонажа: события по датам (Биография)
      timeline: new ArrayField(new SchemaField({ date: str(), text: str() })),
      // договоры с демонами (инфернализм, apps/infernal.mjs; V20 Rites of the Blood, Devil’s Due): с кем, форма сделки,
      // условия, плата и злодеяние, метка слуги демона; рейтинг по Devil’s Due — обязательство + последствие − частота
      pacts: new ArrayField(new SchemaField({ demon: str(), form: str("empowerment"), terms: str(), price: str(), deed: str(),
        thrall: new BooleanField({ initial: false }), obligation: int(0, 0, 5), frequency: int(0, 0, 5), consequence: int(0, 0, 5),
        broken: new BooleanField({ initial: false }) }))
    };
  }

  /** Есть ли у типа запас крови и Дисциплины. */
  get hasBlood() { return false; }

  prepareDerivedData() {
    super.prepareDerivedData();
    // Итог характеристики: точки + временное усиление кровью (у вампиров и гулей).
    for (const [k, a] of Object.entries(this.attributes)) {
      a.boost = this.boosts?.[k] ?? 0;
      a.total = a.value + a.boost;
    }
    // Включённые силы Дисциплин (data/effects.mjs): Чудовищный облик +3, Шкура гадюки — Привлекательность 1…
    this.fx = effectMods(this.parent);
    for (const [k, v] of Object.entries(this.fx.attr)) if (this.attributes[k]) { this.attributes[k].total += v; this.attributes[k].fx = v; }
    for (const [k, v] of Object.entries(this.fx.set)) if (this.attributes[k]) { this.attributes[k].total = v; this.attributes[k].fxSet = true; }

    // Здоровье: губительные сверху, затем тяжёлые, лёгкие снизу (04).
    const h = this.health;
    const agg = Math.min(h.aggravated, 7);
    const let_ = Math.min(h.lethal, 7 - agg);
    const bash = Math.min(h.bashing, 7 - agg - let_);
    h.aggravated = agg; h.lethal = let_; h.bashing = bash;
    h.damage = agg + let_ + bash;
    h.max = 7;
    h.value = 7 - h.damage;
    h.levels = VTM20.healthLevels.map((lvl, i) => ({
      ...lvl, index: i,
      state: i < agg ? "aggravated" : i < agg + let_ ? "lethal" : i < h.damage ? "bashing" : "empty"
    }));
    const worst = h.damage > 0 ? VTM20.healthLevels[h.damage - 1] : null;
    h.incapacitated = h.damage >= 7;
    h.penalty = h.incapacitated ? 0 : (worst?.penalty ?? 0);
    // Стан лиха (форма зуло, data/zulo.mjs): лишние уровни «Синяки» — перед шкалой, урон на них — флагом эффекта формы
    const xb = this.fx?.extraBruised, xd = xb?.effect?.flags?.[SYSTEM_ID]?.bruisedDmg ?? {};
    const [xa, xl, xs] = [xd.aggravated ?? 0, xd.lethal ?? 0, xd.bashing ?? 0];
    h.extra = Array.from({ length: xb?.max ?? 0 }, (_, i) => ({ state: i < xa ? "aggravated" : i < xa + xl ? "lethal" : i < xa + xl + xs ? "bashing" : "empty" }));
    // Доспех Терры: штрафы ран мягче на 1
    if (this.fx?.woundEase && h.penalty < 0) h.penalty = Math.min(0, h.penalty + this.fx.woundEase);
    h.status = worst?.key ?? "healthy";

    // Воля
    const w = this.willpower;
    w.temporary = Math.min(w.temporary, w.permanent);
    w.value = w.temporary; w.max = w.permanent;

    // Инициатива без броска: Ловкость + Смекалка, штраф за раны; точки Стремительности,
    // не обменянные на дополнительные действия, прибавляются (04).
    const actor = this.parent;
    const celerity = actor?.items ? Math.max(0, (actor.discipline?.("celerity") ?? 0) - (actor.celerityActions ?? 0)) : 0;
    this.initiative = this.attributes.dexterity.total + this.attributes.wits.total + h.penalty + celerity;

    this.experience.available = this.experience.total - this.experience.spent;
  }
}

export class BaseItemData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: new HTMLField({ required: true, blank: true, initial: "" }),
      source: str()
    };
  }
}
