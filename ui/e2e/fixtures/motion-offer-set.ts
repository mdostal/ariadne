// The motion offer page's e2e snapshots (story motion-offer-page): ids and the names the spec looks for. Written by
// ./make-motion-offer.ts, read by ../motion-offer.spec.ts. Each snapshot is a synthetic graph (two states) with a
// motion-offer.json built by hand from the pinned fixture catalogue (test/fixtures/motion-catalogue), so its option
// ids are the four the fixture demo page holds and every frame the page draws loads from the demo host.

export const MO_TARGET = "mo-fixture";
const STAMP = "20261231T000000Z";
const idOf = (role: string): string => `${MO_TARGET}-${role}-desktop-${STAMP}`;

/** Offered: solid-buttons (kit-press is the house default, kit-bounce is outside the budget) and rows-lists (no default, one private entry). */
export const MO_MAIN = idOf("main");
/** The same offer with a valid motion-picks.json beside it (saved picks win over house defaults). */
export const MO_SAVED = idOf("saved");
/** A graph and no motion-offer.json. */
export const MO_NO_OFFER = idOf("none");
/** A motion-offer.json built from another catalogue commit than the pin. */
export const MO_REFUSED = idOf("refused");
/** A valid offer and a motion-picks.json its reader refuses. */
export const MO_BAD_PICKS = idOf("badpicks");
/** Hostile text in every string the page shows from the offer. */
export const MO_HOSTILE = idOf("hostile");
/** No house defaults present and no picks: nothing is preselected although kit-bounce carries picks elsewhere. */
export const MO_PLAIN = idOf("plain");

export const MO_ALL = [MO_MAIN, MO_SAVED, MO_NO_OFFER, MO_REFUSED, MO_BAD_PICKS, MO_HOSTILE, MO_PLAIN] as const;

/** The sample state (16 hex) each offered kind names. */
export const MO_STATE = "0123456789abcde0";
export const MO_PRIVATE_ID = "invented-hold";
export const MO_PRIVATE_NAME = "Invented hold";
/** A pick elsewhere carried on kit-bounce: a label only, never a preselection (D24). */
export const MO_ELSEWHERE_SITE = "other-site";
