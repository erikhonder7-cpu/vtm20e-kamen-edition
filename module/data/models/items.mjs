// module/data/models/items.mjs
// Модели данных предметов (TypeDataModel, Foundry v14): Дисциплины, Знания, Пути, ритуалы, черты, оружие, броня, снаряжение.

import { BaseItemData, int, str, rollField } from "./shared.mjs";

const { SchemaField, BooleanField, ArrayField, HTMLField, ObjectField } = foundry.data.fields;

/** Дисциплина: ключ из справочника и точки. Силы берутся из Codex по уровню. */
export class DisciplineData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      key: str(),
      value: int(1, 0, 10),
      inClan: new BooleanField({ initial: false }),
      choices: new ObjectField({ initial: {} })   // уровень → имя выбранной силы, если на уровне несколько сил на выбор
    };
  }
}

/** Знание демона (Demon: The Fallen): ключ из справочника демонов и точки; призывы берутся из Codex по уровню. */
export class LoreData extends BaseItemData {
  static defineSchema() {
    return { ...super.defineSchema(), key: str(), value: int(1, 0, 5) };
  }
}

/** Путь магии крови (Тауматургия, Некромантия, Колдовство, Чародейство Ассамитов). */
export class BloodPathData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      discipline: str("thaumaturgy"),
      value: int(1, 0, 5),
      primary: new BooleanField({ initial: false })
    };
  }
}

export class RitualData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      discipline: str("thaumaturgy"),
      level: int(1, 1, 10),
      roll: rollField(),
      // разделы справочника (data/ritual-text.mjs): description — «Описание», дальше компоненты, эффект, прочие разделы
      components: new HTMLField({ required: true, blank: true, initial: "" }),
      effect: new HTMLField({ required: true, blank: true, initial: "" }),
      notes: new ArrayField(new SchemaField({ title: str(), html: new HTMLField({ required: true, blank: true, initial: "" }) })),
      ref: str()                         // «Источник» справочника: книга и страница
    };
  }
}

/** Ритуал падших (Players Guide, гл. 6; «Дома Падших»): Знания Анкиды и Маду, цена, время, условия, бросок эффекта. */
export class DemonRitualData extends BaseItemData {
  static defineSchema() {
    const loreRef = () => new SchemaField({ key: str(), level: int(1, 1, 5) });
    return {
      ...super.defineSchema(),
      house: str(),                      // ключ Дома; "bastion" — ритуал бастиона, "earthbound" — Привязанных
      primary: loreRef(),
      secondary: new ArrayField(loreRef()),
      cost: int(0, 0),                   // начальная стоимость в опыте
      time: str(), limits: str(),
      roll: rollField(),                 // бросок эффекта после удачного хода ритуала
      rollText: str(),                   // бросок, как в книге («Обаяние + Лидерство», «Вера»)
      high: str(), variants: str(),      // эффект высокой Муки, варианты
      page: int(0, 0)
    };
  }
}

/** Реликвия падших: улучшенная, зачарованная, демоническая или древняя вещь; Знания мастера и система. */
// Чудо мага (M20, гл. 9; Book of Secrets): Талисман и Устройство — со своим Арете и запасом Квинтэссенции,
// Периапт — вместилище (5 Квинтэссенции за точку), Безделушка — одна функция, Фетиш — дух в предмете, Амулет — одноразовый.
export class WonderData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      kind: str("talisman"),             // talisman | device | trinket | periapt | fetish | artifact | charm | grimoire
      value: int(0, 0, 10),              // точки Факта «Чудо»
      arete: int(0, 0, 10), quintessence: int(0, 0), quintMax: int(0, 0),
      spheres: str(),                    // вложенные Сферы: «Силы 3, Разум 2»
      paradoxPerm: int(0, 0, 10),        // постоянный Парадокс, пока Чудо при владельце
      cost: int(0, 0)                    // цена Факта в очках (по книге)
    };
  }
}

export class RelicData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      kind: str("enchanted"),            // enhanced | enchanted | demonic | ancient | unique
      house: str(),
      lores: new ArrayField(str()),      // ключи Знаний, нужных для изготовления
      use: str(),                        // как пользоваться (активация)
      mechanics: str(),                  // система своими словами
      page: int(0, 0)
    };
  }
}

/** Инфернальное Вложение (V20 Rites of the Blood — 3 опыта, не больше постоянной Воли; старые — книги Шабаша, рейтинг 1–6):
 *  цена применения кровью, Волей, постоянной Волей; бросок, если есть; с кем договор и каким злодеянием скреплён. */
export class InvestmentData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      tier: str("v20"),                  // v20 | sabbat
      rating: int(0, 0, 6), xp: int(3, 0, 99),
      cost: new SchemaField({ blood: int(0, 0, 10), willpower: int(0, 0, 10), willpowerPerm: int(0, 0, 10) }),
      costNote: str(),
      roll: rollField(),
      pact: str(), deed: str()
    };
  }
}

/** Записанная сила: своя или перенесённая из старой системы. Показывается в карточке Дисциплины. */
/** Призыв падшего (тип lorePower): Знание, круг, бросок; описание — эффект и высокая Мука. Как сила Дисциплины у вампиров. */
export class LorePowerData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      lore: str(),                       // ключ Знания (data/demon.json, data/demon-earthbound.json)
      level: int(1, 0, 5),
      page: int(0, 0, 999),
      roll: rollField()
    };
  }
}

export class PowerData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      discipline: str(),                 // ключ Дисциплины; пусто — «прочие силы»
      path: str(),                       // имя пути магии крови, если сила пути
      level: int(1, 0, 10),
      roll: rollField()
    };
  }
}

export class BackgroundData extends BaseItemData {
  static defineSchema() {
    return { ...super.defineSchema(), value: int(1, 0, 10) };
  }
}

export class MeritData extends BaseItemData {
  static defineSchema() {
    // clan / sect — ключ клана (data/clans.json) или секты, если черта клановая или сектантская; у общих — ""
    return { ...super.defineSchema(), cost: int(1, 0, 10), category: str("physical"), clan: str(), sect: str() };
  }
}

export class DerangementData extends BaseItemData {
  static defineSchema() {
    return { ...super.defineSchema(), permanent: new BooleanField({ initial: false }) };
  }
}

/**
 * Вещь Подземного мира (Wraith 20, гл. 12; Book of Oblivion — душековка): kind — relic (из мира живых), artifact, skin
 * (кожаный Артефакт), spectre (Артефакт Спектров), forged (выкованная душа); rating — рейтинг Фона Реликвии/Артефакта;
 * pathos — цена пробуждения; crystal — Пафос в кристалле мягкого огня; alloy — сплав (stygian, necropolis, ashiron, adamas);
 * crack — трещина; style — стиль кузнеца; rough — «грубая работа» (до Отделки: механика −1 или +2 к сложности).
 */
const ghostItem = () => new SchemaField({ kind: str(""), rating: int(0, 0, 5), pathos: int(0, 0, 10), crystal: int(0, 0, 50),
  alloy: str(""), crack: str(""), style: str(""), maker: str(""), rough: new BooleanField({ initial: false }) });
/**
 * Артефакт Тремер (apps/thaum-workshop.mjs, data/thaum-artifacts.json): kind — talisman | phylactery | ritual | spontaneous;
 * recipe — ключ рецепта; charges/chargesMax — заряды (0/0 — без зарядов); lasts — срок словами; makerId — id создателя
 * (талисман работает только у него); held — талисман в руке (у оружия — «в руке» = equipped).
 */
const thaumItem = () => new SchemaField({ kind: str(""), recipe: str(""), level: int(0, 0, 10), charges: int(0, 0, 99), chargesMax: int(0, 0, 99),
  lasts: str(""), maker: str(""), makerId: str(""), sigil: str(""), origin: str(""), held: new BooleanField({ initial: false }) });
/** Губительный урон сплава (стигийская сталь, адамас; Book of Oblivion, «Alloys»). */
const AGGRAVATED_ALLOYS = ["stygian", "adamas"];

export class WeaponData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      kind: str("melee"),                       // brawl | melee | firearms | thrown
      damage: int(1, -3, 20),                   // урон: число костей или бонус к Силе (Рога водяного — Сила −1)
      strength: new BooleanField({ initial: true }), // урон = Сила + damage
      damageType: str("lethal"),
      difficulty: int(6, 2, 10),
      pierce: int(0, 0, 10),                    // пробитие брони: столько точек брони не учитывается (DA, Victorian Age)
      silver: new BooleanField({ initial: false }), // серебро: Гару вне породной формы — губительный без поглощения (W20, гл. 6)
      range: str(), rate: str(), clip: str(), concealment: str(),
      equipped: new BooleanField({ initial: true }),
      ghost: ghostItem(), thaum: thaumItem()
    };
  }

  prepareDerivedData() {
    // оружие из стигийской стали или адамаса бьёт губительным уроном («грубая работа» — меткой на листе: урон −1, сам не меняется)
    if (AGGRAVATED_ALLOYS.includes(this.ghost?.alloy)) this.damageType = "aggravated";
  }
}

export class ArmorData extends BaseItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      rating: int(1, 0, 10),
      penalty: int(0, 0, 10),
      equipped: new BooleanField({ initial: true }),
      ghost: ghostItem(), thaum: thaumItem()
    };
  }

}

export class GearData extends BaseItemData {
  static defineSchema() {
    return { ...super.defineSchema(), quantity: int(1, 0), ghost: ghostItem(), thaum: thaumItem() };
  }
}
