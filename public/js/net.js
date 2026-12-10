// WebSocket client with server time sync.
export class Net {
  constructor(onMsg, onStatus) {
    this.onMsg = onMsg; this.onStatus = onStatus || (() => {});
    this.offset = 0; this.bestRtt = Infinity; this.rtt = 0; this.samples = [];
    this.connect();
  }
  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = this.ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.onopen = () => {
      this.onStatus('open');
      this.ping();
      clearInterval(this._pi); this._pi = setInterval(() => this.ping(), 2000);
    };
    ws.onclose = () => { clearInterval(this._pi); this.onStatus('closed'); };
    ws.onerror = () => {};
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'pong') {
        const now = performance.now() / 1000;
        const rtt = now - m.c;
        this.samples.push({ rtt, off: m.s + rtt / 2 - now });
        if (this.samples.length > 10) this.samples.shift();
        const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
        if (!this._synced) { this.offset = best.off; this._synced = true; }
        else this.offset += (best.off - this.offset) * 0.2;
        this.rtt = rtt;
        return;
      }
      if (m.t === 'snap' && !this._synced) { this.offset = m.s - performance.now() / 1000; this._synced = true; }
      this.onMsg(m);
    };
  }
  get open() { return this.ws && this.ws.readyState === 1; }
  ping() { this.send({ t: 'ping', c: performance.now() / 1000 }); }
  send(o) { if (this.open) this.ws.send(JSON.stringify(o)); }
  serverNow() { return performance.now() / 1000 + this.offset; }
}

export class Input {
  constructor(el) {
    this.el = el; this.keys = new Set(); this.pressed = new Set(); this.mouse = { dx: 0, dy: 0, l: false, r: false, lp: false, wheel: 0 };
    this.locked = false; this.blocked = false; this.free = false; this.mx = -1; this.my = -1;
    addEventListener('keydown', (e) => {
      if (this.blocked && e.code !== 'Escape' && e.code !== 'Enter') return;
      if (['Tab', 'Space', 'Backspace'].includes(e.code) || (e.ctrlKey && e.code === 'KeyW')) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => { this.keys.delete(e.code); });
    addEventListener('blur', () => { this.keys.clear(); this.mouse.l = this.mouse.r = false; });
    addEventListener('mousemove', (e) => {
      this.mx = e.clientX; this.my = e.clientY;
      if (this.active) { this.mouse.dx += e.movementX; this.mouse.dy += e.movementY; }
    });
    document.addEventListener('mouseleave', () => { this.mx = -1; this.my = -1; });
    addEventListener('mousedown', (e) => {
      if (!this.active) return;
      if (e.button === 0) { this.mouse.l = true; this.mouse.lp = true; }
      if (e.button === 2) this.mouse.r = true;
    });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.l = false; if (e.button === 2) this.mouse.r = false; });
    addEventListener('contextmenu', (e) => { if (this.active || e.target === this.el) e.preventDefault(); });
    addEventListener('wheel', (e) => { if (this.active) this.mouse.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.el;
      if (!this.locked) { this.mouse.l = this.mouse.r = false; }
      if (this.onLockChange) this.onLockChange(this.locked);
    });
  }
  // active = mouse drives the game (pointer locked, or free-mouse fallback)
  get active() { return this.locked || this.free; }
  lock(fromGesture) {
    if (this.locked || this.free) return;
    let p;
    try { p = this.el.requestPointerLock({ unadjustedMovement: false }); }
    catch (e) { if (fromGesture) this.enableFree(e.name); return; }
    if (p && p.catch) p.catch((e) => {
      // SecurityError = "exited lock too recently": transient, keep trying on next click
      if (fromGesture && e && e.name !== 'SecurityError') this.enableFree(e.name);
    });
    else if (fromGesture) {
      // older browsers: no promise; fall back if the lock didn't take
      setTimeout(() => { if (!this.locked) this.enableFree('timeout'); }, 600);
    }
  }
  enableFree(why) {
    if (this.free) return;
    this.free = true;
    this.el.style.cursor = 'crosshair';
    if (this.onFree) this.onFree(why);
  }
  unlock() { if (this.locked) document.exitPointerLock(); }
  down(c) { return this.keys.has(c); }
  hit(c) { return this.pressed.has(c); }
  endFrame() { this.pressed.clear(); this.mouse.dx = 0; this.mouse.dy = 0; this.mouse.lp = false; this.mouse.wheel = 0; }
}
