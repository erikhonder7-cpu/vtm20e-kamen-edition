// module/sheets/actor/lineage.mjs
// Действия вкладки родословной на листе персонажа: предки, потомки, сир, создание листа сира, переход в паутину.

import { t } from "../actor-context.mjs";

const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/** Диалог предка или потомка без листа: имя, клан, поколение (0 — по линии), когда обращён. */
async function linDialog(title, v = {}) {
  return foundry.applications.api.DialogV2.prompt({
    window: { title, icon: "fa-solid fa-sitemap" }, classes: ["vtm20", "r-dialog"], position: { width: 420 },
    content: `<div class="r-fields is-two">
      <label class="r-f is-span2"><span>${t("Lineage.Name")}</span><input type="text" name="name" value="${esc(v.name)}" autofocus></label>
      <label class="r-f"><span>${t("Lineage.Clan")}</span><input type="text" name="clan" value="${esc(v.clan)}" placeholder="${esc(t("Lineage.ClanPh"))}"></label>
      <label class="r-f"><span>${t("Lineage.Gen")}</span><input type="number" name="gen" value="${v.gen || ""}" min="1" max="15" placeholder="${esc(t("Lineage.GenPh"))}"></label>
      <label class="r-f is-span2"><span>${t("Lineage.Embrace")}</span><input type="text" name="embraced" value="${esc(v.embraced)}" placeholder="${esc(t("Lineage.EmbracedHint"))}"></label></div>`,
    ok: { label: t("Lineage.Write"), callback: (e, b) => {
      const f = b.form.elements;
      return { name: f.name.value.trim(), clan: f.clan.value.trim(), gen: Math.clamp(Number(f.gen.value) || 0, 0, 15), embraced: f.embraced.value.trim() };
    } },
    rejectClose: false
  });
}

/** Вписанный список родословной у персонажа holder: ancestors или childer. */
const linList = (holder, list) => foundry.utils.deepClone(holder.system.lineage?.[list] ?? []);

/** «+ Вписать» над сиром без листа: ещё один предок в лист того, у кого этот сир. */
async function linAncestor(holder) {
  const v = await linDialog(t("Lineage.AncestorTitle"));
  if (!v?.name) return;
  const list = linList(holder, "ancestors");
  list.push(v);
  await holder.update({ "system.lineage.ancestors": list });
}

export const LINEAGE_ACTIONS = {
  /** Потомок без листа — прямо в лист. */
  async linChild() {
    const v = await linDialog(t("Lineage.ChildTitle", { name: this.actor.name }));
    if (!v?.name) return;
    const list = linList(this.actor, "childer");
    list.push(v);
    await this.actor.update({ "system.lineage.childer": list });
  },

  async linEdit(event, target) {
    const holder = game.actors.get(target.dataset.holder) ?? this.actor, key = target.dataset.list, i = Number(target.dataset.index);
    if (!holder.isOwner) return ui.notifications.warn(t("Lineage.NoRights"));
    const list = linList(holder, key);
    if (!list[i]) return;
    const v = await linDialog(t(key === "childer" ? "Lineage.ChildTitle" : "Lineage.AncestorTitle", { name: holder.name }), list[i]);
    if (!v?.name) return;
    list[i] = v;
    await holder.update({ [`system.lineage.${key}`]: list });
  },

  async linDel(event, target) {
    const holder = game.actors.get(target.dataset.holder) ?? this.actor, key = target.dataset.list, i = Number(target.dataset.index);
    if (!holder.isOwner) return ui.notifications.warn(t("Lineage.NoRights"));
    // предка убираем вместе со всеми, кто вписан выше него: линия не рвётся посередине
    const list = linList(holder, key);
    await holder.update({ [`system.lineage.${key}`]: key === "ancestors" ? list.slice(0, i) : list.filter((_, j) => j !== i) });
  },

  async linSire(event, target) {
    const holder = game.actors.get(target.dataset.actorId) ?? this.actor;
    if (!holder.isOwner) return ui.notifications.warn(t("Lineage.NoRights"));
    if (target.dataset.mode === "ancestor") return linAncestor(holder);
    const name = await foundry.applications.api.DialogV2.prompt({
      window: { title: t("Lineage.SireOf", { name: holder.name }), icon: "fa-solid fa-sitemap" },
      classes: ["vtm20", "r-dialog"],
      content: `<div class="r-form"><label class="r-field"><span>${t("Lineage.SireName")}</span><input type="text" name="sire" autofocus></label></div>`,
      ok: { label: t("Lineage.Write"), callback: (e, b) => b.form.elements.sire.value.trim() },
      rejectClose: false
    });
    if (name) await holder.update({ "system.details.sire": name });
  },

  /** «+ Лист»: завести НПС-сира по имени из поля «Сир» — того же клана, на поколение старше. */
  async linSheet(event, target) {
    if (!game.user.isGM && !game.user.can("ACTOR_CREATE")) return ui.notifications.warn(t("Lineage.NoRights"));
    const a = this.actor, gen = Number(target.dataset.gen) || Math.max(3, (a.system.generation ?? 13) - 1);
    const npc = await Actor.create({ name: target.dataset.name, type: "vampire",
      system: { clan: target.dataset.clan || a.system.clan, generation: Math.clamp(gen, 3, 15) } });
    npc?.sheet.render(true);
  },

  linOpen(event, target) { game.actors.get(target.dataset.actorId)?.sheet.render(true); },

  async linWeb() {
    const m = await import("../../apps/web.mjs").catch(() => null);
    m?.openWeb?.(this.actor);
  }
};
