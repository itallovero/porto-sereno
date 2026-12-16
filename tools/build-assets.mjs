// Pipeline de assets para a web: dedup/prune, texturas WebP redimensionadas, compressão Meshopt.
// Saída em public/assets/. Os originais em "assets 3D game/" nunca são alterados.
// Uso: node tools/build-assets.mjs [grupo...]   (grupos: chars vehicles world megakit props weapons street interiors)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, textureCompress, meshopt, mergeDocuments, weld, resample, simplify } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

await MeshoptEncoder.ready; await MeshoptDecoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder,
});
const SRC = 'assets 3D game';
const VGB = 'C:/Users/User/.claude/skills/vgb/assets/biblioteca-3d';
const KIT = `${VGB}/urbano/quaternius/downtown-city-megakit/Exports/glTF (Godot)`;
const OUT = 'public/assets';
const groups = process.argv.slice(2);
const want = g => !groups.length || groups.includes(g);
const manifest = fs.existsSync(`${OUT}/manifest.json`) ? JSON.parse(fs.readFileSync(`${OUT}/manifest.json`, 'utf8')) : {};

async function optimize(doc, out, { tex = 1024, quality = 82, dropNodes = null, mesh = true } = {}) {
  const root = doc.getRoot();
  if (dropNodes) for (const n of root.listNodes()) if (dropNodes.test(n.getName())) n.dispose();
  await doc.transform(
    prune(), dedup(),
    resample(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [tex, tex], quality }),
    ...(mesh ? [meshopt({ encoder: MeshoptEncoder, level: 'medium' })] : []),
    prune(),
  );
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await io.write(out, doc);
  const kb = Math.round(fs.statSync(out).size / 1024);
  manifest[path.relative(OUT, out).replaceAll('\\', '/')] = { kb };
  console.log('OK', out, kb + ' KB');
}
const read = f => io.read(f);

if (want('chars')) {
  for (const f of fs.readdirSync('tools/out/chars').filter(f => f.endsWith('.glb'))) {
    const doc = await read(`tools/out/chars/${f}`);
    if (f === 'ual_anims.glb') {
      // só animações + esqueleto (remove malha do manequim)
      for (const m of doc.getRoot().listMeshes()) m.dispose();
      await optimize(doc, `${OUT}/chars/ual_anims.glb`, { tex: 16 });
    } else {
      await optimize(doc, `${OUT}/chars/${f}`, { tex: 1024, quality: 85 });
    }
  }
}

if (want('vehicles')) {
  for (const f of fs.readdirSync('tools/out/veh').filter(f => f.endsWith('.glb'))) {
    await optimize(await read(`tools/out/veh/${f}`), `${OUT}/vehicles/${f}`, { tex: 1024 });
  }
  fs.copyFileSync('tools/out/veh/vehicles-report.json', `${OUT}/vehicles/vehicles-report.json`);
}

if (want('world')) {
  await optimize(await read(`${SRC}/new_york_city.glb`), `${OUT}/world/centro.glb`, { tex: 1024, quality: 85 });
  // skyline distante: remove os "carros" animados (cubos) do modelo
  await optimize(await read(`${SRC}/city.glb`), `${OUT}/world/skyline.glb`, { tex: 1024, dropNodes: /^Cube/ });
}

if (want('megakit')) {
  const modules = fs.readdirSync(KIT).filter(f => f.endsWith('.gltf')).map(f => f.replace('.gltf', ''))
    .filter(n => !/^Decal_|InteriorWall|^Stairs_Rails/.test(n));
  const doc = await read(`${KIT}/${modules[0]}.gltf`);
  const sceneMain = doc.getRoot().listScenes()[0];
  sceneMain.listChildren()[0].setName(modules[0]);
  for (const m of modules.slice(1)) {
    const d = await read(`${KIT}/${m}.gltf`);
    const map = mergeDocuments(doc, d);
    const sc = map.get(d.getRoot().listScenes()[0]);
    for (const n of sc.listChildren()) { n.setName(m); sceneMain.addChild(n); }
    sc.dispose();
  }
  const bufs = doc.getRoot().listBuffers();
  for (const a of doc.getRoot().listAccessors()) a.setBuffer(bufs[0]);
  for (const b of bufs.slice(1)) b.dispose();
  await optimize(doc, `${OUT}/world/megakit.glb`, { tex: 1024, quality: 84 });
  manifest['world/megakit.modules'] = modules;
}

if (want('props')) {
  const P = [
    ['standard_bus_stop.glb', 'props/bus_stop.glb', 1024],
    ['yatch_i_second_edition.glb', 'props/yacht_a.glb', 1024],
    ['frickies_yacht.glb', 'props/yacht_b.glb', 1024],
    ['zodiac_boat.glb', 'props/zodiac.glb', 512],
    ['jetski-20201027t232239z-001.glb', 'props/jetski.glb', 1024],
  ];
  for (const [i, o, t] of P) await optimize(await read(`${SRC}/${i}`), `${OUT}/${o}`, { tex: t });
}

if (want('weapons')) {
  const W = [
    ['pistol_with_engravings.glb', 'weapons/pistol.glb'],
    ['ak47.glb', 'weapons/rifle.glb'],
    ['sniper.glb', 'weapons/sniper.glb'],
    ['sci-fi_pistol.glb', 'weapons/stungun.glb'],
  ];
  for (const [i, o] of W) {
    const doc = await read(`${SRC}/${i}`);
    for (const a of doc.getRoot().listAnimations()) a.dispose();
    await optimize(doc, `${OUT}/${o}`, { tex: 1024 });
  }
}


if (want('street')) {
  const S = [['trees/tree00', 'tree'], ['street/st02', 'lamp'], ['street/st12', 'signal_mast'],
    ['street/st05', 'trash'], ['street/st14', 'bench'], ['veg/palm4', 'palm']]; // só o que o jogo carrega
  for (const [i, o] of S) await optimize(await read(`tools/out/${i}.glb`), `${OUT}/props/${o}.glb`, { tex: 1024 });
}

if (want('interiors')) {
  // mobília CC0 (Mint, licença verificada na página oficial de cada modelo) para os interiores acessíveis
  const F = `${VGB}/mobiliario/mint/furniture`;
  const I = ['furnished-living-room', 'hotel-room-interior', 'modern-kitchen-interior', 'gaming-room-setup', 'tv-stand-cabinet',
    'cafe-bistro-table', 'stackable-cafe-chair', 'metal-bar-stool', 'supermarket-shelf-unit', 'coffee-cart', 'pendant-ceiling-light',
    'reception-desk', 'kitchen-cabinet', 'modern-floor-lamp', 'wooden-coat-rack-stand'];
  for (const n of I) await optimize(await read(`${F}/${n}.glb`), `${OUT}/interiors/${n}.glb`, { tex: 1024 });
}

fs.writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest, null, 1));
