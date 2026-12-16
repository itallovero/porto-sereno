// Rasteriza triângulos de materiais de rua/calçada (vista de cima) para descobrir o traçado viário.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import fs from 'node:fs';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [,, file, outJson, cell = '1'] = process.argv;
const C = +cell;
const doc = await io.read(file);
const root = doc.getRoot();
function worldMatrix(node) { return node.getWorldMatrix(); }
const mats = {};
const tris = {}; // material -> list of [x,z] triangles
let mnx = 1e9, mnz = 1e9, mxx = -1e9, mxz = -1e9;
for (const node of root.listNodes()) {
  const mesh = node.getMesh(); if (!mesh) continue;
  const M = worldMatrix(node);
  for (const p of mesh.listPrimitives()) {
    const name = p.getMaterial()?.getName() || '?';
    const pos = p.getAttribute('POSITION'); const idx = p.getIndices();
    const n = idx ? idx.getCount() : pos.getCount();
    const arr = tris[name] || (tris[name] = []);
    const v = [0,0,0];
    const get = i => { pos.getElement(i, v); const x = M[0]*v[0]+M[4]*v[1]+M[8]*v[2]+M[12]; const y = M[1]*v[0]+M[5]*v[1]+M[9]*v[2]+M[13]; const z = M[2]*v[0]+M[6]*v[1]+M[10]*v[2]+M[14]; return [x,y,z]; };
    for (let t = 0; t < n; t += 3) {
      const a = get(idx ? idx.getScalar(t) : t), b = get(idx ? idx.getScalar(t+1) : t+1), c = get(idx ? idx.getScalar(t+2) : t+2);
      arr.push([a,b,c]);
      for (const q of [a,b,c]) { mnx = Math.min(mnx,q[0]); mxx = Math.max(mxx,q[0]); mnz = Math.min(mnz,q[2]); mxz = Math.max(mxz,q[2]); }
    }
  }
}
const W = Math.ceil((mxx-mnx)/C), H = Math.ceil((mxz-mnz)/C);
function raster(names) {
  const g = new Uint8Array(W*H);
  for (const nm of names) for (const [a,b,c] of (tris[nm]||[])) {
    const x0 = Math.floor((Math.min(a[0],b[0],c[0])-mnx)/C), x1 = Math.ceil((Math.max(a[0],b[0],c[0])-mnx)/C);
    const z0 = Math.floor((Math.min(a[2],b[2],c[2])-mnz)/C), z1 = Math.ceil((Math.max(a[2],b[2],c[2])-mnz)/C);
    for (let gz = Math.max(0,z0); gz < Math.min(H,z1); gz++) for (let gx = Math.max(0,x0); gx < Math.min(W,x1); gx++) {
      const px = mnx + (gx+0.5)*C, pz = mnz + (gz+0.5)*C;
      const d1 = (px-b[0])*(a[2]-b[2])-(a[0]-b[0])*(pz-b[2]), d2 = (px-c[0])*(b[2]-c[2])-(b[0]-c[0])*(pz-c[2]), d3 = (px-a[0])*(c[2]-a[2])-(c[0]-a[0])*(pz-a[2]);
      const neg = d1<0||d2<0||d3<0, pos = d1>0||d2>0||d3>0;
      if (!(neg && pos)) g[gz*W+gx] = 1;
    }
  }
  return g;
}
const summary = Object.fromEntries(Object.entries(tris).map(([k,v]) => [k, v.length]));
console.log(JSON.stringify({bounds:[mnx,mnz,mxx,mxz], W, H}), JSON.stringify(summary).slice(0,1500));
const streets = raster(Object.keys(tris).filter(n => /Streets|lanes/i.test(n)));
const walks = raster(Object.keys(tris).filter(n => /side_walks|Curb/i.test(n)));
// perfis: fração de rua por coluna/linha
const colProf = [], rowProf = [];
for (let x = 0; x < W; x++) { let s = 0; for (let z = 0; z < H; z++) s += streets[z*W+x]; colProf.push(+(s/H).toFixed(2)); }
for (let z = 0; z < H; z++) { let s = 0; for (let x = 0; x < W; x++) s += streets[z*W+x]; rowProf.push(+(s/W).toFixed(2)); }
fs.writeFileSync(outJson, JSON.stringify({bounds:[mnx,mnz,mxx,mxz], cell:C, W, H, colProf, rowProf, streets: Buffer.from(streets).toString('base64'), walks: Buffer.from(walks).toString('base64')}));
const runs = (prof, base) => { const r = []; let s = -1; prof.forEach((v,i) => { if (v > 0.6 && s < 0) s = i; if ((v <= 0.6 || i === prof.length-1) && s >= 0) { r.push([+(base + s*C).toFixed(1), +(base + i*C).toFixed(1)]); s = -1; } }); return r; };
console.log('X street bands', JSON.stringify(runs(colProf, mnx)));
console.log('Z street bands', JSON.stringify(runs(rowProf, mnz)));
