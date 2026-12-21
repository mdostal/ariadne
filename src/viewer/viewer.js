// Ariadne chart viewer. Plain browser script: needs window.cytoscape, window.AriadneShared and
// window.ARIADNE_DATA (data.js). One graph model per snapshot; the Cytoscape view, the table and the
// SVG export are views over it. See docs/chart.md.
(function () {
  'use strict';
  var D = window.ARIADNE_DATA;
  var S = window.AriadneShared;
  var $ = function (id) { return document.getElementById(id); };
  var CFG = D.config;

  var st = {
    snap: null,          // current ChartSnapshot
    byId: {},            // node id -> ChartNode
    flowsBy: {},         // node id -> [{name, steps, long}]
    theme: (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light',
    match: null,         // null = no filter, else { id: true }
    selected: null,
    flow: null,          // name of the highlighted flow
    sort: { key: 'score', dir: -1 },
  };
  var cy = null;

  // ---------- helpers ----------

  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'on') Object.keys(attrs.on).forEach(function (ev) { e.addEventListener(ev, attrs.on[ev]); });
      else if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function fmt(v) { return v === null || v === undefined ? '–' : typeof v === 'number' ? (Math.round(v * 10) / 10).toLocaleString() : String(v); }
  function download(name, blob) {
    var a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function uniq(xs) { return xs.filter(function (x, i) { return xs.indexOf(x) === i; }); }
  function vpKey(s) { return s.viewport.name + ' ' + s.viewport.width + 'x' + s.viewport.height; }
  function pal() { return S.PALETTE[st.theme]; }

  /** An animation's duration: 0 when the person asks for reduced motion (read at each call). */
  function animMs(ms) {
    return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms;
  }

  // ---------- pickers: role -> viewport -> run ----------

  function fillSelect(sel, values, labels, keep) {
    sel.innerHTML = '';
    values.forEach(function (v, i) { sel.appendChild(el('option', { value: v, text: labels ? labels[i] : v })); });
    if (keep !== undefined && values.indexOf(keep) >= 0) sel.value = keep;
  }
  function refreshPickers(wantSnap) {
    var snaps = D.snapshots;
    var role = wantSnap ? wantSnap.role : $('role').value;
    fillSelect($('role'), uniq(snaps.map(function (s) { return s.role; })), null, role);
    var forRole = snaps.filter(function (s) { return s.role === $('role').value; });
    var vp = wantSnap ? vpKey(wantSnap) : $('viewport').value;
    fillSelect($('viewport'), uniq(forRole.map(vpKey)), null, vp);
    var runs = forRole.filter(function (s) { return vpKey(s) === $('viewport').value; })
      .sort(function (a, b) { return a.startedAt < b.startedAt ? 1 : -1; });
    fillSelect($('run'), runs.map(function (s) { return s.id; }), runs.map(function (s) { return s.startedAt.slice(0, 16).replace('T', ' ') + ' · ' + s.id; }),
      wantSnap ? wantSnap.id : $('run').value);
    $('run-wrap').hidden = runs.length < 2;
    return snaps.filter(function (s) { return s.id === $('run').value; })[0] || runs[0];
  }

  // ---------- graph ----------

  function nodeD(n) { return S.nodeSize(n.m.controls || 0, CFG.nodeSize); }

  function elements(snap) {
    var els = [];
    snap.sections.forEach(function (s) {
      els.push({ group: 'nodes', data: { id: 'section:' + s.id, label: s.label + ' (' + s.count + ')', kind: 'section' }, selectable: false });
    });
    snap.nodes.forEach(function (n) {
      var e = { group: 'nodes', data: { id: n.id, parent: 'section:' + n.section, label: n.label, d: nodeD(n), score: n.score, kind: 'screen' } };
      if (n.x !== undefined) e.position = { x: n.x, y: n.y };
      var cls = [];
      if (n.heavy) cls.push('heavy');
      if (n.deadEnd) cls.push('dead');
      e.classes = cls.join(' ');
      els.push(e);
    });
    snap.edges.forEach(function (e) {
      els.push({ group: 'edges', data: { id: e.id, source: e.from, target: e.to, label: e.labels.join(' · ') }, classes: e.activated ? '' : 'inferred' });
    });
    return els;
  }

  function style() {
    var P = pal();
    var colors = S.binColors(CFG.scoreBins, st.theme);
    return [
      { selector: 'node[kind="screen"]', style: {
        width: 'data(d)', height: 'data(d)', label: 'data(label)', 'font-size': 10, color: P.text,
        'text-valign': 'bottom', 'text-margin-y': 4, 'text-wrap': 'ellipsis', 'text-max-width': 110, 'min-zoomed-font-size': 7,
        'background-color': function (n) { return colors[S.binIndex(n.data('score'), CFG.scoreBins)]; },
        'border-width': 2, 'border-color': P.surface,
      } },
      { selector: 'node.heavy', style: { 'border-width': 3, 'border-color': P.text } },
      { selector: 'node.dead', style: { 'border-style': 'dashed', 'border-color': P.muted, 'border-width': 1.5 } },
      { selector: 'node.heavy.dead', style: { 'border-style': 'dashed', 'border-color': P.text, 'border-width': 3 } },
      { selector: 'node[kind="section"]', style: {
        shape: 'round-rectangle', 'background-color': P.section, 'border-color': P.sectionStroke, 'border-width': 1,
        label: 'data(label)', 'text-valign': 'top', 'text-halign': 'center', 'font-size': 12, 'font-weight': 600, color: P.muted,
        'text-margin-y': -4, padding: 14, 'min-zoomed-font-size': 6,
      } },
      { selector: 'node[kind="stub"]', style: {
        shape: 'diamond', width: 10, height: 10, 'background-color': P.muted, label: 'data(label)', 'font-size': 8, color: P.muted,
        'text-valign': 'bottom', 'text-margin-y': 2, 'text-wrap': 'ellipsis', 'text-max-width': 90, 'min-zoomed-font-size': 8,
      } },
      { selector: 'edge', style: {
        width: 1, 'line-color': P.edge, 'target-arrow-color': P.edge, 'target-arrow-shape': 'triangle', 'arrow-scale': 0.7,
        'curve-style': 'bezier', opacity: 0.7,
      } },
      { selector: 'edge.inferred', style: { 'line-style': 'dotted' } },
      { selector: 'edge.stub', style: { 'line-style': 'dashed', opacity: 0.5 } },
      { selector: '.dim', style: { opacity: 0.12 } },
      { selector: 'edge.dim', style: { opacity: 0.05 } },
      { selector: '.gone', style: { display: 'none' } },
      { selector: 'node.hl', style: { 'border-color': P.accent, 'border-width': 3.5, 'border-style': 'solid' } },
      { selector: 'edge.hl', style: { 'line-color': P.accent, 'target-arrow-color': P.accent, width: 2.5, opacity: 1, 'z-index': 10 } },
      { selector: 'node:selected', style: { 'overlay-color': P.accent, 'overlay-opacity': 0.2, 'overlay-padding': 6 } },
    ];
  }

  function mount(snap) {
    st.snap = snap;
    st.byId = {};
    snap.nodes.forEach(function (n) { st.byId[n.id] = n; });
    st.flowsBy = S.flowsByNode(snap.flows);
    st.selected = null;
    st.flow = null;
    if (cy) cy.destroy();
    cy = window.cytoscape({
      container: $('cy'), elements: elements(snap), style: style(),
      layout: { name: snap.laidOut ? 'preset' : 'grid', fit: true, padding: 24 },
      minZoom: 0.05, maxZoom: 4, boxSelectionEnabled: false,
    });
    cy.on('tap', 'node[kind="screen"]', function (ev) { select(ev.target.id(), false); });
    cy.on('tap', function (ev) { if (ev.target === cy) closePanel(); });
    window.ariadneViewer.cy = cy;
    if ($('show-blocked').checked) toggleStubs(true);
    applyFilter();
    renderLegend();
    $('meta').textContent = snap.target + ' · ' + snap.role + ' · ' + vpKey(snap) + ' · ' + snap.nodes.length + ' screens, ' +
      snap.edges.length + ' links · crawled ' + snap.startedAt.slice(0, 10) + ' (' + snap.status + ') · ';
    if (!snap.laidOut) relayout(false);
    if ($('table-btn').getAttribute('aria-pressed') === 'true') renderTable();
  }

  /** Blocked (mapped, never pressed) actions as small grey stubs off their screen. */
  function toggleStubs(on) {
    cy.remove('[kind="stub"]');
    if (!on) return;
    var add = [];
    st.snap.nodes.forEach(function (n) {
      var p = cy.getElementById(n.id).position();
      n.blocked.forEach(function (b, i) {
        var id = 'stub:' + n.id + ':' + i;
        var a = (i / Math.max(n.blocked.length, 1)) * Math.PI - Math.PI / 2;
        var r = nodeD(n) / 2 + 40;
        add.push({ group: 'nodes', data: { id: id, kind: 'stub', label: b.label + (b.risk ? ' (' + b.risk + ')' : '') }, position: { x: p.x + r * Math.cos(a), y: p.y + r * Math.sin(a) } });
        add.push({ group: 'edges', data: { id: id + '>', source: n.id, target: id }, classes: 'stub' });
      });
    });
    cy.add(add);
    applyFilter();
  }

  // ---------- filter ----------

  function filterSource() {
    var parts = [];
    document.querySelectorAll('[data-q]').forEach(function (c) {
      if (!c.checked) return;
      var q = c.getAttribute('data-q');
      if (q === 'controls') parts.push('controls > ' + (Number($('q-controls').value) || 0));
      else if (q === 'flows') parts.push('flows > ' + (Number($('q-flows').value) || 0) + ' steps');
      else if (q === 'heavy') parts.push('heavy');
      else if (q === 'deadend') parts.push('dead ends');
      else if (q === 'blocked') parts.push('blocked');
    });
    if ($('query').value.trim()) parts.push($('query').value.trim());
    return parts.join(' and ');
  }

  function applyFilter() {
    if (!cy) return;
    var parsed = S.parseFilter(filterSource());
    $('query-error').textContent = parsed.errors.join('; ');
    var hide = $('hide').checked;
    st.match = null;
    if (parsed.terms.length) {
      st.match = {};
      st.snap.nodes.forEach(function (n) { if (S.matchAll(parsed.terms, n, { flowsByNode: st.flowsBy })) st.match[n.id] = true; });
    }
    var flow = st.flow ? st.snap.flows.filter(function (f) { return f.name === st.flow; })[0] : null;
    var onFlow = {};
    var flowEdges = {};
    if (flow) {
      flow.states.forEach(function (id) { onFlow[id] = true; });
      flow.edges.forEach(function (id) { flowEdges[id] = true; });
    }
    cy.batch(function () {
      cy.elements().removeClass('dim gone hl');
      cy.nodes('[kind="screen"]').forEach(function (n) {
        var ok = !st.match || st.match[n.id()];
        if (!ok) n.addClass(hide ? 'gone' : 'dim');
        if (onFlow[n.id()]) n.addClass('hl');
      });
      cy.edges().forEach(function (e) {
        var s = e.source(), t = e.target();
        if (s.hasClass('gone') || t.hasClass('gone')) e.addClass('gone');
        else if (s.hasClass('dim') || t.hasClass('dim')) e.addClass('dim');
        if (flowEdges[e.id()]) e.addClass('hl');
      });
      cy.nodes('[kind="stub"]').forEach(function (n) {
        var owner = n.incomers('node')[0];
        if (owner && owner.hasClass('gone')) n.addClass('gone');
        else if (owner && owner.hasClass('dim')) n.addClass('dim');
      });
      cy.nodes('[kind="section"]').forEach(function (s) {
        var kids = s.children('[kind="screen"]');
        if (hide && kids.length && kids.filter('.gone').length === kids.length) s.addClass('gone');
      });
    });
    var total = st.snap.nodes.length;
    var n = st.match ? Object.keys(st.match).length : total;
    $('count').textContent = st.match ? n + ' of ' + total + ' screens match' : total + ' screens';
    writeHash();
    if ($('table-btn').getAttribute('aria-pressed') === 'true') renderTable();
  }

  // ---------- layout ----------

  var elkPromise = null;
  function elk() {
    if (elkPromise) return elkPromise;
    // A real Web Worker on http(s). Browsers refuse workers from file://, so there the bundled
    // build runs on the main thread instead (same results, just blocks while it computes).
    var viaWorker = location.protocol === 'http:' || location.protocol === 'https:';
    elkPromise = new Promise(function (resolve, reject) {
      if (window.ELK) return resolve(window.ELK);
      var s = el('script', { src: viaWorker ? 'vendor/elk-api.js' : 'vendor/elk.bundled.js' });
      s.onload = function () { resolve(window.ELK); };
      s.onerror = function () { reject(new Error('could not load ELK')); };
      document.head.appendChild(s);
    }).then(function (ELK) { return viaWorker ? new ELK({ workerUrl: 'vendor/elk-worker.min.js' }) : new ELK(); });
    return elkPromise;
  }

  /** ELK over the visible screens: all of them, or only the matches when "hide others" is on. */
  function relayout(onlyVisible) {
    var only = null;
    if (onlyVisible && st.match && $('hide').checked) only = st.match;
    var snap = st.snap;
    $('relayout').disabled = true;
    $('relayout').textContent = 'Laying out…';
    return elk().then(function (e) {
      return e.layout(S.elkGraph(snap, CFG, only));
    }).then(function (out) {
      if (snap !== st.snap) return;
      var res = S.readElk(out, snap, CFG);
      cy.batch(function () {
        Object.keys(res.nodes).forEach(function (id) { cy.getElementById(id).position(res.nodes[id]); });
      });
      if ($('show-blocked').checked) toggleStubs(true);
      cy.fit(cy.elements(':visible'), 24);
    }).catch(function (err) {
      $('query-error').textContent = 'Layout failed: ' + err.message;
    }).then(function () {
      $('relayout').disabled = false;
      $('relayout').textContent = 'Re-layout';
    });
  }

  // ---------- search ----------

  var hits = [];
  var hitIdx = 0;
  function renderSearch() {
    var q = $('search').value;
    hits = S.search(st.snap.nodes, q).slice(0, 12);
    hitIdx = 0;
    var ul = $('search-results');
    ul.innerHTML = '';
    hits.forEach(function (id, i) {
      var n = st.byId[id];
      ul.appendChild(el('li', { role: 'option', 'aria-selected': i === hitIdx ? 'true' : 'false', 'data-id': id,
        on: { mousedown: function (ev) { ev.preventDefault(); pick(id); } } }, [n.label, el('small', { text: n.route + ' · score ' + n.score })]));
    });
    if (q.trim() && !hits.length) ul.appendChild(el('li', { text: 'No screen matches' }));
    ul.hidden = !q.trim();
  }
  function pick(id) {
    $('search-results').hidden = true;
    select(id, true);
  }

  // ---------- details panel ----------

  function select(id, zoom) {
    var n = st.byId[id];
    if (!n) return;
    st.selected = id;
    if (cy) {
      cy.$(':selected').unselect();
      var c = cy.getElementById(id);
      c.select();
      if (zoom) cy.animate({ center: { eles: c }, zoom: Math.max(cy.zoom(), 1.1) }, { duration: animMs(250) });
    }
    showPanel(nodePanel(n));
    writeHash();
  }

  function closePanel() {
    $('panel').hidden = true;
    st.selected = null;
    if (cy) cy.$(':selected').unselect();
    writeHash();
  }

  function showPanel(body) {
    var b = $('panel-body');
    b.innerHTML = '';
    b.appendChild(body);
    $('panel').hidden = false;
    $('panel').scrollTop = 0;
  }

  function jump(id, text) {
    return el('button', { class: 'link', text: text, on: { click: function () { select(id, true); } } });
  }

  var MEASURES = [
    ['controls', 'Controls'], ['aboveFold', 'Above the fold'], ['hidden', 'Hidden / folded'], ['words', 'Words'],
    ['sections', 'Sections'], ['fields', 'Form fields'], ['required', 'Required fields'], ['depth', 'Clicks from start'],
    ['modals', 'Open dialogs'], ['linksOut', 'Links out'], ['contrast', 'Contrast failures'], ['blocked', 'Not pressed'],
    ['out', 'Leads to (screens)'], ['in', 'Reached from (screens)'],
  ];

  function nodePanel(n) {
    var f = document.createDocumentFragment();
    f.appendChild(el('h2', { text: n.label }));
    f.appendChild(el('div', { class: 'route' }, [el('a', { href: n.url, target: '_blank', rel: 'noopener noreferrer', text: n.route })]));
    var tags = el('div');
    tags.appendChild(el('span', { class: 'tag', text: 'score ' + n.score + ' (' + st.snap.scoreSource + ')' }));
    tags.appendChild(el('span', { class: 'tag', text: n.section }));
    if (n.heavy) tags.appendChild(el('span', { class: 'tag heavy', text: 'heavy: ' + (n.heavyReasons.join(', ') || 'score') }));
    if (n.deadEnd) tags.appendChild(el('span', { class: 'tag', text: 'dead end' }));
    n.dialogs.forEach(function (d) { tags.appendChild(el('span', { class: 'tag', text: 'dialog: ' + d })); });
    n.tabs.forEach(function (t) { tags.appendChild(el('span', { class: 'tag', text: 'tab: ' + t })); });
    f.appendChild(tags);
    if (n.screenshot) f.appendChild(el('img', { class: 'shot', src: n.screenshot, alt: 'Screenshot of ' + n.label, loading: 'lazy' }));
    else f.appendChild(el('div', { class: 'noshot', text: 'No screenshot (the crawl stored none for this screen).' }));

    f.appendChild(el('h3', { text: 'Measures' }));
    var dl = el('dl');
    MEASURES.forEach(function (m) {
      if (!(m[0] in n.m)) return;
      dl.appendChild(el('dt', { text: m[1] }));
      dl.appendChild(el('dd', { text: fmt(n.m[m[0]]) }));
    });
    f.appendChild(dl);
    if (n.terms.length) {
      f.appendChild(el('h3', { text: 'Score, by measure' }));
      var tdl = el('dl');
      n.terms.slice().sort(function (a, b) { return b.points - a.points; }).forEach(function (t) {
        tdl.appendChild(el('dt', { text: t.measure + ' (' + fmt(t.value) + ')' }));
        tdl.appendChild(el('dd', { text: fmt(t.points) }));
      });
      f.appendChild(tdl);
    }
    var flows = st.flowsBy[n.id] || [];
    if (flows.length) {
      f.appendChild(el('h3', { text: 'On flows' }));
      f.appendChild(el('ul', null, flows.map(function (fl) {
        return el('li', null, [el('button', { class: 'link', text: fl.name, on: { click: function () { showFlow(fl.name); } } }), ' · ' + plural(fl.steps, 'step') + (fl.long ? ' (long)' : '')]);
      })));
    }
    var outs = st.snap.edges.filter(function (e) { return e.from === n.id; });
    if (outs.length) {
      f.appendChild(el('h3', { text: 'Actions (' + outs.length + ' screens)' }));
      f.appendChild(el('ul', null, outs.map(function (e) {
        return el('li', null, [e.labels.join(' / ') + ' → ', jump(e.to, st.byId[e.to] ? st.byId[e.to].label : e.to)]);
      })));
    }
    var ins = st.snap.edges.filter(function (e) { return e.to === n.id; });
    if (ins.length) {
      f.appendChild(el('h3', { text: 'Reached from' }));
      f.appendChild(el('ul', null, ins.map(function (e) {
        return el('li', null, [jump(e.from, st.byId[e.from] ? st.byId[e.from].label : e.from), ' via ' + e.labels.join(' / ')]);
      })));
    }
    if (n.blocked.length) {
      f.appendChild(el('h3', { text: 'Mapped, never pressed (' + n.blocked.length + ')' }));
      f.appendChild(el('ul', null, n.blocked.map(function (b) {
        return el('li', { text: b.label + (b.risk ? ' · ' + b.risk : '') + (b.note ? ' · ' + b.note : '') + (b.targetUrl ? ' → ' + b.targetUrl : '') });
      })));
    }
    if (n.controls.length) {
      f.appendChild(el('h3', { text: 'Controls (' + fmt(n.m.controls) + (n.controls.length < (n.m.controls || 0) ? ', first ' + n.controls.length : '') + ')' }));
      var tb = el('table');
      n.controls.forEach(function (c) {
        tb.appendChild(el('tr', null, [el('td', { text: c[0] }), el('td', { text: c[1] + (c[2] !== 'visible' ? ' (' + c[2] + ')' : '') + (c[3] ? ' · ' + c[3] : '') })]));
      });
      // It scrolls on its own, so it takes keyboard focus (and a name) to be scrollable without a mouse.
      f.appendChild(el('div', { class: 'ctl', tabindex: '0', role: 'region', 'aria-label': 'Controls on this screen' }, [tb]));
    }
    return f;
  }

  // ---------- flows ----------

  function flowsPanel() {
    var f = document.createDocumentFragment();
    f.appendChild(el('h2', { text: 'Flows (' + st.snap.flows.length + ')' }));
    if (!st.snap.flows.length) {
      f.appendChild(el('p', { class: 'noshot', text: 'No flows in this run. Flows come from measures.json (ariadne digest).' }));
      return f;
    }
    if (st.flow) f.appendChild(el('button', { text: 'Clear highlight', on: { click: function () { showFlow(null); } } }));
    f.appendChild(el('ul', null, st.snap.flows.map(function (fl) {
      var res = fl.resultStatus && fl.resultStatus !== 'route-only'
        ? (fl.resultStatus === 'reached' ? ' · result in ' + fl.resultMs + ' ms (' + fl.timeToResultMs + ' ms from the start; ' + fl.resultSignal + ')' : '')
        : '';
      var txt = fl.found ? ' · ' + plural(fl.steps, 'step') + res + (fl.long ? ' · long: ' + fl.longReasons.join(', ') : '') + (fl.endsOnBlocked ? ' · ends at "' + fl.endsOnBlocked + '" (not pressed)' : '')
        : (fl.resultStatus && fl.resultStatus !== 'route-only' ? ' · not measurable (' + fl.resultStatus + ')' : ' · not found') + (fl.reason ? ': ' + fl.reason : '');
      return el('li', null, [fl.found ? el('button', { class: 'link', text: fl.name, on: { click: function () { showFlow(fl.name); } } }) : el('span', { text: fl.name }), txt]);
    })));
    var cur = st.flow && st.snap.flows.filter(function (x) { return x.name === st.flow; })[0];
    if (cur) {
      f.appendChild(el('h3', { text: cur.name + (cur.description ? ': ' + cur.description : '') }));
      f.appendChild(el('ol', null, cur.states.map(function (id) { return el('li', null, [jump(id, st.byId[id] ? st.byId[id].label : id)]); })));
    }
    return f;
  }

  function showFlow(name) {
    st.flow = name;
    applyFilter();
    if (name) {
      var fl = st.snap.flows.filter(function (x) { return x.name === name; })[0];
      if (fl && cy) cy.animate({ fit: { eles: cy.collection(fl.states.map(function (id) { return cy.getElementById(id); })), padding: 60 } }, { duration: animMs(250) });
    }
    showPanel(flowsPanel());
  }

  // ---------- table view ----------

  var COLS = [
    ['label', 'Screen'], ['section', 'Section'], ['score', 'Score', 1], ['controls', 'Controls', 1], ['aboveFold', 'Above fold', 1],
    ['words', 'Words', 1], ['fields', 'Fields', 1], ['depth', 'Depth', 1], ['modals', 'Dialogs', 1], ['out', 'Out', 1], ['in', 'In', 1],
    ['blocked', 'Not pressed', 1], ['heavy', 'Heavy'], ['deadEnd', 'Dead end'],
  ];
  function cell(n, k) {
    if (k === 'label' || k === 'section' || k === 'score') return n[k];
    if (k === 'heavy' || k === 'deadEnd') return n[k] ? 'yes' : '';
    return n.m[k];
  }
  function renderTable() {
    var box = $('table-view');
    var rows = st.snap.nodes.filter(function (n) { return !st.match || st.match[n.id]; });
    var k = st.sort.key, dir = st.sort.dir;
    rows.sort(function (a, b) {
      var x = cell(a, k), y = cell(b, k);
      if (x === y) return 0;
      if (x === null || x === undefined || x === '') return 1;
      if (y === null || y === undefined || y === '') return -1;
      return (x < y ? -1 : 1) * dir;
    });
    var head = el('tr', null, COLS.map(function (c) {
      var th = el('th', { class: c[2] ? 'num' : null, scope: 'col', tabindex: '0', 'aria-sort': c[0] === k ? (dir > 0 ? 'ascending' : 'descending') : 'none',
        text: c[1] + (c[0] === k ? (dir > 0 ? ' ▲' : ' ▼') : '') });
      var go = function () { st.sort = { key: c[0], dir: c[0] === k ? -dir : (c[2] ? -1 : 1) }; renderTable(); };
      th.addEventListener('click', go);
      th.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
      return th;
    }));
    var body = rows.map(function (n) {
      return el('tr', { on: { click: function () { setTable(false); select(n.id, true); } } }, COLS.map(function (c) {
        return el('td', { class: c[2] ? 'num' : null, text: c[2] ? fmt(cell(n, c[0])) : String(cell(n, c[0]) || '') });
      }));
    });
    box.innerHTML = '';
    box.appendChild(el('table', null, [el('caption', { class: 'noshot', text: rows.length + ' screens · click a column to sort, a row to open it' }), el('thead', null, [head]), el('tbody', null, body)]));
  }
  function setTable(on) {
    $('table-btn').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('table-view').hidden = !on;
    if (on) renderTable();
  }

  // ---------- legend ----------

  function renderLegend() {
    var lg = $('legend');
    lg.innerHTML = '';
    var colors = S.binColors(CFG.scoreBins, st.theme);
    var labels = S.binLabels(CFG.scoreBins);
    lg.appendChild(el('span', { class: 'muted', text: S.SCORE_LABEL + (st.snap.scoreSource === 'computed' ? ' (computed at build, no contrast audit)' : '') }));
    colors.forEach(function (c, i) {
      var sw = el('span', { class: 'sw' });
      sw.style.background = c;
      lg.appendChild(el('span', null, [sw, labels[i]]));
    });
    lg.appendChild(el('span', null, [el('span', { class: 'sw ring' }), 'heavy']));
    lg.appendChild(el('span', null, [el('span', { class: 'sw dash' }), 'dead end']));
    lg.appendChild(el('span', null, [el('span', { class: 'sw acc' }), 'flow']));
    lg.appendChild(el('span', { class: 'muted', text: 'size = controls · dotted = link not clicked' }));
  }

  // ---------- export ----------

  function fileBase() { return 'ariadne-' + st.snap.id; }

  function exportPng() {
    var blob = cy.png({ output: 'blob', full: true, scale: 2, bg: pal().surface, maxWidth: 8000, maxHeight: 8000 });
    download(fileBase() + '.png', blob);
  }

  /** SVG of what is on screen now: current positions, filter dimming and flow highlight. */
  function currentSvg() {
    var nodes = [];
    cy.nodes('[kind="screen"]').forEach(function (c) {
      if (c.hasClass('gone')) return;
      var n = st.byId[c.id()];
      var p = c.position();
      nodes.push({ id: n.id, x: p.x, y: p.y, d: nodeD(n), score: n.score, label: n.label, heavy: n.heavy, deadEnd: n.deadEnd, dim: c.hasClass('dim'), highlight: c.hasClass('hl') });
    });
    var edges = [];
    cy.edges().forEach(function (e) {
      if (e.hasClass('gone') || e.hasClass('stub')) return;
      edges.push({ from: e.source().id(), to: e.target().id(), dim: e.hasClass('dim'), highlight: e.hasClass('hl') });
    });
    var sections = [];
    cy.nodes('[kind="section"]').forEach(function (s) {
      if (s.hasClass('gone') || !s.children(':visible').length) return;
      var b = s.boundingBox({ includeLabels: false });
      sections.push({ x: b.x1, y: b.y1, w: b.w, h: b.h, label: s.data('label') });
    });
    var snap = st.snap;
    var fsrc = filterSource();
    return S.renderSvg({
      title: D.title,
      subtitle: snap.role + ' · ' + vpKey(snap) + ' · ' + snap.nodes.length + ' screens · score: ' + snap.scoreSource + ' · ' + snap.startedAt.slice(0, 10) +
        (fsrc ? ' · filter: ' + fsrc : '') + (st.flow ? ' · flow: ' + st.flow : ''),
      theme: st.theme, bins: CFG.scoreBins, nodes: nodes, edges: edges, sections: sections,
    });
  }
  function exportSvg() {
    download(fileBase() + '.svg', new Blob([currentSvg()], { type: 'image/svg+xml' }));
  }

  // ---------- theme ----------

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', st.theme);
    $('theme').textContent = st.theme === 'dark' ? 'Light' : 'Dark';
    if (cy) { cy.style(style()); renderLegend(); }
  }

  // ---------- URL hash: #run=<id>&q=<filter>&n=<node>&flow=<name> ----------

  var hashLock = false;
  function writeHash() {
    if (hashLock || !st.snap) return;
    var p = new URLSearchParams();
    p.set('run', st.snap.id);
    if ($('query').value.trim()) p.set('q', $('query').value.trim());
    if (st.selected) p.set('n', st.selected);
    if (st.flow) p.set('flow', st.flow);
    history.replaceState(null, '', '#' + p.toString());
  }
  function readHash() {
    var p = new URLSearchParams(location.hash.slice(1));
    return { run: p.get('run'), q: p.get('q'), n: p.get('n'), flow: p.get('flow') };
  }

  // ---------- wiring ----------

  function onPicker() { mount(refreshPickers()); }

  function init() {
    window.ariadneViewer = { state: st, cy: null, currentSvg: function () { return currentSvg(); }, select: select, showFlow: showFlow, relayout: relayout };
    if (!D || !D.snapshots || !D.snapshots.length) {
      $('cy').textContent = 'No data: build the site with "ariadne chart <run dir>".';
      return;
    }
    $('q-controls').value = CFG.filters.controlsOver;
    $('q-flows').value = CFG.filters.flowStepsOver;
    applyTheme();
    var h = readHash();
    if (h.q) $('query').value = h.q;
    var want = D.snapshots.filter(function (s) { return s.id === h.run; })[0] ||
      D.snapshots.slice().sort(function (a, b) { return a.startedAt < b.startedAt ? 1 : -1; })[0];
    hashLock = true;
    mount(refreshPickers(want));
    if (h.flow) showFlow(h.flow);
    if (h.n) select(h.n, true);
    hashLock = false;
    writeHash();

    $('role').addEventListener('change', onPicker);
    $('viewport').addEventListener('change', onPicker);
    $('run').addEventListener('change', onPicker);
    document.querySelectorAll('[data-q]').forEach(function (c) { c.addEventListener('change', applyFilter); });
    $('q-controls').addEventListener('input', applyFilter);
    $('q-flows').addEventListener('input', applyFilter);
    $('hide').addEventListener('change', applyFilter);
    var qt = null;
    $('query').addEventListener('input', function () { clearTimeout(qt); qt = setTimeout(applyFilter, 150); });
    $('search').addEventListener('input', renderSearch);
    $('search').addEventListener('blur', function () { setTimeout(function () { $('search-results').hidden = true; }, 150); });
    $('search').addEventListener('keydown', function (ev) {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (!hits.length) return;
        hitIdx = (hitIdx + (ev.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length;
        $('search-results').querySelectorAll('li').forEach(function (li, i) { li.setAttribute('aria-selected', i === hitIdx ? 'true' : 'false'); });
      } else if (ev.key === 'Enter') {
        ev.preventDefault();
        if (hits.length) pick(hits[hitIdx]);
      } else if (ev.key === 'Escape') {
        $('search-results').hidden = true;
      }
    });
    $('fit').addEventListener('click', function () { cy.fit(cy.elements(':visible'), 24); });
    $('relayout').addEventListener('click', function () { relayout(true); });
    $('show-blocked').addEventListener('change', function () { toggleStubs($('show-blocked').checked); });
    $('flows-btn').addEventListener('click', function () { showPanel(flowsPanel()); });
    $('table-btn').addEventListener('click', function () { setTable($('table-btn').getAttribute('aria-pressed') !== 'true'); });
    $('png').addEventListener('click', exportPng);
    $('svg').addEventListener('click', exportSvg);
    $('theme').addEventListener('click', function () { st.theme = st.theme === 'dark' ? 'light' : 'dark'; applyTheme(); });
    $('close-panel').addEventListener('click', closePanel);
    $('toggle-filters').addEventListener('click', function () {
      var open = !$('filters').classList.contains('open');
      $('filters').classList.toggle('open', open);
      $('toggle-filters').setAttribute('aria-expanded', open ? 'true' : 'false');
      setTimeout(function () { cy.resize(); }, 0);
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !$('panel').hidden) closePanel();
      if (ev.key === '/' && document.activeElement.tagName !== 'INPUT') { ev.preventDefault(); $('search').focus(); }
    });
    window.addEventListener('resize', function () { if (cy) cy.resize(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
