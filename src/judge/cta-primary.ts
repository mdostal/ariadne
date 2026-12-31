// The --primary file `ariadne judge` gives the CTA check (docs/judge.md): per state, the names of the actions the
// contrast pass saw as primary-styled (a solid fill at the UI-law threshold or more against its surround, PANT-3229's
// primaryActionsOf), across the themes it checked. With an entry the tool checks only those actions on that screen;
// a state with no primary action, or with no usable sample, gets no entry, so the tool falls back to its own rule
// there. The file holds page text (action names), so it lives in a private temporary folder under TMPDIR, mode 0600,
// only while the tool runs, and never in the run folder.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULTS } from '../config.ts';
import { primaryActionsOf, type UiLawsSample } from '../ui-laws.ts';
import type { MeasuresLike } from './tools-judge.ts';

/** The part of contrast.json read here; anything else in it is ignored. */
interface ContrastLike {
  themes?: unknown;
  states?: Record<string, Record<string, { status?: unknown; uiLaws?: UiLawsSample | null } | null> | null>;
}

/** The primary threshold: measures.json's config.laws.primaryMinRatio when it has one, else the default (3). */
export function primaryThreshold(m: MeasuresLike | null): number {
  const r = m?.config?.laws?.primaryMinRatio;
  return typeof r === 'number' && Number.isFinite(r) && r > 0 ? r : DEFAULTS.measure.laws.primaryMinRatio;
}

/**
 * State id to primary action names. A name seen n times on a state in one theme is listed n times (the tool matches
 * n controls); across themes the larger count wins. Only themes the report lists, and only samples whose status is ok.
 */
export function primaryEntries(contrast: unknown, threshold: number): Record<string, string[]> {
  const c = (contrast ?? {}) as ContrastLike;
  const themes = Array.isArray(c.themes) ? c.themes.filter((t): t is string => typeof t === 'string') : [];
  const laws = { ...DEFAULTS.measure.laws, primaryMinRatio: threshold };
  const out: Record<string, string[]> = {};
  for (const [id, byTheme] of Object.entries(c.states ?? {})) {
    const most = new Map<string, number>();
    for (const t of themes) {
      const r = byTheme?.[t];
      if (r?.status !== 'ok' || !r.uiLaws || !Array.isArray(r.uiLaws.actions)) continue;
      const n = new Map<string, number>();
      for (const a of primaryActionsOf(r.uiLaws, laws).actions) if (typeof a.name === 'string' && a.name.trim()) n.set(a.name, (n.get(a.name) ?? 0) + 1);
      for (const [name, k] of n) most.set(name, Math.max(most.get(name) ?? 0, k));
    }
    const names = [...most].flatMap(([name, k]) => Array<string>(k).fill(name));
    if (names.length) out[id] = names;
  }
  return out;
}

/**
 * Calls `fn` with the path of a --primary file holding `entries`, or with null when there are none. The file is
 * written 0600 in a fresh folder under TMPDIR and removed, with its folder, when `fn` returns or throws.
 */
export function withPrimaryFile<T>(entries: Record<string, string[]>, fn: (file: string | null) => T): T {
  if (Object.keys(entries).length === 0) return fn(null);
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-cta-'));
  try {
    const file = join(dir, 'primary.json');
    writeFileSync(file, JSON.stringify({ kind: 'ariadne-cta-primary', schema: 1, states: entries }), { mode: 0o600 });
    return fn(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
