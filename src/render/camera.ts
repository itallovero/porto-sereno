import * as THREE from 'three';
import { Physics, G, groups } from '../physics/physics';

// Câmera orbital em 3ª pessoa com colisão, suavização e comportamento contextual (a pé, mira, veículo),
// e modo de 1ª pessoa.
export class CameraRig {
  yaw = Math.PI; pitch = -0.12;
  dist = 4.2; curDist = 4.2;
  firstPerson = false;
  target = new THREE.Vector3();
  smoothTarget = new THREE.Vector3();
  shake = 0;
  fovBase = 70; fovCur = 70;
  mode: 'foot' | 'aim' | 'vehicle' | 'cutscene' = 'foot';
  vehicleYawFollow = true;
  private lastMouse = 0;
  private tmp = new THREE.Vector3();
  cut: { pos: THREE.Vector3; look: THREE.Vector3 } | null = null;

  constructor(public cam: THREE.PerspectiveCamera, private physics: Physics) {}

  look(dx: number, dy: number, sens: number, invert: boolean) {
    const k = 0.0022 * sens;
    this.yaw -= dx * k;
    this.pitch -= dy * k * (invert ? -1 : 1);
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.35, this.firstPerson ? 1.3 : 0.85);
    if (dx || dy) this.lastMouse = performance.now();
  }

  update(dt: number, focus: THREE.Vector3, opts: { vehHeading?: number; vehSpeed?: number; vehSize?: number; headPos?: THREE.Vector3; aiming?: boolean; sprint?: boolean; excludeBody?: any }) {
    if (this.cut) {
      this.cam.position.lerp(this.cut.pos, Math.min(1, dt * 2.5));
      this.cam.lookAt(this.cut.look);
      return;
    }
    const inVeh = opts.vehHeading !== undefined;
    this.mode = inVeh ? 'vehicle' : opts.aiming ? 'aim' : 'foot';
    // distância contextual
    let want = this.mode === 'vehicle' ? 4.5 + (opts.vehSize || 4.5) * 0.55 : this.mode === 'aim' ? 1.9 : this.dist;
    if (inVeh && opts.vehSpeed) want += Math.min(Math.abs(opts.vehSpeed) / 35, 1) * 1.6;
    // veículo: câmera volta para trás do carro quando o mouse fica parado
    if (inVeh && performance.now() - this.lastMouse > 1400 && Math.abs(opts.vehSpeed || 0) > 3) {
      const behind = opts.vehHeading! + Math.PI;
      let d = behind - this.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      this.yaw += d * Math.min(1, dt * 2.2);
      this.pitch += (-0.2 - this.pitch) * Math.min(1, dt * 1.5);
    }
    // alvo suavizado (amortece trepidação de passos/suspensão)
    const h = inVeh ? 1.4 : this.mode === 'aim' ? 1.55 : 1.6;
    this.target.set(focus.x, focus.y + h, focus.z);
    if (this.smoothTarget.lengthSq() === 0) this.smoothTarget.copy(this.target);
    const k = inVeh ? 12 : 16;
    this.smoothTarget.lerp(this.target, Math.min(1, dt * k));
    // FOV dinâmico
    const fovWant = this.fovBase + (inVeh ? Math.min(Math.abs(opts.vehSpeed || 0) / 50, 1) * 14 : 0) + (opts.sprint ? 6 : 0) - (this.mode === 'aim' ? 14 : 0);
    this.fovCur += (fovWant - this.fovCur) * Math.min(1, dt * 4);
    if (Math.abs(this.cam.fov - this.fovCur) > 0.01) { this.cam.fov = this.fovCur; this.cam.updateProjectionMatrix(); }

    const dir = this.tmp.set(Math.sin(this.yaw) * Math.cos(this.pitch), -Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    if (this.firstPerson && opts.headPos && !inVeh) {
      this.cam.position.copy(opts.headPos);
      this.cam.lookAt(opts.headPos.clone().sub(dir));
    } else {
      // ombro direito ao mirar
      const shoulder = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw)).multiplyScalar(this.mode === 'aim' ? 0.55 : this.mode === 'foot' ? 0.25 : 0);
      const pivot = this.smoothTarget.clone().add(shoulder);
      // colisão: raio do pivô até a posição desejada
      const hit = this.physics.raycast(pivot, dir, want + 0.3, groups(0xffff, G.WORLD | G.VEH), opts.excludeBody);
      const allowed = hit ? Math.max(0.6, hit.toi - 0.3) : want;
      this.curDist = allowed < this.curDist ? allowed : this.curDist + (allowed - this.curDist) * Math.min(1, dt * 3);
      this.cam.position.copy(pivot).addScaledVector(dir, this.curDist);
      this.cam.lookAt(pivot);
    }
    if (this.shake > 0) {
      this.cam.position.x += (Math.random() - 0.5) * this.shake * 0.12;
      this.cam.position.y += (Math.random() - 0.5) * this.shake * 0.12;
      this.shake = Math.max(0, this.shake - dt * 3);
    }
  }
  // direção para onde a câmera olha (mira)
  aimRay() {
    const d = new THREE.Vector3(); this.cam.getWorldDirection(d);
    return { origin: this.cam.position.clone(), dir: d };
  }
}
