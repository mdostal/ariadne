// Site motion, from the dostal-tools motion kit: the theme spreads from the theme button, the hero's
// thread line decodes once, the story and case tiles roll from their before value to their after value,
// a cleared count ("Features lost: 0", "Contrast failures: 0") draws a check, sections below the fold
// rise into place once, and a case's before/after screens sit in a depth carousel. Every effect has a
// still end state and none runs under prefers-reduced-motion or <html data-motion="reduce">. Without
// this script the page shows the same end state.
//
// Pointing and pressing (picked with the 30-persona motion panel, 2026-12-19): links that are cards get
// the thread edge, text links in prose draw the thread under themselves, and pictures rise with a
// "View larger" label. A page load that takes a moment shows a thin thread line along the top. Hover
// effects only run where a real pointer can hover.
//
// The owner's picks (2026-12-19), where the owner and the panel disagreed: solid buttons bounce (a 2 px
// hop on a spring, a squash when pressed), outline buttons fill with a colour sweep and a light press,
// a picture opens in the viewer on a soft spring, and a card's title becomes the next page's heading
// (titleMorph, loaded render-blocking from templates.mjs). The panel scored the bounce 3.1 of 10 and
// the spring zoom 3.6; the owner gave both 5 of 5.
import { themeWipe, textDecode, odometer, checkmark, drawCheck, carouselDepth, whenVisible, reducedMotion, imageViewer, navProgress } from './motion-kit.js';

// site.js owns the theme button; it calls this to make the change.
// 320 ms on the site's ease-out curve: the panel found the kit's 560 ms in-out wipe slow (28 of 29),
// and 420 ms still the slowest motion on the site (13 of 30).
window.ariadneThemeWipe = (apply, event) => themeWipe(apply, { from: event, duration: 320, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });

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

// What is interactive says so when you point at it. One map, so the site has one vocabulary.
const AFFORD = {
  'mk-thread-edge': '.case-card > a, .doc-cards a, .case-pager a',
  'mk-bounce': '.btn-solid',
  'mk-sweep': '.btn-line',
  'mk-press': '.theme-btn',
  'mk-link-thread': '.prose a:not(:has(img)), .lead a, .case .changed a, .case .caveat a, .site-foot a',
};
for (const [cls, sel] of Object.entries(AFFORD)) {
  // A card is a card: it never also gets the text-link underline (doc cards sit inside .prose).
  document.querySelectorAll(sel).forEach((el) => cls === 'mk-link-thread' && el.classList.contains('mk-thread-edge') ? null : el.classList.add(cls));
}
const IMG_LINK = /\.(png|jpe?g|webp|gif|avif|svg)$/i;
document.querySelectorAll('a[href]').forEach((a) => {
  if (a.querySelector('img') && IMG_LINK.test(a.getAttribute('href'))) {
    a.classList.add('mk-door');
    a.dataset.mkLabel = 'View larger';
    // A before/after half is captioned just "Before" or "After"; its alt text says what the screen is.
    const fc = a.closest('figure')?.querySelector('figcaption')?.textContent.trim() ?? '';
    const alt = a.querySelector('img').alt;
    if (fc.length < 16 && alt) a.dataset.mkCaption = alt;
  }
});

// Pictures open in a viewer on the page, landing on a soft spring; ctrl/cmd-click and "Open original"
// still open the file.
imageViewer(document, { open: 'spring' });
// A thin thread line while the next page loads, only when it takes a moment.
navProgress();
