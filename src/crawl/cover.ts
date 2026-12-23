// Dead-click counting (2026-12-22, FFE-2941 follow-up): before a click, what is on top of the control.
//
// A control under an open panel, a sheet's backdrop or a menu is not pressable at that moment: a person
// sees the panel and closes it first. Playwright waits for such a control until its timeout, then fails
// the click ("element intercepts pointer events"), and the crawl counted that as a failed action, a dead
// click. The 12/16 flayr phone crawl had 29 of them, every one a covered control (FFE-2941). The crawler
// now asks first: the element hit at the centre of the control's visible box. When that is neither the
// control, nor inside it, nor the label of the field it is, the control is covered; the action is
// counted as covered (stats.actionsCovered), never as failed.
//
// The hit can also be an ANCESTOR of the control, drawn over it: a wrapper that widens the touch area
// with a pseudo-element and forwards the tap (flayr's 44 px tap-target span around Clerk's avatar
// button, 12/22). A person's tap lands on the wrapper and opens the control. Playwright's actionability
// check sees "<span> intercepts pointer events" and times out: a click that a person makes was counted
// as a dead click. For that case the crawler presses at the control's centre without the check
// (ancestorHit), which is the tap a person makes.
import type { ElementHandle } from 'playwright';

/**
 * Page source (a string, like COLLECT_SRC, so no transpiler helper leaks into the page), called with the
 * control: null when a click at the centre of its visible box reaches it, or when it cannot be judged
 * (no box, off screen); else a short name of the element on top (tag, id, role, test id, first class,
 * a slice of its text).
 */
export const COVER_PROBE_SRC = `(el, ANCESTOR) => {
  const r = el.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  const vw = window.innerWidth || document.documentElement.clientWidth;
  const vh = window.innerHeight || document.documentElement.clientHeight;
  const left = Math.max(0, r.left), right = Math.min(vw, r.right);
  const top = Math.max(0, r.top), bottom = Math.min(vh, r.bottom);
  if (right <= left || bottom <= top) return null;
  const x = (left + right) / 2, y = (top + bottom) / 2;
  const root = el.getRootNode();
  const hit = (root && typeof root.elementFromPoint === 'function' ? root.elementFromPoint(x, y) : null) || document.elementFromPoint(x, y);
  if (!hit) return null;
  if (hit === el || el.contains(hit)) return null;
  const label = hit.closest ? hit.closest('label') : null;
  if (label && (label.control === el || label.contains(el))) return null;
  if (hit.contains(el)) return ANCESTOR;
  const parts = [hit.tagName.toLowerCase()];
  if (hit.id) parts.push('#' + hit.id);
  const role = hit.getAttribute('role');
  if (role) parts.push('[role=' + role + ']');
  const testId = hit.getAttribute('data-testid');
  if (testId) parts.push('[data-testid=' + testId + ']');
  const cls = typeof hit.className === 'string' ? hit.className.trim().split(/\\s+/)[0] : '';
  if (cls) parts.push('.' + cls);
  const text = (hit.innerText || hit.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 40);
  return text ? parts.join('') + ' "' + text + '"' : parts.join('');
}`;

/**
 * The cover probe run on `el`: null when a click at its centre reaches it (the control itself, an
 * element inside it, its label, or an ancestor drawn over it), else the covering element's name.
 * unbounded-ok: the crawler calls it only inside bounded() (Crawler.perform), like the click after it.
 */
export async function coveredBy(el: ElementHandle<Element>): Promise<string | null> {
  const hit = await hitAt(el);
  return hit === ANCESTOR_HIT ? null : hit;
}

/** What the probe returns when the element on top is an ancestor of the control (a tap-area wrapper). */
export const ANCESTOR_HIT = '\u0000ancestor';

/**
 * The cover probe run on `el`: null when a click at its centre reaches the control itself (or inside it,
 * or its label) or cannot be judged; ANCESTOR_HIT when an ancestor drawn over it takes the click; else
 * the covering element's name.
 * unbounded-ok: the crawler calls it only inside bounded() (Crawler.perform), like the click after it.
 */
export async function hitAt(el: ElementHandle<Element>): Promise<string | null> {
  // A built function (not a string expression), so Playwright calls it with the element.
  const probe = new Function('el', `return (${COVER_PROBE_SRC})(el, ${JSON.stringify(ANCESTOR_HIT)});`) as (el: Element) => string | null;
  return el.evaluate(probe);
}
