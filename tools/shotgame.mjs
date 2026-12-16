// Captura de tela do jogo real (Playwright). Uso: node tools/shotgame.mjs out.png "<js antes da captura>" [w h url]
import { chromium } from 'playwright';
const [out, script = '', w = 1600, h = 900, url = 'http://localhost:5173/?autostart=1'] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-gl=angle', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: +w, height: +h } });
const logs = [];
p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text()); });
p.on('pageerror', e => logs.push('pageerror: ' + e.message));
await p.goto(url);
await p.waitForFunction(() => window.__game && window.__ui && window.__ui.mode !== 'boot', null, { timeout: 180000 });
if (script) { const r = await p.evaluate(script); if (r !== undefined) console.log('result', JSON.stringify(r)); }
await p.waitForTimeout(500);
await p.screenshot({ path: out });
const st = await p.evaluate(() => ({ fps: window.__game.fps.toFixed(1), calls: window.__game.stats.drawCalls, tris: window.__game.stats.tris }));
console.log(JSON.stringify(st));
console.log(logs.slice(0, 15).join('\n'));
await b.close();
