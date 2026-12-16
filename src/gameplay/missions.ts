import * as THREE from 'three';
import type { Game } from '../game';
import type { UI } from '../ui/ui';
import type { Director } from './director';
import { fmt } from './director';
import { pois, blocks, XL, ZL, ROAD_W, BEACH_X0 } from '../world/layout';
import { Marker, Gunman } from './actors';
import { Vehicle } from '../entities/vehicle';
import { Character, loadCharTemplate } from '../entities/character';
import { G, groups } from '../physics/physics';

class Abort extends Error {}
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

interface MissionDef { id: string; name: string; desc: string; reward: number; run: (m: Missions) => Promise<void> }

// ---------------------------------------------------------------------------
// Missões: scripts assíncronos que esperam condições avaliadas no laço do jogo.
// Falha (morte, prisão, carro destruído, tempo) interrompe o script via exceção.
// ---------------------------------------------------------------------------
export class Missions {
  index = 0;                       // próxima missão principal
  done: string[] = [];
  side: Record<string, number> = {};
  active: MissionDef | null = null;
  sideActive: string | null = null;
  private waits: { cond: () => boolean; res: () => void }[] = [];
  private aborted = false; private failReason = '';
  private markers: Marker[] = [];
  private startMarker: Marker | null = null;
  private raceMarkers: Marker[] = [];
  private blipList: { x: number; z: number; color: string; size?: number; icon?: string; flash?: boolean }[] = [];
  private timerEnd = -1;
  private cast: Character[] = [];
  private props: Vehicle[] = [];
  private interactHook: (() => boolean) | null = null;
  private promptText: string | null = null;
  private bentoPos: THREE.Vector3;
  private extraUpdate: ((dt: number) => void)[] = [];
  private armed = false; // o marcador só dispara depois que o jogador sai dele

  constructor(private game: Game, private ui: UI, private dir: Director) {
    const b = pois.find(p => p.id === 'garagem')!;
    this.bentoPos = V3(b.x, 0, b.z);
    // pontos de corrida no mapa
    pois.push({ id: 'race1', name: 'Racha da Orla', kind: 'race', x: XL[5] + 6, z: ZL[6] - 30, heading: Math.PI });
    pois.push({ id: 'race2', name: 'Racha do Centro', kind: 'race', x: XL[3] - 30, z: ZL[3] + 6, heading: -Math.PI / 2 });
  }

  get main(): MissionDef[] { return MAIN; }
  sideBusy() { return !!this.active || !!this.sideActive; }
  blockShops() { return !!this.active && this.active.id === 'm5'; }

  // ---------- primitivas de script ----------
  private check() { if (this.aborted) throw new Abort(this.failReason); }
  until(cond: () => boolean) { this.check(); return new Promise<void>((res, rej) => { this.waits.push({ cond: () => { if (this.aborted) { rej(new Abort(this.failReason)); return true; } return cond(); }, res }); }); }
  wait(sec: number) { const t = this.game.time + sec; return this.until(() => this.game.time >= t); }
  async say(lines: [string, string, number?][]) {
    for (const [who, text, ms] of lines) { const d = ms ?? Math.max(2600, text.length * 55); this.ui.subtitle(`<b>${who}:</b> ${text}`, d); await this.wait(d / 1000); }
  }
  marker(pos: THREE.Vector3, r = 2.5, color = 0xf2b23a, h = 3.2) { pos.y = this.game.physics.groundHeight(pos.x, pos.z, pos.y + 30); const m = new Marker(this.game.scene, pos, r, color, h); this.markers.push(m); return m; }
  dropMarker(m: Marker) { m.dispose(); this.markers = this.markers.filter(x => x !== m); }
  playerPos() { const p = this.game.player; return p.vehicle ? p.vehicle.position() : p.pos; }
  async goto(pos: THREE.Vector3, text: string, o: { r?: number; vehicle?: boolean | Vehicle; color?: number } = {}) {
    const m = this.marker(pos.clone(), o.r ?? (o.vehicle ? 4 : 2), o.color ?? 0xf2b23a, o.vehicle ? 2.4 : 3.2);
    this.ui.objective(text);
    this.blipList.push({ x: pos.x, z: pos.z, color: '#f2d43a', size: 6, icon: '▼' }); const bl = this.blipList[this.blipList.length - 1];
    try {
      await this.until(() => {
        const p = this.game.player;
        if (o.vehicle === true && !p.vehicle) return false;
        if (o.vehicle instanceof Vehicle && p.vehicle !== o.vehicle) return false;
        return m.inside(this.playerPos()) && (!p.vehicle || Math.abs(p.vehicle.speed) < 6);
      });
    } finally { this.dropMarker(m); this.blipList = this.blipList.filter(b => b !== bl); this.ui.objective(null); }
  }
  timer(sec: number | null) { this.timerEnd = sec === null ? -1 : this.game.time + sec; this.ui.timer(sec); }
  fail(reason: string) { if (!this.active && !this.sideActive) return; this.aborted = true; this.failReason = reason; }
  async cutscene(pos: THREE.Vector3, look: THREE.Vector3, body: () => Promise<void>) {
    const g = this.game;
    g.rig.cut = { pos, look }; g.camera.position.copy(pos); g.camera.lookAt(look);
    g.input.enabled = false; this.ui.cinema(true);
    try { await body(); } finally { g.rig.cut = null; g.input.enabled = true; this.ui.cinema(false); }
  }
  async actor(model: string, pos: THREE.Vector3, heading: number, anim = 'Idle_Loop') {
    const ch = new Character(await loadCharTemplate(model), model);
    ch.root.position.copy(pos).setY(this.game.physics.groundHeight(pos.x, pos.z, pos.y + 4)); ch.root.rotation.y = heading;
    ch.play(anim); this.game.scene.add(ch.root); this.cast.push(ch);
    return ch;
  }
  async car(id: string, pos: THREE.Vector3, heading: number, paint?: number) {
    const v = await this.game.spawnVehicle(id, pos.clone().setY(this.game.physics.groundHeight(pos.x, pos.z, 8) + 0.5), heading, { paint });
    v.persistent = true; this.props.push(v); return v;
  }
  blip(b: { x: number; z: number; color: string; size?: number; icon?: string; flash?: boolean }) { this.blipList.push(b); return b; }
  unblip(b: any) { this.blipList = this.blipList.filter(x => x !== b); }
  onUpdate(f: (dt: number) => void) { this.extraUpdate.push(f); }

  // ---------- ciclo de missão ----------
  async startMain() {
    const def = MAIN[this.index]; if (!def || this.active) return;
    this.active = def; this.aborted = false;
    this.ui.banner(def.name.toUpperCase(), def.desc, '#f2b23a', 3500);
    try {
      await def.run(this);
      this.done.push(def.id); this.index++;
      this.dir.earn(def.reward);
      this.ui.banner('MISSÃO CUMPRIDA', `+${fmt(def.reward)}`, '#7fdc8a', 4200);
      this.game.events.emit('missionPassed', def.id);
      this.cleanup();
      this.dir.saveGame(true);
      if (this.index >= MAIN.length) setTimeout(() => this.ui.banner('PORTO SERENO É SUA', 'Obrigado por jogar. A cidade continua aberta: pacotes, rachas, entregas e eventos.', '#f2b23a', 8000), 4500);
    } catch (e) {
      if (!(e instanceof Abort)) console.error(e);
      this.ui.banner('MISSÃO FRACASSADA', this.failReason || 'Tente de novo.', '#e0483a', 4200);
      this.cleanup();
    }
  }
  private async runSide(id: string, f: () => Promise<void>) {
    if (this.sideBusy()) return;
    this.sideActive = id; this.aborted = false;
    try { await f(); } catch (e) { if (!(e instanceof Abort)) console.error(e); this.ui.banner('FRACASSOU', this.failReason || '', '#e0483a', 3500); }
    this.cleanup();
  }
  private cleanup() {
    for (const m of this.markers) m.dispose(); this.markers = [];
    for (const m of this.raceMarkers) m.dispose(); this.raceMarkers = [];
    this.blipList = []; this.timer(null); this.ui.objective(null);
    for (const c of this.cast) c.dispose(); this.cast = [];
    for (const v of this.props) { v.persistent = false; if (this.game.player.vehicle !== v) (v as any).missionTarget = false; }
    this.props = [];
    this.game.actors.clear('mission');
    this.extraUpdate = []; this.interactHook = null; this.promptText = null;
    this.waits = []; this.active = null; this.sideActive = null; this.game.police.disabled = false;
  }

  interact() { return this.interactHook ? this.interactHook() : false; }
  prompt() { return this.promptText; }
  blips() {
    const out = [...this.blipList];
    if (!this.active && !this.sideActive && MAIN[this.index]) out.push({ x: this.bentoPos.x, z: this.bentoPos.z, color: '#f2d43a', size: 6, icon: 'B', flash: false });
    return out;
  }

  update(dt: number) {
    const g = this.game;
    // marcador de início da próxima missão
    const wantStart = !this.active && !this.sideActive && !!MAIN[this.index] && !g.player.dead;
    if (wantStart && !this.startMarker) this.startMarker = new Marker(g.scene, this.bentoPos.clone().setY(g.physics.groundHeight(this.bentoPos.x, this.bentoPos.z, 5)), 1.6, 0xf2d43a, 3.4, false);
    if (!wantStart && this.startMarker) { this.startMarker.dispose(); this.startMarker = null; }
    if (this.startMarker) {
      this.startMarker.update(g.time);
      const inside = this.startMarker.inside(this.playerPos());
      if (!inside) this.armed = true;
      if (inside && this.armed && g.police.level === 0 && (!g.player.vehicle || Math.abs(g.player.vehicle.speed) < 3)) { this.armed = false; this.startMain(); }
      else if (this.startMarker.inside(this.playerPos()) && g.police.level > 0) this.ui.prompt('Despiste a polícia antes de falar com o Bento.');
    }
    // corridas: marcadores de início
    if (!this.active && !this.sideActive && g.police.level === 0) {
      for (const id of ['race1', 'race2']) {
        const p = pois.find(q => q.id === id)!;
        const pos = this.playerPos();
        if (Math.hypot(pos.x - p.x, pos.z - p.z) < 5 && g.player.vehicle) {
          this.promptText = `<kbd>E</kbd> Correr: ${p.name}`;
          this.interactHook = () => { this.interactHook = null; this.promptText = null; this.startRace(id); return true; };
          break;
        } else if (this.interactHook && !this.sideActive) { this.interactHook = null; this.promptText = null; }
      }
    }
    for (const m of this.markers) m.update(g.time);
    for (const m of this.raceMarkers) m.update(g.time);
    if (this.timerEnd >= 0) {
      const left = this.timerEnd - g.time; this.ui.timer(left);
      if (left <= 0) { this.timerEnd = -1; this.fail('O tempo acabou.'); }
    }
    for (const f of this.extraUpdate) f(dt);
    for (const c of this.cast) c.update(dt);
    // resolve condições
    const ws = this.waits; this.waits = [];
    for (const w of ws) { if (w.cond()) w.res(); else this.waits.push(w); }
  }

  // ---------- atividades paralelas ----------
  startDeliveries() {
    this.runSide('entregas', async () => {
      const g = this.game;
      this.ui.banner('ENTREGAS DA BRISA', '3 pedidos · cada um com tempo próprio', '#f2b23a');
      if (!g.player.vehicle) { this.ui.objective('Pegue um <b>veículo</b> para fazer as entregas.'); await this.until(() => !!g.player.vehicle); }
      let pay = 0;
      for (let i = 0; i < 3; i++) {
        const dest = this.randomSidewalk(180, 520);
        const t = 20 + this.playerPos().distanceTo(dest) / 9;
        this.timer(t);
        await this.goto(dest, `Entregue o pedido <b>${i + 1}/3</b> no endereço marcado.`, { vehicle: true, r: 4.5 });
        const left = Math.max(0, this.timerEnd - g.time);
        const tip = Math.round(left * 4);
        pay += 120 + tip;
        this.dir.earn(120 + tip, `entrega ${i + 1}/3${tip ? ` (gorjeta ${fmt(tip)})` : ''}`);
        this.dir.stats.fares++;
      }
      this.timer(null);
      this.dir.earn(250, 'bônus por completar as 3 entregas');
      this.side.deliveries = (this.side.deliveries || 0) + 1;
      this.ui.banner('ENTREGAS CONCLUÍDAS', `Total ${fmt(pay + 250)}`, '#7fdc8a');
    });
  }
  randomSidewalk(min: number, max: number) {
    const loops = this.game.city.pedLoops; const P = this.playerPos();
    for (let i = 0; i < 200; i++) {
      const l = loops[Math.floor(Math.random() * loops.length)]; const a = l[Math.floor(Math.random() * 4)], b = l[(l.indexOf(a) + 1) % 4];
      const p = a.clone().lerp(b, 0.2 + Math.random() * 0.6); const d = p.distanceTo(P);
      if (d > min && d < max) return p;
    }
    return loops[0][0].clone();
  }
  // rachas: contra o relógio, por pontos de controle
  private startRace(id: string) {
    this.runSide(id, async () => {
      const g = this.game;
      const route: [number, number][] = id === 'race1'
        ? [[XL[5], ZL[4]], [XL[5], ZL[2]], [XL[5], ZL[0]], [XL[4], ZL[0]], [XL[4], ZL[3]], [XL[3], ZL[3]], [XL[3], ZL[6]], [XL[5], ZL[6]], [XL[5] + 6, ZL[6] - 30]]
        : [[XL[3], ZL[2]], [XL[2], ZL[2]], [XL[2], ZL[4]], [XL[4], ZL[4]], [XL[4], ZL[2]], [XL[5], ZL[2]], [XL[5], ZL[5]], [XL[3], ZL[5]], [XL[3] - 30, ZL[3] + 6]];
      const par = id === 'race1' ? 78 : 70;
      const best = this.side[id + 'Best'];
      this.ui.banner(id === 'race1' ? 'RACHA DA ORLA' : 'RACHA DO CENTRO', `Tempo a bater: ${par}s${best ? ` · seu recorde ${best.toFixed(1)}s` : ''}`, '#f2b23a');
      const v = g.player.vehicle!;
      g.police.disabled = true;
      for (let c = 3; c > 0; c--) { this.ui.banner(String(c), '', '#fff', 900); v.brake = 1; await this.wait(1); }
      this.ui.banner('VAI!', '', '#7fdc8a', 900);
      const t0 = g.time;
      this.timer(par + 25);
      for (let i = 0; i < route.length; i++) {
        const [x, z] = route[i];
        // próximo ponto aparece em transparência
        const nx = route[i + 1];
        let ghost: Marker | null = null;
        if (nx) { ghost = new Marker(g.scene, V3(nx[0], g.physics.groundHeight(nx[0], nx[1], 5), nx[1]), 6, 0x4fc3ff, 1.6, false); this.raceMarkers.push(ghost); }
        await this.goto(V3(x, 0, z), `Ponto de controle <b>${i + 1}/${route.length}</b>`, { vehicle: true, r: 7, color: 0xf2d43a });
        if (ghost) { ghost.dispose(); this.raceMarkers = this.raceMarkers.filter(m => m !== ghost); }
        if (g.player.vehicle !== v && !g.player.vehicle) this.fail('Você abandonou o carro.');
      }
      const tt = g.time - t0;
      this.timer(null);
      if (!this.side[id + 'Best'] || tt < this.side[id + 'Best']) this.side[id + 'Best'] = +tt.toFixed(1);
      if (tt <= par) {
        this.dir.earn(1500, `vitória no racha (${tt.toFixed(1)}s)`); this.dir.stats.races++; this.side[id] = (this.side[id] || 0) + 1;
        this.ui.banner('VITÓRIA', `${tt.toFixed(1)}s · recorde ${this.side[id + 'Best']}s`, '#7fdc8a');
      } else this.ui.banner('TEMPO ESGOTADO', `${tt.toFixed(1)}s — precisava de ${par}s`, '#e0483a');
    });
  }
}

// ---------------------------------------------------------------------------
// Utilitários de direção autônoma usados pelas missões (alvo em fuga)
// ---------------------------------------------------------------------------
function routeNodes(g: Game, from: THREE.Vector3, to: THREE.Vector3) { return (g.police as any).route(from, to) as THREE.Vector2[]; }
function autoDrive(g: Game, v: Vehicle, st: { path: THREE.Vector2[]; stuck: number; rev: number }, maxSpeed: number, dt: number) {
  const vp = v.position(); const here = new THREE.Vector2(vp.x, vp.z);
  while (st.path.length > 1 && st.path[0].distanceTo(here) < 8) st.path.shift();
  const target = st.path[0]; if (!target) { v.throttle = 0; v.brake = 1; return true; }
  const h = v.heading();
  let diff = Math.atan2(target.x - here.x, target.y - here.y) - h; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
  const probe = (a: number, len: number) => g.physics.raycast(vp.clone().setY(vp.y + 0.8), V3(Math.sin(h + a), 0, Math.cos(h + a)), len, groups(0xffff, G.WORLD | G.VEH), v.collider);
  const look = 5 + Math.abs(v.speed) * 0.45;
  const L = probe(0.35, look * 0.7), R = probe(-0.35, look * 0.7);
  if (L && !R) diff -= 0.3; else if (R && !L) diff += 0.3;
  if (st.rev > 0) { st.rev -= dt; v.throttle = -0.8; v.steer = -Math.sign(diff); v.brake = 0; return false; }
  v.steer = THREE.MathUtils.clamp(diff * 2.2, -1, 1);
  let mx = maxSpeed;
  if (st.path.length > 1) {
    const n0 = st.path[0], n1 = st.path[1];
    const a1 = Math.atan2(n0.x - here.x, n0.y - here.y), a2 = Math.atan2(n1.x - n0.x, n1.y - n0.y);
    if (Math.abs(Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1))) > 0.5) mx = Math.min(mx, 9 + n0.distanceTo(here) * 0.45);
  }
  if (Math.abs(diff) > 0.8) mx = Math.min(mx, 7);
  v.throttle = v.speed < mx ? 1 : 0; v.brake = v.speed > mx + 2 ? Math.min(1, (v.speed - mx) / 6) : 0; v.handbrake = false;
  if (Math.abs(v.speed) < 1 && v.throttle > 0) st.stuck += dt; else st.stuck = Math.max(0, st.stuck - dt);
  if (st.stuck > 1.5) { st.stuck = 0; st.rev = 1.2; }
  return st.path.length === 1 && target.distanceTo(here) < 8;
}
function blockSide(id: string, side: 'n' | 's' | 'e' | 'w', t = 0.5, inset = 2) {
  const b = blocks.find(b => b.id === id)!;
  if (side === 'n') return V3(b.x0 + (b.x1 - b.x0) * t, 0, b.z0 + inset);
  if (side === 's') return V3(b.x0 + (b.x1 - b.x0) * t, 0, b.z1 - inset);
  if (side === 'w') return V3(b.x0 + inset, 0, b.z0 + (b.z1 - b.z0) * t);
  return V3(b.x1 - inset, 0, b.z0 + (b.z1 - b.z0) * t);
}
// vaga de estacionamento junto ao meio-fio (lado direito da via)
function curb(i: number, j: number, along: 'x' | 'z', t: number, sideSign = 1) {
  if (along === 'x') { const x = XL[i] + (XL[i + 1] - XL[i]) * t; return { pos: V3(x, 0, ZL[j] + sideSign * (ROAD_W / 2 - 1.5)), heading: sideSign > 0 ? -Math.PI / 2 : Math.PI / 2 }; }
  const z = ZL[j] + (ZL[j + 1] - ZL[j]) * t; return { pos: V3(XL[i] + sideSign * (ROAD_W / 2 - 1.5), 0, z), heading: sideSign > 0 ? 0 : Math.PI };
}

// ---------------------------------------------------------------------------
// Roteiro principal
// ---------------------------------------------------------------------------
const MAIN: MissionDef[] = [
  {
    id: 'm1', name: 'Volta pra Casa', desc: 'Seis anos depois, Rafa volta a Porto Sereno.', reward: 500,
    run: async m => {
      const g = m['game'] as Game, ui = m['ui'] as UI;
      await m.say([['Tio Bento (telefone)', 'Rafa? É o Bento. Soube que você desembarcou. Seis anos, moleque...'], ['Tio Bento (telefone)', 'Passa na garagem. Pega um carro por aí — ninguém vai sentir falta de um só.']]);
      if (!g.player.vehicle) { ui.objective('Arrume um <b>carro</b>. Aperte <kbd>F</kbd> perto de um veículo.'); await m.until(() => !!g.player.vehicle); }
      await m.goto(m['bentoPos'].clone(), 'Vá até a <b>Garagem do Bento</b>.', { vehicle: true, r: 5 });
      const bp = m['bentoPos'] as THREE.Vector3;
      // dois personagens frente a frente; câmera em plano médio lateral
      const bPos = bp.clone().add(V3(2.2, 0, 0)), rPos = bp.clone().add(V3(4.0, 0, 0.4));
      const bento = await m.actor('npc02', bPos, Math.atan2(rPos.x - bPos.x, rPos.z - bPos.z), 'Idle_Talking_Loop');
      if (g.player.vehicle) g.exitVehicle();
      g.player.setPosition(rPos.clone().setY(g.physics.groundHeight(rPos.x, rPos.z, 4) + 0.02)); g.player.heading = Math.atan2(bPos.x - rPos.x, bPos.z - rPos.z);
      const mid = bPos.clone().lerp(rPos, 0.5);
      await m.cutscene(mid.clone().add(V3(0.6, 1.6, 4.6)), mid.clone().add(V3(0, 1.35, 0)), async () => {
        await m.say([
          ['Tio Bento', 'Olha só quem lembrou do caminho. Tá magro. A comida do navio era tão ruim assim?'],
          ['Rafa', 'Era comida. Já é alguma coisa. E a garagem?'],
          ['Tio Bento', 'Mal. O Vidal e os Corvos dele querem o ponto. Primeiro pediram, agora cobram "proteção".'],
          ['Tio Bento', 'Preciso de alguém de confiança pra uns serviços. Você ainda dirige como um maluco?'],
          ['Rafa', 'Pior.'],
        ]);
      });
      bento.play('Idle_Loop');
    },
  },
  {
    id: 'm2', name: 'Entrega Expressa', desc: 'Peças "sem nota" para a Marina, antes que o comprador desista.', reward: 1500,
    run: async m => {
      const g = m['game'] as Game, ui = m['ui'] as UI;
      const bp = m['bentoPos'] as THREE.Vector3;
      const v = await m.car('t_hatch', bp.clone().add(V3(9, 0, 6)), 0, 0x1d3f8a);
      await m.say([['Tio Bento', 'O Pardal azul tá carregado. Leva até a Marina. O cliente espera dois minutos e meio, nem um segundo a mais.'], ['Tio Bento', 'E sem amassar! Peça quebrada não vale nada.']]);
      const bl = m.blip({ x: 0, z: 0, color: '#4fc3ff', size: 5 });
      m.onUpdate(() => { const p = v.position(); bl.x = p.x; bl.z = p.z; if (v.destroyed) m.fail('A carga foi destruída.'); else if (v.health < 400) m.fail('A carga ficou danificada demais.'); });
      ui.objective('Entre no <b style="color:#4fc3ff">Pardal azul</b>.');
      await m.until(() => g.player.vehicle === v);
      m.unblip(bl);
      ui.notify('Danos ao carro estragam a carga. Dirija com cuidado!');
      m.timer(150);
      const mar = pois.find(p => p.id === 'marina')!;
      await m.goto(V3(mar.x - 18, 0, mar.z), 'Leve a carga até a <b>Marina Sereno</b>.', { vehicle: v, r: 6 });
      m.timer(null);
      await m.say([['Comprador', 'Bem na hora. Fala pro Bento que tá pago.']]);
    },
  },
  {
    id: 'm3', name: 'Cobrança', desc: 'O Tavinho deve ao Bento. Hoje ele paga.', reward: 3000,
    run: async m => {
      const g = m['game'] as Game, ui = m['ui'] as UI;
      await m.say([['Tio Bento', 'O Tavinho pegou dinheiro emprestado e agora anda com os Corvos achando que tá protegido.'], ['Tio Bento', 'Ele fica no galpão do Porto Velho. Vai lá e traz o que é nosso.']]);
      const spot = blockSide('b0_0', 'e', 0.5, 2);
      await m.goto(spot.clone().add(V3(7.5, 0, 0)), 'Vá até o <b>Porto Velho</b>.', { r: 10 });
      const gangs: Gunman[] = [];
      for (let i = 0; i < 4; i++) {
        const gm = await g.actors.spawn(spot.clone().add(V3((i % 2) * 2.5 - 1, 0, (i - 1.5) * 4)), { weapon: i === 3 ? 'rifle' : 'pistol', hp: i === 0 ? 140 : 90, tag: 'mission', model: i === 0 ? 'npc11' : undefined, heading: Math.PI / 2 });
        gangs.push(gm);
      }
      const bls = gangs.map(gm => m.blip({ x: gm.pos.x, z: gm.pos.z, color: '#e0483a', size: 4 }));
      m.onUpdate(() => gangs.forEach((gm, i) => { bls[i].x = gm.pos.x; bls[i].z = gm.pos.z; bls[i].size = gm.alive ? 4 : 0; }));
      await m.say([['Tavinho', 'Ih, o sobrinho do Bento! Vieram buscar o quê? Chumbo?', 3000]]);
      gangs.forEach(gm => gm.aggro = true);
      ui.objective('Elimine o <b style="color:#e0483a">Tavinho e os capangas</b>.');
      await m.until(() => gangs.every(gm => !gm.alive));
      ui.objective(null);
      const bag = gangs[0].pos.clone();
      await m.goto(bag, 'Pegue a <b>bolsa de dinheiro</b>.', { r: 1.6, color: 0x7fdc8a });
      g.police.crime(2, g.player.pos, 0, true);
      await m.goto(m['bentoPos'].clone(), 'Despiste a polícia e leve o dinheiro ao <b>Bento</b>.', { r: 4 });
      await m.until(() => g.police.level === 0);
    },
  },
  {
    id: 'm4', name: 'Carro Quente', desc: 'O Tufão 63 do Vidal vai trocar de dono.', reward: 5000,
    run: async m => {
      const g = m['game'] as Game, ui = m['ui'] as UI;
      await m.say([['Tio Bento', 'O Vidal deixa o Tufão preto dele no Jardim Sereno enquanto janta. Tem rastreador, então prepara.'], ['Tio Bento', 'Leva pro Zé, na oficina. Ele some com o rastreador e a pintura.']]);
      const c = curb(1, 6, 'x', 0.5, -1);
      const v = await m.car('h_c63', c.pos, c.heading);
      v.engineOn = false;
      const bl = m.blip({ x: c.pos.x, z: c.pos.z, color: '#4fc3ff', size: 5 });
      m.onUpdate(() => { const p = v.position(); bl.x = p.x; bl.z = p.z; if (v.destroyed) m.fail('O Tufão foi destruído.'); });
      ui.objective('Roube o <b style="color:#4fc3ff">Tufão 63</b> no Jardim Sereno.');
      await m.until(() => g.player.vehicle === v);
      m.unblip(bl);
      g.police.crime(2, g.player.pos, 0, true);
      ui.notify('O rastreador disparou! Despiste a polícia antes de ir à oficina.');
      await m.until(() => g.police.level === 0 || g.player.vehicle !== v);
      if (g.player.vehicle !== v) { ui.objective('Volte para o <b style="color:#4fc3ff">Tufão 63</b>.'); await m.until(() => g.player.vehicle === v); }
      const of = pois.find(p => p.id === 'oficina')!;
      await m.goto(V3(of.x, 0, of.z), 'Leve o carro à <b>Oficina do Zé</b>.', { vehicle: v, r: 5 });
      await m.say([['Zé', 'Belezura. Em uma hora ninguém reconhece. Diz pro Bento que o Arsenal agora te vende a de precisão — eu falei com o dono.']]);
    },
  },
  {
    id: 'm5', name: 'Fogo Cruzado', desc: 'Os Corvos vieram cobrar a garagem.', reward: 6000,
    run: async m => {
      const g = m['game'] as Game, ui = m['ui'] as UI;
      const bp = m['bentoPos'] as THREE.Vector3;
      if (!g.combat.owned.find(w => w.def.id === 'rifle')) { await g.combat.give('rifle', 120); ui.notify('Bento te deu um <b>fuzil de assalto</b>.'); }
      else await g.combat.give('rifle', 90);
      g.combat.equip(g.combat.owned.findIndex(w => w.def.id === 'rifle'));
      g.player.armor = 100;
      await m.say([['Tio Bento', 'Tão vindo! Três carros dos Corvos. Pega o fuzil e o colete, segura a frente que eu cubro os fundos!']]);
      g.police.disabled = true;
      const waves = [3, 4, 5];
      for (let w = 0; w < waves.length; w++) {
        ui.banner(`ONDA ${w + 1}/3`, '', '#e0483a', 1800);
        const gs: Gunman[] = [];
        for (let i = 0; i < waves[w]; i++) {
          const a = (i / waves[w] - 0.5) * 1.6 + (w % 2 ? Math.PI : 0);
          const p = bp.clone().add(V3(Math.cos(a) * 38 + 10, 0, Math.sin(a) * 38));
          gs.push(await g.actors.spawn(p, { weapon: w > 0 && i % 2 ? 'rifle' : 'pistol', hp: 80 + w * 15, aggro: true, tag: 'mission' }));
        }
        const bls = gs.map(gm => m.blip({ x: gm.pos.x, z: gm.pos.z, color: '#e0483a', size: 4 }));
        m.onUpdate(() => gs.forEach((gm, i) => { bls[i].x = gm.pos.x; bls[i].z = gm.pos.z; bls[i].size = gm.alive ? 4 : 0; }));
        ui.objective(`Defenda a garagem — <b style="color:#e0483a">${waves[w]} Corvos</b>.`);
        await m.until(() => gs.every(gm => !gm.alive || gm.pos.distanceTo(bp) > 150));
        await m.wait(3);
      }
      ui.objective(null);
      g.police.disabled = false;
      await m.say([['Tio Bento', 'Acabou... Ninguém mexe com a garagem dos Duarte. Mas o Vidal não vai deixar barato.']]);
    },
  },
  {
    id: 'm6', name: 'Último Trabalho', desc: 'O Vidal vai fugir de barco. Ele não pode chegar à Marina.', reward: 20000,
    run: async m => {
      const g = m['game'] as Game, ui = m['ui'] as UI;
      await m.say([['Tio Bento', 'O Vidal tá fugindo pro iate dele na Marina, num Toro GT vermelho. Se ele embarcar, volta com mais gente.'], ['Tio Bento', 'Para esse carro, Rafa. Hoje acaba.']]);
      // ponto de partida do Vidal: avenida do centro, longe do jogador
      const P = m.playerPos();
      const starts = [[XL[2], ZL[2]], [XL[3], ZL[5]], [XL[1], ZL[1]], [XL[4], ZL[6]]] as [number, number][];
      starts.sort((a, b) => Math.abs(Math.hypot(a[0] - P.x, a[1] - P.z) - 220) - Math.abs(Math.hypot(b[0] - P.x, b[1] - P.z) - 220));
      const s0 = V3(starts[0][0] + 14, 0, starts[0][1] + 2.9);
      const v = await m.car('h_diablo', s0, Math.PI / 2);
      v.engineOn = true; (v as any).missionTarget = true; v.driver = { kind: 'mission' } as any;
      const vidal = await m.actor('npc11', v.position(), 0, 'Driving_Loop');
      vidal.root.removeFromParent(); v.root.add(vidal.root); vidal.root.position.copy(v.seatOffset); vidal.root.rotation.set(0, 0, 0);
      const mar = pois.find(p => p.id === 'marina')!;
      const goal = V3(BEACH_X0 - 20, 0, mar.z);
      const st = { path: routeNodes(g, v.position(), goal), stuck: 0, rev: 0 };
      const bl = m.blip({ x: 0, z: 0, color: '#e0483a', size: 6, flash: true });
      let arrived = false, stopped = false;
      m.onUpdate(dt => {
        const p = v.position(); bl.x = p.x; bl.z = p.z;
        if (stopped) return;
        if (v.destroyed || v.health < 260 || v.isUpsideDown()) { stopped = true; v.throttle = 0; v.brake = 1; return; }
        arrived = autoDrive(g, v, st, 27, dt) || Math.hypot(p.x - goal.x, p.z - goal.z) < 12;
      });
      ui.objective('Pare o <b style="color:#e0483a">Toro GT do Vidal</b> antes que ele chegue à Marina.');
      await m.until(() => stopped || arrived);
      if (arrived && !stopped) m.fail('O Vidal chegou ao iate e fugiu.');
      m.unblip(bl);
      // Vidal sai do carro atirando
      const vp = v.position();
      vidal.root.removeFromParent(); vidal.dispose();
      const side = V3(v.size.x / 2 + 0.9, 0, 0).applyQuaternion(v.root.quaternion);
      const boss = await g.actors.spawn(vp.clone().add(side), { model: 'npc11', weapon: 'rifle', hp: 220, aggro: true, tag: 'mission' });
      const bb = m.blip({ x: boss.pos.x, z: boss.pos.z, color: '#e0483a', size: 6, flash: true });
      m.onUpdate(() => { bb.x = boss.pos.x; bb.z = boss.pos.z; });
      ui.objective('Acabe com o <b style="color:#e0483a">Vidal</b>.');
      await m.until(() => !boss.alive);
      m.unblip(bb);
      g.police.setLevel(Math.max(g.police.level, 4)); g.police.lastSeen.copy(g.player.pos); g.police.lastSeenT = g.time;
      ui.objective('A cidade inteira ouviu. <b>Despiste a polícia</b>.');
      await m.until(() => g.police.level === 0);
      await m.goto(m['bentoPos'].clone(), 'Volte para a <b>Garagem do Bento</b>.', { r: 4 });
      await m.say([['Tio Bento', 'Os Corvos debandaram. A garagem é nossa — e o porto também, se você quiser.'], ['Rafa', 'Primeiro eu quero dormir. Depois a gente vê o porto.']]);
    },
  },
];
