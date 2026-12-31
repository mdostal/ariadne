// The house motion budget as plain JavaScript: test/ui-motion-guard.test.ts from "export const BUDGET_PROPS" to the end
// of motionBudget, with its TypeScript types taken out (story motion-picks-apply, D-F). `ariadne motion apply` runs this
// text before it writes a patch and copies it, word for word, into the patch's motion-guard.test.mjs. Keep it equal to
// the house guard: test/motion-guard-copy.test.ts compares the two (whitespace and comments aside).
export const BUDGET_PROPS = new Set(['transform', 'opacity', 'color', 'background-color', 'border-color', 'box-shadow', 'outline-color', 'background-size', 'none']);
export const MAX_MS = 320;
export const MAX_TRAVEL_PX = 4;

/** The rule ids a finding of motionBudget carries: the ids of budget.json's rules, in its order. */
export const BUDGET_RULES = [
  'max-duration', 'max-travel', 'scale-range', 'properties', 'no-keyframes', 'no-view-transitions', 'no-rotate-skew-3d',
  'hover-media', 'reduced-motion',
];

/** The style rules of a stylesheet with the at-rules around each (a small parser: comments out, braces counted). */
function cssRules(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  const out = [];
  const stack = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '{') {
      stack.push({ prelude: text.slice(from, i).trim(), start: i + 1 });
      from = i + 1;
    } else if (c === '}') {
      const open = stack.pop();
      if (!open) continue;
      if (!open.prelude.startsWith('@')) {
        out.push({ prelude: open.prelude, body: text.slice(open.start, i), context: stack.map((s) => s.prelude), line: text.slice(0, open.start).split('\n').length });
      }
      from = i + 1;
    }
  }
  return out;
}

const decls = (body) => body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
  const k = d.indexOf(':');
  return { prop: d.slice(0, k).trim().toLowerCase(), value: d.slice(k + 1).trim() };
});
const toMs = (v) => (v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000);

/**
 * Every way the motion file breaks the budget, as { rule, message }: `rule` is the budget.json rule id and
 * `message` is "<line>: <what>". Empty when it keeps it. A finding in a CSS rule that a preference names, of
 * a kind it allows (matched against the message text, never the rule id), is the owner's pick, not a break.
 * The three whole-file findings (keyframes, view transitions, no reduced-motion block) are never excused.
 */
export function motionBudget(css, prefs = MOTION_PREFERENCES) {
  const bad = [];
  let cssRule = null;
  const push = (rule, message) => {
    const what = message.replace(/^\d+: /, '');
    if (cssRule && prefs.some((p) => p.selector.test(cssRule.prelude) && p.allows.test(what))) return;
    bad.push({ rule, message });
  };
  if (/@(?:-[a-z]+-)?keyframes\b|(?<![\w-])animation(?:-[a-z-]+)?\s*:/i.test(css)) bad.push({ rule: 'no-keyframes', message: '0: animations and keyframes are not in the budget (transitions only)' });
  if (/view-transition|scroll-behavior\s*:\s*smooth/i.test(css)) bad.push({ rule: 'no-view-transitions', message: '0: view transitions and smooth scrolling are not in the budget' });
  const rules = cssRules(css);
  let reducedOff = false;
  for (const r of rules) {
    cssRule = r;
    const inHover = r.context.some((c) => /^@media[^{]*\(\s*hover\s*:\s*hover\s*\)/i.test(c));
    const inReduce = r.context.some((c) => /prefers-reduced-motion\s*:\s*reduce/i.test(c));
    for (const { prop, value } of decls(r.body)) {
      if (prop === 'transition' || prop === 'transition-property' || prop === 'transition-duration') {
        if (inReduce && /^none$/i.test(value)) reducedOff = true;
        for (const part of value.split(/,(?![^(]*\))/)) {
          const words = part.trim().split(/\s+/);
          if (prop !== 'transition-duration') {
            const name = words.find((w) => /^[a-z-]+$/i.test(w) && !/^(?:ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)$/i.test(w));
            if (name && !BUDGET_PROPS.has(name.toLowerCase())) push('properties', `${r.line}: transition of "${name}" (only ${[...BUDGET_PROPS].filter((p) => p !== 'none').join(', ')})`);
          }
          for (const d of part.match(/(?<![\w.(-])\d*\.?\d+m?s\b/g) ?? []) if (toMs(d) > MAX_MS) push('max-duration', `${r.line}: ${d} is over ${MAX_MS} ms`);
        }
      }
      if (prop === 'transform' && !/^none$/i.test(value)) {
        for (const m of value.matchAll(/translate[XY]?\(([^)]*)\)/gi)) for (const n of m[1].split(',')) {
          const px = parseFloat(n);
          if (!/px\s*$/.test(n.trim()) && px !== 0) push('max-travel', `${r.line}: ${m[0]} travels in a unit other than px`);
          else if (Math.abs(px) > MAX_TRAVEL_PX) push('max-travel', `${r.line}: ${m[0]} travels over ${MAX_TRAVEL_PX} px`);
        }
        for (const m of value.matchAll(/scale\(([^)]*)\)/gi)) for (const n of m[1].split(',')) {
          const k = parseFloat(n);
          if (k < 0.95 || k > 1.05) push('scale-range', `${r.line}: ${m[0]} is outside 0.95-1.05`);
        }
        for (const m of value.matchAll(/scale([XY])\(([^)]*)\)/gi)) {
          const k = parseFloat(m[2]);
          if (k !== 0 && k !== 1) push('scale-range', `${r.line}: ${m[0]} (a line draws from scale${m[1]}(0) to scale${m[1]}(1); nothing else scales on one axis)`);
        }
        if (/\brotate|skew|perspective|matrix/i.test(value)) push('no-rotate-skew-3d', `${r.line}: ${value} (no rotation, skew or 3D)`);
        if (/:hover/.test(r.prelude) && !inHover && !inReduce) push('hover-media', `${r.line}: a hover that moves (${r.prelude}) outside @media (hover: hover)`);
      }
    }
  }
  if (!reducedOff) bad.push({ rule: 'reduced-motion', message: '0: no @media (prefers-reduced-motion: reduce) block that sets transition: none' });
  return bad;
}
