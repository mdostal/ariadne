// In-page collector. Plain JavaScript on purpose: it is injected into the page as a
// string, so it must not depend on any transpiler helpers.
//
// Called as `(collect)(opts, quality)`. Returns a page snapshot:
//   { url, title, headings[], dialogs[], selectedTabs[], textLength, wordCount, sectionCount,
//     pageHeight, controls[], landmarks[], stepMarkers }
// or, when opts.findKey is set, { el, control, how }: the DOM element whose control key matches (for
// clicking), its control record as a snapshot would report it (the structure facts left null), and
// how it was matched ('key', or a fallback: 'css', 'base', 'href'); null when nothing matches. The
// record describes the element as it is now, so the caller can judge it before pressing it.
// or, when opts.resolve is set, { element, via } for the guide client (src/guide-client/guide.js):
// the live control for a recorded step, and which rung of the fallback ladder found it.
// or, when opts.controlMap is set, a Map from control element to control key (the in-page axe runner).
// or, when opts.quality is set and `quality` is src/browser/quality.js's module, { page, facts,
// qualityMs, qualityError }: the snapshot (with page.styles) and the per-state quality facts of the
// same pass, so their control keys are those of page.controls.
//
// Read-only: it never clicks, focuses, scrolls or changes the DOM. The structure facts (landmarks,
// step markers, and per control required / groupId / landmark / navLandmark) are raw facts; every
// count or grouping built on them is derived later, in src/measure. docs/graph-schema.md has the
// detection rules.
(function collect(opts, quality) {
  opts = opts || {};
  var INTERACTIVE = [
    'a[href]', 'button', 'input:not([type="hidden"])', 'select', 'textarea', 'summary',
    '[contenteditable=""]', '[contenteditable="true"]', '[tabindex]:not([tabindex="-1"])',
    '[role="button"]', '[role="link"]', '[role="tab"]', '[role="menuitem"]',
    '[role="menuitemcheckbox"]', '[role="menuitemradio"]', '[role="checkbox"]', '[role="radio"]',
    '[role="switch"]', '[role="combobox"]', '[role="option"]', '[role="textbox"]',
    '[role="searchbox"]', '[role="slider"]', '[role="treeitem"]'
  ].join(',');

  function implicitRole(el) {
    var tag = el.tagName.toLowerCase();
    var type = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'select') return el.multiple || el.size > 1 ? 'listbox' : 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      if (['button', 'submit', 'reset', 'image'].indexOf(type) >= 0) return 'button';
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'range') return 'slider';
      if (type === 'search') return 'searchbox';
      if (type === 'number') return 'spinbutton';
      return 'textbox';
    }
    if (el.isContentEditable) return 'textbox';
    return 'generic';
  }

  function role(el) {
    var r = (el.getAttribute('role') || '').trim().split(/\s+/)[0];
    return r || implicitRole(el);
  }

  function clean(s) {
    return (s || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  }

  function textOf(el) {
    // Text content, but include alt text of images and skip hidden descendants.
    var out = '';
    el.childNodes.forEach(function (n) {
      if (n.nodeType === 3) out += n.textContent;
      else if (n.nodeType === 1) {
        var c = n;
        var cs = getComputedStyle(c);
        if (cs.display === 'none' || cs.visibility === 'hidden' || c.getAttribute('aria-hidden') === 'true') return;
        if (c.tagName === 'IMG') out += ' ' + (c.getAttribute('alt') || '') + ' ';
        else if (c.tagName === 'svg' || c.tagName === 'SVG') {
          var t = c.querySelector('title');
          out += ' ' + (c.getAttribute('aria-label') || (t && t.textContent) || '') + ' ';
        } else out += ' ' + textOf(c) + ' ';
      }
    });
    return out;
  }

  function accessibleName(el) {
    var lb = el.getAttribute('aria-labelledby');
    if (lb) {
      var parts = lb.split(/\s+/).map(function (id) {
        var t = document.getElementById(id);
        return t ? textOf(t) : '';
      });
      var joined = clean(parts.join(' '));
      if (joined) return joined;
    }
    var al = clean(el.getAttribute('aria-label'));
    if (al) return al;
    var tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') {
      if (el.id) {
        var lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lab) { var lt = clean(textOf(lab)); if (lt) return lt; }
      }
      var wrap = el.closest('label');
      if (wrap) { var wt = clean(textOf(wrap)); if (wt) return wt; }
      var type = (el.getAttribute('type') || '').toLowerCase();
      if (['button', 'submit', 'reset'].indexOf(type) >= 0) {
        return clean(el.value) || (type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : '');
      }
      if (type === 'image') return clean(el.getAttribute('alt'));
      var ph = clean(el.getAttribute('placeholder'));
      if (ph) return ph;
    }
    var tx = clean(textOf(el));
    if (tx) return tx;
    return clean(el.getAttribute('title')) || clean(el.getAttribute('name')) || '';
  }

  function isHidden(el) {
    if (!el.isConnected) return true;
    if (el.closest('[aria-hidden="true"],[inert]')) return true;
    var cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return true;
    if (parseFloat(cs.opacity) === 0) return true;
    var r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return true;
    // A closed <details> hides everything but its summary.
    var d = el.parentElement && el.parentElement.closest('details:not([open])');
    if (d && el.tagName !== 'SUMMARY' && !(el.closest('summary') && el.closest('summary').parentElement === d)) return true;
    return false;
  }

  // PANT-3228: does a button or link look like the screen's main action? Either its class or
  // data-variant names it (primary, cta), or it is a filled button: an opaque background (or a
  // gradient) that stands out from the background behind it. Computed only for visible buttons and
  // links; docs/graph-schema.md ("primary") has the rule.
  // A class token such as primary, btn-primary, button--primary, bg-primary or cta; not text-primary
  // or border-primary, which colour a plain link.
  var PRIMARY_TOKEN = /^(?:(?:btn|button|bg|is|variant)[-_]+)?(?:primary|cta)(?:[-_]+(?:btn|button))?$/;
  function rgbaOf(v) {
    var m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v || '');
    if (!m) return null;
    var a = m[4] === undefined ? 1 : m[4].slice(-1) === '%' ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]), a];
  }
  function looksPrimary(el) {
    var hint = (typeof el.className === 'string' ? el.className : (el.getAttribute('class') || '')) + ' ' +
      (el.getAttribute('data-variant') || '') + ' ' + (el.getAttribute('data-type') || '');
    if (hint.toLowerCase().split(/\s+/).some(function (t) { return PRIMARY_TOKEN.test(t); })) return true;
    var cs = getComputedStyle(el);
    var fill = rgbaOf(cs.backgroundColor);
    var gradient = /gradient\(/.test(cs.backgroundImage || '');
    if (gradient) return true;
    if (!fill || fill[3] < 0.5) return false;
    var behind = [255, 255, 255];
    for (var p = el.parentElement; p; p = p.parentElement) {
      var b = rgbaOf(getComputedStyle(p).backgroundColor);
      if (b && b[3] >= 0.5) { behind = b; break; }
    }
    return Math.abs(fill[0] - behind[0]) + Math.abs(fill[1] - behind[1]) + Math.abs(fill[2] - behind[2]) >= 60;
  }

  function cssPath(el) {
    var parts = [];
    var cur = el;
    while (cur && cur.nodeType === 1 && parts.length < 8) {
      if (cur.id && /^[A-Za-z][\w-]*$/.test(cur.id) && !/\d{3,}/.test(cur.id)) {
        parts.unshift('#' + cur.id);
        break;
      }
      var tag = cur.tagName.toLowerCase();
      var parent = cur.parentElement;
      if (!parent) { parts.unshift(tag); break; }
      var same = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === cur.tagName; });
      parts.unshift(same.length > 1 ? tag + ':nth-of-type(' + (same.indexOf(cur) + 1) + ')' : tag);
      cur = parent;
    }
    return parts.join(' > ');
  }

  /** Page-coordinate box (CSS px, scroll-independent) of a client rect. */
  function pageBox(rect) {
    return {
      x: Math.round(rect.left + window.scrollX),
      y: Math.round(rect.top + window.scrollY),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    };
  }

  /** First token of the explicit role attribute, lower-cased, or ''. */
  function explicitRole(el) {
    return (el.getAttribute('role') || '').trim().split(/\s+/)[0].toLowerCase();
  }

  // ---------- Landmarks ----------
  // HTML-AAM mapping. An explicit role decides: a landmark role makes the element that landmark,
  // any other role makes it none. Without a role: header / footer are banner / contentinfo unless
  // inside article, aside, main, nav or section; nav, main, aside and search map directly; form and
  // section count only with an accessible name (form, region). Hidden landmarks are skipped.
  var LANDMARK_ROLES = ['banner', 'navigation', 'main', 'complementary', 'contentinfo', 'search', 'form', 'region'];
  var LANDMARK_TAGS = { nav: 'navigation', main: 'main', aside: 'complementary', search: 'search', form: 'form', section: 'region' };
  var SCOPING = 'article,aside,main,nav,section';

  /** aria-labelledby text, else aria-label, else null. */
  function landmarkName(el) {
    var lb = el.getAttribute('aria-labelledby');
    if (lb) {
      var joined = clean(lb.split(/\s+/).map(function (id) {
        var t = document.getElementById(id);
        return t ? textOf(t) : '';
      }).join(' '));
      if (joined) return joined;
    }
    return clean(el.getAttribute('aria-label')) || null;
  }

  function landmarkRole(el) {
    var explicit = explicitRole(el);
    var tag = el.tagName.toLowerCase();
    var r = null;
    if (explicit) r = LANDMARK_ROLES.indexOf(explicit) >= 0 ? explicit : null;
    else if (tag === 'header' || tag === 'footer') {
      var scoped = el.parentElement && el.parentElement.closest(SCOPING);
      r = scoped ? null : tag === 'header' ? 'banner' : 'contentinfo';
    } else r = LANDMARK_TAGS[tag] || null;
    if ((r === 'form' || r === 'region') && !landmarkName(el)) return null;
    return r;
  }

  // ---------- Repeating groups ----------
  // ul / ol / role=list -> 'list:n', table / role=table -> 'table:n', role=grid -> 'grid:n'. An
  // explicit role decides (a table with role="grid" is a grid; a ul with role="tablist" or a table
  // with role="presentation" is no group). n counts every container of that kind in document order,
  // hidden ones included, so an index does not shift when something is shown or hidden.
  function groupKind(el) {
    var explicit = explicitRole(el);
    if (explicit) return explicit === 'list' || explicit === 'table' || explicit === 'grid' ? explicit : null;
    var tag = el.tagName.toLowerCase();
    if (tag === 'ul' || tag === 'ol') return 'list';
    if (tag === 'table') return 'table';
    return null;
  }

  // Form fields get a boolean `required`; everything else (buttons, links, ...) gets null.
  var FIELD_ROLES = ['textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'spinbutton', 'slider', 'switch'];

  function requiredOf(el, r, tag) {
    if (r === 'button') return null;
    var field = tag === 'input' || tag === 'select' || tag === 'textarea' || FIELD_ROLES.indexOf(r) >= 0;
    if (!field) return null;
    return el.required === true || el.getAttribute('aria-required') === 'true';
  }

  // Nested interactive elements (e.g. a <button> inside an <a>) count once: keep the outermost.
  var all = Array.prototype.slice.call(document.querySelectorAll(INTERACTIVE));
  var set = new Set(all);
  var elems = all.filter(function (el) {
    var p = el.parentElement;
    while (p) { if (set.has(p)) return false; p = p.parentElement; }
    return true;
  });

  var ignoreSel = (opts.ignoreSelectors || []).join(',');
  var vw = window.innerWidth, vh = window.innerHeight;
  var counts = {};
  var controls = [];
  var controlEntries = opts.quality ? [] : null;
  var controlMap = opts.controlMap ? new Map() : null;
  var found = null, byBase = null, byCss = null, byHref = null;
  var rv = opts.resolve || null;
  var hits = rv ? {} : null;
  function looseName(s) { return clean(s).toLowerCase().replace(/\d+/g, '#'); }
  var rvLoose = rv ? looseName(rv.name) : '';

  // Structure facts are only needed for a snapshot, not for finding a control (to click, or for the guide).
  var landmarks = [];
  var landmarkIndex = new Map();
  var groupIds = new Map();
  if (!opts.findKey && !rv && !opts.controlMap) {
    Array.prototype.forEach.call(document.querySelectorAll('header,nav,main,aside,footer,search,form,section,[role]'), function (el) {
      var lr = landmarkRole(el);
      if (!lr || isHidden(el)) return;
      landmarkIndex.set(el, landmarks.length);
      landmarks.push({ role: lr, name: landmarkName(el), box: pageBox(el.getBoundingClientRect()) });
    });
    var groupCounts = { list: 0, table: 0, grid: 0 };
    Array.prototype.forEach.call(document.querySelectorAll('ul,ol,table,[role]'), function (el) {
      var kind = groupKind(el);
      if (kind) groupIds.set(el, kind + ':' + groupCounts[kind]++);
    });
  }
  elems.forEach(function (el) {
    // The guide's own overlay was not on the page when it was mapped; skip it so nth counts match.
    if (rv && ignoreSel && el.closest(ignoreSel)) return;
    var r = role(el);
    var name = accessibleName(el);
    var base = r + '|' + name;
    var nth = counts[base] || 0;
    counts[base] = nth + 1;
    var key = base + '|' + nth;
    if (controlMap) { controlMap.set(el, key); return; }
    if (rv) {
      // Only visible (rendered) controls count: the guide highlights what a person can press.
      if (isHidden(el)) return;
      var sameRole = r === rv.role;
      if (!hits.key && key === rv.key) hits.key = el;
      if (!hits.testId && rv.testId && (el.getAttribute('data-testid') || el.getAttribute('data-test')) === rv.testId) hits.testId = el;
      if (!hits.css && rv.css && sameRole && cssPath(el) === rv.css) hits.css = el;
      if (!hits.roleName && sameRole && name === rv.name) hits.roleName = el;
      if (!hits.href && rv.href && sameRole && el.href === rv.href) hits.href = el;
      if (!hits.loose && sameRole && rvLoose) {
        var ln = looseName(name);
        if (ln && (ln === rvLoose || (ln.length >= 3 && rvLoose.indexOf(ln) >= 0) || (rvLoose.length >= 3 && ln.indexOf(rvLoose) >= 0))) hits.loose = el;
      }
      return;
    }
    if (opts.findKey) {
      if (key === opts.findKey) found = el;
      if (!byBase && opts.findBase && base === opts.findBase && !isHidden(el)) byBase = el;
      if (!byCss && opts.findCss && r === opts.findBase.split('|')[0] && cssPath(el) === opts.findCss) byCss = el;
      if (!byHref && opts.findHref && el.href === opts.findHref && r === opts.findBase.split('|')[0] && !isHidden(el)) byHref = el;
      // No return: every element's record is built below, so the one found can be described.
    }
    var rect = el.getBoundingClientRect();
    var hidden = isHidden(el);
    var visibility = hidden ? 'hidden'
      : (rect.top + window.scrollY) >= vh || rect.left + window.scrollX >= vw ? 'folded' : 'visible';
    var tag = el.tagName.toLowerCase();
    var hrefAttr = tag === 'a' ? el.getAttribute('href') : null;
    var form = el.form || el.closest('form');
    var type = (el.getAttribute('type') || '').toLowerCase();
    // Innermost group and landmark, and the nearest enclosing navigation landmark.
    var groupId = null, landmark = null, navLandmark = null;
    for (var p = el.parentElement; p; p = p.parentElement) {
      if (groupId === null && groupIds.has(p)) groupId = groupIds.get(p);
      if (landmarkIndex.has(p)) {
        var li = landmarkIndex.get(p);
        if (landmark === null) landmark = li;
        if (navLandmark === null && landmarks[li].role === 'navigation') navLandmark = li;
      }
    }
    if (controlEntries) controlEntries.push({ el: el, key: key });
    controls.push({
      key: key,
      role: r,
      name: name,
      nth: nth,
      tag: tag,
      type: type || null,
      href: hrefAttr ? el.href : null,
      target: el.getAttribute('target') || null,
      download: el.hasAttribute('download'),
      testId: el.getAttribute('data-testid') || el.getAttribute('data-test') || null,
      css: cssPath(el),
      inForm: !!form,
      isSubmit: !!form && (type === 'submit' || (tag === 'button' && (type === '' || type === 'submit')) || type === 'image'),
      disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
      expanded: el.hasAttribute('aria-expanded') ? el.getAttribute('aria-expanded') === 'true' : null,
      selected: el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true' || el.checked === true,
      options: tag === 'select' ? Array.prototype.map.call(el.options, function (o) { return { value: o.value, label: clean(o.label || o.text) }; }).slice(0, 50) : null,
      ignored: !!(ignoreSel && el.closest(ignoreSel)),
      inDialog: !!el.closest('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]'),
      box: pageBox(rect),
      visibility: visibility,
      required: requiredOf(el, r, tag),
      groupId: groupId,
      landmark: landmark,
      navLandmark: navLandmark,
      primary: !hidden && (r === 'button' || r === 'link') ? looksPrimary(el) : false
    });
  });

  // Fallbacks when the exact key moved (content above it changed): same CSS path and role, then the
  // first visible control with the same role and name, then a visible link with the same href.
  if (opts.findKey) {
    var hit = found || byCss || byBase || byHref;
    // controls[i] is the record of elems[i]: every element pushes exactly one.
    return hit ? { el: hit, control: controls[elems.indexOf(hit)], how: found ? 'key' : byCss ? 'css' : byBase ? 'base' : 'href' } : null;
  }
  if (rv) {
    // Ladder: exact role+name+nth, test id, CSS path (same role), role+name at another index,
    // link href (same role), then a loose name match (case, digits, containment). Anything past
    // `testId` means the screen drifted from the snapshot; null means the control is gone.
    var order = ['key', 'testId', 'css', 'roleName', 'href', 'loose'];
    for (var i = 0; i < order.length; i++) if (hits[order[i]]) return { element: hits[order[i]], via: order[i] };
    return null;
  }
  if (controlMap) return controlMap;

  var dialogs = Array.prototype.slice.call(document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]'))
    .filter(function (d) { return !isHidden(d); })
    .map(function (d) { return clean(d.getAttribute('aria-label') || (d.querySelector('h1,h2,h3') || {}).textContent || d.getAttribute('role') || 'dialog'); });
  var selectedTabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"][aria-selected="true"]'))
    .filter(function (t) { return !isHidden(t); })
    .map(function (t) { return accessibleName(t); });
  var headings = Array.prototype.slice.call(document.querySelectorAll('h1,h2'))
    .filter(function (h) { return !isHidden(h); })
    .map(function (h) { return clean(h.textContent); })
    .filter(Boolean)
    .slice(0, 10);

  // Sections: visible landmarks and sectioning elements, or h2/h3 headings when a page is built
  // from plain divs and has more headings than landmarks.
  var SECTIONS = 'header,nav,main,aside,footer,section,article,form,[role="banner"],[role="navigation"],' +
    '[role="main"],[role="complementary"],[role="contentinfo"],[role="region"],[role="form"],[role="search"]';
  var sectionSet = new Set(Array.prototype.slice.call(document.querySelectorAll(SECTIONS)).filter(function (el) { return !isHidden(el); }));
  var subHeadings = Array.prototype.slice.call(document.querySelectorAll('h2,h3')).filter(function (h) { return !isHidden(h); }).length;
  var bodyText = document.body ? document.body.innerText : '';
  var words = bodyText.split(/\s+/).filter(function (w) { return /[\p{L}\p{N}]/u.test(w); }).length;

  // Step markers: any aria-current="step", and the first "Step n of m" in the rendered text.
  var step = /Step\s+(\d+)\s+of\s+(\d+)/i.exec(bodyText);
  // Progress indicators (PANT-3229, Zeigarnik): a visible progress bar, or a visible list of steps.
  function hasProgressbar() {
    return Array.prototype.some.call(document.querySelectorAll('[role="progressbar"],progress'), function (el) { return !isHidden(el); });
  }
  function hasStepList() {
    return Array.prototype.some.call(document.querySelectorAll('ol,ul,[role="list"],nav'), function (el) {
      if (isHidden(el)) return false;
      if (el.querySelector('[aria-current="step"]')) return true;
      var label = el.getAttribute('aria-label') || '';
      var by = el.getAttribute('aria-labelledby');
      if (by) {
        var ref = document.getElementById(by.split(/\s+/)[0]);
        if (ref) label += ' ' + (ref.textContent || '');
      }
      if (!/\b(steps?|progress)\b/i.test(label)) return false;
      return el.querySelectorAll('li,[role="listitem"]').length >= 2;
    });
  }

  var snapshot = {
    url: location.href,
    title: document.title,
    headings: headings,
    dialogs: dialogs,
    selectedTabs: selectedTabs,
    textLength: bodyText.length,
    wordCount: words,
    sectionCount: Math.max(sectionSet.size, subHeadings),
    pageHeight: Math.round(document.documentElement.scrollHeight),
    controls: controls,
    landmarks: landmarks,
    stepMarkers: {
      ariaCurrentStep: !!document.querySelector('[aria-current="step"]'),
      text: step ? clean(step[0]) : null,
      current: step ? parseInt(step[1], 10) : null,
      total: step ? parseInt(step[2], 10) : null,
      progressbar: hasProgressbar(),
      stepList: hasStepList()
    }
  };
  if (opts.quality && quality && typeof quality.collectFacts === 'function') {
    // Same pass, same control keys as snapshot.controls (quality-facts-collector, review m6). A
    // failure here never fails the collect: the page snapshot is returned with facts null.
    var qt0 = performance.now();
    var q = null, qErr = false;
    try { q = quality.collectFacts(controlEntries, opts.quality); } catch (_) { q = null; qErr = true; }
    snapshot.styles = q ? q.styles : null;
    return { page: snapshot, facts: q ? q.facts : null, qualityMs: performance.now() - qt0, qualityError: qErr };
  }
  return snapshot;
})
