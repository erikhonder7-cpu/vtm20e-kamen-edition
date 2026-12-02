// module/ui/pause-moon.mjs
// Пауза Тёмных веков «Кровавая луна» (вызывается из pause.mjs в эпохе Тёмных веков или при выборе вида «Кровавая луна»).
// На серебряную полную луну с узнаваемыми морями и кратерами наползает земная тень с медным полутеневым
// краем — луна наливается кровью, проступает тонкое астрономическое кольцо, по нижнему краю стекают
// асимметричные потёки, и на главном замирает капля. Снятие паузы: капля срывается, рождая алую рябь,
// тень сходит с луны обратно к серебру, мир возвращается.
// Стили — styles/r-pause.css, раздел «Кровавая луна».

const f = n => n.toFixed(1);
const R = 196;   // радиус диска луны в единицах её SVG (viewBox -200…200)

function seeded(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647, (s - 1) / 2147483646);
}

/** Узнаваемые лунные моря видимой стороны Луны (в координатах диска -196…196). */
const MARIA = [
  // Океан Бурь (запад)
  [-116, -24, 54, 72, -16, .34], [-102, 46, 46, 44, 18, .28], [-138, -68, 30, 36, -24, .28],
  // Море Дождей (северо-запад)
  [-50, -72, 62, 54, -10, .42], [-34, -84, 38, 32, -8, .24],
  // Море Холода (север)
  [-10, -140, 74, 15, -6, .30],
  // Море Ясности (северо-восток)
  [36, -66, 39, 36, 8, .38], [40, -68, 22, 20, 4, .22],
  // Море Спокойствия (восток-центр)
  [68, -8, 48, 36, -20, .40], [50, -24, 28, 22, -14, .24],
  // Море Изобилия и Море Нектара (юго-восток)
  [118, 22, 30, 40, 14, .34], [84, 54, 24, 22, -6, .32],
  // Море Кризисов (изолированный овал у восточного края)
  [136, -54, 19, 25, -10, .46],
  // Море Облаков и Море Влажности (юго-запад)
  [-48, 66, 46, 30, 12, .34], [-104, 74, 24, 21, -8, .36],
  // Залив Зноя / Центральный залив
  [-4, -6, 28, 20, -14, .26]
];

/** Серебряно-костяная полная луна с реальными морями, рельефом реголита, кратерами и лучами Тихо/Коперника.
 *  Затемнение в «Кровавую луну» делает GPU-слой земной тени поверх диска (mix-blend-mode: multiply + screen),
 *  поэтому кратеры и моря остаются резкими по обе стороны границы затмения. */
function moonSvg() {
  const rnd = seeded(91);
  let craters = "", grads = "";
  for (let i = 0; i < 56; i++) {
    const big = i < 7, r = big ? 11 + rnd() * 14 : 2.2 + rnd() * 7.2;
    const d = Math.sqrt(rnd()) * (184 - r), a = rnd() * Math.PI * 2;
    const x = Math.cos(a) * d, y = Math.sin(a) * d;
    const k = 1 - (d / R) ** 4 * .72;                     // у края кратеры перспективно сплющены
    const rot = Math.round(a * 180 / Math.PI + 90);
    const gt = `gradientTransform="rotate(${-rot} .5 .5)"`;
    grads += `<linearGradient id="rpd-ci${i}" href="#rpd-crin" ${gt}/><linearGradient id="rpd-cr${i}" href="#rpd-crrim" ${gt}/>`;
    craters += `<g transform="translate(${f(x)} ${f(y)}) rotate(${rot})" opacity="${(.30 + rnd() * .44).toFixed(2)}"><ellipse rx="${f(r)}" ry="${f(r * k)}" fill="url(#rpd-ci${i})" stroke="url(#rpd-cr${i})" stroke-opacity=".55" stroke-width="${f(Math.max(.75, r * .075))}"/></g>`;
  }

  const rayFan = (count, minL, maxL, spread, seedN) => {
    const r2 = seeded(seedN);
    let out = "";
    for (let i = 0; i < count; i++) {
      const a = i / count * Math.PI * 2 + r2() * .34;
      const l = minL + r2() * (maxL - minL);
      out += `<path d="M0 0 L${f(Math.cos(a - spread) * l)} ${f(Math.sin(a - spread) * l)} L${f(Math.cos(a + spread) * l)} ${f(Math.sin(a + spread) * l)} Z"/>`;
    }
    return out;
  };
  const tychoRays = rayFan(18, 42, 128, .019, 31);
  const copernicusRays = rayFan(12, 18, 52, .026, 47);

  const mariaShapes = MARIA.map(([x, y, rx, ry, rot, op]) =>
    `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(${rot} ${x} ${y})" fill="#5e575a" opacity="${op}"/>`
  ).join("");

  return `<svg class="rpd-moon-svg" viewBox="-196 -196 392 392" xmlns="http://www.w3.org/2000/svg"><defs>
<radialGradient id="rpd-base" cx="38%" cy="35%" r="72%">
  <stop offset="0" stop-color="#fbf5ee"/>
  <stop offset=".42" stop-color="#e7ddd2"/>
  <stop offset=".76" stop-color="#b8aba0"/>
  <stop offset=".94" stop-color="#7c706a"/>
  <stop offset="1" stop-color="#4e4442"/>
</radialGradient>
<radialGradient id="rpd-limb" cx="44%" cy="42%" r="60%">
  <stop offset="0" stop-color="#fff" stop-opacity="0"/>
  <stop offset=".74" stop-color="#140c0e" stop-opacity="0"/>
  <stop offset=".92" stop-color="#14080a" stop-opacity=".28"/>
  <stop offset="1" stop-color="#080204" stop-opacity=".68"/>
</radialGradient>
<linearGradient id="rpd-crin" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#1e181a" stop-opacity=".68"/>
  <stop offset=".48" stop-color="#4e4648" stop-opacity=".22"/>
  <stop offset="1" stop-color="#fffaf2" stop-opacity=".34"/>
</linearGradient>
<linearGradient id="rpd-crrim" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#fffaf2" stop-opacity=".72"/>
  <stop offset=".42" stop-color="#e8ded4" stop-opacity=".14"/>
  <stop offset=".62" stop-color="#1a1416" stop-opacity=".14"/>
  <stop offset="1" stop-color="#120c0e" stop-opacity=".58"/>
</linearGradient>
${grads}
<filter id="rpd-relief" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
  <feTurbulence type="fractalNoise" baseFrequency=".024" numOctaves="4" seed="11" result="t"/>
  <feDiffuseLighting in="t" surfaceScale="1.65" diffuseConstant="1.05" lighting-color="#fff7ee" result="l">
    <feDistantLight azimuth="225" elevation="50"/>
  </feDiffuseLighting>
  <feComposite in="SourceGraphic" in2="l" operator="arithmetic" k1="1.08" k2=".18" result="m"/>
  <feComposite in="m" in2="SourceAlpha" operator="in"/>
</filter>
<filter id="rpd-maria-f" x="-15%" y="-15%" width="130%" height="130%">
  <feTurbulence type="fractalNoise" baseFrequency=".028" numOctaves="4" seed="23" result="n"/>
  <feDisplacementMap in="SourceGraphic" in2="n" scale="28" xChannelSelector="R" yChannelSelector="G" result="d"/>
  <feGaussianBlur in="d" stdDeviation="3.8"/>
</filter>
<filter id="rpd-b1" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation=".55"/></filter>
<filter id="rpd-b2" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="2.2"/></filter>
<clipPath id="rpd-clip"><circle r="${R}"/></clipPath></defs>
<g clip-path="url(#rpd-clip)">
  <g filter="url(#rpd-relief)">
    <circle r="${R}" fill="url(#rpd-base)"/>
    <g filter="url(#rpd-maria-f)">${mariaShapes}</g>
    <g transform="translate(-24 128)" fill="#fff8f0" opacity=".20" filter="url(#rpd-b2)">${tychoRays}<circle r="6.5" fill="#fffaf4" opacity=".6"/></g>
    <g transform="translate(-52 -12)" fill="#fff8f0" opacity=".16" filter="url(#rpd-b2)">${copernicusRays}<circle r="4.5" fill="#fffaf4" opacity=".5"/></g>
    <g filter="url(#rpd-b1)">${craters}</g>
  </g>
  <circle r="${R}" fill="url(#rpd-limb)"/>
</g></svg>`;
}

/** Тонкое средневековое астрономическое кольцо вокруг луны (манускриптная астролябия).
 *  В нижней дуге (6 часов) маска мягко гасит линию, чтобы кольцо не пересекало стекающую нить крови. */
function astrolabeSvg() {
  let ticks = "";
  for (let deg = 0; deg < 360; deg += 5) {
    const major = deg % 30 === 0, mid = deg % 15 === 0;
    const r1 = 224, r2 = major ? 210 : mid ? 215 : 219;
    const rad = (deg - 90) * Math.PI / 180;
    const c = Math.cos(rad), s = Math.sin(rad);
    ticks += `<line x1="${f(c * r1)}" y1="${f(s * r1)}" x2="${f(c * r2)}" y2="${f(s * r2)}" stroke="currentColor" stroke-width="${major ? ".95" : ".5"}" stroke-opacity="${major ? ".72" : mid ? ".46" : ".28"}"/>`;
  }
  // Ромбы по сторонам света (север, восток, запад — юг оставлен чистым под потёк)
  const cardinals = [0, 90, 270].map(deg =>
    `<g transform="rotate(${deg}) translate(0 -234)"><path d="M0 -5 L3.2 0 L0 5 L-3.2 0 Z" fill="currentColor" opacity=".82"/></g>`
  ).join("");
  // Тонкие знаки фаз на диагоналях
  const inters = [45, 135, 225, 315].map(deg =>
    `<g transform="rotate(${deg}) translate(0 -224)"><circle r="2.1" fill="none" stroke="currentColor" stroke-width=".7" opacity=".55"/></g>`
  ).join("");
  return `<svg class="rpd-astro-svg" viewBox="-256 -256 512 512" xmlns="http://www.w3.org/2000/svg"><defs>
<radialGradient id="rpd-amask-cut" cx="50%" cy="94%" r="22%">
  <stop offset="0" stop-color="#000"/>
  <stop offset=".55" stop-color="#000"/>
  <stop offset="1" stop-color="#fff"/>
</radialGradient>
<mask id="rpd-amask"><rect x="-256" y="-256" width="512" height="512" fill="#fff"/><rect x="-256" y="-256" width="512" height="512" fill="url(#rpd-amask-cut)"/></mask></defs>
<g mask="url(#rpd-amask)">
  <circle r="224" fill="none" stroke="currentColor" stroke-width=".75" stroke-opacity=".46"/>
  <circle r="212" fill="none" stroke="currentColor" stroke-width=".45" stroke-opacity=".28" stroke-dasharray="2 5"/>
  <circle r="234" fill="none" stroke="currentColor" stroke-width=".4" stroke-opacity=".2"/>
  ${ticks}${cardinals}${inters}
</g></svg>`;
}

/** Кровь: асимметричные потёки проступают из тёмных морей, стекают к нижнему краю; главный переваливает за край и тянется нитью к капле. */
const edgeY = x => Math.sqrt(Math.max(0, R * R - x * x));
const STREAKS = [
  { x0: -18, top: 44,  w: 7.4, ph: .4, main: true },
  { x0: 40,  top: 84,  w: 5.0, ph: 2.1 },
  { x0: -78, top: 102, w: 3.9, ph: 4.2 },
  { x0: 84,  top: 122, w: 3.1, ph: 1.3 }
];
const sx = (st, y) => st.x0 + 2.2 * Math.sin(y * .030 + st.ph) + .7 * Math.sin(y * .09 + st.ph * 2.1);
for (const st of STREAKS) st.end = st.main ? edgeY(st.x0) + 56 : edgeY(st.x0) + 2.5;

function streakSvg(st, i) {
  const { x0, top, end, w, ph, main } = st, e = edgeY(x0);
  const L = [], Rt = [], hl = [];
  for (let y = top; y <= end; y += 2) {
    const x = sx(st, y);
    let half;
    if (!main || y <= e) {
      const grow = Math.min(1, (y - top) / 48);
      half = w / 2 * (.24 + .76 * grow * grow) * (1 + .12 * Math.sin(y * .15 + ph)) * (1 + .22 * (y - top) / (end - top));
      if (main) half += w * .38 * Math.exp(-(((y - (e - 4)) / 6.5) ** 2));         // тяжёлый мениск у края диска
      else half *= 1 + .52 * Math.exp(-(((y - end + 2.2) / 3.8) ** 2));            // бусина, повисшая на кромке
    } else {
      const k = (y - e) / (end - e);                                               // вытянутая нить за краем
      half = Math.max(.85, w / 2 * Math.exp(-k * 5.2) * 1.18) + 1.35 * Math.exp(-(((y - end + 2) / 3.4) ** 2));
    }
    L.push(`${f(x - half)} ${f(y)}`); Rt.unshift(`${f(x + half)} ${f(y)}`);
    if (y > top + 12 && y < (main ? e + 42 : end - 1.5)) hl.push(`${f(x - half * .34)} ${f(y)}`);
  }
  const d = `M${L.join(" L")} L${Rt.join(" L")} Z`;
  const ox = sx(st, top + 10);
  // Мягкое пятно просачивания у истока потёка (в тени лунного моря)
  const seep = `<ellipse cx="${f(ox)}" cy="${f(top + 14)}" rx="${f(w * 1.1)}" ry="${f(w * 1.8)}" fill="#320006" opacity=".36" filter="url(#rpd-seep)"/>`;
  return `<g class="rpd-rv rpd-rv${i}">
<mask id="rpd-sm${i}" maskUnits="userSpaceOnUse" x="-196" y="-196" width="392" height="600"><rect x="-196" y="${top}" width="392" height="440" fill="url(#rpd-sfade${i})"/></mask>
<linearGradient id="rpd-sfade${i}" gradientUnits="userSpaceOnUse" x1="0" y1="${top}" x2="0" y2="${top + 52}"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#fff"/></linearGradient>
${seep}
<g mask="url(#rpd-sm${i})">
  <path d="${d}" fill="url(#rpd-blood)" filter="url(#rpd-se)"/>
  <path d="M${hl.join(" L")}" fill="none" stroke="#ffd8cc" stroke-opacity=".36" stroke-width=".85" stroke-linecap="round" filter="url(#rpd-sb)"/>
</g></g>`;
}

function dripsSvg() {
  return `<svg class="rpd-drips" viewBox="-196 -196 392 392" xmlns="http://www.w3.org/2000/svg"><defs>
<linearGradient id="rpd-blood" x1="0" y1="0" x2="1" y2="0">
  <stop offset="0" stop-color="#220003"/>
  <stop offset=".32" stop-color="#8b0915"/>
  <stop offset=".58" stop-color="#5a040c"/>
  <stop offset="1" stop-color="#190002"/>
</linearGradient>
<filter id="rpd-se" x="-30%" y="-2%" width="160%" height="104%"><feGaussianBlur stdDeviation=".3"/></filter>
<filter id="rpd-sb" x="-50%" y="-5%" width="200%" height="110%"><feGaussianBlur stdDeviation=".45"/></filter>
<filter id="rpd-seep" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="3.2"/></filter></defs>
${STREAKS.map(streakSvg).join("")}</svg>`;
}

const DROP = `<svg viewBox="0 0 64 92" xmlns="http://www.w3.org/2000/svg">
<defs>
  <radialGradient id="rpd-dg" cx="38%" cy="62%" r="64%">
    <stop offset="0" stop-color="#d61828"/>
    <stop offset=".45" stop-color="#7c0610"/>
    <stop offset=".85" stop-color="#320105"/>
    <stop offset="1" stop-color="#160002"/>
  </radialGradient>
  <radialGradient id="rpd-dsub" cx="56%" cy="76%" r="38%">
    <stop offset="0" stop-color="#ff5a48" stop-opacity=".42"/>
    <stop offset="1" stop-color="#ff2030" stop-opacity="0"/>
  </radialGradient>
  <filter id="rpd-db"><feGaussianBlur stdDeviation="1.4"/></filter>
</defs>
<path d="M32 1 C32 1 5 42 5 62 A27 27 0 0 0 59 62 C59 42 32 1 32 1 Z" fill="url(#rpd-dg)"/>
<path d="M32 1 C32 1 5 42 5 62 A27 27 0 0 0 59 62 C59 42 32 1 32 1 Z" fill="url(#rpd-dsub)"/>
<path d="M16 53 C17 44 23 35 27 28" stroke="#ffe4dc" stroke-opacity=".56" stroke-width="3.2" stroke-linecap="round" fill="none" filter="url(#rpd-db)"/>
<ellipse cx="21" cy="68" rx="3.4" ry="5.4" fill="#ffd8d8" opacity=".24" filter="url(#rpd-db)"/></svg>`;

/** Знаки строки часов (16×16, цвет — currentColor): серп ночи, песочные часы с застывшим песком, рассвет, капля по краям. */
const IC = {
  night: `<svg viewBox="0 0 16 16"><path fill="currentColor" d="M10.6 1.6a6.6 6.6 0 1 0 3.9 10.6A5.4 5.4 0 0 1 10.6 1.6Z"/></svg>`,
  hour: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"><path d="M3.8 1.6h8.4M3.8 14.4h8.4"/><path d="M5 1.8c0 3.2 2.6 4.3 2.6 6.2S5 11 5 14.2M11 1.8c0 3.2-2.6 4.3-2.6 6.2S11 11 11 14.2"/><path d="M6.4 4.3h3.2L8 6.3Z" fill="currentColor" stroke="none"/><path d="M6.1 14.1 8 11.6l1.9 2.5Z" fill="currentColor" stroke="none"/><path d="M8 7.4v1.4M8 9.8v.4" stroke-width=".8"/></svg>`,
  dawn: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"><path d="M1.6 12.6h12.8M4 15h8"/><path d="M4.4 12.6a3.6 3.6 0 0 1 7.2 0"/><path d="M8 4.2v2M3.2 6.4l1.4 1.4M12.8 6.4l-1.4 1.4M1.2 10.2h1.6M13.2 10.2h1.6"/></svg>`,
  drop: `<svg viewBox="0 0 16 16"><path fill="currentColor" d="M8 1.2S3.6 7.3 3.6 10.2a4.4 4.4 0 0 0 8.8 0C12.4 7.3 8 1.2 8 1.2Z"/><path d="M5.9 9.2c.1-1 .6-2 1.1-2.8" stroke="#fff" stroke-opacity=".45" stroke-width=".9" stroke-linecap="round" fill="none"/></svg>`
};

/** Строка часов ячейками: ночь, час, до рассвета (until — уже с <b> на числе). */
export function moonMeta(night, time, until) {
  return `<i class="rpd-end">${IC.drop}</i><span class="rpd-cell"><i class="rpd-ic">${IC.night}</i>${night}</span><span class="rpd-cell"><i class="rpd-ic">${IC.hour}</i>${time}</span><span class="rpd-cell"><i class="rpd-ic">${IC.dawn}</i>${until}</span><i class="rpd-end">${IC.drop}</i>`;
}

/** Разнокалиберное звёздное небо: избегает диска луны, чтобы звёзды не просвечивали сквозь неё. */
function starsMarkup() {
  const rnd = seeded(17);
  const out = [];
  let tries = 0;
  while (out.length < 76 && tries++ < 360) {
    const left = rnd() * 100, top = rnd() * 94;
    // Исключаем центральную зону луны (ориентир 50% × 30%) и текстовый блок по центру снизу
    const dx = (left - 50) * 1.55, dy = top - 30;
    if (dx * dx + dy * dy < 340) continue;
    if (left > 24 && left < 76 && top > 52 && top < 88) continue;
    const tier = out.length < 8 ? "is-hi" : out.length < 28 ? "is-mid" : "is-dim";
    const op = tier === "is-hi" ? (.55 + rnd() * .35) : tier === "is-mid" ? (.28 + rnd() * .35) : (.12 + rnd() * .24);
    const delay = f(rnd() * 7);
    const dur = f(4.2 + rnd() * 4.5);
    out.push(`<i class="${tier}" style="left:${f(left)}%;top:${f(top)}%;--so:${op.toFixed(2)};animation-delay:${delay}s;animation-duration:${dur}s"></i>`);
  }
  return out.join("");
}

/** Разметка «Кровавой луны».
 *  t — перевод ключа VTM20.Pause.*, meta — строка «ночь · час · до рассвета», dateText — дата хроники,
 *  banner — { chapter, quote } (название главы и эпиграф из настроек мира или Ширмы Рассказчика). */
export function moonMarkup(t, meta, dateText = "", banner = {}) {
  const x = sx(STREAKS[0], STREAKS[0].end), tip = STREAKS[0].end;   // кончик главного ручья, в единицах SVG луны
  const dateRow = dateText ? `<div class="rpd-date" data-rp-date><i></i><span>${dateText}</span><i></i></div>` : "";
  const chapterRow = banner.chapter ? `<div class="rpd-chapter" data-rp-chapter>${banner.chapter}</div>` : "";
  const leadText = banner.quote || t("LeadMoon");
  return `<div class="rpd-world"></div><div class="rpd-sky"></div><div class="rpd-stars">${starsMarkup()}</div>
<div class="rpd-clouds"><div class="rpd-cloud rpd-cloud-a"></div><div class="rpd-cloud rpd-cloud-b"></div></div>
<div class="rpd-stage" style="--tip-x:${f(x)};--tip-y:${f(tip)}">
  <div class="rpd-halo rpd-halo-pale"></div>
  <div class="rpd-halo rpd-halo-blood"></div>
  <div class="rpd-astro">${astrolabeSvg()}</div>
  <div class="rpd-moon">
    ${moonSvg()}
    <div class="rpd-umbra rpd-umbra-mul"></div>
    <div class="rpd-umbra rpd-umbra-glow"></div>
    <div class="rpd-moon-rim"></div>
  </div>
  ${dripsSvg()}
  <div class="rpd-neck"></div>
  <div class="rpd-bead"></div>
  <div class="rpd-drop"><div class="rpd-hang">${DROP}</div></div>
  <div class="rpd-ripple"></div>
  <div class="rpd-text">
    ${dateRow}
    ${chapterRow}
    <h1 class="rpd-title">${t("Title")}</h1>
    <p class="rpd-lead">${leadText}</p>
    <div class="rpd-meta" data-rp-meta>${meta}</div>
  </div>
</div>
<div class="rpd-foot">${t("Foot")}</div>`;
}
