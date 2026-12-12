// BattleCarts server: serves the game and runs multiplayer lobbies over WebSockets.
//   node server/index.js          -> serve the production build in dist/ (run `npm run build` first)
//   node server/index.js --dev    -> Vite dev middleware with hot reload
//   --open                        -> open the browser once listening
// --port=N or env PORT (default 80; falls back to 3000 if 80 is taken)
// HTTPS: if Certbot's cert for DOMAIN (default battlecarts.beached.ninja) is in CERT_DIR (default
//   C:\Certbot\live\<domain>), the game is also served on HTTPS_PORT (default 443) and plain-HTTP requests for
//   that hostname redirect there. LAN/localhost addresses keep working over plain HTTP. A renewed cert is
//   picked up without a restart.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const portArg = process.argv.find(a => a.startsWith('--port='));
const PORT = +(portArg?.split('=')[1]) || +process.env.PORT || 80;
const FALLBACK_PORT = 3000;
const DEV = process.argv.includes('--dev');
const MAX_PLAYERS = 8;
const MAX_LOBBIES = 50;
const KART_COUNT = 4;
const DOMAIN = (process.env.DOMAIN || 'battlecarts.beached.ninja').toLowerCase();
const CERT_DIR = process.env.CERT_DIR || path.join('C:\\Certbot\\live', DOMAIN);
const CERT_FILE = path.join(CERT_DIR, 'fullchain.pem');
const KEY_FILE = path.join(CERT_DIR, 'privkey.pem');
const HTTPS_PORT = +process.env.HTTPS_PORT || 443;

// ------------------------------------------------------------------ HTTP
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
let vite = null;
let tlsError = null;
function readTls() {
  try { return { cert: fs.readFileSync(CERT_FILE), key: fs.readFileSync(KEY_FILE) }; } catch (e) { tlsError = e; return null; }
}
const tls = readTls();
let httpsUp = false;
const server = http.createServer((req, res) => {
  if (httpsUp && (req.headers.host || '').replace(/:\d+$/, '').toLowerCase() === DOMAIN) {
    const port = HTTPS_PORT === 443 ? '' : `:${HTTPS_PORT}`;
    res.writeHead(301, { Location: `https://${DOMAIN}${port}${req.url}` }).end();
    return;
  }
  app(req, res);
});
const secure = tls && https.createServer(tls, app);

function app(req, res) {
  if (vite) return vite.middlewares(req, res);
  const url = new URL(req.url, 'http://x');
  let file = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!fs.existsSync(file)) { res.writeHead(500).end('No build found. Run: npm run build'); return; }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': file.endsWith('manifest.json') || file.endsWith('.html') ? 'no-store' : 'public, max-age=3600',
  });
  fs.createReadStream(file).pipe(res);
}

// ------------------------------------------------------------------ lobbies
const clients = new Map();   // ws -> { id, name, lobby }
const lobbies = new Map();   // id -> lobby
let nextId = 1;
const newId = p => `${p}${(nextId++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }

function lobbySummary(l) {
  return { id: l.id, name: l.name, players: l.members.length, max: MAX_PLAYERS, state: l.state, host: clients.get(l.host)?.name };
}
function lobbyFull(l) {
  return {
    id: l.id, name: l.name, state: l.state, settings: l.settings,
    hostId: clients.get(l.host)?.id,
    members: l.members.map(ws => { const c = clients.get(ws); return { id: c.id, name: c.name, kart: c.kart, ready: c.ready }; }),
  };
}
function broadcastLobbyList() {
  const list = [...lobbies.values()].map(lobbySummary);
  for (const [ws, c] of clients) if (!c.lobby) send(ws, { t: 'lobbies', list });
}
function broadcastLobby(l, msg, except) {
  for (const ws of l.members) if (ws !== except) send(ws, msg);
}
function pushLobby(l) { broadcastLobby(l, { t: 'lobby', lobby: lobbyFull(l) }); broadcastLobbyList(); }

function leaveLobby(ws) {
  const c = clients.get(ws);
  const l = c?.lobby && lobbies.get(c.lobby);
  if (!l) return;
  l.members = l.members.filter(m => m !== ws);
  c.lobby = null;
  broadcastLobby(l, { t: 'left', id: c.id, name: c.name });
  if (!l.members.length) { lobbies.delete(l.id); broadcastLobbyList(); return; }
  if (l.host === ws) {
    l.host = l.members[0];
    broadcastLobby(l, { t: 'chat', system: true, text: `${clients.get(l.host).name} is now the host` });
  }
  l.done?.delete(ws);
  pushLobby(l);
  if (l.done) maybeEndRace(l);
}

function maybeEndRace(l) {
  if (l.state === 'racing' && l.members.every(m => l.done.has(m))) {
    l.state = 'lobby';
    broadcastLobby(l, { t: 'chat', system: true, text: 'Race over - back in the lobby.' });
    pushLobby(l);
  }
}

function buildRoster(l) {
  // Bots first (front of the grid), humans behind them in join order.
  const humans = l.members.map(ws => clients.get(ws));
  const used = new Set();
  const people = humans.map(c => {
    const dup = used.has(c.kart); used.add(c.kart);
    return { netId: c.id, name: c.name, kart: c.kart, paint: dup ? 'rival' : 'stock', owner: c.id, bot: false };
  });
  const botCount = Math.max(0, Math.min(MAX_PLAYERS, l.settings.fill) - people.length);
  const bots = [];
  for (let i = 0; i < botCount; i++) {
    const kart = (i + 1) % KART_COUNT;
    const stockTaken = used.has(kart) || bots.some(b => b.kart === kart && b.paint === 'stock');
    bots.push({ netId: `bot${i}`, name: null, kart, paint: stockTaken ? 'rival' : 'stock', rival: i, owner: clients.get(l.host).id, bot: true });
  }
  return [...bots, ...people];
}

function handle(ws, msg) {
  const c = clients.get(ws);
  const l = c.lobby && lobbies.get(c.lobby);
  switch (msg.t) {
    case 'hello':
      c.name = clean(msg.name, 16) || `Racer${Math.floor(Math.random() * 900 + 100)}`;
      c.kart = Math.max(0, Math.min(KART_COUNT - 1, msg.kart | 0));
      send(ws, { t: 'welcome', id: c.id, name: c.name });
      send(ws, { t: 'lobbies', list: [...lobbies.values()].map(lobbySummary) });
      break;
    case 'list':
      send(ws, { t: 'lobbies', list: [...lobbies.values()].map(lobbySummary) });
      break;
    case 'create': {
      if (!c.name) return;
      if (lobbies.size >= MAX_LOBBIES) return send(ws, { t: 'error', text: 'Too many lobbies right now, try joining one.' });
      leaveLobby(ws);
      const lobby = {
        id: newId('L'), name: clean(msg.name, 24) || `${c.name}'s lobby`, host: ws, members: [ws], state: 'lobby',
        settings: { laps: 3, fill: 8, skill: 1 },
      };
      lobbies.set(lobby.id, lobby);
      c.lobby = lobby.id; c.ready = false;
      pushLobby(lobby);
      break;
    }
    case 'join': {
      const target = lobbies.get(msg.id);
      if (!c.name || !target) return send(ws, { t: 'error', text: 'That lobby no longer exists.' });
      if (target.state !== 'lobby') return send(ws, { t: 'error', text: 'That lobby is mid-race. Try again when it finishes.' });
      if (target.members.length >= MAX_PLAYERS) return send(ws, { t: 'error', text: 'That lobby is full.' });
      leaveLobby(ws);
      target.members.push(ws);
      c.lobby = target.id; c.ready = false;
      pushLobby(target);
      broadcastLobby(target, { t: 'chat', system: true, text: `${c.name} joined` });
      break;
    }
    case 'leave': leaveLobby(ws); send(ws, { t: 'lobbies', list: [...lobbies.values()].map(lobbySummary) }); break;
    case 'kart':
      c.kart = Math.max(0, Math.min(KART_COUNT - 1, msg.kart | 0));
      if (l) pushLobby(l);
      break;
    case 'ready':
      c.ready = !!msg.ready;
      if (l) pushLobby(l);
      break;
    case 'settings':
      if (!l || l.host !== ws || l.state !== 'lobby') return;
      l.settings = {
        laps: Math.max(1, Math.min(9, msg.laps | 0)),
        fill: Math.max(1, Math.min(MAX_PLAYERS, msg.fill | 0)),
        skill: Math.max(0.8, Math.min(1.2, +msg.skill || 1)),
      };
      pushLobby(l);
      break;
    case 'chat':
      if (!l) return;
      broadcastLobby(l, { t: 'chat', from: c.name, text: clean(msg.text, 140) });
      break;
    case 'start':
      if (!l || l.host !== ws || l.state !== 'lobby') return;
      l.state = 'racing';
      l.raceId = newId('R');
      l.done = new Set();
      broadcastLobby(l, { t: 'start', raceId: l.raceId, roster: buildRoster(l), laps: l.settings.laps, skill: l.settings.skill });
      pushLobby(l);
      break;
    case 'done': // this player has reached the results screen
      if (!l || l.state !== 'racing') return;
      l.done.add(ws);
      maybeEndRace(l);
      break;
    case 'state': // high-frequency kart state: relay as-is
    case 'ev':    // item / race events
      if (!l || l.state !== 'racing') return;
      broadcastLobby(l, { ...msg, from: c.id }, ws);
      break;
  }
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
function onUpgrade(req, socket, head) {
  if (new URL(req.url, 'http://x').pathname !== '/ws') return; // leave other upgrades (Vite HMR) alone
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
}
server.on('upgrade', onUpgrade);
secure?.on('upgrade', onUpgrade);
wss.on('connection', ws => {
  clients.set(ws, { id: newId('P'), name: null, kart: 0, lobby: null, ready: false });
  ws.on('message', data => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg && typeof msg.t === 'string') handle(ws, msg);
  });
  ws.on('close', () => { leaveLobby(ws); clients.delete(ws); });
});
// Drop dead connections
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
}, 15000);
wss.on('connection', ws => { ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; }); });

// ------------------------------------------------------------------ start
if (DEV) {
  const { createServer } = await import('vite');
  vite = await createServer({ root: ROOT, server: { middlewareMode: true, hmr: { server } }, appType: 'spa' });
}
function onListening() {
  const port = server.address().port;
  const host = port === 80 ? '' : `:${port}`;
  const lan = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
  console.log(`
  BattleCarts ${DEV ? '(dev) ' : ''}running`);
  console.log(`  This PC:        http://localhost${host}`);
  for (const ip of lan) console.log(`  Same network:   http://${ip}${host}`);
  if (!tls) console.log(tlsError?.code === 'ENOENT'
    ? `  HTTPS off: no certificate at ${CERT_DIR}`
    : `  HTTPS off: can't read the certificate in ${CERT_DIR} (${tlsError?.code}) - check its file permissions`);
  console.log('');
  if (process.argv.includes('--open')) {
    const url = `http://localhost${host}`;
    exec(process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open ${url}` : `xdg-open ${url}`);
  }
}
server.once('error', err => {
  if ((err.code === 'EADDRINUSE' || err.code === 'EACCES') && PORT !== FALLBACK_PORT && !process.env.PORT && !portArg) {
    console.warn(`  Port ${PORT} is unavailable (${err.code}) - another program may be using it. Falling back to ${FALLBACK_PORT}.`);
    server.listen(FALLBACK_PORT, '0.0.0.0', onListening);
  } else throw err;
});
server.listen(PORT, '0.0.0.0', onListening);

if (secure) {
  secure.on('error', err => console.warn(`  HTTPS unavailable on port ${HTTPS_PORT} (${err.code}).`));
  secure.listen(HTTPS_PORT, '0.0.0.0', () => {
    httpsUp = true;
    const port = HTTPS_PORT === 443 ? '' : `:${HTTPS_PORT}`;
    console.log(`  Internet:       https://${DOMAIN}${port}\n`);
  });
  // Pick up a renewed certificate without restarting
  let current = tls.cert;
  setInterval(() => {
    const next = readTls();
    if (next && !next.cert.equals(current)) {
      secure.setSecureContext(next); current = next.cert;
      console.log('  Reloaded HTTPS certificate.');
    }
  }, 60 * 60 * 1000);
}
