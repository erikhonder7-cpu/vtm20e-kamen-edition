// module/apps/dark-fae.mjs
// Dark Ages: Fae — лист и полная механика фэ Тёмных веков (system.changeling.variant = "daf", system.changeling.daf).
// Данные — data/changeling.json → daf (tools/changeling_data.py): Происхождения, Дворы, Фоны, Достоинства/Недостатки,
// Черты мьена (малые/великие), 162 кантрипа, Сокровища и оатхкрафт, фэйская пыль, образцы Эха, провалы Высвобождения.

import { C, say } from "./changeling.mjs";
import { VTM20 } from "../config.mjs";

const t = (k, d) => d ? game.i18n.format(`VTM20.Fae.Daf.${k}`, d) : game.i18n.localize(`VTM20.Fae.Daf.${k}`);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const D = () => C().daf ?? { origins: [], courts: [], cantrips: [], unleashFails: {}, features: { lesser: [], greater: [] }, treasures: [], dust: [], echoExamples: [] };
const rollPool = async o => (await import("../dice/roll.mjs")).rollPool({ kind: "check", ...o });
export const DOMINIONS = ["dawn", "day", "dusk", "night"];
const OATH_GRAM = { iron: 1, stone: 4, gold: 5 };

export const isDaf = a => a?.type === "changeling" && (a.system?.changeling?.variant === "daf" || VTM20.isDarkAges());
export const dafOrigin = key => D().origins.find(o => o.key === key) ?? null;
export const dafCourt = key => D().courts.find(c => c.key === key) ?? null;
const cantripOf = (domain, key) => D().cantrips.find(c => c.key === key && (c.domain === domain || c.domain === "common")) ?? null;
const featureDef = (tier, key) => (D().features?.[tier === "greater" ? "greater" : "lesser"] ?? []).find(f => f.key === key) ?? null;

/** Дисбаланс: одно из значений на 3 выше другого. mists — Мгла выше (кантрипы +1), weaving — Плетение выше (Высвобождение +1). */
export function dafImbalance(d) {
  const m = d?.mists?.permanent ?? 0, w = d?.weaving?.permanent ?? 0;
  return m - w >= 3 ? "mists" : w - m >= 3 ? "weaving" : "";
}

/** Знак двора или происхождения (контурные маски assets/changeling/daf-*). */
const glyph = name => (C().glyphs ?? []).includes(name) ? { src: foundry.utils.getRoute(`systems/vtm20e-kamen-edition/assets/changeling/${name}.webp`) } : null;
const traitLabel = path => { const [g, k] = path.split("."); return (g === "attributes" ? VTM20.attributes[k]?.label : VTM20.abilities[k]?.label) ?? k; };

export function dafView(actor, dots) {
  if (!isDaf(actor)) return null;
  const d = actor.system.changeling.daf ?? {}, origin = dafOrigin(d.origin), court = dafCourt(d.court);
  const boxes = (n, max, path) => Array.from({ length: max }, (_, i) => ({ n: i + 1, filled: i < n, path }));
  const known = new Set(d.cantrips ?? []), perDomain = d.weaving?.permanent ?? 0;
  const loc = k => game.i18n.localize(k);
  const features = (d.features ?? []).map((f, i) => {
    const def = featureDef(f.tier, f.key);
    return { i, ...f, greater: f.tier === "greater", name: def?.name ?? f.key, text: def?.text ?? "" };
  });
  const lesserCount = features.filter(f => !f.greater).length;
  const greaterCount = features.filter(f => f.greater).length;
  const oaths = (d.oaths ?? []).map((o, i) => ({
    i, ...o, tierLabel: t(`OathTier.${o.tier || "iron"}`), dots: "•".repeat(o.rating ?? 1)
  }));
  const oathDice = oaths.filter(o => o.active && !o.broken).reduce((s, o) => s + (o.rating ?? 1), 0);
  const sprites = (d.sprites ?? []).map((sp, i) => ({ i, ...sp, dots: "•".repeat(sp.rating ?? 1) }));
  const spriteDice = sprites.filter(sp => !sp.usedSession).reduce((s, sp) => s + (sp.rating ?? 1), 0);
  const treasures = (d.treasures ?? []).map((tr, i) => ({ i, ...tr, dots: "•".repeat(tr.level ?? 1) }));
  const dust = (d.dust ?? []).map((du, i) => ({ i, ...du, dots: "•".repeat(du.level ?? 1) }));
  const h = d.holdings ?? {};
  const holdings = { ...h, has: !!(h.name || h.rating || h.size || h.defense || h.magic || h.environment),
    dots: "•".repeat(h.rating ?? 0), favName: h.favDomain ? t(`Dom.${h.favDomain}`) : "" };
  const form = d.origin === "firstborn" ? "mien" : (d.form || "mien");
  return {
    origins: D().origins.map(o => ({ key: o.key, name: o.name, selected: o.key === d.origin })), origin,
    courts: D().courts.map(c => ({ key: c.key, name: c.name, selected: c.key === d.court })), court,
    courtSym: glyph(`daf-court-${d.court}`), originSym: glyph(`daf-origin-${d.origin}`),
    mists: d.mists?.temporary ?? 0, mistsPerm: d.mists?.permanent ?? 0, weaving: d.weaving?.temporary ?? 0, weavingPerm: d.weaving?.permanent ?? 0,
    mistsDots: dots(d.mists?.permanent ?? 0, 10, { path: "system.changeling.daf.mists.permanent" }),
    mistsBoxes: boxes(d.mists?.temporary ?? 0, 10, "system.changeling.daf.mists.temporary"),
    weavingDots: dots(d.weaving?.permanent ?? 0, 10, { path: "system.changeling.daf.weaving.permanent" }),
    weavingBoxes: boxes(d.weaving?.temporary ?? 0, 10, "system.changeling.daf.weaving.temporary"),
    echoes: d.echoes ?? 0, echoNotes: (d.echoNotes ?? []).map((text, i) => ({ i, text })),
    imbalance: dafImbalance(d), unleashDice: origin?.unleash ?? 5,
    form, formLabel: t(`Form.${form}`), canHuman: d.origin !== "firstborn", isInanimae: d.origin === "inanimae",
    state: d.state || "", stateLabel: d.state ? t(`State.${d.state}`) : "",
    features, lesserCount, greaterCount, lesserBudget: d.mists?.permanent ?? 0,
    echoRisk: lesserCount >= 5 || greaterCount >= 1,
    oaths, oathDice, sprites, spriteDice, treasures, dust, holdings,
    dominions: DOMINIONS.map(k => {
      const value = d.dominions?.[k] ?? 0;
      const mine = D().cantrips.filter(c => (c.domain === k || c.domain === "common") && known.has(`${k}:${c.key}`));
      return { key: k, name: t(`Dom.${k}`), value, favorite: court?.favorite === k, dots: dots(value, 5, { path: `system.changeling.daf.dominions.${k}` }),
        cantrips: mine.map(c => ({ ...c, id: `${k}:${c.key}`, trait: c.trait ? loc(traitLabel(c.trait)) : c.traitName })).sort((a, b) => a.level - b.level),
        count: mine.length, limit: perDomain, over: mine.length > perDomain,
        avail: value ? D().cantrips.filter(c => (c.domain === k || c.domain === "common") && c.level <= value && !known.has(`${k}:${c.key}`))
          .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)).map(c => ({ id: `${k}:${c.key}`, label: `${"•".repeat(c.level)} ${c.name}${c.domain === "common" ? ` (${t("Common")})` : ""}` })) : [] };
    })
  };
}

export function learnCantrip(actor, id) {
  if (!id) return null;
  const list = [...new Set([...(actor._source.system.changeling.daf?.cantrips ?? []), id])];
  return actor.update({ "system.changeling.daf.cantrips": list });
}
export function forgetCantrip(actor, id) {
  return actor.update({ "system.changeling.daf.cantrips": (actor._source.system.changeling.daf?.cantrips ?? []).filter(x => x !== id) });
}

/** Поправки сложности по Двору и времени: любимый Домен, «час» Домена, солнцестояние или равноденствие; Дисбаланс. */
async function timing(title, hint) {
  return foundry.applications.api.DialogV2.prompt({
    window: { title, icon: "fa-solid fa-sun-plant-wilt" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"],
    content: `<p class="r-hint">${hint}</p>
      <label class="r-check"><input type="checkbox" name="juncture"> ${t("Juncture")}</label>
      <label class="r-check"><input type="checkbox" name="season"> ${t("Season")}</label>
      <label class="r-check"><input type="checkbox" name="hide"> ${t("HideMists")}</label>
      <label class="r-field"><span>${t("WeaveSpend")}</span><input type="number" name="weave" value="0" min="0" max="10"></label>`,
    ok: { label: t("Roll"), callback: (e, b) => ({ juncture: b.form.elements.juncture.checked, season: b.form.elements.season.checked,
      hide: b.form.elements.hide.checked, weave: Math.max(0, Number(b.form.elements.weave.value) || 0) }) },
    rejectClose: false
  });
}

/** Кантрип: Домен + Черта; поправки −1 (не ниже 4), Дисбаланс Мглы +1; скрыть от Узрения — 1 Мгла. */
export async function castDaf(actor, id) {
  const [domain, key] = String(id).split(":"), c = cantripOf(domain, key), d = actor.system.changeling.daf;
  if (!c) return null;
  const opt = await timing(`${c.name} ${"•".repeat(c.level)}`, `${esc(c.params)} — ${esc(c.text)}`);
  if (!opt) return null;
  if (opt.hide) {
    if ((d.mists?.temporary ?? 0) < 1) return ui.notifications.warn(t("NoMists"));
    await actor.update({ "system.changeling.daf.mists.temporary": d.mists.temporary - 1 });
  }
  const dom = d.dominions?.[domain] ?? 0, trait = c.trait ? actor.traitValue(c.trait) : 0;
  const ease = (dafCourt(d.court)?.favorite === domain ? 1 : 0) + (opt.juncture ? 1 : 0) + (opt.season ? 1 : 0);
  const imb = dafImbalance(d) === "mists" ? 1 : 0;
  return rollPool({ actor, title: c.name, subtitle: `${t(`Dom.${domain}`)} ${"•".repeat(c.level)}${opt.hide ? ` · ${t("Hidden")}` : ""}`,
    pool: Math.max(1, dom + trait), difficulty: Math.max(4, Math.min(10, c.diff - ease + imb)),
    breakdown: [{ label: t(`Dom.${domain}`), value: dom }, ...(c.trait ? [{ label: game.i18n.localize(traitLabel(c.trait)), value: trait }] : [])],
    notes: [esc(c.text), ...(imb ? [t("ImbalanceMists")] : [])] });
}

/** Высвобождение: базовый пул Мгла + Домен и кубики Высвобождения (5 / 3) минус потраченное Плетение. */
export async function unleashDaf(actor, domain) {
  const d = actor.system.changeling.daf, dom = d.dominions?.[domain] ?? 0;
  if (!dom) return ui.notifications.warn(t("NoDominion"));
  if (d.origin === "changeling" && (d.form || "mien") === "human") return ui.notifications.warn(t("NoHumanUnleash"));
  const opt = await timing(t("UnleashTitle", { dom: t(`Dom.${domain}`) }), t("UnleashHint"));
  if (!opt) return null;
  const weave = Math.min(opt.weave, d.weaving?.temporary ?? 0), dice = Math.max(0, (dafOrigin(d.origin)?.unleash ?? 5) - weave);
  if (weave) await actor.update({ "system.changeling.daf.weaving.temporary": d.weaving.temporary - weave });
  const ease = (dafCourt(d.court)?.favorite === domain ? 1 : 0) + (opt.juncture ? 1 : 0) + (opt.season ? 1 : 0);
  const diff = Math.max(4, Math.min(10, 6 - ease + (dafImbalance(d) === "weaving" ? 1 : 0)));
  const mists = d.mists?.permanent ?? 0;
  const base = await rollPool({ actor, title: t("UnleashTitle", { dom: t(`Dom.${domain}`) }), subtitle: t("BasePool"), pool: Math.max(1, mists + dom), difficulty: diff,
    breakdown: [{ label: t("Mists"), value: mists }, { label: t(`Dom.${domain}`), value: dom }] });
  if (!base) return null;
  const wild = dice ? await rollPool({ actor, title: t("UnleashTitle", { dom: t(`Dom.${domain}`) }), subtitle: t("WildPool"), pool: dice, difficulty: diff,
    breakdown: [{ label: t("WildDice"), value: dice }] }) : { successes: 0 };
  const b = Math.max(0, base.outcome === "botch" ? 0 : base.successes), w = Math.max(0, wild?.successes ?? 0);
  const res = b === 0 ? "fail" : b >= w ? "control" : "wild";
  // За каждые 2 успеха Высвобождения — +1 временная Мгла (DA: Fae, гл. 3)
  const gained = Math.floor(b / 2);
  if (gained > 0 && res !== "fail") {
    const cur = d.mists?.temporary ?? 0, max = d.mists?.permanent ?? 10;
    if (cur < max) await actor.update({ "system.changeling.daf.mists.temporary": Math.min(max, cur + gained) });
  }
  await say(actor, "fa-burst", `${t(`Unleash.${res}`, { name: esc(actor.name), b, w })}${res !== "control" && D().unleashFails?.[domain] ? `<br><span class="r-muted">${esc(D().unleashFails[domain])}</span>` : ""}`, res === "control" ? "" : "is-warn");
  return { base, wild, res };
}

/* ── Облик, Мгла, Плетение, Потерянный / Запертый ─────────────────────── */

/** Смена облика (Мьен ↔ Человек) и перестройка мьена для Инанимае (8 ч, лечит весь урон). */
export async function shiftForm(actor) {
  const d = actor.system.changeling.daf ?? {};
  if (d.origin === "firstborn") return ui.notifications.info(t("FirstbornNoHuman"));
  const cur = d.form || "mien", next = cur === "mien" ? "human" : "mien";
  if (d.origin === "inanimae") {
    const mode = await foundry.applications.api.DialogV2.wait({
      window: { title: t("ShiftTitle"), icon: "fa-solid fa-masks-theater" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"],
      content: `<p class="r-hint">${t("InanimaeShiftHint")}</p>`, rejectClose: false,
      buttons: [
        { action: "shift", label: t(next === "mien" ? "ShiftToMien" : "ShiftToHuman"), icon: "fa-solid fa-repeat", callback: () => "shift" },
        { action: "rebuild", label: t("RebuildMien"), icon: "fa-solid fa-heart-pulse", callback: () => "rebuild" }
      ]
    });
    if (!mode) return null;
    const pool = Math.max(1, d.weaving?.permanent ?? 1);
    const r = await rollPool({ actor, title: t(mode === "rebuild" ? "RebuildMien" : "ShiftTitle"), pool, difficulty: 6,
      breakdown: [{ label: t("Weaving"), value: pool }] });
    if (!r) return null;
    if (r.successes > 0) {
      if (mode === "rebuild") {
        await actor.update({ "system.health.bashing": 0, "system.health.lethal": 0, "system.health.aggravated": 0, "system.changeling.daf.form": "mien" });
        return say(actor, "fa-heart-pulse", t("RebuildDone", { name: esc(actor.name) }));
      }
      await actor.update({ "system.changeling.daf.form": next });
      return say(actor, "fa-masks-theater", t("ShiftDone", { name: esc(actor.name), form: t(`Form.${next}`) }));
    }
    return say(actor, "fa-masks-theater", t(r.outcome === "botch" ? "ShiftBotch" : "ShiftFail", { name: esc(actor.name), h: d.weaving?.permanent ?? 1 }), "is-warn");
  }
  const useMists = next === "mien", stat = useMists ? "mists" : "weaving";
  const pool = Math.max(1, d[stat]?.permanent ?? 1);
  const r = await rollPool({ actor, title: t(useMists ? "ShiftToMien" : "ShiftToHuman"), pool, difficulty: 6,
    breakdown: [{ label: t(useMists ? "Mists" : "Weaving"), value: pool }] });
  if (!r) return null;
  if (r.successes > 0) {
    await actor.update({ "system.changeling.daf.form": next });
    return say(actor, "fa-masks-theater", t("ShiftDone", { name: esc(actor.name), form: t(`Form.${next}`) }));
  }
  return say(actor, "fa-masks-theater", t(r.outcome === "botch" ? "ShiftBotch" : "ShiftFail", { name: esc(actor.name), h: d.weaving?.permanent ?? 1 }), "is-warn");
}

/** Дар Узрения: 1 Мгла смертному на сутки (2 — сверхъестественному; сопротивление Воля vs Мгла сл. 6). */
export async function giftOfKenning(actor) {
  const d = actor.system.changeling.daf ?? {};
  const res = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("GiftKenning"), icon: "fa-solid fa-eye" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"], rejectClose: false,
    content: `<p class="r-hint">${t("GiftKenningHint")}</p>
      <label class="r-field"><span>${t("TargetName")}</span><input type="text" name="who" placeholder="…"></label>
      <label class="r-check"><input type="checkbox" name="supernatural"> ${t("GiftKenningSuper")}</label>`,
    ok: { label: t("Apply"), callback: (e, b) => ({ who: b.form.elements.who.value.trim(), sup: b.form.elements.supernatural.checked }) }
  });
  if (!res) return null;
  const cost = res.sup ? 2 : 1, cur = d.mists?.temporary ?? 0;
  if (cur < cost) return ui.notifications.warn(t("NoMists"));
  await actor.update({ "system.changeling.daf.mists.temporary": cur - cost });
  return say(actor, "fa-eye", t("GiftKenningDone", { name: esc(actor.name), who: esc(res.who || t("TargetDefault")), n: cost }));
}

/** Скрыться от смертных: бросок Мглы, сл. 7 (дольше Воли дней — риск стать Потерянным). */
export async function hideFromMortals(actor) {
  const d = actor.system.changeling.daf ?? {}, pool = Math.max(1, d.mists?.permanent ?? 1);
  return rollPool({ actor, title: t("HideMortals"), subtitle: t("HideMortalsSub", { w: actor.system.willpower?.permanent ?? 4 }),
    pool, difficulty: 7, breakdown: [{ label: t("Mists"), value: pool }] });
}

/** Гашение чужого кантрипа известного Домена: Домен + Плетение (тратит 1 временное Плетение). */
export async function dispelCantrip(actor) {
  const d = actor.system.changeling.daf ?? {};
  const known = DOMINIONS.filter(k => (d.dominions?.[k] ?? 0) > 0);
  if (!known.length) return ui.notifications.warn(t("NoDominion"));
  const dom = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("Dispel"), icon: "fa-solid fa-ban" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"], rejectClose: false,
    content: `<p class="r-hint">${t("DispelHint")}</p>
      <label class="r-field"><span>${t("Dominion")}</span><select name="dom">${known.map(k => `<option value="${k}">${t(`Dom.${k}`)} (${d.dominions[k]})</option>`).join("")}</select></label>`,
    ok: { label: t("Roll"), callback: (e, b) => b.form.elements.dom.value }
  });
  if (!dom) return null;
  if ((d.weaving?.temporary ?? 0) < 1) return ui.notifications.warn(t("NoWeaving"));
  await actor.update({ "system.changeling.daf.weaving.temporary": d.weaving.temporary - 1 });
  const dv = d.dominions?.[dom] ?? 0, wv = d.weaving?.permanent ?? 0;
  return rollPool({ actor, title: t("Dispel"), subtitle: t(`Dom.${dom}`), pool: Math.max(1, dv + wv), difficulty: 6,
    breakdown: [{ label: t(`Dom.${dom}`), value: dv }, { label: t("Weaving"), value: wv }] });
}

/** Потерянный / Запертый: установить состояние или бросить исцеление (Плетение / Мгла сл. 8). */
export async function dafStateAction(actor, mode) {
  const d = actor.system.changeling.daf ?? {};
  if (mode === "cure") {
    if (!d.state) return null;
    const isLost = d.state === "lost", stat = isLost ? "weaving" : "mists", pool = Math.max(1, d[stat]?.permanent ?? 1);
    const r = await rollPool({ actor, title: t("CureState", { state: t(`State.${d.state}`) }), pool, difficulty: 8,
      breakdown: [{ label: t(isLost ? "Weaving" : "Mists"), value: pool }] });
    if (r?.successes > 0) {
      await actor.update({ "system.changeling.daf.state": "" });
      return say(actor, "fa-sun", t("CureDone", { name: esc(actor.name), state: t(`State.${d.state}`) }));
    }
    return r;
  }
  const next = d.state === mode ? "" : mode;
  await actor.update({ "system.changeling.daf.state": next });
  if (next) await say(actor, "fa-triangle-exclamation", t("StateSet", { name: esc(actor.name), state: t(`State.${next}`) }), "is-warn");
}

/* ── Эхо и проверка нового Эха ─────────────────────────────────────────── */

/** Эхо (Рассказчик): 10 кубиков, сл. 7, минус поправки; успехи Клятв и Спрайтов + Плетение (2 очка = −1) вычитаются. */
export async function echoRoll(actor) {
  const d = actor.system.changeling.daf ?? {};
  const activeOaths = (d.oaths ?? []).filter(o => o.active && !o.broken).reduce((s, o) => s + (o.rating ?? 1), 0);
  const availSprites = (d.sprites ?? []).map((sp, i) => ({ sp, i })).filter(x => !x.sp.usedSession);
  const spriteDice = availSprites.reduce((s, x) => s + (x.sp.rating ?? 1), 0);
  const res = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("EchoTitle"), icon: "fa-solid fa-bell" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"],
    content: `<p class="r-hint">${t("EchoHint")}</p>
      <label class="r-field"><span>${t("EchoMods")}</span><input type="number" name="mods" value="0" min="0" max="10"></label>
      <label class="r-field"><span>${t("EchoOath")}</span><input type="number" name="oath" value="${activeOaths}" min="0" max="15"></label>
      ${spriteDice ? `<label class="r-check"><input type="checkbox" name="sprites"> ${t("EchoSprites", { n: spriteDice })}</label>` : ""}
      <label class="r-field"><span>${t("WeaveSpend")}</span><input type="number" name="weave" value="0" min="0" max="10"></label>`,
    ok: { label: t("Roll"), callback: (e, b) => ({ mods: Number(b.form.elements.mods.value) || 0, oath: Number(b.form.elements.oath.value) || 0,
      sprites: !!b.form.elements.sprites?.checked, weave: Number(b.form.elements.weave.value) || 0 }) },
    rejectClose: false
  });
  if (!res) return null;
  const r = await rollPool({ actor, title: t("EchoTitle"), pool: Math.max(1, 10 - res.mods), difficulty: 7,
    breakdown: [{ label: t("EchoBase"), value: 10 }, { label: t("EchoMods"), value: -res.mods }], messageMode: "gm" });
  if (!r) return null;
  let defDice = res.oath;
  if (res.sprites && spriteDice) {
    defDice += spriteDice;
    const updSprites = foundry.utils.deepClone(d.sprites ?? []);
    for (const x of availSprites) updSprites[x.i].usedSession = true;
    await actor.update({ "system.changeling.daf.sprites": updSprites });
  }
  const oath = defDice ? await rollPool({ actor, title: t("EchoOath"), pool: defDice, difficulty: 7, breakdown: [{ label: t("EchoOath"), value: defDice }] }) : { successes: 0 };
  const weave = Math.min(res.weave, d.weaving?.temporary ?? 0);
  if (weave) await actor.update({ "system.changeling.daf.weaving.temporary": d.weaving.temporary - weave });
  const shift = d.origin === "changeling" ? -1 : d.origin === "firstborn" ? 1 : 0;
  const n = Math.max(0, Math.min(5, Math.max(0, r.successes) - Math.max(0, oath?.successes ?? 0) - Math.floor(weave / 2) + (r.successes > 0 ? shift : 0)));
  await say(actor, "fa-bell", `${t("EchoDone", { name: esc(actor.name), n })}${n ? `<br>${t(`EchoLevel.${n}`)}` : ""}`, n >= 3 ? "is-warn" : "");
  return n;
}

/** Проверка нового Эха при виде мьена смертными: 10 куб. сл. 7 минус штрафы (DA: Fae, гл. 3). */
export async function witnessEchoRoll(actor) {
  const d = actor.system.changeling.daf ?? {}, feats = d.features ?? [];
  const lesserPen = Math.floor(feats.filter(f => f.tier !== "greater").length / 5);
  const greaterPen = feats.filter(f => f.tier === "greater").length;
  const inanPen = d.origin === "inanimae" ? 1 : 0;
  const opt = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("WitnessTitle"), icon: "fa-solid fa-eye-low-vision" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"], rejectClose: false,
    content: `<p class="r-hint">${t("WitnessHint", { l: lesserPen, g: greaterPen, i: inanPen })}</p>
      <label class="r-field"><span>${t("WitnessCount")}</span><input type="number" name="wit" value="1" min="1" max="100"></label>
      <label class="r-check"><input type="checkbox" name="cantrip"> ${t("WitnessCantrip")}</label>
      <label class="r-field"><span>${t("WitnessUnleash")}</span><select name="unleash">
        <option value="0">${t("None")}</option><option value="2">${t("WitnessUnleashOk")}</option><option value="3">${t("WitnessUnleashWild")}</option>
      </select></label>
      <label class="r-field"><span>${t("WitnessExtra")}</span><input type="number" name="extra" value="0" min="-5" max="10"></label>`,
    ok: { label: t("Roll"), callback: (e, b) => ({ wit: Number(b.form.elements.wit.value) || 0, cantrip: b.form.elements.cantrip.checked,
      unleash: Number(b.form.elements.unleash.value) || 0, extra: Number(b.form.elements.extra.value) || 0 }) }
  });
  if (!opt) return null;
  const pen = lesserPen + greaterPen + inanPen + Math.floor(opt.wit / 3) + (opt.cantrip ? 1 : 0) + opt.unleash + opt.extra;
  const pool = 10 - pen;
  if (pool <= 0) {
    await actor.update({ "system.changeling.daf.echoes": Math.min(20, (d.echoes ?? 0) + 2) });
    return say(actor, "fa-bell", t("WitnessTwo", { name: esc(actor.name) }), "is-warn");
  }
  const r = await rollPool({ actor, title: t("WitnessTitle"), pool, difficulty: 7,
    breakdown: [{ label: t("EchoBase"), value: 10 }, { label: t("EchoMods"), value: -pen }] });
  if (!r) return null;
  if (r.successes > 0) return say(actor, "fa-shield", t("WitnessSafe", { name: esc(actor.name) }));
  const add = r.outcome === "botch" ? 2 : 1;
  await actor.update({ "system.changeling.daf.echoes": Math.min(20, (d.echoes ?? 0) + add) });
  return say(actor, "fa-bell", t(add === 2 ? "WitnessTwo" : "WitnessOne", { name: esc(actor.name) }), "is-warn");
}

export async function addEchoNote(actor) {
  const examples = D().echoExamples ?? [];
  const val = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("EchoAdd"), icon: "fa-solid fa-bell" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"], rejectClose: false,
    content: `<label class="r-field"><span>${t("EchoPick")}</span><select name="pick"><option value="">—</option>${examples.map(x => `<option value="${esc(x)}">${esc(x)}</option>`).join("")}</select></label>
      <label class="r-field"><span>${t("EchoCustom")}</span><input type="text" name="custom" placeholder="…"></label>`,
    ok: { label: t("Add"), callback: (e, b) => (b.form.elements.custom.value.trim() || b.form.elements.pick.value.trim()) }
  });
  if (!val) return null;
  const list = [...(actor._source.system.changeling.daf?.echoNotes ?? []), val];
  return actor.update({ "system.changeling.daf.echoNotes": list });
}
export function delEchoNote(actor, i) {
  const list = [...(actor._source.system.changeling.daf?.echoNotes ?? [])];
  list.splice(Number(i), 1);
  return actor.update({ "system.changeling.daf.echoNotes": list });
}

/** Холодное железо: губительное повреждение и −1 временная Мгла. */
export async function dafColdIron(actor) {
  const d = actor.system.changeling.daf, h = actor._source.system.health ?? {};
  await actor.update({ "system.health.aggravated": (h.aggravated ?? 0) + 1, "system.changeling.daf.mists.temporary": Math.max(0, (d.mists?.temporary ?? 0) - 1) });
  return say(actor, "fa-khanda", t("IronDone", { name: esc(actor.name) }), "is-warn");
}

/** Выбор Происхождения задаёт стартовые Мглу, Плетение и Эхо (подменыш 2/4/1, инанимае 3/3/2, перворождённый 4/2/1). */
export function originDefaults(originKey) {
  const o = dafOrigin(originKey);
  return o ? { "system.changeling.daf.mists": { permanent: o.mists, temporary: o.mists },
    "system.changeling.daf.weaving": { permanent: o.weaving, temporary: o.weaving },
    "system.changeling.daf.echoes": originKey === "inanimae" ? 2 : 1 } : {};
}

/* ── Черты мьена (Lesser / Greater Features) ──────────────────────────── */

export async function addDafFeature(actor) {
  const lesser = D().features?.lesser ?? [], greater = D().features?.greater ?? [];
  const res = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("FeatureAdd"), icon: "fa-solid fa-sparkles" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"], rejectClose: false,
    content: `<p class="r-hint">${t("FeatureHint")}</p>
      <label class="r-field"><span>${t("FeaturePick")}</span><select name="pick">
        <optgroup label="${esc(t("FeatureLesser"))}">${lesser.map(f => `<option value="lesser:${f.key}">${esc(f.name)} — ${esc(f.text.slice(0, 72))}</option>`).join("")}</optgroup>
        <optgroup label="${esc(t("FeatureGreater"))}">${greater.map(f => `<option value="greater:${f.key}">${esc(f.name)} — ${esc(f.text.slice(0, 72))}</option>`).join("")}</optgroup>
      </select></label>
      <label class="r-field"><span>${t("Note")}</span><input type="text" name="note" placeholder="…"></label>`,
    ok: { label: t("Add"), callback: (e, b) => {
      const [tier, key] = b.form.elements.pick.value.split(":");
      return { tier, key, note: b.form.elements.note.value.trim() };
    } }
  });
  if (!res?.key) return null;
  const list = [...(actor._source.system.changeling.daf?.features ?? []), res];
  return actor.update({ "system.changeling.daf.features": list });
}
export function delDafFeature(actor, i) {
  const list = [...(actor._source.system.changeling.daf?.features ?? [])];
  list.splice(Number(i), 1);
  return actor.update({ "system.changeling.daf.features": list });
}

/* ── Клятвы Тёмных веков (Iron / Stone / Gold) ────────────────────────── */

export async function forgeDafOath(actor) {
  const gram = actor.system.abilities?.gremayre?.value ?? 0;
  const res = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("OathForge"), icon: "fa-solid fa-handshake-angle" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"], position: { width: 520 }, rejectClose: false,
    content: `<p class="r-hint">${t("OathForgeHint", { g: gram })}</p>
      <div class="r-fields">
        <label class="r-f is-span2"><span>${t("Name")}</span><input type="text" name="name" required></label>
        <label class="r-f"><span>${t("OathTierLabel")}</span><select name="tier">
          <option value="iron">${esc(t("OathTier.iron"))} (${t("GramReq", { n: 1 })})</option>
          <option value="stone">${esc(t("OathTier.stone"))} (${t("GramReq", { n: 4 })})</option>
          <option value="gold">${esc(t("OathTier.gold"))} (${t("GramReq", { n: 5 })})</option>
        </select></label>
        <label class="r-f"><span>${t("Rating")}</span><input type="number" name="rating" value="1" min="1" max="5"></label>
        <label class="r-f is-span2"><span>${t("OathWith")}</span><input type="text" name="with" placeholder="…"></label>
        <label class="r-f is-span2"><span>${t("OathFaeDeal")}</span><input type="text" name="faeDeal"></label>
        <label class="r-f is-span2"><span>${t("OathMortalDuty")}</span><input type="text" name="mortalDuty"></label>
        <label class="r-f"><span>${t("OathFaeBreak")}</span><input type="text" name="faeBreak"></label>
        <label class="r-f"><span>${t("OathMortalBreak")}</span><input type="text" name="mortalBreak"></label>
        <label class="r-f is-span2"><span>${t("OathPenalty")}</span><input type="text" name="penalty"></label>
      </div>
      <label class="r-check"><input type="checkbox" name="spend" checked> ${t("OathSpendWeave")}</label>`,
    ok: { label: t("OathForge"), callback: (e, b) => new foundry.applications.ux.FormDataExtended(b.form).object }
  });
  if (!res?.name?.trim()) return null;
  const tier = ["iron", "stone", "gold"].includes(res.tier) ? res.tier : "iron";
  const rating = Math.clamp(Number(res.rating) || 1, tier === "gold" ? 4 : 1, 5);
  if (gram < OATH_GRAM[tier]) ui.notifications.warn(t("OathGramWarn", { tier: t(`OathTier.${tier}`), n: OATH_GRAM[tier] }));
  const d = actor.system.changeling.daf ?? {};
  const upd = {};
  if (res.spend) {
    if ((d.weaving?.temporary ?? 0) < rating) return ui.notifications.warn(t("NoWeaving"));
    upd["system.changeling.daf.weaving.temporary"] = d.weaving.temporary - rating;
  }
  const list = [...(actor._source.system.changeling.daf?.oaths ?? []), {
    name: res.name.trim(), tier, rating, with: res.with ?? "", faeDeal: res.faeDeal ?? "", mortalDuty: res.mortalDuty ?? "",
    faeBreak: res.faeBreak ?? "", mortalBreak: res.mortalBreak ?? "", penalty: res.penalty ?? "", active: true, broken: false
  }];
  upd["system.changeling.daf.oaths"] = list;
  await actor.update(upd);
  return say(actor, "fa-handshake-angle", t("OathForged", { name: esc(actor.name), oath: esc(res.name.trim()), tier: t(`OathTier.${tier}`), n: rating }));
}

/** Восстановление Плетения через активную Клятву: бросок рейтинга Клятвы, сл. 6, каждый успех = +1 временное Плетение. */
export async function oathRecoverWeaving(actor, i) {
  const d = actor.system.changeling.daf ?? {}, o = d.oaths?.[Number(i)];
  if (!o || !o.active || o.broken) return ui.notifications.warn(t("OathInactive"));
  const r = await rollPool({ actor, title: t("OathRecover"), subtitle: o.name, pool: Math.max(1, o.rating ?? 1), difficulty: 6,
    breakdown: [{ label: o.name, value: o.rating ?? 1 }] });
  if (r?.successes > 0) {
    const cur = d.weaving?.temporary ?? 0, max = d.weaving?.permanent ?? 10;
    const after = Math.min(max, cur + r.successes);
    await actor.update({ "system.changeling.daf.weaving.temporary": after });
    await say(actor, "fa-rotate", t("OathRecovered", { name: esc(actor.name), n: after - cur, oath: esc(o.name) }));
  }
  return r;
}

export function toggleDafOath(actor, i, op) {
  const list = foundry.utils.deepClone(actor._source.system.changeling.daf?.oaths ?? []), o = list[Number(i)];
  if (!o) return null;
  if (op === "oathBreak") { o.broken = !o.broken; if (o.broken) o.active = false; }
  else o.active = !o.active;
  return actor.update({ "system.changeling.daf.oaths": list });
}
export function dropDafOath(actor, i) {
  const list = [...(actor._source.system.changeling.daf?.oaths ?? [])];
  list.splice(Number(i), 1);
  return actor.update({ "system.changeling.daf.oaths": list });
}

/* ── Сокровища, Оатхкрафт и Фэйская пыль ──────────────────────────────── */

export async function addDafTreasure(actor) {
  const samples = D().treasures ?? [];
  const res = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("TreasureAdd"), icon: "fa-solid fa-gem" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"], position: { width: 480 }, rejectClose: false,
    content: `<div class="r-fields">
      <label class="r-f is-span2"><span>${t("TreasureSample")}</span><select name="sample"><option value="">— ${esc(t("Custom"))} —</option>
        ${samples.map(x => `<option value="${x.key}">${"•".repeat(x.level)} ${esc(x.name)}${x.oathcraft ? ` (${esc(t("Oathcraft"))})` : ""}</option>`).join("")}
      </select></label>
      <label class="r-f is-span2"><span>${t("Name")}</span><input type="text" name="name" placeholder="…"></label>
      <label class="r-f"><span>${t("Level")}</span><input type="number" name="level" value="1" min="1" max="5"></label>
      <label class="r-f"><span>${t("Charges")}</span><input type="number" name="charges" value="1" min="0" max="99"></label>
      <label class="r-f is-span2"><span>${t("Description")}</span><textarea name="text" rows="2"></textarea></label>
      <label class="r-check is-span2"><input type="checkbox" name="oathcraft"> ${t("Oathcraft")}</label>
    </div>`,
    ok: { label: t("Add"), callback: (e, b) => new foundry.applications.ux.FormDataExtended(b.form).object }
  });
  if (!res) return null;
  const tpl = samples.find(x => x.key === res.sample);
  const entry = tpl ? {
    key: tpl.key, name: res.name?.trim() || tpl.name, level: tpl.level, oathcraft: !!tpl.oathcraft,
    charges: Math.max(0, Number(res.charges) || 1), text: res.text?.trim() || tpl.text
  } : {
    key: "", name: res.name?.trim() || t("TreasureDefault"), level: Math.clamp(Number(res.level) || 1, 1, 5),
    oathcraft: !!res.oathcraft, charges: Math.max(0, Number(res.charges) || 1), text: res.text?.trim() || ""
  };
  const list = [...(actor._source.system.changeling.daf?.treasures ?? []), entry];
  return actor.update({ "system.changeling.daf.treasures": list });
}

export async function useDafTreasure(actor, i) {
  const list = foundry.utils.deepClone(actor._source.system.changeling.daf?.treasures ?? []), it = list[Number(i)];
  if (!it) return null;
  if (it.charges > 0) { it.charges--; await actor.update({ "system.changeling.daf.treasures": list }); }
  return say(actor, "fa-gem", `<b>${esc(it.name)}</b> ${"•".repeat(it.level)}${it.oathcraft ? ` · <em>${esc(t("Oathcraft"))}</em>` : ""}<br>${esc(it.text)}`);
}
export function delDafTreasure(actor, i) {
  const list = [...(actor._source.system.changeling.daf?.treasures ?? [])];
  list.splice(Number(i), 1);
  return actor.update({ "system.changeling.daf.treasures": list });
}

/** Приготовление фэйской пыли: Смекалка + Гремарий (сл. 4 + уровень) — каждый успех = доза. */
export async function brewDafDust(actor) {
  const recipes = D().dust ?? [];
  const res = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("DustBrew"), icon: "fa-solid fa-flask" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"], position: { width: 480 }, rejectClose: false,
    content: `<p class="r-hint">${t("DustBrewHint")}</p>
      <div class="r-fields">
        <label class="r-f is-span2"><span>${t("DustRecipe")}</span><select name="recipe">
          ${recipes.map(x => `<option value="${x.key}">${"•".repeat(x.level)} ${esc(x.name)} — ${esc(x.text.slice(0, 64))}</option>`).join("")}
          <option value="">— ${esc(t("Custom"))} —</option>
        </select></label>
        <label class="r-f is-span2"><span>${t("Name")}</span><input type="text" name="name" placeholder="…"></label>
        <label class="r-f"><span>${t("Level")}</span><input type="number" name="level" value="1" min="1" max="5"></label>
        <label class="r-f"><span>${t("Doses")}</span><input type="number" name="doses" value="1" min="1" max="20"></label>
        <label class="r-f is-span2"><span>${t("Description")}</span><input type="text" name="text"></label>
      </div>
      <label class="r-check"><input type="checkbox" name="roll" checked> ${t("DustRollCheck")}</label>`,
    ok: { label: t("DustBrew"), callback: (e, b) => new foundry.applications.ux.FormDataExtended(b.form).object }
  });
  if (!res) return null;
  const tpl = recipes.find(x => x.key === res.recipe);
  const level = tpl ? tpl.level : Math.clamp(Number(res.level) || 1, 1, 5);
  const name = res.name?.trim() || tpl?.name || t("DustDefault");
  const text = res.text?.trim() || tpl?.text || "";
  let doses = Math.max(1, Number(res.doses) || 1);
  if (res.roll) {
    const wits = actor.system.attributes?.wits?.total ?? actor.system.attributes?.wits?.value ?? 1;
    const gram = actor.system.abilities?.gremayre?.value ?? 0;
    const r = await rollPool({ actor, title: t("DustBrew"), subtitle: `${name} (${"•".repeat(level)})`,
      pool: Math.max(1, wits + gram), difficulty: Math.min(10, 4 + level),
      breakdown: [{ label: game.i18n.localize(VTM20.attributes.wits.label), value: wits }, { label: game.i18n.localize(VTM20.abilities.gremayre.label), value: gram }] });
    if (!r) return null;
    if (r.successes <= 0) return say(actor, "fa-flask", t("DustFail", { name: esc(actor.name), dust: esc(name) }), "is-warn");
    doses = r.successes;
  }
  const list = foundry.utils.deepClone(actor._source.system.changeling.daf?.dust ?? []);
  const ex = list.find(x => x.name === name && x.level === level);
  if (ex) ex.doses += doses;
  else list.push({ key: tpl?.key ?? "", name, level, doses, text });
  await actor.update({ "system.changeling.daf.dust": list });
  return say(actor, "fa-flask", t("DustBrewed", { name: esc(actor.name), dust: esc(name), n: doses }));
}

export async function useDafDust(actor, i) {
  const list = foundry.utils.deepClone(actor._source.system.changeling.daf?.dust ?? []), du = list[Number(i)];
  if (!du) return null;
  if (du.doses <= 1) list.splice(Number(i), 1); else du.doses--;
  await actor.update({ "system.changeling.daf.dust": list });
  return say(actor, "fa-sparkles", t("DustUsed", { name: esc(actor.name), dust: esc(du.name), diff: Math.min(10, 5 + du.level), text: esc(du.text) }));
}
export function delDafDust(actor, i) {
  const list = [...(actor._source.system.changeling.daf?.dust ?? [])];
  list.splice(Number(i), 1);
  return actor.update({ "system.changeling.daf.dust": list });
}

/* ── Спрайты и Владения ────────────────────────────────────────────────── */

export async function addDafSprite(actor) {
  const res = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("SpriteAdd"), icon: "fa-solid fa-feather-pointed" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"], rejectClose: false,
    content: `<div class="r-fields">
      <label class="r-f is-span2"><span>${t("Name")}</span><input type="text" name="name" required></label>
      <label class="r-f"><span>${t("Rating")}</span><input type="number" name="rating" value="1" min="1" max="5"></label>
      <label class="r-f is-span2"><span>${t("SpriteCharms")}</span><input type="text" name="charms" placeholder="…"></label>
    </div>`,
    ok: { label: t("Add"), callback: (e, b) => new foundry.applications.ux.FormDataExtended(b.form).object }
  });
  if (!res?.name?.trim()) return null;
  const list = [...(actor._source.system.changeling.daf?.sprites ?? []), {
    name: res.name.trim(), rating: Math.clamp(Number(res.rating) || 1, 1, 5), usedSession: false, charms: res.charms?.trim() || ""
  }];
  return actor.update({ "system.changeling.daf.sprites": list });
}

export async function spriteAction(actor, i, op) {
  const d = actor.system.changeling.daf ?? {}, list = foundry.utils.deepClone(actor._source.system.changeling.daf?.sprites ?? []);
  const sp = list[Number(i)];
  if (!sp) return null;
  if (op === "spriteDel") { list.splice(Number(i), 1); return actor.update({ "system.changeling.daf.sprites": list }); }
  if (op === "spriteReset") { sp.usedSession = !sp.usedSession; return actor.update({ "system.changeling.daf.sprites": list }); }
  if (op === "spriteMists") {
    const cur = d.mists?.temporary ?? 0, max = d.mists?.permanent ?? 10, after = Math.min(max, cur + (sp.rating ?? 1));
    await actor.update({ "system.changeling.daf.mists.temporary": after });
    return say(actor, "fa-feather-pointed", t("SpriteMistsDone", { name: esc(actor.name), sprite: esc(sp.name), n: after - cur }));
  }
}

export async function editDafHoldings(actor) {
  const h = actor._source.system.changeling.daf?.holdings ?? {};
  const res = await foundry.applications.api.DialogV2.prompt({
    window: { title: t("HoldingsEdit"), icon: "fa-solid fa-fort-awesome" }, classes: ["vtm20", "r-dialog", "r-type-changeling", "r-cl-dark"], position: { width: 480 }, rejectClose: false,
    content: `<p class="r-hint">${t("HoldingsHint")}</p><div class="r-fields">
      <label class="r-f is-span2"><span>${t("Name")}</span><input type="text" name="name" value="${esc(h.name)}"></label>
      <label class="r-f"><span>${t("Rating")}</span><input type="number" name="rating" value="${h.rating ?? 0}" min="0" max="5"></label>
      <label class="r-f"><span>${t("HoldingsFav")}</span><select name="favDomain"><option value="">—</option>${DOMINIONS.map(k => `<option value="${k}" ${h.favDomain === k ? "selected" : ""}>${esc(t(`Dom.${k}`))}</option>`).join("")}</select></label>
      <label class="r-f"><span>${t("HoldingsSize")}</span><input type="number" name="size" value="${h.size ?? 0}" min="0" max="5"></label>
      <label class="r-f"><span>${t("HoldingsDefense")}</span><input type="number" name="defense" value="${h.defense ?? 0}" min="0" max="5"></label>
      <label class="r-f"><span>${t("HoldingsMagic")}</span><input type="number" name="magic" value="${h.magic ?? 0}" min="0" max="5"></label>
      <label class="r-f"><span>${t("HoldingsEnv")}</span><input type="number" name="environment" value="${h.environment ?? 0}" min="0" max="5"></label>
      <label class="r-f is-span2"><span>${t("HoldingsEffects")}</span><textarea name="effects" rows="2">${esc(h.effects)}</textarea></label>
    </div>`,
    ok: { label: game.i18n.localize("VTM20.Common.Save"), callback: (e, b) => new foundry.applications.ux.FormDataExtended(b.form).object }
  });
  if (!res) return null;
  const num = k => Math.clamp(Number(res[k]) || 0, 0, 5);
  return actor.update({ "system.changeling.daf.holdings": {
    name: String(res.name ?? "").trim(), rating: num("rating"), size: num("size"), defense: num("defense"),
    magic: num("magic"), environment: num("environment"), favDomain: res.favDomain ?? "", effects: String(res.effects ?? "").trim()
  } });
}
