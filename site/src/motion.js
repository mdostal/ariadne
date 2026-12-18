// Site motion, from the dostal-tools motion kit: the theme spreads from the theme button, the hero's
// thread line decodes once, the story and case tiles roll from their before value to their after value,
// and the "Features lost: 0" tiles draw a check. Every effect has a still end state and none runs under
// prefers-reduced-motion. Without this script the page shows the same end state.
import { themeWipe, textDecode, odometer, checkmark, drawCheck, whenVisible, reducedMotion } from './motion-kit.js';

// site.js owns the theme button; it calls this to make the change.
window.ariadneThemeWipe = (apply, event) => themeWipe(apply, { from: event });

const thread = document.querySelector('.hero h1 .thread');
if (thread && !reducedMotion()) textDecode(thread, { duration: 1100 });

document.querySelectorAll('[data-roll-from]').forEach((el) => {
  const to = el.textContent.trim();
  const from = el.getAttribute('data-roll-from');
  if (!reducedMotion()) {
    // Show the before value until the tile is on screen, then roll to the after value. Screen readers
    // get the after value from the start.
    odometer(el, from, { from });
    el.querySelector('.mk-sr').textContent = to;
  }
  whenVisible(el, () => odometer(el, to), { threshold: 0.6 });
});

document.querySelectorAll('[data-check]').forEach((slot) => {
  const mark = checkmark();
  slot.replaceWith(mark);
  whenVisible(mark, () => drawCheck(mark), { threshold: 0.6 });
});
