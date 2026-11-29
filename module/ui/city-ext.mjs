// module/ui/city-ext.mjs
// Реестр расширений карты города (модули регистрируют их на init). Вынесено из citymap.mjs: здесь нет состояния карты.
import { CITY_KINDS, SEAL_SVG, CITY_CATEGORIES, WAX } from "./city-kinds.mjs";

/**
 * Расширения карты (модули): свои стили карты, готовые города, слои, кнопки, режимы щелчка, виды объектов в инспекторе,
 * разметка поверх карты, доска режимов (вкладки над картой), печати. Регистрируются до открытия шторы — на init.
 * Пустая система — общий инструмент: свои города, метки, папки, зоны, персонажи, часы, современные стили.
 */
export const EXT = { styles: [], presets: [], overlays: [], tools: [], toolModes: [], toolGroups: [], acts: {}, clicks: [], kinds: {}, mounts: [], boards: [], seals: [],
  // виды мест модуля (k меток готового города): { ключ: { icon: "fa-…", cat: "power", svg: "modules/…/эмблема.svg" } }
  placeKinds: {},
  // виды меток модуля (категории в окне метки): эмблема печати по ключу и подписи групп в выборе вида
  catSvg: {}, catGroups: {},
  // сургучные печати вместо кружков с глифом не только в эпоху Революции: () => true, пока модулю нужно
  sealed: [],
  // Стратегия города (module/ui/strategy.mjs): заготовки секторов и кварталы, к которым их можно привязать
  strategy: { presets: [], districts: [] } };
export function registerCityExtension(e = {}) {
  if (e.strategy?.presets) EXT.strategy.presets.push(...[].concat(e.strategy.presets));
  if (e.strategy?.districts) EXT.strategy.districts.push(...[].concat(e.strategy.districts));
  // toolGroups: [{ label, html: api => "кнопки" }] — своя группа кнопок с подписью на панели карты (после «Слоёв»)
  for (const k of ["styles", "presets", "overlays", "tools", "toolModes", "toolGroups", "clicks", "mounts", "boards", "seals", "sealed"]) if (e[k]) EXT[k].push(...[].concat(e[k]));
  if (e.acts) Object.assign(EXT.acts, e.acts);
  if (e.kinds) Object.assign(EXT.kinds, e.kinds);
  for (const [k, v] of Object.entries(e.placeKinds ?? {})) {
    EXT.placeKinds[k] = v;
    CITY_KINDS[k] = [v.icon ?? "fa-location-dot", v.cat ?? "other"];
    if (v.svg) SEAL_SVG.add(k);
  }
  // свои виды меток: { ключ: { label, icon: "fa-…", color, group, svg?, wax?: [светлый, тёмный] } }, группы — catGroups: { группа: подпись }
  for (const [k, v] of Object.entries(e.categories ?? {})) {
    CITY_CATEGORIES[k] = { icon: v.icon ?? "fa-location-dot", color: v.color ?? "#b9b1a9", chronicle: true, group: v.group ?? "chronicle", label: v.label };
    if (v.svg) { EXT.catSvg[k] = v.svg; SEAL_SVG.add(k); }
    if (v.wax) WAX[k] = v.wax;
  }
  Object.assign(EXT.catGroups, e.catGroups ?? {});
}
