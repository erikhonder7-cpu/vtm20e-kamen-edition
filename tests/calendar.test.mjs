// tests/calendar.test.mjs
// Юнит-тесты ночных часов и календарей (module/apps/calendar.mjs): юлианский, византийский от С.М., республиканский, Луна и рассвет.

import { setSetting, setLang } from "./setup.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  julianDate, julianDaysInMonth, julianToGregorian, fromByzantineDate,
  chronicleYear, republicanDate, moonPhase, sunTimes
} from "../module/apps/calendar.mjs";

describe("calendar.mjs — юлианский и византийский (от С.М.) календари", () => {
  beforeEach(() => {
    setLang("ru");
    setSetting("era", "darkAges");
    setSetting("reckoning", "am");
  });

  it("julianDate ↔ julianToGregorian обратимы для XIII и XX веков", () => {
    // 1242-10-08 григорианская = 1242-10-01 юлианская (разница 7 дней в XIII веке)
    const d13 = new Date(1242, 9, 8);
    const j13 = julianDate(d13);
    assert.deepEqual(j13, { year: 1242, month: 9, day: 1 });
    assert.deepEqual(julianToGregorian(j13.year, j13.month, j13.day), { year: 1242, month: 9, day: 8 });

    // 2024-01-14 григорианская = 2024-01-01 юлианская (разница 13 дней в XXI веке)
    const d21 = new Date(2024, 0, 14);
    const j21 = julianDate(d21);
    assert.deepEqual(j21, { year: 2024, month: 0, day: 1 });
    assert.deepEqual(julianToGregorian(j21.year, j21.month, j21.day), { year: 2024, month: 0, day: 14 });
  });

  it("julianDaysInMonth считает високосным каждый 4-й год (включая 1900)", () => {
    assert.equal(julianDaysInMonth(1900, 1), 29);
    assert.equal(julianDaysInMonth(1242, 1), 28);
    assert.equal(julianDaysInMonth(1244, 1), 29);
  });

  it("византийский год от Сотворения Мира переходит на новый год 1 сентября (юлианского)", () => {
    // 31 августа 1492 юлианского → 1492 + 5508 = 7000
    const aug31 = fromByzantineDate(7000, 7, 31, 22, 0);
    assert.equal(chronicleYear(aug31), 7000);
    assert.deepEqual(julianDate(aug31), { year: 1492, month: 7, day: 31 });

    // 1 сентября 1492 юлианского → 1492 + 5509 = 7001
    const sep01 = fromByzantineDate(7001, 8, 1, 22, 0);
    assert.equal(chronicleYear(sep01), 7001);
    assert.deepEqual(julianDate(sep01), { year: 1492, month: 8, day: 1 });

    // В эре от Р.Х. возвращается обычный григорианский год
    setSetting("reckoning", "ad");
    assert.equal(chronicleYear(sep01), 1492);
  });
});

describe("calendar.mjs — республиканский календарь, Луна и Солнце", () => {
  beforeEach(() => {
    setLang("ru");
    setSetting("era", "revolution");
    setSetting("latitude", 48.86);
    setSetting("longitude", 2.35);
    setSetting("utcOffset", 1);
  });

  it("считает год Свободы в 1789 и 1 вандемьера I года 22 сентября 1792", () => {
    const bastille = republicanDate(new Date(1789, 6, 15, 21, 0).getTime());
    assert.match(bastille, /I/);
    const repDay1 = republicanDate(new Date(1792, 8, 22, 12, 0).getTime());
    assert.match(repDay1, /1.*вандемьера.*I/i);

    // Вне эпохи Революции республиканская дата не выводится
    setSetting("era", "modern");
    assert.equal(republicanDate(new Date(1792, 8, 22, 12, 0).getTime()), "");
  });

  it("вычисляет фазу Луны и корректные часы восхода/заката", () => {
    const phase = moonPhase(new Date(2000, 0, 6, 18, 14).getTime());
    assert.equal(phase.key, "new");
    const sun = sunTimes(new Date(1789, 6, 14, 21, 0));
    const riseH = new Date(sun.sunrise).getHours();
    const setH = new Date(sun.sunset).getHours();
    assert.ok(sun.sunrise < sun.sunset, "рассвет должен быть раньше заката");
    assert.ok(riseH >= 3 && riseH <= 8, `riseH=${riseH}`);
    assert.ok(setH >= 18 && setH <= 23, `setH=${setH}`);
  });
});
