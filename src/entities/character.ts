import * as THREE from 'three';
import { loadGLTF, cloneSkinned } from '../core/assets';

// Biblioteca de animações compartilhada (Quaternius UAL, CC0) — retarget por nome de osso.
const LOWER = /^(root|pelvis|thigh|calf|foot|ball)/i;
export class AnimLib {
  clips = new Map<string, THREE.AnimationClip>();
  static inst: AnimLib;
  static async load() {
    const g = await loadGLTF('chars/ual_anims.glb');
    const lib = new AnimLib();
    for (const c of g.animations) {
      // remove deslocamento do osso raiz (animações no lugar)
      const tracks = c.tracks.filter(t => !/^root\.position/.test(t.name));
      const full = new THREE.AnimationClip(c.name, c.duration, tracks);
      lib.clips.set(c.name, full);
      lib.clips.set('L:' + c.name, new THREE.AnimationClip('L:' + c.name, c.duration, tracks.filter(t => LOWER.test(t.name.split('.')[0]))));
      lib.clips.set('U:' + c.name, new THREE.AnimationClip('U:' + c.name, c.duration, tracks.filter(t => !LOWER.test(t.name.split('.')[0]))));
    }
    AnimLib.inst = lib;
    return lib;
  }
}

const templates = new Map<string, THREE.Object3D>();
export async function loadCharTemplate(id: string) {
  if (!templates.has(id)) {
    const g = await loadGLTF(`chars/${id}.glb`);
    g.scene.traverse((o: any) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } });
    templates.set(id, g.scene);
  }
  return templates.get(id)!;
}

export interface PlayOpts { fade?: number; once?: boolean; speed?: number; restart?: boolean; clamp?: boolean }

export class Character {
  root = new THREE.Group();
  model: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  base: THREE.AnimationAction | null = null;
  upper: THREE.AnimationAction | null = null;
  baseName = ''; upperName = '';
  bones: Record<string, THREE.Bone> = {};
  height = 1.75;
  aimPitch = 0;
  private actions = new Map<string, THREE.AnimationAction>();
  onFinished?: (name: string) => void;

  constructor(template: THREE.Object3D, public id: string) {
    this.model = cloneSkinned(template);
    this.root.add(this.model);
    this.mixer = new THREE.AnimationMixer(this.model);
    this.model.traverse((o: any) => { if (o.isBone) this.bones[o.name] = o; });
    const bb = new THREE.Box3().setFromObject(this.model);
    this.height = bb.max.y - bb.min.y;
    this.mixer.addEventListener('finished', (e: any) => this.onFinished?.(e.action.getClip().name));
  }
  private action(name: string) {
    let a = this.actions.get(name);
    if (!a) {
      const clip = AnimLib.inst.clips.get(name);
      if (!clip) return null;
      a = this.mixer.clipAction(clip);
      this.actions.set(name, a);
    }
    return a;
  }
  // quando há camada superior ativa, a base toca só a metade inferior (senão o mixer faz média 50/50 dos braços)
  private baseClipName = '';
  private baseOpts: PlayOpts = {};
  play(name: string, o: PlayOpts = {}) {
    const clip = this.upper && !o.once ? 'L:' + name : name;
    if (this.baseName === name && this.baseClipName === clip && !o.restart) { if (this.base && o.speed !== undefined) this.base.timeScale = o.speed; return this.base; }
    const a = this.action(clip); if (!a) return null;
    this.baseClipName = clip; this.baseOpts = o;
    a.reset(); a.enabled = true; a.setEffectiveWeight(1);
    a.setLoop(o.once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = o.clamp ?? !!o.once;
    a.timeScale = o.speed ?? 1;
    // sincroniza fase entre ciclos de locomoção
    if (this.base && /Loop/.test(name) && /Loop/.test(this.baseName) && !o.restart) a.time = (this.base.time / this.base.getClip().duration) * a.getClip().duration;
    a.play();
    if (this.base) a.crossFadeFrom(this.base, o.fade ?? 0.2, false);
    this.base = a; this.baseName = name;
    return a;
  }
  playUpper(name: string | null, o: PlayOpts = {}) {
    if (name === null) {
      if (this.upper) { this.upper.fadeOut(o.fade ?? 0.2); this.upper = null; this.upperName = ''; this.rebase(); }
      return null;
    }
    const full = 'U:' + name;
    if (this.upperName === full && !o.restart) return this.upper;
    const a = this.action(full); if (!a) return null;
    a.reset(); a.enabled = true;
    a.setLoop(o.once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = !!o.once; a.timeScale = o.speed ?? 1;
    a.setEffectiveWeight(1); a.play();
    if (this.upper && this.upper !== a) a.crossFadeFrom(this.upper, o.fade ?? 0.12, false); else a.fadeIn(o.fade ?? 0.15);
    const had = !!this.upper;
    this.upper = a; this.upperName = full;
    if (!had) this.rebase();
    return a;
  }
  private rebase() {
    if (!this.baseName || !this.base) return;
    const t = this.base.time, n = this.baseName;
    const a = this.play(n, { ...this.baseOpts, fade: 0.15, restart: false });
    if (a && a !== this.base) a.time = t;
  }
  update(dt: number) {
    this.mixer.update(dt);
    // inclinação de mira sobre a coluna
    if (this.aimPitch !== 0 && this.upper) {
      const s2 = this.bones['spine_02'], s3 = this.bones['spine_03'];
      if (s2) s2.rotateX(-this.aimPitch * 0.45);
      if (s3) s3.rotateX(-this.aimPitch * 0.45);
    }
  }
  hand(side: 'r' | 'l' = 'r') { return this.bones['hand_' + side]; }
  dispose() { this.mixer.stopAllAction(); this.root.removeFromParent(); }
}
