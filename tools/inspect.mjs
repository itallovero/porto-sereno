// Uso: node tools/inspect.mjs <arquivo.glb> [--nodes]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const f = process.argv[2];
const doc = await io.read(f);
const r = doc.getRoot();
const sc = r.getDefaultScene() || r.listScenes()[0];
const b = getBounds(sc);
console.log('bbox', b.min.map(v => v.toFixed(2)), b.max.map(v => v.toFixed(2)));
console.log('meshes', r.listMeshes().length, 'mats', r.listMaterials().map(m => m.getName()).join(', '));
console.log('textures', r.listTextures().map(t => `${t.getName()}:${t.getSize()}`).join(' | '));
for (const s of r.listSkins()) console.log('skin joints', s.listJoints().length, s.listJoints().slice(0, 70).map(j => j.getName()).join(','));
console.log('anims', r.listAnimations().map(a => a.getName()).join(', '));
if (process.argv.includes('--nodes')) {
  const walk = (n, d) => { if (d > 6) return; const m = n.getMesh(); let tris = 0; if (m) for (const p of m.listPrimitives()) tris += (p.getIndices()?.getCount() || p.getAttribute('POSITION').getCount()) / 3;
    console.log('  '.repeat(d) + n.getName() + (m ? ` [mesh ${Math.round(tris)}t]` : '') + ` t=${n.getTranslation().map(v => +v.toFixed(2))} s=${n.getScale().map(v => +v.toFixed(3))}`); n.listChildren().forEach(c => walk(c, d + 1)); };
  sc.listChildren().forEach(n => walk(n, 0));
}
