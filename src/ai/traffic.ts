import * as THREE from 'three';
import type { Game } from '../game';
import { Vehicle, TRAFFIC_IDS } from '../entities/vehicle';
import { XL, ZL, segs, Seg, LANE_OFF, insideNYC } from '../world/layout';
import { Character, loadCharTemplate } from '../entities/character';

// ---------------------------------------------------------------------------
// Grafo de faixas (mão direita) sobre a malha de ruas XL × ZL
// ---------------------------------------------------------------------------
export interface Lane {
  id: number; seg: Seg; dir: 1 | -1; axis: 'x' | 'z';
  from: number; to: number;            // nós (cruzamentos)
  a: THREE.Vector2; b: THREE.Vector2;  // início/fim (já recuados do cruzamento)
  len: number; heading: number; fwd: THREE.Vector2;
  speed: number;                       // velocidade de cruzeiro (m/s)
}
export interface Node { id: number; x: number; z: number; out: Lane[]; in: Lane[]; phase: number; signal: boolean }

const nodeId = (i: number, j: number) => i * 100 + j;
export class RoadGraph {
  nodes = new Map<number, Node>();
  lanes: Lane[] = [];
  constructor() {
    for (let i = 0; i < XL.length; i++) for (let j = 0; j < ZL.length; j++)
      this.nodes.set(nodeId(i, j), { id: nodeId(i, j), x: XL[i], z: ZL[j], out: [], in: [], phase: Math.random() * 27, signal: false });
    const idx = (v: number, arr: number[]) => arr.findIndex(a => Math.abs(a - v) < 0.01);
    for (const s of segs) {
      const ia = s.axis === 'z' ? idx(s.a[0], XL) : idx(s.a[0], XL), ja = idx(s.a[1], ZL);
      const ib = idx(s.b[0], XL), jb = idx(s.b[1], ZL);
      const na = nodeId(ia, ja), nb = nodeId(ib, jb);
      for (const dir of [1, -1] as const) {
        const [p0, p1] = dir === 1 ? [s.a, s.b] : [s.b, s.a];
        const fwd = new THREE.Vector2(p1[0] - p0[0], p1[1] - p0[1]).normalize();
        const right = new THREE.Vector2(-fwd.y, fwd.x);
        const off = Math.min(LANE_OFF, s.width / 4 + 0.2);
        const back = s.width / 2 + 2.2; // recuo até a faixa de retenção
        const a = new THREE.Vector2(p0[0], p0[1]).addScaledVector(right, off).addScaledVector(fwd, back);
        const b = new THREE.Vector2(p1[0], p1[1]).addScaledVector(right, off).addScaledVector(fwd, -back);
        const lane: Lane = { id: this.lanes.length, seg: s, dir, axis: s.axis, from: dir === 1 ? na : nb, to: dir === 1 ? nb : na, a, b,
          len: a.distanceTo(b), heading: Math.atan2(fwd.x, fwd.y), fwd, speed: s.inNYC ? 10.5 : 12.5 };
        if (lane.len < 4) continue;
        this.lanes.push(lane);
        this.nodes.get(lane.from)!.out.push(lane);
        this.nodes.get(lane.to)!.in.push(lane);
      }
    }
    for (const n of this.nodes.values()) n.signal = n.out.length >= 3; // cruzamentos de 3+ vias têm semáforo
  }
  // estado do semáforo para quem chega pelo eixo 'axis' (true = pode passar)
  // ciclo 27 s: X verde 10 / amarelo 2,5 / vermelho total 1 / Z verde 10 / amarelo 2,5 / vermelho total 1
  light(n: Node, axis: 'x' | 'z', t: number): 'g' | 'y' | 'r' {
    if (!n.signal) return 'g';
    const c = (t + n.phase) % 27;
    if (axis === 'x') return c < 10 ? 'g' : c < 12.5 ? 'y' : 'r';
    return c >= 13.5 && c < 23.5 ? 'g' : c >= 23.5 && c < 26 ? 'y' : 'r';
  }
  nextLane(cur: Lane, rnd = Math.random()) {
    const n = this.nodes.get(cur.to)!;
    const opts = n.out.filter(l => l.to !== cur.from);
    if (!opts.length) return n.out[0] || null;
    // prefere seguir reto
    const straight = opts.find(l => l.axis === cur.axis);
    if (straight && rnd < 0.55) return straight;
    return opts[Math.floor(rnd * 997) % opts.length];
  }
  nearestLane(p: THREE.Vector3, maxD = 8) {
    let best: Lane | null = null, bd = maxD, bs = 0;
    const q = new THREE.Vector2(p.x, p.z), tmp = new THREE.Vector2();
    for (const l of this.lanes) {
      const s = THREE.MathUtils.clamp(tmp.copy(q).sub(l.a).dot(l.fwd), 0, l.len);
      const d = tmp.copy(l.a).addScaledVector(l.fwd, s).distanceTo(q);
      if (d < bd) { bd = d; best = l; bs = s; }
    }
    return best ? { lane: best, s: bs, d: bd } : null;
  }
}

// ---------------------------------------------------------------------------
// Carros do trânsito
// ---------------------------------------------------------------------------
interface TurnPath { p0: THREE.Vector2; c: THREE.Vector2; p1: THREE.Vector2; len: number }
export interface TrafficCar {
  v: Vehicle; lane: Lane; s: number; speed: number; cruise: number;
  turn: TurnPath | null; tt: number; next: Lane | null;
  baseY: number; spin: number; blocked: number; honk: number;
  driver: Character | null; active: boolean; abandonedAt: number; id: number;
  pos: THREE.Vector3; heading: number;
}

const tmp2 = new THREE.Vector2(), tmp3 = new THREE.Vector3();
function bezier(t: TurnPath, u: number, out: THREE.Vector2) {
  const a = (1 - u) * (1 - u), b = 2 * (1 - u) * u, c = u * u;
  return out.set(a * t.p0.x + b * t.c.x + c * t.p1.x, a * t.p0.y + b * t.c.y + c * t.p1.y);
}
function bezierTan(t: TurnPath, u: number) {
  const x = 2 * (1 - u) * (t.c.x - t.p0.x) + 2 * u * (t.p1.x - t.c.x);
  const y = 2 * (1 - u) * (t.c.y - t.p0.y) + 2 * u * (t.p1.y - t.c.y);
  return Math.atan2(x, y);
}
function makeTurn(a: Lane, b: Lane): TurnPath {
  const p0 = a.b.clone(), p1 = b.a.clone();
  let c: THREE.Vector2;
  if (a.axis === b.axis) c = p0.clone().add(p1).multiplyScalar(0.5);
  else c = a.axis === 'x' ? new THREE.Vector2(p1.x, p0.y) : new THREE.Vector2(p0.x, p1.y);
  // comprimento aproximado
  let len = 0; const q = new THREE.Vector2(), prev = p0.clone();
  const t: TurnPath = { p0, c, p1, len: 0 };
  for (let i = 1; i <= 8; i++) { bezier(t, i / 8, q); len += q.distanceTo(prev); prev.copy(q); }
  t.len = len;
  return t;
}

const DRIVER_IDS = ['npc01', 'npc02', 'npc03', 'npc05', 'npc06', 'npc07', 'npc08', 'npc09', 'npc10', 'npc11', 'npc12', 'npc13', 'npc14', 'npc15', 'npc16', 'npc17', 'npc18', 'npc19', 'npc20'];

export class Traffic {
  graph = new RoadGraph();
  cars: TrafficCar[] = [];
  max = 20;
  spawnR = 210; despawnR = 260;
  private spawning = 0;
  private nextId = 1;
  private frustum = new THREE.Frustum();
  private projM = new THREE.Matrix4();
  enabled = true;
  onHonk?: (c: TrafficCar) => void;

  constructor(private game: Game) {}

  setDensity(n: number) { this.max = n; }

  // posição no mundo de uma faixa + distância
  lanePos(l: Lane, s: number, out: THREE.Vector2) { return out.copy(l.a).addScaledVector(l.fwd, s); }

  visible(p: THREE.Vector3, r = 4) {
    return this.frustum.intersectsSphere(new THREE.Sphere(p, r));
  }

  private async spawnOne(initial: boolean) {
    const g = this.game, P = g.player.pos;
    // escolhe uma faixa a uma distância adequada e fora da visão
    for (let tries = 0; tries < 30; tries++) {
      const l = this.graph.lanes[Math.floor(Math.random() * this.graph.lanes.length)];
      const s = Math.random() * l.len;
      this.lanePos(l, s, tmp2);
      const p = new THREE.Vector3(tmp2.x, 0, tmp2.y);
      const d = p.distanceTo(P);
      if (d > this.spawnR || d < (initial ? 25 : 70)) continue;
      if (!initial && d < 150 && this.visible(p, 5)) continue;
      // sem carro perto na mesma faixa
      if (this.cars.some(c => c.lane === l && Math.abs(c.s - s) < 14)) continue;
      if (g.vehicles.some(v => v.position().distanceTo(p) < 7)) continue;
      const id = TRAFFIC_IDS[Math.floor(Math.random() * TRAFFIC_IDS.length)];
      this.spawning++;
      try {
        const v = await g.spawnVehicle(id, p, l.heading, { kinematic: true });
        const baseY = -Math.min(...v.wheels.map(w => w.node.position.y - w.r));
        const car: TrafficCar = { v, lane: l, s, speed: l.speed * 0.7, cruise: l.speed * (0.85 + Math.random() * 0.25), turn: null, tt: 0, next: null,
          baseY, spin: 0, blocked: 0, honk: 0, driver: null, active: true, abandonedAt: 0, id: this.nextId++, pos: p, heading: l.heading };
        v.engineOn = true; v.aiData = car;
        v.driver = { kind: 'traffic', onCarjacked: () => this.abandon(car, true) };
        v.body.setTranslation({ x: p.x, y: baseY, z: p.z }, true);
        this.cars.push(car);
        this.attachDriver(car);
      } finally { this.spawning--; }
      return;
    }
  }

  private async attachDriver(car: TrafficCar) {
    const id = DRIVER_IDS[(car.id * 7) % DRIVER_IDS.length];
    const tpl = await loadCharTemplate(id);
    if (!car.active || !this.cars.includes(car)) return;
    const ch = new Character(tpl, id);
    seatCharacter(car.v, ch);
    car.driver = ch;
  }

  // o motorista abandona o carro (colisão forte, roubo, tiros): vira veículo físico comum
  abandon(car: TrafficCar, ejectDriver: boolean) {
    if (!car.active) return;
    car.active = false; car.abandonedAt = this.game.time;
    const v = car.v;
    const vel = new THREE.Vector3(Math.sin(car.heading), 0, Math.cos(car.heading)).multiplyScalar(car.speed);
    v.setKinematic(false);
    v.body.setLinvel({ x: vel.x, y: 0, z: vel.z }, true);
    v.throttle = 0; v.brake = 0.4; v.steer = 0;
    v.driver = null; v.aiData = null;
    if (car.driver) {
      const ch = car.driver; car.driver = null;
      if (ejectDriver) this.game.events.emit('driverEjected', v, ch); else ch.dispose();
    }
  }

  removeCar(c: TrafficCar) {
    const i = this.cars.indexOf(c); if (i >= 0) this.cars.splice(i, 1);
    c.active = false;
    c.driver?.dispose(); c.driver = null;
    if (this.game.player.vehicle !== c.v) this.game.removeVehicle(c.v);
  }

  clear() { for (const c of [...this.cars]) this.removeCar(c); }

  update(dt: number) {
    const g = this.game, cam = g.camera, P = g.player.pos;
    this.projM.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projM);
    // população
    const live = this.cars.length + this.spawning;
    if (this.enabled && live < this.max && this.spawning < 2) this.spawnOne(g.time < 3);
    for (const c of [...this.cars]) {
      const d = c.pos.distanceTo(P);
      const far = d > this.despawnR || (!c.active && d > 120 && g.time - c.abandonedAt > 20);
      if (far && (!this.visible(c.pos, 5) || d > this.despawnR + 80) && g.player.vehicle !== c.v && !c.v.persistent) { this.removeCar(c); continue; }
      if (!c.active) { c.pos.copy(c.v.position()); continue; }
      this.drive(c, dt);
      // motorista: anima só perto
      if (c.driver) {
        const near = d < 70;
        c.driver.root.visible = near;
        if (near) c.driver.update(dt);
      }
    }
  }

  private drive(c: TrafficCar, dt: number) {
    const g = this.game, t = g.time;
    // carro dinâmico perto (jogador/polícia): solta para a física antes do impacto
    for (const v of g.vehicles) {
      if (v === c.v || v.kinematic) continue;
      const rel = v.position().distanceTo(c.pos);
      const lim = (v.size.z + c.v.size.z) * 0.5 + Math.abs(v.speed) * 0.06 + 0.4;
      if (rel < lim && Math.abs(v.speed) > 1.5) { this.abandon(c, false); this.game.events.emit('trafficHit', c, v); return; }
    }
    // velocidade alvo
    let target = c.cruise;
    const lane = c.lane;
    if (!c.turn) {
      const toEnd = lane.len - c.s;
      const node = this.graph.nodes.get(lane.to)!;
      const st = this.graph.light(node, lane.axis, t);
      if (st !== 'g') {
        // pare na faixa de retenção (amarelo: só se der para parar)
        const stopD = toEnd - 0.5;
        const canStop = c.speed * c.speed / (2 * 6) < stopD + 1;
        if (st === 'r' || canStop) target = Math.min(target, Math.max(0, (stopD - 0.5) * 0.9));
      }
      // reduz para curvas
      if (!c.next) c.next = this.graph.nextLane(lane);
      if (c.next && c.next.axis !== lane.axis && toEnd < 18) target = Math.min(target, 5.5 + toEnd * 0.3);
    } else target = Math.min(target, c.next && c.next.axis !== c.lane.axis ? 6 : target);
    // obstáculos à frente (carros, jogador, pedestres)
    const fwdX = Math.sin(c.heading), fwdZ = Math.cos(c.heading);
    const look = 7 + c.speed * 1.6;
    let minGap = Infinity;
    const check = (x: number, z: number, halfLen: number, width: number) => {
      const dx = x - c.pos.x, dz = z - c.pos.z;
      const fwd = dx * fwdX + dz * fwdZ;
      if (fwd <= 0 || fwd > look + halfLen) return;
      const lat = Math.abs(dx * fwdZ - dz * fwdX);
      if (lat > width) return;
      const gap = fwd - halfLen - c.v.size.z / 2;
      if (gap < minGap) minGap = gap;
    };
    for (const o of this.cars) if (o !== c) check(o.pos.x, o.pos.z, o.v.size.z / 2, 1.9);
    for (const v of g.vehicles) if (!v.aiData) { const p = v.position(); check(p.x, p.z, v.size.z / 2, 2.0); }
    if (!g.player.vehicle) check(P_X(g), P_Z(g), 0.3, 1.6);
    const peds = (g as any).peds;
    if (peds) for (const p of peds.list) if (p.alive && p.onRoad) check(p.pos.x, p.pos.z, 0.3, 1.5);
    if (minGap < Infinity) {
      target = Math.min(target, Math.max(0, (minGap - 2.2) * 0.8));
      if (minGap < 4 && c.speed < 0.5) { c.blocked += dt; } else c.blocked = 0;
    } else c.blocked = 0;
    if (c.blocked > 3.5 && t - c.honk > 4) { c.honk = t; this.onHonk?.(c); }
    // aceleração
    const acc = target > c.speed ? 2.6 : (target < c.speed * 0.5 ? 9 : 5.5);
    c.speed += THREE.MathUtils.clamp(target - c.speed, -acc * dt, acc * dt);
    if (c.speed < 0.02) c.speed = 0;
    const ds = c.speed * dt;
    // avança
    if (!c.turn) {
      c.s += ds;
      if (c.s >= lane.len) {
        const nl = c.next || this.graph.nextLane(lane);
        if (!nl) { c.s = lane.len; c.speed = 0; }
        else { c.next = nl; c.turn = makeTurn(lane, nl); c.tt = (c.s - lane.len) / Math.max(1, c.turn.len); }
      }
    } else {
      c.tt += ds / Math.max(1, c.turn.len);
      if (c.tt >= 1) { const over = (c.tt - 1) * c.turn.len; c.lane = c.next!; c.next = null; c.turn = null; c.s = over; }
    }
    // pose
    if (c.turn) { bezier(c.turn, Math.min(1, c.tt), tmp2); c.heading = bezierTan(c.turn, Math.min(0.999, c.tt)); }
    else { this.lanePos(c.lane, c.s, tmp2); c.heading = c.lane.heading; }
    c.pos.set(tmp2.x, c.baseY, tmp2.y);
    c.spin += ds / 0.34;
    c.v.setPose(c.pos, c.heading, c.spin);
    c.v.speed = c.speed;
    c.v.throttle = target > c.speed + 0.3 ? 0.5 : 0;
    c.v.brake = target < c.speed - 0.5 ? 0.6 : 0;
    c.v.rpm = 0.2 + Math.min(1, c.speed / 14) * 0.5;
  }

  // estado do semáforo mais próximo (para desenhar luzes)
  signalStates(t: number) {
    const out: { x: number; z: number; x_: string; z_: string }[] = [];
    for (const n of this.graph.nodes.values()) if (n.signal) out.push({ x: n.x, z: n.z, x_: this.graph.light(n, 'x', t), z_: this.graph.light(n, 'z', t) });
    return out;
  }
}
const P_X = (g: Game) => g.player.pos.x, P_Z = (g: Game) => g.player.pos.z;

// senta um personagem no banco do motorista
export function seatCharacter(v: Vehicle, ch: Character) {
  v.root.add(ch.root);
  ch.root.position.copy(v.seatOffset); ch.root.rotation.set(0, 0, 0);
  ch.play('Driving_Loop', { fade: 0 }); ch.playUpper(null);
  ch.mixer.update(0.5);
  ch.root.updateMatrixWorld(true);
  const pel = ch.bones['pelvis'];
  if (pel) { const wp = pel.getWorldPosition(tmp3); const local = v.root.worldToLocal(wp.clone()); ch.root.position.y += v.seatOffset.y - local.y + 0.12; }
}
void insideNYC;
