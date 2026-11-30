# tools/werewolf_text.py
# Тексты Даров и ритуалов оборотней — в том же виде, что у вампиров (tools/text_structure.py, data/rituals-text.json):
#   · Дар: «Описание» (что Дар делает и как это выглядит; кто учит) и «Система» (цена, бросок, сроки, ограничения);
#   · ритуал: строка «Уровень · вид · бросок · источник», вступление и разделы «Компоненты и проведение», «Эффект и механика»,
#     при нужде «Правила и ограничения» и «Последствия неудачи».
# Описания пишутся вручную в tools/sources/werewolf/texts.json («gifts»: {ключ: {"desc": …, "sys"?: …}},
# «rites»: {ключ: {"intro", "comp", "effect", "rules"?, "fail"?}}; **жирный** как в справочнике). Где описания нет —
# текст Дара не трогается (автоматическое деление пересказа давало в «Описании» обрывки условий — отказались).
# Механика — из пересказа справочника (data/werewolf.json, tools/werewolf_data.py и tools/werewolf_da.py); повторный запуск
# берёт её из готового раздела «Система», так что правка texts.json и пересборка безопасны.
# Запуск:  python -I tools/werewolf_text.py   (вызывают и werewolf_data.build, и tools/werewolf_da.py)

import html
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, "data", "werewolf.json")
SRC = os.path.join(HERE, "sources", "werewolf", "texts.json")

DESC_H, SYS_H = '<h4 class="r-sec">Описание</h4>', '<h4 class="r-sec">Система</h4>'
RITE_H = lambda t: f'<h4 class="r-rite-h">{t}</h4>'
SEC = re.compile(r'<h4[^>]*>\s*Описание\s*</h4>([\s\S]*?)<h4[^>]*>\s*Система\s*</h4>([\s\S]*)$')
# фраза с механикой: числа, затраты, броски, сроки, урон
MECH = re.compile(r"\d|<strong>|бросок|бросает|сложн|Гнозис|Ярост|Вол[ьяиюе]\b|кубик|успех|\bход|сцен|урон|уровн|Слав[аыу]|Чест|Мудрост|\+|постоянн", re.I)
SENT = re.compile(r"(?<=[.!?…»])\s+(?=[А-ЯЁA-Z«(<])")
# ритуал: «ур. N.» / «уровень N,» в начале пересказа справочника
RITE_LVL = re.compile(r"^\s*<p>\s*(?:ур\.|уровень)\s*\d+[.,;:]?\s*(?:Гнозис\s*\d+[.,;:]?\s*)?", re.I)


def md(s):
    s = html.escape(s or "", quote=False)
    s = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"(?<!\*)\*(?!\s)(.+?)(?<!\s)\*(?!\*)", r"<em>\1</em>", s)
    return s


def paras(s):
    """Текст из texts.json → абзацы: пустая строка — новый абзац; уже готовый html пропускается как есть."""
    s = (s or "").strip()
    if not s:
        return ""
    if s.startswith("<"):
        return s
    return "".join(f"<p>{md(p.strip())}</p>" for p in re.split(r"\n\s*\n", s) if p.strip())


def mech_of(g):
    """Механика Дара: раздел «Система», если текст уже разложен, иначе весь пересказ."""
    m = SEC.search(g.get("text") or "")
    return m.group(2).strip() if m else (g.get("text") or "").strip()


def split_gift(g):
    """(описательное начало, остальное) — описательные фразы в начале первого абзаца, без механики."""
    mech = mech_of(g)
    m = re.match(r"^<p>([\s\S]*?)</p>([\s\S]*)$", mech)
    if not m:
        return "", mech
    first, rest = m.group(1), m.group(2)
    sents = SENT.split(first)
    lead = []
    for s in sents:
        if MECH.search(s):
            break
        lead.append(s)
    if not lead or len(lead) == len(sents) and not rest.strip():
        return "", mech                                    # всё описательное, механики нет — не делить
    tail = " ".join(sents[len(lead):]).strip()
    return " ".join(lead).strip(), (f"<p>{tail}</p>" if tail else "") + rest


def teacher_line(g):
    t = (g.get("teacher") or "").strip().rstrip(".")
    return f'<p class="r-gift-teach"><strong>Кто учит:</strong> {html.escape(t, quote=False)}.</p>' if t else ""


def fix_meta(g):
    """Огрехи разбора справочника (tools/werewolf_data.py): механика, застрявшая в «кто учит» после «сл.» (Корвы:
    «…Первобытный инстинкт сл» + «7: …»), и «Ур. N, учитель.» в начале текста при пустом учителе (Дары Фера и Хэнгэёкаев)."""
    t, teach = g.get("text") or "", (g.get("teacher") or "").strip()
    if ";" in teach and re.search(r"\sсл$", teach):
        m = re.match(r"^<p>(\d+(?:\s*\+\s*[^:—]+?)?)\s*([:,.—])\s*", t)
        if m:
            who, mech = teach.split(";", 1)
            mech = re.sub(r"\s+сл$", "", mech.strip())
            sep = ":" if m.group(2) == "—" else m.group(2)
            g["teacher"], g["text"] = who.strip(), f"<p>{mech} (сложность {m.group(1)}){sep} " + t[m.end():]
            return
    if re.match(r"^Как\b", teach):                       # «Как Касание Матери, но…» — пересказ механики, а не учитель
        g["teacher"] = teach = ""
    m = re.match(r"^<p>Ур\.\s*(\d+)(?:,\s*([^.]+?))?\.\s*", t)
    if m and not teach:
        g["level"] = int(m.group(1))
        if m.group(2) and not re.match(r"^(как|учит)", m.group(2), re.I):
            g["teacher"] = m.group(2)[:1].upper() + m.group(2)[1:]
            rest = t[m.end():]
        else:                                             # «Ур. 3, как Благосклонность элементаля; …» — это уже механика
            rest = re.sub(r"^<p>Ур\.\s*\d+,?\s*", "", t)
        g["text"] = "<p>" + (rest[:1].upper() + rest[1:] if rest else "")


def build_gift(g, src):
    """«Описание» — из texts.json (пишется вручную), «Система» — механика пересказа (или своя, если задана)."""
    s = src.get(g["key"]) or {}
    if not s.get("desc"):
        return None
    sys_html = paras(s["sys"]) if s.get("sys") else mech_of(g)
    return f"{DESC_H}{paras(s['desc'])}{teacher_line(g)}{SYS_H}{sys_html}"


# стандартный бросок по виду ритуала (W20, гл. 4, таблица; тот же — в module/apps/werewolf.mjs → RITE_ROLL)
STD_ROLL = {"accord": "Обаяние + Ритуалы, сложность 7", "caern": "по ритуалу, сложность 7 (кубиков не больше Гнозиса ведущего)",
            "death": "Обаяние + Ритуалы, сложность 8 − Ранг почитаемого Гару", "mystic": "Смекалка + Ритуалы, сложность 7",
            "punishment": "Обаяние + Ритуалы, сложность 7", "renown": "Обаяние + Ритуалы, сложность 6",
            "seasonal": "Выносливость + Ритуалы, сложность 8 − уровень каэрна", "minor": "без броска"}
OWN_ROLL = re.compile(r"\*\*[А-ЯЁ][а-яё ]+ \+ [А-ЯЁ]|[Бб]роска нет|[Бб]росок \*\*|\*\*Восприятие|\*\*Смекалка")


def rite_meta(r, label, src=None):
    bits = [f"<strong>{'Уровень ' + str(r['level']) if r.get('level') else 'Малый ритуал'}</strong>"]
    if r.get("kindName") and r.get("level"):
        bits.append(r["kindName"][:1].upper() + r["kindName"][1:])
    roll = r.get("roll")
    effect = " ".join((src or {}).get(k) or "" for k in ("effect", "comp"))
    if roll and roll.get("trait1"):
        pool = " + ".join(label(t) for t in (roll["trait1"], roll.get("trait2")) if t)
        bits.append(f"Бросок: {pool}" + ("" if roll.get("byTarget") else f", сложность {roll.get('difficulty', 6)}"))
    elif not OWN_ROLL.search(effect) and r.get("kind") in STD_ROLL:
        std = STD_ROLL[r["kind"]]
        if "ложность" in effect:                        # сложность задана в самом ритуале — в строке только пул
            std = std.split(", сложность")[0]
        bits.append(f"Бросок: {std}" if r["kind"] != "minor" else "Без броска")
    bits.append(f"Источник: {r.get('source') or 'W20'}")
    return f'<p class="r-ritual-meta">{" · ".join(bits)}</p>'


def build_rite(r, src, label):
    s = src.get(r["key"])
    if not s:
        return None
    out = [rite_meta(r, label, s), paras(s.get("intro"))]
    for key, title in (("comp", "Компоненты и проведение"), ("effect", "Эффект и механика"), ("rules", "Правила и ограничения"),
                       ("fail", "Последствия неудачи")):
        if s.get(key):
            out.append(RITE_H(title) + paras(s[key]))
    return "".join(out)


def trait_labels():
    """Подписи черт для строки броска: из lang/ru.json (Атрибуты и Способности) и Ярость/Гнозис/Воля."""
    try:
        with open(os.path.join(ROOT, "lang", "ru.json"), encoding="utf-8") as f:
            ru = json.load(f)["VTM20"]
    except Exception:
        ru = {}
    attr, abil = ru.get("Attr", {}) or ru.get("Attribute", {}), ru.get("Abil", {})
    fixed = {"werewolf.rage": "Ярость", "werewolf.gnosis": "Гнозис", "willpower.permanent": "Воля"}

    def label(t):
        if t in fixed:
            return fixed[t]
        group, key = (t.split(".") + [""])[:2]
        return (attr if group == "attributes" else abil).get(key) or key
    return label


# ритуалы Родни (W20 Kinfolk), у которых сборщик не нашёл английского имени: ключ пустой или «kinfolk-»
# (в справочнике «Обряд приветствия (рождение)» — в скобках повод, сборщик принял его за английское имя)
KIN_RITES = {"Обряд приветствия": ("kinfolk-rite-of-welcome", "Rite of Welcome", "Обряд приветствия (рождение)"),
             "Клятва союза": ("kinfolk-oath-of-union", "Oath of Union", "Клятва союза (брак)"),
             "Поминки": ("kinfolk-wake", "Wake", "Поминки (смерть)")}


def fix_rites(rites):
    """Ключи ритуалов Родни без английских имён — по названию; запись «Ритуалы» (Способность Родни, не ритуал) — прочь."""
    out = []
    for r in rites:
        if r.get("key") == "rituals":
            continue
        if r.get("name") in KIN_RITES and (not r.get("key") or r["key"].endswith("-")):
            r["key"], r["en"], r["name"] = KIN_RITES[r["name"]]
        out.append(r)
    rites[:] = out


def apply(data, src=None):
    """Разложить тексты Даров и ритуалов в data (на месте); вернуть счётчики."""
    if src is None:
        with open(SRC, encoding="utf-8") as f:
            src = json.load(f)
    label = trait_labels()
    n = {"gifts": 0, "giftsLeft": 0, "rites": 0, "ritesLeft": 0}
    da = data.get("darkAges") or {}
    for g in (data.get("gifts") or []) + (da.get("newGifts") or []):
        if not SEC.search(g.get("text") or ""):
            fix_meta(g)
        h = build_gift(g, src.get("gifts", {}))
        if h:
            g["text"] = h
            n["gifts"] += 1
        else:
            n["giftsLeft"] += 1
    fix_rites(data.setdefault("rites", []))
    for r in (data.get("rites") or []) + (da.get("newRites") or []):
        h = build_rite(r, src.get("rites", {}), label)
        if h:
            r["text"] = h
            n["rites"] += 1
        else:
            n["ritesLeft"] += 1
    return n


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    with open(OUT, encoding="utf-8") as f:
        data = json.load(f)
    n = apply(data)
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    print(n)
