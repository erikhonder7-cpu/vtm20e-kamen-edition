// tools/da_clan_symbols.mjs — гербы кланов и линий крови Тёмных веков с White Wolf Wiki (whitewolf.fandom.com):
// LogoClan<Клан>DA, LogoBloodline<Линия>DA / V20DA, касты Салюбри, Данава, Никтуку. Цветные геральдические щиты на прозрачном
// фоне: в эпохе Тёмных веков знак клана показывается ими в цвете (Codex.clanSymbol → sym.color, класс is-color),
// в современности — прежние знаки-маски. Ахриманам (в Тёмных веках — ключ angraMaynyu) — LogoBloodlinesAhrimanesDA. Бонсам, Импундулу и Раманга — с картинок пользователя (*DA-user.webp в той же папке). У Джованни, Каитиффов, чародеев-ассамитов своих гербов
// эпохи на вики нет — у них прежний знак (или знак родительского клана).
// Скачанные файлы — tools/.cache/dl-wiki-da (имена как на вики; CDN Fandom пускает с заголовком Referer). Скрипт ужимает
// их до 320 px по большей стороне (webp) в assets/clans/da/<ключ>.webp и пишет группу clansDA в data/assets.json.
// Запуск: node tools/da_clan_symbols.mjs
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const SRC = "tools/.cache/dl-wiki-da", OUT = "assets/clans/da";
const MAP = {
  assamite: "LogoClanAssamiteDA", viziriAssamitov: "LogoClanAssamiteDA", brujah: "LogoClanBrujahDA", kappadokiytsy: "LogoClanCappadocianDA", setite: "LogoClanFollowersofSetDA",
  gangrel: "LogoClanGangrelDA", lasombra: "LogoClanLasombraDA", malkavian: "LogoClanMalkavianDA", nosferatu: "LogoClanNosferatuDA",
  ravnos: "LogoClanRavnosDA", salyubri: "LogoClanSalubriDA", toreador: "LogoClanToreadorDA", tremere: "LogoClanTremereDA",
  tzimisce: "LogoClanTzimisceDA", ventrue: "LogoClanVentrueDA",
  anda: "LogoBloodlineAndaDA", baali: "LogoBloodlineBaaliV20DA", detiOsirisa: "LogoBloodlineChildrenofOsirisDA",
  gorguli: "LogoBloodlineGargoylesV20DA", kiasidy: "LogoBloodlineKiasydDA", lamii: "LogoBloodlineLamiaDA",
  liannan: "LogoBloodlineLhiannanV20DA", nagaradzha: "LogoBloodlineNagarajaDA", istinnyeBruha: "LogoBloodlineTrueBrujahDA",
  salubriHealer: "LogoBloodlineSalubriHealer", salubriWarrior: "LogoBloodlineSalubriWarrior", salubriWatcher: "LogoBloodlineSalubriWatcher",
  danava: "LogoBloodlineDanava", nictuku: "LogoBloodlineNictuku", angraMaynyu: "LogoBloodlinesAhrimanesDA",
  // гербы Бонсам, Импундулу и Раманга — картинки пользователя (на вики их нет)
  bonsam: "BonsamDA-user", impundulu: "ImpunduluDA-user", ramanga: "RamangaDA-user"
};

const b = await chromium.launch({ channel: "msedge", headless: true });
const p = await b.newPage();
fs.mkdirSync(OUT, { recursive: true });
const index = {};
for (const [key, file] of Object.entries(MAP)) {
  const src = ["webp", "png"].map(e => path.join(SRC, `${file}.${e}`)).find(f => fs.existsSync(f));
  if (!src) { console.log("НЕТ", file); continue; }
  const url = `data:image/${src.endsWith("png") ? "png" : "webp"};base64,` + fs.readFileSync(src).toString("base64");
  const data = await p.evaluate(async url => {
    const img = new Image(); img.src = url; await img.decode();
    const S = 320, k = Math.min(1, S / Math.max(img.width, img.height)), c = document.createElement("canvas");
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/webp", 0.9);
  }, url);
  fs.writeFileSync(path.join(OUT, `${key}.webp`), Buffer.from(data.split(",")[1], "base64"));
  index[key] = `${OUT}/${key}.webp`;
}
await b.close();
const idxFile = "data/assets.json", raw = fs.readFileSync(idxFile, "utf8"), assets = JSON.parse(raw);
assets.clansDA = index;
fs.writeFileSync(idxFile, JSON.stringify(assets, null, 1) + (raw.endsWith("\n") ? "\n" : ""));
console.log(`clansDA: ${Object.keys(index).length}`);
