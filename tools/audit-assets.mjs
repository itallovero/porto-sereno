// Auditoria recursiva da pasta "assets 3D game": gera tools/out/asset-audit.json
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/functions';
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve('assets 3D game');
const OUT = path.resolve('tools/out');
fs.mkdirSync(OUT, { recursive: true });

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const files = fs.readdirSync(SRC, { recursive: true }).map(f => path.join(SRC, f)).filter(f => fs.statSync(f).isFile());
const results = [];

for (const file of files) {
  const rel = path.relative(SRC, file);
  const size = fs.statSync(file).size;
  const entry = { file: rel, bytes: size, mb: +(size / 1048576).toFixed(1) };
  if (!/\.(glb|gltf)$/i.test(file)) { entry.status = 'nao-gltf/incompleto'; results.push(entry); continue; }
  try {
    const doc = await io.read(file);
    const root = doc.getRoot();
    const asset = root.getAsset();
    let tris = 0, prims = 0;
    for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) {
      prims++;
      const idx = p.getIndices();
      const pos = p.getAttribute('POSITION');
      const mode = p.getMode();
      if (mode === 4) tris += (idx ? idx.getCount() : pos.getCount()) / 3;
    }
    const tex = root.listTextures().map(t => {
      const s = t.getSize();
      return { name: t.getName(), mime: t.getMimeType(), w: s?.[0], h: s?.[1], kb: Math.round((t.getImage()?.byteLength || 0) / 1024) };
    });
    const scene = root.getDefaultScene() || root.listScenes()[0];
    const b = scene ? getBounds(scene) : null;
    entry.status = 'ok';
    entry.generator = asset.generator;
    entry.extras = asset.extras || null; // Sketchfab grava autor/licença aqui
    entry.copyright = asset.copyright || null;
    entry.meshes = root.listMeshes().length;
    entry.nodes = root.listNodes().length;
    entry.primitives = prims;
    entry.triangles = Math.round(tris);
    entry.materials = root.listMaterials().map(m => m.getName());
    entry.textures = tex.length;
    entry.textureMB = +(tex.reduce((a, t) => a + t.kb, 0) / 1024).toFixed(1);
    entry.maxTexture = tex.reduce((a, t) => Math.max(a, t.w || 0), 0);
    entry.skins = root.listSkins().length;
    entry.joints = root.listSkins().map(s => s.listJoints().length);
    entry.animations = root.listAnimations().map(a => ({ name: a.getName(), channels: a.listChannels().length }));
    entry.extensionsUsed = root.listExtensionsUsed().map(e => e.extensionName);
    if (b) entry.bbox = { min: b.min.map(v => +v.toFixed(2)), max: b.max.map(v => +v.toFixed(2)), size: b.max.map((v, i) => +(v - b.min[i]).toFixed(2)) };
    entry.topNodes = (scene?.listChildren() || []).slice(0, 30).map(n => n.getName());
  } catch (e) {
    entry.status = 'erro: ' + e.message.slice(0, 200);
  }
  results.push(entry);
  console.log(rel, entry.status, entry.triangles, entry.textureMB, 'skins', entry.skins, 'anims', entry.animations?.length);
}
fs.writeFileSync(path.join(OUT, 'asset-audit.json'), JSON.stringify(results, null, 2));
