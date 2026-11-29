// tools/make_ornaments.mjs — украшения темы Тёмных веков из SVG, сгенерированных Recraft V4.1 Vector через IMG.LY (CoDesign):
// филигранный разделитель заголовков (assets/ui/da-divider.svg) и флерон под гербом в корешке (assets/ui/da-fleuron.svg).
// Исходники — tools/.cache/ornaments-src/{divider,fleuron}.svg (чёрные линии на белом фоне, с метаданными C2PA).
// Скрипт убирает метаданные и белый фон, красит линии чёрным (маска: цвет задаёт CSS) и подрезает холст по узору.
//   node tools/make_ornaments.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "tools/.cache/ornaments-src");
const b = await chromium.launch({ channel: "msedge" });
const p = await b.newPage();
for (const name of ["divider", "fleuron"]) {
  const svg = fs.readFileSync(path.join(SRC, `${name}.svg`), "utf8");
  const out = await p.evaluate(svg => {
    document.body.innerHTML = svg;
    const s = document.querySelector("svg");
    s.querySelectorAll("metadata").forEach(m => m.remove());
    // светлая заливка (фон) — в любом формате: #rrggbb, #rgb, rgb(), white
    const light = c => {
      c = (c || "").trim(); let r, g, b2;
      let m = c.match(/^#([0-9a-f]{6})$/i); if (m) { const n = parseInt(m[1], 16); r = n >> 16; g = (n >> 8) & 255; b2 = n & 255; }
      m = c.match(/^#([0-9a-f]{3})$/i); if (m) [r, g, b2] = [...m[1]].map(h => parseInt(h + h, 16));
      m = c.match(/rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)/i); if (m) [r, g, b2] = m.slice(1, 4).map(Number);
      if (r == null) return /white/i.test(c);
      return (r + g + b2) / 3 > 200;
    };
    const vb = s.viewBox.baseVal;
    for (const el of [...s.querySelectorAll("path, rect, polygon, circle, ellipse")]) {
      const f = el.getAttribute("fill") ?? el.style.fill, bx = el.getBBox();
      const full = vb && bx.width >= vb.width * .95 && bx.height >= vb.height * .95;   // фон во весь холст
      if (light(f) || full) el.remove(); else { el.setAttribute("fill", "#000"); el.removeAttribute("style"); }
    }
    const bb = s.getBBox(), pad = Math.max(bb.width, bb.height) * .01;
    s.setAttribute("viewBox", `${bb.x - pad} ${bb.y - pad} ${bb.width + pad * 2} ${bb.height + pad * 2}`);
    s.removeAttribute("width"); s.removeAttribute("height"); s.removeAttribute("style"); s.removeAttribute("preserveAspectRatio");
    s.removeAttribute("xmlns:c2pa");
    return s.outerHTML;
  }, svg);
  const dst = path.join(ROOT, `assets/ui/da-${name}.svg`);
  fs.writeFileSync(dst, out.replace(/ xmlns:c2pa="[^"]*"/, ""));
  console.log(path.relative(ROOT, dst), (fs.statSync(dst).size / 1024).toFixed(1), "КБ");
}
await b.close();
