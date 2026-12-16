import * as THREE from 'three';
import type { Game } from '../game';
import type { Vehicle } from '../entities/vehicle';

// ---------------------------------------------------------------------------
// Áudio 100% procedural (Web Audio API): nenhum arquivo de som é baixado.
// Barramentos: master -> compressor -> saída; sfx (espacial), ambiente, música/rádio.
// O contexto só é criado depois da primeira interação do usuário (política de autoplay).
// ---------------------------------------------------------------------------
type Bus = GainNode;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

class EngineVoice {
  osc1: OscillatorNode; osc2: OscillatorNode; sub: OscillatorNode; filt: BiquadFilterNode; gain: GainNode; pan: PannerNode;
  noise: AudioBufferSourceNode; nGain: GainNode; nFilt: BiquadFilterNode; tire: GainNode; tireF: BiquadFilterNode;
  v: Vehicle | null = null;
  constructor(public a: AudioEngine, dest: AudioNode, spatial: boolean) {
    const c = a.ctx;
    this.osc1 = c.createOscillator(); this.osc1.type = 'sawtooth';
    this.osc2 = c.createOscillator(); this.osc2.type = 'square';
    this.sub = c.createOscillator(); this.sub.type = 'sine';
    this.filt = c.createBiquadFilter(); this.filt.type = 'lowpass'; this.filt.Q.value = 2.2;
    const shaper = c.createWaveShaper(); shaper.curve = a.distCurve;
    this.gain = c.createGain(); this.gain.gain.value = 0;
    const m1 = c.createGain(); m1.gain.value = 0.32; const m2 = c.createGain(); m2.gain.value = 0.12; const ms = c.createGain(); ms.gain.value = 0.55;
    this.osc1.connect(m1).connect(shaper); this.osc2.connect(m2).connect(shaper); this.sub.connect(ms).connect(this.filt);
    shaper.connect(this.filt); this.filt.connect(this.gain);
    // ronco/ar (ruído filtrado) e pneus cantando
    this.noise = a.noiseSource(); this.nFilt = c.createBiquadFilter(); this.nFilt.type = 'bandpass'; this.nFilt.Q.value = 0.8; this.nGain = c.createGain(); this.nGain.gain.value = 0;
    this.noise.connect(this.nFilt).connect(this.nGain).connect(this.gain);
    const n2 = a.noiseSource(); this.tireF = c.createBiquadFilter(); this.tireF.type = 'bandpass'; this.tireF.frequency.value = 1900; this.tireF.Q.value = 6; this.tire = c.createGain(); this.tire.gain.value = 0;
    n2.connect(this.tireF).connect(this.tire);
    this.pan = c.createPanner(); this.pan.panningModel = 'HRTF'; this.pan.distanceModel = 'inverse'; this.pan.refDistance = 4; this.pan.rolloffFactor = 1.3; this.pan.maxDistance = 200;
    if (spatial) { this.gain.connect(this.pan); this.tire.connect(this.pan); this.pan.connect(dest); }
    else { this.gain.connect(dest); this.tire.connect(dest); }
    this.osc1.start(); this.osc2.start(); this.sub.start(); this.noise.start(); n2.start();
  }
  update(v: Vehicle | null, vol: number) {
    const t = this.a.ctx.currentTime;
    this.v = v;
    if (!v || !v.engineOn || v.destroyed) { this.gain.gain.setTargetAtTime(0, t, 0.15); this.tire.gain.setTargetAtTime(0, t, 0.1); return; }
    const big = v.def.mass > 3000 ? 0.55 : v.def.cls === 'super' || v.def.cls === 'sport' || v.def.cls === 'police' ? 1.15 : 0.85;
    const f = (28 + v.rpm * 120) * big;
    this.osc1.frequency.setTargetAtTime(f, t, 0.05); this.osc2.frequency.setTargetAtTime(f * 1.005, t, 0.05); this.sub.frequency.setTargetAtTime(f * 0.5, t, 0.05);
    const load = Math.abs(v.throttle);
    this.filt.frequency.setTargetAtTime(280 + v.rpm * 1500 * (0.55 + load * 0.6), t, 0.06);
    this.nFilt.frequency.setTargetAtTime(400 + v.rpm * 900, t, 0.1); this.nGain.gain.setTargetAtTime(0.05 + load * 0.08, t, 0.1);
    this.gain.gain.setTargetAtTime(vol * (0.16 + load * 0.1 + v.rpm * 0.08), t, 0.08);
    this.tire.gain.setTargetAtTime(vol * Math.min(0.3, Math.max(0, v.slip - 0.2) * 0.5) * (Math.abs(v.speed) > 3 ? 1 : 0), t, 0.05);
    const p = v.position(); this.a.setPos(this.pan, p);
  }
}

export class AudioEngine {
  ctx!: AudioContext;
  ready = false;
  master!: GainNode; sfx!: Bus; amb!: Bus; music!: Bus; ui!: Bus;
  noiseBuf!: AudioBuffer; distCurve!: Float32Array<ArrayBuffer>;
  private reverb!: ConvolverNode; private revSend!: GainNode;
  private player!: EngineVoice; private npc: EngineVoice[] = [];
  private sirens: { osc: OscillatorNode; lfo: OscillatorNode; g: GainNode; pan: PannerNode }[] = [];
  private hornOsc: OscillatorNode[] = []; private hornG!: GainNode; private hornPan!: PannerNode;
  private ambCity!: GainNode; private ambWind!: GainNode; private ambRain!: GainNode; private ambSea!: GainNode; private windF!: BiquadFilterNode;
  private radio: Radio | null = null;
  station = 0; // 0 desligado, 1..2 estações
  private nextBird = 0; private nextCricket = 0;
  private lastWanted = 0;

  constructor(private game: Game) {
    // cria/resume o contexto na primeira interação
    const kick = () => { this.init(); if (this.ctx?.state === 'suspended') this.ctx.resume(); };
    addEventListener('pointerdown', kick); addEventListener('keydown', kick);
  }

  init() {
    if (this.ready) return;
    const C = (window.AudioContext || (window as any).webkitAudioContext);
    if (!C) return;
    const c = this.ctx = new C({ latencyHint: 'interactive' });
    // ruído branco reutilizável
    this.noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const n = 1024; this.distCurve = new Float32Array(n) as Float32Array<ArrayBuffer>; for (let i = 0; i < n; i++) { const x = i / n * 2 - 1; this.distCurve[i] = Math.tanh(x * 2.4); }
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master = c.createGain(); this.master.connect(comp).connect(c.destination);
    this.sfx = c.createGain(); this.amb = c.createGain(); this.music = c.createGain(); this.ui = c.createGain();
    this.sfx.connect(this.master); this.amb.connect(this.master); this.music.connect(this.master); this.ui.connect(this.master);
    // reverberação urbana curta (resposta ao impulso sintetizada)
    this.reverb = c.createConvolver();
    const len = c.sampleRate * 1.8, ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const b = ir.getChannelData(ch); for (let i = 0; i < len; i++) b[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2) * (i < 400 ? i / 400 : 1); }
    this.reverb.buffer = ir; this.revSend = c.createGain(); this.revSend.gain.value = 0.22; this.revSend.connect(this.reverb).connect(this.sfx);
    // motores
    this.player = new EngineVoice(this, this.sfx, false);
    for (let i = 0; i < 4; i++) this.npc.push(new EngineVoice(this, this.sfx, true));
    // sirenes (2 vozes)
    for (let i = 0; i < 2; i++) {
      const osc = c.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 900;
      const lfo = c.createOscillator(); lfo.type = 'triangle'; lfo.frequency.value = 0.42 + i * 0.07; const lg = c.createGain(); lg.gain.value = 380; lfo.connect(lg).connect(osc.frequency);
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 2600;
      const g = c.createGain(); g.gain.value = 0; const pan = this.panner(10, 1.1);
      osc.connect(f).connect(g).connect(pan).connect(this.sfx); osc.start(); lfo.start();
      this.sirens.push({ osc, lfo, g, pan });
    }
    // buzina do jogador
    this.hornG = c.createGain(); this.hornG.gain.value = 0; this.hornPan = this.panner(5, 1);
    const hf = c.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 1800;
    for (const fr of [392, 494]) { const o = c.createOscillator(); o.type = 'square'; o.frequency.value = fr; o.connect(hf); o.start(); this.hornOsc.push(o); }
    hf.connect(this.hornG).connect(this.sfx);
    // ambiente: zumbido da cidade, vento, chuva, mar
    const amb = (type: BiquadFilterType, f: number, q = 0.7) => { const s = this.noiseSource(); const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(fl).connect(g).connect(this.amb); s.start(); return { g, fl }; };
    this.ambCity = amb('lowpass', 260).g;
    const w = amb('bandpass', 500, 0.6); this.ambWind = w.g; this.windF = w.fl;
    this.ambRain = amb('highpass', 2600).g;
    this.ambSea = amb('lowpass', 520).g;
    this.radio = new Radio(this);
    this.ready = true;
    this.applySettings();
    this.hook();
  }
  applySettings() {
    if (!this.ready) return;
    const a = this.game.settings.audio, t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(a.master, t, 0.05);
    this.sfx.gain.setTargetAtTime(a.sfx, t, 0.05); this.amb.gain.setTargetAtTime(a.sfx * 0.9, t, 0.05); this.ui.gain.setTargetAtTime(a.sfx * 0.7, t, 0.05);
    this.music.gain.setTargetAtTime(a.music, t, 0.05);
  }
  noiseSource() { const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true; s.loopStart = Math.random(); return s; }
  panner(ref = 6, roll = 1.2) { const p = this.ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = ref; p.rolloffFactor = roll; p.maxDistance = 400; return p; }
  setPos(p: PannerNode, v: THREE.Vector3) { const t = this.ctx.currentTime; p.positionX.setTargetAtTime(v.x, t, 0.03); p.positionY.setTargetAtTime(v.y, t, 0.03); p.positionZ.setTargetAtTime(v.z, t, 0.03); }

  // --------- sons pontuais ---------
  private oneShot(pos: THREE.Vector3 | null, build: (out: AudioNode, t: number) => number, ref = 6, rev = 0.25) {
    if (!this.ready) return;
    const c = this.ctx, t = c.currentTime;
    const out = c.createGain();
    if (pos) {
      const p = this.panner(ref); p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
      // abafa sons distantes (ar) — filtro passa-baixa proporcional à distância
      const d = pos.distanceTo(this.game.camera.position);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = Math.max(900, 16000 - d * 90);
      out.connect(lp).connect(p).connect(this.sfx);
      if (rev > 0) { const s = c.createGain(); s.gain.value = rev * Math.min(1.6, 0.4 + d / 60); p.connect(s).connect(this.revSend); }
    } else out.connect(this.ui);
    const dur = build(out, t);
    setTimeout(() => out.disconnect(), (dur + 0.5) * 1000);
  }
  private noiseBurst(out: AudioNode, t: number, o: { dur: number; f: number; q?: number; type?: BiquadFilterType; vol: number; attack?: number; fEnd?: number }) {
    const c = this.ctx; const s = c.createBufferSource(); s.buffer = this.noiseBuf; s.playbackRate.value = rnd(0.9, 1.1);
    const f = c.createBiquadFilter(); f.type = o.type || 'bandpass'; f.frequency.setValueAtTime(o.f, t); if (o.fEnd) f.frequency.exponentialRampToValueAtTime(o.fEnd, t + o.dur); f.Q.value = o.q ?? 1;
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(o.vol, t + (o.attack ?? 0.002)); g.gain.exponentialRampToValueAtTime(0.0005, t + o.dur);
    s.connect(f).connect(g).connect(out); s.start(t, Math.random()); s.stop(t + o.dur + 0.05);
  }
  private tone(out: AudioNode, t: number, o: { f: number; fEnd?: number; dur: number; vol: number; type?: OscillatorType; attack?: number }) {
    const c = this.ctx; const s = c.createOscillator(); s.type = o.type || 'sine';
    s.frequency.setValueAtTime(o.f, t); if (o.fEnd) s.frequency.exponentialRampToValueAtTime(o.fEnd, t + o.dur);
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(o.vol, t + (o.attack ?? 0.003)); g.gain.exponentialRampToValueAtTime(0.0005, t + o.dur);
    s.connect(g).connect(out); s.start(t); s.stop(t + o.dur + 0.05);
  }
  gunshot(pos: THREE.Vector3, kind: string, byPlayer: boolean) {
    const big = kind === 'sniper' ? 1.6 : kind === 'rifle' ? 1.15 : 1;
    if (kind === 'stun') return this.oneShot(pos, (o, t) => { this.noiseBurst(o, t, { dur: 0.25, f: 4200, q: 3, vol: 0.5 }); this.tone(o, t, { f: 3200, fEnd: 2400, dur: 0.25, vol: 0.15, type: 'square' }); return 0.3; }, 3, 0.05);
    this.oneShot(pos, (o, t) => {
      this.noiseBurst(o, t, { dur: 0.09 * big, f: 1800, q: 0.6, vol: 1.1 * (byPlayer ? 1 : 0.85) });
      this.noiseBurst(o, t, { dur: 0.35 * big, f: 600, q: 0.5, type: 'lowpass', vol: 0.9, fEnd: 120 });
      this.tone(o, t, { f: 140 * (2 - big * 0.5), fEnd: 45, dur: 0.18 * big, vol: 0.9 });
      this.noiseBurst(o, t + 0.01, { dur: 0.02, f: 6000, q: 0.8, vol: 0.5 }); // estalo mecânico
      return 0.5 * big;
    }, 8 * big, 0.55);
  }
  impact(pos: THREE.Vector3, kind: string) {
    this.oneShot(pos, (o, t) => {
      if (kind === 'metal') { this.tone(o, t, { f: rnd(1800, 2600), fEnd: rnd(900, 1400), dur: 0.12, vol: 0.18, type: 'triangle' }); this.noiseBurst(o, t, { dur: 0.05, f: 3500, q: 2, vol: 0.4 }); }
      else if (kind === 'flesh') this.noiseBurst(o, t, { dur: 0.08, f: 500, q: 0.9, vol: 0.5, type: 'lowpass' });
      else { this.noiseBurst(o, t, { dur: 0.06, f: 2500, q: 1.2, vol: 0.4 }); if (Math.random() < 0.15) this.tone(o, t + 0.02, { f: 3200, fEnd: 1400, dur: 0.3, vol: 0.05, type: 'sine' }); }
      return 0.35;
    }, 3, 0.15);
  }
  explosion(pos: THREE.Vector3) {
    this.oneShot(pos, (o, t) => {
      this.noiseBurst(o, t, { dur: 2.2, f: 900, type: 'lowpass', vol: 1.6, fEnd: 60, attack: 0.01 });
      this.tone(o, t, { f: 80, fEnd: 28, dur: 1.4, vol: 1.2 });
      this.noiseBurst(o, t + 0.05, { dur: 0.5, f: 2400, q: 0.5, vol: 0.5 });
      for (let i = 0; i < 6; i++) this.noiseBurst(o, t + 0.3 + Math.random() * 1.2, { dur: 0.08, f: rnd(1500, 4000), q: 2, vol: 0.12 }); // destroços
      return 2.4;
    }, 18, 0.8);
  }
  crash(pos: THREE.Vector3, k: number) {
    this.oneShot(pos, (o, t) => {
      this.noiseBurst(o, t, { dur: 0.25 + k * 0.4, f: 700, q: 0.6, type: 'lowpass', vol: 0.5 + k, fEnd: 120 });
      this.tone(o, t, { f: 90, fEnd: 40, dur: 0.25, vol: 0.4 + k * 0.6 });
      for (let i = 0; i < 2 + k * 5; i++) { this.tone(o, t + Math.random() * 0.15, { f: rnd(700, 2400), fEnd: rnd(300, 900), dur: rnd(0.1, 0.4), vol: 0.06 + k * 0.08, type: 'triangle' }); }
      if (k > 0.5) this.noiseBurst(o, t + 0.05, { dur: 0.4, f: 5000, q: 0.7, vol: 0.25 * k, type: 'highpass' }); // vidro
      return 1;
    }, 6, 0.3);
  }
  step(pos: THREE.Vector3, intensity: number, wet: boolean) {
    this.oneShot(pos, (o, t) => { this.noiseBurst(o, t, { dur: 0.05, f: wet ? 1600 : 900, q: 1.5, vol: 0.14 * (0.4 + intensity) }); if (wet) this.noiseBurst(o, t + 0.01, { dur: 0.08, f: 3500, q: 1, vol: 0.06 }); return 0.15; }, 2, 0.05);
  }
  punch(pos: THREE.Vector3) { this.oneShot(pos, (o, t) => { this.tone(o, t, { f: 120, fEnd: 50, dur: 0.12, vol: 0.7 }); this.noiseBurst(o, t, { dur: 0.06, f: 900, vol: 0.5, type: 'lowpass' }); return 0.2; }, 3, 0.1); }
  click(kind: 'reload' | 'dry' | 'equip') {
    this.oneShot(null, (o, t) => {
      if (kind === 'dry') this.noiseBurst(o, t, { dur: 0.03, f: 4000, q: 4, vol: 0.4 });
      else if (kind === 'equip') { this.noiseBurst(o, t, { dur: 0.04, f: 2600, q: 3, vol: 0.3 }); this.noiseBurst(o, t + 0.09, { dur: 0.03, f: 3400, q: 3, vol: 0.3 }); }
      else { this.noiseBurst(o, t, { dur: 0.05, f: 2200, q: 3, vol: 0.35 }); this.noiseBurst(o, t + 0.45, { dur: 0.06, f: 1800, q: 3, vol: 0.4 }); this.noiseBurst(o, t + 0.75, { dur: 0.04, f: 3000, q: 4, vol: 0.4 }); }
      return 1;
    });
  }
  honk(pos: THREE.Vector3) { this.oneShot(pos, (o, t) => { for (const f of [rnd(330, 360), rnd(415, 440)]) this.tone(o, t, { f, dur: rnd(0.35, 0.7), vol: 0.12, type: 'square', attack: 0.01 }); return 0.8; }, 6, 0.2); }
  jingle(kind: 'pass' | 'fail' | 'wasted' | 'pickup' | 'alert' | 'hit') {
    this.oneShot(null, (o, t) => {
      const seq: [number, number, number][] = kind === 'pass' ? [[523, 0, 0.18], [659, 0.12, 0.18], [784, 0.24, 0.2], [1047, 0.38, 0.6]]
        : kind === 'fail' ? [[392, 0, 0.3], [349, 0.25, 0.3], [262, 0.5, 0.8]]
        : kind === 'wasted' ? [[196, 0, 1.6], [147, 0, 1.6], [98, 0.05, 2]]
        : kind === 'pickup' ? [[880, 0, 0.12], [1320, 0.08, 0.3]]
        : kind === 'hit' ? [[1800, 0, 0.04]]
        : [[740, 0, 0.12], [740, 0.18, 0.12]];
      for (const [f, d, l] of seq) this.tone(o, t + d, { f, dur: l, vol: kind === 'hit' ? 0.12 : 0.22, type: kind === 'wasted' ? 'sawtooth' : 'triangle' });
      return 2.2;
    });
  }

  // --------- eventos do jogo ---------
  private hook() {
    const g = this.game, ev = g.events;
    ev.on('gunshot', (p: THREE.Vector3, byPlayer: boolean, def: any) => this.gunshot(p, def?.kind || 'pistol', byPlayer));
    ev.on('bulletHit', (p: THREE.Vector3, kind: string) => this.impact(p, kind));
    ev.on('explosion', (p: THREE.Vector3) => this.explosion(p));
    ev.on('crash', (v: Vehicle, k: number) => this.crash(v.position(), k));
    ev.on('punch', (ped: any) => this.punch(ped.pos));
    ev.on('reload', () => this.click('reload'));
    ev.on('dryFire', () => this.click('dry'));
    ev.on('equip', () => this.click('equip'));
    ev.on('hitMarker', () => this.jingle('hit'));
    ev.on('missionPassed', () => this.jingle('pass'));
    ev.on('wasted', () => this.jingle('wasted'));
    ev.on('busted', () => this.jingle('fail'));
    ev.on('package', () => this.jingle('pickup'));
    ev.on('wantedLevel', (n: number, old: number) => { if (n > old) this.jingle('alert'); });
    g.player.onStep = (_s, k) => this.step(g.player.pos, k, g.city.wetness > 0.3);
    g.player.onLand = v => this.step(g.player.pos, Math.min(1, v / 6) + 0.5, false);
    g.traffic.onHonk = c => this.honk(c.pos.clone().setY(c.pos.y + 0.8));
  }

  nextStation() { this.station = (this.station + 1) % 3; this.game.events.emit('radio', this.station); }

  // --------- por quadro ---------
  update(dt: number) {
    if (!this.ready || this.ctx.state !== 'running') return;
    const g = this.game, c = this.ctx, t = c.currentTime, cam = g.camera;
    // ouvinte
    const L = c.listener, f = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion), u = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    if (L.positionX) { L.positionX.setTargetAtTime(cam.position.x, t, 0.02); L.positionY.setTargetAtTime(cam.position.y, t, 0.02); L.positionZ.setTargetAtTime(cam.position.z, t, 0.02); L.forwardX.setTargetAtTime(f.x, t, 0.02); L.forwardY.setTargetAtTime(f.y, t, 0.02); L.forwardZ.setTargetAtTime(f.z, t, 0.02); L.upX.setTargetAtTime(u.x, t, 0.02); L.upY.setTargetAtTime(u.y, t, 0.02); L.upZ.setTargetAtTime(u.z, t, 0.02); }
    const paused = g.paused;
    // motores: jogador + 4 veículos mais próximos com motor ligado
    const pv = g.player.vehicle;
    this.player.update(paused ? null : pv, 1);
    const others = g.vehicles.filter(v => v !== pv && v.engineOn && !v.destroyed && !v.kinematic).map(v => ({ v, d: v.position().distanceToSquared(cam.position) })).sort((a, b) => a.d - b.d);
    this.npc.forEach((voice, i) => voice.update(paused ? null : others[i] && others[i].d < 90 * 90 ? others[i].v : null, 0.7));
    // trânsito cinemático (IA) também soa: zumbido da cidade cresce com carros próximos
    let near = 0; for (const v of g.vehicles) { const d = v.position().distanceTo(cam.position); if (d < 60) near += 1 - d / 60; }
    // sirenes
    const pol = g.police.cars.filter(pc => pc.v.siren).map(pc => ({ v: pc.v, d: pc.v.position().distanceTo(cam.position) })).sort((a, b) => a.d - b.d);
    this.sirens.forEach((s, i) => { const p = pol[i]; s.g.gain.setTargetAtTime(paused || !p ? 0 : 0.11, t, 0.2); if (p) this.setPos(s.pan, p.v.position()); });
    // buzina
    const horn = !paused && !!pv && g.input.down('horn');
    this.hornG.gain.setTargetAtTime(horn ? 0.12 : 0, t, 0.01);
    if (pv) this.setPos(this.hornPan, pv.position());
    // ambiente
    const w = g.weather, night = g.env.night, P = cam.position;
    const indoorMute = (paused ? 0.35 : 1) * (g.indoor ? 0.12 : 1); // dentro de interiores a rua fica abafada
    this.ambCity.gain.setTargetAtTime(indoorMute * (0.05 + Math.min(1, near / 4) * 0.08) * (1 - night * 0.4), t, 0.5);
    const wind = 0.02 + (w.kind === 'tempestade' ? 0.12 : w.kind === 'chuva' ? 0.05 : 0.01) + Math.min(0.08, Math.max(0, P.y - 15) / 300) + (pv ? Math.min(0.08, Math.abs(pv.speed) / 500) : 0);
    this.ambWind.gain.setTargetAtTime(indoorMute * wind, t, 0.8); this.windF.frequency.setTargetAtTime(400 + Math.sin(g.time * 0.3) * 150, t, 0.5);
    this.ambRain.gain.setTargetAtTime(indoorMute * w.rain * 0.18, t, 0.6);
    const sea = Math.max(0, 1 - Math.abs(P.x - 236) / 120);
    this.ambSea.gain.setTargetAtTime(indoorMute * sea * (0.1 + 0.05 * Math.sin(g.time * 0.5)), t, 0.4);
    // pássaros de dia, grilos à noite (só a pé)
    if (!paused && !pv && w.rain < 0.2 && !g.indoor) {
      if (night < 0.3 && g.time > this.nextBird) { this.nextBird = g.time + rnd(2, 7); const p = P.clone().add(new THREE.Vector3(rnd(-25, 25), rnd(4, 12), rnd(-25, 25))); this.oneShot(p, (o, tt) => { const base = rnd(2400, 4200); for (let i = 0; i < 2 + Math.floor(Math.random() * 4); i++) this.tone(o, tt + i * rnd(0.08, 0.14), { f: base * rnd(0.9, 1.15), fEnd: base * rnd(1.2, 1.6), dur: 0.07, vol: 0.05 }); return 1; }, 8, 0.2); }
      if (night > 0.6 && g.time > this.nextCricket) { this.nextCricket = g.time + rnd(0.8, 2.5); const p = P.clone().add(new THREE.Vector3(rnd(-15, 15), 0.2, rnd(-15, 15))); this.oneShot(p, (o, tt) => { for (let i = 0; i < 3; i++) this.tone(o, tt + i * 0.06, { f: 4600, dur: 0.035, vol: 0.025, type: 'square' }); return 0.5; }, 4, 0.1); }
    }
    // rádio: só dentro de veículos
    const wantRadio = !!pv && !paused && g.settings.audio.radio && this.station > 0;
    this.radio!.update(wantRadio ? this.station : 0, g.police.level);
    this.lastWanted = g.police.level;
  }
}

// ---------------------------------------------------------------------------
// Rádio: música original gerada em tempo real (sequenciador com antecedência).
// Estação 1 "Sereno FM": lo-fi/bossa a 84 bpm. Estação 2 "Batida do Porto": eletrônico com groove a 118 bpm.
// ---------------------------------------------------------------------------
class Radio {
  private bus: GainNode; private filt: BiquadFilterNode;
  private station = 0; private next = 0; private step = 0; private timer: any = null;
  private seed = 1;
  constructor(private a: AudioEngine) {
    const c = a.ctx;
    this.filt = c.createBiquadFilter(); this.filt.type = 'lowpass'; this.filt.frequency.value = 5200; // som de rádio de carro
    this.bus = c.createGain(); this.bus.gain.value = 0;
    this.bus.connect(this.filt).connect(a.music);
  }
  update(st: number, wanted: number) {
    const c = this.a.ctx, t = c.currentTime;
    if (st !== this.station) {
      this.station = st; this.step = 0; this.next = t + 0.08; this.seed = Math.floor(Math.random() * 1000);
      this.bus.gain.setTargetAtTime(st ? 0.5 : 0, t, 0.15);
      if (st && !this.timer) this.timer = setInterval(() => this.schedule(), 25);
      if (!st && this.timer) { clearInterval(this.timer); this.timer = null; }
    }
    this.filt.frequency.setTargetAtTime(wanted >= 3 ? 2600 : 5200, t, 0.5);
  }
  private rand() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }
  private schedule() {
    const c = this.a.ctx;
    if (!this.station) return;
    const bpm = this.station === 1 ? 84 : 118, s16 = 60 / bpm / 4;
    while (this.next < c.currentTime + 0.12) { this.play(this.step, this.next, s16); this.next += s16 * (this.station === 1 && this.step % 2 ? 0.88 : this.station === 1 ? 1.12 : 1); this.step++; }
  }
  private play(step: number, t: number, s16: number) {
    const c = this.a.ctx, out = this.bus;
    const bar = Math.floor(step / 16) % 8, s = step % 16;
    // progressões originais (graus em semitons a partir de Ré)
    const prog1 = [[2, 5, 9, 12], [7, 11, 14, 17], [0, 4, 7, 11], [9, 12, 16, 19]]; // ii-V-I-vi com sétimas (bossa)
    const prog2 = [[0, 3, 7, 10], [5, 8, 12, 15], [3, 7, 10, 14], [-2, 2, 5, 9]];   // menor com groove
    const prog = this.station === 1 ? prog1 : prog2;
    const chord = prog[Math.floor(bar / 2) % 4];
    const root = this.station === 1 ? 50 : 45; // MIDI
    const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
    const env = (node: AudioNode, vol: number, a: number, d: number) => { const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + a); g.gain.exponentialRampToValueAtTime(0.0005, t + a + d); node.connect(g).connect(out); return g; };
    const osc = (type: OscillatorType, f: number, vol: number, a: number, d: number, filt?: number) => {
      const o = c.createOscillator(); o.type = type; o.frequency.value = f; let n: AudioNode = o;
      if (filt) { const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = filt; o.connect(fl); n = fl; }
      env(n, vol, a, d); o.start(t); o.stop(t + a + d + 0.05);
    };
    const noise = (f: number, type: BiquadFilterType, vol: number, d: number) => { const n = c.createBufferSource(); n.buffer = this.a.noiseBuf; const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f; n.connect(fl); env(fl, vol, 0.001, d); n.start(t, Math.random()); n.stop(t + d + 0.05); };
    if (this.station === 1) {
      // bossa lo-fi: bumbo suave, aro, chimbal com swing, acordes de piano elétrico, baixo walking
      if (s === 0 || s === 10) osc('sine', 62, 0.5, 0.002, 0.28);
      if (s === 4 || s === 12) noise(1800, 'bandpass', 0.12, 0.07);
      if (s % 2 === 0) noise(8000, 'highpass', s % 4 ? 0.025 : 0.045, 0.04);
      if (s === 0 || s === 6 || s === 11) for (const n of chord) osc('triangle', hz(root + 12 + n), 0.05, 0.01, 0.9, 2200);
      if (s % 4 === 0) { const bn = chord[[0, 2, 1, 3][s / 4]] - 12; osc('sine', hz(root + bn), 0.28, 0.005, 0.32); }
      if (s % 2 === 0 && this.rand() < 0.22) { const n = chord[Math.floor(this.rand() * 4)] + 24 + (this.rand() < 0.3 ? 2 : 0); osc('sine', hz(root + n), 0.05, 0.005, 0.4); }
    } else {
      // eletrônico: bumbo 4x4, palmas, chimbal aberto, baixo sincopado, pad e arpejo
      if (s % 4 === 0) { const o = c.createOscillator(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.12); env(o, 0.75, 0.002, 0.25); o.start(t); o.stop(t + 0.3); }
      if (s === 4 || s === 12) noise(1500, 'bandpass', 0.22, 0.12);
      if (s % 4 === 2) noise(9000, 'highpass', 0.06, 0.12);
      if ([0, 3, 6, 10, 13].includes(s)) osc('sawtooth', hz(root - 12 + chord[0] + (s === 13 ? 7 : 0)), 0.16, 0.004, 0.18, 700);
      if (s === 0 && bar % 2 === 0) for (const n of chord) osc('sawtooth', hz(root + 12 + n), 0.025, 0.25, 3.2, 1400);
      if (s % 2 === 1) { const n = chord[(step >> 1) % 4] + 24; osc('square', hz(root + n), 0.03, 0.003, 0.12, 2600); }
    }
  }
}
