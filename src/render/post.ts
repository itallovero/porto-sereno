import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { BokehPass } from 'three/examples/jsm/postprocessing/BokehPass.js';
import type { Graphics } from '../core/settings';

// Color grading cinematográfico aplicado após o tone mapping (espaço de exibição).
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null }, uTime: { value: 0 }, uSat: { value: 1.08 }, uContrast: { value: 1.06 },
    uLift: { value: new THREE.Vector3(0.0, 0.003, 0.012) }, uGain: { value: new THREE.Vector3(1.03, 1.0, 0.96) },
    uVignette: { value: 0.32 }, uGrain: { value: 0.035 }, uDamage: { value: 0 }, uFlash: { value: 0 }, uWanted: { value: 0 },
    uDesat: { value: 0 }, uRain: { value: 0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime,uSat,uContrast,uVignette,uGrain,uDamage,uFlash,uWanted,uDesat,uRain;
    uniform vec3 uLift, uGain; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233))+uTime*7.13)*43758.5453); }
    void main(){
      vec2 uv = vUv;
      // leve aberração cromática nas bordas
      vec2 dc = uv - 0.5; float r2 = dot(dc,dc);
      float ca = 0.0015 + uDamage*0.006;
      vec3 c = vec3(texture2D(tDiffuse, uv + dc*ca).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - dc*ca).b);
      // lift/gamma/gain
      c = c * uGain + uLift * (1.0 - c);
      float l = dot(c, vec3(0.2126,0.7152,0.0722));
      c = mix(vec3(l), c, uSat * (1.0 - uDesat));
      c = (c - 0.5) * uContrast + 0.5;
      // tons quentes nos médios, frios nas sombras (look de filme)
      c += vec3(0.012,0.004,-0.01) * smoothstep(0.2,0.8,l) + vec3(-0.006,0.0,0.012) * (1.0-smoothstep(0.0,0.35,l));
      c = mix(c, c*vec3(0.92,0.96,1.04), uRain*0.6);
      // vinheta + dano (vermelho nas bordas)
      float vig = smoothstep(0.85, 0.2, r2 * (1.0 + uVignette*1.6));
      c *= mix(1.0, vig, uVignette + uDamage*0.4);
      c = mix(c, vec3(0.6,0.02,0.02), uDamage * smoothstep(0.08,0.4,r2) * 0.75);
      c += uFlash;
      c += (hash(uv*vec2(1920.,1080.)) - 0.5) * uGrain;
      gl_FragColor = vec4(clamp(c,0.,1.), 1.0);
    }`,
};

export class PostFX {
  composer: EffectComposer;
  render: RenderPass;
  ao: GTAOPass;
  bloom: UnrealBloomPass;
  clamp: ShaderPass;
  out: OutputPass;
  grade: ShaderPass;
  smaa: SMAAPass;
  fxaa: FXAAPass;
  bokeh: BokehPass;
  enabled = true;
  private size = new THREE.Vector2();

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 0 });
    this.composer = new EffectComposer(renderer, rt);
    this.render = new RenderPass(scene, camera);
    this.ao = new GTAOPass(scene, camera, 1, 1);
    this.ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, samples: 12 });
    this.ao.blendIntensity = 0.85;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.26, 0.4, 2.4);
    this.out = new OutputPass();
    // limita o HDR (reflexos especulares do sol na água chegam a dezenas de milhares e estouram o bloom)
    this.clamp = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uMax: { value: 12 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform sampler2D tDiffuse; uniform float uMax; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); vec3 v = c.rgb; if (any(isnan(v)) || any(isinf(v))) v = vec3(0.0); float l = max(max(v.r, v.g), v.b); if (l > uMax) v *= uMax / l; gl_FragColor = vec4(v, c.a); }',
    });
    this.grade = new ShaderPass(GradeShader);
    this.smaa = new SMAAPass();
    this.fxaa = new FXAAPass();
    this.bokeh = new BokehPass(scene, camera, { focus: 12, aperture: 0.00012, maxblur: 0.006 });
    for (const p of [this.render, this.clamp, this.ao, this.bloom, this.bokeh, this.out, this.grade, this.smaa, this.fxaa]) this.composer.addPass(p);
  }
  configure(g: Graphics) {
    this.ao.enabled = g.ao;
    this.bloom.enabled = g.bloom;
    this.grade.enabled = g.grade;
    this.smaa.enabled = g.aa === 'smaa';
    this.fxaa.enabled = g.aa === 'fxaa';
    this.bokeh.enabled = g.dof;
  }
  setSize(w: number, h: number, pr: number) {
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.renderer.getDrawingBufferSize(this.size);
  }
  draw(dt: number) {
    (this.grade.uniforms as any).uTime.value += dt;
    this.composer.render(dt);
  }
  get gradeU() { return this.grade.uniforms as any; }
}
