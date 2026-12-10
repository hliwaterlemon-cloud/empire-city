// Quality presets and post-processing pipeline.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

const dpr = Math.min(window.devicePixelRatio || 1, 2);
export const PRESETS = {
  low:    { key: 'low', name: 'Low',    pixelRatio: Math.min(dpr, 1) * 0.8, texSize: 256,  aniso: 1,  shadows: 0,    shadowExtent: 0,   post: false, bloom: false, ao: false, msaa: 0, reflections: false, reflectRes: 0,    envMap: true, envRefresh: 60, fogDensity: 0.0019, far: 1100, detail: 0, rainDrops: 1500,  pedDist: 80,  trafficDist: 200, lampLights: 0,  exposure: 0.6 },
  medium: { key: 'medium', name: 'Medium', pixelRatio: Math.min(dpr, 1), texSize: 512,  aniso: 4,  shadows: 2048, shadowExtent: 110, post: true,  bloom: true,  ao: false, msaa: 0, reflections: false, reflectRes: 0,    envMap: true, envRefresh: 25, fogDensity: 0.0013, far: 1800, detail: 1, rainDrops: 3500,  pedDist: 130, trafficDist: 300, lampLights: 4,  exposure: 0.6 },
  high:   { key: 'high', name: 'High',   pixelRatio: Math.min(dpr, 1.5), texSize: 1024, aniso: 8, shadows: 4096, shadowExtent: 160, post: true,  bloom: true,  ao: false, msaa: 4, reflections: false, reflectRes: 0,    envMap: true, envRefresh: 12, fogDensity: 0.0009, far: 3200, detail: 2, rainDrops: 7000,  pedDist: 220, trafficDist: 380, lampLights: 8,  exposure: 0.6 },
  ultra:  { key: 'ultra', name: 'Ultra',  pixelRatio: dpr, texSize: 1024, aniso: 16, shadows: 8192, shadowExtent: 220, post: true,  bloom: true,  ao: true,  msaa: 4, reflections: true,  reflectRes: 1024, envMap: true, envRefresh: 6,  fogDensity: 0.0007, far: 5000, detail: 3, rainDrops: 12000, pedDist: 320, trafficDist: 420, lampLights: 14, exposure: 0.6 },
};

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uVignette: { value: 0.32 }, uSat: { value: 1.08 }, uContrast: { value: 1.04 }, uTime: { value: 0 }, uGrain: { value: 0.025 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uVignette, uSat, uContrast, uTime, uGrain; varying vec2 vUv;
    float rnd(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)) + uTime) * 43758.5453); }
    void main(){
      vec2 d = vUv - 0.5;
      vec3 c;
      float ca = 0.0012 * dot(d,d) * 4.0;
      c.r = texture2D(tDiffuse, vUv + d * ca).r; c.g = texture2D(tDiffuse, vUv).g; c.b = texture2D(tDiffuse, vUv - d * ca).b;
      float l = dot(c, vec3(0.2126,0.7152,0.0722));
      c = mix(vec3(l), c, uSat);
      c = (c - 0.5) * uContrast + 0.5;
      c *= 1.0 - uVignette * smoothstep(0.25, 0.85, length(d) * 1.2);
      c += (rnd(vUv * 1000.0) - 0.5) * uGrain;
      gl_FragColor = vec4(c, 1.0);
    }`,
};

export class Post {
  constructor(renderer, scene, camera) { this.renderer = renderer; this.scene = scene; this.camera = camera; this.composer = null; }
  build(Q) {
    if (this.composer) { this.composer.dispose?.(); this.composer = null; }
    this.Q = Q;
    if (!Q.post) return;
    const r = this.renderer;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: Q.msaa });
    const c = new EffectComposer(r, rt);
    c.addPass(new RenderPass(this.scene, this.camera));
    if (Q.ao) {
      const ao = new GTAOPass(this.scene, this.camera, size.x, size.y);
      ao.output = GTAOPass.OUTPUT.Default;
      ao.blendIntensity = 0.85;
      ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 2, scale: 1.2, samples: 12 });
      c.addPass(ao); this.ao = ao;
    }
    if (Q.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.32, 0.55, 0.92);
      c.addPass(this.bloom);
    }
    c.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader);
    c.addPass(this.grade);
    this.composer = c;
  }
  setSize(w, h) { if (this.composer) this.composer.setSize(w, h); }
  render(dt, time, night) {
    if (this.composer) {
      if (this.grade) this.grade.uniforms.uTime.value = time % 10;
      if (this.bloom) this.bloom.strength = 0.25 + night * 0.45;
      this.composer.render(dt);
    } else this.renderer.render(this.scene, this.camera);
  }
}
