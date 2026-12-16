import * as THREE from 'three';
import type { Game } from '../game';
import { Character, loadCharTemplate } from '../entities/character';
import { RAPIER, G, groups } from '../physics/physics';
import { WEAPONS, WeaponDef, weaponHolder } from './combat';
import { lerpAng } from '../ai/peds';

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Inimigos armados de missão (gangues). Mesma base visual dos pedestres, IA de tiroteio simples:
// procura linha de visão, mantém distância, desvia lateralmente, recarrega e reage a tiros.
// ---------------------------------------------------------------------------
export class Gunman {
  pos = new THREE.Vector3(); heading = 0; health: number; alive = true;
  body: RAPIER.RigidBody; collider: RAPIER.Collider;
  gun: THREE.Group | null = null; fireCd = 1.2 + Math.random(); clip = 12;
  state: 'guard' | 'attack' | 'dead' = 'guard'; diedAt = 0;
  strafe = Math.random() < 0.5 ? 1 : -1; strafeT = 0; reloadT = 0;
  aggro = false; tag = '';
  onDeath?: (g: Gunman) => void;
  constructor(public game: Game, public ch: Character, pos: THREE.Vector3, public weapon: WeaponDef, hp: number) {
    this.health = hp; this.pos.copy(pos);
    const w = game.physics.world;
    this.body = w.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y + 0.83, pos.z));
    this.collider = w.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.28).setCollisionGroups(groups(G.PED, G.CHAR)), this.body);
    game.physics.setOwner(this.collider, { kind: 'npc', ref: this });
    game.scene.add(ch.root);
    ch.root.position.copy(pos);
  }
  hurt(n: number, byPlayer: boolean, head = false) {
    if (!this.alive) return;
    this.health -= n * (head ? 2.5 : 1); this.aggro = true;
    if (this.health <= 0) {
      this.alive = false; this.state = 'dead'; this.diedAt = this.game.time; this.collider.setEnabled(false);
      this.ch.playUpper(null); this.ch.play('Death01', { once: true, clamp: true, fade: 0.1, restart: true });
      if (this.gun) this.gun.visible = false;
      this.game.events.emit('npcKilled', this, byPlayer);
      this.onDeath?.(this);
    } else this.ch.playUpper(head ? 'Hit_Head' : 'Hit_Chest', { once: true, restart: true, fade: 0.05 });
  }
}

export class Actors {
  list: Gunman[] = [];
  constructor(private game: Game) {
    // tiros perto deixam inimigos em guarda agressivos
    game.events.on('gunshot', (p: THREE.Vector3, byPlayer: boolean) => { if (byPlayer) for (const g of this.list) if (g.alive && g.pos.distanceTo(p) < 45) g.aggro = true; });
  }
  async spawn(pos: THREE.Vector3, o: { model?: string; weapon?: string; hp?: number; aggro?: boolean; heading?: number; tag?: string } = {}) {
    const ids = ['npc01', 'npc03', 'npc06', 'npc09', 'npc12', 'npc15', 'npc17'];
    const id = o.model || ids[Math.floor(Math.random() * ids.length)];
    const ch = new Character(await loadCharTemplate(id), id);
    const y = this.game.physics.groundHeight(pos.x, pos.z, pos.y + 2);
    const gm = new Gunman(this.game, ch, new THREE.Vector3(pos.x, y, pos.z), WEAPONS[o.weapon || 'pistol'], o.hp ?? 100);
    gm.aggro = !!o.aggro; gm.heading = o.heading ?? 0; gm.tag = o.tag || '';
    if (o.weapon === 'none') (gm as any).civil = true; // civil desarmado (atendente etc.)
    else { gm.gun = await weaponHolder(gm.weapon); this.game.scene.add(gm.gun); }
    ch.play('Idle_Loop');
    this.list.push(gm);
    return gm;
  }
  remove(g: Gunman) {
    const i = this.list.indexOf(g); if (i >= 0) this.list.splice(i, 1);
    this.game.physics.owners.delete(g.collider.handle);
    this.game.physics.world.removeRigidBody(g.body);
    g.ch.dispose(); g.gun?.removeFromParent();
  }
  clear(tag?: string) { for (const g of [...this.list]) if (!tag || g.tag === tag) this.remove(g); }

  update(dt: number) {
    const game = this.game, P = game.player.vehicle ? game.player.vehicle.position() : game.player.pos;
    for (const g of [...this.list]) {
      if (!g.alive) {
        g.ch.update(dt);
        if (game.time - g.diedAt > 40 && g.pos.distanceTo(game.camera.position) > 60) this.remove(g);
        continue;
      }
      const toP = tmp.copy(P).sub(g.pos); toP.y = 0; const d = toP.length();
      const eye = tmp2.copy(g.pos).setY(g.pos.y + 1.55);
      const los = d < 60 && !game.player.dead && game.physics.lineOfSight(eye, P.clone().setY(P.y + 1.2));
      if ((g as any).flee) {
        // fugitivo: corre para longe do jogador, contornando obstáculos
        const away = toP.clone().normalize().negate();
        if (!(g as any).fdir || Math.random() < dt * 0.5) (g as any).fdir = away.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * 1.2);
        const fd: THREE.Vector3 = (g as any).fdir;
        if (!this.move(g, fd, 5.4, dt)) (g as any).fdir = fd.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2 * (Math.random() < 0.5 ? 1 : -1));
        g.heading = lerpAng(g.heading, Math.atan2(fd.x, fd.z), dt * 8);
        g.ch.play('Sprint_Loop', { fade: 0.2 }); g.ch.playUpper(null);
        if (g.pos.distanceTo(game.camera.position) < 100) g.ch.update(dt);
        g.ch.root.position.copy(g.pos); g.ch.root.rotation.y = g.heading;
        g.body.setNextKinematicTranslation({ x: g.pos.x, y: g.pos.y + 0.83, z: g.pos.z });
        continue;
      }
      if ((g as any).civil) {
        // civil: fica no posto; se houver tiros por perto, se abaixa com as mãos na cabeça
        g.ch.play(g.aggro ? 'Crouch_Idle_Loop' : 'Idle_Loop', { fade: 0.3 }); g.ch.playUpper(null);
        if (g.pos.distanceTo(game.camera.position) < 100) g.ch.update(dt);
        g.ch.root.position.copy(g.pos); g.ch.root.rotation.y = g.heading;
        g.body.setNextKinematicTranslation({ x: g.pos.x, y: g.pos.y + 0.83, z: g.pos.z });
        continue;
      }
      if (!g.aggro && los && d < 22 && !(g as any).passive) g.aggro = true;
      if (!g.aggro || game.player.dead) {
        g.ch.play('Idle_Loop', { fade: 0.3 }); g.ch.playUpper(null);
      } else {
        g.heading = lerpAng(g.heading, Math.atan2(toP.x, toP.z), dt * 6);
        const range = g.weapon.kind === 'rifle' ? 40 : 28;
        if (los && d < range) {
          g.strafeT -= dt; if (g.strafeT <= 0) { g.strafeT = 1.2 + Math.random() * 2; g.strafe = -g.strafe; }
          const side = new THREE.Vector3(toP.z, 0, -toP.x).normalize().multiplyScalar(g.strafe);
          this.move(g, side, d < 7 ? 2.6 : 1.5, dt);
          g.ch.play('Walk_Loop', { fade: 0.2 }); g.ch.playUpper('Pistol_Aim_Neutral', { fade: 0.15 });
          if (g.reloadT > 0) { g.reloadT -= dt; if (g.reloadT <= 0) g.clip = g.weapon.clip; }
          else {
            g.fireCd -= dt;
            if (g.fireCd <= 0) {
              g.fireCd = g.weapon.auto ? 0.16 + Math.random() * 0.2 : 0.6 + Math.random() * 0.7;
              if (g.weapon.auto && Math.random() < 0.25) g.fireCd = 1.2; // rajadas
              this.shoot(g, P, d);
              if (--g.clip <= 0) { g.reloadT = g.weapon.reload; g.ch.playUpper('Pistol_Reload', { once: true, fade: 0.1 }); }
            }
          }
        } else {
          this.move(g, toP.clone().normalize(), 4.6, dt);
          g.ch.play('Jog_Fwd_Loop', { fade: 0.2 }); g.ch.playUpper(null);
        }
      }
      if (g.gun) {
        const hand = g.ch.bones['hand_r'];
        if (hand) {
          g.ch.root.updateMatrixWorld(true);
          const hp = hand.getWorldPosition(new THREE.Vector3());
          const dir = g.aggro ? P.clone().setY(P.y + 1.2).sub(hp).normalize() : new THREE.Vector3(Math.sin(g.heading), -0.7, Math.cos(g.heading)).normalize();
          const up = new THREE.Vector3(0, 1, 0); const x = new THREE.Vector3().crossVectors(up, dir).normalize(); up.crossVectors(dir, x);
          g.gun.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, up, dir));
          g.gun.position.copy(hp).addScaledVector(dir, 0.05);
        }
      }
      if (g.pos.distanceTo(game.camera.position) < 100) g.ch.update(dt);
      g.ch.root.position.copy(g.pos); g.ch.root.rotation.y = g.heading;
      g.body.setNextKinematicTranslation({ x: g.pos.x, y: g.pos.y + 0.83, z: g.pos.z });
    }
  }
  private move(g: Gunman, dir: THREE.Vector3, speed: number, dt: number) {
    const game = this.game;
    const hit = game.physics.raycast(tmp2.copy(g.pos).setY(g.pos.y + 0.8), dir, 0.9, groups(0xffff, G.WORLD | G.VEH));
    if (hit) return false;
    g.pos.addScaledVector(dir, speed * dt);
    g.pos.y = game.physics.groundHeight(g.pos.x, g.pos.z, g.pos.y + 1.5);
    return true;
  }
  private shoot(g: Gunman, P: THREE.Vector3, d: number) {
    const game = this.game;
    const from = g.gun ? g.gun.position.clone().add(new THREE.Vector3(0, 0.04, 0)) : g.pos.clone().setY(g.pos.y + 1.4);
    const target = P.clone().setY(P.y + (game.player.vehicle ? 0.9 : 1.15));
    const pv = game.player.vehicle ? Math.abs(game.player.vehicle.speed) : Math.hypot(game.player.vel.x, game.player.vel.z);
    const miss = 0.03 + d * 0.004 + pv * 0.012 + (game.player.crouch ? 0.03 : 0);
    const dir = target.sub(from).normalize().add(new THREE.Vector3(Math.random() - 0.5, (Math.random() - 0.5) * 0.6, Math.random() - 0.5).multiplyScalar(miss * 2)).normalize();
    g.ch.playUpper('Pistol_Shoot', { once: true, restart: true, fade: 0.04 });
    const hit = game.combat.shoot(from, dir, 90, g.weapon, false, g.body, g.weapon.kind === 'rifle' ? 0.3 : 0.38);
    if (hit?.owner?.kind === 'vehicle' && hit.owner.ref === game.player.vehicle) game.damagePlayer(2.5, from);
  }
}

// ---------------------------------------------------------------------------
// Marcadores de objetivo: coluna de luz translúcida + anel no chão (elemento de interface, não cenário)
// ---------------------------------------------------------------------------
const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 32, 1, true);
const ringGeo = new THREE.RingGeometry(0.82, 1, 48);
function beamMaterial(color: number) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 uColor; uniform float uTime; varying vec2 vUv;
      void main(){ float a = pow(1.0 - vUv.y, 2.2) * (0.55 + 0.15 * sin(uTime * 3.0 + vUv.y * 12.0));
        gl_FragColor = vec4(uColor * 1.6, a * 0.55); }`,
  });
}
export class Marker {
  root = new THREE.Group(); mat: THREE.ShaderMaterial;
  constructor(scene: THREE.Scene, public pos: THREE.Vector3, public radius = 2.5, public color = 0xf2b23a, public height = 3.2, public blip = true, public icon?: string) {
    this.mat = beamMaterial(color);
    const beam = new THREE.Mesh(beamGeo, this.mat); beam.scale.set(radius, height, radius); beam.position.y = height / 2; beam.renderOrder = 5;
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    ring.rotation.x = -Math.PI / 2; ring.scale.setScalar(radius); ring.position.y = 0.06;
    this.root.add(beam, ring); this.root.position.copy(pos);
    scene.add(this.root);
  }
  update(t: number) { this.mat.uniforms.uTime.value = t; }
  inside(p: THREE.Vector3) { return Math.hypot(p.x - this.pos.x, p.z - this.pos.z) < this.radius && Math.abs(p.y - this.pos.y) < 4; }
  dispose() { this.root.removeFromParent(); this.mat.dispose(); }
}
