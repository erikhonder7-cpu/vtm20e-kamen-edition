// module/ui/vitals-fold.mjs
// Сворачивание шкал листа без подвисаний (приём FLIP). Раньше высота шкал анимировалась через grid-template-rows: на каждом
// кадре браузер заново раскладывал и перерисовывал весь лист (мрамор, обсидиан, сотни точек) — на слабых машинах это фриз.
// Теперь раскладка меняется один раз, а глазу показывается движение: содержимое ниже шкал едет сдвигом (transform),
// карточки шкал гаснут и проявляются (opacity) — это видеокарта двигает готовую картинку, без перерисовки.
//   · закрыть: карточки гаснут → шкалы схлопываются разом → содержимое ниже подъезжает снизу на место;
//   · открыть: шкалы раскрываются разом → содержимое ниже съезжает с их места вниз, карточки проявляются поверх.
// Без анимаций (prefers-reduced-motion) — просто переключение класса.

const EASE = "cubic-bezier(.4, 0, .2, 1)";
const SLIDE = 300, FADE = 140;

/**
 * Соседи шкал, которые сдвинутся при смене их высоты: открытая вкладка (подвал внизу сетки не двигается). Скрытые вкладки
 * лежат в той же ячейке сетки и заранее разложены (r-warm) — их не трогаем: сдвиг сделал бы их слоями, и браузер разом
 * дорисовал бы все вкладки листа (замер: кадр в 330 мс на первом сворачивании).
 */
const following = wrap => [...(wrap.parentElement?.children ?? [])]
  .filter(el => el !== wrap && (wrap.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
    && !(el.classList.contains("tab") && !el.classList.contains("active")) && getComputedStyle(el).visibility !== "hidden");

/**
 * Свернуть или развернуть шкалы плавно.
 * @param {HTMLElement} wrap — section.r-vitals-wrap
 * @param {boolean} closed — новое состояние
 */
export async function foldVitals(wrap, closed) {
  if (!wrap) return;
  const fold = wrap.querySelector(".r-vitals-fold"), sum = wrap.querySelector(".r-vs-sum");
  for (const a of wrap._vfAnims ?? []) a.cancel();             // повторный щелчок посреди движения — начать с чистого
  wrap._vfAnims = [];
  const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  if (reduce || !fold) { wrap.classList.toggle("is-closed", closed); return; }
  const track = a => (wrap._vfAnims.push(a), a);

  // закрытие: сперва гасим карточки на месте (прозрачность — без перераскладки)
  if (closed && !wrap.classList.contains("is-closed")) {
    const out = track(fold.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE, easing: "ease-out", fill: "forwards" }));
    try { await out.finished; } catch { return; }              // отменили новым щелчком
  }

  const sibs = following(wrap);
  const before = sibs.map(el => el.getBoundingClientRect().top);
  wrap.classList.add("is-snap");                                // CSS-переходы высоты выключены: раскладка — один раз
  wrap.classList.toggle("is-closed", closed);
  const after = sibs.map(el => el.getBoundingClientRect().top);
  for (const a of wrap._vfAnims) a.cancel();                    // погасшие карточки уже схлопнуты — заливку снимаем

  sibs.forEach((el, i) => {
    const dy = before[i] - after[i];
    if (Math.abs(dy) < 1) return;
    track(el.animate([{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }], { duration: SLIDE, easing: EASE }));
  });
  if (!closed) track(fold.animate([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "translateY(0)" }],
    { duration: SLIDE, easing: EASE }));
  if (sum && closed) track(sum.animate([{ opacity: 0 }, { opacity: 1 }], { duration: SLIDE, easing: "ease-out" }));
  await Promise.allSettled(wrap._vfAnims.map(a => a.finished));
  wrap.classList.remove("is-snap");
}

/**
 * Открытая вкладка — своим слоем, заранее и в простое (класс r-layer → will-change: transform, styles/r-sheet.css).
 * Сдвиг вкладки при сворачивании шкал требует слоя; созданный прямо на щелчке, он стоит разовой растеризации на видеокарте
 * (замер в Тёмных веках: кадр 325 мс). В простое после открытия листа или смены вкладки этот кадр незаметен — ничего не
 * движется, — а сворачивание и разворачивание идут ровно (худший кадр ~11 мс). Слой — только у открытой вкладки:
 * держать слоями все вкладки — лишняя память и та же цена при каждой смене вкладки.
 */
export function layerActivePane(root) {
  if (!root) return;
  clearTimeout(root._vfLayerT);
  for (const el of root.querySelectorAll(".r-pane.r-layer:not(.active)")) el.classList.remove("r-layer");
  const idle = cb => (globalThis.requestIdleCallback ?? (f => setTimeout(f, 50)))(cb, { timeout: 1500 });
  root._vfLayerT = setTimeout(() => idle(() => root.querySelector(".r-pane.tab.active")?.classList.add("r-layer")), 600);
}
