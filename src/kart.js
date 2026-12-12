// Arcade kart: heading + forward speed, drift with mini-turbo, status effects.
import * as THREE from 'three';
import { kartPhysics, TUNING } from './config.js';
import { buildKart } from './models.js';
import { getTexture } from './assets.js';

const UP = new THREE.Vector3(0, 1, 0);
let shieldGeo, shieldMat, flameMat, sparkMats;

export class Kart {
  constructor({ scene, track, def, colors, name, isPlayer, netId = null, local = true }) {
    this.scene = scene; this.track = track; this.def = def; this.name = name; this.isPlayer = isPlayer;
    this.netId = netId ?? name;   // stable id shared across the network
    this.local = local;           // simulated on this machine (vs. driven by network state)
    this.colors = colors;
    this.phys = kartPhysics(def.stats);
    this.radius = 1.35;

    this.root = new THREE.Group();
    this.body = new THREE.Group();
    this.root.add(this.body);
    const built = buildKart(def.id, colors);
    this.model = built;
    this.body.add(built.group);
    scene.add(this.root);

    // Shield bubble
    shieldGeo ??= new THREE.IcosahedronGeometry(2.1, 1);
    shieldMat ??= new THREE.MeshBasicMaterial({ color: 0x5ad8ff, transparent: true, opacity: 0.32, depthWrite: false });
    this.shieldMesh = new THREE.Mesh(shieldGeo, shieldMat);
    this.shieldMesh.position.y = 0.9; this.shieldMesh.visible = false;
    this.root.add(this.shieldMesh);

    // Exhaust flames (NOX / mini-turbo)
    flameMat ??= new THREE.SpriteMaterial({ map: getTexture('puff'), color: 0x66aaff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.flames = built.exhaust.map(p => {
      const s = new THREE.Sprite(flameMat.clone()); s.position.copy(p); s.visible = false; this.body.add(s); return s;
    });
    // Drift sparks
    sparkMats ??= [0xffd040, 0xff7a20, 0x40a0ff].map(c => new THREE.SpriteMaterial({ map: getTexture('puff'), color: c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.sparks = [-0.8, 0.8].map(x => { const s = new THREE.Sprite(sparkMats[0]); s.position.set(x, 0.25, -1.1); s.scale.setScalar(0.6); s.visible = false; this.body.add(s); return s; });

    this.reset(new THREE.Vector3(), 0);
  }

  reset(pos, heading) {
    this.pos = pos.clone();
    this.heading = heading;
    this.speed = 0;
    this.vy = 0; this.airY = 0;
    this.slide = 0;               // sideways velocity (m/s), from drift/hits
    this.drift = 0;               // 0 or ±1
    this.driftCharge = 0;
    this.miniBoost = 0;
    this.nox = 0;
    this.shield = 0;
    this.spin = 0; this.spinTotal = 0;
    this.tumble = 0;
    this.invuln = 0;
    this.item = null; this.rolling = 0;
    this.lap = 0; this.lastProgress = null; this.finished = false; this.finishTime = 0;
    this.maxLapReached = 0;
    this.wrongWay = 0;
    this.trackHint = null;
    this.onRoad = true; this.inGlue = false;
    this.input = { throttle: 0, steer: 0, drift: false, fire: false, back: false };
    this.prevDrift = false; this.prevFire = false;
    this.speedScale = 1;          // AI difficulty / rubber band
    this.wheelSpin = 0;
    this.info = this.track.query(this.pos);
    this.trackHint = this.info.index;
    this.lastProgress = this.info.progress;
    this.syncMesh(0);
  }

  get forward() { return new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading)); }
  get right() { return new THREE.Vector3(-Math.cos(this.heading), 0, Math.sin(this.heading)); }
  get controllable() { return this.spin <= 0 && this.tumble <= 0; }
  get protected() { return this.shield > 0 || this.invuln > 0; }

  // ------------------------------------------------------------ effects
  hit(kind) {
    if (this.protected) return false;
    if (kind === 'spin') {
      // Hard spin-out: lose most speed, get knocked sideways and whirl round 3 times.
      this.spin = TUNING.spinDuration; this.spinTotal = TUNING.spinDuration;
      this.spinDir = Math.random() < 0.5 ? -1 : 1;
      this.speed *= 0.4;
      this.slide = this.spinDir * 7;
    }
    else { this.tumble = TUNING.explodeDuration; this.vy = 9; this.speed *= 0.15; }
    this.drift = 0; this.driftCharge = 0; this.miniBoost = 0; this.nox = 0;
    this.invuln = (kind === 'spin' ? TUNING.spinDuration : TUNING.explodeDuration) + TUNING.invulnAfterHit;
    this.onHit?.(kind);
    return true;
  }
  // ------------------------------------------------------------ networking
  netState() {
    const r = v => Math.round(v * 100) / 100;
    return [this.netId, r(this.pos.x), r(this.pos.y), r(this.pos.z), r(this.heading), r(this.speed), this.drift,
      r(this.spin), this.spinDir || 1, r(this.tumble), r(this.shield), r(this.nox), r(this.miniBoost), this.lap,
      r(this.raceDist ?? 0), this.finished ? r(this.finishTime) : -1, r(this.invuln), r(this.input.steer), r(this.airY), r(this.driftCharge)];
  }

  applyNetState(a) {
    const [, x, y, z, heading, speed, drift, spin, spinDir, tumble, shield, nox, miniBoost, lap, raceDist, fin, invuln, steer, airY, charge] = a;
    this.net = { x, y, z, heading, at: performance.now() };
    if (!this.netSeen) { this.pos.set(x, y, z); this.heading = heading; this.netSeen = true; }
    this.speed = speed; this.drift = drift;
    if (spin > 0 && this.spin <= 0) this.spinTotal = TUNING.spinDuration;
    this.spin = spin; this.spinDir = spinDir; this.tumble = tumble;
    this.shield = shield; this.nox = nox; this.miniBoost = miniBoost; this.invuln = invuln;
    this.lap = lap; this.raceDist = raceDist; this.input.steer = steer; this.airY = airY; this.driftCharge = charge;
    if (fin >= 0 && !this.finished) { this.finished = true; this.finishTime = fin; }
  }

  // Remote karts: glide toward the last reported state, extrapolated by speed.
  updateRemote(dt) {
    if (this.net) {
      const lag = Math.min(0.25, (performance.now() - this.net.at) / 1000);
      const tx = this.net.x + Math.sin(this.net.heading) * this.speed * lag;
      const tz = this.net.z + Math.cos(this.net.heading) * this.speed * lag;
      const k = 1 - Math.exp(-dt * 14);
      this.pos.x += (tx - this.pos.x) * k; this.pos.z += (tz - this.pos.z) * k; this.pos.y += (this.net.y - this.pos.y) * k;
      if ((tx - this.pos.x) ** 2 + (tz - this.pos.z) ** 2 > 400) { this.pos.set(tx, this.net.y, tz); } // teleport if way off
      const dh = Math.atan2(Math.sin(this.net.heading - this.heading), Math.cos(this.net.heading - this.heading));
      this.heading += dh * k;
    }
    for (const key of ['spin', 'tumble', 'shield', 'nox', 'miniBoost', 'invuln']) this[key] = Math.max(0, this[key] - dt);
    this.info = this.track.query(this.pos, this.trackHint);
    this.trackHint = this.info.index;
    this.syncMesh(dt);
  }

  useNox() { this.nox = TUNING.noxDuration; this.speed = Math.max(this.speed, this.phys.maxSpeed * 1.2); }
  useShield() { this.shield = TUNING.shieldDuration; }

  // ------------------------------------------------------------ physics
  update(dt, raceActive) {
    const P = this.phys, inp = this.input;
    for (const k of ['nox', 'shield', 'miniBoost', 'invuln']) this[k] = Math.max(0, this[k] - dt);
    if (this.rolling > 0) this.rolling -= dt;

    const envImmune = this.shield > 0;
    let cap = P.maxSpeed * this.speedScale;
    if (this.nox > 0) cap *= TUNING.noxMultiplier;
    else if (this.miniBoost > 0) cap *= 1.35;
    if (!envImmune) {
      if (!this.onRoad) cap *= TUNING.offroadMultiplier;
      if (this.inGlue) cap *= TUNING.glueMultiplier;
    }

    const canDrive = raceActive && this.controllable && !this.finished;
    const throttle = canDrive ? inp.throttle : (this.finished ? 0.4 : 0);
    const steer = canDrive || this.finished ? inp.steer : 0;

    // Longitudinal
    if (this.spin > 0 || this.tumble > 0) {
      this.speed *= Math.exp(-3.5 * dt);
    } else if (throttle > 0) {
      if (this.speed < cap) this.speed = Math.min(cap, this.speed + P.accel * throttle * dt * (1.15 - 0.5 * this.speed / cap));
      else this.speed -= (this.speed - cap) * 2.5 * dt;
    } else if (throttle < 0) {
      if (this.speed > 0) this.speed = Math.max(0, this.speed - 38 * dt);
      else this.speed = Math.max(-9, this.speed - P.accel * 0.5 * dt);
    } else {
      this.speed *= Math.exp(-0.9 * dt);
      if (this.speed > cap) this.speed -= (this.speed - cap) * 2.5 * dt;
    }

    // Drift start / release
    const driftHeld = canDrive && inp.drift;
    if (driftHeld && !this.prevDrift && this.drift === 0 && Math.abs(steer) > 0.3 && this.speed > 14 && this.airY <= 0.01) {
      this.drift = Math.sign(steer); this.driftCharge = 0; this.vy = 3.2; // little hop
    }
    if (this.drift !== 0 && (!driftHeld || this.speed < 10)) {
      if (this.driftCharge > 2.1) this.miniBoost = 1.3;
      else if (this.driftCharge > 1.0) this.miniBoost = 0.7;
      if (this.miniBoost > 0) this.speed = Math.max(this.speed, P.maxSpeed * 1.1);
      this.drift = 0; this.driftCharge = 0;
    }
    this.prevDrift = driftHeld;

    // Steering (θ decreases when turning right)
    const grip = Math.min(1, Math.abs(this.speed) / 8) * Math.sign(this.speed || 1);
    let turn;
    if (this.drift !== 0) {
      const s = this.drift * (0.75 + 0.5 * steer * this.drift);
      turn = s * P.turnRate * 1.15;
      this.driftCharge += dt * (0.6 + 0.6 * Math.max(0, steer * this.drift));
      this.slide += (-this.drift * this.speed * 0.22 - this.slide) * Math.min(1, 6 * dt);
    } else {
      const highSpeedDamp = 1 - 0.25 * Math.min(1, Math.abs(this.speed) / 40);
      turn = steer * P.turnRate * highSpeedDamp;
      this.slide *= Math.exp((this.spin > 0 ? -2.5 : -6) * dt);
    }
    if (this.controllable) this.heading -= turn * grip * dt;

    // Integrate
    const fwd = this.forward, rgt = this.right;
    this.pos.addScaledVector(fwd, this.speed * dt).addScaledVector(rgt, this.slide * dt);

    // Track
    let info = this.track.query(this.pos, this.trackHint);
    const limit = this.track.wallOffset - 1.0;
    if (Math.abs(info.lateral) > limit) {
      const over = Math.abs(info.lateral) - limit, s = Math.sign(info.lateral);
      this.pos.x -= info.rx * over * s; this.pos.z -= info.rz * over * s;
      // Bounce: kill the velocity component going into the wall.
      const into = (fwd.x * info.rx + fwd.z * info.rz) * s;
      if (into > 0) { this.speed *= 1 - 0.6 * into; this.heading += into * 0.15 * s * Math.sign(this.speed); }
      this.slide *= 0.3;
      this.onWall?.(into);
      info = this.track.query(this.pos, info.index);
    }
    this.info = info;
    this.trackHint = info.index;
    this.onRoad = Math.abs(info.lateral) <= this.track.halfRoad;
    this.inGlue = this.track.gluePits.some(t => (this.pos.x - t.p.x) ** 2 + (this.pos.z - t.p.z) ** 2 < t.r * t.r);
    if (this.track.boostPads.some(b => (this.pos.x - b.p.x) ** 2 + (this.pos.z - b.p.z) ** 2 < b.r * b.r) && this.controllable) {
      this.miniBoost = Math.max(this.miniBoost, 1.0); this.speed = Math.max(this.speed, P.maxSpeed * 1.25);
    }

    // Vertical (hops / explosions)
    this.vy -= 30 * dt;
    this.airY = Math.max(0, this.airY + this.vy * dt);
    if (this.airY === 0) this.vy = Math.max(0, this.vy);
    this.pos.y = info.height + this.airY;

    // Laps
    const N = this.track.N, pr = info.progress;
    if (this.lastProgress != null) {
      if (this.lastProgress > N * 0.75 && pr < N * 0.25) this.lap++;
      else if (this.lastProgress < N * 0.25 && pr > N * 0.75) this.lap--;
    }
    this.lastProgress = pr;
    this.raceDist = this.lap * N + pr;

    // Wrong-way detection
    const t = this.track.sample(info.index).t;
    const dot = fwd.x * t.x + fwd.z * t.z;
    this.wrongWay = dot < -0.4 && this.speed > 3 ? this.wrongWay + dt : 0;

    if (this.spin > 0) this.spin -= dt;
    if (this.tumble > 0) this.tumble -= dt;
    this.syncMesh(dt);
  }

  syncMesh(dt) {
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.heading;
    // Body pose: drift yaw, spin-out, tumble flip
    let yaw = this.drift * 0.38;
    let wobble = 0;
    if (this.spin > 0) {
      const k = 1 - this.spin / this.spinTotal, eased = 1 - (1 - k) * (1 - k); // fast, then slowing
      yaw += this.spinDir * eased * Math.PI * 6;
      wobble = Math.sin(k * 25) * 0.18 * (1 - k);
    }
    this.body.rotation.y = yaw;
    this.body.rotation.x = this.tumble > 0 ? (1 - this.tumble / TUNING.explodeDuration) * Math.PI * 2 : 0;
    this.body.rotation.z = this.drift * 0.08 + wobble;
    this.body.position.y = this.tumble > 0 ? 0.6 : 0;

    this.wheelSpin += this.speed * dt * 2;
    for (const w of this.model.wheels) w.rotation.x = this.wheelSpin;
    for (const w of this.model.front) w.rotation.y = this.input.steer * -0.4;

    const flaming = this.nox > 0 || this.miniBoost > 0;
    for (const f of this.flames) {
      f.visible = flaming;
      if (flaming) {
        f.material.color.setHex(this.nox > 0 ? 0x5aa0ff : 0xff8a20);
        const s = (this.nox > 0 ? 1.4 : 1.0) * (0.8 + Math.random() * 0.5); f.scale.setScalar(s);
      }
    }
    const lvl = this.driftCharge > 2.1 ? 2 : this.driftCharge > 1.0 ? 1 : 0;
    for (const s of this.sparks) {
      s.visible = this.drift !== 0 && this.driftCharge > 0.3;
      s.material = sparkMats[lvl];
      s.scale.setScalar(0.4 + Math.random() * (0.4 + lvl * 0.3));
    }

    this.shieldMesh.visible = this.shield > 0 && (this.shield > 2 || Math.floor(this.shield * 8) % 2 === 0);
    if (this.shieldMesh.visible) this.shieldMesh.rotation.y += dt * 2;
    // Flicker while recovering
    this.body.visible = !(this.invuln > 0 && this.spin <= 0 && this.tumble <= 0 && Math.floor(this.invuln * 12) % 2 === 0);
  }
}

export function resolveKartCollisions(karts) {
  for (let i = 0; i < karts.length; i++) for (let j = i + 1; j < karts.length; j++) {
    const a = karts[i], b = karts[j];
    if (!a.local && !b.local) continue; // both driven by the network
    const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z, d2 = dx * dx + dz * dz;
    const R = a.radius + b.radius;
    if (d2 > R * R || d2 < 1e-6) continue;
    const d = Math.sqrt(d2), nx = dx / d, nz = dz / d, overlap = R - d;
    // Only push karts simulated here; a local kart takes the whole correction vs. a remote one.
    let wa = a.phys.weight, wb = b.phys.weight;
    if (!a.local) wb = 0; if (!b.local) wa = 0;
    const tot = wa + wb;
    a.pos.x -= nx * overlap * (wb / tot); a.pos.z -= nz * overlap * (wb / tot);
    b.pos.x += nx * overlap * (wa / tot); b.pos.z += nz * overlap * (wa / tot);
    // Sideways shove proportional to the other kart's weight
    const shove = 6;
    const ra = a.right, rb = b.right;
    a.slide -= (nx * ra.x + nz * ra.z) * shove * (wb / tot);
    b.slide += (nx * rb.x + nz * rb.z) * shove * (wa / tot);
    a.speed *= 0.97; b.speed *= 0.97;
  }
}
