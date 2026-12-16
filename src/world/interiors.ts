import * as THREE from 'three';
import type { Game } from '../game';
import { loadGLTF } from '../core/assets';

// ---------------------------------------------------------------------------
// Interiores acessíveis. Cada interior é um "bolsão" construído sob o prédio correspondente
// (y = -60), carregado sob demanda na primeira entrada. Paredes/piso/teto são arquitetura
// (com colisão); toda a mobília vem de modelos GLB (Mint, CC0) — nada de caixas no lugar de objetos.
// Iluminação: reaproveita o conjunto fixo de PointLights da cidade (sem recompilar shaders).
// ---------------------------------------------------------------------------
type Place = { f: string; x: number; z: number; rot?: number; fit: ['x' | 'y' | 'z', number]; y?: number; collide?: boolean };
type Spot = { x: number; z: number; r: number; label: string; act: () => void };
export interface InteriorDef {
  id: string; name: string;
  w: number; d: number; h: number;              // largura (x), profundidade (z), altura
  floor: 'wood' | 'tiles'; wall: number; trim: number;
  door: THREE.Vector3; doorHeading: number;     // porta na rua (fora) e direção para sair
  items: Place[];
  lights: [number, number][];                   // pontos de luz no teto (local)
  windows: [number, number, number][];          // janelas na parede -z: [x centro, largura, altura]
  spots: (g: Game, it: Interior) => Spot[];
}
const BASE_Y = -60;

function canvasTex(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, rep: [number, number], srgb = true) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...rep); t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const rnd = (s: number) => { const x = Math.sin(s * 127.1) * 43758.5453; return x - Math.floor(x); };
function woodTex(w: number, d: number) {
  return canvasTex(512, 512, c => {
    const plank = 64;
    for (let i = 0; i < 8; i++) {
      const base = 120 + rnd(i) * 40;
      c.fillStyle = `rgb(${base + 6},${base * 0.8},${base * 0.58})`; c.fillRect(0, i * plank, 512, plank);
      for (let k = 0; k < 60; k++) { c.strokeStyle = `rgba(60,30,10,${0.05 + rnd(i * 99 + k) * 0.08})`; c.beginPath(); const y = i * plank + rnd(k + i) * plank; c.moveTo(0, y); c.bezierCurveTo(170, y + 3, 340, y - 3, 512, y + rnd(k) * 4); c.stroke(); }
      c.fillStyle = 'rgba(30,15,5,0.55)'; c.fillRect(0, i * plank, 512, 2);
      const cut = rnd(i * 7) * 512; c.fillRect(cut, i * plank, 2, plank);
    }
  }, [w / 4, d / 4]);
}
function tileTex(w: number, d: number) {
  return canvasTex(256, 256, c => {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const dark = (x + y) % 2 === 0; const v = dark ? 38 + rnd(x * 4 + y) * 10 : 214 + rnd(x * 4 + y) * 14;
      c.fillStyle = `rgb(${v},${v},${v - (dark ? 0 : 6)})`; c.fillRect(x * 64, y * 64, 64, 64);
      c.fillStyle = 'rgba(0,0,0,0.25)'; c.fillRect(x * 64, y * 64, 64, 1.5); c.fillRect(x * 64, y * 64, 1.5, 64);
    }
  }, [w / 2.4, d / 2.4]);
}
function plasterTex() {
  return canvasTex(256, 256, c => {
    c.fillStyle = '#fff'; c.fillRect(0, 0, 256, 256);
    const id = c.getImageData(0, 0, 256, 256); for (let i = 0; i < id.data.length; i += 4) { const n = 236 + Math.random() * 19; id.data[i] = id.data[i + 1] = id.data[i + 2] = n; }
    c.putImageData(id, 0, 0);
  }, [3, 1.5]);
}
function skylineTex() {
  // vista da janela: céu em degradê + silhueta de prédios com janelas (escala desenhada, sem marcas)
  return canvasTex(512, 256, c => {
    const g = c.createLinearGradient(0, 0, 0, 256); g.addColorStop(0, '#9ec3ea'); g.addColorStop(1, '#e9d6bb'); c.fillStyle = g; c.fillRect(0, 0, 512, 256);
    let x = 0, k = 0;
    while (x < 512) {
      const bw = 26 + rnd(k) * 50, bh = 60 + rnd(k + 9) * 150; const sh = 60 + rnd(k + 3) * 40;
      c.fillStyle = `rgb(${sh},${sh + 8},${sh + 20})`; c.fillRect(x, 256 - bh, bw, bh);
      for (let wy = 256 - bh + 6; wy < 250; wy += 9) for (let wx = x + 4; wx < x + bw - 4; wx += 7) if (rnd(wx * 3 + wy) > 0.45) { c.fillStyle = rnd(wx + wy * 5) > 0.5 ? 'rgba(255,214,150,0.95)' : 'rgba(190,220,255,0.8)'; c.fillRect(wx, wy, 3, 4); }
      x += bw + 2; k++;
    }
  }, [1, 1]);
}

export class Interior {
  root = new THREE.Group();
  built = false; building: Promise<void> | null = null;
  colliders: any[] = [];
  spots: Spot[] = [];
  lightsW: THREE.Vector3[] = [];
  winMat!: THREE.MeshBasicMaterial;
  origin: THREE.Vector3;
  constructor(public game: Game, public def: InteriorDef) {
    this.origin = new THREE.Vector3(def.door.x, BASE_Y, def.door.z);
    this.root.position.copy(this.origin); this.root.visible = false;
    game.scene.add(this.root);
  }
  w(x: number, z: number, y = 0) { return new THREE.Vector3(this.origin.x + x, this.origin.y + y, this.origin.z + z); }
  get spawn() { return this.w(0, this.def.d / 2 - 2.0); }

  build() {
    if (!this.building) this.building = this.doBuild();
    return this.building;
  }
  private async doBuild() {
    const { def, game: g } = this, ph = g.physics;
    const W = def.w, D = def.d, H = def.h;
    const floorMat = new THREE.MeshStandardMaterial({ map: def.floor === 'wood' ? woodTex(W, D) : tileTex(W, D), roughness: def.floor === 'wood' ? 0.42 : 0.25, metalness: 0 });
    const wallMat = new THREE.MeshStandardMaterial({ color: def.wall, map: plasterTex(), roughness: 0.9 });
    const ceilMat = new THREE.MeshStandardMaterial({ color: 0xc9c5bd, roughness: 1 });
    const trimMat = new THREE.MeshStandardMaterial({ color: def.trim, roughness: 0.5 });
    const mk = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, ry = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.y = ry; m.receiveShadow = true; m.castShadow = true; this.root.add(m); return m; };
    const floor = mk(new THREE.PlaneGeometry(W, D), floorMat, 0, 0, 0); floor.rotation.x = -Math.PI / 2; floor.castShadow = false;
    const ceil = mk(new THREE.PlaneGeometry(W, D), ceilMat, 0, H, 0); ceil.rotation.x = Math.PI / 2;
    // paredes (a parede -z recebe janelas: faixas acima/abaixo e entre elas)
    const wall = (len: number, x: number, z: number, ry: number) => { const m = mk(new THREE.PlaneGeometry(len, H), wallMat, x, H / 2, z, ry); m.castShadow = false; };
    wall(W, 0, D / 2, Math.PI); wall(D, -W / 2, 0, Math.PI / 2); wall(D, W / 2, 0, -Math.PI / 2);
    this.winMat = new THREE.MeshBasicMaterial({ map: skylineTex(), toneMapped: true });
    const wins = [...def.windows].sort((a, b) => a[0] - b[0]);
    let cx = -W / 2; const wy0 = 0.95;
    for (const [x, ww, wh] of wins) {
      const l = x - ww / 2; if (l > cx) mk(new THREE.PlaneGeometry(l - cx, H), wallMat, (cx + l) / 2, H / 2, -D / 2);
      mk(new THREE.PlaneGeometry(ww, wy0), wallMat, x, wy0 / 2, -D / 2);
      mk(new THREE.PlaneGeometry(ww, H - wy0 - wh), wallMat, x, wy0 + wh + (H - wy0 - wh) / 2, -D / 2);
      const pane = mk(new THREE.PlaneGeometry(ww, wh), this.winMat, x, wy0 + wh / 2, -D / 2 - 0.02); pane.castShadow = false; pane.receiveShadow = false;
      // caixilho
      for (const [sx, sy, sw, sh] of [[x, wy0, ww + 0.12, 0.08], [x, wy0 + wh, ww + 0.12, 0.08], [x - ww / 2, wy0 + wh / 2, 0.08, wh], [x + ww / 2, wy0 + wh / 2, 0.08, wh], [x, wy0 + wh / 2, 0.05, wh]] as const)
        mk(new THREE.BoxGeometry(sw, sh, 0.1), trimMat, sx, sy, -D / 2 + 0.03);
      cx = x + ww / 2;
    }
    if (cx < W / 2) mk(new THREE.PlaneGeometry(W / 2 - cx, H), wallMat, (cx + W / 2) / 2, H / 2, -D / 2);
    // rodapé
    for (const [len, x, z, ry] of [[W, 0, D / 2 - 0.02, 0], [W, 0, -D / 2 + 0.02, 0], [D, -W / 2 + 0.02, 0, Math.PI / 2], [D, W / 2 - 0.02, 0, Math.PI / 2]] as const)
      mk(new THREE.BoxGeometry(len, 0.12, 0.03), trimMat, x, 0.06, z, ry);
    // porta de saída (folha de madeira + batente) na parede +z
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x5b3a24, roughness: 0.55 });
    mk(new THREE.BoxGeometry(1.1, 2.15, 0.06), doorMat, 0, 1.075, D / 2 - 0.04);
    for (const [sx, sy, sw, sh] of [[-0.6, 1.1, 0.1, 2.2], [0.6, 1.1, 0.1, 2.2], [0, 2.2, 1.3, 0.1]] as const) mk(new THREE.BoxGeometry(sw, sh, 0.1), trimMat, sx, sy, D / 2 - 0.05);
    const knob = mk(new THREE.SphereGeometry(0.035, 12, 8), new THREE.MeshStandardMaterial({ color: 0xc8a050, metalness: 1, roughness: 0.3 }), 0.4, 1.0, D / 2 - 0.1); knob.castShadow = false;
    // luminárias de teto (emissivas) — a luz real vem do conjunto de PointLights da cidade
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffe2b8, emissiveIntensity: 3.2 });
    for (const [lx, lz] of def.lights) { const m = mk(new THREE.CylinderGeometry(0.28, 0.28, 0.04, 24), lampMat, lx, H - 0.02, lz); m.castShadow = false; this.lightsW.push(this.w(lx, lz, H - 0.9)); }
    // colisão: piso, teto, 4 paredes
    const O = this.origin, T = 0.25;
    this.colliders.push(
      ph.addBox(O.x, O.y - T, O.z, W / 2 + 1, T, D / 2 + 1), ph.addBox(O.x, O.y + H + T, O.z, W / 2 + 1, T, D / 2 + 1),
      ph.addBox(O.x, O.y + H / 2, O.z - D / 2 - T, W / 2 + 1, H / 2, T), ph.addBox(O.x, O.y + H / 2, O.z + D / 2 + T, W / 2 + 1, H / 2, T),
      ph.addBox(O.x - W / 2 - T, O.y + H / 2, O.z, T, H / 2, D / 2 + 1), ph.addBox(O.x + W / 2 + T, O.y + H / 2, O.z, T, H / 2, D / 2 + 1),
    );
    // mobília (GLB). Escala uniforme pelo eixo indicado, base no piso, centralizada em (x, z).
    const cache = new Map<string, THREE.Object3D>();
    await Promise.all([...new Set(def.items.map(i => i.f))].map(async f => { cache.set(f, (await loadGLTF(`interiors/${f}.glb`)).scene); }));
    for (const it of def.items) {
      const o = cache.get(it.f)!.clone(true);
      o.rotation.y = it.rot || 0;
      const holder = new THREE.Group(); holder.add(o);
      o.updateMatrixWorld(true);
      let box = new THREE.Box3().setFromObject(o);
      const size = box.getSize(new THREE.Vector3());
      const k = it.fit[1] / (size as any)[it.fit[0]];
      o.scale.setScalar(k); o.updateMatrixWorld(true);
      box = new THREE.Box3().setFromObject(o);
      const c = box.getCenter(new THREE.Vector3());
      o.position.set(-c.x, -box.min.y + (it.y || 0), -c.z);
      holder.position.set(it.x, 0, it.z);
      o.traverse((m: any) => { if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; if (m.material) { m.material.envMapIntensity = 0.6; } } });
      this.root.add(holder);
      if (it.collide !== false && !it.y) {
        const s = box.getSize(new THREE.Vector3());
        this.colliders.push(ph.addBox(O.x + it.x, O.y + s.y / 2, O.z + it.z, Math.max(0.05, s.x / 2 - 0.08), s.y / 2, Math.max(0.05, s.z / 2 - 0.08)));
      }
    }
    this.spots = def.spots(g, this);
    this.built = true;
  }
  update(t: number, night: number) {
    // vista da janela: clara de dia, escura (com janelas acesas) à noite
    const day = 1 - night;
    this.winMat.color.setScalar(0.18 + day * 1.25);
    void t;
  }
}

export class Interiors {
  list: Interior[] = [];
  current: Interior | null = null;
  private fadeEl: HTMLDivElement;
  private busy = false;
  constructor(private game: Game, defs: InteriorDef[]) {
    this.list = defs.map(d => new Interior(game, d));
    this.fadeEl = document.createElement('div'); this.fadeEl.className = 'fade-black';
    document.getElementById('ui')?.append(this.fadeEl);
  }
  get(id: string) { return this.list.find(i => i.def.id === id)!; }
  private async fade(on: boolean) { this.fadeEl.classList.toggle('on', on); await new Promise(r => setTimeout(r, 650)); }
  async enter(id: string) {
    const g = this.game, it = this.get(id);
    if (this.busy || g.player.vehicle) return;
    this.busy = true; g.input.enabled = false;
    await this.fade(true);
    try { await it.build(); } catch (e) { console.error('interior', e); this.busy = false; g.input.enabled = true; await this.fade(false); return; }
    it.root.visible = true;
    this.current = it; g.indoor = it;
    g.player.setPosition(it.spawn); g.player.heading = Math.PI; g.rig.yaw = 0; g.rig.pitch = -0.1;
    g.events.emit('enterInterior', id);
    await new Promise(r => setTimeout(r, 150));
    g.input.enabled = true; this.busy = false;
    await this.fade(false);
  }
  async exit() {
    const g = this.game, it = this.current; if (!it || this.busy) return;
    this.busy = true; g.input.enabled = false;
    await this.fade(true);
    this.leaveNow();
    await new Promise(r => setTimeout(r, 150));
    g.input.enabled = true; this.busy = false;
    await this.fade(false);
  }
  /** sai imediatamente (morte, prisão, carregamento) */
  leaveNow(pos?: THREE.Vector3) {
    const g = this.game, it = this.current; if (!it) return;
    it.root.visible = false; this.current = null; g.indoor = null;
    const h = it.def.doorHeading, d = it.def.door;
    const p = pos || new THREE.Vector3(d.x + Math.sin(h) * 1.6, g.physics.groundHeight(d.x + Math.sin(h) * 1.6, d.z + Math.cos(h) * 1.6, 5) + 0.05, d.z + Math.cos(h) * 1.6);
    g.player.setPosition(p); g.player.heading = h; g.rig.yaw = h + Math.PI;
    g.events.emit('exitInterior', it.def.id);
  }
  /** pontos de interação do interior atual (o Director mostra o prompt) */
  activeSpots() {
    const it = this.current; if (!it) return [];
    return it.spots.map(s => ({ ...s, pos: it.w(s.x, s.z) }));
  }
  update(dt: number) {
    const it = this.current; if (!it) return;
    it.update(dt, this.game.env.night);
  }
}

// ---------------------------------------------------------------------------
// Definições: apartamento do Rafa e Lanchonete Brisa
// ---------------------------------------------------------------------------
export function interiorDefs(door: Record<string, { pos: THREE.Vector3; heading: number }>, ui: { safe: () => void; food: () => void }): InteriorDef[] {
  return [
    {
      id: 'apartamento', name: 'Apartamento do Rafa', w: 12, d: 9, h: 3, floor: 'wood', wall: 0xe9e2d6, trim: 0xf4f1ea,
      door: door.safehouse.pos, doorHeading: door.safehouse.heading,
      items: [
        { f: 'modern-kitchen-interior', x: -6 + 1.75, z: -4.5 + 1.8, fit: ['y', 2.6] },
        { f: 'furnished-living-room', x: 6 - 2.15, z: -4.5 + 2.35, fit: ['x', 4.2] },
        { f: 'gaming-room-setup', x: 6 - 1.45, z: 4.5 - 1.5, rot: -Math.PI / 2, fit: ['y', 2.6] },
        { f: 'hotel-room-interior', x: -6 + 1.3, z: 4.5 - 2.4, rot: Math.PI, fit: ['z', 2.6] },
        { f: 'tv-stand-cabinet', x: -0.4, z: -4.5 + 0.32, fit: ['x', 1.8] },
        { f: 'modern-floor-lamp', x: -1.6, z: -4.5 + 0.45, fit: ['y', 1.7] },
        { f: 'wooden-coat-rack-stand', x: 1.3, z: 4.5 - 0.45, fit: ['y', 1.8] },
      ],
      lights: [[-3.5, -2], [3.5, -2], [-3, 2.5], [3, 2.5], [0, 0]],
      windows: [[-0.4, 2.6, 1.5]],
      spots: (_g, it) => [
        { x: -6 + 2.6, z: 4.5 - 2.4, r: 1.6, label: 'Cama · dormir e salvar', act: ui.safe },
        { x: 0, z: 4.5 - 0.8, r: 1.1, label: 'Sair', act: () => { void it; it.game.interiors.exit(); } },
      ],
    },
    {
      id: 'lanchonete', name: 'Lanchonete Brisa', w: 11, d: 8, h: 3.2, floor: 'tiles', wall: 0xf2dcc0, trim: 0x2f6f62,
      door: door.lanchonete.pos, doorHeading: door.lanchonete.heading,
      items: [
        { f: 'reception-desk', x: 0, z: -4 + 1.9, rot: Math.PI, fit: ['x', 3.2] },
        { f: 'kitchen-cabinet', x: -1.2, z: -4 + 0.35, fit: ['x', 2.2] },
        { f: 'kitchen-cabinet', x: 1.2, z: -4 + 0.35, fit: ['x', 2.2] },
        { f: 'coffee-cart', x: -4.2, z: -4 + 0.7, fit: ['x', 1.4] },
        { f: 'supermarket-shelf-unit', x: 5.5 - 0.4, z: -1.0, rot: -Math.PI / 2, fit: ['y', 1.75] },
        { f: 'cafe-bistro-table', x: -3.2, z: 1.2, fit: ['y', 1.05] },
        { f: 'stackable-cafe-chair', x: -3.95, z: 1.2, rot: Math.PI / 2, fit: ['y', 0.92] },
        { f: 'stackable-cafe-chair', x: -2.45, z: 1.2, rot: -Math.PI / 2, fit: ['y', 0.92] },
        { f: 'cafe-bistro-table', x: 0, z: 2.0, fit: ['y', 1.05] },
        { f: 'stackable-cafe-chair', x: -0.75, z: 2.0, rot: Math.PI / 2, fit: ['y', 0.92] },
        { f: 'stackable-cafe-chair', x: 0.75, z: 2.0, rot: -Math.PI / 2, fit: ['y', 0.92] },
        { f: 'cafe-bistro-table', x: 3.4, z: 1.6, fit: ['y', 1.05] },
        { f: 'stackable-cafe-chair', x: 3.4, z: 2.35, rot: Math.PI, fit: ['y', 0.92] },
        { f: 'metal-bar-stool', x: -1.0, z: -1.0, fit: ['y', 0.95] },
        { f: 'metal-bar-stool', x: 1.0, z: -1.0, fit: ['y', 0.95] },
        { f: 'pendant-ceiling-light', x: -1.1, z: -2.1, fit: ['y', 1.0], y: 2.2, collide: false },
        { f: 'pendant-ceiling-light', x: 1.1, z: -2.1, fit: ['y', 1.0], y: 2.2, collide: false },
      ],
      lights: [[-1.1, -2.1], [1.1, -2.1], [-3.2, 1.4], [3.2, 1.4], [0, 2.2]],
      windows: [[-4.2, 1.6, 1.4], [4.2, 1.6, 1.4]],
      spots: (_g, it) => [
        { x: 0, z: -0.7, r: 1.4, label: 'Balcão · pedir', act: ui.food },
        { x: 0, z: 4 - 0.8, r: 1.1, label: 'Sair', act: () => it.game.interiors.exit() },
      ],
    },
  ];
}
