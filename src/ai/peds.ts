import * as THREE from 'three';
import type { Game } from '../game';
import { Character, loadCharTemplate } from '../entities/character';
import { RAPIER, G, groups } from '../physics/physics';
import { blockAt } from '../world/layout';
import type { Vehicle } from '../entities/vehicle';

export type PedState = 'walk' | 'idle' | 'talk' | 'flee' | 'cower' | 'dead' | 'hit';
const PED_IDS = ['npc01', 'npc02', 'npc03', 'npc05', 'npc06', 'npc07', 'npc08', 'npc09', 'npc10', 'npc11', 'npc12', 'npc13', 'npc14', 'npc15', 'npc16', 'npc17', 'npc18', 'npc19', 'npc20'];

export class Ped {
  ch: Character; pos = new THREE.Vector3(); heading = 0;
  loop: THREE.Vector3[] | null = null; k = 0; dir = 1; lat = 0;
  state: PedState = 'walk'; timer = 0; speed = 1.3;
  health = 100; alive = true; onRoad = false;
  threat = new THREE.Vector3(); diedAt = 0;
  body: RAPIER.RigidBody; collider: RAPIER.Collider;
  animAcc = 0; animSkip = 0; frame = 0;
  vel = new THREE.Vector3();      // empurrão/queda (atropelamento)
  persistent = false; tag = '';   // usado por missões
  constructor(public game: Game, ch: Character, pos: THREE.Vector3) {
    this.ch = ch; this.pos.copy(pos);
    const w = game.physics.world;
    this.body = w.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y + 0.9, pos.z));
    // colide só com o jogador a pé; tiros usam raycast com o grupo PED
    this.collider = w.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.28).setCollisionGroups(groups(G.PED, G.CHAR)), this.body);
    game.physics.setOwner(this.collider, { kind: 'ped', ref: this });
    game.scene.add(ch.root);
  }
  dispose() {
    this.game.physics.owners.delete(this.collider.handle);
    this.game.physics.world.removeRigidBody(this.body);
    this.ch.dispose();
  }
}

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();

export class Peds {
  list: Ped[] = [];
  max = 30;
  enabled = true;
  private spawning = 0;
  private frustum = new THREE.Frustum(); private pm = new THREE.Matrix4();
  onScream?: (p: Ped) => void;

  constructor(private game: Game) {
    game.events.on('gunshot', (pos: THREE.Vector3, shooterIsPlayer: boolean) => this.panic(pos, 38, shooterIsPlayer));
    game.events.on('explosion', (pos: THREE.Vector3) => this.panic(pos, 60, true));
    game.events.on('driverEjected', (v: Vehicle, ch: Character) => this.adoptDriver(v, ch));
  }

  visible(p: THREE.Vector3) { return this.frustum.containsPoint(tmp.copy(p).setY(p.y + 1)); }

  private density(x: number, z: number) {
    const b = blockAt(x, z);
    if (!b) return 0.6;
    return b.zone === 'industrial' ? 0.35 : b.zone === 'centro' ? 1 : b.zone === 'orla' ? 0.9 : b.zone === 'parque' ? 0.8 : 0.7;
  }

  private async spawnOne(initial: boolean) {
    const g = this.game, P = g.player.pos, loops = g.city.pedLoops;
    for (let tries = 0; tries < 25; tries++) {
      const loop = loops[Math.floor(Math.random() * loops.length)];
      const k = Math.floor(Math.random() * loop.length);
      const a = loop[k], b = loop[(k + 1) % loop.length];
      const u = Math.random();
      const p = a.clone().lerp(b, u);
      const d = p.distanceTo(P);
      if (d > 95 || d < (initial ? 6 : 30)) continue;
      if (!initial && d < 60 && this.visible(p)) continue;
      if (Math.random() > this.density(p.x, p.z)) continue;
      this.spawning++;
      try {
        const id = PED_IDS[Math.floor(Math.random() * PED_IDS.length)];
        const tpl = await loadCharTemplate(id);
        const ch = new Character(tpl, id);
        const ped = new Ped(g, ch, p);
        ped.loop = loop; ped.k = Math.random() < 0.5 ? (k + 1) % loop.length : k; ped.dir = ped.k === k ? -1 : 1;
        ped.lat = (Math.random() - 0.5) * 2.0;
        ped.speed = 1.15 + Math.random() * 0.35;
        if (Math.random() < 0.18) { ped.state = Math.random() < 0.5 ? 'talk' : 'idle'; ped.timer = 4 + Math.random() * 10; }
        ped.heading = Math.random() * Math.PI * 2;
        this.list.push(ped);
      } finally { this.spawning--; }
      return;
    }
  }

  // motorista expulso do carro vira pedestre em fuga
  private adoptDriver(v: Vehicle, ch: Character) {
    const g = this.game;
    const door = v.doorOffset.clone().applyQuaternion(v.root.quaternion).add(v.position());
    door.y = g.physics.groundHeight(door.x, door.z, door.y + 3);
    ch.root.removeFromParent();
    const ped = new Ped(g, ch, door);
    ped.ch.root.position.copy(door);
    ped.state = 'flee'; ped.threat.copy(g.player.pos); ped.timer = 12;
    // segue a calçada mais próxima ao fugir
    ped.loop = this.nearestLoop(door); ped.k = 0;
    this.list.push(ped);
    this.onScream?.(ped);
  }
  nearestLoop(p: THREE.Vector3) {
    let best = this.game.city.pedLoops[0], bd = Infinity;
    for (const l of this.game.city.pedLoops) for (const q of l) { const d = q.distanceToSquared(p); if (d < bd) { bd = d; best = l; } }
    return best;
  }

  panic(pos: THREE.Vector3, radius: number, byPlayer: boolean) {
    for (const p of this.list) {
      if (!p.alive || p.persistent) continue;
      const d = p.pos.distanceTo(pos);
      if (d > radius) continue;
      p.threat.copy(pos);
      if (Math.random() < 0.22 && d < radius * 0.6) { p.state = 'cower'; p.timer = 5 + Math.random() * 5; }
      else { p.state = 'flee'; p.timer = 10 + Math.random() * 8; }
      if (byPlayer && Math.random() < 0.3) this.game.events.emit('witness', p, pos);
    }
  }

  damage(p: Ped, amount: number, from: THREE.Vector3, byPlayer: boolean, headshot = false) {
    if (!p.alive) return;
    p.health -= amount * (headshot ? 3 : 1);
    if (p.health <= 0) this.kill(p, from, byPlayer);
    else { p.ch.play(headshot ? 'Hit_Head' : 'Hit_Chest', { once: true, fade: 0.08, restart: true }); p.state = 'hit'; p.timer = 0.6; p.threat.copy(from); }
  }

  kill(p: Ped, from: THREE.Vector3, byPlayer: boolean) {
    if (!p.alive) return;
    p.alive = false; p.state = 'dead'; p.diedAt = this.game.time;
    p.ch.play('Death01', { once: true, clamp: true, fade: 0.1, restart: true });
    p.collider.setEnabled(false);
    this.game.events.emit('pedKilled', p, byPlayer);
    this.panic(p.pos, 25, byPlayer);
    void from;
  }

  update(dt: number) {
    const g = this.game, P = g.player.pos, cam = g.camera;
    this.pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.pm);
    const alive = this.list.filter(p => p.alive).length;
    if (this.enabled && alive + this.spawning < this.max && this.spawning < 2) this.spawnOne(g.time < 3);
    for (const p of [...this.list]) {
      const d = p.pos.distanceTo(P);
      const vis = this.visible(p.pos);
      if (!p.persistent && ((d > 120 && !vis) || d > 180 || (!p.alive && g.time - p.diedAt > 40 && !vis))) { this.remove(p); continue; }
      this.think(p, dt);
      // atropelamentos
      if (p.alive) this.vehicleHits(p);
      // física simples de queda após impacto
      if (p.vel.lengthSq() > 0.01) {
        p.pos.addScaledVector(p.vel, dt);
        p.vel.multiplyScalar(Math.max(0, 1 - dt * 3));
        const gy = g.physics.groundHeight(p.pos.x, p.pos.z, p.pos.y + 2);
        p.pos.y = Math.max(gy, p.pos.y - dt * 4);
      }
      p.ch.root.position.copy(p.pos);
      p.ch.root.rotation.y = p.heading;
      if (p.alive) p.body.setNextKinematicTranslation({ x: p.pos.x, y: p.pos.y + 0.83, z: p.pos.z });
      // LOD de animação
      p.ch.root.visible = d < 140;
      const skip = d < 25 ? 1 : d < 55 ? 2 : 4;
      p.animAcc += dt; p.frame++;
      if (p.frame % skip === 0 && p.ch.root.visible) { p.ch.update(p.animAcc); p.animAcc = 0; }
    }
  }

  private think(p: Ped, dt: number) {
    const g = this.game;
    if (p.state === 'dead') return;
    p.timer -= dt;
    if (p.state === 'hit') { if (p.timer <= 0) { p.state = 'flee'; p.timer = 10; } return; }
    if (p.state === 'idle' || p.state === 'talk') {
      p.ch.play(p.state === 'talk' ? 'Idle_Talking_Loop' : 'Idle_Loop', { fade: 0.3 });
      // olha para o jogador se ele estiver perto
      const dp = tmp.copy(g.player.pos).sub(p.pos);
      if (dp.lengthSq() < 9) p.heading = lerpAng(p.heading, Math.atan2(dp.x, dp.z), dt * 3);
      if (p.timer <= 0) { p.state = 'walk'; }
      return;
    }
    if (p.state === 'cower') {
      p.ch.play('Crouch_Idle_Loop', { fade: 0.2 });
      if (p.timer <= 0) { p.state = 'flee'; p.timer = 8; }
      return;
    }
    if (!p.loop) return;
    const fleeing = p.state === 'flee';
    if (fleeing && p.timer <= 0) p.state = 'walk';
    // escolhe o sentido que se afasta da ameaça
    if (fleeing) {
      const a = p.loop[(p.k) % p.loop.length];
      const other = p.loop[(p.k - p.dir * 1 + p.loop.length * 2) % p.loop.length];
      if (a.distanceToSquared(p.threat) < other.distanceToSquared(p.threat) && p.pos.distanceToSquared(p.threat) < 400) {
        p.dir = -p.dir as 1 | -1; p.k = (p.k + p.dir + p.loop.length) % p.loop.length;
      }
    }
    const target = this.waypoint(p);
    const dv = tmp2.copy(target).sub(p.pos); dv.y = 0;
    const dist = dv.length();
    if (dist < 0.6) {
      p.k = (p.k + p.dir + p.loop.length) % p.loop.length;
      if (!fleeing && Math.random() < 0.12) { p.state = Math.random() < 0.6 ? 'idle' : 'talk'; p.timer = 3 + Math.random() * 8; }
      return;
    }
    const speed = fleeing ? 5.2 : p.speed;
    dv.divideScalar(dist);
    // evita o jogador e outros pedestres
    const away = tmp.copy(p.pos).sub(g.player.pos); away.y = 0;
    const ad = away.length();
    if (ad < 1.4 && ad > 0.01) dv.addScaledVector(away.divideScalar(ad), (1.4 - ad) * 1.5).normalize();
    p.heading = lerpAng(p.heading, Math.atan2(dv.x, dv.z), dt * 6);
    const step = Math.min(dist, speed * dt);
    p.pos.x += Math.sin(p.heading) * step; p.pos.z += Math.cos(p.heading) * step;
    p.pos.y = THREE.MathUtils.lerp(p.pos.y, target.y, Math.min(1, dt * 8));
    p.ch.play(fleeing ? 'Sprint_Loop' : 'Walk_Loop', { fade: 0.25, speed: fleeing ? 1 : p.speed / 1.3 });
  }

  private waypoint(p: Ped) {
    const L = p.loop!;
    const a = L[p.k], prev = L[(p.k - p.dir + L.length) % L.length];
    // deslocamento lateral próprio (não andam todos na mesma linha)
    const dir = tmp.copy(a).sub(prev).setY(0).normalize();
    return tmp2.set(a.x - dir.z * p.lat, a.y, a.z + dir.x * p.lat).clone();
  }

  private vehicleHits(p: Ped) {
    const g = this.game;
    for (const v of g.vehicles) {
      const sp = Math.abs(v.speed);
      if (sp < 2.2) continue;
      const vp = v.position();
      const dx = p.pos.x - vp.x, dz = p.pos.z - vp.z;
      if (dx * dx + dz * dz > 16) continue;
      const h = v.heading(); const fx = Math.sin(h), fz = Math.cos(h);
      const lon = dx * fx + dz * fz, lat = dx * fz - dz * fx;
      if (Math.abs(lon) < v.size.z / 2 + 0.3 && Math.abs(lat) < v.size.x / 2 + 0.3 && Math.abs(p.pos.y - vp.y) < 2) {
        const byPlayer = v === g.player.vehicle;
        const lv = v.body.linvel();
        p.vel.set(lv.x * 0.8, 0, lv.z * 0.8).addScaledVector(new THREE.Vector3(fz, 0, -fx), Math.sign(lat || 1) * sp * 0.25);
        p.heading = Math.atan2(-lv.x, -lv.z);
        if (sp > 6) this.kill(p, vp, byPlayer); else this.damage(p, sp * 8, vp, byPlayer);
        g.events.emit('pedRunOver', p, v, sp);
        return;
      }
    }
  }

  remove(p: Ped) { const i = this.list.indexOf(p); if (i >= 0) this.list.splice(i, 1); p.dispose(); }
  clear() { for (const p of [...this.list]) this.remove(p); }

  // pedestres vivos perto de um ponto
  near(pos: THREE.Vector3, r: number) { return this.list.filter(p => p.alive && p.pos.distanceTo(pos) < r); }
}

export function lerpAng(a: number, b: number, t: number) {
  let d = b - a; d = Math.atan2(Math.sin(d), Math.cos(d));
  return a + d * Math.min(1, t);
}
