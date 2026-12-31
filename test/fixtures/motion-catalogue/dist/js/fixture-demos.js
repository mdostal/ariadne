// Synthetic fixture demos for Ariadne's demo host tests (not dostal-tools code). Each entry is keyed by a
// catalogue option id; setup(stage, kit) wires the stage and may return { play } (the end state, at once
// under reduced motion). head(kit) runs for every demo, as the catalogue's head hook does.
export default {
  'new-rows-undo-strip': {
    setup(stage, kit) {
      const row = stage.querySelector('[data-cat-target]');
      const strip = stage.querySelector('.fx-undo');
      const play = () => {
        row.classList.add('is-gone');
        strip.hidden = false;
        return kit.reducedMotion() ? Promise.resolve() : new Promise((r) => setTimeout(r, 200));
      };
      stage.querySelector('button').addEventListener('click', play);
      return { play };
    },
  },
  'kit-press': {
    setup(stage) {
      const b = stage.querySelector('[data-cat-target]');
      b.addEventListener('pointerdown', () => b.classList.add('is-down'));
      b.addEventListener('pointerup', () => b.classList.remove('is-down'));
    },
  },
  'kit-bounce': {
    setup(stage, kit) {
      // Autoplay on scroll into view: the embed frame turns this off.
      kit.whenVisible(stage, () => stage.setAttribute('data-fx-autoplayed', ''));
    },
  },
  'new-rows-hover-edge': {
    head() {
      document.documentElement.dataset.fxHead = 'ran';
    },
  },
};
