// tests/dice.test.mjs
// Юнит-тесты механики бросков V20 (module/dice/roll.mjs): evaluate() и комбинаторика odds().

import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluate, odds } from "../module/dice/roll.mjs";

describe("evaluate() — правила бросков V20", () => {
  it("считает обычные успехи, единицы и ступени успеха", () => {
    const r = evaluate([1, 5, 6, 8, 10], { difficulty: 6 });
    // 3 попадания (6, 8, 10) − 1 единица = 2 чистых успеха (moderate)
    assert.equal(r.hits, 3);
    assert.equal(r.ones, 1);
    assert.equal(r.successes, 2);
    assert.equal(r.outcome, "success");
    assert.equal(r.degree, "moderate");
  });

  it("специализация удваивает десятки, но единицы всё равно вычитаются", () => {
    const r = evaluate([10, 10, 1], { difficulty: 8, specialty: true });
    // 2 попадания + 2 бонусных за десятки − 1 единица = 3 успеха
    assert.equal(r.raw, 4);
    assert.equal(r.successes, 3);
    assert.equal(r.outcome, "success");
  });

  it("провал (botch) только когда нет ни одного попадания и есть единицы", () => {
    const botch = evaluate([1, 2, 5], { difficulty: 6 });
    assert.equal(botch.outcome, "botch");
    assert.equal(botch.successes, 0);

    // Если попадание было, но его погасила единица — это обычная неудача, НЕ провал (V20)!
    const cancelled = evaluate([1, 7, 3], { difficulty: 6 });
    assert.equal(cancelled.outcome, "failure");
    assert.equal(cancelled.successes, 0);
  });

  it("Сила воли даёт неотменяемый успех и полностью защищает от провала", () => {
    const r = evaluate([1, 1, 2], { difficulty: 8, willpower: true });
    assert.equal(r.outcome, "success");
    assert.equal(r.successes, 1);
  });

  it("учитывает spareOnes, cursed, noBotch, extraNeeded, lose и clamp сложности", () => {
    // spareOnes отменяет единицу и спасает от провала
    assert.equal(evaluate([1, 2, 3], { difficulty: 6, spareOnes: 1 }).outcome, "failure");
    // noBotch запрещает провал даже при одних единицах
    assert.equal(evaluate([1, 1], { difficulty: 6, noBotch: true }).outcome, "failure");
    // cursed превращает обычную неудачу в провал
    assert.equal(evaluate([2, 3, 4], { difficulty: 6, cursed: true }).outcome, "botch");
    // extraNeeded вычитается из успехов (сложность выше 10)
    const high = evaluate([10, 10, 10], { difficulty: 12, extraNeeded: 2 });
    assert.equal(high.difficulty, 10);
    assert.equal(high.successes, 1);
    assert.equal(high.outcome, "success");
    // lose уменьшает успехи
    assert.equal(evaluate([8, 9], { difficulty: 6, lose: 2 }).outcome, "failure");
  });
});

describe("odds() — точные вероятности", () => {
  it("совпадает с полным перебором evaluate() для пула 3 (обычный и со специализацией)", () => {
    for (const [difficulty, specialty] of [[6, false], [7, true], [9, false]]) {
      let s = 0, f = 0, b = 0, sum = 0, n = 0;
      for (let x = 1; x <= 10; x++) for (let y = 1; y <= 10; y++) for (let z = 1; z <= 10; z++) {
        const r = evaluate([x, y, z], { difficulty, specialty });
        n++; sum += r.successes;
        if (r.outcome === "success") s++; else if (r.outcome === "botch") b++; else f++;
      }
      const o = odds({ pool: 3, difficulty, specialty });
      assert.ok(Math.abs(o.success - s / n) < 1e-9);
      assert.ok(Math.abs(o.failure - f / n) < 1e-9);
      assert.ok(Math.abs(o.botch - b / n) < 1e-9);
      assert.ok(Math.abs(o.mean - sum / n) < 1e-9);
      assert.ok(Math.abs(o.success + o.failure + o.botch - 1) < 1e-9);
    }
  });

  it("корректно обрабатывает пул 0 с Волей и без", () => {
    const bare = odds({ pool: 0, difficulty: 6 });
    assert.deepEqual(bare, { success: 0, failure: 1, botch: 0, mean: 0 });
    const withWill = odds({ pool: 0, difficulty: 6, willpower: true });
    assert.deepEqual(withWill, { success: 1, failure: 0, botch: 0, mean: 1 });
  });
});
