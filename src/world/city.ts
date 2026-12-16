import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { loadGLTF, fetchJSON } from '../core/assets';
import { Physics, RAPIER, G, groups } from '../physics/physics';
import { blocks, Block, XL, ZL, NYC, COAST_X, BEACH_X0, BEACH_X1, SEA_X, SIDEWALK, ROAD_W, insideNYC, pois, segs } from './layout';
import { Kit, Batch, genBuilding, STYLE_NAMES, BuildingSpec } from './buildings';
import { makeWorldMats, WorldMats, worldUV } from './materials';
import { Instanced } from './instancer';

const SLAB_H = 0.15;
const rng = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

export interface LampPt { p: THREE.Vector3; dir: THREE.Vector3 }
export interface ParkSpot { x: number; z: number; heading: number }
interface BlockState { b: Block; specs: BuildingSpec[]; detail: THREE.Group | null; shell: THREE.Mesh | null; building: boolean; center: THREE.Vector2; radius: number }

export class City {
  root = new THREE.Group();
  mats!: WorldMats;
  kit!: Kit;
  states: BlockState[] = [];
  lamps: LampPt[] = [];
  parking: ParkSpot[] = [];
  signals: { x: number; z: number; axis: 'x' | 'z' }[] = [];
  pedLoops: THREE.Vector3[][] = [];
  hillMat: THREE.MeshStandardMaterial | null = null;
  water!: THREE.Mesh;
  glowPts!: THREE.Points;
  pools!: THREE.InstancedMesh;
  lights: THREE.PointLight[] = [];
  detailDist = 210;
  private coreMat = new THREE.MeshStandardMaterial({ color: 0x0d0f12, roughness: 1 });
  private buildQueue: BlockState[] = [];
  nightMats: THREE.MeshStandardMaterial[] = [];
  private winPatched = false;
  centro!: THREE.Object3D;
  wetness = 0;

  constructor(private scene: THREE.Scene, private physics: Physics) { scene.add(this.root); }

  async build(progress: (msg: string, f: number) => void) {
    progress('Kit urbano', 0.05);
    const kitG = await loadGLTF('world/megakit.glb');
    this.kit = new Kit(kitG.scene);
    this.nightMats.push(...this.kit.nightMats);
    this.mats = makeWorldMats(this.kit.mats);
    progress('Centro de Porto Sereno', 0.15);
    await this.loadCentro();
    progress('Ruas e calçadas', 0.45);
    this.buildGround();
    this.buildRoads();
    progress('Quarteirões', 0.55);
    this.planBlocks();
    progress('Orla e mar', 0.65);
    this.buildCoast();
    progress('Mobiliário urbano', 0.75);
    await this.buildProps();
    progress('Horizonte', 0.85);
    await this.buildSkyline();
    await this.buildMarina();
    this.buildLights();
  }

  // ---------- Centro (modelo NYC) ----------
  private async loadCentro() {
    const g = await loadGLTF('world/centro.glb');
    const c = g.scene; this.centro = c;
    const col: THREE.Mesh[] = [];
    const skip = /Foliage|Bark|lanes|Decals|Street_Assets|trash_can|WetFloor|firescape|CityGen_Streets|Grass|solar|rooftop_tank|Vent|AC$/i;
    c.traverse((o: any) => {
      if (!o.isMesh) return;
      const m = o.material as THREE.MeshStandardMaterial;
      if (/Foliage/i.test(m.name)) { m.alphaTest = 0.45; m.transparent = false; m.side = THREE.DoubleSide; o.castShadow = true; }
      if (/Glass/i.test(m.name)) { m.transparent = true; m.opacity = 0.55; m.roughness = 0.05; m.metalness = 0.5; m.depthWrite = false; }
      if (/Facade|Facades/i.test(m.name)) { m.emissive = new THREE.Color(0xffd6a0); m.emissiveMap = m.map; m.emissiveIntensity = 0; this.nightMats.push(m); }
      if (/CityGen_Streets/i.test(m.name)) { o.receiveShadow = true; o.castShadow = false; m.roughness = 0.9; }
      if (/lanes/i.test(m.name)) { o.castShadow = false; m.polygonOffset = true; m.polygonOffsetFactor = -2; }
      if (!skip.test(m.name)) col.push(o);
    });
    this.root.add(c);
    this.physics.addStaticMeshes(col);
    // postes e semáforos do Centro (posições extraídas no pipeline de assets)
    try {
      const cp = await fetchJSON('world/centro_props.json');
      for (const p of [...(cp.lamp || []), ...(cp.lamp2 || [])]) this.addLamp(p[0], p[2], 7.6, true);
      for (const p of cp.signal_mast || []) this.signals.push({ x: p[0], z: p[2], axis: 'x' });
    } catch { /* opcional */ }
  }

  // ---------- chão, ruas ----------
  private buildGround() {
    const ex = { x0: XL[0] - 6, x1: COAST_X + 6, z0: ZL[0] - 6, z1: ZL[ZL.length - 1] + 6 };
    // grama/terra ao redor da cidade (sem cobrir a cidade)
    const outer = 1600;
    const rects: [number, number, number, number][] = [
      [-outer, ex.z0 - outer, BEACH_X0, ex.z0], [-outer, ex.z1, BEACH_X0, ex.z1 + outer], [-outer, ex.z0, ex.x0, ex.z1],
    ];
    const geos: THREE.BufferGeometry[] = [];
    for (const [x0, z0, x1, z1] of rects) {
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0, 40, 40); g.rotateX(-Math.PI / 2); g.translate((x0 + x1) / 2, -0.02, (z0 + z1) / 2);
      // colinas suaves ao longe
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i);
        const d = Math.max(ex.x0 - x, x - ex.x1, ex.z0 - z, z - ex.z1, 0);
        // QA: colinas de até ~500 m apareciam como domos lisos acima do skyline — agora ondulações baixas (≤ ~28 m)
        const h = d > 120 ? Math.min(1, Math.pow((d - 120) / 700, 1.3)) * 28 * (0.55 + 0.45 * Math.sin(x * 0.009) * Math.cos(z * 0.007)) : 0;
        p.setY(i, Math.max(-0.02, h) - (x > BEACH_X0 - 4 ? 0.2 : 0));
      }
      g.computeVertexNormals(); geos.push(worldUV(g, 14));
    }
    const ground = new THREE.Mesh(mergeGeometries(geos), this.mats.grass);
    ground.receiveShadow = true; this.root.add(ground);
    this.physics.addStaticMeshes([ground]);
    // colisor base (asfalto) sob toda a cidade
    this.physics.addBox((ex.x0 + ex.x1) / 2, -1, (ex.z0 + ex.z1) / 2, (ex.x1 - ex.x0) / 2, 1, (ex.z1 - ex.z0) / 2);
  }

  private buildRoads() {
    const ex = { x0: XL[0] - 6, x1: COAST_X + 6, z0: ZL[0] - 6, z1: ZL[ZL.length - 1] + 6 };
    const rects: [number, number, number, number][] = [
      [ex.x0, ex.z0, ex.x1, NYC.z0], [ex.x0, NYC.z1, ex.x1, ex.z1], [ex.x0, NYC.z0, NYC.x0, NYC.z1], [NYC.x1, NYC.z0, ex.x1, NYC.z1],
    ];
    const geos = rects.map(([x0, z0, x1, z1]) => {
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0); g.rotateX(-Math.PI / 2); g.translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
      return worldUV(g, 8);
    });
    const road = new THREE.Mesh(mergeGeometries(geos), this.mats.asphalt);
    road.receiveShadow = true; this.root.add(road);

    // sinalização horizontal: linha dupla amarela, bordas brancas, faixas de pedestre
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    const quad = (cx: number, cz: number, w: number, l: number, axis: 'x' | 'z', c: THREE.Color) => {
      const b = pos.length / 3; const y = 0.012;
      const hw = w / 2, hl = l / 2;
      const pts = axis === 'x' ? [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]] : [[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]];
      for (const [dx, dz] of pts) { pos.push(cx + dx, y, cz + dz); col.push(c.r, c.g, c.b); }
      idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
    };
    const yellow = new THREE.Color(0xd9a520), white = new THREE.Color(0xdedbd2);
    for (const s of segs) {
      if (s.inNYC) continue;
      const hw = s.width / 2;
      const [ax, az] = s.a, [bx, bz] = s.b;
      const len = s.axis === 'z' ? bz - az : bx - ax;
      const start = hw + 3, end = len - hw - 3;
      if (end <= start) continue;
      const along = (t: number) => s.axis === 'z' ? [ax, az + t] : [ax + t, az];
      const L = end - start, mid = (start + end) / 2;
      const [mx, mz] = along(mid);
      const off = (d: number): [number, number] => s.axis === 'z' ? [mx + d, mz] : [mx, mz + d];
      // dupla amarela
      quad(...off(-0.12), 0.12, L, s.axis === 'z' ? 'z' : 'x', yellow);
      quad(...off(0.12), 0.12, L, s.axis === 'z' ? 'z' : 'x', yellow);
      // bordas
      quad(...off(-hw + 0.5), 0.15, L, s.axis === 'z' ? 'z' : 'x', white);
      quad(...off(hw - 0.5), 0.15, L, s.axis === 'z' ? 'z' : 'x', white);
      // faixa de pedestres + linha de retenção nas duas pontas
      for (const t of [start - 1.8, end + 1.8]) {
        const [cx, cz] = along(t);
        for (let k = -hw + 0.8; k < hw - 0.5; k += 1.0) {
          if (s.axis === 'z') quad(cx + k, cz, 0.55, 3, 'z', white); else quad(cx, cz + k, 0.55, 3, 'x', white);
        }
      }
      for (const [t, sgn] of [[start + 0.5, 1], [end - 0.5, -1]] as [number, number][]) {
        const [cx, cz] = along(t);
        // retenção só na faixa que chega ao cruzamento (mão direita)
        if (s.axis === 'z') quad(cx + (sgn > 0 ? hw / 2 : -hw / 2), cz, hw - 0.4, 0.4, 'x', white);
        else quad(cx, cz + (sgn > 0 ? -hw / 2 : hw / 2), hw - 0.4, 0.4, 'z', white);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const marks = new THREE.Mesh(g, this.mats.marking); marks.receiveShadow = true; this.root.add(marks);
  }

  // ---------- quarteirões ----------
  private planBlocks() {
    const slabGeos: THREE.BufferGeometry[] = [], grassGeos: THREE.BufferGeometry[] = [], parkGeos: THREE.BufferGeometry[] = [], plazaGeos: THREE.BufferGeometry[] = [];
    for (const b of blocks) {
      // laço de calçada para pedestres (inclusive no Centro)
      const inset = b.nyc ? 1.6 : SIDEWALK / 2;
      const y = b.nyc ? 0.12 : SLAB_H;
      this.pedLoops.push([new THREE.Vector3(b.x0 + inset, y, b.z0 + inset), new THREE.Vector3(b.x1 - inset, y, b.z0 + inset), new THREE.Vector3(b.x1 - inset, y, b.z1 - inset), new THREE.Vector3(b.x0 + inset, y, b.z1 - inset)]);
      if (b.nyc) continue;
      const w = b.x1 - b.x0, d = b.z1 - b.z0;
      const slab = new THREE.BoxGeometry(w, SLAB_H, d); slab.translate((b.x0 + b.x1) / 2, SLAB_H / 2, (b.z0 + b.z1) / 2);
      slabGeos.push(worldUV(slab, 4));
      this.physics.addBox((b.x0 + b.x1) / 2, SLAB_H / 2, (b.z0 + b.z1) / 2, w / 2, SLAB_H / 2, d / 2);
      const ix0 = b.x0 + SIDEWALK, ix1 = b.x1 - SIDEWALK, iz0 = b.z0 + SIDEWALK, iz1 = b.z1 - SIDEWALK;
      const R = rng(b.i * 131 + b.j * 17 + 7);
      const specs: BuildingSpec[] = [];
      if (b.zone === 'parque' || b.special === 'praca') {
        const g = new THREE.PlaneGeometry(ix1 - ix0, iz1 - iz0); g.rotateX(-Math.PI / 2); g.translate((ix0 + ix1) / 2, SLAB_H + 0.01, (iz0 + iz1) / 2);
        (b.special === 'praca' ? plazaGeos : parkGeos).push(worldUV(g, b.special === 'praca' ? 6 : 10));
      } else {
        const floorsFor = () => {
          if (b.zone === 'orla') return 8 + Math.floor(R() * 8);
          if (b.zone === 'residencial') return 3 + Math.floor(R() * 3);
          if (b.zone === 'industrial') return 2 + Math.floor(R() * 2);
          return 4 + Math.floor(R() * 7);
        };
        const style = () => b.zone === 'industrial' ? 'metal' : b.zone === 'orla' ? (R() < 0.6 ? 'metal' : 'trim') : STYLE_NAMES[Math.floor(R() * STYLE_NAMES.length)];
        const D = b.zone === 'orla' ? 16 : b.zone === 'industrial' ? 22 : 12 + Math.floor(R() * 3) * 2;
        const ev = (v: number) => Math.floor(v / 2) * 2;
        // anel de prédios no perímetro, pátio/estacionamento no meio
        const row = (x0: number, x1: number, z0: number, depth: number, frontSide: number, edgeL: boolean, edgeR: boolean) => {
          let x = x0;
          while (x1 - x > 10) {
            let wd = ev(Math.min(x1 - x, 12 + R() * (b.zone === 'orla' ? 10 : 16)));
            if (x1 - x - wd < 10) wd = ev(x1 - x);
            const gap = R() < 0.25 ? 4 : 0;
            const fronts = [false, false, false, false]; fronts[frontSide] = true;
            if (edgeL && x === x0) fronts[3] = true;
            if (edgeR && x + wd >= x1 - 1) fronts[1] = true;
            specs.push({ x0: x, z0, w: wd, d: depth, floors: floorsFor(), style: style() as any, seed: b.i * 1000 + b.j * 50 + specs.length, doorSide: frontSide, fronts });
            x += wd + gap;
          }
        };
        const depth = ev(Math.min(D, (iz1 - iz0) / 2 - 4));
        row(ix0, ix1, iz0, depth, 2, true, true);                 // lado norte, frente -Z
        row(ix0, ix1, iz1 - depth, depth, 0, true, true);         // lado sul, frente +Z
        // laterais leste/oeste (frente ±X) — como faixas em z
        const side = (x0: number, frontSide: number) => {
          let z = iz0 + depth + 4; const zEnd = iz1 - depth - 4;
          while (zEnd - z > 10) {
            let dd = ev(Math.min(zEnd - z, 12 + R() * 14));
            if (zEnd - z - dd < 10) dd = ev(zEnd - z);
            const fronts = [false, false, false, false]; fronts[frontSide] = true;
            const w = ev(Math.min(depth, (ix1 - ix0) / 2 - 6));
            specs.push({ x0: frontSide === 1 ? ix1 - w : x0, z0: z, w, d: dd, floors: floorsFor(), style: style() as any, seed: b.i * 1000 + b.j * 50 + specs.length, doorSide: frontSide, fronts });
            z += dd + (R() < 0.3 ? 6 : 0);
          }
        };
        side(ix0, 3); side(ix1, 1);
        // pátio central: estacionamento
        const px0 = ix0 + depth + 3, px1 = ix1 - depth - 3, pz0 = iz0 + depth + 3, pz1 = iz1 - depth - 3;
        if (px1 - px0 > 8 && pz1 - pz0 > 8) {
          for (let x = px0 + 2; x < px1 - 2; x += 3) if (R() < 0.45) this.parking.push({ x, z: pz0 + 3, heading: 0 });
          for (let x = px0 + 2; x < px1 - 2; x += 3) if (R() < 0.45) this.parking.push({ x, z: pz1 - 3, heading: Math.PI });
        }
      }
      for (const s of specs) {
        const h = s.floors * 3;
        this.physics.addBox(s.x0 + s.w / 2, h / 2, s.z0 + s.d / 2, s.w / 2 + 0.25, h / 2, s.d / 2 + 0.25);
      }
      this.states.push({ b, specs, detail: null, shell: null, building: false, center: new THREE.Vector2((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2), radius: Math.hypot(w, d) / 2 });
    }
    const add = (geos: THREE.BufferGeometry[], mat: THREE.Material) => { if (!geos.length) return; const m = new THREE.Mesh(mergeGeometries(geos), mat); m.receiveShadow = true; this.root.add(m); };
    add(slabGeos, this.mats.sidewalk); add(parkGeos, this.mats.grass); add(plazaGeos, this.mats.promenade);
    // cascas LOD
    for (const st of this.states) this.makeShell(st);
    // vagas junto ao meio-fio nas ruas geradas
    for (const s of segs) {
      if (s.inNYC) continue;
      const hw = s.width / 2;
      const len = s.axis === 'z' ? s.b[1] - s.a[1] : s.b[0] - s.a[0];
      for (let t = hw + 14; t < len - hw - 14; t += 18) {
        if (Math.random() < 0.55) continue;
        const side = Math.random() < 0.5 ? 1 : -1;
        if (s.axis === 'z') this.parking.push({ x: s.a[0] + side * (hw - 1.3), z: s.a[1] + t, heading: side > 0 ? 0 : Math.PI });
        else this.parking.push({ x: s.a[0] + t, z: s.a[1] + side * (hw - 1.3), heading: side > 0 ? -Math.PI / 2 : Math.PI / 2 });
      }
    }
  }

  private makeShell(st: BlockState) {
    if (!st.specs.length) return;
    const geos = st.specs.map(s => {
      const h = s.floors * 3;
      const g = new THREE.BoxGeometry(s.w, h, s.d); g.translate(s.x0 + s.w / 2, h / 2, s.z0 + s.d / 2);
      const uv = g.attributes.uv as THREE.BufferAttribute; const n = g.attributes.normal as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        const horiz = Math.abs(n.getX(i)) > 0.5 ? s.d : s.w;
        if (Math.abs(n.getY(i)) > 0.5) uv.setXY(i, 0, 0); else uv.setXY(i, uv.getX(i) * horiz / 8, uv.getY(i) * s.floors / 4);
      }
      return g;
    });
    const m = new THREE.Mesh(mergeGeometries(geos), this.mats.shell[(st.b.i + st.b.j) % this.mats.shell.length]);
    m.castShadow = true; m.receiveShadow = true;
    st.shell = m; this.root.add(m);
  }

  private buildDetail(st: BlockState) {
    const batch = new Batch(this.kit);
    for (const s of st.specs) genBuilding(this.kit, batch, s, 'roof');
    const g = batch.build({ roof: this.mats.roof, core: this.coreMat });
    st.detail = g; this.root.add(g);
  }

  // streaming de detalhe por distância da câmera
  update(cam: THREE.Vector3, dt: number, night: number) {
    this.boatT += dt;
    for (const bt of this.boats) { bt.o.position.y = bt.y + Math.sin(this.boatT * 0.9 + bt.ph) * 0.12; bt.o.rotation.z = Math.sin(this.boatT * 0.7 + bt.ph) * 0.025; bt.o.rotation.x = Math.cos(this.boatT * 0.6 + bt.ph) * 0.02; }
    const p = new THREE.Vector2(cam.x, cam.z);
    for (const st of this.states) {
      if (!st.specs.length) continue;
      const d = p.distanceTo(st.center) - st.radius;
      const want = d < this.detailDist;
      if (want && !st.detail && !st.building && !this.buildQueue.includes(st)) this.buildQueue.push(st);
      if (!want && st.detail && d > this.detailDist + 60) {
        st.detail.traverse((o: any) => o.isMesh && o.geometry.dispose());
        this.root.remove(st.detail); st.detail = null;
      }
      if (st.shell) st.shell.visible = !st.detail;
    }
    // constrói o mais próximo primeiro, um por quadro
    if (this.buildQueue.length) {
      this.buildQueue.sort((a, b) => p.distanceTo(a.center) - p.distanceTo(b.center));
      const st = this.buildQueue.shift()!;
      if (p.distanceTo(st.center) - st.radius < this.detailDist + 30) this.buildDetail(st);
    }
    // água
    const wn = this.mats.waterNormal; wn.offset.x += dt * 0.006; wn.offset.y += dt * 0.004;
    // luzes noturnas
    if (!this.winPatched) { this.winPatched = true; for (const m of this.nightMats) patchWindows(m); }
    for (const m of this.nightMats) m.emissiveIntensity = night * (m.name.startsWith('MI_') ? 1.25 : 0.55);
    for (const m of this.mats.shell) m.emissiveIntensity = night * 1.4;
    (this.glowPts.material as THREE.PointsMaterial).opacity = night;
    this.mats.lightPool.opacity = night * 0.55;
    // superfícies molhadas
    const wet = this.wetness;
    this.mats.asphalt.roughness = 1 - wet * 0.7; this.mats.asphalt.color.setScalar(0.42 - wet * 0.18);
    this.mats.sidewalk.roughness = 1 - wet * 0.55;
    this.updateLights(cam, night);
  }
  buildAll() { for (const st of this.states) if (!st.detail && st.specs.length) this.buildDetail(st); }

  // ---------- orla ----------
  private buildCoast() {
    const zA = ZL[0] - 300, zB = ZL[ZL.length - 1] + 300;
    // calçadão
    const prom = new THREE.BoxGeometry(BEACH_X0 - (COAST_X + ROAD_W / 2), SLAB_H, zB - zA);
    prom.translate((BEACH_X0 + COAST_X + ROAD_W / 2) / 2, SLAB_H / 2, (zA + zB) / 2);
    const pm = new THREE.Mesh(worldUV(prom, 6), this.mats.promenade); pm.receiveShadow = true; this.root.add(pm);
    this.physics.addBox((BEACH_X0 + COAST_X + ROAD_W / 2) / 2, SLAB_H / 2, (zA + zB) / 2, (BEACH_X0 - COAST_X - ROAD_W / 2) / 2, SLAB_H / 2, (zB - zA) / 2);
    // estende a avenida beira-mar
    const av = new THREE.PlaneGeometry(ROAD_W, zB - zA); av.rotateX(-Math.PI / 2); av.translate(COAST_X, -0.005, (zA + zB) / 2);
    const avm = new THREE.Mesh(worldUV(av, 8), this.mats.asphalt); avm.receiveShadow = true; this.root.add(avm);
    // areia inclinada até o mar
    const sand = new THREE.PlaneGeometry(BEACH_X1 + 60 - BEACH_X0, zB - zA, 30, 60); sand.rotateX(-Math.PI / 2);
    sand.translate((BEACH_X0 + BEACH_X1 + 60) / 2, 0, (zA + zB) / 2);
    const sp = sand.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const x = sp.getX(i), z = sp.getZ(i);
      const t = (x - BEACH_X0) / (BEACH_X1 - BEACH_X0);
      let y = t < 1 ? 0.1 - t * 0.8 + Math.sin(z * 0.05) * 0.08 * t : -0.7 - (x - BEACH_X1) * 0.12;
      sp.setY(i, y);
    }
    sand.computeVertexNormals();
    const sm = new THREE.Mesh(worldUV(sand, 9), this.mats.sand); sm.receiveShadow = true; this.root.add(sm);
    this.physics.addStaticMeshes([sm]);
    // fundo do mar
    const bed = new THREE.PlaneGeometry(4000, 4000); bed.rotateX(-Math.PI / 2); bed.translate(BEACH_X1 + 60 + 2000, -8, 0);
    this.physics.addBox(BEACH_X1 + 2060, -9, 0, 2000, 1, 2000);
    // mar
    const sea = new THREE.PlaneGeometry(6000, 6000, 1, 1); sea.rotateX(-Math.PI / 2); sea.translate(SEA_X + 2900, -0.35, 0);
    const uv = sea.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 300, uv.getY(i) * 300);
    this.water = new THREE.Mesh(sea, this.mats.water); this.water.receiveShadow = true; this.root.add(this.water);
    // píer da marina
    const mar = pois.find(p => p.id === 'marina')!;
    const pier = new THREE.BoxGeometry(70, 0.5, 5); pier.translate(mar.x + 20, 0.2, mar.z);
    const pier2 = new THREE.BoxGeometry(5, 0.5, 40); pier2.translate(mar.x + 40, 0.2, mar.z);
    const pg = mergeGeometries([worldUV(pier, 3), worldUV(pier2, 3)]);
    const pierM = new THREE.Mesh(pg, this.mats.wood); pierM.castShadow = true; pierM.receiveShadow = true; this.root.add(pierM);
    this.physics.addBox(mar.x + 20, 0.2, mar.z, 35, 0.25, 2.5); this.physics.addBox(mar.x + 40, 0.2, mar.z, 2.5, 0.25, 20);
    // estacas
    const posts: THREE.BufferGeometry[] = [];
    for (let x = mar.x - 12; x <= mar.x + 54; x += 6) for (const dz of [-2.4, 2.4]) { const c = new THREE.CylinderGeometry(0.18, 0.2, 4, 8); c.translate(x, -1.6, mar.z + dz); posts.push(c); }
    const pm2 = new THREE.Mesh(mergeGeometries(posts), this.mats.wood); this.root.add(pm2);
  }

  // ---------- props ----------
  private async buildProps() {
    const [lamp, tree, palm, bench, trash, mast, bus] = await Promise.all(
      ['props/lamp.glb', 'props/tree.glb', 'props/palm.glb', 'props/bench.glb', 'props/trash.glb', 'props/signal_mast.glb', 'props/bus_stop.glb'].map(p => loadGLTF(p)));
    const L = new Instanced(lamp.scene, 'lamp');
    const T = new Instanced(tree.scene, 'tree', { alphaTest: 0.45 });
    const P = new Instanced(palm.scene, 'palm', { alphaTest: 0.4, scale: 0.34 });
    const B = new Instanced(bench.scene, 'bench');
    const Tr = new Instanced(trash.scene, 'trash');
    const M = new Instanced(mast.scene, 'mast');
    const BS = new Instanced(bus.scene, 'busstop');
    const R = rng(99);
    const colliderPole = (x: number, z: number, r = 0.18, h = 4) => {
      const d = RAPIER.ColliderDesc.cylinder(h / 2, r).setTranslation(x, h / 2, z).setCollisionGroups(groups(G.WORLD, 0xffff));
      this.physics.setOwner(this.physics.world.createCollider(d), { kind: 'prop' });
    };
    const lampH = L.bbox.max.y;
    for (const st of this.states) {
      const b = st.b;
      const e = 0.6; // distância do meio-fio
      // postes em ambos os eixos, voltados para a rua
      const sides: [number, number, number, number, number][] = [
        [b.x0 + 4, b.z0 + e, b.x1 - 4, b.z0 + e, Math.PI],  // norte: rua em -Z
        [b.x0 + 4, b.z1 - e, b.x1 - 4, b.z1 - e, 0],        // sul
        [b.x0 + e, b.z0 + 4, b.x0 + e, b.z1 - 4, -Math.PI / 2],
        [b.x1 - e, b.z0 + 4, b.x1 - e, b.z1 - 4, Math.PI / 2],
      ];
      for (const [x0, z0, x1, z1, rot] of sides) {
        const len = Math.hypot(x1 - x0, z1 - z0); const n = Math.max(1, Math.floor(len / 26));
        for (let k = 0; k <= n; k++) {
          const t = k / n; const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
          L.add(x, SLAB_H, z, rot); colliderPole(x, z);
          this.addLamp(x + Math.sin(rot) * 1.8, z + Math.cos(rot) * 1.8, lampH + SLAB_H - 0.3, false);
          // árvores intercaladas
          if (k < n && (b.zone === 'residencial' || b.zone === 'orla' || b.zone === 'comercial' && R() < 0.4)) {
            const tx = x0 + (x1 - x0) * (t + 0.5 / n), tz = z0 + (z1 - z0) * (t + 0.5 / n);
            const ix = tx - Math.sin(rot) * 0.6, iz = tz - Math.cos(rot) * 0.6;
            if (b.zone === 'orla') P.add(ix, SLAB_H, iz, R() * 6.28, 0.8 + R() * 0.3); else T.add(ix, SLAB_H, iz, R() * 6.28, 0.6 + R() * 0.25);
            colliderPole(ix, iz, 0.25);
          } else if (k < n && R() < 0.35) {
            const tx = x0 + (x1 - x0) * (t + 0.5 / n), tz = z0 + (z1 - z0) * (t + 0.5 / n);
            if (R() < 0.6) B.add(tx - Math.sin(rot) * 1.4, SLAB_H, tz - Math.cos(rot) * 1.4, rot + Math.PI);
            else Tr.add(tx, SLAB_H, tz, R() * 6.28);
          }
        }
      }
      if (b.zone === 'parque' || b.special === 'praca') {
        for (let i = 0; i < (b.special === 'praca' ? 14 : 40); i++) {
          const x = b.x0 + 8 + R() * (b.x1 - b.x0 - 16), z = b.z0 + 8 + R() * (b.z1 - b.z0 - 16);
          T.add(x, SLAB_H, z, R() * 6.28, 0.7 + R() * 0.5); colliderPole(x, z, 0.3);
        }
        for (let i = 0; i < 10; i++) B.add(b.x0 + 10 + R() * (b.x1 - b.x0 - 20), SLAB_H, b.z0 + 10 + R() * (b.z1 - b.z0 - 20), R() * 6.28);
      }
      // pontos de ônibus em alguns quarteirões
      if (st.specs.length && R() < 0.3) BS.add((b.x0 + b.x1) / 2, SLAB_H, b.z1 - 1.6, Math.PI);
    }
    // palmeiras no calçadão
    for (let z = ZL[0] - 200; z < ZL[ZL.length - 1] + 200; z += 16) { P.add(BEACH_X0 - 2, SLAB_H, z + R() * 4, R() * 6.28, 0.85 + R() * 0.35); colliderPole(BEACH_X0 - 2, z, 0.3); }
    for (let z = ZL[0] - 200; z < ZL[ZL.length - 1] + 200; z += 40) this.addLamp(COAST_X + ROAD_W / 2 + 1.2, z, 7.5, false), L.add(COAST_X + ROAD_W / 2 + 0.6, SLAB_H, z, Math.PI / 2);
    // semáforos nos cruzamentos gerados
    for (let i = 0; i < XL.length; i++) for (let j = 0; j < ZL.length; j++) {
      const x = XL[i], z = ZL[j];
      if (insideNYC(x, z, 1)) continue;
      const hw = ROAD_W / 2 + 0.8;
      M.add(x + hw, SLAB_H, z + hw, 0); M.add(x - hw, SLAB_H, z - hw, Math.PI);
      colliderPole(x + hw, z + hw, 0.2); colliderPole(x - hw, z - hw, 0.2);
      this.signals.push({ x, z, axis: 'x' });
    }
    for (const I of [L, T, P, B, Tr, M, BS]) this.root.add(I.build());
  }

  // barcos ancorados na baía, em frente à Marina Sereno (cenário; boiam com as ondas)
  boats: { o: THREE.Object3D; y: number; ph: number }[] = []; private boatT = 0;
  private async buildMarina() {
    const spots: [string, number, number, number, number][] = [
      ['props/yacht_a.glb', 268, -152, 0.3, 17], ['props/yacht_b.glb', 292, -96, -0.5, 24],
      ['props/zodiac.glb', 247, -124, 1.2, 4.6], ['props/jetski.glb', 244, -134, 2.1, 3.2], ['props/jetski.glb', 246, -138, 1.7, 3.2],
    ];
    for (const [f, x, z, rot, len] of spots) {
      try {
        const o = (await loadGLTF(f)).scene.clone(true);
        const bb = new THREE.Box3().setFromObject(o), sz = bb.getSize(new THREE.Vector3());
        o.scale.setScalar(len / Math.max(sz.x, sz.z));
        const holder = new THREE.Group(); holder.add(o);
        const b2 = new THREE.Box3().setFromObject(o), c = b2.getCenter(new THREE.Vector3());
        // linha d'água a ~30% da altura do casco
        o.position.set(-c.x, -b2.min.y - (b2.max.y - b2.min.y) * 0.18, -c.z);
        holder.position.set(x, -0.35, z); holder.rotation.y = rot;
        o.traverse((m: any) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
        this.root.add(holder); this.boats.push({ o: holder, y: -0.35, ph: x * 0.37 + z });
      } catch { /* opcional */ }
    }
  }
  private async buildSkyline() {
    try {
      const g = await loadGLTF('world/skyline.glb');
      const s = g.scene; s.scale.setScalar(13); s.rotation.y = -Math.PI / 2;
      const bb = new THREE.Box3().setFromObject(s);
      s.position.set(1700 - (bb.min.x + bb.max.x) / 2, -bb.min.y - 2, -(bb.min.z + bb.max.z) / 2 - 200);
      s.traverse((o: any) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; const m = o.material; if (m.emissive) { m.emissive.set(0xffd6a0); m.emissiveMap = m.map; m.emissiveIntensity = 0; this.nightMats.push(m); } } });
      this.root.add(s);
    } catch { /* opcional */ }
    // morro na baía
    const hill = new THREE.SphereGeometry(140, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2);
    const hp = hill.attributes.position;
    for (let i = 0; i < hp.count; i++) { const x = hp.getX(i), y = hp.getY(i), z = hp.getZ(i); const n = 1 + 0.12 * Math.sin(x * 0.05) * Math.cos(z * 0.06); hp.setXYZ(i, x * n, y * 1.9 * n, z * n * 0.8); }
    hill.computeVertexNormals();
    // a ~1 km a neblina linear satura; usa perspectiva aérea fixa (verde azulado) sem neblina
    const hm = new THREE.Mesh(worldUV(hill, 30), new THREE.MeshStandardMaterial({ map: this.mats.grass.map, color: 0x4f6a66, roughness: 1, fog: false }));
    this.hillMat = hm.material as THREE.MeshStandardMaterial;
    hm.position.set(820, -6, -520); void hm; // QA: o domo liso lia como uma bolha salmão no horizonte — removido da cena
  }

  // ---------- iluminação pública ----------
  addLamp(x: number, z: number, h: number, fromCentro: boolean) {
    this.lamps.push({ p: new THREE.Vector3(x, h, z), dir: new THREE.Vector3(0, -1, 0) });
  }
  private buildLights() {
    const n = this.lamps.length;
    const pos = new Float32Array(n * 3);
    this.lamps.forEach((l, i) => pos.set([l.p.x, l.p.y - 0.2, l.p.z], i * 3));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.glowPts = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.25, map: this.mats.glow.map, color: 0xffd9a8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true }));
    this.glowPts.frustumCulled = false;
    this.root.add(this.glowPts);
    const pg = new THREE.PlaneGeometry(1, 1); pg.rotateX(-Math.PI / 2);
    this.pools = new THREE.InstancedMesh(pg, this.mats.lightPool, n);
    const m = new THREE.Matrix4();
    this.lamps.forEach((l, i) => { m.makeScale(13, 1, 13).setPosition(l.p.x, (insideNYC(l.p.x, l.p.z) ? 0.13 : SLAB_H) + 0.03, l.p.z); this.pools.setMatrixAt(i, m); });
    this.pools.frustumCulled = false; this.pools.renderOrder = 2;
    this.root.add(this.pools);
  }
  setLampLights(count: number) {
    for (const l of this.lights) { this.root.remove(l); l.dispose(); }
    this.lights = [];
    for (let i = 0; i < count; i++) { const l = new THREE.PointLight(0xffc98a, 0, 24, 1.6); l.castShadow = false; this.lights.push(l); this.root.add(l); }
  }
  private lightTimer = 0;
  indoorLights: THREE.Vector3[] | null = null;
  private updateLights(cam: THREE.Vector3, night: number) {
    if (!this.lights.length) return;
    if (this.indoorLights) {
      // interior: as mesmas luzes viram luminárias de teto (nº de luzes constante = sem recompilar shaders)
      this.lights.forEach((L, i) => { const p = this.indoorLights![i]; if (p) { L.position.copy(p); L.intensity = 7; L.distance = 10; L.color.set(0xffe6c8); } else L.intensity = 0; });
      this.lightTimer = 0; return;
    }
    if (this.lights[0].distance !== 24) for (const L of this.lights) { L.distance = 24; L.color.set(0xffc98a); }
    if (--this.lightTimer <= 0) {
      this.lightTimer = 20;
      const sorted = this.lamps.map(l => ({ l, d: l.p.distanceToSquared(cam) })).sort((a, b) => a.d - b.d);
      this.lights.forEach((L, i) => { const s = sorted[i]; if (s) L.position.copy(s.l.p).y -= 0.5; });
    }
    for (const L of this.lights) L.intensity = night * 60;
  }
}

// Janelas acesas à noite com variação por "célula" de fachada (≈ uma janela/andar): ~45% acesas,
// brilho e temperatura de cor variados. Um único programa de shader compartilhado (chave fixa).
function patchWindows(m: THREE.MeshStandardMaterial) {
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWinPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n  vWinPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vWinPos;
float winHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  {
    vec3 cell = floor(vec3(vWinPos.x / 2.6, vWinPos.y / 3.3, vWinPos.z / 2.6));
    float h = winHash(cell), h2 = winHash(cell + 17.0);
    float lit = step(0.55, h) * (0.45 + 0.75 * h2);
    vec3 tint = mix(vec3(1.0, 0.86, 0.66), vec3(0.78, 0.88, 1.0), step(0.7, h2));
    totalEmissiveRadiance *= lit * tint;
  }`);
  };
  m.customProgramCacheKey = () => 'win-v1';
  m.needsUpdate = true;
}
