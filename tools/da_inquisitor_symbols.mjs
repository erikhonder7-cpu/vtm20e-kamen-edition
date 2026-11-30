// tools/da_inquisitor_symbols.mjs — официальные геральдические щиты 5 Орденов Dark Ages: Inquisitor
// с White Wolf Wiki (Shield*.png). Ужимает в PNG 320px в assets/inquisitor/<ключ>.png
// и записывает группу inquisitorOrders в data/assets.json.
// Запуск: node tools/da_inquisitor_symbols.mjs
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const CACHE = "tools/.cache/dl-wiki-inq";
const OUT = "assets/inquisitor";
const MAP = {
  knightsOfAcre: "ShieldKnightsofAcre.png",
  redOrder: "ShieldRedOrder.png",
  oculiDei: "ShieldOculiDei.png",
  houseMurnau: "ShieldHouseofMurnau.png",
  sistersOfStJohn: "ShieldSistersofStJohn.png"
};

fs.mkdirSync(CACHE, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

// 1. Получить прямые URL через MediaWiki API и скачать недостающие в кеш
const titles = Object.values(MAP).map(f => `File:${f}`).join("|");
const apiUrl = `https://whitewolf.fandom.com/api.php?action=query&prop=imageinfo&iiprop=url&format=json&titles=${encodeURIComponent(titles)}`;
const apiRes = await fetch(apiUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
if (!apiRes.ok) throw new Error(`API HTTP ${apiRes.status}`);
const apiJson = await apiRes.json();
const urls = {};
for (const page of Object.values(apiJson?.query?.pages ?? {})) {
  const fname = String(page.title ?? "").replace(/^File:/, "");
  const u = page.imageinfo?.[0]?.url;
  if (fname && u) urls[fname] = u;
}

for (const fname of Object.values(MAP)) {
  const cached = path.join(CACHE, fname);
  if (fs.existsSync(cached)) continue;
  const u = urls[fname];
  if (!u) { console.log("НЕТ URL:", fname); continue; }
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", Accept: "image/png,image/*,*/*", Referer: "https://whitewolf.fandom.com/wiki/Dark_Ages:_Inquisitor_symbols" } });
    if (r.ok) { fs.writeFileSync(cached, Buffer.from(await r.arrayBuffer())); break; }
    console.log("ОШИБКА", fname, r.status, `попытка ${attempt + 1}`);
    await new Promise(res => setTimeout(res, 2500));
  }
  await new Promise(res => setTimeout(res, 1500));
}

// 2. Ужать ступенчато до 320px (как в tools/da_clan_symbols.mjs)
const b = await chromium.launch({ channel: "msedge", headless: true });
const p = await b.newPage();
const index = {};
for (const [key, fname] of Object.entries(MAP)) {
  const src = path.join(CACHE, fname);
  if (!fs.existsSync(src)) { console.log("НЕТ", fname); continue; }
  const url = "data:image/png;base64," + fs.readFileSync(src).toString("base64");
  const data = await p.evaluate(async url => {
    const img = new Image(); img.src = url; await img.decode();
    const S = 320, k = Math.min(1, S / Math.max(img.width, img.height));
    const W = Math.round(img.width * k), Hh = Math.round(img.height * k);
    let cur = img, w = img.width, h = img.height;
    while (w / 2 >= W * 1.05) {
      const t = document.createElement("canvas"); t.width = Math.round(w / 2); t.height = Math.round(h / 2);
      const tg = t.getContext("2d"); tg.imageSmoothingQuality = "high"; tg.drawImage(cur, 0, 0, t.width, t.height);
      cur = t; w = t.width; h = t.height;
    }
    const c = document.createElement("canvas"); c.width = W; c.height = Hh;
    const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(cur, 0, 0, W, Hh);
    return c.toDataURL("image/png");
  }, url);
  fs.writeFileSync(path.join(OUT, `${key}.png`), Buffer.from(data.split(",")[1], "base64"));
  index[key] = `${OUT}/${key}.png`;
  console.log("OK:", key, "->", index[key]);
}
await b.close();

const idxFile = "data/assets.json", raw = fs.readFileSync(idxFile, "utf8"), assets = JSON.parse(raw);
assets.inquisitorOrders = index;
fs.writeFileSync(idxFile, JSON.stringify(assets, null, 1) + (raw.endsWith("\n") ? "\n" : ""));
console.log(`inquisitorOrders: ${Object.keys(index).length}`);
