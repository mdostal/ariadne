// The demo host's frame script (src/motion/demo-host.ts, story motion-offer-page). A classic script linked in the
// embed view's <head>, so it runs before the catalogue's own module scripts.
//
// - Autoplay is off: an IntersectionObserver on the viewport (the kit's whenVisible) never fires in the frame, so
//   nothing moves until Play or the demo's own trigger. Observers with their own root (a stage that scrolls) work.
//   Transitions are off until the frame has reported, so a value a demo's setup changes does not move on load.
// - Theme: with ?theme=light|dark the host has set the stage already; without it the stage follows the frame's
//   prefers-color-scheme (the offer page's scheme), live.
// - Reduced motion (<html data-motion="reduce"> or the system setting): the demo shows its end state, once loaded:
//     played  the option has play(): it is run once (the kit goes straight to its end state), with focus() a no-op and
//             showModal() opening the dialog without a modal trap, both restored when play() settles;
//     forced  a hover or focus option without play(): every :hover, :focus, :focus-visible and :focus-within rule of
//             the page's stylesheets is copied onto [data-mk-end], out of its (hover: hover) / (pointer: fine)
//             wrapper (so phones get it too) and leaving out rules inside (prefers-reduced-motion: no-preference),
//             where the movement lives; the stage's target and its ancestors in the stage carry data-mk-end;
//     rest    anything else (press, change, scroll, a private demo): its resting state.
// - It tells the offer page once, with postMessage to the parent:
//     { type: 'ariadne-demo', id, endState: 'played' | 'forced' | 'rest' | 'moving', hasPlay }
//   ('moving': motion is allowed and the demo waits for Play). It posts nothing when the catalogue never got ready,
//   so the page shows that the demo did not load.
(() => {
  'use strict';
  const root = document.documentElement;
  const publicId = root.getAttribute('data-ariadne-option');
  const privateId = root.getAttribute('data-ariadne-private');
  const id = publicId || privateId;
  if (!id) return;

  // ---- autoplay off ----
  const NativeIO = window.IntersectionObserver;
  if (typeof NativeIO === 'function') {
    const Quiet = function IntersectionObserver(callback, options) {
      if (options && options.root) return new NativeIO(callback, options);
      return { root: null, rootMargin: '0px', thresholds: [0], observe() {}, unobserve() {}, disconnect() {}, takeRecords: () => [] };
    };
    Quiet.prototype = NativeIO.prototype;
    window.IntersectionObserver = Quiet;
  }

  // Still while the demos set up: a demo whose setup changes a value (a counter's first roll, a toast stack's first
  // layout) would otherwise run that transition on load. Removed once the frame has reported.
  const still = document.createElement('style');
  still.textContent = '*, *::before, *::after { transition: none !important; }';
  document.head.append(still);

  // ---- theme ----
  const asked = new URLSearchParams(location.search).get('theme');
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const applyTheme = () => {
    const isDark = asked === 'dark' || (asked !== 'light' && dark.matches);
    root.style.colorScheme = isDark ? 'dark' : 'light';
    if (asked) return;
    for (const stage of document.querySelectorAll('[data-cat-stage]')) {
      if (isDark) stage.setAttribute('data-cat-theme', 'dark');
      else stage.removeAttribute('data-cat-theme');
    }
  };
  if (!asked) dark.addEventListener('change', applyTheme);

  const reduce = () => root.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const post = (endState, hasPlay) => {
    still.remove();
    root.setAttribute('data-ariadne-end', endState);
    parent.postMessage({ type: 'ariadne-demo', id, endState, hasPlay }, '*');
  };
  // Two frames, or 100 ms: Chromium runs no requestAnimationFrame in a cross-origin frame that is out of view, and a
  // frame below the fold must still report.
  const frames = () =>
    new Promise((r) => {
      requestAnimationFrame(() => requestAnimationFrame(r));
      setTimeout(r, 100);
    });

  // ---- forced end state ----
  const PSEUDO = /:(?:hover|focus-visible|focus-within|focus)(?![\w-])/g;
  const HOVER_ONLY = /^\(\s*(?:any-)?(?:hover\s*:\s*hover|pointer\s*:\s*fine)\s*\)$/i;

  /** A media condition without its hover / fine-pointer parts: '' when nothing else is left. */
  const withoutHover = (cond) => {
    if (/,|\bor\b|\bnot\b/i.test(cond)) return cond.split(',').every((c) => c.trim().split(/\s+and\s+/i).every((p) => HOVER_ONLY.test(p.trim()))) ? '' : cond;
    return cond.split(/\s+and\s+/i).map((p) => p.trim()).filter((p) => p && !HOVER_ONLY.test(p)).join(' and ');
  };

  /** A selector without its pseudo-elements, for matching against elements. */
  const bare = (s) => s.replace(/::?(?:before|after|marker|placeholder|selection|first-line|first-letter)\b/g, '');

  /** A selector list split at its top-level commas. */
  const selectors = (list) => {
    const out = [];
    let depth = 0;
    let at = 0;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (c === ',' && depth === 0) {
        out.push(list.slice(at, i).trim());
        at = i + 1;
      }
    }
    out.push(list.slice(at).trim());
    return out.filter(Boolean);
  };

  /** The copied rules, each with its kept wrappers ('@media …', '@supports …', '@layer …'). */
  const collect = (rules, wrappers, out) => {
    for (const r of rules) {
      if (r instanceof CSSStyleRule) {
        // A bare pseudo-class (the page's own `:focus-visible { outline }`) is not the option's end state: left out.
        const moved = selectors(r.selectorText).filter((s) => s.match(PSEUDO)).map((s) => s.replace(PSEUDO, '[data-mk-end]'))
          .filter((s) => bare(s).replace(/^\*/, '').trim() !== '[data-mk-end]');
        if (moved.length && r.style.cssText) out.push({ sel: moved, text: `${moved.join(', ')} { ${r.style.cssText} }`, wrappers });
      } else if (r instanceof CSSMediaRule) {
        const cond = r.conditionText || r.media.mediaText;
        if (/prefers-reduced-motion\s*:\s*no-preference/i.test(cond)) continue;
        const kept = withoutHover(cond);
        collect(r.cssRules, kept ? [...wrappers, `@media ${kept}`] : wrappers, out);
      } else if (typeof CSSSupportsRule === 'function' && r instanceof CSSSupportsRule) {
        collect(r.cssRules, [...wrappers, `@supports ${r.conditionText}`], out);
      } else if (typeof CSSLayerBlockRule === 'function' && r instanceof CSSLayerBlockRule) {
        collect(r.cssRules, [...wrappers, `@layer ${r.name}`], out);
      }
    }
  };

  const forceEnd = (stage) => {
    const target = stage.querySelector('[data-cat-target]') || stage.firstElementChild;
    if (!target) return false;
    const rules = [];
    for (const sheet of document.styleSheets) {
      let list;
      try {
        list = sheet.cssRules;
      } catch {
        continue;
      }
      collect(list, [], rules);
    }
    const marked = [];
    // The target and its ancestors inside the stage: where :hover and :focus-within would hold on a real hover.
    for (let el = target; el && el !== stage; el = el.parentElement) {
      el.setAttribute('data-mk-end', '');
      marked.push(el);
    }
    const applies = rules.some((r) => r.sel.some((s) => {
      try {
        return stage.matches(bare(s)) || stage.querySelector(bare(s)) !== null;
      } catch {
        return false;
      }
    }));
    if (!applies) {
      for (const el of marked) el.removeAttribute('data-mk-end');
      return false;
    }
    const css = rules.map((r) => r.wrappers.reduceRight((inner, w) => `${w} { ${inner} }`, r.text));
    // The end state appears at once: no transition on the marked elements while it is forced.
    css.push('[data-mk-end], [data-mk-end]::before, [data-mk-end]::after { transition: none !important; }');
    const style = document.createElement('style');
    style.setAttribute('data-ariadne-end-state', '');
    style.textContent = css.join('\n');
    document.head.append(style);
    return true;
  };

  // ---- played end state ----
  const playQuietly = async (cat) => {
    const focus = HTMLElement.prototype.focus;
    const svgFocus = typeof SVGElement === 'function' ? SVGElement.prototype.focus : undefined;
    const showModal = typeof HTMLDialogElement === 'function' ? HTMLDialogElement.prototype.showModal : undefined;
    HTMLElement.prototype.focus = function () {};
    if (svgFocus) SVGElement.prototype.focus = function () {};
    if (showModal) HTMLDialogElement.prototype.showModal = function () { this.show(); };
    try {
      await Promise.race([Promise.resolve(cat.play(id)).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
    } finally {
      HTMLElement.prototype.focus = focus;
      if (svgFocus) SVGElement.prototype.focus = svgFocus;
      if (showModal) HTMLDialogElement.prototype.showModal = showModal;
    }
  };

  const settle = async () => {
    applyTheme();
    if (privateId) {
      await frames();
      post(reduce() ? 'rest' : 'moving', false);
      return;
    }
    const cat = window.catalogue;
    if (!cat || cat.ready !== true) return;
    const hasPlay = typeof cat.hasPlay === 'function' && cat.hasPlay(id) === true;
    if (!reduce()) {
      await frames();
      post('moving', hasPlay);
      return;
    }
    const stage = document.querySelector(`[data-cat-stage="${CSS.escape(id)}"]`);
    if (hasPlay) {
      await playQuietly(cat);
      await frames();
      post('played', true);
      return;
    }
    const trigger = (stage && stage.getAttribute('data-cat-trigger')) || '';
    const forced = stage !== null && /\b(?:hover|focus)\b/.test(trigger) && forceEnd(stage);
    await frames();
    post(forced ? 'forced' : 'rest', false);
  };

  // Deferred and module scripts have run by DOMContentLoaded; a module still loading is waited for until load.
  let done = false;
  const once = () => {
    if (done || (!privateId && !(window.catalogue && window.catalogue.ready === true))) return;
    done = true;
    settle();
  };
  document.addEventListener('DOMContentLoaded', once);
  window.addEventListener('load', once);
})();
