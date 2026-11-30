// tools/make_da_werewolf.mjs — лист оборотня в Тёмных веках: тот же обсидиан на чёрном мраморе, что у вампира (styles/r-dark-ages.css),
// только вместо холодного бордо — холодная хвоя, золото — голубоватое серебро (как в стиле «Серебро и бордо»).
// Берёт правила r-dark-ages.css для вампира и общих окон (:is(.r-type-vampire, :not([class*="r-type-"]))), переписывает их на
// .r-type-werewolf и перекрашивает: золото → серебро той же яркости, кровь (330°–18°) → хвоя (оттенок 160°, приглушённая и темнее).
// Свои части листа оборотня (формы, Слава, Ранг — styles/types/werewolf.css) остаются как есть: они уже «лунный лес».
// Действует в обоих стилях эпохи (оборотни — лунное серебро и в «Золоте и крови»), только тёмной темой.
// Правил основную тему — пересобери:  node tools/make_da_werewolf.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = "styles/r-dark-ages.css", DST = "styles/r-dark-ages-werewolf.css";
const css = fs.readFileSync(path.join(ROOT, SRC), "utf8");
const b = await chromium.launch({ channel: "msedge" });
const p = await b.newPage();
const { out, rules } = await p.evaluate(css => {
  const rgb2hsl = (r, g, b) => { r /= 255; g /= 255; b /= 255; const M = Math.max(r, g, b), m = Math.min(r, g, b), l = (M + m) / 2, d = M - m;
    if (!d) return [0, 0, l]; const s = d / (1 - Math.abs(2 * l - 1)); let h = M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; return [h, s, l]; };
  const hsl2rgb = (h, s, l) => { const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [r, g, b].map(v => Math.round(Math.min(255, Math.max(0, (v + m) * 255)))); };
  const map = (r, g, b) => {
    if (r > g && g > b && r - b > 40 && g > r * .6) {                     // золото → голубоватое серебро (как make_da_silver.mjs)
      const l = .299 * r + .587 * g + .114 * b, L = Math.min(255, l * 1.06);
      return [Math.round(L * .88), Math.round(Math.min(255, L * .97)), Math.round(Math.min(255, L * 1.12))];
    }
    const [h, s, l] = rgb2hsl(r, g, b);
    if ((h >= 330 || h <= 18) && s > .3 && l > .04 && l < .97) return hsl2rgb(160, Math.min(1, s * .42), l * .8);   // кровь → холодная хвоя
    return null;
  };
  const hex2 = n => n.toString(16).padStart(2, "0");
  const conv = v => v
    .replace(/(#|%23)([0-9a-f]{6})\b/gi, (m, pre, h) => { const c = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)), w = map(...c); return w ? pre + w.map(hex2).join("") : m; })
    .replace(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(\s*,\s*[\d.]+)?\s*\)/g, (m, r, g, b, a) => { const w = map(+r, +g, +b); return w ? (a ? `rgba(${w.join(", ")}${a})` : `rgb(${w.join(", ")})`) : m; })
    .replace(/url\("\.\.\//g, 'url("../');
  const split = sel => { const out = []; let d = 0, cur = ""; for (const ch of sel) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && !d) { out.push(cur.trim()); cur = ""; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };
  const FRAG = /:is\(\.r-type-vampire,\s*:not\(\[class\*="r-type-"\]\)\)/g;
  const sel = s => split(s).filter(x => FRAG.test(x) && !(FRAG.lastIndex = 0)).map(x => x.replace(FRAG, ".r-type-werewolf")).join(",\n");
  let rules = 0;
  const walk = list => {
    let text = "";
    for (const r of list) {
      if (r instanceof CSSStyleRule) {
        const s = sel(r.selectorText);
        if (!s) continue;
        // объявления — из cssText правила: сокращённое свойство с var() (background: var(--da-glass), border: … var(--da-rim))
        // браузер раскладывает на составные с пустыми значениями — по одному свойству такое не собрать, обсидиан терялся
        const lines = [];
        let d = 0, cur = "";
        const push = () => {
          const s = cur.trim(); cur = "";
          if (!s || /:\s*$/.test(s)) return; // браузер раскладывает border с var() в пустые border-top-color:; — не пишем мусор
          lines.push(`  ${conv(s)};`);
        };
        for (const ch of r.style.cssText) { if (ch === "(") d++; if (ch === ")") d--; if (ch === ";" && !d) push(); else cur += ch; }
        push();
        if (lines.some(l => l.includes("border-bottom-color:")) && !lines.some(l => /^\s*border:\s/.test(l)) && r.selectorText.includes(".r-vcard")) {
          lines.unshift("  border: 1px solid var(--da-rim);");
        }
        if (lines.length) { text += `${s} {\n${lines.join("\n")}\n}\n`; rules++; }
      } else if (r.cssRules) {
        const inner = walk(r.cssRules);
        if (inner) text += `${r.cssText.slice(0, r.cssText.indexOf("{")).trim()} {\n${inner}}\n`;
      }
    }
    return text;
  };
  const sheet = new CSSStyleSheet(); sheet.replaceSync(css.replace(/@charset[^;]*;/, ""));
  return { out: walk(sheet.cssRules), rules };
}, css);
await b.close();
// свои панели окон оборотня (Умбра, Септ, духи, формы, медаль Ранга, Дары листа, выбор) — в теме вампира их нет:
// те же пластины обсидиана, боковые колонки списков — тёмная подложка, чтобы мрамор не просвечивал сквозь текст
const P = 'body.r-era-dark-ages:not(.r-theme-light) .vtm20.r-type-werewolf';
const OWN = `
/* ── свои панели окон оборотня — пластины обсидиана ── */
${P} :is(.r-um-loc, .r-um-moon, .r-sept-card, .r-sept-who, .r-sept-totem, .r-sp-place, .r-sp-roll, .r-sp-state, .r-sp-who, .r-ww-forms, .r-ww-rankmedal, .r-gift, .r-choice, .r-purse) {
  border: 1px solid var(--da-rim); border-bottom-color: rgba(255, 255, 255, .05); border-radius: 3px;
  background: var(--da-glass);
  box-shadow: var(--da-glass-edge);
}
${P} :is(.r-um-list, .r-sept-side) { background: rgba(0, 0, 0, .55); box-shadow: inset -1px 0 0 var(--da-rim); }
`;
const head = `@charset "UTF-8";\n/* СОБРАНО tools/make_da_werewolf.mjs из ${SRC} — не править руками: правь тему эпохи и пересобери.\n   Лист оборотня в Тёмных веках: обсидиан и мрамор, серебро вместо золота, холодная хвоя вместо крови. */\n\n`;
fs.writeFileSync(path.join(ROOT, DST), head + out + OWN);
console.log(DST, "правил:", rules);
