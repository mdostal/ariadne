// In-page quality facts module and geometry probe rules. Plain JavaScript on purpose: it is
// injected into the page as a string, so it must not depend on any transpiler helpers.
//
// Strictly read-only: it NEVER scrolls, changes focus, clicks, dispatches events, mutates the DOM,
// or initiates any network request. Unlike the standalone geometry-probe.ts in the sandbox e2e
// suite, it never resets scroll positions: it measures at the current scroll position and records
// that scroll position beside the facts.
//
// Called as `((quality)())` -> `{ collectFacts(controlEntries, opts), probe(args) }`.
(function qualityModule() {
  var EPS = 1 / 64;
  var INTERACTIVE_ROLES = [
    'button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox',
    'menuitemradio', 'option', 'slider', 'spinbutton', 'combobox', 'searchbox', 'textbox', 'treeitem'
  ];
  var INTERACTIVE = [
    'a[href]', 'button', 'input:not([type="hidden"])', 'select', 'textarea', 'summary'
  ].concat(INTERACTIVE_ROLES.map(function (r) { return '[role="' + r + '"]'; })).join(', ');

  var STYLE_SKIP_TAGS = {
    SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, HEAD: 1, META: 1, LINK: 1, TITLE: 1,
    SVG: 1, PATH: 1, CIRCLE: 1, RECT: 1, LINE: 1, POLYGON: 1, POLYLINE: 1, DEFS: 1, G: 1, SYMBOL: 1, USE: 1
  };
  var SPACING_PROPS = [
    'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'rowGap', 'columnGap'
  ];

  function round1(x) { return Math.round(x * 10) / 10; }
  function round2(x) { return Math.round(x * 100) / 100; }
  function norm(s) { return (s || '').replace(/\s+/g, ' ').trim(); }
  function hasWord(s) { return /[\p{L}\p{N}]/u.test(s); }

  function pageBox(r) {
    return {
      x: Math.round(r.left + window.scrollX),
      y: Math.round(r.top + window.scrollY),
      width: Math.round(r.width),
      height: Math.round(r.height)
    };
  }

  function boxOf(el) {
    var r = el.getBoundingClientRect();
    return { l: r.left, t: r.top, r: r.right, b: r.bottom };
  }

  function distance(x, y) {
    var dx = Math.max(0, y.l - x.r, x.l - y.r);
    var dy = Math.max(0, y.t - x.b, x.t - y.b);
    return Math.hypot(dx, dy);
  }

  function nested(x, y) { return x === y || x.contains(y) || y.contains(x); }

  function textNodes(root) {
    var out = [];
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (var n = w.nextNode(); n; n = w.nextNode()) {
      if (/\S/.test(n.data)) out.push(n);
    }
    return out;
  }

  function hasDirectText(el) {
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 && /\S/.test(n.data)) return true;
    }
    return false;
  }

  function createHelpers() {
    var styleCache = new Map();
    var hiddenCache = new Map();

    function csOf(el) {
      var hit = styleCache.get(el);
      if (hit !== undefined) return hit;
      var cs = getComputedStyle(el);
      styleCache.set(el, cs);
      return cs;
    }

    // Visually hidden pattern (.sr-only): clipped to nothing or 1px overflow-hidden box.
    function visuallyHidden(el) {
      if (!el || el === document.body || el === document.documentElement) return false;
      var hit = hiddenCache.get(el);
      if (hit !== undefined) return hit;
      var cs = csOf(el);
      var rect = cs.clip.match(/^rect\(([-\d.]+)px,? ([-\d.]+)px,? ([-\d.]+)px,? ([-\d.]+)px\)$/);
      var r = el.getBoundingClientRect();
      var clips = cs.overflowX !== 'visible' && cs.overflowY !== 'visible';
      var own = (rect !== null && (Number(rect[2]) - Number(rect[4]) <= 0 || Number(rect[3]) - Number(rect[1]) <= 0)) ||
        cs.clipPath === 'inset(50%)' || (clips && (r.width <= 1 || r.height <= 1));
      var out = own || visuallyHidden(el.parentElement);
      hiddenCache.set(el, out);
      return out;
    }

    function rendered(el) {
      if (!el || !el.isConnected) return false;
      if (el.getClientRects().length === 0) return false;
      if (csOf(el).visibility !== 'visible') return false;
      return !visuallyHidden(el);
    }

    function isHiddenControl(el) {
      if (!el || !el.isConnected) return true;
      if (el.closest('[aria-hidden="true"],[inert]')) return true;
      var cs = csOf(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return true;
      if (parseFloat(cs.opacity) === 0) return true;
      if (visuallyHidden(el)) return true;
      var r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return true;
      var d = el.parentElement && el.parentElement.closest('details:not([open])');
      if (d && el.tagName !== 'SUMMARY' && !(el.closest('summary') && el.closest('summary').parentElement === d)) return true;
      return false;
    }

    function offPage(el) {
      var r = el.getBoundingClientRect();
      return r.bottom + window.scrollY <= 0 || r.right + window.scrollX <= 0;
    }

    function targetOf(el) {
      if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) {
        var label = el.closest('label');
        if (label) return label;
      }
      return el;
    }

    function clickableLabelOf(el) {
      if (el.tagName !== 'INPUT' && el.tagName !== 'SELECT' && el.tagName !== 'TEXTAREA') return null;
      var wrap = el.closest('label');
      if (wrap && rendered(wrap)) return wrap;
      if (el.labels && el.labels.length > 0) {
        for (var i = 0; i < el.labels.length; i++) {
          if (rendered(el.labels[i])) return el.labels[i];
        }
      }
      if (el.id) {
        var explicit = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (explicit && rendered(explicit)) return explicit;
      }
      return null;
    }

    // Viewport-coordinate box clipped by every clipping ancestor; null when nothing is visible.
    // When clipViewportAndRoot is true (facts collection), also clips fixed elements to the viewport,
    // clips body/html when overflow-x/y is hidden/clip, and drops off-page elements.
    function visibleBox(el, clipViewportAndRoot) {
      var box = boxOf(el);
      var isFixedChain = csOf(el).position === 'fixed';
      for (var p = el.parentElement; p; p = p.parentElement) {
        var cs = csOf(p);
        if (p === document.body || p === document.documentElement) {
          if (clipViewportAndRoot) {
            var de = document.documentElement;
            if (cs.overflowX === 'hidden' || cs.overflowX === 'clip') {
              box.l = Math.max(box.l, 0);
              box.r = Math.min(box.r, de ? de.clientWidth : window.innerWidth);
            }
            if (cs.overflowY === 'hidden' || cs.overflowY === 'clip') {
              box.t = Math.max(box.t, 0);
              box.b = Math.min(box.b, de ? de.clientHeight : window.innerHeight);
            }
          }
          continue;
        }
        var cx = cs.overflowX !== 'visible';
        var cy = cs.overflowY !== 'visible';
        if (cx || cy) {
          var pr = p.getBoundingClientRect();
          var l = pr.left + p.clientLeft;
          var t = pr.top + p.clientTop;
          if (cx) { box.l = Math.max(box.l, l); box.r = Math.min(box.r, l + p.clientWidth); }
          if (cy) { box.t = Math.max(box.t, t); box.b = Math.min(box.b, t + p.clientHeight); }
        }
        if (cs.position === 'fixed') {
          isFixedChain = true;
          break;
        }
      }
      if (clipViewportAndRoot) {
        if (isFixedChain) {
          box.l = Math.max(box.l, 0);
          box.r = Math.min(box.r, window.innerWidth);
          box.t = Math.max(box.t, 0);
          box.b = Math.min(box.b, window.innerHeight);
        }
        if (box.r + window.scrollX <= EPS || box.b + window.scrollY <= EPS) return null;
      }
      return box.r - box.l > EPS && box.b - box.t > EPS ? box : null;
    }

    function effectivePosition(el) {
      var own = csOf(el).position;
      if (own === 'fixed') return 'fixed';
      var sticky = own === 'sticky';
      for (var p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        var pos = csOf(p).position;
        if (pos === 'fixed') return 'fixed';
        if (pos === 'sticky') sticky = true;
      }
      if (sticky) return 'sticky';
      if (own === 'static') return 'static';
      return 'other';
    }

    function isInTextBlock(el) {
      var block = el.parentElement;
      while (block && (csOf(block).display === 'inline' || csOf(block).display === 'contents')) {
        block = block.parentElement;
      }
      if (!block) return false;
      var nodes = textNodes(block);
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        var parent = n.parentElement;
        if (!parent || el.contains(parent) || !rendered(parent)) continue;
        var c = parent.closest(INTERACTIVE);
        if (c && block.contains(c)) continue;
        if (hasWord(n.data)) return true;
      }
      return false;
    }

    function isInlineLink(el) {
      if (el.tagName !== 'A' || csOf(el).display !== 'inline') return false;
      return isInTextBlock(el);
    }

    function isScrollOverflow(val) {
      return val === 'auto' || val === 'scroll';
    }

    function hasScrollAncestor(el) {
      for (var p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
        var cs = csOf(p);
        if (isScrollOverflow(cs.overflowX) || isScrollOverflow(cs.overflowY)) return true;
      }
      return false;
    }

    // Shared check-10 clipped text evaluation for a single element.
    // Returns null if the element does not clip any rendered text, else an internal descriptor
    // { el, cut, overX, overY, truncation, hasTitle, inScroller, box }.
    // `forProbe` true: exactly geometry-probe.ts check 10 (hidden/clip overflow only, no
    // noscript/template skip, no line-clamp shortcut when picking the cut text node, and its hasTitle
    // rule). false (facts): scroll containers count too, and a line-clamp element reports its first
    // rendered text node as cut, since `truncation: 'line-clamp'` is what the facts record.
    function evaluateClipped(el, forProbe) {
      var includeScrollers = !forProbe;
      if (el.matches(forProbe
        ? 'input, select, textarea, option, optgroup, script, style'
        : 'input, select, textarea, option, optgroup, script, style, noscript, template')) return null;
      var cs = csOf(el);
      var hx = cs.overflowX === 'hidden' || cs.overflowX === 'clip';
      var hy = cs.overflowY === 'hidden' || cs.overflowY === 'clip';
      var sx = includeScrollers && isScrollOverflow(cs.overflowX);
      var sy = includeScrollers && isScrollOverflow(cs.overflowY);
      if (!hx && !hy && !sx && !sy) return null;
      if (!rendered(el)) return null;
      var overX = (hx || sx) && el.scrollWidth > el.clientWidth + 1;
      var overY = (hy || sy) && el.scrollHeight > el.clientHeight + 1;
      if (!overX && !overY) return null;
      var r = el.getBoundingClientRect();
      var clip = {
        l: r.left + el.clientLeft,
        t: r.top + el.clientTop,
        r: r.left + el.clientLeft + el.clientWidth,
        b: r.top + el.clientTop + el.clientHeight
      };
      var lineClamp = parseInt(cs.getPropertyValue('-webkit-line-clamp') || cs.webkitLineClamp || '', 10);
      var isLineClamp = !isNaN(lineClamp) && lineClamp > 0 && overY && hy;
      var cut = null;
      var nodes = textNodes(el);
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (!n.parentElement || !rendered(n.parentElement)) continue;
        if (overX && hx && n.parentElement === el && cs.textOverflow !== 'clip') { cut = n; break; }
        if (isLineClamp && !forProbe) { cut = n; break; }
        var range = document.createRange();
        range.selectNodeContents(n);
        var rects = range.getClientRects();
        for (var j = 0; j < rects.length; j++) {
          var tr = rects[j];
          if (tr.width === 0 && tr.height === 0) continue;
          if ((overX && (tr.right > clip.r + 1 || tr.left < clip.l - 1)) ||
              (overY && (tr.bottom > clip.b + 1 || tr.top < clip.t - 1))) {
            cut = n;
            break;
          }
        }
        if (cut) break;
      }
      if (!cut) return null;
      var full = norm(el.innerText || el.textContent || '');
      var holder = cut.parentElement ? cut.parentElement.closest('[title]') : null;
      // geometry-probe.ts: a title holder counts when its title includes the full text (an empty
      // text is included in any title). The facts require some text to be included.
      var hasTitle = !!(holder && (forProbe || full.length > 0) && norm(holder.getAttribute('title') || '').indexOf(full) >= 0);
      var truncation = isLineClamp ? 'line-clamp'
        : (overX && hx && cs.textOverflow && cs.textOverflow !== 'clip') ? 'ellipsis'
        : 'none';
      var selfScroll = (sx && overX) || (sy && overY);
      var inScroller = selfScroll || hasScrollAncestor(el);
      return {
        el: el,
        cut: cut,
        overX: overX,
        overY: overY,
        truncation: truncation,
        hasTitle: hasTitle,
        inScroller: inScroller,
        box: pageBox(r)
      };
    }

    return {
      csOf: csOf,
      visuallyHidden: visuallyHidden,
      rendered: rendered,
      isHiddenControl: isHiddenControl,
      offPage: offPage,
      targetOf: targetOf,
      clickableLabelOf: clickableLabelOf,
      visibleBox: visibleBox,
      effectivePosition: effectivePosition,
      isInTextBlock: isInTextBlock,
      isInlineLink: isInlineLink,
      evaluateClipped: evaluateClipped
    };
  }

  function inc(map, key) {
    if (!key) return;
    map[key] = (map[key] || 0) + 1;
  }

  // ---------- Generated-page tells (PANT-4994) ----------
  // Computed style plus same-origin stylesheet text. Page text is read to decide (all caps, short,
  // data-like) but never returned: only counts, page boxes, and --ease-* custom property names.

  // Thresholds, documented in docs/quality.md ("Generated-page tells").
  var TELL_BOX_CAP = 20;
  var TELL_RULE_CAP = 20000;
  var EYEBROW_MIN_CHARS = 2;
  var EYEBROW_MAX_CHARS = 40;
  var EYEBROW_MIN_TRACKING_EM = 0.05;
  var EYEBROW_GAP_MIN_PX = -2;
  var EYEBROW_GAP_MAX_PX = 32;
  var SIDE_TAB_MIN_PX = 2;
  var SIDE_TAB_OTHER_MAX_PX = 1;
  var SIDE_TAB_MIN_HEIGHT_PX = 24;
  var MONO_MAX_CHARS = 30;
  var MONO_MAX_FONT_PX = 14;
  var DATA_DIGIT_SHARE = 0.3;
  var CARD_MIN_WIDTH_PX = 120;
  var CARD_MIN_HEIGHT_PX = 64;
  var CARD_MIN_RADIUS_PX = 4;
  var CARD_INNER_MAX_AREA = 0.9;
  var EASE_NAME = /^--ease[A-Za-z0-9_-]{0,40}$/;
  var MONO_FAMILY = /(^|[\s-])(mono|monospace|courier|consolas|menlo|monaco|code)([\s-]|$)/;
  var CODE_LIKE = 'code, pre, kbd, samp, tt, var, textarea, input, select';

  function newTell() { return { count: 0, boxes: [] }; }
  function addTell(t, el) {
    t.count++;
    if (t.boxes.length < TELL_BOX_CAP) t.boxes.push(pageBox(el.getBoundingClientRect()));
  }
  function visibleColor(c) {
    return !!c && c !== 'transparent' && !/^rgba\([^)]*,\s*0(\.0+)?\)$/.test(c);
  }
  function px(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  // Splits a computed list on top-level commas (cubic-bezier(...) and rgb(...) hold commas).
  function splitTop(v) {
    var out = [];
    var depth = 0;
    var cur = '';
    for (var i = 0; i < v.length; i++) {
      var c = v.charAt(i);
      if (c === '(') depth++;
      else if (c === ')') depth--;
      if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += c;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }
  function seconds(v) {
    var n = parseFloat(v);
    if (!isFinite(n)) return 0;
    return /ms$/.test(v) ? n / 1000 : n;
  }
  function sideWidth(cs, side) {
    var style = cs['border' + side + 'Style'];
    if (style === 'none' || style === 'hidden') return 0;
    if (!visibleColor(cs['border' + side + 'Color'])) return 0;
    return px(cs['border' + side + 'Width']);
  }
  function maxRadius(cs) {
    return Math.max(px(cs.borderTopLeftRadius), px(cs.borderTopRightRadius),
      px(cs.borderBottomRightRadius), px(cs.borderBottomLeftRadius));
  }
  // A coloured bar down one side: one vertical border >= 2px, every other side <= 1px,
  // or a hard inset shadow offset to the left or right.
  function isSideTab(cs, r) {
    if (r.height < SIDE_TAB_MIN_HEIGHT_PX || maxRadius(cs) <= 0) return false;
    var l = sideWidth(cs, 'Left');
    var rt = sideWidth(cs, 'Right');
    var t = sideWidth(cs, 'Top');
    var b = sideWidth(cs, 'Bottom');
    var thin = SIDE_TAB_OTHER_MAX_PX;
    if (t <= thin && b <= thin && ((l >= SIDE_TAB_MIN_PX && rt <= thin) || (rt >= SIDE_TAB_MIN_PX && l <= thin))) return true;
    if (cs.boxShadow && cs.boxShadow !== 'none' && cs.boxShadow.indexOf('inset') !== -1) {
      var shadows = splitTop(cs.boxShadow);
      for (var i = 0; i < shadows.length; i++) {
        if (shadows[i].indexOf('inset') === -1 || /rgba\([^)]*,\s*0\)/.test(shadows[i])) continue;
        var nums = shadows[i].replace(/(rgba?|hsla?|oklch|oklab|lab|lch|color)\([^)]*\)/g, '').match(/-?[\d.]+px/g) || [];
        if (nums.length >= 2 && Math.abs(px(nums[0])) >= SIDE_TAB_MIN_PX && px(nums[1]) === 0 && px(nums[2] || '0') === 0) return true;
      }
    }
    return false;
  }
  function isCard(el, cs, r) {
    if (r.width < CARD_MIN_WIDTH_PX || r.height < CARD_MIN_HEIGHT_PX || maxRadius(cs) < CARD_MIN_RADIUS_PX) return false;
    if (el.matches(INTERACTIVE)) return false;
    var shadow = cs.boxShadow && cs.boxShadow !== 'none';
    var border = sideWidth(cs, 'Top') >= 1 && sideWidth(cs, 'Right') >= 1 &&
      sideWidth(cs, 'Bottom') >= 1 && sideWidth(cs, 'Left') >= 1;
    return shadow || border;
  }
  function transitions(cs) {
    var props = splitTop(cs.transitionProperty || '');
    var durs = splitTop(cs.transitionDuration || '');
    var fns = splitTop(cs.transitionTimingFunction || '');
    var out = [];
    for (var i = 0; i < props.length; i++) {
      var d = durs.length ? seconds(durs[i % durs.length]) : 0;
      if (d > 0) out.push({ prop: props[i], fn: fns.length ? fns[i % fns.length] : 'ease' });
    }
    return out;
  }
  function isEaseIn(fn) {
    return fn === 'ease-in' || /^cubic-bezier\(\s*0?\.42\s*,\s*0\s*,\s*1\s*,\s*1\s*\)$/.test(fn);
  }
  function dataLike(text) {
    var digits = (text.match(/\d/g) || []).length;
    return digits / text.length >= DATA_DIGIT_SHARE || /^[0-9a-f]{6,}$/i.test(text);
  }

  // --ease-* custom properties used in var() with no fallback that nothing defines.
  function scanEaseVars() {
    var defined = {};
    var used = {};
    var unread = 0;
    var seen = 0;
    var DEF = /(?:^|[;{\s])(--ease[\w-]*)\s*:/g;
    var USE = /var\(\s*(--ease[\w-]*)\s*([,)])/g;
    function scanText(text) {
      var m;
      DEF.lastIndex = 0;
      while ((m = DEF.exec(text)) !== null) defined[m[1]] = 1;
      USE.lastIndex = 0;
      while ((m = USE.exec(text)) !== null) if (m[2] === ')') used[m[1]] = 1;
    }
    function walk(rules) {
      for (var i = 0; i < rules.length && seen < TELL_RULE_CAP; i++) {
        var rule = rules[i];
        seen++;
        if (typeof rule.name === 'string' && rule.name.indexOf('--ease') === 0 && rule.syntax !== undefined) defined[rule.name] = 1;
        if (rule.style && rule.style.cssText) scanText(rule.style.cssText);
        if (rule.styleSheet) sheet(rule.styleSheet);
        var inner = null;
        try { inner = rule.cssRules; } catch (e) { inner = null; }
        if (inner && inner.length) walk(inner);
      }
    }
    function sheet(sh) {
      var rules = null;
      try { rules = sh.cssRules; } catch (e) { rules = null; }
      if (rules === null) { unread++; return; }
      walk(rules);
    }
    var sheets = Array.prototype.slice.call(document.styleSheets);
    if (document.adoptedStyleSheets) sheets = sheets.concat(Array.prototype.slice.call(document.adoptedStyleSheets));
    for (var i = 0; i < sheets.length; i++) sheet(sheets[i]);
    var inline = document.querySelectorAll('[style]');
    for (var k = 0; k < inline.length && k < TELL_RULE_CAP; k++) scanText(';' + (inline[k].getAttribute('style') || ''));
    var rootCs = getComputedStyle(document.documentElement);
    var names = Object.keys(used).filter(function (n) {
      return !defined[n] && EASE_NAME.test(n) && !rootCs.getPropertyValue(n).trim();
    }).sort().slice(0, TELL_BOX_CAP);
    return { undefinedNames: names, sheetsUnread: unread };
  }

  function collectTells(h, allEls) {
    var t = {
      eyebrow: newTell(), gradientText: newTell(), sideTab: newTell(), transitionAll: newTell(),
      easeIn: newTell(), monoLabel: newTell(), nestedCard: newTell(), easeVars: null
    };
    var headings = [];
    var eyebrows = [];
    var cards = new Map();
    for (var i = 0; i < allEls.length; i++) {
      var el = allEls[i];
      if (STYLE_SKIP_TAGS[el.tagName] || !h.rendered(el)) continue;
      var cs = h.csOf(el);
      var r = el.getBoundingClientRect();
      var isHeading = /^H[1-6]$/.test(el.tagName) || el.getAttribute('role') === 'heading';
      if (isHeading) headings.push(el);
      var tr = transitions(cs);
      var all = false;
      var easeIn = false;
      for (var ti = 0; ti < tr.length; ti++) {
        if (tr[ti].prop === 'all') all = true;
        if (isEaseIn(tr[ti].fn)) easeIn = true;
      }
      if (all) addTell(t.transitionAll, el);
      if (easeIn) addTell(t.easeIn, el);
      if (isSideTab(cs, r)) addTell(t.sideTab, el);
      if (isCard(el, cs, r)) cards.set(el, true);
      var clip = cs.backgroundClip === 'text' || cs.webkitBackgroundClip === 'text' ||
        cs.getPropertyValue('-webkit-background-clip') === 'text';
      if (clip && /gradient\(/.test(cs.backgroundImage || '') && hasWord(el.textContent || '')) {
        addTell(t.gradientText, el);
      }
      if (!hasDirectText(el) || el.closest(INTERACTIVE)) continue;
      var text = norm(el.textContent);
      if (text.length < 1 || !/\p{L}/u.test(text)) continue;
      var size = px(cs.fontSize);
      if (!isHeading && text.length >= EYEBROW_MIN_CHARS && text.length <= EYEBROW_MAX_CHARS && size > 0) {
        var caps = cs.textTransform === 'uppercase' || (text === text.toUpperCase() && text !== text.toLowerCase());
        var spacing = cs.letterSpacing === 'normal' ? 0 : px(cs.letterSpacing);
        if (caps && spacing / size >= EYEBROW_MIN_TRACKING_EM) eyebrows.push({ el: el, r: r, size: size });
      }
      if (text.length <= MONO_MAX_CHARS && size <= MONO_MAX_FONT_PX && !el.closest(CODE_LIKE) && !dataLike(text)) {
        var first = (cs.fontFamily || '').split(',')[0].replace(/["']/g, '').trim().toLowerCase();
        if (MONO_FAMILY.test(first)) addTell(t.monoLabel, el);
      }
    }
    // Eyebrow: the first heading after it in document order starts just below it, overlaps it
    // horizontally, and is set larger.
    for (var e = 0; e < eyebrows.length; e++) {
      var eb = eyebrows[e];
      var next = null;
      for (var hi = 0; hi < headings.length; hi++) {
        var hd = headings[hi];
        if (hd.contains(eb.el) || eb.el.contains(hd)) continue;
        if (eb.el.compareDocumentPosition(hd) & Node.DOCUMENT_POSITION_FOLLOWING) { next = hd; break; }
      }
      if (next === null) continue;
      var nr = next.getBoundingClientRect();
      var gap = nr.top - eb.r.bottom;
      var overlap = Math.min(nr.right, eb.r.right) - Math.max(nr.left, eb.r.left);
      if (gap >= EYEBROW_GAP_MIN_PX && gap <= EYEBROW_GAP_MAX_PX && overlap > 0 && px(h.csOf(next).fontSize) > eb.size) addTell(t.eyebrow, eb.el);
    }
    // Nested card: a card whose ancestor is also a card, and visibly smaller than it.
    cards.forEach(function (_, card) {
      var cr = card.getBoundingClientRect();
      for (var p = card.parentElement; p && p !== document.body; p = p.parentElement) {
        if (!cards.has(p)) continue;
        var pr = p.getBoundingClientRect();
        if (cr.width * cr.height < CARD_INNER_MAX_AREA * pr.width * pr.height) addTell(t.nestedCard, card);
        break;
      }
    });
    t.easeVars = scanEaseVars();
    return t;
  }

  /**
   * Collects Contract Q2 per-state facts + StyleSample for the current page at its current scroll.
   * `controlEntries`: array of `{ el, key }` produced by collect.js.
   * `opts.facts` false: `facts` is null; `opts.styles` false: `styles` is null (no style sampling).
   * Returns `{ facts, styles }` — never any text content, input value, cookie, storage, or query.
   * Control keys are passed through as collect.js made them; the Node side redacts e-mail addresses
   * and query strings in them (sanitizeQualityControlKey) before anything is written.
   */
  function collectFacts(controlEntries, opts) {
    opts = opts || {};
    var h = createHelpers();
    var de = document.documentElement;
    var scroll = { x: Math.round(window.scrollX), y: Math.round(window.scrollY) };
    var doc = {
      scrollWidth: Math.round(de ? de.scrollWidth : 0),
      clientWidth: Math.round(de ? de.clientWidth : 0),
      scrollHeight: Math.round(de ? de.scrollHeight : 0)
    };
    var vw = window.innerWidth;
    var vh = window.innerHeight;

    var controls = {};
    if (opts.facts !== false && Array.isArray(controlEntries)) {
      for (var i = 0; i < controlEntries.length; i++) {
        var entry = controlEntries[i];
        var el = entry.el;
        var key = entry.key;
        var cs = h.csOf(el);
        var labelEl = h.clickableLabelOf(el);
        var label = labelEl ? { box: pageBox(labelEl.getBoundingClientRect()) } : null;
        var vis = null;
        if (!h.isHiddenControl(el)) {
          var vb = h.visibleBox(el, true);
          if (vb !== null) {
            var pb = {
              x: Math.round(vb.l + window.scrollX),
              y: Math.round(vb.t + window.scrollY),
              width: Math.round(vb.r - vb.l),
              height: Math.round(vb.b - vb.t)
            };
            if (pb.width > 0 && pb.height > 0) vis = pb;
          }
        }
        var onTop = null;
        if (vis !== null) {
          var cx = vis.x + vis.width / 2 - window.scrollX;
          var cy = vis.y + vis.height / 2 - window.scrollY;
          if (cx >= 0 && cy >= 0 && cx < vw && cy < vh) {
            var hit = document.elementFromPoint(cx, cy);
            onTop = hit !== null && (
              hit === el || el.contains(hit) ||
              (labelEl !== null && (hit === labelEl || labelEl.contains(hit)))
            );
          }
        }
        var rawDisp = cs.display;
        var display = rawDisp === 'inline' ? 'inline' : rawDisp === 'block' ? 'block' : 'other';
        var rawTab = el.hasAttribute('tabindex') ? parseInt(el.getAttribute('tabindex'), 10) : NaN;
        controls[key] = {
          visible: vis,
          onTop: onTop,
          display: display,
          inTextBlock: h.isInTextBlock(el),
          label: label,
          position: h.effectivePosition(el),
          fontSizePx: round2(parseFloat(cs.fontSize) || 0),
          tabindex: isNaN(rawTab) ? null : rawTab
        };
      }
    }

    var clipped = [];
    var firstH1 = null;
    var firstH1Top = Infinity;
    var wantFacts = opts.facts !== false;
    var wantStyles = opts.styles !== false;
    var styles = wantStyles ? {
      sampled: 0,
      fontSizes: {},
      fontFamilies: {},
      textColors: {},
      spacing: {}
    } : null;

    var allEls = (wantFacts || wantStyles) ? document.querySelectorAll('body *') : [];
    for (var j = 0; j < allEls.length; j++) {
      var node = allEls[j];
      var tag = node.tagName;
      if (wantFacts) {
        if ((tag === 'H1' || (node.getAttribute('role') === 'heading' && node.getAttribute('aria-level') === '1')) && h.rendered(node)) {
          var hr = node.getBoundingClientRect();
          var topY = hr.top + window.scrollY;
          if (topY < firstH1Top) {
            firstH1Top = topY;
            firstH1 = pageBox(hr);
          }
        }
        var clipInfo = h.evaluateClipped(node, false);
        if (clipInfo !== null) {
          clipped.push({
            box: clipInfo.box,
            axis: clipInfo.overX && clipInfo.overY ? 'both' : clipInfo.overX ? 'x' : 'y',
            truncation: clipInfo.truncation,
            hasTitle: clipInfo.hasTitle,
            inScroller: clipInfo.inScroller
          });
        }
      }
      if (wantStyles && !STYLE_SKIP_TAGS[tag] && h.rendered(node)) {
        var ncs = h.csOf(node);
        styles.sampled++;
        if (hasDirectText(node) || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
          inc(styles.fontSizes, ncs.fontSize);
          inc(styles.fontFamilies, ncs.fontFamily);
          inc(styles.textColors, ncs.color);
        }
        for (var sp = 0; sp < SPACING_PROPS.length; sp++) {
          var sv = ncs[SPACING_PROPS[sp]];
          if (sv && sv !== '0px' && sv !== 'normal' && sv !== 'auto') inc(styles.spacing, sv);
        }
      }
    }

    return {
      facts: wantFacts ? {
        scroll: scroll,
        doc: doc,
        controls: controls,
        clipped: clipped,
        firstH1: firstH1,
        ms: { facts: 0, axe: null },
        tells: collectTells(h, allEls)
      } : null,
      styles: styles
    };
  }

  /**
   * The moved geometry probe (checks 2, 3, 4, 9, 10, 11) from ui/e2e/mobile/geometry-probe.ts,
   * minus the scroll reset: measures at the current scroll position without scrolling.
   */
  function probe(a) {
    var problems = [];
    var notes = [];
    var h = createHelpers();

    // sig() reads the control's aria-label / text content: it is for the live sandbox probe's
    // diagnostics only (problems and notes shown to a person running the probe) and must NEVER be
    // persisted to quality-facts.json or any State field. collectFacts() never calls it.
    function sig(el) {
      var cls = Array.prototype.slice.call(el.classList, 0, 2).map(function (c) { return '.' + c; }).join('');
      var label = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ');
      return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + cls + (label ? ' "' + label.slice(0, 30) + (label.length > 30 ? '\u2026' : '') + '"' : '');
    }

    function shape(el) {
      return el.tagName.toLowerCase() + Array.prototype.slice.call(el.classList, 0, 2).map(function (c) { return '.' + c; }).join('');
    }

    function listed(lines, max) {
      max = max || 12;
      var counts = new Map();
      for (var i = 0; i < lines.length; i++) counts.set(lines[i], (counts.get(lines[i]) || 0) + 1);
      var out = [];
      counts.forEach(function (c, l) { out.push(c > 1 ? l + ' (x' + c + ')' : l); });
      return out.length > max ? out.slice(0, max).concat(['(+' + (out.length - max) + ' more)']) : out;
    }

    var scope = a.within ? document.querySelector(a.within) : document.body;
    function controls() {
      return Array.prototype.slice.call((scope || document.body).querySelectorAll(INTERACTIVE)).filter(function (el) {
        return h.rendered(el) && !h.offPage(el);
      });
    }

    if ((a.check === 2 || a.check === 3) && !scope) {
      return { problems: problems, notes: notes, broken: 'nothing on the page matches ' + a.within };
    }

    if (a.check === 2) {
      var targetMin = a.targetMin;
      var gapMin = a.gapMin;
      var inlineMin = a.inlineMin;
      var eq = a.equivalent || [];
      function excepted(el) { return eq.some(function (e) { return el.closest(e.selector) !== null; }); }
      function mirrored(el) { return eq.some(function (e) { return el.matches(e.mirror); }); }
      for (var ei = 0; ei < eq.length; ei++) {
        var e = eq[ei];
        var present = Array.prototype.slice.call(document.querySelectorAll(e.selector)).some(h.rendered);
        var mirrors = Array.prototype.slice.call(document.querySelectorAll(e.mirror)).filter(h.rendered);
        notes.push('equivalent ' + e.selector + ': ' + (present ? 'on the page' : 'not on the page') + '; mirror ' + e.mirror + ': ' + mirrors.length + ' measured at target_min_px');
        if (present && mirrors.length === 0) problems.push(e.selector + ' is excepted as equivalent, but its mirror ' + e.mirror + ' matches no rendered control');
      }
      var seen = new Set();
      var standalone = [];
      var small = [];
      var inlineCount = 0;
      var candidates = controls();
      for (var mi = 0; mi < eq.length; mi++) {
        var mList = Array.prototype.slice.call(document.querySelectorAll(eq[mi].mirror)).filter(function (el) {
          return h.rendered(el) && !h.offPage(el);
        });
        candidates = candidates.concat(mList);
      }
      for (var ci = 0; ci < candidates.length; ci++) {
        var el = candidates[ci];
        var isMirror = mirrored(el);
        if (!isMirror && excepted(el)) continue;
        var target = h.targetOf(el);
        if (seen.has(target)) continue;
        seen.add(target);
        var inline = !isMirror && h.isInlineLink(target);
        var min = inline ? inlineMin : targetMin;
        if (inline) {
          inlineCount++;
          var rects = Array.prototype.slice.call(target.getClientRects()).filter(function (rect) { return rect.width > 0 || rect.height > 0; });
          var list = rects.length > 0 ? rects : [target.getBoundingClientRect()];
          var bad = list.filter(function (rect) { return rect.width + EPS < min || rect.height + EPS < min; });
          if (bad.length > 0) {
            bad.sort(function (x, y) { return Math.min(x.width, x.height) - Math.min(y.width, y.height); });
            var br = bad[0];
            small.push('inline link ' + shape(target) + ' ' + round1(br.width) + 'x' + round1(br.height));
          }
        } else {
          standalone.push(target);
          var sr = target.getBoundingClientRect();
          if (sr.width + EPS < min || sr.height + EPS < min) {
            small.push((isMirror ? 'mirror ' : '') + shape(target) + ' ' + round1(sr.width) + 'x' + round1(sr.height));
          }
        }
      }
      notes.push(standalone.length + ' standalone control(s) at target_min_px, ' + inlineCount + ' inline link(s) at inline-link.min_px');
      if (small.length > 0) problems.push(small.length + ' control(s) under the minimum: ' + listed(small).join('; '));
      // geometry-probe.ts: gaps are measured between the visible (ancestor-clipped) boxes, and a
      // control with nothing visible is left out.
      var boxes = standalone
        .map(function (el) { return { el: el, box: h.visibleBox(el, false) }; })
        .filter(function (x) { return x.box !== null; });
      var close = [];
      for (var bi = 0; bi < boxes.length; bi++) {
        for (var bj = bi + 1; bj < boxes.length; bj++) {
          if (nested(boxes[bi].el, boxes[bj].el)) continue;
          var d = distance(boxes[bi].box, boxes[bj].box);
          if (d + EPS < gapMin) close.push(shape(boxes[bi].el) + ' and ' + shape(boxes[bj].el) + ' ' + round1(d) + 'px apart');
        }
      }
      if (close.length > 0) problems.push(close.length + ' pair(s) of neighbouring controls under target_gap_px: ' + listed(close).join('; '));
    } else if (a.check === 3) {
      var rootPx = parseFloat(h.csOf(document.documentElement).fontSize);
      var minPx = a.textMinRem * rootPx;
      var smallText = [];
      var measured = 0;
      var tNodes = textNodes(scope);
      for (var ti = 0; ti < tNodes.length; ti++) {
        var tp = tNodes[ti].parentElement;
        if (!tp || !h.rendered(tp)) continue;
        if (tp.closest('script, style, noscript, template, option, optgroup')) continue;
        measured++;
        var tfs = parseFloat(h.csOf(tp).fontSize);
        if (tfs + 0.01 < minPx) smallText.push(shape(tp) + ' at ' + round1(tfs) + 'px');
      }
      var TEXT_ENTRY_SKIP = ['hidden', 'checkbox', 'radio', 'range', 'color', 'file', 'button', 'submit', 'reset', 'image'];
      var fields = Array.prototype.slice.call(scope.querySelectorAll('input, select, textarea')).filter(function (el) {
        return h.rendered(el) && !(el instanceof HTMLInputElement && TEXT_ENTRY_SKIP.indexOf(el.type) >= 0);
      });
      var smallFields = [];
      for (var fi = 0; fi < fields.length; fi++) {
        var fel = fields[fi];
        var ffs = parseFloat(h.csOf(fel).fontSize);
        if (ffs + 0.01 < minPx) smallText.push(shape(fel) + ' at ' + round1(ffs) + 'px');
        if (a.touch && ffs + 0.01 < a.controlMinPx) smallFields.push(sig(fel) + ' at ' + round1(ffs) + 'px');
      }
      notes.push(measured + ' text run(s) and ' + fields.length + ' form control(s) measured; root font size ' + rootPx + 'px');
      if (smallText.length > 0) problems.push(smallText.length + ' text run(s) under text_min_rem (' + round1(minPx) + 'px): ' + listed(smallText).join('; '));
      if (smallFields.length > 0) problems.push(smallFields.length + ' form control(s) under control_text_min_px_touch: ' + listed(smallFields).join('; '));
    } else if (a.check === 4) {
      var vw4 = a.viewport.width;
      var groups = new Map();
      var all4 = document.querySelectorAll('body *');
      for (var i4 = 0; i4 < all4.length; i4++) {
        var el4 = all4[i4];
        var cs4 = h.csOf(el4);
        if (cs4.position !== 'sticky') continue;
        var side = cs4.left !== 'auto' ? 'left' : cs4.right !== 'auto' ? 'right' : null;
        if (!side || !h.rendered(el4)) continue;
        var key4 = el4.closest('table') || el4.parentElement || el4;
        var g4 = groups.get(key4) || { left: null, right: null, cells: 0, sample: el4 };
        var b4 = boxOf(el4);
        var cur4 = g4[side];
        g4[side] = cur4 ? { l: Math.min(cur4.l, b4.l), t: Math.min(cur4.t, b4.t), r: Math.max(cur4.r, b4.r), b: Math.max(cur4.b, b4.b) } : b4;
        g4.cells++;
        groups.set(key4, g4);
      }
      groups.forEach(function (g, key) {
        var width = (g.left ? g.left.r - g.left.l : 0) + (g.right ? g.right.r - g.right.l : 0);
        var fraction = width / vw4;
        notes.push(shape(key) + ': ' + g.cells + ' sticky cell(s) (' + shape(g.sample) + '), ' + round1(width) + 'px of ' + vw4 + 'px');
        if (fraction > a.stickyMax + 1e-9) {
          problems.push(shape(key) + ' has a sticky column (' + shape(g.sample) + ', ' + g.cells + ' cell(s)) ' + round1(width) + 'px wide, ' + round1(fraction * 100) + '% of the ' + vw4 + 'px viewport, over sticky_max_fraction (' + round1(a.stickyMax * 100) + '%)');
        }
      });
      if (groups.size === 0) notes.push('no sticky column');
    } else if (a.check === 9) {
      var exempt = a.overlapExempt;
      // Fixed chrome (integration-fixes-2), as geometry-probe.ts: a fixed control and an in-flow one (neither
      // fixed nor sticky) it covers do not overlap when the page can scroll the in-flow one to sit wholly on
      // screen above the fixed one (a bottom bar whose height the page reserves).
      var root9 = document.scrollingElement || document.documentElement;
      var scrollRoom = Math.max(0, root9.scrollHeight - root9.clientHeight - window.scrollY);
      var rawItems = controls().filter(function (el) { return el.closest(exempt) === null; }).map(h.targetOf);
      var uniqItems = rawItems.filter(function (el, idx, all) { return all.indexOf(el) === idx; });
      var items = [];
      for (var i9 = 0; i9 < uniqItems.length; i9++) {
        var vb9 = h.visibleBox(uniqItems[i9], false);
        var pos9 = h.effectivePosition(uniqItems[i9]);
        if (vb9 !== null) items.push({ el: uniqItems[i9], box: vb9, pos: pos9 === 'fixed' || pos9 === 'sticky' ? pos9 : 'flow' });
      }
      var scrollsClear = function (x, y) {
        var f = x.pos === 'fixed' ? x : y.pos === 'fixed' ? y : null;
        var c = f === x ? y : x;
        if (f === null || c.pos !== 'flow') return false;
        return c.box.b - f.box.t <= Math.min(c.box.t, scrollRoom) + EPS;
      };
      var overlaps = [];
      var cleared = 0;
      for (var oi = 0; oi < items.length; oi++) {
        for (var oj = oi + 1; oj < items.length; oj++) {
          if (nested(items[oi].el, items[oj].el)) continue;
          var x9 = items[oi].box;
          var y9 = items[oj].box;
          var w9 = Math.min(x9.r, y9.r) - Math.max(x9.l, y9.l);
          var h9 = Math.min(x9.b, y9.b) - Math.max(x9.t, y9.t);
          if (w9 > EPS && h9 > EPS) {
            if (scrollsClear(items[oi], items[oj])) cleared++;
            else overlaps.push(sig(items[oi].el) + ' and ' + sig(items[oj].el) + ' overlap by ' + round1(w9) + 'x' + round1(h9));
          }
        }
      }
      notes.push(items.length + ' interactive element(s) compared at scroll position ' + Math.round(window.scrollY) + ' (' + exempt + ' exempt)');
      if (cleared > 0) notes.push(cleared + ' pair(s) under fixed chrome that the page scrolls clear');
      if (overlaps.length > 0) problems.push(overlaps.length + ' overlapping pair(s): ' + listed(overlaps).join('; '));
    } else if (a.check === 10) {
      var clipped10 = [];
      var readable = 0;
      var all10 = document.querySelectorAll('body *');
      for (var i10 = 0; i10 < all10.length; i10++) {
        var info = h.evaluateClipped(all10[i10], true);
        if (info === null) continue;
        if (!a.touch && info.hasTitle) { readable++; continue; }
        clipped10.push(sig(info.el) + ' cuts off "' + norm(info.cut.data).slice(0, 30) + '" (' + (info.overX ? 'sideways' : '') + (info.overX && info.overY ? ', ' : '') + (info.overY ? 'below' : '') + ')');
      }
      notes.push(readable + ' clipped text(s) readable through a title' + (a.touch ? ' (not counted: coarse pointer)' : ''));
      if (clipped10.length > 0) problems.push(clipped10.length + ' clipped text(s) with no way to read them' + (a.touch ? ' (a title does not count with a coarse pointer)' : '') + ': ' + listed(clipped10).join('; '));
    } else if (a.check === 11) {
      function firstSel(sel) {
        var list11 = Array.prototype.slice.call(document.querySelectorAll(sel)).filter(h.rendered);
        list11.sort(function (x, y) { return x.getBoundingClientRect().top - y.getBoundingClientRect().top; });
        return list11[0] || null;
      }
      var used = a.primary;
      var el11 = firstSel(used);
      if (!el11) { used = a.fallback; el11 = firstSel(used); }
      if (!el11) return { problems: problems, notes: notes, broken: 'neither the primary selector ' + a.primary + ' nor ' + a.fallback + ' matches a rendered element' };
      var top11 = el11.getBoundingClientRect().top + window.scrollY;
      var vh11 = a.viewport.height;
      notes.push('primary ' + used + ' at ' + round1(top11) + 'px of ' + vh11 + 'px');
      if (top11 / vh11 > a.chromeMax + 1e-9) {
        problems.push('the chrome above ' + used + ' takes ' + round1(top11) + 'px, ' + round1((top11 / vh11) * 100) + '% of the ' + vh11 + 'px viewport height, over chrome_max_fraction_phone (' + round1(a.chromeMax * 100) + '%)');
      }
    }

    return { problems: problems, notes: notes, broken: null };
  }

  return {
    collectFacts: collectFacts,
    probe: probe
  };
})
