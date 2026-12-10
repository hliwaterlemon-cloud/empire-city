// Fully synthesized positional audio (WebAudio): engines, rotors, guns, explosions, sirens, ambience.
export class AudioSys {
  constructor() { this.ctx = null; this.volume = 0.7; this.enabled = true; }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC();
    this.master = c.createGain(); this.master.gain.value = this.volume;
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 5;
    this.master.connect(comp); comp.connect(c.destination);
    const len = c.sampleRate * 2;
    this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.brown = c.createBuffer(1, len, c.sampleRate);
    const b = this.brown.getChannelData(0); let last = 0;
    for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; b[i] = last * 3.5; }
    this._engine(); this._rotor(); this._ambient(); this._siren();
  }
  setVolume(v) { this.volume = v; if (this.master) this.master.gain.value = v; }
  _src(buf, loop = true) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.loop = loop; return s; }
  _panner(x, y, z, ref = 10) {
    const p = this.ctx.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = ref; p.maxDistance = 2000; p.rolloffFactor = 1.1;
    if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; } else p.setPosition(x, y, z);
    p.connect(this.master); return p;
  }
  listener(cam) {
    if (!this.ctx) return;
    const L = this.ctx.listener, p = cam.position;
    const f = cam.getWorldDirection(this._f || (this._f = cam.position.clone()));
    if (L.positionX) {
      const t = this.ctx.currentTime;
      L.positionX.setTargetAtTime(p.x, t, 0.02); L.positionY.setTargetAtTime(p.y, t, 0.02); L.positionZ.setTargetAtTime(p.z, t, 0.02);
      L.forwardX.setTargetAtTime(f.x, t, 0.02); L.forwardY.setTargetAtTime(f.y, t, 0.02); L.forwardZ.setTargetAtTime(f.z, t, 0.02);
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    } else { L.setPosition(p.x, p.y, p.z); L.setOrientation(f.x, f.y, f.z, 0, 1, 0); }
  }
  _engine() {
    const c = this.ctx;
    const g = c.createGain(); g.gain.value = 0;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900; lp.Q.value = 2;
    const o1 = c.createOscillator(); o1.type = 'sawtooth';
    const o2 = c.createOscillator(); o2.type = 'square';
    const g1 = c.createGain(); g1.gain.value = 0.35; const g2 = c.createGain(); g2.gain.value = 0.25;
    const n = this._src(this.brown); const ng = c.createGain(); ng.gain.value = 0.5;
    o1.connect(g1).connect(lp); o2.connect(g2).connect(lp); n.connect(ng).connect(lp);
    lp.connect(g); g.connect(this.master);
    o1.start(); o2.start(); n.start();
    this.eng = { g, lp, o1, o2 };
  }
  engine(active, rpm, throttle, cls) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, e = this.eng;
    const base = cls === 'bike' ? 55 : cls === 'boat' ? 35 : 32;
    const f = base + rpm * (cls === 'bike' ? 260 : 170);
    e.o1.frequency.setTargetAtTime(f, t, 0.05); e.o2.frequency.setTargetAtTime(f * 0.5, t, 0.05);
    e.lp.frequency.setTargetAtTime(300 + rpm * 1600 + (throttle ? 600 : 0), t, 0.08);
    e.g.gain.setTargetAtTime(active && cls !== 'heli' ? 0.09 + (throttle ? 0.07 : 0) : 0, t, 0.1);
  }
  _rotor() {
    const c = this.ctx;
    const n = this._src(this.noise); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
    const am = c.createGain(); am.gain.value = 0.5;
    const lfo = c.createOscillator(); lfo.frequency.value = 18; const lg = c.createGain(); lg.gain.value = 0.5;
    lfo.connect(lg).connect(am.gain);
    const g = c.createGain(); g.gain.value = 0;
    n.connect(lp).connect(am).connect(g).connect(this.master);
    n.start(); lfo.start();
    this.rot = { g, lfo, lp };
  }
  rotor(level) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.rot.g.gain.setTargetAtTime(level * 0.35, t, 0.1);
    this.rot.lfo.frequency.setTargetAtTime(4 + level * 16, t, 0.1);
    this.rot.lp.frequency.setTargetAtTime(250 + level * 450, t, 0.1);
  }
  _ambient() {
    const c = this.ctx;
    const n = this._src(this.brown); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 400;
    const g = c.createGain(); g.gain.value = 0.05; n.connect(lp).connect(g).connect(this.master); n.start();
    const r = this._src(this.noise); const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500;
    const rg = c.createGain(); rg.gain.value = 0; r.connect(hp).connect(rg).connect(this.master); r.start();
    const w = this._src(this.noise); const wl = c.createBiquadFilter(); wl.type = 'bandpass'; wl.frequency.value = 600; wl.Q.value = 0.5;
    const wg = c.createGain(); wg.gain.value = 0; w.connect(wl).connect(wg).connect(this.master); w.start();
    this.amb = { g, rg, wg, wl };
  }
  ambient(city, rain, wind) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.amb.g.gain.setTargetAtTime(0.03 + city * 0.05, t, 0.5);
    this.amb.rg.gain.setTargetAtTime(rain * 0.09, t, 0.5);
    this.amb.wg.gain.setTargetAtTime(wind * 0.12, t, 0.2);
    this.amb.wl.frequency.setTargetAtTime(400 + wind * 900, t, 0.2);
  }
  _siren() {
    const c = this.ctx;
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = 900;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.5; const lg = c.createGain(); lg.gain.value = 350;
    lfo.connect(lg).connect(o.frequency);
    const g = c.createGain(); g.gain.value = 0;
    const p = this._panner(0, 0, 0, 25);
    o.connect(g).connect(p); o.start(); lfo.start();
    this.sir = { g, p };
  }
  siren(on, x, y, z) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sir.g.gain.setTargetAtTime(on ? 0.22 : 0, t, 0.2);
    if (on) { const p = this.sir.p; if (p.positionX) { p.positionX.setTargetAtTime(x, t, 0.05); p.positionY.setTargetAtTime(y, t, 0.05); p.positionZ.setTargetAtTime(z, t, 0.05); } }
  }
  shot(kind, x, y, z, local) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const out = local ? this.master : this._panner(x, y, z, 14);
    const n = this._src(this.noise, false);
    const bp = c.createBiquadFilter(); bp.type = 'lowpass';
    const heavy = kind === 'shotgun' || kind === 'sniper' || kind === 'rpg';
    bp.frequency.value = kind === 'smg' ? 3500 : heavy ? 1800 : 2600;
    const g = c.createGain(); const vol = (heavy ? 0.9 : 0.6) * (local ? 0.8 : 1);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + (heavy ? 0.5 : 0.22));
    n.connect(bp).connect(g).connect(out); n.start(t, Math.random()); n.stop(t + 0.6);
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(heavy ? 110 : 150, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
    const og = c.createGain(); og.gain.setValueAtTime(vol * 0.9, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(og).connect(out); o.start(t); o.stop(t + 0.2);
  }
  boom(x, y, z, s = 1) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, out = this._panner(x, y, z, 40);
    const n = this._src(this.brown, false); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(1200, t); lp.frequency.exponentialRampToValueAtTime(120, t + 1.5);
    const g = c.createGain(); g.gain.setValueAtTime(2.2 * s, t); g.gain.exponentialRampToValueAtTime(0.001, t + 2.2);
    n.connect(lp).connect(g).connect(out); n.start(t); n.stop(t + 2.3);
    const o = c.createOscillator(); o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(25, t + 0.8);
    const og = c.createGain(); og.gain.setValueAtTime(1.2 * s, t); og.gain.exponentialRampToValueAtTime(0.001, t + 1);
    o.connect(og).connect(out); o.start(t); o.stop(t + 1);
  }
  crash(v, x, y, z) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, out = x === undefined ? this.master : this._panner(x, y, z, 15);
    const n = this._src(this.noise, false); const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 0.8;
    const g = c.createGain(); const vol = Math.min(1, v / 20) * 0.9;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    n.connect(bp).connect(g).connect(out); n.start(t, Math.random()); n.stop(t + 0.5);
    const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = 220 + Math.random() * 300;
    const og = c.createGain(); og.gain.setValueAtTime(vol * 0.2, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    o.connect(og).connect(out); o.start(t); o.stop(t + 0.6);
  }
  horn(x, y, z) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime, out = x === undefined ? this.master : this._panner(x, y, z, 15);
    for (const f of [392, 494]) {
      const o = c.createOscillator(); o.type = 'square'; o.frequency.value = f;
      const lp = c.createBiquadFilter(); lp.frequency.value = 1800;
      const g = c.createGain(); g.gain.setValueAtTime(0.0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.02); g.gain.setValueAtTime(0.12, t + 0.35); g.gain.linearRampToValueAtTime(0, t + 0.42);
      o.connect(lp).connect(g).connect(out); o.start(t); o.stop(t + 0.45);
    }
  }
  tone(seq, type = 'sine', vol = 0.15) {
    if (!this.ctx) return;
    const c = this.ctx; let t = c.currentTime;
    for (const [f, d] of seq) {
      const o = c.createOscillator(); o.type = type; o.frequency.value = f;
      const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + d * 0.95);
      o.connect(g).connect(this.master); o.start(t); o.stop(t + d); t += d * 0.8;
    }
  }
  thunder() {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime + 0.5 + Math.random() * 1.5;
    const n = this._src(this.brown, false); const lp = c.createBiquadFilter(); lp.frequency.value = 300;
    const g = c.createGain(); g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(1.2, t + 0.15); g.gain.exponentialRampToValueAtTime(0.001, t + 4);
    n.connect(lp).connect(g).connect(this.master); n.start(t); n.stop(t + 4);
  }
  splash() {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const n = this._src(this.noise, false); const lp = c.createBiquadFilter(); lp.frequency.value = 1500;
    const g = c.createGain(); g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
    n.connect(lp).connect(g).connect(this.master); n.start(t); n.stop(t + 0.9);
  }
}
