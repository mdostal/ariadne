// Writes the motion offer page's e2e snapshots (./motion-offer-set.ts) and seeds the pinned fixture catalogue:
//
//   ARIADNE_HOME=<home> node --import tsx ui/e2e/fixtures/make-motion-offer.ts <runsDir>   (from the repo root)
//
// The catalogue goes to <home>/deps/motion-catalogue/<pin commit>/ (test/helpers/motion-catalogue-home.ts), as
// scripts/motion-catalogue.sh leaves it. Each snapshot is <runsDir>/<id>/graph.json (sampleGraph, two states) and, for
// all but MO_NO_OFFER, a motion-offer.json built by hand from that catalogue and checked with Q8's own reader before it
// is written (mode 0600), so the page's loader accepts exactly what the spec expects. MO_SAVED and MO_BAD_PICKS also
// get a motion-picks.json (the first checked with Q7's reader). ../motion-offer.spec.ts runs this in beforeAll and
// removes the snapshots in afterAll.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readMotionCatalogue, readMotionCataloguePin, type MotionCatalogue, type MotionOption } from "../../../src/motion/catalogue.ts";
import { MOTION_OFFER_FILE, MOTION_OFFER_KIND, MOTION_OFFER_SCHEMA, parseMotionOffer, type MotionOfferFile, type OfferKind, type OfferOption } from "../../../src/motion/offer-file.ts";
import { MOTION_PICKS_FILE, optionsFitting, parseMotionPicks, type MotionPicksFile } from "../../../src/motion/picks.ts";
import { sampleGraph } from "../../../test/helpers.ts";
import { seedPinnedCatalogue } from "../../../test/helpers/motion-catalogue-home.ts";
import { HTML_PAYLOAD, SCRIPT_PAYLOAD } from "./hostile.ts";
import {
  MO_ALL, MO_BAD_PICKS, MO_ELSEWHERE_SITE, MO_HOSTILE, MO_MAIN, MO_NO_OFFER, MO_PLAIN, MO_PRIVATE_ID, MO_PRIVATE_NAME, MO_REFUSED, MO_SAVED, MO_STATE, MO_TARGET,
} from "./motion-offer-set.ts";

const runs = process.argv[2];
const home = process.env.ARIADNE_HOME;
if (!runs || !home) throw new Error("usage: ARIADNE_HOME=<home> node --import tsx ui/e2e/fixtures/make-motion-offer.ts <runsDir>");

const pin = readMotionCataloguePin();
const seeded = seedPinnedCatalogue(home, pin);
const catalogue = readMotionCatalogue(join(seeded.root, ...pin.catalogue.split("/")));
if (!catalogue) throw new Error("the seeded catalogue did not read");

/** The four options the fixture demo page holds (FIXTURE_OPTIONS), by kind. */
const OFFERED: Record<string, string[]> = {
  "solid-buttons": ["kit-press", "kit-bounce"],
  "rows-lists": ["new-rows-undo-strip", "new-rows-hover-edge"],
};
/** Kinds the crawl cannot see (ask-the-person); every other kind not offered is not-seen. */
const ASK = new Set(["theme-switch", "page-changes", "scroll-reveals"]);

const option = (cat: MotionCatalogue, id: string): MotionOption => {
  const o = cat.options.find((x) => x.id === id);
  if (!o) throw new Error(`no fixture option ${id}`);
  return o;
};

interface Shape {
  houseDefaults: boolean;
  hostile?: boolean;
  commit?: string;
}

function offerOption(id: string, s: Shape): OfferOption {
  const o = option(catalogue!, id);
  const isDefault = s.houseDefaults && id === "kit-press";
  const h = s.hostile ? ` ${HTML_PAYLOAD}` : "";
  return {
    id: o.id, name: `${o.name}${h}`, sees: `${o.sees}${s.hostile ? ` ${SCRIPT_PAYLOAD}` : ""}`, liveliness: o.liveliness, trigger: [...o.trigger],
    spec: structuredClone(o.spec), budget: { fits: o.budget.fits, trips: [...o.budget.trips] }, demo: o.demo, preselected: isDefault,
    rank: { houseDefault: isDefault ? 0 : null, pickedElsewhere: id === "kit-bounce" ? 1 : 0, panelMean: id === "kit-press" ? 7.25 : null },
    picked: id === "kit-bounce" ? [{ site: `${MO_ELSEWHERE_SITE}${h}`, date: "2026-12-20", pickedBy: "client" }] : [],
  };
}

function offerOf(run: string, s: Shape): MotionOfferFile {
  const kinds: OfferKind[] = catalogue!.kinds.map((k) => {
    const ids = OFFERED[k.id];
    const available = optionsFitting(catalogue!, k.id).length;
    if (!ids) {
      return { kind: k.id, name: k.name, core: k.core, status: ASK.has(k.id) ? "ask-the-person" : "not-seen", offered: false, from: [], samples: [], available, options: [], private: [] };
    }
    const h = s.hostile ? ` ${HTML_PAYLOAD}` : "";
    return {
      kind: k.id, name: k.name, core: k.core, status: "detected", offered: true,
      from: [{ field: k.id === "solid-buttons" ? `controls.role=button${h}` : "lists", states: 2, ...(s.hostile ? { note: SCRIPT_PAYLOAD } : {}) }],
      samples: [{ state: MO_STATE, path: `/${s.hostile ? SCRIPT_PAYLOAD : ""}`, key: "Open", role: "button", name: `Open${h}`, css: "button" }],
      available,
      options: ids.map((id) => offerOption(id, s)),
      private: k.id === "rows-lists" ? [{ id: MO_PRIVATE_ID, name: `${MO_PRIVATE_NAME}${h}`, source: "private", kind: k.id, spotted: 3 }] : [],
    };
  });
  return {
    schema: MOTION_OFFER_SCHEMA, kind: MOTION_OFFER_KIND, beta: true, run, target: MO_TARGET, ariadneVersion: "0.1.0",
    catalogue: { tag: pin.tag, commit: s.commit ?? pin.commit, version: catalogue!.version }, perKind: 10, measured: false,
    houseDefaults: { present: s.houseDefaults }, private: { status: "merged", reason: null, pinned: true, note: null }, kinds,
  };
}

function graphOf(id: string): unknown {
  const g = sampleGraph();
  const rename: Record<string, string> = { a: MO_STATE, b: "0123456789abcde1" };
  g.snapshot = { ...g.snapshot, id, target: MO_TARGET, startUrl: "http://127.0.0.1/" };
  for (const st of g.states) {
    st.id = rename[st.id] ?? st.id;
    st.parent = st.parent === null ? null : (rename[st.parent] ?? st.parent);
    st.url = "http://127.0.0.1/";
    st.entryUrl = st.entryUrl === null ? null : "http://127.0.0.1/";
  }
  for (const e of g.edges) {
    e.from = rename[e.from] ?? e.from;
    e.to = e.to === null ? null : (rename[e.to] ?? e.to);
  }
  return g;
}

const write = (file: string, value: unknown) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });

for (const id of MO_ALL) {
  const dir = join(resolve(runs), id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  write(join(dir, "graph.json"), graphOf(id));
  if (id === MO_NO_OFFER) continue;
  const shape: Shape =
    id === MO_PLAIN ? { houseDefaults: false }
      : id === MO_HOSTILE ? { houseDefaults: true, hostile: true }
        : id === MO_REFUSED ? { houseDefaults: true, commit: "0".repeat(40) }
          : { houseDefaults: true };
  const offer = offerOf(id, shape);
  // The reader the page uses accepts it (MO_REFUSED too: only its commit differs from the pin).
  parseMotionOffer(JSON.stringify(offer), MOTION_OFFER_FILE, catalogue, id);
  write(join(dir, MOTION_OFFER_FILE), offer);
}

const saved: MotionPicksFile = {
  schema: 1, kind: "ariadne-motion-picks", run: MO_SAVED, catalogue: { commit: pin.commit },
  picks: [
    { kind: "solid-buttons", option: "kit-bounce", source: "public", outsideBudget: true, trips: [...option(catalogue, "kit-bounce").budget.trips], myDefault: false, note: "Lively on purpose", pickedBy: "client", date: "2026-12-30" },
  ],
  ratings: [{ kind: "solid-buttons", option: "kit-bounce", rating: 4 }],
};
parseMotionPicks(JSON.stringify(saved), MOTION_PICKS_FILE, catalogue, MO_SAVED);
write(join(resolve(runs), MO_SAVED, MOTION_PICKS_FILE), saved);
writeFileSync(join(resolve(runs), MO_BAD_PICKS, MOTION_PICKS_FILE), '{"schema":1,"kind":"ariadne-motion-picks","run":"not this one"}\n', { mode: 0o600 });

process.stdout.write(`${JSON.stringify({ written: MO_ALL })}\n`);
