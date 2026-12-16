import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';

export { RAPIER };
(globalThis as any).__RAPIER = RAPIER;
export const G = { WORLD: 0x0001, CHAR: 0x0002, VEH: 0x0004, DEBRIS: 0x0008, PED: 0x0010, SENSOR: 0x0020 };
export const groups = (member: number, filter: number) => (member << 16) | filter;

export interface Owner { kind: 'world' | 'player' | 'ped' | 'cop' | 'npc' | 'vehicle' | 'prop'; ref?: any }

export class Physics {
  world!: RAPIER.World;
  events!: RAPIER.EventQueue;
  owners = new Map<number, Owner>();
  step = 1 / 60;
  acc = 0;
  ready = false;
  contactListeners: ((h1: number, h2: number, started: boolean) => void)[] = [];
  forceListeners: ((h1: number, h2: number, mag: number) => void)[] = [];

  async init() {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = this.step;
    this.events = new RAPIER.EventQueue(true);
    this.ready = true;
  }

  // avança em passo fixo; preStep roda antes de cada sub-passo (controladores de veículo/personagem)
  update(dt: number, preStep: (h: number) => void) {
    this.acc += Math.min(dt, 0.1);
    let n = 0;
    while (this.acc >= this.step && n < 4) {
      preStep(this.step);
      this.world.step(this.events);
      this.events.drainCollisionEvents((a, b, started) => { for (const l of this.contactListeners) l(a, b, started); });
      this.events.drainContactForceEvents(e => { for (const l of this.forceListeners) l(e.collider1(), e.collider2(), e.totalForceMagnitude()); });
      this.acc -= this.step; n++;
    }
    if (n === 4) this.acc = 0;
    return this.acc / this.step; // alpha de interpolação
  }

  setOwner(c: RAPIER.Collider, o: Owner) { this.owners.set(c.handle, o); }
  ownerOf(h: number) { return this.owners.get(h); }

  // Collider estático a partir de malhas THREE (em espaço mundo)
  addStaticMeshes(meshes: THREE.Mesh[], owner: Owner = { kind: 'world' }) {
    const pos: number[] = []; const idx: number[] = [];
    const v = new THREE.Vector3();
    for (const m of meshes) {
      m.updateWorldMatrix(true, false);
      const g = m.geometry; const p = g.attributes.position; const base = pos.length / 3;
      for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); pos.push(v.x, v.y, v.z); }
      if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
      else for (let i = 0; i < p.count; i++) idx.push(base + i);
    }
    if (!idx.length) return null;
    const desc = RAPIER.ColliderDesc.trimesh(new Float32Array(pos), new Uint32Array(idx))
      .setCollisionGroups(groups(G.WORLD, 0xffff)).setFriction(0.9);
    const c = this.world.createCollider(desc);
    this.setOwner(c, owner);
    return c;
  }
  addBox(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, rotY = 0, owner: Owner = { kind: 'world' }) {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
    const d = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz).setRotation(q)
      .setCollisionGroups(groups(G.WORLD, 0xffff)).setFriction(0.8);
    const c = this.world.createCollider(d); this.setOwner(c, owner); return c;
  }
  removeCollider(c: RAPIER.Collider) { this.owners.delete(c.handle); this.world.removeCollider(c, false); }

  ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  raycast(from: THREE.Vector3, dir: THREE.Vector3, max: number, filterGroups = groups(0xffff, 0xffff), exclude?: RAPIER.RigidBody | RAPIER.Collider) {
    this.ray.origin = { x: from.x, y: from.y, z: from.z };
    this.ray.dir = { x: dir.x, y: dir.y, z: dir.z };
    const ex: any = exclude;
    const isBody = ex && typeof ex.numColliders === 'function';
    const hit = this.world.castRayAndGetNormal(this.ray, max, true, undefined, filterGroups,
      ex && !isBody ? ex : undefined, isBody ? ex : undefined);
    if (!hit) return null;
    return { toi: hit.timeOfImpact, normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z), collider: hit.collider,
      point: from.clone().addScaledVector(dir, hit.timeOfImpact), owner: this.ownerOf(hit.collider.handle) };
  }
  // linha de visão livre só contra o mundo estático
  lineOfSight(a: THREE.Vector3, b: THREE.Vector3) {
    const d = b.clone().sub(a); const L = d.length(); d.divideScalar(L);
    return !this.raycast(a, d, L - 0.3, groups(0xffff, G.WORLD));
  }
  groundHeight(x: number, z: number, from = 60) {
    const h = this.raycast(new THREE.Vector3(x, from, z), new THREE.Vector3(0, -1, 0), from + 20, groups(0xffff, G.WORLD));
    return h ? h.point.y : 0;
  }
}
