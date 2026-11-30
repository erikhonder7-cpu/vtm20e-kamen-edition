// tools/bake_paper.mjs — запекает текстуры-шумы (SVG с фильтрами feTurbulence / feDisplacementMap / размытием) в готовые
// картинки WebP того же размера, с прозрачностью:
//   assets/ui/paper.svg, paper-dark.svg — бумага листов и окон (800×800, плитка);
//   assets/ui/seep.svg                  — кровавая кайма раненого персонажа (лист и худ; растягивается на окно);
//   assets/ui/journal-grain.svg, journal-blots.svg — зерно и пятна бумаги журналов.
// Зачем: SVG-фильтр шума браузер растеризует заново при каждом новом слое, размере и перерисовке окна — замер на листе и
// в библиотеке: кадры 100–330 мс растеризации на видеокарте. Готовая картинка рисуется сразу. Стили ссылаются на .webp;
// SVG — исходники: поправили шум в SVG — пересоберите:  node tools/bake_paper.mjs
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const JOBS = [
  { name: "paper", w: 800, h: 800, q: 0.72 },
  { name: "paper-dark", w: 800, h: 800, q: 0.72 },
  { name: "seep", w: 800, h: 1200, q: 0.8 },        // растягивается на всё окно — запас по размеру
  { name: "journal-grain", w: 260, h: 260, q: 0.75 },
  { name: "journal-blots", w: 700, h: 700, q: 0.75 }
];
const b = await chromium.launch({ channel: "msedge" });
const p = await b.newPage();
for (const { name, w, h, q } of JOBS) {
  const svg = fs.readFileSync(path.join(ROOT, "assets/ui", `${name}.svg`), "utf8");
  const url = "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
  const data = await p.evaluate(async ([url, w, h, q]) => {
    const img = new Image(); img.width = w; img.height = h; img.src = url; await img.decode();
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    c.getContext("2d").drawImage(img, 0, 0, w, h);
    return c.toDataURL("image/webp", q);
  }, [url, w, h, q]);
  const out = path.join(ROOT, "assets/ui", `${name}.webp`);
  fs.writeFileSync(out, Buffer.from(data.split(",")[1], "base64"));
  console.log(path.relative(ROOT, out), `${w}×${h}`, Math.round(fs.statSync(out).size / 1024), "КБ");
}
await b.close();
