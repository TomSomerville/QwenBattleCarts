// CPU drivers: follow the centreline with a personal lane, drift corners,
// dodge hazards, grab crates and use items with simple tactics.
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export class AIDriver {
  constructor(kart, skill = 1) {
    this.kart = kart;
    this.skill = skill;
    this.lane = (Math.random() - 0.5) * 8;
    this.laneTarget = this.lane;
    this.laneTimer = 0;
    this.holdTime = 0;
    this.patience = 1 + Math.random() * 3;
    this.trapSense = Math.random() < 0.4;
  }

  update(dt, ctx) {
    const k = this.kart, track = k.track, inp = k.input;
    const { karts, items, ranking } = ctx;
    const info = k.info;

    // Lane wandering + hazard avoidance + crate seeking
    if ((this.laneTimer -= dt) <= 0) { this.laneTarget = (Math.random() - 0.5) * 10; this.laneTimer = 2 + Math.random() * 3; }
    const ahead = 30;
    const avoid = [];
    for (const o of items.oils) avoid.push(o.pos);
    for (const c of items.crates) if (c.fake && c.active && this.trapSense) avoid.push(c.pos); // some drivers spot traps
    for (const t of track.gluePits) avoid.push(t.p);
    for (const p of avoid) {
      const q = track.query(p, info.index);
      let dp = q.progress - info.progress; if (dp < -track.N / 2) dp += track.N;
      if (dp > 0 && dp * track.spacing < ahead && Math.abs(q.lateral - this.lane) < 5) this.laneTarget = q.lateral > 0 ? q.lateral - 7 : q.lateral + 7;
    }
    if (!k.item) for (const c of items.crates) {
      if (!c.active || c.fake) continue;
      const q = track.query(c.pos, info.index);
      let dp = q.progress - info.progress; if (dp < -track.N / 2) dp += track.N;
      if (dp > 2 && dp * track.spacing < 40) { this.laneTarget = q.lateral; break; }
    }
    this.laneTarget = Math.max(-8, Math.min(8, this.laneTarget));
    this.lane += (this.laneTarget - this.lane) * Math.min(1, dt * 1.5);

    // Steering towards a lookahead point
    const look = 8 + Math.max(0, k.speed) * 0.45;
    const target = track.pointAt(info.progress + look / track.spacing, this.lane);
    const desired = Math.atan2(target.x - k.pos.x, target.z - k.pos.z);
    const diff = wrap(desired - k.heading);
    let steer = Math.max(-1, Math.min(1, -diff * 2.6));
    inp.steer = steer;
    inp.throttle = 1;
    if (Math.abs(diff) > 1.1 && k.speed > 15) inp.throttle = -0.3;

    // Drift through sustained bends
    const bend = Math.abs(track.sample(info.index + 6).curve);
    if (!k.drift && bend > 0.55 && Math.abs(steer) > 0.45 && k.speed > 18) inp.drift = true;
    if (k.drift && (bend < 0.2 || Math.sign(steer) !== k.drift && Math.abs(steer) > 0.3)) inp.drift = false;

    // Rubber band (mild) relative to the player
    const player = karts.find(x => x.isPlayer);
    if (player) {
      const gap = (k.raceDist - player.raceDist) * track.spacing;
      const band = gap > 80 ? 0.93 : gap < -80 ? 1.07 : 1 - gap / 80 * 0.05;
      k.speedScale = this.skill * band;
    }

    // Items
    inp.fire = false; inp.back = false;
    if (!k.item || k.rolling > 0) { this.holdTime = 0; return; }
    this.holdTime += dt;
    if (this.holdTime < this.patience) return;
    const rank = ranking.indexOf(k);
    const fwd = k.forward;
    const kartAhead = karts.find(o => o !== k && this.inCone(k, o, fwd, 55, 0.18));
    const kartBehind = karts.find(o => o !== k && this.inCone(k, o, fwd.clone().negate(), 25, 0.5));
    let fire = false;
    switch (k.item) {
      case 'MISSILE': fire = rank > 0; break;
      case 'GRENADE':
        if (kartAhead) fire = true;
        else if (kartBehind) { fire = true; inp.back = true; }
        else fire = this.holdTime > 9;
        break;
      case 'OIL': case 'BOOBY': fire = !!kartBehind || this.holdTime > 7; break;
      case 'SHIELD': fire = items.incomingFor(k).some(m => m.pos.distanceTo(k.pos) < 50) || this.holdTime > 14; break;
      case 'NOX': fire = bend < 0.2 && k.onRoad || !k.onRoad && this.holdTime > 2; break;
    }
    if (fire) { inp.fire = true; this.patience = 0.5 + Math.random() * 3; }
  }

  inCone(k, o, dir, range, cosTol) {
    const dx = o.pos.x - k.pos.x, dz = o.pos.z - k.pos.z, d = Math.hypot(dx, dz);
    if (d > range || d < 1) return false;
    return (dx * dir.x + dz * dir.z) / d > 1 - cosTol;
  }
}
