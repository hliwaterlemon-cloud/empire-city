// Procedural vehicle and weapon models.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { VEHICLES } from '/shared/defs.js';

let HIGH = true;
export function setModelQuality(q) { HIGH = q.detail >= 1; }

const paintCache = new Map();
export function paintMat(color) {
  let m = paintCache.get(color);
  if (!m) {
    m = HIGH
      ? new THREE.MeshPhysicalMaterial({ color, metalness: 0.55, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.2 })
      : new THREE.MeshStandardMaterial({ color, metalness: 0.5, roughness: 0.35 });
    paintCache.set(color, m);
  }
  return m;
}
export const MATS = {};
function initMats() {
  if (MATS.glass) return;
  MATS.glass = new THREE.MeshStandardMaterial({ color: 0x0b1116, metalness: 0.9, roughness: 0.04, transparent: true, opacity: 0.82, envMapIntensity: 1.6 });
  MATS.trim = new THREE.MeshStandardMaterial({ color: 0x0e0f11, roughness: 0.55, metalness: 0.3 });
  MATS.chrome = new THREE.MeshStandardMaterial({ color: 0xd9dde2, roughness: 0.12, metalness: 1 });
  MATS.wheel = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.45 });
  MATS.head = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d6, emissiveIntensity: 0.4, roughness: 0.1 });
  MATS.interior = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.9 });
  MATS.charred = new THREE.MeshStandardMaterial({ color: 0x141210, roughness: 0.95, metalness: 0.2 });
  MATS.white = new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: 0.5 });
  MATS.deck = new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.7 });
  MATS.blade = new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.5, metalness: 0.5 });
  MATS.gun = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.45, metalness: 0.8 });
  MATS.gunWood = new THREE.MeshStandardMaterial({ color: 0x4a3020, roughness: 0.7 });
  MATS.gunOlive = new THREE.MeshStandardMaterial({ color: 0x3e4a2c, roughness: 0.6, metalness: 0.3 });
  MATS.driver = new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.8 });
}

// side profiles [z, y]
const PROFILES = {
  sedan: {
    body: [[-2.45, 0.32], [-2.47, 0.72], [-2.35, 0.96], [-1.35, 1.0], [-0.2, 0.99], [1.05, 0.96], [2.2, 0.8], [2.45, 0.62], [2.42, 0.32]],
    glass: [[-1.32, 0.97], [-0.72, 1.39], [0.48, 1.41], [1.08, 0.95]],
    roof: [[-0.8, 1.34], [0.55, 1.36], [0.48, 1.45], [-0.72, 1.45]],
    wheelR: 0.35, axleF: 1.45, axleR: -1.5, gw: 0.86,
  },
  sports: {
    body: [[-2.25, 0.3], [-2.26, 0.72], [-2.1, 0.9], [-1.1, 0.93], [0.5, 0.86], [1.6, 0.72], [2.22, 0.55], [2.22, 0.3]],
    glass: [[-1.25, 0.9], [-0.45, 1.19], [0.3, 1.2], [1.1, 0.83]],
    roof: [[-0.55, 1.14], [0.35, 1.16], [0.28, 1.23], [-0.47, 1.23]],
    wheelR: 0.36, axleF: 1.35, axleR: -1.35, gw: 0.84, spoiler: true,
  },
  super: {
    body: [[-2.3, 0.28], [-2.32, 0.78], [-2.0, 0.9], [-1.2, 0.95], [-0.6, 0.9], [0.6, 0.72], [1.7, 0.56], [2.3, 0.42], [2.28, 0.28]],
    glass: [[-1.05, 0.9], [-0.45, 1.1], [0.15, 1.1], [1.25, 0.72]],
    roof: [[-0.55, 1.05], [0.18, 1.06], [0.12, 1.12], [-0.5, 1.12]],
    wheelR: 0.37, axleF: 1.4, axleR: -1.38, gw: 0.8, spoiler: true,
  },
  muscle: {
    body: [[-2.4, 0.34], [-2.42, 0.82], [-2.0, 0.95], [-1.1, 0.97], [0.9, 1.0], [2.25, 0.95], [2.42, 0.82], [2.42, 0.34]],
    glass: [[-1.45, 0.96], [-0.65, 1.3], [0.25, 1.3], [0.92, 0.98]],
    roof: [[-0.75, 1.25], [0.3, 1.26], [0.24, 1.33], [-0.68, 1.33]],
    wheelR: 0.37, axleF: 1.5, axleR: -1.45, gw: 0.88, scoop: true,
  },
  suv: {
    body: [[-2.5, 0.45], [-2.52, 1.08], [-2.42, 1.16], [1.4, 1.16], [2.42, 1.0], [2.52, 0.8], [2.5, 0.45]],
    glass: [[-2.36, 1.13], [-2.28, 1.66], [0.75, 1.69], [1.45, 1.14]],
    roof: [[-2.33, 1.62], [0.8, 1.65], [0.74, 1.78], [-2.28, 1.78]],
    wheelR: 0.43, axleF: 1.55, axleR: -1.55, gw: 0.86,
  },
};

function smoothOutline(pts, n = 40) {
  const curve = new THREE.CatmullRomCurve3(pts.map(([z, y]) => new THREE.Vector3(z, y, 0)), true, 'centripetal', 0.3);
  return curve.getPoints(n).map((p) => new THREE.Vector2(p.x, p.y));
}

function extrudeProfile(pts, width, opts = {}) {
  const shape = new THREE.Shape(opts.smooth === false ? pts.map(([z, y]) => new THREE.Vector2(z, y)) : smoothOutline(pts, opts.n || 48));
  const bev = opts.bevel ?? 0.06;
  const g = new THREE.ExtrudeGeometry(shape, { depth: width - bev * 2, bevelEnabled: bev > 0, bevelThickness: bev, bevelSize: bev, bevelSegments: 3, curveSegments: 4 });
  g.rotateY(-Math.PI / 2);
  g.translate(width / 2 - bev, 0, 0);
  if (opts.warp) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) * opts.warp(p.getY(i), p.getZ(i)));
  }
  g.computeVertexNormals();
  return g;
}

function colorize(g, rgb) {
  g = g.index ? g.toNonIndexed() : g;
  const c = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < c.length; i += 3) { c[i] = rgb[0]; c[i + 1] = rgb[1]; c[i + 2] = rgb[2]; }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}

const wheelGeoCache = new Map();
function wheelGeo(r, w) {
  const key = r + ':' + w;
  if (wheelGeoCache.has(key)) return wheelGeoCache.get(key);
  const tire = new THREE.CylinderGeometry(r, r, w, 22, 1); tire.rotateZ(Math.PI / 2);
  const tireIn = new THREE.TorusGeometry(r - 0.02, 0.05, 6, 22); tireIn.rotateY(Math.PI / 2); tireIn.translate(w / 2 - 0.02, 0, 0);
  const rim = new THREE.CylinderGeometry(r * 0.64, r * 0.64, w + 0.015, 18); rim.rotateZ(Math.PI / 2);
  const parts = [colorize(tire, [0.05, 0.05, 0.055]), colorize(tireIn, [0.06, 0.06, 0.065]), colorize(rim, [0.55, 0.57, 0.6])];
  for (let k = 0; k < 5; k++) {
    const s = new THREE.BoxGeometry(0.03, r * 1.18, 0.07); s.rotateX(k / 5 * Math.PI * 2); s.translate(w / 2 + 0.01, 0, 0);
    parts.push(colorize(s, [0.78, 0.8, 0.83]));
  }
  const hub = new THREE.CylinderGeometry(r * 0.15, r * 0.15, w + 0.04, 10); hub.rotateZ(Math.PI / 2);
  parts.push(colorize(hub, [0.3, 0.3, 0.32]));
  const g = mergeGeometries(parts);
  wheelGeoCache.set(key, g);
  return g;
}

function addWheel(group, ud, x, y, z, r, w, front, side) {
  const pivot = new THREE.Group(); pivot.position.set(x, y, z);
  const mesh = new THREE.Mesh(wheelGeo(r, w), MATS.wheel);
  if (side < 0) mesh.rotation.y = Math.PI;
  const spin = new THREE.Group(); spin.add(mesh); pivot.add(spin);
  mesh.castShadow = true;
  group.add(pivot);
  ud.wheels.push({ pivot, spin, front, r, baseY: y });
}

function box(w, h, d, x, y, z) { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; }

function lightMats() {
  return {
    head: MATS.head.clone(),
    tail: new THREE.MeshStandardMaterial({ color: 0x3a0505, emissive: 0xff1a0a, emissiveIntensity: 0.35, roughness: 0.2 }),
  };
}

export function createVehicleModel(type, color) {
  initMats();
  const def = VEHICLES[type];
  const g = new THREE.Group();
  const ud = { wheels: [], type, cls: def.cls, lights: lightMats(), paintMeshes: [], glassMeshes: [], seat: new THREE.Vector3(0, 0.35, 0), extras: {} };
  g.userData = ud;
  const paint = paintMat(color);
  const addMesh = (geo, mat, cast = true, isPaint = false) => {
    const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = true; g.add(m);
    if (isPaint) ud.paintMeshes.push(m);
    if (mat === MATS.glass) ud.glassMeshes.push(m);
    return m;
  };
  const W = def.wid, L = def.len;
  if (def.cls === 'car' && def.body !== 'truck') {
    const P = PROFILES[def.body];
    const hl = L / 2;
    const bodyWarp = (y, z) => (1 - 0.09 * Math.pow(Math.min(1, Math.abs(z) / hl), 4)) * (1 - 0.07 * Math.max(0, (y - 0.75) / 0.4));
    addMesh(extrudeProfile(P.body, W, { warp: bodyWarp }), paint, true, true);
    const gw = W * P.gw;
    addMesh(extrudeProfile(P.glass, gw, { warp: (y) => 1 - 0.2 * Math.max(0, (y - P.glass[0][1]) / 0.5), bevel: 0.04 }), MATS.glass, false);
    addMesh(extrudeProfile(P.roof, gw * 0.94, { warp: (y) => 0.86, bevel: 0.03, n: 24 }), paint, true, true);
    // interior + dummy seats visible through glass
    addMesh(box(gw * 0.8, 0.45, 1.6, 0, P.glass[0][1] + 0.05, (P.glass[0][0] + P.glass[3][0]) / 2), MATS.interior, false);
    // trim: bumpers, grille, skirts, mirrors, plates
    const trims = [
      box(W * 0.96, 0.16, 0.14, 0, P.body[0][1] + 0.08, -hl + 0.02),
      box(W * 0.96, 0.16, 0.14, 0, P.body[P.body.length - 1][1] + 0.08, hl - 0.02),
      box(W * 0.5, 0.16, 0.06, 0, P.body[P.body.length - 1][1] + 0.24, hl - 0.01),
      box(0.08, 0.1, L * 0.55, W / 2 - 0.02, P.body[0][1] + 0.05, 0),
      box(0.08, 0.1, L * 0.55, -W / 2 + 0.02, P.body[0][1] + 0.05, 0),
      box(0.2, 0.1, 0.12, W / 2 + 0.06, P.glass[0][1] + 0.12, P.glass[3][0] - 0.15),
      box(0.2, 0.1, 0.12, -W / 2 - 0.06, P.glass[0][1] + 0.12, P.glass[3][0] - 0.15),
      box(0.5, 0.12, 0.03, 0, P.body[0][1] + 0.28, -hl - 0.03),
    ];
    // wheel arch liners
    for (const az of [P.axleF, P.axleR]) for (const s of [-1, 1]) trims.push(box(0.04, 0.06, P.wheelR * 2.4, s * (W / 2 - 0.05), P.wheelR * 2 + 0.06, az));
    if (P.spoiler) { trims.push(box(W * 0.85, 0.04, 0.3, 0, P.body[2][1] + 0.18, -hl + 0.25)); trims.push(box(0.05, 0.16, 0.12, W * 0.3, P.body[2][1] + 0.08, -hl + 0.25)); trims.push(box(0.05, 0.16, 0.12, -W * 0.3, P.body[2][1] + 0.08, -hl + 0.25)); }
    if (P.scoop) trims.push(box(0.5, 0.1, 0.8, 0, P.body[4][1] + 0.03, 1.2));
    addMesh(mergeGeometries(trims), MATS.trim);
    // lights
    const fy = P.body[P.body.length - 2][1] - 0.04, ry = P.body[2][1] - 0.12;
    addMesh(mergeGeometries([box(0.42, 0.11, 0.06, W * 0.33, fy, hl - 0.04), box(0.42, 0.11, 0.06, -W * 0.33, fy, hl - 0.04)]), ud.lights.head, false);
    addMesh(mergeGeometries([box(0.4, 0.12, 0.05, W * 0.34, ry, -hl - 0.0), box(0.4, 0.12, 0.05, -W * 0.34, ry, -hl - 0.0)]), ud.lights.tail, false);
    // wheels
    const tw = def.body === 'suv' ? 0.3 : 0.26;
    for (const [z, front] of [[P.axleF, true], [P.axleR, false]]) for (const s of [-1, 1]) addWheel(g, ud, s * (W / 2 - tw / 2 + 0.02), P.wheelR, z, P.wheelR, tw, front, s);
    ud.seat.set(-W * 0.22, P.glass[0][1] - 0.55, (P.glass[0][0] + P.glass[3][0]) / 2 + 0.05);
    ud.camH = P.glass[1][1] + 0.6;
    // taxi / police extras
    if (type === 'taxi') {
      const c = document.createElement('canvas'); c.width = 128; c.height = 32; const x = c.getContext('2d');
      x.fillStyle = '#fff7d0'; x.fillRect(0, 0, 128, 32); x.fillStyle = '#111'; x.font = 'bold 26px Arial'; x.textAlign = 'center'; x.fillText('TAXI', 64, 26);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      const sm = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffffff, emissiveIntensity: 0.6 });
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.22, 0.28), sm); sign.position.set(0, P.roof[2][1] + 0.12, 0); g.add(sign);
      ud.extras.taxiSign = sm;
      // checker stripe
      addMesh(mergeGeometries([box(0.02, 0.08, 2.4, W / 2 - 0.03, 0.82, -0.1), box(0.02, 0.08, 2.4, -W / 2 + 0.03, 0.82, -0.1)]), MATS.trim, false);
    }
    if (type === 'police') {
      addMesh(mergeGeometries([box(0.03, 0.42, 2.0, W / 2 - 0.01, 0.62, 0.0), box(0.03, 0.42, 2.0, -W / 2 + 0.01, 0.62, 0.0)]), MATS.white, false);
      const red = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff1010, emissiveIntensity: 0 });
      const blue = new THREE.MeshStandardMaterial({ color: 0x000040, emissive: 0x1030ff, emissiveIntensity: 0 });
      const y = P.roof[2][1] + 0.08;
      const r = new THREE.Mesh(box(0.55, 0.12, 0.25, 0.32, y, 0.05), red), b = new THREE.Mesh(box(0.55, 0.12, 0.25, -0.32, y, 0.05), blue);
      g.add(r, b); g.add(new THREE.Mesh(box(0.1, 0.1, 0.25, 0, y, 0.05), MATS.chrome));
      ud.extras.siren = { red: r, blue: b };
      addMesh(box(W * 0.9, 0.22, 0.12, 0, 0.42, hl + 0.06), MATS.trim);
    }
  } else if (def.body === 'truck') {
    const hl = L / 2;
    // cab
    const cab = [[1.35, 0.55], [1.35, 2.55], [2.6, 2.55], [3.45, 2.0], [3.7, 1.4], [3.7, 0.55]];
    addMesh(extrudeProfile(cab, W, { smooth: false, bevel: 0.08 }), paint, true, true);
    addMesh(extrudeProfile([[2.65, 2.5], [3.42, 2.0], [3.55, 1.6], [2.65, 1.6]], W * 1.005, { smooth: false, bevel: 0 }), MATS.glass, false);
    addMesh(box(W * 1.01, 0.65, 0.9, 0, 2.05, 2.1), MATS.glass, false);
    // cargo
    const cargo = new THREE.Mesh(box(W * 1.02, 2.5, 4.9, 0, 2.05, -1.25), MATS.white); cargo.castShadow = cargo.receiveShadow = true; g.add(cargo);
    addMesh(mergeGeometries([box(W * 0.9, 0.35, L, 0, 0.55, 0), box(W, 0.2, 0.2, 0, 0.5, hl), box(W, 0.2, 0.2, 0, 0.6, -hl + 0.1)]), MATS.trim);
    addMesh(mergeGeometries([box(0.4, 0.2, 0.06, W * 0.36, 1.0, hl + 0.01), box(0.4, 0.2, 0.06, -W * 0.36, 1.0, hl + 0.01)]), ud.lights.head, false);
    addMesh(mergeGeometries([box(0.25, 0.3, 0.05, W * 0.42, 0.95, -hl - 0.0), box(0.25, 0.3, 0.05, -W * 0.42, 0.95, -hl - 0.0)]), ud.lights.tail, false);
    for (const [z, front] of [[2.55, true], [-1.8, false], [-2.95, false]]) for (const s of [-1, 1]) addWheel(g, ud, s * (W / 2 - 0.2), 0.5, z, 0.5, 0.36, front, s);
    ud.seat.set(-0.45, 1.25, 2.6); ud.camH = 3.6;
  } else if (def.cls === 'bike') {
    const parts = [];
    const tank = new THREE.SphereGeometry(0.26, 14, 10); tank.scale(1, 0.75, 1.6); tank.translate(0, 0.98, 0.25);
    addMesh(tank, paint, true, true);
    const fair = new THREE.SphereGeometry(0.3, 12, 10, 0, Math.PI * 2, 0, Math.PI / 2); fair.scale(1, 1.1, 1.3); fair.rotateX(Math.PI / 2.4); fair.translate(0, 0.95, 0.72);
    if (type === 'sportbike') addMesh(fair, paint, true, true);
    const tailG = box(0.26, 0.16, 0.6, 0, 0.98, -0.55); addMesh(tailG, paint, true, true);
    parts.push(box(0.28, 0.1, 0.55, 0, 0.92, -0.22)); // seat
    parts.push(box(0.3, 0.36, 0.5, 0, 0.55, 0.05)); // engine
    const f1 = new THREE.CylinderGeometry(0.03, 0.03, 0.85, 6); f1.rotateX(-0.42); f1.translate(0.1, 0.65, 0.78); parts.push(f1);
    const f2 = f1.clone(); f2.translate(-0.2, 0, 0); parts.push(f2);
    parts.push(box(0.7, 0.04, 0.04, 0, 1.08, 0.6)); // bars
    const sw = new THREE.CylinderGeometry(0.035, 0.035, 0.7, 6); sw.rotateX(Math.PI / 2 - 0.2); sw.translate(0, 0.45, -0.45); parts.push(sw);
    addMesh(mergeGeometries(parts.map((p) => p.index ? p.toNonIndexed() : p)), MATS.trim);
    const ex = new THREE.CylinderGeometry(0.06, 0.05, 0.6, 10); ex.rotateX(Math.PI / 2 + 0.15); ex.translate(0.18, 0.5, -0.65);
    addMesh(ex, MATS.chrome);
    addMesh(box(0.18, 0.1, 0.05, 0, 0.98, 0.97), ud.lights.head, false);
    addMesh(box(0.14, 0.06, 0.04, 0, 0.98, -0.86), ud.lights.tail, false);
    addWheel(g, ud, 0, 0.31, 0.75, 0.31, 0.13, true, 1);
    addWheel(g, ud, 0, 0.31, -0.7, 0.31, 0.16, false, 1);
    ud.seat.set(0, 0.62, -0.25); ud.camH = 1.9; ud.bike = true;
  } else if (def.cls === 'heli') {
    const body = new THREE.SphereGeometry(1, 20, 16); body.scale(1.25, 1.15, 2.4); body.translate(0, 1.55, 0.4);
    addMesh(body, paint, true, true);
    const canopy = new THREE.SphereGeometry(1, 18, 14, 0, Math.PI * 2, 0, Math.PI / 2); canopy.scale(1.08, 0.95, 1.3); canopy.rotateX(Math.PI / 2.2); canopy.translate(0, 1.75, 1.35);
    addMesh(canopy, MATS.glass, false);
    const boom = new THREE.CylinderGeometry(0.16, 0.42, 5.2, 12); boom.rotateX(Math.PI / 2); boom.translate(0, 1.85, -3.8);
    addMesh(boom, paint, true, true);
    addMesh(mergeGeometries([box(0.08, 1.2, 0.8, 0, 2.3, -6.1), box(1.6, 0.06, 0.5, 0, 1.85, -5.6)]), paint, true, true);
    const skids = [];
    for (const s of [-1, 1]) {
      const sk = new THREE.CylinderGeometry(0.06, 0.06, 3.6, 8); sk.rotateX(Math.PI / 2); sk.translate(s * 1.1, 0.06, 0.3); skids.push(sk);
      for (const z of [-0.5, 1.2]) { const st = new THREE.CylinderGeometry(0.05, 0.05, 0.8, 6); st.rotateZ(s * 0.35); st.translate(s * 0.95, 0.42, z); skids.push(st); }
    }
    skids.push(box(0.3, 0.4, 0.3, 0, 2.75, 0.2));
    addMesh(mergeGeometries(skids.map((p) => p.toNonIndexed())), MATS.trim);
    const rotor = new THREE.Group(); rotor.position.set(0, 3.0, 0.2);
    const blades = [];
    for (let k = 0; k < 4; k++) { const b = box(0.32, 0.04, 5.6, 0, 0, 2.8); b.rotateY(k * Math.PI / 2); blades.push(b); }
    const rm = new THREE.Mesh(mergeGeometries(blades), MATS.blade); rm.castShadow = true; rotor.add(rm);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(5.6, 32), new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
    disc.rotation.x = -Math.PI / 2; rotor.add(disc);
    g.add(rotor); ud.rotor = rotor; ud.rotorDisc = disc;
    const tr = new THREE.Group(); tr.position.set(0.12, 2.35, -6.25);
    tr.add(new THREE.Mesh(mergeGeometries([box(0.03, 1.3, 0.14, 0, 0, 0), box(0.03, 0.14, 1.3, 0, 0, 0)]), MATS.blade));
    g.add(tr); ud.tailRotor = tr;
    addMesh(box(0.2, 0.1, 0.1, 0, 0.9, 2.65), ud.lights.head, false);
    addMesh(box(0.1, 0.1, 0.1, 0, 2.9, -6.4), ud.lights.tail, false);
    ud.seat.set(-0.4, 1.05, 1.0); ud.camH = 4;
    if (type === 'policeheli') {
      const spot = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.2, 0.3, 10), MATS.chrome); spot.position.set(0.6, 0.8, 1.6); g.add(spot);
    }
  } else if (def.cls === 'boat') {
    const outline = new THREE.Shape([new THREE.Vector2(-1.35, -4.25), new THREE.Vector2(1.35, -4.25), new THREE.Vector2(1.4, 1.2), new THREE.Vector2(1.0, 3.2), new THREE.Vector2(0.25, 4.25), new THREE.Vector2(-0.25, 4.25), new THREE.Vector2(-1.0, 3.2), new THREE.Vector2(-1.4, 1.2)]);
    const hull = new THREE.ExtrudeGeometry(outline, { depth: 1.3, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 2, curveSegments: 8 });
    hull.rotateX(Math.PI / 2); hull.translate(0, 1.2, 0);
    const p = hull.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i), z = p.getZ(i);
      const t = THREE.MathUtils.clamp((1.0 - y) / 1.2, 0, 1);
      p.setX(i, p.getX(i) * (1 - t * 0.75));
      if (z > 2) p.setY(i, y + (z - 2) * 0.12 * (1 - t));
    }
    hull.computeVertexNormals();
    addMesh(hull, MATS.white);
    addMesh(box(2.4, 0.1, 6.0, 0, 1.0, -1.0), MATS.deck);
    addMesh(mergeGeometries([box(2.78, 0.22, 7.6, 0, 1.05, -0.3), box(0.5, 0.1, 1.0, 0, 1.3, 3.6)]), paint, true, true);
    const ws = new THREE.BoxGeometry(2.2, 0.6, 0.05); ws.rotateX(-0.5); ws.translate(0, 1.5, 0.9);
    addMesh(ws, MATS.glass, false);
    addMesh(mergeGeometries([box(0.8, 0.5, 0.7, -0.55, 1.3, -0.2), box(0.8, 0.5, 0.7, 0.55, 1.3, -0.2), box(2.2, 0.5, 0.8, 0, 1.3, -3.0), box(0.5, 0.35, 0.5, -0.55, 1.5, 0.5)]), MATS.interior);
    addMesh(mergeGeometries([box(0.5, 1.1, 0.6, 0, 1.2, -4.45), box(0.18, 0.8, 0.25, 0, 0.4, -4.5)]), MATS.trim);
    addMesh(box(0.25, 0.1, 0.1, 0, 1.4, 4.1), ud.lights.head, false);
    ud.seat.set(-0.55, 1.05, -0.2); ud.camH = 3.2; ud.boat = true;
  }
  return g;
}

export function setVehicleWrecked(model, wrecked) {
  const ud = model.userData;
  if (ud.wrecked === wrecked) return;
  ud.wrecked = wrecked;
  for (const m of ud.paintMeshes) { if (!m.userData.orig) m.userData.orig = m.material; m.material = wrecked ? MATS.charred : m.userData.orig; }
  for (const m of ud.glassMeshes) m.visible = !wrecked;
}

export function setVehicleColor(model, color) {
  const mat = paintMat(color);
  for (const m of model.userData.paintMeshes) { m.material = mat; m.userData.orig = mat; }
}

// ---------- weapons ----------
const weaponCache = new Map();
export function createWeaponModel(key) {
  initMats();
  if (key === 'fist') return null;
  if (!weaponCache.has(key)) {
    const parts = [], wood = [], olive = [];
    if (key === 'pistol') { parts.push(box(0.035, 0.05, 0.2, 0, 0.02, 0.06), box(0.032, 0.11, 0.05, 0, -0.04, -0.01)); }
    if (key === 'smg') { parts.push(box(0.045, 0.07, 0.32, 0, 0.02, 0.08), box(0.03, 0.14, 0.04, 0, -0.06, 0.04), box(0.035, 0.1, 0.04, 0, -0.04, -0.06), box(0.02, 0.02, 0.1, 0, 0.03, 0.27)); }
    if (key === 'shotgun') { parts.push(box(0.05, 0.06, 0.55, 0, 0.03, 0.25), box(0.04, 0.04, 0.45, 0, -0.02, 0.3)); wood.push(box(0.05, 0.1, 0.32, 0, -0.03, -0.18), box(0.055, 0.05, 0.18, 0, -0.02, 0.3)); }
    if (key === 'rifle') { parts.push(box(0.05, 0.08, 0.5, 0, 0.03, 0.2), box(0.03, 0.03, 0.25, 0, 0.04, 0.55), box(0.035, 0.15, 0.06, 0, -0.07, 0.1), box(0.04, 0.09, 0.25, 0, 0.0, -0.18), box(0.03, 0.04, 0.16, 0, 0.1, 0.12)); olive.push(box(0.055, 0.07, 0.2, 0, 0.02, 0.36)); }
    if (key === 'sniper') { parts.push(box(0.05, 0.08, 0.6, 0, 0.03, 0.2), box(0.025, 0.025, 0.5, 0, 0.04, 0.72), box(0.04, 0.1, 0.3, 0, -0.01, -0.25)); const sc = new THREE.CylinderGeometry(0.035, 0.035, 0.32, 10); sc.rotateX(Math.PI / 2); sc.translate(0, 0.12, 0.15); parts.push(sc); olive.push(box(0.055, 0.06, 0.3, 0, 0.0, 0.3)); }
    if (key === 'rpg') { const t = new THREE.CylinderGeometry(0.07, 0.07, 1.1, 12); t.rotateX(Math.PI / 2); t.translate(0, 0.05, 0.15); olive.push(t); parts.push(box(0.04, 0.14, 0.05, 0, -0.06, 0.05), box(0.04, 0.12, 0.05, 0, -0.06, 0.25)); const w = new THREE.ConeGeometry(0.09, 0.25, 10); w.rotateX(Math.PI / 2); w.translate(0, 0.05, 0.78); olive.push(w); }
    const grp = new THREE.Group();
    const add = (arr, mat) => { if (arr.length) { const m = new THREE.Mesh(mergeGeometries(arr.map((p) => p.index ? p.toNonIndexed() : p)), mat); m.castShadow = true; grp.add(m); } };
    add(parts, MATS.gun); add(wood, MATS.gunWood); add(olive, MATS.gunOlive);
    grp.userData.muzzle = new THREE.Vector3(0, 0.04, key === 'pistol' ? 0.17 : key === 'smg' ? 0.32 : key === 'rpg' ? 0.75 : key === 'sniper' ? 0.97 : 0.68);
    weaponCache.set(key, grp);
  }
  const src = weaponCache.get(key);
  const c = src.clone(); c.userData.muzzle = src.userData.muzzle.clone();
  return c;
}
