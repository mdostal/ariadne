// Site motion, from the dostal-tools motion kit: the theme spreads from the theme button, the hero's
// thread line decodes once, the story and case tiles roll from their before value to their after value,
// a cleared count ("Features lost: 0", "Contrast failures: 0") draws a check, sections below the fold
// rise into place once, and a case's before/after screens sit in a depth carousel. Every effect has a
// still end state and none runs under prefers-reduced-motion or <html data-motion="reduce">. Without
// this script the page shows the same end state.
import { themeWipe, textDecode, odometer, checkmark, drawCheck, carouselDepth, whenVisible, reducedMotion } from './motion-kit.js';

// site.js owns the theme button; it calls this to make the change.
window.ariadneThemeWipe = (apply, event) => themeWipe(apply, { from: event });

const still = reducedMotion();

const thread = document.querySelector('.hero h1 .thread');
if (thread && !still) textDecode(thread, { duration: 1100 });

document.querySelectorAll('[data-roll-from]').forEach((el) => {
  const to = el.textContent.trim();
  const from = el.getAttribute('data-roll-from');
  if (!still) {
    // Show the before value until the tile is on screen, then roll to the after value. Screen readers
    // get the after value from the start.
    odometer(el, from, { from });
    el.querySelector('.mk-sr').textContent = to;
  }
  whenVisible(el, () => odometer(el, to), { threshold: 0.6 });
});

document.querySelectorAll('[data-check]').forEach((slot) => {
  const mark = checkmark();
  if (slot.className) mark.classList.add(...slot.className.split(/\s+/).filter(Boolean));
  slot.replaceWith(mark);
  // After the number beside it has rolled.
  whenVisible(mark, () => setTimeout(() => drawCheck(mark), still ? 0 : 420), { threshold: 0.6 });
});

// Scroll reveal: only what starts below the fold, so nothing on the first screen ever blinks out.
if (!still) {
  const below = [...document.querySelectorAll('[data-reveal]')].filter((el) => el.getBoundingClientRect().top > innerHeight);
  below.forEach((el) => el.classList.add('rv-wait'));
  below.forEach((el) => whenVisible(el, () => el.classList.replace('rv-wait', 'rv-in'), { threshold: 0.15 }));
  // Anything still waiting when the page is printed or the reader jumps far shows at once.
  addEventListener('beforeprint', () => below.forEach((el) => el.classList.remove('rv-wait')));
}

// Before/after carousel: the pair in focus is sharp, its neighbours shrink back. The buttons and the
// arrow keys (on the focused strip) move one pair; under reduced motion it is a flat scrolling row.
document.querySelectorAll('[data-pairs]').forEach((track) => {
  const ctl = carouselDepth(track);
  const box = track.closest('.pairs');
  box?.querySelector('[data-pairs-prev]')?.addEventListener('click', () => ctl.prev());
  box?.querySelector('[data-pairs-next]')?.addEventListener('click', () => ctl.next());
});
