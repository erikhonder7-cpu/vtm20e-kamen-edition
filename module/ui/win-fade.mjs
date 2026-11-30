// module/ui/win-fade.mjs
// Закрытие окон системы без пролага. Foundry закрывает окно так: прячет содержимое (display: none) и за 250 мс сжимает
// рамку по высоте — каждый кадр фон окна (в Тёмных веках — мрамор) перерисовывается заново, и первый кадр видеокарта
// растеризует 130–140 мс (замер на листе вампира). Здесь окно заранее, в простое после открытия, — своим слоем
// (will-change: opacity, styles/r-core.css, .r-win-layer), а закрытие — затухание этого слоя (150 мс, без перерисовки),
// после него Foundry убирает окно сразу (animate: false).
// Только opacity: transform на окне сделал бы его опорой для position: fixed внутри (выпадающие списки, подсказки).

const reduced = () => !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
const idle = f => (window.requestIdleCallback ?? (g => setTimeout(g, 200)))(f, { timeout: 1500 });

/** Окно — своим слоем, в простое (первая растеризация слоя не на щелчке). */
export function layerWindow(el) {
  if (!el || el.classList.contains("r-win-layer")) return;
  idle(() => el.isConnected && el.classList.add("r-win-layer"));
}

/** Перед super.close: окно гаснет; вернуть параметры закрытия без анимации Foundry. */
export async function fadeOut(app, options = {}) {
  const el = app.element;
  if (options.animate === false || !el?.isConnected || app.minimized || reduced()) return options;
  if (app._rFading) { await app._rFading; return { ...options, animate: false }; }
  // класс слоя обычно уже стоит; ничего наследуемого на корне не меняем (pointer-events: none — пересчёт стилей всех
  // ~2000 элементов листа, 110 мс на первом кадре)
  el.classList.add("r-win-layer");
  app._rFading = el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: "ease-in", fill: "forwards" }).finished.catch(() => {});
  await app._rFading;
  app._rFading = null;
  return { ...options, animate: false };
}
