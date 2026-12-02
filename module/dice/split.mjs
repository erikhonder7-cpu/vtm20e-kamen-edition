// module/dice/split.mjs
// Разделение пула кубиков (Multiple Actions, V20 гл. 6 / V20 Dark Ages гл. 8):
//   · «v20» (по умолчанию) — из 1-го действия вычитается N, из 2-го — N+1, из k-го — N+k−1 (нарастающий штраф).
//   · «equal» — равное деление пула на N (упрощённый режим).

const t = (k, d) => d ? game.i18n.format(`VTM20.${k}`, d) : game.i18n.localize(`VTM20.${k}`);

/** Применить разделение пула к basePool. Возвращает { pool, delta, label }. */
export function applyActionSplit(basePool, actions, { mode = "v20", step = 1 } = {}) {
  const n = Math.max(1, Number(actions) || 1);
  const base = Math.max(0, Number(basePool) || 0);
  if (n <= 1) return { pool: base, delta: 0, label: "" };
  const s = Math.min(n, Math.max(1, Number(step) || 1));
  if (mode === "equal") {
    const part = Math.floor(base / n);
    return { pool: part, delta: part - base, label: t("Roll.MultiActions", { n }) };
  }
  const pen = n + (s - 1);
  const part = Math.max(0, base - pen);
  return { pool: part, delta: part - base, label: t("Roll.MultiActionStep", { step: s, n }) };
}

/** Данные для панели выбора режима и номера действия в RollDialog и AttackDialog. */
export function splitContext(basePool, actions, mode = "v20", step = 1) {
  const n = Math.max(1, Number(actions) || 1);
  if (n <= 1) return null;
  const s = Math.min(n, Math.max(1, Number(step) || 1));
  const base = Math.max(0, Number(basePool) || 0);
  return {
    n,
    isV20: mode !== "equal",
    isEqual: mode === "equal",
    equalPool: Math.floor(base / n),
    steps: Array.from({ length: n }, (_, i) => {
      const k = i + 1, pen = n + i;
      return { n: k, pen: -pen, pool: Math.max(0, base - pen), active: k === s };
    })
  };
}
