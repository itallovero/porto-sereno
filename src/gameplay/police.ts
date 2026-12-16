import * as THREE from 'three';
import type { Game } from '../game';
import { Vehicle } from '../entities/vehicle';
import { Character, loadCharTemplate } from '../entities/character';
import { RAPIER, G, groups } from '../physics/physics';
import { WEAPONS, weaponHolder } from './combat';
import type { Lane } from '../ai/traffic';
import { seatCharacter } from '../ai/traffic';
import { lerpAng } from '../ai/peds';

// ---------------------------------------------------------------------------
// Nível de procurado (1–5 estrelas), testemunhas, área de busca e fuga
// ---------------------------------------------------------------------------
export class Officer {
  ch: Character; pos = new THREE.Vector3(); heading = 0; health = 100; alive = true;
  body: RAPIER.RigidBody; collider: RAPIER.Collider;
  car: PoliceCar | null; fireCd = 1 + Math.random(); state: 'exit' | 'chase' | 'shoot' | 'arrest' | 'dead' | 'return' = 'exit';
  gun: THREE.Group | null = null; diedAt = 0; strafe = Math.random() < 0.5 ? 1 : -1; strafeT = 0;
  constructor(game: Game, ch: Character, pos: THREE.Vector3, car: PoliceCar | null) {
    this.ch = ch; this.pos.copy(pos); this.car = car;
    const w = game.physics.world;
    this.body = w.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y + 0.9, pos.z));
    this.collider = w.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.28).setCollisionGroups(groups(G.PED, G.CHAR)), this.body);
    game.physics.setOwner(this.collider, { kind: 'cop', ref: this });
    game.scene.add(ch.root);
  }
}

export interface PoliceCar {
  v: Vehicle; officers: Officer[]; path: THREE.Vector2[]; pathT: number; stuck: number; reverseT: number;
  sirenGlow: THREE.Mesh[]; deployed: boolean; dead: boolean; id: number; repathT: number;
}

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();

export class Police {
  level = 0;
  searching = false;
  lastSeen = new THREE.Vector3();
  lastSeenT = 0;
  searchR = 0;
  cars: PoliceCar[] = [];
  officers: Officer[] = [];
  private spawning = 0; private nextId = 1;
  private sirenLight: THREE.PointLight;
  private sirenMatR: THREE.MeshBasicMaterial; private sirenMatB: THREE.MeshBasicMaterial;
  disabled = false; // missões podem desligar
  maxReached = 0;
  onLevel?: (lvl: number, old: number) => void;

  constructor(private game: Game) {
    this.sirenLight = new THREE.PointLight(0xff2020, 0, 28, 2); game.scene.add(this.sirenLight); // sempre na cena
    this.sirenMatR = new THREE.MeshBasicMaterial({ color: 0xff2a2a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.sirenMatB = new THREE.MeshBasicMaterial({ color: 0x2a5aff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const ev = game.events;
    ev.on('gunshot', (pos: THREE.Vector3, byPlayer: boolean) => { if (byPlayer) this.crime(1, pos, 45); });
    ev.on('witness', () => this.crime(1, game.player.pos, 0, true));
    ev.on('pedKilled', (p: any, byPlayer: boolean) => { if (byPlayer) this.crime(p.ch?.id === 'cop' ? 3 : 2, p.pos, 60); });
    ev.on('pedRunOver', (_p: any, v: Vehicle) => { if (v === game.player.vehicle) this.crime(1, game.player.pos, 40); });
    ev.on('hitVehicle', (v: Vehicle, byPlayer: boolean) => { if (byPlayer && v.def.cls === 'police') this.crime(2, v.position(), 999, true); });
    ev.on('carjack', () => this.crime(1, game.player.pos, 30));
    ev.on('punch', () => this.crime(1, game.player.pos, 25));
  }

  // severidade: estrelas mínimas. range: alcance em que um policial precisa estar para ver (0 = já testemunhado)
  crime(minLevel: number, pos: THREE.Vector3, range: number, certain = false) {
    if (this.disabled || this.game.player.dead) return;
    let seen = certain;
    if (!seen && range > 0) seen = this.copSees(pos, range);
    if (!seen && range > 0) {
      // testemunhas civis ligam para a polícia (chance)
      const peds = this.game.peds.near(pos, Math.min(range, 40));
      if (peds.length && Math.random() < Math.min(0.9, 0.35 + peds.length * 0.12)) seen = true;
    }
    if (!seen) return;
    const old = this.level;
    const nl = Math.min(5, Math.max(this.level, minLevel) + (this.level >= minLevel && minLevel >= 2 ? 1 : 0));
    if (nl > this.level) this.setLevel(nl);
    this.lastSeen.copy(this.game.player.pos); this.lastSeenT = this.game.time; this.searching = false;
    void old;
  }
  setLevel(n: number) {
    const old = this.level; this.level = n; this.maxReached = Math.max(this.maxReached, n);
    if (n === 0) { this.searching = false; }
    this.onLevel?.(n, old);
    this.game.events.emit('wantedLevel', n, old);
  }
  clear() { this.setLevel(0); for (const c of [...this.cars]) this.removeCar(c); for (const o of [...this.officers]) this.removeOfficer(o); }

  private copSees(pos: THREE.Vector3, range: number) {
    const eye = tmp2;
    for (const o of this.officers) {
      if (!o.alive) continue;
      if (o.pos.distanceTo(pos) < range && this.game.physics.lineOfSight(eye.copy(o.pos).setY(o.pos.y + 1.6), tmp.copy(pos).setY(pos.y + 1.2))) return true;
    }
    for (const c of this.cars) {
      const p = c.v.position();
      if (!c.dead && p.distanceTo(pos) < range && this.game.physics.lineOfSight(eye.copy(p).setY(p.y + 1.4), tmp.copy(pos).setY(pos.y + 1.2))) return true;
    }
    return false;
  }

  // ---------- atualização ----------
  update(dt: number) {
    const g = this.game, P = g.player.vehicle ? g.player.vehicle.position() : g.player.pos;
    const t = g.time;
    if (this.level > 0) {
      const sight = 50 + this.level * 12;
      if (this.copSees(P, sight)) { this.lastSeen.copy(P); this.lastSeenT = t; }
      const unseen = t - this.lastSeenT;
      this.searching = unseen > 4;
      this.searchR = 70 + this.level * 30;
      const loseT = 12 + this.level * 6;
      if (unseen > loseT && P.distanceTo(this.lastSeen) > this.searchR * 0.6) { this.setLevel(0); g.events.emit('wantedLost'); }
    }
    // população de viaturas
    const want = this.level === 0 ? 0 : [0, 1, 2, 3, 4, 6][this.level];
    const alive = this.cars.filter(c => !c.dead).length;
    if (alive + this.spawning < want && this.spawning < 1) this.spawnCar();
    const sirenOn = this.level > 0;
    let nearest: PoliceCar | null = null, nd = Infinity;
    for (const c of [...this.cars]) {
      const vp = c.v.position(); const d = vp.distanceTo(P);
      if (c.v.destroyed && !c.dead) { c.dead = true; for (const o of c.officers) if (o.state === 'exit') o.state = 'chase'; }
      // dispensa viaturas longe quando a perseguição acaba
      if ((this.level === 0 && d > 90) || d > 420) { if (!g.peds.visible(vp) || d > 420) { this.removeCar(c); continue; } }
      if (!c.dead) this.driveCar(c, dt, P);
      // giroflex
      const f = Math.floor(t * 6 + c.id) % 2;
      c.sirenGlow[0].visible = sirenOn && f === 0; c.sirenGlow[1].visible = sirenOn && f === 1;
      c.v.siren = sirenOn && !c.dead;
      if (d < nd && !c.dead) { nd = d; nearest = c; }
    }
    if (nearest && sirenOn) {
      const f = Math.floor(t * 6) % 2;
      this.sirenLight.position.copy(nearest.v.position()).add(tmp.set(0, 2, 0));
      this.sirenLight.color.setHex(f ? 0x2a5aff : 0xff2a2a); this.sirenLight.intensity = 30 * (0.5 + g.env.night);
    } else this.sirenLight.intensity = 0;
    for (const o of [...this.officers]) this.officerAI(o, dt, P);
  }

  // blips do minimapa: viaturas e policiais piscando em vermelho/azul
  blips() {
    const out: { x: number; z: number; color: string; size?: number; flash?: boolean }[] = [];
    if (this.level === 0) return out;
    const c = Math.floor(performance.now() / 300) % 2 ? '#ff3b30' : '#2f6bff';
    for (const car of this.cars) if (!car.dead) { const p = car.v.position(); out.push({ x: p.x, z: p.z, color: c, size: 5 }); }
    for (const o of this.officers) if (o.alive && o.state !== 'exit') out.push({ x: o.pos.x, z: o.pos.z, color: c, size: 3 });
    if (this.searching) out.push({ x: this.lastSeen.x, z: this.lastSeen.z, color: 'rgba(255,255,255,0.0)', size: 1 });
    return out;
  }

  // ---------- viaturas ----------
  private async spawnCar() {
    const g = this.game, P = g.player.pos;
    const lanes = g.traffic.graph.lanes;
    let pick: { l: Lane; s: number } | null = null;
    for (let i = 0; i < 40 && !pick; i++) {
      const l = lanes[Math.floor(Math.random() * lanes.length)]; const s = Math.random() * l.len;
      const p2 = l.a.clone().addScaledVector(l.fwd, s); const p = tmp.set(p2.x, 0, p2.y);
      const d = p.distanceTo(P);
      if (d < 70 || d > 170) continue;
      if (d < 120 && g.peds.visible(p)) continue;
      if (g.vehicles.some(v => v.position().distanceTo(p) < 8)) continue;
      pick = { l, s };
    }
    if (!pick) return;
    this.spawning++;
    try {
      const p2 = pick.l.a.clone().addScaledVector(pick.l.fwd, pick.s);
      const v = await g.spawnVehicle('p_charger', new THREE.Vector3(p2.x, 0.6, p2.y), pick.l.heading, {});
      v.engineOn = true; v.lightsOn = true; v.persistent = true;
      v.driver = { kind: 'police' };
      const glow: THREE.Mesh[] = [];
      const geo = new THREE.SphereGeometry(0.12, 8, 6);
      for (const [mat, x] of [[this.sirenMatR, -0.3], [this.sirenMatB, 0.3]] as const) { const m = new THREE.Mesh(geo, mat); m.position.set(x, v.size.y * 1.0 + 0.05, -0.2); m.scale.set(1.6, 0.7, 1); v.root.add(m); glow.push(m); }
      const car: PoliceCar = { v, officers: [], path: [], pathT: 0, stuck: 0, reverseT: 0, sirenGlow: glow, deployed: false, dead: false, id: this.nextId++, repathT: 0 };
      // motorista e parceiro
      for (let i = 0; i < 2; i++) {
        const ch = new Character(await loadCharTemplate('cop'), 'cop');
        const o = new Officer(g, ch, v.position(), car);
        o.collider.setEnabled(false);
        if (i === 0) seatCharacter(v, ch); else { v.root.add(ch.root); ch.root.position.copy(v.seatOffset).setX(-v.seatOffset.x); ch.play('Driving_Loop'); }
        o.gun = await weaponHolder(WEAPONS.pistol); g.scene.add(o.gun); o.gun.visible = false;
        car.officers.push(o); this.officers.push(o);
      }
      this.cars.push(car);
    } finally { this.spawning--; }
  }
  removeCar(c: PoliceCar) {
    const i = this.cars.indexOf(c); if (i >= 0) this.cars.splice(i, 1);
    for (const o of c.officers) { if (o.state === 'exit') this.removeOfficer(o); else o.car = null; }
    if (this.game.player.vehicle !== c.v) this.game.removeVehicle(c.v);
  }
  removeOfficer(o: Officer) {
    const i = this.officers.indexOf(o); if (i >= 0) this.officers.splice(i, 1);
    this.game.physics.owners.delete(o.collider.handle);
    this.game.physics.world.removeRigidBody(o.body);
    o.ch.dispose(); o.gun?.removeFromParent();
  }

  // caminho pela malha de ruas (A* nos cruzamentos)
  route(from: THREE.Vector3, to: THREE.Vector3) {
    const graph = this.game.traffic.graph;
    const nodes = [...graph.nodes.values()];
    const near = (p: THREE.Vector3) => nodes.reduce((b, n) => ((n.x - p.x) ** 2 + (n.z - p.z) ** 2 < (b.x - p.x) ** 2 + (b.z - p.z) ** 2 ? n : b));
    const a = near(from), b = near(to);
    const open = new Map<number, number>([[a.id, 0]]); const came = new Map<number, number>(); const gs = new Map<number, number>([[a.id, 0]]);
    while (open.size) {
      let cur = -1, best = Infinity;
      for (const [id, f] of open) if (f < best) { best = f; cur = id; }
      open.delete(cur);
      if (cur === b.id) break;
      const n = graph.nodes.get(cur)!;
      for (const l of n.out) {
        const ng = gs.get(cur)! + l.len;
        if (ng < (gs.get(l.to) ?? Infinity)) {
          gs.set(l.to, ng); came.set(l.to, cur);
          const m = graph.nodes.get(l.to)!; open.set(l.to, ng + Math.hypot(m.x - b.x, m.z - b.z));
        }
      }
    }
    const path: THREE.Vector2[] = [];
    let c: number | undefined = b.id;
    while (c !== undefined) { const n = graph.nodes.get(c)!; path.unshift(new THREE.Vector2(n.x, n.z)); c = came.get(c); }
    path.push(new THREE.Vector2(to.x, to.z));
    return path;
  }

  private driveCar(c: PoliceCar, dt: number, P: THREE.Vector3) {
    const g = this.game, v = c.v, vp = v.position();
    const d = vp.distanceTo(P);
    const playerOnFoot = !g.player.vehicle;
    // desembarca perto do jogador a pé (ou parado no carro)
    const playerSlow = playerOnFoot || Math.abs(g.player.vehicle!.speed) < 2.5;
    if (!c.deployed && d < 22 && playerSlow && this.level > 0) {
      v.throttle = 0; v.brake = 1;
      if (Math.abs(v.speed) < 1.5) { c.deployed = true; this.deploy(c); }
      return;
    }
    if (c.deployed) {
      v.throttle = 0; v.brake = 1; v.steer = 0;
      // volta a dirigir se o jogador fugir de carro
      if (!playerOnFoot && d > 45 && c.officers.some(o => o.alive)) this.reboard(c);
      return;
    }
    if (this.level === 0) { v.throttle = 0.2; v.steer = 0; v.brake = 0; return; }
    // rota pela malha de ruas
    const here = new THREE.Vector2(vp.x, vp.z);
    c.repathT -= dt;
    if (c.repathT <= 0 || !c.path.length) {
      c.path = this.route(vp, this.searching ? this.lastSeen : P); c.repathT = 2.5;
      // descarta cruzamentos que já ficaram para trás
      while (c.path.length > 1 && here.distanceTo(c.path[1]) < c.path[0].distanceTo(c.path[1]) + 3) c.path.shift();
    }
    while (c.path.length > 1 && c.path[0].distanceTo(here) < 7) c.path.shift();
    const los = d < 70 && g.physics.lineOfSight(tmp.copy(vp).setY(vp.y + 1), tmp2.copy(P).setY(P.y + 1));
    const direct = los && !this.searching && d < 45;
    const target = direct ? new THREE.Vector2(P.x, P.z) : (c.path[0] || new THREE.Vector2(P.x, P.z));
    const h = v.heading();
    const want = Math.atan2(target.x - here.x, target.y - here.y);
    let diff = Math.atan2(Math.sin(want - h), Math.cos(want - h));
    // sensores: raios curtos para desviar de obstáculos
    const probe = (ang: number, len: number) => { const dir = new THREE.Vector3(Math.sin(h + ang), 0, Math.cos(h + ang)); return g.physics.raycast(tmp2.copy(vp).setY(vp.y + 0.8), dir, len, groups(0xffff, G.WORLD | G.VEH), v.collider); };
    const look = 5 + Math.abs(v.speed) * 0.5;
    const Lh = probe(0.35, look * 0.7), Rh = probe(-0.35, look * 0.7), Ch = probe(0, look);
    if (Lh && !Rh) diff -= 0.3; else if (Rh && !Lh) diff += 0.3;
    if (c.reverseT > 0) { c.reverseT -= dt; v.throttle = -0.8; v.steer = -Math.sign(diff); v.brake = 0; v.handbrake = false; return; }
    v.steer = THREE.MathUtils.clamp(diff * 2.2, -1, 1); // steer > 0 = esquerda (heading cresce)
    // velocidade: reduz antes das curvas nos cruzamentos
    let maxSp = this.searching ? 14 : direct ? 30 : 26;
    if (!direct && c.path.length > 1) {
      const n0 = c.path[0], n1 = c.path[1];
      const a1 = Math.atan2(n0.x - here.x, n0.y - here.y), a2 = Math.atan2(n1.x - n0.x, n1.y - n0.y);
      const turn = Math.abs(Math.atan2(Math.sin(a2 - a1), Math.cos(a2 - a1)));
      if (turn > 0.5) maxSp = Math.min(maxSp, 8 + n0.distanceTo(here) * 0.45);
    }
    if (Math.abs(diff) > 0.8) maxSp = Math.min(maxSp, 7);
    if (Ch && Ch.toi < look * 0.6) maxSp = Math.min(maxSp, 4);
    // chegada: desacelera para parar perto do jogador a pé
    if (playerOnFoot) maxSp = Math.min(maxSp, 3 + Math.max(0, d - 14) * 0.7);
    // fila entre viaturas: a de id maior cede passagem
    for (const o of this.cars) {
      if (o === c || o.dead) continue;
      const op = o.v.position(); const dx = op.x - vp.x, dz = op.z - vp.z; const dd = Math.hypot(dx, dz);
      if (dd < 8 && (dx * Math.sin(h) + dz * Math.cos(h)) / dd > 0.4 && o.id < c.id) { maxSp = 0; c.stuck = 0; }
    }
    const sp = v.speed;
    v.throttle = sp < maxSp ? 1 : 0;
    v.brake = maxSp === 0 ? 1 : sp > maxSp + 2 ? Math.min(1, (sp - maxSp) / 6) : 0;
    v.handbrake = Math.abs(diff) > 1.2 && sp > 12;
    (c as any).dbg = [+sp.toFixed(1), +v.steer.toFixed(2), +diff.toFixed(2), Math.round(target.x), Math.round(target.y), c.path.length, Lh ? 1 : 0, Ch ? 1 : 0, Rh ? 1 : 0];
    // preso?
    if (Math.abs(v.speed) < 1 && v.throttle > 0) c.stuck += dt; else c.stuck = Math.max(0, c.stuck - dt);
    if (c.stuck > 1.6) { c.stuck = 0; c.reverseT = 1 + Math.random(); }
    // capotado há muito tempo: some (fora de vista) — evita viaturas inúteis
    if (v.isUpsideDown()) { c.stuck += dt; if (c.stuck > 4 && !g.peds.visible(vp)) this.removeCar(c); }
  }

  private deploy(c: PoliceCar) {
    const g = this.game, v = c.v;
    c.officers.forEach((o, i) => {
      if (!o.alive) return;
      const side = i === 0 ? 1 : -1;
      const door = new THREE.Vector3(side * (v.size.x / 2 + 0.6), 0, v.seatOffset.z).applyQuaternion(v.root.quaternion).add(v.position());
      door.y = g.physics.groundHeight(door.x, door.z, door.y + 3);
      o.ch.root.removeFromParent(); g.scene.add(o.ch.root);
      o.pos.copy(door); o.state = 'chase'; o.collider.setEnabled(true);
      o.body.setTranslation({ x: door.x, y: door.y + 0.83, z: door.z }, true);
    });
  }
  private reboard(c: PoliceCar) {
    const v = c.v;
    let ok = true;
    for (const o of c.officers) { if (!o.alive) continue; if (o.pos.distanceTo(v.position()) > 4) { o.state = 'return'; ok = false; } }
    if (!ok) return;
    c.officers.forEach((o, i) => {
      if (!o.alive) return;
      o.collider.setEnabled(false); o.state = 'exit'; o.gun && (o.gun.visible = false);
      if (i === 0) seatCharacter(v, o.ch); else { v.root.add(o.ch.root); o.ch.root.position.copy(v.seatOffset).setX(-v.seatOffset.x); o.ch.root.rotation.set(0, 0, 0); o.ch.play('Driving_Loop'); }
    });
    c.deployed = false;
  }

  // ---------- policiais a pé ----------
  private officerAI(o: Officer, dt: number, P: THREE.Vector3) {
    const g = this.game;
    if (o.state === 'exit') { o.ch.update(dt); return; } // dentro da viatura
    if (!o.alive) {
      o.ch.update(dt);
      if (g.time - o.diedAt > 30 && !g.peds.visible(o.pos)) this.removeOfficer(o);
      return;
    }
    const toP = tmp.copy(P).sub(o.pos); toP.y = 0; const d = toP.length();
    if (o.car && !this.cars.includes(o.car)) o.car = null;
    if (o.state === 'return' && !o.car) o.state = 'chase';
    if (o.state === 'return' && o.car) {
      const cp = o.car.v.position(); const tc = tmp2.copy(cp).sub(o.pos); tc.y = 0;
      if (tc.length() < 3) { this.reboard(o.car); return; }
      this.moveOfficer(o, tc.normalize(), 5, dt); o.ch.play('Sprint_Loop', { fade: 0.2 }); o.ch.update(dt); this.syncOfficer(o); return;
    }
    if (this.level === 0) {
      // sem perseguição: volta para a viatura e vai embora
      if (o.car && !o.car.dead) { o.state = 'return'; } else {
        o.ch.play('Idle_Loop', { fade: 0.3 });
        if (o.pos.distanceTo(g.camera.position) > 50 && !g.peds.visible(o.pos)) { this.removeOfficer(o); return; }
      }
      o.ch.playUpper(null); o.gun && (o.gun.visible = false);
      o.ch.update(dt); this.syncOfficer(o); return;
    }
    const eye = tmp2.copy(o.pos).setY(o.pos.y + 1.55);
    const los = d < 70 && g.physics.lineOfSight(eye, P.clone().setY(P.y + 1.2));
    // prisão: jogador a pé, 1 estrela, policial colado
    if (this.level <= 1 && !g.player.vehicle && d < 2.2 && los) {
      o.ch.play('Idle_Loop', { fade: 0.2 }); o.ch.playUpper('Pistol_Aim_Neutral');
      (g as any).bustT = ((g as any).bustT || 0) + dt;
    }
    o.heading = lerpAng(o.heading, Math.atan2(toP.x, toP.z), dt * 6);
    const shootRange = 26;
    if (los && d < shootRange && this.level >= 2) {
      // atira (com deslocamento lateral)
      o.strafeT -= dt; if (o.strafeT <= 0) { o.strafeT = 1.5 + Math.random() * 2; o.strafe = -o.strafe; }
      const side = new THREE.Vector3(toP.z, 0, -toP.x).normalize().multiplyScalar(o.strafe);
      if (d > 9) this.moveOfficer(o, side.multiplyScalar(0.6).add(toP.clone().normalize().multiplyScalar(0.4)).normalize(), 1.6, dt);
      o.ch.play(d > 9 ? 'Walk_Loop' : 'Idle_Loop', { fade: 0.2 }); o.ch.playUpper('Pistol_Aim_Neutral', { fade: 0.15 });
      o.fireCd -= dt;
      if (o.fireCd <= 0) { o.fireCd = 0.7 + Math.random() * 0.8 - this.level * 0.06; this.officerShoot(o, P, d); }
    } else if (d > 3) {
      this.moveOfficer(o, toP.clone().normalize(), los && d < 40 ? 4.2 : 5.4, dt);
      o.ch.play('Sprint_Loop', { fade: 0.2 }); o.ch.playUpper(null);
    } else { o.ch.play('Idle_Loop', { fade: 0.2 }); o.ch.playUpper('Pistol_Aim_Neutral'); }
    // arma na mão
    if (o.gun) {
      o.gun.visible = this.level >= 1;
      const hand = o.ch.bones['hand_r'];
      if (hand) {
        o.ch.root.updateMatrixWorld(true);
        const hp = hand.getWorldPosition(new THREE.Vector3());
        const aimDir = P.clone().setY(P.y + 1.2).sub(hp).normalize();
        const up = new THREE.Vector3(0, 1, 0); const x = new THREE.Vector3().crossVectors(up, aimDir).normalize(); up.crossVectors(aimDir, x);
        o.gun.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, up, aimDir));
        o.gun.position.copy(hp).addScaledVector(aimDir, 0.05);
      }
    }
    const dd = o.pos.distanceTo(g.camera.position);
    if (dd < 90) o.ch.update(dt);
    this.syncOfficer(o);
  }
  private moveOfficer(o: Officer, dir: THREE.Vector3, speed: number, dt: number) {
    const g = this.game;
    const step = dir.clone().multiplyScalar(speed * dt);
    // evita atravessar paredes: raio curto à frente
    const hit = g.physics.raycast(tmp2.copy(o.pos).setY(o.pos.y + 0.8), dir, 0.8, groups(0xffff, G.WORLD | G.VEH));
    if (hit) { const side = new THREE.Vector3(dir.z, 0, -dir.x).multiplyScalar(o.strafe); step.copy(side.multiplyScalar(speed * dt)); }
    o.pos.add(step);
    o.pos.y = g.physics.groundHeight(o.pos.x, o.pos.z, o.pos.y + 1.5);
  }
  private syncOfficer(o: Officer) {
    o.ch.root.position.copy(o.pos); o.ch.root.rotation.y = o.heading;
    o.body.setNextKinematicTranslation({ x: o.pos.x, y: o.pos.y + 0.83, z: o.pos.z });
  }
  private officerShoot(o: Officer, P: THREE.Vector3, d: number) {
    const g = this.game;
    const from = o.gun ? o.gun.position.clone().add(new THREE.Vector3(0, 0.05, 0)) : o.pos.clone().setY(o.pos.y + 1.4);
    const target = P.clone().setY(P.y + (g.player.vehicle ? 0.9 : 1.15));
    // precisão cai com a distância e com o jogador em movimento / agachado
    const pv = g.player.vehicle ? Math.abs(g.player.vehicle.speed) : Math.hypot(g.player.vel.x, g.player.vel.z);
    const miss = 0.02 + d * 0.0035 + pv * 0.01 + (g.player.crouch ? 0.03 : 0);
    const dir = target.sub(from).normalize().add(new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5) * 0.6, (Math.random() - 0.5)).multiplyScalar(miss * 2)).normalize();
    o.ch.playUpper('Pistol_Shoot', { once: true, restart: true, fade: 0.04 });
    const hit = g.combat.shoot(from, dir, 80, WEAPONS.pistol, false, o.body, 0.32);
    // jogador dentro do carro também se machuca um pouco
    if (hit?.owner?.kind === 'vehicle' && hit.owner.ref === g.player.vehicle) g.damagePlayer(3, from);
  }

  damageOfficer(o: Officer, n: number, byPlayer: boolean) {
    if (!o.alive) return;
    o.health -= n;
    if (o.health <= 0) {
      o.alive = false; o.state = 'dead'; o.diedAt = this.game.time; o.collider.setEnabled(false);
      o.ch.playUpper(null); o.ch.play('Death01', { once: true, clamp: true, fade: 0.1, restart: true }); o.gun && (o.gun.visible = false);
      this.game.events.emit('copKilled', o);
      if (byPlayer) this.crime(Math.min(5, this.level + 1), o.pos, 0, true);
    } else { o.ch.playUpper('Hit_Chest', { once: true, restart: true, fade: 0.05 }); if (byPlayer) this.crime(3, o.pos, 0, true); }
  }
}
