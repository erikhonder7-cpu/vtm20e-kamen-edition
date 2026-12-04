// tools/make_da_themes.mjs — сборка обсидианово-мраморных тем Тёмных веков для оставшихся линеек:
//   · styles/r-dark-ages-fae.css    (.r-type-changeling) — лунное серебро и кельтская вайда (Dark Ages: Fae)
//   · styles/r-dark-ages-mage.css   (.r-type-mage)       — герметический электрум и лазурит (Dark Ages: Mage)
//   · styles/r-dark-ages-wraith.css (.r-type-wraith)     — тусклое олово и стигийский нефрит (Dark Ages: Wraith)
//   · styles/r-dark-ages-demon.css  (.r-type-demon)      — кованая бронза и угли Бездны (Earthbound)
// По образцу tools/make_da_werewolf.mjs: разбирает styles/r-dark-ages.css через настоящий CSSStyleSheet браузера,
// переписывает селекторы и перекрашивает золото (металл) и кровь (акцент), сохраняя весь обсидиан и чёрный мрамор.
// Правил основную тему — пересобери:  node tools/make_da_themes.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = "styles/r-dark-ages.css";
const css = fs.readFileSync(path.join(ROOT, SRC), "utf8");

const SPECS = [
  {
    file: "styles/r-dark-ages-fae.css",
    selector: ".r-type-changeling",
    desc: "Лист фэ Тёмных веков (Dark Ages: Fae): обсидиан и мрамор, лунное серебро вместо золота, кельтская вайда вместо крови.",
    metal: [0.88, 0.96, 1.15, 1.06],
    accent: { h: 224, sMul: 0.62, lMul: 0.90 },
    vars: [
      "--cl-amber: var(--da-gold);",
      "--cl-amber-l: var(--da-gold-l);",
      "--cl-ash: var(--da-cinnabar-d);",
      "--cl-ash-d: #0b0d14;",
      "--cl-steel: var(--da-cinnabar);",
      "--cl-steel-d: #0d111c;"
    ],
    own: P => `
/* ── Dark Ages: Fae — снимаем старый поворот тона .r-cl-dark, заменяем C20-токены (--cl-*) на лунное серебро и вайду ── */
${P} :is(.r-vcard, .r-tcol)::after { display: none; }
${P} .r-motto { color: rgba(182, 198, 232, .82); }
${P}.r-cl-dark .r-rail, ${P}.r-cl-dark .window-header, ${P}.r-cl-dark .r-seal,
${P}.r-cl-dark .r-vcard::before, ${P}.r-cl-dark .r-vcard::after { filter: none; }
${P} :is(.r-cl-dream, .r-daf-panel, .r-daf-dom, .r-cla-panel, .r-cl-oath, .r-daf-feat, .r-daf-oath, .r-daf-dust, .r-daf-holding, .r-vc-daf, .r-choice, .r-purse) {
  border: 1px solid var(--da-rim); border-bottom-color: rgba(255, 255, 255, .05); border-radius: 3px;
  background: var(--da-glass);
  box-shadow: var(--da-glass-edge);
}
${P} .r-daf-dom.is-favorite { border-color: rgba(154, 184, 245, .58); box-shadow: var(--da-glass-edge), inset 0 0 18px rgba(74, 111, 212, .16); }
${P} .r-daf-feat.is-greater { border-left: 2px solid #9ab8f5; }
${P} .r-daf-oath.is-broken { border-left: 2px solid #c4545c; opacity: .78; }
${P} .r-daf-oath.is-off { opacity: .66; }
${P} .r-daf-formtag b { font-family: var(--r-display); font-weight: 400; font-size: 13.5px; color: var(--r-ink); }
${P} .r-daf-formtag em.is-warn { color: #e2848c; font-style: normal; }
${P} .r-daf-echoes { margin-top: 8px; }
${P} .r-boxes.is-glamour .r-box.is-filled { background: linear-gradient(180deg, #dce6ff, #4a6fd4); border-color: #aebee0; }
${P} .r-boxes.is-banality .r-box.is-filled { background: linear-gradient(180deg, #e2e8f5, #6c7a96); border-color: #b8c2d6; }
`
  },
  {
    file: "styles/r-dark-ages-mage.css",
    selector: ".r-type-mage",
    desc: "Лист мага в Тёмных веках: обсидиан и мрамор, герметический электрум и глубокий лазурит; акценты Нефанди и Технократии сохраняются.",
    metal: [1.05, 0.95, 0.72, 1.03],
    accent: { h: 252, sMul: 0.56, lMul: 0.88 },
    vars: [
      "--m-gold: var(--da-gold);",
      "--m-gold-l: var(--da-gold-l);",
      "--m-violet: var(--r-accent);",
      "--m-violet-l: #c2b6ee;",
      "--m-violet-d: var(--da-cinnabar-d);"
    ],
    own: P => `
/* ── Маг Тёмных веков: панели Сфер, фокуса, ротэ, чудес и чародейства — обсидиановые пластины ── */
${P} :is(.r-vcard, .r-tcol)::after { display: none; }
${P} .r-h2 > span:first-child { background: none; padding-bottom: 0; }
${P} :is(.r-vcard, .r-tcol, .r-edge-path) { outline: none; }
${P} :is(.r-edge-path, .r-sphere, .r-rote, .r-wonder, .r-vc-mage, .r-choice, .r-purse) {
  border: 1px solid var(--da-rim); border-bottom-color: rgba(255, 255, 255, .05); border-radius: 3px;
  background: var(--da-glass);
  box-shadow: var(--da-glass-edge);
}
${P} .r-edge-path.is-primary { border-color: rgba(217, 184, 112, .52); box-shadow: var(--da-glass-edge), inset 3px 0 0 #d9b870; }
${P} .r-wheel-cell.is-quint { background: linear-gradient(180deg, #f3e0ad, #c9a252); border-color: rgba(235, 206, 138, .85); }
${P} .r-wheel-cell.is-paradox { background: linear-gradient(180deg, #df7898, #a63458); border-color: rgba(224, 100, 138, .8); }
${P}.r-mage-fallen { --r-accent: #c97896; --r-red-t: #c97896; }
`
  },
  {
    file: "styles/r-dark-ages-wraith.css",
    selector: ".r-type-wraith",
    desc: "Лист призрака в Тёмных веках: обсидиан и мрамор, тусклое олово вместо золота, стигийский нефрит вместо крови; Тень и Спектры сохраняют свой цвет.",
    metal: [0.91, 0.95, 1.00, 1.04],
    accent: { h: 176, sMul: 0.38, lMul: 0.76 },
    vars: [
      "--w-amber: var(--da-gold);",
      "--w-amber-l: var(--da-gold-l);",
      "--w-ash: var(--da-cinnabar-d);",
      "--w-ash-d: #0b0d0e;",
      "--w-steel: var(--da-cinnabar);",
      "--w-steel-d: #101616;"
    ],
    own: P => `
/* ── Призрак Тёмных веков: Арканои, Страсти, Оковы, Тень и реликвии — обсидиановые пластины ── */
${P} :is(.r-vcard, .r-tcol)::after { display: none; }
${P} :is(.r-arc, .r-wr-card, .r-wr-relic, .r-vc-shadow, .r-wr-consort, .r-wr-panel, .r-choice, .r-purse) {
  border: 1px solid var(--da-rim); border-bottom-color: rgba(255, 255, 255, .05); border-radius: 3px;
  background: var(--da-glass);
  box-shadow: var(--da-glass-edge);
}
${P} .r-vc-shadow.is-high { box-shadow: var(--da-glass-edge), inset 0 -24px 28px -24px rgba(154, 48, 72, .42); }
${P} .r-boxes.is-angst .r-box.is-filled { background: radial-gradient(circle at 40% 35%, #c95c78, #5c1628 75%); border-color: #9e3a54; }
${P}.r-wr-spectre { --r-accent: #b8a862; --r-red-t: #b8a862; }
`
  },
  {
    file: "styles/r-dark-ages-demon.css",
    selector: ".r-type-demon",
    desc: "Лист Привязанного к Земле в Тёмных веках (Earthbound): обсидиан и мрамор, кованая бронза и раскалённые угли Бездны.",
    metal: [1.14, 0.78, 0.50, 1.04],
    accent: { h: 14, sMul: 0.80, lMul: 0.88 },
    vars: [
      "--d-gold: var(--da-gold);",
      "--d-gold-l: var(--da-gold-l);",
      "--d-ember: var(--da-cinnabar);",
      "--d-ember-d: var(--da-cinnabar-d);",
      "--d-steel: var(--da-gold-d);",
      "--d-steel-d: #140b08;"
    ],
    own: P => `
/* ── Привязанный к Земле (Тёмные века): реликварий, завладение, ритуалы, апокалиптическая форма — обсидиан и угли ── */
${P} :is(.r-vcard, .r-tcol)::after { display: none; }
${P}.r-earthbound .r-motto { color: rgba(232, 162, 114, .82); text-shadow: none; }
${P} :is(.r-reliquary, .r-possess, .r-rite, .r-form, .r-host-card, .r-cr-eb, .r-torment-plate, .r-choice, .r-purse) {
  border: 1px solid var(--da-rim); border-bottom-color: rgba(255, 255, 255, .05); border-radius: 3px;
  background: var(--da-glass);
  box-shadow: var(--da-glass-edge);
}
${P} .r-reliquary { border-left: 2px solid #d48244; }
${P} .r-possess.is-on { border-color: rgba(224, 114, 52, .55); box-shadow: var(--da-glass-edge), inset 0 0 18px rgba(196, 68, 24, .18); }
${P} .r-vc-morality.is-torment .r-box.is-filled { background: radial-gradient(circle at 40% 35%, #f09446, #8a280a 75%); border-color: #cf6024; }
${P} .r-vc-morality.is-torment.is-high { box-shadow: var(--da-glass-edge), inset 0 -26px 32px -24px rgba(224, 92, 34, .42); }
${P}.r-earthbound .r-rail-sigil img { filter: sepia(1) saturate(4) hue-rotate(-22deg) brightness(.98); }
`
  }
];

const b = await chromium.launch({ channel: "msedge" });
const p = await b.newPage();

for (const spec of SPECS) {
  const { out, rules } = await p.evaluate(({ css, selector, metal, accent, extraVars }) => {
    const rgb2hsl = (r, g, b) => { r /= 255; g /= 255; b /= 255; const M = Math.max(r, g, b), m = Math.min(r, g, b), l = (M + m) / 2, d = M - m;
      if (!d) return [0, 0, l]; const s = d / (1 - Math.abs(2 * l - 1)); let h = M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; if (h < 0) h += 360; return [h, s, l]; };
    const hsl2rgb = (h, s, l) => { const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
      const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
      return [r, g, b].map(v => Math.round(Math.min(255, Math.max(0, (v + m) * 255)))); };
    const [mr, mg, mb, mBoost] = metal;
    const map = (r, g, b) => {
      if (r > g && g > b && r - b > 40 && g > r * 0.6) {
        const l = 0.299 * r + 0.587 * g + 0.114 * b, L = Math.min(255, l * mBoost);
        return [Math.round(Math.min(255, L * mr)), Math.round(Math.min(255, L * mg)), Math.round(Math.min(255, L * mb))];
      }
      const [h, s, l] = rgb2hsl(r, g, b);
      if ((h >= 330 || h <= 18) && s > 0.3 && l > 0.04 && l < 0.97)
        return hsl2rgb(accent.h, Math.min(1, s * accent.sMul), Math.min(0.95, l * accent.lMul));
      return null;
    };
    const hex2 = n => n.toString(16).padStart(2, "0");
    const conv = v => v
      .replace(/(#|%23)([0-9a-f]{6})\b/gi, (m, pre, h) => { const c = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)), w = map(...c); return w ? pre + w.map(hex2).join("") : m; })
      .replace(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(\s*,\s*[\d.]+)?\s*\)/g, (m, r, g, b, a) => { const w = map(+r, +g, +b); return w ? (a ? `rgba(${w.join(", ")}${a})` : `rgb(${w.join(", ")})`) : m; })
      .replace(/url\("\.\.\//g, 'url("../');
    const split = sel => { const out = []; let d = 0, cur = ""; for (const ch of sel) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && !d) { out.push(cur.trim()); cur = ""; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };
    const FRAG = /:is\(\.r-type-vampire,\s*:not\(\[class\*="r-type-"\]\)\)/g;
    const sel = s => split(s).filter(x => FRAG.test(x) && !(FRAG.lastIndex = 0)).map(x => x.replace(FRAG, selector)).join(",\n");
    let rules = 0;
    const walk = list => {
      let text = "";
      for (const r of list) {
        if (r instanceof CSSStyleRule) {
          const s = sel(r.selectorText);
          if (!s) continue;
          const lines = [];
          let d = 0, cur = "";
          const push = () => {
            const s = cur.trim(); cur = "";
            if (!s || /:\s*$/.test(s)) return;
            lines.push(`  ${conv(s)};`);
          };
          for (const ch of r.style.cssText) { if (ch === "(") d++; if (ch === ")") d--; if (ch === ";" && !d) push(); else cur += ch; }
          push();
          if (lines.some(l => l.includes("border-bottom-color:")) && !lines.some(l => /^\s*border:\s/.test(l)) && r.selectorText.includes(".r-vcard")) {
            lines.unshift("  border: 1px solid var(--da-rim);");
          }
          if (s === `body.r-era-dark-ages:not(.r-theme-light) .vtm20${selector}` && extraVars?.length) {
            for (const v of extraVars) lines.push(`  ${v}`);
          }
          if (s === `body.r-era-dark-ages:not(.r-theme-light) .application.vtm20${selector} .window-header::after`) {
            lines.length = 0;
            lines.push("  background: var(--da-hair);", "  opacity: 0.85;");
          }
          if (lines.length) { text += `${s} {\n${lines.join("\n")}\n}\n`; rules++; }
        } else if (r.cssRules) {
          const inner = walk(r.cssRules);
          if (inner) text += `${r.cssText.slice(0, r.cssText.indexOf("{")).trim()} {\n${inner}}\n`;
        }
      }
      return text;
    };
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css.replace(/@charset[^;]*;/, ""));
    return { out: walk(sheet.cssRules), rules };
  }, { css, selector: spec.selector, metal: spec.metal, accent: spec.accent, extraVars: spec.vars });

  const P = `body.r-era-dark-ages:not(.r-theme-light) .vtm20${spec.selector}`;
  const head = `@charset "UTF-8";\n/* СОБРАНО tools/make_da_themes.mjs из ${SRC} — не править руками: правь тему эпохи или генератор и пересобери.\n   ${spec.desc} */\n\n`;
  fs.writeFileSync(path.join(ROOT, spec.file), head + out + spec.own(P));
  console.log(spec.file, "правил:", rules);
}

await b.close();
