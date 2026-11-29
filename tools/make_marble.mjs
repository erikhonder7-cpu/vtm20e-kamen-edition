// tools/make_marble.mjs — текстура чёрного мрамора для Тёмных веков: assets/ui/marble-black.webp (бесшовная плитка).
// Чёрный полированный камень (как неро маркина): глубина с дымчатыми облаками, крупные белые прожилки с мягким ореолом,
// ответвления потоньше, сеть волосяных трещин и кристаллическое зерно. Без цвета — бордо остаётся интерфейсу.
// Прожилки — формула мрамора |sin(фаза + завихрение)| с двойным искажением шумом (domain warping); узкая полоса около
// нуля — линия, полоса пошире — ореол. Шум периодический (решётка замкнута на плитку), фаза — целые числа периодов,
// поэтому плитка бесшовная. Считается в Edge через playwright (canvas), сохраняется в webp.
//   node tools/make_marble.mjs [размер=2048] [--preview]   (--preview — ещё и tools/.cache/mock/marble-preview.png)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const N = +(process.argv.find(a => /^\d+$/.test(a)) ?? 2048);
const OUT = path.join(ROOT, "assets/ui/marble-black.webp");

const b = await chromium.launch({ channel: "msedge" });
const p = await b.newPage({ viewport: { width: 400, height: 300 } });
const dataUrl = await p.evaluate(N => {
  const rnd = (s => () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)(1242);
  const G = Array.from({ length: 1024 }, () => { const a = rnd() * Math.PI * 2; return [Math.cos(a), Math.sin(a)]; });
  const H = (i, j, P) => G[((((i % P) + P) % P) * 73856093 ^ ((((j % P) + P) % P) * 19349663)) & 1023];
  const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
  const perlin = (x, y, P) => {
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    const g00 = H(i, j, P), g10 = H(i + 1, j, P), g01 = H(i, j + 1, P), g11 = H(i + 1, j + 1, P);
    const d00 = g00[0] * fx + g00[1] * fy, d10 = g10[0] * (fx - 1) + g10[1] * fy;
    const d01 = g01[0] * fx + g01[1] * (fy - 1), d11 = g11[0] * (fx - 1) + g11[1] * (fy - 1);
    const u = fade(fx), v = fade(fy), a = d00 + u * (d10 - d00), c = d01 + u * (d11 - d01);
    return a + v * (c - a);
  };
  // fbm в координатах плитки [0,1): P0 клеток на первой октаве; сдвиг off — на целые клетки, чтобы не ломать период
  const fbm = (x, y, P0, oct, off = 0, pers = .5) => { let s = 0, amp = 1, P = P0, norm = 0;
    for (let o = 0; o < oct; o++) { s += amp * perlin(x * P + off, y * P + off * 3, P); norm += amp; amp *= pers; P *= 2; }
    return s / norm; };
  const sm = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const TAU = Math.PI * 2;
  // семейство прожилок: направление (a, b) — целые периоды; warp — сила завихрения
  const veinFamily = (x, y, a, b, P, warp, off) => {
    const qx = fbm(x, y, P, 5, off, .5), qy = fbm(x, y, P, 5, off + 7, .5);          // первое искажение
    const r = fbm(x + qx * .12, y + qy * .12, P, 6, off + 13, .48);                  // второе — по искажённым координатам
    return Math.abs(Math.sin(TAU * (a * x + b * y) + r * warp));
  };
  const img = new ImageData(N, N), D = img.data;
  for (let py = 0; py < N; py++) for (let px = 0; px < N; px++) {
    const x = px / N, y = py / N;
    // камень: почти чёрный, с холодными дымчатыми облаками и тёмными провалами — глубина
    const cloud = fbm(x, y, 2, 6, 3, .55), mist = sm(.05, .55, fbm(x, y, 3, 5, 9, .5));
    let L = 8 + cloud * 9 + mist * 15;
    // зерно: кристаллики кальцита, едва заметные
    L += perlin(x * 512 + 3, y * 512 + 5, 512) * 2.2 + perlin(x * 1024 + 1, y * 1024 + 9, 1024) * 1.4;
    // главные прожилки: толщина и яркость гуляют вдоль линии
    const s1 = veinFamily(x, y, 1, 2, 2, 7.5, 21), thick1 = .022 + .016 * sm(-.3, .4, fbm(x, y, 3, 3, 31));
    const live1 = sm(-.35, .25, fbm(x, y, 2, 4, 41));                                  // где прожилка проявляется
    const core1 = (1 - sm(thick1 * .35, thick1, s1)) * live1;
    const halo1 = Math.pow(1 - sm(0, .42, s1), 1.6) * live1 * .55;
    // спутники главной прожилки: тонкие параллельные жилки рядом
    const par = ((1 - sm(.002, .009, Math.abs(s1 - .13))) * .45 + (1 - sm(.0015, .006, Math.abs(s1 - .24))) * .25) * live1 * sm(-.2, .4, fbm(x, y, 4, 3, 111));
    // ответвления: другое направление, тоньше, местами
    const s2 = veinFamily(x, y, 2, -1, 3, 9, 51);
    const live2 = sm(-.05, .45, fbm(x, y, 3, 4, 61));
    const core2 = (1 - sm(.004, .016, s2)) * live2 * .8, halo2 = (1 - sm(0, .09, s2)) * live2 * .16;
    // волосяные трещины: мелкая сеть
    const s3 = veinFamily(x, y, 4, 3, 5, 12, 71);
    const hair = (1 - sm(.0015, .007, s3)) * sm(-.1, .5, fbm(x, y, 4, 3, 81)) * .55;
    const s4 = veinFamily(x, y, -3, 5, 6, 10, 91);
    const hair2 = (1 - sm(.001, .005, s4)) * sm(0, .55, fbm(x, y, 5, 3, 101)) * .4;
    // смешение к холодной кости: ореолы — дымка вокруг, ядра — яркая линия
    const veil = Math.min(1, halo1 + halo2), lines = Math.min(1, core1 + core2 + hair + hair2 + par);
    L += (58 - L) * veil * .5;
    const W = 226;
    const k = (py * N + px) * 4;
    D[k] = L + (W - L) * lines; D[k + 1] = L + (W - 3 - L) * lines; D[k + 2] = L + 1.2 + (W - 6 - L) * lines; D[k + 3] = 255;
  }
  const c = document.createElement("canvas"); c.width = c.height = N;
  c.getContext("2d").putImageData(img, 0, 0);
  return c.toDataURL("image/webp", .9);
}, N);
fs.writeFileSync(OUT, Buffer.from(dataUrl.split(",")[1], "base64"));
console.log(path.relative(ROOT, OUT), (fs.statSync(OUT).size / 1024).toFixed(0), "КБ");
if (process.argv.includes("--preview")) {
  const prev = path.join(ROOT, "tools/.cache/mock/marble-preview.png");
  await p.setViewportSize({ width: 1400, height: 900 });
  await p.setContent(`<body style="margin:0;height:900px;background:url(data:image/webp;base64,${dataUrl.split(",")[1]}) 0 0/1300px"></body>`);
  await p.waitForTimeout(300); await p.screenshot({ path: prev });
  console.log(path.relative(ROOT, prev));
}
await b.close();
