import * as THREE from 'three';
import type { Game } from '../game';

// Clima dinâmico: céu limpo → nublado → chuva → tempestade, com chuva em partículas,
// pista molhada (rugosidade/cor do asfalto) e relâmpagos.
export type WeatherKind = 'limpo' | 'nublado' | 'chuva' | 'tempestade';
const PROFILE: Record<WeatherKind, { cloud: number; rain: number; storm: number }> = {
  limpo: { cloud: 0.15, rain: 0, storm: 0 },
  nublado: { cloud: 0.62, rain: 0, storm: 0 },
  chuva: { cloud: 0.85, rain: 0.65, storm: 0 },
  tempestade: { cloud: 1, rain: 1, storm: 1 },
};

export class Weather {
  kind: WeatherKind = 'limpo';
  indoor = false;        // dentro de um interior: sem chuva visível
  rain = 0;              // intensidade atual 0..1
  wind = new THREE.Vector2(1.2, 0.4);
  private timer = 240;
  private locked = false;
  private streaks: THREE.LineSegments;
  private pos: Float32Array;
  private count: number;
  private box = { w: 46, h: 28 };
  private splash: THREE.Points;
  private splashPos: Float32Array;
  private splashLife: Float32Array;

  constructor(private game: Game, quality = 1) {
    this.count = Math.floor(5200 * quality);
    this.pos = new Float32Array(this.count * 6);
    for (let i = 0; i < this.count; i++) this.respawn(i, true, new THREE.Vector3());
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.LineBasicMaterial({ color: 0xaab6c4, transparent: true, opacity: 0, depthWrite: false, fog: true });
    this.streaks = new THREE.LineSegments(g, m);
    this.streaks.frustumCulled = false;
    this.streaks.renderOrder = 5;
    game.scene.add(this.streaks);
    // respingos no chão
    const n = Math.floor(900 * quality);
    this.splashPos = new Float32Array(n * 3); this.splashLife = new Float32Array(n);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(this.splashPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.splash = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xc9d4e0, size: 0.07, transparent: true, opacity: 0, depthWrite: false }));
    this.splash.frustumCulled = false;
    game.scene.add(this.splash);
  }

  private respawn(i: number, anyY: boolean, c: THREE.Vector3) {
    const p = this.pos, o = i * 6;
    const x = c.x + (Math.random() - 0.5) * this.box.w, z = c.z + (Math.random() - 0.5) * this.box.w;
    const y = c.y + (anyY ? (Math.random() - 0.3) * this.box.h : this.box.h * 0.7 + Math.random() * 4);
    p[o] = x; p[o + 1] = y; p[o + 2] = z; p[o + 3] = x; p[o + 4] = y - 0.55; p[o + 5] = z;
  }

  set(kind: WeatherKind, lock = false) { this.kind = kind; this.locked = lock; this.timer = 200 + Math.random() * 260; }
  setQuality(q: number) { (this.streaks.geometry as THREE.BufferGeometry).setDrawRange(0, Math.floor(this.count * Math.min(1, q)) * 2); }

  update(dt: number) {
    const g = this.game, env = g.env;
    // troca de clima ao longo do tempo
    if (!this.locked) {
      this.timer -= dt;
      if (this.timer <= 0) {
        const r = Math.random();
        const next: WeatherKind = this.kind === 'limpo' ? (r < 0.6 ? 'nublado' : 'limpo') : this.kind === 'nublado' ? (r < 0.45 ? 'chuva' : r < 0.8 ? 'limpo' : 'nublado')
          : this.kind === 'chuva' ? (r < 0.25 ? 'tempestade' : r < 0.75 ? 'nublado' : 'chuva') : (r < 0.7 ? 'chuva' : 'tempestade');
        this.set(next);
      }
    }
    const pf = PROFILE[this.kind];
    const k = Math.min(1, dt * 0.08);
    env.cloudiness += (pf.cloud - env.cloudiness) * k;
    env.storm += (pf.storm - env.storm) * k;
    // a chuva só começa com o céu já carregado
    const rainTarget = env.cloudiness > 0.7 ? pf.rain : 0;
    this.rain += (rainTarget - this.rain) * Math.min(1, dt * 0.12);
    // pista molhada demora a secar
    const wetT = this.rain > 0.05 ? Math.min(1, this.rain * 1.3) : 0;
    g.city.wetness += (wetT - g.city.wetness) * Math.min(1, dt * (wetT > g.city.wetness ? 0.05 : 0.012));
    this.wind.set(1 + env.storm * 4, 0.4 + env.storm * 1.5);

    const m = this.streaks.material as THREE.LineBasicMaterial;
    m.opacity = this.rain * 0.55 * (1 - env.night * 0.4);
    this.streaks.visible = this.rain > 0.01 && !this.indoor;
    (this.splash.material as THREE.PointsMaterial).opacity = this.rain * 0.7;
    this.splash.visible = this.streaks.visible;
    if (!this.streaks.visible) return;
    const c = g.camera.position;
    const p = this.pos, n = this.count;
    const vy = 17 + this.rain * 6, wx = this.wind.x, wz = this.wind.y;
    const hw = this.box.w / 2;
    const active = Math.floor(n * Math.max(0.15, this.rain));
    for (let i = 0; i < active; i++) {
      const o = i * 6;
      p[o + 1] -= vy * dt; p[o + 4] -= vy * dt;
      p[o] += wx * dt; p[o + 3] += wx * dt; p[o + 2] += wz * dt; p[o + 5] += wz * dt;
      // inclina a gota com o vento
      p[o + 3] = p[o] - wx * 0.035; p[o + 5] = p[o + 2] - wz * 0.035;
      if (p[o + 1] < c.y - 6 || Math.abs(p[o] - c.x) > hw || Math.abs(p[o + 2] - c.z) > hw) {
        if (p[o + 1] < c.y - 6) this.addSplash(p[o], p[o + 2]);
        this.respawn(i, false, c);
      }
    }
    (this.streaks.geometry as THREE.BufferGeometry).setDrawRange(0, active * 2);
    this.streaks.geometry.attributes.position.needsUpdate = true;
    // respingos
    const sp = this.splashPos, sl = this.splashLife;
    for (let i = 0; i < sl.length; i++) { if (sl[i] > 0) { sl[i] -= dt; sp[i * 3 + 1] += dt * 0.6; if (sl[i] <= 0) sp[i * 3 + 1] = -999; } }
    this.splash.geometry.attributes.position.needsUpdate = true;
  }
  private si = 0;
  private addSplash(x: number, z: number) {
    if (Math.random() > 0.25) return;
    const i = this.si = (this.si + 1) % this.splashLife.length;
    const c = this.game.camera.position;
    if ((x - c.x) ** 2 + (z - c.z) ** 2 > 300) return;
    this.splashPos[i * 3] = x; this.splashPos[i * 3 + 1] = 0.05; this.splashPos[i * 3 + 2] = z; this.splashLife[i] = 0.12;
  }
}
