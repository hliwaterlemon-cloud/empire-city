// Client-side physics for the local player: on foot, cars, bikes, helicopters, boats.
import * as THREE from 'three';
import { VEHICLES } from '/shared/defs.js';
import { WATER_Y } from '/shared/world.js';
import { clamp, angleDiff } from '/shared/rng.js';

const G = 9.81;
const tire = (a) => Math.sin(1.75 * Math.atan(9 * a));

// ---------------------------------------------------------------- vehicles
export class VehicleBody {
  constructor(type, s) {
    this.type = type; this.def = VEHICLES[type]; this.cls = this.def.cls;
    this.x = s.x; this.y = s.y; this.z = s.z; this.yaw = s.yaw || 0;
    this.vx = 0; this.vy = 0; this.vz = 0; this.yawRate = 0;
    this.pitch = s.pitch || 0; this.roll = s.roll || 0; this.steer = 0; this.speed = 0;
    this.wheelSpin = 0; this.susp = 0; this.suspV = 0; this.lean = 0; this.wheelie = 0;
    this.rotor = 0; this.grounded = true; this.inWater = false; this.sink = 0;
    this.hl = this.def.len / 2; this.hw = this.def.wid / 2;
    this.events = []; this.slip = 0; this.throttle = 0; this.brakeOn = false; this.rpm = 0.1;
    this.L = this.def.len * 0.6; this.a = this.L * 0.5; this.b = this.L * 0.5;
  }
  get fx() { return Math.sin(this.yaw); }
  get fz() { return Math.cos(this.yaw); }

  step(h, inp, world, obstacles, wet) {
    if (!(inp.steer >= -1)) inp.steer = 0;
    if (this.cls === 'heli') return this.stepHeli(h, inp, world, obstacles);
    if (this.cls === 'boat') return this.stepBoat(h, inp, world, obstacles);
    return this.stepCar(h, inp, world, obstacles, wet);
  }

  stepCar(h, inp, world, obstacles, wet) {
    const d = this.def, m = d.mass;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), lx = Math.cos(this.yaw), lz = -Math.sin(this.yaw);
    let vL = this.vx * fx + this.vz * fz, vT = this.vx * lx + this.vz * lz;
    const spd = Math.abs(vL);
    const steerMax = d.steer / (1 + spd / (this.cls === 'bike' ? 22 : 30));
    const tgt = inp.steer * steerMax;
    this.steer += clamp(tgt - this.steer, -h * 3.2, h * 3.2);
    const gh = world.groundHeight(this.x, this.z, this.y + 0.6);
    const inWater = world.isWater(this.x, this.z) && this.y < WATER_Y + 0.3;
    this.inWater = inWater;
    this.grounded = this.y <= gh + 0.06 && !inWater;
    let Fx = 0;
    this.throttle = 0; this.brakeOn = false;
    if (this.grounded && !this.dead) {
      const grip = d.grip * (wet ? 0.82 : 1);
      const top = d.maxSpeed * (inp.boost ? 1.05 : 1);
      if (inp.fwd) {
        if (vL < -0.5) { Fx -= Math.sign(vL) * d.brake * m; this.brakeOn = true; }
        else { const k = 1 - Math.pow(Math.max(0, vL) / top, 2); Fx += d.accel * m * Math.max(0, k) * (vL < 4 ? 1.15 : 1); this.throttle = 1; }
      }
      if (inp.back) {
        if (vL > 0.5) { Fx -= d.brake * m; this.brakeOn = true; }
        else if (vL > -14) { Fx -= d.accel * 0.55 * m; this.throttle = -1; }
      }
      if (!inp.fwd && !inp.back) Fx -= vL * 0.35 * m;
      if (inp.hand) { Fx -= Math.sign(vL) * Math.min(spd * m * 3, d.brake * 0.45 * m); this.brakeOn = true; }
      Fx -= vL * Math.abs(vL) * (d.accel * m / (top * top)) * 0.2;
      const Fz = m * G / 2;
      let muF = grip, muR = grip * (inp.hand ? 0.32 : 1);
      if (d.drive === 'rwd' && this.throttle > 0 && this.cls !== 'bike') {
        const use = Math.min(1, Math.abs(Fx) / (grip * Fz * 2));
        muR *= Math.sqrt(Math.max(0.15, 1 - use * use * 0.9));
      }
      if (spd > 1.2) {
        const sg = Math.sign(vL);
        const aF = Math.atan2(vT + this.yawRate * this.a, spd) - this.steer * sg;
        const aR = Math.atan2(vT - this.yawRate * this.b, spd);
        const FyF = -muF * Fz * tire(aF), FyR = -muR * Fz * tire(aR);
        const I = m * this.a * this.b * 1.1;
        const ay = (FyF * Math.cos(this.steer) + FyR) / m;
        this.yawRate += ((this.a * FyF * Math.cos(this.steer) - this.b * FyR) / I) * h * sg;
        vT += ay * h;
        this.slip = Math.max(Math.abs(aR), Math.abs(aF) * 0.6);
        if (this.cls === 'bike') { vT *= Math.exp(-h * 6); this.yawRate += (vL * Math.tan(this.steer) / this.L - this.yawRate) * Math.min(1, h * 8); }
      } else {
        this.yawRate = vL * Math.tan(this.steer) / this.L;
        vT *= Math.exp(-h * 12);
        this.slip = 0;
      }
      this.yawRate *= Math.exp(-h * 0.6);
      vL += (Fx / m) * h;
      if (!inp.fwd && !inp.back && Math.abs(vL) < 0.25) vL = 0;
      this.vx = fx * vL + lx * vT; this.vz = fz * vL + lz * vT;
      // suspension / body motion (cosmetic)
      const accL = Fx / m;
      this.pitch += (clamp(-accL * 0.006, -0.06, 0.06) - this.pitch) * Math.min(1, h * 6);
      this.roll += (clamp(vL * this.yawRate * 0.004, -0.07, 0.07) - this.roll) * Math.min(1, h * 6);
      if (this.cls === 'bike') {
        this.lean += (clamp(-Math.atan(vL * this.yawRate / G), -0.8, 0.8) - this.lean) * Math.min(1, h * 7);
        const wTarget = inp.fwd && vL < 18 && vL > 2 && inp.wheelie ? 0.35 : 0;
        this.wheelie += (wTarget - this.wheelie) * Math.min(1, h * 4);
      }
    } else {
      this.vy -= G * h * (inWater ? 0.15 : 1);
      this.yawRate *= Math.exp(-h * 0.5);
      if (inWater) { this.vx *= Math.exp(-h * 2.5); this.vz *= Math.exp(-h * 2.5); this.vy *= Math.exp(-h * 3); }
      this.pitch += (clamp(-this.vy * 0.015, -0.3, 0.4) - this.pitch) * Math.min(1, h * 1.5);
    }
    this.yaw += this.yawRate * h;
    const ox = this.x, oz = this.z;
    this.x += this.vx * h; this.z += this.vz * h; this.y += this.vy * h;
    const gh2 = world.groundHeight(this.x, this.z, this.y + 0.6);
    if (this.y <= gh2) {
      if (this.vy < -9) { this.events.push({ t: 'land', v: -this.vy }); if (this.vy < -14) this.events.push({ t: 'dmg', d: (-this.vy - 14) * 30 }); }
      this.y += (gh2 - this.y) * (gh2 - this.y > 0.3 ? 1 : Math.min(1, h * 25));
      if (this.y > gh2 - 0.02) this.y = Math.max(this.y, gh2);
      this.vy = Math.max(0, this.vy);
    }
    this.collide(world, obstacles, ox, oz, h);
    this.speed = this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw);
    this.wheelSpin += this.speed * h;
    const top = this.def.maxSpeed;
    this.rpm += ((this.throttle !== 0 ? 0.25 : 0.1) + Math.abs(this.speed) / top * 0.75 - this.rpm) * Math.min(1, h * 5);
    if (inWater) { this.sink += h; if (this.sink > 4) this.events.push({ t: 'sunk' }); } else this.sink = 0;
  }

  stepBoat(h, inp, world, obstacles) {
    const d = this.def, m = d.mass;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), lx = Math.cos(this.yaw), lz = -Math.sin(this.yaw);
    let vL = this.vx * fx + this.vz * fz, vT = this.vx * lx + this.vz * lz;
    this.throttle = 0;
    if (inp.fwd) { vL += d.accel * (1 - Math.max(0, vL) / d.maxSpeed) * h; this.throttle = 1; }
    if (inp.back) { vL -= d.accel * (vL > 0 ? 1.0 : 0.5) * h; this.throttle = -1; if (vL < -9) vL = -9; }
    vL *= Math.exp(-h * 0.06);
    const steerRate = inp.steer * d.steer * clamp(Math.abs(vL) / 6, 0.25, 1.2) * Math.sign(vL || 1);
    this.yawRate += (steerRate * 1.1 - this.yawRate) * Math.min(1, h * 2.5);
    vT *= Math.exp(-h * (inp.hand ? 0.6 : 1.8));
    this.vx = fx * vL + lx * vT; this.vz = fz * vL + lz * vT;
    this.yaw += this.yawRate * h;
    const ox = this.x, oz = this.z;
    this.x += this.vx * h; this.z += this.vz * h;
    // keep in water
    const pts = [[0, this.hl], [0, -this.hl], [this.hw, 0], [-this.hw, 0], [this.hw * 0.7, this.hl * 0.7], [-this.hw * 0.7, this.hl * 0.7]];
    for (const [px, pz] of pts) {
      const wx = this.x + lx * px + fx * pz, wz = this.z + lz * px + fz * pz;
      if (!world.isWater(wx, wz)) {
        const sp = Math.hypot(this.vx, this.vz);
        if (sp > 8) this.events.push({ t: 'crash', v: sp, dmg: sp * 6 });
        this.x = ox; this.z = oz; this.vx *= -0.3; this.vz *= -0.3; this.yawRate *= -0.5;
        break;
      }
    }
    if (world.isWater(this.x, this.z)) {
      const t = performance.now() / 1000;
      const wave = Math.sin(this.x * 0.05 + t * 1.3) * 0.18 + Math.sin(this.z * 0.07 + t * 1.7) * 0.12;
      const plane = clamp(Math.abs(vL) / d.maxSpeed, 0, 1);
      this.y += (WATER_Y - 0.55 + wave + plane * 0.35 - this.y) * Math.min(1, h * 3);
      this.pitch += (-plane * 0.09 + Math.sin(t * 1.9 + this.x * 0.1) * 0.025 * (1 - plane * 0.5) - this.pitch) * Math.min(1, h * 2);
      this.roll += (clamp(-vL * this.yawRate * 0.012, -0.25, 0.25) + Math.sin(t * 1.4) * 0.02 - this.roll) * Math.min(1, h * 3);
    } else { this.y = world.groundHeight(this.x, this.z, this.y + 1); }
    this.collideVehicles(obstacles, h);
    this.speed = vL;
    this.rpm += ((this.throttle !== 0 ? 0.3 : 0.1) + Math.abs(vL) / d.maxSpeed * 0.7 - this.rpm) * Math.min(1, h * 4);
  }

  stepHeli(h, inp, world, obstacles) {
    const d = this.def;
    const on = !this.dead;
    this.rotor += ((on ? 1 : 0) - this.rotor) * h * (on ? 0.45 : 0.25);
    const tp = (inp.fwd ? 0.32 : 0) - (inp.back ? 0.26 : 0);
    const tr = (inp.rollR ? 0.32 : 0) - (inp.rollL ? 0.32 : 0);
    const air = !this.grounded;
    this.pitch += ((air ? tp : 0) - this.pitch) * Math.min(1, h * 2.2);
    this.roll += ((air ? tr : 0) - this.roll) * Math.min(1, h * 2.2);
    this.yawRate += ((inp.steer * 1.3) - this.yawRate) * Math.min(1, h * 3);
    this.yaw += this.yawRate * h * (this.rotor > 0.5 ? 1 : 0);
    const coll = 1 + (inp.up ? 0.5 : 0) - (inp.down ? 0.55 : 0);
    const thrust = G * coll * Math.pow(this.rotor, 1.5) * 1.02;
    const e = new THREE.Euler(this.pitch, this.yaw, this.roll, 'YXZ');
    const up = new THREE.Vector3(0, 1, 0).applyEuler(e);
    this.vx += (up.x * thrust * 1.6 - this.vx * 0.32) * h;
    this.vz += (up.z * thrust * 1.6 - this.vz * 0.32) * h;
    this.vy += (up.y * thrust - G - this.vy * 0.9) * h;
    const sp = Math.hypot(this.vx, this.vz);
    if (sp > d.maxSpeed) { this.vx *= d.maxSpeed / sp; this.vz *= d.maxSpeed / sp; }
    const ox = this.x, oy = this.y, oz = this.z;
    this.x += this.vx * h; this.y += this.vy * h; this.z += this.vz * h;
    if (this.y > 900) { this.y = 900; this.vy = Math.min(0, this.vy); }
    const gh = world.groundHeight(this.x, this.z, oy + 0.5);
    const water = world.isWater(this.x, this.z);
    const floor = water ? WATER_Y + 0.4 : gh;
    if (this.y <= floor) {
      if (this.vy < -7) this.events.push({ t: 'crash', v: -this.vy, dmg: (-this.vy - 7) * 60 });
      this.y = floor; this.vy = Math.max(0, this.vy);
      this.grounded = true;
      this.vx *= Math.exp(-h * 4); this.vz *= Math.exp(-h * 4);
      if (water) this.events.push({ t: 'water' });
    } else this.grounded = this.y < floor + 0.08;
    // building collision: body
    const push = world.pushOutCircle(this.x, this.z, 2.2, this.y + 0.2, this.y + 3.2);
    if (push) {
      const n = Math.hypot(push.x, push.z) || 1;
      const vn = (this.vx * push.x + this.vz * push.z) / n;
      if (vn < -6) this.events.push({ t: 'crash', v: -vn, dmg: -vn * 25 });
      this.x += push.x; this.z += push.z;
      if (vn < 0) { this.vx -= 1.4 * vn * push.x / n; this.vz -= 1.4 * vn * push.z / n; }
    }
    // rotor strike
    if (this.rotor > 0.5 && world.pushOutCircle(this.x, this.z, 5.2, this.y + 2.8, this.y + 3.2)) { this.rotorHit = (this.rotorHit || 0) + h; if (this.rotorHit > 0.25) { this.rotorHit = 0; this.events.push({ t: 'crash', v: 10, dmg: 120 }); } }
    this.collideVehicles(obstacles, h);
    this.speed = sp;
    this.rpm = this.rotor;
  }

  // sample points around the OBB in local (x lateral, z forward)
  samplePoints() {
    const hl = this.hl, hw = this.hw * 0.95;
    return [[hw, hl], [-hw, hl], [hw, -hl], [-hw, -hl], [0, hl], [0, -hl], [hw, 0], [-hw, 0], [hw, hl * 0.5], [-hw, hl * 0.5], [hw, -hl * 0.5], [-hw, -hl * 0.5]];
  }

  collide(world, obstacles, ox, oz, h) {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), lx = Math.cos(this.yaw), lz = -Math.sin(this.yaw);
    const r = Math.hypot(this.hl, this.hw) + 0.5;
    const near = world.boxesNear(this.x - r, this.z - r, this.x + r, this.z + r, this._near || (this._near = []));
    const y0 = this.y + 0.25, y1 = this.y + this.def.hgt;
    for (let iter = 0; iter < 2; iter++) {
      for (const [px, pz] of this.samplePoints()) {
        const wx = this.x + lx * px + fx * pz, wz = this.z + lz * px + fz * pz;
        for (const b of near) {
          if (y1 <= b.y0 || y0 >= b.y1) continue;
          if (wx <= b.x0 || wx >= b.x1 || wz <= b.z0 || wz >= b.z1) continue;
          const dx0 = wx - b.x0, dx1 = b.x1 - wx, dz0 = wz - b.z0, dz1 = b.z1 - wz;
          const mn = Math.min(dx0, dx1, dz0, dz1);
          let nx = 0, nz = 0, depth = mn;
          if (mn === dx0) nx = -1; else if (mn === dx1) nx = 1; else if (mn === dz0) nz = -1; else nz = 1;
          this.x += nx * (depth + 0.01); this.z += nz * (depth + 0.01);
          this.contact(nx, nz, lx * px + fx * pz, lz * px + fz * pz, 0.25, null);
        }
      }
    }
    this.collideVehicles(obstacles, h);
  }

  contact(nx, nz, rx, rz, e, other) {
    const vn = this.vx * nx + this.vz * nz;
    if (vn >= 0) return 0;
    const j = -(1 + e) * vn;
    this.vx += j * nx; this.vz += j * nz;
    // friction along tangent
    const tx = -nz, tz = nx; const vt = this.vx * tx + this.vz * tz;
    this.vx -= vt * tx * 0.15; this.vz -= vt * tz * 0.15;
    const torque = (rx * nz - rz * nx) * j;
    const I = this.hl * this.hl * 0.5 + 1;
    this.yawRate += clamp(torque / I, -3, 3) * 0.5;
    const impact = -vn;
    if (impact > 3) this.events.push({ t: 'crash', v: impact, dmg: impact > 6 ? impact * impact * (this.def.mass / 1500) * 1.4 : 0, other });
    return impact;
  }

  collideVehicles(obstacles, h) {
    if (!obstacles) return;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), lx = Math.cos(this.yaw), lz = -Math.sin(this.yaw);
    const R = Math.hypot(this.hl, this.hw);
    for (const o of obstacles) {
      if (o.kind === 'ped' || o.kind === 'player') continue;
      const dx = o.x - this.x, dz = o.z - this.z;
      const rr = R + Math.hypot(o.hl, o.hw);
      if (dx * dx + dz * dz > rr * rr) continue;
      if (Math.abs((o.y || 0) - this.y) > 3) continue;
      const ofx = Math.sin(o.yaw), ofz = Math.cos(o.yaw), olx = Math.cos(o.yaw), olz = -Math.sin(o.yaw);
      // my points inside other
      for (const [px, pz] of this.samplePoints()) {
        const wx = this.x + lx * px + fx * pz, wz = this.z + lz * px + fz * pz;
        const qx = (wx - o.x) * olx + (wz - o.z) * olz, qz = (wx - o.x) * ofx + (wz - o.z) * ofz;
        if (Math.abs(qx) < o.hw && Math.abs(qz) < o.hl) {
          const px2 = o.hw - Math.abs(qx), pz2 = o.hl - Math.abs(qz);
          let nx, nz, depth;
          if (px2 < pz2) { nx = olx * Math.sign(qx); nz = olz * Math.sign(qx); depth = px2; }
          else { nx = ofx * Math.sign(qz); nz = ofz * Math.sign(qz); depth = pz2; }
          this.x += nx * depth * 0.9; this.z += nz * depth * 0.9;
          const relvx = this.vx - (o.vx || 0), relvz = this.vz - (o.vz || 0);
          const vn = relvx * nx + relvz * nz;
          if (vn < 0) {
            const massRatio = o.mass / (o.mass + this.def.mass);
            const j = -(1.3) * vn * massRatio;
            this.vx += j * nx; this.vz += j * nz;
            if (-vn > 3) this.events.push({ t: 'crash', v: -vn, dmg: -vn > 7 ? vn * vn * 0.8 * massRatio : 0, other: o });
            if (o.onPush) o.onPush(-nx * (-vn) * (1 - massRatio) * 1.4, -nz * (-vn) * (1 - massRatio) * 1.4);
          }
          break;
        }
      }
    }
  }
}

// ---------------------------------------------------------------- on foot
export class FootBody {
  constructor(x, y, z) {
    this.x = x; this.y = y; this.z = z; this.vx = 0; this.vy = 0; this.vz = 0; this.yaw = 0;
    this.grounded = true; this.swim = false; this.speed = 0; this.mode = 'idle'; this.events = []; this.fallStart = y;
  }
  step(h, inp, camYaw, world, obstacles, aiming) {
    const fwd = (inp.fwd ? 1 : 0) - (inp.back ? 1 : 0), str = (inp.left ? 1 : 0) - (inp.right ? 1 : 0);
    let wx = Math.sin(camYaw) * fwd + Math.cos(camYaw) * str, wz = Math.cos(camYaw) * fwd - Math.sin(camYaw) * str;
    const wl = Math.hypot(wx, wz); if (wl > 0) { wx /= wl; wz /= wl; }
    const water = world.isWater(this.x, this.z) && this.y < WATER_Y + 0.5;
    this.swim = water;
    let target = aiming ? 2.6 : inp.sprint ? 7.6 : inp.walk ? 1.9 : 5.0;
    if (this.swim) target = inp.sprint ? 3.2 : 2.2;
    this.mode = wl === 0 ? 'idle' : this.swim ? 'swim' : aiming ? 'walk' : inp.sprint ? 'sprint' : inp.walk ? 'walk' : 'run';
    const ctl = this.grounded || this.swim ? 12 : 2;
    this.vx += (wx * target - this.vx) * Math.min(1, h * ctl);
    this.vz += (wz * target - this.vz) * Math.min(1, h * ctl);
    if (this.swim) {
      this.y += (WATER_Y - 1.15 - this.y) * Math.min(1, h * 4); this.vy = 0; this.grounded = false;
      // climb out at edges
      if (wl > 0) {
        const ax = this.x + wx * 1.2, az = this.z + wz * 1.2;
        const lh = world.groundHeight(ax, az, 5);
        if (!world.isWater(ax, az) && lh < WATER_Y + 3.5 && lh > WATER_Y - 1) { this.x = ax; this.z = az; this.y = lh; this.swim = false; this.events.push({ t: 'climb' }); }
      }
    } else {
      if (inp.jump && this.grounded) { this.vy = 5.4; this.grounded = false; this.fallStart = this.y; this.events.push({ t: 'jump' }); }
      this.vy -= G * 1.6 * h;
    }
    this.x += this.vx * h; this.z += this.vz * h; this.y += this.vy * h;
    // buildings
    const push = world.pushOutCircle(this.x, this.z, 0.35, this.y + 0.35, this.y + 1.8);
    if (push) { this.x += push.x; this.z += push.z; }
    // vehicles & others
    if (obstacles) for (const o of obstacles) {
      if (Math.abs((o.y || 0) - this.y) > 2.5) continue;
      if (o.kind === 'ped' || o.kind === 'player') {
        const dx = this.x - o.x, dz = this.z - o.z, d = Math.hypot(dx, dz);
        if (d < 0.7 && d > 0.001) { this.x += dx / d * (0.7 - d) * 0.5; this.z += dz / d * (0.7 - d) * 0.5; }
        continue;
      }
      const ofx = Math.sin(o.yaw), ofz = Math.cos(o.yaw), olx = Math.cos(o.yaw), olz = -Math.sin(o.yaw);
      const qx = (this.x - o.x) * olx + (this.z - o.z) * olz, qz = (this.x - o.x) * ofx + (this.z - o.z) * ofz;
      const ex = o.hw + 0.35, ez = o.hl + 0.35;
      if (Math.abs(qx) < ex && Math.abs(qz) < ez) {
        const px = ex - Math.abs(qx), pz = ez - Math.abs(qz);
        // standing on top of low vehicles
        const top = (o.y || 0) + (o.h || 1.4);
        if (this.y > top - 0.5 && this.vy <= 0) { this.y = top; this.vy = 0; this.grounded = true; continue; }
        if (px < pz) { this.x += olx * Math.sign(qx) * px; this.z += olz * Math.sign(qx) * px; }
        else { this.x += ofx * Math.sign(qz) * pz; this.z += ofz * Math.sign(qz) * pz; }
        const osp = Math.hypot(o.vx || 0, o.vz || 0);
        if (osp > 6 && !o.mine) this.events.push({ t: 'hitbycar', v: osp, other: o });
      }
    }
    if (!this.swim) {
      const gh = world.groundHeight(this.x, this.z, this.y + 0.5);
      if (this.y <= gh + 0.02 && this.vy <= 0) {
        if (!this.grounded) {
          const fall = this.fallStart - gh;
          if (fall > 6) this.events.push({ t: 'fall', d: (fall - 6) * 9 });
        }
        this.y = gh; this.vy = 0; this.grounded = true; this.fallStart = this.y;
      } else if (this.y > gh + 0.3) {
        if (this.grounded) this.fallStart = this.y;
        this.grounded = false;
      } else if (this.vy <= 0) { this.y += (gh - this.y) * Math.min(1, h * 20); }
      if (this.grounded) this.fallStart = Math.max(this.fallStart, this.y) === this.y ? this.y : this.fallStart;
      if (!this.grounded && this.vy < 0) this.fallStart = Math.max(this.fallStart, this.y);
    }
    // facing
    if (aiming) this.yaw = camYaw;
    else if (wl > 0) this.yaw += angleDiff(this.yaw, Math.atan2(wx, wz)) * Math.min(1, h * 12);
    this.speed = Math.hypot(this.vx, this.vz);
  }
}
