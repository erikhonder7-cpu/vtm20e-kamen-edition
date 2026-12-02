// module/data/gm-screen.mjs
// Справочные таблицы Ширмы Рассказчика (V20 и Тёмные века 1242). Двуязычные через tr(ru, en).

import { tr } from "./i18n-data.mjs";

/** Быстрые пресеты для кнопки «Запросить бросок у стола». */
export function gmPromptPresets() {
  return [
    { key: "notice",  icon: "fa-eye",                t1: "attributes.perception", t2: "abilities.alertness", diff: 6, label: tr("Заметить", "Spot / Notice") },
    { key: "reflex",  icon: "fa-bolt",               t1: "attributes.wits",       t2: "abilities.alertness", diff: 6, label: tr("Реакция", "Quick Reflexes") },
    { key: "empathy", icon: "fa-masks-theater",      t1: "attributes.perception", t2: "abilities.empathy",   diff: 6, label: tr("Почуять ложь", "Sense Motive") },
    { key: "occult",  icon: "fa-book-skull",         t1: "attributes.intelligence", t2: "abilities.occult",  diff: 6, label: tr("Оккультизм", "Occult Lore") },
    { key: "will",    icon: "fa-brain",              t1: "willpower.permanent",   t2: "",                    diff: 6, label: tr("Устоять Волей", "Resist (Willpower)") },
    { key: "courage", icon: "fa-fire-flame-curved",  t1: "virtues.courage",       t2: "",                    diff: 6, label: tr("Смелость / Ротшрек", "Courage / Rötschreck") }
  ];
}

/** Справочные таблицы Ширмы. При darkAges = true таблицы Тёмных веков идут первыми и выделены. */
export function gmScreenTables(darkAges = false) {
  const daTables = [
    {
      id: "da-roads", era: "darkAges", icon: "fa-compass",
      title: tr("Тёмные века: Дороги, Аура и дневной предел", "Dark Ages: Roads, Aura & Daytime Cap"),
      cols: [tr("Ступень / Правило", "Rating / Rule"), tr("Эффект", "Effect")],
      rows: [
        [tr("Дорога 10", "Road 10"), tr("Аура −2 к сложности связанных проверок", "Aura −2 difficulty on related rolls")],
        [tr("Дорога 8–9", "Road 8–9"), tr("Аура −1 к сложности", "Aura −1 difficulty")],
        [tr("Дорога 4–7", "Road 4–7"), tr("Без поправки Ауры", "No Aura modifier")],
        [tr("Дорога 2–3", "Road 2–3"), tr("Аура +1 к сложности", "Aura +1 difficulty")],
        [tr("Дорога 1", "Road 1"), tr("Аура +2 к сложности; на грани Зверя", "Aura +2 difficulty; verge of Wassail")],
        [tr("Самоконтроль / Инстинкты", "Self-Control / Instinct"), tr("Пул не выше текущего запаса крови и не выше Дороги", "Pool capped by current Blood Pool and Road rating")],
        [tr("Бодрствование днём", "Daytime Activity"), tr("Любой пул вампира ограничен значением Дороги", "Any vampire pool is capped by Road rating")],
        [tr("Смена Дороги / Пути", "Switching Road / Path"), tr("Новая Дорога: 10 успехов Воли (продолж.); путь своей Дороги: 5 успехов", "New Road: 10 extended Willpower successes; branch Path: 5 successes")]
      ]
    },
    {
      id: "da-lines", era: "darkAges", icon: "fa-crown",
      title: tr("Тёмные века: Инквизитор, Fae, Привязанные, Маги 1242", "Dark Ages: Inquisitor, Fae, Earthbound, 1242 Mages"),
      cols: [tr("Линейка", "Line"), tr("Ключевые правила 1242", "Core 1242 Rules")],
      rows: [
        [tr("Инквизитор", "DA: Inquisitor"), tr("Благочестие вместо Человечности; Чёрствость даёт +2 к сложности Эмпатии; риск Убеждённостью 1/сцену", "Piety instead of Humanity; Callousness +2 diff to Empathy; risk Conviction 1/scene")],
        [tr("Dark Ages: Fae", "Dark Ages: Fae"), tr("Мгла (макс. 10) и Плетение; холодное железо — губительный урон; Отзвук свидетелей: 10 куб., сложность 7 (−черты/свидетели)", "Mists (max 10) & Weaving; cold iron deals aggravated; Witness Echo: 10 dice diff 7")],
        [tr("Привязанные (Earthbound)", "Earthbound"), tr("Падших в 1242 нет; постоянная Мука 10, опора на Реликварий и Культ, Завладение смертными", "No Fallen in 1242; permanent Torment 10, Reliquary & Cult reliance, mortal Possession")],
        [tr("Маги 1242", "DA: Mage"), tr("9 Содружеств (Гермес, Голоса Мессии, Древняя Вера, Вальдаэрмены, Каменщики…), без Технократии; Бич вместо техно-Парадокса", "9 Fellowships (Hermes, Messianic Voices, Old Faith, Valdaermen, Craftmasons…), no Technocracy; Scourge")],
        [tr("Оборотни и Призраки 1242", "DA: Werewolf & Wraith"), tr("Стражи Людей и Белые Ревуны, дары DA:W; в Стигии Гильдии открыты и могущественны", "Warders of Men & White Howlers, DA:W Gifts; Stygian Guilds remain open & powerful")]
      ]
    },
    {
      id: "da-combat", era: "darkAges", icon: "fa-chess-knight",
      title: tr("Средневековый бой: доспехи, стрелы и верховая езда", "Medieval Combat: Armor, Arrows & Mounted"),
      cols: [tr("Ситуация", "Situation"), tr("Правило", "Rule")],
      rows: [
        [tr("Стрелы и болты по вампиру", "Arrows & Bolts vs Vampire"), tr("В V20 DA наносят тяжёлый урон (не делятся как пули V20)", "Deal lethal damage in V20 DA (unlike V20 bullets)")],
        [tr("Верховой бой", "Mounted Combat"), tr("Пул атаки в седле ограничен Верховой ездой; с наскока с копьём +урон", "Mounted attack pool capped by Ride; lance charge grants bonus damage")],
        [tr("Тяжёлая броня", "Heavy Armor"), tr("Кольчуга 3 (−1 Ловк.), латы 4–5 (−2…−3 Ловк.); бронебойность режет прочность брони", "Chainmail 3 (−1 Dex), plate 4–5 (−2…−3 Dex); piercing reduces armor soak")],
        [tr("Воинская выучка", "Martial Ability"), tr("1 приём за каждую точку Драки, Фехтования, Верховой езды или Стрельбы из лука", "1 maneuver per dot of Brawl, Melee, Ride, or Archery")]
      ]
    }
  ];

  const coreTables = [
    {
      id: "diffs", era: "all", icon: "fa-dice-d10",
      title: tr("Сложности и степени успеха", "Difficulties & Degrees of Success"),
      cols: [tr("Сложность / Успехи", "Difficulty / Successes"), tr("Значение", "Meaning")],
      rows: [
        ["3 / 4 / 5", tr("Элементарно / Легко / Просто", "Trivial / Easy / Straightforward")],
        ["6 / 7", tr("Обычная (база) / Затруднительная", "Standard (base) / Challenging")],
        ["8 / 9", tr("Трудная / Крайне трудная", "Difficult / Extremely difficult")],
        [tr("1 / 2 / 3 / 4 / 5+ усп.", "1 / 2 / 3 / 4 / 5+ succ."), tr("Едва / Умеренно / Полный / Исключительный / Феноменальный", "Marginal / Moderate / Complete / Exceptional / Phenomenal")],
        [tr("Несколько действий (V20)", "Multiple Actions (V20)"), tr("1-е действие −N куб., 2-е −(N+1), 3-е −(N+2)… (Стремительность без штрафа)", "1st action −N dice, 2nd −(N+1), 3rd −(N+2)… (Celerity has no penalty)")]
      ]
    },
    {
      id: "combat", era: "all", icon: "fa-khanda",
      title: tr("Бой, ранения и прицельные удары", "Combat, Wounds & Called Shots"),
      cols: [tr("Ситуация", "Situation"), tr("Модификатор", "Modifier")],
      rows: [
        [tr("Фланг / Тыл / Цель в захвате", "Flank / Rear / Held Target"), tr("+1 куб / +2 куба / +2 куба к атаке", "+1 die / +2 dice / +2 dice to attack")],
        [tr("Вслепую / В упор / Дальняя", "Blind / Point-Blank / Long"), tr("+2 к сложности / сложность 4 / сложность 8", "+2 diff / diff 4 / diff 8")],
        [tr("Прицел: рука / голова / сердце", "Called: Limb / Head / Heart"), tr("+1 / +2 (+1 ур.) / +3 к сложности (кол: 3+ ур. в сердце)", "+1 diff / +2 diff (+1 dmg) / +3 diff (stake: 3+ dmg)")],
        [tr("Штрафы ран", "Wound Penalties"), tr("Ушиб 0 · Ранен −1 · Тяж. −1 · Изранен −2 · Изувечен −2 · Искалечен −5", "Bruised 0 · Hurt −1 · Injured −1 · Wounded −2 · Mauled −2 · Crippled −5")],
        [tr("Ошеломление (Stun)", "Stun Threshold"), tr("За удар получено > Выносливость (+2 для сверхъестественных) → пропуск хода", "Damage > Stamina (+2 supernatural) in one hit → lose next turn")]
      ]
    },
    {
      id: "frenzy", era: "all", icon: "fa-fire",
      title: tr("Безумие, Ротшрек, Огонь и Солнце", "Frenzy, Rötschreck, Fire & Sunlight"),
      cols: [tr("Раздражитель / Источник", "Provocation / Source"), tr("Сложность / Урон", "Difficulty / Damage")],
      rows: [
        [tr("Запах крови (голоден) / Унижение", "Smell of blood (hungry) / Humiliation"), tr("Безумие: сложность 3–4 / 5–6", "Frenzy: diff 3–4 / diff 5–6")],
        [tr("Угроза жизни / Вкус крови при голоде", "Life-threatening / Taste of blood"), tr("Безумие: сложность 7 / 8–9", "Frenzy: diff 7 / diff 8–9")],
        [tr("Факел / Костёр / Пожар", "Torch / Bonfire / Inferno"), tr("Ротшрек: сложность 5 / 7 / 9 · Прочность: сложность 3 / 5 / 7 (1–3 губит./ход)", "Rötschreck 5 / 7 / 9 · Soak 3 / 5 / 7 (1–3 agg/turn)")],
        [tr("Солнце: тучи / прямое", "Sunlight: Overcast / Direct"), tr("Ротшрек: сложность 6 / 9 · Прочность: сложность 5 / 9 (1–3 губит./ход, только Стойкость)", "Rötschreck 6 / 9 · Soak 5 / 9 (1–3 agg/turn, Fortitude only)")]
      ]
    }
  ];

  return darkAges ? [...daTables, ...coreTables] : [...coreTables, ...daTables];
}
