import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';

const lerp = THREE.MathUtils.lerp;
const clamp = THREE.MathUtils.clamp;
const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);

// Ambiente: céu físico (Preetham), sol/lua com sombras, estrelas, nuvens procedurais,
// neblina atmosférica e mapa de ambiente (PMREM) atualizado conforme a hora.
export class Environment {
  sky = new Sky();
  sun = new THREE.DirectionalLight(0xffffff, 3);
  hemi = new THREE.HemisphereLight(0xbfd4ff, 0x3b3328, 0.6);
  stars: THREE.Points;
  clouds: THREE.Mesh;
  cloudMat: THREE.ShaderMaterial;
  fog = new THREE.Fog(0xaabbcc, 50, 900);
  sunDir = new THREE.Vector3();
  indoor = false; private wasIndoor = false;
  hour = 9;           // 0-24
  day = 1;
  dayLength = 24 * 60; // segundos reais por dia de jogo
  cloudiness = 0.25;   // 0..1 (controlado pelo clima)
  wetness = 0;         // 0..1
  storm = 0;           // relâmpagos
  flash = 0;
  night = 0;           // 0 dia .. 1 noite plena
  private envScene = new THREE.Scene();
  private envSky = new Sky();
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private lastEnvHour = -99;
  private lastEnvCloud = -1;
  envTex: THREE.Texture | null = null;
  shadowDist = 110;
  dynamicEnv = true;

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer) {
    this.sky.scale.setScalar(3200);
    this.sky.frustumCulled = false;
    scene.add(this.sky);
    // limita o HDR do disco solar (evita bloom estourado) — mantém o disco visível
    for (const sk of [this.sky, this.envSky]) {
      sk.material.fragmentShader = sk.material.fragmentShader.replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( min( texColor * uSkyGain, vec3( 7.0 ) ), 1.0 );');
      sk.material.uniforms.uSkyGain = { value: sk === this.sky ? 0.17 : 1.0 }; // céu visível abaixo do limiar do bloom; IBL na escala original
      sk.material.fragmentShader = 'uniform float uSkyGain;\n' + sk.material.fragmentShader;
      sk.material.needsUpdate = true;
    }
    this.envSky.material.uniforms.showSunDisc.value = 0;
    const u = this.sky.material.uniforms;
    u.cloudScale.value = 0.00018; u.cloudSpeed.value = 0.00003; u.cloudElevation.value = 0.55;
    u.turbidity.value = 6; u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.86;
    this.envSky.scale.setScalar(5000);
    const eu = this.envSky.material.uniforms;
    eu.turbidity.value = 6; eu.rayleigh.value = 1.6; eu.mieCoefficient.value = 0.004; eu.mieDirectionalG.value = 0.86;
    this.envScene.add(this.envSky);
    this.envGround = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x3a3a3c, side: THREE.BackSide }));
    this.envScene.add(this.envGround);
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.03;
    scene.add(this.sun, this.sun.target, this.hemi);
    scene.fog = this.fog;

    // estrelas
    const n = 3000; const p = new Float32Array(n * 3); const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = new THREE.Vector3().randomDirection(); v.y = Math.abs(v.y) * 0.95 + 0.05; v.normalize().multiplyScalar(3000);
      p.set([v.x, v.y, v.z], i * 3); const b = 0.5 + Math.random() * 0.5; c.set([b, b, b * (0.9 + Math.random() * 0.2)], i * 3);
    }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(p, 3)); sg.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    this.stars.frustumCulled = false; this.stars.renderOrder = -1;
    scene.add(this.stars);

    // camada de nuvens procedural (fbm), em cúpula
    this.cloudMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false, side: THREE.BackSide,
      uniforms: { uTime: { value: 0 }, uCover: { value: 0.3 }, uSun: { value: new THREE.Vector3() }, uDay: { value: new THREE.Color() }, uDark: { value: 0 }, uFlash: { value: 0 } },
      vertexShader: `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `
        varying vec3 vP; uniform float uTime, uCover, uDark, uFlash; uniform vec3 uSun; uniform vec3 uDay;
        float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float n(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
        float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<6;i++){ s+=a*n(p); p*=2.03; a*=.5; } return s; }
        void main(){
          vec3 d = normalize(vP); if (d.y < 0.0) discard;
          vec2 uv = d.xz / (d.y + 0.12) * 0.9 + vec2(uTime*0.004, uTime*0.0015);
          float c = fbm(uv); float c2 = fbm(uv*2.7 + 3.1);
          float cov = smoothstep(1.0 - uCover, 1.0 - uCover + 0.32, c*0.8 + c2*0.35);
          float sunAmt = pow(max(dot(d, normalize(uSun)), 0.), 6.);
          vec3 lit = mix(uDay*0.95, vec3(1.0,0.92,0.8), sunAmt*0.6);
          vec3 shade = mix(lit, uDay*0.45, smoothstep(0.4,1.0,c2) * (0.5 + uCover*0.5));
          shade *= (1.0 - uDark*0.85); shade += uFlash * vec3(0.8,0.85,1.0);
          float fade = smoothstep(0.0, 0.18, d.y);
          gl_FragColor = vec4(shade, cov * fade * 0.97);
        }`,
    });
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(2900, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), this.cloudMat);
    this.clouds.frustumCulled = false; this.clouds.renderOrder = 0;
    this.clouds.visible = false;
    scene.add(this.clouds); // camada de nuvens carregadas (só com tempo fechado)
  }
  envGround: THREE.Mesh;

  setShadowQuality(level: number, dist: number) {
    this.shadowDist = dist;
    this.sun.castShadow = level > 0;
    const size = [0, 1024, 2048, 4096][level] || 1024;
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose(); (this.sun.shadow as any).map = null;
    }
    const cam = this.sun.shadow.camera;
    cam.left = -dist; cam.right = dist; cam.top = dist; cam.bottom = -dist; cam.near = 1; cam.far = 900;
    cam.updateProjectionMatrix();
  }

  update(dt: number, focus: THREE.Vector3, camera: THREE.Camera, timeScale = 1) {
    this.hour += dt * 24 / this.dayLength * timeScale;
    if (this.hour >= 24) { this.hour -= 24; this.day++; }
    const t = this.hour;
    // trajetória solar: nascer 6h, pôr 18h30
    const dayFrac = (t - 6) / 12.5;
    const elev = Math.sin(dayFrac * Math.PI) * 62; // graus
    const az = lerp(-100, 100, clamp(dayFrac, -0.2, 1.2)) + 180;
    const phi = THREE.MathUtils.degToRad(90 - elev), theta = THREE.MathUtils.degToRad(az);
    this.sunDir.setFromSphericalCoords(1, phi, theta);
    const sunUp = this.sunDir.y;
    this.night = 1 - smooth(-0.12, 0.08, sunUp);
    const golden = smooth(0.35, 0.02, Math.abs(sunUp)) * (1 - this.night * 0.7);

    const u = this.sky.material.uniforms;
    u.sunPosition.value.copy(this.sunDir);
    u.rayleigh.value = lerp(1.2, 3.2, golden) * (1 - this.cloudiness * 0.5);
    u.turbidity.value = lerp(4, 10, Math.max(golden, this.cloudiness));
    this.sky.position.copy(camera.position);
    this.stars.position.copy(camera.position);
    this.clouds.position.copy(camera.position);
    (this.stars.material as THREE.PointsMaterial).opacity = this.night * (1 - this.cloudiness) * 0.95;
    this.stars.rotation.y += dt * 0.002;

    // luz direcional: sol de dia, lua à noite (direção oposta, azulada)
    const moon = this.night > 0.5;
    const lightDir = moon ? this.sunDir.clone().negate().setY(Math.max(0.35, -this.sunDir.y)).normalize() : this.sunDir.clone();
    if (!moon && lightDir.y < 0.08) lightDir.y = 0.08;
    const sunCol = new THREE.Color().setRGB(1, lerp(0.95, 0.62, golden), lerp(0.88, 0.38, golden));
    const cloudDim = 1 - this.cloudiness * 0.72;
    const dayInt = smooth(-0.05, 0.25, sunUp) * 2.4 * cloudDim;
    const moonInt = this.night * 0.6 * (1 - this.cloudiness * 0.5);
    if (moon) { this.sun.color.setRGB(0.55, 0.65, 1.0); this.sun.intensity = moonInt; }
    else { this.sun.color.copy(sunCol); this.sun.intensity = Math.max(dayInt, 0.02); }
    this.sun.intensity += this.flash * 6;
    const snap = 4;
    const fx = Math.round(focus.x / snap) * snap, fz = Math.round(focus.z / snap) * snap;
    this.sun.position.set(fx + lightDir.x * 400, lightDir.y * 400, fz + lightDir.z * 400);
    this.sun.target.position.set(fx, 0, fz);

    // hemisfério/ambiente
    const skyDay = new THREE.Color(0x9cc4ff), skyNight = new THREE.Color(0x2c3d60), skyGold = new THREE.Color(0xffb07a);
    const sk = skyDay.clone().lerp(skyGold, golden * 0.6).lerp(skyNight, this.night);
    sk.lerp(new THREE.Color(0x8a8f99), this.cloudiness * 0.6 * (1 - this.night));
    this.hemi.color.copy(sk);
    this.hemi.groundColor.set(0x40372c).lerp(new THREE.Color(0x2a2218), this.night); // reflexo alaranjado da iluminação pública
    this.hemi.intensity = lerp(0.32, 0.95, this.night) + this.cloudiness * 0.2 + this.flash * 2; // à noite: brilho difuso da cidade
    if (this.indoor) {
      // interior: sol bloqueado pelo teto (vale também sem sombras), luz ambiente quente e suave
      this.sun.intensity = 0;
      this.hemi.color.set(0xfff1dd); this.hemi.groundColor.set(0x6a5a48); this.hemi.intensity = lerp(0.9, 0.45, this.night);
      (this.scene as any).environmentIntensity = 0.22;
    } else if (this.wasIndoor) this.updateEnv();
    this.wasIndoor = this.indoor;

    // neblina acompanha o horizonte
    const fogDay = new THREE.Color(0xb8cbe0).lerp(new THREE.Color(0xe8b58c), golden * 0.7);
    const fogNight = new THREE.Color(0x0d1220);
    const fogC = fogDay.lerp(fogNight, this.night).lerp(new THREE.Color(0x7d838c).multiplyScalar(1 - this.night * 0.85), this.cloudiness * 0.7);
    this.fog.color.copy(fogC);

    // nuvens (Sky)
    u.time.value += dt * (1 + this.cloudiness * 2);
    u.cloudCoverage.value = THREE.MathUtils.lerp(u.cloudCoverage.value, 0.18 + this.cloudiness * 0.72, Math.min(1, dt * 0.3));
    u.cloudDensity.value = 0.35 + this.cloudiness * 0.5;
    const eu2 = this.envSky.material.uniforms; eu2.cloudCoverage.value = u.cloudCoverage.value; eu2.cloudDensity.value = u.cloudDensity.value;
    this.cloudMat.uniforms.uTime.value += dt * (1 + this.cloudiness * 2);
    this.cloudMat.uniforms.uCover.value = THREE.MathUtils.clamp((this.cloudiness - 0.4) / 0.55, 0, 1) * 1.08;
    this.clouds.visible = this.cloudiness > 0.42;
    this.cloudMat.uniforms.uSun.value.copy(this.sunDir);
    this.cloudMat.uniforms.uDay.value.copy(new THREE.Color(1, 1, 1).lerp(skyGold, golden * 0.5).lerp(new THREE.Color(0.75, 0.77, 0.8), this.cloudiness * 0.6));
    this.cloudMat.uniforms.uDark.value = this.night;
    this.cloudMat.uniforms.uFlash.value = this.flash;

    // relâmpagos durante tempestade
    this.flash = Math.max(0, this.flash - dt * 4);
    if (this.storm > 0 && Math.random() < dt * 0.08 * this.storm) { this.flash = 1; this.onThunder?.(); }

    this.renderer.toneMappingExposure = lerp(0.82, 1.08, this.night) * lerp(1, 1.15, this.cloudiness);

    // mapa de ambiente para reflexos PBR
    if (this.dynamicEnv && (Math.abs(this.hour - this.lastEnvHour) > 0.12 || Math.abs(this.cloudiness - this.lastEnvCloud) > 0.05)) this.updateEnv();
  }
  onThunder?: () => void;

  updateEnv() {
    this.lastEnvHour = this.hour; this.lastEnvCloud = this.cloudiness;
    const eu = this.envSky.material.uniforms;
    const u = this.sky.material.uniforms;
    eu.sunPosition.value.copy(this.sunDir); eu.rayleigh.value = u.rayleigh.value; eu.turbidity.value = u.turbidity.value;
    (this.envGround.material as THREE.MeshBasicMaterial).color.set(0x55504a).multiplyScalar(1 - this.night * 0.92);
    // à noite o céu Preetham fica preto: mistura com cor de noite urbana
    this.envScene.background = null;
    const old = this.envRT;
    const darkScene = this.night > 0.6;
    if (darkScene) {
      this.envScene.background = new THREE.Color(0x141a2a);
      this.envSky.visible = false;
    } else this.envSky.visible = true;
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 1, 8000);
    this.envTex = this.envRT.texture;
    this.scene.environment = this.envTex;
    (this.scene as any).environmentIntensity = THREE.MathUtils.lerp(0.55, 0.35, this.night) * (1 - this.cloudiness * 0.3);
    old?.dispose();
  }
}
