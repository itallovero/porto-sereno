// QA visual: captura as 10 situações exigidas do jogo REAL (Playwright + GPU), 1920x1080, preset Alto.
// Uso: node tools/qa-shots.mjs [--url http://localhost:5173/] [--out docs/screenshots] [--only 3,7]
import { chromium } from 'playwright';
import fs from 'node:fs';
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg('--url', 'http://localhost:5173/');
const OUT = arg('--out', 'docs/screenshots');
const ONLY = arg('--only', '') ? arg('--only', '').split(',').map(Number) : null;
const PRESET = arg('--preset', 'high');
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=angle', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(`${BASE}?autostart=1&nointro=1&preset=${PRESET}`);
await page.waitForFunction(() => window.__ui && window.__ui.mode === 'play' && window.__game.director, null, { timeout: 240000 });
await page.waitForTimeout(4000);
const ev = (f, a) => page.evaluate(f, a);
const sleep = ms => page.waitForTimeout(ms);
const hold = async (k, ms) => { await page.keyboard.down(k); await sleep(ms); await page.keyboard.up(k); };
// helpers de cena no contexto da página
await ev(() => {
  const g = window.__game, V = g.camera.position.constructor;
  window.__qa = {
    V,
    reset() { g.rig.cut = null; g.rig.firstPerson = false; g.godMode = true; g.police.clear(); g.actors.clear(); g.weather.set('limpo', true); g.weather.rain = 0; g.city.wetness = 0; if (g.indoor) g.interiors.leaveNow(); if (g.player.vehicle) g.exitVehicle(); },
    tp(x, z, h) { g.player.setPosition(new V(x, g.physics.groundHeight(x, z, 30) + 0.05, z)); g.player.heading = h; g.rig.yaw = h + Math.PI; g.rig.pitch = -0.12; },
    cut(p, l) { g.rig.cut = { pos: new V(...p), look: new V(...l) }; g.camera.position.copy(g.rig.cut.pos); g.camera.lookAt(g.rig.cut.look); },
  };
});
const shots = [];
async function shot(n, name, desc, fn) {
  if (ONLY && !ONLY.includes(n)) return;
  await ev(() => window.__qa.reset());
  await sleep(300);
  const info = await fn();
  const file = `${OUT}/${String(n).padStart(2, '0')}-${name}.png`;
  await page.screenshot({ path: file });
  const st = await ev(() => ({ fps: +window.__game.fps.toFixed(1), drawCalls: window.__game.stats.drawCalls, hora: +window.__game.env.hour.toFixed(1) }));
  shots.push({ n, file, desc, ...st, info });
  console.log(n, name, JSON.stringify({ ...st, info }));
}

await shot(1, 'andando-terceira-pessoa', 'Rafa caminhando na calçada do Centro, câmera em terceira pessoa', async () => {
  await ev(() => { window.__game.env.hour = 9.5; window.__qa.tp(-60, 217.6, Math.PI / 2); });
  await sleep(2500); await page.keyboard.down('KeyW'); await sleep(1400);
  setTimeout(() => page.keyboard.up('KeyW'), 900);
  return null;
});
await shot(2, 'primeira-pessoa', 'Câmera em primeira pessoa (tecla V) com a pistola na mira', async () => {
  await ev(async () => { const g = window.__game; g.env.hour = 16; window.__qa.tp(-150, 60.5, Math.PI / 2); await g.combat.give('pistol', 30); g.combat.equip(g.combat.owned.findIndex(w => w.def.id === 'pistol')); });
  await page.keyboard.press('KeyV'); await sleep(1500);
  await page.mouse.move(960, 540); await page.mouse.down({ button: 'right' }); await sleep(900);
  setTimeout(() => page.mouse.up({ button: 'right' }), 400);
  return await ev(() => ({ primeiraPessoa: window.__game.rig.firstPerson }));
});
await ev(() => { window.__game.rig.firstPerson = false; });
await shot(3, 'dirigindo', 'Dirigindo um esportivo pela avenida (câmera de perseguição)', async () => {
  await ev(async () => { const g = window.__game; g.env.hour = 17.6; const V = window.__qa.V; const v = await g.spawnVehicle('h_c63', new V(-120, 0.6, 57), Math.PI / 2); g.enterVehicle(v); window.__car = v; });
  await sleep(1500); await page.keyboard.down('KeyW'); await sleep(3500);
  setTimeout(() => page.keyboard.up('KeyW'), 600);
  return await ev(() => ({ kmh: Math.round(window.__car.speed * 3.6) }));
});
await shot(4, 'centro-dia', 'Centro de Porto Sereno de dia (vista aérea baixa)', async () => {
  await ev(() => { window.__game.env.hour = 11; window.__qa.tp(-60, 0, 0); window.__qa.cut([-20, 38, 110], [-110, 0, -60]); });
  await sleep(4500); return null;
});
await shot(5, 'centro-noite', 'Centro à noite: postes, fachadas acesas, faróis', async () => {
  await ev(() => { window.__game.env.hour = 21.5; window.__qa.tp(-150, 118, 0); window.__qa.cut([-152, 5.5, 129], [-70, 3, 121]); });
  await sleep(5000); return null;
});
await shot(6, 'pedestres-transito', 'Cruzamento com pedestres e trânsito (fim de tarde)', async () => {
  await ev(() => { window.__game.env.hour = 16.8; window.__qa.tp(-34, 8, 0); window.__qa.cut([-24, 7, 14], [-38, 1, -20]); });
  await sleep(5000);
  return await ev(() => ({ pedestres: window.__game.peds.list.filter(p => p.alive).length, carros: window.__game.traffic.cars.filter(c => c.active).length }));
});
await shot(7, 'policia', 'Procurado (3 estrelas): viaturas com sirene cercando o carro do jogador', async () => {
  await ev(async () => { const g = window.__game; g.env.hour = 19.2; const V = window.__qa.V; const v = await g.spawnVehicle('h_c63', new V(-150, 0.6, 123), Math.PI / 2); g.enterVehicle(v); g.police.setLevel(3); g.police.lastSeen.copy(v.position()); g.police.lastSeenT = g.time; });
  let near = 999;
  for (let i = 0; i < 40 && near > 22; i++) { await sleep(1000); near = await ev(() => Math.min(999, ...window.__game.police.cars.map(c => c.v.position().distanceTo(window.__game.player.vehicle.position())))); }
  await sleep(1200);
  return await ev(() => ({ estrelas: window.__game.police.level, viaturas: window.__game.police.cars.length }));
});
await shot(8, 'combate', 'Tiroteio com fuzil contra membros dos Corvos', async () => {
  await ev(async () => {
    const g = window.__game, V = window.__qa.V; g.env.hour = 15;
    window.__qa.tp(-60, 217.6, Math.PI / 2);
    await g.combat.give('rifle', 120); g.combat.equip(g.combat.owned.findIndex(w => w.def.id === 'rifle'));
    for (const [x, z] of [[-44, 216], [-41, 219.5], [-47, 221]]) { const a = await g.actors.spawn(new V(x, 0, z), { weapon: 'pistol', hp: 400, aggro: true, heading: -Math.PI / 2, tag: 'qa' }); }
  });
  await sleep(1200);
  await ev(() => { const g = window.__game; const t = g.actors.list[0]; const d = t.pos.clone().setY(t.pos.y + 1.2).sub(g.camera.position).normalize(); g.rig.yaw = Math.atan2(-d.x, -d.z); g.rig.pitch = Math.asin(d.y); });
  await page.mouse.move(960, 540); await page.mouse.down({ button: 'right' }); await sleep(500);
  await page.mouse.down({ button: 'left' }); await sleep(650);
  const r = await ev(() => ({ inimigos: window.__game.actors.list.length }));
  setTimeout(async () => { await page.mouse.up({ button: 'left' }); await page.mouse.up({ button: 'right' }); }, 250);
  return r;
});
await page.mouse.up({ button: 'left' }).catch(() => {}); await page.mouse.up({ button: 'right' }).catch(() => {});
await shot(9, 'interior', 'Interior acessível: apartamento do Rafa à noite', async () => {
  await ev(async () => { const g = window.__game; g.env.hour = 21; await g.interiors.enter('apartamento'); });
  await sleep(2500);
  await ev(() => { const it = window.__game.indoor; window.__qa.cut(it.w(-0.5, 4.2, 2.5).toArray(), it.w(0, -2, 1.0).toArray()); });
  await sleep(1500); return null;
});
await shot(10, 'chuva', 'Tempestade ao entardecer: chuva, asfalto molhado e reflexos', async () => {
  await ev(() => { const g = window.__game; g.env.hour = 18.4; g.weather.set('tempestade', true); g.weather.rain = 1; g.city.wetness = 1; window.__qa.tp(-60, 123 - 8.5, Math.PI / 2); window.__qa.cut([-75, 2.4, 118], [-30, 2, 124]); });
  await sleep(6000); return null;
});
await ev(() => window.__qa.reset());
fs.writeFileSync(`${OUT}/index.json`, JSON.stringify({ when: new Date().toISOString(), preset: PRESET, resolution: '1920x1080', shots, errors }, null, 2));
console.log('erros de console:', errors.length, errors.slice(0, 3));
await browser.close();
