import * as THREE from 'three';
import { GLTFLoader, GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

// Caminhos relativos ao BASE_URL: funciona na raiz e em subdiretórios (GitHub Pages).
export const assetUrl = (p: string) => `${import.meta.env.BASE_URL}assets/${p}`;

export const manager = new THREE.LoadingManager();
const loader = new GLTFLoader(manager);
loader.setMeshoptDecoder(MeshoptDecoder);

const cache = new Map<string, Promise<GLTF>>();
const bytes = { loaded: 0, total: 0 };
const progress = new Map<string, { l: number; t: number }>();
export const loadStats = { files: 0, bytes: 0 };

export function loadGLTF(path: string, onProgress?: (f: number) => void): Promise<GLTF> {
  if (!cache.has(path)) {
    cache.set(path, new Promise((res, rej) => {
      loader.load(assetUrl(path), g => { fixMaterials(g.scene); loadStats.files++; res(g); },
        e => { progress.set(path, { l: e.loaded, t: e.total || e.loaded }); onProgress?.(e.total ? e.loaded / e.total : 0); },
        err => { console.error('Falha ao carregar', path, err); rej(err); });
    }));
  }
  return cache.get(path)!;
}
export function totalProgress() {
  let l = 0, t = 0;
  progress.forEach(p => { l += p.l; t += p.t; });
  return { l, t };
}

// Ajustes globais de material: sombras, transmissão cara -> transparência, vertex colors de máscara.
export function fixMaterials(root: THREE.Object3D, opts: { noVertexColors?: boolean } = {}) {
  root.traverse((o: any) => {
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      if (m.transmission > 0) { m.transmission = 0; m.transparent = true; m.opacity = Math.min(m.opacity, 0.35); m.depthWrite = false; m.roughness = 0.05; m.metalness = 0.1; }
      if (opts.noVertexColors) m.vertexColors = false;
      if (m.map) m.map.anisotropy = 8;
    }
  });
}

export function cloneSkinned<T extends THREE.Object3D>(o: T): T { return SkeletonUtils.clone(o) as T; }

export async function fetchJSON(p: string) { const r = await fetch(assetUrl(p)); return r.json(); }

// Converte atributos quantizados (meshopt/KHR_mesh_quantization) para Float32, permitindo transformar e mesclar
// geometrias sem saturar valores normalizados.
export function dequantize(g: THREE.BufferGeometry) {
  for (const name of Object.keys(g.attributes)) {
    const at = g.attributes[name] as any;
    if (at.isInterleavedBufferAttribute || !(at.array instanceof Float32Array) || at.normalized) {
      const f = new Float32Array(at.count * at.itemSize);
      for (let i = 0; i < at.count; i++) for (let k = 0; k < at.itemSize; k++) f[i * at.itemSize + k] = at.getComponent(i, k);
      g.setAttribute(name, new THREE.BufferAttribute(f, at.itemSize));
    }
  }
  return g;
}
