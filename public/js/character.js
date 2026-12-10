// Procedural rigged humanoid (single SkinnedMesh per character) with procedural animation.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '/shared/rng.js';
import { createWeaponModel } from './models.js';

const BONES = [
  // name, parent, local pos
  ['hips', -1, [0, 0.98, 0]],
  ['spine', 0, [0, 0.12, 0]],
  ['chest', 1, [0, 0.2, 0]],
  ['neck', 2, [0, 0.24, 0]],
  ['head', 3, [0, 0.07, 0]],
  ['shL', 2, [0.175, 0.16, 0]], ['elL', 5, [0, -0.29, 0]], ['haL', 6, [0, -0.26, 0]],
  ['shR', 2, [-0.175, 0.16, 0]], ['elR', 8, [0, -0.29, 0]], ['haR', 9, [0, -0.26, 0]],
  ['hiL', 0, [0.1, -0.06, 0]], ['knL', 11, [0, -0.43, 0]], ['ftL', 12, [0, -0.42, 0]],
  ['hiR', 0, [-0.1, -0.06, 0]], ['knR', 14, [0, -0.43, 0]], ['ftR', 15, [0, -0.42, 0]],
];
const BI = Object.fromEntries(BONES.map((b, i) => [b[0], i]));
const bindWorld = [];
for (let i = 0; i < BONES.length; i++) {
  const [, p, l] = BONES[i];
  const v = new THREE.Vector3(...l);
  if (p >= 0) v.add(bindWorld[p]);
  bindWorld.push(v);
}

const SKIN = [0xf1c8a8, 0xe0ac86, 0xc68a62, 0x9c6744, 0x6e4a33, 0x4a3122];
const HAIR = [0x1a1410, 0x3b2617, 0x6b4a2a, 0xb08a52, 0x2a2a2a, 0x8a8a8a, 0x5a2510];
const TOPS = [0x1d3a8a, 0x8a1d1d, 0x2f4f3a, 0xe8e6e0, 0x222222, 0x5a5f66, 0xc79b2b, 0x6b2f5a, 0x1e6f80, 0x9a6a3a, 0x3c3c48, 0xd0d0c8];
const PANTS = [0x22252c, 0x1c2a44, 0x3a3328, 0x5b5f64, 0x2b2b2b, 0x6b5a44, 0x15171a];

function part(geo, bone, color) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g.attributes.uv) g.deleteAttribute('uv');
  const n = g.attributes.position.count;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), col = new Float32Array(n * 3);
  const c = new THREE.Color(color);
  for (let i = 0; i < n; i++) { si[i * 4] = bone; sw[i * 4] = 1; col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}
function limb(r, len, bone, color, from, to) {
  // capsule between two world points
  const g = new THREE.CapsuleGeometry(r, Math.max(0.01, len - 2 * r), 4, 10);
  const a = from, b = to, mid = a.clone().add(b).multiplyScalar(0.5);
  const dir = b.clone().sub(a).normalize();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  g.translate(mid.x, mid.y, mid.z);
  return part(g, bone, color);
}
function ell(rx, ry, rz, pos, bone, color, seg = 12) {
  const g = new THREE.SphereGeometry(1, seg, Math.max(6, seg * 0.75)); g.scale(rx, ry, rz); g.translate(pos.x, pos.y, pos.z);
  return part(g, bone, color);
}


function torso(ap, bw, top) {
  const prof = [[0.0, 0.86], [0.12, 0.865], [0.165, 0.92], [0.162, 1.0], [0.142, 1.1], [0.15, 1.2], [0.178, 1.32], [0.19, 1.42], [0.17, 1.5], [0.11, 1.56], [0.06, 1.6], [0.0, 1.61]];
  const pts = prof.map(([r, y]) => new THREE.Vector2(r * bw * (ap.female && y > 1.2 && y < 1.4 ? 0.95 : 1), y));
  let g = new THREE.LatheGeometry(pts, 20).toNonIndexed();
  g.scale(1, 1, 0.62);
  const pos = g.attributes.position, n = pos.count;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4), col = new Float32Array(n * 3);
  const cTop = new THREE.Color(top), cP = new THREE.Color(ap.pants), cBelt = new THREE.Color(0x1a1714);
  const yH = bindWorld[BI.hips].y, yS = bindWorld[BI.spine].y, yC = bindWorld[BI.chest].y;
  for (let i = 0; i < n; i++) {
    const y = pos.getY(i);
    let a, b, t;
    if (y < yS) { a = BI.hips; b = BI.spine; t = THREE.MathUtils.clamp((y - yH) / (yS - yH), 0, 1); }
    else { a = BI.spine; b = BI.chest; t = THREE.MathUtils.clamp((y - yS) / (yC - yS), 0, 1); }
    si[i * 4] = a; si[i * 4 + 1] = b; sw[i * 4] = 1 - t; sw[i * 4 + 1] = t;
    const c = y < 0.985 ? cP : y < 1.015 ? cBelt : cTop;
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.deleteAttribute('uv');
  return g;
}

const geoCache = new Map();
export function appearance(seed, override) {
  const r = mulberry32(seed * 7 + 3);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const ap = { skin: pick(SKIN), hair: pick(HAIR), top: pick(TOPS), pants: pick(PANTS), shoes: r() < 0.5 ? 0x15161a : r() < 0.5 ? 0xe8e8e8 : 0x4a3424,
    female: r() < 0.45, longSleeve: r() < 0.6, hairStyle: Math.floor(r() * 4), jacket: r() < 0.3 ? pick([0x15171a, 0x3a2a1c, 0x2a3442, 0x5a1d1d]) : null, hat: r() < 0.12, build: 0.9 + r() * 0.2 };
  if (override) Object.assign(ap, override);
  return ap;
}

function buildGeometry(ap) {
  const key = JSON.stringify(ap);
  if (geoCache.has(key)) return geoCache.get(key);
  const P = (n) => bindWorld[BI[n]];
  const parts = [];
  const top = ap.jacket ?? ap.top;
  const sleeve = ap.longSleeve || ap.jacket ? top : ap.skin;
  const bw = ap.female ? 0.9 : 1.0;
  // torso: one smooth lathe surface skinned across hips/spine/chest
  parts.push(torso(ap, bw, top));
  if (ap.jacket) parts.push(ell(0.1, 0.17, 0.02, P('chest').clone().add(new THREE.Vector3(0, 0.03, 0.105)), BI.chest, ap.top, 8));
  // neck & head
  parts.push(limb(0.05, 0.12, BI.neck, ap.skin, P('neck').clone().add(new THREE.Vector3(0, -0.04, 0)), P('head')));
  const hc = P('head').clone().add(new THREE.Vector3(0, 0.11, 0.01));
  parts.push(ell(0.095, 0.118, 0.105, hc, BI.head, ap.skin, 16));
  parts.push(ell(0.01, 0.008, 0.006, hc.clone().add(new THREE.Vector3(0.033, 0.018, 0.094)), BI.head, 0x15110e, 6));
  parts.push(ell(0.01, 0.008, 0.006, hc.clone().add(new THREE.Vector3(-0.033, 0.018, 0.094)), BI.head, 0x15110e, 6));
  parts.push(ell(0.022, 0.006, 0.008, hc.clone().add(new THREE.Vector3(0, -0.045, 0.094)), BI.head, 0x7a4a3a, 6));
  parts.push(ell(0.011, 0.02, 0.014, hc.clone().add(new THREE.Vector3(0, -0.012, 0.102)), BI.head, ap.skin, 6));
  parts.push(ell(0.012, 0.025, 0.02, hc.clone().add(new THREE.Vector3(0.095, 0, 0)), BI.head, ap.skin, 6));
  parts.push(ell(0.012, 0.025, 0.02, hc.clone().add(new THREE.Vector3(-0.095, 0, 0)), BI.head, ap.skin, 6));
  // hair
  if (ap.hat) parts.push(ell(0.105, 0.06, 0.115, hc.clone().add(new THREE.Vector3(0, 0.07, 0)), BI.head, 0x1a1a1a, 12), ell(0.08, 0.01, 0.07, hc.clone().add(new THREE.Vector3(0, 0.05, 0.11)), BI.head, 0x1a1a1a, 8));
  else if (ap.hairStyle !== 3 || ap.female) {
    parts.push(ell(0.102, 0.075, 0.11, hc.clone().add(new THREE.Vector3(0, 0.05, -0.008)), BI.head, ap.hair, 12));
    if (ap.female) parts.push(ell(0.1, 0.16, 0.06, hc.clone().add(new THREE.Vector3(0, -0.06, -0.06)), BI.head, ap.hair, 10));
  }
  // arms
  for (const s of ['L', 'R']) {
    const sh = P('sh' + s), el = P('el' + s), ha = P('ha' + s);
    
    parts.push(limb(0.052 * bw, 0.31, BI['sh' + s], top, sh, el.clone().add(new THREE.Vector3(0, 0.02, 0))));
    parts.push(limb(0.045 * bw, 0.27, BI['el' + s], sleeve, el, ha.clone().add(new THREE.Vector3(0, 0.03, 0))));
    parts.push(ell(0.038, 0.05, 0.022, ha.clone().add(new THREE.Vector3(0, -0.035, 0.0)), BI['ha' + s], ap.skin, 8));
    // legs
    const hi = P('hi' + s), kn = P('kn' + s), ft = P('ft' + s);
    parts.push(limb(0.085, 0.47, BI['hi' + s], ap.pants, hi.clone().add(new THREE.Vector3(0, 0.05, 0)), kn));
    parts.push(limb(0.066, 0.44, BI['kn' + s], ap.pants, kn, ft.clone().add(new THREE.Vector3(0, 0.05, 0))));
    parts.push(ell(0.05, 0.04, 0.12, ft.clone().add(new THREE.Vector3(0, -0.02, 0.05)), BI['ft' + s], ap.shoes, 8));
  }
  const g = mergeGeometries(parts);
  g.computeBoundingSphere();
  geoCache.set(key, g);
  return g;
}

let sharedMat = null;
export function characterMaterial() {
  if (!sharedMat) sharedMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.0 });
  return sharedMat;
}

export class Character {
  constructor(ap) {
    this.ap = ap;
    const bones = [];
    for (let i = 0; i < BONES.length; i++) {
      const b = new THREE.Bone(); b.name = BONES[i][0];
      b.position.fromArray(BONES[i][2]);
      if (BONES[i][1] >= 0) bones[BONES[i][1]].add(b);
      bones.push(b);
    }
    this.bones = bones;
    this.mesh = new THREE.SkinnedMesh(buildGeometry(ap), characterMaterial());
    this.mesh.add(bones[0]);
    this.mesh.bind(new THREE.Skeleton(bones));
    this.mesh.castShadow = true; this.mesh.receiveShadow = false;
    this.mesh.frustumCulled = false;
    this.root = new THREE.Group(); this.root.add(this.mesh);
    this.phase = Math.random() * 10; this.weaponKey = null; this.weapon = null;
    this.state = { speed: 0, mode: 'idle', aim: 0, aimPitch: 0 };
    this.deadT = 0; this.lean = 0;
  }
  setWeapon(key) {
    if (key === this.weaponKey) return;
    if (this.weapon) this.bones[BI.haR].remove(this.weapon);
    this.weaponKey = key;
    this.weapon = createWeaponModel(key);
    if (this.weapon) {
      this.weapon.position.set(0, -0.07, 0.02);
      this.weapon.rotation.set(Math.PI / 2, 0, 0);
      this.bones[BI.haR].add(this.weapon);
    }
  }
  muzzleWorld(out) {
    if (!this.weapon) return this.bones[BI.haR].getWorldPosition(out);
    return this.weapon.localToWorld(out.copy(this.weapon.userData.muzzle));
  }
  // mode: idle|walk|run|sprint|aim|drive|bike|dead|swim|fall|ride
  animate(dt, mode, speed, aimPitch = 0, opts = {}) {
    const B = this.bones;
    for (const b of B) b.rotation.set(0, 0, 0);
    B[0].position.set(0, 0.98, 0);
    this.mesh.rotation.set(0, 0, 0); this.mesh.position.set(0, 0, 0);
    const twoHand = this.weaponKey && this.weaponKey !== 'pistol' && this.weaponKey !== 'fist';
    if (mode === 'dead') {
      this.deadT = Math.min(1, this.deadT + dt * 2.5);
      const t = this.deadT;
      this.mesh.rotation.x = -Math.PI / 2 * t; this.mesh.position.y = 0.12 * t; this.mesh.position.z = -0.9 * t;
      B[BI.shL].rotation.z = 1.2 * t; B[BI.shR].rotation.z = -1.3 * t; B[BI.hiL].rotation.z = 0.2 * t; B[BI.knR].rotation.x = 0.5 * t;
      B[BI.head].rotation.y = 0.6 * t;
      return;
    }
    this.deadT = 0;
    if (mode === 'drive' || mode === 'bike' || mode === 'boat') {
      B[0].position.y = 0.55;
      if (mode === 'bike') {
        B[BI.spine].rotation.x = 0.5; B[BI.chest].rotation.x = 0.2;
        B[BI.hiL].rotation.x = -1.2; B[BI.hiR].rotation.x = -1.2; B[BI.hiL].rotation.z = 0.25; B[BI.hiR].rotation.z = -0.25;
        B[BI.knL].rotation.x = 1.9; B[BI.knR].rotation.x = 1.9;
        B[BI.shL].rotation.x = -1.1; B[BI.shR].rotation.x = -1.1; B[BI.elL].rotation.x = -0.4; B[BI.elR].rotation.x = -0.4;
        B[BI.shL].rotation.z = 0.25; B[BI.shR].rotation.z = -0.25;
        this.mesh.rotation.z = opts.lean || 0;
      } else {
        B[BI.hiL].rotation.x = -1.45; B[BI.hiR].rotation.x = -1.45; B[BI.knL].rotation.x = 1.4; B[BI.knR].rotation.x = 1.4;
        const st = opts.steer || 0;
        B[BI.shL].rotation.x = -1.05 + st * 0.3; B[BI.shR].rotation.x = -1.05 - st * 0.3;
        B[BI.elL].rotation.x = -0.6; B[BI.elR].rotation.x = -0.6; B[BI.shL].rotation.z = 0.15; B[BI.shR].rotation.z = -0.15;
        B[BI.head].rotation.y = st * 0.3;
      }
      if (opts.aiming) { B[BI.shR].rotation.set(-Math.PI / 2 - aimPitch, 0, -0.1); B[BI.elR].rotation.x = 0; }
      return;
    }
    if (mode === 'swim') {
      this.phase += dt * 3;
      this.mesh.rotation.x = 1.25; this.mesh.position.y = -0.85; this.mesh.position.z = 0.4;
      const s = Math.sin(this.phase);
      B[BI.shL].rotation.x = -2.5 + s * 1.2; B[BI.shR].rotation.x = -2.5 - s * 1.2;
      B[BI.hiL].rotation.x = s * 0.4; B[BI.hiR].rotation.x = -s * 0.4; B[BI.head].rotation.x = -0.9;
      return;
    }
    const sp = Math.min(speed, 9);
    const cad = mode === 'sprint' ? 1.55 : mode === 'run' ? 1.35 : 1.0;
    this.phase += dt * (sp * 1.45 + 0.01) * (sp > 0.2 ? 1 : 0) / Math.max(0.8, cad * 0.85);
    const p = this.phase;
    const amp = Math.min(1, sp / 2) * (mode === 'sprint' ? 1.1 : mode === 'run' ? 0.85 : 0.5);
    const swing = Math.sin(p);
    if (mode === 'fall') {
      B[BI.shL].rotation.z = 1.0; B[BI.shR].rotation.z = -1.0; B[BI.hiL].rotation.x = -0.5; B[BI.knL].rotation.x = 0.8; B[BI.hiR].rotation.x = 0.2; B[BI.knR].rotation.x = 0.3;
    } else {
      B[BI.hiL].rotation.x = swing * amp * 0.9;
      B[BI.hiR].rotation.x = -swing * amp * 0.9;
      B[BI.knL].rotation.x = Math.max(0, -Math.cos(p) * amp * 1.4) + 0.05;
      B[BI.knR].rotation.x = Math.max(0, Math.cos(p) * amp * 1.4) + 0.05;
      B[BI.ftL].rotation.x = -B[BI.hiL].rotation.x * 0.3; B[BI.ftR].rotation.x = -B[BI.hiR].rotation.x * 0.3;
      B[0].position.y = 0.98 - Math.abs(Math.cos(p)) * amp * 0.06 + (sp < 0.2 ? Math.sin(performance.now() * 0.0015) * 0.006 : 0);
      B[BI.spine].rotation.x = amp * 0.18;
      B[BI.spine].rotation.y = swing * amp * 0.12;
      B[BI.shL].rotation.x = -swing * amp * 0.8; B[BI.shR].rotation.x = swing * amp * 0.8;
      B[BI.elL].rotation.x = -0.25 - amp * 0.6; B[BI.elR].rotation.x = -0.25 - amp * 0.6;
      B[BI.shL].rotation.z = 0.08; B[BI.shR].rotation.z = -0.08;
    }
    // weapon holding / aiming
    if (mode === 'aim' || opts.aiming) {
      B[BI.spine].rotation.x = 0.05;
      B[BI.chest].rotation.x = -aimPitch * 0.4; B[BI.neck].rotation.x = -aimPitch * 0.4;
      B[BI.shR].rotation.set(-Math.PI / 2 - aimPitch * 0.6, 0, twoHand ? 0.35 : -0.05);
      B[BI.elR].rotation.x = twoHand ? -0.3 : 0;
      if (twoHand || this.weaponKey === 'pistol') {
        B[BI.shL].rotation.set(-Math.PI / 2 - aimPitch * 0.6, 0, twoHand ? -0.55 : -0.6);
        B[BI.elL].rotation.x = twoHand ? -0.35 : -0.25;
      }
      if (this.weaponKey === 'rpg') { B[BI.shR].rotation.set(-0.2, 0, -0.9); B[BI.elR].rotation.x = -2.2; B[BI.shL].rotation.set(-1.4, 0, -0.4); }
    } else if (this.weaponKey && this.weaponKey !== 'fist') {
      if (twoHand) { B[BI.shR].rotation.x = -0.5; B[BI.elR].rotation.x = -1.1; B[BI.shL].rotation.set(-0.7, 0, -0.5); B[BI.elL].rotation.x = -1.2; }
    }
    if (opts.punch > 0) { B[BI.shR].rotation.x = -Math.PI / 2 * Math.sin(opts.punch * Math.PI); B[BI.elR].rotation.x = -0.2; }
  }
  dispose() { this.mesh.skeleton.dispose(); }
}
