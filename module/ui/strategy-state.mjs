// module/ui/strategy-state.mjs
// Изменяемое состояние strategy.mjs одним объектом: все части читают и меняют его поля.

export const ST = {
  me: null,   // выбранный персонаж игрока
  host: null,   // штора «Город», на которой висит доска
  mode: "map",   // map — карта, strategy — доска
  view: "map",   // вкладка доски: map | turn | reports | setup
  sel: null,   // выбранный гекс
  editBid: null,   // заявка в правке
  hist: null,   // номер хода, на который смотрим в истории
  // масштаб соты: k — во сколько раз крупнее «вписанного» вида, cx/cy — центр; base — рамка всех гексов; focus — подсвеченная сфера
  zoom: { k: 1, cx: null, cy: null },
  base: null,
  focus: null,
  dragged: false,
};

/** Видимая часть соты при текущем масштабе: ширина и высота — доля «вписанного» вида, центр — zoom.cx/cy. */
export function viewOf() {
  const w = ST.base.w / ST.zoom.k, h = ST.base.h / ST.zoom.k;
  ST.zoom.cx ??= ST.base.minX + ST.base.w / 2; ST.zoom.cy ??= ST.base.minY + ST.base.h / 2;
  return { x: ST.zoom.cx - w / 2, y: ST.zoom.cy - h / 2, w, h };
}
