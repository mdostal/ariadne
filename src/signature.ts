// Stable state signatures. A state is (normalized route + significant DOM shape), so the same
// screen dedupes across visits and runs while modals, tabs and menus become their own states.
import { createHash } from 'node:crypto';
import type { RawPage } from './model.ts';
import type { SignatureConfig } from './config.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for path segments / query values that look like record ids rather than names. */
export function isIdLike(seg: string): boolean {
  if (!seg) return false;
  if (/^\d+$/.test(seg)) return true;
  if (UUID.test(seg)) return true;
  if (/^[0-9a-f]{12,}$/i.test(seg)) return true; // hex ids, hashes
  // Opaque ids (Convex, Clerk, nanoid): long, mixed letters and digits, no separators.
  if (seg.length >= 16 && /^[A-Za-z0-9_]+$/.test(seg) && /\d/.test(seg) && /[A-Za-z]/.test(seg)) return true;
  // Prefixed ids like user_2abc..., org_xyz123...
  if (/^[a-z]{2,8}_[A-Za-z0-9]{10,}$/.test(seg)) return true;
  return false;
}

export function normalizeRoute(url: string, cfg: Pick<SignatureConfig, 'ignoreQueryParams'>): string {
  const u = new URL(url);
  const path = u.pathname
    .split('/')
    .map((s) => (isIdLike(decodeURIComponent(s)) ? ':id' : s))
    .join('/')
    .replace(/\/+$/, '') || '/';
  const ignore = cfg.ignoreQueryParams.map((p) => new RegExp(p, 'i'));
  const params = [...u.searchParams.entries()]
    .filter(([k]) => !ignore.some((r) => r.test(k)))
    .map(([k, v]) => `${k}=${isIdLike(v) ? ':id' : v}`)
    .sort();
  // Hash routes (#/settings) are routes; plain anchors (#pricing) are not.
  const hash = u.hash.startsWith('#/') ? u.hash : '';
  return path + (params.length ? `?${params.join('&')}` : '') + hash;
}

/** Normalize a control name so counters, prices and dates do not split a state. */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\d+([.,:]\d+)*/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

export interface SignatureParts {
  route: string;
  dialogs: string[];
  tabs: string[];
  controls: string[];
}

/**
 * The DOM part uses the SET of (role, normalized name) of non-hidden controls, so a feed with 10 or
 * 12 identical "Like" buttons is one state, while an open menu (new controls appear) is another.
 * Hidden controls never count. Dialog and selected-tab names count explicitly.
 */
export function signatureParts(page: RawPage, cfg: SignatureConfig): SignatureParts {
  const controls = new Set<string>();
  for (const c of page.controls) {
    if (c.visibility === 'hidden' || c.ignored) continue;
    controls.add(`${c.role}:${normalizeName(c.name)}`);
  }
  return {
    route: normalizeRoute(page.url, cfg),
    dialogs: [...new Set(page.dialogs.map(normalizeName))].sort(),
    tabs: [...new Set(page.selectedTabs.map(normalizeName))].sort(),
    controls: [...controls].sort(),
  };
}

export function signatureOf(parts: SignatureParts): string {
  const h = createHash('sha256');
  h.update(JSON.stringify(parts));
  return h.digest('hex').slice(0, 16);
}

export function stateSignature(page: RawPage, cfg: SignatureConfig): { id: string; route: string } {
  const parts = signatureParts(page, cfg);
  return { id: signatureOf(parts), route: parts.route };
}

/**
 * Near-duplicate test for two signatures on the same route. Rotating content (carousels, feeds)
 * swaps some controls for others, so both sides have controls the other lacks; that is merged when
 * the overlap is high. An opened menu or panel only ADDS controls (strict superset), and is kept as
 * its own state no matter how small the change.
 */
export function isNearDuplicate(a: SignatureParts, b: SignatureParts, threshold: number): boolean {
  if (threshold >= 1) return false;
  if (a.route !== b.route) return false;
  if (a.dialogs.join('|') !== b.dialogs.join('|') || a.tabs.join('|') !== b.tabs.join('|')) return false;
  const sa = new Set(a.controls);
  const sb = new Set(b.controls);
  let inter = 0;
  for (const x of sa) if (sb.has(x)) inter++;
  const onlyA = sa.size - inter;
  const onlyB = sb.size - inter;
  if (onlyA === 0 || onlyB === 0) return onlyA === 0 && onlyB === 0;
  const union = sa.size + sb.size - inter;
  return union > 0 && inter / union >= threshold;
}
