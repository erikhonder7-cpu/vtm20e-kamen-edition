// tools/make_da_icons.mjs — гравюрные значки темы Тёмных веков (корешок листа и полоса действий в шапке) из двух листов-сеток,
// сгенерированных Recraft V4.1 Vector через IMG.LY (CoDesign): tools/.cache/icons-src/rail.svg (3×3) и acts.svg (4×3).
// Каждая клетка растеризуется, обрезается по рисунку в квадрат и пишется маской: прозрачность = темнота (белые детали
// внутри значка становятся просветами), цвет задаёт CSS. Результат — assets/ui/icons-da/<имя>.png, 96×96.
//   node tools/make_da_icons.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "tools/.cache/icons-src"), OUT = path.join(ROOT, "assets/ui/icons-da");
const SHEETS = [
  { file: "rail.svg", cols: 3, rows: 3, names: ["quill", "blood", "star", "scroll", "sword", "book", "inkwell", "tome", "dice"] },
  { file: "acts.svg", cols: 4, rows: 3, names: ["moon", "moon-cloud", "hourglass", "swords", "bolt", "heart-crack", "sun", "shield-crack", "wolf", "skull", "flame", "chalice"] }
];
fs.mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ channel: "msedge" });
const p = await b.newPage();
for (const sh of SHEETS) {
  const svg = fs.readFileSync(path.join(SRC, sh.file), "utf8").replace(/<metadata>[\s\S]*?<\/metadata>/g, "");
  const icons = await p.evaluate(async ({ svg, cols, rows }) => {
    const img = new Image(); img.src = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(svg))); await img.decode();
    const W = 2400, H = Math.round(W * img.height / img.width), c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, W, H); g.drawImage(img, 0, 0, W, H);
    const D = g.getImageData(0, 0, W, H).data, out = [], S = 96;
    for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
      const x0 = Math.round(q * W / cols), x1 = Math.round((q + 1) * W / cols), y0 = Math.round(r * H / rows), y1 = Math.round((r + 1) * H / rows);
      let L = x1, R = x0, T = y1, B = y0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * W + x) * 4; if (D[i] + D[i + 1] + D[i + 2] < 384) { if (x < L) L = x; if (x > R) R = x; if (y < T) T = y; if (y > B) B = y; } }
      const side = Math.max(R - L, B - T) * 1.08, cx = (L + R) / 2, cy = (T + B) / 2;
      // уменьшение по половине за шаг — тонкие штрихи гравюры не рвутся
      let src = c, sx = cx - side / 2, sy = cy - side / 2, sw = side;
      const t = document.createElement("canvas"); t.width = t.height = Math.round(sw);
      t.getContext("2d").fillStyle = "#fff"; t.getContext("2d").fillRect(0, 0, t.width, t.height);
      t.getContext("2d").drawImage(src, sx, sy, sw, sw, 0, 0, t.width, t.height);
      let cur = t; while (cur.width / 2 >= S * 1.05) { const h = document.createElement("canvas"); h.width = h.height = Math.round(cur.width / 2); const hg = h.getContext("2d"); hg.imageSmoothingQuality = "high"; hg.drawImage(cur, 0, 0, h.width, h.height); cur = h; }
      const o = document.createElement("canvas"); o.width = o.height = S; const og = o.getContext("2d"); og.imageSmoothingQuality = "high"; og.drawImage(cur, 0, 0, S, S);
      const id = og.getImageData(0, 0, S, S), px = id.data;
      for (let i = 0; i < px.length; i += 4) { const lum = .2126 * px[i] + .7152 * px[i + 1] + .0722 * px[i + 2]; px[i] = px[i + 1] = px[i + 2] = 0; px[i + 3] = Math.min(255, Math.max(0, Math.round((255 - lum) * 1.1))); }
      og.putImageData(id, 0, 0); out.push(o.toDataURL("image/png"));
    }
    return out;
  }, { svg, cols: sh.cols, rows: sh.rows });
  icons.forEach((d, i) => fs.writeFileSync(path.join(OUT, `${sh.names[i]}.png`), Buffer.from(d.split(",")[1], "base64")));
  console.log(sh.file, icons.length);
}
await b.close();
