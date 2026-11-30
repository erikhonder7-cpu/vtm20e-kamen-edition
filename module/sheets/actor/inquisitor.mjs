// module/sheets/actor/inquisitor.mjs
// Действия листа Инквизитора (Dark Ages: Inquisitor) — подключены в VtMActorSheet.DEFAULT_OPTIONS.actions.

import {
  useOrison, useEndowment, useHolyArt, useInqRitual,
  prayConviction, victoryConviction, bankConviction, resistCheck,
  pietyCheck, curseRoll, relicRestore, primaryArtOf
} from "../../apps/inquisitor.mjs";

function onInqOrisonUse(ev, target) { return useOrison(this.actor, target.dataset.key); }
async function onInqOrisonDel(ev, target) {
  const k = target.dataset.key, list = this.actor.system.inquisitor?.orisons ?? [];
  await this.actor.update({ "system.inquisitor.orisons": list.filter(x => x !== k) });
}

function onInqEndowUse(ev, target) { return useEndowment(this.actor, target.dataset.key, target.dataset.aspect); }
async function onInqEndowDel(ev, target) {
  const k = target.dataset.key, list = this.actor.system.inquisitor?.endowments ?? [];
  await this.actor.update({ "system.inquisitor.endowments": list.filter(x => x !== k) });
}

function onInqArtUse(ev, target) { return useHolyArt(this.actor, target.dataset.path, Number(target.dataset.level)); }
async function onInqArtPrimary(ev, target) {
  const k = target.dataset.path;
  if (!k || primaryArtOf(this.actor) === k) return;
  await this.actor.update({ "system.inquisitor.primaryArt": k });
}

function onInqRitualUse(ev, target) { return useInqRitual(this.actor, target.dataset.key); }
async function onInqRitualDel(ev, target) {
  const k = target.dataset.key, list = this.actor.system.inquisitor?.rituals ?? [];
  await this.actor.update({ "system.inquisitor.rituals": list.filter(x => x !== k) });
}

async function onInqCurseDel(ev, target) {
  const k = target.dataset.key, list = this.actor.system.inquisitor?.curses ?? [];
  await this.actor.update({ "system.inquisitor.curses": list.filter(x => x !== k) });
}

function onInqPray() { return prayConviction(this.actor); }
function onInqVictory() { return victoryConviction(this.actor); }
function onInqBank() { return bankConviction(this.actor); }
function onInqResist() { return resistCheck(this.actor); }
function onInqPiety() { return pietyCheck(this.actor); }
function onInqCurseRoll() { return curseRoll(this.actor); }
function onInqRelic() { return relicRestore(this.actor); }
async function onInqResetRisk() { await this.actor.update({ "system.inquisitor.riskedScene": false }); }

export const INQUISITOR_ACTIONS = {
  inqOrisonUse: onInqOrisonUse, inqOrisonDel: onInqOrisonDel,
  inqEndowUse: onInqEndowUse, inqEndowDel: onInqEndowDel,
  inqArtUse: onInqArtUse, inqArtPrimary: onInqArtPrimary,
  inqRitualUse: onInqRitualUse, inqRitualDel: onInqRitualDel,
  inqCurseDel: onInqCurseDel,
  inqPray: onInqPray, inqVictory: onInqVictory, inqBank: onInqBank,
  inqResist: onInqResist, inqPiety: onInqPiety, inqCurseRoll: onInqCurseRoll,
  inqRelic: onInqRelic, inqResetRisk: onInqResetRisk
};
