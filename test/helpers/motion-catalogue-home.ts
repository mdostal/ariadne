// Seeds a test ARIADNE_HOME with the pinned motion catalogue, as scripts/motion-catalogue.sh would leave it:
// <home>/deps/motion-catalogue/<pin commit>/<pin.catalogue> (the vendored catalogue.json), <pin.budget> (the vendored
// budget.json), the synthetic public dist fixture beside the catalogue (test/fixtures/motion-catalogue/dist/:
// catalogue.html, motion-kit.js, options.css, js/) and LICENSE. Readers (`ariadne motion offer`, `motion picks`) and
// the demo host (src/motion/demo-host.ts) then find them. Nothing here touches the network or the real checkout.
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMotionCataloguePin, type MotionCataloguePin } from '../../src/motion/catalogue.ts';

const FIXTURES = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'motion-catalogue');

/** The fixture files the seed copies. */
export const MOTION_FIXTURE = {
  catalogue: join(FIXTURES, 'catalogue.json'),
  budget: join(FIXTURES, 'budget.json'),
  dist: join(FIXTURES, 'dist'),
  license: join(FIXTURES, 'LICENSE'),
} as const;

/** The option ids the fixture catalogue.html holds, by kind, in page order. */
export const FIXTURE_OPTIONS = {
  'solid-buttons': ['kit-bounce', 'kit-press'],
  'rows-lists': ['new-rows-undo-strip', 'new-rows-hover-edge'],
} as const;

export interface SeededCatalogue {
  pin: MotionCataloguePin;
  /** <home>/deps/motion-catalogue/<commit>. */
  root: string;
  /** The dist folder (the catalogue.json's folder). */
  dist: string;
}

/** Copies the pinned catalogue fixture into `home` (an ARIADNE_HOME) and returns where it went. */
export function seedPinnedCatalogue(home: string, pin: MotionCataloguePin = readMotionCataloguePin()): SeededCatalogue {
  const root = join(home, 'deps', 'motion-catalogue', pin.commit);
  const catalogue = join(root, ...pin.catalogue.split('/'));
  const dist = dirname(catalogue);
  const budget = join(root, ...pin.budget.split('/'));
  mkdirSync(dist, { recursive: true });
  mkdirSync(dirname(budget), { recursive: true });
  cpSync(MOTION_FIXTURE.dist, dist, { recursive: true });
  cpSync(MOTION_FIXTURE.catalogue, catalogue);
  cpSync(MOTION_FIXTURE.budget, budget);
  cpSync(MOTION_FIXTURE.license, join(root, 'LICENSE'));
  return { pin, root, dist };
}
