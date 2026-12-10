// Deterministic NYC-style island city. Used by both server (collision, AI, missions)
// and client (rendering, physics). Coordinates: X east, Y up, Z south. Meters.
import { mulberry32, hash2 } from './rng.js';

export const NX = 8, NZ = 14;        // blocks along X / Z
export const BW = 100, BD = 64;      // block width (x) / depth (z)
export const RA = 24, RS = 16;       // avenue (runs along z) / street (runs along x) widths
export const SW = 5;                 // sidewalk width inside each block
export const W = NX * BW + (NX + 1) * RA;
export const D = NZ * BD + (NZ + 1) * RS;
export const PROM = 14;              // waterfront promenade past outer roads
export const WATER_Y = -1.6;
export const SIDEWALK_H = 0.15;
export const PIER_H = 0.35;
export const ISLAND = { x0: -W / 2 - PROM, x1: W / 2 + PROM, z0: -D / 2 - PROM, z1: D / 2 + PROM };
export const WATER_BOUNDS = { x0: -980, x1: 980, z0: -1080, z1: 2300 };
export const STATUE = { x: 0, z: D / 2 + 330, r: 58 };

export const avenueX = (i) => -W / 2 + RA / 2 + i * (BW + RA);
export const streetZ = (j) => -D / 2 + RS / 2 + j * (BD + RS);
export const PARK = {
  x0: avenueX(3) + RA / 2, x1: avenueX(5) - RA / 2,
  z0: streetZ(4) + RS / 2, z1: streetZ(8) - RS / 2,
};
PARK.pond = { x: (PARK.x0 + PARK.x1) / 2 + 20, z: (PARK.z0 + PARK.z1) / 2 + 40, rx: 48, rz: 30 };

export const LIGHT_CYCLE = 22;
// ns = traffic moving along avenues (z axis), ew = along streets (x axis)
export function lightPhase(t) {
  const c = ((t % LIGHT_CYCLE) + LIGHT_CYCLE) % LIGHT_CYCLE;
  if (c < 9) return { ns: 'g', ew: 'r' };
  if (c < 11) return { ns: 'y', ew: 'r' };
  if (c < 20) return { ns: 'r', ew: 'g' };
  return { ns: 'r', ew: 'y' };
}

const inRect = (x, z, r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
const CELL = 40;
const ckey = (cx, cz) => (cx + 200) * 1000 + (cz + 200);

export class World {
  constructor(seed = 1337) {
    this.seed = seed;
    this.rng = mulberry32(seed);
    this.buildings = [];   // {id,x0,x1,z0,z1,h,style,kind,tiers:[box], roof}
    this.boxes = [];       // collision boxes {x0,x1,z0,z1,y0,y1,b}
    this.grid = new Map();
    this.blocks = [];
    this.shops = [];       // {type,name,x,z,yaw,bi,bj}
    this.piers = [];
    this.heliSpawns = [];
    this.boatSpawns = [];
    this.parking = [];
    this.spawns = [];
    this.roofPads = [];
    this.trees = [];
    this.lamps = [];
    this._build();
  }

  // ---------- queries ----------
  isParkInterior(x, z) { return inRect(x, z, PARK); }
  inMainGrid(x, z) { return x >= -W / 2 && x <= W / 2 && z >= -D / 2 && z <= D / 2; }

  roadInfo(x, z) {
    // returns {ave:i|-1, st:j|-1} if on a road surface
    if (!this.inMainGrid(x, z) || this.isParkInterior(x, z)) return null;
    const fx = x + W / 2, fz = z + D / 2;
    const pi = BW + RA, pj = BD + RS;
    const i = Math.floor(fx / pi), lx = fx - i * pi;
    const j = Math.floor(fz / pj), lz = fz - j * pj;
    const onAve = lx < RA, onSt = lz < RS;
    if (!onAve && !onSt) return null;
    return { ave: onAve ? i : -1, st: onSt ? j : -1 };
  }
  isRoad(x, z) { return this.roadInfo(x, z) !== null; }

  blockAt(x, z) {
    if (!this.inMainGrid(x, z)) return null;
    const fx = x + W / 2, fz = z + D / 2;
    const pi = BW + RA, pj = BD + RS;
    const i = Math.floor(fx / pi), lx = fx - i * pi;
    const j = Math.floor(fz / pj), lz = fz - j * pj;
    if (lx < RA || lz < RS || i >= NX || j >= NZ) return null;
    return { bi: i, bj: j };
  }

  onPier(x, z) { for (const p of this.piers) if (inRect(x, z, p)) return p; return null; }
  onLand(x, z) {
    if (inRect(x, z, ISLAND)) return true;
    if (this.onPier(x, z)) return true;
    const dx = x - STATUE.x, dz = z - STATUE.z;
    return dx * dx + dz * dz < STATUE.r * STATUE.r;
  }
  inWaterBounds(x, z) { return inRect(x, z, WATER_BOUNDS); }
  isWater(x, z) { return !this.onLand(x, z) && this.inWaterBounds(x, z); }
  inPond(x, z) {
    const p = PARK.pond; const dx = (x - p.x) / p.rx, dz = (z - p.z) / p.rz;
    return dx * dx + dz * dz < 1;
  }

  // base terrain height (no buildings)
  baseHeight(x, z) {
    if (inRect(x, z, ISLAND)) {
      if (this.isRoad(x, z)) return 0;
      if (this.isParkInterior(x, z)) {
        if (this.inPond(x, z)) return -0.7;
        return 0.1;
      }
      return SIDEWALK_H;
    }
    if (this.onPier(x, z)) return PIER_H;
    const dx = x - STATUE.x, dz = z - STATUE.z;
    if (dx * dx + dz * dz < STATUE.r * STATUE.r) return 0.6;
    if (!this.inWaterBounds(x, z)) return 2; // far shore
    return WATER_Y - 6; // sea floor
  }

  // highest walkable surface at (x,z) at or below y (+step)
  groundHeight(x, z, y = 1e9, step = 0.8) {
    let h = this.baseHeight(x, z);
    const list = this.grid.get(ckey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (list) for (const bi of list) {
      const b = this.boxes[bi];
      if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && b.y1 <= y + step && b.y1 > h) h = b.y1;
    }
    return h;
  }

  boxesNear(x0, z0, x1, z1, out = []) {
    out.length = 0;
    const seen = this._seen || (this._seen = new Set());
    seen.clear();
    const cx0 = Math.floor(x0 / CELL), cx1 = Math.floor(x1 / CELL);
    const cz0 = Math.floor(z0 / CELL), cz1 = Math.floor(z1 / CELL);
    for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
      const list = this.grid.get(ckey(cx, cz));
      if (!list) continue;
      for (const bi of list) if (!seen.has(bi)) { seen.add(bi); out.push(this.boxes[bi]); }
    }
    return out;
  }

  // circle (radius r) vs building boxes in XZ for an object spanning [y0,y1]. Returns push vector or null.
  pushOutCircle(x, z, r, y0, y1) {
    const near = this.boxesNear(x - r, z - r, x + r, z + r, this._tmpNear || (this._tmpNear = []));
    let px = 0, pz = 0, hit = false;
    for (const b of near) {
      if (y1 <= b.y0 || y0 >= b.y1 - 0.05) continue;
      const cx = Math.max(b.x0, Math.min(x + px, b.x1));
      const cz = Math.max(b.z0, Math.min(z + pz, b.z1));
      let dx = x + px - cx, dz = z + pz - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < r * r) {
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2), k = (r - d) / d;
          px += dx * k; pz += dz * k;
        } else {
          // center inside box: push out through nearest face
          const ex = [x + px - b.x0, b.x1 - x - px, z + pz - b.z0, b.z1 - z - pz];
          const m = Math.min(...ex);
          if (m === ex[0]) px -= ex[0] + r; else if (m === ex[1]) px += ex[1] + r;
          else if (m === ex[2]) pz -= ex[2] + r; else pz += ex[3] + r;
        }
        hit = true;
      }
    }
    return hit ? { x: px, z: pz } : null;
  }

  // ray vs buildings + ground. Returns distance or Infinity, and normal
  raycast(ox, oy, oz, dx, dy, dz, maxD = 500) {
    let best = maxD, nx = 0, ny = 0, nz = 0;
    if (dy < -1e-6) {
      const t = (0 - oy) / dy;
      if (t > 0 && t < best) { best = t; nx = 0; ny = 1; nz = 0; }
    }
    const seen = new Set();
    const steps = Math.ceil(Math.min(best, maxD) / (CELL * 0.5)) + 1;
    for (let s = 0; s <= steps; s++) {
      const t = s * CELL * 0.5;
      if (t > best + CELL) break;
      const px = ox + dx * t, pz = oz + dz * t;
      const cx0 = Math.floor(px / CELL), cz0 = Math.floor(pz / CELL);
      for (let ax = -1; ax <= 1; ax++) for (let az = -1; az <= 1; az++) {
        const list = this.grid.get(ckey(cx0 + ax, cz0 + az));
        if (!list) continue;
        for (const bi of list) {
          if (seen.has(bi)) continue; seen.add(bi);
          const b = this.boxes[bi];
          const r = rayBox(ox, oy, oz, dx, dy, dz, b.x0, b.y0, b.z0, b.x1, b.y1, b.z1);
          if (r && r.t < best) { best = r.t; nx = r.nx; ny = r.ny; nz = r.nz; }
        }
      }
    }
    return { t: best, hit: best < maxD, nx, ny, nz };
  }

  nearestNode(x, z) {
    let best = null, bd = 1e18;
    for (const n of this.nodes) {
      if (!n.edges.length) continue;
      const d = (n.x - x) ** 2 + (n.z - z) ** 2;
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  // BFS path of node ids
  path(fromId, toId) {
    if (fromId === toId) return [fromId];
    const prev = new Map([[fromId, -1]]);
    const q = [fromId];
    while (q.length) {
      const c = q.shift();
      if (c === toId) break;
      for (const e of this.nodes[c].edges) if (!prev.has(e)) { prev.set(e, c); q.push(e); }
    }
    if (!prev.has(toId)) return null;
    const out = []; let c = toId;
    while (c !== -1) { out.push(c); c = prev.get(c); }
    return out.reverse();
  }

  randomSidewalkPoint(rng = Math.random) {
    const b = this.blocks[Math.floor(rng() * this.blocks.length)];
    const loop = b.loop; const s = rng() * loop.len;
    return this.loopPoint(loop, s);
  }

  loopPoint(loop, s) {
    s = ((s % loop.len) + loop.len) % loop.len;
    const w = loop.x1 - loop.x0, d = loop.z1 - loop.z0;
    if (s < w) return { x: loop.x0 + s, z: loop.z0, yaw: Math.PI / 2 };
    s -= w;
    if (s < d) return { x: loop.x1, z: loop.z0 + s, yaw: 0 };
    s -= d;
    if (s < w) return { x: loop.x1 - s, z: loop.z1, yaw: -Math.PI / 2 };
    s -= w;
    return { x: loop.x0, z: loop.z1 - s, yaw: Math.PI };
  }

  // ---------- generation ----------
  _addBox(b) {
    b.i = this.boxes.length;
    this.boxes.push(b);
    const cx0 = Math.floor(b.x0 / CELL), cx1 = Math.floor(b.x1 / CELL);
    const cz0 = Math.floor(b.z0 / CELL), cz1 = Math.floor(b.z1 / CELL);
    for (let cx = cx0; cx <= cx1; cx++) for (let cz = cz0; cz <= cz1; cz++) {
      const k = ckey(cx, cz);
      let l = this.grid.get(k); if (!l) this.grid.set(k, l = []);
      l.push(b.i);
    }
  }

  _addBuilding(x0, x1, z0, z1, h, style, opts = {}) {
    const r = this.rng;
    const id = this.buildings.length;
    const tiers = [];
    const setbacks = opts.setbacks ?? (h > 95 && r() < 0.65 ? (h > 200 ? 3 : 2) : 1);
    let cx0 = x0, cx1 = x1, cz0 = z0, cz1 = z1, y = 0;
    const fr = setbacks === 1 ? [1] : setbacks === 2 ? [0.55 + r() * 0.15, 1] : [0.4 + r() * 0.1, 0.7 + r() * 0.1, 1];
    for (let k = 0; k < setbacks; k++) {
      const top = Math.round(h * fr[k] / 3.6) * 3.6 || h;
      const tb = { x0: cx0, x1: cx1, z0: cz0, z1: cz1, y0: y, y1: top, b: id };
      tiers.push(tb);
      this._addBox(tb);
      y = top;
      const ix = (cx1 - cx0) * (0.1 + r() * 0.08), iz = (cz1 - cz0) * (0.1 + r() * 0.08);
      cx0 += ix; cx1 -= ix; cz0 += iz; cz1 -= iz;
    }
    const top = tiers[tiers.length - 1];
    const b = { id, x0, x1, z0, z1, h: top.y1, style, kind: opts.kind || 'normal', tiers, sign: opts.sign || null,
      roof: opts.roof || null, seed: Math.floor(r() * 1e9) };
    if (opts.spire) {
      const sx = (top.x0 + top.x1) / 2, sz = (top.z0 + top.z1) / 2, sw = Math.min(top.x1 - top.x0, top.z1 - top.z0) * 0.18;
      const sp = { x0: sx - sw, x1: sx + sw, z0: sz - sw, z1: sz + sw, y0: top.y1, y1: top.y1 + opts.spire, b: id };
      this._addBox(sp); b.spire = sp;
    }
    // roof features
    const tw = top.x1 - top.x0, td = top.z1 - top.z0;
    if (!b.roof) {
      if (style.startsWith('brick') || style === 'limestone') b.roof = r() < 0.45 ? 'watertower' : 'ac';
      else if (top.y1 > 120 && tw > 22 && td > 22 && r() < 0.3 && !opts.spire) b.roof = 'helipad';
      else b.roof = r() < 0.6 ? 'ac' : 'antenna';
    }
    if (b.roof === 'helipad') this.roofPads.push({ x: (top.x0 + top.x1) / 2, z: (top.z0 + top.z1) / 2, y: top.y1, b: id });
    this.buildings.push(b);
    return b;
  }

  _build() {
    const r = this.rng;
    // --- road graph ---
    this.nodes = [];
    for (let j = 0; j <= NZ; j++) for (let i = 0; i <= NX; i++) {
      this.nodes.push({ id: j * (NX + 1) + i, i, j, x: avenueX(i), z: streetZ(j), edges: [] });
    }
    const nid = (i, j) => j * (NX + 1) + i;
    const link = (a, b) => { this.nodes[a].edges.push(b); this.nodes[b].edges.push(a); };
    this.edges = [];
    for (let j = 0; j <= NZ; j++) for (let i = 0; i < NX; i++) {
      if (j >= 5 && j <= 7 && (i === 3 || i === 4)) continue; // park
      link(nid(i, j), nid(i + 1, j)); this.edges.push([nid(i, j), nid(i + 1, j), 'st']);
    }
    for (let i = 0; i <= NX; i++) for (let j = 0; j < NZ; j++) {
      if (i === 4 && j >= 4 && j <= 7) continue; // park
      link(nid(i, j), nid(i, j + 1)); this.edges.push([nid(i, j), nid(i, j + 1), 'ave']);
    }

    // --- piers / docks ---
    const pier = (x0, x1, zc, w, heli) => {
      const p = { x0, x1, z0: zc - w / 2, z1: zc + w / 2, heli: !!heli };
      this.piers.push(p);
      const east = x0 >= ISLAND.x1 - 1;
      const mid = (x0 + x1) / 2;
      if (heli) {
        this.heliSpawns.push({ x: mid - 12, z: zc, yaw: east ? -Math.PI / 2 : Math.PI / 2, y: PIER_H });
        this.heliSpawns.push({ x: mid + 14, z: zc, yaw: east ? -Math.PI / 2 : Math.PI / 2, y: PIER_H });
      }
      const ext = east ? x1 : x0;
      for (const side of [-1, 1]) {
        this.boatSpawns.push({ x: mid + (east ? 8 : -8), z: zc + side * (w / 2 + 6), yaw: east ? Math.PI / 2 : -Math.PI / 2 });
      }
      this.boatSpawns.push({ x: ext + (east ? 12 : -12), z: zc, yaw: east ? Math.PI / 2 : -Math.PI / 2 });
    };
    pier(ISLAND.x1, ISLAND.x1 + 70, streetZ(3), 34, true);
    pier(ISLAND.x1, ISLAND.x1 + 55, streetZ(10), 26, false);
    pier(ISLAND.x0 - 60, ISLAND.x0, streetZ(7), 30, true);
    pier(ISLAND.x0 - 50, ISLAND.x0, streetZ(12), 24, false);
    // statue island dock + monument pedestal collision
    this.boatSpawns.push({ x: STATUE.x + STATUE.r + 10, z: STATUE.z, yaw: 0 });
    this._addBox({ x0: STATUE.x - 11, x1: STATUE.x + 11, z0: STATUE.z - 11, z1: STATUE.z + 11, y0: 0, y1: 27, b: -1 });
    this._addBox({ x0: STATUE.x - 4, x1: STATUE.x + 4, z0: STATUE.z - 4, z1: STATUE.z + 4, y0: 27, y1: 62, b: -1 });

    // --- special blocks ---
    const specials = {
      '1,2': { type: 'hospital', name: 'Mercy General Hospital' },
      '6,3': { type: 'police', name: 'Precinct 14' },
      '2,9': { type: 'gun', name: 'Lock & Load Guns' },
      '5,1': { type: 'gun', name: 'Lock & Load Guns' },
      '6,10': { type: 'cars', name: 'Empire Motors' },
      '1,11': { type: 'spray', name: 'Spray & Repair' },
      '6,6': { type: 'spray', name: 'Spray & Repair' },
      '2,5': { type: 'jobs', name: 'Job Board' },
      '5,12': { type: 'hospital', name: 'Harbor Clinic' },
    };

    // --- blocks & buildings ---
    for (let bj = 0; bj < NZ; bj++) for (let bi = 0; bi < NX; bi++) {
      const bx0 = avenueX(bi) + RA / 2, bx1 = avenueX(bi + 1) - RA / 2;
      const bz0 = streetZ(bj) + RS / 2, bz1 = streetZ(bj + 1) - RS / 2;
      const inPark = bi >= 3 && bi <= 4 && bj >= 4 && bj <= 7;
      if (inPark) continue;
      const district = bj <= 3 ? 'midtown' : bj >= 10 ? 'downtown' : (bi >= 2 && bi <= 5 && (bj === 3 || bj === 8)) ? 'parkside' : 'residential';
      const blk = { bi, bj, x0: bx0, x1: bx1, z0: bz0, z1: bz1, district };
      blk.loop = { x0: bx0 + 2.5, x1: bx1 - 2.5, z0: bz0 + 2.5, z1: bz1 - 2.5 };
      blk.loop.len = 2 * ((blk.loop.x1 - blk.loop.x0) + (blk.loop.z1 - blk.loop.z0));
      this.blocks.push(blk);
      const ix0 = bx0 + SW, ix1 = bx1 - SW, iz0 = bz0 + SW, iz1 = bz1 - SW;
      const sp = specials[`${bi},${bj}`];
      const cx = (bx0 + bx1) / 2;
      if (sp) {
        blk.special = sp.type;
        // shop building faces south street
        const shopW = sp.type === 'hospital' ? 60 : sp.type === 'cars' ? 54 : sp.type === 'police' ? 50 : 30;
        const shopH = sp.type === 'hospital' ? 43.2 : sp.type === 'police' ? 18 : sp.type === 'cars' ? 10.8 : sp.type === 'jobs' ? 25.2 : 10.8;
        const shopD = sp.type === 'hospital' ? 40 : sp.type === 'cars' ? 26 : 24;
        const style = sp.type === 'hospital' ? 'white' : sp.type === 'police' ? 'concrete' : sp.type === 'cars' ? 'showroom' : sp.type === 'jobs' ? 'artdeco' : 'shop';
        this._addBuilding(cx - shopW / 2, cx + shopW / 2, iz1 - shopD, iz1, shopH, style, { setbacks: 1, kind: sp.type, sign: sp.name, roof: sp.type === 'hospital' ? 'helipad' : 'ac' });
        if (sp.type !== 'police') this.shops.push({ type: sp.type, name: sp.name, x: cx, z: bz1 - SW / 2, yaw: 0, bi, bj });
        else this.policeStation = { x: cx, z: bz1 - SW / 2 };
        // filler buildings on remaining lots
        const leftW = cx - shopW / 2 - ix0 - 2, rightW = ix1 - (cx + shopW / 2) - 2;
        if (leftW > 10) this._addBuilding(ix0, ix0 + leftW, iz0, iz1, 18 + r() * 40, pickStyle(r, district));
        if (rightW > 10) this._addBuilding(ix1 - rightW, ix1, iz0, iz1, 18 + r() * 40, pickStyle(r, district));
        if (iz1 - shopD - iz0 > 12) this._addBuilding(cx - shopW / 2, cx + shopW / 2, iz0, iz1 - shopD - 2, 20 + r() * 50, pickStyle(r, district));
        continue;
      }
      if (district === 'residential') {
        // brownstone rows, two back-to-back rows
        const midZ = (iz0 + iz1) / 2;
        for (const [rz0, rz1] of [[iz0, midZ - 1.5], [midZ + 1.5, iz1]]) {
          let x = ix0;
          const rowStyle = r() < 0.5 ? 'brick_red' : (r() < 0.5 ? 'brick_brown' : 'limestone');
          while (x < ix1 - 6) {
            let w = 12 + r() * 14; if (ix1 - (x + w) < 10) w = ix1 - x;
            const tall = r() < 0.12;
            const h = tall ? 40 + r() * 50 : 10.8 + Math.floor(r() * 6) * 3.6;
            const st = r() < 0.7 ? rowStyle : pickStyle(r, 'residential');
            if (r() < 0.06 && w > 14) {
              // empty lot / small plaza
              this.trees.push({ x: x + w / 2, z: (rz0 + rz1) / 2, s: 1 + r() * 0.5 });
            } else this._addBuilding(x, x + w - 0.3, rz0, rz1, h, st, { setbacks: 1 });
            x += w;
          }
        }
      } else {
        // towers
        const n = r() < 0.35 ? 1 : r() < 0.7 ? 2 : 3;
        let x = ix0;
        const total = ix1 - ix0;
        for (let k = 0; k < n; k++) {
          const w = k === n - 1 ? ix1 - x : total / n * (0.8 + r() * 0.4);
          const fullDepth = n === 1 || r() < 0.6;
          const gap = 3;
          let h;
          if (district === 'downtown') h = 70 + Math.pow(r(), 1.6) * 230;
          else if (district === 'midtown') h = 60 + Math.pow(r(), 1.8) * 190;
          else h = 40 + r() * 80;
          const st = pickStyle(r, district);
          if (fullDepth) this._addBuilding(x + 1, x + w - gap / 2, iz0, iz1, h, st);
          else {
            const mz = (iz0 + iz1) / 2;
            this._addBuilding(x + 1, x + w - gap / 2, iz0, mz - 1.5, h, st);
            this._addBuilding(x + 1, x + w - gap / 2, mz + 1.5, iz1, h * (0.5 + r() * 0.5), pickStyle(r, district));
          }
          x += w;
        }
      }
    }
    // landmark supertalls (replace by adding extra tall tiers in chosen blocks)
    this._landmark(4, 1, 330, 'artdeco', 62);
    this._landmark(3, 12, 380, 'glass_dark', 70);
    this._landmark(6, 12, 250, 'glass_blue', 0);

    // park blocks entry (for ped loop)
    const pk = { bi: -1, bj: -1, x0: PARK.x0, x1: PARK.x1, z0: PARK.z0, z1: PARK.z1, district: 'park', park: true };
    pk.loop = { x0: PARK.x0 + 2.5, x1: PARK.x1 - 2.5, z0: PARK.z0 + 2.5, z1: PARK.z1 - 2.5 };
    pk.loop.len = 2 * ((pk.loop.x1 - pk.loop.x0) + (pk.loop.z1 - pk.loop.z0));
    this.blocks.push(pk);
    for (let k = 0; k < 260; k++) {
      const x = PARK.x0 + 8 + r() * (PARK.x1 - PARK.x0 - 16), z = PARK.z0 + 8 + r() * (PARK.z1 - PARK.z0 - 16);
      if (this.inPond(x, z) || this.inPond(x + 4, z) || this.inPond(x - 4, z)) continue;
      // keep paths clear
      const px = (x - PARK.x0) % 56, pz = (z - PARK.z0) % 76;
      if (px < 6 || pz < 6) continue;
      this.trees.push({ x, z, s: 0.8 + r() * 0.7 });
    }
    // street trees & lamps along sidewalks
    for (const b of this.blocks) {
      if (b.park) continue;
      for (let x = b.x0 + 8; x < b.x1 - 6; x += 12) {
        if (r() < 0.55) this.trees.push({ x, z: b.z0 + 1.4, s: 0.6 + r() * 0.3, street: true });
        if (r() < 0.55) this.trees.push({ x: x + 3, z: b.z1 - 1.4, s: 0.6 + r() * 0.3, street: true });
      }
      for (let x = b.x0 + 4; x < b.x1; x += 28) {
        this.lamps.push({ x, z: b.z0 + 0.6, yaw: Math.PI });
        this.lamps.push({ x: x + 14, z: b.z1 - 0.6, yaw: 0 });
      }
    }
    for (let x = PARK.x0 + 10; x < PARK.x1; x += 30) { this.lamps.push({ x, z: PARK.z0 + 0.6, yaw: Math.PI }); this.lamps.push({ x, z: PARK.z1 - 0.6, yaw: 0 }); }
    // promenade lamps
    for (let z = ISLAND.z0 + 10; z < ISLAND.z1; z += 32) {
      this.lamps.push({ x: ISLAND.x0 + 2, z, yaw: Math.PI / 2 });
      this.lamps.push({ x: ISLAND.x1 - 2, z, yaw: -Math.PI / 2 });
    }
    for (let x = ISLAND.x0 + 10; x < ISLAND.x1; x += 32) {
      this.lamps.push({ x, z: ISLAND.z0 + 2, yaw: Math.PI });
      this.lamps.push({ x, z: ISLAND.z1 - 2, yaw: 0 });
    }

    // --- parking spots along streets ---
    for (let j = 0; j <= NZ; j++) for (let bi = 0; bi < NX; bi++) {
      const x0 = avenueX(bi) + RA / 2 + 10, x1 = avenueX(bi + 1) - RA / 2 - 10;
      for (const side of [-1, 1]) {
        const z = streetZ(j) + side * (RS / 2 - 1.5);
        for (let x = x0; x < x1; x += 7.5) {
          if (!this.isRoad(x, z)) continue;
          this.parking.push({ x, z, yaw: side > 0 ? -Math.PI / 2 : Math.PI / 2 });
        }
      }
    }
    // --- player spawns: sidewalks near hospitals ---
    for (const s of this.shops) if (s.type === 'hospital') {
      for (let k = -3; k <= 3; k++) this.spawns.push({ x: s.x + k * 4, z: s.z, yaw: 0 });
    }
  }

  _landmark(bi, bj, h, style, spire) {
    const blk = this.blocks.find((b) => b.bi === bi && b.bj === bj);
    if (!blk || blk.special) return;
    // remove existing buildings fully inside this block
    const keep = [];
    const removed = new Set();
    for (const b of this.buildings) {
      if (b.x0 >= blk.x0 && b.x1 <= blk.x1 && b.z0 >= blk.z0 && b.z1 <= blk.z1) removed.add(b.id);
      else keep.push(b);
    }
    if (!removed.size) return;
    this.buildings = keep;
    this.roofPads = this.roofPads.filter((p) => !removed.has(p.b));
    const oldBoxes = this.boxes.filter((b) => !removed.has(b.b));
    this.boxes = []; this.grid = new Map();
    for (const b of oldBoxes) this._addBox(b);
    const ix0 = blk.x0 + SW + 6, ix1 = blk.x1 - SW - 6, iz0 = blk.z0 + SW, iz1 = blk.z1 - SW;
    const cx = (ix0 + ix1) / 2, hw = Math.min(30, (ix1 - ix0) / 2);
    this._addBuilding(cx - hw, cx + hw, iz0, iz1, h, style, { setbacks: 3, spire, roof: 'antenna', kind: 'landmark' });
    // podiums
    this._addBuilding(ix0 - 4, cx - hw - 2, iz0, iz1, 22, 'limestone', { setbacks: 1 });
    this._addBuilding(cx + hw + 2, ix1 + 4, iz0, iz1, 26, 'limestone', { setbacks: 1 });
  }
}

function pickStyle(r, district) {
  const v = r();
  if (district === 'downtown') return v < 0.35 ? 'glass_blue' : v < 0.6 ? 'glass_dark' : v < 0.75 ? 'glass_green' : v < 0.9 ? 'concrete' : 'artdeco';
  if (district === 'midtown') return v < 0.25 ? 'glass_blue' : v < 0.45 ? 'artdeco' : v < 0.65 ? 'limestone' : v < 0.8 ? 'glass_dark' : 'concrete';
  if (district === 'parkside') return v < 0.5 ? 'limestone' : v < 0.8 ? 'artdeco' : 'brick_brown';
  return v < 0.4 ? 'brick_red' : v < 0.7 ? 'brick_brown' : v < 0.9 ? 'limestone' : 'concrete';
}

export function rayBox(ox, oy, oz, dx, dy, dz, x0, y0, z0, x1, y1, z1) {
  let tmin = -Infinity, tmax = Infinity, n = 0;
  const ax = [[ox, dx, x0, x1], [oy, dy, y0, y1], [oz, dz, z0, z1]];
  for (let a = 0; a < 3; a++) {
    const [o, d, lo, hi] = ax[a];
    if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return null; continue; }
    let t1 = (lo - o) / d, t2 = (hi - o) / d;
    let na = -Math.sign(d);
    if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; }
    if (t1 > tmin) { tmin = t1; n = (a + 1) * na; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  if (tmax < 0) return null;
  const t = tmin >= 0 ? tmin : 0;
  const nx = Math.abs(n) === 1 ? Math.sign(n) : 0, ny = Math.abs(n) === 2 ? Math.sign(n) : 0, nz = Math.abs(n) === 3 ? Math.sign(n) : 0;
  return { t, nx, ny, nz };
}

// Lane geometry helpers for traffic (right-hand driving)
export function laneOffset(kind) { return kind === 'ave' ? 4.5 : 3.6; }
export function edgeTrim(kindOfEdge) { return kindOfEdge === 'ave' ? RS / 2 + 1.5 : RA / 2 + 1.5; }
export { hash2 };
