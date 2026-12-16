import type { Game } from '../game';
import { PRESETS, PresetName, applyPreset, saveSettings, DEFAULT_BINDS } from '../core/settings';
import { hasSave, readSave } from '../core/save';
import { drawBaseMap, MAP } from './minimap';
import { pois } from '../world/layout';

const h = (tag: string, cls = '', html = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (html) e.innerHTML = html; return e; };
const fmtMoney = (n: number) => 'R$ ' + Math.floor(n).toLocaleString('pt-BR');
// [uso no jogo, título original, autor, licença] — exigido pelas licenças CC-BY (ver VGB-CREDITS.md)
const CREDITS: [string, string, string, string][] = [
  ['Toro GT', '2000 Lamborghini Diablo GT', 'Ddiaz Design', 'CC BY-NC-SA 4.0'],
  ['Tufão 63', '2017 LB★WORKS Mercedes-Benz C63 W204', 'Ddiaz Design', 'CC BY-NC-SA 4.0'],
  ['Arpão R', '2024 KTM X-Bow GT-XR', 'Ddiaz Design', 'CC BY-NC-SA 4.0'],
  ['Jaguatirica 4x4', '2024 Ford F-150 Raptor R', 'VTX', 'CC BY-NC-SA 4.0'],
  ['Volt Urbano', 'BMW iX', 'Nieve5677', 'CC BY 4.0'],
  ['Viatura PSP', 'DODGE CHARGER SRT (POLICE)', 'temich', 'CC BY-NC 4.0'],
  ['Carros do trânsito', 'Generic passenger car pack', 'Comrade1280', 'CC BY 4.0'],
  ['Ônibus', 'Japanese bus "Nagoya City Bus" (Aichi)', 'VRC-IW', 'CC BY-NC 4.0'],
  ['Personagens', '20 NPC Characters Pack - Lowpoly', 'ANTISEMITIC', 'CC BY 4.0'],
  ['Policiais', 'Police', 'Tech developers', 'CC BY 4.0'],
  ['Centro e props urbanos', 'New York City', 'golukumar', 'CC BY 4.0'],
  ['Skyline distante', 'City', 'Voxelatio', 'CC BY 4.0'],
  ['Pistola', 'Pistol with Engravings', 'Mateusz Woliński', 'CC BY 4.0'],
  ['Fuzil', 'Ak47', 'wburton', 'CC BY 4.0'],
  ['Rifle de precisão', 'Sniper', 'DJMaesen', 'CC BY 4.0'],
  ['Pistola de choque', 'Sci-fi pistol', 'Eugen Vahrushin', 'CC BY 4.0'],
  ['Ponto de ônibus', 'Standard Bus Stop', 'Pukka Films', 'CC BY 4.0'],
  ['Iates', "Yatch I (second edition) / Frickie's yacht", 'dannzjs', 'CC BY 4.0'],
  ['Bote', 'Zodiac boat', 'RedC130', 'CC BY 4.0'],
  ['Jet ski', 'Jetski-20201027T232239Z-001', 'cm21', 'CC BY 4.0'],
  ['Palmeiras', 'Avatar Garden', 'Open Source 3D Assets', 'CC0'],
  ['Mobília dos interiores', 'Furniture', 'Mint', 'CC0'],
  ['Caixas', 'KayKit Dungeon', 'Kay Lousberg', 'CC0'],
];
const ACTION_LABEL: Record<string, string> = {
  forward: 'Frente', back: 'Trás', left: 'Esquerda', right: 'Direita', sprint: 'Correr', jump: 'Pular / Freio de mão', crouch: 'Agachar',
  interact: 'Interagir', enter: 'Entrar/Sair do veículo', reload: 'Recarregar', camera: 'Alternar câmera', horn: 'Buzina', lights: 'Faróis',
  map: 'Mapa', weaponNext: 'Próxima arma', inventory: 'Inventário', radio: 'Trocar rádio', phone: 'Celular', handbrake: 'Freio de mão',
};
const POI_ICON: Record<string, string> = { safehouse: '⌂', arsenal: '✜', food: '◆', garage: '⚙', bento: 'B', marina: '⚓', mission: '!', shop: '$', race: '⚑', taxi: 'T' };

export class UI {
  root: HTMLElement;
  screens: Record<string, HTMLElement> = {};
  hud!: HTMLElement;
  mini!: HTMLCanvasElement; miniCtx!: CanvasRenderingContext2D;
  base!: HTMLCanvasElement; miniBase!: HTMLCanvasElement;
  mapCanvas!: HTMLCanvasElement;
  waypoint: { x: number; z: number } | null = null;
  mode: 'boot' | 'menu' | 'play' | 'pause' | 'map' | 'settings' | 'inventory' | 'dead' | 'shop' = 'boot';
  private notes: HTMLElement;
  private bannerEl: HTMLElement;
  private promptEl: HTMLElement;
  private objEl: HTMLElement;
  private subEl: HTMLElement;
  private fpsEl: HTMLElement;
  private settingsReturn: 'menu' | 'pause' = 'menu';
  private mapView = { cx: -40, cz: 30, zoom: 1 };
  extraBlips: () => { x: number; z: number; color: string; size?: number; icon?: string; flash?: boolean }[] = () => [];
  onStart?: (newGame: boolean) => void;
  onLoaded?: () => Promise<void>;

  constructor(public game: Game, root: HTMLElement) {
    this.root = root;
    this.notes = h('div', 'notes'); this.bannerEl = h('div', 'banner'); this.promptEl = h('div', 'prompt'); this.objEl = h('div', 'objective'); this.subEl = h('div', 'subtitle'); this.fpsEl = h('div', 'fps');
    game.input.onLockChange = locked => {
      if (!locked && this.mode === 'play' && !this.game.paused) this.openPause();
    };
    addEventListener('keydown', e => this.onKey(e));
  }

  // ---------- inicialização ----------
  async boot(params: URLSearchParams) {
    const load = h('div', 'screen loading');
    load.innerHTML = `<div class="load-bg"></div><div class="load-inner"><div class="logo"><span>PORTO</span><span class="accent">SERENO</span></div>
      <div class="tagline">Cidade de sol, sal e segundas chances.</div>
      <div class="load-bar"><i></i></div><div class="load-msg">Iniciando…</div>
      <div class="load-tip"></div></div>`;
    this.root.append(load); this.screens.loading = load;
    const tips = ['Segure Shift para correr. A estamina se recupera quando você para.', 'Aperte F perto de um carro para entrar. Na rua, ninguém empresta: se tiver dono, você vai ter que tirar.',
      'Quanto mais estrelas de procurado, mais viaturas na sua cola. Saia do campo de visão para despistar.', 'A Oficina do Zé conserta, pinta e some com a sua ficha — por um preço.',
      'Use o espaço como freio de mão para fazer curvas fechadas.', 'Aperte M para abrir o mapa e clique para marcar um destino.', 'À noite a cidade acende: a orla é o melhor lugar para ver.'];
    (load.querySelector('.load-tip') as HTMLElement).textContent = 'DICA · ' + tips[Math.floor(Math.random() * tips.length)];
    const bar = load.querySelector('.load-bar i') as HTMLElement, msg = load.querySelector('.load-msg') as HTMLElement;
    try {
      await this.game.load((m, f) => { bar.style.width = (f * 100).toFixed(1) + '%'; msg.textContent = m; });
    } catch (e: any) {
      msg.textContent = 'Erro ao carregar: ' + (e?.message || e); msg.classList.add('err'); console.error(e); return;
    }
    msg.textContent = 'Preparando o mundo';
    try { await this.onLoaded?.(); } catch (e: any) { msg.textContent = 'Erro ao iniciar: ' + (e?.message || e); msg.classList.add('err'); console.error(e); return; }
    bar.style.width = '100%'; msg.textContent = 'Pronto';
    this.buildHud();
    this.buildMenu();
    this.buildPause();
    this.buildSettings();
    this.buildMap();
    this.buildInventory();
    load.classList.add('fade');
    setTimeout(() => load.remove(), 800);
    if (params.get('autostart')) this.start(params.get('continue') ? false : true);
    else this.showMenu();
  }

  // ---------- menu principal ----------
  private buildMenu() {
    const m = h('div', 'screen menu');
    m.innerHTML = `<div class="menu-vignette"></div><div class="menu-side">
      <div class="logo big"><span>PORTO</span><span class="accent">SERENO</span></div>
      <div class="tagline">Um jogo de ação em mundo aberto.</div>
      <nav class="menu-nav"></nav>
      <div class="menu-foot">Teclado e mouse · Melhor no Chrome ou Edge · Progresso salvo neste navegador</div></div>`;
    const nav = m.querySelector('.menu-nav')!;
    const add = (label: string, fn: () => void, cls = '') => { const b = h('button', 'mbtn ' + cls, label); b.onclick = fn; nav.append(b); return b; };
    if (hasSave()) { const s = readSave()!; add(`Continuar <small>Missão ${s.missionIndex + 1} · ${fmtMoney(s.money)}</small>`, () => this.start(false), 'primary'); }
    add('Novo jogo', () => { if (!hasSave() || confirm('Começar um novo jogo apaga o progresso salvo. Continuar?')) this.start(true); }, hasSave() ? '' : 'primary');
    add('Configurações', () => { this.settingsReturn = 'menu'; this.show('settings'); });
    add('Controles', () => this.showControls());
    add('Créditos', () => this.showCredits());
    this.root.append(m); this.screens.menu = m;
  }
  showMenu() {
    this.mode = 'menu'; this.game.paused = true;
    // câmera de menu: plano cinematográfico da orla
    this.game.rig.cut = { pos: new (this.game.camera.position.constructor as any)(118, 34, 190), look: new (this.game.camera.position.constructor as any)(40, 18, 60) };
    this.game.camera.position.copy(this.game.rig.cut.pos);
    this.game.camera.lookAt(this.game.rig.cut.look);
    this.game.started = true;
    this.show('menu');
  }
  start(newGame: boolean) {
    this.hideAll();
    this.mode = 'play';
    this.game.rig.cut = null;
    this.game.started = true; this.game.paused = false;
    this.hud.classList.add('on');
    this.game.input.lock();
    this.onStart?.(newGame);
    this.game.events.emit('start', newGame);
  }

  // ---------- HUD ----------
  private buildHud() {
    const hud = h('div', 'hud');
    hud.innerHTML = `
      <div class="hud-tr"><div class="money">R$ 0</div><div class="wanted"></div><div class="weapon"><span class="wname">Punhos</span><span class="ammo"></span></div></div>
      <div class="hud-bl"><div class="mini-wrap"><canvas class="mini" width="240" height="240"></canvas><div class="mini-n">N</div><div class="mini-zone"></div></div>
        <div class="bars"><div class="bar hp"><i></i></div><div class="bar ar"><i></i></div><div class="bar st"><i></i></div></div></div>
      <div class="hud-br"><div class="speedo"><div class="kmh">0</div><div class="unit">km/h</div><div class="vname"></div><div class="vhp"><i></i></div></div></div>
      <div class="crosshair"></div><div class="hitmark"></div><div class="damage-dir"></div><div class="timer"></div>`;
    hud.append(this.notes, this.bannerEl, this.promptEl, this.objEl, this.subEl, this.fpsEl);
    this.root.append(hud); this.hud = hud;
    this.mini = hud.querySelector('.mini') as HTMLCanvasElement; this.miniCtx = this.mini.getContext('2d')!;
    this.base = drawBaseMap(true); this.miniBase = drawBaseMap(false);
  }
  notify(text: string, ms = 4500) {
    const n = h('div', 'note', text); this.notes.append(n);
    setTimeout(() => n.classList.add('out'), ms); setTimeout(() => n.remove(), ms + 600);
    return n;
  }
  banner(title: string, sub = '', color = '#f2b23a', ms = 3800) {
    this.bannerEl.innerHTML = `<div class="b-title" style="color:${color}">${title}</div><div class="b-sub">${sub}</div>`;
    this.bannerEl.classList.remove('on'); void this.bannerEl.offsetWidth; this.bannerEl.classList.add('on');
    clearTimeout((this as any)._bt); (this as any)._bt = setTimeout(() => this.bannerEl.classList.remove('on'), ms);
  }
  prompt(text: string | null) { this.promptEl.innerHTML = text || ''; this.promptEl.classList.toggle('on', !!text); }
  cinema(on: boolean) { this.root.classList.toggle('letterbox', on); this.hud.classList.toggle('cine', on); }
  timer(sec: number | null) {
    const e = this.hud.querySelector('.timer') as HTMLElement;
    e.classList.toggle('on', sec !== null);
    if (sec !== null) { const s = Math.max(0, Math.ceil(sec)); e.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; e.classList.toggle('low', s <= 10); }
  }
  objective(text: string | null) { this.objEl.innerHTML = text || ''; this.objEl.classList.toggle('on', !!text); }
  subtitle(text: string | null, ms = 4000) {
    this.subEl.innerHTML = text || ''; this.subEl.classList.toggle('on', !!text);
    clearTimeout((this as any)._st); if (text) (this as any)._st = setTimeout(() => this.subEl.classList.remove('on'), ms);
  }
  hitMarker() { const e = this.hud.querySelector('.hitmark') as HTMLElement; e.classList.remove('on'); void e.offsetWidth; e.classList.add('on'); }

  frame() {
    const g = this.game;
    if (!this.hud || this.mode === 'boot') return;
    if (this.mode === 'play' || this.mode === 'pause' || this.mode === 'map') this.updateHud();
    this.fpsEl.textContent = g.settings.showFps ? `${g.fps.toFixed(0)} FPS · ${g.frameMs.toFixed(1)} ms · ${g.stats.drawCalls} draws · ${(g.stats.tris / 1e6).toFixed(2)}M tris · res ${(g.resScale * g.dynScale * 100).toFixed(0)}%` : '';
    if (this.mode === 'map') this.drawMap();
  }
  private updateHud() {
    const g = this.game as any, p = g.player;
    const money = g.economy?.money ?? 0;
    (this.hud.querySelector('.money') as HTMLElement).textContent = fmtMoney(money);
    const lvl = g.wanted?.level ?? 0, flash = g.wanted?.searching;
    const w = this.hud.querySelector('.wanted') as HTMLElement;
    const html = Array.from({ length: 5 }, (_, i) => `<i class="${i < lvl ? 'on' : ''} ${i < lvl && flash ? 'flash' : ''}">★</i>`).join('');
    if (w.innerHTML !== html) w.innerHTML = html;
    w.classList.toggle('show', lvl > 0);
    const wp = g.combat?.current;
    (this.hud.querySelector('.wname') as HTMLElement).textContent = wp ? wp.def.name : 'Punhos';
    (this.hud.querySelector('.ammo') as HTMLElement).textContent = wp && wp.def.kind !== 'melee' ? `${wp.clip} / ${wp.reserve}` : '';
    (this.hud.querySelector('.hp i') as HTMLElement).style.width = (p.health / p.maxHealth * 100) + '%';
    (this.hud.querySelector('.ar i') as HTMLElement).style.width = p.armor + '%';
    (this.hud.querySelector('.ar') as HTMLElement).style.opacity = p.armor > 0 ? '1' : '0.25';
    (this.hud.querySelector('.st i') as HTMLElement).style.width = (p.stamina * 100) + '%';
    const v = p.vehicle;
    const sp = this.hud.querySelector('.speedo') as HTMLElement;
    sp.classList.toggle('on', !!v);
    if (v) {
      (sp.querySelector('.kmh') as HTMLElement).textContent = Math.abs(v.speed * 3.6).toFixed(0);
      (sp.querySelector('.vname') as HTMLElement).textContent = v.def.name + (v.gear ? ` · ${v.speed < -0.5 ? 'R' : v.gear}ª` : '');
      (sp.querySelector('.vhp i') as HTMLElement).style.width = (v.health / 10) + '%';
    }
    const ch = this.hud.querySelector('.crosshair') as HTMLElement;
    ch.classList.toggle('on', !!p.aiming && !v);
    this.drawMinimap();
    // vinheta de dano
    const post = g.post; const hpFrac = p.health / p.maxHealth;
    post.gradeU.uDamage.value += ((hpFrac < 0.35 ? (0.35 - hpFrac) * 2.2 : 0) + (performance.now() - p.lastDamage < 250 ? 0.5 : 0) - post.gradeU.uDamage.value) * 0.15;
  }

  private drawMinimap() {
    const g = this.game as any, c = this.miniCtx, W = this.mini.width;
    const p = g.player.vehicle ? g.player.vehicle.position() : g.player.pos;
    const yaw = g.rig.yaw;
    const speed = g.player.vehicle ? Math.abs(g.player.vehicle.speed) : 0;
    const zoom = 1.25 - Math.min(speed / 40, 1) * 0.55; // px por metro (base 2x)
    c.save();
    c.clearRect(0, 0, W, W);
    c.beginPath(); c.arc(W / 2, W / 2, W / 2 - 2, 0, Math.PI * 2); c.clip();
    c.fillStyle = '#1d2621'; c.fillRect(0, 0, W, W);
    c.translate(W / 2, W / 2);
    c.rotate(yaw);
    c.scale(zoom, zoom);
    c.drawImage(this.miniBase, -(p.x - MAP.x0) * MAP.scale, -(p.z - MAP.z0) * MAP.scale);
    // rota até o waypoint (linha reta guia)
    const blip = (x: number, z: number, color: string, size = 5, icon?: string, flash = false) => {
      if (flash && Math.floor(performance.now() / 250) % 2) return;
      let bx = (x - p.x) * MAP.scale, bz = (z - p.z) * MAP.scale;
      const r = (W / 2 - 10) / zoom; const d = Math.hypot(bx, bz);
      if (d > r) { bx *= r / d; bz *= r / d; }
      c.save(); c.translate(bx, bz); c.rotate(-yaw); c.scale(1 / zoom, 1 / zoom);
      c.fillStyle = color; c.strokeStyle = 'rgba(0,0,0,0.7)'; c.lineWidth = 2;
      if (icon) { c.beginPath(); c.arc(0, 0, size + 4, 0, 7); c.fill(); c.stroke(); c.fillStyle = '#111'; c.font = `bold ${size + 5}px Inter`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(icon, 0, 1); }
      else { c.beginPath(); c.arc(0, 0, size, 0, 7); c.fill(); c.stroke(); }
      c.restore();
    };
    for (const poi of pois) blip(poi.x, poi.z, '#f2b23a', 5, POI_ICON[poi.kind] || '•');
    for (const b of this.extraBlips()) blip(b.x, b.z, b.color, b.size ?? 4, b.icon, b.flash);
    if (this.waypoint) blip(this.waypoint.x, this.waypoint.z, '#c86bff', 6, '✦');
    c.restore();
    // jogador (seta fixa ao centro, aponta para o heading relativo)
    const head = g.player.vehicle ? g.player.vehicle.heading() : g.player.heading;
    c.save(); c.translate(W / 2, W / 2); c.rotate(-(head - yaw + Math.PI));
    c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(0, -10); c.lineTo(7, 8); c.lineTo(0, 4); c.lineTo(-7, 8); c.closePath(); c.fill(); c.stroke();
    c.restore();
    // anel
    c.strokeStyle = 'rgba(255,255,255,0.25)'; c.lineWidth = 3; c.beginPath(); c.arc(W / 2, W / 2, W / 2 - 2, 0, 7); c.stroke();
    const nEl = this.hud.querySelector('.mini-n') as HTMLElement;
    const a = yaw - Math.PI / 2; // direção do norte (-Z) na tela
    const rr = 108;
    nEl.style.transform = `translate(${Math.cos(a) * rr}px, ${Math.sin(a) * rr}px)`;
    (this.hud.querySelector('.mini-zone') as HTMLElement).textContent = (this.game as any).zoneName?.(p.x, p.z) || '';
  }

  // ---------- pausa ----------
  private buildPause() {
    const m = h('div', 'screen pause');
    m.innerHTML = `<div class="pause-panel"><div class="logo"><span>PAUSA</span></div><nav class="menu-nav"></nav><div class="pause-stats"></div></div>`;
    const nav = m.querySelector('.menu-nav')!;
    const add = (label: string, fn: () => void) => { const b = h('button', 'mbtn', label); b.onclick = fn; nav.append(b); };
    add('Continuar', () => this.resume());
    add('Mapa', () => this.openMap());
    add('Configurações', () => { this.settingsReturn = 'pause'; this.show('settings'); });
    add('Salvar jogo', () => { const ok = (this.game as any).saveGame?.(); this.notify(ok ? 'Jogo salvo.' : 'Só é possível salvar a pé e sem estrelas de procurado.'); });
    add('Controles', () => this.showControls());
    add('Voltar ao menu principal', () => { if (confirm('Voltar ao menu? O progresso desde o último salvamento será perdido.')) location.reload(); });
    this.root.append(m); this.screens.pause = m;
  }
  openPause() {
    this.mode = 'pause'; this.game.paused = true; this.show('pause');
    const g = this.game as any;
    const st = g.stats2 || {};
    (this.screens.pause.querySelector('.pause-stats') as HTMLElement).innerHTML =
      `<div>Dia ${g.env.day} · ${String(Math.floor(g.env.hour)).padStart(2, '0')}:${String(Math.floor(g.env.hour % 1 * 60)).padStart(2, '0')}</div>
       <div>Missões concluídas: ${g.missions?.done?.length ?? 0}</div><div>Pacotes escondidos: ${g.collect?.found?.size ?? 0}/10</div>
       <div>Tempo de jogo: ${Math.floor((st.playTime || g.time) / 60)} min</div>`;
  }
  resume() { this.hideAll(); this.mode = 'play'; this.game.paused = false; this.game.input.lock(); }

  // ---------- configurações ----------
  private buildSettings() {
    const s = h('div', 'screen settings');
    s.innerHTML = `<div class="set-panel"><div class="set-head"><div class="logo"><span>CONFIGURAÇÕES</span></div>
      <div class="tabs"><button data-t="gfx" class="on">Gráficos</button><button data-t="aud">Áudio</button><button data-t="ctl">Controles</button><button data-t="disp">Tela</button></div></div>
      <div class="set-body"></div><div class="set-foot"><button class="mbtn back">Voltar</button></div></div>`;
    this.root.append(s); this.screens.settings = s;
    s.querySelectorAll('.tabs button').forEach(b => (b as HTMLElement).onclick = () => { s.querySelectorAll('.tabs button').forEach(x => x.classList.remove('on')); b.classList.add('on'); this.renderSettings((b as HTMLElement).dataset.t!); });
    (s.querySelector('.back') as HTMLElement).onclick = () => { saveSettings(this.game.settings); this.settingsReturn === 'menu' ? this.show('menu') : this.show('pause'); };
    this.renderSettings('gfx');
  }
  private renderSettings(tab: string) {
    const body = this.screens.settings.querySelector('.set-body') as HTMLElement; body.innerHTML = '';
    const st = this.game.settings, g = st.graphics;
    const row = (label: string, ctl: HTMLElement, hint = '') => { const r = h('div', 'srow'); r.append(h('label', '', label + (hint ? `<small>${hint}</small>` : '')), ctl); body.append(r); };
    const slider = (min: number, max: number, step: number, val: number, on: (v: number) => void, fmt = (v: number) => v.toFixed(2)) => {
      const w = h('div', 'slider'); const i = document.createElement('input'); i.type = 'range'; i.min = '' + min; i.max = '' + max; i.step = '' + step; i.value = '' + val;
      const o = h('span', '', fmt(val)); i.oninput = () => { o.textContent = fmt(+i.value); on(+i.value); }; w.append(i, o); return w;
    };
    const toggle = (val: boolean, on: (v: boolean) => void) => { const b = h('button', 'tgl' + (val ? ' on' : ''), val ? 'Ligado' : 'Desligado'); b.onclick = () => { val = !val; b.className = 'tgl' + (val ? ' on' : ''); b.textContent = val ? 'Ligado' : 'Desligado'; on(val); }; return b; };
    const select = (opts: [string, string][], val: string, on: (v: string) => void) => { const s = document.createElement('select'); for (const [v, l] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = l; s.append(o); } s.value = val; s.onchange = () => on(s.value); return s; };
    const apply = () => { g.preset = g.preset; this.game.applyGraphics(); };
    if (tab === 'gfx') {
      const pr = h('div', 'presets');
      const names: [PresetName, string][] = [['low', 'Baixo'], ['medium', 'Médio'], ['high', 'Alto'], ['ultra', 'Ultra'], ['cinematic', 'Cinemático']];
      for (const [p, l] of names) { const b = h('button', 'pbtn' + (g.preset === p ? ' on' : ''), l); b.onclick = () => { applyPreset(st, p); this.game.applyGraphics(); this.renderSettings('gfx'); }; pr.append(b); }
      row('Predefinição', pr, 'Ajusta todas as opções abaixo');
      row('Escala de resolução', slider(0.5, 1.5, 0.05, g.resScale, v => { g.resScale = v; apply(); }, v => Math.round(v * 100) + '%'));
      row('Resolução dinâmica', toggle(g.dynamicRes, v => { g.dynamicRes = v; apply(); }), 'Reduz a resolução quando o FPS cai');
      row('Sombras', select([['0', 'Desligadas'], ['1', 'Baixas (1024)'], ['2', 'Altas (2048)'], ['3', 'Ultra (4096)']], '' + g.shadows, v => { g.shadows = +v as any; apply(); }));
      row('Alcance das sombras', slider(40, 220, 10, g.shadowDist, v => { g.shadowDist = v; apply(); }, v => v + ' m'));
      row('Distância de visão', slider(300, 2000, 50, g.viewDist, v => { g.viewDist = v; apply(); }, v => v + ' m'));
      row('Distância de detalhe', slider(80, 400, 10, g.detailDist, v => { g.detailDist = v; apply(); }, v => v + ' m'), 'Prédios com geometria completa');
      row('Pedestres', slider(0, 60, 2, g.peds, v => { g.peds = v; apply(); }, v => '' + v));
      row('Trânsito', slider(0, 40, 2, g.traffic, v => { g.traffic = v; apply(); }, v => '' + v));
      row('Oclusão de ambiente (GTAO)', toggle(g.ao, v => { g.ao = v; apply(); }));
      row('Bloom', toggle(g.bloom, v => { g.bloom = v; apply(); }));
      row('Correção de cor cinematográfica', toggle(g.grade, v => { g.grade = v; apply(); }));
      row('Antisserrilhado', select([['none', 'Nenhum'], ['fxaa', 'FXAA'], ['smaa', 'SMAA']], g.aa, v => { g.aa = v as any; apply(); }));
      row('Profundidade de campo', toggle(g.dof, v => { g.dof = v; apply(); }));
      row('Reflexos', select([['0', 'Só céu'], ['1', 'Ambiente dinâmico'], ['2', 'Dinâmico + água']], '' + g.reflections, v => { g.reflections = +v as any; apply(); }));
      row('Partículas', slider(0, 2, 0.1, g.particles, v => { g.particles = v; apply(); }));
      row('Vegetação', slider(0, 1.5, 0.1, g.vegetation, v => { g.vegetation = v; apply(); }));
      row('Luzes dinâmicas de rua', slider(0, 16, 1, g.lampLights, v => { g.lampLights = v; apply(); }, v => '' + v));
    } else if (tab === 'aud') {
      const A = st.audio; const au = () => { (this.game as any).audio?.applySettings(); saveSettings(st); };
      row('Volume geral', slider(0, 1, 0.05, A.master, v => { A.master = v; au(); }, v => Math.round(v * 100) + '%'));
      row('Música', slider(0, 1, 0.05, A.music, v => { A.music = v; au(); }, v => Math.round(v * 100) + '%'));
      row('Efeitos', slider(0, 1, 0.05, A.sfx, v => { A.sfx = v; au(); }, v => Math.round(v * 100) + '%'));
      row('Rádio nos veículos', toggle(A.radio, v => { A.radio = v; au(); }));
    } else if (tab === 'ctl') {
      const C = st.controls;
      row('Sensibilidade do mouse', slider(0.2, 3, 0.05, C.sens, v => { C.sens = v; saveSettings(st); }));
      row('Inverter eixo Y', toggle(C.invertY, v => { C.invertY = v; saveSettings(st); }));
      row('Campo de visão', slider(55, 95, 1, C.fov, v => { C.fov = v; this.game.rig.fovBase = v; saveSettings(st); }, v => v + '°'));
      body.append(h('div', 'shead', 'Teclas — clique e pressione a nova tecla'));
      for (const k of Object.keys(DEFAULT_BINDS)) {
        const b = h('button', 'keybtn', C.binds[k]);
        b.onclick = () => {
          b.textContent = '…'; b.classList.add('wait');
          const f = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); C.binds[k] = e.code; b.textContent = e.code; b.classList.remove('wait'); saveSettings(st); removeEventListener('keydown', f, true); };
          addEventListener('keydown', f, true);
        };
        row(ACTION_LABEL[k] || k, b);
      }
      const rs = h('button', 'mbtn small', 'Restaurar padrão'); rs.onclick = () => { C.binds = { ...DEFAULT_BINDS }; this.game.input.binds = C.binds; saveSettings(st); this.renderSettings('ctl'); };
      body.append(rs);
      this.game.input.binds = C.binds;
    } else {
      row('Tela cheia', toggle(!!document.fullscreenElement, v => { v ? document.documentElement.requestFullscreen?.() : document.exitFullscreen?.(); }));
      row('Mostrar FPS e estatísticas', toggle(st.showFps, v => { st.showFps = v; saveSettings(st); }));
    }
  }

  // ---------- mapa ----------
  private buildMap() {
    const m = h('div', 'screen mapscr');
    m.innerHTML = `<canvas class="bigmap"></canvas><div class="map-legend"><div class="logo"><span>PORTO SERENO</span></div>
      <div class="leg">${pois.map(p => `<div><b>${POI_ICON[p.kind] || '•'}</b>${p.name}</div>`).join('')}<div><b style="background:#c86bff">✦</b>Destino marcado</div></div>
      <div class="map-help">Clique: marcar destino · Botão direito: remover · Roda: zoom · Arraste: mover · M/Esc: fechar</div></div>`;
    this.root.append(m); this.screens.map = m;
    const c = m.querySelector('canvas') as HTMLCanvasElement; this.mapCanvas = c;
    let drag: { x: number; y: number; cx: number; cz: number; moved: boolean } | null = null;
    c.onmousedown = e => { drag = { x: e.clientX, y: e.clientY, cx: this.mapView.cx, cz: this.mapView.cz, moved: false }; };
    addEventListener('mousemove', e => { if (!drag) return; const k = 1 / (this.mapView.zoom * MAP.scale * this.mapFit()); this.mapView.cx = drag.cx - (e.clientX - drag.x) * k; this.mapView.cz = drag.cz - (e.clientY - drag.y) * k; if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > 4) drag.moved = true; });
    addEventListener('mouseup', e => {
      if (!drag) return; const d = drag; drag = null;
      if (this.mode !== 'map' || d.moved) return;
      const w = this.screenToWorld(e.clientX, e.clientY);
      if (e.button === 2) this.waypoint = null; else { this.waypoint = w; this.notify('Destino marcado no GPS.'); }
    });
    c.onwheel = e => { this.mapView.zoom = Math.min(4, Math.max(0.6, this.mapView.zoom * (e.deltaY > 0 ? 0.88 : 1.12))); };
    c.oncontextmenu = e => e.preventDefault();
  }
  private mapFit() { return Math.min(innerWidth / (MAP.x1 - MAP.x0) / MAP.scale, innerHeight / (MAP.z1 - MAP.z0) / MAP.scale); }
  private screenToWorld(sx: number, sy: number) {
    const k = this.mapView.zoom * MAP.scale * this.mapFit();
    return { x: this.mapView.cx + (sx - innerWidth / 2) / k, z: this.mapView.cz + (sy - innerHeight / 2) / k };
  }
  openMap() {
    this.mode = 'map'; this.game.paused = true; this.game.input.unlock(); this.show('map');
    const p = this.game.player.pos; this.mapView.cx = p.x; this.mapView.cz = p.z; this.mapView.zoom = 1.6;
  }
  private drawMap() {
    const c = this.mapCanvas; if (c.width !== innerWidth) { c.width = innerWidth; c.height = innerHeight; }
    const g = c.getContext('2d')!;
    g.fillStyle = '#0d1418'; g.fillRect(0, 0, c.width, c.height);
    const k = this.mapView.zoom * this.mapFit();
    g.save(); g.translate(c.width / 2, c.height / 2); g.scale(k, k);
    g.drawImage(this.base, -(this.mapView.cx - MAP.x0) * MAP.scale, -(this.mapView.cz - MAP.z0) * MAP.scale);
    g.restore();
    const W = (x: number, z: number) => [c.width / 2 + (x - this.mapView.cx) * MAP.scale * k, c.height / 2 + (z - this.mapView.cz) * MAP.scale * k];
    const icon = (x: number, z: number, color: string, ic: string, label?: string) => {
      const [sx, sy] = W(x, z);
      g.fillStyle = color; g.strokeStyle = '#000'; g.lineWidth = 2; g.beginPath(); g.arc(sx, sy, 11, 0, 7); g.fill(); g.stroke();
      g.fillStyle = '#111'; g.font = 'bold 13px Inter'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ic, sx, sy + 1);
      if (label) { g.font = '600 14px "Barlow Condensed"'; g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText(label, sx + 15, sy); }
    };
    for (const p of pois) icon(p.x, p.z, '#f2b23a', POI_ICON[p.kind] || '•', p.name);
    for (const b of this.extraBlips()) if (b.icon) icon(b.x, b.z, b.color, b.icon);
    if (this.waypoint) icon(this.waypoint.x, this.waypoint.z, '#c86bff', '✦');
    const p = this.game.player.vehicle ? this.game.player.vehicle.position() : this.game.player.pos;
    const [sx, sy] = W(p.x, p.z);
    const hd = this.game.player.vehicle ? this.game.player.vehicle.heading() : this.game.player.heading;
    g.save(); g.translate(sx, sy); g.rotate(-hd + Math.PI); g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, -12); g.lineTo(8, 9); g.lineTo(0, 4); g.lineTo(-8, 9); g.closePath(); g.fill(); g.stroke(); g.restore();
  }

  // ---------- inventário ----------
  private buildInventory() {
    const m = h('div', 'screen inventory'); m.innerHTML = `<div class="inv-panel"><div class="logo"><span>INVENTÁRIO</span></div><div class="inv-grid"></div><div class="inv-help">Clique para equipar · Tab/Esc para fechar</div></div>`;
    this.root.append(m); this.screens.inventory = m;
  }
  openInventory() {
    const g = this.game as any;
    this.mode = 'inventory'; this.game.paused = true; this.game.input.unlock(); this.show('inventory');
    const grid = this.screens.inventory.querySelector('.inv-grid') as HTMLElement; grid.innerHTML = '';
    const ws = g.combat?.owned || [];
    const items = [{ name: 'Punhos', sub: 'Corpo a corpo', idx: -1 }, ...ws.map((w: any, i: number) => ({ name: w.def.name, sub: w.def.kind === 'melee' ? 'Corpo a corpo' : `${w.clip + w.reserve} munições`, idx: i }))];
    for (const it of items) {
      const b = h('button', 'inv-item' + ((g.combat?.currentIdx ?? -1) === it.idx ? ' on' : ''), `<b>${it.name}</b><small>${it.sub}</small>`);
      b.onclick = () => { g.combat?.equip(it.idx); this.resume(); };
      grid.append(b);
    }
    const extra = h('div', 'inv-stats', `<div>Dinheiro: ${fmtMoney(g.economy?.money ?? 0)}</div><div>Colete: ${Math.round(g.player.armor)}%</div><div>Lanches: ${g.economy?.snacks ?? 0} (aperte E fora de combate para comer)</div>`);
    grid.append(extra);
  }

  // ---------- lojas / escolhas ----------
  // menu de compra/escolha: pausa o jogo; cada item chama fn e o menu é redesenhado (fechar com Esc)
  choice(title: string, sub: string, items: () => { label: string; sub?: string; price?: number; disabled?: string | false; fn: () => void | boolean }[]) {
    const g = this.game as any;
    this.mode = 'shop'; this.game.paused = true; this.game.input.unlock();
    const m = h('div', 'modal shop');
    const draw = () => {
      m.innerHTML = `<div class="modal-panel"><h2>${title}</h2><div class="shop-sub">${sub}</div><div class="shop-money">${fmtMoney(g.economy?.money ?? 0)}</div><div class="shop-list"></div><button class="mbtn small shop-close">Sair <kbd>Esc</kbd></button></div>`;
      const list = m.querySelector('.shop-list')!;
      for (const it of items()) {
        const cant = it.disabled || (it.price !== undefined && (g.economy?.money ?? 0) < it.price ? 'Dinheiro insuficiente' : false);
        const b = h('button', 'shop-item' + (cant ? ' off' : ''), `<b>${it.label}</b><small>${cant || it.sub || ''}</small>${it.price !== undefined ? `<span>${it.price ? fmtMoney(it.price) : 'Grátis'}</span>` : ''}`);
        if (!cant) b.onclick = () => { const close = it.fn(); if (close === true) this.closeChoice(); else draw(); };
        list.append(b);
      }
      (m.querySelector('.shop-close') as HTMLElement).onclick = () => this.closeChoice();
    };
    draw();
    this.root.append(m); this.shopEl = m;
  }
  private shopEl: HTMLElement | null = null;
  closeChoice() { this.shopEl?.remove(); this.shopEl = null; if (this.mode === 'shop') this.resume(); }

  // ---------- diversos ----------
  private showControls() {
    const b = this.game.settings.controls.binds;
    const k = (a: string) => `<kbd>${(b[a] || a).replace('Key', '').replace('ShiftLeft', 'Shift').replace('Space', 'Espaço')}</kbd>`;
    this.modal('Controles', `<div class="ctl-grid">
      <div><h4>A pé</h4>${k('forward')}${k('left')}${k('back')}${k('right')} mover · Mouse olhar<br>${k('sprint')} correr · ${k('jump')} pular · ${k('crouch')} agachar · <kbd>Alt</kbd> andar<br>
      Botão direito mirar · Botão esquerdo atirar/socar · ${k('reload')} recarregar<br>${k('weaponNext')} / roda trocar arma · ${k('inventory')} inventário<br>${k('interact')} interagir · ${k('enter')} entrar em veículo · ${k('camera')} 1ª/3ª pessoa</div>
      <div><h4>Dirigindo</h4>${k('forward')} acelerar · ${k('back')} frear/ré · ${k('left')}${k('right')} direção<br>${k('handbrake')} freio de mão · ${k('horn')} buzina · ${k('lights')} faróis<br>${k('radio')} rádio · ${k('enter')} sair · Mouse olhar ao redor</div>
      <div><h4>Geral</h4>${k('map')} mapa · <kbd>Esc</kbd> pausa · <kbd>F11</kbd> tela cheia</div></div>`);
  }
  private showCredits() {
    this.modal('Créditos', `<p><b>Porto Sereno</b> — jogo original feito para o navegador com three.js e Rapier.</p>
      <p>Modelos 3D de terceiros usados sob licenças Creative Commons (CC0, CC-BY, CC-BY-NC, CC-BY-NC-SA). Modelos do Sketchfab; links e alterações no arquivo <code>VGB-CREDITS.md</code> do projeto. Alterações: otimização, reescala, re-rig.</p>
      <p>Alguns veículos reproduzem modelos reais e aparecem com nomes fictícios; as marcas pertencem aos seus donos. Nenhum personagem, história ou mapa de outros jogos foi usado.</p>
      <p>Animações: Universal Animation Library (Quaternius, CC0). Kit urbano: Downtown City MegaKit (Quaternius, CC0).</p>
      <p>Música e efeitos sonoros gerados proceduralmente em tempo real (Web Audio).</p>
      <table class="credits">${CREDITS.map(c => `<tr><td>${c[0]}</td><td>“${c[1]}” — ${c[2]}</td><td>${c[3]}</td></tr>`).join('')}</table>`);
  }
  modal(title: string, html: string) {
    const m = h('div', 'modal'); m.innerHTML = `<div class="modal-panel"><h2>${title}</h2><div class="modal-body">${html}</div><button class="mbtn small">Fechar</button></div>`;
    (m.querySelector('button') as HTMLElement).onclick = () => m.remove();
    this.root.append(m);
  }
  show(name: string) { this.hideAll(); this.screens[name]?.classList.add('on'); if (name === 'settings') this.mode = 'settings'; }
  hideAll() { for (const s of Object.values(this.screens)) s.classList.remove('on'); }

  private onKey(e: KeyboardEvent) {
    const b = this.game.settings.controls.binds;
    if (this.mode === 'play') {
      if (e.code === b.map) this.openMap();
      else if (e.code === b.inventory) { e.preventDefault(); this.openInventory(); }
    } else if (this.mode === 'map' && (e.code === b.map || e.code === 'Escape')) this.resume();
    else if (this.mode === 'inventory' && (e.code === b.inventory || e.code === 'Escape')) { e.preventDefault(); this.resume(); }
    else if (this.mode === 'pause' && e.code === 'Escape') this.resume();
    else if (this.mode === 'shop' && e.code === 'Escape') this.closeChoice();
    if (e.code === 'F11') { e.preventDefault(); document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); }
  }
}
