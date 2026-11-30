# tools/fonts_woff2.py — шрифты TTF → WOFF2 с нужными знаками (tools/sources/fonts/*.ttf → fonts/*.woff2).
# Зачем: Forum, Prata и три начертания Old Standard лежали в TTF — ~1,2 МБ на каждый вход в мир. WOFF2 сжимает их
# brotli, а подмножество выкидывает алфавиты, которых в системе нет (вьетнамский, полный греческий политонический и т. п.).
# Оставляем: латиницу с расширениями, ударения (комбинируемые знаки), греческий, кириллицу целиком (в т. ч. ѣ, і, ѳ, ѵ),
# знаки препинания, валюты, «№», стрелки, математику, геометрические фигуры и разные значки; хинтинг и все OpenType-
# возможности (лигатуры, кернинг, старинные цифры) — как были. Знака нет в подмножестве — браузер берёт следующий шрифт
# стека. Исходные TTF — tools/sources/fonts (в Foundry и релиз не уходят), пересборка:
#   PYTHONPATH=D:/ClaudeData/pylibs python tools/fonts_woff2.py   (нужны fonttools и brotli)
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
FONTS = ["Forum", "Prata-Regular", "OldStandard-Regular", "OldStandard-Italic", "OldStandard-Bold"]
RANGES = [
    (0x0000, 0x024F),   # латиница, Latin-1, расширенная A и B
    (0x0250, 0x02FF),   # МФА и модификаторы (ˈ, ˌ …)
    (0x0300, 0x036F),   # комбинируемые знаки — ударения
    (0x0370, 0x03FF),   # греческий
    (0x0400, 0x052F),   # кириллица и дополнение
    (0x1E00, 0x1EFF),   # расширенная латиница
    (0x2000, 0x206F),   # пунктуация (тире, кавычки, многоточие, †, ‡, ‰)
    (0x2070, 0x209F),   # верхние и нижние индексы
    (0x20A0, 0x20CF),   # валюты
    (0x2100, 0x218F),   # буквоподобные (№, ™, ℓ), числовые формы (⅓, Ⅻ)
    (0x2190, 0x23FF),   # стрелки, математика, технические
    (0x2460, 0x27BF),   # обведённые цифры, рамки, фигуры, значки, дингбаты
    (0x2DE0, 0x2DFF),   # кириллица, расширение A (титла)
    (0xA640, 0xA69F),   # кириллица, расширение B (Ꙍ, ꙋ — церковнославянские)
    (0xFB00, 0xFB06),   # лигатуры ff, fi, fl
]
UNICODES = [u for a, b in RANGES for u in range(a, b + 1)]

opts = subset.Options()
opts.flavor = "woff2"
opts.layout_features = ["*"]
opts.hinting = True
opts.name_IDs = ["*"]
opts.name_languages = ["*"]
opts.notdef_outline = True
opts.glyph_names = False
opts.legacy_kern = True
opts.drop_tables = []

for name in FONTS:
    src, out = ROOT / "tools/sources/fonts" / f"{name}.ttf", ROOT / "fonts" / f"{name}.woff2"
    font = TTFont(src)
    had = set(font.getBestCmap())
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=UNICODES)
    sub.subset(font)
    kept = set(font.getBestCmap())
    font.flavor = "woff2"
    font.save(out)
    lost = sorted(had - kept)
    print(f"{out.relative_to(ROOT)}: {src.stat().st_size // 1024} → {out.stat().st_size // 1024} КБ; знаков {len(had)} → {len(kept)}"
          + (f"; выброшены {len(lost)}: " + "".join(chr(u) for u in lost[:40]) if lost else ""))
