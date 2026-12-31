// The mutation probes: name -> { file (under src/), edits [find, replace, ...], versions to run }.
export const PROBES = {
  'control-unmutated': { file: 'motion/offer.ts', versions: ['old', 'new'], edits: [] },
  'rank-hd-after-picked-and-panel': { file: 'motion/offer.ts', versions: ['old', 'new'], edits: [
    `(a.hd ?? Infinity) - (b.hd ?? Infinity)
    || b.picked - a.picked
    || (a.mean === null ? (b.mean === null ? 0 : 1) : b.mean === null ? -1 : b.mean - a.mean)`,
    `b.picked - a.picked
    || (a.mean === null ? (b.mean === null ? 0 : 1) : b.mean === null ? -1 : b.mean - a.mean)
    || (a.hd ?? Infinity) - (b.hd ?? Infinity)`] },
  'rank-liveliness-lively-playful-swapped': { file: 'motion/offer.ts', versions: ['old', 'new'], edits: [
    '{ calm: 0, lively: 1, playful: 2 }', '{ calm: 0, lively: 2, playful: 1 }'] },
  'rank-panel-none-first': { file: 'motion/offer.ts', versions: ['old'], edits: [
    '(a.mean === null ? (b.mean === null ? 0 : 1) : b.mean === null ? -1 : b.mean - a.mean)',
    '(a.mean === null ? (b.mean === null ? 0 : -1) : b.mean === null ? 1 : b.mean - a.mean)'] },
  'rank-picked-ascending': { file: 'motion/offer.ts', versions: ['old'], edits: ['|| b.picked - a.picked', '|| a.picked - b.picked'] },
  'private-counted-toward-n': { file: 'motion/offer.ts', versions: ['old'], edits: [
    'options: offered ? all.slice(0, inp.perKind) : [],', 'options: offered ? all.slice(0, inp.perKind - priv.length) : [],'] },
  'private-listed-under-unoffered-kind': { file: 'motion/offer.ts', versions: ['old'], edits: [
    "inp.private.status === 'merged' && offered\n", "inp.private.status === 'merged'\n"] },
  'spotted-counts-every-option': { file: 'motion/offer.ts', versions: ['old', 'new'], edits: [
    'spotted: judgeOptions.filter((o) => o.transition === e.id).length', 'spotted: judgeOptions.length'] },
  'spotted-counts-screens': { file: 'motion/offer.ts', versions: ['old', 'new'], edits: [
    'spotted: judgeOptions.filter((o) => o.transition === e.id).length',
    'spotted: ((inp.judge as any)?.motion?.screens ?? []).filter((s: any) => (s.options ?? []).some((o: any) => o.transition === e.id)).length'] },
  'spotted-adds-ranked': { file: 'motion/offer.ts', versions: ['old', 'new'], edits: [
    'spotted: judgeOptions.filter((o) => o.transition === e.id).length',
    'spotted: judgeOptions.filter((o) => o.transition === e.id).length + (judgeChecked ? ((inp.judge as any).motion.ranked ?? []).filter((o: any) => o.transition === e.id).length : 0)'] },
  'q7-kind-not-checked': { file: 'motion/picks.ts', versions: ['old'], edits: ['if (raw.kind !== MOTION_PICKS_KIND) throw', 'if (false) throw'] },
  'q7-schema-not-checked': { file: 'motion/picks.ts', versions: ['old'], edits: ['if (raw.schema !== MOTION_PICKS_SCHEMA) throw', 'if (false) throw'] },
  'q8-kind-not-checked': { file: 'motion/offer.ts', versions: ['old'], edits: ['if (raw.kind !== MOTION_OFFER_KIND) throw', 'if (false) throw'] },
  'q7-public-outsideBudget-not-checked': { file: 'motion/picks.ts', versions: ['old'], edits: ['if (outsideBudget !== trips.length > 0) fail(', 'if (false) fail('] },
  'q7-trips-label-not-checked': { file: 'motion/picks.ts', versions: ['old', 'new'], edits: [
    'if (JSON.stringify([...trips].sort()) !== JSON.stringify([...o.budget.trips].sort())) {', 'if (false) {'] },
  'q7-private-outsideBudget-not-checked': { file: 'motion/picks.ts', versions: ['old'], edits: ['if (!outsideBudget) fail(', 'if (false) fail('] },
  'network-fetch-in-offer': { file: 'motion/cli.ts', versions: ['old'], edits: [
    'const priv = await privateSource(deps);',
    "const priv = await privateSource(deps);\n  try { globalThis.fetch('https://example.invalid/').catch(() => {}); } catch {}"] },
  'network-https-get-in-offer': { file: 'motion/cli.ts', versions: ['old'], edits: [
    'const priv = await privateSource(deps);',
    "const priv = await privateSource(deps);\n  { const { get } = await import('node:https'); try { get('https://example.invalid/').on('error', () => {}); } catch {} }"] },
  'q8-written-without-0600': { file: 'motion/offer.ts', versions: ['old'], edits: [
    "import { readFileSync } from 'node:fs';", "import { readFileSync, writeFileSync } from 'node:fs';",
    'writePrivateAtomic(join(runDir, MOTION_OFFER_FILE), text);', 'writeFileSync(join(runDir, MOTION_OFFER_FILE), text);'] },
  'q7-written-without-0600': { file: 'motion/picks.ts', versions: ['old'], edits: [
    "import { readFileSync } from 'node:fs';", "import { readFileSync, writeFileSync } from 'node:fs';",
    'writePrivateAtomic(path, ', 'writeFileSync(path, '] },
  'kinds-adds-instead-of-replaces': { file: 'motion/offer.ts', versions: ['old'], edits: [
    "const offered = inp.kinds ? inp.kinds.includes(k.id) : status === 'detected';",
    "const offered = (inp.kinds ? inp.kinds.includes(k.id) : false) || status === 'detected';"] },
  'house-defaults-file-order-lost': { file: 'motion/house-defaults.ts', versions: ['old'], edits: [
    'defaults[kind] = [...new Set(ids as string[])];', 'defaults[kind] = [...new Set(ids as string[])].sort();'] },
};
