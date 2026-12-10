// EMPIRE CITY client entry: game loop, local player, camera, combat, UI glue.
import * as THREE from 'three';
import { World, WATER_Y, ISLAND } from '/shared/world.js';
import * as D from '/shared/defs.js';
import { clamp, angleDiff, mulberry32 } from '/shared/rng.js';
import { PRESETS, Post } from './post.js';
import { buildCity } from './city.js';
import { Environment } from './env.js';
import { createVehicleModel, setModelQuality, setVehicleWrecked, setVehicleColor, createWeaponModel } from './models.js';
import { Character, appearance } from './character.js';
import { VehicleBody, FootBody } from './physics.js';
import { Entities } from './entities.js';
import { FX, createMarker, createCheckpoint } from './fx.js';
import { AudioSys } from './audio.js';
import { HUD } from './hud.js';
import { Net, Input } from './net.js';

const $ = (id) => document.getElementById(id);
const VTYPES = Object.keys(D.VEHICLES);
const PLAYER_COLORS = [0x2b6cff, 0xe53935, 0x43a047, 0xf2b705, 0x8e24aa, 0xff7a1a, 0x00acc1, 0xec407a, 0xf5f5f5, 0x212121];

// ---------------------------------------------------------------- settings
const store = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem('ec_' + k)); localStorage.setItem('ec_' + k, JSON.stringify(v)); } catch { return null; } };
const settings = Object.assign({ quality: guessQuality(), sens: 1, fov: 72, vol: 0.7, invert: false, fps: false, name: '', color: PLAYER_COLORS[Math.floor(Math.random() * 6)] }, store('settings') || {});
const saveSettings = () => store('settings', settings);
let token = store('token');
if (!token || token.length < 16) { token = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)) + '-' + Math.random().toString(36).slice(2); store('token', token); }

function guessQuality() {
  try {
    const c = document.createElement('canvas').getContext('webgl2');
    const ext = c && c.getExtension('WEBGL_debug_renderer_info');
    const r = ext ? c.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
    if (/RTX|RX 6[7-9]|RX 7|Radeon Pro|Apple M[2-9] (Pro|Max|Ultra)/i.test(r)) return 'high';
    if (/Intel|Iris|UHD|Mali|Adreno|PowerVR|SwiftShader|llvmpipe/i.test(r)) return 'low';
  } catch {}
  return 'medium';
}

// ---------------------------------------------------------------- game
class Game {
  constructor() {
    this.world = new World(1337);
    this.Q = { ...PRESETS[settings.quality] || PRESETS.medium };
    this.net = new Net((m) => this.onMsg(m), (s) => this.onNetStatus(s));
    this.audio = new AudioSys(); this.audio.setVolume(settings.vol);
    this.profile = null; this.myId = 0; this.started = false;
    this.me = { x: 0, y: 0, z: 0, yaw: 0 };
    this.hp = 100; this.armor = 0; this.wanted = 0; this.alive = true;
    this.vehicle = null; this.mission = null;
    this.weapon = 'fist'; this.mag = {}; this.reloadT = 0; this.fireCd = 0;
    this.camYaw = 0; this.camPitch = -0.15; this.camDistMode = 1; this.lastMouse = 0; this.aimBlend = 0;
    this.rockets = []; this.uiOpen = null; this.phoneOpen = false;
    this.sendT = 0; this.hudT = 0; this.frames = 0; this.fpsT = 0;
    this.lastHitByCar = 0; this.runoverSent = new Set();
    this.dayOffset = 0; this.dayLength = D.DAY_LENGTH;
    this.setupMenu();
  }

  // ------------------------------------------------ menu
  setupMenu() {
    $('m-name').value = settings.name || '';
    const sw = $('m-colors');
    PLAYER_COLORS.forEach((c) => {
      const i = document.createElement('i'); i.style.background = '#' + c.toString(16).padStart(6, '0');
      if (c === settings.color) i.classList.add('on');
      i.onclick = () => { settings.color = c; sw.querySelectorAll('i').forEach((x) => x.classList.remove('on')); i.classList.add('on'); };
      sw.appendChild(i);
    });
    const hints = { low: 'Laptops & integrated graphics. No shadows or post effects.', medium: 'Balanced: shadows, bloom, good textures.', high: 'Gaming GPUs: sharp shadows, MSAA, dense detail.', ultra: 'Burn your GPU: water reflections, GTAO, 8K shadows, max draw distance.' };
    const segs = (id) => {
      const el = $(id);
      const sync = () => { el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.q === settings.quality)); if ($('m-qhint')) $('m-qhint').textContent = hints[settings.quality]; };
      el.querySelectorAll('button').forEach((b) => b.onclick = () => { settings.quality = b.dataset.q; saveSettings(); sync(); if (this.started) this.applyQuality(); });
      sync();
    };
    segs('m-quality'); segs('p-quality');
    $('m-play').onclick = () => this.play();
    $('m-name').addEventListener('keydown', (e) => { if (e.code === 'Enter') this.play(); });
    fetch('/status').then((r) => r.json()).then((s) => { this.statusInfo = s; this.onNetStatus(this.net.open ? 'open' : 'connecting'); }).catch(() => {});
    // pause menu
    for (const [id, key, fn] of [['p-sens', 'sens'], ['p-fov', 'fov'], ['p-vol', 'vol', (v) => this.audio.setVolume(v)]]) {
      const el = $(id); el.value = settings[key];
      el.oninput = () => { settings[key] = +el.value; saveSettings(); if (fn) fn(+el.value); };
    }
    $('p-invert').checked = settings.invert; $('p-invert').onchange = () => { settings.invert = $('p-invert').checked; saveSettings(); };
    $('p-fps').checked = settings.fps; $('p-fps').onchange = () => { settings.fps = $('p-fps').checked; saveSettings(); $('fps').textContent = ''; };
    $('p-resume').onclick = () => { this.closeUI(); };
    $('p-copy').onclick = () => { navigator.clipboard?.writeText(token).then(() => this.note('Save code copied. Keep it private.', 'good')).catch(() => prompt('Your save code:', token)); };
    $('p-load').onclick = () => {
      const t = prompt('Paste a save code from another device:');
      if (t && t.trim().length >= 16) { store('token', t.trim()); location.reload(); }
    };
  }

  onNetStatus(s) {
    const el = $('m-status');
    if (s === 'open') {
      const n = this.statusInfo ? `${this.statusInfo.players}/${this.statusInfo.max} players online` : 'Connected';
      el.textContent = `Server online · ${n}`; el.style.color = '#7ee08a';
      if (this.started && this.wasDisconnected) { this.net.send({ t: 'join', token, name: settings.name, color: settings.color }); this.wasDisconnected = false; }
    } else if (s === 'closed') {
      el.textContent = 'Disconnected. Retrying...'; el.style.color = '#ef4444';
      if (this.started) { this.wasDisconnected = true; this.note('Connection lost. Reconnecting...', 'warn'); }
      setTimeout(() => this.net.connect(), 2000);
    }
  }

  async play() {
    if (this.started || this._starting) return;
    this._starting = true;
    settings.name = ($('m-name').value || '').trim().slice(0, 16) || 'Player' + Math.floor(Math.random() * 900 + 100);
    saveSettings();
    this.audio.init();
    $('menu').classList.add('hidden'); $('loading').classList.remove('hidden');
    await this.initScene();
    this.net.send({ t: 'join', token, name: settings.name, color: settings.color });
    this._joinWait = setTimeout(() => { if (!this.started) { $('load-text').textContent = 'Waiting for server...'; } }, 3000);
  }

  // ------------------------------------------------ scene
  async initScene() {
    const Q = this.Q;
    const prog = (p, t) => new Promise((r) => { $('load-bar').style.width = Math.round(p * 100) + '%'; if (t) $('load-text').textContent = t; setTimeout(r, 16); });
    await prog(0.05, 'Starting renderer...');
    const renderer = this.renderer = new THREE.WebGLRenderer({ antialias: !Q.post, powerPreference: 'high-performance', stencil: false });
    renderer.setPixelRatio(Q.pixelRatio);
    renderer.setSize(innerWidth, innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = Q.shadows > 0;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const maxTex = renderer.capabilities.maxTextureSize;
    if (Q.shadows > maxTex) Q.shadows = maxTex;
    Q.aniso = Math.min(Q.aniso, renderer.capabilities.getMaxAnisotropy());
    $('app').appendChild(renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(settings.fov, innerWidth / innerHeight, 0.15, Q.far);
    this.input = new Input(renderer.domElement);
    this.input.onLockChange = (l) => this.onLock(l);
    this.input.onFree = () => {
      $('clicktoplay').classList.add('hidden');
      this.note('This browser blocks mouse capture, so free-mouse mode is on: move the mouse to look, push it to the screen edge to keep turning, or use the arrow keys. Esc opens the menu. For the best controls, play in Chrome, Edge or Firefox.', 'warn', 14000);
    };
    renderer.domElement.addEventListener('click', () => { if (this.started && !this.uiOpen) this.input.lock(true); this.audio.init(); });
    addEventListener('resize', () => this.resize());
    setModelQuality(Q);
    await prog(0.1, 'Painting facades...');
    this.city = buildCity(this.world, this.scene, Q, (p) => { $('load-bar').style.width = Math.round((0.1 + p * 0.75) * 100) + '%'; });
    await prog(0.86, 'Lighting the skyline...');
    this.env = new Environment(renderer, this.scene, Q);
    this.env.onThunder = () => this.audio.thunder();
    this.post = new Post(renderer, this.scene, this.camera); this.post.build(Q);
    this.fx = new FX(this.scene, Q);
    this.entities = new Entities(this.scene, this.world, Q, this.fx, this.audio);
    this.hud = new HUD(this.world, this);
    // shop markers
    this.shopMarkers = this.world.shops.map((s) => {
      const color = { gun: 0xef4444, cars: 0x3b82f6, spray: 0xf97316, hospital: 0xf5f5f5, jobs: 0x9ef01a }[s.type] || 0xf2b705;
      const m = createMarker(color, 1.3, 2.4); m.position.set(s.x, 0.16, s.z); this.scene.add(m); return m;
    });
    this.missionMarker = createMarker(0xffd23f, 2.2, 6); this.missionMarker.visible = false; this.scene.add(this.missionMarker);
    this.checkpoint = createCheckpoint(0xffd23f, 8); this.checkpoint.visible = false; this.scene.add(this.checkpoint);
    // lamp lights
    this.lampLights = [];
    for (let i = 0; i < Q.lampLights; i++) { const l = new THREE.PointLight(0xffc98a, 0, 24, 2); this.scene.add(l); this.lampLights.push(l); }
    this.lampT = 0;
    // local character
    const seed = [...token].reduce((a, c) => a * 31 + c.charCodeAt(0) | 0, 7);
    this.char = new Character(appearance(Math.abs(seed), { top: settings.color, longSleeve: true, jacket: null }));
    this.scene.add(this.char.root);
    this.foot = new FootBody(0, 0.2, 0);
    // headlights for local vehicle
    this.headLight = new THREE.SpotLight(0xfff1d6, 0, 80, 0.55, 0.5, 1.4);
    this.headLight.target = new THREE.Object3D(); this.scene.add(this.headLight.target);
    this.rocketGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.7, 8).rotateX(Math.PI / 2);
    this.rocketMat = new THREE.MeshStandardMaterial({ color: 0x3e4a2c, emissive: 0xff6a00, emissiveIntensity: 0.2 });
    await prog(0.95, 'Connecting...');
    this.clock = new THREE.Clock();
    // warm up shaders
    renderer.compile(this.scene, this.camera);
    this.renderer.setAnimationLoop(() => this.loop());
  }

  applyQuality() {
    const Q = this.Q = { ...PRESETS[settings.quality], aniso: this.Q.aniso, texSize: this.Q.texSize, detail: this.Q.detail };
    const maxTex = this.renderer.capabilities.maxTextureSize; if (Q.shadows > maxTex) Q.shadows = maxTex;
    this.renderer.setPixelRatio(Q.pixelRatio);
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = Q.shadows > 0;
    this.env.applyShadowQuality(Q); this.env.Q = Q;
    this.scene.traverse((o) => { if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach((m) => (m.needsUpdate = true)); } });
    this.camera.far = Q.far; this.camera.updateProjectionMatrix();
    this.post.build(Q);
    this.city.buildWater(Q);
    this.entities.Q = Q;
    this.note(`Graphics: ${Q.name}. Texture detail changes apply after reload.`, 'good');
  }

  resize() {
    if (!this.renderer) return;
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix();
    const s = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.post.setSize(s.x, s.y);
  }

  onLock(locked) {
    if (!this.started) return;
    $('clicktoplay').classList.toggle('hidden', locked || this.input.free || !!this.uiOpen);
    if (!locked && !this.uiOpen && !this._intentionalUnlock && !this.input.free) this.openPause();
    this._intentionalUnlock = false;
  }
  openPause() {
    this.uiOpen = 'pause';
    const s = this.profile?.stats || {};
    $('p-stats').innerHTML = `Kills ${s.kills || 0} · Deaths ${s.deaths || 0} · Jobs done ${s.missions || 0}<br>Cops taken down ${s.copsKilled || 0} · Total earned $${(s.earned || 0).toLocaleString()}<br>Saves: ${this.storageKind === 'postgres' ? 'Postgres database' : 'server file'}`;
    $('pause').classList.remove('hidden'); $('clicktoplay').classList.add('hidden');
  }
  closeUI() {
    $('pause').classList.add('hidden');
    this.hud.openShop(null); this.hud.openBigMap(false); this.hud.phone(false); this.phoneOpen = false;
    $('chat-in').classList.add('hidden'); this.input.blocked = false;
    this.uiOpen = null;
    this.input.lock();
  }
  openUI(kind) { this.uiOpen = kind; this._intentionalUnlock = true; this.input.unlock(); }
  togglePhone(on) {
    if (on) { this.openUI('phone'); this.phoneOpen = true; this.hud.phone(true); }
    else this.closeUI();
  }
  note(t, k, ms) { if (this.hud) this.hud.note(t, k, ms); }
  clockString() {
    const f = this.dayFrac || 0; const h = Math.floor(f * 24), m = Math.floor((f * 24 - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  // ------------------------------------------------ network messages
  onMsg(m) {
    switch (m.t) {
      case 'welcome': {
        this.myId = m.id; this.profile = m.profile; this.dayOffset = m.dayOffset; this.dayLength = m.dayLength; this.storageKind = m.storage;
        this.env.setWeather(m.weather);
        const [x, y, z, yaw] = m.spawn;
        if (!this.started) {
          this.foot.x = x; this.foot.y = y; this.foot.z = z; this.foot.yaw = yaw; this.camYaw = yaw;
          this.started = true; clearTimeout(this._joinWait);
          $('loading').classList.add('hidden'); this.hud.show(true);
          this.input.lock();
          this.hud.banner('EMPIRE CITY', m.isNew ? `Welcome, ${this.profile.name}. Press P for jobs.` : `Welcome back, ${this.profile.name}.`, '#f2b705', 4000);
          if (m.isNew) setTimeout(() => this.note('Tip: grab a car with F, find jobs on your phone (P), and press M for the map.', 'good', 9000), 1500);
        } else if (this.vehicle) this.leaveVehicleLocal();
        this.alive = true;
        this.syncWeapons(true);
        this.hud.setMoney(this.profile.money);
        break;
      }
      case 'full': $('m-status').textContent = 'Server is full (8/8). Try again soon.'; $('loading').classList.add('hidden'); $('menu').classList.remove('hidden'); this._starting = false; break;
      case 'error': this.note(m.m, 'warn'); $('m-status').textContent = m.m; break;
      case 'snap': this.onSnap(m); break;
      case 'roster': this.entities?.setRoster(m.list); this.roster = m.list; if (!$('scoreboard').classList.contains('hidden')) this.hud.scoreboard(true, this.roster, this.myId); break;
      case 'profile': this.profile = m.profile; this.hud.setMoney(m.profile.money); this.syncWeapons(); if (this.hud.shopOpen) this.hud.renderShop(); break;
      case 'hurt': {
        const d = this.hp - m.hp;
        this.hp = m.hp; this.armor = m.ar;
        if (d > 0.5) {
          let ang = null;
          if (m.from) ang = Math.atan2(m.from[0] - this.me.x, m.from[1] - this.me.z) - this.camYaw;
          this.hud.damage(d, ang === null ? null : -ang + Math.PI);
        }
        break;
      }
      case 'dead': this.onDead(m); break;
      case 'respawn': {
        this.alive = true; this.hp = m.hp; this.armor = m.ar;
        if (this.vehicle) this.leaveVehicleLocal();
        Object.assign(this.foot, { x: m.p[0], y: m.p[1], z: m.p[2], vx: 0, vy: 0, vz: 0, yaw: m.yaw });
        this.camYaw = m.yaw;
        document.body.classList.remove('wasted'); $('wasted').classList.add('hidden');
        break;
      }
      case 'entered': this.enterVehicleLocal(m.v, m.hp); this.vehicle.enterS = m.s; break;
      case 'enterFail': this.enterPending = false; break;
      case 'exited': if (this.vehicle) this.leaveVehicleLocal(); break;
      case 'repaired': if (this.vehicle) { this.vehicle.hp = m.hp; setVehicleColor(this.vehicle.model, m.color); this.audio.tone([[660, 0.1], [880, 0.2]]); } break;
      case 'mission': this.onMission(m.m); break;
      case 'weather': this.env.setWeather(m.w); this.note(m.w === 'rain' ? 'Rain is moving in.' : m.w === 'fog' ? 'Fog is rolling over the harbor.' : m.w === 'cloudy' ? 'Clouds are gathering.' : 'Skies are clearing.'); break;
      case 'blip': this.personalBlip = { x: m.x, z: m.z, id: m.id }; break;
      case 'chat': this.hud.chatLine(m.n, m.c, m.m); break;
      case 'ev': this.onEvent(m); break;
    }
  }

  onSnap(s) {
    if (!this.entities) return;
    this.entities.applySnapshot(s, this.myId);
    const [hp, ar, wanted, alive, vid] = s.me;
    this.hp = hp; this.armor = ar;
    if (wanted !== this.wanted) this.wanted = wanted;
    if (this.vehicle) {
      const ve = this.entities.vehicles.get(this.vehicle.id);
      if (ve) {
        this.vehicle.hp = ve.hp;
        if (ve.wreck && !this.vehicle.wreck) { this.vehicle.wreck = true; }
      }
      if (vid !== this.vehicle.id && alive && s.s > (this.vehicle.enterS || 0) + 0.3) this.leaveVehicleLocal();
    }
  }

  onEvent(m) {
    const fx = this.fx;
    switch (m.e) {
      case 'note': case 'good': case 'warn': this.note(m.m, m.e === 'note' ? 'note' : m.e); break;
      case 'money': this.hud.note(`${m.a > 0 ? '+' : '-'}$${Math.abs(m.a).toLocaleString()}  ${m.m}`, 'money', 3000); if (m.a > 0) this.audio.tone([[1320, 0.06], [1760, 0.12]], 'triangle', 0.08); break;
      case 'wanted':
        if (m.w > 0 && m.m) this.note(`${m.m}! Wanted level ${m.w}`, 'warn');
        else if (m.w === 0 && m.m) { this.note(m.m, 'good'); this.audio.tone([[523, 0.12], [659, 0.12], [784, 0.25]], 'sine', 0.1); }
        this.wanted = m.w; break;
      case 'shot': {
        const o = new THREE.Vector3(...m.o), d = new THREE.Vector3(...m.d);
        let end;
        if (m.h) end = new THREE.Vector3(...m.h);
        else { const r = this.world.raycast(o.x, o.y, o.z, d.x, d.y, d.z, 300); end = o.clone().addScaledVector(d, Math.min(r.t, 300)); }
        const wk = D.WEAPON_ORDER[m.w];
        if (wk !== 'fist') { fx.tracer(o, end); fx.muzzle(o, d, wk === 'shotgun' || wk === 'sniper'); fx.impact(end, d.clone().negate(), 'concrete'); this.audio.shot(wk, o.x, o.y, o.z, false); }
        const p = this.entities.players.get(m.id); if (p && wk === 'fist') p.punch = 1;
        break;
      }
      case 'copshot': {
        const f = new THREE.Vector3(...m.f), t = new THREE.Vector3(...m.to);
        fx.tracer(f, t); fx.muzzle(f, t.clone().sub(f).normalize(), false);
        this.audio.shot('pistol', f.x, f.y, f.z, false);
        if (!m.h) fx.impact(t, new THREE.Vector3(0, 1, 0), 'concrete');
        break;
      }
      case 'boom': {
        const [x, y, z] = m.p;
        fx.explosion(x, y, z, m.s || 1); this.audio.boom(x, y, z, m.s || 1);
        const d = Math.hypot(x - this.camera.position.x, z - this.camera.position.z);
        fx.shake = Math.max(fx.shake, clamp(1.4 - d / 80, 0, 1.4));
        if (d < 40) { $('flash').style.transition = 'none'; $('flash').style.opacity = 0.35 * (1 - d / 40); requestAnimationFrame(() => { $('flash').style.transition = 'opacity .5s'; $('flash').style.opacity = 0; }); }
        break;
      }
      case 'kill': {
        const who = m.k ? `<b>${esc(m.k)}</b> killed <b>${esc(m.v)}</b>` : `<b>${esc(m.v)}</b> died`;
        this.hud.feed(who + (m.c && m.c !== 'boom' && m.c !== 'car' ? ` <span style="color:#aaa">(${D.WEAPONS[m.c]?.name || m.c})</span>` : ''));
        if (m.k === this.profile.name) this.hud.hitmark(true);
        break;
      }
      case 'pedkill': break;
      case 'honk': { const t = this.entities.traffic.get(m.id); if (t) this.audio.horn(t.x, 1, t.z); break; }
      case 'mpass': this.hud.banner('MISSION PASSED', `${m.m} · +$${m.a.toLocaleString()}`, '#f2b705', 4500); this.audio.tone([[523, 0.15], [659, 0.15], [784, 0.15], [1046, 0.5]], 'triangle', 0.14); break;
      case 'mfail': this.hud.banner('MISSION FAILED', m.m, '#ef4444', 3500); this.audio.tone([[392, 0.2], [330, 0.2], [262, 0.5]], 'sawtooth', 0.06); break;
      case 'cp': this.audio.tone([[880, 0.08], [1320, 0.14]], 'sine', 0.12); break;
    }
  }

  onDead(m) {
    this.alive = false;
    if (this.vehicle) this.leaveVehicleLocal();
    document.body.classList.add('wasted');
    $('wasted').classList.remove('hidden');
    const t = $('wasted-t'); t.textContent = m.kind === 'busted' ? 'BUSTED' : 'WASTED'; t.className = m.kind === 'busted' ? 'busted' : '';
    $('wasted-s').textContent = (m.by ? `Killed by ${m.by}. ` : '') + (m.fee ? `Hospital fee: $${m.fee}` : '');
    if (m.kind === 'busted') $('wasted-s').textContent = `Bail paid: $${m.fee}`;
    this.audio.tone([[110, 0.9]], 'sawtooth', 0.15);
  }

  onMission(m) {
    this.mission = m;
    this.checkpoint.visible = false; this.missionMarker.visible = false;
  }

  syncWeapons(reset) {
    const w = this.profile.weapons;
    for (const k of D.WEAPON_ORDER) {
      if (w[k] === undefined) { delete this.mag[k]; continue; }
      const size = D.WEAPONS[k].mag;
      if (reset || this.mag[k] === undefined) this.mag[k] = Math.min(size, w[k]);
      else this.mag[k] = Math.min(this.mag[k], w[k]);
    }
    if (w[this.weapon] === undefined) this.weapon = 'fist';
  }

  // ------------------------------------------------ vehicles
  enterVehicleLocal(v, hp) {
    this.enterPending = false;
    const [id, ti, x, y, z, yaw, pitch, roll, hpPct, , color] = v;
    const type = VTYPES[ti];
    const body = new VehicleBody(type, { x, y, z, yaw, pitch, roll });
    const model = createVehicleModel(type, color);
    this.scene.add(model);
    this.vehicle = { id, type, body, model, hp: hpPct, cls: D.VEHICLES[type].cls, def: D.VEHICLES[type], color };
    this._vehT = this.clock.elapsedTime;
    model.add(this.char.root); this.char.root.position.copy(model.userData.seat); this.char.root.rotation.set(0, 0, 0);
    if (this.vehicle.cls === 'car' || this.vehicle.cls === 'bike') { model.add(this.headLight); this.headLight.position.set(0, 0.9, D.VEHICLES[type].len / 2); model.add(this.headLight.target); this.headLight.target.position.set(0, 0, 30); }
    this.camYaw = yaw;
    this.audio.tone([[180, 0.08]], 'square', 0.05);
  }

  leaveVehicleLocal() {
    const v = this.vehicle; if (!v) return;
    const b = v.body;
    const lx = Math.cos(b.yaw), lz = -Math.sin(b.yaw);
    let ex = b.x + lx * (b.hw + 0.9), ez = b.z + lz * (b.hw + 0.9);
    if (this.world.pushOutCircle(ex, ez, 0.4, b.y + 0.3, b.y + 1.8)) { ex = b.x - lx * (b.hw + 0.9); ez = b.z - lz * (b.hw + 0.9); }
    this.foot.x = ex; this.foot.z = ez; this.foot.y = b.y + (v.cls === 'heli' ? 0.3 : 0.2);
    this.foot.vx = b.vx * 0.5; this.foot.vz = b.vz * 0.5; this.foot.vy = 0; this.foot.yaw = b.yaw; this.foot.fallStart = this.foot.y;
    if (v.cls === 'boat') { this.foot.y = WATER_Y; }
    this.scene.add(this.char.root);
    if (this.headLight.parent) { this.headLight.parent.remove(this.headLight); this.headLight.intensity = 0; }
    this.scene.remove(v.model);
    this.vehicle = null;
    this.audio.engine(false, 0, 0, 'car'); this.audio.rotor(0);
  }

  // ------------------------------------------------ main loop
  loop() {
    const dt = Math.min(0.05, this.clock.getDelta());
    const time = this.clock.elapsedTime;
    if (this.started) this.update(dt, time);
    else if (this.camera) { this.camera.position.set(Math.sin(time * 0.05) * 600, 260, Math.cos(time * 0.05) * 600); this.camera.lookAt(0, 60, 0); this.env.update(0.42, dt, this.camera.position, this.camera, time); }
    if (this.camera) {
      const night = this.env.night;
      this.post.render(dt, time, night);
    }
    this.frames++;
    const nowMs = performance.now();
    if (!this.fpsT0) this.fpsT0 = nowMs;
    if (nowMs - this.fpsT0 > 500) { if (settings.fps) $('fps').textContent = Math.round(this.frames * 1000 / (nowMs - this.fpsT0)) + ' fps · ' + Math.round(this.net.rtt * 1000) + ' ms'; this.frames = 0; this.fpsT0 = nowMs; }
    this.input?.endFrame();
  }

  update(dt, time) {
    const inp = this.input, Q = this.Q;
    const serverNow = this.net.serverNow();
    this.dayFrac = ((serverNow + this.dayOffset) % this.dayLength) / this.dayLength;
    const ui = !!this.uiOpen;
    const k = (c) => !ui && inp.down(c);
    const hit = (c) => !ui && inp.hit(c);

    // ---- UI keys
    if (inp.hit('Escape') && this.uiOpen) this.closeUI();
    else if (inp.hit('Escape') && this.input.free && !this.uiOpen) this.openPause();
    if (this.uiOpen === 'chat' && inp.hit('Enter')) { const t = $('chat-in').value.trim(); if (t) this.net.send({ t: 'chat', m: t }); $('chat-in').value = ''; this.closeUI(); }
    if (!ui) {
      if (hit('KeyM')) { this.openUI('map'); this.hud.computeRoute(this.me.x, this.me.z); this.hud.openBigMap(true); }
      if (hit('KeyP')) this.togglePhone(true);
      if (hit('KeyT')) { this.openUI('chat'); $('chat-in').classList.remove('hidden'); this.input.blocked = true; setTimeout(() => $('chat-in').focus(), 0); }
      if (hit('KeyC')) this.camDistMode = (this.camDistMode + 1) % 3;
    } else {
      if (this.uiOpen === 'map' && inp.hit('KeyM')) this.closeUI();
      if (this.uiOpen === 'phone' && inp.hit('KeyP')) this.closeUI();
      if (this.uiOpen === 'phone' && inp.hit('Backspace')) this.hud.phoneBack();
      if (this.uiOpen === 'shop' && inp.hit('KeyE')) this.closeUI();
      if (this.uiOpen === 'map') this.hud.drawBigMap();
    }
    this.hud.scoreboard(!ui && inp.down('Tab'), this.roster || [], this.myId);

    // ---- mouse look
    const sens = 0.0022 * settings.sens * (this.aiming && this.weapon === 'sniper' ? 0.25 : this.aiming ? 0.6 : 1);
    if (!ui && (inp.mouse.dx || inp.mouse.dy)) {
      this.camYaw -= inp.mouse.dx * sens;
      this.camPitch -= inp.mouse.dy * sens * (settings.invert ? -1 : 1);
      this.camPitch = clamp(this.camPitch, -1.35, 1.1);
      this.lastMouse = time;
    }
    // arrow keys turn the camera (all modes); free-mouse mode also turns at screen edges
    if (!ui) {
      const kt = (inp.down('ArrowLeft') ? 1 : 0) - (inp.down('ArrowRight') ? 1 : 0);
      const kp = (inp.down('ArrowUp') ? 1 : 0) - (inp.down('ArrowDown') ? 1 : 0);
      if (kt || kp) { this.camYaw += kt * dt * 2.4; this.camPitch = clamp(this.camPitch + kp * dt * 1.4, -1.35, 1.1); this.lastMouse = time; }
      if (inp.free && inp.mx >= 0) {
        const ex = inp.mx / innerWidth, ey = inp.my / innerHeight, E = 0.07;
        const tx = ex < E ? (E - ex) / E : ex > 1 - E ? -(ex - (1 - E)) / E : 0;
        const ty = ey < E ? (E - ey) / E : ey > 1 - E ? -(ey - (1 - E)) / E : 0;
        if (tx || ty) { this.camYaw += tx * dt * 2.6; this.camPitch = clamp(this.camPitch + ty * dt * 1.2, -1.35, 1.1); this.lastMouse = time; }
      }
    }
    // weapon switching
    if (!ui && this.alive) {
      const owned = D.WEAPON_ORDER.filter((w) => this.profile.weapons[w] !== undefined);
      for (let i = 0; i < 7; i++) if (hit('Digit' + (i + 1)) && owned.includes(D.WEAPON_ORDER[i])) this.switchWeapon(D.WEAPON_ORDER[i]);
      if (inp.mouse.wheel) {
        const i = owned.indexOf(this.weapon);
        this.switchWeapon(owned[(i + inp.mouse.wheel + owned.length) % owned.length]);
      }
      if (hit('KeyR')) this.reload();
    }

    // ---- local physics
    const wet = this.env.wet > 0.4;
    if (this.vehicle) this.updateVehicle(dt, k, hit, wet, time);
    else this.updateFoot(dt, k, hit, time);

    // ---- combat
    this.updateCombat(dt, k, time);

    // ---- interactions
    this.updateInteractions(hit);

    // ---- send state
    this.sendT -= dt;
    if (this.sendT <= 0 && this.net.open && this.alive) {
      this.sendT = 1 / D.CLIENT_RATE;
      const msg = { t: 's', p: [r2(this.me.x), r2(this.me.y), r2(this.me.z)], r: r2(this.me.yaw), a: this.animCode, w: D.WEAPON_ORDER.indexOf(this.weapon), ap: r2(this.camPitch) };
      if (this.vehicle) {
        const b = this.vehicle.body;
        msg.v = [r2(b.x), r2(b.y), r2(b.z), r2(b.yaw), r2(b.pitch), r2(b.roll), r2(b.speed), r2(b.steer), (this.sirenOn ? 1 : 0)];
      }
      this.net.send(msg);
    }

    // ---- entities
    this.entities.night = this.env.night;
    this.entities.update(dt, serverNow - 0.12, this.camera.position, time, this.vehicle?.id);

    // ---- camera
    this.updateCamera(dt, time);

    // ---- world
    const night = this.env.update(this.dayFrac, dt, this.me, this.camera, time);
    this.city.update(time, serverNow, night, this.env.sunDir, dt);
    const wetAmt = this.env.wet;
    this.city.materials.asphalt.roughness = 1 - wetAmt * 0.6; this.city.materials.asphalt.envMapIntensity = 0.6 + wetAmt * 1.4;
    this.city.materials.sidewalk.roughness = 1 - wetAmt * 0.4;
    this.updateLamps(dt, night);
    this.updateMarkers(time, serverNow);
    this.updateRockets(dt);
    this.fx.update(dt, this.camera);
    this.audio.listener(this.camera);
    const nearWater = this.world.isWater(this.camera.position.x + 30, this.camera.position.z) || this.world.isWater(this.camera.position.x - 30, this.camera.position.z);
    this.audio.ambient(this.world.onLand(this.me.x, this.me.z) ? 1 : 0.3, this.env.rainAmt, this.vehicle ? Math.min(1, Math.abs(this.vehicle.body.speed) / 60) * (this.vehicle.cls === 'bike' ? 1 : 0.3) : nearWater ? 0.15 : 0);

    // ---- HUD
    this.hudT -= dt;
    this.hud.setHealth(this.hp, this.armor);
    this.hud.lowHealth(this.hp);
    if (this.hudT <= 0) {
      this.hudT = 0.1;
      $('clicktoplay').classList.toggle('hidden', this.input.active || !!this.uiOpen);
      let copNear = false;
      for (const c of this.entities.cops.values()) if (c.x !== undefined && (c.x - this.me.x) ** 2 + (c.z - this.me.z) ** 2 < 100 * 100) { copNear = true; break; }
      this.hud.setWanted(this.wanted, this.wanted && !copNear);
      this.hud.setWeapon(this.weapon, this.mag[this.weapon] ?? 0, Math.max(0, (this.profile.weapons[this.weapon] ?? 0) - (this.mag[this.weapon] ?? 0)));
      this.hud.street(this.me.x, this.me.z);
      this.hud.mission(this.mission, serverNow);
      if (this.vehicle) this.hud.speedo(Math.abs(this.vehicle.body.speed) * 3.6, this.vehicle.def.name, this.vehicle.hp);
      else this.hud.speedo(null);
      if (this.hud.waypoint) {
        if (Math.hypot(this.hud.waypoint.x - this.me.x, this.hud.waypoint.z - this.me.z) < 25) { this.hud.setWaypoint(null); this.note('You have arrived.', 'good'); }
        else if (!this._routeT || time - this._routeT > 1) { this._routeT = time; this.hud.computeRoute(this.me.x, this.me.z); }
      }
    }
    this.hud.drawMinimap(this.me, this.camYaw, this.blips(false), !!this.vehicle);
  }

  // ------------------------------------------------ on foot
  updateFoot(dt, k, hit, time) {
    const f = this.foot;
    const aiming = this.alive && this.input.mouse.r && !this.uiOpen;
    this.aiming = aiming && this.weapon !== 'fist';
    const firing = !this.uiOpen && this.input.mouse.l && this.weapon !== 'fist';
    const inp = { fwd: k('KeyW'), back: k('KeyS'), left: k('KeyA'), right: k('KeyD'), sprint: k('ShiftLeft') || k('ShiftRight'), jump: hit('Space'), walk: k('AltLeft') };
    if (!this.alive) { for (const key in inp) inp[key] = false; }
    const obstacles = this.entities.obstacles(f.x, f.z, 12, null, this.net);
    const steps = Math.ceil(dt / (1 / 120));
    for (let i = 0; i < steps; i++) f.step(dt / steps, inp, this.camYaw, this.world, obstacles, this.aiming || firing);
    for (const e of f.events) {
      if (e.t === 'fall') this.net.send({ t: 'pdmg', d: e.d, c: 'fall' });
      if (e.t === 'hitbycar' && time - this.lastHitByCar > 0.8) { this.lastHitByCar = time; this.net.send({ t: 'pdmg', d: e.v * 2.5, c: 'car' }); this.fx.shake = 0.5; }
      if (e.t === 'climb') this.fx.splash(f.x, WATER_Y, f.z, 6);
    }
    if (f.swim && !this._wasSwim) { this.fx.splash(f.x, WATER_Y, f.z, 18, 1.3); this.audio.splash(); }
    this._wasSwim = f.swim;
    f.events.length = 0;
    this.me.x = f.x; this.me.y = f.y; this.me.z = f.z; this.me.yaw = f.yaw;
    const mode = !this.alive ? 'dead' : f.swim ? 'swim' : !f.grounded && f.vy < -3 ? 'fall' : f.mode;
    this.animCode = mode === 'swim' ? 5 : mode === 'fall' ? 7 : (this.aiming || firing) ? 4 : { idle: 0, walk: 1, run: 2, sprint: 3 }[mode] ?? 0;
    this.char.setWeapon(this.weapon);
    this.char.root.position.set(f.x, f.y, f.z); this.char.root.rotation.set(0, f.yaw, 0);
    this.char.animate(dt, mode, f.speed, this.camPitch, { aiming: (this.aiming || firing) && this.alive, punch: this.punchT || 0 });
    if (this.punchT > 0) this.punchT = Math.max(0, this.punchT - dt * 4);
    // footstep dust in rain? small detail: splash when running in rain
    if (this.env.wet > 0.5 && f.grounded && f.speed > 4 && Math.random() < dt * 6) this.fx.splash(f.x, f.y + 0.05, f.z, 2, 0.3);
  }

  // ------------------------------------------------ vehicle
  updateVehicle(dt, k, hit, wet, time) {
    const v = this.vehicle, b = v.body;
    const alive = this.alive && !v.wreck;
    if (v.wreck) b.dead = true;
    const inp = {
      fwd: alive && k('KeyW'), back: alive && k('KeyS'), steer: alive ? (k('KeyA') ? 1 : 0) - (k('KeyD') ? 1 : 0) : 0,
      hand: alive && k('Space'), up: alive && k('Space'), down: alive && (k('ShiftLeft') || k('ShiftRight')), rollL: alive && k('KeyQ'), rollR: alive && k('KeyE'),
      wheelie: alive && k('KeyX'),
    };
    if (v.cls === 'heli') inp.hand = false;
    const obstacles = this.entities.obstacles(b.x, b.z, 30, v.id, this.net);
    const steps = Math.ceil(dt / (1 / 120));
    for (let i = 0; i < steps; i++) b.step(dt / steps, inp, this.world, obstacles, wet);
    // events
    let crashD = 0;
    for (const e of b.events) {
      if (e.t === 'crash') {
        if (time - (this._crashT || 0) > 0.25) { this._crashT = time; this.audio.crash(e.v); this.fx.shake = Math.max(this.fx.shake, Math.min(1, e.v / 25)); for (let i = 0; i < 6; i++) this.fx.impact({ x: b.x + Math.sin(b.yaw) * b.hl, y: b.y + 0.6, z: b.z + Math.cos(b.yaw) * b.hl }, { x: 0, y: 1, z: 0 }, 'metal'); }
        crashD += e.dmg || 0;
        if (e.other && e.other.kind === 'player' && Math.abs(b.speed) > 5) this.net.send({ t: 'hit', k: 'p', id: e.other.id, dmg: Math.abs(b.speed) * 3.5, w: 'car' });
        if (v.cls === 'bike' && e.v > 13 && this.alive) { this.net.send({ t: 'pdmg', d: e.v * 2, c: 'crash' }); this.net.send({ t: 'exit' }); this.leaveVehicleLocal(); this.foot.vy = 4; this.foot.vx = b.vx * 0.6; this.foot.vz = b.vz * 0.6; return; }
        if (e.v > 18 && v.cls === 'car') this.net.send({ t: 'pdmg', d: (e.v - 18) * 3, c: 'crash' });
      }
      if (e.t === 'dmg') crashD += e.d;
      if (e.t === 'land' && e.v > 9) this.audio.crash(e.v * 0.6);
      if (e.t === 'sunk' && !this._sunk) { this._sunk = true; this.net.send({ t: 'vdmg', d: 99999 }); }
      if (e.t === 'water' && v.cls === 'heli' && Math.random() < 0.1) this.fx.splash(b.x, WATER_Y, b.z, 8, 2);
    }
    b.events.length = 0;
    if (crashD > 5) this.net.send({ t: 'vdmg', d: Math.round(crashD) });
    if (b.inWater && v.cls !== 'boat' && !this._splashed) { this._splashed = true; this.fx.splash(b.x, WATER_Y, b.z, 30, 2); this.audio.splash(); }
    if (!b.inWater) { this._splashed = false; this._sunk = false; }
    if (b.inWater && v.cls !== 'boat' && b.sink > 1.5 && this.alive) { this.net.send({ t: 'exit' }); this.leaveVehicleLocal(); return; }
    // run over peds / players
    if (Math.abs(b.speed) > 4.5) {
      const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), lx = Math.cos(b.yaw), lz = -Math.sin(b.yaw);
      for (const p of this.entities.peds.values()) {
        if (p.state === 3 || p.x === undefined || this.runoverSent.has(p.id)) continue;
        const dx = p.x - b.x, dz = p.z - b.z;
        if (Math.abs(dx * lx + dz * lz) < b.hw + 0.35 && Math.abs(dx * fx + dz * fz) < b.hl + 0.35 && Math.abs(p.y - b.y) < 2) {
          this.runoverSent.add(p.id); this.net.send({ t: 'runover', id: p.id });
          this.fx.impact({ x: p.x, y: 1, z: p.z }, { x: fx, y: 0.5, z: fz }, 'flesh'); this.audio.crash(8);
          b.vx *= 0.92; b.vz *= 0.92;
        }
      }
    }
    // effects
    if (v.cls === 'car' || v.cls === 'bike') {
      if (b.grounded && (b.slip > 0.22 || (inp.hand && Math.abs(b.speed) > 6) || (b.throttle > 0 && Math.abs(b.speed) < 6 && v.def.drive === 'rwd' && inp.fwd && v.def.accel > 9))) {
        for (const w of v.model.userData.wheels) if (!w.front) {
          const wp = w.pivot.getWorldPosition(new THREE.Vector3());
          if (Math.random() < 0.6) this.fx.tireSmoke(wp.x, wp.y - 0.3, wp.z, b.vx, b.vz);
          this.fx.skid(wp.x, b.y, wp.z, b.yaw, Math.max(0.3, Math.abs(b.speed) * dt * 1.05));
        }
      }
      if (v.hp < 35 && Math.random() < dt * 10) this.fx.smoke(b.x + Math.sin(b.yaw) * b.hl * 0.7, b.y + 1, b.z + Math.cos(b.yaw) * b.hl * 0.7, v.hp < 18 ? 0.1 : 0.45);
      if (v.hp < 15 && Math.random() < dt * 20) this.fx.fire(b.x + Math.sin(b.yaw) * b.hl * 0.7, b.y + 0.9, b.z + Math.cos(b.yaw) * b.hl * 0.7, 0.8);
    }
    if (v.cls === 'boat' && Math.abs(b.speed) > 3 && Math.random() < dt * 30) this.fx.splash(b.x - Math.sin(b.yaw) * b.hl, WATER_Y + 0.2, b.z - Math.cos(b.yaw) * b.hl, 2, 0.6 + Math.abs(b.speed) / 40);
    if (v.cls === 'heli' && b.rotor > 0.6) {
      const gh = this.world.groundHeight(b.x, b.z, b.y);
      if (b.y - gh < 14 && Math.random() < dt * 25) { if (this.world.isWater(b.x, b.z)) this.fx.splash(b.x + (Math.random() - 0.5) * 10, WATER_Y, b.z + (Math.random() - 0.5) * 10, 1, 1.2); else this.fx.dust(b.x, gh + 0.2, b.z, 1.2); }
    }
    if (hit('KeyH')) this.audio.horn();
    if (v.type === 'police' && hit('KeyL')) this.sirenOn = !this.sirenOn;
    // model
    const m = v.model, ud = m.userData;
    m.position.set(b.x, b.y, b.z);
    if (v.cls === 'bike') m.rotation.set(-b.wheelie, b.yaw, b.lean, 'YXZ');
    else m.rotation.set(b.pitch, b.yaw, b.roll, 'YXZ');
    for (const w of ud.wheels) { w.spin.rotation.x = b.wheelSpin / w.r; if (w.front) w.pivot.rotation.y = b.steer; }
    if (ud.rotor) { ud.rotor.rotation.y += b.rotor * dt * 40; ud.tailRotor.rotation.x += b.rotor * dt * 60; ud.rotorDisc.material.opacity = b.rotor * 0.18; }
    ud.lights.head.emissiveIntensity = 0.3 + this.env.night * 3;
    ud.lights.tail.emissiveIntensity = b.brakeOn ? 3 : 0.2 + this.env.night * 1.2;
    if (ud.extras.siren) { const ph = Math.floor(time * 6) % 2; ud.extras.siren.red.material.emissiveIntensity = this.sirenOn ? (ph ? 4 : 0.1) : 0; ud.extras.siren.blue.material.emissiveIntensity = this.sirenOn ? (ph ? 0.1 : 4) : 0; }
    this.headLight.intensity = this.headLight.parent ? this.env.night * 260 : 0;
    setVehicleWrecked(m, !!v.wreck);
    this.char.animate(dt, v.cls === 'bike' ? 'bike' : 'drive', 0, this.camPitch, { steer: b.steer * 2, lean: 0, aiming: this.aiming });
    this.char.setWeapon(this.aiming ? this.weapon : 'fist');
    this.me.x = b.x; this.me.y = b.y; this.me.z = b.z; this.me.yaw = b.yaw;
    this.animCode = this.aiming ? 6 : 0;
    // drive-by aiming only with light weapons
    this.aiming = this.alive && !this.uiOpen && this.input.mouse.r && (this.weapon === 'pistol' || this.weapon === 'smg') && v.cls !== 'heli';
    // audio
    this.audio.engine(alive, b.rpm, b.throttle, v.cls);
    this.audio.rotor(v.cls === 'heli' ? b.rotor : 0);
    if (v.cls === 'heli') this.audio.engine(false, 0, 0, 'heli');
  }

  // ------------------------------------------------ camera
  updateCamera(dt, time) {
    const cam = this.camera;
    const v = this.vehicle;
    let pivot, dist, fovT = settings.fov;
    const mult = [1, 1.45, 0.75][this.camDistMode];
    if (v) {
      const b = v.body, ud = v.model.userData;
      pivot = new THREE.Vector3(b.x, b.y + (ud.camH || 2) * 0.75, b.z);
      dist = (v.cls === 'heli' ? 15 : v.cls === 'boat' ? 11 : v.cls === 'bike' ? 5.2 : v.def.len * 1.05 + 3.2) * mult;
      // auto-center behind vehicle when moving
      if (time - this.lastMouse > 1.2 && Math.abs(b.speed) > 3 && !this.aiming) {
        const behind = b.speed >= -1 ? b.yaw : b.yaw + Math.PI;
        this.camYaw += angleDiff(this.camYaw, behind) * Math.min(1, dt * 2.2);
        this.camPitch += (-0.2 - this.camPitch) * Math.min(1, dt * 1.5);
      }
      fovT += clamp(Math.abs(b.speed) - 15, 0, 60) * 0.25;
      if (this.aiming) { dist *= 0.7; }
    } else {
      const f = this.foot;
      this.aimBlend += ((this.aiming ? 1 : 0) - this.aimBlend) * Math.min(1, dt * 12);
      const a = this.aimBlend;
      pivot = new THREE.Vector3(f.x, f.y + 1.55 - (f.swim ? 0.6 : 0), f.z);
      // shoulder offset (camera right = -local X of camera)
      const rx = -Math.cos(this.camYaw), rz = Math.sin(this.camYaw);
      pivot.x += rx * 0.55 * a + rx * 0.25; pivot.z += rz * 0.55 * a + rz * 0.25;
      dist = (4.4 - 2.6 * a) * mult;
      if (this.aiming && this.weapon === 'sniper') { fovT = 14; dist = 0.3; }
      else fovT -= a * 18;
      if (this.foot.mode === 'sprint') fovT += 4;
    }
    const cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
    const fwd = new THREE.Vector3(Math.sin(this.camYaw) * cp, sp, Math.cos(this.camYaw) * cp);
    // collision: pull camera in front of walls
    const r = this.world.raycast(pivot.x, pivot.y, pivot.z, -fwd.x, -fwd.y, -fwd.z, dist + 0.3);
    const d = r.hit ? Math.max(0.4, r.t - 0.3) : dist;
    const target = pivot.clone().addScaledVector(fwd, -d);
    const gh = this.world.groundHeight(target.x, target.z, target.y + 1);
    if (target.y < gh + 0.3) target.y = gh + 0.3;
    if (target.y < WATER_Y + 0.4 && this.world.isWater(target.x, target.z)) target.y = WATER_Y + 0.4;
    if (v) { this._camPos = this._camPos ? this._camPos.lerp(target, Math.min(1, dt * 14)) : target.clone(); cam.position.copy(this._camPos); }
    else { cam.position.copy(target); this._camPos = target.clone(); }
    cam.lookAt(cam.position.clone().add(fwd));
    if (this.fx.shake > 0) {
      const s = this.fx.shake * 0.08;
      cam.position.x += (Math.random() - 0.5) * s; cam.position.y += (Math.random() - 0.5) * s; cam.position.z += (Math.random() - 0.5) * s;
      cam.rotation.z += (Math.random() - 0.5) * s * 0.3;
    }
    if (Math.abs(cam.fov - fovT) > 0.05) { cam.fov += (fovT - cam.fov) * Math.min(1, dt * 8); cam.updateProjectionMatrix(); }
    this.camFwd = fwd;
    // hide own body in first-person-like scope
    this.char.mesh.visible = !(this.aiming && this.weapon === 'sniper' && !v) && (v || d > 1.0);
    this.hud.crosshair(this.aiming ? (this.weapon === 'sniper' && !v ? 'scope' : 'cross') : (!v && this.weapon !== 'fist' ? 'dot' : null));
  }

  // ------------------------------------------------ combat
  switchWeapon(w) {
    if (!w || w === this.weapon) return;
    this.weapon = w; this.reloadT = 0; this.fireCd = 0.25;
    this.audio.tone([[300, 0.05]], 'square', 0.04);
  }
  reload() {
    const w = this.weapon, def = D.WEAPONS[w];
    if (w === 'fist' || this.reloadT > 0) return;
    const total = this.profile.weapons[w] ?? 0;
    if (this.mag[w] >= Math.min(def.mag, total)) return;
    this.reloadT = def.reload;
    this.audio.tone([[220, 0.05], [330, 0.05]], 'square', 0.04);
  }
  updateCombat(dt, k, time) {
    this.fireCd -= dt;
    const w = this.weapon, def = D.WEAPONS[w];
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) { this.reloadT = 0; this.mag[w] = Math.min(def.mag, this.profile.weapons[w] ?? 0); }
      return;
    }
    if (!this.alive || this.uiOpen) return;
    if (w !== 'fist' && (this.mag[w] ?? 0) <= 0 && (this.profile.weapons[w] ?? 0) > 0) { this.reload(); return; }
    const lmb = this.input.mouse.l;
    if (!lmb) { this._semiReady = true; return; }
    if (this.vehicle && !this.aiming) return;
    if (this.fireCd > 0) return;
    if (!def.auto && !this._semiReady) return;
    this._semiReady = false;
    if (w === 'fist') return this.punch();
    if ((this.mag[w] ?? 0) <= 0) { if ((this.profile.weapons[w] ?? 0) > 0) this.reload(); else { this.audio.tone([[140, 0.04]], 'square', 0.05); this.fireCd = 0.3; } return; }
    this.fireCd = 60 / def.rpm;
    this.mag[w]--; this.profile.weapons[w] = Math.max(0, (this.profile.weapons[w] ?? 0) - 1);
    // aim ray from camera
    const cam = this.camera, fwd = this.camFwd.clone();
    const moving = this.vehicle ? 1.5 : (this.foot.speed > 2 ? 1.6 : 1);
    const spreadBase = def.spread * (this.aiming ? 0.55 : 1.4) * moving;
    const camDist = cam.position.distanceTo(this.vehicle ? new THREE.Vector3(this.me.x, this.me.y + 1.2, this.me.z) : new THREE.Vector3(this.foot.x, this.foot.y + 1.5, this.foot.z));
    const origin = cam.position.clone().addScaledVector(fwd, camDist + 0.6);
    const muzzle = new THREE.Vector3();
    if (this.vehicle) muzzle.copy(origin); else { this.char.mesh.updateMatrixWorld(true); this.char.muzzleWorld(muzzle); }
    if (def.explosive) {
      this.spawnRocket(muzzle, fwd);
      this.net.send({ t: 'shot', o: [muzzle.x, muzzle.y, muzzle.z], d: [fwd.x, fwd.y, fwd.z], w: D.WEAPON_ORDER.indexOf(w) });
      this.audio.shot('rpg', 0, 0, 0, true); this.fx.muzzle(muzzle, fwd, true); this.fx.shake = Math.max(this.fx.shake, 0.3);
      return;
    }
    let firstHit = null;
    for (let p = 0; p < def.pellets; p++) {
      const dir = fwd.clone();
      if (spreadBase > 0) { dir.x += (Math.random() - 0.5) * 2 * spreadBase; dir.y += (Math.random() - 0.5) * 2 * spreadBase; dir.z += (Math.random() - 0.5) * 2 * spreadBase; dir.normalize(); }
      const wr = this.world.raycast(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, def.range);
      const er = this.entities.raycast(origin, dir, Math.min(wr.t, def.range));
      let end, normal = new THREE.Vector3(wr.nx, wr.ny, wr.nz), kind = 'concrete';
      if (er.kind) {
        end = origin.clone().addScaledVector(dir, er.t);
        let dmg = def.dmg * (er.hs ? 2 : 1);
        if (w === 'shotgun') dmg *= clamp(1.3 - er.t / def.range, 0.3, 1.1);
        this.net.send({ t: 'hit', k: er.kind, id: er.id, dmg: Math.round(dmg), hs: er.hs ? 1 : 0, w: D.WEAPON_ORDER.indexOf(w) });
        kind = er.metal ? 'metal' : 'flesh';
        normal.copy(dir).negate();
        this.hud.hitmark(false);
      } else end = origin.clone().addScaledVector(dir, Math.min(wr.t, def.range));
      if (p === 0) firstHit = end;
      this.fx.tracer(muzzle, end);
      if (wr.hit || er.kind) this.fx.impact(end, normal, kind);
    }
    const dirToHit = firstHit.clone().sub(muzzle).normalize();
    this.fx.muzzle(muzzle, dirToHit, w === 'shotgun' || w === 'sniper');
    this.audio.shot(w, 0, 0, 0, true);
    this.net.send({ t: 'shot', o: [muzzle.x, muzzle.y, muzzle.z], d: [dirToHit.x, dirToHit.y, dirToHit.z], w: D.WEAPON_ORDER.indexOf(w), h: [firstHit.x, firstHit.y, firstHit.z] });
    // recoil
    const rec = { pistol: 0.012, smg: 0.008, shotgun: 0.05, rifle: 0.01, sniper: 0.08 }[w] || 0.01;
    this.camPitch += rec * (this.aiming ? 0.6 : 1); this.camYaw += (Math.random() - 0.5) * rec * 0.6;
    this.fx.shake = Math.max(this.fx.shake, w === 'shotgun' || w === 'sniper' ? 0.25 : 0.06);
  }
  punch() {
    this.fireCd = 0.45; this.punchT = 1;
    this.net.send({ t: 'shot', o: [this.foot.x, this.foot.y + 1.4, this.foot.z], d: [Math.sin(this.foot.yaw), 0, Math.cos(this.foot.yaw)], w: 0 });
    const fx = Math.sin(this.foot.yaw), fz = Math.cos(this.foot.yaw);
    const tryHit = (map, kind) => {
      for (const e of map.values()) {
        if (e.x === undefined || e.inVeh || e.state === 3) continue;
        const dx = e.x - this.foot.x, dz = e.z - this.foot.z, d = Math.hypot(dx, dz);
        if (d < 1.9 && (dx * fx + dz * fz) / (d || 1) > 0.5) { this.net.send({ t: 'hit', k: kind, id: e.id, dmg: 12, w: 0 }); this.audio.crash(4); this.hud.hitmark(false); return true; }
      }
    };
    tryHit(this.entities.players, 'p') || tryHit(this.entities.peds, 'n');
  }
  spawnRocket(pos, dir) {
    const m = new THREE.Mesh(this.rocketGeo, this.rocketMat);
    m.position.copy(pos); m.lookAt(pos.clone().add(dir));
    this.scene.add(m);
    this.rockets.push({ m, pos: pos.clone(), dir: dir.clone(), life: 6 });
  }
  updateRockets(dt) {
    for (const r of this.rockets) {
      const step = 75 * dt;
      const wr = this.world.raycast(r.pos.x, r.pos.y, r.pos.z, r.dir.x, r.dir.y, r.dir.z, step);
      const er = this.entities.raycast(r.pos, r.dir, Math.min(step, wr.t));
      const wHit = r.pos.y < WATER_Y && this.world.isWater(r.pos.x, r.pos.z);
      if (wr.hit || er.kind || wHit || r.life <= 0) {
        const t = er.kind ? er.t : Math.min(wr.t, step);
        r.pos.addScaledVector(r.dir, t);
        this.net.send({ t: 'explode', p: [r.pos.x, r.pos.y, r.pos.z] });
        r.dead = true; this.scene.remove(r.m);
        continue;
      }
      r.pos.addScaledVector(r.dir, step); r.life -= dt;
      r.dir.y -= dt * 0.02; r.dir.normalize();
      r.m.position.copy(r.pos);
      this.fx.smoke(r.pos.x, r.pos.y, r.pos.z, 0.6, 0.5);
      this.fx.add.emit({ x: r.pos.x, y: r.pos.y, z: r.pos.z, life: 0.08, s0: 0.6, s1: 0.1, c0: [4, 2, 0.6] });
    }
    this.rockets = this.rockets.filter((r) => !r.dead);
  }

  // ------------------------------------------------ interactions
  updateInteractions(hit) {
    if (this.uiOpen || !this.alive) { this.hud.prompt(null); return; }
    let prompt = null;
    // shops
    let shop = null;
    for (const s of this.world.shops) {
      const d = Math.hypot(s.x - this.me.x, s.z - this.me.z);
      if (d < (this.vehicle ? 9 : 3)) { shop = s; break; }
    }
    if (shop && (!this.vehicle || shop.type === 'spray')) {
      prompt = `Press <b>E</b> &mdash; ${shop.name}`;
      if (hit('KeyE')) { this.openUI('shop'); this.hud.openShop(shop); return; }
    }
    if (!this.vehicle) {
      const nv = this.entities.nearestVehicle(this.foot.x, this.foot.z, 6);
      if (nv && !prompt) prompt = `Press <b>F</b> to ${nv.kind === 't' ? 'jack' : 'enter'} ${nv.e.def.name}`;
      if (hit('KeyF') && nv && !this.enterPending) { this.enterPending = true; this.net.send({ t: 'enter', k: nv.kind, id: nv.e.id }); setTimeout(() => (this.enterPending = false), 1500); }
    } else {
      if (hit('KeyF')) { this.net.send({ t: 'exit' }); this.leaveVehicleLocal(); }
      if (this.vehicle?.type === 'police' && !prompt) prompt = 'Press <b>L</b> for siren';
    }
    this.hud.prompt(prompt);
  }

  // ------------------------------------------------ markers & blips
  updateMarkers(time, serverNow) {
    for (const m of this.shopMarkers) m.userData.mat.uniforms.uTime.value = time;
    this.missionMarker.userData.mat.uniforms.uTime.value = time;
    const m = this.mission;
    this.missionMarker.visible = false; this.checkpoint.visible = false;
    if (!m) return;
    let target = null;
    if (m.type === 'courier') target = m.points[m.stage];
    else if (m.type === 'delivery') {
      if (m.stage === 0) { const v = this.entities.vehicles.get(m.vid); if (v && v.x !== undefined) target = { x: v.x, y: v.y + 2.5, z: v.z, small: true }; }
      else target = m.points[1];
    } else if (m.type === 'hit') { const p = this.entities.peds.get(m.pedId); if (p && p.x !== undefined) target = { x: p.x, y: p.y + 2.4, z: p.z, small: true }; }
    else if (m.stage === 1 && m.points[m.idx]) {
      const p = m.points[m.idx], next = m.points[m.idx + 1];
      this.checkpoint.visible = true;
      const y = m.type === 'heli' ? p.y : (m.type === 'boat' ? 4 : 5);
      this.checkpoint.position.set(p.x, y, p.z);
      this.checkpoint.scale.setScalar(p.r / 8);
      if (next) this.checkpoint.lookAt(next.x, m.type === 'heli' ? next.y : y, next.z); else this.checkpoint.lookAt(this.me.x, y, this.me.z);
      this.checkpoint.rotation.z = time;
    }
    if (target) {
      this.missionMarker.visible = true;
      this.missionMarker.position.set(target.x, target.small ? target.y : (target.y || 0) + 0.15, target.z);
      this.missionMarker.scale.setScalar(target.small ? 0.35 : 1);
    }
  }

  blips(full) {
    const out = [];
    const shopCol = { gun: '#ef4444', cars: '#3b82f6', spray: '#f97316', hospital: '#f5f5f5', jobs: '#9ef01a' };
    const label = { gun: 'G', cars: 'C', spray: 'S', hospital: 'H', jobs: 'J' };
    for (const s of this.world.shops) out.push({ x: s.x, z: s.z, color: shopCol[s.type], shape: 'sq', r: 6, label: label[s.type], edge: false });
    for (const e of this.entities.players.values()) if (e.x !== undefined) out.push({ x: e.x, z: e.z, color: '#' + (e.color || 0x3b82f6).toString(16).padStart(6, '0'), r: 4.5, edge: true });
    for (const c of this.entities.cops.values()) if (c.x !== undefined) out.push({ x: c.x, z: c.z, color: c.kind ? '#60a5fa' : '#ef4444', r: 3.5, flash: true, edge: false });
    if (this.personalBlip) { const v = this.entities.vehicles.get(this.personalBlip.id); if (v && v.x !== undefined && !v.driver) out.push({ x: v.x, z: v.z, color: '#22d3ee', shape: 'sq', r: 4, edge: true }); }
    const m = this.mission;
    if (m) {
      if (m.type === 'courier') out.push({ x: m.points[m.stage].x, z: m.points[m.stage].z, color: '#ffd23f', r: 6, edge: true });
      else if (m.type === 'delivery') {
        if (m.stage === 0) { const v = this.entities.vehicles.get(m.vid); out.push({ x: v?.x ?? m.points[0].x, z: v?.z ?? m.points[0].z, color: '#ffd23f', r: 5, edge: true, flash: true }); }
        else out.push({ x: m.points[1].x, z: m.points[1].z, color: '#ffd23f', r: 6, edge: true });
      } else if (m.type === 'hit') { const p = this.entities.peds.get(m.pedId); const q = p && p.x !== undefined ? p : m.points[0]; out.push({ x: q.x, z: q.z, color: '#ef4444', r: 5, edge: true, flash: true }); }
      else if (m.stage === 1 && m.points[m.idx]) out.push({ x: m.points[m.idx].x, z: m.points[m.idx].z, color: '#ffd23f', r: 6, edge: true });
    }
    if (this.hud.waypoint) out.push({ x: this.hud.waypoint.x, z: this.hud.waypoint.z, color: '#c86bfa', r: 5, edge: true });
    return out;
  }

  updateLamps(dt, night) {
    this.lampT -= dt;
    if (!this.lampLights.length) return;
    if (this.lampT <= 0) {
      this.lampT = 0.4;
      const c = this.camera.position;
      const lamps = this.city.lampPositions;
      const best = [];
      for (const p of lamps) {
        const d = (p.x - c.x) ** 2 + (p.z - c.z) ** 2;
        if (d > 160 * 160) continue;
        best.push([d, p]);
      }
      best.sort((a, b) => a[0] - b[0]);
      this.lampLights.forEach((l, i) => { if (best[i]) l.position.copy(best[i][1]); l.userData.on = !!best[i]; });
    }
    for (const l of this.lampLights) l.intensity = l.userData.on ? night * 28 : 0;
  }
}

const r2 = (v) => Math.round(v * 100) / 100;
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

window.game = new Game();
