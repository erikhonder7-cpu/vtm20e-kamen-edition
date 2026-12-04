// module/ui/city-state.mjs
// Карта города — изменяемое состояние одним объектом: карта MapLibre, инструмент, выбранное, черновик зоны, данные мира.
// Все части карты (citymap.mjs и вынесенные из него файлы) читают и меняют его поля.

export const S = {
  gl: null,   // maplibregl
  map: null,
  pins: new Map(),   // id → { marker, sig }
  tool: "select",   // select | marker | zone
  picked: null,   // { kind: "marker"|"poi"|"zone"|"found", id }
  draft: [],   // вершины новой зоны [lat, lng]
  drawGround: "slums",   // какие угодья чертит инструмент «Угодья»
  search: "",
  found: [],
  busy: false,
  opening: null,   // идущее открытие шторы (openCity) — повторный вызов ждёт его
  saveTimer: null,
  echo: null,
  state: null,   // данные мира (все города)
  privates: {},   // личные метки: { cityId: [...] }
  presets: {},   // готовые данные городов: { presetId: {...} }
  metros: {},   // сети метро: { presetId: {...} }
  presetIndex: null,   // data/cities/index.json
  icons: null,   // картинки значков для слоя мест
  shownCity: null,   // город, который сейчас на карте
  charPins: new Map(),   // actorId → { marker, sig }
  placing: null,   // актёр, которого ставят на карту следующим щелчком
  raf: null,
  lastLabels: 0,
  menuFolder: null,   // папка, у которой раскрыто меню «⋯»
};

export const city = () => S.state.cities[S.state.current] ?? Object.values(S.state.cities)[0];
export const preset = () => S.presets[city().preset];

export function poiIndex() {
  const out = new Map();
  for (const f of preset()?.folders ?? []) for (const m of f.markers) out.set(m.id, { base: m, folder: f });
  return out;
}

const mapHost = {};
export function registerCityHost(host) { Object.assign(mapHost, host); }
export const poiView = (...a) => mapHost.poiView?.(...a);
export const openCity = (...a) => mapHost.openCity?.(...a);
export const drawOverlay = (...a) => mapHost.drawOverlay?.(...a);
export const pick = (...a) => mapHost.pick?.(...a);
export const fly = (...a) => mapHost.fly?.(...a);
export const drawBody = (...a) => mapHost.drawBody?.(...a);
