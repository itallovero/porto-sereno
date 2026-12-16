import * as THREE from 'three';

// Texturas procedurais (canvas) para superfícies sem textura nos assets.
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = true, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
function noise(g: CanvasRenderingContext2D, w: number, h: number, base: [number, number, number], amp: number, n = 40000, size = 2) {
  g.fillStyle = `rgb(${base.join(',')})`; g.fillRect(0, 0, w, h);
  for (let i = 0; i < n; i++) {
    const v = (Math.random() - 0.5) * amp;
    g.fillStyle = `rgba(${base[0] + v | 0},${base[1] + v | 0},${base[2] + v | 0},${0.35 + Math.random() * 0.5})`;
    g.fillRect(Math.random() * w, Math.random() * h, size * Math.random() + 0.5, size * Math.random() + 0.5);
  }
}

export interface WorldMats {
  asphalt: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  curb: THREE.MeshStandardMaterial;
  marking: THREE.MeshStandardMaterial;
  grass: THREE.MeshStandardMaterial;
  sand: THREE.MeshStandardMaterial;
  promenade: THREE.MeshStandardMaterial;
  water: THREE.MeshPhysicalMaterial;
  wood: THREE.MeshStandardMaterial;
  dirt: THREE.MeshStandardMaterial;
  shell: THREE.MeshStandardMaterial[];
  roof: THREE.MeshStandardMaterial;
  glow: THREE.MeshBasicMaterial;
  lightPool: THREE.MeshBasicMaterial;
  waterNormal: THREE.Texture;
}

export function makeWorldMats(kit?: Record<string, THREE.MeshStandardMaterial>): WorldMats {
  // asfalto: usa a textura PBR do kit quando disponível
  const asphalt = kit?.MI_Asphalt ? kit.MI_Asphalt.clone() : new THREE.MeshStandardMaterial({ color: 0x3a3b3d, roughness: 0.9 });
  asphalt.name = 'asphalt';
  for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap'] as const) {
    const t = (asphalt as any)[k] as THREE.Texture; if (t) { const c = t.clone(); c.wrapS = c.wrapT = THREE.RepeatWrapping; c.needsUpdate = true; (asphalt as any)[k] = c; }
  }
  asphalt.color.set(0x8a8a8a); asphalt.vertexColors = false; asphalt.roughness = 1; asphalt.metalness = 0;
  const sidewalk = kit?.MI_Concrete ? kit.MI_Concrete.clone() : new THREE.MeshStandardMaterial({ color: 0x9a968e, roughness: 0.85 });
  sidewalk.name = 'sidewalk'; sidewalk.vertexColors = false;
  for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap'] as const) {
    const t = (sidewalk as any)[k] as THREE.Texture; if (t) { const c = t.clone(); c.wrapS = c.wrapT = THREE.RepeatWrapping; c.needsUpdate = true; (sidewalk as any)[k] = c; }
  }
  // placas de calçada sobre o concreto
  const tiles = canvasTex(512, 512, g => {
    noise(g, 512, 512, [138, 134, 127], 26, 30000, 2);
    g.strokeStyle = 'rgba(70,68,64,0.55)'; g.lineWidth = 3;
    for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(i * 128, 0); g.lineTo(i * 128, 512); g.stroke(); g.beginPath(); g.moveTo(0, i * 128); g.lineTo(512, i * 128); g.stroke(); }
    for (let i = 0; i < 18; i++) { g.fillStyle = `rgba(60,55,50,${Math.random() * 0.12})`; g.beginPath(); g.arc(Math.random() * 512, Math.random() * 512, 10 + Math.random() * 40, 0, 7); g.fill(); }
  });
  sidewalk.map = tiles; sidewalk.color.set(0xffffff);
  const curb = new THREE.MeshStandardMaterial({ color: 0xb5b1a8, roughness: 0.8, map: canvasTex(128, 128, g => noise(g, 128, 128, [190, 186, 178], 30, 3000, 2)) });
  const marking = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const grassTex = canvasTex(512, 512, g => {
    noise(g, 512, 512, [70, 98, 45], 40, 60000, 3);
    for (let i = 0; i < 4000; i++) { g.strokeStyle = `rgba(${40 + Math.random() * 60},${90 + Math.random() * 60},${30 + Math.random() * 30},0.6)`; const x = Math.random() * 512, y = Math.random() * 512; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 4, y - 3 - Math.random() * 6); g.stroke(); }
  });
  const grass = new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.95, color: 0xdddddd });
  const sandTex = canvasTex(512, 512, g => noise(g, 512, 512, [214, 196, 158], 30, 80000, 2));
  const sand = new THREE.MeshStandardMaterial({ map: sandTex, roughness: 0.97 });
  // calçadão com ondas pretas e brancas (pedra portuguesa) — padrão original desenhado aqui
  const prom = canvasTex(512, 512, g => {
    g.fillStyle = '#e9e4da'; g.fillRect(0, 0, 512, 512);
    g.fillStyle = '#26262a';
    for (let band = -1; band < 3; band++) {
      g.beginPath();
      const y0 = band * 256 + 64;
      g.moveTo(0, y0);
      for (let x = 0; x <= 512; x += 4) g.lineTo(x, y0 + Math.sin(x / 512 * Math.PI * 2) * 60);
      for (let x = 512; x >= 0; x -= 4) g.lineTo(x, y0 + 110 + Math.sin(x / 512 * Math.PI * 2) * 60);
      g.closePath(); g.fill();
    }
    // textura de pedrinhas
    for (let i = 0; i < 9000; i++) { g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 1; const x = Math.random() * 512, y = Math.random() * 512; g.strokeRect(x, y, 5 + Math.random() * 3, 5 + Math.random() * 3); }
  });
  const promenade = new THREE.MeshStandardMaterial({ map: prom, roughness: 0.7 });
  // normal map procedural para a água
  const waterNormal = canvasTex(512, 512, g => {
    const img = g.createImageData(512, 512);
    const H = new Float32Array(512 * 512);
    const waves = Array.from({ length: 24 }, () => ({ kx: Math.round((Math.random() - 0.5) * 16), ky: Math.round((Math.random() - 0.5) * 16), a: Math.random(), p: Math.random() * 6.28 }));
    for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
      let h = 0; for (const w of waves) h += w.a * Math.sin((w.kx * x + w.ky * y) / 512 * Math.PI * 2 + w.p) / (1 + Math.hypot(w.kx, w.ky) * 0.15);
      H[y * 512 + x] = h;
    }
    for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
      const dx = H[y * 512 + ((x + 1) & 511)] - H[y * 512 + ((x + 511) & 511)];
      const dy = H[((y + 1) & 511) * 512 + x] - H[((y + 511) & 511) * 512 + x];
      const n = new THREE.Vector3(-dx * 2, -dy * 2, 1).normalize();
      const i = (y * 512 + x) * 4; img.data[i] = (n.x * 0.5 + 0.5) * 255; img.data[i + 1] = (n.y * 0.5 + 0.5) * 255; img.data[i + 2] = (n.z * 0.5 + 0.5) * 255; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, true, false);
  const water = new THREE.MeshPhysicalMaterial({ color: 0x0d3b4a, roughness: 0.06, metalness: 0.0, normalMap: waterNormal, normalScale: new THREE.Vector2(0.35, 0.35), clearcoat: 1, clearcoatRoughness: 0.1, ior: 1.33, reflectivity: 0.6, envMapIntensity: 1.2 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x7a5a3c, roughness: 0.8, map: canvasTex(256, 256, g => { g.fillStyle = '#8a6a48'; g.fillRect(0, 0, 256, 256); for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#7a5a3a' : '#906e4a'; g.fillRect(0, i * 16, 256, 15); g.fillStyle = 'rgba(30,20,10,0.6)'; g.fillRect(0, i * 16 + 15, 256, 1); } for (let i = 0; i < 2000; i++) { g.fillStyle = 'rgba(40,25,10,0.15)'; g.fillRect(Math.random() * 256, Math.random() * 256, 8 + Math.random() * 20, 1); } }) });
  const dirt = kit?.MI_Dirt ? kit.MI_Dirt.clone() : new THREE.MeshStandardMaterial({ color: 0x6b5a45, roughness: 1 });
  dirt.vertexColors = false;
  // cascas de prédios distantes (LOD): grade de janelas com interior iluminado à noite
  const shellTex = (wall: string, win: string) => canvasTex(256, 384, g => {
    g.fillStyle = wall; g.fillRect(0, 0, 256, 384);
    for (let fy = 0; fy < 4; fy++) for (let fx = 0; fx < 4; fx++) {
      const lit = Math.random() < 0.35;
      g.fillStyle = lit ? '#e8c890' : win; g.fillRect(fx * 64 + 14, fy * 96 + 22, 36, 54);
      g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(fx * 64 + 12, fy * 96 + 76, 40, 4);
    }
  });
  const emisTex = (wall: string) => canvasTex(256, 384, g => {
    g.fillStyle = '#000'; g.fillRect(0, 0, 256, 384);
    for (let fy = 0; fy < 4; fy++) for (let fx = 0; fx < 4; fx++) if (Math.random() < 0.4) { g.fillStyle = Math.random() < 0.5 ? '#ffd9a0' : '#cfe3ff'; g.fillRect(fx * 64 + 14, fy * 96 + 22, 36, 54); }
  });
  const shell = [['#8a4a3a', '#2a3440'], ['#a8a29a', '#28323c'], ['#6e6a66', '#1e2a34'], ['#c9b79a', '#2c3844']].map(([w, wi]) =>
    new THREE.MeshStandardMaterial({ map: shellTex(w, wi), emissiveMap: emisTex(w), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.8 }));
  const roof = new THREE.MeshStandardMaterial({ color: 0x55534f, roughness: 0.95, map: canvasTex(128, 128, g => noise(g, 128, 128, [96, 94, 90], 30, 3000, 2)) });
  const glow = new THREE.MeshBasicMaterial({ color: 0xffd7a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    map: canvasTex(64, 64, g => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,230,190,0.6)'); gr.addColorStop(1, 'rgba(255,200,150,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); }, false) });
  const lightPool = new THREE.MeshBasicMaterial({ color: 0xffc98a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    map: canvasTex(128, 128, g => { const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.5, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); }, false) });
  return { asphalt, sidewalk, curb, marking, grass, sand, promenade, water, wood, dirt, shell, roof, glow, lightPool, waterNormal };
}

// UV em coordenadas de mundo (planta) para superfícies horizontais
export function worldUV(geo: THREE.BufferGeometry, scale: number, ox = 0, oz = 0) {
  const p = geo.attributes.position; const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = (p.getX(i) + ox) / scale; uv[i * 2 + 1] = (p.getZ(i) + oz) / scale; }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}
