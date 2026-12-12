// World items: crates, booby traps, oil slicks, heat-seeking missiles, grenades, explosions.
//
// Multiplayer model: every client simulates every item, but a hit is only decided by the
// client that controls the kart being hit (kart.local). That client applies the effect and
// broadcasts an event so everyone removes the item / shows the explosion.
import * as THREE from 'three';
import { TUNING, rollItem } from './config.js';
import { buildCrate, buildMissile, buildGrenade, buildOil } from './models.js';
import { getTexture } from './assets.js';

const d2xz = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;

export class ItemManager {
  constructor(scene, track, sfx) {
    this.scene = scene; this.track = track; this.sfx = sfx;
    this.crates = [];      // { mesh, pos, active, timer, fake }
    this.oils = [];        // { mesh, pos }
    this.missiles = [];    // { mesh, pos, dir, owner, target, f, life }
    this.grenades = [];    // { mesh, pos, dir, owner, life, y, vy }
    this.fx = [];          // explosion visuals
    this.net = null;       // (event) => void, set in online races
    this.kartById = () => null;
    this.seq = 0;
    track.crateSpots.forEach((p, i) => { this.addCrate(p, false).id = `c${i}`; });
  }

  emit(ev) { this.net?.(ev); }

  clear() {
    for (const list of [this.oils, this.missiles, this.grenades, this.fx]) { for (const o of list) this.scene.remove(o.mesh); list.length = 0; }
    this.crates = this.crates.filter(c => { if (c.fake) { this.scene.remove(c.mesh); return false; } c.active = true; c.mesh.visible = true; return true; });
  }

  addCrate(pos, fake) {
    const mesh = buildCrate();
    mesh.position.copy(pos); mesh.position.y += 0.8;
    this.scene.add(mesh);
    const c = { mesh, pos: pos.clone(), active: true, timer: 0, fake, spin: Math.random() * 6 };
    this.crates.push(c);
    return c;
  }

  // ------------------------------------------------------------ using items
  use(kart, karts, ranking) {
    const item = kart.item;
    if (!item || kart.rolling > 0) return false;
    kart.item = null;
    const fwd = kart.forward;
    const d = { item, id: `${kart.netId}-${this.seq++}`, owner: kart.netId, hint: kart.trackHint };
    if (item === 'OIL' || item === 'BOOBY') {
      const behind = kart.pos.clone().addScaledVector(fwd, -3.2);
      const q = this.track.query(behind, kart.trackHint);
      d.pos = [behind.x, q.height, behind.z];
    } else if (item === 'MISSILE') {
      const myRank = ranking.indexOf(kart);
      d.target = myRank > 0 ? ranking[myRank - 1].netId : null;
      const pos = kart.pos.clone().addScaledVector(fwd, 2.5);
      d.pos = [pos.x, pos.y + 0.9, pos.z]; d.dir = [fwd.x, fwd.z];
      d.speed = Math.max(TUNING.missileSpeed, kart.speed + 15);
    } else if (item === 'GRENADE') {
      const back = kart.input.back;
      const dir = back ? fwd.clone().negate() : fwd.clone();
      const pos = kart.pos.clone().addScaledVector(dir, 2.6);
      d.pos = [pos.x, pos.y, pos.z]; d.dir = [dir.x, dir.z]; d.back = back;
      d.speed = back ? TUNING.grenadeSpeed * 0.6 : Math.max(TUNING.grenadeSpeed, kart.speed + 18);
    } else if (item === 'SHIELD') kart.useShield();
    else if (item === 'NOX') kart.useNox();
    this.spawn(d);
    this.emit({ e: 'use', d });
    return true;
  }

  // Create an item in the world from a description (local use or received from the network).
  spawn(d) {
    const owner = this.kartById(d.owner);
    const P = d.pos && new THREE.Vector3(...d.pos);
    switch (d.item) {
      case 'OIL': {
        const mesh = buildOil();
        mesh.position.set(P.x, P.y + 0.06, P.z);
        this.scene.add(mesh);
        this.oils.push({ id: d.id, mesh, pos: mesh.position, armed: 0.25 });
        this.sfx?.('drop', P);
        break;
      }
      case 'BOOBY': {
        const c = this.addCrate(P, true);
        c.id = d.id; c.armed = 0.4;
        this.sfx?.('drop', P);
        break;
      }
      case 'MISSILE': {
        const mesh = buildMissile();
        mesh.position.copy(P); this.scene.add(mesh);
        this.missiles.push({
          id: d.id, mesh, pos: P, dir: new THREE.Vector3(d.dir[0], 0, d.dir[1]), owner,
          target: d.target ? this.kartById(d.target) : null, life: 14, age: 0, speed: d.speed, hint: d.hint,
        });
        this.sfx?.('missile', P);
        break;
      }
      case 'GRENADE': {
        const mesh = buildGrenade();
        mesh.position.copy(P); this.scene.add(mesh);
        this.grenades.push({
          id: d.id, mesh, pos: P, dir: new THREE.Vector3(d.dir[0], 0, d.dir[1]), owner,
          life: 6, age: 0, y: 1.2, vy: d.back ? 4 : 7, speed: d.speed, hint: d.hint,
        });
        this.sfx?.('throw', P);
        break;
      }
      case 'SHIELD': if (owner && !owner.local) owner.useShield(); this.sfx?.('shield', owner); break;
      case 'NOX': if (owner && !owner.local) owner.useNox(); this.sfx?.('nox', owner); break;
    }
  }

  // Events from other players.
  onNet(ev) {
    switch (ev.e) {
      case 'use': this.spawn(ev.d); break;
      case 'crate': {
        const c = this.crates.find(x => x.id === ev.id);
        if (c?.active) { c.active = false; c.mesh.visible = false; c.timer = TUNING.crateRespawn; }
        break;
      }
      case 'trap': {
        const c = this.crates.find(x => x.id === ev.id);
        if (c) { c.active = false; c.dead = true; this.explode(c.pos.clone().setY(c.pos.y + 1), [], 0, null); }
        break;
      }
      case 'oil': {
        const o = this.oils.find(x => x.id === ev.id);
        if (o) { this.scene.remove(o.mesh); this.oils = this.oils.filter(x => x !== o); }
        break;
      }
      case 'boom': { // a projectile hit a kart on another machine
        const list = ev.kind === 'missile' ? this.missiles : this.grenades;
        const p = list.find(x => x.id === ev.id);
        if (p) { this.scene.remove(p.mesh); list.splice(list.indexOf(p), 1); }
        this.explode(new THREE.Vector3(...ev.pos), this.lastKarts || [], ev.radius || 0, null);
        break;
      }
    }
  }

  // ------------------------------------------------------------ simulation
  update(dt, karts, ranking) {
    this.lastKarts = karts;
    const locals = karts.filter(k => k.local);
    // Crates
    for (const c of this.crates) {
      c.spin += dt * 1.6;
      // sit flat on the ground, spinning around the vertical axis
      c.mesh.rotation.set(0, c.spin, 0);
      c.mesh.position.y = c.pos.y + 0.8;
      if (c.armed > 0) c.armed -= dt;
      if (!c.active) {
        if ((c.timer -= dt) <= 0) { c.active = true; c.mesh.visible = true; }
        continue;
      }
      for (const k of locals) {
        if (d2xz(k.pos, c.pos) > 2.6 * 2.6) continue;
        if (c.fake) {
          if (c.armed > 0) continue;
          this.explode(c.pos.clone().setY(c.pos.y + 1), karts, 0, null);
          k.hit('explode');
          c.active = false; c.dead = true;
          this.emit({ e: 'trap', id: c.id });
          break;
        }
        c.active = false; c.mesh.visible = false; c.timer = TUNING.crateRespawn;
        this.emit({ e: 'crate', id: c.id });
        this.sfx?.('crate', k);
        if (!k.item && k.rolling <= 0) {
          k.item = rollItem(ranking.indexOf(k), ranking.length);
          k.rolling = TUNING.rouletteTime;
          k.onItem?.(k.item);
        }
        break;
      }
    }
    this.crates = this.crates.filter(c => { if (c.dead) { this.scene.remove(c.mesh); return false; } return true; });

    // Oil slicks — disappear after one victim (shielded karts clear them too).
    this.oils = this.oils.filter(o => {
      if (o.armed > 0) { o.armed -= dt; return true; }
      for (const k of locals) {
        if (k.airY > 0.8 || d2xz(k.pos, o.pos) > 2.3 * 2.3) continue;
        k.hit('spin');
        this.emit({ e: 'oil', id: o.id });
        this.scene.remove(o.mesh);
        return false;
      }
      return true;
    });

    // Missiles: follow the track until the target is near, then home in.
    this.missiles = this.missiles.filter(m => {
      m.age += dt; m.life -= dt;
      if (m.life <= 0) { this.explode(m.pos, karts, 0, null); this.scene.remove(m.mesh); return false; }
      const tgt = m.target && !m.target.finished ? m.target : null;
      let aim;
      const q = this.track.query(m.pos, m.hint);
      m.hint = q.index;
      if (tgt && d2xz(tgt.pos, m.pos) < 45 * 45) {
        aim = tgt.pos.clone(); aim.y += 0.8;
      } else {
        // aim at a point on the racing line ~14m ahead
        aim = this.track.pointAt(q.progress + 7, q.lateral * 0.6); aim.y += 0.9;
      }
      const want = aim.sub(m.pos).normalize();
      const turn = tgt && d2xz(tgt.pos, m.pos) < 45 * 45 ? 7 : 4;
      m.dir.lerp(want, Math.min(1, turn * dt)).normalize();
      m.pos.addScaledVector(m.dir, m.speed * dt);
      m.pos.y = Math.max(m.pos.y, q.height + 0.6);
      m.mesh.position.copy(m.pos);
      m.mesh.lookAt(m.pos.clone().add(m.dir));
      this.puff(m.pos, 0xbbbbbb, 0.7, 0.4);
      for (const k of locals) {
        if (k === m.owner && m.age < 0.6) continue;
        if (k.pos.distanceToSquared(m.pos) < 2.2 * 2.2 + 1) {
          this.explode(m.pos, karts, 0, null);
          k.hit('explode');
          this.emit({ e: 'boom', kind: 'missile', id: m.id, pos: [m.pos.x, m.pos.y, m.pos.z] });
          this.scene.remove(m.mesh); return false;
        }
      }
      if (this.hitTrap(m.pos, karts)) { this.scene.remove(m.mesh); return false; }
      return true;
    });

    // Grenades: lobbed, then skim forward in a straight line; explode on contact (karts or walls).
    this.grenades = this.grenades.filter(g => {
      g.age += dt; g.life -= dt;
      g.pos.addScaledVector(g.dir, g.speed * dt);
      g.vy -= 26 * dt; g.y += g.vy * dt;
      if (g.y < 0.45) { g.y = 0.45; g.vy = Math.abs(g.vy) * 0.35; }
      const q = this.track.query(g.pos, g.hint); g.hint = q.index;
      g.pos.y = q.height + g.y;
      g.mesh.position.copy(g.pos);
      g.mesh.rotation.x += dt * 12;
      g.mesh.rotation.y = Math.atan2(g.dir.x, g.dir.z);
      let boom = g.life <= 0 || Math.abs(q.lateral) > this.track.wallOffset - 0.4;
      let victim = null;
      if (!boom) for (const k of locals) {
        if (k === g.owner && g.age < 0.5) continue;
        if (k.pos.distanceToSquared(g.pos) < 2.0 * 2.0 + 0.5) { boom = true; victim = k; break; }
      }
      if (!boom && this.hitTrap(g.pos, karts)) { this.scene.remove(g.mesh); return false; }
      if (!boom) for (const m of this.missiles) if (m.pos.distanceToSquared(g.pos) < 4) { boom = true; m.life = 0; }
      if (boom) {
        victim?.hit('explode');
        if (victim) this.emit({ e: 'boom', kind: 'grenade', id: g.id, radius: 4.5, pos: [g.pos.x, g.pos.y, g.pos.z] });
        this.explode(g.pos, karts, 4.5, g.age < 0.5 ? g.owner : null);
        this.scene.remove(g.mesh);
        return false;
      }
      return true;
    });

    // FX
    this.fx = this.fx.filter(f => {
      f.t += dt;
      const k = f.t / f.dur;
      if (k >= 1) { this.scene.remove(f.mesh); f.mesh.material.dispose(); return false; }
      if (f.vel) { f.mesh.position.addScaledVector(f.vel, dt); f.vel.y -= 9 * dt; }
      f.mesh.scale.setScalar(f.size * (f.grow ? 0.3 + k : 1));
      f.mesh.material.opacity = 1 - k;
      return true;
    });
  }

  // Projectiles also set off booby traps.
  hitTrap(pos, karts) {
    for (const c of this.crates) {
      if (c.fake && c.active && d2xz(c.pos, pos) < 2.4 * 2.4) {
        c.active = false; c.dead = true;
        this.explode(c.pos.clone().setY(c.pos.y + 1), karts, 4, null);
        return true;
      }
    }
    return false;
  }

  explode(pos, karts, radius, spare) {
    this.sfx?.('boom', pos);
    const mk = (color, size, dur, vel) => {
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: getTexture('puff'), color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      m.position.copy(pos);
      this.scene.add(m);
      this.fx.push({ mesh: m, t: 0, dur, size, grow: !vel, vel });
    };
    mk(0xffcc33, 9, 0.45); mk(0xff5511, 6, 0.6);
    for (let i = 0; i < 10; i++) mk(0xff9922, 1.2, 0.8, new THREE.Vector3((Math.random() - 0.5) * 14, 6 + Math.random() * 8, (Math.random() - 0.5) * 14));
    if (radius > 0) for (const k of karts) {
      if (k === spare || !k.local) continue;
      if (k.pos.distanceToSquared(pos) < radius * radius) k.hit('explode');
    }
  }

  puff(pos, color, size, dur) {
    const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: getTexture('puff'), color, transparent: true, depthWrite: false }));
    m.position.copy(pos); this.scene.add(m);
    this.fx.push({ mesh: m, t: 0, dur, size, grow: true });
  }

  // Missiles currently locked onto a kart (for HUD warning / AI shield use).
  incomingFor(kart) {
    return this.missiles.filter(m => m.target === kart);
  }
}
