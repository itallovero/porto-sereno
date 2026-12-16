// node tools/thumbs.mjs <url-relativa-glb> <saida.png> [yaw] [pitch] [dist]  (requer vite dev rodando em :5173)
import { chromium } from 'playwright';
const [,, f, out, yaw = 35, pitch = 20, dist = 1.6] = process.argv;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 900, height: 600 } });
await p.goto(`http://localhost:5173/tools/viewer.html?f=${encodeURIComponent(f)}&yaw=${yaw}&pitch=${pitch}&dist=${dist}`);
await p.waitForFunction(() => window.__ready, null, { timeout: 180000 });
console.log(JSON.stringify(await p.evaluate(() => window.__ready)));
await p.screenshot({ path: out });
await b.close();
