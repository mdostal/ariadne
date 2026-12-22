// Copied from dostal-tools motion-kit (MIT) at 7162ca9: https://github.com/mdostal/dostal-tools/tree/main/motion-kit
// Copy it again rather than editing it here.
// motion-kit.js: named UI transitions as small, dependency-free functions. MIT, (c) 2026 Mathew Dostal.
//
// Load motion-kit.css next to it. Each function works on plain DOM, so it fits a static page, React
// (call it from an effect or an event handler) or anything else.
//
// The rules every effect follows:
// - It has a still end state, and under prefers-reduced-motion (or <html data-motion="reduce">) it goes
//   straight there. Nothing a user needs is only in the motion.
// - It does not shift the layout around it: sizes are reserved before anything moves.
// - Text that moves is kept readable for screen readers (a hidden copy, or no change to the DOM text).
// - Controls stay real controls: buttons, keyboard paths and live announcements are part of the effect.

const REDUCE = '(prefers-reduced-motion: reduce)';

/** True when motion should be skipped: the user's setting, or <html data-motion="reduce">. */
export function reducedMotion() {
  const forced = document.documentElement.dataset.motion;
  if (forced === 'reduce') return true;
  if (forced === 'full') return false;
  return typeof matchMedia === 'function' && matchMedia(REDUCE).matches;
}

/** Run `fn` once, the first time `el` is on screen (at once where IntersectionObserver is missing). */
export function whenVisible(el, fn, { threshold = 0.4 } = {}) {
  if (typeof IntersectionObserver !== 'function') {
    fn();
    return () => {};
  }
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      fn();
    },
    { threshold },
  );
  io.observe(el);
  return () => io.disconnect();
}

const span = (cls) => {
  const s = document.createElement('span');
  if (cls) s.className = cls;
  return s;
};

// ---------------------------------------------------------------------------------------------------
// Dark-mode wipe: the new theme spreads from the toggle like ink.
// ---------------------------------------------------------------------------------------------------

function wipeOrigin(from) {
  if (from && typeof from.x === 'number' && typeof from.y === 'number' && !('nodeType' in from)) return from;
  // A pointer click carries its position; a keyboard "click" reports 0,0, so use the control instead.
  if (from && 'clientX' in from && (from.clientX || from.clientY)) return { x: from.clientX, y: from.clientY };
  const el = from?.currentTarget ?? from?.target ?? from;
  if (el && typeof el.getBoundingClientRect === 'function') {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return { x: innerWidth / 2, y: 0 };
}

/**
 * Change the theme with a circular reveal from `from` (a click event, an element or {x, y}).
 * `apply` makes the change (sets a class or attribute). Without View Transitions, or under reduced
 * motion, `apply` runs and the theme just changes. Resolves when the reveal has finished.
 */
export function themeWipe(apply, { from, duration = 560, easing = 'cubic-bezier(0.65, 0, 0.35, 1)' } = {}) {
  if (reducedMotion() || typeof document.startViewTransition !== 'function') {
    apply();
    return Promise.resolve();
  }
  const { x, y } = wipeOrigin(from);
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const root = document.documentElement;
  root.classList.add('mk-wiping');
  const t = document.startViewTransition(apply);
  t.ready
    .then(() =>
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
        { duration, easing, pseudoElement: '::view-transition-new(root)' },
      ),
    )
    .catch(() => {});
  return t.finished.catch(() => {}).finally(() => root.classList.remove('mk-wiping'));
}

// ---------------------------------------------------------------------------------------------------
// Number odometer: digits roll to a new value.
// ---------------------------------------------------------------------------------------------------

const isDigit = (c) => c >= '0' && c <= '9';
const BLANK = '-1'; // the empty cell above 0: where a digit rolls in from and rolls away to

function digitSlot(start) {
  const slot = span('mk-odo-digit');
  const strip = span('mk-odo-strip');
  // The blank cell holds a no-break space so the strip keeps a text baseline: the digits line up with
  // the text around them.
  strip.append(Object.assign(span(), { textContent: '\u00a0' }));
  for (let d = 0; d <= 9; d++) {
    const s = span();
    s.textContent = String(d);
    strip.append(s);
  }
  strip.style.setProperty('--mk-d', start);
  slot.append(strip);
  return slot;
}

/**
 * Show `value` in `el` as rolling digits. Call again with a new value to roll to it. `format` turns a
 * number into the text shown (default: String). `from` sets the value it starts at, without motion, the
 * first time (to show a change: odometer(el, 1, {from: 20})). Digits that a shorter value no longer
 * needs roll away to blank and are then removed; new leading digits roll in from blank. The real text
 * stays in the element for screen readers.
 */
export function odometer(el, value, { format = String, from } = {}) {
  const fmt = (v) => (typeof v === 'number' ? format(v) : String(v));
  let sr = el.querySelector(':scope > .mk-sr');
  let row = el.querySelector(':scope > .mk-odo');
  if (!row) {
    el.textContent = '';
    sr = span('mk-sr');
    row = span('mk-odo');
    row.setAttribute('aria-hidden', 'true');
    el.append(sr, row);
    if (from !== undefined) {
      [...fmt(from)].forEach((c) => {
        if (isDigit(c)) row.append(digitSlot(c));
        else row.append(Object.assign(span('mk-odo-sep'), { textContent: c }));
      });
    }
  }
  const text = fmt(value);
  sr.textContent = text;
  const chars = [...text];
  const slots = [...row.children].filter((s) => !s.classList.contains('is-leaving'));
  const same = slots.length === chars.length && slots.every((s, i) => isDigit(chars[i]) === s.classList.contains('mk-odo-digit'));
  let leaving = [];
  if (!same) {
    // A new shape: rebuild, lining digits up from the right so units stay units.
    const old = slots.map((s) => (s.classList.contains('mk-odo-digit') ? s.firstChild.style.getPropertyValue('--mk-d') : null));
    row.textContent = '';
    const extra = old.length - chars.length;
    for (let k = 0; k < extra; k++) {
      if (old[k] === null) continue; // a separator just goes
      const slot = digitSlot(old[k]);
      slot.classList.add('is-leaving');
      leaving.push(slot);
      row.append(slot);
    }
    chars.forEach((c, i) => {
      if (!isDigit(c)) {
        row.append(Object.assign(span('mk-odo-sep'), { textContent: c }));
        return;
      }
      const prev = old[old.length - (chars.length - i)];
      row.append(digitSlot(prev ?? BLANK));
    });
    void row.offsetWidth; // commit the start positions so the roll animates from them
  }
  const kids = [...row.children];
  const n = kids.length;
  let c = chars.length - 1;
  for (let i = n - 1; i >= 0; i--) {
    const slot = kids[i];
    const strip = slot.firstChild;
    if (slot.classList.contains('is-leaving')) strip.style.setProperty('--mk-d', BLANK);
    else if (slot.classList.contains('mk-odo-digit')) strip.style.setProperty('--mk-d', chars[c]);
    if (slot.classList.contains('mk-odo-digit')) strip.style.setProperty('--mk-i', String(n - 1 - i));
    if (!slot.classList.contains('is-leaving')) c--;
  }
  if (leaving.length) {
    const drop = () => leaving.forEach((s) => s.remove());
    if (reducedMotion()) drop();
    else setTimeout(drop, 700 + 40 * n);
  }
}

// ---------------------------------------------------------------------------------------------------
// Text decode: letters scramble, then resolve left to right.
// ---------------------------------------------------------------------------------------------------

const DECODE_SET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789#%&*+=<>/';

/**
 * Scramble the text in `el` and resolve it, left to right, over `duration` ms. The real letters stay in
 * place (transparent) under the scrambled ones, so the line never reflows and screen readers read the
 * real text. Child elements and their listeners are kept. Resolves when the text is whole again.
 */
export function textDecode(el, { duration = 900, charset = DECODE_SET, fps = 24 } = {}) {
  if (reducedMotion() || el.dataset.mkDecoding) return Promise.resolve();
  el.dataset.mkDecoding = '1';
  el.style.setProperty('--mk-decode-ink', getComputedStyle(el).color);

  const runs = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data.trim()) runs.push(n);
  const chars = [];
  const swaps = runs.map((node) => {
    const parts = [];
    const frag = document.createDocumentFragment();
    for (const c of node.data) {
      if (/\s/.test(c)) {
        const t = document.createTextNode(c);
        parts.push(t);
        frag.append(t);
        continue;
      }
      const s = span('mk-decode-ch is-scrambled');
      s.textContent = c;
      parts.push(s);
      chars.push(s);
      frag.append(s);
    }
    node.replaceWith(frag);
    return { node, parts };
  });

  const pick = () => charset[(Math.random() * charset.length) | 0];
  const n = chars.length;
  // Char i settles at a time spread over the run, with a short scramble before the first settles.
  const settleAt = chars.map((_, i) => duration * (0.25 + (0.75 * (i + 1)) / n));
  const frame = 1000 / fps;

  return new Promise((resolve) => {
    let start = 0;
    let last = -Infinity;
    const tick = (now) => {
      if (!start) start = now;
      const t = now - start;
      const redraw = now - last >= frame;
      if (redraw) last = now;
      let open = 0;
      for (let i = 0; i < n; i++) {
        const s = chars[i];
        if (!s.classList.contains('is-scrambled')) continue;
        if (t >= settleAt[i]) s.classList.remove('is-scrambled');
        else {
          open++;
          if (redraw) s.dataset.g = pick();
        }
      }
      if (open) {
        requestAnimationFrame(tick);
        return;
      }
      // Put the original text nodes back, exactly as they were.
      for (const { node, parts } of swaps) {
        parts[0].before(node);
        for (const p of parts) p.remove();
      }
      el.style.removeProperty('--mk-decode-ink');
      delete el.dataset.mkDecoding;
      resolve();
    };
    requestAnimationFrame(tick);
  });
}

// ---------------------------------------------------------------------------------------------------
// Checkmark draw: a ring settles and the tick draws itself.
// ---------------------------------------------------------------------------------------------------

const SVG = 'http://www.w3.org/2000/svg';

/** A checkmark SVG, undrawn. Pass `label` for a meaningful icon; without it the icon is decorative. */
export function checkmark({ label } = {}) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'mk-check');
  svg.setAttribute('viewBox', '0 0 24 24');
  if (label) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', label);
  } else svg.setAttribute('aria-hidden', 'true');
  const c = document.createElementNS(SVG, 'circle');
  c.setAttribute('cx', '12');
  c.setAttribute('cy', '12');
  c.setAttribute('r', '10.5');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', 'M7 12.5l3.2 3.2L17 9');
  p.setAttribute('pathLength', '24');
  svg.append(c, p);
  return svg;
}

/** Draw a checkmark made by checkmark() (or any .mk-check with a 24-unit path). */
export function drawCheck(svg) {
  void svg.getBoundingClientRect();
  requestAnimationFrame(() => svg.classList.add('is-drawn'));
}

// ---------------------------------------------------------------------------------------------------
// Toast stack: toasts compress into a pile and fan out on hover or focus.
// ---------------------------------------------------------------------------------------------------

/**
 * Turn `container` into a toast region. Returns { push(message, {timeout}), dismiss(toast), clear() }.
 * Toasts are announced politely, carry a dismiss button and pause their timers while the stack is
 * hovered or focused. Add the class `is-inline` to the container to keep it in the page flow.
 */
export function toastStack(container, { max = 4, timeout = 5000, gap = 8 } = {}) {
  container.classList.add('mk-toasts');
  container.setAttribute('role', 'region');
  if (!container.hasAttribute('aria-label')) container.setAttribute('aria-label', 'Notifications');
  container.setAttribute('aria-live', 'polite');
  container.setAttribute('aria-relevant', 'additions');
  const toasts = [];
  let paused = false;

  const layout = () => {
    let y = 0;
    const newestFirst = [...toasts].reverse();
    newestFirst.forEach((t, n) => {
      t.el.style.setProperty('--mk-n', String(n));
      t.el.style.setProperty('--mk-y', `${y}px`);
      t.el.classList.toggle('is-hidden-in-pile', n >= max);
      y += t.el.offsetHeight + gap;
    });
  };

  const arm = (t) => {
    clearTimeout(t.timer);
    if (t.timeout > 0 && !paused) t.timer = setTimeout(() => dismiss(t.el), t.timeout);
  };

  function dismiss(el) {
    const i = toasts.findIndex((t) => t.el === el);
    if (i < 0) return;
    const [t] = toasts.splice(i, 1);
    clearTimeout(t.timer);
    const hadFocus = el.contains(document.activeElement);
    el.classList.add('is-leaving');
    const done = () => el.remove();
    if (reducedMotion()) done();
    else setTimeout(done, 320);
    layout();
    if (hadFocus) (toasts.at(-1)?.el.querySelector('button') ?? container).focus?.();
  }

  function push(message, { timeout: ms = timeout } = {}) {
    const el = document.createElement('div');
    el.className = 'mk-toast is-entering';
    const p = document.createElement('p');
    p.textContent = message;
    const close = document.createElement('button');
    close.type = 'button';
    close.setAttribute('aria-label', 'Dismiss notification');
    close.textContent = '×';
    close.addEventListener('click', () => dismiss(el));
    el.append(p, close);
    container.append(el);
    const t = { el, timeout: ms, timer: 0 };
    toasts.push(t);
    layout();
    void el.offsetWidth;
    el.classList.remove('is-entering');
    arm(t);
    return el;
  }

  const pause = () => {
    paused = true;
    toasts.forEach((t) => clearTimeout(t.timer));
  };
  const resume = () => {
    if (container.matches(':hover') || container.contains(document.activeElement)) return;
    paused = false;
    toasts.forEach(arm);
  };
  container.addEventListener('pointerenter', pause);
  container.addEventListener('pointerleave', resume);
  container.addEventListener('focusin', pause);
  container.addEventListener('focusout', () => setTimeout(resume, 0));

  return { push, dismiss, clear: () => [...toasts].forEach((t) => dismiss(t.el)) };
}

// ---------------------------------------------------------------------------------------------------
// Delete collapse: the row slides out, then the space closes.
// ---------------------------------------------------------------------------------------------------

/** Remove `el` with a slide-out and a height collapse. Resolves once it is out of the DOM. */
export async function deleteCollapse(el, { duration = 340 } = {}) {
  if (reducedMotion() || typeof el.animate !== 'function') {
    el.remove();
    return;
  }
  const h = el.getBoundingClientRect().height;
  const cs = getComputedStyle(el);
  const full = { height: `${h}px`, marginTop: cs.marginTop, marginBottom: cs.marginBottom, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom };
  const none = { height: '0px', marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px' };
  const out = 'translateX(-6%) scale(0.98)';
  el.style.overflow = 'hidden';
  const a = el.animate(
    [
      { ...full, opacity: 1, transform: 'none' },
      { ...full, opacity: 0, transform: out, offset: 0.45 },
      { ...none, opacity: 0, transform: out },
    ],
    { duration, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', fill: 'forwards' },
  );
  await a.finished.catch(() => {});
  el.remove();
}

// ---------------------------------------------------------------------------------------------------
// Drag lift: a grabbed card lifts, its shadow grows, and the list parts to make room.
// ---------------------------------------------------------------------------------------------------

function flip(items, change, duration) {
  const first = new Map(items.map((el) => [el, el.getBoundingClientRect().top]));
  change();
  if (reducedMotion()) return;
  for (const el of items) {
    const dy = first.get(el) - el.getBoundingClientRect().top;
    if (Math.abs(dy) < 0.5 || typeof el.animate !== 'function') continue;
    el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
  }
}

/**
 * Make the <ul>/<ol> `list` reorderable by pointer and keyboard. Each <li> is dragged by an element with
 * [data-mk-handle] (a <button> is best), or by the <li> itself. Keyboard: Space or Enter picks a card
 * up, the arrow keys move it, Space or Enter drops it, Escape puts it back. Moves are announced.
 * Fires `mk-reorder` on the list with { item, from, to } after each drop.
 */
export function dragLift(list, { duration = 260 } = {}) {
  list.classList.add('mk-sortable');
  const live = span('mk-sr');
  live.setAttribute('aria-live', 'assertive');
  list.after(live);
  const items = () => [...list.children];
  const say = (msg) => {
    live.textContent = '';
    requestAnimationFrame(() => (live.textContent = msg));
  };
  const nameOf = (li) => li.dataset.mkLabel || li.textContent.trim().replace(/\s+/g, ' ').slice(0, 60);
  const gapOf = () => parseFloat(getComputedStyle(list).rowGap) || 0;
  const handleOf = (li) => li.querySelector('[data-mk-handle]') || li;

  for (const li of items()) {
    const h = handleOf(li);
    if (!h.hasAttribute('aria-roledescription')) h.setAttribute('aria-roledescription', 'sortable item');
    if (!h.hasAttribute('aria-label') && h !== li) h.setAttribute('aria-label', `Reorder ${nameOf(li)}`);
    if (h === li && !li.hasAttribute('tabindex')) li.tabIndex = 0;
  }

  const finish = (li, from) => {
    const to = items().indexOf(li);
    if (to !== from) list.dispatchEvent(new CustomEvent('mk-reorder', { detail: { item: li, from, to } }));
    return to;
  };

  // Pointer.
  let drag = null;
  list.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const h = list.querySelector('[data-mk-handle]') ? e.target.closest('[data-mk-handle]') : e.target.closest('li');
    const li = h?.closest('li');
    if (!li || li.parentElement !== list) return;
    e.preventDefault();
    const all = items();
    const rect = li.getBoundingClientRect();
    drag = { li, from: all.indexOf(li), to: all.indexOf(li), y0: e.clientY, rect, step: rect.height + gapOf(), mids: all.map((x) => { const r = x.getBoundingClientRect(); return r.top + r.height / 2; }) };
    h.setPointerCapture?.(e.pointerId);
    li.classList.add('is-lifted');
  });
  list.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.y0;
    drag.li.style.setProperty('--mk-dy', `${dy}px`);
    const centre = drag.rect.top + drag.rect.height / 2 + dy;
    let to = drag.from;
    drag.mids.forEach((m, j) => {
      if (j > drag.from && centre > m) to = j;
      if (j < drag.from && centre < m && to === drag.from) to = j;
    });
    for (const [j, el] of items().entries()) {
      if (el === drag.li) continue;
      let part = 0;
      if (j > drag.from && j <= to) part = -drag.step;
      if (j < drag.from && j >= to) part = drag.step;
      el.classList.toggle('is-parting', part !== 0);
      el.style.setProperty('--mk-part', `${part}px`);
    }
    drag.to = to;
  });
  const drop = () => {
    if (!drag) return;
    const { li, from, to } = drag;
    drag = null;
    const all = items();
    flip(all, () => {
      for (const el of all) {
        el.classList.remove('is-parting', 'is-lifted');
        el.style.removeProperty('--mk-part');
        el.style.removeProperty('--mk-dy');
      }
      const ref = all.filter((x) => x !== li)[to] ?? null;
      list.insertBefore(li, ref);
    }, duration);
    const at = finish(li, from);
    say(`${nameOf(li)} dropped at position ${at + 1} of ${all.length}.`);
  };
  list.addEventListener('pointerup', drop);
  list.addEventListener('pointercancel', drop);

  // Keyboard. Moving a focused card out of and back into the list blurs it; `moving` tells the focusout
  // handler below that this is our own move, not the user leaving the list.
  let held = null;
  let moving = false;
  list.addEventListener('keydown', (e) => {
    const h = e.target.closest('[data-mk-handle]') || e.target.closest('li');
    const li = h?.closest('li');
    if (!li || li.parentElement !== list) return;
    const all = items();
    const i = all.indexOf(li);
    const move = (j) => {
      moving = true;
      flip(all, () => list.insertBefore(li, j > i ? all[j].nextSibling : all[j]), duration);
      handleOf(li).focus();
      moving = false;
      say(`${nameOf(li)}, position ${j + 1} of ${all.length}.`);
    };
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!held) {
        held = { li, from: i };
        li.classList.add('is-lifted', 'is-kbd');
        say(`${nameOf(li)} picked up, position ${i + 1} of ${all.length}. Use the arrow keys to move it, Space to drop it, Escape to cancel.`);
      } else {
        li.classList.remove('is-lifted', 'is-kbd');
        const at = finish(li, held.from);
        held = null;
        say(`${nameOf(li)} dropped at position ${at + 1} of ${all.length}.`);
      }
    } else if (held && held.li === li && (e.key === 'ArrowUp' || e.key === 'ArrowLeft') && i > 0) {
      e.preventDefault();
      move(i - 1);
    } else if (held && held.li === li && (e.key === 'ArrowDown' || e.key === 'ArrowRight') && i < all.length - 1) {
      e.preventDefault();
      move(i + 1);
    } else if (held && e.key === 'Escape') {
      e.preventDefault();
      const back = held.from;
      held = null;
      moving = true;
      flip(all, () => list.insertBefore(li, all.filter((x) => x !== li)[back] ?? null), duration);
      li.classList.remove('is-lifted', 'is-kbd');
      handleOf(li).focus();
      moving = false;
      say(`Cancelled. ${nameOf(li)} is back at position ${back + 1} of ${all.length}.`);
    }
  });
  list.addEventListener('focusout', (e) => {
    if (held && !moving && !list.contains(e.relatedTarget)) {
      held.li.classList.remove('is-lifted', 'is-kbd');
      finish(held.li, held.from);
      held = null;
    }
  });
}

// ---------------------------------------------------------------------------------------------------
// Avatar fan-out: a stacked group spreads out on hover or focus.
// ---------------------------------------------------------------------------------------------------

/**
 * Make the children of `group` a stack that fans out on hover, focus, or the class `is-open`. Set
 * --mk-fan-anchor: 0.5 on the group to keep the closed stack centred in its box (default: at the start).
 */
export function avatarFan(group) {
  group.classList.add('mk-fan');
  group.style.setProperty('--mk-n', String(group.children.length));
  [...group.children].forEach((c, i) => c.style.setProperty('--mk-i', String(i)));
}

// ---------------------------------------------------------------------------------------------------
// Swipe actions: swipe a row to reveal its actions.
// ---------------------------------------------------------------------------------------------------

/**
 * `row` holds a .mk-swipe-content and, after it, a .mk-swipe-actions with real buttons. Swiping left
 * (touch, pen or mouse) reveals the actions; tabbing to an action reveals them too, and Escape closes.
 * Returns { open(), close() }.
 */
export function swipeActions(row, { threshold = 0.4 } = {}) {
  row.classList.add('mk-swipe');
  const content = row.querySelector('.mk-swipe-content');
  const actions = row.querySelector('.mk-swipe-actions');
  const width = () => actions.offsetWidth;
  const set = (x) => row.style.setProperty('--mk-x', `${x}px`);
  let isOpen = false;
  const open = () => {
    isOpen = true;
    set(-width());
  };
  const close = () => {
    isOpen = false;
    set(0);
  };

  let g = null;
  content.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    g = { x0: e.clientX, y0: e.clientY, base: isOpen ? -width() : 0, live: false, id: e.pointerId, x: 0 };
  });
  content.addEventListener('pointermove', (e) => {
    if (!g) return;
    const dx = e.clientX - g.x0;
    const dy = e.clientY - g.y0;
    if (!g.live) {
      if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(dy)) return;
      g.live = true;
      row.classList.add('is-dragging');
      content.setPointerCapture?.(g.id);
    }
    const w = width();
    let x = g.base + dx;
    if (x > 0) x = 0;
    if (x < -w) x = -w - (Math.min(-w - x, w) * 0.25); // a little give past the end
    g.x = x;
    set(x);
  });
  const end = () => {
    if (!g) return;
    const { live, x } = g;
    g = null;
    if (!live) return;
    row.classList.remove('is-dragging');
    if (x < -width() * threshold) open();
    else close();
    // A drag is not a click on the content.
    content.addEventListener('click', (ev) => ev.stopPropagation(), { capture: true, once: true });
  };
  content.addEventListener('pointerup', end);
  content.addEventListener('pointercancel', end);
  actions.addEventListener('focusin', open);
  row.addEventListener('focusout', (e) => {
    if (!row.contains(e.relatedTarget)) close();
  });
  row.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen) {
      close();
      if (actions.contains(document.activeElement)) (content.querySelector('a, button, [tabindex]') || content).focus?.();
    }
  });
  return { open, close };
}

// ---------------------------------------------------------------------------------------------------
// Carousel depth: side cards shrink and blur; the centred one is sharp.
// ---------------------------------------------------------------------------------------------------

/**
 * Make `track` a scroll-snapping carousel whose off-centre cards shrink, fade and blur. The arrow keys
 * move it when it has focus. Returns { next(), prev(), update() }.
 */
export function carouselDepth(track) {
  track.classList.add('mk-depth');
  if (!track.hasAttribute('tabindex')) track.tabIndex = 0;
  const cards = () => [...track.children];
  const step = () => (cards()[0]?.offsetWidth ?? 0) + (parseFloat(getComputedStyle(track).columnGap) || 0);
  let raf = 0;
  const update = () => {
    raf = 0;
    const box = track.getBoundingClientRect();
    const mid = box.left + box.width / 2;
    const unit = step() || 1;
    for (const c of cards()) {
      const r = c.getBoundingClientRect();
      const d = Math.abs(r.left + r.width / 2 - mid) / unit;
      c.style.setProperty('--mk-dist', d.toFixed(3));
      c.toggleAttribute('data-mk-centre', d < 0.5);
    }
  };
  track.addEventListener('scroll', () => (raf ||= requestAnimationFrame(update)), { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => (raf ||= requestAnimationFrame(update))).observe(track);
  const go = (dir) => track.scrollBy({ left: dir * step(), behavior: reducedMotion() ? 'auto' : 'smooth' });
  track.addEventListener('keydown', (e) => {
    if (e.target !== track) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      go(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      go(-1);
    }
  });
  update();
  return { next: () => go(1), prev: () => go(-1), update };
}

// ---------- image viewer ----------

/** A damped spring (damping 0.7) as a CSS linear() easing: about 5 % overshoot. Same as --mk-spring-soft. */
const SPRING_SOFT = 'linear(0, 0.111 4%, 0.339 8%, 0.577 12%, 0.772 17%, 0.91 21%, 0.993 25%, 1.033 29%, 1.046 33%, 1.043 38%, 1.033 42%, 1.022 46%, 1.012 50%, 1.005 54%, 1.001 58%, 1)';

const IMAGE_HREF = /\.(png|jpe?g|webp|gif|avif|svg)(?:[?#].*)?$/i;
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  for (const k of kids) n.append(k);
  return n;
};

/**
 * Image viewer: links that open an image (`<a href="x.webp"><img …></a>`) open it in a modal viewer on
 * the same page instead of leaving it. The picture grows out of the thumbnail you clicked and shrinks
 * back into it (`open: 'zoom'`, the default), lands with a soft spring (`open: 'spring'`, about 5 %
 * overshoot over 520 ms) or fades in place (`open: 'fade'`); a link's data-mk-open overrides it. Arrow keys, the ‹ ›
 * buttons and a sideways swipe move through every such link in `root`; Esc, ✕ or a click outside the
 * picture closes it, and focus goes back to the link. Clicking a picture larger than the screen shows it
 * at full size, scrollable. The link stays a link: ctrl/cmd/shift/middle-click still open the file,
 * and "Open original" in the viewer does too. The caption is the link's data-mk-caption, else the
 * figure's figcaption, else the image's alt. Under reduced motion it opens and closes at once.
 * Returns { open(index), close(), destroy() }.
 */
export function imageViewer(root = document, { selector = 'a[href]', open: style = 'zoom', label = 'Image viewer' } = {}) {
  const links = () => [...root.querySelectorAll(selector)].filter((a) => a.querySelector('img') && IMAGE_HREF.test(a.getAttribute('href') || ''));
  const img = el('img', { className: 'mk-v-img', alt: '', decoding: 'async' });
  const count = el('span', { className: 'mk-v-count' });
  count.setAttribute('aria-live', 'polite');
  const orig = el('a', { className: 'mk-v-orig', textContent: 'Open original', target: '_blank', rel: 'noopener' });
  const close = el('button', { className: 'mk-v-btn mk-v-close', type: 'button', textContent: '✕' });
  close.setAttribute('aria-label', 'Close');
  close.autofocus = true; // the dialog opens with focus on Close, not on "Open original"
  const prev = el('button', { className: 'mk-v-btn mk-v-prev', type: 'button', textContent: '‹' });
  prev.setAttribute('aria-label', 'Previous image');
  const next = el('button', { className: 'mk-v-btn mk-v-next', type: 'button', textContent: '›' });
  next.setAttribute('aria-label', 'Next image');
  const stage = el('div', { className: 'mk-v-stage' }, img, prev, next);
  const cap = el('p', { className: 'mk-v-cap' });
  const bd = el('div', { className: 'mk-v-bd' });
  const bar = el('div', { className: 'mk-v-bar' }, count, el('span', { className: 'mk-v-tools' }, orig, close));
  const dlg = el('dialog', { className: 'mk-viewer' }, bd, el('div', { className: 'mk-v-panel' }, bar, stage, cap));
  dlg.setAttribute('aria-label', label);
  document.body.append(dlg);

  const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
  let list = [], i = 0, closing = false, natural = { w: 0, h: 0 };
  const thumbOf = (a) => a.querySelector('img');
  // A link may choose its own opening with data-mk-open="zoom" | "spring" | "fade".
  const modeOf = (a) => a.dataset.mkOpen || style;
  const visible = (r) => r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  const sizeOf = (a) => {
    const t = thumbOf(a);
    const same = t.currentSrc && new URL(a.href, location.href).href === new URL(t.currentSrc, location.href).href;
    const w = (same && t.naturalWidth) || +t.getAttribute('width') || t.naturalWidth || 800;
    const h = (same && t.naturalHeight) || +t.getAttribute('height') || t.naturalHeight || 600;
    return { w, h };
  };
  function fit() {
    const s = stage.getBoundingClientRect(), pad = Math.min(24, s.width * 0.04);
    const k = Math.min((s.width - pad * 2) / natural.w, (s.height - pad * 2) / natural.h, 1);
    const w = natural.w * k, h = natural.h * k;
    return { left: s.left + (s.width - w) / 2, top: s.top + (s.height - h) / 2, width: w, height: h, scale: k };
  }
  function place() {
    dlg.classList.remove('mk-v-actual');
    const r = fit();
    Object.assign(img.style, { left: `${r.left - stage.getBoundingClientRect().left}px`, top: `${r.top - stage.getBoundingClientRect().top}px`, width: `${r.width}px`, height: `${r.height}px` });
    img.classList.toggle('mk-v-zoomable', r.scale < 0.999);
    return r;
  }
  function show(k) {
    i = (k + list.length) % list.length;
    const a = list[i], t = thumbOf(a);
    natural = sizeOf(a);
    img.src = a.href;
    img.alt = t.alt || '';
    const fc = a.closest('figure')?.querySelector('figcaption');
    cap.textContent = (a.dataset.mkCaption || fc?.textContent || t.alt || '').trim();
    count.textContent = list.length > 1 ? `${i + 1} of ${list.length}` : '';
    orig.href = a.href;
    prev.hidden = next.hidden = list.length < 2;
    return place();
  }
  // The picture grows out of the thumbnail. A thumbnail far from the centre or much smaller than the
  // picture would make a long, fast flight, so the trip is capped (14 % of the short side of the
  // window, about 125 px on a laptop, and no smaller than 0.6 of full size) and the picture is fully
  // there a quarter of the way in, so the page never shows through it for long.
  const flip = (from, to) => {
    let dx = from.left + from.width / 2 - (to.left + to.width / 2), dy = from.top + from.height / 2 - (to.top + to.height / 2);
    let sx = from.width / to.width, sy = from.height / to.height;
    const max = Math.min(innerWidth, innerHeight) * 0.14, d = Math.hypot(dx, dy), far = d > max || Math.min(sx, sy) < 0.6;
    if (d > max) { dx *= max / d; dy *= max / d; }
    if (far) { sx = Math.max(sx, 0.6); sy = Math.max(sy, 0.6); }
    // transform-origin is 0 0: move the top-left corner so the centre lands where it should.
    const tx = dx + (to.width * (1 - sx)) / 2, ty = dy + (to.height * (1 - sy)) / 2;
    return [
      { transform: `translate(${tx}px, ${ty}px) scale(${sx}, ${sy})`, opacity: far ? 0 : 1, offset: 0 },
      ...(far ? [{ opacity: 1, offset: 0.25 }] : []),
      { transform: 'none', opacity: 1, offset: 1 },
    ];
  };
  function openAt(k) {
    list = links();
    if (!list.length) return;
    dlg.showModal();
    document.documentElement.classList.add('mk-viewer-open');
    const to = show(k);
    if (reducedMotion()) return;
    const from = thumbOf(list[i]).getBoundingClientRect();
    bd.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
    for (const c of [bar, cap, prev, next]) c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, delay: 120, fill: 'backwards' });
    const mode = modeOf(list[i]);
    if (mode !== 'fade' && visible(from)) img.animate(flip(from, to), mode === 'spring' ? { duration: 520, easing: SPRING_SOFT } : { duration: 320, easing: EASE });
    else img.animate([{ opacity: 0, transform: 'scale(0.96)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: EASE });
  }
  async function shut() {
    if (!dlg.open || closing) return;
    closing = true;
    const a = list[i];
    if (!reducedMotion()) {
      dlg.classList.remove('mk-v-actual');
      const to = img.getBoundingClientRect(), from = thumbOf(a).getBoundingClientRect();
      const out = [bd.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, fill: 'forwards' })];
      for (const c of [bar, cap, prev, next]) out.push(c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' }));
      if (modeOf(a) !== 'fade' && visible(from)) out.push(img.animate(flip(from, to).reverse().map((k) => ({ ...k, offset: 1 - k.offset })), { duration: 240, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }));
      else out.push(img.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(0.97)' }], { duration: 150, fill: 'forwards' }));
      await Promise.all(out.map((x) => x.finished.catch(() => {})));
      dlg.close();
      out.forEach((x) => x.cancel());
    } else dlg.close();
    document.documentElement.classList.remove('mk-viewer-open');
    img.removeAttribute('src');
    a.focus({ preventScroll: true });
    closing = false;
  }
  function step(d) {
    if (list.length < 2) return;
    if (reducedMotion()) return void show(i + d);
    img.getAnimations().forEach((x) => x.finish());
    img.animate([{ opacity: 1 }, { opacity: 0, transform: `translateX(${-d * 16}px)` }], { duration: 110, easing: 'ease-in' }).finished.then(() => {
      show(i + d);
      img.animate([{ opacity: 0, transform: `translateX(${d * 16}px)` }, { opacity: 1, transform: 'none' }], { duration: 170, easing: EASE });
    });
  }
  const onClick = (e) => {
    const a = e.target.closest?.(selector);
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const k = links().indexOf(a);
    if (k < 0) return;
    e.preventDefault();
    openAt(k);
  };
  root.addEventListener('click', onClick);
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    shut();
  });
  dlg.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
  });
  close.addEventListener('click', shut);
  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  let swipe = null;
  stage.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse') swipe = { x: e.clientX, y: e.clientY, moved: false };
  });
  stage.addEventListener('pointermove', (e) => {
    if (swipe && Math.abs(e.clientX - swipe.x) > 10) swipe.moved = true;
  });
  stage.addEventListener('pointerup', (e) => {
    if (!swipe) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
    setTimeout(() => (swipe = null), 0);
  });
  stage.addEventListener('click', (e) => {
    if (swipe?.moved) return;
    if (e.target === img) {
      if (!img.classList.contains('mk-v-zoomable') && !dlg.classList.contains('mk-v-actual')) return;
      if (dlg.classList.contains('mk-v-actual')) place();
      else {
        dlg.classList.add('mk-v-actual');
        Object.assign(img.style, { left: '', top: '', width: `${natural.w}px`, height: `${natural.h}px` });
      }
    } else if (e.target === stage) shut();
  });
  addEventListener('resize', () => dlg.open && !dlg.classList.contains('mk-v-actual') && place());
  return {
    open: openAt,
    close: shut,
    destroy() {
      root.removeEventListener('click', onClick);
      dlg.remove();
    },
  };
}

// ---------- navigation line ----------

/**
 * A thin line across the top of the window while a link loads the next page, shown only if the load
 * takes longer than `delay` ms (a fast page shows nothing). It is real: it starts when you click and
 * goes when the page goes, or comes back from the back-forward cache. The delay is a CSS
 * animation-delay, not a timer: a page whose navigation is under way may run no more script. Under
 * reduced motion the line appears, after the same delay, without growing. Same-origin links only;
 * new-tab clicks, downloads, image links and in-page anchors are left alone.
 */
export function navProgress({ delay = 120 } = {}) {
  const line = el('div', { className: 'mk-navline' });
  line.setAttribute('aria-hidden', 'true');
  line.style.setProperty('--mk-navline-delay', `${delay}ms`);
  document.body.append(line);
  const stop = () => line.classList.remove('is-on');
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.target && a.target !== '_self') return;
    if (a.hasAttribute('download')) return;
    const u = new URL(a.href, location.href);
    if (u.origin !== location.origin) return;
    if (u.pathname === location.pathname && u.search === location.search && u.hash) return;
    if (IMAGE_HREF.test(u.pathname)) return;
    stop();
    void line.offsetWidth; // restart the animation if the line was already on
    line.classList.add('is-on');
  });
  addEventListener('pageshow', stop);
  return { stop };
}

// ---------- title morph ----------

/**
 * Title morph between pages: the title of the card you clicked (`links`, its `title` inside) becomes the
 * next page's heading (`heading`), and the rest of the page crossfades; going back, the heading turns
 * into the card again. Other navigations just crossfade (two headings never morph into each other). It names the two elements for a cross-document View Transition, so both pages
 * need `@view-transition { navigation: auto; }` in their CSS and this call in a render-blocking script
 * (a module script in <head> with blocking="render"), or the arriving page misses its pagereveal.
 * Browsers without cross-document View Transitions load the page as before. Under reduced motion
 * (the media query or <html data-motion="reduce">) the transition is skipped.
 */
export function titleMorph({ links = 'a[data-mk-morph]', title = 'strong, h2, h3', heading = 'main h1', name = 'mk-title' } = {}) {
  if (!('onpagereveal' in window)) return;
  const key = (u) => {
    const x = new URL(u, location.href);
    return x.origin + x.pathname.replace(/index\.html$/, '');
  };
  const cardFor = (url) => {
    if (!url) return null;
    const k = key(url);
    const a = [...document.querySelectorAll(links)].find((l) => key(l.href) === k);
    return a ? a.querySelector(title) || a : null;
  };
  const named = [];
  const clear = () => named.splice(0).forEach((n) => (n.style.viewTransitionName = ''));
  const mark = (n) => {
    clear();
    if (!n) return;
    n.style.viewTransitionName = name;
    named.push(n);
  };
  addEventListener('pageswap', (e) => {
    if (!e.viewTransition) return;
    if (reducedMotion()) return void e.viewTransition.skipTransition();
    // Leaving by a card: its title flies. Going back (Back, or a link to the page we came from): the
    // heading flies home to its card (if that page has none, it just fades). Other links name nothing.
    const to = e.activation?.entry?.url, came = window.navigation?.activation?.from?.url;
    const back = e.activation?.navigationType === 'traverse' || (to && came && key(to) === key(came));
    mark(cardFor(to) || (back ? document.querySelector(heading) : null));
    e.viewTransition.finished.finally(clear);
  });
  addEventListener('pagereveal', (e) => {
    if (!e.viewTransition) return;
    if (reducedMotion()) return void e.viewTransition.skipTransition();
    const act = window.navigation?.activation;
    mark(cardFor(act?.from?.url) || (act?.navigationType !== 'traverse' ? document.querySelector(heading) : null));
    e.viewTransition.finished.finally(clear);
  });
}
