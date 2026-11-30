// module/data/trait-rules.mjs
// Противоречия между достоинствами и недостатками при создании персонажа.
//
// «block» — запрет прямо записан в тексте черты (data/merits.json, V20): такую пару взять нельзя.
// «warn»  — черта рассчитана на определённую секту; взять можно, но мастер предупредит,
//           решает рассказчик.

import { Codex } from "./codex.mjs";

/** Пары, которые прямо несовместимы по тексту черт. */
const EXCLUSIVE = [
  ["Ранняя пташка", "Глубокий сон"],
  ["Гигант", "Коротышка"]
];

/** Недостатки «только Камарилья» (V20, текст черт). */
const CAMARILLA_ONLY = ["Жертва Маскарада", "Сорванный дебют", "Бывший Принц", "Цель Кровавой Охоты", "Посмешище"];

const ruOf = n => Codex.meritRu(n);

/** Что мешает взять черту name при уже выбранных names. */
export function blockerFor(name, names) {
  const rn = ruOf(name), byRu = new Map(names.map(x => [ruOf(x), x]));
  for (const [a, b] of EXCLUSIVE) {
    if (rn === a && byRu.has(b)) return byRu.get(b);
    if (rn === b && byRu.has(a)) return byRu.get(a);
  }
  return null;
}

/**
 * Проверка набора черт.
 * @param {string[]} names — выбранные достоинства и недостатки
 * @param {{sectKey?: string}} ctx
 * @returns {{level: "block"|"warn", key: string, data: object}[]}
 */
export function checkTraits(names, { sectKey = "" } = {}) {
  const out = [], byRu = new Map(names.map(x => [ruOf(x), x]));
  for (const [a, b] of EXCLUSIVE) if (byRu.has(a) && byRu.has(b)) out.push({ level: "block", key: "Exclusive", data: { a: byRu.get(a), b: byRu.get(b) } });
  if (sectKey && sectKey !== "camarilla")
    for (const n of CAMARILLA_ONLY) if (byRu.has(n)) out.push({ level: "warn", key: "CamarillaOnly", data: { name: byRu.get(n) } });
  return out;
}
