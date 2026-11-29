// tools/make_marble_tile.mjs — фон Тёмных веков (assets/ui/marble-black.webp) из квадратной картинки мрамора:
// сейчас — сгенерированная Nano Banana 2 через IMG.LY (CoDesign), 1024×1024, лежит в tools/.cache/marble-src/nano-banana-2.png.
// Бесшовность: картинка смешивается со своей копией, сдвинутой на половину плитки (у копии края стыкуются сами).
// В центре — оригинал, у краёв — копия, в полосе перехода — светлое из двух (жилы обеих остаются яркими, чёрное —
// чёрным, без серой мути от простого усреднения). Затем — нейтральный серый и чуть более глубокий чёрный.
// Жилы притушены (яркость .6) и чуть размыты (1.5 px) — фон не спорит с текстом поверх.
//   node tools/make_marble_tile.mjs [исходник=tools/.cache/marble-src/nano-banana-2.png] [чёрная точка=.03] [яркость=.6] [блюр px=1.5]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const srcArg = process.argv.find(a => /\.(jpe?g|png|webp)$/i.test(a));
const SRC = path.resolve(ROOT, srcArg ?? "tools/.cache/marble-src/nano-banana-2.png"), OUT = path.join(ROOT, "assets/ui/marble-black.webp");
const [bp = .03, top = .6, blur = 1.5] = process.argv.slice(2).filter(a => /^[\d.]+$/.test(a)).map(Number);
const mime = SRC.endsWith("png") ? "png" : SRC.endsWith("webp") ? "webp" : "jpeg";
const b = await chromium.launch({ channel: "msedge" });
const p = await b.newPage();
const data = await p.evaluate(async ([url, bp, top, blur]) => {
  const img = new Image(); img.src = url; await img.decode();
  const W = img.width, H = img.height, c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d"); g.drawImage(img, 0, 0);
  const A = g.getImageData(0, 0, W, H).data, out = g.createImageData(W, H), O = out.data;
  const sm = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  // вес оригинала: 1 в середине, 0 у краёв; полоса перехода — от 8 % до 30 % ширины от края
  const wAxis = t => sm(.08, .3, .5 - Math.abs(t - .5));
  // яркость; два прохода: сначала шов по x (сдвиг и вес только по x), потом результат — по y. При весе-произведении
  // центральный шов сдвинутой копии вылезал у краёв
  let Lm = new Float32Array(W * H);
  for (let k = 0; k < W * H; k++) Lm[k] = .2126 * A[k * 4] + .7152 * A[k * 4 + 1] + .0722 * A[k * 4 + 2];
  const pass = (src, horiz) => {
    const dst = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const w = horiz ? wAxis((x + .5) / W) : wAxis((y + .5) / H);
      const a = Math.min(1, 2 * w), bb = Math.min(1, 2 * (1 - w));
      const j = horiz ? y * W + (x + W / 2) % W : ((y + H / 2) % H) * W + x;
      dst[y * W + x] = Math.max(src[y * W + x] * a, src[j] * bb);
    }
    return dst;
  };
  Lm = pass(pass(Lm, true), false);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    let l = Lm[y * W + x] / 255;
    l = Math.max(0, (l - bp) / (1 - bp));                                   // чуть более глубокий чёрный
    const v = l * 255 * top;                                                // жилы притушены — фон, не рисунок
    O[i] = v + l * 2; O[i + 1] = v + l; O[i + 2] = v + 1.2; O[i + 3] = 255; // камень чуть холодный, жилы чуть тёплые
  }
  g.putImageData(out, 0, 0);
  // лёгкий блюр запекается в плитку (CSS-блюр стоил бы кадров): рисуем 3×3 копии, чтобы и края размылись бесшовно
  if (blur > 0) {
    const big = document.createElement("canvas"); big.width = W * 3; big.height = H * 3;
    const bg = big.getContext("2d"); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) bg.drawImage(c, i * W, j * H);
    const b2 = document.createElement("canvas"); b2.width = W * 3; b2.height = H * 3;
    const g2 = b2.getContext("2d"); g2.filter = `blur(${blur}px)`; g2.drawImage(big, 0, 0);
    g.clearRect(0, 0, W, H); g.drawImage(b2, W, H, W, H, 0, 0, W, H);
  }
  return c.toDataURL("image/webp", .92);
}, [`data:image/${mime};base64,` + fs.readFileSync(SRC).toString("base64"), bp, top, blur]);
await b.close();
fs.writeFileSync(OUT, Buffer.from(data.split(",")[1], "base64"));
console.log(path.relative(ROOT, OUT), (fs.statSync(OUT).size / 1024).toFixed(0), "КБ");
