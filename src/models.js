// Low-poly kart + prop builders. Convention: +Z is forward, Y is up, ground at y=0.
// If the pipeline has produced public/assets/models/<id>.glb it is used instead.
import * as THREE from 'three';
import { getModel, getTexture } from './assets.js';

const mat = (color, opts = {}) => new THREE.MeshLambertMaterial({ color, flatShading: true, ...opts });

function box(w, h, d, m, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); return o;
}
function cyl(rt, rb, h, seg, m) { return new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m); }

function wheel(r, w, m) {
  const g = new THREE.Group();
  const tire = cyl(r, r, w, 8, m.tire); tire.rotation.z = Math.PI / 2; g.add(tire);
  const hub = cyl(r * 0.45, r * 0.45, w + 0.02, 6, m.hub); hub.rotation.z = Math.PI / 2; g.add(hub);
  return g;
}

function driver(m) {
  const g = new THREE.Group();
  const torso = cyl(0.28, 0.34, 0.55, 6, m.suit); torso.position.y = 0.28; g.add(torso);
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 0), m.helmet); head.position.y = 0.78; g.add(head);
  const visor = box(0.36, 0.14, 0.1, m.visor, 0, 0.8, 0.24); g.add(visor);
  for (const s of [-1, 1]) { const arm = box(0.12, 0.12, 0.45, m.suit, 0.3 * s, 0.42, 0.2); arm.rotation.x = -0.4; g.add(arm); }
  return g;
}

// Each kart returns { group, wheels:[...], frontWheels:[...], exhaust: Vector3 }
const BUILDERS = {
  rustbucket(m) {
    const g = new THREE.Group();
    g.add(box(1.7, 0.55, 2.7, m.body, 0, 0.6, 0));
    g.add(box(1.5, 0.35, 0.9, m.accent, 0, 0.98, 0.75));    // hood scoop block
    g.add(box(1.8, 0.2, 0.4, m.dark, 0, 0.45, 1.42));        // bumper
    g.add(box(1.75, 0.6, 0.15, m.dark, 0, 1.0, -0.6));       // seat back
    for (const s of [-1, 1]) {
      const stack = cyl(0.11, 0.13, 0.9, 6, m.chrome); stack.position.set(0.55 * s, 1.25, -1.15); g.add(stack);
    }
    const d = driver(m); d.position.set(0, 0.85, -0.25); g.add(d);
    const wheels = [], front = [];
    for (const [x, z, r, f] of [[-0.95, 0.95, 0.42, 1], [0.95, 0.95, 0.42, 1], [-1.0, -0.95, 0.52, 0], [1.0, -0.95, 0.52, 0]]) {
      const w = wheel(r, 0.42, m); w.position.set(x, r, z); g.add(w); wheels.push(w); if (f) front.push(w);
    }
    return { group: g, wheels, front, exhaust: [new THREE.Vector3(0.55, 1.7, -1.15), new THREE.Vector3(-0.55, 1.7, -1.15)] };
  },
  zipline(m) {
    const g = new THREE.Group();
    g.add(box(1.0, 0.18, 2.4, m.dark, 0, 0.32, 0));          // chassis plate
    g.add(box(0.9, 0.3, 0.9, m.body, 0, 0.5, 0.95));          // nose pod
    g.add(box(1.5, 0.12, 0.3, m.accent, 0, 0.45, 1.35));      // front wing
    g.add(box(0.8, 0.5, 0.15, m.body, 0, 0.7, -0.55));        // seat
    g.add(box(1.3, 0.1, 0.35, m.accent, 0, 1.05, -1.1));      // rear wing
    for (const s of [-1, 1]) g.add(box(0.08, 0.5, 0.25, m.dark, 0.5 * s, 0.8, -1.1));
    const d = driver(m); d.position.set(0, 0.42, -0.2); g.add(d);
    const wheels = [], front = [];
    for (const [x, z, r, f] of [[-0.75, 0.9, 0.3, 1], [0.75, 0.9, 0.3, 1], [-0.8, -0.85, 0.34, 0], [0.8, -0.85, 0.34, 0]]) {
      const w = wheel(r, 0.3, m); w.position.set(x, r, z); g.add(w); wheels.push(w); if (f) front.push(w);
    }
    return { group: g, wheels, front, exhaust: [new THREE.Vector3(0, 0.45, -1.3)] };
  },
  thunderhog(m) {
    const g = new THREE.Group();
    g.add(box(1.5, 0.45, 2.5, m.body, 0, 0.62, 0));
    g.add(box(1.3, 0.25, 0.8, m.accent, 0, 0.9, 0.85));
    // roll cage
    for (const s of [-1, 1]) {
      g.add(box(0.1, 1.0, 0.1, m.chrome, 0.62 * s, 1.35, -0.75));
      const bar = box(0.1, 0.1, 1.1, m.chrome, 0.62 * s, 1.82, -0.25); g.add(bar);
      const brace = box(0.1, 0.9, 0.1, m.chrome, 0.62 * s, 1.35, 0.25); brace.rotation.x = 0.35; g.add(brace);
    }
    g.add(box(1.34, 0.1, 0.1, m.chrome, 0, 1.85, -0.75));
    g.add(box(1.34, 0.1, 0.1, m.chrome, 0, 1.78, 0.25));
    const light = box(0.9, 0.18, 0.12, m.accent, 0, 1.95, 0.25); g.add(light);
    const d = driver(m); d.position.set(0, 0.85, -0.25); g.add(d);
    const wheels = [], front = [];
    for (const [x, z, r, f] of [[-0.95, 0.9, 0.48, 1], [0.95, 0.9, 0.48, 1], [-0.95, -0.9, 0.5, 0], [0.95, -0.9, 0.5, 0]]) {
      const w = wheel(r, 0.45, m); w.position.set(x, r, z); g.add(w); wheels.push(w); if (f) front.push(w);
    }
    return { group: g, wheels, front, exhaust: [new THREE.Vector3(0.4, 0.6, -1.3), new THREE.Vector3(-0.4, 0.6, -1.3)] };
  },
  comet(m) {
    const g = new THREE.Group();
    // wedge body: a box with the front vertices pulled down
    const geo = new THREE.BoxGeometry(1.4, 0.6, 2.9);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) if (pos.getZ(i) > 0 && pos.getY(i) > 0) pos.setY(i, -0.15);
    geo.computeVertexNormals();
    const body = new THREE.Mesh(geo, m.body); body.position.y = 0.62; g.add(body);
    g.add(box(1.0, 0.15, 0.7, m.accent, 0, 0.62, 1.15));
    const fin = box(0.1, 0.8, 0.8, m.accent, 0, 1.25, -1.15); fin.rotation.x = -0.4; g.add(fin);
    g.add(box(1.6, 0.08, 0.4, m.dark, 0, 1.55, -1.25));
    const nozzle = cyl(0.28, 0.2, 0.4, 8, m.chrome); nozzle.rotation.x = Math.PI / 2; nozzle.position.set(0, 0.7, -1.55); g.add(nozzle);
    const d = driver(m); d.position.set(0, 0.8, -0.35); g.add(d);
    const wheels = [], front = [];
    for (const [x, z, r, f] of [[-0.8, 0.95, 0.36, 1], [0.8, 0.95, 0.36, 1], [-0.85, -0.95, 0.42, 0], [0.85, -0.95, 0.42, 0]]) {
      const w = wheel(r, 0.36, m); w.position.set(x, r, z); g.add(w); wheels.push(w); if (f) front.push(w);
    }
    return { group: g, wheels, front, exhaust: [new THREE.Vector3(0, 0.7, -1.8)] };
  },
};

export function kartMaterials(colors) {
  return {
    body: mat(colors.color), accent: mat(colors.accent), dark: mat(0x222228),
    chrome: mat(0xb8bcc8), tire: mat(0x1a1a1a), hub: mat(0xcccccc),
    suit: mat(colors.accent), helmet: mat(colors.helmet ?? colors.color), visor: mat(0x0a1030),
  };
}

// Normalise an imported GLB: centre it, ground it, scale to ~2.8m long, apply yaw fix.
function fromGLB(found, colors) {
  const scene = found.gltf.scene.clone(true);
  const entry = typeof found.entry === 'object' ? found.entry : {};
  const holder = new THREE.Group();
  scene.rotation.y = THREE.MathUtils.degToRad(entry.yaw || 0);
  holder.add(scene);
  const bb = new THREE.Box3().setFromObject(holder);
  const size = bb.getSize(new THREE.Vector3());
  const s = (entry.length || 2.8) / Math.max(size.x, size.z, 0.001);
  scene.scale.multiplyScalar(s);
  const bb2 = new THREE.Box3().setFromObject(holder);
  const c = bb2.getCenter(new THREE.Vector3());
  scene.position.x -= c.x; scene.position.z -= c.z; scene.position.y -= bb2.min.y;
  if (entry.tint && colors) {
    scene.traverse(o => { if (o.isMesh) { o.material = o.material.clone(); o.material.color?.multiply(new THREE.Color(colors.color).lerp(new THREE.Color(1, 1, 1), 0.5)); } });
  }
  scene.traverse(o => { if (o.isMesh && o.material) o.material.flatShading = true; });
  return { group: holder, wheels: [], front: [], exhaust: [new THREE.Vector3(0, 0.6, -1.4)] };
}

export function buildKart(kartId, colors) {
  const found = getModel('kart_' + kartId);
  if (found) return fromGLB(found, colors);
  return BUILDERS[kartId](kartMaterials(colors));
}

// ---------------------------------------------------------------- props
let crateGeo, crateMat;
export function buildCrate() {
  const found = getModel('crate');
  if (found) return fromGLB(found, null).group;
  crateGeo ??= new THREE.BoxGeometry(1.6, 1.6, 1.6);
  crateMat ??= new THREE.MeshLambertMaterial({ map: getTexture('crate') });
  const g = new THREE.Group();
  g.add(new THREE.Mesh(crateGeo, crateMat));
  return g;
}

export function buildMissile() {
  const found = getModel('missile');
  if (found) { const m = fromGLB(found, null).group; m.scale.setScalar(0.5); return m; }
  const g = new THREE.Group();
  const body = cyl(0.22, 0.22, 1.2, 6, mat(0xd61f1f)); body.rotation.x = Math.PI / 2; g.add(body);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.45, 6), mat(0xeeeeee)); nose.rotation.x = Math.PI / 2; nose.position.z = 0.8; g.add(nose);
  for (let i = 0; i < 4; i++) {
    const fin = box(0.04, 0.4, 0.35, mat(0x444444), 0, 0, -0.45);
    const pivot = new THREE.Group(); pivot.rotation.z = i * Math.PI / 2; fin.position.y = 0.25; pivot.add(fin); g.add(pivot);
  }
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.7, 6), new THREE.MeshBasicMaterial({ color: 0xffa020 }));
  flame.rotation.x = -Math.PI / 2; flame.position.z = -0.95; g.add(flame);
  return g;
}

export function buildGrenade() {
  const found = getModel('grenade');
  if (found) { const m = fromGLB(found, null).group; m.scale.setScalar(0.3); return m; }
  const g = new THREE.Group();
  const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 1), mat(0x3d6b22)); b.scale.set(1, 1.2, 1); g.add(b);
  const cap = cyl(0.15, 0.15, 0.2, 6, mat(0x888888)); cap.position.y = 0.55; g.add(cap);
  return g;
}

export function buildOil() {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(4.2, 4.2),
    new THREE.MeshBasicMaterial({ map: getTexture('oil'), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  m.rotation.x = -Math.PI / 2;
  return m;
}

// Exports the built-in kart bodies as GLB so they can be opened/edited in Blender.
export async function exportBaseModels(karts) {
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const exporter = new GLTFExporter();
  for (const k of karts) {
    const { group } = BUILDERS[k.id](kartMaterials(k));
    const buf = await exporter.parseAsync(group, { binary: true });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'model/gltf-binary' }));
    a.download = `kart_${k.id}.glb`; a.click();
    URL.revokeObjectURL(a.href);
  }
}
