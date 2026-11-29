// module/data/text.mjs
// HTML → простой текст для подсказок, превью и поиска. Блочные теги (абзац, пункт, ячейка, перенос) — пробелом,
// строчные (<b>, <em>, <a>…) — без пробела, чтобы «<b>Сон</b>,» не стало «Сон ,»; сущности (&lt; &nbsp; &#8212;) раскрыты.

const ENT = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", laquo: "«", raquo: "»", mdash: "—", ndash: "–", hellip: "…", times: "×", minus: "−" };
const BLOCK = /<(?:br|hr|\/?(?:p|div|li|ul|ol|h[1-6]|tr|td|th|table|thead|tbody|blockquote|section|dt|dd|dl))\b[^>]*>/gi;

export function plainText(html) {
  return String(html ?? "")
    .replace(BLOCK, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] !== "#" ? ENT[e.toLowerCase()] ?? m
      : String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))))
    .replace(/\s+/g, " ")
    .replace(/ ([,.;:!?»)])/g, "$1")
    .trim();
}

/** Текст для превью и подсказок без служебных заголовков разделов («Описание», «Система»): в одну строку они читаются
 *  как часть фразы — «Описание Персонаж одинаково…». Таблицы тоже выкидываются: в строку они слипаются в кашу из чисел
 *  («Точки Поколение Запас крови… 12-е 11 1 5 • 11-е 12 1 5») — их видно, когда описание раскрыто целиком. */
export function plainBody(html) {
  return plainText(String(html ?? "").replace(/<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/gi, " ").replace(/<table\b[\s\S]*?<\/table>/gi, " "));
}
