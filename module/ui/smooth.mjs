// module/ui/smooth.mjs
// Плавное раскрытие и сворачивание карточек, которые переключаются классом (библиотека, строки Даров и ритуалов на листе,
// строки Дисциплин, карточки Сфер и Арканоев…). Приём FLIP, как у шкал листа (module/ui/vitals-fold.mjs): анимация высоты
// перекладывала на каждом кадре весь длинный список (библиотека — до ~800 карточек: 25–60 мс на кадр, рывки). Теперь:
//   · раскладка меняется один раз;
//   · сама карточка открывается «шторкой» — обрезкой снизу (clip-path), без перекладки;
//   · всё, что ниже неё и видно на экране, едет сдвигом (transform) — это видеокарта двигает готовую картинку.
// Сворачивание — то же в обратную сторону: шторка закрывается, нижнее подъезжает, а класс снимается в конце движения.
// Блоки <details> раскрываются плавно силами CSS (styles/r-core.css, ::details-content).
// Без анимаций (prefers-reduced-motion) — просто переключение.

const EASE = "cubic-bezier(.4, 0, .2, 1)";
const reduced = () => !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

/** Прокручиваемый предок (граница, дальше которой сдвигать нечего). */
function scrollRoot(el) {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if (o === "auto" || o === "scroll") return n;
    if (n.classList.contains("window-content")) return n;
  }
  return document.body;
}

/** Что ниже карточки на каждом уровне вложенности до прокручиваемого предка — только видимое сейчас на экране. */
function movers(el, root) {
  const out = [], bottom = Math.min(innerHeight, root.getBoundingClientRect().bottom) + 40;
  for (let n = el; n && n !== root; n = n.parentElement) {
    for (let s = n.nextElementSibling; s; s = s.nextElementSibling) {
      if (s.hidden || s.offsetParent === null) continue;
      const r = s.getBoundingClientRect();
      if (r.top > bottom) break;                           // дальше — за краем окна, их не видно
      out.push([s, r.top]);
    }
  }
  return out;
}

/**
 * Перевести карточку в состояние open плавно.
 * @param {HTMLElement} el — карточка, чья высота меняется
 * @param {boolean} open — новое состояние
 * @param {(open: boolean) => void} apply — выставить состояние (классы)
 * @param {{duration?: number}} [o]
 */
export function smoothSet(el, open, apply, { duration = 240 } = {}) {
  if (!el) return apply(open);
  for (const a of el._smooth ?? []) a.cancel();
  el._smooth = [];
  if (reduced() || !el.isConnected || el.offsetParent === null) return apply(open);
  const root = scrollRoot(el), list = movers(el, root);
  // замер — без CSS-переходов внутри (у части карточек max-height с переходом: замер дал бы начальное значение)
  el.classList.add("r-smooth-measure");
  const h0 = el.getBoundingClientRect().height;
  apply(open);
  const h1 = el.getBoundingClientRect().height;
  const after = list.map(([s]) => s.getBoundingClientRect().top);
  if (!open) apply(true);                                  // сворачивание: раскладка прежняя до конца движения
  void el.offsetHeight;
  el.classList.remove("r-smooth-measure");
  const dh = h1 - h0;
  if (Math.abs(dh) < 1) { if (!open) apply(false); return; }
  const track = a => (el._smooth.push(a), a);
  const opt = { duration, easing: EASE };
  if (open) {
    // карточка уже полной высоты — шторка открывается снизу; нижнее съезжает со старого места на новое
    track(el.animate([{ clipPath: `inset(0 0 ${dh}px 0)` }, { clipPath: "inset(0 0 0 0)" }], opt));
    list.forEach(([s, top], i) => { const d = top - after[i]; if (Math.abs(d) >= 1) track(s.animate([{ transform: `translateY(${d}px)` }, { transform: "translateY(0)" }], opt)); });
  } else {
    // раскладка ещё открытая — шторка закрывается, нижнее поднимается на будущее место; в конце — класс и раскладка разом
    track(el.animate([{ clipPath: "inset(0 0 0 0)" }, { clipPath: `inset(0 0 ${-dh}px 0)` }], { ...opt, fill: "forwards" }));
    list.forEach(([s, top], i) => { const d = after[i] - top; if (Math.abs(d) >= 1) track(s.animate([{ transform: "translateY(0)" }, { transform: `translateY(${d}px)` }], { ...opt, fill: "forwards" })); });
    const anims = [...el._smooth];
    // в конце — класс без CSS-переходов карточки (у части max-height с переходом: вторая анимация поверх первой)
    Promise.all(anims.map(a => a.finished)).then(() => {
      el.classList.add("r-smooth-measure"); apply(false); void el.offsetHeight; el.classList.remove("r-smooth-measure");
      for (const a of anims) a.cancel(); el._smooth = [];
    }, () => {});
  }
}

/** Переключить класс cls у карточки плавно; вернуть новое состояние. */
export function smoothToggleClass(el, cls, force) {
  const open = force ?? !el.classList.contains(cls);
  smoothSet(el, open, on => el.classList.toggle(cls, on));
  return open;
}
