// node tools/shot.mjs <url-path-with-query> <out.png> [w] [h]
import { chromium } from 'playwright';
const [,, u, out, w = 1400, h = 700] = process.argv;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: +w, height: +h } });
p.on('pageerror', e => console.log('PAGEERROR', e.message));
await p.goto('http://localhost:5173' + u);
await p.waitForFunction(() => window.__ready, null, { timeout: 180000 });
console.log(JSON.stringify(await p.evaluate(() => window.__ready)));
await p.screenshot({ path: out }); await b.close();
