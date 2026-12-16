import * as THREE from 'three';

// Efeitos visuais em pools fixos (sem alocação por tiro): traçantes, clarão do cano, partículas
// (faíscas, sangue, poeira, fogo, fumaça), marcas de bala e explosões.
function radialTex(inner: string, outer: string) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!; const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, inner); gr.addColorStop(0.35, inner); gr.addColorStop(1, outer);
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function smokeTex() {
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!;
  for (let i = 0; i < 14; i++) {
    const x = 20 + Math.random() * 24, y = 20 + Math.random() * 24, r = 10 + Math.random() * 14;
    const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(c);
}

interface Particle { life: number; max: number; vx: number; vy: number; vz: number; grav: number; drag: number; size: number; grow: number }

class ParticlePool {
  points: THREE.Points; pos: Float32Array; col: Float32Array; size: Float32Array; alpha: Float32Array;
  ps: Particle[] = []; i = 0; base: THREE.Color[] = [];
  constructor(n: number, tex: THREE.Texture, blending: THREE.Blending, public fadeColor = false) {
    this.pos = new Float32Array(n * 3).fill(-9999); this.col = new Float32Array(n * 3); this.size = new Float32Array(n); this.alpha = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('psize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, uScale: { value: 600 } }, transparent: true, depthWrite: false, blending,
      vertexShader: `attribute float psize; attribute float alpha; attribute vec3 color; varying vec3 vC; varying float vA; uniform float uScale;
        void main(){ vC = color; vA = alpha; vec4 mv = modelViewMatrix * vec4(position,1.); gl_Position = projectionMatrix * mv; gl_PointSize = psize * uScale / max(0.5, -mv.z); }`,
      fragmentShader: `uniform sampler2D map; varying vec3 vC; varying float vA; void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC * t.rgb, t.a * vA); if (gl_FragColor.a < 0.01) discard; }`,
    });
    this.points = new THREE.Points(g, m); this.points.frustumCulled = false; this.points.renderOrder = 6;
    for (let k = 0; k < n; k++) { this.ps.push({ life: 0, max: 1, vx: 0, vy: 0, vz: 0, grav: 0, drag: 0, size: 0.1, grow: 0 }); this.base.push(new THREE.Color()); }
  }
  emit(p: THREE.Vector3, v: THREE.Vector3, color: THREE.Color, life: number, size: number, grav = -9.8, drag = 1, grow = 0) {
    const k = this.i = (this.i + 1) % this.ps.length; const q = this.ps[k];
    q.life = q.max = life; q.vx = v.x; q.vy = v.y; q.vz = v.z; q.grav = grav; q.drag = drag; q.size = size; q.grow = grow;
    this.pos[k * 3] = p.x; this.pos[k * 3 + 1] = p.y; this.pos[k * 3 + 2] = p.z;
    this.base[k].copy(color); this.col[k * 3] = color.r; this.col[k * 3 + 1] = color.g; this.col[k * 3 + 2] = color.b;
    this.size[k] = size; this.alpha[k] = 1;
  }
  update(dt: number, viewportH: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = viewportH * 0.9;
    let any = false;
    for (let k = 0; k < this.ps.length; k++) {
      const q = this.ps[k]; if (q.life <= 0) continue; any = true;
      q.life -= dt;
      if (q.life <= 0) { this.alpha[k] = 0; this.pos[k * 3 + 1] = -9999; continue; }
      const f = Math.max(0, 1 - q.drag * dt);
      q.vx *= f; q.vz *= f; q.vy = q.vy * f + q.grav * dt;
      this.pos[k * 3] += q.vx * dt; this.pos[k * 3 + 1] += q.vy * dt; this.pos[k * 3 + 2] += q.vz * dt;
      const t = q.life / q.max;
      this.size[k] = q.size + q.grow * (1 - t);
      this.alpha[k] = Math.min(1, t * 2.5);
      if (this.fadeColor) { const b = this.base[k]; this.col[k * 3] = b.r * (0.4 + t * 0.6); this.col[k * 3 + 1] = b.g * (0.3 + t * 0.7); this.col[k * 3 + 2] = b.b * (0.3 + t * 0.7); }
    }
    if (any) for (const n of ['position', 'color', 'psize', 'alpha']) (this.points.geometry.attributes[n] as THREE.BufferAttribute).needsUpdate = true;
  }
}

export class FX {
  sparks: ParticlePool; smoke: ParticlePool; blood: ParticlePool;
  tracers: THREE.LineSegments; private tr: Float32Array; private trLife: number[] = []; private trI = 0;
  flash: THREE.Sprite; flashLight: THREE.PointLight; private flashT = 0;
  holes: THREE.InstancedMesh; private holeI = 0;
  boomLight: THREE.PointLight; private boomT = 0;
  emitters: { pos: () => THREE.Vector3 | null; rate: number; acc: number; kind: 'smoke' | 'fire'; until: number }[] = [];
  time = 0;
  constructor(private scene: THREE.Scene) {
    const glow = radialTex('rgba(255,240,200,1)', 'rgba(255,140,40,0)');
    const sm = smokeTex();
    this.sparks = new ParticlePool(600, glow, THREE.AdditiveBlending, true);
    this.smoke = new ParticlePool(500, sm, THREE.NormalBlending);
    this.blood = new ParticlePool(300, radialTex('rgba(255,255,255,1)', 'rgba(255,255,255,0)'), THREE.NormalBlending);
    scene.add(this.sparks.points, this.smoke.points, this.blood.points);
    // traçantes
    const N = 24; this.tr = new Float32Array(N * 6).fill(-9999);
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.BufferAttribute(this.tr, 3).setUsage(THREE.DynamicDrawUsage));
    this.tracers = new THREE.LineSegments(tg, new THREE.LineBasicMaterial({ color: 0xffe2a0, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.tracers.frustumCulled = false; scene.add(this.tracers);
    for (let i = 0; i < N; i++) this.trLife.push(0);
    // clarão do cano: sprite + luz sempre presente (intensidade 0) para não recompilar shaders
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTex('rgba(255,250,220,1)', 'rgba(255,150,40,0)'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.scale.setScalar(0.35); this.flash.visible = false; scene.add(this.flash);
    this.flashLight = new THREE.PointLight(0xffc070, 0, 9, 2); scene.add(this.flashLight);
    this.boomLight = new THREE.PointLight(0xff8a30, 0, 40, 2); scene.add(this.boomLight);
    // marcas de bala
    const hm = new THREE.MeshBasicMaterial({ map: radialTex('rgba(10,10,10,0.95)', 'rgba(20,20,20,0)'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    this.holes = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.12, 0.12), hm, 80);
    this.holes.count = 0; this.holes.frustumCulled = false; scene.add(this.holes);
  }

  tracer(a: THREE.Vector3, b: THREE.Vector3) {
    const i = this.trI = (this.trI + 1) % this.trLife.length;
    // traçante curto que percorre o caminho
    this.tr.set([a.x, a.y, a.z, b.x, b.y, b.z], i * 6); this.trLife[i] = 0.05;
    this.tracers.geometry.attributes.position.needsUpdate = true;
  }
  muzzle(p: THREE.Vector3, big = false) {
    this.flash.position.copy(p); this.flash.visible = true; this.flash.scale.setScalar(big ? 0.6 : 0.35);
    this.flash.material.rotation = Math.random() * 6.28;
    this.flashLight.position.copy(p); this.flashLight.intensity = big ? 14 : 8; this.flashT = 0.05;
  }
  impact(p: THREE.Vector3, n: THREE.Vector3, kind: 'concrete' | 'metal' | 'flesh' | 'glass' | 'dirt') {
    const v = new THREE.Vector3();
    if (kind === 'flesh') {
      for (let i = 0; i < 10; i++) { v.copy(n).multiplyScalar(1.2).add(new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.5, (Math.random() - 0.5) * 2)); this.blood.emit(p, v, new THREE.Color(0.35, 0.02, 0.02), 0.5 + Math.random() * 0.3, 0.05 + Math.random() * 0.05, -9.8, 1.5); }
      return;
    }
    const nSp = kind === 'metal' ? 12 : 6;
    for (let i = 0; i < nSp; i++) { v.copy(n).multiplyScalar(2 + Math.random() * 3).add(new THREE.Vector3((Math.random() - 0.5) * 4, Math.random() * 3, (Math.random() - 0.5) * 4)); this.sparks.emit(p, v, new THREE.Color(1, 0.75, 0.35), 0.18 + Math.random() * 0.2, 0.035, -9.8, 0.5); }
    for (let i = 0; i < 3; i++) { v.copy(n).multiplyScalar(0.6).add(new THREE.Vector3((Math.random() - 0.5) * 0.6, Math.random() * 0.6, (Math.random() - 0.5) * 0.6)); this.smoke.emit(p, v, kind === 'dirt' ? new THREE.Color(0.55, 0.47, 0.36) : new THREE.Color(0.6, 0.6, 0.6), 0.7, 0.18, 0.4, 1.5, 0.5); }
    if (kind !== 'glass') {
      const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), n, Math.abs(n.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0));
      m.setPosition(p.clone().addScaledVector(n, 0.01));
      const i = this.holeI = (this.holeI + 1) % 80;
      this.holes.setMatrixAt(i, m); this.holes.count = Math.max(this.holes.count, i + 1); this.holes.instanceMatrix.needsUpdate = true;
    }
  }
  explosion(p: THREE.Vector3) {
    const v = new THREE.Vector3();
    for (let i = 0; i < 60; i++) { v.set((Math.random() - 0.5) * 14, Math.random() * 12, (Math.random() - 0.5) * 14); this.sparks.emit(p, v, new THREE.Color(1, 0.6, 0.2), 0.4 + Math.random() * 0.6, 0.12 + Math.random() * 0.2, -6, 1.2); }
    for (let i = 0; i < 40; i++) { v.set((Math.random() - 0.5) * 5, 2 + Math.random() * 4, (Math.random() - 0.5) * 5); this.smoke.emit(p.clone().add(new THREE.Vector3(0, 1, 0)), v, new THREE.Color(0.18, 0.17, 0.16), 2.5 + Math.random() * 2, 1.2, 0.6, 0.8, 4); }
    for (let i = 0; i < 30; i++) { v.set((Math.random() - 0.5) * 6, 1 + Math.random() * 5, (Math.random() - 0.5) * 6); this.sparks.emit(p, v, new THREE.Color(1, 0.45, 0.1), 0.6 + Math.random() * 0.5, 0.8 + Math.random(), 1.5, 2, 1.5); }
    this.boomLight.position.copy(p).add(new THREE.Vector3(0, 2, 0)); this.boomLight.intensity = 400; this.boomT = 0.6;
  }
  // fumaça/fogo contínuos (carro danificado)
  addEmitter(pos: () => THREE.Vector3 | null, kind: 'smoke' | 'fire', rate: number, duration = Infinity) {
    const e = { pos, rate, acc: 0, kind, until: this.time + duration }; this.emitters.push(e); return e;
  }
  removeEmitter(e: any) { const i = this.emitters.indexOf(e); if (i >= 0) this.emitters.splice(i, 1); }

  update(dt: number, h: number) {
    this.time += dt;
    this.flashT -= dt;
    if (this.flashT <= 0) { this.flash.visible = false; this.flashLight.intensity = 0; }
    this.boomT -= dt; this.boomLight.intensity = this.boomT > 0 ? 400 * this.boomT / 0.6 : 0;
    for (let i = 0; i < this.trLife.length; i++) if (this.trLife[i] > 0) { this.trLife[i] -= dt; if (this.trLife[i] <= 0) { this.tr.fill(-9999, i * 6, i * 6 + 6); this.tracers.geometry.attributes.position.needsUpdate = true; } }
    const v = new THREE.Vector3();
    for (const e of [...this.emitters]) {
      if (this.time > e.until) { this.removeEmitter(e); continue; }
      const p = e.pos(); if (!p) continue;
      e.acc += dt * e.rate;
      while (e.acc >= 1) {
        e.acc -= 1;
        if (e.kind === 'smoke') { v.set((Math.random() - 0.5) * 0.6, 1.2 + Math.random(), (Math.random() - 0.5) * 0.6); this.smoke.emit(p, v, new THREE.Color(0.25, 0.25, 0.25), 2 + Math.random(), 0.4, 0.5, 0.6, 1.8); }
        else { v.set((Math.random() - 0.5) * 0.8, 1.5 + Math.random() * 1.5, (Math.random() - 0.5) * 0.8); this.sparks.emit(p, v, new THREE.Color(1, 0.5, 0.15), 0.5 + Math.random() * 0.4, 0.5 + Math.random() * 0.4, 1, 1, -0.3); }
      }
    }
    this.sparks.update(dt, h); this.smoke.update(dt, h); this.blood.update(dt, h);
  }
}
