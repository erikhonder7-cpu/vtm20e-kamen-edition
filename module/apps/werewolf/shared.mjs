// module/apps/werewolf/shared.mjs
// Общие вспомогательные функции и разметка окон оборотней (W20):
// вынесены в листовой модуль, чтобы подмодули (fetishes, kin, spirits, challenge, fomori, sept, umbra)
// не создавали циклических импортов с werewolf.mjs.

import { Codex } from "../../data/codex.mjs";
import { SYSTEM_PATH } from "../../config.mjs";

export const t = (k, d) => d ? game.i18n.format(`VTM20.Werewolf.${k}`, d) : game.i18n.localize(`VTM20.Werewolf.${k}`);
export const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
export const W = () => Codex.werewolf ?? { breeds: [], auspices: [], tribes: [], forms: [], gifts: [], rites: [], rank: {}, rankNames: [] };

// в Тёмных веках W() — данные эпохи; Дар или ритуал другой эпохи (персонаж из другой хроники, перенос из компендия) — из полных данных W20 или эпохи
const findIn = (list, key) => list?.find(x => x.key === key);
export const giftOf = key => findIn(W().gifts, key) ?? findIn(Codex.werewolfW20?.gifts, key) ?? findIn(Codex.werewolfDA?.gifts, key) ?? null;
export const riteOf = key => findIn(W().rites, key) ?? findIn(Codex.werewolfW20?.rites, key) ?? findIn(Codex.werewolfDA?.rites, key) ?? null;

// путь от корня: относительный url() в CSS-переменной считался бы от файла стилей
export const wwGlyphSrc = name => foundry.utils.getRoute(`${SYSTEM_PATH}/assets/werewolf/${name}.png`);
/** Знак рода Фера; у Аджаба, Моколе и Рокеа он длинный и плоский — в узкой ячейке ему дают ширину (is-wide). */
const FERA_WIDE = new Set(["ajaba", "mokole", "rokea"]);
export const feraSym = key => ({ src: wwGlyphSrc(`fera-${key}`), wide: FERA_WIDE.has(key) });
/** Знак маской, залитой лунным серебром (цвет задаёт CSS: .r-wg). */
export const wwGlyph = (name, cls = "") => `<span class="r-sym r-wg${cls ? ` ${cls}` : ""}" style="--sym: url('${wwGlyphSrc(name)}')" aria-hidden="true"></span>`;

/** Шапка окна: знак в лунном кольце, надзаголовок, заголовок и строка под ним. */
export const wwHead = ({ glyph, icon, kicker = "", title = "", sub = "" }) => `<header class="r-wh">
    <span class="r-wh-sigil">${glyph ? wwGlyph(glyph) : `<i class="fa-solid ${icon ?? "fa-paw"}"></i>`}</span>
    <span class="r-wh-text">${kicker ? `<small>${kicker}</small>` : ""}<b>${title}</b>${sub ? `<span>${sub}</span>` : ""}</span>
  </header>`;

/**
 * Окно выбора: шапка, пояснение и карточки — щелчок по карточке и есть выбор (без ряда кнопок внизу, закрыть — крестиком).
 * cards: [{ key, glyph | icon, title, sub, note, badge, disabled, cls }]; возвращает key выбранной карточки или null.
 */
export async function wwPick({ title, icon = "fa-paw", head = "", lead = "", cards, width = 520, cls = "", after = "" }) {
  let picked = null;
  const card = c => `<button type="button" class="r-wc-card${c.cls ? ` ${c.cls}` : ""}" data-pick="${esc(c.key)}"${c.disabled ? " disabled" : ""}>
      <span class="r-wc-mark">${c.glyph ? wwGlyph(c.glyph) : `<i class="fa-solid ${c.icon ?? "fa-circle"}"></i>`}</span>
      <span class="r-wc-body"><b>${c.title}</b>${c.sub ? `<small>${c.sub}</small>` : ""}${c.note ? `<em>${c.note}</em>` : ""}</span>
      ${c.badge ? `<span class="r-wc-badge">${c.badge}</span>` : ""}</button>`;
  await foundry.applications.api.DialogV2.wait({
    window: { title, icon: `fa-solid ${icon}` }, classes: ["vtm20", "r-dialog", "r-type-werewolf", "r-wc-dlg", ...(cls ? [cls] : [])],
    position: { width }, rejectClose: false,
    content: `<div class="r-wc">${head}${lead ? `<p class="r-wc-lead">${lead}</p>` : ""}<div class="r-wc-cards">${cards.map(card).join("")}</div>${after}</div>`,
    buttons: [{ action: "cancel", label: game.i18n.localize("VTM20.Common.Cancel") }],
    render: (ev, dlg) => dlg.element.querySelectorAll("[data-pick]").forEach(b => b.addEventListener("click", () => { picked = b.dataset.pick; dlg.close(); }))
  });
  return picked;
}

/** Потратить Ярость или Гнозис (текущий пул). */
export async function spend(actor, what, n = 1) {
  const cur = actor.system.werewolf[what].value;
  if (cur < n) { ui.notifications.warn(t(what === "rage" ? "NoRage" : "NoGnosis", { n })); return false; }
  await actor.update({ [`system.werewolf.${what}.value`]: cur - n });
  return true;
}
