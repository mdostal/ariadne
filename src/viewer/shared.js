// Ariadne viewer: code shared by the browser viewer and the Node build (static SVG, tests).
// A plain script with no imports or exports: browsers load it with <script>, Node with `import`.
// It defines globalThis.AriadneShared. Keep it dependency-free.
(function (root) {
  'use strict';

  // The digest score (0-100, fixed bins) is neither a within-set rank nor a calibrated score, so it
  // takes a neutral grey ramp, not a blue or an orange one: the five steps of the mobile addendum
  // (.pHive/design/ariadne-ui-g1/mobile-addendum.md, section 10), validated for contrast there. Dark mode
  // has its own steps, light end first on the dark surface too, so "more complex" always reads as "more
  // ink". The other values are Pantheon tokens (ui/app/globals.css): surface = paper, text = ink,
  // muted = steel-text, edge = steel, section = paper-raised, sectionStroke = hair, accent = brass.
  var PALETTE = {
    light: {
      surface: '#eaecec', text: '#1e2225', muted: '#5a636c', edge: '#6b7580', section: '#f4f5f5',
      sectionStroke: '#c7cdd0', accent: '#a8783a',
      bins: ['#a7a7a7', '#919191', '#6f6f6f', '#505050', '#343434'],
    },
    dark: {
      surface: '#14171a', text: '#e7e9ea', muted: '#98a1a8', edge: '#838d95', section: '#1b1f22',
      sectionStroke: '#30363b', accent: '#c99a5c',
      bins: ['#505050', '#686868', '#898989', '#a8a8a8', '#c7c7c7'],
    },
  };

  /** What the colour encodes, wherever a legend names it. */
  var SCORE_LABEL = 'digest score (uncalibrated)';

  /** Index of the colour bin for a 0-100 score, given the bin upper bounds. */
  function binIndex(score, bounds) {
    for (var i = 0; i < bounds.length; i++) if (score < bounds[i]) return i;
    return bounds.length;
  }

  /** Bin colours for `bounds`: spread over the ramp so any bin count (1-6) uses its full range. */
  function binColors(bounds, theme) {
    var ramp = PALETTE[theme || 'light'].bins;
    var n = bounds.length + 1;
    var out = [];
    for (var i = 0; i < n; i++) out.push(ramp[n === 1 ? ramp.length - 1 : Math.round((i * (ramp.length - 1)) / (n - 1))]);
    return out;
  }

  function colorFor(score, bounds, theme) {
    return binColors(bounds, theme)[binIndex(score, bounds)];
  }

  /** Legend labels for the bins, e.g. ["< 20", "20-35", ..., ">= 65"]. */
  function binLabels(bounds) {
    var out = [];
    for (var i = 0; i <= bounds.length; i++) {
      if (i === 0) out.push('< ' + bounds[0]);
      else if (i === bounds.length) out.push('>= ' + bounds[i - 1]);
      else out.push(bounds[i - 1] + '-' + bounds[i]);
    }
    return out;
  }

  /** Node diameter: sqrt scale over controls. Same as nodeSize() in src/chart.ts. */
  function nodeSize(controls, ns) {
    var c = Math.min(Math.max(controls || 0, 0), ns.sizeMaxControls);
    return Math.round(ns.min + (ns.max - ns.min) * Math.sqrt(c / ns.sizeMaxControls));
  }

  // ---------- filter language ----------
  //
  //   controls > 100          any measure: controls, abovefold, hidden, words, sections, fields,
  //   score >= 50 and depth<3   required, depth, modals, linksout, contrast, blocked, out, in, score
  //   heavy | dead ends | modal | blocked     flags (prefix "not" to negate)
  //   flows > 10 steps        screens on a flow with more than 10 steps (also "flow steps > 10")
  //   long flows              screens on a flow flagged long
  //   route ~ /help           text match on route, label, title or section (case-insensitive)
  // Terms combine with "and" or ",". Every term must match.

  var FIELD_ALIASES = {
    controls: 'controls', control: 'controls', abovefold: 'aboveFold', fold: 'aboveFold', hidden: 'hidden',
    words: 'words', text: 'words', sections: 'sections', fields: 'fields', required: 'required',
    depth: 'depth', modals: 'modals', linksout: 'linksOut', links: 'linksOut', contrast: 'contrast',
    blocked: 'blocked', out: 'out', in: 'in', outdegree: 'out', indegree: 'in', score: 'score',
  };
  var FLAGS = {
    heavy: 'heavy', deadend: 'deadEnd', deadends: 'deadEnd', 'dead end': 'deadEnd', 'dead ends': 'deadEnd',
    modal: 'modal', modals: 'modal', dialog: 'modal', blocked: 'blocked', 'long flows': 'longFlow', 'long flow': 'longFlow',
    flows: 'onFlow', flow: 'onFlow', 'on flow': 'onFlow',
  };
  var TEXT_FIELDS = { route: 1, label: 1, title: 1, section: 1, url: 1 };
  var OPS = ['>=', '<=', '!=', '>', '<', '='];

  function cmp(a, op, b) {
    switch (op) {
      case '>': return a > b;
      case '>=': return a >= b;
      case '<': return a < b;
      case '<=': return a <= b;
      case '=': return a === b;
      case '!=': return a !== b;
    }
    return false;
  }

  /** Parses a filter. Returns { terms, errors }. An empty string gives no terms (matches all). */
  function parseFilter(src) {
    var terms = [];
    var errors = [];
    var parts = String(src || '').toLowerCase().split(/\s*(?:,|\band\b)\s*/);
    for (var i = 0; i < parts.length; i++) {
      var raw = parts[i].trim().replace(/\s+/g, ' ');
      if (!raw) continue;
      var neg = false;
      var t = raw;
      if (/^not /.test(t)) { neg = true; t = t.slice(4).trim(); }
      var m;
      // flows > 10 steps | flow steps > 10 | flows over 10 steps
      if ((m = /^flows? (?:steps )?(>=|<=|!=|>|<|=|over|under) ?(\d+(?:\.\d+)?)(?: steps?)?$/.exec(t)) ||
          (m = /^flows? (?:with )?(?:more than|over) (\d+) steps?$/.exec(t) && [null, '>', /\d+/.exec(t)[0]])) {
        terms.push({ kind: 'flowSteps', op: m[1] === 'over' ? '>' : m[1] === 'under' ? '<' : m[1], value: Number(m[2]), neg: neg, src: raw });
        continue;
      }
      if (FLAGS[t]) { terms.push({ kind: 'flag', flag: FLAGS[t], neg: neg, src: raw }); continue; }
      if ((m = /^([a-z]+) ?~ ?(.+)$/.exec(t)) && TEXT_FIELDS[m[1]]) {
        terms.push({ kind: 'text', field: m[1], value: m[2].trim(), neg: neg, src: raw });
        continue;
      }
      m = /^([a-z ]+?) ?(>=|<=|!=|>|<|=|over|under) ?(-?\d+(?:\.\d+)?)$/.exec(t);
      if (m) {
        var key = m[1].replace(/ /g, '');
        var field = FIELD_ALIASES[key];
        if (!field) { errors.push('unknown measure "' + m[1] + '"'); continue; }
        var op = m[2] === 'over' ? '>' : m[2] === 'under' ? '<' : m[2];
        terms.push({ kind: 'measure', field: field, op: op, value: Number(m[3]), neg: neg, src: raw });
        continue;
      }
      errors.push('cannot read "' + raw + '"');
    }
    return { terms: terms, errors: errors };
  }

  /**
   * ctx: { flowsByNode: { [nodeId]: [{ steps, long }] } }.
   * Node: a ChartNode (score, heavy, deadEnd, dialogs, m, route, label, title, section).
   */
  function matchTerm(term, node, ctx) {
    var r;
    if (term.kind === 'measure') {
      var v = term.field === 'score' ? node.score : node.m[term.field];
      r = v !== null && v !== undefined && cmp(v, term.op, term.value);
    } else if (term.kind === 'flag') {
      var flows = (ctx && ctx.flowsByNode && ctx.flowsByNode[node.id]) || [];
      if (term.flag === 'heavy') r = !!node.heavy;
      else if (term.flag === 'deadEnd') r = !!node.deadEnd;
      else if (term.flag === 'modal') r = node.dialogs.length > 0;
      else if (term.flag === 'blocked') r = (node.m.blocked || 0) > 0;
      else if (term.flag === 'longFlow') r = flows.some(function (f) { return f.long; });
      else if (term.flag === 'onFlow') r = flows.length > 0;
      else r = false;
    } else if (term.kind === 'flowSteps') {
      var fl = (ctx && ctx.flowsByNode && ctx.flowsByNode[node.id]) || [];
      r = fl.some(function (f) { return cmp(f.steps, term.op, term.value); });
    } else if (term.kind === 'text') {
      r = String(node[term.field] || '').toLowerCase().indexOf(term.value) >= 0;
    } else r = false;
    return term.neg ? !r : r;
  }

  function matchAll(terms, node, ctx) {
    for (var i = 0; i < terms.length; i++) if (!matchTerm(terms[i], node, ctx)) return false;
    return true;
  }

  /** { nodeId: [{ name, steps, long }] } over found flows. */
  function flowsByNode(flows) {
    var out = {};
    (flows || []).forEach(function (f) {
      if (!f.found) return;
      f.states.forEach(function (id) {
        (out[id] = out[id] || []).push({ name: f.name, steps: f.steps, long: f.long });
      });
    });
    return out;
  }

  /** Search by label, title, route or id prefix. Returns matching node ids, best first. */
  function search(nodes, q) {
    q = String(q || '').trim().toLowerCase();
    if (!q) return [];
    var scored = [];
    nodes.forEach(function (n) {
      var label = n.label.toLowerCase();
      var s = label === q ? 0 : label.indexOf(q) === 0 ? 1 : label.indexOf(q) >= 0 ? 2
        : String(n.title).toLowerCase().indexOf(q) >= 0 ? 3 : n.route.toLowerCase().indexOf(q) >= 0 ? 4
        : n.id.indexOf(q) === 0 ? 5 : -1;
      if (s >= 0) scored.push([s, n.id]);
    });
    scored.sort(function (a, b) { return a[0] - b[0]; });
    return scored.map(function (x) { return x[1]; });
  }


  // ---------- ELK layout (build time and browser) ----------

  /** Room under each node for its label. */
  var LABEL_BOX = { minWidth: 110, height: 22 };

  /**
   * ELK input for a snapshot: leaf nodes sized like the viewer draws them, grouped by section as
   * compound nodes. `only` (optional) is a { id: true } set limiting the nodes laid out.
   */
  function elkGraph(snap, cfg, only) {
    var nodes = only ? snap.nodes.filter(function (n) { return only[n.id]; }) : snap.nodes;
    var keep = {};
    var bySection = {};
    var order = [];
    nodes.forEach(function (n) {
      keep[n.id] = true;
      var d = nodeSize(n.m.controls || 0, cfg.nodeSize);
      if (!bySection[n.section]) { bySection[n.section] = []; order.push(n.section); }
      bySection[n.section].push({ id: n.id, width: Math.max(d, LABEL_BOX.minWidth), height: d + LABEL_BOX.height });
    });
    return {
      id: 'root',
      layoutOptions: cfg.elk,
      children: order.map(function (s) { return { id: 'section:' + s, children: bySection[s], layoutOptions: cfg.elk }; }),
      edges: snap.edges
        .filter(function (e) { return keep[e.from] && keep[e.to]; })
        .map(function (e) { return { id: e.id, sources: [e.from], targets: [e.to] }; }),
    };
  }

  /**
   * Reads ELK output back: { nodes: { id: {x, y} } (circle centres), sections: { id: {x, y, w, h} } }.
   * The circle sits at the top centre of its box; the label goes below it.
   */
  function readElk(out, snap, cfg) {
    var byId = {};
    snap.nodes.forEach(function (n) { byId[n.id] = n; });
    var res = { nodes: {}, sections: {} };
    (out.children || []).forEach(function (sec) {
      var sx = sec.x || 0, sy = sec.y || 0;
      res.sections[sec.id.slice('section:'.length)] = { x: sx, y: sy, w: sec.width || 0, h: sec.height || 0 };
      (sec.children || []).forEach(function (c) {
        var n = byId[c.id];
        if (!n) return;
        var d = nodeSize(n.m.controls || 0, cfg.nodeSize);
        res.nodes[c.id] = { x: Math.round(sx + (c.x || 0) + (c.width || 0) / 2), y: Math.round(sy + (c.y || 0) + d / 2) };
      });
    });
    return res;
  }

  // ---------- SVG export ----------

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function trunc(s, n) {
    s = String(s);
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  /**
   * A standalone SVG of the chart, for docs.
   * opts: { title, subtitle, theme, bins, binLabels?,
   *         nodes: [{ id, x, y, d, score, label, heavy, deadEnd, dim, highlight }],
   *         edges: [{ from, to, dim, highlight }],
   *         sections: [{ x, y, w, h, label }] }
   */
  function renderSvg(opts) {
    var P = PALETTE[opts.theme || 'light'];
    var colors = binColors(opts.bins, opts.theme);
    var labels = binLabels(opts.bins);
    var pos = {};
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    function grow(x0, y0, x1, y1) {
      if (x0 < minX) minX = x0; if (y0 < minY) minY = y0; if (x1 > maxX) maxX = x1; if (y1 > maxY) maxY = y1;
    }
    opts.nodes.forEach(function (n) { pos[n.id] = n; grow(n.x - 60, n.y - n.d / 2, n.x + 60, n.y + n.d / 2 + 18); });
    (opts.sections || []).forEach(function (s) { grow(s.x, s.y, s.x + s.w, s.y + s.h); });
    if (!opts.nodes.length) { minX = 0; minY = 0; maxX = 400; maxY = 100; }
    var pad = 20, headH = 64;
    // The legend row (drawn below) is wider since the score label is longer: the picture is at least as wide.
    var legendW = SCORE_LABEL.length * 5.5 + 10 + labels.reduce(function (a, l) { return a + 20 + l.length * 6; }, 0) + 52 + 66 + 15 * 5.5;
    var w = Math.max(480, Math.ceil(legendW + 2 * pad), Math.ceil(maxX - minX + 2 * pad));
    var h = Math.ceil(maxY - minY + 2 * pad + headH);
    var ox = pad - minX, oy = pad + headH - minY;
    var out = [];
    out.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h +
      '" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif" role="img" aria-label="' + esc(opts.title) + '">');
    out.push('<title>' + esc(opts.title) + '</title>');
    out.push('<defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">' +
      '<path d="M0,0 L10,5 L0,10 z" fill="' + P.edge + '"/></marker>' +
      '<marker id="arrh" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">' +
      '<path d="M0,0 L10,5 L0,10 z" fill="' + P.accent + '"/></marker></defs>');
    out.push('<rect width="100%" height="100%" fill="' + P.surface + '"/>');
    out.push('<text x="' + pad + '" y="26" font-size="16" font-weight="600" fill="' + P.text + '">' + esc(opts.title) + '</text>');
    if (opts.subtitle) out.push('<text x="' + pad + '" y="44" font-size="11" fill="' + P.muted + '">' + esc(opts.subtitle) + '</text>');
    // Legend: score bins, then heavy and dead end.
    var lx = pad, ly = 58;
    out.push('<text x="' + lx + '" y="' + ly + '" font-size="10" fill="' + P.muted + '">' + SCORE_LABEL + '</text>');
    lx += SCORE_LABEL.length * 5.5 + 10;
    colors.forEach(function (c, i) {
      out.push('<circle cx="' + (lx + 5) + '" cy="' + (ly - 3) + '" r="5" fill="' + c + '"/>');
      out.push('<text x="' + (lx + 13) + '" y="' + ly + '" font-size="10" fill="' + P.text + '">' + esc(labels[i]) + '</text>');
      lx += 20 + labels[i].length * 6;
    });
    out.push('<circle cx="' + (lx + 5) + '" cy="' + (ly - 3) + '" r="5" fill="none" stroke="' + P.text + '" stroke-width="2.5"/>');
    out.push('<text x="' + (lx + 13) + '" y="' + ly + '" font-size="10" fill="' + P.text + '">heavy</text>');
    lx += 52;
    out.push('<circle cx="' + (lx + 5) + '" cy="' + (ly - 3) + '" r="5" fill="none" stroke="' + P.muted + '" stroke-width="1.5" stroke-dasharray="2 2"/>');
    out.push('<text x="' + (lx + 13) + '" y="' + ly + '" font-size="10" fill="' + P.text + '">dead end</text>');
    lx += 66;
    out.push('<text x="' + lx + '" y="' + ly + '" font-size="10" fill="' + P.muted + '">size = controls</text>');

    (opts.sections || []).forEach(function (s) {
      out.push('<g><rect x="' + (s.x + ox) + '" y="' + (s.y + oy) + '" width="' + s.w + '" height="' + s.h +
        '" rx="6" fill="' + P.section + '" stroke="' + P.sectionStroke + '"/>' +
        '<text x="' + (s.x + ox + 8) + '" y="' + (s.y + oy + 16) + '" font-size="11" font-weight="600" fill="' + P.muted + '">' +
        esc(trunc(s.label, 40)) + '</text></g>');
    });
    opts.edges.forEach(function (e) {
      var a = pos[e.from], b = pos[e.to];
      if (!a || !b) return;
      var dx = b.x - a.x, dy = b.y - a.y, len = Math.sqrt(dx * dx + dy * dy) || 1;
      var x1 = a.x + (dx / len) * (a.d / 2), y1 = a.y + (dy / len) * (a.d / 2);
      var x2 = b.x - (dx / len) * (b.d / 2 + 2), y2 = b.y - (dy / len) * (b.d / 2 + 2);
      out.push('<line x1="' + (x1 + ox).toFixed(1) + '" y1="' + (y1 + oy).toFixed(1) + '" x2="' + (x2 + ox).toFixed(1) +
        '" y2="' + (y2 + oy).toFixed(1) + '" stroke="' + (e.highlight ? P.accent : P.edge) + '" stroke-width="' + (e.highlight ? 2.5 : 1) +
        '" marker-end="url(#' + (e.highlight ? 'arrh' : 'arr') + ')"' + (e.dim ? ' opacity="0.15"' : ' opacity="0.7"') + '/>');
    });
    opts.nodes.forEach(function (n) {
      var stroke = n.highlight ? P.accent : n.heavy ? P.text : n.deadEnd ? P.muted : P.surface;
      var sw = n.highlight || n.heavy ? 2.5 : n.deadEnd ? 1.5 : 2;
      out.push('<g' + (n.dim ? ' opacity="0.2"' : '') + '><title>' + esc(n.label + ' (score ' + n.score + ')') + '</title>' +
        '<circle cx="' + (n.x + ox) + '" cy="' + (n.y + oy) + '" r="' + n.d / 2 + '" fill="' + colorFor(n.score, opts.bins, opts.theme) +
        '" stroke="' + stroke + '" stroke-width="' + sw + '"' + (n.deadEnd && !n.heavy && !n.highlight ? ' stroke-dasharray="3 2"' : '') + '/>' +
        '<text x="' + (n.x + ox) + '" y="' + (n.y + oy + n.d / 2 + 12) + '" font-size="9" text-anchor="middle" fill="' + P.text + '">' +
        esc(trunc(n.label, 26)) + '</text></g>');
    });
    out.push('</svg>');
    return out.join('\n');
  }

  root.AriadneShared = {
    PALETTE: PALETTE, SCORE_LABEL: SCORE_LABEL, binIndex: binIndex, binColors: binColors, colorFor: colorFor, binLabels: binLabels,
    nodeSize: nodeSize, parseFilter: parseFilter, matchTerm: matchTerm, matchAll: matchAll,
    flowsByNode: flowsByNode, search: search, renderSvg: renderSvg, OPS: OPS,
    LABEL_BOX: LABEL_BOX, elkGraph: elkGraph, readElk: readElk,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
