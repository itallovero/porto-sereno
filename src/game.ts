import * as THREE from 'three';
import { Physics } from './physics/physics';
import { Environment } from './render/sky';
import { PostFX } from './render/post';
import { CameraRig } from './render/camera';
import { City } from './world/city';
import { Input } from './core/input';
import { Settings, saveSettings } from './core/settings';
import { AnimLib, Character, loadCharTemplate } from './entities/character';
import { Player } from './entities/player';
import { Vehicle, VEH_DEFS } from './entities/vehicle';
import { pois, BEACH_X1 } from './world/layout';
import { Traffic, seatCharacter } from './ai/traffic';
import { Peds } from './ai/peds';
import { Weather } from './render/weather';
import { FX } from './render/fx';
import { Combat } from './gameplay/combat';
import { Police } from './gameplay/police';
import { Actors } from './gameplay/actors';
import { AudioEngine } from './audio/audio';
import type { Director } from './gameplay/director';
import type { Missions } from './gameplay/missions';

export interface GameHooks {
  onUpdate: ((dt: number) => void)[];
  onFixed: ((dt: number) => void)[];
  onLateUpdate: ((dt: number) => void)[];
}

export class Game {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  physics = new Physics();
  env!: Environment;
  post!: PostFX;
  rig!: CameraRig;
  city!: City;
  input: Input;
  player!: Player;
  vehicles: Vehicle[] = [];
  traffic!: Traffic;
  peds!: Peds;
  weather!: Weather;
  fx!: FX;
  combat!: Combat;
  police!: Police;
  actors!: Actors;
  audio!: AudioEngine;
  director!: Director;   // criado pela interface (precisa da UI)
  missions!: Missions;
  interiors!: import('./world/interiors').Interiors; // criado com o Director
  indoor: import('./world/interiors').Interior | null = null;
  get wanted() { return this.police; }
  get economy() { return this.director?.economy; }
  get stats2() { return this.director?.stats; }
  get collect() { return this.director?.collect; }
  zoneName(x: number, z: number) { return this.director?.zoneName(x, z) ?? ''; }
  saveGame() { return this.director?.saveGame() ?? false; }
  hooks: GameHooks = { onUpdate: [], onFixed: [], onLateUpdate: [] };
  paused = true;
  started = false;
  time = 0;
  fps = 60; frameMs = 16; private fpsAcc = 0; private fpsN = 0;
  resScale = 1; dynScale = 1; private lowN = 0; private goodT = 0;
  clock = new THREE.Clock();
  playerCarLight: THREE.SpotLight[] = [];
  waterLevel = -0.35;
  timeScale = 1;
  stats = { drawCalls: 0, tris: 0 };

  constructor(public canvas: HTMLCanvasElement, public settings: Settings) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera = new THREE.PerspectiveCamera(settings.controls.fov, 16 / 9, 0.15, 3600);
    this.input = new Input(canvas, settings.controls.binds);
    addEventListener('resize', () => this.resize());
  }

  async load(progress: (msg: string, f: number) => void) {
    progress('Física', 0.02);
    await this.physics.init();
    this.env = new Environment(this.scene, this.renderer);
    this.post = new PostFX(this.renderer, this.scene, this.camera);
    this.rig = new CameraRig(this.camera, this.physics);
    this.city = new City(this.scene, this.physics);
    await this.city.build((m, f) => progress(m, 0.05 + f * 0.75));
    progress('Personagens', 0.85);
    await AnimLib.load();
    const tpl = await loadCharTemplate('npc04');
    const ch = new Character(tpl, 'npc04');
    this.scene.add(ch.root);
    const sp = pois.find(p => p.id === 'safehouse')!;
    this.player = new Player(this.physics, ch, new THREE.Vector3(sp.x, 0.3, sp.z));
    this.player.heading = sp.heading;
    this.rig.yaw = sp.heading + Math.PI;
    this.traffic = new Traffic(this);
    this.peds = new Peds(this);
    this.weather = new Weather(this, Math.min(1.3, this.settings.graphics.particles));
    this.fx = new FX(this.scene);
    this.combat = new Combat(this);
    this.police = new Police(this);
    this.actors = new Actors(this);
    this.audio = new AudioEngine(this);
    this.setupImpacts();
    for (let i = 0; i < 2; i++) { const s = new THREE.SpotLight(0xfff1d8, 0, 60, 0.5, 0.45, 1.4); s.castShadow = false; this.playerCarLight.push(s); this.scene.add(s, s.target); } // sempre na cena: evita recompilar shaders ao entrar no carro
    progress('Configurando gráficos', 0.95);
    this.applyGraphics();
    this.resize();
    // pré-constrói quarteirões próximos ao spawn
    for (let i = 0; i < 12; i++) this.city.update(this.player.pos, 0.016, 0);
  }

  applyGraphics() {
    const g = this.settings.graphics;
    this.env.setShadowQuality(g.shadows, g.shadowDist);
    this.renderer.shadowMap.enabled = g.shadows > 0;
    this.post.configure(g);
    this.city.detailDist = g.detailDist;
    this.city.setLampLights(g.lampLights);
    this.traffic?.setDensity(g.traffic);
    if (this.peds) this.peds.max = g.peds;
    this.weather?.setQuality(g.particles);
    this.camera.far = 3600;
    this.env.fog.far = g.viewDist * 1.6; this.env.fog.near = g.viewDist * 0.12;
    this.camera.updateProjectionMatrix();
    this.resScale = g.resScale; this.dynScale = 1;
    this.env.dynamicEnv = g.reflections > 0;
    this.resize();
    saveSettings(this.settings);
    if (this.started) this.precompile(); else this.compiledSig = this.gfxSig();
  }
  private gfxSig() { return `${this.settings.graphics.lampLights}|${this.renderer.shadowMap.enabled}`; }
  // mudar nº de luzes/sombras invalida os shaders de todos os materiais: compila em paralelo
  // (KHR_parallel_shader_compile) e segura a renderização em vez de travar a thread principal por segundos
  compiling = false;
  compiledSig = '';
  onCompile?: (on: boolean) => void;
  precompile() {
    if (this.compiling) return;
    // só há recompilação se a "assinatura" de luzes/sombras mudou
    const sig = this.gfxSig();
    if (sig === this.compiledSig) return;
    this.compiledSig = sig;
    this.compiling = true;
    this.onCompile?.(true);
    const done = () => { if (!this.compiling) return; this.compiling = false; this.onCompile?.(false); };
    const to = setTimeout(done, 30000);
    this.renderer.compileAsync(this.scene, this.camera).catch(() => {}).finally(() => { clearTimeout(to); done(); });
  }
  resize() {
    const w = innerWidth, h = innerHeight;
    const pr = Math.min(devicePixelRatio, 2) * this.resScale * this.dynScale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.post?.setSize(w, h, pr);
  }

  async spawnVehicle(id: string, pos: THREE.Vector3, heading: number, opts: { paint?: number; kinematic?: boolean } = {}) {
    const v = await Vehicle.create(id, this.physics, pos, heading, opts);
    this.scene.add(v.root);
    this.vehicles.push(v);
    return v;
  }
  removeVehicle(v: Vehicle) {
    const i = this.vehicles.indexOf(v); if (i >= 0) this.vehicles.splice(i, 1);
    v.dispose(this.physics);
  }

  // ---------- entrar / sair de veículo ----------
  nearestVehicle(maxD = 4) {
    let best: Vehicle | null = null, bd = maxD;
    const p = this.player.pos;
    for (const v of this.vehicles) {
      if (v.destroyed) continue;
      const d = v.position().distanceTo(p) - v.size.z * 0.3;
      if (d < bd) { bd = d; best = v; }
    }
    return best;
  }
  enterVehicle(v: Vehicle) {
    const p = this.player;
    if (v.driver && v.driver !== p) { v.driver.onCarjacked?.(p); this.events.emit('carjack', v); }
    p.vehicle = v; v.driver = p; v.engineOn = true;
    if (v.kinematic) v.setKinematic(false);
    v.persistent = true;
    p.enableCollider(false);
    p.state = 'drive';
    p.char.root.removeFromParent();
    seatCharacter(v, p.char);
    for (const s of this.playerCarLight) v.attachHeadlight(s);
    this.playerCarLight[0].position.x = -v.size.x * 0.3; this.playerCarLight[1].position.x = v.size.x * 0.3;
    this.events.emit('enterVehicle', v);
  }
  exitVehicle() {
    const p = this.player, v = p.vehicle; if (!v) return;
    v.detachHeadlights();
    v.driver = null; v.throttle = 0; v.brake = 0.3; v.handbrake = true; v.steer = 0;
    p.vehicle = null;
    p.char.root.removeFromParent(); this.scene.add(p.char.root);
    // sai pelo lado do motorista; se bloqueado, pelo outro lado / por cima
    const q = v.root.quaternion;
    const candidates = [v.doorOffset.clone(), v.doorOffset.clone().setX(-v.doorOffset.x), new THREE.Vector3(0, v.size.y + 0.3, 0)];
    let out = v.position();
    for (const c of candidates) {
      const wp = c.applyQuaternion(q).add(v.position()); wp.y = Math.max(wp.y, v.position().y - 0.2);
      const blocked = !this.physics.lineOfSight(v.position().add(new THREE.Vector3(0, 0.6, 0)), wp.clone().add(new THREE.Vector3(0, 0.6, 0)));
      if (!blocked) { out = wp; break; }
    }
    p.setPosition(out.setY(this.physics.groundHeight(out.x, out.z, out.y + 3) + 0.05));
    p.heading = v.heading();
    p.enableCollider(true);
    p.state = 'idle';
    this.events.emit('exitVehicle', v);
  }

  // ---------- dano ----------
  damagePlayer(n: number, from?: THREE.Vector3) {
    const p = this.player; if (p.dead || this.godMode) return;
    p.damage(n);
    this.events.emit('playerHurt', n, from);
    if (p.dead) this.events.emit('playerDied');
  }
  godMode = false;
  private fpClip: THREE.Plane | null = null; private tmpV = new THREE.Vector3();
  // colisões de veículos: dano proporcional à força de contato
  // colisões: o contato marca o veículo; o dano vem da variação de velocidade medida (robusta a picos de força
  // de interpenetração, que o Rapier gera ao separar corpos sobrepostos)
  private setupImpacts() {
    this.physics.forceListeners.push((h1, h2, mag) => {
      for (const h of [h1, h2]) {
        const o = this.physics.ownerOf(h);
        if (o?.kind !== 'vehicle') continue;
        const v = o.ref as Vehicle;
        if (mag / (v.def.mass * 9.81) < 4) continue;
        const other = this.physics.ownerOf(h === h1 ? h2 : h1);
        v.contactT = this.time; v.contactOther = other || null;
      }
    });
  }
  private crashCheck() {
    for (const v of this.vehicles) {
      if (v.kinematic) { v.prevVel.set(0, 0, 0); v.age = 0; continue; }
      const lv = v.body.linvel();
      const cur = new THREE.Vector3(lv.x, lv.y, lv.z);
      const dv = cur.distanceTo(v.prevVel);
      v.prevVel.copy(cur); v.age += 1;
      if (v.age < 30 || this.time - v.contactT > 0.12 || dv < 3.2) continue;
      if (this.time - v.lastImpact < 0.2) continue;
      v.lastImpact = this.time;
      const k = Math.min(1, (dv - 3.2) / 14);
      v.applyDamage((dv - 3.2) * 45);
      this.events.emit('crash', v, k);
      const other = v.contactOther;
      if (v === this.player.vehicle) {
        this.rig.shake = Math.max(this.rig.shake, 0.3 + k);
        if (dv > 11) this.damagePlayer(Math.min(45, (dv - 11) * 5));
      }
      if (other?.kind === 'vehicle' && (other.ref as Vehicle).aiData) this.traffic.abandon((other.ref as Vehicle).aiData, false);
      if (v.aiData) this.traffic.abandon(v.aiData, false);
      if (v.def.cls === 'police' && other?.kind === 'vehicle' && other.ref === this.player.vehicle) this.police.crime(2, v.position(), 0, true);
      if (other?.kind === 'vehicle' && other.ref === this.player.vehicle) (v as any).lastHitByPlayer = true;
    }
  }

  // ---------- laço principal ----------
  events = new (class { private m = new Map<string, Function[]>(); on(e: string, f: Function) { (this.m.get(e) || this.m.set(e, []).get(e)!).push(f); } emit(e: string, ...a: any[]) { for (const f of this.m.get(e) || []) f(...a); } })();

  frame() {
    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.1);
    this.trackFps(rawDt);
    if (!this.paused) this.update(dt);
    else this.input.endFrame();
    this.audio?.update(dt);
    this.render(dt);
  }

  private update(dt: number) {
    const inp = this.input, p = this.player, s = this.settings;
    this.time += dt;
    if (inp.locked) this.rig.look(inp.mouseDX, inp.mouseDY, s.controls.sens, s.controls.invertY);
    if (inp.hit('camera')) this.rig.firstPerson = !this.rig.firstPerson;
    if (inp.wheel && !p.vehicle) this.rig.dist = THREE.MathUtils.clamp(this.rig.dist + inp.wheel * 0.5, 2.2, 8);

    // entrar/sair
    if (inp.hit('enter') && !p.dead) {
      if (p.vehicle) this.exitVehicle();
      else { const v = this.nearestVehicle(); if (v) this.enterVehicle(v); }
    }
    // controle do veículo do jogador
    if (p.vehicle) {
      const v = p.vehicle;
      v.throttle = inp.axis('back', 'forward');
      v.steer = -inp.axis('left', 'right');
      v.handbrake = inp.down('handbrake');
      v.brake = 0;
      if (inp.hit('lights')) v.lightsOn = !v.lightsOn;
      if (inp.hit('radio')) this.audio.nextStation();
    }
    this.combat.update(dt);
    for (const f of this.hooks.onUpdate) f(dt);

    // física em passo fixo
    const camYaw = this.rig.yaw;
    p.inWater = !p.vehicle && p.pos.x > BEACH_X1 - 6 && p.pos.y < this.waterLevel - 0.9;
    this.physics.update(dt, h => {
      if (!p.vehicle) p.stepOnFoot(h, inp, camYaw, p.inWater ? this.waterLevel : null);
      for (const v of this.vehicles) v.physicsStep(h);
      for (const f of this.hooks.onFixed) f(h);
    });
    for (const v of this.vehicles) v.sync(dt);
    this.crashCheck();
    this.traffic.update(dt);
    this.peds.update(dt);
    this.police.update(dt);
    this.actors.update(dt);
    this.director?.update(dt);
    this.missions?.update(dt);
    if (!p.vehicle) { p.syncVisual(); p.animate(this.combat.animKind()); }
    else p.pos.copy(p.vehicle.position());
    p.char.update(dt);

    // ambiente
    this.weather.indoor = !!this.indoor; this.env.indoor = !!this.indoor; this.city.indoorLights = this.indoor ? this.indoor.lightsW : null;
    this.weather.update(dt);
    this.env.update(dt, p.pos, this.camera, this.timeScale);
    this.city.update(this.camera.position, dt, this.env.night);
    this.interiors?.update(dt);
    const night = this.env.night;
    for (const v of this.vehicles) {
      const on = v.lightsOn || (v.engineOn && night > 0.35) || (v === p.vehicle && night > 0.35);
      v.setLights(on, v.throttle < 0 && v.speed > 0.5 || v.brake > 0, night);
    }
    // câmera
    const v = p.vehicle;
    const head = p.char.bones['head'] ? p.char.bones['head'].getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.08, 0)) : p.pos.clone().setY(p.pos.y + 1.65);
    this.rig.update(dt, v ? v.position() : p.pos, {
      vehHeading: v ? v.heading() : undefined, vehSpeed: v?.speed, vehSize: v?.size.z, headPos: head,
      aiming: p.aiming, sprint: p.state === 'sprint', excludeBody: v ? v.body : p.body,
    });
    // esconde a cabeça do personagem em 1ª pessoa
    const headBone = p.char.bones['head'];
    if (headBone) headBone.scale.setScalar(this.rig.firstPerson && !v ? 0.01 : 1);
    // plano de corte na altura do pescoço (materiais próprios do jogador): o rosto não invade a câmera em 1ª pessoa
    if (!this.fpClip) {
      this.fpClip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);
      this.renderer.localClippingEnabled = true;
      p.char.root.traverse((o: any) => { if (o.isMesh) { o.material = Array.isArray(o.material) ? o.material.map((m: any) => m.clone()) : o.material.clone(); for (const m of [].concat(o.material)) (m as any).clippingPlanes = [this.fpClip]; } });
    }
    const neck = p.char.bones['neck_01'];
    this.fpClip.constant = this.rig.firstPerson && !v && neck ? neck.getWorldPosition(this.tmpV).y + 0.04 : 1e6;
    this.combat.lateUpdate();
    this.fx.update(dt, this.renderer.domElement.height);
    for (const f of this.hooks.onLateUpdate) f(dt);
    inp.endFrame();
  }

  private render(dt: number) {
    const info = this.renderer.info;
    info.autoReset = false; info.reset();
    if (this.compiling) return;
    if (this.started) this.post.draw(dt); else this.renderer.render(this.scene, this.camera);
    this.stats.drawCalls = info.render.calls; this.stats.tris = info.render.triangles;
  }

  private trackFps(raw: number) {
    this.fpsAcc += raw; this.fpsN++;
    if (this.fpsAcc > 0.5) {
      this.fps = this.fpsN / this.fpsAcc; this.frameMs = this.fpsAcc / this.fpsN * 1000;
      this.fpsAcc = 0; this.fpsN = 0;
      // resolução dinâmica para manter ~55+ fps
      const g = this.settings.graphics;
      // amostras de 0,5 s; ignora soluços isolados (streaming/shaders) e sobe de novo após FPS estável.
      // (com vsync de 60 Hz o FPS nunca passa de 60, então "subir" não pode exigir > 60)
      if (g.dynamicRes && !this.paused && this.started && !this.compiling && this.time > 8) {
        const old = this.dynScale;
        if (this.fps < 48) { if (++this.lowN >= 3) { this.dynScale = Math.max(0.6, this.dynScale - 0.08); this.lowN = 0; this.goodT = -4; } }
        else this.lowN = 0;
        if (this.fps >= 57) this.goodT += 0.5; else this.goodT = Math.min(this.goodT, 0);
        if (this.goodT >= 4 && this.dynScale < 1) { this.dynScale = Math.min(1, this.dynScale + 0.05); this.goodT = 0; }
        if (old !== this.dynScale) this.resize();
      }
    }
  }
  vehicleDefs() { return VEH_DEFS; }
}
