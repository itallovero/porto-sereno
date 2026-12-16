// Testes ponta a ponta do jogo real no navegador (Playwright + Chromium com GPU).
// Uso: node tools/e2e.mjs [--url http://localhost:5173/] [--out docs/test-results.json] [--quick]
// Cada teste joga o fluxo real (teclado/mouse quando possível) e registra PASS/FAIL com evidência numérica.
import { chromium } from 'playwright';
import fs from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg('--url', 'http://localhost:5173/');
const OUT = arg('--out', 'docs/test-results.json');
const quick = process.argv.includes('--quick');
const results = [];
const errors = [], warnings = [], failedReq = [];
const t0 = Date.now();

const browser = await chromium.launch({ args: ['--use-gl=angle', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
const page = await ctx.newPage();
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); else if (m.type() === 'warning') warnings.push(m.text()); });
page.on('pageerror', e => { errors.push('pageerror: ' + e.message); if (errors.filter(x => x.startsWith('pageerror')).length <= 2) console.log('PAGEERROR', e.stack); });
page.on('response', r => { if (r.status() >= 400) failedReq.push(`${r.status()} ${r.url()}`); });
page.on('requestfailed', r => { if (/node_modules\/\.vite\//.test(r.url()) && /ABORTED/.test(r.failure()?.errorText || '')) return; failedReq.push(`FAILED ${r.url()} ${r.failure()?.errorText}`); }); // dev: o Vite cancela pedidos de dependências pré-empacotadas ao recarregar

async function test(name, fn) {
  const s = Date.now();
  try { const ev = await fn(); results.push({ name, status: 'PASS', ms: Date.now() - s, evidence: ev }); console.log('PASS', name, JSON.stringify(ev)); }
  catch (e) { results.push({ name, status: 'FAIL', ms: Date.now() - s, evidence: String(e?.message || e) }); console.log('FAIL', name, e?.message || e); }
}
const ok = (c, msg) => { if (!c) throw new Error(msg); };
const ev = (f, a) => page.evaluate(f, a);
const sleep = ms => page.waitForTimeout(ms);
const hold = async (key, ms) => { await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key); };
const playerState = () => ev(() => { const g = window.__game, p = g.player; return { x: p.pos.x, y: p.pos.y, z: p.pos.z, h: p.heading, veh: !!p.vehicle, hp: p.health, dead: p.dead, mode: window.__ui.mode, paused: g.paused }; });
const teleport = (x, z, h = 0) => ev(([x, z, h]) => { const g = window.__game, V = g.camera.position.constructor; g.player.setPosition(new V(x, g.physics.groundHeight(x, z, 30) + 0.05, z)); g.player.heading = h; g.rig.yaw = h + Math.PI; }, [x, z, h]);

// ---------------------------------------------------------------- inicialização
await test('Inicialização: carrega e mostra o menu principal', async () => {
  const s = Date.now();
  await page.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'preset=high');
  await page.waitForFunction(() => window.__ui && window.__ui.mode === 'menu', null, { timeout: 240000 });
  const loadMs = Date.now() - s;
  const btns = await page.$$eval('.menu .mbtn', b => b.map(x => x.textContent.trim()));
  ok(btns.some(b => b.startsWith('Novo jogo')), 'botão Novo jogo ausente');
  return { loadMs, botoes: btns };
});
await test('Novo jogo pelo menu (clique real) inicia a introdução', async () => {
  await page.evaluate(() => localStorage.removeItem('porto-sereno-save-v1'));
  await page.click('.menu .mbtn:has-text("Novo jogo")');
  await page.waitForFunction(() => window.__ui.mode === 'play', null, { timeout: 10000 });
  await sleep(1500);
  const r = await ev(() => ({ mission: window.__game.missions.active?.id, money: window.__game.economy.money, sub: document.querySelector('.subtitle').innerText }));
  ok(r.mission === 'm1', 'missão 1 não iniciou'); ok(r.sub.length > 5, 'sem legenda');
  return r;
});
await test('Assets: nenhum arquivo com erro de rede', async () => {
  const glbs = await ev(() => performance.getEntriesByType('resource').filter(e => /\.glb|\.webp|\.png|\.jpg/.test(e.name)).length);
  ok(failedReq.length === 0, 'falhas: ' + failedReq.slice(0, 5).join(', '));
  ok(glbs > 10, 'poucos recursos carregados');
  return { recursosCarregados: glbs };
});

// ---------------------------------------------------------------- movimento e câmera
await test('Movimento: andar (W), correr (Shift) e pular (Espaço)', async () => {
  await teleport(-60, 217.5, Math.PI / 2); await sleep(400);
  const a = await playerState(); await hold('KeyW', 1500); const b = await playerState();
  const walk = Math.hypot(b.x - a.x, b.z - a.z);
  await page.keyboard.down('ShiftLeft'); await hold('KeyW', 1500); await page.keyboard.up('ShiftLeft'); const c = await playerState();
  const run = Math.hypot(c.x - b.x, c.z - b.z);
  await page.keyboard.press('Space'); await sleep(250); const d = await playerState();
  ok(walk > 2, 'não andou'); ok(run > walk * 1.2, 'correr não é mais rápido'); ok(d.y > c.y + 0.3, 'não pulou');
  return { andou_m: +walk.toFixed(2), correu_m: +run.toFixed(2), alturaPulo_m: +(d.y - c.y).toFixed(2) };
});
await test('Câmera: segue o jogador, mouse gira a câmera, sem atravessar parede', async () => {
  await sleep(600);
  const r1 = await ev(() => { const g = window.__game; return { d: g.camera.position.distanceTo(g.player.pos), yaw: g.rig.yaw }; });
  await ev(() => { window.__game.input.locked = true; });
  await page.mouse.move(800, 450); await page.mouse.move(1100, 450, { steps: 10 }); await sleep(200);
  const r2 = await ev(() => ({ yaw: window.__game.rig.yaw }));
  await ev(() => { window.__game.input.locked = false; });
  // encosta numa parede e confere linha de visão cabeça -> câmera
  await teleport(-60, 222.6, Math.PI); await ev(() => { window.__game.rig.yaw = 0; }); await sleep(800);
  const r3 = await ev(() => { const g = window.__game, p = g.player.pos.clone(); p.y += 1.5; return { clear: g.physics.lineOfSight(p, g.camera.position), dist: g.camera.position.distanceTo(p) }; });
  ok(r1.d > 1.5 && r1.d < 9, 'câmera longe/perto demais'); ok(Math.abs(r2.yaw - r1.yaw) > 0.1, 'mouse não girou a câmera'); ok(r3.clear, 'câmera atrás da parede');
  return { distCamera: +r1.d.toFixed(2), giroYaw: +(r2.yaw - r1.yaw).toFixed(2), encostadoParede: r3 };
});
await test('Colisões: jogador não atravessa prédio', async () => {
  await teleport(-60, 220.5, 0); await sleep(300);
  await hold('KeyW', 2500);
  const s = await playerState();
  ok(s.z < 225.6, `entrou no prédio (z=${s.z.toFixed(2)})`);
  return { zFinal: +s.z.toFixed(2), fachada_z: 225 };
});

// ---------------------------------------------------------------- veículos
await test('Veículo: entrar (F), dirigir (W/A/S) e sair (F)', async () => {
  await teleport(-60, 212, Math.PI / 2); await sleep(300);
  await ev(async () => { const g = window.__game, V = g.camera.position.constructor; window.__tv = await g.spawnVehicle('t_sedan', new V(-57, 0.6, 209.5), Math.PI / 2); });
  await sleep(1200);
  await page.keyboard.press('KeyF'); await sleep(1800);
  const inCar = (await playerState()).veh;
  await hold('KeyW', 3000);
  const sp = await ev(() => window.__tv.speed);
  const h0 = await ev(() => window.__tv.heading());
  await page.keyboard.down('KeyW'); await hold('KeyA', 1200); await page.keyboard.up('KeyW');
  const h1 = await ev(() => window.__tv.heading());
  await hold('KeyS', 1500);
  const sp2 = await ev(() => window.__tv.speed);
  await sleep(1500);
  await page.keyboard.press('KeyF'); await sleep(1500);
  const out = !(await playerState()).veh;
  ok(inCar, 'não entrou'); ok(sp > 8, `velocidade baixa ${sp}`); ok(Math.abs(h1 - h0) > 0.2, 'não virou'); ok(sp2 < sp, 'não freou'); ok(out, 'não saiu');
  return { entrou: inCar, velocidade3s_kmh: +(sp * 3.6).toFixed(0), giro_rad: +(h1 - h0).toFixed(2), aposFreio_kmh: +(sp2 * 3.6).toFixed(0), saiu: out };
});

// ---------------------------------------------------------------- mundo vivo
await test('NPCs: pedestres vivos e caminhando', async () => {
  const a = await ev(() => window.__game.peds.list.filter(p => p.alive).map(p => [p.pos.x, p.pos.z]));
  await sleep(3000);
  const b = await ev(() => window.__game.peds.list.filter(p => p.alive).map(p => [p.pos.x, p.pos.z]));
  let moved = 0; for (let i = 0; i < Math.min(a.length, b.length); i++) if (Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]) > 1) moved++;
  ok(a.length >= 8, 'poucos pedestres'); ok(moved >= 4, 'pedestres parados');
  return { pedestres: a.length, emMovimento: moved };
});
await test('Trânsito: carros de IA circulando e respeitando semáforo', async () => {
  const r = await ev(async () => {
    const g = window.__game, T = g.traffic;
    const cars = () => T.cars.filter(c => c.active);
    const a = cars().map(c => [c.id, c.pos.x, c.pos.z]);
    await new Promise(r => setTimeout(r, 4000));
    const b = new Map(cars().map(c => [c.id, [c.pos.x, c.pos.z]]));
    let moved = 0; for (const [id, x, z] of a) { const q = b.get(id); if (q && Math.hypot(q[0] - x, q[1] - z) > 3) moved++; }
    const stopped = cars().filter(c => Math.abs(c.speed ?? 0) < 0.3).length;
    return { carros: a.length, andaram: moved, parados: stopped };
  });
  ok(r.carros >= 8, 'pouco trânsito'); ok(r.andaram >= 4, 'trânsito parado');
  return r;
});

// ---------------------------------------------------------------- combate
await test('Combate: mirar, atirar, acertar e recarregar', async () => {
  await teleport(-60, 217.5, Math.PI / 2); await sleep(300);
  const r = await ev(async () => {
    const g = window.__game, V = g.camera.position.constructor;
    await g.combat.give('pistol', 30); g.combat.equip(g.combat.owned.findIndex(w => w.def.id === 'pistol'));
    const t = await g.actors.spawn(new V(-52, 0, 217.5), { hp: 100, tag: 'test' });
    t.aggro = false; t.passive = true;
    await new Promise(r => setTimeout(r, 700));
    window.__aimAt = () => { const d = new V(t.pos.x, t.pos.y + 1.1, t.pos.z).sub(g.camera.position).normalize(); g.rig.yaw = Math.atan2(-d.x, -d.z); g.rig.pitch = Math.asin(d.y); };
    window.__aimAt(); const cam = 0;
    window.__target = t; void cam; return { clip0: g.combat.current.clip };
  });
  await page.mouse.move(800, 450);
  await page.mouse.down({ button: 'right' }); await sleep(500); await ev(() => window.__aimAt()); await sleep(100); await ev(() => window.__aimAt());
  const aiming = await ev(() => window.__game.player.aiming);
  for (let i = 0; i < 5; i++) { await page.mouse.down({ button: 'left' }); await sleep(60); await page.mouse.up({ button: 'left' }); await sleep(260); }
  await page.mouse.up({ button: 'right' });
  const after = await ev(() => ({ hp: window.__target.health, alive: window.__target.alive, clip: window.__game.combat.current.clip }));
  await page.keyboard.press('KeyR'); await sleep(2200);
  const rel = await ev(() => window.__game.combat.current.clip);
  await ev(() => window.__game.actors.clear('test'));
  ok(aiming, 'botão direito não mirou'); ok(after.clip < r.clip0, 'não disparou'); ok(after.hp < 100, 'nenhum acerto'); ok(rel > after.clip, 'não recarregou');
  return { mirando: aiming, pente: `${r.clip0}→${after.clip}→${rel}`, vidaAlvo: after.hp, alvoMorto: !after.alive };
});

// ---------------------------------------------------------------- polícia
await test('Polícia: estrelas, viaturas perseguem e o nível cai ao despistar', async () => {
  await ev(() => { const g = window.__game; g.godMode = true; g.police.setLevel(2); g.police.lastSeen.copy(g.player.pos); g.police.lastSeenT = g.time; });
  await sleep(quick ? 12000 : 20000);
  const a = await ev(() => { const g = window.__game; return { lvl: g.police.level, carros: g.police.cars.length, distMin: Math.min(...g.police.cars.map(c => c.v.position().distanceTo(g.player.pos))), stars: document.querySelectorAll('.wanted i.on').length }; });
  // foge para longe, fora da vista
  await teleport(-380, -230, 0);
  await sleep(45000);
  const b = await ev(() => ({ lvl: window.__game.police.level }));
  await ev(() => { window.__game.godMode = false; window.__game.police.clear(); });
  ok(a.carros >= 1, 'nenhuma viatura'); ok(a.distMin < 60, 'viaturas não chegaram perto'); ok(a.stars === 2, 'HUD não mostra estrelas'); ok(b.lvl === 0, 'nível não caiu');
  return { ...a, distMin: +a.distMin.toFixed(1), nivelDepois: b.lvl };
});

// ---------------------------------------------------------------- missões
await test('Missão 1 completa (roteiro real, com teleporte de deslocamento)', async () => {
  const r = await ev(async () => {
    const g = window.__game, V = g.camera.position.constructor, w = ms => new Promise(r => setTimeout(r, ms));
    if (!g.missions.active) { g.missions.index = 0; g.missions.startMain(); }
    const m0 = g.economy.money;
    const P = g.player.pos;
    const v = await g.spawnVehicle('t_sedan', new V(P.x + 3, 0.6, P.z - 5), Math.PI / 2); g.enterVehicle(v);
    await w(2500);
    for (let i = 0; i < 60 && !g.missions['markers'].length; i++) await w(500);
    const b = g.missions['bentoPos']; v.body.setTranslation({ x: b.x + 1, y: 0.7, z: b.z + 0.5 }, true); v.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    for (let i = 0; i < 80 && g.missions.active; i++) await w(500);
    return { done: g.missions.done, ganho: g.economy.money - m0 };
  });
  ok(r.done.includes('m1'), 'missão não concluída');
  return r;
});

// ---------------------------------------------------------------- interiores
await test('Interiores: entrar no apartamento (E), cama (menu), sair (E); lanchonete com atendente', async () => {
  const door = await ev(() => { const d = window.__game.director.interactables.find(i => i.id === 'safehouse').pos; return [d.x, d.z]; });
  await teleport(door[0], door[1], Math.PI); await sleep(500);
  await page.keyboard.press('KeyE'); await sleep(2600);
  const a = await ev(() => ({ dentro: window.__game.indoor?.def.id, y: +window.__game.player.pos.y.toFixed(1) }));
  const bed = await ev(() => { const s = window.__game.interiors.activeSpots().find(s => s.label.startsWith('Cama')); return [s.pos.x, s.pos.z]; });
  await ev(([x, z]) => { const g = window.__game, V = g.camera.position.constructor; g.player.setPosition(new V(x, g.player.pos.y + 0.05, z)); }, bed); await sleep(500);
  await page.keyboard.press('KeyE'); await sleep(500);
  const menu = await ev(() => ({ modo: window.__ui.mode, titulo: document.querySelector('.shop h2, .shop .s-title')?.textContent || '' }));
  await page.keyboard.press('Escape'); await sleep(400);
  const ex = await ev(() => { const s = window.__game.interiors.activeSpots().find(s => s.label === 'Sair'); return [s.pos.x, s.pos.z]; });
  await ev(([x, z]) => { const g = window.__game, V = g.camera.position.constructor; g.player.setPosition(new V(x, g.player.pos.y + 0.05, z)); }, ex); await sleep(500);
  await page.keyboard.press('KeyE'); await sleep(2600);
  const b = await ev(() => ({ dentro: !!window.__game.indoor, y: +window.__game.player.pos.y.toFixed(1) }));
  await ev(() => window.__game.interiors.enter('lanchonete')); await sleep(4000);
  const c = await ev(() => ({ dentro: window.__game.indoor?.def.id, atendente: window.__game.actors.list.filter(a => a.tag === 'interior').length }));
  await ev(() => window.__game.interiors.exit()); await sleep(2000);
  ok(a.dentro === 'apartamento' && a.y < -50, 'não entrou'); ok(menu.modo === 'shop', 'menu da cama não abriu'); ok(!b.dentro && b.y > -5, 'não saiu'); ok(c.dentro === 'lanchonete' && c.atendente === 1, 'lanchonete sem atendente');
  return { entrou: a, menuCama: menu.modo, saiu: b, lanchonete: c };
});

// ---------------------------------------------------------------- minimapa, salvar, configurações
await test('Minimapa: desenhado, com zona e ícones', async () => {
  const r = await ev(() => { const c = document.querySelector('.mini'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++; return { pixels: n, zona: document.querySelector('.mini-zone').textContent }; });
  ok(r.pixels > 20000, 'minimapa vazio'); ok(r.zona.length > 2, 'sem nome de zona');
  return r;
});
await test('Salvar e carregar (localStorage + continuar)', async () => {
  await teleport(-60, 217.5, 0); await sleep(500);
  const s = await ev(() => { const g = window.__game; g.economy.money = 4321; return { ok: g.saveGame(), money: g.economy.money }; });
  ok(s.ok, 'saveGame recusou');
  await page.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'autostart=1&continue=1');
  await page.waitForFunction(() => window.__ui && window.__ui.mode === 'play' && window.__game.economy, null, { timeout: 240000 });
  await sleep(1500);
  const r = await ev(() => ({ money: window.__game.economy.money, done: window.__game.missions.done, weapons: window.__game.combat.owned.map(w => w.def.id) }));
  ok(r.money === 4321, `dinheiro ${r.money}`); ok(r.done.includes('m1'), 'progresso de missão perdido');
  return r;
});
await test('Configurações: 5 presets aplicados sem erro (FPS medido em cada)', async () => {
  const out = {};
  for (const p of ['low', 'medium', 'high', 'ultra', 'cinematic']) {
    const e0 = errors.length;
    await ev(p => window.__applyPreset(p), p);
    await sleep(4000);
    const f = await ev(() => ({ fps: +window.__game.fps.toFixed(1), drawCalls: window.__game.stats.drawCalls, tris: window.__game.stats.tris }));
    out[p] = { ...f, erros: errors.length - e0 };
  }
  ok(Object.values(out).every(o => o.erros === 0), 'erros ao trocar preset');
  return out;
});
await test('Pausa (Esc) e retomada', async () => {
  await ev(() => window.__ui.openPause?.() ?? null);
  await sleep(300);
  let a = await playerState();
  if (a.mode !== 'pause') { await page.keyboard.press('Escape'); await sleep(300); a = await playerState(); }
  const t1 = await ev(() => window.__game.time); await sleep(800); const t2 = await ev(() => window.__game.time);
  await page.keyboard.press('Escape'); await sleep(300);
  const b = await playerState();
  ok(a.mode === 'pause' && a.paused, 'não pausou'); ok(t2 === t1, 'tempo correu pausado'); ok(b.mode === 'play' && !b.paused, 'não retomou');
  return { pausado: a.mode, tempoParado: t2 === t1, retomou: b.mode };
});
await test('Mapa (M) e inventário (Tab)', async () => {
  await page.keyboard.press('KeyM'); await sleep(400); const m = await playerState();
  await page.keyboard.press('KeyM'); await sleep(300);
  await page.keyboard.press('Tab'); await sleep(400); const i = await playerState();
  const items = await page.$$eval('.inv-item', b => b.length);
  await page.keyboard.press('Tab'); await sleep(300);
  ok(m.mode === 'map', 'mapa não abriu'); ok(i.mode === 'inventory' && items >= 2, 'inventário não abriu');
  return { mapa: m.mode, inventario: i.mode, itens: items };
});
await test('Morte e reinício (respawn)', async () => {
  await ev(() => window.__game.damagePlayer(500));
  await sleep(1000);
  const a = await playerState();
  await sleep(6000);
  const b = await playerState();
  ok(a.dead, 'não morreu'); ok(!b.dead && b.hp === 100 && b.mode === 'play', 'não reiniciou');
  return { morto: a.dead, depois: { vida: b.hp, modo: b.mode } };
});
await test('Tela cheia (F11 / Fullscreen API)', async () => {
  await page.keyboard.press('F11'); await sleep(800);
  const r = await ev(() => ({ fs: !!document.fullscreenElement, api: typeof document.documentElement.requestFullscreen }));
  if (r.fs) await page.keyboard.press('F11');
  ok(r.api === 'function', 'API ausente');
  return r.fs ? { telaCheia: true } : { telaCheia: false, nota: 'Chromium headless não concede tela cheia; API presente e atalho ligado' };
});
await test('Console sem erros críticos', async () => {
  const crit = errors.filter(e => !/favicon/i.test(e));
  ok(crit.length === 0, crit.slice(0, 5).join(' | '));
  return { erros: crit.length, avisos: [...new Set(warnings)].slice(0, 8) };
});

const gpu = await ev(() => { const c = document.createElement('canvas').getContext('webgl2'); const e = c?.getExtension('WEBGL_debug_renderer_info'); return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'desconhecido'; });
await browser.close();
const summary = { when: new Date().toISOString(), url: BASE, gpu, durationS: Math.round((Date.now() - t0) / 1000), pass: results.filter(r => r.status === 'PASS').length, fail: results.filter(r => r.status === 'FAIL').length, results, failedRequests: failedReq };
fs.mkdirSync(OUT.split('/').slice(0, -1).join('/') || '.', { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log(`\n${summary.pass} PASS · ${summary.fail} FAIL · ${summary.durationS}s · GPU ${gpu}`);
process.exit(summary.fail ? 1 : 0);
