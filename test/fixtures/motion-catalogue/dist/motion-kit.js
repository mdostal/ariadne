// Synthetic fixture for Ariadne's demo host tests (not dostal-tools code): the two kit functions the fixture
// demos use, with the same contract as the pinned catalogue's kit (reducedMotion, whenVisible).

/** True when motion should be skipped: <html data-motion="reduce">, or the reduced-motion setting. */
export function reducedMotion() {
  const forced = document.documentElement.dataset.motion;
  if (forced === 'reduce') return true;
  if (forced === 'full') return false;
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Runs `fn` once, the first time `el` is in the viewport (at once without IntersectionObserver). */
export function whenVisible(el, fn) {
  if (typeof IntersectionObserver !== 'function') {
    fn();
    return () => {};
  }
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    fn();
  });
  io.observe(el);
  return () => io.disconnect();
}
