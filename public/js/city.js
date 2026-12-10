// Builds all static city geometry from the shared World description.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Water } from 'three/addons/objects/Water.js';
import * as T from './textures.js';
import { W, D, RA, RS, SW, ISLAND, PARK, STATUE, WATER_Y, SIDEWALK_H, PIER_H, avenueX, streetZ, NX, NZ, lightPhase, edgeTrim, laneOffset, WATER_BOUNDS } from '/shared/world.js';
import { mulberry32 } from '/shared/rng.js';

class Geo {
  constructor() { this.p = []; this.n = []; this.u = []; this.i = []; this.c = null; }
  quad(a, b, c, d, n, ua, ub, uc, ud, col) {
    const o = this.p.length / 3;
    this.p.push(...a, ...b, ...c, ...d);
    for (let k = 0; k < 4; k++) this.n.push(...n);
    this.u.push(...ua, ...ub, ...uc, ...ud);
    if (col) { this.c = this.c || []; for (let k = 0; k < 4; k++) this.c.push(...col); }
    this.i.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  // axis-aligned box with world-scaled UVs (scale = meters per texture repeat)
  box(x0, y0, z0, x1, y1, z1, scale = 4, opts = {}) {
    const s = scale;
    // +y top
    if (!opts.noTop) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], [x0 / s, z1 / s], [x1 / s, z1 / s], [x1 / s, z0 / s], [x0 / s, z0 / s], opts.col);
    if (opts.bottom) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], [0, 0], [1, 0], [1, 1], [0, 1], opts.col);
    const v0 = y0 / s, v1 = y1 / s;
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], [x0 / s, v0], [x1 / s, v0], [x1 / s, v1], [x0 / s, v1], opts.col);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], [z1 / s, v0], [z0 / s, v0], [z0 / s, v1], [z1 / s, v1], opts.col);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], [-x1 / s, v0], [-x0 / s, v0], [-x0 / s, v1], [-x1 / s, v1], opts.col);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], [-z0 / s, v0], [-z1 / s, v0], [-z1 / s, v1], [-z0 / s, v1], opts.col);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    if (this.c) g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
  get empty() { return this.p.length === 0; }
}

function pbr(t, opts = {}) {
  const m = new THREE.MeshStandardMaterial({
    map: t.map, normalMap: t.normalMap, roughnessMap: t.ormMap, metalnessMap: t.ormMap,
    roughness: 1, metalness: 1, ...opts,
  });
  if (t.emissiveMap && opts.emissive !== undefined) { m.emissiveMap = t.emissiveMap; }
  return m;
}

export function buildCity(world, scene, Q, onProgress = () => {}) {
  const S = Q.texSize;
  T.setAnisotropy(Q.aniso);
  const city = { materials: {}, nightMats: [], update: null, lampPositions: [], signals: null, group: new THREE.Group() };
  scene.add(city.group);
  const G = city.group;
  const rng = mulberry32(4242);

  // ---------- materials ----------
  const facade = {};
  for (const st of T.FACADE_STYLES) {
    const t = T.makeFacade(st, S, st.length * 31 + 7);
    const m = pbr(t, { emissive: new THREE.Color(0xffffff), emissiveIntensity: 0 });
    m.userData.tileW = t.tileW; m.userData.tileH = t.tileH;
    facade[st] = m; city.nightMats.push({ m, k: st === 'showroom' ? 1.6 : 1.15 });
  }
  onProgress(0.35);
  const sf = T.makeStorefront(S);
  const storefront = pbr(sf, { emissive: new THREE.Color(0xffffff), emissiveIntensity: 0 });
  city.nightMats.push({ m: storefront, k: 1.3 });
  const tAsphalt = T.makeGround('asphalt', S, 5), tSide = T.makeGround('sidewalk', S, 6), tGrass = T.makeGround('grass', S, 7);
  const tRoof = T.makeGround('roof', Math.min(S, 512), 8), tWood = T.makeGround('wood', Math.min(S, 512), 9), tStone = T.makeGround('stone', Math.min(S, 512), 10), tPath = T.makeGround('path', Math.min(S, 512), 11);
  onProgress(0.55);
  const asphalt = pbr(tAsphalt, { envMapIntensity: 0.6 });
  const sidewalk = pbr(tSide);
  const grass = pbr(tGrass);
  const roofMat = pbr(tRoof);
  const wood = pbr(tWood);
  const stone = pbr(tStone);
  const pathMat = pbr(tPath);
  city.materials = { asphalt, sidewalk, grass, roofMat, wood, stone, facade, storefront };
  const trim = new THREE.MeshStandardMaterial({ color: 0xbdb4a2, roughness: 0.8, normalMap: tStone.normalMap });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.5, metalness: 0.8 });

  // ---------- ground ----------
  const ground = new Geo();
  ground.quad([-W / 2, 0, D / 2], [W / 2, 0, D / 2], [W / 2, 0, -D / 2], [-W / 2, 0, -D / 2], [0, 1, 0],
    [-W / 2 / 10, D / 2 / 10], [W / 2 / 10, D / 2 / 10], [W / 2 / 10, -D / 2 / 10], [-W / 2 / 10, -D / 2 / 10]);
  const groundMesh = new THREE.Mesh(ground.build(), asphalt);
  groundMesh.receiveShadow = true; G.add(groundMesh);

  // sidewalks (block slabs) + promenade
  const side = new Geo();
  for (const b of world.blocks) if (!b.park) side.box(b.x0, 0, b.z0, b.x1, SIDEWALK_H, b.z1, 9);
  side.box(ISLAND.x0, 0, ISLAND.z0, ISLAND.x1, SIDEWALK_H, -D / 2, 9);
  side.box(ISLAND.x0, 0, D / 2, ISLAND.x1, SIDEWALK_H, ISLAND.z1, 9);
  side.box(ISLAND.x0, 0, -D / 2, -W / 2, SIDEWALK_H, D / 2, 9);
  side.box(W / 2, 0, -D / 2, ISLAND.x1, SIDEWALK_H, D / 2, 9);
  const sideMesh = new THREE.Mesh(side.build(), sidewalk); sideMesh.receiveShadow = true; G.add(sideMesh);

  // island base / seawall
  const wall = new Geo();
  wall.box(ISLAND.x0, -9, ISLAND.z0, ISLAND.x1, -0.02, ISLAND.z1, 6, { noTop: true });
  const wallMesh = new THREE.Mesh(wall.build(), stone); G.add(wallMesh);

  // park with pond hole
  {
    const shape = new THREE.Shape();
    shape.moveTo(PARK.x0, -PARK.z0); shape.lineTo(PARK.x1, -PARK.z0); shape.lineTo(PARK.x1, -PARK.z1); shape.lineTo(PARK.x0, -PARK.z1); shape.lineTo(PARK.x0, -PARK.z0);
    const hole = new THREE.Path(); const p = PARK.pond;
    hole.absellipse(p.x, -p.z, p.rx, p.rz, 0, Math.PI * 2, true);
    shape.holes.push(hole);
    const g = new THREE.ShapeGeometry(shape, 48);
    g.rotateX(-Math.PI / 2);
    const uv = g.attributes.uv, pos = g.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 12, pos.getZ(i) / 12);
    g.translate(0, 0.1, 0);
    const m = new THREE.Mesh(g, grass); m.receiveShadow = true; G.add(m);
    // park curb walls
    const curb = new Geo(); curb.box(PARK.x0, 0, PARK.z0, PARK.x1, 0.1, PARK.z1, 6, { noTop: true });
    G.add(new THREE.Mesh(curb.build(), stone));
    // pond basin + water
    const basin = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshStandardMaterial({ color: 0x2a2f22, roughness: 1 }));
    basin.rotation.x = -Math.PI / 2; basin.scale.set(p.rx, p.rz, 1); basin.position.set(p.x, -0.7, p.z); G.add(basin);
    const rimMat = stone.clone(); rimMat.side = THREE.DoubleSide;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.9, 48, 1, true), rimMat);
    rim.scale.set(p.rx, 1, p.rz); rim.position.set(p.x, -0.35, p.z); G.add(rim);
    city.pond = { x: p.x, z: p.z, rx: p.rx, rz: p.rz };
    // paths
    const paths = new Geo();
    for (let x = PARK.x0; x < PARK.x1; x += 56) paths.quad([x, 0.11, PARK.z1], [x + 5, 0.11, PARK.z1], [x + 5, 0.11, PARK.z0], [x, 0.11, PARK.z0], [0, 1, 0], [0, PARK.z1 / 6], [1, PARK.z1 / 6], [1, PARK.z0 / 6], [0, PARK.z0 / 6]);
    for (let z = PARK.z0; z < PARK.z1; z += 76) paths.quad([PARK.x0, 0.112, z + 5], [PARK.x1, 0.112, z + 5], [PARK.x1, 0.112, z], [PARK.x0, 0.112, z], [0, 1, 0], [PARK.x0 / 6, 1], [PARK.x1 / 6, 1], [PARK.x1 / 6, 0], [PARK.x0 / 6, 0]);
    const pm = new THREE.Mesh(paths.build(), pathMat); pm.receiveShadow = true; G.add(pm);
  }

  // piers
  {
    const deck = new Geo(), posts = [];
    for (const p of world.piers) {
      deck.box(p.x0, PIER_H - 0.4, p.z0, p.x1, PIER_H, p.z1, 4, { bottom: true });
      for (let x = p.x0 + 2; x < p.x1; x += 6) for (const z of [p.z0 + 1, p.z1 - 1, (p.z0 + p.z1) / 2]) posts.push([x, z]);
    }
    const dm = new THREE.Mesh(deck.build(), wood); dm.receiveShadow = true; dm.castShadow = true; G.add(dm);
    const pg = new THREE.CylinderGeometry(0.35, 0.35, 8, 8); pg.translate(0, -4, 0);
    const pi = new THREE.InstancedMesh(pg, wood, posts.length);
    const mm = new THREE.Matrix4();
    posts.forEach(([x, z], i) => { mm.makeTranslation(x, PIER_H - 0.3, z); pi.setMatrixAt(i, mm); });
    G.add(pi);
    // helipad decals on heli piers
    const hp = T.makeHelipad(256);
    for (const s of world.heliSpawns) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshStandardMaterial({ map: hp, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2 }));
      m.rotation.x = -Math.PI / 2; m.position.set(s.x, PIER_H + 0.02, s.z); m.receiveShadow = true; G.add(m);
    }
  }
  onProgress(0.6);

  // ---------- road markings ----------
  {
    const mk = new Geo();
    const Y = 0.012, white = [0.92, 0.92, 0.9], yellow = [0.95, 0.72, 0.12];
    const rect = (x0, z0, x1, z1, col) => mk.quad([x0, Y, z1], [x1, Y, z1], [x1, Y, z0], [x0, Y, z0], [0, 1, 0], [0, 0], [1, 0], [1, 1], [0, 1], col);
    for (const [a, b, kind] of world.edges) {
      const A = world.nodes[a], B = world.nodes[b];
      const trim = edgeTrim(kind) - 1.5;
      if (kind === 'ave') {
        const z0 = Math.min(A.z, B.z) + trim, z1 = Math.max(A.z, B.z) - trim, x = A.x;
        rect(x - 0.32, z0, x - 0.18, z1, yellow); rect(x + 0.18, z0, x + 0.32, z1, yellow);
        // lane dividers (dashed) between travel lane and parking lane
        for (let z = z0 + 2; z < z1 - 3; z += 9) { rect(x - 7.8, z, x - 7.65, z + 4.5, white); rect(x + 7.65, z, x + 7.8, z + 4.5, white); }
        // stop lines & crosswalks
        for (const [zz, dir] of [[z0, 1], [z1, -1]]) {
          rect(x + (dir > 0 ? -RA / 2 + 0.5 : 0.3), zz + dir * 4.2 - 0.25, x + (dir > 0 ? -0.3 : RA / 2 - 0.5), zz + dir * 4.2 + 0.25, white);
          for (let k = -RA / 2 + 1; k < RA / 2 - 1; k += 1.6) rect(x + k, zz + dir * 0.6 - (dir < 0 ? 3 : 0), x + k + 0.8, zz + dir * 0.6 + (dir > 0 ? 3 : 0), white);
        }
      } else {
        const x0 = Math.min(A.x, B.x) + trim, x1 = Math.max(A.x, B.x) - trim, z = A.z;
        for (let x = x0 + 2; x < x1 - 3; x += 9) rect(x, z - 0.08, x + 4.5, z + 0.08, white);
        for (const [xx, dir] of [[x0, 1], [x1, -1]]) {
          rect(xx + dir * 4.2 - 0.25, z + (dir > 0 ? 0.3 : -RS / 2 + 0.5), xx + dir * 4.2 + 0.25, z + (dir > 0 ? RS / 2 - 0.5 : -0.3), white);
          for (let k = -RS / 2 + 1; k < RS / 2 - 1; k += 1.6) rect(xx + dir * 0.6 - (dir < 0 ? 3 : 0), z + k, xx + dir * 0.6 + (dir > 0 ? 3 : 0), z + k + 0.8, white);
        }
      }
    }
    const mm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const m = new THREE.Mesh(mk.build(), mm); m.receiveShadow = true; G.add(m);
    city.materials.markings = mm;
  }

  // ---------- buildings ----------
  const chunks = new Map();
  const getGeo = (b, key) => {
    const ck = Math.floor((b.x0 + b.x1) / 2 / 256) + ',' + Math.floor((b.z0 + b.z1) / 2 / 256);
    let c = chunks.get(ck); if (!c) chunks.set(ck, c = new Map());
    let g = c.get(key); if (!g) c.set(key, g = new Geo());
    return g;
  };
  const inst = { tower: [], ac: [], antenna: [], pad: [], beacon: [], escape: [] };
  const NO_STOREFRONT = new Set(['white', 'showroom', 'concrete']);
  for (const b of world.buildings) {
    const fm = facade[b.style];
    const tw = fm.userData.tileW, th = fm.userData.tileH;
    const r = mulberry32(b.seed);
    const uOff = Math.floor(r() * 4) * (tw / 4), vOff = Math.floor(r() * 4) * (th / 4);
    const useStore = !NO_STOREFRONT.has(b.style) && b.kind === 'normal' && b.h > 8;
    b.tiers.forEach((t, ti) => {
      const g = getGeo(b, b.style);
      let u = uOff;
      const yStart = ti === 0 && useStore ? 4.5 : t.y0;
      const faces = [
        [t.x0, t.z1, t.x1, t.z1, [0, 0, 1]],
        [t.x1, t.z1, t.x1, t.z0, [1, 0, 0]],
        [t.x1, t.z0, t.x0, t.z0, [0, 0, -1]],
        [t.x0, t.z0, t.x0, t.z1, [-1, 0, 0]],
      ];
      for (const [xa, za, xb, zb, n] of faces) {
        const len = Math.hypot(xb - xa, zb - za);
        const u0 = u / tw, u1 = (u + len) / tw;
        const v0 = (yStart - (useStore ? 4.5 : 0) + vOff) / th, v1 = (t.y1 - (useStore ? 4.5 : 0) + vOff) / th;
        g.quad([xa, yStart, za], [xb, yStart, zb], [xb, t.y1, zb], [xa, t.y1, za], n, [u0, v0], [u1, v0], [u1, v1], [u0, v1]);
        if (ti === 0 && useStore) {
          const gs = getGeo(b, '_store');
          gs.quad([xa, 0, za], [xb, 0, zb], [xb, 4.5, zb], [xa, 4.5, za], n, [u / 12, 0], [(u + len) / 12, 0], [(u + len) / 12, 1], [u / 12, 1]);
        }
        u += len;
      }
      // roof
      const gr = getGeo(b, '_roof');
      gr.quad([t.x0, t.y1, t.z1], [t.x1, t.y1, t.z1], [t.x1, t.y1, t.z0], [t.x0, t.y1, t.z0], [0, 1, 0], [t.x0 / 8, t.z1 / 8], [t.x1 / 8, t.z1 / 8], [t.x1 / 8, t.z0 / 8], [t.x0 / 8, t.z0 / 8]);
      // cornice / parapet
      const gt = getGeo(b, '_trim');
      const o = b.style.startsWith('glass') ? 0.15 : 0.45;
      gt.box(t.x0 - o, t.y1 - 0.7, t.z0 - o, t.x1 + o, t.y1 + 0.5, t.z1 + o, 3);
      if (ti === 0 && useStore) gt.box(t.x0 - 0.25, 4.3, t.z0 - 0.25, t.x1 + 0.25, 4.75, t.z1 + 0.25, 3);
    });
    const top = b.tiers[b.tiers.length - 1];
    const cx = (top.x0 + top.x1) / 2, cz = (top.z0 + top.z1) / 2;
    const tw2 = top.x1 - top.x0, td2 = top.z1 - top.z0;
    if (b.roof === 'watertower' && Q.detail >= 1) inst.tower.push([top.x0 + 3 + r() * Math.max(0, tw2 - 6), top.y1 + 0.5, top.z0 + 3 + r() * Math.max(0, td2 - 6), r() * 6]);
    if (b.roof === 'ac' || b.roof === 'watertower') { const n = 1 + Math.floor(r() * (Q.detail >= 2 ? 5 : 2)); for (let k = 0; k < n; k++) inst.ac.push([top.x0 + 2 + r() * Math.max(0, tw2 - 4), top.y1 + 0.5, top.z0 + 2 + r() * Math.max(0, td2 - 4), r() * 3]); }
    if (b.roof === 'antenna') inst.antenna.push([cx + (r() - 0.5) * tw2 * 0.4, top.y1 + 0.5, cz + (r() - 0.5) * td2 * 0.4, 6 + r() * 18]);
    if (b.roof === 'helipad') inst.pad.push([cx, top.y1 + 0.52, cz]);
    if (b.h > 140 || b.spire) inst.beacon.push([cx, (b.spire ? b.spire.y1 : top.y1) + 1, cz]);
    // fire escapes on brick fronts
    if (Q.detail >= 2 && b.style.startsWith('brick') && b.h > 12 && b.tiers.length === 1) {
      const t = b.tiers[0]; const ex = t.x0 + (t.x1 - t.x0) * (0.3 + r() * 0.4);
      for (const [z, dir] of [[t.z1, 1], [t.z0, -1]]) for (let y = 7.6; y < t.y1 - 2; y += 3.6) inst.escape.push([ex, y, z + dir * 0.6, dir]);
    }
    // spire
    if (b.spire) {
      const s = b.spire, h = s.y1 - s.y0;
      const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.4, (s.x1 - s.x0) / 2, h, 8), darkMetal);
      sp.position.set((s.x0 + s.x1) / 2, s.y0 + h / 2, (s.z0 + s.z1) / 2); sp.castShadow = true; G.add(sp);
    }
    // shop sign
    if (b.sign) {
      const colors = { gun: ['#151515', '#f5f5f5', '#d62f2f'], cars: ['#0d1a2b', '#ffffff', '#2f7fd6'], spray: ['#1d1d1d', '#ffd23f', '#e8422a'], hospital: ['#f4f4f4', '#c41e1e', '#c41e1e'], police: ['#0e2a5c', '#ffffff', '#ffffff'], jobs: ['#1b1b1b', '#9ef01a', '#9ef01a'] }[b.kind] || ['#111', '#fff', '#e33'];
      const st = T.makeSign(b.sign, { bg: colors[0], fg: colors[1], accent: colors[2] });
      const w = Math.min(b.x1 - b.x0 - 2, 22), h = w * 192 / 1024;
      const sm = new THREE.MeshStandardMaterial({ map: st, emissiveMap: st, emissive: 0xffffff, emissiveIntensity: 0.15, roughness: 0.5 });
      city.nightMats.push({ m: sm, k: 1.4, base: 0.15 });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), sm);
      m.position.set((b.x0 + b.x1) / 2, Math.min(b.h - h, 7.4), b.z1 + 0.6); G.add(m);
    }
  }
  const trimMat = trim;
  for (const [, c] of chunks) {
    for (const [key, g] of c) {
      if (g.empty) continue;
      const mat = key === '_roof' ? roofMat : key === '_trim' ? trimMat : key === '_store' ? storefront : facade[key];
      const m = new THREE.Mesh(g.build(), mat);
      m.castShadow = key !== '_roof'; m.receiveShadow = true;
      G.add(m);
    }
  }
  onProgress(0.72);

  // ---------- instanced rooftop details ----------
  const mat4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1);
  const place = (mesh, list, fn) => { list.forEach((a, i) => { fn(a); mesh.setMatrixAt(i, mat4); }); mesh.instanceMatrix.needsUpdate = true; G.add(mesh); mesh.castShadow = true; mesh.receiveShadow = true; return mesh; };
  if (inst.tower.length) {
    const parts = [];
    const tank = new THREE.CylinderGeometry(2.1, 2.1, 3.4, 14); tank.translate(0, 5.2, 0);
    const roofC = new THREE.ConeGeometry(2.35, 1.5, 14); roofC.translate(0, 7.6, 0);
    parts.push(tank, roofC);
    for (const [lx, lz] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) { const l = new THREE.BoxGeometry(0.22, 3.6, 0.22); l.translate(lx, 1.8, lz); parts.push(l); }
    const plat = new THREE.BoxGeometry(4.2, 0.2, 4.2); plat.translate(0, 3.55, 0); parts.push(plat);
    const geo = mergeGeometries(parts.map((p) => p.toNonIndexed()));
    const mesh = new THREE.InstancedMesh(geo, wood, inst.tower.length);
    place(mesh, inst.tower, (a) => { q.setFromAxisAngle(v.set(0, 1, 0), a[3]); mat4.compose(v.set(a[0], a[1], a[2]), q, sc.set(1, 1, 1)); });
  }
  if (inst.ac.length) {
    const g = new THREE.BoxGeometry(2.2, 1.3, 1.6); g.translate(0, 0.65, 0);
    const mesh = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: 0x9a9c9e, roughness: 0.6, metalness: 0.5 }), inst.ac.length);
    place(mesh, inst.ac, (a) => { q.setFromAxisAngle(v.set(0, 1, 0), a[3]); mat4.compose(v.set(a[0], a[1], a[2]), q, sc.set(1, 1, 1)); });
  }
  if (inst.antenna.length) {
    const g = new THREE.CylinderGeometry(0.08, 0.15, 1, 6); g.translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(g, darkMetal, inst.antenna.length);
    place(mesh, inst.antenna, (a) => { mat4.compose(v.set(a[0], a[1], a[2]), q.identity(), sc.set(1, a[3], 1)); });
  }
  if (inst.pad.length) {
    const g = new THREE.PlaneGeometry(16, 16); g.rotateX(-Math.PI / 2);
    const mesh = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ map: T.makeHelipad(256), roughness: 0.7 }), inst.pad.length);
    place(mesh, inst.pad, (a) => mat4.makeTranslation(a[0], a[1], a[2]));
  }
  if (inst.escape.length) {
    const parts = [];
    const pl = new THREE.BoxGeometry(3.2, 0.08, 1.1); parts.push(pl);
    const rail = new THREE.BoxGeometry(3.2, 0.06, 0.06); rail.translate(0, 0.95, 0.55); parts.push(rail);
    for (let k = -1.5; k <= 1.5; k += 0.5) { const b = new THREE.BoxGeometry(0.04, 0.95, 0.04); b.translate(k, 0.47, 0.55); parts.push(b); }
    const st = new THREE.BoxGeometry(0.7, 0.06, 4.2); st.rotateX(Math.atan2(3.6, 2.6) - Math.PI / 2 + Math.PI / 2 * 0); st.rotateX(0); parts.push(new THREE.BoxGeometry(0.6, 3.6, 0.06).translate(0.9, -1.8, 0.1).rotateZ(0));
    const geo = mergeGeometries(parts.map((p) => p.toNonIndexed()));
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x1d1e20, roughness: 0.7, metalness: 0.6 }), inst.escape.length);
    place(mesh, inst.escape, (a) => { q.setFromAxisAngle(v.set(0, 1, 0), a[3] > 0 ? 0 : Math.PI); mat4.compose(v.set(a[0], a[1], a[2]), q, sc.set(1, 1, 1)); });
  }
  // aircraft warning beacons
  const beaconMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.2, 0.15) });
  if (inst.beacon.length) {
    const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.6, 8, 6), beaconMat, inst.beacon.length);
    place(mesh, inst.beacon, (a) => mat4.makeTranslation(a[0], a[1], a[2]));
    mesh.castShadow = false;
  }
  onProgress(0.78);

  // ---------- street furniture ----------
  // lamps
  {
    const pole = new THREE.CylinderGeometry(0.09, 0.14, 7.5, 8); pole.translate(0, 3.75, 0);
    const arm = new THREE.BoxGeometry(0.1, 0.1, 1.8); arm.translate(0, 7.4, 0.9);
    const geo = mergeGeometries([pole.toNonIndexed(), arm.toNonIndexed()]);
    const head = new THREE.BoxGeometry(0.45, 0.16, 0.9); head.translate(0, 7.3, 1.7);
    const lampHeadMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffd7a0, emissiveIntensity: 0 });
    city.nightMats.push({ m: lampHeadMat, k: 6 });
    const pm = new THREE.InstancedMesh(geo, darkMetal, world.lamps.length);
    const hm = new THREE.InstancedMesh(head, lampHeadMat, world.lamps.length);
    world.lamps.forEach((l, i) => {
      q.setFromAxisAngle(v.set(0, 1, 0), l.yaw); mat4.compose(v.set(l.x, SIDEWALK_H, l.z), q, sc.set(1, 1, 1));
      pm.setMatrixAt(i, mat4); hm.setMatrixAt(i, mat4);
      city.lampPositions.push(new THREE.Vector3(l.x + Math.sin(l.yaw) * 1.7, 7.1, l.z + Math.cos(l.yaw) * 1.7));
    });
    pm.castShadow = true; G.add(pm); G.add(hm);
  }
  // traffic signals
  {
    const heads = [];
    for (const n of world.nodes) {
      if (n.edges.length < 2) continue;
      for (const e of n.edges) {
        const o = world.nodes[e];
        // approach direction: from o toward n
        const kind = o.i === n.i ? 'ave' : 'st';
        let dx = n.x - o.x, dz = n.z - o.z; const L = Math.hypot(dx, dz); dx /= L; dz /= L;
        const rx = -dz, rz = dx;
        const half = kind === 'ave' ? RA / 2 : RS / 2;
        const cross = edgeTrim(kind) - 1.5;
        // pole at far-right corner across the intersection, facing the approaching car
        const px = n.x + dx * (cross + 1) + rx * (half + 1.2), pz = n.z + dz * (cross + 1) + rz * (half + 1.2);
        heads.push({ x: px, z: pz, yaw: Math.atan2(-dx, -dz), axis: kind === 'ave' ? 'ns' : 'ew' });
      }
    }
    const pole = new THREE.CylinderGeometry(0.11, 0.13, 5.2, 8); pole.translate(0, 2.6, 0);
    const box = new THREE.BoxGeometry(0.42, 1.25, 0.32); box.translate(0, 4.6, 0.12);
    const geo = mergeGeometries([pole.toNonIndexed(), box.toNonIndexed()]);
    const pm = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x2a2d22, roughness: 0.6, metalness: 0.5 }), heads.length);
    const lens = new THREE.CircleGeometry(0.13, 12);
    const lm = new THREE.InstancedMesh(lens, new THREE.MeshBasicMaterial({ toneMapped: false }), heads.length * 3);
    heads.forEach((h, i) => {
      q.setFromAxisAngle(v.set(0, 1, 0), h.yaw);
      mat4.compose(v.set(h.x, SIDEWALK_H, h.z), q, sc.set(1, 1, 1)); pm.setMatrixAt(i, mat4);
      for (let k = 0; k < 3; k++) {
        const off = new THREE.Vector3(0, 4.98 - k * 0.38, 0.29).applyQuaternion(q);
        mat4.compose(v.set(h.x + off.x, SIDEWALK_H + off.y, h.z + off.z), q, sc.set(1, 1, 1));
        lm.setMatrixAt(i * 3 + k, mat4);
        lm.setColorAt(i * 3 + k, new THREE.Color(0, 0, 0));
      }
    });
    pm.castShadow = true; G.add(pm); G.add(lm);
    city.signals = { heads, lm, last: '' };
  }
  // trees
  {
    const trunk = new THREE.CylinderGeometry(0.14, 0.24, 3.2, 7); trunk.translate(0, 1.6, 0);
    const parts = [];
    const tr = mulberry32(99);
    for (let k = 0; k < 5; k++) {
      const s = new THREE.IcosahedronGeometry(1.4 + tr() * 0.8, 1);
      s.translate((tr() - 0.5) * 2.2, 3.8 + tr() * 2, (tr() - 0.5) * 2.2);
      const g = s.toNonIndexed();
      const col = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < col.length; i += 3) { const sh = 0.75 + tr() * 0.4; col[i] = 0.18 * sh; col[i + 1] = 0.34 * sh; col[i + 2] = 0.12 * sh; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      parts.push(g);
    }
    const canopy = mergeGeometries(parts);
    const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true });
    if (Q.detail >= 2) {
      leafMat.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = { value: 0 }; city.leafShader = sh;
        sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          float sway = sin(uTime * 1.3 + instanceMatrix[3].x * 0.2 + instanceMatrix[3].z * 0.13) * 0.06 * max(0.0, position.y - 3.0);
          transformed.x += sway; transformed.z += sway * 0.6;`);
      };
    }
    const n = world.trees.length;
    const tm = new THREE.InstancedMesh(trunk, new THREE.MeshStandardMaterial({ color: 0x3b2c20, roughness: 0.9 }), n);
    const cm = new THREE.InstancedMesh(canopy, leafMat, n);
    world.trees.forEach((t, i) => {
      const y = t.street ? SIDEWALK_H : 0.1;
      q.setFromAxisAngle(v.set(0, 1, 0), i * 1.7);
      mat4.compose(v.set(t.x, y, t.z), q, sc.set(t.s, t.s * (0.9 + (i % 5) * 0.06), t.s)); tm.setMatrixAt(i, mat4); cm.setMatrixAt(i, mat4);
    });
    tm.castShadow = cm.castShadow = true; cm.receiveShadow = true;
    G.add(tm); G.add(cm);
  }
  // promenade railing
  {
    const rails = new Geo();
    const H = SIDEWALK_H, e = 0.3;
    const segs = [[ISLAND.x0 + e, ISLAND.z0 + e, ISLAND.x1 - e, ISLAND.z0 + e], [ISLAND.x0 + e, ISLAND.z1 - e, ISLAND.x1 - e, ISLAND.z1 - e], [ISLAND.x0 + e, ISLAND.z0 + e, ISLAND.x0 + e, ISLAND.z1 - e], [ISLAND.x1 - e, ISLAND.z0 + e, ISLAND.x1 - e, ISLAND.z1 - e]];
    for (const [x0, z0, x1, z1] of segs) {
      const along = Math.abs(x1 - x0) > 1;
      if (along) { rails.box(x0, H + 0.95, z0 - 0.04, x1, H + 1.05, z0 + 0.04, 2); for (let x = x0; x < x1; x += 2.5) { if (!world.onPier(x, z0 + (z0 < 0 ? -2 : 2))) rails.box(x - 0.04, H, z0 - 0.04, x + 0.04, H + 1, z0 + 0.04, 2); } }
      else { rails.box(x0 - 0.04, H + 0.95, z0, x0 + 0.04, H + 1.05, z1, 2); for (let z = z0; z < z1; z += 2.5) { if (!world.onPier(x0 + (x0 < 0 ? -2 : 2), z)) rails.box(x0 - 0.04, H, z - 0.04, x0 + 0.04, H + 1, z + 0.04, 2); } }
    }
    G.add(new THREE.Mesh(rails.build(), darkMetal));
  }
  onProgress(0.85);

  // ---------- statue island ----------
  {
    const isl = new THREE.Mesh(new THREE.CylinderGeometry(STATUE.r, STATUE.r + 4, 9, 48), stone);
    isl.position.set(STATUE.x, 0.6 - 4.5, STATUE.z); isl.receiveShadow = true; G.add(isl);
    const top = new THREE.Mesh(new THREE.CircleGeometry(STATUE.r, 48), grass);
    top.rotation.x = -Math.PI / 2; top.position.set(STATUE.x, 0.61, STATUE.z); top.receiveShadow = true; G.add(top);
    const star = new THREE.Shape();
    for (let k = 0; k < 22; k++) { const a = k / 22 * Math.PI * 2, r = k % 2 ? 22 : 30; const x = Math.cos(a) * r, y = Math.sin(a) * r; k ? star.lineTo(x, y) : star.moveTo(x, y); }
    const sg = new THREE.ExtrudeGeometry(star, { depth: 6, bevelEnabled: false }); sg.rotateX(-Math.PI / 2);
    const fort = new THREE.Mesh(sg, stone); fort.position.set(STATUE.x, 0.6, STATUE.z); fort.castShadow = fort.receiveShadow = true; G.add(fort);
    const ped = new Geo(); ped.box(STATUE.x - 11, 6, STATUE.z - 11, STATUE.x + 11, 27, STATUE.z + 11, 4); ped.box(STATUE.x - 8, 27, STATUE.z - 8, STATUE.x + 8, 30, STATUE.z + 8, 4);
    const pm = new THREE.Mesh(ped.build(), trim); pm.castShadow = pm.receiveShadow = true; G.add(pm);
    const copper = new THREE.MeshStandardMaterial({ color: 0x5fa391, roughness: 0.55, metalness: 0.55 });
    const robe = new THREE.LatheGeometry([new THREE.Vector2(6.5, 0), new THREE.Vector2(6, 6), new THREE.Vector2(4.6, 16), new THREE.Vector2(3.6, 24), new THREE.Vector2(2.4, 28), new THREE.Vector2(1.4, 29)], 20);
    const fig = new THREE.Group();
    const rm = new THREE.Mesh(robe, copper); fig.add(rm);
    const head = new THREE.Mesh(new THREE.SphereGeometry(2.2, 16, 12), copper); head.position.y = 30.8; fig.add(head);
    const crown = new THREE.Mesh(new THREE.ConeGeometry(3.4, 1.4, 7, 1, true), copper); crown.position.y = 32.5; fig.add(crown);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.1, 12, 10), copper); arm.position.set(3.2, 30, 0); arm.rotation.z = -0.25; fig.add(arm);
    const torch = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 0.7, 2.4, 10), copper); torch.position.set(4.7, 36.5, 0); fig.add(torch);
    const flameMat = new THREE.MeshStandardMaterial({ color: 0xffc04d, emissive: 0xffa21a, emissiveIntensity: 2, metalness: 0.8, roughness: 0.3 });
    const flame = new THREE.Mesh(new THREE.ConeGeometry(1.2, 3, 10), flameMat); flame.position.set(4.7, 39, 0); fig.add(flame);
    const tablet = new THREE.Mesh(new THREE.BoxGeometry(1, 4.5, 3), copper); tablet.position.set(-3.6, 20, 1); tablet.rotation.z = 0.2; fig.add(tablet);
    fig.position.set(STATUE.x, 30, STATUE.z);
    fig.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    G.add(fig);
  }

  // ---------- far shores & distant skyline ----------
  {
    const far = new Geo();
    const B = WATER_BOUNDS;
    far.box(B.x1, -9, -4000, 5000, 1.5, 5000, 40);
    far.box(-5000, -9, -4000, B.x0, 1.5, 5000, 40);
    far.box(B.x0, -9, -4000, B.x1, 1.5, B.z0, 40);
    const fm = new THREE.Mesh(far.build(), new THREE.MeshStandardMaterial({ color: 0x55574f, roughness: 1, map: tSide.map }));
    fm.receiveShadow = true; G.add(fm);
    const df = T.makeDistantFacade(256);
    const dmat = new THREE.MeshStandardMaterial({ map: df.map, emissiveMap: df.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.8 });
    city.nightMats.push({ m: dmat, k: 1.3 });
    const N = Q.detail >= 2 ? 900 : 450;
    const bg = new THREE.BoxGeometry(1, 1, 1); bg.translate(0, 0.5, 0);
    const im = new THREE.InstancedMesh(bg, dmat, N);
    const fr = mulberry32(7);
    for (let i = 0; i < N; i++) {
      const side = fr();
      let x, z;
      if (side < 0.4) { x = B.x1 + 40 + fr() * 1400; z = -1200 + fr() * 3000; }
      else if (side < 0.8) { x = B.x0 - 40 - fr() * 1400; z = -1200 + fr() * 3000; }
      else { x = -1500 + fr() * 3000; z = B.z0 - 40 - fr() * 900; }
      const dist = Math.min(Math.abs(x) - 980, 1e9);
      const h = 15 + Math.pow(fr(), 2.4) * (dist < 400 ? 160 : 90);
      mat4.compose(v.set(x, 1.5, z), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0), sc.set(20 + fr() * 30, h, 20 + fr() * 30));
      im.setMatrixAt(i, mat4);
    }
    G.add(im);
  }

  // ---------- water ----------
  city.waterNormals = T.makeWaterNormals(Q.texSize >= 1024 ? 512 : 256);
  city.buildWater = (quality) => {
    if (city.water) { G.remove(city.water); city.water.geometry.dispose(); city.water.material.dispose(); }
    const geo = new THREE.PlaneGeometry(12000, 12000);
    let water;
    if (quality.reflections) {
      water = new Water(geo, {
        textureWidth: quality.reflectRes, textureHeight: quality.reflectRes, waterNormals: city.waterNormals,
        sunDirection: new THREE.Vector3(0.3, 0.8, 0.2), sunColor: 0xffffff, waterColor: 0x0a2733, distortionScale: 2.2, fog: true,
      });
      water.material.uniforms.size.value = 6;
      water.userData.reflective = true;
    } else {
      city.waterNormals.repeat.set(600, 600);
      const m = new THREE.MeshStandardMaterial({ color: 0x123543, roughness: 0.12, metalness: 0.35, normalMap: city.waterNormals, normalScale: new THREE.Vector2(0.3, 0.3), envMapIntensity: 1.0 });
      water = new THREE.Mesh(geo, m);
    }
    water.rotation.x = -Math.PI / 2; water.position.y = WATER_Y;
    water.receiveShadow = !quality.reflections;
    G.add(water); city.water = water;
    // pond
    if (!city.pondMesh) {
      const pm = new THREE.Mesh(new THREE.CircleGeometry(1, 40), new THREE.MeshStandardMaterial({ color: 0x1e3a32, roughness: 0.05, metalness: 0.5, normalMap: city.waterNormals, normalScale: new THREE.Vector2(0.3, 0.3) }));
      pm.rotation.x = -Math.PI / 2; pm.scale.set(city.pond.rx, city.pond.rz, 1); pm.position.set(city.pond.x, -0.25, city.pond.z);
      G.add(pm); city.pondMesh = pm;
    }
  };
  city.buildWater(Q);
  onProgress(0.95);

  // ---------- per-frame update ----------
  let lastPhase = '';
  const cRed = new THREE.Color(4, 0.15, 0.1), cYel = new THREE.Color(4, 2.4, 0.1), cGrn = new THREE.Color(0.2, 4, 1.4), cOff = new THREE.Color(0.04, 0.04, 0.04);
  city.update = (time, serverTime, night, sun, dt) => {
    for (const { m, k, base } of city.nightMats) m.emissiveIntensity = (base || 0) + night * k;
    beaconMat.color.setScalar(0).setRGB(Math.sin(time * 3) > 0.6 ? 4 : 0.15, 0.1, 0.08);
    if (city.leafShader) city.leafShader.uniforms.uTime.value = time;
    if (city.water && city.water.userData.reflective) {
      const u = city.water.material.uniforms; u.time.value = time * 0.6;
      if (sun) u.sunDirection.value.copy(sun).normalize();
    } else if (city.water) {
      city.waterNormals.offset.set(time * 0.004, time * 0.0025);
    }
    const lp = lightPhase(serverTime);
    const key = lp.ns + lp.ew;
    if (key !== lastPhase) {
      lastPhase = key;
      const { heads, lm } = city.signals;
      heads.forEach((h, i) => {
        const st = lp[h.axis];
        lm.setColorAt(i * 3, st === 'r' ? cRed : cOff);
        lm.setColorAt(i * 3 + 1, st === 'y' ? cYel : cOff);
        lm.setColorAt(i * 3 + 2, st === 'g' ? cGrn : cOff);
      });
      lm.instanceColor.needsUpdate = true;
    }
  };
  onProgress(1);
  return city;
}
