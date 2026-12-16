// Medição de desempenho real por preset (Playwright + Chromium com GPU do sistema).
// Para cada preset: página nova, 3 pontos de vista fixos, 8 s de amostragem de tempos de quadro via requestAnimationFrame.
// Uso: node tools/perf.mjs [--url http://localhost:5173/] [--out docs/perf-results.json] [--presets low,medium,...] [--secs 8]
import { chromium } from 'playwright';
import fs from 'node:fs';
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg('--url', 'http://localhost:5173/');
const OUT = arg('--out', 'docs/perf-results.json');
const PRESETS = arg('--presets', 'low,medium,high,ultra,cinematic').split(',');
const SECS = +arg('--secs', '8');
const VSYNC = process.argv.includes('--vsync');
const W = +arg('--w', '1920'), H = +arg('--h', '1080');
const VIEWS = [
  { name: 'Centro (rua, dia)', pos: [-60, 1.7, 205], look: [-60, 1.5, 120], hour: 13 },
  { name: 'Avenida da orla (tarde)', pos: [140, 6, 120], look: [140, 3, -60], hour: 17.5 },
  { name: 'Centro à noite (luzes)', pos: [-20, 12, 40], look: [-120, 4, -40], hour: 22 },
];
const browser = await chromium.launch({ args: ['--use-gl=angle', '--enable-gpu', '--ignore-gpu-blocklist', ...(VSYNC ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit'])] });
const out = { when: new Date().toISOString(), resolution: `${W}x${H}`, secsPerView: SECS, vsync: VSYNC, notes: VSYNC ? 'Chromium (Playwright) com vsync normal do navegador (teto = taxa do monitor); números reais desta máquina.' : 'Chromium (Playwright) com --disable-gpu-vsync/--disable-frame-rate-limit (sem teto); números reais desta máquina, não estimativas.', presets: {} };
for (const p of PRESETS) {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto(`${BASE}?autostart=1&nointro=1&preset=${p}`);
  await page.waitForFunction(() => window.__ui && window.__ui.mode === 'play' && window.__game.director, null, { timeout: 240000 });
  await page.waitForTimeout(6000);
  const views = [];
  for (const v of VIEWS) {
    const r = await page.evaluate(async ([v, secs]) => {
      const g = window.__game, V = g.camera.position.constructor;
      g.env.hour = v.hour; g.player.setPosition(new V(v.pos[0], 0.05, v.pos[2]));
      g.rig.cut = { pos: new V(...v.pos), look: new V(...v.look) };
      g.camera.position.copy(g.rig.cut.pos); g.camera.lookAt(g.rig.cut.look);
      await new Promise(r => setTimeout(r, 3500)); // streaming / compilação de shaders
      const times = []; let last = performance.now(); const slowMs = 1000 / 50; const end = last + secs * 1000;
      let calls = 0, tris = 0, n = 0;
      await new Promise(res => { const f = t => { times.push(t - last); last = t; calls += g.stats.drawCalls; tris += g.stats.tris; n++; if (t < end) requestAnimationFrame(f); else res(); }; requestAnimationFrame(f); });
      times.shift(); const slow = times.filter(t => t > 25).length; times.sort((a, b) => a - b);
      const avg = times.reduce((a, b) => a + b, 0) / times.length;
      const mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
      return { view: v.name, fpsMedio: +(1000 / avg).toFixed(1), msMedio: +avg.toFixed(2), msP95: +times[Math.floor(times.length * 0.95)].toFixed(2), msP99: +times[Math.floor(times.length * 0.99)].toFixed(2), quadros: times.length, quadrosAcima25ms: slow, drawCalls: Math.round(calls / n), triangulos: Math.round(tris / n), resolucaoInterna: (g.resScale * g.dynScale).toFixed(2), heapJS_MB: mem };
    }, [v, SECS]);
    views.push(r); console.log(p, JSON.stringify(r));
  }
  out.presets[p] = { views, erros: errs };
  await page.close();
}
const gpu = await (async () => { const pg = await browser.newPage(); const s = await pg.evaluate(() => { const c = document.createElement('canvas').getContext('webgl2'); const e = c.getExtension('WEBGL_debug_renderer_info'); return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : '?'; }); await pg.close(); return s; })();
out.gpu = gpu;
await browser.close();
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log('GPU', gpu);
