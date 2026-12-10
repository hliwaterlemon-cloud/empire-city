// HUD, minimap, big map, phone, shops, scoreboard, chat, notifications.
import { W, D, ISLAND, PARK, STATUE, WATER_BOUNDS, avenueX, streetZ, NX, NZ } from '/shared/world.js';
import { VEHICLES, WEAPONS, WEAPON_ORDER, BUYABLE_VEHICLES, MISSIONS, ARMOR_PRICE, HEAL_PRICE, REPAIR_PRICE } from '/shared/defs.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => '$' + Math.round(n).toLocaleString('en-US');
const MAP = { x0: -720, x1: 720, z0: -780, z1: 1000, s: 0.6 };
const AVENUES = ['West End Ave', 'Amsterdam Ave', 'Columbus Ave', 'Central Park W', 'Liberty Ave', 'Madison Ave', 'Lexington Ave', 'Third Ave', 'River Drive'];

export class HUD {
  constructor(world, game) {
    this.world = world; this.game = game;
    this.mini = $('minimap'); this.mctx = this.mini.getContext('2d');
    this.mapImg = this._renderMap();
    this.lastMoney = null; this.notes = []; this.waypoint = null; this.route = null;
    this.phoneStack = []; this.shopOpen = null;
    $('bigmap-c').addEventListener('click', (e) => this._mapClick(e));
    $('bigmap-c').addEventListener('contextmenu', (e) => { e.preventDefault(); this.setWaypoint(null); this.drawBigMap(); });
  }

  _renderMap() {
    const w = Math.ceil((MAP.x1 - MAP.x0) * MAP.s), h = Math.ceil((MAP.z1 - MAP.z0) * MAP.s);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d');
    const X = (v) => (v - MAP.x0) * MAP.s, Z = (v) => (v - MAP.z0) * MAP.s;
    x.fillStyle = '#1a4458'; x.fillRect(0, 0, w, h);
    // far shores
    x.fillStyle = '#2a2d2a';
    x.fillRect(0, 0, w, Z(WATER_BOUNDS.z0) + 2);
    // island
    x.fillStyle = '#34383d'; x.fillRect(X(ISLAND.x0), Z(ISLAND.z0), (ISLAND.x1 - ISLAND.x0) * MAP.s, (ISLAND.z1 - ISLAND.z0) * MAP.s);
    x.fillStyle = '#62676e';
    for (let i = 0; i <= NX; i++) x.fillRect(X(avenueX(i) - 12), Z(-D / 2), 24 * MAP.s, D * MAP.s);
    for (let j = 0; j <= NZ; j++) x.fillRect(X(-W / 2), Z(streetZ(j) - 8), W * MAP.s, 16 * MAP.s);
    x.fillStyle = '#2f6a37'; x.fillRect(X(PARK.x0), Z(PARK.z0), (PARK.x1 - PARK.x0) * MAP.s, (PARK.z1 - PARK.z0) * MAP.s);
    const p = PARK.pond; x.fillStyle = '#1a4458'; x.beginPath(); x.ellipse(X(p.x), Z(p.z), p.rx * MAP.s, p.rz * MAP.s, 0, 0, 7); x.fill();
    x.fillStyle = '#3f444b';
    for (const b of this.world.buildings) x.fillRect(X(b.x0), Z(b.z0), (b.x1 - b.x0) * MAP.s, (b.z1 - b.z0) * MAP.s);
    x.fillStyle = '#6b5236';
    for (const q of this.world.piers) x.fillRect(X(q.x0), Z(q.z0), (q.x1 - q.x0) * MAP.s, (q.z1 - q.z0) * MAP.s);
    x.fillStyle = '#3a5a3a'; x.beginPath(); x.arc(X(STATUE.x), Z(STATUE.z), STATUE.r * MAP.s, 0, 7); x.fill();
    return c;
  }

  show(on) { $('hud').classList.toggle('hidden', !on); }

  setMoney(v) {
    if (this.lastMoney !== null && v !== this.lastMoney) {
      const d = v - this.lastMoney, el = $('money-delta');
      el.textContent = (d > 0 ? '+' : '-') + fmt(Math.abs(d)); el.style.color = d > 0 ? '#7ee08a' : '#ef4444'; el.style.opacity = 1;
      clearTimeout(this._md); this._md = setTimeout(() => (el.style.opacity = 0), 2200);
    }
    this.lastMoney = v; $('money').textContent = fmt(v);
  }
  setHealth(hp, ar) { $('hp').firstChild.style.width = Math.max(0, hp) + '%'; $('ar').firstChild.style.width = Math.max(0, ar) + '%'; $('hp').firstChild.style.background = hp < 25 ? '#e53935' : '#4caf50'; }
  setWanted(n, flashing) {
    const el = $('wanted');
    if (!n) { el.innerHTML = ''; el.classList.remove('flash'); return; }
    let s = ''; for (let i = 1; i <= 5; i++) s += `<span class="${i <= n ? 'on' : 'off'}">★</span>`;
    el.innerHTML = s; el.classList.toggle('flash', !!flashing);
  }
  setWeapon(key, mag, reserve) {
    $('w-name').textContent = WEAPONS[key].name;
    $('w-ammo').textContent = key === 'fist' ? '' : `${mag} / ${reserve}`;
  }
  note(text, kind = 'note', ms = 4500) {
    const el = document.createElement('div'); el.className = kind; el.textContent = text;
    $('notes').appendChild(el);
    while ($('notes').children.length > 4) $('notes').firstChild.remove();
    setTimeout(() => el.remove(), ms);
  }
  feed(html) {
    const el = document.createElement('div'); el.innerHTML = html; $('feed').appendChild(el);
    while ($('feed').children.length > 5) $('feed').firstChild.remove();
    setTimeout(() => el.remove(), 6000);
  }
  banner(big, small, color = '#f2b705', ms = 3500) {
    $('b-big').textContent = big; $('b-big').style.color = color; $('b-small').textContent = small || '';
    $('banner').classList.remove('hidden'); clearTimeout(this._bn); this._bn = setTimeout(() => $('banner').classList.add('hidden'), ms);
  }
  prompt(html) { const el = $('prompt'); if (!html) { el.classList.add('hidden'); return; } if (el.innerHTML !== html) el.innerHTML = html; el.classList.remove('hidden'); }
  speedo(kmh, name, hpPct) {
    if (kmh === null) { $('speedo').classList.add('hidden'); return; }
    $('speedo').classList.remove('hidden'); $('sp-val').textContent = Math.round(kmh); $('sp-veh').textContent = name;
    $('sp-hp').firstChild.style.width = Math.max(0, hpPct) + '%';
    $('sp-hp').firstChild.style.background = hpPct < 30 ? '#e53935' : '#f2b705';
  }
  crosshair(mode) { const c = $('crosshair'); c.className = mode ? 'on ' + (mode === 'scope' ? 'scope' : mode === 'dot' ? 'dot' : '') : ''; }
  hitmark(kill) { const h = $('hitmark'); h.className = 'on' + (kill ? ' kill' : ''); clearTimeout(this._hm); this._hm = setTimeout(() => (h.className = ''), 120); }
  damage(amount, fromAngle) {
    const d = $('damage'); d.style.opacity = Math.min(1, 0.35 + amount / 40); clearTimeout(this._dm); this._dm = setTimeout(() => (d.style.opacity = 0), 260);
    if (fromAngle !== null && fromAngle !== undefined) { const dd = $('dmgdir'); dd.style.transform = `rotate(${fromAngle}rad)`; dd.style.opacity = 1; clearTimeout(this._dd); this._dd = setTimeout(() => (dd.style.opacity = 0), 700); }
  }
  lowHealth(hp) { if (hp < 25 && hp > 0) $('damage').style.opacity = 0.25 + Math.sin(performance.now() / 300) * 0.1; }
  street(x, z) {
    const ri = this.world.roadInfo(x, z);
    let s = '';
    if (ri) {
      if (ri.ave >= 0 && ri.st >= 0) s = `${AVENUES[ri.ave]} & ${ordinal(NZ - ri.st + 10)} St`;
      else if (ri.ave >= 0) s = AVENUES[ri.ave];
      else s = `${ordinal(NZ - ri.st + 10)} Street`;
    } else if (this.world.isParkInterior(x, z)) s = 'Liberty Park';
    else if (this.world.onPier(x, z)) s = 'Harbor Pier';
    else if (this.world.isWater(x, z)) s = x > 0 ? 'East River' : x < -500 ? 'Hudson Bay' : 'Upper Bay';
    else {
      const b = this.world.blockAt(x, z);
      s = b ? (b.bj <= 3 ? 'Midtown' : b.bj >= 10 ? 'Financial District' : 'Upper West Side') : 'Waterfront';
    }
    const el = $('street'); if (el.textContent !== s) el.textContent = s;
  }
  mission(m, serverNow) {
    const el = $('mission');
    if (!m) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    $('mi-name').textContent = m.name.toUpperCase();
    $('mi-text').textContent = m.text + (m.points && m.points.length > 2 && m.stage === 1 ? ` (${m.idx + 1}/${m.points.length})` : '');
    if (m.deadline && serverNow) {
      const left = Math.max(0, m.deadline - serverNow);
      $('mi-timer').textContent = `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`;
      $('mi-timer').style.color = left < 15 ? '#ef4444' : '#fff';
    } else $('mi-timer').textContent = '';
  }

  // ---------- maps ----------
  setWaypoint(p) {
    this.waypoint = p;
    this.route = null;
    if (p) this.game.note('GPS waypoint set.', 'good');
  }
  computeRoute(x, z) {
    if (!this.waypoint) { this.route = null; return; }
    const w = this.world;
    const a = w.nearestNode(x, z), b = w.nearestNode(this.waypoint.x, this.waypoint.z);
    const path = w.path(a.id, b.id);
    this.route = path ? [{ x, z }, ...path.map((i) => w.nodes[i]), this.waypoint] : null;
  }
  drawMinimap(me, camYaw, blips, inVeh) {
    const c = this.mctx, Wd = this.mini.width, Ht = this.mini.height;
    const zoom = inVeh ? 0.9 : 1.6; // px per meter
    c.save();
    c.fillStyle = '#1a4458'; c.fillRect(0, 0, Wd, Ht);
    c.translate(Wd / 2, Ht * 0.62);
    c.rotate(camYaw + Math.PI);
    c.scale(zoom / MAP.s, zoom / MAP.s);
    c.drawImage(this.mapImg, -(me.x - MAP.x0) * MAP.s, -(me.z - MAP.z0) * MAP.s);
    c.restore();
    const toScreen = (x, z) => {
      const dx = (x - me.x) * zoom, dz = (z - me.z) * zoom;
      const a = camYaw + Math.PI, ca = Math.cos(a), sa = Math.sin(a);
      return [Wd / 2 + dx * ca - dz * sa, Ht * 0.62 + dx * sa + dz * ca];
    };
    // route
    if (this.route) {
      c.strokeStyle = '#c86bfa'; c.lineWidth = 4; c.lineJoin = 'round'; c.beginPath();
      this.route.forEach((p, i) => { const [sx, sy] = toScreen(p.x, p.z); i ? c.lineTo(sx, sy) : c.moveTo(sx, sy); });
      c.stroke();
    }
    for (const b of blips) {
      let [sx, sy] = toScreen(b.x, b.z);
      const edge = sx < 6 || sy < 6 || sx > Wd - 6 || sy > Ht - 6;
      if (edge && !b.edge) continue;
      sx = Math.max(6, Math.min(Wd - 6, sx)); sy = Math.max(6, Math.min(Ht - 6, sy));
      drawBlip(c, sx, sy, b);
    }
    // player arrow
    c.save(); c.translate(Wd / 2, Ht * 0.62); c.rotate(camYaw - me.yaw);
    c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(0, -8); c.lineTo(6, 7); c.lineTo(0, 3); c.lineTo(-6, 7); c.closePath(); c.fill(); c.stroke();
    c.restore();
    // north indicator
    const [nx, ny] = toScreen(me.x, me.z - 1000);
    const ang = Math.atan2(ny - Ht * 0.62, nx - Wd / 2);
    const r = Math.min(Wd, Ht) * 0.46;
    c.fillStyle = '#fff'; c.font = 'bold 12px Inter, Arial'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('N', Wd / 2 + Math.cos(ang) * r, Ht * 0.62 + Math.sin(ang) * Math.min(r, Ht * 0.55));
  }
  openBigMap(on) {
    $('bigmap').classList.toggle('hidden', !on);
    if (on) this.drawBigMap();
  }
  drawBigMap() {
    const cv = $('bigmap-c');
    const img = this.mapImg;
    const sc = Math.min(window.innerWidth * 0.96 / img.width, window.innerHeight * 0.86 / img.height);
    cv.width = img.width * sc; cv.height = img.height * sc;
    const c = cv.getContext('2d');
    c.drawImage(img, 0, 0, cv.width, cv.height);
    this._bigScale = sc;
    const P = (x, z) => [(x - MAP.x0) * MAP.s * sc, (z - MAP.z0) * MAP.s * sc];
    if (this.route) {
      c.strokeStyle = '#c86bfa'; c.lineWidth = 4; c.beginPath();
      this.route.forEach((p, i) => { const [sx, sy] = P(p.x, p.z); i ? c.lineTo(sx, sy) : c.moveTo(sx, sy); }); c.stroke();
    }
    for (const b of this.game.blips(true)) { const [sx, sy] = P(b.x, b.z); drawBlip(c, sx, sy, b, 1.3); }
    const me = this.game.me;
    const [mx, my] = P(me.x, me.z);
    c.save(); c.translate(mx, my); c.rotate(-me.yaw + Math.PI);
    c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 2; c.beginPath(); c.moveTo(0, -10); c.lineTo(7, 8); c.lineTo(0, 4); c.lineTo(-7, 8); c.closePath(); c.fill(); c.stroke(); c.restore();
    // legend
    c.font = 'bold 13px Inter, Arial'; c.textAlign = 'left';
    const leg = [['#f2b705', 'Shops'], ['#ef4444', 'Gun store'], ['#3b82f6', 'Players'], ['#c86bfa', 'GPS'], ['#ffd23f', 'Mission']];
    leg.forEach(([col, t], i) => { c.fillStyle = col; c.fillRect(14, 14 + i * 20, 12, 12); c.fillStyle = '#fff'; c.fillText(t, 32, 24 + i * 20); });
  }
  _mapClick(e) {
    const cv = $('bigmap-c'), r = cv.getBoundingClientRect();
    const sx = (e.clientX - r.left) * cv.width / r.width, sy = (e.clientY - r.top) * cv.height / r.height;
    const x = sx / this._bigScale / MAP.s + MAP.x0, z = sy / this._bigScale / MAP.s + MAP.z0;
    this.setWaypoint({ x, z });
    this.computeRoute(this.game.me.x, this.game.me.z);
    this.drawBigMap();
  }

  // ---------- scoreboard ----------
  scoreboard(on, roster, myId) {
    $('scoreboard').classList.toggle('hidden', !on);
    if (!on) return;
    $('sb-table').innerHTML = '<tr><th>Name</th><th>Cash</th><th>Kills</th><th>Deaths</th></tr>' + roster.map((p) =>
      `<tr><td style="color:#${p.color.toString(16).padStart(6, '0')};font-weight:${p.id === myId ? 800 : 600}">${esc(p.name)}${p.id === myId ? ' (you)' : ''}</td><td>${fmt(p.m)}</td><td>${p.k}</td><td>${p.d}</td></tr>`).join('');
  }

  // ---------- chat ----------
  chatLine(name, color, msg) {
    const el = document.createElement('div');
    el.innerHTML = name ? `<b style="color:#${(color || 0xffffff).toString(16).padStart(6, '0')}">${esc(name)}:</b> ${esc(msg)}` : `<i style="color:#aaa">${esc(msg)}</i>`;
    $('chat-log').appendChild(el);
    while ($('chat-log').children.length > 8) $('chat-log').firstChild.remove();
    setTimeout(() => { el.style.transition = 'opacity 1s'; el.style.opacity = 0; setTimeout(() => el.remove(), 1000); }, 14000);
  }

  // ---------- phone ----------
  phone(open) {
    $('phone').classList.toggle('hidden', !open);
    if (open) { this.phoneStack = ['home']; this.renderPhone(); }
  }
  phoneBack() { if (this.phoneStack.length > 1) { this.phoneStack.pop(); this.renderPhone(); } else this.game.togglePhone(false); }
  renderPhone() {
    const page = this.phoneStack[this.phoneStack.length - 1];
    const b = $('ph-body'); const g = this.game; const prof = g.profile;
    $('ph-time').textContent = g.clockString();
    if (page === 'home') {
      b.innerHTML = `<div class="ph-h">${esc(prof.name)}</div><div class="small">Cash ${fmt(prof.money)}</div>
        <div class="apps"><div class="app" data-go="jobs"><i>JOBS</i>Contracts</div><div class="app" data-go="garage"><i>CARS</i>Garage</div>
        <div class="app" data-go="players"><i>CREW</i>Players</div><div class="app" data-go="help"><i>?</i>Help</div></div>`;
    } else if (page === 'jobs') {
      const cur = g.mission;
      b.innerHTML = `<div class="ph-h">Contracts</div>` + (cur ? `<div class="item" data-act="abort"><b>Abort current job</b><span>${esc(cur.name)}</span></div>` : '') +
        Object.entries(MISSIONS).map(([k, m]) => `<div class="item" data-job="${k}"><b>${m.name}</b><span>${m.desc}</span></div>`).join('');
    } else if (page === 'garage') {
      b.innerHTML = `<div class="ph-h">Garage</div>` + (prof.owned.length ? prof.owned.map((v) => `<div class="item" data-call="${v}"><b>${VEHICLES[v].name}</b><span>Deliver near me</span></div>`).join('') : '<div class="small">You do not own any vehicles yet. Buy one at Empire Motors (blue car icon on the map).</div>');
    } else if (page === 'players') {
      b.innerHTML = `<div class="ph-h">Players</div>` + [...g.entities.roster.values()].map((p) => `<div class="item"><b style="color:#${p.color.toString(16).padStart(6, '0')}">${esc(p.name)}</b><span>${fmt(p.m)} &middot; ${p.k} kills</span></div>`).join('');
    } else if (page === 'help') {
      b.innerHTML = `<div class="ph-h">Help</div><div class="small">
        Earn cash with contracts, by picking up cash dropped by pedestrians, and by taking out other players.<br><br>
        <b>Gun stores</b> (red) sell weapons, ammo and armor.<br><b>Empire Motors</b> sells cars, bikes, boats and a helicopter.<br>
        <b>Spray &amp; Repair</b> fixes your ride and clears your wanted level.<br><b>Hospitals</b> heal you.<br><br>
        Helicopters: Space up, Shift down, W/S pitch, A/D turn, Q/E roll.<br>Bikes: hold <b>X</b> to wheelie.</div>`;
    }
    b.querySelectorAll('[data-go]').forEach((el) => el.onclick = () => { this.phoneStack.push(el.dataset.go); this.renderPhone(); });
    b.querySelectorAll('[data-job]').forEach((el) => el.onclick = () => { g.net.send({ t: 'mission', a: 'start', type: el.dataset.job }); g.togglePhone(false); });
    b.querySelectorAll('[data-act=abort]').forEach((el) => el.onclick = () => { g.net.send({ t: 'mission', a: 'abort' }); g.togglePhone(false); });
    b.querySelectorAll('[data-call]').forEach((el) => el.onclick = () => { g.net.send({ t: 'spawnveh', type: el.dataset.call }); g.togglePhone(false); });
  }

  // ---------- shops ----------
  openShop(shop) {
    this.shopOpen = shop;
    $('shop').classList.toggle('hidden', !shop);
    if (shop) this.renderShop();
  }
  renderShop() {
    const s = this.shopOpen; if (!s) return;
    const g = this.game, prof = g.profile;
    $('shop-title').textContent = s.name; $('shop-money').textContent = fmt(prof.money);
    let html = '';
    const row = (title, sub, label, item, disabled, cls = '') => `<div class="srow"><div><b>${title}</b><small>${sub}</small></div><button data-buy="${item}" class="${cls}" ${disabled ? 'disabled' : ''}>${label}</button></div>`;
    if (s.type === 'gun') {
      $('shop-sub').textContent = 'Weapons, ammunition and protection.';
      html += row('Body Armor', 'Absorbs most incoming damage', fmt(ARMOR_PRICE), 'armor', g.armor >= 100);
      for (const k of WEAPON_ORDER) {
        if (k === 'fist') continue;
        const w = WEAPONS[k]; const owned = prof.weapons[k] !== undefined;
        html += row(w.name, `Damage ${w.dmg}${w.pellets > 1 ? ' x' + w.pellets : ''} &middot; ${w.auto ? 'Automatic' : 'Semi-auto'}${owned ? ' &middot; ' + prof.weapons[k] + ' rounds' : ''}`, owned ? `Ammo ${fmt(w.ammoPrice)}` : fmt(w.price), owned ? 'a:' + k : 'w:' + k, false);
      }
    } else if (s.type === 'cars') {
      $('shop-sub').textContent = 'Bought vehicles are stored in your phone garage (P).';
      for (const k of BUYABLE_VEHICLES) {
        const v = VEHICLES[k]; const owned = prof.owned.includes(k);
        html += row(v.name, `${v.cls.toUpperCase()} &middot; top speed ${Math.round(v.maxSpeed * 3.6)} km/h`, owned ? 'Owned' : fmt(v.price), 'veh:' + k, owned, owned ? 'owned' : '');
      }
    } else if (s.type === 'spray') {
      $('shop-sub').textContent = 'Full repair, fresh paint, and the cops lose your description.';
      html += row('Repair & Respray', g.vehicle ? 'Fixes your current vehicle' : 'Drive in with a vehicle', fmt(REPAIR_PRICE), 'repair', !g.vehicle);
    } else if (s.type === 'hospital') {
      $('shop-sub').textContent = 'Walk-in clinic.';
      html += row('Full treatment', 'Restore health to 100', fmt(HEAL_PRICE), 'heal', false);
    } else if (s.type === 'jobs') {
      $('shop-sub').textContent = 'Pick a contract. You can also browse jobs on your phone.';
      html += Object.entries(MISSIONS).map(([k, m]) => `<div class="srow"><div><b>${m.name}</b><small>${m.desc}</small></div><button data-job="${k}">Start</button></div>`).join('');
    }
    $('shop-items').innerHTML = html;
    $('shop-items').querySelectorAll('[data-buy]').forEach((b) => b.onclick = () => g.net.send({ t: 'buy', item: b.dataset.buy }));
    $('shop-items').querySelectorAll('[data-job]').forEach((b) => b.onclick = () => { g.net.send({ t: 'mission', a: 'start', type: b.dataset.job }); g.closeUI(); });
  }
}

function drawBlip(c, x, y, b, s = 1) {
  c.save(); c.translate(x, y);
  const r = (b.r || 5) * s;
  if (b.shape === 'star') { c.fillStyle = b.color; c.font = `${14 * s}px Arial`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('★', 0, 0); }
  else if (b.shape === 'sq') { c.fillStyle = b.color; c.strokeStyle = '#000'; c.lineWidth = 1.5; c.fillRect(-r, -r, r * 2, r * 2); c.strokeRect(-r, -r, r * 2, r * 2); if (b.label) { c.fillStyle = '#000'; c.font = `bold ${9 * s}px Arial`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(b.label, 0, 0.5); } }
  else { c.fillStyle = b.color; c.strokeStyle = '#000'; c.lineWidth = 1.5; c.beginPath(); c.arc(0, 0, r, 0, 7); c.fill(); c.stroke(); }
  if (b.flash && Math.floor(performance.now() / 250) % 2) { c.strokeStyle = '#fff'; c.lineWidth = 2; c.beginPath(); c.arc(0, 0, r + 3, 0, 7); c.stroke(); }
  c.restore();
}
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
