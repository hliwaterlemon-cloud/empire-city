// Authoritative game simulation: players, economy, vehicles, traffic, pedestrians,
// police and missions.
import crypto from 'crypto';
import { World, lightPhase, laneOffset, edgeTrim, WATER_Y, ISLAND, STATUE, PARK } from '../shared/world.js';
import * as G from '../shared/defs.js';
import { clamp, angleDiff } from '../shared/rng.js';

const VTYPES = Object.keys(G.VEHICLES);
const WTYPES = G.WEAPON_ORDER;
const r2 = (v) => Math.round(v * 100) / 100;
const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const TRAFFIC_MAX = 70, PED_MAX = 120, PARKED_MAX = 55;
const TRAFFIC_TYPES = ['sedan', 'sedan', 'taxi', 'taxi', 'taxi', 'suv', 'suv', 'truck', 'muscle', 'sports', 'sedan', 'taxi'];
const PARKED_TYPES = ['sedan', 'sedan', 'suv', 'suv', 'muscle', 'sports', 'taxi', 'truck', 'bike', 'sportbike', 'sedan', 'super'];

export class Game {
  constructor(storage) {
    this.world = new World(1337);
    this.storage = storage;
    this.players = new Map();
    this.vehicles = new Map();
    this.traffic = new Map();
    this.peds = new Map();
    this.cops = new Map();
    this.nextId = 1;
    this.t0 = Date.now();
    this.dayOffset = 9.5 / 24 * G.DAY_LENGTH;
    this.weather = { kind: 'clear', until: 300 };
    this.lastSnap = 0;
    this.spawnTimers = { parked: 0, traffic: 0, peds: 0 };
    this._initVehicles();
  }

  now() { return (Date.now() - this.t0) / 1000; }
  dayTime() { return ((this.now() + this.dayOffset) % G.DAY_LENGTH) / G.DAY_LENGTH; }
  id() { return this.nextId++; }

  // ------------------------------------------------------------------ vehicles
  makeVehicle(type, x, y, z, yaw, opts = {}) {
    const def = G.VEHICLES[type];
    const v = {
      id: this.id(), type, x, y, z, yaw, pitch: 0, roll: 0, vx: 0, vz: 0, speed: 0, steer: 0,
      hp: def.hp, maxHp: def.hp, driver: null, color: opts.color ?? pick(G.CAR_COLORS), owner: opts.owner ?? null,
      personal: !!opts.personal, mission: opts.mission ?? null, flags: 0, wreck: false, wreckTime: 0,
      ambient: !!opts.ambient, created: this.now(), lastDriven: this.now(),
    };
    if (type === 'taxi') v.color = 0xf2b705;
    if (type === 'police') v.color = 0x101418;
    this.vehicles.set(v.id, v);
    return v;
  }

  _initVehicles() {
    const w = this.world;
    for (const s of w.heliSpawns) this.makeVehicle('heli', s.x, s.y, s.z, s.yaw, { ambient: true, color: pick([0xf2f2f0, 0x15171a, 0x8a1d1d, 0x1d3a8a]) });
    const pads = [...w.roofPads].sort(() => Math.random() - 0.5).slice(0, 3);
    for (const p of pads) this.makeVehicle('heli', p.x, p.y, p.z, 0, { ambient: true });
    for (const s of w.boatSpawns) this.makeVehicle('speedboat', s.x, WATER_Y, s.z, s.yaw, { ambient: true, color: pick([0xf2f2f0, 0x0d2238, 0x8a1d1d, 0x1e6f80]) });
    for (let k = 0; k < PARKED_MAX; k++) this._spawnParked(null);
    // a few parked police cruisers decoratively at precinct are not driveable by design: skip
  }

  _spawnParked(avoid) {
    const w = this.world;
    for (let tries = 0; tries < 20; tries++) {
      const s = pick(w.parking);
      if (avoid && this._nearAnyPlayer(s.x, s.z, 90)) continue;
      let clash = false;
      for (const v of this.vehicles.values()) if (dist2(v, s) < 49) { clash = true; break; }
      if (clash) continue;
      const type = pick(PARKED_TYPES);
      return this.makeVehicle(type, s.x, 0, s.z, s.yaw, { ambient: true });
    }
    return null;
  }

  _nearAnyPlayer(x, z, r) {
    for (const p of this.players.values()) if ((p.x - x) ** 2 + (p.z - z) ** 2 < r * r) return true;
    return false;
  }
  _minPlayerDist2(x, z) {
    let m = Infinity;
    for (const p of this.players.values()) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < m) m = d; }
    return m;
  }

  wreckVehicle(v, by) {
    if (v.wreck) return;
    v.wreck = true; v.hp = 0; v.wreckTime = this.now();
    this.broadcast({ t: 'ev', e: 'boom', p: [r2(v.x), r2(v.y + 1), r2(v.z)], s: G.VEHICLES[v.type].cls === 'heli' ? 1.6 : 1.2 });
    if (v.driver) {
      const p = this.players.get(v.driver);
      if (p) this.damagePlayer(p, 250, by, 'boom');
    }
    this.explosion(v.x, v.y + 1, v.z, 7, 120, by, v.id);
  }

  // ------------------------------------------------------------------ players
  async join(ws, msg) {
    if (this.players.size >= G.MAX_PLAYERS) { send(ws, { t: 'full' }); ws.close(); return null; }
    const token = String(msg.token || '').slice(0, 128);
    if (token.length < 16) { send(ws, { t: 'error', m: 'bad token' }); return null; }
    const key = crypto.createHash('sha256').update(token).digest('hex').slice(0, 32);
    for (const p of this.players.values()) if (p.key === key) { send(ws, { t: 'error', m: 'This profile is already playing in another tab.' }); ws.close(); return null; }
    let profile = null;
    try { profile = await this.storage.load(key); } catch (e) { console.error(e); }
    const isNew = !profile;
    if (!profile) profile = G.newProfile(msg.name, msg.color);
    profile = { ...G.newProfile(), ...profile, stats: { ...G.newProfile().stats, ...(profile.stats || {}) } };
    if (msg.name) profile.name = String(msg.name).replace(/[<>]/g, '').slice(0, 16) || profile.name;
    if (typeof msg.color === 'number') profile.color = msg.color;
    const sp = pick(this.world.spawns);
    const p = {
      id: this.id(), ws, key, profile, x: sp.x, y: 0.2, z: sp.z, yaw: sp.yaw, anim: 0, weapon: 1, aimPitch: 0,
      vehicleId: null, hp: 100, armor: profile.armor || 0, alive: true, deadUntil: 0, wanted: 0, lastSeen: 0,
      mission: null, dirty: true, profDirty: true, lastMsg: this.now(), copSpawnCd: 0, bustTimer: 0, speed: 0,
      lastShot: 0, joined: this.now(),
    };
    this.players.set(p.id, p);
    send(ws, {
      t: 'welcome', id: p.id, profile, isNew, time: this.now(), day: this.dayTime(), dayLength: G.DAY_LENGTH,
      dayOffset: this.dayOffset, weather: this.weather.kind, spawn: [sp.x, 0.2, sp.z, sp.yaw], storage: this.storage.kind,
    });
    this.sendRoster();
    this.broadcast({ t: 'ev', e: 'note', m: `${profile.name} joined the city` }, p.id);
    this.save(p);
    return p;
  }

  leave(p) {
    if (!this.players.has(p.id)) return;
    if (p.vehicleId) this._exit(p);
    if (p.mission?.vid) { const v = this.vehicles.get(p.mission.vid); if (v && !v.driver) this.vehicles.delete(v.id); }
    if (p.mission?.pedId) this.peds.delete(p.mission.pedId);
    for (const c of this.cops.values()) if (c.target === p.id) c.leave = true;
    p.profile.armor = p.armor;
    this.save(p, true);
    this.players.delete(p.id);
    this.sendRoster();
    this.broadcast({ t: 'ev', e: 'note', m: `${p.profile.name} left the city` });
  }

  save(p, now = false) {
    p.profile.armor = p.armor;
    this.storage.save(p.key, p.profile).catch((e) => console.error('[save]', e.message));
  }

  sendRoster() {
    const list = [...this.players.values()].map((p) => ({ id: p.id, name: p.profile.name, color: p.profile.color, k: p.profile.stats.kills, d: p.profile.stats.deaths, m: p.profile.money }));
    this.broadcast({ t: 'roster', list });
  }

  sendProfile(p) { send(p.ws, { t: 'profile', profile: p.profile }); }
  note(p, m, kind = 'note') { send(p.ws, { t: 'ev', e: kind, m }); }

  addMoney(p, amt, why) {
    p.profile.money = Math.max(0, Math.round(p.profile.money + amt));
    if (amt > 0) p.profile.stats.earned += amt;
    this.sendProfile(p);
    if (why) send(p.ws, { t: 'ev', e: 'money', a: Math.round(amt), m: why });
    this.save(p);
  }

  setWanted(p, level, why) {
    level = clamp(Math.round(level), 0, 5);
    if (level === p.wanted) return;
    const up = level > p.wanted;
    p.wanted = level;
    if (up) p.lastSeen = this.now();
    send(p.ws, { t: 'ev', e: 'wanted', w: level, m: why || '' });
  }
  raiseWanted(p, min, why) { if (p.wanted < min) this.setWanted(p, min, why); }

  damagePlayer(p, dmg, by, cause) {
    if (!p.alive || dmg <= 0) return;
    if (this.now() - p.joined < 3) return; // spawn protection
    const absorbed = Math.min(p.armor, dmg * 0.7);
    p.armor -= absorbed;
    p.hp -= dmg - absorbed;
    p.lastHurt = this.now();
    const att = by ? this.players.get(by) : null;
    send(p.ws, { t: 'hurt', hp: Math.max(0, p.hp), ar: p.armor, from: att ? [att.x, att.z] : null, c: cause });
    if (p.hp <= 0) this.kill(p, by, cause);
  }

  kill(p, by, cause) {
    p.alive = false; p.hp = 0; p.deadUntil = this.now() + 6;
    if (p.vehicleId) this._exit(p);
    p.profile.stats.deaths++;
    const fee = Math.min(p.profile.money, G.DEATH_FEE);
    p.profile.money -= fee;
    this.setWanted(p, 0);
    if (p.mission) this.failMission(p, 'You died');
    const killer = by && by !== p.id ? this.players.get(by) : null;
    if (killer) {
      killer.profile.stats.kills++;
      this.addMoney(killer, 300, `Killed ${p.profile.name}`);
    }
    send(p.ws, { t: 'dead', by: killer ? killer.profile.name : null, fee, kind: 'wasted' });
    this.sendProfile(p);
    this.broadcast({ t: 'ev', e: 'kill', k: killer ? killer.profile.name : null, v: p.profile.name, c: cause });
    this.save(p);
    this.sendRoster();
  }

  bust(p) {
    p.alive = false; p.hp = 100; p.deadUntil = this.now() + 5; p.busted = true;
    if (p.vehicleId) this._exit(p);
    const fee = Math.min(p.profile.money, G.BUSTED_FEE);
    p.profile.money -= fee;
    this.setWanted(p, 0);
    if (p.mission) this.failMission(p, 'Busted');
    send(p.ws, { t: 'dead', by: null, fee, kind: 'busted' });
    this.sendProfile(p);
    this.broadcast({ t: 'ev', e: 'note', m: `${p.profile.name} got busted` }, p.id);
    this.save(p);
  }

  respawn(p) {
    const w = this.world;
    let sp;
    if (p.busted && w.policeStation) sp = { x: w.policeStation.x, z: w.policeStation.z, yaw: 0 };
    else {
      // nearest hospital
      let best = null, bd = Infinity;
      for (const s of w.shops) if (s.type === 'hospital') { const d = dist2(s, p); if (d < bd) { bd = d; best = s; } }
      sp = { x: best.x + rnd(-6, 6), z: best.z, yaw: 0 };
    }
    p.busted = false; p.alive = true; p.hp = 100; p.x = sp.x; p.z = sp.z; p.y = 0.2; p.joined = this.now();
    send(p.ws, { t: 'respawn', p: [sp.x, 0.2, sp.z], yaw: sp.yaw, hp: 100, ar: p.armor });
  }

  // ------------------------------------------------------------------ messages
  handle(p, m) {
    p.lastMsg = this.now();
    switch (m.t) {
      case 's': return this.onState(p, m);
      case 'ping': return send(p.ws, { t: 'pong', c: m.c, s: this.now() });
      case 'shot': return this.onShot(p, m);
      case 'hit': return this.onHit(p, m);
      case 'explode': return this.onExplode(p, m);
      case 'enter': return this.onEnter(p, m);
      case 'exit': return this._exit(p, m);
      case 'vdmg': { const v = this.vehicles.get(p.vehicleId); if (v && v.driver === p.id && !v.wreck) { v.hp -= clamp(+m.d || 0, 0, 2000); if (v.hp <= 0) this.wreckVehicle(v, null); } return; }
      case 'pdmg': return this.damagePlayer(p, clamp(+m.d || 0, 0, 500), null, m.c || 'fall');
      case 'runover': return this.onRunover(p, m);
      case 'imp': { const v = this.vehicles.get(m.id); if (v && !v.driver && Array.isArray(m.v)) { v.vx += clamp(+m.v[0] || 0, -30, 30); v.vz += clamp(+m.v[1] || 0, -30, 30); v.yaw += clamp(+m.v[2] || 0, -1, 1); } return; }
      case 'bump': { const t = this.traffic.get(m.id); if (t) { t.bumped = this.now(); t.speed *= 0.3; } return; }
      case 'buy': return this.onBuy(p, m);
      case 'spawnveh': return this.onSpawnVeh(p, m);
      case 'mission': return m.a === 'start' ? this.startMission(p, m.type) : this.failMission(p, 'Mission aborted');
      case 'chat': {
        const text = String(m.m || '').replace(/[<>]/g, '').slice(0, 140).trim();
        if (text) this.broadcast({ t: 'chat', n: p.profile.name, c: p.profile.color, m: text });
        return;
      }
      case 'wanted': if (m.cheat === 'clear') return; return;
      case 'color': if (typeof m.c === 'number') { p.profile.color = m.c; this.sendRoster(); this.save(p); } return;
    }
  }

  onState(p, m) {
    if (!p.alive) return;
    if (Array.isArray(m.p)) {
      const nx = +m.p[0], ny = +m.p[1], nz = +m.p[2];
      if (Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz)) {
        const dt = Math.max(0.03, this.now() - (p.lastState || 0));
        p.speed = Math.hypot(nx - p.x, nz - p.z) / dt;
        p.x = nx; p.y = ny; p.z = nz;
      }
    }
    p.lastState = this.now();
    p.yaw = +m.r || 0; p.anim = m.a | 0; p.weapon = clamp(m.w | 0, 0, WTYPES.length - 1); p.aimPitch = +m.ap || 0;
    if (p.vehicleId && Array.isArray(m.v)) {
      const v = this.vehicles.get(p.vehicleId);
      if (v && v.driver === p.id) {
        const a = m.v.map(Number);
        if (a.every(Number.isFinite)) {
          [v.x, v.y, v.z, v.yaw, v.pitch, v.roll, v.speed, v.steer] = a;
          v.flags = (m.v[8] | 0);
          v.vx = 0; v.vz = 0; v.lastDriven = this.now();
        }
      }
    }
  }

  witnesses(x, z, rPed = 45, rCop = 90) {
    for (const n of this.peds.values()) if (n.state !== 3 && (n.x - x) ** 2 + (n.z - z) ** 2 < rPed * rPed) return true;
    for (const c of this.cops.values()) if ((c.x - x) ** 2 + (c.z - z) ** 2 < rCop * rCop) return true;
    return false;
  }

  onShot(p, m) {
    if (!p.alive) return;
    const wk = WTYPES[m.w | 0]; const wd = G.WEAPONS[wk];
    if (!wd) return;
    if (wk !== 'fist') {
      const ammo = p.profile.weapons[wk];
      if (ammo === undefined || ammo <= 0) return;
      p.profile.weapons[wk] = ammo - 1;
      p.profDirtyAmmo = true;
    }
    p.lastShot = this.now();
    if (!Array.isArray(m.o) || !Array.isArray(m.d)) return;
    const out = { t: 'ev', e: 'shot', id: p.id, o: m.o.map(r2), d: m.d.map((v) => Math.round(v * 1000) / 1000), w: m.w | 0, h: m.h ? m.h.map(r2) : null };
    this.broadcastNear(out, p.x, p.z, 600, p.id);
    if (wk !== 'fist') {
      if (this.witnesses(p.x, p.z)) this.raiseWanted(p, 1, 'Shots fired');
      for (const n of this.peds.values()) if (n.state < 3 && (n.x - p.x) ** 2 + (n.z - p.z) ** 2 < 55 * 55) this.scarePed(n, p.x, p.z);
    }
  }

  onHit(p, m) {
    if (!p.alive) return;
    const wk = m.w === 'car' ? 'car' : WTYPES[m.w | 0];
    let maxD;
    if (wk === 'car') maxD = 160;
    else { const wd = G.WEAPONS[wk]; if (!wd) return; maxD = wd.dmg * wd.pellets * (m.hs ? 2.2 : 1.05); }
    const dmg = clamp(+m.dmg || 0, 0, maxD);
    const range = wk === 'car' ? 30 : (G.WEAPONS[wk].range + 25);
    const inRange = (o) => (o.x - p.x) ** 2 + (o.z - p.z) ** 2 < range * range * 1.2;
    switch (m.k) {
      case 'p': {
        const t = this.players.get(m.id);
        if (t && t !== p && t.alive && inRange(t)) this.damagePlayer(t, dmg, p.id, wk);
        return;
      }
      case 'n': {
        const n = this.peds.get(m.id);
        if (!n || n.state === 3 || !inRange(n)) return;
        n.hp -= dmg;
        if (n.hp <= 0) this.killPed(n, p);
        else this.scarePed(n, p.x, p.z);
        return;
      }
      case 'v': {
        const v = this.vehicles.get(m.id);
        if (!v || v.wreck || !inRange(v)) return;
        v.hp -= dmg * (wk === 'car' ? 0.5 : 1.2);
        if (v.driver && v.driver !== p.id) {
          const d = this.players.get(v.driver);
          if (d && wk !== 'car' && Math.random() < 0.25) this.damagePlayer(d, dmg * 0.4, p.id, wk);
        }
        if (v.hp <= 0) this.wreckVehicle(v, p.id);
        return;
      }
      case 't': {
        const t = this.traffic.get(m.id);
        if (!t || !inRange(t)) return;
        t.hp -= dmg * (wk === 'car' ? 0.4 : 1.2);
        t.panic = this.now() + 8;
        if (t.hp <= 0) {
          this.traffic.delete(t.id);
          const v = this.makeVehicle(t.type, t.x, 0, t.z, t.yaw, { color: t.color });
          this.wreckVehicle(v, p.id);
          if (wk !== 'car') this.raiseWanted(p, 2, 'Vehicle destroyed');
        }
        return;
      }
      case 'c': {
        const c = this.cops.get(m.id);
        if (!c || !inRange(c)) return;
        c.hp -= dmg * (c.kind === 1 ? 1 : 1.1);
        this.raiseWanted(p, 3, 'Attacking police');
        p.lastSeen = this.now();
        if (c.hp <= 0) this.killCop(c, p);
        return;
      }
    }
  }

  onExplode(p, m) {
    if (!Array.isArray(m.p) || !p.alive) return;
    const [x, y, z] = m.p.map(Number);
    if (![x, y, z].every(Number.isFinite)) return;
    if ((x - p.x) ** 2 + (z - p.z) ** 2 > 420 * 420) return;
    if (this.now() - p.lastShot > 12) return;
    this.broadcast({ t: 'ev', e: 'boom', p: [r2(x), r2(y), r2(z)], s: 1 });
    this.explosion(x, y, z, 9, 160, p.id, null);
    if (this.witnesses(x, z, 80, 150)) this.raiseWanted(p, 3, 'Explosion');
  }

  explosion(x, y, z, radius, power, by, skipVid) {
    const attacker = by ? this.players.get(by) : null;
    const f = (o) => {
      const d = Math.hypot(o.x - x, (o.y ?? 0) - y, o.z - z);
      return d < radius ? 1 - d / radius : 0;
    };
    for (const p of this.players.values()) {
      const k = f(p); if (k > 0) this.damagePlayer(p, power * k * 1.1, by, 'boom');
    }
    for (const n of this.peds.values()) if (n.state !== 3) {
      const k = f({ x: n.x, y: 0.9, z: n.z });
      if (k > 0) this.killPed(n, attacker, true); else if (Math.hypot(n.x - x, n.z - z) < 60) this.scarePed(n, x, z);
    }
    for (const v of this.vehicles.values()) if (v.id !== skipVid && !v.wreck) {
      const k = f(v); if (k > 0) { v.hp -= power * 9 * k; v.vx += (v.x - x) * k * 3; v.vz += (v.z - z) * k * 3; if (v.hp <= 0) this.wreckVehicle(v, by); }
    }
    for (const t of [...this.traffic.values()]) {
      const k = f({ x: t.x, y: 0.5, z: t.z });
      if (k > 0.15) {
        this.traffic.delete(t.id);
        const v = this.makeVehicle(t.type, t.x, 0, t.z, t.yaw, { color: t.color });
        this.wreckVehicle(v, by);
      }
    }
    for (const c of this.cops.values()) {
      const k = f(c); if (k > 0) { c.hp -= power * 8 * k; if (c.hp <= 0) this.killCop(c, attacker); }
    }
  }

  onRunover(p, m) {
    const n = this.peds.get(m.id);
    if (!n || n.state === 3) return;
    if ((n.x - p.x) ** 2 + (n.z - p.z) ** 2 > 20 * 20) return;
    this.killPed(n, p);
  }

  scarePed(n, x, z) {
    if (n.state === 3) return;
    n.state = 2; n.fleeUntil = this.now() + rnd(7, 12);
    // choose direction along loop that increases distance
    const loop = n.loop; const ahead = this.world.loopPoint(loop, n.s + n.dir * 3);
    const dNow = (n.x - x) ** 2 + (n.z - z) ** 2, dAhead = (ahead.x - x) ** 2 + (ahead.z - z) ** 2;
    if (dAhead < dNow) n.dir = -n.dir;
  }

  killPed(n, p, quiet) {
    if (n.state === 3) return;
    n.state = 3; n.deadAt = this.now(); n.hp = 0;
    this.broadcastNear({ t: 'ev', e: 'pedkill', id: n.id }, n.x, n.z, 500);
    if (!p) return;
    if (n.target && p.mission && p.mission.pedId === n.id) { this.completeMission(p); return; }
    const cash = Math.round(rnd(8, 60));
    this.addMoney(p, cash, 'Dropped cash');
    if (!quiet || this.witnesses(n.x, n.z)) this.raiseWanted(p, 2, 'Murder');
    for (const o of this.peds.values()) if (o.state < 3 && (o.x - n.x) ** 2 + (o.z - n.z) ** 2 < 50 * 50) this.scarePed(o, n.x, n.z);
  }

  killCop(c, p) {
    if (c.dead) return;
    c.dead = true;
    this.cops.delete(c.id);
    this.broadcast({ t: 'ev', e: 'boom', p: [r2(c.x), r2(c.y + 1), r2(c.z)], s: c.kind ? 1.6 : 1.2 });
    if (p) {
      p.profile.stats.copsKilled++;
      this.setWanted(p, Math.min(5, Math.max(3, p.wanted + 1)), 'Cop killer');
      p.lastSeen = this.now();
      this.addMoney(p, 100, 'Police down');
    }
  }

  onEnter(p, m) {
    if (!p.alive || p.vehicleId) return;
    if (m.k === 't') {
      const t = this.traffic.get(m.id);
      if (!t || (t.x - p.x) ** 2 + (t.z - p.z) ** 2 > 64) return send(p.ws, { t: 'enterFail' });
      this.traffic.delete(t.id);
      const v = this.makeVehicle(t.type, t.x, 0, t.z, t.yaw, { color: t.color });
      v.speed = 0;
      // eject driver as a fleeing ped
      const blk = this.world.blocks.reduce((b, c) => (dist2(this._blkC(c), t) < dist2(this._blkC(b), t) ? c : b));
      const n = this._makePed(blk);
      if (n) { n.x = t.x + Math.cos(t.yaw) * 2; n.z = t.z - Math.sin(t.yaw) * 2; n.freeRoam = 2.5; this.scarePed(n, p.x, p.z); }
      for (const c of this.cops.values()) if ((c.x - p.x) ** 2 + (c.z - p.z) ** 2 < 70 * 70) { this.raiseWanted(p, 1, 'Grand theft auto'); break; }
      return this._enter(p, v);
    }
    const v = this.vehicles.get(m.id);
    if (!v || v.wreck || v.driver) return send(p.ws, { t: 'enterFail' });
    const range = G.VEHICLES[v.type].cls === 'heli' ? 9 : G.VEHICLES[v.type].cls === 'boat' ? 9 : 7;
    if ((v.x - p.x) ** 2 + (v.z - p.z) ** 2 > range * range) return send(p.ws, { t: 'enterFail' });
    if (v.owner && v.owner !== p.id && v.personal) {
      const o = this.players.get(v.owner);
      if (o) this.note(o, `${p.profile.name} stole your ${G.VEHICLES[v.type].name}!`, 'warn');
    }
    this._enter(p, v);
  }
  _blkC(b) { return { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 }; }

  _enter(p, v) {
    v.driver = p.id; p.vehicleId = v.id; v.ambient = false; v.lastDriven = this.now();
    send(p.ws, { t: 'entered', v: this.encVehicle(v), hp: v.hp, s: this.now() });
    if (p.mission) this.missionVehicleCheck(p);
  }

  _exit(p) {
    const v = this.vehicles.get(p.vehicleId);
    if (v && v.driver === p.id) { v.driver = null; v.vx = Math.sin(v.yaw) * v.speed * 0.6; v.vz = Math.cos(v.yaw) * v.speed * 0.6; v.speed = 0; }
    p.vehicleId = null;
    send(p.ws, { t: 'exited' });
  }

  nearShop(p, type, r = 14) {
    return this.world.shops.find((s) => s.type === type && (s.x - p.x) ** 2 + (s.z - p.z) ** 2 < r * r);
  }

  onBuy(p, m) {
    const item = String(m.item || '');
    const prof = p.profile;
    const fail = (why) => this.note(p, why, 'warn');
    if (!p.alive) return;
    if (item.startsWith('w:') || item.startsWith('a:') || item === 'armor') {
      if (!this.nearShop(p, 'gun')) return fail('You need to be at a gun store.');
      if (item === 'armor') {
        if (p.armor >= 100) return fail('Armor already full.');
        if (prof.money < G.ARMOR_PRICE) return fail('Not enough money.');
        p.armor = 100; this.addMoney(p, -G.ARMOR_PRICE, 'Body armor');
        send(p.ws, { t: 'hurt', hp: p.hp, ar: p.armor });
        return;
      }
      const wk = item.slice(2); const wd = G.WEAPONS[wk];
      if (!wd || wk === 'fist') return;
      if (item.startsWith('w:')) {
        if (prof.weapons[wk] !== undefined) return fail('You already own that weapon.');
        if (prof.money < wd.price) return fail('Not enough money.');
        prof.weapons[wk] = wd.ammoPack;
        return this.addMoney(p, -wd.price, `Bought ${wd.name}`);
      }
      if (prof.weapons[wk] === undefined) return fail('Buy the weapon first.');
      if (prof.money < wd.ammoPrice) return fail('Not enough money.');
      prof.weapons[wk] += wd.ammoPack;
      return this.addMoney(p, -wd.ammoPrice, `${wd.name} ammo`);
    }
    if (item.startsWith('veh:')) {
      if (!this.nearShop(p, 'cars')) return fail('You need to be at Empire Motors.');
      const vt = item.slice(4);
      if (!G.BUYABLE_VEHICLES.includes(vt)) return;
      if (prof.owned.includes(vt)) return fail('You already own one. Call it from your phone.');
      const price = G.VEHICLES[vt].price;
      if (prof.money < price) return fail('Not enough money.');
      prof.owned.push(vt);
      this.addMoney(p, -price, `Bought ${G.VEHICLES[vt].name}`);
      this.note(p, 'Delivered to your phone garage (press P).', 'good');
      return;
    }
    if (item === 'heal') {
      if (!this.nearShop(p, 'hospital')) return fail('You need to be at a hospital.');
      if (p.hp >= 100) return fail('You are already healthy.');
      if (prof.money < G.HEAL_PRICE) return fail('Not enough money.');
      p.hp = 100; this.addMoney(p, -G.HEAL_PRICE, 'Treatment');
      send(p.ws, { t: 'hurt', hp: p.hp, ar: p.armor });
      return;
    }
    if (item === 'repair') {
      const v = this.vehicles.get(p.vehicleId);
      if (!v) return fail('Drive in with a vehicle.');
      if (!this.nearShop(p, 'spray', 16)) return fail('You need to be at Spray & Repair.');
      if (prof.money < G.REPAIR_PRICE) return fail('Not enough money.');
      for (const c of this.cops.values()) if (c.target === p.id && (c.x - p.x) ** 2 + (c.z - p.z) ** 2 < 45 * 45) return fail('The cops are watching. Lose them first.');
      v.hp = v.maxHp; v.color = pick(G.CAR_COLORS);
      this.addMoney(p, -G.REPAIR_PRICE, 'Respray');
      if (p.wanted) { this.setWanted(p, 0, 'New paint, new you'); }
      send(p.ws, { t: 'repaired', hp: v.hp, color: v.color });
    }
  }

  onSpawnVeh(p, m) {
    const vt = String(m.type || '');
    if (!p.alive || !p.profile.owned.includes(vt)) return;
    if (p.vehicleId) return this.note(p, 'Get out of your current vehicle first.', 'warn');
    if (p.lastCall && this.now() - p.lastCall < 8) return this.note(p, 'Wait a moment before calling another vehicle.', 'warn');
    p.lastCall = this.now();
    // remove previous personal vehicle if unoccupied
    for (const v of [...this.vehicles.values()]) if (v.owner === p.id && v.personal && !v.driver) this.vehicles.delete(v.id);
    const w = this.world; const cls = G.VEHICLES[vt].cls;
    let pos = null;
    if (cls === 'boat') {
      for (let k = 0; k < 400 && !pos; k++) {
        const a = Math.random() * Math.PI * 2, d = 20 + k * 1.2;
        const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
        if (w.isWater(x, z) && w.isWater(x + 6, z) && w.isWater(x - 6, z) && w.isWater(x, z + 6) && w.isWater(x, z - 6)) pos = { x, y: WATER_Y, z, yaw: a };
      }
    } else if (cls === 'heli') {
      // nearest intersection (open sky) or pier pad
      let best = null, bd = Infinity;
      for (const n of w.nodes) { const d = dist2(n, p); if (d < bd && n.edges.length) { bd = d; best = n; } }
      pos = { x: best.x, y: 0, z: best.z, yaw: 0 };
    } else {
      // nearest road lane point
      let best = null, bd = Infinity;
      for (const s of w.parking) { const d = dist2(s, p); if (d < bd && d > 9) { bd = d; best = s; } }
      pos = { x: best.x, y: 0, z: best.z, yaw: best.yaw };
    }
    if (!pos) return this.note(p, 'Could not find a spot nearby.', 'warn');
    const v = this.makeVehicle(vt, pos.x, pos.y, pos.z, pos.yaw, { owner: p.id, personal: true, color: p.profile.color });
    send(p.ws, { t: 'ev', e: 'note', m: `Your ${G.VEHICLES[vt].name} is waiting nearby.` });
    send(p.ws, { t: 'blip', x: v.x, z: v.z, id: v.id });
  }

  // ------------------------------------------------------------------ missions
  startMission(p, type) {
    if (!G.MISSIONS[type] || !p.alive) return;
    if (p.mission) this.failMission(p, 'Previous job abandoned', true);
    const w = this.world; const now = this.now();
    const m = { type, name: G.MISSIONS[type].name, stage: 0, idx: 0, points: [], deadline: 0, reward: 0, vid: null, pedId: null, text: '' };
    const farSidewalk = (from, dmin, dmax) => {
      for (let k = 0; k < 200; k++) {
        const s = w.randomSidewalkPoint(); const d = Math.sqrt(dist2(s, from));
        if (d >= dmin && d <= dmax) return s;
      }
      return w.randomSidewalkPoint();
    };
    if (type === 'courier') {
      const a = farSidewalk(p, 120, 380), b = farSidewalk(a, 300, 750);
      m.points = [{ x: a.x, y: 0, z: a.z, r: 4 }, { x: b.x, y: 0, z: b.z, r: 5 }];
      m.reward = Math.round(700 + Math.sqrt(dist2(a, b)) * 3);
      m.text = 'Pick up the package';
      m.deadline = now + 150;
    } else if (type === 'delivery') {
      let s = null;
      for (let k = 0; k < 100; k++) { const c = pick(w.parking); const d = Math.sqrt(dist2(c, p)); if (d > 140 && d < 450) { s = c; break; } }
      s = s || pick(w.parking);
      const v = this.makeVehicle(pick(['sports', 'muscle', 'super', 'sports']), s.x, 0, s.z, s.yaw, { mission: p.id });
      m.vid = v.id;
      const pier = pick(w.piers); const east = pier.x0 >= ISLAND.x1 - 1;
      const dx = east ? pier.x0 + 10 : pier.x1 - 10;
      m.points = [{ x: v.x, y: 0, z: v.z, r: 6 }, { x: dx, y: 0.3, z: (pier.z0 + pier.z1) / 2, r: 8 }];
      m.reward = 3200; m.text = 'Steal the marked car'; m.deadline = now + 300;
    } else if (type === 'hit') {
      let blk = null;
      for (let k = 0; k < 100; k++) { const b = pick(w.blocks); const d = Math.sqrt(dist2(this._blkC(b), p)); if (d > 200 && d < 550) { blk = b; break; } }
      const n = this._makePed(blk || pick(w.blocks), true);
      n.hp = 160; n.target = true; m.pedId = n.id;
      m.points = [{ x: n.x, y: 0, z: n.z, r: 0 }];
      m.reward = 3500; m.text = 'Eliminate the target'; m.deadline = now + 300;
    } else if (type === 'race') {
      let n = w.nearestNode(p.x, p.z), prev = null; const pts = [];
      for (let k = 0; k < 9; k++) {
        const opts = n.edges.filter((e) => e !== prev?.id);
        const nx = w.nodes[pick(opts.length ? opts : n.edges)];
        // skip straight through 1-2 nodes for longer legs
        prev = n; n = nx;
        if (k % 1 === 0) pts.push({ x: n.x, y: 0, z: n.z, r: 11 });
      }
      m.points = pts; m.reward = 2200; m.text = 'Get in a car or bike'; m.need = 'land';
      let d = 0; for (let k = 1; k < pts.length; k++) d += Math.sqrt(dist2(pts[k], pts[k - 1]));
      m.duration = d / 17 + 25;
    } else if (type === 'heli') {
      const tall = w.buildings.filter((b) => b.h > 70);
      let cur = p; const pts = [];
      const used = new Set();
      for (let k = 0; k < 7; k++) {
        let best = null, bd = Infinity;
        for (const b of tall) {
          if (used.has(b.id)) continue;
          const c = { x: (b.x0 + b.x1) / 2, z: (b.z0 + b.z1) / 2 };
          const d = Math.sqrt(dist2(c, cur));
          if (d > 120 && d < bd) { bd = d; best = b; }
        }
        if (!best) break;
        used.add(best.id);
        const c = { x: (best.x0 + best.x1) / 2, y: best.h + (best.spire ? best.spire.y1 - best.spire.y0 : 0) + 22, z: (best.z0 + best.z1) / 2, r: 16 };
        pts.push(c); cur = c;
      }
      m.points = pts; m.reward = 3800; m.text = 'Get in a helicopter'; m.need = 'heli';
      m.duration = 150;
    } else if (type === 'boat') {
      const X = ISLAND.x1 + 110;
      const ring = [
        { x: X, z: -300 }, { x: X + 40, z: 200 }, { x: STATUE.x + 140, z: STATUE.z }, { x: STATUE.x - 140, z: STATUE.z + 60 },
        { x: -X, z: 420 }, { x: -X - 30, z: -100 }, { x: -X, z: -620 }, { x: 0, z: ISLAND.z0 - 130 },
      ];
      const dir = Math.random() < 0.5 ? 1 : -1;
      // start near the closest ring point
      let si = 0, bd = Infinity; ring.forEach((q, i) => { const d = dist2(q, p); if (d < bd) { bd = d; si = i; } });
      const pts = [];
      for (let k = 0; k < ring.length; k++) { const q = ring[(si + k * dir + ring.length * 2) % ring.length]; pts.push({ x: q.x, y: WATER_Y, z: q.z, r: 18 }); }
      m.points = pts; m.reward = 3000; m.text = 'Get in a boat'; m.need = 'boat';
      m.duration = 210;
    }
    p.mission = m;
    if (m.need) this.missionVehicleCheck(p);
    this.sendMission(p);
    this.note(p, `${m.name} started.`, 'good');
  }

  missionVehicleCheck(p) {
    const m = p.mission; if (!m || !m.need || m.stage !== 0) return;
    const v = this.vehicles.get(p.vehicleId); if (!v) return;
    const cls = G.VEHICLES[v.type].cls;
    const ok = (m.need === 'land' && (cls === 'car' || cls === 'bike')) || cls === m.need;
    if (!ok) return;
    m.stage = 1; m.idx = 0; m.deadline = this.now() + m.duration;
    m.text = m.type === 'race' ? 'Hit the checkpoints' : m.type === 'heli' ? 'Fly through the checkpoints' : 'Hit the buoys';
    this.sendMission(p);
  }

  sendMission(p) {
    const m = p.mission;
    send(p.ws, { t: 'mission', m: m ? { type: m.type, name: m.name, stage: m.stage, idx: m.idx, points: m.points, deadline: m.deadline, vid: m.vid, pedId: m.pedId, text: m.text, need: m.need || null } : null });
  }

  failMission(p, why, silent) {
    const m = p.mission; if (!m) return;
    if (m.vid) { const v = this.vehicles.get(m.vid); if (v) { v.mission = null; v.ambient = true; } }
    if (m.pedId) { const n = this.peds.get(m.pedId); if (n) { n.target = false; } }
    p.mission = null;
    this.sendMission(p);
    if (!silent) send(p.ws, { t: 'ev', e: 'mfail', m: why });
  }

  completeMission(p, bonusMul = 1) {
    const m = p.mission; if (!m) return;
    const reward = Math.round(m.reward * bonusMul);
    p.mission = null;
    if (m.vid) { const v = this.vehicles.get(m.vid); if (v) { if (v.driver === p.id) this._exit(p); this.vehicles.delete(v.id); } }
    p.profile.stats.missions++;
    this.sendMission(p);
    this.addMoney(p, reward, `${m.name} complete`);
    send(p.ws, { t: 'ev', e: 'mpass', m: m.name, a: reward });
  }

  tickMission(p) {
    const m = p.mission; if (!m || !p.alive) return;
    const now = this.now();
    if (m.deadline && now > m.deadline) return this.failMission(p, 'Out of time');
    const near = (pt) => {
      const d2 = (p.x - pt.x) ** 2 + (p.z - pt.z) ** 2;
      return d2 < pt.r * pt.r && Math.abs(p.y - pt.y) < Math.max(6, pt.r);
    };
    if (m.type === 'courier') {
      if (m.stage === 0 && near(m.points[0])) {
        m.stage = 1; m.text = 'Deliver the package'; m.deadline = now + 40 + Math.sqrt(dist2(m.points[0], m.points[1])) / 11;
        this.sendMission(p);
      } else if (m.stage === 1 && near(m.points[1])) this.completeMission(p);
    } else if (m.type === 'delivery') {
      const v = this.vehicles.get(m.vid);
      if (!v || v.wreck) return this.failMission(p, 'The car was destroyed');
      m.points[0].x = v.x; m.points[0].z = v.z;
      if (m.stage === 0 && v.driver === p.id) { m.stage = 1; m.text = 'Deliver the car to the docks'; this.sendMission(p); }
      else if (m.stage === 1) {
        if (v.driver !== p.id) { m.stage = 0; m.text = 'Get back in the car'; this.sendMission(p); }
        else if ((v.x - m.points[1].x) ** 2 + (v.z - m.points[1].z) ** 2 < m.points[1].r ** 2) this.completeMission(p, Math.max(0.35, v.hp / v.maxHp));
      }
    } else if (m.type === 'hit') {
      const n = this.peds.get(m.pedId);
      if (!n) return this.failMission(p, 'The target got away');
      if (n.state === 3) return;
      m.points[0].x = n.x; m.points[0].z = n.z;
      if ((p.x - n.x) ** 2 + (p.z - n.z) ** 2 < 32 * 32 && n.state !== 2) this.scarePed(n, p.x, p.z);
    } else if (m.stage === 1) {
      const v = this.vehicles.get(p.vehicleId);
      if (!v) return;
      const pt = m.points[m.idx];
      const d3 = (p.x - pt.x) ** 2 + (p.z - pt.z) ** 2 + (m.type === 'heli' ? (p.y - pt.y) ** 2 : 0);
      if (d3 < pt.r * pt.r) {
        m.idx++;
        if (m.idx >= m.points.length) this.completeMission(p, 1 + Math.max(0, (m.deadline - now) / m.duration));
        else { send(p.ws, { t: 'ev', e: 'cp' }); this.sendMission(p); }
      }
    }
  }

  // ------------------------------------------------------------------ traffic
  _laneGeom(from, to, kind) {
    const A = this.world.nodes[from], B = this.world.nodes[to];
    const len = Math.hypot(B.x - A.x, B.z - A.z);
    const dx = (B.x - A.x) / len, dz = (B.z - A.z) / len;
    const rx = -dz, rz = dx; const off = laneOffset(kind), trim = edgeTrim(kind);
    return { sx: A.x + dx * trim + rx * off, sz: A.z + dz * trim + rz * off, ex: B.x - dx * trim + rx * off, ez: B.z - dz * trim + rz * off, dx, dz, L: len - 2 * trim, kind };
  }

  _edgeKind(a, b) { return this.world.nodes[a].i === this.world.nodes[b].i ? 'ave' : 'st'; }

  _spawnTraffic(nearPlayer) {
    const w = this.world;
    for (let tries = 0; tries < 30; tries++) {
      const e = pick(w.edges);
      let [a, b] = e; if (Math.random() < 0.5) [a, b] = [b, a];
      const g = this._laneGeom(a, b, e[2]);
      const s = Math.random() * g.L * 0.8;
      const x = g.sx + g.dx * s, z = g.sz + g.dz * s;
      if (nearPlayer) {
        const d = Math.sqrt(dist2({ x, z }, nearPlayer));
        if (d < 90 || d > 380) continue;
      }
      let clash = false;
      for (const t of this.traffic.values()) if ((t.x - x) ** 2 + (t.z - z) ** 2 < 144) { clash = true; break; }
      if (clash) continue;
      const type = pick(TRAFFIC_TYPES);
      const t = {
        id: this.id(), type, color: type === 'taxi' ? 0xf2b705 : pick(G.CAR_COLORS), from: a, to: b, g, s, phase: 0, turn: null,
        speed: 6, cruise: (e[2] === 'ave' ? rnd(12, 16) : rnd(9, 12.5)) * (type === 'truck' ? 0.8 : 1), x, z, yaw: Math.atan2(g.dx, g.dz),
        hp: G.VEHICLES[type].hp * 0.8, stuck: 0, honk: 0, brake: 0,
      };
      this.traffic.set(t.id, t);
      return t;
    }
  }

  _chooseNext(t) {
    const w = this.world; const n = w.nodes[t.to];
    let opts = n.edges.filter((e) => e !== t.from);
    if (!opts.length) opts = n.edges;
    // prefer straight
    const straight = opts.find((e) => { const g = this._laneGeom(t.to, e, this._edgeKind(t.to, e)); return g.dx * t.g.dx + g.dz * t.g.dz > 0.9; });
    const nxt = straight !== undefined && Math.random() < 0.55 ? straight : pick(opts);
    return { from: t.to, to: nxt, g: this._laneGeom(t.to, nxt, this._edgeKind(t.to, nxt)) };
  }

  _beginTurn(t) {
    const nx = t.next || this._chooseNext(t);
    t.next = null;
    const p0 = { x: t.g.ex, z: t.g.ez }, p2 = { x: nx.g.sx, z: nx.g.sz };
    const dot = t.g.dx * nx.g.dx + t.g.dz * nx.g.dz;
    let p1;
    if (dot > 0.9) p1 = { x: (p0.x + p2.x) / 2, z: (p0.z + p2.z) / 2 };
    else if (dot < -0.9) { // U-turn
      const n = this.world.nodes[t.to]; p1 = { x: n.x + t.g.dx * 8, z: n.z + t.g.dz * 8 };
    } else if (Math.abs(t.g.dx) > 0.5) p1 = { x: p2.x, z: p0.z };
    else p1 = { x: p0.x, z: p2.z };
    let len = 0, px = p0.x, pz = p0.z;
    for (let k = 1; k <= 10; k++) {
      const u = k / 10; const q = bez(p0, p1, p2, u);
      len += Math.hypot(q.x - px, q.z - pz); px = q.x; pz = q.z;
    }
    t.turn = { p0, p1, p2, len, u: 0, straight: dot > 0.9, nx };
    t.phase = 1;
  }

  _obstacleAhead(t, fx, fz, look) {
    // returns forward distance to nearest obstacle in lane cone, and whether it's a player
    let best = look, isPlayer = false;
    const rx = -fz, rz = fx;
    const test = (x, z, lat, pl) => {
      const dx = x - t.x, dz = z - t.z;
      const f = dx * fx + dz * fz;
      if (f <= 0.5 || f >= best) return;
      const l = Math.abs(dx * rx + dz * rz);
      if (l < lat) { best = f; isPlayer = pl; }
    };
    for (const o of this.traffic.values()) {
      if (o === t) continue;
      if ((o.x - t.x) ** 2 + (o.z - t.z) ** 2 > look * look) continue;
      // ignore oncoming / crossing cars that are already past us when we're turning
      const hd = Math.abs(angleDiff(t.yaw, o.yaw));
      if (t.phase === 1 && hd > 1.2) continue;
      if (hd > 2.6) continue; // oncoming lane
      test(o.x, o.z, 2.3, false);
    }
    for (const p of this.players.values()) if (p.alive) test(p.x, p.z, p.vehicleId ? 2.6 : 1.8, true);
    for (const v of this.vehicles.values()) if (!v.driver && Math.abs(v.y) < 3) test(v.x, v.z, 2.4, false);
    for (const n of this.peds.values()) if (n.state !== 3 && n.onRoad) test(n.x, n.z, 1.6, false);
    for (const c of this.cops.values()) if (c.kind === 0) test(c.x, c.z, 2.4, false);
    return { d: best, isPlayer };
  }

  _tickTraffic(t, dt, light) {
    const now = this.now();
    let desired = t.cruise;
    if (t.panic && now < t.panic) desired *= 1.6;
    const fx = t.phase === 0 ? t.g.dx : Math.sin(t.yaw), fz = t.phase === 0 ? t.g.dz : Math.cos(t.yaw);
    const stopAt = (d) => Math.sqrt(Math.max(0, 2 * 6 * Math.max(0, d)));
    if (t.bumped && now - t.bumped < 2.5) desired = 0;
    if (t.phase === 0) {
      const toEnd = t.g.L - t.s;
      const ph = t.g.kind === 'ave' ? light.ns : light.ew;
      if (toEnd < 30) {
        if (!t.next) t.next = this._chooseNext(t);
        const turning = t.next.g.dx * t.g.dx + t.next.g.dz * t.g.dz < 0.9;
        if (turning) desired = Math.min(desired, 7 + toEnd * 0.4);
        if (ph === 'r' || (ph === 'y' && toEnd > t.speed * 1.1 + 2)) desired = Math.min(desired, stopAt(toEnd - 0.5));
        // don't enter a blocked lane
        for (const o of this.traffic.values()) {
          if (o !== t && o.phase === 0 && o.from === t.next.from && o.to === t.next.to && o.s < 9) { desired = Math.min(desired, stopAt(toEnd - 0.5)); break; }
        }
      }
    } else if (!t.turn.straight) desired = Math.min(desired, 7.5);
    const ob = this._obstacleAhead(t, fx, fz, 12 + t.speed * 1.4);
    if (ob.d < 12 + t.speed * 1.4) desired = Math.min(desired, stopAt(ob.d - 7));
    if (ob.isPlayer && t.speed < 0.5 && ob.d < 12) {
      t.honk += dt;
      if (t.honk > 2.2) { t.honk = -4 - Math.random() * 4; this.broadcastNear({ t: 'ev', e: 'honk', id: t.id }, t.x, t.z, 150); }
    } else if (t.honk > 0) t.honk = 0;
    const acc = desired > t.speed ? 3.2 : 9;
    t.brake = desired < t.speed - 0.5 ? 1 : 0;
    t.speed += clamp(desired - t.speed, -acc * dt, acc * dt);
    if (t.speed < 0.2 && desired < 0.5) t.stuck += dt; else t.stuck = Math.max(0, t.stuck - dt);
    if (t.phase === 0) {
      t.s += t.speed * dt;
      if (t.s >= t.g.L) { t.s = t.g.L; this._beginTurn(t); }
      else { t.x = t.g.sx + t.g.dx * t.s; t.z = t.g.sz + t.g.dz * t.s; t.yaw = Math.atan2(t.g.dx, t.g.dz); }
    }
    if (t.phase === 1) {
      const tr = t.turn;
      tr.u += (t.speed * dt) / tr.len;
      if (tr.u >= 1) {
        t.from = tr.nx.from; t.to = tr.nx.to; t.g = tr.nx.g; t.s = 0; t.phase = 0; t.turn = null;
        t.x = t.g.sx; t.z = t.g.sz; t.yaw = Math.atan2(t.g.dx, t.g.dz);
      } else {
        const q = bez(tr.p0, tr.p1, tr.p2, tr.u), d = bezD(tr.p0, tr.p1, tr.p2, tr.u);
        t.x = q.x; t.z = q.z; t.yaw = Math.atan2(d.x, d.z);
      }
    }
  }

  // ------------------------------------------------------------------ peds
  _makePed(blk, target = false) {
    if (!blk) return null;
    const loop = blk.loop; const s = Math.random() * loop.len; const pt = this.world.loopPoint(loop, s);
    const n = {
      id: this.id(), loop, s, dir: Math.random() < 0.5 ? 1 : -1, x: pt.x, z: pt.z, yaw: pt.yaw, state: 0,
      speed: rnd(1.1, 1.6), seed: Math.floor(Math.random() * 1e6), hp: 60, idleT: 0, fleeUntil: 0, target,
      lateral: rnd(-1.1, 1.1),
    };
    this.peds.set(n.id, n);
    return n;
  }

  _tickPed(n, dt) {
    const now = this.now();
    if (n.state === 3) { if (now - n.deadAt > 25) this.peds.delete(n.id); return; }
    if (n.freeRoam > 0) {
      // ejected driver: walk back toward the loop
      n.freeRoam -= dt;
      const pt = this.world.loopPoint(n.loop, n.s);
      const dx = pt.x - n.x, dz = pt.z - n.z, d = Math.hypot(dx, dz);
      if (d > 0.5) { n.x += dx / d * 4 * dt; n.z += dz / d * 4 * dt; n.yaw = Math.atan2(dx, dz); }
      n.onRoad = this.world.isRoad(n.x, n.z);
      return;
    }
    let sp = n.speed;
    if (n.state === 2) { sp = n.target ? 4.6 : 4.4; if (now > n.fleeUntil && !n.target) n.state = 0; }
    else if (n.state === 1) { sp = 0; n.idleT -= dt; if (n.idleT <= 0) n.state = 0; }
    else if (Math.random() < dt * 0.02) { n.state = 1; n.idleT = rnd(2, 7); }
    else if (Math.random() < dt * 0.01) n.dir = -n.dir;
    n.s += n.dir * sp * dt;
    const pt = this.world.loopPoint(n.loop, n.s);
    // lateral offset across sidewalk
    const yaw = n.dir > 0 ? pt.yaw : pt.yaw + Math.PI;
    const ox = Math.cos(pt.yaw) * n.lateral, oz = -Math.sin(pt.yaw) * n.lateral;
    n.x = pt.x + ox; n.z = pt.z + oz; n.yaw = yaw; n.curSpeed = sp;
    n.onRoad = false;
  }

  // ------------------------------------------------------------------ police
  _spawnCop(p, kind) {
    const w = this.world;
    let node = null;
    for (let k = 0; k < 60; k++) {
      const n = pick(w.nodes); if (!n.edges.length) continue;
      const d = Math.sqrt(dist2(n, p));
      if (d > 140 && d < 280) { node = n; break; }
    }
    if (!node) node = w.nearestNode(p.x + 200, p.z);
    const c = {
      id: this.id(), kind, target: p.id, x: node.x, y: kind ? 60 : 0, z: node.z, yaw: Math.atan2(p.x - node.x, p.z - node.z),
      speed: kind ? 20 : 10, hp: kind ? 1400 : 900, path: null, pathT: 0, shootCd: 2, orbit: Math.random() * 6.28, leave: false, born: this.now(),
    };
    this.cops.set(c.id, c);
  }

  _tickCop(c, dt) {
    const w = this.world; const now = this.now();
    const p = this.players.get(c.target);
    if (!p || !p.alive || p.wanted === 0) c.leave = true;
    if (c.leave) {
      c.leaveT = (c.leaveT || 0) + dt;
      if (c.leaveT > 6 || this._minPlayerDist2(c.x, c.z) > 300 * 300) { this.cops.delete(c.id); return; }
    }
    const tx = p ? p.x : c.x + Math.sin(c.yaw) * 50, tz = p ? p.z : c.z + Math.cos(c.yaw) * 50, ty = p ? p.y : 0;
    const dxT = tx - c.x, dzT = tz - c.z, dist = Math.hypot(dxT, dzT);
    const dist3 = Math.hypot(dxT, dzT, ty - c.y);
    let gx = tx, gz = tz, desired;
    if (c.kind === 1) {
      // helicopter: orbit above target
      c.orbit += dt * 0.35;
      if (c.leave) { gx = c.x + Math.sin(c.yaw) * 100; gz = c.z + Math.cos(c.yaw) * 100; }
      else { gx = tx + Math.cos(c.orbit) * 38; gz = tz + Math.sin(c.orbit) * 38; }
      const gy = Math.max(w.groundHeight(c.x, c.z) + 25, ty + 32, 45);
      c.y += clamp(gy - c.y, -8 * dt, 8 * dt);
      const dx = gx - c.x, dz = gz - c.z, d = Math.hypot(dx, dz);
      const sp = Math.min(36, d * 0.8);
      if (d > 0.5) { c.x += dx / d * sp * dt; c.z += dz / d * sp * dt; }
      const face = Math.atan2(dxT, dzT);
      c.yaw += clamp(angleDiff(c.yaw, face), -1.5 * dt, 1.5 * dt);
      c.speed = sp;
    } else {
      if (!c.leave && dist > 48) {
        c.pathT -= dt;
        if (!c.path || c.pathT <= 0) {
          const a = w.nearestNode(c.x, c.z), b = w.nearestNode(tx, tz);
          c.path = w.path(a.id, b.id) || [b.id]; c.pathT = 1.2; c.pi = 0;
          // skip first node if we're past it
          if (c.path.length > 1) {
            const n0 = w.nodes[c.path[0]], n1 = w.nodes[c.path[1]];
            if (dist2(c, n1) < dist2(n0, n1)) c.pi = 1;
          }
        }
        let n = w.nodes[c.path[Math.min(c.pi, c.path.length - 1)]];
        if (dist2(c, n) < 12 * 12 && c.pi < c.path.length - 1) { c.pi++; n = w.nodes[c.path[c.pi]]; }
        if (c.pi >= c.path.length - 1 && dist2(c, n) < 15 * 15) { gx = tx; gz = tz; } else { gx = n.x; gz = n.z; }
        desired = 30;
        const turnAng = Math.abs(angleDiff(c.yaw, Math.atan2(gx - c.x, gz - c.z)));
        if (turnAng > 0.6) desired = 12;
      } else if (c.leave) { desired = 20; gx = c.x + Math.sin(c.yaw) * 30; gz = c.z + Math.cos(c.yaw) * 30; }
      else desired = clamp((dist - 9) * 1.3, 0, 28);
      const want = Math.atan2(gx - c.x, gz - c.z);
      const rate = 2.2 * clamp(c.speed / 6, 0.35, 1);
      c.yaw += clamp(angleDiff(c.yaw, want), -rate * dt, rate * dt);
      c.speed += clamp(desired - c.speed, -12 * dt, 7 * dt);
      c.x += Math.sin(c.yaw) * c.speed * dt; c.z += Math.cos(c.yaw) * c.speed * dt;
      const push = w.pushOutCircle(c.x, c.z, 2.3, 0, 1.6);
      if (push) { c.x += push.x; c.z += push.z; c.speed *= 0.92; }
      for (const o of this.cops.values()) {
        if (o === c || o.kind) continue;
        const dx = c.x - o.x, dz = c.z - o.z, d = Math.hypot(dx, dz);
        if (d < 5 && d > 0.01) { c.x += dx / d * (5 - d) * 0.5; c.z += dz / d * (5 - d) * 0.5; }
      }
      if (!w.onLand(c.x, c.z)) { this.cops.delete(c.id); return; }
      c.y = w.baseHeight(c.x, c.z) > 0.12 ? 0.15 : 0;
    }
    if (!p || c.leave || !p.alive) return;
    // line of sight & last seen
    const see = (c.kind === 1 ? dist3 < 140 : dist3 < 95);
    if (see) {
      const ey = c.y + (c.kind ? -1 : 1.4);
      const dx = tx - c.x, dy = ty + 1 - ey, dz = tz - c.z, L = Math.hypot(dx, dy, dz);
      const ray = w.raycast(c.x, ey, c.z, dx / L, dy / L, dz / L, L);
      c.los = !ray.hit || ray.t > L - 1.5;
      if (c.los) p.lastSeen = now;
    } else c.los = false;
    // shooting
    c.shootCd -= dt;
    const range = c.kind ? 90 : 45;
    if (c.los && dist3 < range && c.shootCd <= 0) {
      c.shootCd = c.kind ? 0.35 : rnd(0.7, 1.2);
      const moving = p.speed > 14;
      const chance = clamp(0.28 + p.wanted * 0.05 - (moving ? 0.15 : 0) - dist3 / 400, 0.06, 0.6);
      const hit = Math.random() < chance;
      const from = [r2(c.x), r2(c.y + (c.kind ? -1 : 1.4)), r2(c.z)];
      const to = [r2(tx + (hit ? 0 : rnd(-2, 2))), r2(ty + (hit ? 1 : rnd(0, 3))), r2(tz + (hit ? 0 : rnd(-2, 2)))];
      this.broadcastNear({ t: 'ev', e: 'copshot', f: from, to, h: hit ? 1 : 0 }, c.x, c.z, 400);
      if (hit) {
        const dmg = 4 + p.wanted * 1.6;
        if (p.vehicleId) {
          const v = this.vehicles.get(p.vehicleId);
          if (v) { v.hp -= dmg * 6; if (v.hp <= 0) this.wreckVehicle(v, null); }
          if (Math.random() < 0.3) this.damagePlayer(p, dmg, null, 'police');
        } else this.damagePlayer(p, dmg, null, 'police');
      }
    }
    // busted
    if (c.kind === 0 && !p.vehicleId && dist < 7 && c.speed < 3 && p.speed < 2.5 && p.wanted <= 3) {
      p.bustTimer += dt;
      if (p.bustTimer > 3) { p.bustTimer = 0; this.bust(p); }
    }
  }

  // ------------------------------------------------------------------ main tick
  tick(dt) {
    const now = this.now();
    if (!this.players.size) return;
    // weather
    if (now > this.weather.until) {
      const r = Math.random();
      const kind = r < 0.5 ? 'clear' : r < 0.72 ? 'cloudy' : r < 0.9 ? 'rain' : 'fog';
      this.weather = { kind, until: now + rnd(240, 520) };
      this.broadcast({ t: 'weather', w: kind });
    }
    // respawns / timeouts
    for (const p of this.players.values()) {
      if (!p.alive && now >= p.deadUntil) this.respawn(p);
      if (p.alive && p.hp < 100 && now - (p.lastHurt || 0) > 8) p.hp = Math.min(100, p.hp + dt * 1.5);
      if (now - p.lastMsg > 30) { try { p.ws.terminate(); } catch {} }
      this.tickMission(p);
      if (p.profDirtyAmmo) { p.profDirtyAmmo = false; p.ammoSaveT = now; }
      if (p.ammoSaveT && now - p.ammoSaveT > 5) { p.ammoSaveT = 0; this.save(p); }
      // wanted escape
      if (p.wanted > 0 && p.alive) {
        const escape = 9 + p.wanted * 3.5;
        if (now - p.lastSeen > escape) { this.setWanted(p, 0, 'You lost the cops'); }
        else {
          // spawn cops
          const wantCars = [0, 1, 2, 4, 5, 6][p.wanted], wantHeli = p.wanted >= 5 ? 2 : p.wanted >= 4 ? 1 : 0;
          let cars = 0, helis = 0;
          for (const c of this.cops.values()) if (c.target === p.id && !c.leave) { if (c.kind) helis++; else cars++; }
          p.copSpawnCd -= dt;
          if (p.copSpawnCd <= 0 && this.cops.size < 18) {
            if (cars < wantCars) { this._spawnCop(p, 0); p.copSpawnCd = 2.5; }
            else if (helis < wantHeli) { this._spawnCop(p, 1); p.copSpawnCd = 4; }
          }
        }
      }
    }
    // traffic
    const light = lightPhase(now);
    for (const t of [...this.traffic.values()]) {
      this._tickTraffic(t, dt, light);
      const md = this._minPlayerDist2(t.x, t.z);
      if (md > 470 * 470 || (t.stuck > 14 && md > 80 * 80)) this.traffic.delete(t.id);
    }
    this.spawnTimers.traffic -= dt;
    if (this.spawnTimers.traffic <= 0 && this.traffic.size < TRAFFIC_MAX) {
      this.spawnTimers.traffic = 0.25;
      const ps = [...this.players.values()];
      this._spawnTraffic(pick(ps));
    }
    // peds
    for (const n of [...this.peds.values()]) {
      this._tickPed(n, dt);
      if (!n.target && this._minPlayerDist2(n.x, n.z) > 300 * 300) this.peds.delete(n.id);
    }
    this.spawnTimers.peds -= dt;
    if (this.spawnTimers.peds <= 0 && this.peds.size < PED_MAX) {
      this.spawnTimers.peds = 0.2;
      const p = pick([...this.players.values()]);
      const blks = this.world.blocks.filter((b) => { const d = Math.sqrt(dist2(this._blkC(b), p)); return d > 35 && d < 240; });
      if (blks.length) this._makePed(pick(blks));
    }
    // cops
    for (const c of [...this.cops.values()]) this._tickCop(c, dt);
    // dynamic vehicles
    for (const v of [...this.vehicles.values()]) {
      if (v.wreck) { if (now - v.wreckTime > 40 && !this._nearAnyPlayer(v.x, v.z, 60)) this.vehicles.delete(v.id); continue; }
      if (v.driver) { if (!this.players.has(v.driver)) v.driver = null; else continue; }
      const cls = G.VEHICLES[v.type].cls;
      if (Math.abs(v.vx) + Math.abs(v.vz) > 0.05) {
        v.x += v.vx * dt; v.z += v.vz * dt;
        const k = Math.exp(-(cls === 'boat' ? 0.7 : 2.2) * dt); v.vx *= k; v.vz *= k;
        const push = this.world.pushOutCircle(v.x, v.z, Math.min(G.VEHICLES[v.type].wid, 2.4) * 0.6, v.y, v.y + 1.5);
        if (push) { v.x += push.x; v.z += push.z; v.vx *= -0.3; v.vz *= -0.3; }
      }
      if (cls === 'boat') v.y = WATER_Y;
      else if (cls !== 'heli' || v.y < 1) {
        const onLand = this.world.onLand(v.x, v.z);
        if (!onLand && this.world.inWaterBounds(v.x, v.z)) {
          v.y = Math.max(WATER_Y - 4, v.y - dt * 1.5);
          if (v.y <= WATER_Y - 3.5) { v.hp = 0; v.wreck = true; v.wreckTime = now; }
        } else if (cls !== 'heli') v.y = this.world.groundHeight(v.x, v.z, v.y + 1);
      }
      // ambient cleanup / despawn personal vehicles abandoned long
      if (v.ambient && !v.mission && now - v.lastDriven > 240 && !this._nearAnyPlayer(v.x, v.z, 200) && cls !== 'boat' && cls !== 'heli' && !v.personal) {
        // keep parked cars that were never driven
        if (v.lastDriven !== v.created) this.vehicles.delete(v.id);
      }
    }
    let parked = 0;
    for (const v of this.vehicles.values()) if (v.ambient && G.VEHICLES[v.type].cls !== 'boat' && G.VEHICLES[v.type].cls !== 'heli') parked++;
    this.spawnTimers.parked -= dt;
    if (parked < PARKED_MAX && this.spawnTimers.parked <= 0) { this.spawnTimers.parked = 3; this._spawnParked(true); }
    if (this.vehicles.size > 150) {
      const old = [...this.vehicles.values()].filter((v) => !v.driver && !v.mission && !v.personal).sort((a, b) => a.lastDriven - b.lastDriven);
      for (const v of old.slice(0, this.vehicles.size - 150)) this.vehicles.delete(v.id);
    }
    // snapshots
    if (now - this.lastSnap >= 1 / G.SNAP_RATE - 0.001) { this.lastSnap = now; this.sendSnapshots(); }
  }

  encVehicle(v) {
    return [v.id, VTYPES.indexOf(v.type), r2(v.x), r2(v.y), r2(v.z), r2(v.yaw), r2(v.pitch), r2(v.roll),
      Math.round(Math.max(0, v.hp) / v.maxHp * 100), v.driver || 0, v.color, r2(v.speed), r2(v.steer), v.flags | 0, v.wreck ? 1 : 0, v.owner || 0];
  }

  sendSnapshots() {
    const now = this.now();
    const R2 = G.INTEREST_RADIUS ** 2;
    const allP = [...this.players.values()];
    const ps = allP.filter((p) => p.alive).map((p) => [p.id, r2(p.x), r2(p.y), r2(p.z), r2(p.yaw), p.anim, p.vehicleId || 0, p.weapon, r2(p.aimPitch), Math.round(p.hp), p.wanted]);
    const vs = [...this.vehicles.values()];
    const vEnc = new Map(vs.map((v) => [v.id, this.encVehicle(v)]));
    const tEnc = [...this.traffic.values()].map((t) => [t.id, VTYPES.indexOf(t.type), r2(t.x), r2(t.z), r2(t.yaw), r2(t.speed), t.color, t.brake]);
    const nEnc = [...this.peds.values()].map((n) => [n.id, r2(n.x), r2(n.z), r2(n.yaw), n.state, n.seed, r2(n.curSpeed || 0), n.target ? 1 : 0]);
    const cEnc = [...this.cops.values()].map((c) => [c.id, c.kind, r2(c.x), r2(c.y), r2(c.z), r2(c.yaw), r2(c.speed), c.target]);
    const near = (p, x, z, r = R2) => (x - p.x) ** 2 + (z - p.z) ** 2 < r;
    for (const p of allP) {
      if (p.ws.readyState !== 1) continue;
      if (p.ws.bufferedAmount > 512 * 1024) continue; // slow client: skip a frame
      const msg = {
        t: 'snap', s: r2(now), lp: lightPhase(now),
        me: [Math.round(p.hp), Math.round(p.armor), p.wanted, p.alive ? 1 : 0, p.vehicleId || 0],
        ps,
        vs: vs.filter((v) => v.driver === p.id || near(p, v.x, v.z) || v.personal && v.owner === p.id || v.mission === p.id).map((v) => vEnc.get(v.id)),
        tr: tEnc.filter((t) => near(p, t[2], t[3], 380 * 380)),
        np: nEnc.filter((n) => near(p, n[1], n[2], 300 * 300) || n[7]),
        cp: cEnc,
      };
      p.ws.send(JSON.stringify(msg));
    }
  }

  broadcast(msg, exceptId) {
    const s = JSON.stringify(msg);
    for (const p of this.players.values()) if (p.id !== exceptId && p.ws.readyState === 1) p.ws.send(s);
  }
  broadcastNear(msg, x, z, r, exceptId) {
    const s = JSON.stringify(msg);
    for (const p of this.players.values()) if (p.id !== exceptId && p.ws.readyState === 1 && (p.x - x) ** 2 + (p.z - z) ** 2 < r * r) p.ws.send(s);
  }

  async shutdown() {
    for (const p of this.players.values()) this.save(p);
    await this.storage.flush();
  }
}

function bez(p0, p1, p2, u) {
  const a = (1 - u) * (1 - u), b = 2 * (1 - u) * u, c = u * u;
  return { x: a * p0.x + b * p1.x + c * p2.x, z: a * p0.z + b * p1.z + c * p2.z };
}
function bezD(p0, p1, p2, u) {
  return { x: 2 * (1 - u) * (p1.x - p0.x) + 2 * u * (p2.x - p1.x), z: 2 * (1 - u) * (p1.z - p0.z) + 2 * u * (p2.z - p1.z) };
}
export function send(ws, msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }
