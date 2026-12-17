// Starts the repo's fixture apps (test/fixtures) on 127.0.0.1 and keeps them up until SIGTERM.
// Writes their URLs to <out>. Usage: node --import tsx run-fixtures.ts <out.json>
import { writeFileSync } from 'node:fs';
import { startExemplarSite } from '../../test/fixtures/exemplar-site.ts';
import { startFixture } from '../../test/fixtures/server.ts';
const ex = await startExemplarSite();
const fx = await startFixture();
writeFileSync(process.argv[2], JSON.stringify({ exemplar: ex.url, fixture: fx.url }));
const stop = async () => { await ex.close(); await fx.close(); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
setInterval(() => {}, 1 << 30);
