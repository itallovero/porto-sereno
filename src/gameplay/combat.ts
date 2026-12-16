import * as THREE from 'three';
import type { Game } from '../game';
import { loadGLTF, cloneSkinned, dequantize } from '../core/assets';
import { G, groups } from '../physics/physics';
import type { Ped } from '../ai/peds';
import type { Vehicle } from '../entities/vehicle';

export type WeaponKind = 'pistol' | 'rifle' | 'sniper' | 'stun';
export interface WeaponDef {
  id: string; name: string; kind: WeaponKind; model: string;
  dmg: number; rate: number; clip: number; maxReserve: number; range: number; spread: number; auto: boolean;
  reload: number; recoil: number; price: number; ammoPrice: number; ammoPack: number;
  // normalização do modelo: comprimento final (m), giro em Y para o cano apontar +Z, ponto da empunhadura (frações)
  len: number; rotY: number; grip: [number, number]; muzzleY: number;
}
export const WEAPONS: Record<string, WeaponDef> = {
  pistol: { id: 'pistol', name: 'Pistola .45', kind: 'pistol', model: 'weapons/pistol.glb', dmg: 34, rate: 0.2, clip: 9, maxReserve: 120, range: 90, spread: 0.010, auto: false, reload: 1.6, recoil: 0.018, price: 1200, ammoPrice: 60, ammoPack: 27, len: 0.22, rotY: Math.PI / 2, grip: [0.3, 0.22], muzzleY: 0.82 },
  stun: { id: 'stun', name: 'Pistola de choque', kind: 'stun', model: 'weapons/stungun.glb', dmg: 0, rate: 1.4, clip: 1, maxReserve: 20, range: 14, spread: 0.004, auto: false, reload: 1.2, recoil: 0.01, price: 600, ammoPrice: 30, ammoPack: 5, len: 0.2, rotY: Math.PI / 2, grip: [0.3, 0.2], muzzleY: 0.82 },
  rifle: { id: 'rifle', name: 'Fuzil de assalto', kind: 'rifle', model: 'weapons/rifle.glb', dmg: 26, rate: 0.1, clip: 30, maxReserve: 300, range: 160, spread: 0.022, auto: true, reload: 2.2, recoil: 0.012, price: 5200, ammoPrice: 150, ammoPack: 90, len: 0.88, rotY: Math.PI, grip: [0.2, 0.34], muzzleY: 0.78 },
  sniper: { id: 'sniper', name: 'Rifle de precisão', kind: 'sniper', model: 'weapons/sniper.glb', dmg: 140, rate: 1.2, clip: 5, maxReserve: 40, range: 450, spread: 0.0008, auto: false, reload: 2.8, recoil: 0.05, price: 9000, ammoPrice: 200, ammoPack: 10, len: 1.15, rotY: 0, grip: [0.4, 0.3], muzzleY: 0.82 },
};

export interface WeaponInst { def: WeaponDef; clip: number; reserve: number; holder: THREE.Group | null; muzzle: THREE.Vector3 }

const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpM = new THREE.Matrix4();
const holders = new Map<string, THREE.Group>();

// modelo da arma normalizado: cano em +Z, topo em +Y, empunhadura na origem
export async function weaponHolder(def: WeaponDef) {
  const key = def.id;
  if (!holders.has(key)) {
    const g = await loadGLTF(def.model);
    // armas: malhas skinned (ex.: fuzil) viram malhas estáticas na pose atual — sem custo de esqueleto
    const src = cloneSkinned(g.scene); src.updateMatrixWorld(true);
    const m = new THREE.Group();
    src.traverse((o: any) => {
      if (!o.isMesh) return;
      let geo: THREE.BufferGeometry = dequantize(o.geometry.clone());
      if (o.isSkinnedMesh) {
        o.skeleton.update();
        const pos = geo.attributes.position, v = new THREE.Vector3();
        const out = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); o.applyBoneTransform(i, v); v.applyMatrix4(o.matrixWorld); out.set([v.x, v.y, v.z], i * 3); }
        geo.setAttribute('position', new THREE.BufferAttribute(out, 3));
        geo.deleteAttribute('skinIndex'); geo.deleteAttribute('skinWeight');
        geo.computeVertexNormals(); geo.computeBoundingBox(); geo.computeBoundingSphere();
      } else geo.applyMatrix4(o.matrixWorld);
      const mm = new THREE.Mesh(geo, o.material); mm.castShadow = true; mm.frustumCulled = false; m.add(mm);
    });
    const inner = new THREE.Group(); inner.add(m); inner.rotation.y = def.rotY; inner.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(inner); const size = bb.getSize(new THREE.Vector3());
    const s = def.len / size.z; inner.scale.setScalar(s);
    inner.updateMatrixWorld(true); bb.setFromObject(inner); bb.getSize(size);
    const holder = new THREE.Group();
    const grip = new THREE.Vector3((bb.min.x + bb.max.x) / 2, bb.min.y + size.y * def.grip[1], bb.min.z + size.z * def.grip[0]);
    inner.position.sub(grip);
    holder.add(inner);
    holder.userData.muzzle = new THREE.Vector3(0, bb.min.y + size.y * def.muzzleY - grip.y, bb.max.z - grip.z);
    holders.set(key, holder);
  }
  const h = cloneSkinned(holders.get(key)!) as THREE.Group;
  h.userData.muzzle = holders.get(key)!.userData.muzzle.clone();
  return h;
}

export class Combat {
  owned: WeaponInst[] = [];
  currentIdx = -1;
  aimT = 0; fireCd = 0; reloadT = 0; meleeCd = 0; recoil = 0;
  private bloom = 0;
  constructor(private game: Game) {}
  get current() { return this.currentIdx >= 0 ? this.owned[this.currentIdx] : null; }

  async give(id: string, ammo: number) {
    let w = this.owned.find(o => o.def.id === id);
    const def = WEAPONS[id];
    if (!w) {
      w = { def, clip: 0, reserve: 0, holder: null, muzzle: new THREE.Vector3() };
      this.owned.push(w);
      w.holder = await weaponHolder(def);
      w.holder.visible = false;
      this.game.scene.add(w.holder);
    }
    const total = w.clip + w.reserve + ammo;
    w.clip = Math.min(def.clip, total); w.reserve = Math.min(def.maxReserve, total - w.clip);
    return w;
  }
  equip(idx: number) {
    if (idx >= this.owned.length) idx = -1;
    this.currentIdx = idx; this.reloadT = 0;
    this.game.events.emit('equip', this.current);
  }
  next(dir = 1) {
    const n = this.owned.length + 1;
    this.equip(((this.currentIdx + 1 + dir) % n + n) % n - 1);
  }
  clearAll() { for (const w of this.owned) w.holder?.removeFromParent(); this.owned = []; this.currentIdx = -1; }

  // atualização da arma do jogador (a pé)
  update(dt: number) {
    const g = this.game, p = g.player, inp = g.input;
    this.fireCd -= dt; this.meleeCd -= dt; this.recoil = Math.max(0, this.recoil - dt * 4); this.bloom = Math.max(0, this.bloom - dt * 2.5);
    const w = this.current;
    const canAct = !p.vehicle && !p.dead && !g.paused && p.state !== 'swim' && inp.enabled;
    if (inp.hit('weaponNext') || inp.wheel !== 0 && inp.mouse[2]) this.next(inp.wheel < 0 ? -1 : 1);
    for (let k = 1; k <= 5; k++) if (inp.keyHit('Digit' + k)) this.equip(k - 2);
    p.aiming = canAct && inp.mouse[2];
    // visual da arma
    if (!canAct) return;
    // recarregar
    if (w && w.def.kind !== 'stun' || w) {
      if (w && this.reloadT > 0) {
        this.reloadT -= dt;
        if (this.reloadT <= 0) { const need = w.def.clip - w.clip; const take = Math.min(need, w.reserve); w.clip += take; w.reserve -= take; }
      } else if (w && (inp.hit('reload') || (w.clip === 0 && inp.mousePressed[0])) && w.clip < w.def.clip && w.reserve > 0) {
        this.reloadT = w.def.reload; p.char.playUpper('Pistol_Reload', { once: true, fade: 0.1, speed: 1.6 / w.def.reload * 1.2 });
        g.events.emit('reload', w);
      }
    }
    // atirar
    const trigger = w ? (w.def.auto ? inp.mouse[0] : inp.mousePressed[0]) : inp.mousePressed[0];
    if (!trigger) return;
    if (!w) { this.melee(); return; }
    if (!p.aiming && !w.def.auto && !inp.mouse[2]) { /* tiro do quadril permitido */ }
    if (this.reloadT > 0 || this.fireCd > 0) return;
    if (w.clip <= 0) { g.events.emit('dryFire', w); this.fireCd = 0.25; return; }
    this.fireCd = w.def.rate; w.clip--;
    this.firePlayer(w);
  }

  // depois da animação do frame: arma acompanha a mão
  lateUpdate() {
    const p = this.game.player, w = this.current;
    for (const o of this.owned) if (o.holder) o.holder.visible = false;
    if (w && w.holder && !p.vehicle && !p.dead) { w.holder.visible = true; this.placeWeapon(w); }
  }
  animKind(): 'none' | 'pistol' | 'rifle' | 'melee' { const k = this.current?.def.kind; return !k ? 'none' : k === 'rifle' || k === 'sniper' ? 'rifle' : 'pistol'; }
  private placeWeapon(w: WeaponInst) {
    const p = this.game.player, ch = p.char, h = w.holder!;
    const hand = ch.bones['hand_r'], fore = ch.bones['lowerarm_r'];
    if (!hand || !fore) return;
    ch.root.updateMatrixWorld(true);
    const hp = hand.getWorldPosition(tmpV), fp = fore.getWorldPosition(tmpV2);
    let fwd: THREE.Vector3, up: THREE.Vector3;
    if (p.aiming) {
      fwd = this.game.rig.aimRay().dir;
      up = new THREE.Vector3(0, 1, 0);
    } else {
      fwd = hp.clone().sub(fp).normalize();
      const charFwd = new THREE.Vector3(Math.sin(p.heading), 0, Math.cos(p.heading));
      up = charFwd.clone().addScaledVector(fwd, -charFwd.dot(fwd)).normalize();
      if (w.def.kind === 'rifle' || w.def.kind === 'sniper') {
        // armas longas: apontadas para baixo/frente na mão
        fwd = charFwd.clone().multiplyScalar(0.55).add(new THREE.Vector3(0, -0.8, 0)).normalize();
        up = charFwd.clone().addScaledVector(fwd, -charFwd.dot(fwd)).normalize();
      }
    }
    const x = new THREE.Vector3().crossVectors(up, fwd).normalize();
    up = new THREE.Vector3().crossVectors(fwd, x);
    tmpM.makeBasis(x, up, fwd);
    h.quaternion.setFromRotationMatrix(tmpM);
    h.position.copy(hp).addScaledVector(fwd, 0.06).addScaledVector(up, -0.01);
    h.updateMatrixWorld(true);
    w.muzzle.copy(h.userData.muzzle).applyMatrix4(h.matrixWorld);
  }

  // tiro do jogador: mira da câmera; o projétil sai do cano em direção ao ponto mirado
  private firePlayer(w: WeaponInst) {
    const g = this.game, p = g.player;
    const ray = g.rig.aimRay();
    const moving = Math.hypot(p.vel.x, p.vel.z);
    const spread = w.def.spread * (p.aiming ? 1 : 2.5) * (1 + moving * 0.25 + this.bloom * 3) * (p.crouch ? 0.6 : 1);
    const dir = ray.dir.clone().add(new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(spread * 2)).normalize();
    // ponto mirado (ignora o próprio jogador)
    const hit0 = g.physics.raycast(ray.origin, dir, w.def.range, groups(0xffff, G.WORLD | G.VEH | G.PED), p.body);
    const target = hit0 ? hit0.point.clone() : ray.origin.clone().addScaledVector(dir, w.def.range);
    const from = !p.vehicle && w.holder ? w.muzzle.clone() : p.pos.clone().setY(p.pos.y + 1.4);
    const d2 = target.clone().sub(from); const L = d2.length(); d2.divideScalar(Math.max(L, 0.001));
    this.shoot(from, d2, L + 0.5, w.def, true, p.body);
    this.bloom = Math.min(1, this.bloom + 0.25);
    g.rig.pitch += w.def.recoil * (p.crouch ? 0.6 : 1); g.rig.yaw += (Math.random() - 0.5) * w.def.recoil * 0.6;
    g.rig.shake = Math.max(g.rig.shake, w.def.kind === 'sniper' ? 0.5 : 0.15);
    p.char.playUpper('Pistol_Shoot', { once: true, fade: 0.04, restart: true, speed: w.def.kind === 'rifle' ? 2 : 1.3 });
  }

  // disparo genérico (jogador ou NPC). Retorna o que foi atingido.
  shoot(from: THREE.Vector3, dir: THREE.Vector3, range: number, def: WeaponDef, byPlayer: boolean, exclude?: any, dmgMul = 1) {
    const g = this.game;
    const hit = g.physics.raycast(from, dir, range, groups(0xffff, G.WORLD | G.VEH | G.PED | G.CHAR), exclude);
    const end = hit ? hit.point : from.clone().addScaledVector(dir, range);
    g.fx.tracer(from.clone().addScaledVector(dir, 0.6), end);
    g.fx.muzzle(from, def.kind === 'rifle' || def.kind === 'sniper');
    g.events.emit('gunshot', from, byPlayer, def);
    if (!hit) return null;
    const o = hit.owner;
    const n = hit.normal ? new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z) : dir.clone().negate();
    const hk = o?.kind === 'ped' || o?.kind === 'cop' || o?.kind === 'npc' || o?.kind === 'player' ? 'flesh' : o?.kind === 'vehicle' ? 'metal' : 'concrete';
    g.events.emit('bulletHit', hit.point, hk);
    const dmg = def.dmg * dmgMul;
    if (o?.kind === 'ped') {
      const ped = o.ref as Ped;
      const head = hit.point.y - ped.pos.y > 1.45;
      g.fx.impact(hit.point, n, 'flesh');
      if (def.kind === 'stun') { ped.state = 'cower'; ped.timer = 6; ped.ch.play('Death01', { once: true, clamp: true, fade: 0.05, restart: true }); (ped as any).stunned = 5; }
      else (g as any).peds.damage(ped, dmg, from, byPlayer, head);
      g.events.emit('hitPed', ped, byPlayer, dmg);
    } else if (o?.kind === 'cop') {
      g.fx.impact(hit.point, n, 'flesh');
      const head = hit.point.y - o.ref.pos.y > 1.45;
      if (def.kind === 'stun') { o.ref.fireCd = 4; o.ref.ch.play('Death01', { once: true, fade: 0.05, restart: true }); }
      else g.police.damageOfficer(o.ref, dmg * (head ? 3 : 1), byPlayer);
    } else if (o?.kind === 'npc') {
      g.fx.impact(hit.point, n, 'flesh');
      o.ref.hurt(def.kind === 'stun' ? 0 : dmg, byPlayer, hit.point.y - o.ref.pos.y > 1.45);
      if (def.kind === 'stun') o.ref.fireCd = 4;
    } else if (o?.kind === 'player') {
      g.fx.impact(hit.point, n, 'flesh');
      g.damagePlayer(def.kind === 'stun' ? 5 : dmg, from);
    } else if (o?.kind === 'vehicle') {
      const v = o.ref as Vehicle;
      g.fx.impact(hit.point, n, 'metal');
      v.applyDamage(dmg * 0.9);
      if (v.aiData && byPlayer) g.traffic.abandon(v.aiData, true);
      g.events.emit('hitVehicle', v, byPlayer, dmg);
    } else {
      g.fx.impact(hit.point, n, hit.point.y < 0.2 ? 'dirt' : 'concrete');
    }
    if (byPlayer && (o?.kind === 'ped' || o?.kind === 'cop' || o?.kind === 'npc' || o?.kind === 'vehicle')) g.events.emit('hitMarker');
    return hit;
  }

  // soco
  private melee() {
    const g = this.game, p = g.player;
    if (this.meleeCd > 0) return;
    this.meleeCd = 0.55;
    p.char.playUpper(Math.random() < 0.5 ? 'Punch_Jab' : 'Punch_Cross', { once: true, fade: 0.06, restart: true, speed: 1.4 });
    const fwd = new THREE.Vector3(Math.sin(p.heading), 0, Math.cos(p.heading));
    const peds = (g as any).peds.near(p.pos, 2.2) as Ped[];
    for (const t of peds) {
      const d = t.pos.clone().sub(p.pos); d.y = 0;
      if (d.length() < 1.6 && d.normalize().dot(fwd) > 0.5) {
        setTimeout(() => {
          (g as any).peds.damage(t, 18 + Math.random() * 10, p.pos.clone(), true);
          t.vel.copy(fwd).multiplyScalar(2.5);
          g.events.emit('punch', t);
          g.events.emit('hitMarker');
        }, 180);
        break;
      }
    }
    for (const o of g.actors.list) {
      if (!o.alive) continue;
      const d = o.pos.clone().sub(p.pos); d.y = 0;
      if (d.length() < 1.6 && d.normalize().dot(fwd) > 0.5) { setTimeout(() => { o.hurt(22, true); g.events.emit('hitMarker'); }, 180); break; }
    }
    for (const o of g.police.officers) {
      if (!o.alive) continue;
      const d = o.pos.clone().sub(p.pos); d.y = 0;
      if (d.length() < 1.6 && d.normalize().dot(fwd) > 0.5) { setTimeout(() => g.police.damageOfficer(o, 20, true), 180); break; }
    }
  }
}
