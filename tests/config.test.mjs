// tests/config.test.mjs
// Юнит-тесты таблиц и правил в module/config.mjs: Столп, поколения, специализации, способности по эпохам и локализация имён.

import { setSetting, setLang } from "./setup.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { VTM20 } from "../module/config.mjs";

describe("config.mjs — базовые таблицы V20", () => {
  beforeEach(() => {
    setLang("ru");
    setSetting("era", "revolution");
  });

  it("bearingMod возвращает точную шкалу Столпа/Ауры (V20, гл. 6)", () => {
    assert.equal(VTM20.bearingMod(10), -2);
    assert.equal(VTM20.bearingMod(9), -1);
    assert.equal(VTM20.bearingMod(8), -1);
    assert.equal(VTM20.bearingMod(7), 0);
    assert.equal(VTM20.bearingMod(4), 0);
    assert.equal(VTM20.bearingMod(3), 1);
    assert.equal(VTM20.bearingMod(2), 1);
    assert.equal(VTM20.bearingMod(1), 2);
    assert.equal(VTM20.bearingMod(0), 2);
  });

  it("generationOf возвращает предел черт, запас крови и трату за ход с clamp 3..15", () => {
    assert.deepEqual(VTM20.generationOf(13), { trait: 5, pool: 10, perTurn: 1 });
    assert.deepEqual(VTM20.generationOf(8), { trait: 5, pool: 15, perTurn: 3 });
    assert.deepEqual(VTM20.generationOf(4), { trait: 9, pool: 50, perTurn: 10 });
    assert.deepEqual(VTM20.generationOf(1), VTM20.generations[3]);
    assert.deepEqual(VTM20.generationOf(20), VTM20.generations[15]);
  });

  it("canChooseSpecialty разрешает специализацию с 4+ или с 1+ для широких способностей", () => {
    assert.equal(VTM20.canChooseSpecialty("attributes", "strength", 3), false);
    assert.equal(VTM20.canChooseSpecialty("attributes", "strength", 4), true);
    assert.equal(VTM20.canChooseSpecialty("abilities", "crafts", 1), true);
    assert.equal(VTM20.canChooseSpecialty("abilities", "crafts", 0), false);
    assert.equal(VTM20.canChooseSpecialty("abilities", "brawl", 3), false);
  });

  it("abilitiesForEra фильтрует способности по эпохе и линейке существ", () => {
    const modVamp = VTM20.abilitiesForEra("modern", "vampire");
    assert.ok(modVamp.skills.includes("drive"));
    assert.ok(modVamp.knowledges.includes("computer"));
    assert.ok(!modVamp.skills.includes("archery"));

    const daVamp = VTM20.abilitiesForEra("darkAges", "vampire");
    assert.ok(daVamp.skills.includes("archery"));
    assert.ok(!daVamp.skills.includes("drive"));
    assert.ok(!daVamp.knowledges.includes("computer"));

    // Подменыш C20: есть kenning/gremayre, нет awareness/occult/finance; в Dark Ages: Fae occult разрешён
    const modFae = VTM20.abilitiesForEra("modern", "changeling");
    assert.ok(modFae.talents.includes("kenning"));
    assert.ok(modFae.knowledges.includes("gremayre"));
    assert.ok(!modFae.talents.includes("awareness"));
    assert.ok(!modFae.knowledges.includes("occult"));

    const daFae = VTM20.abilitiesForEra("darkAges", "changeling");
    assert.ok(daFae.knowledges.includes("occult"));
  });

  it("label / altLabel переключают RU и EN названия записей", () => {
    const entry = { name: "Бруха", en: "Brujah" };
    setLang("ru");
    assert.equal(VTM20.label(entry), "Бруха");
    assert.equal(VTM20.altLabel(entry), "Brujah");

    setLang("en");
    assert.equal(VTM20.label(entry), "Brujah");
    assert.equal(VTM20.altLabel(entry), "");
  });

  it("traitFor корректно фильтрует черты по линейкам, гулям, дампирам и Dark Ages: Fae", () => {
    assert.equal(VTM20.traitFor({ vampire: true }, { type: "vampire" }), true);
    assert.equal(VTM20.traitFor({ vampire: true }, { type: "mortal" }), false);
    assert.equal(VTM20.traitFor({ dhampir: true }, { type: "ghoul", dhampir: true }), true);
    assert.equal(VTM20.traitFor({ dhampir: true }, { type: "ghoul", dhampir: false }), false);
    assert.equal(VTM20.traitFor({ line: "changeling", dafOnly: true }, { type: "changeling", daf: true }), true);
    assert.equal(VTM20.traitFor({ line: "changeling", dafOnly: true }, { type: "changeling", daf: false }), false);
  });
});
