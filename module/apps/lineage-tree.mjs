// module/apps/lineage-tree.mjs
// Визуальное Древо рода (Генеалогия Сородичей):
//   · строит иерархический лес сверху вниз по полю «Сир» (system.details.sire), списку предков (system.lineage.ancestors)
//     и опционально гулям/вассалам (system.domitor);
//   · выравнивает узлы строго по горизонтальным полосам Поколений (IV → XV → Гули);
//   · рисует плавные ветви Сир → Потомок (с предупреждением при расхождении поколений) и опциональный слой Уз крови;
//   · поддерживает фильтр по клану, поиск с сохранением ветвей, масштабирование/панорамирование и инспектор выбранного.

import { SYSTEM_ID, SYSTEM_PATH, VTM20 } from "../config.mjs";
import { Codex } from "../data/codex.mjs";
import { nameKey, actorByName } from "../data/lineage.mjs";
import { openWeb } from "./web.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const t = (k, d) => d ? game.i18n.format(`VTM20.${k}`, d) : game.i18n.localize(`VTM20.${k}`);
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const ID = "r-lineage-tree";

const ROMAN_MAP = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
function toRoman(n) {
  let v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return "";
  let out = "";
  for (const [val, sym] of ROMAN_MAP) while (v >= val) { out += sym; v -= val; }
  return out;
}

const NODE_W = 176;
const NODE_H = 62;
const COL_W = 212;
const ROW_H = 128;
const PAD_L = 132;
const PAD_T = 46;
const PAD_R = 64;
const PAD_B = 56;
const TREE_GAP = 0.7;

export function openLineageTree(focus = null) {
  const open = foundry.applications.instances.get(ID);
  const app = open ?? new LineageTreeApp();
  if (focus) {
    app.selected = typeof focus === "string" ? focus : `a:${focus.id}`;
  }
  app.render({ force: true });
  if (open) open.bringToFront?.();
  return app;
}

/**
 * Сборка графа генеалогии:
 *   nodes: Map(key -> { key, actor, name, img, missing, clanKey, clanName, gen, band, type, embraced, dead, children: [], parents: [] })
 *   edges: [{ from, to, kind: "sire"|"domitor", mismatch }]
 *   bonds: [{ from, to, stage, label }]
 */
function buildLineage({ clan = "", showGhouls = false, showMissing = true, search = "" } = {}) {
  const visible = game.actors.filter(a => a.testUserPermission(game.user, "LIMITED"));
  const nodes = new Map();
  const edges = [];
  const edgeSet = new Set();
  const byNameKey = new Map();

  const keyOf = (name, actor) => actor ? `a:${actor.id}` : `n:${nameKey(name)}`;
  const ensureNode = (name, actor, extra = {}) => {
    const clean = String(actor?.name ?? name ?? "").trim();
    const k = keyOf(clean, actor);
    if (!nodes.has(k)) {
      const isVamp = actor?.type === "vampire";
      const isGhoul = actor?.type === "ghoul";
      const clanKey = isVamp ? (actor.system.clan ?? "") : (isGhoul ? (actor.system.domitorClan ?? "") : (extra.clanKey ?? ""));
      const clanObj = clanKey ? Codex.clan(clanKey) : null;
      const gen = isVamp ? (Number(actor.system.generation) || 13) : (extra.gen ?? null);
      nodes.set(k, {
        key: k, actor: actor ?? null, name: clean, img: actor?.img ?? "",
        missing: !actor, isGhoul, clanKey,
        clanName: clanObj ? VTM20.label(clanObj) : (extra.clanName || (isGhoul ? game.i18n.localize("TYPES.Actor.ghoul") : "")),
        gen, band: isGhoul ? 99 : gen,
        embraced: String(actor?.system?.details?.embraced ?? extra.embraced ?? "").trim(),
        dead: !!actor?.statuses?.has?.("dead") || !!actor?.getFlag?.(SYSTEM_ID, "finalDeath"),
        parents: [], children: []
      });
      const nk = nameKey(clean);
      if (nk && !byNameKey.has(nk)) byNameKey.set(nk, k);
    } else if (actor && nodes.get(k).missing) {
      const n = nodes.get(k);
      n.actor = actor; n.missing = false; n.img = actor.img;
    }
    return nodes.get(k);
  };

  const addEdge = (fromKey, toKey, kind = "sire") => {
    if (!fromKey || !toKey || fromKey === toKey) return;
    const ek = `${kind}:${fromKey}>${toKey}`;
    if (edgeSet.has(ek)) return;
    edgeSet.add(ek);
    const parent = nodes.get(fromKey), child = nodes.get(toKey);
    if (!parent || !child) return;
    const mismatch = kind === "sire" && parent.gen != null && child.gen != null && parent.gen !== child.gen - 1;
    edges.push({ from: fromKey, to: toKey, kind, mismatch });
    if (!parent.children.includes(toKey)) parent.children.push(toKey);
    if (!child.parents.includes(fromKey)) child.parents.push(fromKey);
  };

  // 1. Все видимые вампиры (и опционально гули)
  const baseActors = visible.filter(a => a.type === "vampire" || (showGhouls && a.type === "ghoul"));
  for (const a of baseActors) ensureNode(a.name, a);

  // 2. Связи Сир -> Потомок, предки без листа и Домитор -> Гуль
  for (const a of baseActors) {
    const me = nodes.get(`a:${a.id}`);
    if (!me) continue;
    const isGhoul = a.type === "ghoul";
    const parentName = String(isGhoul ? (a.system.domitor || a.system.details?.sire || "") : (a.system.details?.sire || "")).trim();
    if (!parentName) continue;
    const found = actorByName(parentName);
    if (found && (found.type === "vampire" || (showGhouls && found.type === "ghoul"))) {
      const pNode = ensureNode(found.name, found);
      addEdge(pNode.key, me.key, isGhoul ? "domitor" : "sire");
    } else if (showMissing) {
      const pGen = !isGhoul && me.gen != null ? Math.max(2, me.gen - 1) : null;
      const pNode = ensureNode(parentName, null, { gen: pGen, clanKey: me.clanKey, clanName: me.clanName });
      addEdge(pNode.key, me.key, isGhoul ? "domitor" : "sire");
      // Если в листе вписаны старшие предки — тянем ветвь вверх
      if (!isGhoul && Array.isArray(a.system.lineage?.ancestors)) {
        let lower = pNode, g = pGen;
        for (const anc of a.system.lineage.ancestors) {
          const aname = String(anc?.name ?? "").trim();
          if (!aname) continue;
          g = anc.gen ? Number(anc.gen) : (g != null ? Math.max(2, g - 1) : null);
          const aFound = actorByName(aname);
          const aNode = ensureNode(aname, aFound, { gen: g, clanName: anc.clan || me.clanName, embraced: anc.embraced || "" });
          addEdge(aNode.key, lower.key, "sire");
          lower = aNode;
        }
      }
    }
  }

  // 3. Фильтрация по клану и поиску (сохраняем предков и потомков совпавших узлов, чтобы не рвать ветви)
  const q = nameKey(search);
  if (clan || q) {
    const matched = new Set();
    for (const [k, n] of nodes) {
      const clanOk = !clan || n.clanKey === clan;
      const searchOk = !q || nameKey(n.name).includes(q) || nameKey(n.clanName).includes(q);
      if (clanOk && searchOk) matched.add(k);
    }
    const keep = new Set(matched);
    const walk = (start, dir) => {
      const stack = [start];
      while (stack.length) {
        const cur = nodes.get(stack.pop());
        if (!cur) continue;
        for (const nxt of cur[dir]) if (!keep.has(nxt)) { keep.add(nxt); stack.push(nxt); }
      }
    };
    for (const k of matched) { walk(k, "parents"); walk(k, "children"); }
    for (const k of [...nodes.keys()]) if (!keep.has(k)) nodes.delete(k);
    for (const n of nodes.values()) {
      n.parents = n.parents.filter(p => nodes.has(p));
      n.children = n.children.filter(c => nodes.has(c));
    }
  }

  const keptEdges = edges.filter(e => nodes.has(e.from) && nodes.has(e.to));

  // 4. Узы крови между видимыми узлами дерева
  const bonds = [];
  for (const n of nodes.values()) {
    if (!n.actor) continue;
    for (const b of n.actor.system?.bonds ?? []) {
      const targetName = String(b?.name ?? "").trim();
      if (!targetName) continue;
      const tActor = actorByName(targetName);
      const tKey = tActor ? `a:${tActor.id}` : byNameKey.get(nameKey(targetName));
      if (!tKey || !nodes.has(tKey) || tKey === n.key) continue;
      const stage = Math.clamp(Number(b.level ?? b.stage ?? 1) || 1, 1, 3);
      // узы направлены от домитора (того, чью кровь пьют) к связанному
      bonds.push({ from: tKey, to: n.key, stage, roman: toRoman(stage) });
    }
  }

  return { nodes, edges: keptEdges, bonds };
}

/**
 * Раскладка леса сверху вниз с жёсткой привязкой оси Y к полосам Поколений.
 */
function layoutForest(nodes, edges) {
  if (!nodes.size) return { width: 800, height: 480, bands: [], treeCount: 0 };

  // Присваиваем недостающие поколения сверху вниз / снизу вверх
  for (const n of nodes.values()) {
    if (n.isGhoul) { n.band = 99; continue; }
    if (n.band == null) {
      const childGen = n.children.map(c => nodes.get(c)?.gen).find(g => g != null);
      n.band = childGen != null ? Math.max(2, childGen - 1) : 13;
    }
  }

  const bandVals = [...new Set([...nodes.values()].map(n => n.band))].sort((a, b) => a - b);
  const bandIndex = new Map(bandVals.map((v, i) => [v, i]));

  // Корни — узлы без родителей; разорвать случайные циклы, если вдруг введены вручную
  const roots = [...nodes.values()].filter(n => n.parents.length === 0)
    .sort((a, b) => (a.band - b.band) || a.name.localeCompare(b.name, "ru"));
  const visited = new Set();
  const trees = [];

  const buildTree = rootKey => {
    if (visited.has(rootKey)) return null;
    visited.add(rootKey);
    const n = nodes.get(rootKey);
    const kids = [];
    const sorted = [...n.children].sort((a, b) => {
      const na = nodes.get(a), nb = nodes.get(b);
      return (na.band - nb.band) || na.name.localeCompare(nb.name, "ru");
    });
    for (const ck of sorted) {
      const sub = buildTree(ck);
      if (sub) kids.push(sub);
    }
    const size = 1 + kids.reduce((s, k) => s + k.size, 0);
    return { key: rootKey, kids, size };
  };

  for (const r of roots) {
    const tr = buildTree(r.key);
    if (tr) trees.push(tr);
  }
  for (const k of nodes.keys()) {
    if (!visited.has(k)) {
      const tr = buildTree(k);
      if (tr) trees.push(tr);
    }
  }

  // Крупные родословные — слева, одиночки — правее
  trees.sort((a, b) => b.size - a.size || nodes.get(a.key).band - nodes.get(b.key).band);

  let cursorX = 0;
  const place = item => {
    const n = nodes.get(item.key);
    n.y = PAD_T + bandIndex.get(n.band) * ROW_H + NODE_H / 2;
    if (!item.kids.length) {
      n.x = PAD_L + cursorX * COL_W + NODE_W / 2;
      cursorX += 1;
      return n.x;
    }
    const xs = item.kids.map(place);
    n.x = (xs[0] + xs.at(-1)) / 2;
    return n.x;
  };

  for (let i = 0; i < trees.length; i++) {
    place(trees[i]);
    if (i < trees.length - 1) cursorX += trees[i].size > 1 || trees[i + 1].size > 1 ? TREE_GAP : 0.25;
  }

  // Устраняем возможные горизонтальные наложения узлов в одной полосе
  for (const bv of bandVals) {
    const row = [...nodes.values()].filter(n => n.band === bv).sort((a, b) => a.x - b.x);
    for (let i = 1; i < row.length; i++) {
      if (row[i].x - row[i - 1].x < COL_W * 0.92) row[i].x = row[i - 1].x + COL_W * 0.92;
    }
  }

  const maxX = Math.max(...[...nodes.values()].map(n => n.x + NODE_W / 2));
  const width = Math.max(760, Math.round(maxX + PAD_R));
  const height = Math.max(420, Math.round(PAD_T + bandVals.length * ROW_H + PAD_B));
  const bands = bandVals.map((v, i) => ({
    val: v,
    y: PAD_T + i * ROW_H,
    h: ROW_H,
    label: v === 99 ? t("LineageTree.GhoulBand") : t("LineageTree.GenBand", { r: toRoman(v) })
  }));

  return { width, height, bands, treeCount: trees.length };
}

class LineageTreeApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: ID,
    classes: ["vtm20", "r-app", "r-lineage-app"],
    tag: "div",
    window: { title: "VTM20.LineageTree.Title", icon: "fa-solid fa-sitemap", resizable: true },
    position: { width: 1140, height: 740 },
    actions: {
      toggleBonds: LineageTreeApp.#onToggleBonds,
      toggleGhouls: LineageTreeApp.#onToggleGhouls,
      toggleMissing: LineageTreeApp.#onToggleMissing,
      zoomIn: LineageTreeApp.#onZoomIn,
      zoomOut: LineageTreeApp.#onZoomOut,
      zoomReset: LineageTreeApp.#onZoomReset,
      zoomFit: LineageTreeApp.#onZoomFit,
      selectNode: LineageTreeApp.#onSelectNode,
      openSheet: LineageTreeApp.#onOpenSheet,
      openWeb: LineageTreeApp.#onOpenWeb,
      createMissing: LineageTreeApp.#onCreateMissing
    }
  };
  static PARTS = { body: { template: `${SYSTEM_PATH}/templates/apps/lineage-tree.hbs` } };

  clan = "";
  search = "";
  showBonds = true;
  showGhouls = false;
  showMissing = true;
  selected = null;
  zoom = 1;
  pan = { x: 0, y: 0 };
  #graph = null;
  #layout = null;
  #hooks = [];

  async _prepareContext() {
    await Codex.load({ texts: false });
    const graph = buildLineage({ clan: this.clan, showGhouls: this.showGhouls, showMissing: this.showMissing, search: this.search });
    const layout = layoutForest(graph.nodes, graph.edges);
    this.#graph = graph;
    this.#layout = layout;
    if (this.selected && !graph.nodes.has(this.selected)) this.selected = null;

    // Список кланов, реально представленных в мире (для фильтра)
    const presentClans = new Set(game.actors.filter(a => a.type === "vampire" && a.testUserPermission(game.user, "LIMITED"))
      .map(a => a.system.clan).filter(Boolean));
    const clanOptions = [...presentClans].map(k => ({ key: k, label: Codex.clanName(k), selected: k === this.clan }))
      .sort((a, b) => a.label.localeCompare(b.label, "ru"));

    const svg = graph.nodes.size ? this.#renderSvg(graph, layout) : "";
    const card = this.selected ? this.#cardOf(graph.nodes.get(this.selected), graph) : null;

    return {
      darkAges: VTM20.isDarkAges(),
      clanOptions, search: this.search,
      showBonds: this.showBonds, showGhouls: this.showGhouls, showMissing: this.showMissing,
      hasNodes: graph.nodes.size > 0, svg, card,
      zoomPct: Math.round(this.zoom * 100),
      stats: t("LineageTree.Stats", { nodes: graph.nodes.size, trees: layout.treeCount }),
      gm: game.user.isGM
    };
  }

  #renderSvg(graph, layout) {
    const { width, height, bands } = layout;
    const bandSvg = bands.map((b, i) => `
      <g class="r-lt-band ${i % 2 ? "is-alt" : ""}">
        <rect x="0" y="${b.y - 14}" width="${width}" height="${b.h}" rx="0"/>
        <line x1="0" y1="${b.y - 14}" x2="${width}" y2="${b.y - 14}"/>
        <text class="r-lt-band-lbl" x="16" y="${b.y + NODE_H / 2 + 4}">${esc(b.label)}</text>
      </g>`).join("");

    const edgeSvg = graph.edges.map(e => {
      const a = graph.nodes.get(e.from), b = graph.nodes.get(e.to);
      if (!a || !b) return "";
      const x1 = a.x, y1 = a.y + NODE_H / 2;
      const x2 = b.x, y2 = b.y - NODE_H / 2;
      const my = (y1 + y2) / 2;
      const hi = this.selected && (e.from === this.selected || e.to === this.selected) ? " is-hi" : "";
      const cls = `r-lt-edge is-${e.kind}${e.mismatch ? " is-warn" : ""}${hi}`;
      return `<path class="${cls}" d="M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${x1.toFixed(1)} ${my.toFixed(1)}, ${x2.toFixed(1)} ${my.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}" marker-end="url(#r-lt-arr)"/>`;
    }).join("");

    const bondSvg = this.showBonds ? graph.bonds.map(b => {
      const a = graph.nodes.get(b.from), c = graph.nodes.get(b.to);
      if (!a || !c) return "";
      const dx = c.x - a.x, dy = c.y - a.y, dist = Math.hypot(dx, dy) || 1;
      const curve = Math.min(90, dist * 0.24);
      const nx = -dy / dist * curve, ny = dx / dist * curve;
      const mx = (a.x + c.x) / 2 + nx, my = (a.y + c.y) / 2 + ny;
      const lx = (a.x + 2 * mx + c.x) / 4, ly = (a.y + 2 * my + c.y) / 4;
      const hi = this.selected && (b.from === this.selected || b.to === this.selected) ? " is-hi" : "";
      return `<g class="r-lt-bond is-s${b.stage}${hi}">
        <path d="M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)}, ${c.x.toFixed(1)} ${c.y.toFixed(1)}" marker-end="url(#r-lt-bond-arr)"/>
        <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="10"/>
        <text x="${lx.toFixed(1)}" y="${(ly + 3.5).toFixed(1)}">${b.roman}</text>
      </g>`;
    }).join("") : "";

    const defs = [];
    const nodeSvg = [...graph.nodes.values()].map((n, idx) => {
      const x = n.x - NODE_W / 2, y = n.y - NODE_H / 2;
      const sel = n.key === this.selected ? " is-sel" : "";
      const cls = `r-lt-node${n.missing ? " is-missing" : ""}${n.isGhoul ? " is-ghoul" : ""}${n.dead ? " is-dead" : ""}${sel}`;
      const clipId = `r-lt-cp-${idx}`;
      const r = 21, cx = x + 30, cy = n.y;
      let avatar;
      if (n.img) {
        defs.push(`<clipPath id="${clipId}"><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}"/></clipPath>`);
        avatar = `<image href="${esc(n.img)}" x="${(cx - r).toFixed(1)}" y="${(cy - r).toFixed(1)}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})"/>
          <circle class="r-lt-avring" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}"/>`;
      } else {
        const init = esc((n.name[0] || "?").toUpperCase());
        avatar = `<circle class="r-lt-avph" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}"/><text class="r-lt-avch" x="${cx.toFixed(1)}" y="${(cy + 5).toFixed(1)}">${init}</text>`;
      }
      const badge = n.isGhoul ? "G" : toRoman(n.gen);
      const shortName = n.name.length > 17 ? `${n.name.slice(0, 16)}…` : n.name;
      const shortClan = n.clanName.length > 19 ? `${n.clanName.slice(0, 18)}…` : n.clanName;
      return `<g class="${cls}" data-node="${esc(n.key)}">
        <rect class="r-lt-card" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${NODE_W}" height="${NODE_H}" rx="8"/>
        ${avatar}
        <text class="r-lt-name" x="${(x + 58).toFixed(1)}" y="${(y + 26).toFixed(1)}">${esc(shortName)}</text>
        <text class="r-lt-sub" x="${(x + 58).toFixed(1)}" y="${(y + 44).toFixed(1)}">${esc(shortClan || (n.missing ? t("LineageTree.NotInWorld") : ""))}</text>
        ${badge ? `<rect class="r-lt-genbg" x="${(x + NODE_W - 34).toFixed(1)}" y="${(y + 6).toFixed(1)}" width="28" height="17" rx="4"/><text class="r-lt-gen" x="${(x + NODE_W - 20).toFixed(1)}" y="${(y + 18).toFixed(1)}">${esc(badge)}</text>` : ""}
      </g>`;
    }).join("");

    return `<svg class="r-lt-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <marker id="r-lt-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 1 1 L 9 5 L 1 9 z" fill="currentColor"/>
        </marker>
        <marker id="r-lt-bond-arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M 1 2 L 9 5 L 1 8 z" fill="#b4232d"/>
        </marker>
        ${defs.join("")}
      </defs>
      ${bandSvg}
      <g class="r-lt-edges">${edgeSvg}</g>
      <g class="r-lt-bonds">${bondSvg}</g>
      <g class="r-lt-nodes">${nodeSvg}</g>
    </svg>`;
  }

  #cardOf(n, graph) {
    if (!n) return null;
    const parents = n.parents.map(k => graph.nodes.get(k)).filter(Boolean).map(p => ({ key: p.key, name: p.name, gen: toRoman(p.gen) }));
    const childer = n.children.map(k => graph.nodes.get(k)).filter(Boolean).map(c => ({ key: c.key, name: c.name, gen: c.isGhoul ? "G" : toRoman(c.gen) }));
    const mismatch = graph.edges.some(e => e.to === n.key && e.mismatch);
    const bonds = [
      ...graph.bonds.filter(b => b.to === n.key).map(b => t("LineageTree.BondTo", { who: graph.nodes.get(b.from)?.name ?? "?", n: b.roman })),
      ...graph.bonds.filter(b => b.from === n.key).map(b => t("LineageTree.BondFrom", { who: graph.nodes.get(b.to)?.name ?? "?", n: b.roman }))
    ];
    return {
      key: n.key, name: n.name, img: n.img, missing: n.missing, isGhoul: n.isGhoul,
      actorId: n.actor?.id ?? "",
      clanName: n.clanName,
      genRoman: n.isGhoul ? "" : toRoman(n.gen),
      embraced: n.embraced,
      parentLabel: n.isGhoul ? t("LineageTree.Domitor") : t("Details.sire"),
      parents, childer, bonds, mismatch
    };
  }

  #applyTransform() {
    const inner = this.element?.querySelector(".r-lt-canvas");
    if (inner) inner.style.transform = `translate3d(${this.pan.x}px, ${this.pan.y}px, 0) scale(${this.zoom})`;
    const pct = this.element?.querySelector("[data-lt-zoom]");
    if (pct) pct.textContent = `${Math.round(this.zoom * 100)}%`;
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.#applyTransform();
  }

  _onFirstRender(context, options) {
    super._onFirstRender(context, options);
    const root = this.element;
    root.addEventListener("change", ev => {
      if (ev.target.name === "ltClan") { this.clan = ev.target.value; this.render(); }
    });
    root.addEventListener("input", ev => {
      if (ev.target.name === "ltSearch") { this.search = ev.target.value; this.render(); }
    });

    // Панорамирование мышью, выбор узла, двойной щелчок — лист, колесо — масштаб
    let drag = null, lastClick = { key: null, at: 0 };
    const onMove = ev => {
      if (!drag) return;
      const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 4) drag.moved = true;
      if (drag.moved) {
        this.pan = { x: drag.ox + dx, y: drag.oy + dy };
        this.#applyTransform();
      }
    };
    const onUp = () => {
      const d = drag;
      drag = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (!d || d.moved || !d.nodeKey) return;
      const twice = lastClick.key === d.nodeKey && Date.now() - lastClick.at < 380;
      lastClick = { key: d.nodeKey, at: Date.now() };
      if (twice) {
        const a = this.#graph?.nodes.get(d.nodeKey)?.actor;
        if (a) { a.sheet.render(true); return; }
      }
      this.selected = this.selected === d.nodeKey ? null : d.nodeKey;
      this.render();
    };
    this._stopPan = () => {
      drag = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    root.addEventListener("pointerdown", ev => {
      const vp = ev.target.closest(".r-lt-viewport");
      if (!vp || ev.button !== 0) return;
      const nodeEl = ev.target.closest(".r-lt-node");
      ev.preventDefault();
      drag = { x: ev.clientX, y: ev.clientY, ox: this.pan.x, oy: this.pan.y, moved: false, nodeKey: nodeEl?.dataset.node ?? null };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });

    root.addEventListener("wheel", ev => {
      const vp = ev.target.closest(".r-lt-viewport");
      if (!vp) return;
      ev.preventDefault();
      const step = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
      this.zoom = Math.clamp(Number((this.zoom * step).toFixed(3)), 0.35, 2.0);
      this.#applyTransform();
    }, { passive: false });

    const redraw = foundry.utils.debounce(() => this.render(), 250);
    for (const h of ["updateActor", "createActor", "deleteActor"]) {
      this.#hooks.push([h, Hooks.on(h, redraw)]);
    }
  }

  async close(options) {
    this._stopPan?.();
    for (const [h, id] of this.#hooks) Hooks.off(h, id);
    this.#hooks = [];
    return super.close(options);
  }

  static #onToggleBonds() { this.showBonds = !this.showBonds; this.render(); }
  static #onToggleGhouls() { this.showGhouls = !this.showGhouls; this.render(); }
  static #onToggleMissing() { this.showMissing = !this.showMissing; this.render(); }
  static #onZoomIn() { this.zoom = Math.clamp(Number((this.zoom + 0.15).toFixed(2)), 0.35, 2.0); this.#applyTransform(); }
  static #onZoomOut() { this.zoom = Math.clamp(Number((this.zoom - 0.15).toFixed(2)), 0.35, 2.0); this.#applyTransform(); }
  static #onZoomReset() { this.zoom = 1; this.pan = { x: 0, y: 0 }; this.#applyTransform(); }
  static #onZoomFit() {
    const vp = this.element?.querySelector(".r-lt-viewport");
    if (!vp || !this.#layout) return;
    const r = vp.getBoundingClientRect();
    const s = Math.min(1, (r.width - 24) / this.#layout.width, (r.height - 24) / this.#layout.height);
    this.zoom = Math.clamp(Number(s.toFixed(3)), 0.35, 1.25);
    this.pan = { x: Math.max(0, Math.round((r.width - this.#layout.width * this.zoom) / 2)), y: 8 };
    this.#applyTransform();
  }
  static #onSelectNode(event, target) {
    this.selected = target.dataset.node || null;
    this.render();
  }
  static #onOpenSheet(event, target) {
    game.actors.get(target.dataset.id)?.sheet.render(true);
  }
  static #onOpenWeb() {
    const a = this.selected ? this.#graph?.nodes.get(this.selected)?.actor : null;
    openWeb(a ?? null);
  }
  static async #onCreateMissing() {
    const n = this.selected && this.#graph?.nodes.get(this.selected);
    if (!n?.missing || !game.user.isGM) return;
    const sys = { ...(n.clanKey ? { clan: n.clanKey } : {}), ...(n.gen ? { generation: n.gen } : {}) };
    const a = await Actor.create({ name: n.name, type: "vampire", system: sys });
    if (a) { this.selected = `a:${a.id}`; this.render(); a.sheet.render(true); }
  }
}
