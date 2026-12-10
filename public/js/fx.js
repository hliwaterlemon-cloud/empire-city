// Particles, tracers, explosions, skid marks, markers.
import * as THREE from 'three';
import { makeSoftSprite } from './textures.js';

class Particles {
  constructor(scene, max, additive) {
    this.max = max; this.n = 0;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 4); this.size = new Float32Array(max);
    this.p = [];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uTex: { value: makeSoftSprite(64) }, uScale: { value: 600 } },
      vertexShader: `attribute vec4 aColor; attribute float aSize; uniform float uScale; varying vec4 vC;
        void main(){ vC = aColor; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = aSize * uScale / max(0.1, -mv.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D uTex; varying vec4 vC; void main(){ float a = texture2D(uTex, gl_PointCoord).a; gl_FragColor = vec4(vC.rgb, vC.a * a); if (gl_FragColor.a < 0.003) discard; }`,
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false;
    scene.add(this.points);
  }
  emit(o) {
    if (this.p.length >= this.max) this.p.shift();
    this.p.push({
      x: o.x, y: o.y, z: o.z, vx: o.vx || 0, vy: o.vy || 0, vz: o.vz || 0, life: 0, max: o.life || 1,
      s0: o.s0 ?? 1, s1: o.s1 ?? o.s0 ?? 1, c0: o.c0 || [1, 1, 1], c1: o.c1 || o.c0 || [1, 1, 1], a0: o.a0 ?? 1, a1: o.a1 ?? 0,
      g: o.g || 0, drag: o.drag || 0,
    });
  }
  update(dt) {
    const P = this.p;
    let w = 0;
    for (let i = 0; i < P.length; i++) {
      const q = P[i];
      q.life += dt;
      if (q.life >= q.max) continue;
      const k = Math.exp(-q.drag * dt);
      q.vx *= k; q.vy = q.vy * k - q.g * dt; q.vz *= k;
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      P[w++] = q;
    }
    P.length = w;
    for (let i = 0; i < w; i++) {
      const q = P[i], t = q.life / q.max;
      this.pos[i * 3] = q.x; this.pos[i * 3 + 1] = q.y; this.pos[i * 3 + 2] = q.z;
      this.col[i * 4] = q.c0[0] + (q.c1[0] - q.c0[0]) * t; this.col[i * 4 + 1] = q.c0[1] + (q.c1[1] - q.c0[1]) * t; this.col[i * 4 + 2] = q.c0[2] + (q.c1[2] - q.c0[2]) * t;
      this.col[i * 4 + 3] = q.a0 + (q.a1 - q.a0) * t;
      this.size[i] = q.s0 + (q.s1 - q.s0) * t;
    }
    this.geo.setDrawRange(0, w);
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.aColor.needsUpdate = true; this.geo.attributes.aSize.needsUpdate = true;
  }
}

export class FX {
  constructor(scene, Q) {
    this.scene = scene;
    this.add = new Particles(scene, 3000, true);
    this.norm = new Particles(scene, 3500, false);
    this.tracers = [];
    const tg = new THREE.BoxGeometry(0.035, 0.035, 1); tg.translate(0, 0, 0.5);
    this.tracerMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3, 1.4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    for (let i = 0; i < 48; i++) { const m = new THREE.Mesh(tg, this.tracerMat.clone()); m.visible = false; m.frustumCulled = false; scene.add(m); this.tracers.push({ m, t: 0 }); }
    this.lights = [];
    for (let i = 0; i < 3; i++) { const l = new THREE.PointLight(0xffaa55, 0, 30, 2); scene.add(l); this.lights.push({ l, t: 0, max: 0.1, i0: 0 }); }
    // skid marks
    this.skidN = Q.detail >= 2 ? 1500 : 600; this.skidI = 0;
    const sg = new THREE.PlaneGeometry(0.28, 1); sg.rotateX(-Math.PI / 2);
    this.skids = new THREE.InstancedMesh(sg, new THREE.MeshBasicMaterial({ color: 0x0a0a0a, transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }), this.skidN);
    this.skids.frustumCulled = false; this.skids.count = 0; scene.add(this.skids);
    this.decals = [];
    const dg = new THREE.CircleGeometry(1, 20); dg.rotateX(-Math.PI / 2);
    for (let i = 0; i < 10; i++) { const m = new THREE.Mesh(dg, new THREE.MeshBasicMaterial({ color: 0x050403, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 })); scene.add(m); this.decals.push({ m, t: 0 }); }
    this.shake = 0;
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._v = new THREE.Vector3(); this._s = new THREE.Vector3();
  }

  flashLight(x, y, z, color, intensity, dur, dist = 30) {
    let best = this.lights[0];
    for (const L of this.lights) if (L.t >= L.max) { best = L; break; } else if (L.max - L.t < best.max - best.t) best = L;
    best.l.position.set(x, y, z); best.l.color.set(color); best.l.distance = dist; best.i0 = intensity; best.t = 0; best.max = dur; best.l.intensity = intensity;
  }

  tracer(from, to, color) {
    const t = this.tracers.find((q) => !q.m.visible) || this.tracers[0];
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z, L = Math.hypot(dx, dy, dz);
    t.m.position.copy(from); t.m.scale.set(1, 1, L);
    t.m.lookAt(to.x, to.y, to.z);
    t.m.visible = true; t.t = 0; t.max = Math.min(0.09, 0.03 + L / 3000);
    if (color) t.m.material.color.copy(color); else t.m.material.color.setRGB(4, 3, 1.4);
    t.m.material.opacity = 1;
  }

  muzzle(p, dir, big) {
    for (let i = 0; i < (big ? 8 : 4); i++) this.add.emit({ x: p.x + dir.x * 0.1 * i, y: p.y + dir.y * 0.1 * i, z: p.z + dir.z * 0.1 * i, vx: dir.x * 4, vy: dir.y * 4, vz: dir.z * 4, life: 0.05, s0: big ? 0.9 : 0.5, s1: 0.1, c0: [3, 2.2, 1], c1: [2, 0.8, 0.2] });
    this.norm.emit({ x: p.x, y: p.y, z: p.z, vx: dir.x * 1.5, vy: 0.5, vz: dir.z * 1.5, life: 0.8, s0: 0.3, s1: 1.2, c0: [0.6, 0.6, 0.6], a0: 0.25, a1: 0, drag: 2 });
    this.flashLight(p.x, p.y, p.z, 0xffb060, big ? 30 : 15, 0.06, 14);
  }

  impact(p, n, kind) {
    if (kind === 'flesh') {
      for (let i = 0; i < 6; i++) this.norm.emit({ x: p.x, y: p.y, z: p.z, vx: (Math.random() - 0.5) * 2 + n.x * 1.5, vy: Math.random() * 1.5, vz: (Math.random() - 0.5) * 2 + n.z * 1.5, life: 0.4, s0: 0.12, s1: 0.3, c0: [0.45, 0.02, 0.02], a0: 0.9, a1: 0, g: 6 });
      return;
    }
    const metal = kind === 'metal';
    for (let i = 0; i < (metal ? 8 : 4); i++) this.add.emit({ x: p.x, y: p.y, z: p.z, vx: n.x * 4 + (Math.random() - 0.5) * 6, vy: n.y * 4 + Math.random() * 4, vz: n.z * 4 + (Math.random() - 0.5) * 6, life: 0.25 + Math.random() * 0.2, s0: 0.12, s1: 0.02, c0: [3, 2, 0.8], c1: [1.5, 0.4, 0.1], g: 9.8 });
    for (let i = 0; i < 3; i++) this.norm.emit({ x: p.x, y: p.y, z: p.z, vx: n.x * 1.2 + (Math.random() - 0.5), vy: n.y + Math.random() * 0.6, vz: n.z * 1.2 + (Math.random() - 0.5), life: 0.9, s0: 0.2, s1: 1.0, c0: metal ? [0.5, 0.5, 0.5] : [0.55, 0.5, 0.45], a0: 0.45, a1: 0, drag: 2.5 });
  }

  explosion(x, y, z, scale = 1) {
    for (let i = 0; i < 46 * scale; i++) {
      const a = Math.random() * Math.PI * 2, e = Math.random() * 1.2 - 0.2, s = 3 + Math.random() * 9;
      this.add.emit({ x, y: y + 0.5, z, vx: Math.cos(a) * Math.cos(e) * s, vy: Math.sin(e) * s + 3, vz: Math.sin(a) * Math.cos(e) * s, life: 0.5 + Math.random() * 0.6, s0: 2.5 * scale, s1: 5 * scale, c0: [4, 2.2, 0.8], c1: [0.8, 0.15, 0.02], a0: 1, a1: 0, drag: 3 });
    }
    for (let i = 0; i < 30 * scale; i++) {
      const a = Math.random() * Math.PI * 2, s = 1 + Math.random() * 4;
      this.norm.emit({ x: x + Math.cos(a), y: y + 1, z: z + Math.sin(a), vx: Math.cos(a) * s, vy: 2 + Math.random() * 4, vz: Math.sin(a) * s, life: 3 + Math.random() * 3, s0: 3 * scale, s1: 10 * scale, c0: [0.12, 0.11, 0.1], c1: [0.35, 0.34, 0.33], a0: 0.75, a1: 0, drag: 1.2 });
    }
    for (let i = 0; i < 40; i++) this.add.emit({ x, y: y + 0.5, z, vx: (Math.random() - 0.5) * 30, vy: Math.random() * 18, vz: (Math.random() - 0.5) * 30, life: 0.8 + Math.random(), s0: 0.18, s1: 0.05, c0: [4, 2.5, 1], c1: [2, 0.4, 0.05], g: 14 });
    this.flashLight(x, y + 2, z, 0xff8a3a, 400 * scale, 0.6, 60);
    const d = this.decals.find((q) => q.t <= 0) || this.decals[0];
    d.m.position.set(x, 0.03, z); d.m.scale.setScalar(4 * scale); d.t = 40; d.m.material.opacity = 0.8;
  }

  fire(x, y, z, s = 1) {
    this.add.emit({ x: x + (Math.random() - 0.5) * s, y, z: z + (Math.random() - 0.5) * s, vx: 0, vy: 2 + Math.random() * 2, vz: 0, life: 0.5, s0: 1.2 * s, s1: 0.2, c0: [3.5, 1.6, 0.4], c1: [1, 0.2, 0.02], a0: 0.9, a1: 0 });
    if (Math.random() < 0.5) this.norm.emit({ x, y: y + 1, z, vx: (Math.random() - 0.5), vy: 2.5, vz: (Math.random() - 0.5), life: 2.5, s0: 1, s1: 4, c0: [0.08, 0.08, 0.08], c1: [0.2, 0.2, 0.2], a0: 0.6, a1: 0, drag: 0.5 });
  }
  smoke(x, y, z, dark = 0.4, size = 1) {
    this.norm.emit({ x, y, z, vx: (Math.random() - 0.5) * 0.6, vy: 1 + Math.random(), vz: (Math.random() - 0.5) * 0.6, life: 2, s0: 0.6 * size, s1: 2.5 * size, c0: [dark, dark, dark], c1: [0.5, 0.5, 0.5], a0: 0.45, a1: 0, drag: 0.6 });
  }
  tireSmoke(x, y, z, vx, vz) {
    this.norm.emit({ x, y: y + 0.2, z, vx: vx * 0.15 + (Math.random() - 0.5), vy: 0.6 + Math.random() * 0.5, vz: vz * 0.15 + (Math.random() - 0.5), life: 1.6, s0: 0.6, s1: 3.2, c0: [0.75, 0.75, 0.76], a0: 0.32, a1: 0, drag: 1.5 });
  }
  splash(x, y, z, n = 10, s = 1) {
    for (let i = 0; i < n; i++) this.norm.emit({ x: x + (Math.random() - 0.5) * s, y, z: z + (Math.random() - 0.5) * s, vx: (Math.random() - 0.5) * 3 * s, vy: 2 + Math.random() * 4 * s, vz: (Math.random() - 0.5) * 3 * s, life: 0.9, s0: 0.4 * s, s1: 1.2 * s, c0: [0.85, 0.9, 0.95], a0: 0.7, a1: 0, g: 9 });
  }
  dust(x, y, z, s = 1) { this.norm.emit({ x: x + (Math.random() - 0.5) * 6, y, z: z + (Math.random() - 0.5) * 6, vx: (Math.random() - 0.5) * 8, vy: 0.5, vz: (Math.random() - 0.5) * 8, life: 1.5, s0: 1 * s, s1: 4 * s, c0: [0.55, 0.52, 0.48], a0: 0.25, a1: 0, drag: 1 }); }

  skid(x, y, z, yaw, len) {
    const i = this.skidI++ % this.skidN;
    this._q.setFromAxisAngle(this._v.set(0, 1, 0), yaw);
    this._m.compose(this._v.set(x, y + 0.015, z), this._q, this._s.set(1, 1, len));
    this.skids.setMatrixAt(i, this._m);
    this.skids.count = Math.min(this.skidN, Math.max(this.skids.count, i + 1));
    this.skids.instanceMatrix.needsUpdate = true;
  }

  update(dt, camera) {
    this.add.update(dt); this.norm.update(dt);
    const sc = camera.isPerspectiveCamera ? window.innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) : 600;
    this.add.mat.uniforms.uScale.value = sc; this.norm.mat.uniforms.uScale.value = sc;
    for (const t of this.tracers) if (t.m.visible) { t.t += dt; t.m.material.opacity = 1 - t.t / t.max; if (t.t >= t.max) t.m.visible = false; }
    for (const L of this.lights) { if (L.t < L.max) { L.t += dt; L.l.intensity = L.i0 * Math.max(0, 1 - L.t / L.max); } else L.l.intensity = 0; }
    for (const d of this.decals) if (d.t > 0) { d.t -= dt; d.m.material.opacity = Math.min(0.8, d.t / 10); }
    this.shake = Math.max(0, this.shake - dt * 2.5);
  }
}

export function createMarker(color, radius = 1.6, height = 2.2) {
  const g = new THREE.Group();
  const cyl = new THREE.CylinderGeometry(radius, radius, height, 32, 1, true); cyl.translate(0, height / 2, 0);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: { value: 0 } },
    vertexShader: 'varying float vY; void main(){ vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 uColor; uniform float uTime; varying float vY; void main(){ float a = (1.0 - clamp(vY / ${height.toFixed(2)}, 0.0, 1.0)); a = a*a*0.75 + 0.08*sin(vY*6.0 - uTime*4.0); gl_FragColor = vec4(uColor * 1.6, a); }`,
  });
  const m = new THREE.Mesh(cyl, mat); m.frustumCulled = false; g.add(m);
  const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 0.92, radius, 40), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2), transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05; g.add(ring);
  g.userData.mat = mat;
  return g;
}

export function createCheckpoint(color, r) {
  const g = new THREE.Group();
  const torus = new THREE.Mesh(new THREE.TorusGeometry(r, r * 0.08, 10, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(2.2), transparent: true, opacity: 0.9, depthWrite: false }));
  g.add(torus);
  const fill = new THREE.Mesh(new THREE.CircleGeometry(r, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }));
  g.add(fill);
  return g;
}
