// tools/make_da_silver.mjs — стиль Тёмных веков «Серебро и бордо» (основной) поверх «Золота и крови» (styles/r-dark-ages*.css).
// Основная тема пишется в золоте; отсюда собираются два файла-переопределения — только цветовые свойства, где цвет поменялся:
//   золото (тёплые, зелёного не меньше 60 % красного) → серебро той же яркости с голубоватым отливом;
//   кровь, киноварь, гранат (красные 330°–18°) → холодное бордо (оттенок 350°, чуть темнее и спокойнее).
// Правила действуют, пока не выбрано золото (настройка «Стиль Тёмных веков» → body.r-da-gold):
//   styles/r-dark-ages-silver.css — в системном слое после r-dark-ages.css (system.json);
//   styles/r-dark-ages-ui-silver.css — вне слоя после r-dark-ages-ui.css (ensureStyles в vtm20.mjs).
// CSS разбирает браузер (CSSOM): вложенные @container/@media, сокращённые свойства, списки селекторов.
// Правил основную тему — пересобери:  node tools/make_da_silver.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// файл-переопределение ← источники; base — основные стили листа (не тема эпохи): их кровь и золото перекрашиваются только
// в Тёмных веках, тёмной темой, под :where() — с весом исходного правила, так что правила темы эпохи их перебивают
const PAIRS = [
  ["styles/r-dark-ages-silver.css", [{ src: "styles/r-core.css", base: true }, { src: "styles/r-sheet.css", base: true }, { src: "styles/r-dark-ages.css" }]],
  ["styles/r-dark-ages-ui-silver.css", [{ src: "styles/r-dark-ages-ui.css" }]]
];
const b = await chromium.launch({ channel: "msedge" });
const p = await b.newPage();
for (const [dst, srcs] of PAIRS) {
 let text = "", total = [0, 0];
 for (const { src, base } of srcs) {
  const css = fs.readFileSync(path.join(ROOT, src), "utf8");
  const { out, rules, decls } = await p.evaluate(([css, base]) => {
    // ── цвета ──
    const rgb2hsl = (r, g, b) => { r /= 255; g /= 255; b /= 255; const M = Math.max(r, g, b), m = Math.min(r, g, b), l = (M + m) / 2, d = M - m;
      if (!d) return [0, 0, l]; const s = d / (1 - Math.abs(2 * l - 1)); let h = M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; return [h, s, l]; };
    const hsl2rgb = (h, s, l) => { const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
      const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
      return [r, g, b].map(v => Math.round(Math.min(255, Math.max(0, (v + m) * 255)))); };
    const map = (r, g, b) => {
      if (r > g && g > b && r - b > 40 && g > r * .6) {                     // золото → голубоватое серебро
        const l = .299 * r + .587 * g + .114 * b, L = Math.min(255, l * 1.06);
        return [Math.round(L * .88), Math.round(Math.min(255, L * .97)), Math.round(Math.min(255, L * 1.12))];
      }
      const [h, s, l] = rgb2hsl(r, g, b);
      if ((h >= 330 || h <= 18) && s > .3 && l > .04 && l < .97) return hsl2rgb(350, Math.min(1, s * .78), l * .88);   // кровь → холодное бордо
      return null;
    };
    const hex2 = n => n.toString(16).padStart(2, "0");
    const conv = v => v
      .replace(/(#|%23)([0-9a-f]{6})\b/gi, (m, pre, h) => { const c = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)), w = map(...c); return w ? pre + w.map(hex2).join("") : m; })
      .replace(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(\s*,\s*[\d.]+)?\s*\)/g, (m, r, g, b, a) => { const w = map(+r, +g, +b); return w ? (a ? `rgba(${w.join(", ")}${a})` : `rgb(${w.join(", ")})`) : m; });
    // ── селекторы: правило действует, пока не выбрано золото ──
    const split = sel => { const out = []; let d = 0, cur = ""; for (const ch of sel) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && !d) { out.push(cur.trim()); cur = ""; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };
    // вес — как у исходного правила: условие эпохи под :where(), body остаётся элементом (как в «body.r-skin …»)
    const W = ":where(.r-era-dark-ages:not(.r-da-gold):not(.r-theme-light))";
    const guard = sel => split(sel).map(s => base
      ? (/^:root\b/.test(s) ? s.replace(/^:root/, `body${W}`)
        : /^body\b/.test(s) ? s.replace(/^body/, `body${W}`)
        : `:where(body${W}) ${s}`)
      : /^body\b/.test(s) ? s.replace(/^body/, "body:not(.r-da-gold)") : `body:not(.r-da-gold) ${s}`).join(",\n");
    let rules = 0, decls = 0;
    const walk = list => {
      let text = "";
      for (const r of list) {
        if (r instanceof CSSStyleRule) {
          const lines = [];
          for (let i = 0; i < r.style.length; i++) {
            const name = r.style[i]; if (name.startsWith("--rj-")) continue;                // пергамент журналов — один на оба стиля
            const val = r.style.getPropertyValue(name), nv = conv(val);
            if (nv !== val) lines.push(`  ${name}: ${nv}${r.style.getPropertyPriority(name) ? " !important" : ""};`);
          }
          if (lines.length) { text += `${guard(r.selectorText)} {\n${lines.join("\n")}\n}\n`; rules++; decls += lines.length; }
        } else if (r.cssRules) {                                               // @container, @media, @supports
          const inner = walk(r.cssRules);
          if (inner) text += `${r.cssText.slice(0, r.cssText.indexOf("{")).trim()} {\n${inner}}\n`;
        }
      }
      return text;
    };
    const sheet = new CSSStyleSheet(); sheet.replaceSync(css.replace(/@charset[^;]*;/, ""));
    return { out: walk(sheet.cssRules), rules, decls };
  }, [css, !!base]);
  text += `/* ── из ${src}${base ? " (основные стили листа — только в Тёмных веках, тёмной темой)" : ""} ── */\n${out}\n`;
  total[0] += rules; total[1] += decls;
 }
  const head = `@charset "UTF-8";\n/* СОБРАНО tools/make_da_silver.mjs из ${srcs.map(x => x.src).join(", ")} — не править руками: правь основную тему и пересобери.\n   Стиль Тёмных веков «Серебро и бордо» (основной): золото → голубоватое серебро, кровь → холодное бордо; действует, пока не выбрано\n   «Золото и кровь» (body.r-da-gold). */\n\n`;
  fs.writeFileSync(path.join(ROOT, dst), head + text);
  console.log(dst, "правил:", total[0], "свойств:", total[1]);
}
await b.close();
