import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Kit modular (Quaternius Downtown City MegaKit, CC0). Cada módulo é decomposto em
// (geometria, material) em espaço local ancorado: x de 0..largura, y base 0, verso em z=0, frente para +Z.
interface Part { geo: THREE.BufferGeometry; mat: string }
interface Module { name: string; parts: Part[]; size: THREE.Vector3; min: THREE.Vector3 }

export class Kit {
  modules = new Map<string, Module>();
  mats: Record<string, THREE.MeshStandardMaterial> = {};
  nightMats: THREE.MeshStandardMaterial[] = [];

  constructor(root: THREE.Object3D) {
    root.updateMatrixWorld(true);
    for (const child of root.children) {
      const inv = new THREE.Matrix4().copy(child.matrixWorld).invert();
      const parts: Part[] = [];
      const box = new THREE.Box3();
      child.traverse((o: any) => {
        if (!o.isMesh) return;
        const m = o.material as THREE.MeshStandardMaterial;
        m.vertexColors = false; // COLOR_0 do kit é máscara de desgaste, não cor
        this.mats[m.name] = m;
        const g = (o.geometry as THREE.BufferGeometry).clone();
        for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(a)) g.deleteAttribute(a);
        if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        if (!g.attributes.normal) g.computeVertexNormals();
        // desquantiza (meshopt) ANTES de transformar — atributos normalizados int16 saturariam em ±1
        for (const a of ['position', 'normal', 'uv']) {
          const at = g.attributes[a] as THREE.BufferAttribute;
          if (!(at.array instanceof Float32Array) || at.normalized || (at as any).isInterleavedBufferAttribute) {
            const f = new Float32Array(at.count * at.itemSize);
            for (let i = 0; i < at.count; i++) for (let k = 0; k < at.itemSize; k++) f[i * at.itemSize + k] = at.getComponent(i, k);
            g.setAttribute(a, new THREE.BufferAttribute(f, at.itemSize));
          }
        }
        if (g.index && !(g.index.array instanceof Uint32Array)) g.setIndex(new THREE.BufferAttribute(new Uint32Array(g.index.array), 1));
        g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
        g.computeBoundingBox(); box.union(g.boundingBox!);
        parts.push({ geo: g, mat: m.name });
      });
      if (!parts.length) continue;
      const off = new THREE.Matrix4().makeTranslation(-box.min.x, -box.min.y, -box.min.z);
      for (const p of parts) p.geo.applyMatrix4(off);
      const size = box.getSize(new THREE.Vector3());
      this.modules.set(child.name, { name: child.name, parts, size, min: box.min.clone() });
    }
    // o glTF do kit está em 2/3 da escala real: normaliza para módulos de 2 m x 3 m
    const ref = this.modules.get('Brick_Plain_3');
    const S = ref ? 2 / ref.size.x : 1;
    if (Math.abs(S - 1) > 0.01) for (const m of this.modules.values()) {
      const sm = new THREE.Matrix4().makeScale(S, S, S);
      for (const p of m.parts) p.geo.applyMatrix4(sm);
      m.size.multiplyScalar(S); m.min.multiplyScalar(S);
    }
    // materiais: interiores falsos acendem à noite
    for (const [n, m] of Object.entries(this.mats)) {
      m.side = THREE.FrontSide;
      if (n.startsWith('MI_FakeInterior')) {
        m.emissive = new THREE.Color(0xffe2b8); m.emissiveMap = m.map || null; m.emissiveIntensity = 0;
        this.nightMats.push(m);
      }
      if (n === 'MI_Glass') { m.transparent = true; m.opacity = 0.5; m.roughness = 0.04; m.metalness = 0.6; m.color.set(0x1a2228); m.depthWrite = false; m.envMapIntensity = 1.4; }
    }
  }
  has(n: string) { return this.modules.has(n); }
  size(n: string) { return this.modules.get(n)!.size; }
}

// Acumula módulos posicionados e mescla por material.
export class Batch {
  lists = new Map<string, THREE.BufferGeometry[]>();
  tris = 0;
  constructor(private kit: Kit) {}
  place(name: string, m: THREE.Matrix4) {
    const mod = this.kit.modules.get(name); if (!mod) return 0;
    for (const p of mod.parts) {
      const g = p.geo.clone().applyMatrix4(m);
      if (!this.lists.has(p.mat)) this.lists.set(p.mat, []);
      this.lists.get(p.mat)!.push(g);
      this.tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    }
    return mod.size.x;
  }
  addRaw(mat: string, g: THREE.BufferGeometry) {
    if (!this.lists.has(mat)) this.lists.set(mat, []);
    this.lists.get(mat)!.push(g);
  }
  build(extraMats: Record<string, THREE.Material> = {}): THREE.Group {
    const grp = new THREE.Group();
    for (const [mat, geos] of this.lists) {
      const nonIdx = geos.some(g => !g.index);
      const gs = nonIdx ? geos.map(g => g.index ? g.toNonIndexed() : g) : geos;
      const merged = mergeGeometries(gs, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, this.kit.mats[mat] || extraMats[mat]);
      mesh.castShadow = mat !== 'MI_Glass'; mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      grp.add(mesh);
    }
    this.lists.clear();
    return grp;
  }
}

// Estilos de fachada
interface Style { ground: string[]; door: string; upper: string[][]; plain: string; cornice: string; corner: [string, string, string]; roofTrim?: string }
const STYLES: Record<string, Style> = {
  brick: { ground: ['Trim_FirstFloor_Window_001', 'Metal_FirstFloor_Window'], door: 'DoorFrame_Trim', upper: [['Brick_Window_Square_Single'], ['Brick_Window_Square_Single', 'Brick_Plain_3'], ['Brick_Window_Trim_Single', 'Brick_Plain_3'], ['Brick_Window_Square_Single', 'Brick_Window_Square_Single', 'Brick_Plain_3']], plain: 'Brick_Plain_3', cornice: 'Cornice_Brick_Center', corner: ['Brick_CornerColumn_Bottom', 'Brick_CornerColumn_Center', 'Brick_CornerColumn_Top'] },
  metal: { ground: ['Metal_FirstFloor_Window'], door: 'DoorFrame_Metal_Single', upper: [['Metal_FullWindow'], ['Metal_Window_Half'], ['Metal_FullWindow', 'Metal_Plain_3']], plain: 'Metal_Plain_3', cornice: 'Cornice_Metal_Center', corner: ['Metal_Column_Bottom', 'Metal_Column_Center', 'Metal_Column_Top'] },
  trim: { ground: ['Trim_FirstFloor_Window_001'], door: 'DoorFrame_Wooden', upper: [['Trim_Window', 'Trim_Plain_3'], ['Trim_Window', 'Trim_Plain_3', 'Trim_Plain_3']], plain: 'Trim_Plain_3', cornice: 'Cornice_Trim_Center', corner: ['Trim_Column_Bottom', 'Trim_Column_Center', 'Trim_Column_Top'] },
};
const FLOOR_H = 3;

export interface BuildingSpec { x0: number; z0: number; w: number; d: number; floors: number; style: keyof typeof STYLES; seed: number; doorSide: number; fronts?: boolean[]; shopFront?: boolean }

const rnd = (s: number) => { let x = Math.sin(s * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

// Gera um prédio completo (fachadas, cantos, cornija, laje de cobertura) dentro de um Batch.
export function genBuilding(kit: Kit, batch: Batch, b: BuildingSpec, roofMat: string) {
  const st = STYLES[b.style];
  const upperSeq = st.upper[Math.floor(rnd(b.seed) * st.upper.length)];
  const W = b.w, D = b.d, H = b.floors * FLOOR_H;
  // lados: [origem x,z ; direção ao longo ; rotação]
  const sides = [
    { ox: b.x0, oz: b.z0 + D, rot: 0, len: W },            // sul (+Z)
    { ox: b.x0 + W, oz: b.z0 + D, rot: Math.PI / 2, len: D }, // leste (+X)
    { ox: b.x0 + W, oz: b.z0, rot: Math.PI, len: W },       // norte (-Z)
    { ox: b.x0, oz: b.z0, rot: -Math.PI / 2, len: D },      // oeste (-X)
  ];
  const m = new THREE.Matrix4(), r = new THREE.Matrix4();
  sides.forEach((s, si) => {
    const dirX = Math.cos(s.rot), dirZ = -Math.sin(s.rot);
    const n = Math.floor(s.len / 2);
    for (let f = 0; f < b.floors; f++) {
      for (let k = 0; k < n; k++) {
        let mod: string;
        const front = !b.fronts || b.fronts[si];
        if (!front) mod = (f > 0 && (k + f) % 3 === 1) ? upperSeq[0] : st.plain;
        else if (f === 0) mod = (si === b.doorSide && k === Math.floor(n / 2)) ? st.door : st.ground[(k + si) % st.ground.length];
        else mod = upperSeq[k % upperSeq.length];
        if (!kit.has(mod)) mod = st.plain;
        const x = s.ox + dirX * k * 2, z = s.oz + dirZ * k * 2;
        r.makeRotationY(s.rot);
        m.makeTranslation(x, f * FLOOR_H, z).multiply(r);
        batch.place(mod, m);
      }
      // cantos
      const cn = f === 0 ? st.corner[0] : (f === b.floors - 1 ? st.corner[2] : st.corner[1]);
      if (kit.has(cn)) {
        const cs = kit.size(cn);
        // ancoragem no centro do pilar
        const mc = new THREE.Matrix4().makeTranslation(s.ox, f * FLOOR_H, s.oz).multiply(new THREE.Matrix4().makeRotationY(s.rot)).multiply(new THREE.Matrix4().makeTranslation(-cs.x / 2, 0, -cs.z / 2));
        batch.place(cn, mc);
      }
    }
    // cornija no topo
    if (kit.has(st.cornice)) for (let k = 0; k < n; k++) {
      const x = s.ox + dirX * k * 2, z = s.oz + dirZ * k * 2;
      m.makeTranslation(x, H, z).multiply(new THREE.Matrix4().makeRotationY(s.rot)).multiply(new THREE.Matrix4().makeTranslation(0, -0.2, -0.05));
      batch.place(st.cornice, m);
    }
  });
  // laje de cobertura e piso
  const roof = new THREE.BoxGeometry(W, 0.4, D); roof.translate(b.x0 + W / 2, H - 0.25, b.z0 + D / 2);
  for (const a of Object.keys(roof.attributes)) if (!['position', 'normal', 'uv'].includes(a)) roof.deleteAttribute(a);
  const uv = roof.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * W / 4, uv.getY(i) * D / 4);
  batch.addRaw(roofMat, roof);
  // fundo escuro interno (evita ver através de janelas sem interior)
  const core = new THREE.BoxGeometry(W - 0.6, H - 0.6, D - 0.6); core.translate(b.x0 + W / 2, H / 2, b.z0 + D / 2);
  batch.addRaw('core', core);
  // equipamentos de telhado
  const nAc = 1 + Math.floor(rnd(b.seed + 3) * 4);
  for (let i = 0; i < nAc; i++) {
    const ax = b.x0 + 2 + rnd(b.seed + i * 7) * (W - 4), az = b.z0 + 2 + rnd(b.seed + i * 13) * (D - 4);
    m.makeTranslation(ax, H - 0.05, az).multiply(new THREE.Matrix4().makeRotationY(Math.floor(rnd(b.seed + i) * 4) * Math.PI / 2));
    batch.place('Prop_ACUnit', m);
  }
  return H;
}
export const FLOOR_HEIGHT = FLOOR_H;
export const STYLE_NAMES = Object.keys(STYLES) as (keyof typeof STYLES)[];
