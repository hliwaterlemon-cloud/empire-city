// Procedural PBR texture generation (albedo, normal, roughness/metalness, emissive) on canvas.
import * as THREE from 'three';
import { mulberry32 } from '/shared/rng.js';

let ANISO = 4;
export function setAnisotropy(a) { ANISO = a; }

export function noiseTile(S, cells, seed, octaves = 4) {
  const out = new Float32Array(S * S);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++) {
    const c = cells << o;
    const rng = mulberry32(seed * 977 + o * 131);
    const lat = new Float32Array(c * c);
    for (let i = 0; i < lat.length; i++) lat[i] = rng();
    for (let y = 0; y < S; y++) {
      const fy = (y / S) * c, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
      const y0 = (iy % c) * c, y1 = ((iy + 1) % c) * c;
      for (let x = 0; x < S; x++) {
        const fx = (x / S) * c, ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
        const x0 = ix % c, x1 = (ix + 1) % c;
        const a = lat[y0 + x0], b = lat[y0 + x1], d = lat[y1 + x0], e = lat[y1 + x1];
        out[y * S + x] += amp * ((a + (b - a) * sx) + ((d + (e - d) * sx) - (a + (b - a) * sx)) * sy);
      }
    }
    total += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function canvas(S) { const c = document.createElement('canvas'); c.width = c.height = S; return c; }

function heightToNormal(hctx, S, strength = 2) {
  const src = hctx.getImageData(0, 0, S, S).data;
  const c = canvas(S), ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S), d = img.data;
  const h = (x, y) => src[(((y + S) % S) * S + ((x + S) % S)) * 4] / 255;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (h(x + 1, y) - h(x - 1, y)) * strength;
    const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
    let nx = -dx, ny = dy, nz = 1;
    const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const i = (y * S + x) * 4;
    d[i] = (nx * 0.5 + 0.5) * 255; d[i + 1] = (ny * 0.5 + 0.5) * 255; d[i + 2] = (nz * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

function tex(c, srgb, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = ANISO;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

// Painter draws into albedo, height, orm (r=ao,g=rough,b=metal) and emissive at once
class Painter {
  constructor(S) {
    this.S = S;
    this.a = canvas(S); this.h = canvas(S); this.o = canvas(S); this.e = canvas(S);
    this.ac = this.a.getContext('2d'); this.hc = this.h.getContext('2d'); this.oc = this.o.getContext('2d'); this.ec = this.e.getContext('2d');
    this.ec.fillStyle = '#000'; this.ec.fillRect(0, 0, S, S);
  }
  rect(x, y, w, h, { color, height, rough, metal, emissive } = {}) {
    if (color) { this.ac.fillStyle = color; this.ac.fillRect(x, y, w, h); }
    if (height !== undefined) { const v = Math.round(height * 255); this.hc.fillStyle = `rgb(${v},${v},${v})`; this.hc.fillRect(x, y, w, h); }
    if (rough !== undefined) { this.oc.fillStyle = `rgb(255,${Math.round(rough * 255)},${Math.round((metal || 0) * 255)})`; this.oc.fillRect(x, y, w, h); }
    if (emissive) { this.ec.fillStyle = emissive; this.ec.fillRect(x, y, w, h); }
  }
  grad(x, y, w, h, c0, c1) {
    const g = this.ac.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, c0); g.addColorStop(1, c1);
    this.ac.fillStyle = g; this.ac.fillRect(x, y, w, h);
  }
  noise(amount, seed, cells = 8, tint = [1, 1, 1], target = 'a') {
    const S = this.S, n = noiseTile(S, cells, seed, 5);
    const ctx = target === 'a' ? this.ac : this.hc;
    const img = ctx.getImageData(0, 0, S, S), d = img.data;
    const rng = mulberry32(seed + 7);
    for (let i = 0; i < S * S; i++) {
      const v = (n[i] - 0.5) * amount + (rng() - 0.5) * amount * 0.35;
      d[i * 4] = clampb(d[i * 4] * (1 + v * tint[0]));
      d[i * 4 + 1] = clampb(d[i * 4 + 1] * (1 + v * tint[1]));
      d[i * 4 + 2] = clampb(d[i * 4 + 2] * (1 + v * tint[2]));
    }
    ctx.putImageData(img, 0, 0);
  }
  build(normalStrength = 3) {
    return {
      map: tex(this.a, true),
      normalMap: tex(heightToNormal(this.hc, this.S, normalStrength), false),
      ormMap: tex(this.o, false),
      emissiveMap: tex(this.e, true),
    };
  }
}
const clampb = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

const FACADES = {
  glass_blue:  { wall: '#26323f', g0: '#a9cbe6', g1: '#28445f', cols: 4, rows: 4, ww: 0.94, wh: 0.78, curtain: true, wr: 0.35, wm: 0.6, gr: 0.05, gm: 0.85, lit: 0.32, tileW: 12 },
  glass_dark:  { wall: '#121519', g0: '#6c7d8c', g1: '#10171e', cols: 4, rows: 4, ww: 0.95, wh: 0.82, curtain: true, wr: 0.3, wm: 0.7, gr: 0.04, gm: 0.9, lit: 0.28, tileW: 12 },
  glass_green: { wall: '#1b2a27', g0: '#9fd0c2', g1: '#1c4640', cols: 4, rows: 4, ww: 0.93, wh: 0.76, curtain: true, wr: 0.35, wm: 0.6, gr: 0.05, gm: 0.85, lit: 0.3, tileW: 12 },
  concrete:    { wall: '#8c8a84', g0: '#6b7c88', g1: '#1c242b', cols: 4, rows: 4, ww: 0.58, wh: 0.55, wr: 0.9, wm: 0, gr: 0.08, gm: 0.6, lit: 0.35, tileW: 14, sills: '#a3a19b' },
  limestone:   { wall: '#c6b797', g0: '#7a8c99', g1: '#1f2830', cols: 4, rows: 4, ww: 0.44, wh: 0.58, wr: 0.85, wm: 0, gr: 0.08, gm: 0.6, lit: 0.4, tileW: 13, sills: '#ddd0b5', cornice: true },
  brick_red:   { wall: '#7f3a2a', g0: '#788a96', g1: '#1d252c', cols: 4, rows: 4, ww: 0.42, wh: 0.6, wr: 0.92, wm: 0, gr: 0.1, gm: 0.5, lit: 0.45, tileW: 14, sills: '#cfc6b4', brick: true },
  brick_brown: { wall: '#5e4231', g0: '#7a8a94', g1: '#1d252c', cols: 4, rows: 4, ww: 0.42, wh: 0.6, wr: 0.92, wm: 0, gr: 0.1, gm: 0.5, lit: 0.45, tileW: 14, sills: '#c9bfa8', brick: true },
  artdeco:     { wall: '#b3a68c', g0: '#8496a3', g1: '#1b232a', cols: 6, rows: 4, ww: 0.42, wh: 0.72, wr: 0.85, wm: 0, gr: 0.07, gm: 0.6, lit: 0.38, tileW: 13, piers: true, spandrel: '#5a5044' },
  white:       { wall: '#e4e4df', g0: '#8fb4cc', g1: '#25384a', cols: 3, rows: 4, ww: 0.9, wh: 0.42, wr: 0.7, wm: 0, gr: 0.06, gm: 0.7, lit: 0.6, tileW: 12, sills: '#f4f4f2' },
  showroom:    { wall: '#2b2f35', g0: '#b9d6ea', g1: '#3a5a74', cols: 3, rows: 2, ww: 0.95, wh: 0.9, curtain: true, wr: 0.3, wm: 0.6, gr: 0.03, gm: 0.6, lit: 0.95, tileW: 15 },
  shop:        { wall: '#585450', g0: '#6b7c88', g1: '#1c242b', cols: 3, rows: 4, ww: 0.5, wh: 0.5, wr: 0.9, wm: 0, gr: 0.08, gm: 0.6, lit: 0.3, tileW: 12, sills: '#77736d' },
};
export const FACADE_STYLES = Object.keys(FACADES);
export const facadeTileW = (s) => FACADES[s].tileW;
export const FLOOR_H = 3.6;

export function makeFacade(style, S, seed = 1) {
  const f = FACADES[style];
  const P = new Painter(S);
  const rng = mulberry32(seed * 101 + style.length * 7);
  // base wall
  P.rect(0, 0, S, S, { color: f.wall, height: 0.6, rough: f.wr, metal: f.wm });
  if (f.brick) {
    // brick courses
    const bh = S / 4 / 13, bw = bh * 2.6;
    for (let y = 0, row = 0; y < S; y += bh, row++) {
      for (let x = (row % 2) * bw / 2 - bw; x < S; x += bw) {
        const v = 0.85 + rng() * 0.3;
        const base = new THREE.Color(f.wall).multiplyScalar(v);
        P.rect(x + 1, y + 1, bw - 2, bh - 2, { color: '#' + base.getHexString(), height: 0.62 });
      }
      P.rect(0, y, S, 1, { color: '#8a8378', height: 0.5 });
    }
  }
  if (f.piers) {
    const cw = S / f.cols;
    for (let c = 0; c < f.cols; c += 2) P.rect(c * cw - cw * 0.08, 0, cw * 0.16, S, { color: '#cbbfa6', height: 0.75 });
  }
  const cw = S / f.cols, rh = S / f.rows;
  for (let r = 0; r < f.rows; r++) {
    // floor band / spandrel
    if (f.curtain) P.rect(0, r * rh + rh * (f.wh + (1 - f.wh) * 0.5), S, rh * (1 - f.wh), { color: f.wall, height: 0.55, rough: f.wr, metal: f.wm });
    if (f.cornice && r === 0) P.rect(0, 0, S, rh * 0.06, { color: f.sills, height: 0.85 });
    for (let c = 0; c < f.cols; c++) {
      const w = cw * f.ww, h = rh * f.wh;
      const x = c * cw + (cw - w) / 2, y = r * rh + (rh - h) * (f.curtain ? 0.5 : 0.62);
      // glass with reflection gradient & per-window variation
      const shade = 0.75 + rng() * 0.5;
      const c0 = new THREE.Color(f.g0).multiplyScalar(shade), c1 = new THREE.Color(f.g1).multiplyScalar(0.8 + rng() * 0.4);
      P.grad(x, y, w, h, '#' + c0.getHexString(), '#' + c1.getHexString());
      P.rect(x, y, w, h, { height: 0.25, rough: f.gr + rng() * 0.05, metal: f.gm });
      // interior variation: blinds / curtains
      const k = rng();
      if (!f.curtain && k < 0.25) {
        P.ac.fillStyle = `rgba(${200 + rng() * 40},${190 + rng() * 40},${160 + rng() * 40},0.75)`;
        P.ac.fillRect(x, y, w, h * (0.3 + rng() * 0.6));
      } else if (k < 0.4) {
        P.ac.fillStyle = 'rgba(230,230,225,0.25)';
        for (let yy = y; yy < y + h * 0.6; yy += Math.max(2, h / 14)) P.ac.fillRect(x, yy, w, 1);
      }
      // frames / mullions
      const fw = Math.max(1, S / 256);
      P.ac.strokeStyle = f.curtain ? '#1a2028' : '#e9e4da';
      P.ac.lineWidth = fw * (f.curtain ? 1.5 : 2);
      P.ac.strokeRect(x, y, w, h);
      P.hc.strokeStyle = 'rgb(200,200,200)'; P.hc.lineWidth = fw * 2; P.hc.strokeRect(x, y, w, h);
      if (!f.curtain) { // sash bar
        P.rect(x, y + h * 0.48, w, fw * 1.5, { color: '#e9e4da', height: 0.7 });
        if (f.sills) {
          P.rect(x - w * 0.08, y + h, w * 1.16, rh * 0.05, { color: f.sills, height: 0.85, rough: 0.8 });
          P.rect(x - w * 0.04, y - rh * 0.05, w * 1.08, rh * 0.05, { color: f.sills, height: 0.8, rough: 0.8 });
        }
      } else {
        P.rect(x + w / 2 - fw, y, fw * 2, h, { color: '#1a2028', height: 0.5, rough: 0.4, metal: 0.8 });
      }
      // lit windows (emissive)
      if (rng() < f.lit) {
        const warm = rng() < 0.7;
        const b = 0.45 + rng() * 0.55;
        const col = warm ? [255 * b, 205 * b, 140 * b] : [205 * b, 225 * b, 255 * b];
        const g = P.ec.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, `rgb(${col.map(Math.round)})`);
        g.addColorStop(1, `rgb(${col.map((v) => Math.round(v * 0.45))})`);
        P.ec.fillStyle = g; P.ec.fillRect(x + fw, y + fw, w - 2 * fw, h - 2 * fw);
        // tint albedo slightly so day view hints interior lights
      }
    }
  }
  if (f.spandrel) for (let r = 0; r < f.rows; r++) for (let c = 0; c < f.cols; c++) {
    const w = cw * f.ww, x = c * cw + (cw - w) / 2, y = r * rh + rh * 0.62 + rh * f.wh * 0.0 - rh * 0.1;
    P.rect(x, r * rh + rh * 0.02, w, rh * 0.1, { color: f.spandrel, height: 0.4 });
  }
  P.noise(f.curtain ? 0.12 : 0.28, seed * 13 + 5, 8);
  // grime streaks
  P.ac.globalAlpha = 0.08;
  for (let k = 0; k < 40; k++) { P.ac.fillStyle = '#000'; P.ac.fillRect(rng() * S, rng() * S, 1 + rng() * 3, rng() * S * 0.3); }
  P.ac.globalAlpha = 1;
  const t = P.build(f.curtain ? 1.5 : 4);
  t.tileW = f.tileW; t.tileH = FLOOR_H * f.rows;
  return t;
}

export function makeStorefront(S, seed = 3) {
  const P = new Painter(S);
  const rng = mulberry32(seed);
  P.rect(0, 0, S, S, { color: '#3b3734', height: 0.6, rough: 0.8 });
  const bays = 3, bw = S / bays;
  const awnings = ['#7a1f1f', '#1f4d7a', '#2e5e33', '#6e5a1c', '#3c3c3c', '#7a3d1f'];
  for (let b = 0; b < bays; b++) {
    const x = b * bw;
    // pilasters
    P.rect(x, 0, bw * 0.06, S, { color: '#5b5551', height: 0.8, rough: 0.7 });
    // sign band
    const aw = awnings[Math.floor(rng() * awnings.length)];
    P.rect(x + bw * 0.06, S * 0.04, bw * 0.94, S * 0.16, { color: aw, height: 0.7, rough: 0.6, emissive: rng() < 0.6 ? aw : null });
    // awning stripes
    for (let k = 0; k < 8; k++) if (k % 2) P.rect(x + bw * 0.06 + k * bw * 0.94 / 8, S * 0.2, bw * 0.94 / 8, S * 0.08, { color: '#e8e2d6', height: 0.75 });
    P.rect(x + bw * 0.06, S * 0.2, bw * 0.94, S * 0.08, { height: 0.75 });
    // shop glass
    const gx = x + bw * 0.1, gy = S * 0.33, gw = bw * 0.6, gh = S * 0.62;
    P.grad(gx, gy, gw, gh, '#8fa6b4', '#1e262c');
    P.rect(gx, gy, gw, gh, { height: 0.3, rough: 0.05, metal: 0.5 });
    // interior goods blobs
    for (let k = 0; k < 3; k++) { P.ac.fillStyle = 'rgba(20,18,16,0.35)'; P.ac.fillRect(gx, gy + gh * (0.35 + k * 0.22), gw, gh * 0.025); }
    for (let k = 0; k < 14; k++) {
      P.ac.fillStyle = `hsla(${rng() * 360},18%,${28 + rng() * 25}%,0.35)`;
      const row = Math.floor(rng() * 3);
      P.ac.fillRect(gx + rng() * gw * 0.9, gy + gh * (0.27 + row * 0.22), gw * (0.03 + rng() * 0.06), gh * 0.08);
    }
    const warm = `rgb(${200 + rng() * 55},${170 + rng() * 50},${110 + rng() * 40})`;
    const g = P.ec.createLinearGradient(0, gy, 0, gy + gh); g.addColorStop(0, warm); g.addColorStop(1, '#3a2a18');
    P.ec.fillStyle = g; P.ec.fillRect(gx, gy, gw, gh);
    // door
    const dx = x + bw * 0.74, dw = bw * 0.2;
    P.rect(dx, S * 0.36, dw, S * 0.64, { color: '#20252a', height: 0.2, rough: 0.2, metal: 0.4 });
    P.rect(dx + dw * 0.15, S * 0.42, dw * 0.7, S * 0.4, { color: '#5d7584', rough: 0.05, metal: 0.5 });
    P.ec.fillStyle = warm; P.ec.fillRect(dx + dw * 0.15, S * 0.42, dw * 0.7, S * 0.4);
  }
  P.noise(0.2, seed + 11, 8);
  const t = P.build(3);
  t.tileW = 12; t.tileH = 4.5;
  return t;
}

export function makeGround(kind, S, seed = 9) {
  const P = new Painter(S);
  const rng = mulberry32(seed);
  if (kind === 'asphalt') {
    P.rect(0, 0, S, S, { color: '#3a3b3d', height: 0.5, rough: 0.92 });
    P.noise(0.45, seed, 16);
    // aggregate speckle
    for (let k = 0; k < S * S / 40; k++) { const v = 40 + rng() * 60; P.ac.fillStyle = `rgb(${v},${v},${v + 3})`; P.ac.fillRect(rng() * S, rng() * S, 1, 1); }
    // patches & cracks
    for (let k = 0; k < 5; k++) { P.ac.fillStyle = `rgba(20,20,22,${0.06 + rng() * 0.08})`; P.ac.fillRect(rng() * S, rng() * S, S * (0.1 + rng() * 0.25), S * (0.08 + rng() * 0.2)); }
    P.ac.strokeStyle = 'rgba(15,15,15,0.6)'; P.hc.strokeStyle = 'rgb(60,60,60)';
    for (let k = 0; k < 10; k++) {
      let x = rng() * S, y = rng() * S;
      P.ac.beginPath(); P.hc.beginPath(); P.ac.moveTo(x, y); P.hc.moveTo(x, y);
      for (let s = 0; s < 12; s++) { x += (rng() - 0.5) * S * 0.06; y += (rng() - 0.5) * S * 0.06; P.ac.lineTo(x, y); P.hc.lineTo(x, y); }
      P.ac.lineWidth = 1 + rng(); P.hc.lineWidth = 2; P.ac.stroke(); P.hc.stroke();
    }
    P.noise(0.3, seed + 3, 32, [1, 1, 1], 'h');
    const t = P.build(2.5); t.tileM = 10; return t;
  }
  if (kind === 'sidewalk') {
    P.rect(0, 0, S, S, { color: '#9d9a93', height: 0.6, rough: 0.85 });
    const n = 6, s = S / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const v = 0.9 + rng() * 0.18; const c = new THREE.Color('#9d9a93').multiplyScalar(v);
      P.rect(x * s + 1, y * s + 1, s - 2, s - 2, { color: '#' + c.getHexString(), height: 0.62 });
      if (rng() < 0.1) { P.ac.fillStyle = 'rgba(30,30,30,0.15)'; P.ac.beginPath(); P.ac.arc(x * s + rng() * s, y * s + rng() * s, s * 0.08, 0, 7); P.ac.fill(); }
    }
    for (let k = 0; k <= n; k++) { P.rect(k * s - 1, 0, 2, S, { color: '#6f6c66', height: 0.45 }); P.rect(0, k * s - 1, S, 2, { color: '#6f6c66', height: 0.45 }); }
    P.noise(0.25, seed + 1, 16);
    const t = P.build(3); t.tileM = 9; return t;
  }
  if (kind === 'grass') {
    P.rect(0, 0, S, S, { color: '#4d6b2e', height: 0.5, rough: 0.95 });
    P.noise(0.5, seed, 8, [1.2, 0.9, 1.3]);
    for (let k = 0; k < S * S / 6; k++) { const g = 70 + rng() * 70; P.ac.fillStyle = `rgba(${g * 0.6},${g},${g * 0.35},0.5)`; P.ac.fillRect(rng() * S, rng() * S, 1, 2 + rng() * 3); }
    P.noise(0.6, seed + 2, 64, [1, 1, 1], 'h');
    const t = P.build(1.5); t.tileM = 12; return t;
  }
  if (kind === 'path') {
    P.rect(0, 0, S, S, { color: '#a89a7e', height: 0.5, rough: 0.95 });
    P.noise(0.4, seed, 16);
    for (let k = 0; k < S * S / 20; k++) { const g = 120 + rng() * 80; P.ac.fillStyle = `rgb(${g},${g * 0.92},${g * 0.78})`; P.ac.fillRect(rng() * S, rng() * S, 1.5, 1.5); }
    const t = P.build(2); t.tileM = 6; return t;
  }
  if (kind === 'roof') {
    P.rect(0, 0, S, S, { color: '#5d5b57', height: 0.5, rough: 0.95 });
    P.noise(0.5, seed, 16);
    for (let k = 0; k < S * S / 10; k++) { const g = 60 + rng() * 80; P.ac.fillStyle = `rgb(${g},${g},${g * 0.95})`; P.ac.fillRect(rng() * S, rng() * S, 1.5, 1.5); }
    P.noise(0.8, seed + 5, 64, [1, 1, 1], 'h');
    const t = P.build(2); t.tileM = 8; return t;
  }
  if (kind === 'wood') {
    P.rect(0, 0, S, S, { color: '#6b4f36', height: 0.6, rough: 0.8 });
    const n = 8, s = S / n;
    for (let k = 0; k < n; k++) {
      const c = new THREE.Color('#6b4f36').multiplyScalar(0.8 + rng() * 0.4);
      P.rect(0, k * s + 1, S, s - 2, { color: '#' + c.getHexString(), height: 0.62 });
      P.rect(0, k * s - 1, S, 2, { color: '#2e2219', height: 0.3 });
    }
    P.noise(0.3, seed, 4, [1, 1, 1]);
    const t = P.build(3); t.tileM = 4; return t;
  }
  if (kind === 'stone') {
    P.rect(0, 0, S, S, { color: '#7d7a74', height: 0.6, rough: 0.9 });
    const n = 5, s = S / n;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const c = new THREE.Color('#7d7a74').multiplyScalar(0.8 + rng() * 0.35);
      P.rect(x * s + 2 + (y % 2) * s / 2, y * s + 2, s - 4, s - 4, { color: '#' + c.getHexString(), height: 0.65 });
    }
    P.noise(0.35, seed, 8);
    const t = P.build(3); t.tileM = 6; return t;
  }
}

export function makeWaterNormals(S = 512, seed = 21) {
  const c = canvas(S), ctx = c.getContext('2d');
  const n1 = noiseTile(S, 8, seed, 5), n2 = noiseTile(S, 16, seed + 9, 4);
  const img = ctx.createImageData(S, S), d = img.data;
  const H = (x, y) => { x = (x + S) % S; y = (y + S) % S; const i = y * S + x; return n1[i] * 0.7 + n2[i] * 0.3; };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * 12, dy = (H(x, y + 1) - H(x, y - 1)) * 12;
    const l = Math.hypot(dx, dy, 1); const i = (y * S + x) * 4;
    d[i] = (-dx / l * 0.5 + 0.5) * 255; d[i + 1] = (dy / l * 0.5 + 0.5) * 255; d[i + 2] = (1 / l * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return tex(c, false);
}

export function makeSign(text, { bg = '#111', fg = '#fff', accent = '#e3342f', w = 1024, h = 192 } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = accent; ctx.fillRect(0, h - h * 0.1, w, h * 0.1);
  ctx.fillStyle = fg;
  let size = h * 0.62;
  ctx.font = `900 ${size}px "Bebas Neue", Impact, "Arial Black", sans-serif`;
  while (ctx.measureText(text).width > w * 0.92 && size > 10) { size -= 4; ctx.font = `900 ${size}px "Bebas Neue", Impact, "Arial Black", sans-serif`; }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text.toUpperCase(), w / 2, h * 0.47);
  return tex(c, true, false);
}

export function makeHelipad(S = 256) {
  const c = canvas(S), ctx = c.getContext('2d');
  ctx.fillStyle = '#3d4044'; ctx.fillRect(0, 0, S, S);
  ctx.strokeStyle = '#e8c53a'; ctx.lineWidth = S * 0.04; ctx.beginPath(); ctx.arc(S / 2, S / 2, S * 0.42, 0, 7); ctx.stroke();
  ctx.fillStyle = '#f2f2f2'; ctx.font = `900 ${S * 0.55}px Arial Black, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('H', S / 2, S / 2 + S * 0.03);
  return tex(c, true, false);
}

export function makeSoftSprite(S = 64) {
  const c = canvas(S), ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,0.5)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  return tex(c, false, false);
}

export function makeDistantFacade(S = 256) {
  const c = canvas(S), ctx = c.getContext('2d');
  ctx.fillStyle = '#4a4f57'; ctx.fillRect(0, 0, S, S);
  const rng = mulberry32(55);
  const e = canvas(S), ec = e.getContext('2d'); ec.fillStyle = '#000'; ec.fillRect(0, 0, S, S);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 8; x++) {
    ctx.fillStyle = `rgb(${30 + rng() * 40},${40 + rng() * 40},${55 + rng() * 40})`;
    ctx.fillRect(x * S / 8 + 4, y * S / 16 + 3, S / 8 - 8, S / 16 - 6);
    if (rng() < 0.35) { ec.fillStyle = rng() < 0.7 ? '#ffcf8a' : '#cfe2ff'; ec.fillRect(x * S / 8 + 4, y * S / 16 + 3, S / 8 - 8, S / 16 - 6); }
  }
  return { map: tex(c, true), emissiveMap: tex(e, true) };
}
