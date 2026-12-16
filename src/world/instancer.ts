import * as THREE from 'three';
import { dequantize } from '../core/assets';

// Converte um modelo em InstancedMesh (um por malha/material) para milhares de cópias baratas.
export class Instanced {
  meshes: THREE.InstancedMesh[] = [];
  group = new THREE.Group();
  matrices: THREE.Matrix4[] = [];
  bbox = new THREE.Box3();
  constructor(src: THREE.Object3D, public name: string, opts: { alphaTest?: number; castShadow?: boolean; scale?: number } = {}) {
    src.updateMatrixWorld(true);
    this.bbox.setFromObject(src);
    if (opts.scale) { this.bbox.min.multiplyScalar(opts.scale); this.bbox.max.multiplyScalar(opts.scale); }
    this.parts = [];
    src.traverse((o: any) => {
      if (!o.isMesh) return;
      const g = dequantize((o.geometry as THREE.BufferGeometry).clone()).applyMatrix4(o.matrixWorld);
      if (opts.scale) g.scale(opts.scale, opts.scale, opts.scale);
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (opts.alphaTest) { m.alphaTest = opts.alphaTest; m.transparent = false; m.side = THREE.DoubleSide; m.depthWrite = true; }
      }
      this.parts.push({ g, m: o.material });
    });
    this.castShadow = opts.castShadow ?? true;
  }
  parts: { g: THREE.BufferGeometry; m: THREE.Material }[];
  castShadow: boolean;
  add(x: number, y: number, z: number, rotY = 0, s = 1) {
    this.matrices.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY), new THREE.Vector3(s, s, s)));
  }
  build() {
    for (const p of this.parts) {
      const im = new THREE.InstancedMesh(p.g, p.m, Math.max(1, this.matrices.length));
      this.matrices.forEach((m, i) => im.setMatrixAt(i, m));
      im.count = this.matrices.length;
      im.castShadow = this.castShadow; im.receiveShadow = true;
      im.computeBoundingSphere();
      im.name = this.name;
      this.meshes.push(im); this.group.add(im);
    }
    return this.group;
  }
}
