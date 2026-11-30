// module/documents/item.mjs
// Предмет V20: карточка в чат.

import { VTM20, SYSTEM_ID } from "../config.mjs";
import { Codex } from "../data/codex.mjs";
import { itemCardHTML } from "../chat/item-card.mjs";
import { ritualHTML } from "../data/ritual-text.mjs";

export class VtMItem extends Item {

  async _preCreate(data, options, user) {
    if ((await super._preCreate(data, options, user)) === false) return false;
    // Дисциплины, пути и ритуалы — жетон со знаком своей Дисциплины (и вместо общего значка)
    const discKey = this.type === "discipline" ? this.system.key : ["thaumPath", "ritual"].includes(this.type) ? this.system.discipline : null;
    const generic = [`systems/${SYSTEM_ID}/assets/icons/discipline.svg`, `systems/${SYSTEM_ID}/assets/icons/path.svg`, `systems/${SYSTEM_ID}/assets/icons/ritual.svg`];
    if (discKey && (!data.img || data.img === Item.DEFAULT_ICON || generic.includes(data.img))) {
      this.updateSource({ img: Codex.disciplineIcon(discKey) });
    } else if (!data.img || data.img === Item.DEFAULT_ICON) {
      this.updateSource({ img: `systems/${SYSTEM_ID}/assets/icons/${this.type === "flaw" ? "flaw" : this.type}.svg` });
    }
    // новая краина V20 DA на листе — только за свободную точку Колдовства (мастер создаёт все краины разом — там основной ещё нет)
    if (this.type === "thaumPath" && !this.system.primary) {
      const kr = this.#kraina();
      if (kr && kr.paths.some(i => i.system.primary)) {
        const free = kr.disc - kr.paths.reduce((s, i) => s + i.system.value, 0);
        if (free < 1) { ui.notifications.warn(game.i18n.localize("VTM20.Magic.KrainaNoFree")); return false; }
        if (this.system.value > free) this.updateSource({ "system.value": free });
      }
    }
  }

  /** Недостатки «Четырнадцатое/Пятнадцатое поколение» сразу выставляют поколение персонажа (V20, Appendix). */
  _onCreate(data, options, userId) {
    super._onCreate(data, options, userId);
    if (userId !== game.user.id || this.type !== "flaw" || !this.actor?.isVampire) return;
    const gen = { "Четырнадцатое поколение": 14, "Fourteenth Generation": 14, "Пятнадцатое поколение": 15, "Fifteenth Generation": 15 }[this.name];
    if (gen && this.actor.system.generation < gen) this.actor.update({ "system.generation": gen });
  }

  /**
   * Пути магии крови (V20, гл. 4; Колдовство — гл. 10): основной путь растёт вместе с Дисциплиной (до 5);
   * вторичный всегда ниже основного и достигает 5 лишь после основного. Тауматургическая защита основной не бывает.
   */
  async _preUpdate(changes, options, user) {
    if ((await super._preUpdate(changes, options, user)) === false) return false;
    if (this.type !== "thaumPath" || !this.actor) return;
    const primary = foundry.utils.getProperty(changes, "system.primary") ?? this.system.primary;
    if (primary && /Тауматургическая Защита|Countermagic/i.test(this.name)) {
      foundry.utils.setProperty(changes, "system.primary", false);
      ui.notifications.warn(game.i18n.localize("VTM20.Magic.CounterNotPrimary"));
      return;
    }
    const v = foundry.utils.getProperty(changes, "system.value");
    if (v == null) return;
    // краины V20 DA (Codex.krainaRule): все краины вместе — не больше точек Колдовства
    const kr = this.#kraina();
    if (kr) {
      const cap = Math.max(0, kr.disc - kr.paths.filter(i => i.id !== this.id).reduce((s, i) => s + i.system.value, 0));
      if (v > cap) {
        foundry.utils.setProperty(changes, "system.value", cap);
        ui.notifications.warn(game.i18n.format("VTM20.Magic.KrainaCap", { name: this.name, n: cap, d: kr.disc }));
      }
      return;
    }
    if (primary) return;
    const main = this.#primaryOf(this.system.discipline);
    if (!main) return;
    const cap = main.system.value >= 5 ? 5 : Math.max(0, main.system.value - 1);
    if (v > cap) {
      foundry.utils.setProperty(changes, "system.value", cap);
      ui.notifications.warn(game.i18n.format("VTM20.Magic.SecondaryCap", { name: this.name, main: main.name, n: cap }));
    }
  }

  _onUpdate(changed, options, userId) {
    super._onUpdate(changed, options, userId);
    if (game.user.id !== userId || !this.actor) return;
    const pathed = VTM20.pathDisciplines;
    // Дисциплина выросла — основной путь за ней (до 5)
    if (this.type === "discipline" && pathed.includes(this.system.key) && foundry.utils.hasProperty(changed, "system.value")) {
      const main = this.#primaryOf(this.system.key), want = Math.min(5, this.system.value);
      const kr = main && this.#kraina(main);
      if (kr) this.#fitKraina(kr, main);
      else if (main && main.system.value !== want) main.update({ "system.value": want });
    }
    if (this.type !== "thaumPath") return;
    // основной путь у Дисциплины один
    if (changed.system?.primary === true) {
      for (const o of this.actor.items.filter(i => i.type === "thaumPath" && i.id !== this.id && i.system.discipline === this.system.discipline && i.system.primary))
        o.update({ "system.primary": false });
    }
    // основной путь подняли сами — Дисциплина за ним (пока Дисциплина не выше 5)
    if (this.system.primary && foundry.utils.hasProperty(changed, "system.value") && !this.#kraina()) {
      const disc = this.actor.items.find(i => i.type === "discipline" && i.system.key === this.system.discipline);
      if (disc && disc.system.value <= 5 && disc.system.value !== this.system.value) disc.update({ "system.value": this.system.value });
    }
  }

  #primaryOf(key) {
    return this.actor?.items.find(i => i.type === "thaumPath" && i.id !== this.id && i.system.discipline === key && i.system.primary) ?? null;
  }

  /**
   * Краины V20 DA (Codex.krainaRule): у колдуна с краиной основным путём — точки Колдовства и все его краины, иначе null.
   * path — путь, по которому решается (по умолчанию этот предмет); основной ищется среди путей персонажа.
   */
  #kraina(path = this) {
    const a = this.actor, key = path.system?.discipline ?? path.system?.key;
    if (!a || key !== "koldunism" || !Codex.isKraina(Codex.bloodPath(key, path.name))) return null;
    const all = a.items.filter(i => i.type === "thaumPath" && i.system.discipline === key);
    const main = all.find(i => i.system.primary) ?? (path.system?.primary ? path : null);
    if (!Codex.krainaRule(key, Codex.bloodPath(key, main?.name))) return null;
    const disc = Math.min(5, a.items.find(i => i.type === "discipline" && i.system.key === key)?.system.value ?? 0);
    return { disc, paths: all.filter(i => Codex.isKraina(Codex.bloodPath(key, i.name))) };
  }

  /**
   * Колдовство изменилось: точек краин больше, чем Дисциплины, — срезать (сначала с неосновных, у основной остаётся 1);
   * единственная краина растёт вместе с Дисциплиной, а при нескольких новая точка остаётся свободной — её силу выбирают на листе.
   */
  async #fitKraina(kr, main) {
    let over = kr.paths.reduce((s, i) => s + i.system.value, 0) - kr.disc;
    if (over < 0 && kr.paths.length === 1) return main.update({ "system.value": kr.disc });
    if (over <= 0) return;
    const order = [...kr.paths.filter(i => i !== main).sort((x, y) => x.system.value - y.system.value), main];
    for (const i of order) {
      if (over <= 0) break;
      const keep = i === main ? Math.min(1, kr.disc) : 0, cut = Math.min(over, i.system.value - keep);
      if (cut > 0) { over -= cut; await i.update({ "system.value": i.system.value - cut }); }
    }
  }

  /** Подзаголовок карточки: уровень, цена, тип урона. */
  get kicker() {
    const s = this.system, loc = k => game.i18n.localize(k);
    const typeL = loc(`TYPES.Item.${this.type}`);
    switch (this.type) {
      case "discipline": case "lore": return `${typeL} · ${s.value}`;
      case "thaumPath": return `${Codex.disciplineLabel(s.discipline)} · ${s.value}`;
      case "ritual": return `${Codex.disciplineLabel(s.discipline)} · ${s.level}`;
      case "power": return [s.path || (s.discipline && Codex.disciplineLabel(s.discipline)), s.level].filter(Boolean).join(" · ") || typeL;
      case "background": return `${typeL} · ${s.value}`;
      case "merit": case "flaw": return `${typeL} · ${s.cost}`;
      case "weapon": return `${loc(VTM20.weaponKinds[s.kind]?.label ?? "")} · ${s.strength ? loc("VTM20.Attr.strength") + " + " : ""}${s.damage} ${loc(VTM20.damageTypes[s.damageType]?.short ?? "")}`;
      case "armor": return `${typeL} · ${s.rating} / −${s.penalty}`;
      case "demonRitual": return [Codex.lore(s.primary?.key)?.name, s.primary?.level ? "•".repeat(s.primary.level) : ""].filter(Boolean).join(" ") || typeL;
      case "wonder": return `${typeL} · ${loc(`VTM20.Wonder.Kind.${s.kind}`)}${s.arete ? ` · ${loc("VTM20.Mage.Arete")} ${s.arete}` : ""}`;
      case "relic": return `${typeL} · ${loc(`VTM20.Relic.Kind.${s.kind}`)}`;
      default: return typeL;
    }
  }

  async toChat() {
    const T = foundry.applications.ux.TextEditor.implementation;
    const body = await T.enrichHTML(this.type === "ritual" ? ritualHTML(this.system) : this.system.description ?? "", { relativeTo: this });
    return ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: this.actor }),
      content: await itemCardHTML({ kind: this.type, img: this.img, kicker: game.i18n.localize(`TYPES.Item.${this.type}`), name: this.name, facts: this.chatFacts, body })
    });
  }

  /** Строка фактов для карточки в чате: то, что нужно за столом с одного взгляда. */
  get chatFacts() {
    const s = this.system, loc = k => game.i18n.localize(k), L = k => loc(`VTM20.${k}`);
    const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
    const pool = r => r?.trait1 ? [r.trait1, r.trait2].filter(Boolean).map(p => this.actor?.traitLabel?.(p) ?? p).join(" + ") : "";
    switch (this.type) {
      case "discipline": return [{ label: L("Item.value"), value: "●".repeat(s.value) || "0" }];
      case "thaumPath": return [{ label: Codex.disciplineLabel(s.discipline), value: "●".repeat(s.value) || "0" }];
      case "ritual": case "power": return [
        { label: L("Item.level"), value: ROMAN[s.level - 1] ?? s.level },
        s.discipline && { label: this.type === "ritual" ? L("ItemSheet.School") : L("Item.discipline"), value: s.path || Codex.disciplineLabel(s.discipline) },
        { label: L("ItemSheet.Roll"), value: pool(s.roll) },
        s.roll?.difficulty && { label: L("Roll.Difficulty"), value: s.roll.difficulty },
        s.roll?.blood && { label: L("ItemSheet.Cost"), value: `${s.roll.blood} <i class="fa-solid fa-droplet"></i>`, hot: true }];
      case "weapon": return [
        { label: L("Weapon.damage"), value: `${s.strength ? L("Attr.strength") + " + " : ""}${s.damage} ${loc(VTM20.damageTypes[s.damageType]?.short ?? "")}`, hot: true },
        { label: L("Weapon.diff"), value: s.difficulty },
        s.range && { label: L("Weapon.range"), value: s.range },
        s.clip && { label: L("Weapon.clip"), value: s.clip }];
      case "armor": return [{ label: L("Armor.rating"), value: s.rating }, s.penalty && { label: L("Armor.penalty"), value: `−${s.penalty}`, hot: true }];
      case "merit": case "flaw": return [{ label: L("Item.cost"), value: s.cost, hot: this.type === "flaw" },
        { label: L("Item.category"), value: loc(VTM20.meritCategories[s.category]?.label ?? "") }];
      case "background": return [{ label: L("Item.value"), value: "●".repeat(s.value) || "0" }];
      case "derangement": return s.permanent ? [{ label: L("Sheet.Permanent"), value: "✓", hot: true }] : [];
      case "gear": return [{ label: L("Item.quantity"), value: s.quantity }];
      default: return [];
    }
  }
}
