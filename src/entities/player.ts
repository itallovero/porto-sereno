import * as THREE from 'three';
import { Physics, RAPIER, G, groups } from '../physics/physics';
import { Character } from './character';
import type { Input } from '../core/input';
import type { Vehicle } from './vehicle';

export type MoveState = 'idle' | 'walk' | 'run' | 'sprint' | 'crouch' | 'air' | 'swim' | 'drive' | 'enter' | 'exit' | 'dead' | 'ragdoll';

const R = 0.3, HALF = 0.55;

export class Player {
  char: Character;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  kcc: RAPIER.KinematicCharacterController;
  pos = new THREE.Vector3();
  vel = new THREE.Vector3();
  heading = 0;
  grounded = true;
  state: MoveState = 'idle';
  crouch = false;
  walkMode = false;
  health = 100; armor = 0; maxHealth = 100;
  stamina = 1;
  vehicle: Vehicle | null = null;
  aiming = false;
  airTime = 0;
  inWater = false;
  transition = 0;      // tempo restante em animação de entrar/sair
  transitionTarget: Vehicle | null = null;
  lastDamage = 0;
  stepTimer = 0;
  onStep?: (surface: string, intensity: number) => void;
  onLand?: (v: number) => void;
  dead = false;
  private desired = new THREE.Vector3();

  constructor(private physics: Physics, char: Character, spawn: THREE.Vector3) {
    this.char = char;
    const w = physics.world;
    this.body = w.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y + HALF + R, spawn.z));
    this.collider = w.createCollider(RAPIER.ColliderDesc.capsule(HALF, R).setCollisionGroups(groups(G.CHAR, 0xffff ^ G.SENSOR)), this.body);
    physics.setOwner(this.collider, { kind: 'player', ref: this });
    this.kcc = w.createCharacterController(0.02);
    this.kcc.setUp({ x: 0, y: 1, z: 0 });
    this.kcc.enableAutostep(0.35, 0.2, true);
    this.kcc.enableSnapToGround(0.35);
    this.kcc.setMaxSlopeClimbAngle(50 * Math.PI / 180);
    this.kcc.setMinSlopeSlideAngle(35 * Math.PI / 180);
    this.kcc.setApplyImpulsesToDynamicBodies(true);
    this.kcc.setCharacterMass(80);
    this.pos.copy(spawn);
  }

  setPosition(p: THREE.Vector3) {
    this.body.setTranslation({ x: p.x, y: p.y + HALF + R, z: p.z }, true);
    this.body.setNextKinematicTranslation({ x: p.x, y: p.y + HALF + R, z: p.z });
    this.pos.copy(p); this.vel.set(0, 0, 0);
  }
  enableCollider(on: boolean) { this.collider.setEnabled(on); }

  // movimento a pé (passo fixo)
  stepOnFoot(dt: number, input: Input, camYaw: number, waterY: number | null) {
    if (this.dead) { this.vel.set(0, this.vel.y - 9.81 * dt, 0); }
    const f = input.axis('back', 'forward'), s = input.axis('left', 'right');
    let mx = 0, mz = 0;
    if (!this.dead && (f || s)) {
      // relativo à câmera (yaw): frente = -Z da câmera
      const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
      // frente da câmera: (−sin, −cos); direita: (cos, −sin)
      mx = -sin * f + cos * s; mz = -cos * f - sin * s;
      const l = Math.hypot(mx, mz); mx /= l; mz /= l;
    }
    const moving = mx !== 0 || mz !== 0;
    if (input.hit('crouch') && this.grounded) this.crouch = !this.crouch;
    const sprint = input.down('sprint') && moving && !this.crouch && !this.aiming && this.stamina > 0.05;
    if (sprint) this.crouch = false;
    const walk = input.key('AltLeft') || input.key('CapsLock');
    let speed = 0;
    if (moving) speed = this.crouch ? 1.4 : this.aiming ? 2.0 : sprint ? 6.4 : walk ? 1.6 : 3.7;
    if (this.inWater) speed = sprint ? 2.2 : 1.4;
    this.stamina = THREE.MathUtils.clamp(this.stamina + (sprint ? -0.12 : 0.18) * dt, 0, 1);
    // aceleração suave
    const tx = mx * speed, tz = mz * speed;
    const acc = this.grounded || this.inWater ? 14 : 3;
    this.vel.x += (tx - this.vel.x) * Math.min(1, acc * dt);
    this.vel.z += (tz - this.vel.z) * Math.min(1, acc * dt);
    // gravidade / pulo / água
    if (this.inWater && waterY !== null) {
      const targetY = waterY - 1.25;
      this.vel.y += ((targetY - this.pos.y) * 4 - this.vel.y) * Math.min(1, dt * 5);
    } else {
      this.vel.y -= 9.81 * 1.25 * dt;
      if (this.grounded) {
        if (this.vel.y < -2) this.vel.y = -2;
        if (input.hit('jump') && !this.crouch && !this.dead) { this.vel.y = 5.0; this.grounded = false; this.char.play('Jump_Start', { once: true, fade: 0.08 }); }
      }
    }
    this.desired.set(this.vel.x * dt, this.vel.y * dt, this.vel.z * dt);
    this.kcc.computeColliderMovement(this.collider, this.desired, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, groups(G.CHAR, 0xffff ^ G.CHAR ^ G.SENSOR));
    const mv = this.kcc.computedMovement();
    const t = this.body.translation();
    const nx = t.x + mv.x, ny = t.y + mv.y, nz = t.z + mv.z;
    this.body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
    const wasGrounded = this.grounded;
    this.grounded = this.kcc.computedGrounded();
    if (this.grounded && this.vel.y < 0) { if (!wasGrounded && this.airTime > 0.35) this.onLand?.(-this.vel.y); this.vel.y = 0; }
    // bateu no teto
    if (this.vel.y > 0 && mv.y < this.desired.y * 0.5) this.vel.y = 0;
    this.airTime = this.grounded ? 0 : this.airTime + dt;
    this.pos.set(nx, ny - HALF - R, nz);
    // rotação do personagem
    if (this.aiming) this.heading = lerpAngle(this.heading, camYaw + Math.PI, Math.min(1, dt * 18));
    else if (moving) this.heading = lerpAngle(this.heading, Math.atan2(mx, mz), Math.min(1, dt * 10));
    // estado
    const hs = Math.hypot(this.vel.x, this.vel.z);
    if (this.dead) this.state = 'dead';
    else if (this.inWater) this.state = 'swim';
    else if (!this.grounded && this.airTime > 0.18) this.state = 'air';
    else if (this.crouch) this.state = 'crouch';
    else if (hs < 0.3) this.state = 'idle';
    else if (hs < 2.3) this.state = 'walk';
    else if (hs < 5) this.state = 'run';
    else this.state = 'sprint';
    // passos
    if (this.grounded && hs > 0.5) {
      this.stepTimer -= dt * (hs > 5 ? 1.7 : hs > 2.3 ? 1.35 : 0.9);
      if (this.stepTimer <= 0) { this.stepTimer = 0.5; this.onStep?.('concrete', Math.min(1, hs / 6)); }
    }
  }

  // animações a pé
  animate(weaponKind: 'none' | 'pistol' | 'rifle' | 'melee') {
    const c = this.char;
    const hs = Math.hypot(this.vel.x, this.vel.z);
    const st = this.state;
    if (st === 'dead') { c.play('Death01', { once: true, fade: 0.25 }); c.playUpper(null); return; }
    if (st === 'swim') { c.play(hs > 0.5 ? 'Swim_Fwd_Loop' : 'Swim_Idle_Loop', { fade: 0.3 }); c.playUpper(null); return; }
    if (st === 'air') { if (c.baseName !== 'Jump_Start' || !c.base?.isRunning()) c.play('Jump_Loop', { fade: 0.2 }); }
    else if (st === 'crouch') c.play(hs > 0.3 ? 'Crouch_Fwd_Loop' : 'Crouch_Idle_Loop', { fade: 0.25, speed: hs > 0.3 ? hs / 1.4 : 1 });
    else if (st === 'idle') c.play(this.aiming || weaponKind === 'pistol' || weaponKind === 'rifle' ? (this.aiming ? 'Idle_Loop' : 'Pistol_Idle_Loop') : 'Idle_Loop', { fade: 0.25 });
    else if (st === 'walk') c.play('Walk_Loop', { fade: 0.2, speed: hs / 1.5 });
    else if (st === 'run') c.play('Jog_Fwd_Loop', { fade: 0.2, speed: hs / 3.6 });
    else if (st === 'sprint') c.play('Sprint_Loop', { fade: 0.2, speed: hs / 6.2 });
    if (this.aiming && (weaponKind === 'pistol' || weaponKind === 'rifle')) {
      if (!/Shoot|Reload/.test(c.upperName) || !c.upper?.isRunning()) c.playUpper('Pistol_Aim_Neutral', { fade: 0.12 });
    } else if (!/Punch|Reload|Shoot|Interact|PickUp/.test(c.upperName) || !c.upper?.isRunning()) c.playUpper(null);
  }

  syncVisual() {
    this.char.root.position.copy(this.pos);
    this.char.root.rotation.set(0, this.heading, 0);
  }
  damage(n: number) {
    if (this.dead) return;
    const a = Math.min(this.armor, n * 0.7); this.armor -= a; n -= a;
    this.health -= n; this.lastDamage = performance.now();
    if (this.health <= 0) { this.health = 0; this.dead = true; }
  }
}

export function lerpAngle(a: number, b: number, t: number) {
  let d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return a + d * t;
}
