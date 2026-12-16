import * as THREE from 'three';
import type { Game } from '../game';
import type { UI } from '../ui/ui';
import { pois, blocks, BEACH_X0, BEACH_X1, SEA_X, SIDEWALK } from '../world/layout';
import { readSave, writeSave, SaveData, deleteSave } from '../core/save';
import { WEAPONS } from './combat';
import { PAINTS, Vehicle } from '../entities/vehicle';
import { loadGLTF } from '../core/assets';
import { Marker } from './actors';

const ZONE_NAMES: Record<string, string> = { centro: 'Centro', orla: 'Orla', industrial: 'Porto Velho', residencial: 'Jardim Sereno', parque: 'Parque das Amendoeiras', comercial: 'Bairro Comercial' };
export const fmt = (n: number) => 'R$ ' + Math.round(n).toLocaleString('pt-BR');

interface Interact { id: string; pos: THREE.Vector3; r: number; vehicle?: boolean; label: () => string | null; act: () => void }

// ---------------------------------------------------------------------------
// Diretor de jogo: economia, lojas, interações, morte/prisão, salvamento,
// pacotes escondidos, eventos aleatórios e estatísticas.
// ---------------------------------------------------------------------------
export class Director {
  economy = { money: 0, snacks: 0 };
  stats = { kills: 0, distance: 0, stolen: 0, maxWanted: 0, playTime: 0, races: 0, fares: 0 };
  collect = { found: new Set<string>() };
  interactables: Interact[] = [];
  packages: { id: string; pos: THREE.Vector3; obj: THREE.Object3D | null }[] = [];
  private lastPos = new THREE.Vector3();
  private bustT = 0; private lastBust = 0;
  private downT = -1; private downKind: 'dead' | 'busted' = 'dead';
  private eventT = 150 + Math.random() * 120;
  private eventActive: any = null;
  private destroyedSeen = new WeakSet<Vehicle>();
  private smoke = new Map<Vehicle, any>();
  private poiMarkers: Marker[] = [];

  constructor(private game: Game, private ui: UI) {
    const ev = game.events;
    ev.on('hitMarker', () => ui.hitMarker());
    ev.on('pedKilled', (_p: any, byPlayer: boolean) => { if (byPlayer) this.stats.kills++; });
    ev.on('npcKilled', (_p: any, byPlayer: boolean) => { if (byPlayer) this.stats.kills++; });
    ev.on('copKilled', () => this.stats.kills++);
    ev.on('carjack', () => this.stats.stolen++);
    ev.on('wantedLevel', (n: number, old: number) => {
      this.stats.maxWanted = Math.max(this.stats.maxWanted, n);
      if (n > old && n > 0 && old === 0) ui.notify('A polícia está atrás de você. Fuja do campo de visão das viaturas para despistar.');
    });
    ev.on('wantedLost', () => ui.notify('Você despistou a polícia.'));
    ev.on('playerDied', () => this.down('dead'));
    ev.on('radio', (st: number) => ui.notify(st === 0 ? 'Rádio desligado' : st === 1 ? '📻 <b>Sereno FM</b> · bossa e lo-fi' : '📻 <b>Batida do Porto</b> · eletrônica', 2200));
    ev.on('enterVehicle', () => { if (game.settings.audio.radio && game.audio.station === 0 && Math.random() < 0.7) game.audio.nextStation(); });
    // atendente da lanchonete aparece quando Rafa entra; some ao sair
    ev.on('enterInterior', (id: string) => { if (id === 'lanchonete') { const it = game.interiors.get(id); game.actors.spawn(it.w(0, -4 + 1.0, 0.5), { model: 'npc06', weapon: 'none', hp: 60, heading: 0, tag: 'interior' }); } });
    ev.on('exitInterior', () => game.actors.clear('interior'));
    ev.on('dryFire', () => ui.notify('Sem munição. Compre mais no Arsenal Sereno.', 2500));
  }

  async init() {
    const g = this.game;
    // --- interações dos pontos de interesse ---
    const P = (id: string) => { const p = pois.find(q => q.id === id)!; return new THREE.Vector3(p.x, g.physics.groundHeight(p.x, p.z, 5), p.z); };
    const safe = P('safehouse'), ars = P('arsenal'), food = P('lanchonete'), shop = P('oficina');
    this.interactables.push(
      { id: 'safehouse', pos: safe, r: 2.2, label: () => 'Entrar · Apartamento do Rafa', act: () => this.enterInterior('apartamento') },
      { id: 'arsenal', pos: ars, r: 2.2, label: () => 'Arsenal Sereno', act: () => this.arsenalMenu() },
      { id: 'food', pos: food, r: 2.2, label: () => 'Entrar · Lanchonete Brisa', act: () => this.enterInterior('lanchonete') },
      { id: 'garage', pos: shop, r: 5, vehicle: true, label: () => 'Oficina do Zé', act: () => this.garageMenu() },
    );
    // interiores acessíveis (construídos sob demanda na primeira entrada)
    const { Interiors, interiorDefs } = await import('../world/interiors');
    const door = (id: string, pos: THREE.Vector3) => ({ pos, heading: pois.find(q => q.id === id)!.heading ?? 0 });
    g.interiors = new Interiors(g, interiorDefs({ safehouse: door('safehouse', safe), lanchonete: door('lanchonete', food) }, { safe: () => this.safehouseMenu(), food: () => this.foodMenu() }));
    // marcadores discretos nas portas
    for (const it of this.interactables) this.poiMarkers.push(new Marker(g.scene, it.pos.clone(), it.vehicle ? 4.2 : 1.1, it.vehicle ? 0x4fc3ff : 0xf2b23a, it.vehicle ? 1.4 : 2.2, false));
    // --- pacotes escondidos ---
    await this.placePackages();
    this.lastPos.copy(g.player.pos);
  }

  zoneName(x: number, z: number) {
    if (x > SEA_X) return 'Baía do Sereno';
    if (x > BEACH_X0 - 4) return 'Praia do Sereno';
    const b = blocks.find(b => x >= b.x0 - 6 && x <= b.x1 + 6 && z >= b.z0 - 6 && z <= b.z1 + 6);
    return b ? ZONE_NAMES[b.zone] || 'Porto Sereno' : 'Porto Sereno';
  }

  // ---------- pacotes ----------
  private async placePackages() {
    const g = this.game;
    const spots: [string, number, number][] = [];
    const pick = (id: string, fx: number, fz: number) => { const b = blocks.find(b => b.id === id); if (b) spots.push([`pk_${id}`, b.x0 + (b.x1 - b.x0) * fx, b.z0 + (b.z1 - b.z0) * fz]); };
    // cantos de calçada, praças e beco de cada região (posições fixas, iguais em todo jogo)
    pick('b0_0', 0.02, 0.02); pick('b1_3', 0.5, 0.5); pick('b4_6', 0.5, 0.5); pick('b2_6', 0.98, 0.98); pick('b3_1', 0.02, 0.98);
    pick('b5_4', 0.98, 0.02); pick('b0_5', 0.02, 0.5); pick('b3_3', 0.98, 0.02);
    spots.push(['pk_praia_n', (BEACH_X0 + BEACH_X1) / 2 + 10, -200], ['pk_praia_s', BEACH_X1 - 8, 250]);
    let model: THREE.Object3D | null = null;
    try { model = (await loadGLTF('props/crate.glb')).scene; } catch { model = null; }
    for (const [id, x, z] of spots.slice(0, 10)) {
      const pos = new THREE.Vector3(x, g.physics.groundHeight(x, z, 40), z);
      let obj: THREE.Object3D | null = null;
      if (model && !this.collect.found.has(id)) {
        obj = model.clone(true); obj.scale.setScalar(0.42); obj.position.copy(pos).setY(pos.y + 0.22);
        obj.rotation.y = (x * 7.13 + z) % 6.28;
        obj.traverse((o: any) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        g.scene.add(obj);
      }
      this.packages.push({ id, pos, obj });
    }
  }
  private refreshPackages() { for (const p of this.packages) if (this.collect.found.has(p.id) && p.obj) { p.obj.removeFromParent(); p.obj = null; } }

  // ---------- menus ----------
  private safehouseMenu() {
    const g = this.game;
    this.ui.choice('Apartamento do Rafa', 'Descanse, salve o progresso e passe o tempo.', () => [
      { label: 'Salvar jogo', sub: g.police.level > 0 ? false as any : 'Grava o progresso neste navegador', disabled: g.police.level > 0 ? 'Despiste a polícia antes' : false, fn: () => { this.saveGame(); this.ui.notify('Jogo salvo.'); return true; } },
      { label: 'Dormir até as 8h', sub: 'Recupera toda a saúde e salva', disabled: g.police.level > 0 ? 'Despiste a polícia antes' : false, fn: () => { this.sleepUntil(8); return true; } },
      { label: 'Dormir até as 20h', sub: 'Para ver a cidade acesa', disabled: g.police.level > 0 ? 'Despiste a polícia antes' : false, fn: () => { this.sleepUntil(20); return true; } },
    ]);
  }
  private sleepUntil(h: number) {
    const g = this.game;
    if (g.env.hour > h) g.env.day++;
    g.env.hour = h; g.player.health = g.player.maxHealth;
    this.saveGame();
    this.ui.banner('BOM DIA', `${String(h).padStart(2, '0')}:00 · jogo salvo`, '#f2b23a');
  }
  private arsenalMenu() {
    const g = this.game, c = g.combat;
    const items: any[] = [];
    for (const id of ['pistol', 'stun', 'rifle', 'sniper']) {
      const d = WEAPONS[id]; const own = c.owned.find(o => o.def.id === id);
      if (!own) items.push({ label: d.name, sub: `Dano ${d.dmg || 'atordoante'} · pente ${d.clip}`, price: d.price, disabled: id === 'sniper' && !g.missions.done.includes('m4') ? 'Disponível após "Carro Quente"' : false, fn: () => { this.pay(d.price); c.give(id, d.clip * 2).then(() => c.equip(c.owned.findIndex(o => o.def.id === id))); this.ui.notify(`${d.name} comprado.`); } });
      else items.push({ label: `Munição · ${d.name}`, sub: `+${d.ammoPack} balas (${own.clip + own.reserve}/${d.maxReserve + d.clip})`, price: d.ammoPrice, disabled: own.reserve >= d.maxReserve ? 'Estoque cheio' : false, fn: () => { this.pay(d.ammoPrice); c.give(id, d.ammoPack); } });
    }
    items.push({ label: 'Colete balístico', sub: `Absorve 70% do dano (atual ${Math.round(g.player.armor)}%)`, price: 800, disabled: g.player.armor >= 100 ? 'Colete completo' : false, fn: () => { this.pay(800); g.player.armor = 100; } });
    this.ui.choice('Arsenal Sereno', 'Armas e munição — pagamento em espécie, sem perguntas.', () => items.map(i => ({ ...i })));
  }
  private foodMenu() {
    const g = this.game;
    this.ui.choice('Lanchonete Brisa', 'Pastel, caldo de cana e o melhor X-tudo da orla.', () => [
      { label: 'Refeição completa', sub: 'Recupera toda a saúde', price: 60, disabled: g.player.health >= g.player.maxHealth ? 'Saúde já está cheia' : false, fn: () => { this.pay(60); g.player.health = g.player.maxHealth; } },
      { label: 'Lanche para viagem', sub: `Coma depois com E (+35 de saúde). Você tem ${this.economy.snacks}/5`, price: 25, disabled: this.economy.snacks >= 5 ? 'Já está carregando 5' : false, fn: () => { this.pay(25); this.economy.snacks++; } },
      { label: 'Fazer entregas (bico)', sub: g.missions.sideBusy() ? 'Termine a atividade atual primeiro' : 'Leve 3 pedidos pela cidade antes do tempo acabar. Precisa de um veículo.', disabled: g.missions.sideBusy() ? 'Ocupado' : false, fn: () => { g.missions.startDeliveries(); return true; } },
    ]);
  }
  private garageMenu() {
    const g = this.game, v = g.player.vehicle;
    if (!v) return;
    const dmg = 1 - v.health / 1000;
    const repairCost = Math.round(80 + dmg * 520);
    this.ui.choice('Oficina do Zé', 'Conserto, pintura nova e uma ficha limpa.', () => [
      { label: 'Consertar o carro', sub: `Lataria e motor (${Math.round(v.health / 10)}% de integridade)`, price: repairCost, disabled: v.health >= 999 ? 'Carro em perfeito estado' : false, fn: () => { this.pay(repairCost); v.repair(); } },
      { label: 'Pintura nova', sub: g.police.level > 0 ? 'A polícia perde o rastro do carro' : 'Cor aleatória', price: 500, disabled: !v.def.colorable ? 'Este modelo não aceita pintura' : g.police.level >= 4 ? 'Procurado demais — despiste antes' : false, fn: () => {
        this.pay(500); v.repair();
        v.setPaint(PAINTS[Math.floor(Math.random() * PAINTS.length)]);
        if (g.police.level > 0) { g.police.setLevel(0); this.ui.notify('Carro pintado. A polícia perdeu o rastro.'); }
        return true;
      } },
    ]);
  }
  pay(n: number) { this.economy.money = Math.max(0, this.economy.money - n); }
  earn(n: number, why?: string) { this.economy.money += n; if (why) this.ui.notify(`<b style="color:#7fdc8a">+${fmt(n)}</b> · ${why}`, 3000); }

  private enterInterior(id: string) {
    if (this.game.police.level > 0) { this.ui.notify('Despiste a polícia antes de entrar.', 3000); return; }
    this.game.interiors.enter(id);
  }

  // ---------- salvar / carregar ----------
  saveGame(force = false) {
    const g = this.game, p = g.player;
    if (!force && (p.vehicle || g.police.level > 0 || g.missions.active)) return false;
    const weapons: SaveData['weapons'] = {};
    for (const w of g.combat.owned) weapons[w.def.id] = { owned: true, ammo: w.reserve, mag: w.clip };
    const sp = pois.find(q => q.id === 'safehouse')!;
    const d: SaveData = {
      version: 1, savedAt: Date.now(), money: this.economy.money, health: p.health, armor: p.armor,
      pos: [p.pos.x, p.pos.y, p.pos.z], heading: p.heading, time: g.env.hour, day: g.env.day,
      missionIndex: g.missions.index, missionsDone: [...g.missions.done], sideDone: { ...g.missions.side, snacks: this.economy.snacks },
      packages: [...this.collect.found], weapons, stats: { ...this.stats }, ownedCars: [],
    };
    if (p.vehicle) d.pos = [sp.x, 0, sp.z];
    if (g.indoor) { const dp = g.indoor.def.door; d.pos = [dp.x, dp.y, dp.z]; d.heading = g.indoor.def.doorHeading; } // salva na porta
    writeSave(d);
    return true;
  }
  async loadGame(newGame: boolean) {
    const g = this.game, p = g.player;
    if (newGame) {
      deleteSave();
      this.economy.money = 250; this.economy.snacks = 1;
      await g.combat.give('pistol', 27);
      g.combat.equip(-1);
      g.env.hour = 17.2;
      return null;
    }
    const s = readSave(); if (!s) return null;
    this.economy.money = s.money; this.economy.snacks = s.sideDone?.snacks ?? 0;
    p.health = s.health; p.armor = s.armor;
    p.setPosition(new THREE.Vector3(s.pos[0], s.pos[1] + 0.1, s.pos[2])); p.heading = s.heading; g.rig.yaw = s.heading + Math.PI;
    g.env.hour = s.time; g.env.day = s.day;
    for (const k of s.packages) this.collect.found.add(k);
    this.refreshPackages();
    Object.assign(this.stats, s.stats);
    for (const [id, w] of Object.entries(s.weapons)) if (w.owned && WEAPONS[id]) { const inst = await g.combat.give(id, 0); inst.clip = w.mag; inst.reserve = w.ammo; }
    g.combat.equip(-1);
    return s;
  }

  // ---------- morte e prisão ----------
  private down(kind: 'dead' | 'busted') {
    if (this.downT >= 0) return;
    const g = this.game;
    this.downT = 0; this.downKind = kind;
    if (kind === 'busted') { g.player.dead = true; g.player.char.play('Idle_Loop'); g.player.char.playUpper(null); }
    if (g.player.vehicle) { g.exitVehicle(); if (kind === 'dead') g.player.dead = true; }
    this.ui.banner(kind === 'dead' ? 'APAGOU' : 'ENQUADRADO', kind === 'dead' ? 'Você foi parar no pronto-socorro.' : 'A polícia te pegou.', kind === 'dead' ? '#e0483a' : '#4fa3ff', 4200);
    g.missions.fail(kind === 'dead' ? 'Você morreu.' : 'Você foi preso.');
    g.events.emit(kind === 'dead' ? 'wasted' : 'busted');
  }
  private respawn() {
    const g = this.game, p = g.player;
    const sp = pois.find(q => q.id === 'safehouse')!;
    const fee = Math.min(this.economy.money, Math.max(100, Math.round(this.economy.money * 0.08)));
    this.pay(fee);
    if (this.downKind === 'busted') { for (const w of g.combat.owned) { w.reserve = Math.floor(w.reserve / 2); } }
    g.police.clear(); g.actors.clear();
    if (g.indoor) g.interiors.leaveNow();
    p.dead = false; p.health = p.maxHealth; p.armor = 0; p.state = 'idle';
    p.setPosition(new THREE.Vector3(sp.x, g.physics.groundHeight(sp.x, sp.z, 5) + 0.05, sp.z));
    p.heading = sp.heading ?? 0; g.rig.yaw = p.heading + Math.PI;
    p.char.play('Idle_Loop', { fade: 0.01, restart: true });
    g.env.hour = (g.env.hour + 6) % 24;
    this.ui.notify(this.downKind === 'dead' ? `O pronto-socorro cobrou ${fmt(fee)}. Rafa voltou para casa para se recuperar.` : `A fiança custou ${fmt(fee)} e metade da sua munição ficou com a polícia.`, 6000);
    this.downT = -1;
  }

  // ---------- atualização ----------
  update(dt: number) {
    const g = this.game, p = g.player, inp = g.input;
    this.stats.playTime += dt;
    // distância percorrida
    const cur = p.vehicle ? p.vehicle.position() : p.pos;
    const dd = cur.distanceTo(this.lastPos); if (dd < 50) this.stats.distance += dd; this.lastPos.copy(cur);
    // morte / prisão
    if (this.downT >= 0) { this.downT += dt; if (this.downT > 4.5) this.respawn(); return; }
    const bt = (g as any).bustT || 0;
    if (bt === this.lastBust) (g as any).bustT = 0; this.lastBust = (g as any).bustT || 0;
    if (bt > 1.8) { (g as any).bustT = 0; this.down('busted'); return; }
    // carros destruídos explodem; carros muito danificados soltam fumaça
    for (const v of g.vehicles) {
      if (v.destroyed && !this.destroyedSeen.has(v)) {
        this.destroyedSeen.add(v);
        const vp = v.position();
        g.fx.explosion(vp.clone().setY(vp.y + 0.8));
        g.events.emit('explosion', vp);
        g.rig.shake = Math.max(g.rig.shake, Math.max(0, 1.4 - vp.distanceTo(g.camera.position) / 30));
        v.body.applyImpulse({ x: 0, y: v.def.mass * 4.5, z: 0 }, true);
        v.body.applyTorqueImpulse({ x: v.def.mass * (Math.random() - 0.5) * 1.5, y: 0, z: v.def.mass * (Math.random() - 0.5) * 1.5 }, true);
        if (p.vehicle === v) g.damagePlayer(500);
        else if (!p.vehicle && p.pos.distanceTo(vp) < 6) g.damagePlayer((6 - p.pos.distanceTo(vp)) * 18);
        for (const o of g.vehicles) if (o !== v && o.position().distanceTo(vp) < 5) o.applyDamage(260);
        for (const ped of g.peds.near(vp, 6)) g.peds.damage(ped, 120, vp, p.vehicle === v || (v as any).lastHitByPlayer);
        for (const o of g.police.officers) if (o.alive && o.pos.distanceTo(vp) < 6) g.police.damageOfficer(o, 150, false);
        for (const a of g.actors.list) if (a.alive && a.pos.distanceTo(vp) < 6) a.hurt(150, false);
        const id = g.fx.addEmitter(() => v.position().clone().setY(v.position().y + 0.9), 'fire', 1, 25);
        this.smoke.set(v, id);
      } else if (!v.destroyed && v.health < 350 && !this.smoke.has(v)) {
        this.smoke.set(v, g.fx.addEmitter(() => { const q = new THREE.Vector3(0, 0.9, v.size.z * 0.38).applyQuaternion(v.root.quaternion); return v.position().clone().add(q); }, 'smoke', 0.6 + (350 - v.health) / 350, 1e9));
      } else if (!v.destroyed && v.health >= 350 && this.smoke.has(v)) { g.fx.removeEmitter(this.smoke.get(v)!); this.smoke.delete(v); }
    }
    for (const [v, id] of this.smoke) if (!g.vehicles.includes(v)) { g.fx.removeEmitter(id); this.smoke.delete(v); }
    // marcadores
    for (const m of this.poiMarkers) m.update(g.time);
    // pacotes
    for (const pk of this.packages) {
      if (!pk.obj) continue;
      pk.obj.rotation.y += dt * 0.6;
      if (!p.vehicle && p.pos.distanceTo(pk.pos) < 1.5) {
        this.collect.found.add(pk.id); pk.obj.removeFromParent(); pk.obj = null;
        const n = this.collect.found.size;
        this.earn(1000);
        this.ui.banner('PACOTE ESCONDIDO', `${n} de 10 · +${fmt(1000)}`, '#7fdc8a');
        g.events.emit('package', n);
        if (n === 10) { this.earn(10000, 'Todos os pacotes encontrados!'); }
      }
    }
    // interações
    let prompt: string | null = null; let best: Interact | null = null;
    const cands: Interact[] = g.indoor ? g.interiors.activeSpots().map(s => ({ id: 'in', pos: s.pos, r: s.r, label: () => s.label, act: s.act })) : this.interactables;
    for (const it of cands) {
      if (!!it.vehicle !== !!p.vehicle || p.dead) continue;
      const pp = p.vehicle ? p.vehicle.position() : p.pos;
      if (Math.hypot(pp.x - it.pos.x, pp.z - it.pos.z) < it.r) { best = it; break; }
    }
    if (best && !g.indoor && g.missions.blockShops()) best = null;
    if (g.indoor && g.police.level > 0 && !p.dead) { this.ui.notify('A polícia está chegando — Rafa saiu pela porta.', 3000); g.interiors.exit(); }
    if (best) prompt = `<kbd>E</kbd> ${best.label()}`;
    // revistar corpos
    let body: any = null;
    if (!best && !p.vehicle && !p.dead) {
      for (const ped of g.peds.near(p.pos, 1.8)) if (!ped.alive && !(ped as any).looted) { body = ped; break; }
      if (!body) for (const a of g.actors.list) if (!a.alive && !(a as any).looted && a.pos.distanceTo(p.pos) < 1.8) { body = a; break; }
      if (body) prompt = '<kbd>E</kbd> Revistar';
    }
    if (!prompt && !p.vehicle && this.economy.snacks > 0 && p.health < p.maxHealth - 10 && g.police.level === 0) prompt = `<kbd>E</kbd> Comer lanche (${this.economy.snacks})`;
    const mp = g.missions.prompt(); if (mp) prompt = mp;
    this.ui.prompt(prompt);
    if (inp.hit('interact') && !g.missions.interact()) {
      if (best) best.act();
      else if (body) {
        body.looted = true;
        const cash = body.weapon ? 40 + Math.round(Math.random() * 120) : 5 + Math.round(Math.random() * 45);
        this.earn(cash, 'carteira');
        if (body.weapon && Math.random() < 0.7) { g.combat.give(body.weapon.id, Math.round(body.weapon.clip * 0.8)); this.ui.notify(`Pegou munição de ${body.weapon.name}.`, 2500); }
      } else if (this.economy.snacks > 0 && p.health < p.maxHealth) {
        this.economy.snacks--; p.health = Math.min(p.maxHealth, p.health + 35);
        p.char.playUpper('Interact', { once: true, fade: 0.1 });
      }
    }
    this.updateEvent(dt);
  }

  // ---------- eventos aleatórios: assalto de rua ----------
  private async updateEvent(dt: number) {
    const g = this.game, p = g.player;
    if (this.eventActive) {
      const e = this.eventActive;
      if (e.thief && !e.thief.alive && !e.done) { e.done = true; this.earn(e.reward, 'bolsa devolvida à vítima'); this.ui.objective(null); g.missions.side.events = (g.missions.side.events || 0) + 1; }
      e.t += dt;
      if (e.done || e.t > 70 || (e.thief && e.thief.pos.distanceTo(p.pos) > 160)) {
        if (!e.done) this.ui.notify('O ladrão fugiu.');
        if (e.thief) { e.thief.tag = 'old'; }
        this.ui.objective(null); this.eventActive = null; this.eventT = 200 + Math.random() * 200;
      }
      return;
    }
    if (g.missions.active || g.police.level > 0 || p.dead) return;
    this.eventT -= dt;
    if (this.eventT > 0) return;
    this.eventT = 60;
    // escolhe um ponto de calçada próximo, fora da vista direta
    const loops = g.city.pedLoops; if (!loops?.length) return;
    let spot: THREE.Vector3 | null = null;
    for (let i = 0; i < 30 && !spot; i++) {
      const loop = loops[Math.floor(Math.random() * loops.length)];
      const q = loop[Math.floor(Math.random() * loop.length)];
      const v = new THREE.Vector3(q.x, q.y, q.z); const d = v.distanceTo(p.pos);
      if (d > 30 && d < 60) spot = v;
    }
    if (!spot) return;
    this.eventActive = { t: 0, reward: 200 + Math.round(Math.random() * 250), done: false, thief: null };
    const thief = await g.actors.spawn(spot, { weapon: 'pistol', hp: 45, tag: 'thief' });
    thief.gun!.visible = false; (thief as any).flee = true; thief.weapon = { ...thief.weapon, id: 'pistol' };
    this.eventActive.thief = thief;
    this.ui.subtitle('<b>Mulher:</b> Pega ladrão! Ele levou a minha bolsa!', 4000);
    this.ui.objective('Detenha o <b style="color:#e0483a">ladrão</b> e recupere a bolsa.');
  }
  blips() {
    const out: { x: number; z: number; color: string; size?: number; icon?: string; flash?: boolean }[] = [];
    const t = this.eventActive?.thief; if (t && t.alive) out.push({ x: t.pos.x, z: t.pos.z, color: '#e0483a', size: 5 });
    return out;
  }
}
export const SIDEWALK_W = SIDEWALK;
