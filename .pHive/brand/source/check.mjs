import { cr, oklch } from '/pantheon/scratch/ariadne/brand/contrast.mjs';
import { colors, pairs } from './defs.mjs';

export const C = { light: {}, dark: {} };
for (const [k, , l, d] of colors) { C.light[k] = l; C.dark[k] = d; }

export function contrastRows() {
  return pairs.map(([kind, fg, bg, note]) => {
    const min = kind === 'text' ? 4.5 : 3;
    const l = cr(C.light[fg], C.light[bg]), d = cr(C.dark[fg], C.dark[bg]);
    return { kind, fg, bg, note: note || '', light: +l.toFixed(2), dark: +d.toFixed(2), min, pass: l >= min && d >= min };
  });
}

// Colour-vision-deficiency simulation: Machado, Oliveira and Fernandes (2009), severity 1.0, linear sRGB.
const M = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
};
const h2r = h => [0, 2, 4].map(i => parseInt(h.slice(1 + i, 3 + i), 16) / 255);
const lin = c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const gam = c => c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
const r2h = rgb => '#' + rgb.map(v => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
export function simulate(hex, type) {
  if (type === 'normal') return hex;
  const l = h2r(hex).map(lin), m = M[type];
  return r2h(m.map(row => gam(Math.max(0, Math.min(1, row[0] * l[0] + row[1] * l[1] + row[2] * l[2])))));
}
const lab = h => { const [L, Cc, H] = oklch(h); return [L, Cc * Math.cos(H * Math.PI / 180), Cc * Math.sin(H * Math.PI / 180)]; };
export const dE = (a, b) => { const x = lab(a), y = lab(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) * 100; };
export const dL = (a, b) => Math.abs(oklch(a)[0] - oklch(b)[0]) * 100;

export const CVD = ['normal', 'protan', 'deutan', 'tritan'];
// thread (madder) vs every data / status colour it is drawn over or next to; and adjacent ramp steps.
export function cvdRows() {
  const out = [];
  const against = ['graph-edge-performed', 'graph-edge-inferred', 'crit', 'crit-text', 'score-1', 'score-2', 'score-3', 'score-4', 'score-5', 'relative-q1', 'relative-q2', 'relative-q3', 'relative-q4', 'relative-q5', 'graph-node-fill'];
  for (const mode of ['light', 'dark']) {
    for (const o of against) {
      const row = { mode, a: 'madder', b: o };
      for (const t of CVD) row[t] = +dE(simulate(C[mode].madder, t), simulate(C[mode][o], t)).toFixed(1);
      out.push(row);
    }
  }
  return out;
}
export function rampRows() {
  const out = [];
  for (const mode of ['light', 'dark']) for (const ramp of [['relative-q1', 'relative-q2', 'relative-q3', 'relative-q4', 'relative-q5'], ['score-1', 'score-2', 'score-3', 'score-4', 'score-5']]) {
    for (let i = 0; i < 4; i++) {
      const a = ramp[i], b = ramp[i + 1];
      const row = { mode, a, b, dL: +dL(C[mode][a], C[mode][b]).toFixed(1) };
      for (const t of CVD) row[t] = +dE(simulate(C[mode][a], t), simulate(C[mode][b], t)).toFixed(1);
      out.push(row);
    }
  }
  // edge pair
  for (const mode of ['light', 'dark']) {
    const row = { mode, a: 'graph-edge-performed', b: 'graph-edge-inferred', dL: +dL(C[mode]['graph-edge-performed'], C[mode]['graph-edge-inferred']).toFixed(1) };
    for (const t of CVD) row[t] = +dE(simulate(C[mode]['graph-edge-performed'], t), simulate(C[mode]['graph-edge-inferred'], t)).toFixed(1);
    out.push(row);
  }
  return out;
}

if (process.argv[1].endsWith('check.mjs')) {
  const rows = contrastRows();
  console.table(rows);
  console.log('FAILS:', rows.filter(r => !r.pass));
  console.table(cvdRows());
  console.table(rampRows());
}
