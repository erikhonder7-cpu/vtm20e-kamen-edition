// tests/money.test.mjs
// Юнит-тесты денежной системы (module/data/money.mjs): ливры/су/денье, монеты хроники, ассигнаты и форматирование.

import { setSetting, setLang } from "./setup.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { normUnits, splitUnits, unitsRate, roundMoney, fmtMoney, worldCurrency, assignatRate } from "../module/data/money.mjs";

describe("money.mjs — монеты, округление и ассигнаты", () => {
  beforeEach(() => {
    setLang("ru");
    setSetting("era", "revolution");
    setSetting("currency", "auto");
    setSetting("assignatRate", 100);
    setSetting("customCurrencies", []);
  });

  it("normUnits нормализует монеты к самой мелкой и сортирует от крупной к мелкой", () => {
    const u = normUnits([
      { key: "denga", name: "Деньга", short: "д.", metal: "copper", value: 2 },
      { key: "rub", name: "Рубль", short: "руб.", metal: "silver", value: 400 },
      { key: "altyn", name: "Алтын", short: "алт.", metal: "silver", value: 12 }
    ]);
    assert.deepEqual(u.map(x => [x.key, x.value]), [["rub", 200], ["altyn", 6], ["denga", 1]]);
    assert.equal(unitsRate(u), "1 руб. = 200 д. · 1 алт. = 6 д.");
  });

  it("splitUnits жадно раскладывает сумму по номиналам", () => {
    const u = normUnits([
      { key: "rub", name: "Рубль", short: "руб.", value: 200 },
      { key: "altyn", name: "Алтын", short: "алт.", value: 6 },
      { key: "denga", name: "Деньга", short: "д.", value: 1 }
    ]);
    // 1.07 рубля = 214 денег = 1 рубль (200) + 2 алтына (12) + 2 деньги
    assert.deepEqual(splitUnits(1.07, u), { rub: 1, altyn: 2, denga: 2 });
  });

  it("worldCurrency выбирает ливр для Революции/Тёмных веков и доллар для современности", () => {
    setSetting("era", "revolution");
    assert.equal(worldCurrency(), "livre");
    setSetting("era", "darkAges");
    assert.equal(worldCurrency(), "livre");
    setSetting("era", "modern");
    assert.equal(worldCurrency(), "dollar");
  });

  it("roundMoney и fmtMoney корректно работают с каролингским ливром (1:20:240)", () => {
    // 12 ливров + 8 су + 9 денье = 12 + 8/20 + 9/240 = 12.4375 ливра
    const amount = 12 + 8 / 20 + 9 / 240;
    assert.equal(roundMoney(amount, "livre"), amount);
    assert.equal(fmtMoney(amount, "livre"), "12 л. 8 с. 9 д.");
    assert.equal(fmtMoney(0, "livre"), "0 л.");
  });

  it("assignatRate ограничивает курс диапазоном 0..1", () => {
    setSetting("assignatRate", 35);
    assert.equal(assignatRate(), 0.35);
    setSetting("assignatRate", 250);
    assert.equal(assignatRate(), 1);
    setSetting("assignatRate", -10);
    assert.equal(assignatRate(), 0);
  });
});
