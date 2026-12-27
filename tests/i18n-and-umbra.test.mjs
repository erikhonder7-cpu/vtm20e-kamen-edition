// tests/i18n-and-umbra.test.mjs
// Регрессионные тесты RU-локализации (pack-i18n и i18n-data) и парной сцены Пенумбры (umbra.mjs).

import { setLang, clearRegisteredHooks, getRegisteredHooks } from "./setup.mjs";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { isEn, tr, applyEnOverlay, matchBgName } from "../module/data/i18n-data.mjs";
import { translatePackText, registerPackI18n } from "../module/data/pack-i18n.mjs";
import { pairedPenumbraOf, pairedMaterialOf, umbraTransferTarget } from "../module/apps/umbra.mjs";
import { SYSTEM_ID } from "../module/config.mjs";

describe("i18n-data и pack-i18n — защита от проступания английского в RU-режиме", () => {
  beforeEach(() => {
    setLang("ru");
    clearRegisteredHooks();
  });

  it("isEn() и tr() корректно распознают ru, ru-RU и en", () => {
    setLang("ru");
    assert.equal(isEn(), false);
    assert.equal(tr("Жизнь Тени", "Shadow Life"), "Жизнь Тени");

    setLang("ru-RU");
    assert.equal(isEn(), false);

    setLang("en");
    assert.equal(isEn(), true);
    assert.equal(tr("Жизнь Тени", "Shadow Life"), "Shadow Life");
  });

  it("translatePackText в русском режиме НИКОГДА не переводит кириллицу в английский", () => {
    setLang("ru");
    // «Оружие» и «Дисциплины» есть во встроенном FOLDER_EN словаре pack-i18n.mjs — в RU обязаны остаться русскими!
    assert.equal(translatePackText("Оружие"), "Оружие");
    assert.equal(translatePackText("Дисциплины — Тёмные века"), "Дисциплины — Тёмные века");

    // А в EN режиме встроенный словарь переводит штатно
    setLang("en");
    assert.equal(translatePackText("Оружие"), "Weapons");
    assert.equal(translatePackText("Дисциплины — Тёмные века"), "Disciplines — Dark Ages");
  });

  it("registerPackI18n в русском режиме не вешает хуки компендиумов", () => {
    setLang("ru");
    registerPackI18n();
    assert.equal(getRegisteredHooks("renderCompendium").length, 0);
    assert.equal(getRegisteredHooks("preCreateItem").length, 0);
  });

  it("applyEnOverlay сохраняет .ru и не трогает служебные ключи (key, id, img)", () => {
    const data = { key: "brujah", name: "Бруха", en: "Brujah", img: "assets/clans/brujah.webp", text: "Бунтари" };
    applyEnOverlay(data, { "Бунтари": "Rebels" });
    assert.equal(data.name, "Brujah");
    assert.equal(data.ru, "Бруха");
    assert.equal(data.text, "Rebels");
    assert.equal(data.key, "brujah");
    assert.equal(data.img, "assets/clans/brujah.webp");
  });

  it("matchBgName узнаёт канонические названия Фонов и по-русски, и по-английски", () => {
    assert.equal(matchBgName("Поколение", "generation"), true);
    assert.equal(matchBgName("Resources", "богатство"), true);
    assert.equal(matchBgName("Стадо", "Домен"), false);
  });
});

describe("umbra.mjs — парная сцена Пенумбры", () => {
  const makeScene = (id, name, umbraScene = "") => ({
    id, name,
    getFlag(scope, key) { return scope === SYSTEM_ID && key === "umbraScene" ? umbraScene || undefined : undefined; }
  });

  it("находит парную Пенумбру и обратную материальную сцену", () => {
    const mat = makeScene("sc-mat", "Каэрн в лесу", "sc-pen");
    const pen = makeScene("sc-pen", "Пенумбра каэрна");
    const other = makeScene("sc-other", "Таверна");
    const scenes = new Map([[mat.id, mat], [pen.id, pen], [other.id, other]]);
    scenes[Symbol.iterator] = function* () { yield* this.values(); };

    assert.equal(pairedPenumbraOf(mat, scenes), pen);
    assert.equal(pairedPenumbraOf(pen, scenes), null);
    assert.equal(pairedMaterialOf(pen, scenes), mat);
    assert.equal(pairedMaterialOf(mat, scenes), null);

    // Шаг в Умбру с материальной сцены ведёт в Пенумбру
    assert.deepEqual(umbraTransferTarget(mat, "penumbra", scenes), { to: pen, dir: "penumbra" });
    // Возвращение (null) из Пенумбры ведёт обратно в материальную сцену
    assert.deepEqual(umbraTransferTarget(pen, null, scenes), { to: mat, dir: "material" });
    // Сцены без пары возвращают null (работает fallback с полупрозрачностью)
    assert.equal(umbraTransferTarget(other, "penumbra", scenes), null);
    assert.equal(umbraTransferTarget(other, null, scenes), null);
  });

  it("защищается от ссылки сцены на саму себя", () => {
    const selfRef = makeScene("sc-self", "Петля", "sc-self");
    const scenes = new Map([[selfRef.id, selfRef]]);
    scenes[Symbol.iterator] = function* () { yield* this.values(); };
    assert.equal(pairedPenumbraOf(selfRef, scenes), null);
    assert.equal(pairedMaterialOf(selfRef, scenes), null);
  });
});
