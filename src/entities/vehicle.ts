import * as THREE from 'three';
import { loadGLTF, fetchJSON } from '../core/assets';
import { Physics, RAPIER, G, groups } from '../physics/physics';

// Definições de manuseio por modelo (nomes fictícios; nenhuma marca real é usada no jogo).
export interface VehDef { id: string; name: string; mass: number; power: number; maxSpeed: number; grip: number; steer: number; brake: number; susp: number; rwd: number; cls: 'compact' | 'sedan' | 'sport' | 'super' | 'suv' | 'truck' | 'bus' | 'police'; price: number; colorable: boolean }
export const VEH_DEFS: Record<string, VehDef> = {
  t_compact: { id: 't_compact', name: 'Brisa Mini', mass: 1000, power: 5200, maxSpeed: 42, grip: 2.4, steer: 0.62, brake: 60, susp: 30, rwd: 0, cls: 'compact', price: 9000, colorable: true },
  t_hatch: { id: 't_hatch', name: 'Pardal Hatch', mass: 1150, power: 6200, maxSpeed: 46, grip: 2.5, steer: 0.6, brake: 65, susp: 30, rwd: 0, cls: 'compact', price: 12000, colorable: true },
  t_sedan: { id: 't_sedan', name: 'Aurora Sedan', mass: 1400, power: 7600, maxSpeed: 50, grip: 2.5, steer: 0.55, brake: 70, susp: 28, rwd: 0.3, cls: 'sedan', price: 18000, colorable: true },
  t_wagon: { id: 't_wagon', name: 'Aurora Perua', mass: 1500, power: 7600, maxSpeed: 48, grip: 2.5, steer: 0.55, brake: 70, susp: 28, rwd: 0.3, cls: 'sedan', price: 17000, colorable: true },
  t_coupe: { id: 't_coupe', name: 'Falcão Cupê', mass: 1300, power: 9200, maxSpeed: 55, grip: 2.7, steer: 0.58, brake: 75, susp: 32, rwd: 1, cls: 'sport', price: 26000, colorable: true },
  t_sport: { id: 't_sport', name: 'Falcão GT', mass: 1300, power: 10800, maxSpeed: 60, grip: 2.9, steer: 0.56, brake: 80, susp: 36, rwd: 1, cls: 'sport', price: 34000, colorable: true },
  t_suv: { id: 't_suv', name: 'Serra SUV', mass: 1900, power: 9200, maxSpeed: 48, grip: 2.4, steer: 0.52, brake: 80, susp: 24, rwd: 0.5, cls: 'suv', price: 24000, colorable: true },
  t_offroad: { id: 't_offroad', name: 'Serra Trilha', mass: 1800, power: 9000, maxSpeed: 44, grip: 2.4, steer: 0.55, brake: 75, susp: 20, rwd: 0.5, cls: 'suv', price: 21000, colorable: true },
  t_pickup: { id: 't_pickup', name: 'Boiadeira', mass: 2000, power: 9400, maxSpeed: 46, grip: 2.3, steer: 0.5, brake: 80, susp: 24, rwd: 1, cls: 'truck', price: 20000, colorable: true },
  t_minivan: { id: 't_minivan', name: 'Família Van', mass: 1900, power: 7800, maxSpeed: 42, grip: 2.3, steer: 0.5, brake: 75, susp: 26, rwd: 0, cls: 'suv', price: 15000, colorable: true },
  t_bus: { id: 't_bus', name: 'Circular Sereno', mass: 9000, power: 30000, maxSpeed: 26, grip: 2.2, steer: 0.48, brake: 300, susp: 30, rwd: 1, cls: 'bus', price: 0, colorable: false },
  h_xbow: { id: 'h_xbow', name: 'Arpão R', mass: 850, power: 11500, maxSpeed: 68, grip: 3.6, steer: 0.5, brake: 85, susp: 52, rwd: 1, cls: 'super', price: 120000, colorable: false },
  h_ix: { id: 'h_ix', name: 'Volt Urbano', mass: 2300, power: 14500, maxSpeed: 55, grip: 2.7, steer: 0.5, brake: 95, susp: 30, rwd: 0.5, cls: 'suv', price: 60000, colorable: false },
  h_c63: { id: 'h_c63', name: 'Tufão 63', mass: 1700, power: 15000, maxSpeed: 64, grip: 3.0, steer: 0.52, brake: 95, susp: 40, rwd: 1, cls: 'sport', price: 75000, colorable: false },
  h_raptor: { id: 'h_raptor', name: 'Jaguatirica 4x4', mass: 2700, power: 17000, maxSpeed: 52, grip: 2.6, steer: 0.5, brake: 100, susp: 22, rwd: 0.5, cls: 'truck', price: 70000, colorable: false },
  h_diablo: { id: 'h_diablo', name: 'Toro GT', mass: 1550, power: 17500, maxSpeed: 72, grip: 3.2, steer: 0.5, brake: 100, susp: 46, rwd: 1, cls: 'super', price: 150000, colorable: false },
  p_charger: { id: 'p_charger', name: 'Viatura PSP', mass: 1850, power: 15500, maxSpeed: 64, grip: 2.9, steer: 0.54, brake: 95, susp: 36, rwd: 1, cls: 'police', price: 0, colorable: false },
};
export const TRAFFIC_IDS = ['t_compact', 't_hatch', 't_sedan', 't_wagon', 't_coupe', 't_sport', 't_suv', 't_offroad', 't_pickup', 't_minivan'];

let report: any = null;
async function getReport() { if (!report) report = await fetchJSON('vehicles/vehicles-report.json'); return report; }
export const PAINTS = [0xb01c1c, 0x1d3f8a, 0xe8e8e8, 0x111214, 0x7f8790, 0x1f6b3a, 0xd4a017, 0x5b2a86, 0x0f6f7a, 0xc95f15, 0x3a2a1f];

export interface WheelVis { node: THREE.Object3D; base: THREE.Quaternion; front: boolean; left: boolean; r: number }

export class Vehicle {
  root = new THREE.Group();
  body!: RAPIER.RigidBody;
  collider!: RAPIER.Collider;
  vc!: RAPIER.DynamicRayCastVehicleController;
  def: VehDef;
  wheels: WheelVis[] = [];
  size = new THREE.Vector3();
  // controle
  throttle = 0; brake = 0; steer = 0; handbrake = false;
  steerSmooth = 0;
  health = 1000; engineOn = false; lightsOn = false; siren = false; destroyed = false;
  driver: any = null; // entidade dirigindo (jogador / IA)
  kinematic = false;  // trânsito controlado por IA em modo cinemático
  speed = 0;          // m/s (sinal: para frente +)
  rpm = 0; gear = 1;
  slip = 0;           // derrapagem (para som/fumaça)
  lights!: { head: THREE.SpotLight[]; headGlow: THREE.Mesh[]; tail: THREE.Mesh[]; brakeMat: THREE.MeshBasicMaterial; headMat: THREE.MeshBasicMaterial; sirenLights?: THREE.PointLight[] };
  bodyMats: THREE.MeshStandardMaterial[] = [];
  damageVis = 0;
  lastImpact = 0;
  seatOffset = new THREE.Vector3(-0.4, 0.45, 0.1);
  doorOffset = new THREE.Vector3(-1.3, 0, 0.3);
  wanted = false;
  persistent = false;
  aiData: any = null;
  private tmpQ = new THREE.Quaternion();
  brakeK = 1;
  prevVel = new THREE.Vector3(); age = 0; contactT = -9; contactOther: any = null; // calibração da unidade de freio do Rapier
  airborne = false; reach = 0.9; physics!: Physics;
  private selfFilter = (c: RAPIER.Collider) => c.handle !== this.collider.handle;

  constructor(def: VehDef) { this.def = def; }

  static async create(id: string, physics: Physics, pos: THREE.Vector3, heading: number, opts: { paint?: number; kinematic?: boolean } = {}) {
    const v = new Vehicle(VEH_DEFS[id]);
    await v.init(physics, pos, heading, opts);
    return v;
  }

  private async init(physics: Physics, pos: THREE.Vector3, heading: number, opts: { paint?: number; kinematic?: boolean }) {
    this.physics = physics;
    const [g, rep] = await Promise.all([loadGLTF(`vehicles/${this.def.id}.glb`), getReport()]);
    const r = rep[this.def.id];
    const model = g.scene.clone(true);
    this.root.add(model);
    // pintura aleatória para carros do trânsito (clona material da carroceria)
    const paint = opts.paint ?? PAINTS[Math.floor(Math.random() * PAINTS.length)];
    model.traverse((o: any) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const out = mats.map((m: THREE.MeshStandardMaterial) => {
        const n = (m.name || '').toLowerCase();
        if (this.def.colorable && /body|paint|carpaint/.test(n) && !/glass|optic|wheel/.test(n)) {
          const c = m.clone(); c.color.setHex(paint); c.metalness = 0.55; c.roughness = 0.28; (c as any).envMapIntensity = 1.3; this.bodyMats.push(c); return c;
        }
        if (/body|paint/.test(n)) { const c = m.clone(); this.bodyMats.push(c); return c; }
        return m;
      });
      o.material = Array.isArray(o.material) ? out : out[0];
    });
    // caixa da carroceria (sem rodas)
    const body = model.getObjectByName('body') || model;
    const bb = new THREE.Box3().setFromObject(body);
    bb.getSize(this.size);
    for (const k of ['FL', 'FR', 'RL', 'RR']) {
      const n = model.getObjectByName('wheel_' + k);
      if (!n) continue;
      this.wheels.push({ node: n, base: n.quaternion.clone(), front: k[0] === 'F', left: k[1] === 'L', r: r?.wheels?.[k]?.r ?? 0.33 });
    }
    // corpo rígido
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    const rb = RAPIER.RigidBodyDesc.dynamic().setTranslation(pos.x, pos.y, pos.z).setRotation(q)
      .setLinearDamping(0.05).setAngularDamping(0.6).setCanSleep(true).setCcdEnabled(true);
    this.body = physics.world.createRigidBody(rb);
    const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
    const wheelY = r ? Math.max(...Object.values<any>(r.wheels).map((w: any) => w.c[1])) : 0.35;
    const bottom = Math.max(bb.min.y, wheelY * 0.55);
    const hx = this.size.x / 2 * 0.92, hz = this.size.z / 2 * 0.96, hy = (bb.max.y - bottom) / 2 * 0.9;
    const cy = bottom + hy;
    const m = this.def.mass;
    const cd = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz)
      .setMassProperties(m, { x: cx, y: wheelY * 0.9, z: cz }, { x: m * (hy * hy + hz * hz) / 3, y: m * (hx * hx + hz * hz) / 3, z: m * (hx * hx + hy * hy) / 3 }, { x: 0, y: 0, z: 0, w: 1 })
      .setFriction(0.5).setRestitution(0.1)
      .setCollisionGroups(groups(G.VEH, 0xffff))
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(m * 6);
    this.collider = physics.world.createCollider(cd, this.body);
    physics.setOwner(this.collider, { kind: 'vehicle', ref: this });
    // controlador de rodas por raycast
    this.vc = physics.world.createVehicleController(this.body);
    this.vc.indexUpAxis = 1; this.vc.setIndexForwardAxis = 2;
    const restLen = 0.32;
    const sag0 = THREE.MathUtils.clamp(2.6 / this.def.susp, 0.045, 0.13);
    for (const w of this.wheels) {
      const p = w.node.position; // origem no centro da roda (espaço do modelo)
      // ponto de fixação: em equilíbrio a roda fica na posição modelada
      this.vc.addWheel({ x: p.x, y: p.y + restLen - sag0, z: p.z }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, restLen, w.r);
    }
    // quanto a roda totalmente estendida alcança abaixo da origem do carro
    this.reach = Math.max(...this.wheels.map(w => w.r + sag0 - w.node.position.y), 0);
    // o Rapier não escala a suspensão pela massa: rigidez/amortecimento calculados para um "sag" alvo
    const nW = Math.max(1, this.wheels.length);
    const sag = THREE.MathUtils.clamp(2.6 / this.def.susp, 0.045, 0.13);
    // Rapier (como o Bullet) multiplica a força da suspensão pela massa do chassi: valores por unidade de massa
    const k = 9.81 / (nW * sag);
    const crit = 2 * Math.sqrt(k * nW) / nW;
    for (let i = 0; i < this.wheels.length; i++) {
      this.vc.setWheelSuspensionStiffness(i, k);
      this.vc.setWheelSuspensionCompression(i, crit * 0.45);
      this.vc.setWheelSuspensionRelaxation(i, crit * 0.65);
      this.vc.setWheelMaxSuspensionTravel(i, 0.24);
      this.vc.setWheelMaxSuspensionForce(i, m * 9.81 * 4);
      this.vc.setWheelFrictionSlip(i, this.def.grip);
      this.vc.setWheelSideFrictionStiffness(i, 1);
    }
    this.seatOffset.set(this.size.x * 0.21, wheelY + 0.12, cz - 0.15);
    this.doorOffset.set(this.size.x / 2 + 0.7, 0, cz + 0.25);
    this.buildLights(bb);
    this.setKinematic(!!opts.kinematic);
  }

  private buildLights(bb: THREE.Box3) {
    const headMat = new THREE.MeshBasicMaterial({ color: 0xfff4dc, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false });
    const brakeMat = new THREE.MeshBasicMaterial({ color: 0xff1a10, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false });
    const fz = bb.max.z - 0.05, rz = bb.min.z + 0.05;
    const y = bb.min.y + (bb.max.y - bb.min.y) * 0.42;
    const xs = (bb.max.x - bb.min.x) / 2 - 0.3;
    const glowGeo = new THREE.CircleGeometry(0.16, 16);
    const head: THREE.SpotLight[] = [], headGlow: THREE.Mesh[] = [], tail: THREE.Mesh[] = [];
    for (const s of [-1, 1]) {
      const g = new THREE.Mesh(glowGeo, headMat); g.position.set(s * xs, y, fz); this.root.add(g); headGlow.push(g);
      const t = new THREE.Mesh(glowGeo, brakeMat); t.position.set(s * xs, y + 0.05, rz); t.rotation.y = Math.PI; t.scale.set(1.1, 0.6, 1); this.root.add(t); tail.push(t);
    }
    this.lights = { head, headGlow, tail, brakeMat, headMat };
  }
  // farol real (SpotLight) só para o carro do jogador / próximos — gerenciado externamente
  attachHeadlight(sp: THREE.SpotLight) {
    sp.position.set(0, this.size.y * 0.45, this.size.z / 2);
    sp.target.position.set(0, -1.5, this.size.z / 2 + 14);
    this.root.add(sp, sp.target);
    this.lights.head.push(sp);
  }
  // devolve os faróis à cena (apagados) — o número de luzes não muda, então nenhum shader recompila
  detachHeadlights() { for (const s of this.lights.head) { const sc = this.root.parent; s.intensity = 0; if (sc) sc.add(s, s.target); } this.lights.head = []; }

  setKinematic(k: boolean) {
    this.kinematic = k;
    this.body.setBodyType(k ? RAPIER.RigidBodyType.KinematicPositionBased : RAPIER.RigidBodyType.Dynamic, true);
  }

  // passo de física (chamado no passo fixo)
  physicsStep(dt: number) {
    if (this.kinematic) return;
    const d = this.def;
    const fwdSpeed = this.vc.currentVehicleSpeed();
    this.speed = fwdSpeed;
    const sp = Math.abs(fwdSpeed);
    const dmg = this.destroyed ? 0 : Math.max(0.35, this.health / 1000);
    // direção progressiva: menos esterço em alta velocidade
    const maxSteer = d.steer / (1 + sp / 11);
    this.steerSmooth += (this.steer * maxSteer - this.steerSmooth) * Math.min(1, dt * (this.steer === 0 ? 7 : 4.5));
    let engine = 0, decel = 0; // decel em m/s² desejada pelos freios
    const thr = this.destroyed || !this.engineOn ? 0 : this.throttle;
    if ((thr !== 0 || this.steer !== 0 || this.handbrake) && this.body.isSleeping()) this.body.wakeUp();
    if (thr > 0) {
      if (fwdSpeed < -0.8) decel = 8; else engine = thr * d.power * dmg * (sp < d.maxSpeed ? 1 : 0) * (1 - Math.pow(Math.min(sp / d.maxSpeed, 1), 3) * 0.7);
    } else if (thr < 0) {
      if (fwdSpeed > 0.8) decel = 9 * (d.brake / 80); else engine = thr * d.power * 0.45 * (sp < 14 ? 1 : 0);
    }
    if (this.brake > 0) decel = Math.max(decel, 9 * this.brake);
    if (thr === 0 && !this.brake) decel = 0.9; // freio motor
    if (this.destroyed) decel = Math.max(decel, 3);
    const n = this.wheels.length;
    for (let i = 0; i < n; i++) {
      const w = this.wheels[i];
      const share = w.front ? (1 - d.rwd) : d.rwd;
      this.vc.setWheelEngineForce(i, engine * share / 2);
      this.vc.setWheelSteering(i, w.front ? this.steerSmooth : 0);
      let dec = decel / n;
      if (this.handbrake && !w.front) dec = 14 / 2;
      this.vc.setWheelBrake(i, d.mass * dec * dt * this.brakeK);
      // freio de mão reduz aderência traseira => drift
      this.vc.setWheelFrictionSlip(i, this.handbrake && !w.front ? d.grip * 0.45 : d.grip);
      this.vc.setWheelSideFrictionStiffness(i, this.handbrake && !w.front ? 0.55 : 1);
    }
    // o controlador do Rapier amortece a queda quando as rodas estão no ar: só atualiza perto do chão
    const t = this.body.translation();
    const down = this.physics.raycast(new THREE.Vector3(t.x, t.y + 0.6, t.z), new THREE.Vector3(0, -1, 0), 3, groups(0xffff, G.WORLD | G.VEH | G.DEBRIS), this.collider);
    this.airborne = !down || down.toi - 0.6 > this.reach + 0.1;
    if (!this.airborne) this.vc.updateVehicle(dt, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(0xffff, G.WORLD | G.VEH | G.DEBRIS), this.selfFilter);
    // downforce e estabilização anti-capotamento leve
    const lv = this.body.linvel();
    const v = Math.hypot(lv.x, lv.z);
    // forças do Rapier são persistentes: zera antes de aplicar a do passo atual
    this.body.resetForces(false);
    this.body.addForce({ x: 0, y: -v * v * d.mass * 0.0005, z: 0 }, true);
    // assistência de estabilidade (estilo arcade): amortece o giro excessivo quando não está de freio de mão
    const av = this.body.angvel();
    if (!this.handbrake && v > 4) {
      const want = this.steerSmooth * fwdSpeed / 2.7; // taxa de giro "ideal" de uma bicicleta (entre-eixos ~2,7 m)
      const excess = av.y - want;
      if (Math.abs(excess) > 0.25) this.body.applyTorqueImpulse({ x: 0, y: -excess * d.mass * 0.9 * dt * 1.6, z: 0 }, true);
    }
    // derrapagem: ângulo entre velocidade e direção do carro
    const rot = this.body.rotation(); this.tmpQ.set(rot.x, rot.y, rot.z, rot.w);
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.tmpQ);
    const lat = v > 2 ? Math.abs(fwd.x * lv.z - fwd.z * lv.x) / v : 0;
    this.slip = THREE.MathUtils.lerp(this.slip, (lat > 0.25 ? lat : 0) + (this.handbrake && v > 6 ? 0.4 : 0) + (thr > 0.9 && sp < 6 && d.power > 9000 ? 0.4 : 0), 0.2);
    // rpm/marcha simulados para áudio
    const ratio = sp / d.maxSpeed;
    this.gear = Math.min(5, 1 + Math.floor(ratio * 5));
    const inGear = (ratio * 5) % 1;
    const target = thr !== 0 ? 0.25 + inGear * 0.7 : 0.18 + ratio * 0.3;
    this.rpm += (target - this.rpm) * Math.min(1, dt * 6);
  }

  isUpsideDown() { if (this.disposed) return false; const r = this.body.rotation(); this.tmpQ.set(r.x, r.y, r.z, r.w); return new THREE.Vector3(0, 1, 0).applyQuaternion(this.tmpQ).y < 0.2; }
  disposed = false;
  forward(out = new THREE.Vector3()) { if (this.disposed) return out.set(0, 0, 1).applyQuaternion(this.root.quaternion); const r = this.body.rotation(); this.tmpQ.set(r.x, r.y, r.z, r.w); return out.set(0, 0, 1).applyQuaternion(this.tmpQ); }
  // após dispose o corpo do Rapier foi liberado: usa a última pose visual (evita pânico do WASM)
  position(out = new THREE.Vector3()) { if (this.disposed) return out.copy(this.root.position); const t = this.body.translation(); return out.set(t.x, t.y, t.z); }
  heading() { const f = this.forward(); return Math.atan2(f.x, f.z); }

  // sincroniza visual com o corpo físico
  sync(dt: number) {
    const t = this.body.translation(), r = this.body.rotation();
    this.root.position.set(t.x, t.y, t.z);
    this.root.quaternion.set(r.x, r.y, r.z, r.w);
    if (this.kinematic) return;
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i];
      const rotA = this.vc.wheelRotation(i) || 0;
      const st = this.vc.wheelSteering(i) || 0;
      const susp = this.vc.wheelSuspensionLength(i);
      const rest = 0.32;
      const conn = this.vc.wheelChassisConnectionPointCs(i);
      if (susp !== null && conn) w.node.position.y = conn.y - susp;
      w.node.quaternion.copy(w.base)
        .premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), rotA))
        .premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), st));
      void rest;
    }
  }
  // posição/rotação diretas (IA cinemática)
  setPose(p: THREE.Vector3, heading: number, wheelSpin = 0) {
    this.body.setNextKinematicTranslation({ x: p.x, y: p.y, z: p.z });
    const q = this.tmpQ.setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    this.body.setNextKinematicRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
    if (wheelSpin) for (const w of this.wheels) w.node.quaternion.copy(w.base).premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), wheelSpin));
  }
  setLights(on: boolean, braking: boolean, night: number) {
    this.lights.headMat.opacity = on ? 0.9 : 0;
    this.lights.brakeMat.opacity = (braking ? 1 : 0) + (on ? 0.35 : 0.05);
    for (const s of this.lights.head) s.intensity = on ? 40 : 0;
    void night;
  }
  applyDamage(amount: number) {
    if (this.destroyed) return;
    this.health -= amount;
    // escurece/fosca a pintura com o dano
    const k = Math.max(0, 1 - this.health / 1000);
    for (const m of this.bodyMats) { m.roughness = Math.min(0.9, 0.28 + k * 0.6); }
    if (this.health <= 0) { this.health = 0; this.destroyed = true; this.engineOn = false; for (const m of this.bodyMats) m.color.multiplyScalar(0.15); }
  }
  repair() {
    if (this.destroyed) return;
    this.health = 1000;
    for (const m of this.bodyMats) m.roughness = 0.28;
  }
  setPaint(hex: number) { if (!this.def.colorable) return false; for (const m of this.bodyMats) m.color.setHex(hex); return true; }
  dispose(physics: Physics) {
    if (this.disposed) return;
    this.disposed = true;
    physics.owners.delete(this.collider.handle);
    physics.world.removeVehicleController(this.vc);
    physics.world.removeRigidBody(this.body);
    this.root.removeFromParent();
  }
}
