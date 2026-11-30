# tools/werewolf_da.py
# Оборотни Тёмных веков (Dark Ages: Werewolf) — из справочника books/Мир Тьмы/Оборотни/_справочник/DA_Werewolf
# (01 — породы, аугурии, племена; 02 — Дары; 03 — ритуалы). Пишет блок darkAges в data/werewolf.json (зовётся из werewolf_data.build):
#   · breeds / auspices — что в эпохе иначе: стартовые Дары, начальная Слава (у Ахроуна 3 Славы), заметки породы;
#   · tribes — десять племён эпохи целиком (Фенрир — ключ getOfFenris, Хранители Людей — wardersOfMen) и Танцоры Чёрной Спирали из W20;
#   · gifts — {ключ Дара W20: группы эпохи} для Даров «как в W20»; newGifts — новые Дары эпохи целиком;
#   · rites — ключи ритуалов W20, известных в эпохе; newRites — новые ритуалы целиком.
# Механика Даров «как в W20» — из W20 (правило системы), в DA:W она по Revised.

import os
import re

import sys as _sys
_sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import werewolf_data as W  # noqa: E402

REF = os.path.join(os.path.dirname(W.REF), "DA_Werewolf")
BOOK = "Dark Ages: Werewolf"
BREEDS = {"Homid": "homid", "Metis": "metis", "Lupus": "lupus"}
AUSPICES = {"Ragabash": "ragabash", "Theurge": "theurge", "Philodox": "philodox", "Galliard": "galliard", "Ahroun": "ahroun"}
TRIBES = {"Black Furies": "blackFuries", "Bone Gnawers": "boneGnawers", "Children of Gaia": "childrenOfGaia", "Fenrir": "getOfFenris",
          "Fianna": "fianna", "Red Talons": "redTalons", "Shadow Lords": "shadowLords", "Silent Striders": "silentStriders",
          "Silver Fangs": "silverFangs", "Warders of Men": "wardersOfMen"}
ICONS = {"wardersOfMen": "fa-chess-rook"}
# Ограничения Фактов биографии (гл. 2, сводка гл. 3) — для проверок мастера: ban — нельзя, min — не меньше, double — вдвое дороже.
# beast — только среди волков и зверей (у Красных Когтей Связи и Родня — не люди): мастер просит это отметить и пишет на Факт.
BG_RULES = {"boneGnawers": {"ban": ["Чистая кровь", "Ресурсы"]}, "getOfFenris": {"ban": ["Связи"]},
            "redTalons": {"ban": ["Ресурсы", "Союзники"], "beast": ["Связи", "Родня"]}, "shadowLords": {"ban": ["Союзники", "Наставник"]},
            "silentStriders": {"ban": ["Предки", "Ресурсы"]}, "silverFangs": {"min": {"Чистая кровь": 3}},
            "wardersOfMen": {"double": ["Чистая кровь", "Предки"]}}
# Лупус: эти Способности — только за бонусные очки (в книге ещё Лингвистика и Наука — в V20 Dark Ages их нет)
ABIL_BAN = {"lupus": ["etiquette", "law", "medicine", "politics"]}
RENOWN = {"ahroun": [3, 0, 0]}          # Слава, Честь, Мудрость: у Ахроуна Тёмных веков — 3 Славы
CORE = {"breed", "auspice", "tribe"}
cap = lambda s: s[:1].upper() + s[1:]
norm = lambda s: re.sub(r"[^a-z]", "", s.lower())


def read(name):
    with open(os.path.join(REF, name), encoding="utf-8") as f:
        return f.read()


def group_of(en):
    for table, kind in ((BREEDS, "breed"), (AUSPICES, "auspice"), (TRIBES, "tribe")):
        if en in table:
            return {"kind": kind, "key": table[en]}
    return None


def by_en_index(gifts):
    """Английское название → Дар Гару W20 (при совпадении названий у Фера — Дар с группой породы, аугурии или племени)."""
    out = {}
    for g in gifts:
        k = norm(g["en"])
        mine = any(x["kind"] in CORE for x in g["groups"])
        if k not in out or (mine and not any(x["kind"] in CORE for x in out[k]["groups"])):
            out[k] = g
    return out


def parse_gifts(core_gifts):
    idx = by_en_index(core_gifts)
    shared, new, keys = {}, {}, {g["key"] for g in core_gifts}
    group, level = None, 0
    for e in W.entries(read("02_Дары.md").splitlines(True)):
        if "head" in e:
            h2, lv = W.HEAD2.match(e["head"]), W.LEVEL.match(e["head"])
            if h2:
                group, level = group_of(h2.group(2)), 0
            elif e["head"].startswith("## "):
                group, level = None, 0
            if lv:
                level = int(lv.group(1))
            continue
        if not group or not level:
            continue
        body = " ".join(e["body"])
        if body.startswith("как в W20"):
            g = idx[norm(e["en"])]
            lst = shared.setdefault(g["key"], [])
            if group not in lst:
                lst.append(group)
            continue
        key = re.sub(r"[^a-z0-9]+", "-", e["en"].lower()).strip("-")
        if key in keys:
            key = "da-" + key
        g = new.get(key)
        if g:
            if group not in g["groups"]:
                g["groups"].append(group)
            continue
        teacher, _, mech = body.partition(". ")
        new[key] = {"key": key, "name": e["name"], "en": e["en"], "level": level, "groups": [group], "teacher": cap(re.sub(r"^(Учит|Учат)\s+", "", teacher.strip())),
                    "roll": W.roll_of(mech), "cost": W.cost_of(mech), "text": f"<p>{W.md_inline(mech)}</p>", "source": BOOK, "era": "darkAges",
                    "img": W.IMG["gift"].get(group["kind"], W.IMG["gift"]["tribe"])}
    out = sorted(new.values(), key=lambda g: (g["level"], g["name"]))
    W.fill_rolls(out)
    return shared, out


def parse_rites(core_rites):
    idx = {norm(r["en"]): r for r in core_rites}
    keys, new, kind, kind_name = [], [], None, ""
    for e in W.entries(read("03_Ритуалы.md").splitlines(True)):
        if "head" in e:
            h2 = W.HEAD2.match(e["head"])
            kind, kind_name = (W.RITE_KIND.get(h2.group(2)), h2.group(1)) if h2 else (None, "")
            continue
        if not kind:
            continue
        body = " ".join(e["body"])
        if body.startswith("как в W20"):
            keys.append(idx[norm(e["en"])]["key"])
            continue
        m = re.match(r"ур\.\s*(\d+)\.\s*", body)
        level = int(m.group(1)) if m else 0
        text = body[m.end():] if m else re.sub(r"^малый ритуал\.\s*", "", body)
        key = re.sub(r"[^a-z0-9]+", "-", e["en"].lower()).strip("-")
        new.append({"key": key, "name": e["name"], "en": e["en"], "kind": kind, "kindName": kind_name, "level": level, "gnosis": 0,
                    "roll": W.roll_of(text), "text": f"<p>{W.md_inline(text)}</p>", "img": W.IMG["rite"], "source": BOOK, "era": "darkAges"})
    return keys, new


def parse_core(core_gifts, new_gifts, w20_tribes):
    text = read("01_Создание_породы_аугурии_племена.md")
    idx = by_en_index(core_gifts + new_gifts)

    def gift_keys(cell):
        return [idx[norm(n)]["key"] for n in W.split_names(cell) if norm(n) in idx]

    def missing(cell):
        return [n for n in W.split_names(cell) if norm(n) not in idx]

    bad = []
    breeds = []
    for c in W.table_rows(text, "Breeds"):
        ru, en, _ = W.ru_en(c[0])
        bad += missing(c[2])
        breeds.append({"key": BREEDS[en], "startGifts": gift_keys(c[2]), "abilBan": ABIL_BAN.get(BREEDS[en], []), "notes": W.md_inline(c[3]).replace("&lt;", "<").replace("&gt;", ">")})
    auspices = []
    for c in W.table_rows(text, "Auspices"):
        ru, en, _ = W.ru_en(c[0])
        key = AUSPICES[en]
        bad += missing(c[3])
        auspices.append({"key": key, "renown": RENOWN.get(key, W.START_RENOWN.get(key)),
                         "renownText": re.sub(r"<[^>]+>|\*\*", "", c[2]), "startGifts": gift_keys(c[3])})
    w20 = {t["key"]: t for t in w20_tribes}
    tribes = []
    for c in W.table_rows(text, "Tribes"):
        ru, en, _ = W.ru_en(c[0])
        key = TRIBES[en]
        bad += missing(c[4])
        base = w20.get(key, {})
        tribes.append({"key": key, "name": ru, "en": en, "willpower": W.first_int(c[1]), "totem": c[2],
                       "backgrounds": c[3], "startGifts": gift_keys(c[4]), "about": c[5],
                       "icon": ICONS.get(key, base.get("icon", "fa-moon")), "bgRules": BG_RULES.get(key, {})})
    if "blackSpiralDancers" in w20:
        tribes.append(dict(w20["blackSpiralDancers"]))
    if bad:
        raise SystemExit(f"DA_Werewolf/01: не найдены Дары {bad}")
    return breeds, auspices, tribes


def build(core_gifts, core_rites, w20_tribes):
    shared, new_gifts = parse_gifts(core_gifts)
    rites, new_rites = parse_rites(core_rites)
    breeds, auspices, tribes = parse_core(core_gifts, new_gifts, w20_tribes)
    return {"source": BOOK, "breeds": breeds, "auspices": auspices, "tribes": tribes, "gifts": shared, "newGifts": new_gifts,
            "rites": rites, "newRites": new_rites}


if __name__ == "__main__":
    # Сам по себе: вписать блок darkAges в готовый data/werewolf.json, не пересобирая остальное
    # (тексты W20 в нём и в werewolf-rules/books правлены вручную после сборки).
    import json
    import sys
    sys.stdout.reconfigure(encoding="utf-8")
    with open(W.OUT, encoding="utf-8") as f:
        data = json.load(f)
    core = [g for g in data["gifts"] if g.get("era") != "darkAges"]
    data["darkAges"] = build(core, data["rites"], data["tribes"])
    import werewolf_text   # «Описание / Система» Даров и разделы ритуалов (tools/sources/werewolf/texts.json)
    print(werewolf_text.apply(data))
    with open(W.OUT, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    d = data["darkAges"]
    print({"tribes": len(d["tribes"]), "shared": len(d["gifts"]), "newGifts": len(d["newGifts"]), "rites": len(d["rites"]), "newRites": len(d["newRites"])})
