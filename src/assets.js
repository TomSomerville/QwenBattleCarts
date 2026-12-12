// Asset registry. Everything has a procedural fallback, and anything listed in
// public/assets/manifest.json (written by the desktop pipeline) overrides it.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

let manifest = { textures: {}, icons: {}, models: {} };
const texCache = new Map();
const gltfCache = new Map();
const texLoader = new THREE.TextureLoader();
const gltfLoader = new GLTFLoader();

export async function loadManifest() {
  try {
    const res = await fetch('assets/manifest.json', { cache: 'no-store' });
    if (res.ok) manifest = { textures: {}, icons: {}, models: {}, ...(await res.json()) };
  } catch { /* no manifest: all procedural */ }
  // Preload every pipeline model so kart creation can stay synchronous.
  await Promise.all(Object.entries(manifest.models).map(async ([id, entry]) => {
    const file = typeof entry === 'string' ? entry : entry.file;
    try { gltfCache.set(id, { gltf: await gltfLoader.loadAsync('assets/' + file), entry }); }
    catch (e) { console.warn('[assets] failed to load model', id, e); }
  }));
  return manifest;
}

export function getModel(id) { return gltfCache.get(id) || null; }

// ---------------------------------------------------------------- textures
function canvas(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}
const rnd = (a, b) => a + Math.random() * (b - a);

function noiseFill(g, w, h, base, spread, size = 1) {
  for (let y = 0; y < h; y += size) for (let x = 0; x < w; x += size) {
    const v = rnd(-spread, spread);
    g.fillStyle = `rgb(${base[0] + v | 0},${base[1] + v | 0},${base[2] + v | 0})`;
    g.fillRect(x, y, size, size);
  }
}

const GEN = {
  road() {
    const [c, g] = canvas(64, 64);
    noiseFill(g, 64, 64, [92, 92, 100], 9);
    g.fillStyle = '#e8e8e8'; g.fillRect(31, 0, 2, 26);
    return c;
  },
  curb() {
    const [c, g] = canvas(16, 32);
    g.fillStyle = '#d42a2a'; g.fillRect(0, 0, 16, 16);
    g.fillStyle = '#f2f2f2'; g.fillRect(0, 16, 16, 16);
    return c;
  },
  grass() {
    const [c, g] = canvas(64, 64);
    noiseFill(g, 64, 64, [62, 150, 52], 14, 2);
    g.fillStyle = 'rgba(30,90,25,.6)';
    for (let i = 0; i < 70; i++) g.fillRect(rnd(0, 64) | 0, rnd(0, 64) | 0, 1, 3);
    return c;
  },
  sand() {
    const [c, g] = canvas(64, 64);
    noiseFill(g, 64, 64, [214, 182, 120], 12, 2);
    return c;
  },
  wall() {
    const [c, g] = canvas(64, 32);
    g.fillStyle = '#5b4a3a'; g.fillRect(0, 0, 64, 32);
    for (let row = 0; row < 4; row++) for (let col = 0; col < 5; col++) {
      const x = col * 16 - (row % 2) * 8, y = row * 8;
      const v = rnd(-14, 14);
      g.fillStyle = `rgb(${150 + v | 0},${128 + v | 0},${104 + v | 0})`;
      g.fillRect(x + 1, y + 1, 14, 6);
    }
    return c;
  },
  checker() {
    const [c, g] = canvas(64, 16);
    for (let y = 0; y < 2; y++) for (let x = 0; x < 8; x++) {
      g.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4'; g.fillRect(x * 8, y * 8, 8, 8);
    }
    return c;
  },
  crate() {
    const [c, g] = canvas(64, 64);
    g.fillStyle = '#4f5d2f'; g.fillRect(0, 0, 64, 64);
    noiseFill(g, 64, 64, [80, 95, 48], 6, 4);
    g.fillStyle = '#2d3519';
    g.fillRect(0, 0, 64, 5); g.fillRect(0, 59, 64, 5); g.fillRect(0, 0, 5, 64); g.fillRect(59, 0, 5, 64);
    g.fillStyle = '#c9a227'; for (const [x, y] of [[8, 8], [52, 8], [8, 52], [52, 52]]) g.fillRect(x, y, 4, 4);
    g.fillStyle = '#ffd23a'; g.font = 'bold 44px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('?', 32, 35);
    g.strokeStyle = '#000'; g.lineWidth = 2; g.strokeText('?', 32, 35);
    return c;
  },
  glue() {
    // Bright yellow glue puddle: amber rim, glossy highlights, sticky bubbles.
    const [c, g] = canvas(64, 64);
    const blob = (r, wob) => {
      g.beginPath();
      for (let i = 0; i <= 20; i++) {
        const a = i / 20 * Math.PI * 2, rr = r + Math.sin(i * 2.3) * wob + Math.cos(i * 3.7) * wob * 0.6;
        g.lineTo(32 + Math.cos(a) * rr, 32 + Math.sin(a) * rr);
      }
      g.fill();
    };
    g.fillStyle = '#c98a00'; blob(30, 2.5);
    g.fillStyle = '#ffd21a'; blob(27, 2.5);
    g.fillStyle = '#ffe866'; blob(18, 3);
    g.fillStyle = 'rgba(255,255,255,.85)';
    g.beginPath(); g.ellipse(24, 22, 7, 3, -0.6, 0, 7); g.fill();
    g.beginPath(); g.ellipse(40, 40, 3, 1.5, -0.6, 0, 7); g.fill();
    g.strokeStyle = '#e0a400'; g.lineWidth = 1.5;
    for (const [x, y, r] of [[38, 24, 3], [22, 40, 2.5], [44, 34, 2], [30, 46, 1.8], [18, 28, 1.6]]) {
      g.fillStyle = '#fff3a0'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke();
    }
    return c;
  },
  oil() {
    const [c, g] = canvas(64, 64);
    g.fillStyle = '#08080c';
    g.beginPath();
    for (let i = 0; i <= 16; i++) {
      const a = i / 16 * Math.PI * 2, r = 22 + Math.sin(i * 2.7) * 7;
      g.lineTo(32 + Math.cos(a) * r, 32 + Math.sin(a) * r);
    }
    g.fill();
    const sheen = g.createLinearGradient(14, 14, 50, 50);
    ['rgba(255,0,140,.5)', 'rgba(0,200,255,.5)', 'rgba(255,230,0,.45)'].forEach((s, i) => sheen.addColorStop(i / 2, s));
    g.fillStyle = sheen; g.beginPath(); g.ellipse(28, 26, 12, 6, -0.5, 0, 7); g.fill();
    return c;
  },
  boost() {
    const [c, g] = canvas(32, 64);
    g.fillStyle = '#ff6a00'; g.fillRect(0, 0, 32, 64);
    g.fillStyle = '#ffe14a';
    for (let k = 0; k < 2; k++) {
      g.beginPath(); g.moveTo(4, 28 + k * 32); g.lineTo(16, 8 + k * 32); g.lineTo(28, 28 + k * 32);
      g.lineTo(22, 28 + k * 32); g.lineTo(16, 18 + k * 32); g.lineTo(10, 28 + k * 32); g.fill();
    }
    return c;
  },
  tree() {
    const [c, g] = canvas(64, 128);
    g.fillStyle = '#5a3a1a'; g.fillRect(28, 96, 8, 32);
    const greens = ['#1f6b2a', '#2a8a36', '#38a845'];
    for (let i = 0; i < 4; i++) {
      g.fillStyle = greens[i % 3];
      const y = 100 - i * 24, w = 30 - i * 6;
      g.beginPath(); g.moveTo(32 - w, y); g.lineTo(32, y - 40); g.lineTo(32 + w, y); g.fill();
    }
    g.fillStyle = 'rgba(255,255,255,.15)'; g.fillRect(34, 20, 4, 70);
    return c;
  },
  cactus() {
    const [c, g] = canvas(64, 128);
    g.fillStyle = '#2f8f3a';
    g.fillRect(26, 20, 12, 108); g.fillRect(8, 56, 8, 30); g.fillRect(8, 80, 20, 8);
    g.fillRect(48, 40, 8, 30); g.fillRect(36, 64, 20, 8);
    g.fillStyle = '#5fc46a'; g.fillRect(29, 22, 3, 100);
    return c;
  },
  mountains() {
    const [c, g] = canvas(512, 128);
    const layer = (col, base, amp, seed) => {
      g.fillStyle = col; g.beginPath(); g.moveTo(0, 128);
      for (let x = 0; x <= 512; x += 8) {
        const y = base - amp * (0.5 + 0.5 * Math.sin(x * 0.019 + seed)) - amp * 0.4 * Math.abs(Math.sin(x * 0.051 + seed * 2));
        g.lineTo(x, y);
      }
      g.lineTo(512, 128); g.fill();
    };
    layer('#9a6a8e', 90, 60, 1.3);
    layer('#7a4e6e', 108, 40, 4.1);
    layer('#5a3a50', 124, 22, 2.2);
    return c;
  },
  sky() {
    const [c, g] = canvas(4, 256);
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#2a3a9a'); grad.addColorStop(0.55, '#e8708a'); grad.addColorStop(1, '#ffc46a');
    g.fillStyle = grad; g.fillRect(0, 0, 4, 256);
    return c;
  },
  puff() {
    const [c, g] = canvas(32, 32);
    const grad = g.createRadialGradient(16, 16, 1, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
    return c;
  },
};

const TEX_OPTS = {
  road: { repeat: true }, curb: { repeat: true }, grass: { repeat: true }, sand: { repeat: true },
  wall: { repeat: true }, checker: { repeat: true }, boost: { repeat: true }, mountains: { repeat: true },
};

export function getTexture(name) {
  if (texCache.has(name)) return texCache.get(name);
  let tex;
  const override = manifest.textures[name];
  if (override) {
    tex = texLoader.load('assets/' + override);
  } else {
    tex = new THREE.CanvasTexture(GEN[name]());
  }
  tex.colorSpace = THREE.SRGBColorSpace;
  if (TEX_OPTS[name]?.repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 1;
  texCache.set(name, tex);
  return tex;
}

// ---------------------------------------------------------------- item icons
const ICON_GEN = {
  OIL(g) {
    g.drawImage(GEN.oil(), 0, 4);
  },
  MISSILE(g) {
    g.save(); g.translate(32, 32); g.rotate(-Math.PI / 4);
    g.fillStyle = '#ff7b00'; g.beginPath(); g.moveTo(-6, 18); g.lineTo(0, 30); g.lineTo(6, 18); g.fill();
    g.fillStyle = '#d61f1f'; g.fillRect(-7, -14, 14, 32);
    g.beginPath(); g.moveTo(-7, -14); g.lineTo(0, -28); g.lineTo(7, -14); g.fill();
    g.fillStyle = '#eee'; g.fillRect(-7, -6, 14, 4);
    g.fillStyle = '#555'; g.beginPath(); g.moveTo(-7, 8); g.lineTo(-15, 20); g.lineTo(-7, 18); g.fill();
    g.beginPath(); g.moveTo(7, 8); g.lineTo(15, 20); g.lineTo(7, 18); g.fill();
    g.restore();
  },
  GRENADE(g) {
    g.fillStyle = '#3d6b22'; g.beginPath(); g.ellipse(32, 38, 17, 21, 0, 0, 7); g.fill();
    g.strokeStyle = '#25441a'; g.lineWidth = 2;
    for (let i = -1; i <= 1; i++) { g.beginPath(); g.moveTo(16, 38 + i * 9); g.lineTo(48, 38 + i * 9); g.stroke(); }
    g.beginPath(); g.moveTo(32, 18); g.lineTo(32, 58); g.stroke();
    g.fillStyle = '#888'; g.fillRect(25, 10, 14, 9);
    g.strokeStyle = '#ccc'; g.lineWidth = 3; g.beginPath(); g.arc(44, 12, 6, 0, 7); g.stroke();
  },
  BOOBY(g) {
    g.drawImage(GEN.crate(), 6, 6, 52, 52);
    g.fillStyle = '#ff3030'; g.font = 'bold 14px monospace'; g.textAlign = 'center';
    g.fillText('TRAP', 32, 62);
  },
  SHIELD(g) {
    const grad = g.createRadialGradient(26, 24, 4, 32, 32, 28);
    grad.addColorStop(0, 'rgba(200,250,255,.95)'); grad.addColorStop(0.7, 'rgba(60,170,255,.75)'); grad.addColorStop(1, 'rgba(30,80,255,.9)');
    g.fillStyle = grad; g.beginPath(); g.arc(32, 32, 27, 0, 7); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(32, 32, 27, 0, 7); g.stroke();
  },
  NOX(g) {
    g.fillStyle = '#1f5fd6'; g.fillRect(18, 14, 28, 44); g.beginPath(); g.ellipse(32, 14, 14, 6, 0, 0, 7); g.fill();
    g.fillStyle = '#bbb'; g.fillRect(28, 2, 8, 8);
    g.fillStyle = '#fff'; g.font = 'bold 11px monospace'; g.textAlign = 'center'; g.fillText('NOX', 32, 40);
    g.fillStyle = '#ff3030'; g.fillRect(18, 46, 28, 4);
  },
};

const iconCache = new Map();
export function getIconURL(item) {
  if (iconCache.has(item)) return iconCache.get(item);
  let url;
  if (manifest.icons[item]) url = 'assets/' + manifest.icons[item];
  else {
    const [c, g] = canvas(64, 64);
    ICON_GEN[item](g);
    url = c.toDataURL();
  }
  iconCache.set(item, url);
  return url;
}
