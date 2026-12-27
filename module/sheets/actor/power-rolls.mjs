// module/sheets/actor/power-rolls.mjs
// Броски сил Дисциплин, ритуалов, Знаний падших и путей магии крови (лист персонажа, HUD и таймеры).

import { VTM20, SYSTEM_ID } from "../../config.mjs";
import { Codex } from "../../data/codex.mjs";
import { POWER_EFFECTS, fxKey } from "../../data/effects.mjs";
import { RollDialog } from "../../dice/dialog.mjs";
import { allowAnyway } from "../../apps/rule-gate.mjs";
import { targetPowerOf, rollTargetPower, subsumeBlocks } from "../../apps/target-powers.mjs";
import { togglePowerEffect } from "../../apps/power-effects.mjs";
import { usePower } from "../../apps/use-power.mjs";
import { gainTorment } from "../../apps/torment.mjs";
import { t, ROMAN } from "../actor-context.mjs";

/** Сила справочника по ссылке «дисциплина|номер» или «дисциплина|path|путь|номер» (лист и HUD). */
export function powerByRef(ref) {
  const [k, a, b, c] = String(ref ?? "").split("|");
  if (k.startsWith("lore:")) {
    const d = Codex.lore(k.slice(5)), p = d?.powers?.[Number(a)];
    return p ? { disc: k, d, p, pathName: "" } : null;
  }
  const d = Codex.discipline(k);
  if (!d) return null;
  if (a === "path") {
    const pth = d.paths?.[Number(b)], p0 = pth?.powers?.[Number(c)];
    const p = p0 && k === "koldunism" ? koldunPower(pth, p0) : p0;
    return p ? { disc: k, d, p, pathName: pth.name ?? "" } : null;
  }
  const p = d.powers?.[Number(a)];
  return p ? { disc: k, d, p, pathName: "" } : null;
}

/**
 * Колдовство Цимисхов (V20, Rites of the Blood, The Black Hand): бросок силы по правилу хроники.
 * Уклады (proc «way»): по умолчанию Rites of the Blood — Воля, сл. 3 + уровень; настройка «V20» — характеристика уклада + Оккультизм.
 * Путь Духа и Скорби (proc «rotb») — всегда Воля. Вне Восточной Европы (настройка) — +1 к сложности бросков по Rites of the Blood.
 * Крайны (proc «kraina») — свой бросок из справочника. Постоянная сила (passive) — без броска.
 */
function koldunPower(path, p) {
  // proc пути — редакция силы: по нему target-powers/core.mjs (powerKey) различает одноимённые силы
  if (!p.roll) return { ...p, proc: path.proc };
  const proc = path.proc, r = { ...p.roll };
  const rotb = proc === "rotb" || (proc === "way" && game.settings.get(SYSTEM_ID, "koldunRoll") !== "v20");
  if (proc === "way" && rotb) { r.trait1 = "willpower.permanent"; r.trait2 = ""; r.base = false; }
  if (rotb && game.settings.get(SYSTEM_ID, "koldunOutside")) {
    r.difficulty = Math.min(10, (r.difficulty || 6) + 1);
    r.note = [r.note, game.i18n.localize("VTM20.Koldun.OutsideNote")].filter(Boolean).join(" · ");
  }
  if (rotb) r.note = [game.i18n.localize("VTM20.Koldun.RotbNote"), r.note].filter(Boolean).join(" · ");
  return { ...p, roll: r, proc };
}

/** Бросок ритуала: с листа и из карточки «время вышло» (apps/timers.mjs). */
export function rollRitual(actor, item) {
  // Ритуал (V20, гл. 4): Интеллект + Оккультизм, сл. 3 + уровень (≤ 9); 5 минут × уровень; уровень Дисциплины не ниже уровня ритуала
  const lvl = item.system.level, disc = item.system.discipline, have = actor.discipline(disc);
  if (have < lvl) return ui.notifications.warn(t("Magic.RitualTooHigh", { name: item.name, d: Codex.disciplineLabel(disc), n: have, l: lvl }));
  // своё в ритуале берём только заполненное: пустые поля схемы (сложность 0) правило не затирают
  const own = item.system.roll ?? {};
  const r = { ...own, trait1: own.trait1 || "attributes.intelligence", trait2: own.trait1 ? own.trait2 : "abilities.occult",
    difficulty: own.difficulty || Math.min(9, 3 + lvl) };
  if (disc === "koldunism") {
    // редакция ритуала Колдовства: V20 (Rites of the Blood) — вне Восточной Европы +1; классика Тёмных веков — без специализации +1
    const ed = (Codex.rituals?.koldunism?.rituals ?? []).find(x => x.name === item.name)?.edition ?? "";
    if (/Rites of the Blood/.test(ed) && game.settings.get(SYSTEM_ID, "koldunOutside")) {
      r.difficulty = Math.min(10, r.difficulty + 1); r.note = [r.note, game.i18n.localize("VTM20.Koldun.OutsideNote")].filter(Boolean).join(" · ");
    }
    if (/классика/.test(ed) && !/колдун|колдов|koldun/i.test(actor.system.abilities?.occult?.specialty ?? "")) {
      r.difficulty = Math.min(10, r.difficulty + 1); r.note = [r.note, game.i18n.localize("VTM20.Koldun.NoSpecNote")].filter(Boolean).join(" · ");
    }
  }
  // Мистика Бездны (V20 Dark Ages, гл. 9): без специализации Оккультизма «Мистика Бездны» сложность каждого ритуала +1
  if (disc === "obtenebration" && VTM20.isDarkAges() && !/бездн|abyss/i.test(actor.system.abilities?.occult?.specialty ?? "")) {
    r.difficulty = Math.min(10, r.difficulty + 1); r.note = [r.note, game.i18n.localize("VTM20.Magic.AbyssNoSpec")].filter(Boolean).join(" · ");
  }
  // Раманга (V20 Dark Ages Companion, «Апокрифы Раманга»): Безликий ревнив — ритуалы Бездны +1 к сложности
  if (disc === "obtenebration" && actor.system.clan === "ramanga") {
    r.difficulty = Math.min(10, r.difficulty + 1); r.note = [r.note, game.i18n.localize("VTM20.Magic.RamangaAbyss")].filter(Boolean).join(" · ");
  }
  const time = t("Magic.RitualTime", { n: 5 * lvl });
  return rollFromSpec(actor, { ...r, note: [r.note, time].filter(Boolean).join(" · ") },
    { title: item.name, subtitle: `${t("Sheet.Ritual")} · ${Codex.disciplineLabel(disc)} · ${ROMAN[lvl - 1]}`, effect: item.system.description,
      kind: "ritual", magic: { disc, level: lvl, ritual: true } });
}

/** Бросок по записи силы или ритуала: пул из книги, сложность, цена кровью или волей. */
export function rollFromSpec(actor, r, { title, subtitle, effect, kind = "check", magic = null, power = null, torment = null, onRolled = null, more = null, contest = null, need = null }) {
  return RollDialog.prompt(actor, {
    title, subtitle, trait1: r.trait1 ?? "", trait2: r.trait2 ?? "",
    difficulty: r.difficulty || VTM20.defaultDifficulty, bloodCost: r.blood ?? 0, willpowerCost: !!r.willpower,
    diffNote: r.note ?? "", effect, kind, baseAttr: !!r.base,
    ...(r.dice ? { pool: r.dice, lockTraits: true, breakdown: [{ label: t("Magic.FixedPool"), value: r.dice }] } : {}),
    extra: { ...(magic ? { magic } : {}), ...(power ? { power } : {}), ...(torment != null ? { torment } : {}), ...(more ?? {}) },
    ...(onRolled ? { onRolled } : {}), ...(contest ? { contest, need } : {})
  });
}

/** Бросок силы Знания-предмета: как призыв из справочника — кость Муки, Тёмное Знание падшему стоит Муки. */
export function rollLorePower(actor, item) {
  if (actor.system.hostless) return ui.notifications.warn(game.i18n.localize("VTM20.Host.NoLore"));
  const d = Codex.lore(item.system.lore), lv = item.system.level;
  return rollFromSpec(actor, item.system.roll ?? {}, { title: item.name, subtitle: `${d?.name ?? ""} · ${ROMAN[lv - 1] ?? lv}`, effect: item.system.description,
    torment: d?.dark ? 10 : actor.system.torment?.permanent ?? 0, power: { disc: `lore:${item.system.lore}`, level: lv, name: item.name },
    onRolled: async r => {
      if (d?.dark && actor.type === "demon" && !actor.system.earthbound) await gainTorment(actor, 1, t("Demon.DarkReason"));
      // воззвание «до конца эпизода» — напоминание на вкладке «Эффекты» (снимается вручную), с числом успехов
      if ((r?.successes ?? 0) > 0 && /до конца эпизода/i.test(item.system.description ?? "")) {
        const name = `${item.name} · ${game.i18n.localize("VTM20.Demon.UntilEpisode")}`;
        await actor.createEmbeddedDocuments("ActiveEffect", [{ name, img: item.img, description: item.system.description ?? "",
          flags: { [SYSTEM_ID]: { power: `lore:${item.system.lore}|${lv}`, mode: "toggle", ready: true, successes: r.successes } } }]);
      }
    } });
}

/** Бросок силы справочника по ссылке (лист и HUD). */
export async function rollPowerRef(actor, ref) {
  const x = powerByRef(ref);
  if (!x) return;
  const { disc, d, p, pathName } = x, magic = VTM20.pathDisciplines.includes(disc);
  if (p.passive && !p.roll && !targetPowerOf(disc, p)) return ui.notifications.info(game.i18n.format("VTM20.Koldun.Passive", { name: p.name }));
  // Крайны Тёмных веков: сила основной крайны колдуна — сложность −2 (Гений места основной быть не может)
  if (disc === "koldunism" && p.roll) {
    const pth = Codex.bloodPath(disc, pathName);
    if (pth?.proc === "da-kraina" && !pth.noPrimary && actor.items.some(i => i.type === "thaumPath" && i.system.discipline === disc && i.system.primary && Codex.bloodPath(disc, i.name) === pth))
      p.roll = { ...p.roll, difficulty: Math.max(2, (p.roll.difficulty || 6) - 2), note: [p.roll.note, game.i18n.localize("VTM20.Koldun.PrimaryNote")].filter(Boolean).join(" · ") };
    // классические Тёмные века (High Clans): без специализации Оккультизма «Колдовство цимисхов» — сложность +1
    if (pth?.proc === "dac" && !/колдун|колдов|koldun/i.test(actor.system.abilities?.occult?.specialty ?? ""))
      p.roll = { ...p.roll, difficulty: Math.min(10, (p.roll.difficulty || 6) + 1), note: [p.roll.note, game.i18n.localize("VTM20.Koldun.NoSpecNote")].filter(Boolean).join(" · ") };
    // Путь Скорби (Revised): сложность — постоянная Воля отмеченной цели
    const tw = p.roll.targetWill ? [...(game.user.targets ?? [])][0]?.actor?.system?.willpower?.permanent : null;
    if (tw) p.roll = { ...p.roll, difficulty: Math.clamp(tw, 2, 10) };
  }
  if (actor.system.fx?.earthMeld && !(await allowAnyway(actor, t("Fx.EarthNoAction")))) return;
  if (subsumeBlocks(actor, disc) && !(await allowAnyway(actor, t("TP.SubsumeBlocked", { name: d.name })))) return;
  // В Облике Зверя нельзя использовать названные в V20 дисциплины, требующие человеческой формы.
  const animalFormBanned = new Set(["necromancy", "serpentis", "thaumaturgy", "vicissitude"]);
  if (actor.system.fx?.beastForm && actor.system.fx.beastForm !== "cobra" && animalFormBanned.has(disc) && !(await allowAnyway(actor, t("Fx.BeastDisciplineBan", { name: d.name })))) return;
  // Тёмные Знания (Earthbound): эффекта низкой Муки нет; падший платит 1 временной Мукой за каждое применение
  if (disc.startsWith("lore:") && actor.system.hostless) return ui.notifications.warn(game.i18n.localize("VTM20.Host.NoLore"));
  if (disc.startsWith("lore:")) return rollFromSpec(actor, p.roll ?? {}, { title: p.name, subtitle: `${d.name} · ${ROMAN[p.level - 1]}`, effect: p.html,
    torment: d.dark ? 10 : actor.system.torment?.permanent ?? 0, power: { disc, level: p.level, name: p.name },
    onRolled: d.dark && actor.type === "demon" && !actor.system.earthbound ? () => gainTorment(actor, 1, t("Demon.DarkReason")) : null });
  // Проклятие разума (Огам 3): каждая сила, кроме Мощи, Стойкости и Стремительности, — 1 Воля
  if (!["potence", "fortitude", "celerity"].includes(disc) && actor.effects.some(e => !e.disabled && e.flags?.[SYSTEM_ID]?.curseMind)
    && !(await actor.spendWillpower(1)) && !(await allowAnyway(actor, t("BL.CurseMindWill")))) return;
  // Сила-эффект (data/effects.mjs): без броска — включить/выключить (HUD вёл в пустое окно броска);
  // rollStart — бросок запускает эффект: успех — эффект без второй оплаты, провал — botchDamage губительных
  const fk = fxKey(disc, p), fxDef = !pathName && POWER_EFFECTS[fk];
  // viaRoll — эффект кладёт сама сила (apps/target-powers.mjs), даже если броска у неё нет (Кровное единство)
  if (fxDef && !(fxDef.viaRoll && targetPowerOf(disc, p)) && (fxDef.noRoll || !(p.roll?.trait1 || p.roll?.dice))) return togglePowerEffect(actor, fk, { gated: true });
  if (fxDef?.rollStart) {
    if (actor.powerEffects.some(x => x.power === fk)) return togglePowerEffect(actor, fk, { gated: true });
    return rollFromSpec(actor, p.roll ?? {}, { title: p.name, subtitle: `${d.name} · ${ROMAN[p.level - 1] ?? p.level}`, effect: p.html,
      power: { disc, level: p.level, name: p.name },
      onRolled: async res => {
        if ((res?.successes ?? 0) > 0) {
          const eff = await actor.startPower(fk, { blood: 0 });
          // качество по успехам (Маска тысячи лиц) — в описание эффекта и в чат
          if (eff && fxDef.tierKey) {
            const line = foundry.utils.escapeHTML(t(`${fxDef.tierKey}.${Math.min(5, res.successes)}`));
            await eff.update({ description: `<p><b>${line}</b></p>${eff.description ?? ""}` });
            await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<div class="r-notice"><i class="fa-solid ${fxDef.icon}"></i> <b>${foundry.utils.escapeHTML(p.name)}</b>: ${line}</div>` });
          }
          return eff;
        }
        if (res?.outcome === "botch" && fxDef.botchDamage) return actor.applyDamage(fxDef.botchDamage, "aggravated");
      } });
  }
  // Силы против цели (apps/target-powers.mjs): сложность — черта отмеченной цели, итог — на цели
  const tp = targetPowerOf(disc, p);
  if (tp) return rollTargetPower(actor, disc, d, p, tp, { rollFromSpec, subtitle: `${pathName || d.name} · ${ROMAN[p.level - 1] ?? p.level}`,
    kind: magic ? "magic" : "check", magic: magic ? { disc, level: p.level, path: pathName } : null });
  const plain = () => rollFromSpec(actor, p.roll ?? {}, { title: p.name, subtitle: `${pathName || d.name} · ${ROMAN[p.level - 1] ?? p.level}`, effect: p.html,
    kind: magic ? "magic" : "check", magic: magic ? { disc, level: p.level, path: pathName } : null,
    power: { disc, level: p.level, path: pathName, name: p.name } });
  // сила без броска и без своей автоматики (кровные линии): «Применить» — цена кровью и Волей, карточка в чат; по желанию — бросок
  if (!magic && !(p.roll?.trait1 || p.roll?.dice)) return usePower(actor, p, `${d.name} · ${ROMAN[p.level - 1] ?? p.level}`, plain);
  return plain();
}
