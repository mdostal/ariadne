// node edit.mjs <file> <find1> <replace1> [<find2> <replace2> ...]: each find must occur exactly once.
import { readFileSync, writeFileSync } from 'node:fs';
const [file, ...pairs] = process.argv.slice(2);
let t = readFileSync(file, 'utf8');
for (let i = 0; i < pairs.length; i += 2) {
  const n = t.split(pairs[i]).length - 1;
  if (n !== 1) { console.error(`${file}: "${pairs[i]}" occurs ${n} times`); process.exit(1); }
  t = t.replace(pairs[i], () => pairs[i + 1]);
}
writeFileSync(file, t);
