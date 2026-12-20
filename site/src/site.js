// Site behaviour: the theme button (auto, light, dark; remembered in localStorage; motion.js adds the
// wipe) and the docs' "on this page" highlight. Everything works without it; it only adds to the page.
(function () {
  const KEY = 'ariadne-theme';
  const root = document.documentElement;
  // The first click always changes what you see: from auto it goes to the theme opposite the system's.
  const sysDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
  const order = () => (sysDark() ? ['auto', 'light', 'dark'] : ['auto', 'dark', 'light']);
  const shown = (mode) => (mode === 'auto' ? (sysDark() ? 'dark' : 'light') : mode);
  const current = () => root.getAttribute('data-theme') || 'auto';
  function label(btn, mode) {
    const l = btn.querySelector('.lbl');
    if (l) l.textContent = `Theme: ${mode}`;
    btn.setAttribute('aria-label', `Colour theme: ${mode}. Change theme`);
  }
  document.querySelectorAll('[data-theme-btn]').forEach((btn) => {
    label(btn, current());
    btn.addEventListener('click', (event) => {
      const o = order();
      const next = o[(o.indexOf(current()) + 1) % o.length];
      const apply = () => {
        if (next === 'auto') root.removeAttribute('data-theme');
        else root.setAttribute('data-theme', next);
      };
      // motion.js spreads the new theme from the button; without it the theme just changes.
      // A step that changes only the setting (light to auto on a light system) changes at once.
      if (window.ariadneThemeWipe && shown(next) !== shown(current())) window.ariadneThemeWipe(apply, event);
      else apply();
      try {
        if (next === 'auto') localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, next);
      } catch {
        /* private mode: the choice lasts for this page only */
      }
      label(btn, next);
    });
  });

  // Docs: mark the section being read in the side table of contents.
  const toc = document.querySelector('.docs-toc');
  if (toc && 'IntersectionObserver' in window) {
    const links = new Map();
    toc.querySelectorAll('a[href^="#"]').forEach((a) => links.set(decodeURIComponent(a.getAttribute('href').slice(1)), a));
    const heads = [...document.querySelectorAll('.prose h2[id], .prose h3[id]')].filter((h) => links.has(h.id));
    let on = null;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const a = links.get(e.target.id);
          if (!a || a === on) continue;
          on?.classList.remove('on');
          a.classList.add('on');
          on = a;
          const box = toc.getBoundingClientRect();
          const r = a.getBoundingClientRect();
          // Scroll the contents list itself, never the page.
          if (r.top < box.top || r.bottom > box.bottom) toc.scrollTop += r.top - box.top - box.height / 3;
        }
      },
      { rootMargin: '-64px 0px -70% 0px' },
    );
    heads.forEach((h) => io.observe(h));
  }
})();
