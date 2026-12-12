// "Sunset Gulch" — the starter course. A closed spline with a ribbon road,
// curbs, grassy shoulders and walls, plus item crates, glue traps and a boost pad.
import * as THREE from 'three';
import { getTexture } from './assets.js';

// [x, z, y] control points, driven in this order.
const CONTROL = [
  [0, 60, 0], [0, 0, 0], [0, -80, 0], [4, -160, 1], [60, -228, 3], [140, -240, 4],
  [200, -200, 4], [230, -140, 2], [290, -118, 1], [340, -150, 2], [382, -200, 4],
  [425, -172, 5], [415, -100, 6], [362, -40, 7], [330, 40, 5], [262, 92, 3],
  [180, 104, 2], [120, 150, 1], [60, 172, 0], [12, 132, 0],
];

export const ROAD_W = 18;   // asphalt width
const CURB_W = 1.2;
const SHOULDER_W = 8;
const WALL_H = 1.4;

export class Track {
  constructor(scene) {
    this.scene = scene;
    const pts = CONTROL.map(([x, z, y]) => new THREE.Vector3(x, y, z));
    this.curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    this.length = this.curve.getLength();
    this.N = Math.round(this.length / 2);
    this.spacing = this.length / this.N;
    this.halfRoad = ROAD_W / 2 + CURB_W;
    this.wallOffset = this.halfRoad + SHOULDER_W;
    this.samples = [];
    for (let i = 0; i < this.N; i++) {
      const u = i / this.N;
      const p = this.curve.getPointAt(u);
      const t = this.curve.getTangentAt(u); t.y = 0; t.normalize();
      const r = new THREE.Vector3(-t.z, 0, t.x);
      this.samples.push({ p, t, r, dist: u * this.length });
    }
    // Curvature lookup for AI: heading change over the next ~30 m.
    for (let i = 0; i < this.N; i++) {
      const a = this.samples[i].t, b = this.samples[(i + 15) % this.N].t;
      this.samples[i].curve = Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z);
    }

    this.group = new THREE.Group();
    scene.add(this.group);
    this.buildMeshes();
    this.buildScenery();
    this.buildFeatures();
  }

  sample(i) { return this.samples[((i % this.N) + this.N) % this.N]; }

  // Point on the track at float index f with lateral offset (right positive).
  pointAt(f, lateral = 0, out = new THREE.Vector3()) {
    const i0 = Math.floor(f), fr = f - i0;
    const a = this.sample(i0), b = this.sample(i0 + 1);
    out.lerpVectors(a.p, b.p, fr);
    const r = new THREE.Vector3().lerpVectors(a.r, b.r, fr).normalize();
    return out.addScaledVector(r, lateral);
  }

  headingAt(f) {
    const a = this.sample(Math.floor(f)).t;
    return Math.atan2(a.x, a.z);
  }

  // Project a world position onto the centreline. `hint` speeds up the search.
  query(pos, hint) {
    const N = this.N, S = this.samples;
    let best = 0, bd = Infinity;
    const scan = (i) => {
      const s = S[i], dx = pos.x - s.p.x, dz = pos.z - s.p.z, d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = i; }
    };
    if (hint == null) for (let i = 0; i < N; i++) scan(i);
    else for (let k = -30; k <= 30; k++) scan(((hint + k) % N + N) % N);
    // Pick the adjoining segment the point projects onto.
    let i0 = best, fr = 0;
    const tryseg = (a) => {
      const A = S[a].p, B = S[(a + 1) % N].p;
      const ex = B.x - A.x, ez = B.z - A.z, L2 = ex * ex + ez * ez;
      const t = ((pos.x - A.x) * ex + (pos.z - A.z) * ez) / L2;
      return t;
    };
    const tf = tryseg(best);
    if (tf >= 0) { i0 = best; fr = Math.min(tf, 1); }
    else { i0 = (best - 1 + N) % N; fr = Math.max(0, Math.min(1, tryseg(i0))); }
    const a = S[i0], b = S[(i0 + 1) % N];
    const cx = a.p.x + (b.p.x - a.p.x) * fr, cz = a.p.z + (b.p.z - a.p.z) * fr;
    const rx = a.r.x + (b.r.x - a.r.x) * fr, rz = a.r.z + (b.r.z - a.r.z) * fr;
    const rl = Math.hypot(rx, rz);
    const lateral = ((pos.x - cx) * rx + (pos.z - cz) * rz) / rl;
    const height = a.p.y + (b.p.y - a.p.y) * fr;
    return { index: best, progress: i0 + fr, lateral, height, rx: rx / rl, rz: rz / rl };
  }

  // ---------------------------------------------------------------- meshes
  ribbon(offA, offB, yA, yB, vRepeat, uRepeat = 1) {
    const N = this.N, pos = [], uv = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const s = this.samples[i % N];
      const dist = i === N ? this.length : s.dist;
      for (const [off, y, u] of [[offA, yA, 0], [offB, yB, uRepeat]]) {
        pos.push(s.p.x + s.r.x * off, s.p.y + y, s.p.z + s.r.z * off);
        uv.push(u, dist / vRepeat);
      }
    }
    for (let i = 0; i < N; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  buildMeshes() {
    const M = (name, extra = {}) => new THREE.MeshLambertMaterial({ map: getTexture(name), side: THREE.DoubleSide, ...extra });
    const add = (geo, m) => { const mesh = new THREE.Mesh(geo, m); this.group.add(mesh); return mesh; };
    const hw = ROAD_W / 2, cw = this.halfRoad, wo = this.wallOffset;

    add(this.ribbon(-hw, hw, 0, 0, 12), M('road'));
    const curb = M('curb', { polygonOffset: true, polygonOffsetFactor: -1 });
    add(this.ribbon(-cw, -hw, 0.03, 0.03, 4), curb);
    add(this.ribbon(hw, cw, 0.03, 0.03, 4), curb);
    const grass = M('grass');
    add(this.ribbon(-wo, -cw, 0, 0, 8, SHOULDER_W / 8), grass);
    add(this.ribbon(cw, wo, 0, 0, 8, SHOULDER_W / 8), grass);
    const wall = M('wall');
    for (const s of [-1, 1]) {
      add(this.ribbon(s * wo, s * wo, 0, WALL_H, 6, 0.3), wall);
      add(this.ribbon(s * wo, s * (wo + 0.8), WALL_H, WALL_H, 6, 0.1), wall);
      add(this.ribbon(s * (wo + 0.8), s * (wo + 0.8), WALL_H, -8, 6, 1.5), wall);
    }

    // Start / finish line
    const s0 = this.samples[0];
    const line = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W, 2.5), M('checker', { polygonOffset: true, polygonOffsetFactor: -2 }));
    line.material.map = getTexture('checker').clone(); line.material.map.repeat.set(2, 1); line.material.map.needsUpdate = true;
    line.rotation.x = -Math.PI / 2; line.rotation.z = Math.atan2(s0.t.x, s0.t.z) + Math.PI;
    line.position.copy(s0.p).y += 0.05;
    this.group.add(line);
    // Start gantry
    const pole = new THREE.MeshLambertMaterial({ color: 0x333344, flatShading: true });
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.6, 7, 0.6), pole);
      p.position.copy(s0.p).addScaledVector(s0.r, s * (cw + 0.5)); p.position.y += 3.5; this.group.add(p);
    }
    const banner = new THREE.Mesh(new THREE.BoxGeometry(cw * 2 + 1.6, 1.4, 0.4), M('checker'));
    banner.position.copy(s0.p); banner.position.y += 7; banner.rotation.y = Math.atan2(s0.t.x, s0.t.z);
    this.group.add(banner);

    // Ground plane + sky dome + mountain backdrop
    const gtex = getTexture('sand').clone(); gtex.repeat.set(120, 120); gtex.needsUpdate = true;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.MeshLambertMaterial({ map: gtex }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(200, -0.4, -40);
    this.group.add(ground);

    this.scene.background = getTexture('sky');
    const mtex = getTexture('mountains').clone(); mtex.repeat.set(4, 1); mtex.needsUpdate = true;
    this.backdrop = new THREE.Mesh(
      new THREE.CylinderGeometry(1100, 1100, 260, 32, 1, true),
      new THREE.MeshBasicMaterial({ map: mtex, transparent: true, side: THREE.BackSide, fog: false, depthWrite: false }),
    );
    this.backdrop.position.set(200, 100, -40);
    this.backdrop.renderOrder = -1;
    this.scene.add(this.backdrop);
  }

  buildScenery() {
    // Billboard trees/cacti outside the walls, N64-style.
    const mats = ['tree', 'cactus'].map(n => new THREE.SpriteMaterial({ map: getTexture(n), alphaTest: 0.5 }));
    let placed = 0, tries = 0;
    while (placed < 260 && tries++ < 4000) {
      const x = -150 + Math.random() * 700, z = -380 + Math.random() * 680;
      const q = this.query({ x, z });
      if (Math.abs(q.lateral) < this.wallOffset + 4) continue;
      const sp = new THREE.Sprite(mats[Math.random() < 0.65 ? 0 : 1]);
      const h = 7 + Math.random() * 6;
      sp.scale.set(h * 0.5, h, 1);
      sp.position.set(x, q.height - 0.4 + h / 2 - 0.5, z);
      this.group.add(sp);
      placed++;
    }
    // Low-poly rock mesas
    const rock = new THREE.MeshLambertMaterial({ color: 0xb2643a, flatShading: true });
    for (let i = 0; i < 40; i++) {
      const x = -250 + Math.random() * 900, z = -480 + Math.random() * 880;
      const q = this.query({ x, z });
      if (Math.abs(q.lateral) < this.wallOffset + 12) continue;
      const r = 6 + Math.random() * 14, h = 8 + Math.random() * 30;
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.7, r, h, 6), rock);
      m.position.set(x, h / 2 - 0.5, z); m.rotation.y = Math.random() * 3;
      this.group.add(m);
    }
  }

  buildFeatures() {
    // Item crate rows (positions only; ItemManager builds the meshes).
    this.crateSpots = [];
    for (const frac of [0.12, 0.42, 0.74]) {
      const f = frac * this.N;
      for (const lat of [-6, -2, 2, 6]) this.crateSpots.push(this.pointAt(f, lat));
    }
    // Glue traps: environmental hazard (slows heavily, shield ignores).
    this.gluePits = [];
    const glueMat = new THREE.MeshBasicMaterial({ map: getTexture('glue'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    for (const [frac, lat, r] of [[0.3, 4, 4], [0.56, -4, 4.5], [0.86, 3, 3.5]]) {
      const p = this.pointAt(frac * this.N, lat);
      const m = new THREE.Mesh(new THREE.CircleGeometry(r, 12), glueMat);
      m.rotation.x = -Math.PI / 2; m.position.copy(p).y += 0.04; this.group.add(m);
      this.gluePits.push({ p, r });
    }
    // Boost pad
    this.boostPads = [];
    const padMat = new THREE.MeshBasicMaterial({ map: getTexture('boost'), polygonOffset: true, polygonOffsetFactor: -2 });
    for (const [frac, lat] of [[0.64, 2], [0.95, -3]]) {
      const f = frac * this.N, p = this.pointAt(f, lat);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 5), padMat);
      m.rotation.x = -Math.PI / 2; m.rotation.z = this.headingAt(f) + Math.PI;
      m.position.copy(p).y += 0.05; this.group.add(m);
      this.boostPads.push({ p, r: 2.6 });
    }
  }

  // Starting grid: two staggered columns behind the line.
  gridSlot(i) {
    const back = 8 + Math.floor(i / 2) * 7 + (i % 2) * 3.5;
    const f = this.N - back / this.spacing;
    const lat = (i % 2 ? 1 : -1) * 4;
    return { pos: this.pointAt(f, lat), heading: this.headingAt(f) };
  }

  update(camera) {
    this.backdrop.position.x = camera.position.x;
    this.backdrop.position.z = camera.position.z;
  }
}
