// Network entities: interpolation, rendering, collision proxies and hit tests.
import * as THREE from 'three';
import { VEHICLES, WEAPON_ORDER } from '/shared/defs.js';
import { createVehicleModel, setVehicleWrecked, setVehicleColor, MATS } from './models.js';
import { Character, appearance } from './character.js';
import { lerpAngle } from '/shared/rng.js';

const VTYPES = Object.keys(VEHICLES);
const DELAY = 0.12;

function pushBuf(buf, t, s) {
  buf.push([t, s]);
  if (buf.length > 6) buf.shift();
}
// returns interpolated state array (numbers) with angle indices handled
function sample(buf, rt, angles) {
  if (!buf.length) return null;
  if (buf.length === 1 || rt <= buf[0][0]) return buf[0][1];
  for (let i = buf.length - 1; i > 0; i--) {
    const a = buf[i - 1], b = buf[i];
    if (rt >= a[0]) {
      if (rt > b[0]) {
        // extrapolate a little
        const over = Math.min(rt - b[0], 0.2), span = Math.max(0.001, b[0] - a[0]);
        const k = 1 + over / span;
        return lerpState(a[1], b[1], k, angles);
      }
      return lerpState(a[1], b[1], (rt - a[0]) / Math.max(0.001, b[0] - a[0]), angles);
    }
  }
  return buf[buf.length - 1][1];
}
function lerpState(a, b, t, angles) {
  const out = b.slice();
  for (let i = 0; i < a.length; i++) {
    if (typeof a[i] !== 'number') continue;
    if (angles.includes(i)) out[i] = lerpAngle(a[i], b[i], t);
    else if (FLOATS.has(i)) out[i] = a[i] + (b[i] - a[i]) * t;
  }
  return out;
}
let FLOATS = new Set();

let dummyGeo = null;
function driverDummy() {
  if (!dummyGeo) {
    const h = new THREE.SphereGeometry(0.11, 10, 8); h.translate(0, 0.72, 0);
    const b = new THREE.CapsuleGeometry(0.17, 0.35, 3, 8); b.translate(0, 0.35, 0);
    dummyGeo = [h, b];
  }
  const g = new THREE.Group();
  g.add(new THREE.Mesh(dummyGeo[0], new THREE.MeshStandardMaterial({ color: 0x8a6a52, roughness: 0.8 })));
  g.add(new THREE.Mesh(dummyGeo[1], MATS.driver));
  return g;
}

function nameTag(name, color) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  sp.scale.set(2.2, 0.55, 1); sp.renderOrder = 10;
  sp.userData.draw = (hp, wanted) => {
    ctx.clearRect(0, 0, 256, 64);
    ctx.font = 'bold 26px Inter, Arial, sans-serif'; ctx.textAlign = 'center';
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.strokeText(name, 128, 28);
    ctx.fillStyle = '#' + new THREE.Color(color).getHexString(); ctx.fillText(name, 128, 28);
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(68, 40, 120, 9);
    ctx.fillStyle = hp > 50 ? '#4ade80' : hp > 25 ? '#facc15' : '#ef4444'; ctx.fillRect(69, 41, 118 * Math.max(0, hp) / 100, 7);
    if (wanted) { ctx.fillStyle = '#ffd23f'; ctx.font = 'bold 16px Arial'; ctx.fillText('★'.repeat(wanted), 128, 62); }
    t.needsUpdate = true;
  };
  return sp;
}

const raySphere = (o, d, c, r) => {
  const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z, cc = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - cc; if (disc < 0) return Infinity;
  const t = -b - Math.sqrt(disc); return t > 0 ? t : Infinity;
};
function rayOBB(o, d, x, y, z, yaw, hw, hl, h) {
  const c = Math.cos(-yaw), s = Math.sin(-yaw);
  const ox = o.x - x, oz = o.z - z;
  const lx = ox * c + oz * s, lz = -ox * s + oz * c;
  const dx = d.x * c + d.z * s, dz = -d.x * s + d.z * c;
  const ly = o.y - y, dy = d.y;
  let tmin = -Infinity, tmax = Infinity;
  for (const [oo, dd, lo, hi] of [[lx, dx, -hw, hw], [ly, dy, 0, h], [lz, dz, -hl, hl]]) {
    if (Math.abs(dd) < 1e-9) { if (oo < lo || oo > hi) return Infinity; continue; }
    let t1 = (lo - oo) / dd, t2 = (hi - oo) / dd; if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2); if (tmin > tmax) return Infinity;
  }
  return tmin > 0 ? tmin : (tmax > 0 ? 0 : Infinity);
}

export class Entities {
  constructor(scene, world, Q, fx, audio) {
    this.scene = scene; this.world = world; this.Q = Q; this.fx = fx; this.audio = audio;
    this.players = new Map(); this.vehicles = new Map(); this.traffic = new Map(); this.peds = new Map(); this.cops = new Map();
    this.roster = new Map();
    this.pool = new Map();
    this.myId = 0; this.lightPhase = null;
    this.night = 0;
  }
  getModel(type, color) {
    const list = this.pool.get(type);
    let m = list && list.pop();
    if (!m) m = createVehicleModel(type, color); else setVehicleColor(m, color);
    m.visible = true;
    setVehicleWrecked(m, false);
    this.scene.add(m);
    return m;
  }
  releaseModel(m) {
    this.scene.remove(m);
    for (const c of [...m.children]) if (c.userData.dummy || c.userData.char) m.remove(c);
    const t = m.userData.type;
    if (!this.pool.has(t)) this.pool.set(t, []);
    const list = this.pool.get(t); if (list.length < 12) list.push(m);
  }

  setRoster(list) {
    this.roster = new Map(list.map((p) => [p.id, p]));
    for (const [id, p] of this.players) {
      const r = this.roster.get(id);
      if (r && (r.name !== p.name || r.color !== p.color)) { this._removePlayer(id); }
    }
  }

  applySnapshot(s, myId) {
    this.myId = myId;
    const t = s.s;
    this.lightPhase = s.lp;
    // players
    const seenP = new Set();
    for (const p of s.ps) {
      const id = p[0]; if (id === myId) continue; seenP.add(id);
      let e = this.players.get(id);
      if (!e) {
        const r = this.roster.get(id) || { name: 'Player', color: 0x2b6cff };
        const ch = new Character(appearance(id * 13 + 5, { top: r.color, jacket: null, longSleeve: true }));
        const tag = nameTag(r.name, r.color); tag.position.y = 2.25; ch.root.add(tag); ch.root.userData.char = true;
        this.scene.add(ch.root);
        e = { id, ch, tag, buf: [], name: r.name, color: r.color, lastHp: -1, lastW: -1 };
        this.players.set(id, e);
      }
      pushBuf(e.buf, t, p);
    }
    for (const id of [...this.players.keys()]) if (!seenP.has(id)) this._removePlayer(id);
    // vehicles
    const seenV = new Set();
    for (const v of s.vs) {
      const id = v[0]; seenV.add(id);
      let e = this.vehicles.get(id);
      const type = VTYPES[v[1]];
      if (!e) {
        const m = this.getModel(type, v[10]);
        e = { id, type, model: m, buf: [], color: v[10], def: VEHICLES[type] };
        this.vehicles.set(id, e);
      }
      if (e.color !== v[10]) { e.color = v[10]; setVehicleColor(e.model, v[10]); }
      e.hp = v[8]; e.driver = v[9]; e.wreck = !!v[14]; e.owner = v[15]; e.flags = v[13];
      pushBuf(e.buf, t, v);
    }
    for (const id of [...this.vehicles.keys()]) if (!seenV.has(id)) { const e = this.vehicles.get(id); this.releaseModel(e.model); this.vehicles.delete(id); }
    // traffic
    const seenT = new Set();
    for (const v of s.tr) {
      const id = v[0]; seenT.add(id);
      let e = this.traffic.get(id);
      if (!e) {
        const type = VTYPES[v[1]];
        const m = this.getModel(type, v[6]);
        const dm = driverDummy(); dm.userData.dummy = true; dm.position.copy(m.userData.seat); m.add(dm);
        e = { id, type, model: m, buf: [], def: VEHICLES[type] };
        this.traffic.set(id, e);
      }
      e.brake = v[7];
      pushBuf(e.buf, t, v);
    }
    for (const id of [...this.traffic.keys()]) if (!seenT.has(id)) { const e = this.traffic.get(id); this.releaseModel(e.model); this.traffic.delete(id); }
    // peds
    const seenN = new Set();
    for (const n of s.np) {
      const id = n[0]; seenN.add(id);
      let e = this.peds.get(id);
      if (!e) {
        const ch = new Character(appearance(n[5]));
        if (n[7]) { ch.setWeapon('pistol'); }
        this.scene.add(ch.root);
        e = { id, ch, buf: [], target: !!n[7] };
        this.peds.set(id, e);
      }
      e.state = n[4];
      pushBuf(e.buf, t, n);
    }
    for (const id of [...this.peds.keys()]) if (!seenN.has(id)) { const e = this.peds.get(id); this.scene.remove(e.ch.root); e.ch.dispose(); this.peds.delete(id); }
    // cops
    const seenC = new Set();
    for (const c of s.cp) {
      const id = c[0]; seenC.add(id);
      let e = this.cops.get(id);
      if (!e) {
        const type = c[1] ? 'policeheli' : 'police';
        const m = this.getModel(type, c[1] ? 0x1d3a8a : 0xf2f2f0);
        if (!c[1]) { const dm = driverDummy(); dm.userData.dummy = true; dm.position.copy(m.userData.seat); m.add(dm); }
        e = { id, kind: c[1], model: m, buf: [], type, def: VEHICLES[type] };
        this.cops.set(id, e);
      }
      e.target = c[7];
      pushBuf(e.buf, t, c);
    }
    for (const id of [...this.cops.keys()]) if (!seenC.has(id)) { const e = this.cops.get(id); this.releaseModel(e.model); this.cops.delete(id); }
  }

  _removePlayer(id) {
    const e = this.players.get(id); if (!e) return;
    if (e.ch.root.parent) e.ch.root.parent.remove(e.ch.root);
    e.ch.dispose(); this.players.delete(id);
  }

  update(dt, rt, camPos, time, localVehId, wantedTarget) {
    const Q = this.Q;
    const pd2 = Q.pedDist * Q.pedDist, td2 = Q.trafficDist * Q.trafficDist;
    // vehicles
    FLOATS = new Set([2, 3, 4, 6, 7, 11, 12]);
    for (const e of this.vehicles.values()) {
      if (e.driver === this.myId || e.id === localVehId) { e.model.visible = false; continue; }
      e.model.visible = true;
      const v = sample(e.buf, rt, [5]); if (!v) continue;
      const m = e.model;
      m.position.set(v[2], v[3], v[4]);
      m.rotation.set(v[6], v[5], v[7], 'YXZ');
      e.x = v[2]; e.y = v[3]; e.z = v[4]; e.yaw = v[5]; e.speed = v[11];
      e.vx = Math.sin(v[5]) * v[11]; e.vz = Math.cos(v[5]) * v[11];
      this._animVehicle(m, e, v[11], v[12], dt, (v[13] & 1) || false, time);
      setVehicleWrecked(m, e.wreck);
      this._damageFx(e, dt);
      // driver character
      if (e.driver && e.driver !== this.myId) {
        const p = this.players.get(e.driver);
        if (p && p.ch.root.parent !== m) { m.add(p.ch.root); p.ch.root.position.copy(m.userData.seat); p.ch.root.rotation.set(0, 0, 0); }
      }
    }
    // remote players
    FLOATS = new Set([1, 2, 3, 8]);
    for (const e of this.players.values()) {
      const s = sample(e.buf, rt, [4]); if (!s) continue;
      const vehId = s[6];
      const ch = e.ch;
      const wkey = WEAPON_ORDER[s[7]] || 'fist';
      ch.setWeapon(wkey);
      if (e.lastHp !== s[9] || e.lastW !== s[10]) { e.lastHp = s[9]; e.lastW = s[10]; e.tag.userData.draw(s[9], s[10]); }
      const anim = s[5];
      if (vehId) {
        const ve = this.vehicles.get(vehId);
        if (ve && !ve.wreck) {
          if (ch.root.parent !== ve.model) { ve.model.add(ch.root); ch.root.position.copy(ve.model.userData.seat); ch.root.rotation.set(0, 0, 0); }
          const cls = ve.def.cls;
          ch.animate(dt, cls === 'bike' ? 'bike' : 'drive', 0, s[8], { steer: ve.buf.length ? ve.buf[ve.buf.length - 1][1][12] : 0, aiming: anim === 6 });
          e.tag.position.y = 2.25;
          e.x = s[1]; e.y = s[2]; e.z = s[3]; e.inVeh = true;
          continue;
        }
      }
      if (ch.root.parent !== this.scene) { this.scene.add(ch.root); }
      e.inVeh = false;
      ch.root.position.set(s[1], s[2], s[3]); ch.root.rotation.set(0, s[4], 0);
      e.x = s[1]; e.y = s[2]; e.z = s[3]; e.yaw = s[4];
      const prev = e.buf.length > 1 ? e.buf[e.buf.length - 2][1] : s;
      const last = e.buf[e.buf.length - 1][1];
      const sp = Math.hypot(last[1] - prev[1], last[3] - prev[3]) * 15;
      e.vx = 0; e.vz = 0;
      const modes = ['idle', 'walk', 'run', 'sprint', 'aim', 'swim', 'aim', 'fall'];
      const mode = modes[anim] || 'idle';
      ch.animate(dt, mode === 'aim' ? (sp > 0.5 ? 'walk' : 'idle') : mode, sp, s[8], { aiming: mode === 'aim', punch: e.punch || 0 });
      if (e.punch > 0) e.punch = Math.max(0, e.punch - dt * 4);
    }
    // traffic
    FLOATS = new Set([2, 3, 5]);
    for (const e of this.traffic.values()) {
      const v = sample(e.buf, rt, [4]); if (!v) continue;
      const m = e.model;
      const dx = v[2] - camPos.x, dz = v[3] - camPos.z;
      m.visible = dx * dx + dz * dz < td2;
      e.x = v[2]; e.y = 0; e.z = v[3]; e.yaw = v[4]; e.speed = v[5];
      e.vx = Math.sin(v[4]) * v[5]; e.vz = Math.cos(v[4]) * v[5];
      if (!m.visible) continue;
      const gy = this.world.baseHeight(v[2], v[3]) > 0.12 ? 0.15 : 0;
      m.position.set(v[2], gy, v[3]); m.rotation.set(e.brake ? 0.012 : 0, v[4], 0, 'YXZ');
      this._animVehicle(m, e, v[5], 0, dt, false, time, e.brake);
    }
    // peds
    FLOATS = new Set([1, 2, 6]);
    for (const e of this.peds.values()) {
      const n = sample(e.buf, rt, [3]); if (!n) continue;
      const dx = n[1] - camPos.x, dz = n[2] - camPos.z;
      const vis = dx * dx + dz * dz < pd2;
      e.ch.root.visible = vis;
      e.x = n[1]; e.z = n[2]; e.yaw = n[3];
      e.y = this.world.groundHeight(n[1], n[2], 1);
      if (!vis) continue;
      e.ch.root.position.set(n[1], e.y, n[2]); e.ch.root.rotation.set(0, n[3], 0);
      const st = n[4];
      const sp = n[6];
      e.ch.animate(dt, st === 3 ? 'dead' : sp > 3 ? 'sprint' : sp > 0.2 ? 'walk' : 'idle', sp, 0, { aiming: false });
    }
    // cops
    FLOATS = new Set([2, 3, 4, 6]);
    let nearestSiren = null, nd = Infinity;
    for (const e of this.cops.values()) {
      const c = sample(e.buf, rt, [5]); if (!c) continue;
      const m = e.model;
      e.x = c[2]; e.y = c[3]; e.z = c[4]; e.yaw = c[5]; e.speed = c[6];
      e.vx = Math.sin(c[5]) * c[6]; e.vz = Math.cos(c[5]) * c[6];
      m.position.set(c[2], c[3], c[4]);
      if (e.kind) m.rotation.set(Math.min(0.25, c[6] * 0.008), c[5], Math.sin(time * 0.7) * 0.06, 'YXZ');
      else m.rotation.set(0, c[5], 0, 'YXZ');
      this._animVehicle(m, e, c[6], 0, dt, true, time);
      const d = (c[2] - camPos.x) ** 2 + (c[4] - camPos.z) ** 2;
      if (!e.kind && d < nd) { nd = d; nearestSiren = e; }
    }
    if (nearestSiren && nd < 250 * 250) this.audio.siren(true, nearestSiren.x, 1, nearestSiren.z); else this.audio.siren(false);
  }

  _animVehicle(m, e, speed, steer, dt, siren, time, brake) {
    const ud = m.userData;
    const spin = (e._spin = (e._spin || 0) + speed * dt);
    for (const w of ud.wheels) { w.spin.rotation.x = spin / w.r; if (w.front) w.pivot.rotation.y = steer; }
    if (ud.rotor) {
      const on = e.kind || e.driver || Math.abs(speed) > 0.5 || (e.y > 1);
      e._rot = (e._rot || 0) + (on ? 1 : -0.4) * dt * 0.6; e._rot = Math.max(0, Math.min(1, e._rot));
      ud.rotor.rotation.y += e._rot * dt * 40; ud.tailRotor.rotation.x += e._rot * dt * 60;
      ud.rotorDisc.material.opacity = e._rot * 0.18;
    }
    if (ud.extras.siren) {
      const ph = Math.floor(time * 6) % 2;
      ud.extras.siren.red.material.emissiveIntensity = siren ? (ph ? 4 : 0.1) : 0;
      ud.extras.siren.blue.material.emissiveIntensity = siren ? (ph ? 0.1 : 4) : 0;
    }
    ud.lights.head.emissiveIntensity = 0.3 + this.night * 3;
    ud.lights.tail.emissiveIntensity = (brake ? 3 : 0.2 + this.night * 1.2);
  }

  _damageFx(e, dt) {
    if (e.wreck) { if (Math.random() < dt * 6) this.fx.smoke(e.x, e.y + 1.2, e.z, 0.08, 1.4); return; }
    if (e.hp < 35 && Math.random() < dt * 10) this.fx.smoke(e.x + Math.sin(e.yaw) * e.def.len * 0.35, e.y + 1, e.z + Math.cos(e.yaw) * e.def.len * 0.35, e.hp < 18 ? 0.1 : 0.45);
    if (e.hp < 15 && Math.random() < dt * 20) this.fx.fire(e.x + Math.sin(e.yaw) * e.def.len * 0.35, e.y + 0.9, e.z + Math.cos(e.yaw) * e.def.len * 0.35, 0.8);
  }

  // obstacles for local physics
  obstacles(cx, cz, r, excludeVeh, net) {
    const out = [];
    const r2 = r * r;
    const near = (e) => (e.x - cx) ** 2 + (e.z - cz) ** 2 < r2;
    for (const e of this.vehicles.values()) {
      if (e.id === excludeVeh || e.x === undefined || !near(e)) continue;
      const d = e.def;
      out.push({ kind: 'vehicle', id: e.id, x: e.x, y: e.y, z: e.z, yaw: e.yaw, hl: d.len / 2, hw: d.wid / 2, h: d.hgt, vx: e.vx || 0, vz: e.vz || 0, mass: d.mass * (e.driver ? 1 : 1.2),
        onPush: e.driver ? null : (dx, dz) => net.send({ t: 'imp', id: e.id, v: [dx, dz, 0] }) });
    }
    for (const e of this.traffic.values()) {
      if (e.x === undefined || !near(e)) continue;
      const d = e.def;
      out.push({ kind: 'traffic', id: e.id, x: e.x, y: 0, z: e.z, yaw: e.yaw, hl: d.len / 2, hw: d.wid / 2, h: d.hgt, vx: e.vx, vz: e.vz, mass: d.mass * 3, onPush: () => net.send({ t: 'bump', id: e.id }) });
    }
    for (const e of this.cops.values()) {
      if (e.kind || e.x === undefined || !near(e)) continue;
      out.push({ kind: 'cop', id: e.id, x: e.x, y: e.y, z: e.z, yaw: e.yaw, hl: 2.45, hw: 0.97, h: 1.5, vx: e.vx, vz: e.vz, mass: 3000 });
    }
    for (const e of this.peds.values()) {
      if (e.state === 3 || e.x === undefined || !near(e)) continue;
      out.push({ kind: 'ped', id: e.id, x: e.x, y: e.y, z: e.z, hl: 0.3, hw: 0.3 });
    }
    for (const e of this.players.values()) {
      if (e.inVeh || e.x === undefined || !near(e)) continue;
      out.push({ kind: 'player', id: e.id, x: e.x, y: e.y, z: e.z, hl: 0.3, hw: 0.3 });
    }
    return out;
  }

  // nearest enterable vehicle
  nearestVehicle(x, z, maxD = 7) {
    let best = null, bd = maxD * maxD;
    for (const e of this.vehicles.values()) {
      if (e.driver || e.wreck || e.x === undefined) continue;
      const cls = e.def.cls; const extra = cls === 'heli' || cls === 'boat' ? 3 : 0;
      const d = (e.x - x) ** 2 + (e.z - z) ** 2 - extra * extra;
      if (d < bd) { bd = d; best = { kind: 'v', e }; }
    }
    for (const e of this.traffic.values()) {
      if (e.x === undefined) continue;
      const d = (e.x - x) ** 2 + (e.z - z) ** 2;
      if (d < bd && d < 36) { bd = d; best = { kind: 't', e }; }
    }
    return best;
  }

  raycast(o, d, maxD) {
    let best = { t: maxD, kind: null };
    const test = (t, kind, id, extra) => { if (t < best.t) best = { t, kind, id, ...extra }; };
    const c = new THREE.Vector3();
    for (const e of this.players.values()) {
      if (e.x === undefined) continue;
      if (e.inVeh) continue;
      if ((e.x - o.x) ** 2 + (e.z - o.z) ** 2 > (maxD + 2) ** 2) continue;
      test(raySphere(o, d, c.set(e.x, e.y + 1.68, e.z), 0.15), 'p', e.id, { hs: true });
      for (const hy of [0.45, 0.9, 1.3]) test(raySphere(o, d, c.set(e.x, e.y + hy, e.z), 0.3), 'p', e.id, { hs: false });
    }
    for (const e of this.peds.values()) {
      if (e.x === undefined || e.state === 3) continue;
      if ((e.x - o.x) ** 2 + (e.z - o.z) ** 2 > (maxD + 2) ** 2) continue;
      test(raySphere(o, d, c.set(e.x, e.y + 1.68, e.z), 0.15), 'n', e.id, { hs: true });
      for (const hy of [0.45, 0.9, 1.3]) test(raySphere(o, d, c.set(e.x, e.y + hy, e.z), 0.3), 'n', e.id, { hs: false });
    }
    for (const e of this.vehicles.values()) {
      if (e.x === undefined || e.driver === this.myId || e.wreck) continue;
      const df = e.def;
      test(rayOBB(o, d, e.x, e.y, e.z, e.yaw, df.wid / 2, df.len / 2, df.hgt), 'v', e.id, { metal: true });
    }
    for (const e of this.traffic.values()) {
      if (e.x === undefined) continue;
      const df = e.def;
      test(rayOBB(o, d, e.x, 0, e.z, e.yaw, df.wid / 2, df.len / 2, df.hgt), 't', e.id, { metal: true });
    }
    for (const e of this.cops.values()) {
      if (e.x === undefined) continue;
      if (e.kind) test(rayOBB(o, d, e.x, e.y, e.z, e.yaw, 1.4, 3.5, 3.2), 'c', e.id, { metal: true });
      else test(rayOBB(o, d, e.x, e.y, e.z, e.yaw, 0.98, 2.45, 1.5), 'c', e.id, { metal: true });
    }
    return best;
  }
}
