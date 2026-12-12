import * as THREE from 'three';
import { KARTS, RIVALS, ITEMS } from './config.js';
import { loadManifest, getIconURL } from './assets.js';
import { Track } from './track.js';
import { Kart, resolveKartCollisions } from './kart.js';
import { ItemManager } from './items.js';
import { AIDriver } from './ai.js';
import { Audio } from './audio.js';
import { readInput, wasPressed, endFrame, pollPads, padPressed, rumble, usingGamepad, padLabels, padName, onPad } from './input.js';
import { updateMenuNav, clearMenuFocus } from './menunav.js';
import { exportBaseModels } from './models.js';
import { Net } from './net.js';
import { LobbyUI, showScreen } from './lobby.js';

const $ = id => document.getElementById(id);
const ORD = n => ['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) || n % 10 > 3 ? 0 : n % 10];
const fmtTime = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
const NET_RATE = 1 / 20; // kart state broadcasts per second

class Game {
  async init() {
    this.canvas = $('game');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false });
    this.pixelMode = true;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xf0a080, 140, 520);
    this.camera = new THREE.PerspectiveCamera(65, 1, 0.3, 2500);
    this.scene.add(new THREE.HemisphereLight(0xfff0e0, 0x705040, 1.6));
    const sun = new THREE.DirectionalLight(0xffe0b0, 1.6); sun.position.set(-0.5, 1, 0.35); this.scene.add(sun);
    addEventListener('resize', () => this.resize());
    this.resize();

    await loadManifest();
    this.track = new Track(this.scene);
    this.audio = new Audio();
    this.items = new ItemManager(this.scene, this.track, (name, src) => this.sfx(name, src));
    this.items.kartById = id => this.karts.find(k => k.netId === id) || null;
    this.karts = [];
    this.ais = [];
    this.state = 'menu';
    this.online = false;
    this.selected = 2;
    this.menuT = 0;
    this.net = new Net();
    this.lobbyUI = new LobbyUI(this, this.net);
    this.setupNet();
    this.buildMenu();
    this.buildMinimap();
    this.setupController();
    this.spawnPreview();
    this.clock = new THREE.Clock();
    this.loop();
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    // "N64 mode": render at ~320p and upscale with nearest-neighbour.
    const scale = this.pixelMode ? Math.min(1, 320 / h) : Math.min(devicePixelRatio, 2);
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(Math.round(w * scale), Math.round(h * scale), false);
    this.canvas.classList.toggle('pixel', this.pixelMode);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }

  sfx(name, src) {
    // Positional falloff relative to the player
    let vol = 1;
    const p = this.player;
    if (src && p && src !== p) {
      const pos = src.pos ?? src;
      if (pos.distanceTo) vol = Math.max(0, 1 - pos.distanceTo(p.pos) / 90);
    }
    if (vol > 0.05) this.audio.play(name, vol);
  }

  // ------------------------------------------------------------ menu
  buildMenu() {
    const wrap = $('kart-cards');
    KARTS.forEach((k, i) => {
      const el = document.createElement('div');
      el.className = 'card' + (i === this.selected ? ' sel' : '');
      const bar = (label, v) => `<div class="stat"><b>${label}</b><div class="bar"><i style="width:${v * 20}%"></i></div></div>`;
      const hex = c => '#' + c.toString(16).padStart(6, '0');
      el.innerHTML = `<h3>${k.name}</h3><div class="drv">${k.driver} — ${k.blurb}</div>
        <div class="swatch" style="background:linear-gradient(90deg,${hex(k.color)} 70%,${hex(k.accent)} 70%)"></div>
        ${bar('Speed', k.stats.speed)}${bar('Accel', k.stats.accel)}${bar('Handling', k.stats.handling)}${bar('Weight', k.stats.weight)}`;
      el.onclick = () => this.selectKart(i);
      wrap.appendChild(el);
    });
    const nameInput = $('opt-name');
    try { nameInput.value = localStorage.getItem('bc-name') || ''; } catch { /* storage blocked */ }
    nameInput.oninput = () => { try { localStorage.setItem('bc-name', nameInput.value); } catch { /* ignore */ } };
    $('btn-start').onclick = () => this.startSolo();
    $('btn-again').onclick = () => this.startSolo();
    $('btn-menu').onclick = () => this.showMenu();
    $('btn-online').onclick = () => this.goOnline();
    $('btn-to-lobby').onclick = () => this.backToLobby();
    $('btn-export').onclick = () => exportBaseModels(KARTS);
  }

  selectKart(i) {
    this.selected = i;
    [...$('kart-cards').children].forEach((c, j) => c.classList.toggle('sel', j === i));
    if (this.state === 'menu' || this.state === 'lobby') this.spawnPreview();
  }

  showMenu() {
    this.state = 'menu';
    this.online = false;
    showScreen('menu');
    this.audio.setEngine(0, false);
    this.spawnPreview();
  }

  clearKarts() {
    for (const k of this.karts) this.scene.remove(k.root);
    this.karts = []; this.ais = []; this.player = null; this.autopilot = null;
  }

  spawnPreview() {
    this.clearKarts();
    this.items.clear();
    const def = KARTS[this.selected];
    const k = new Kart({ scene: this.scene, track: this.track, def, colors: def, name: def.driver, isPlayer: false });
    const slot = this.track.gridSlot(0);
    k.reset(this.track.pointAt(this.track.N - 30, 0), slot.heading);
    this.karts.push(k);
    this.preview = k;
  }

  // ------------------------------------------------------------ online
  setupNet() {
    this.net.on('start', m => this.startOnline(m));
    this.net.on('state', m => {
      if (!this.online || !this.inRace) return;
      for (const a of m.k) {
        const k = this.karts.find(x => x.netId === a[0]);
        if (k && !k.local) k.applyNetState(a);
      }
    });
    this.net.on('ev', m => {
      if (!this.online || !this.inRace || m.race !== this.raceId) return;
      this.items.onNet(m.ev);
    });
  }

  async goOnline() {
    let name = $('opt-name').value.trim();
    if (!name && $('btn-online').dataset.viaPad) {
      // No keyboard on a controller: hand out a handle (editable later on the title screen).
      name = `Racer${Math.floor(1000 + Math.random() * 9000)}`;
      $('opt-name').value = name; $('opt-name').dispatchEvent(new Event('input'));
    }
    if (!name) { this.menuError('Type a name first.'); $('opt-name').focus(); return; }
    $('menu-error').classList.add('hidden');
    try {
      await this.net.connect(name, this.selected);
      this.audio.init();
      this.state = 'lobby';
      this.lobbyUI.showBrowser();
    } catch (e) { this.menuError(e.message); }
  }

  menuError(text) { $('menu-error').textContent = text; $('menu-error').classList.remove('hidden'); }

  // called when the lobby room is shown (from the browser or after a race)
  enterLobby() {
    this.state = 'lobby';
    this.online = false;
    this.audio.setEngine(0, false);
    this.spawnPreview();
  }

  backToLobby() {
    this.enterLobby();
    this.lobbyUI.showRoom();
  }

  get inRace() { return ['countdown', 'race', 'finished', 'results', 'paused'].includes(this.state); }

  onLobbyUpdate(lobby, wasHost) {
    // Host migrated mid-race: the new host takes over the CPU karts.
    if (this.inRace && !wasHost && lobby.hostId === this.net.id) {
      for (const k of this.karts) {
        if (k.bot && !k.local) {
          k.local = true;
          k.lastProgress = null;
          k.maxLapReached = k.lap;
          this.ais.push(new AIDriver(k, this.skill));
        }
      }
    }
  }

  onPlayerLeft(id) {
    if (!this.inRace) return;
    const k = this.karts.find(x => x.netId === id);
    if (k) { this.scene.remove(k.root); this.karts = this.karts.filter(x => x !== k); }
  }

  onDisconnected() {
    if (this.online || this.state === 'lobby') this.showMenu();
  }

  startOnline(m) {
    this.online = true;
    this.raceId = m.raceId;
    const me = this.net.id;
    const entries = m.roster.map(r => {
      const stock = KARTS[r.kart];
      let colors = stock, name = r.name;
      if (r.bot) {
        const rival = RIVALS[r.rival % RIVALS.length];
        if (r.paint === 'rival') colors = rival;
        name = r.paint === 'rival' ? rival.driver : stock.driver;
      } else if (r.paint === 'rival') {
        colors = RIVALS[[...r.netId].reduce((a, c) => a + c.charCodeAt(0), 0) % RIVALS.length];
      }
      return { netId: r.netId, name, def: stock, colors, local: r.owner === me, isPlayer: r.netId === me, bot: r.bot, human: !r.bot };
    });
    this.beginRace(entries, m.laps, m.skill);
    this.items.net = ev => this.net.send({ t: 'ev', race: this.raceId, ev });
  }

  sendState(dt) {
    this.netTimer = (this.netTimer || 0) + dt;
    if (this.netTimer < NET_RATE) return;
    this.netTimer = 0;
    this.net.send({ t: 'state', k: this.karts.filter(k => k.local).map(k => k.netState()) });
  }

  // Floating name tag over other human players.
  nameTag(text) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 48;
    const g = c.getContext('2d');
    g.font = 'bold 26px monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 6; g.strokeStyle = '#000'; g.strokeText(text, 128, 24);
    g.fillStyle = '#ffe14a'; g.fillText(text, 128, 24);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    s.scale.set(5.5, 1.03, 1); s.position.y = 3.1; s.renderOrder = 10;
    return s;
  }

  // ------------------------------------------------------------ race
  startSolo() {
    this.online = false;
    this.items.net = null;
    const rivals = +$('opt-rivals').value;
    const mine = KARTS[this.selected];
    const myName = $('opt-name').value.trim() || mine.driver;
    // Rival roster: the other three stock karts, then repainted bodies.
    const roster = [];
    KARTS.forEach((k, i) => { if (i !== this.selected) roster.push({ def: k, colors: k, name: k.driver }); });
    RIVALS.forEach((r, i) => roster.push({ def: KARTS[(i + this.selected + 1) % 4], colors: r, name: r.driver }));
    const field = roster.slice(0, rivals).map(e => ({ ...e, bot: true }));
    // Player starts at the back-middle of the grid
    const playerSlot = Math.min(field.length, Math.max(0, field.length - 2));
    field.splice(playerSlot, 0, { def: mine, colors: mine, name: myName, isPlayer: true });
    this.beginRace(field.map(e => ({ ...e, netId: e.name, local: true })), +$('opt-laps').value, +$('opt-ai').value);
  }

  beginRace(entries, laps, skill) {
    this.audio.init();
    this.laps = laps;
    this.skill = skill;
    this.clearKarts();
    this.items.clear();
    entries.forEach((e, i) => {
      const k = new Kart({ scene: this.scene, track: this.track, def: e.def, colors: e.colors, name: e.name, isPlayer: !!e.isPlayer, netId: e.netId, local: e.local });
      k.bot = !!e.bot;
      const g = this.track.gridSlot(i);
      k.reset(g.pos, g.heading);
      this.karts.push(k);
      if (e.isPlayer) this.player = k;
      else if (e.local) this.ais.push(new AIDriver(k, skill * (0.95 + Math.random() * 0.06)));
      if (this.online && e.human && !e.isPlayer) k.root.add(this.nameTag(e.name));
    });
    for (const k of this.karts) {
      k.onHit = kind => {
        this.sfx(kind === 'spin' ? 'spin' : 'bump', k);
        if (k === this.player) kind === 'spin' ? rumble(0.6, 1, 700) : rumble(1, 1, 650);
      };
      k.onWall = into => { if (k === this.player && into > 0.4) { this.sfx('bump'); rumble(0.5, 0.2, 110); } };
    }
    this.player.onItem = () => { this.rollTick = 0; rumble(0.05, 0.35, 70); };
    // ?autopilot in the URL lets the AI drive your kart (demo / testing)
    this.autopilot = new URLSearchParams(location.search).has('autopilot') ? new AIDriver(this.player, 1) : null;
    this.finishOrder = [];
    this.firstHumanFinish = null;
    this.closePause();
    this.prevMini = 0; this.prevNox = 0; this.prevShield = 0;
    this.raceTime = 0;
    this.countdown = 3.999;
    this.lastBeep = 4;
    this.state = 'countdown';
    this.camHeading = this.player.heading;
    this.camPos = null;
    showScreen(null);
    $('btn-again').classList.toggle('hidden', this.online);
    $('btn-menu').classList.toggle('hidden', this.online);
    $('btn-to-lobby').classList.toggle('hidden', !this.online);
    this.centerMsg('', 0);
  }

  centerMsg(text, dur = 1.5) { $('hud-center').textContent = text; this.msgTimer = dur; }

  ranking() {
    return [...this.karts].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return (b.raceDist ?? 0) - (a.raceDist ?? 0);
    });
  }

  updateRace(dt) {
    const active = this.state === 'race';
    if (this.state === 'countdown') {
      this.countdown -= dt;
      const n = Math.ceil(this.countdown);
      if (n !== this.lastBeep) {
        this.lastBeep = n;
        if (n > 0) { this.centerMsg(String(n), 1.2); this.audio.play('beep'); }
        else { this.centerMsg('GO!', 1); this.audio.play('go'); this.state = 'race'; }
      }
    } else if (active || this.state === 'finished') this.raceTime += dt;

    const ranking = this.ranking();
    this.rank = ranking;
    // Player input
    const p = this.player;
    if (this.autopilot) this.autopilot.update(dt, { karts: this.karts, items: this.items, ranking });
    else if (this.paused) Object.assign(p.input, { throttle: 0, steer: 0, drift: false, fire: false, back: false });
    else Object.assign(p.input, readInput());
    if (p.input.fire && (this.autopilot || !p.prevFire) && active && !p.finished) this.items.use(p, this.karts, ranking);
    p.prevFire = p.input.fire;
    // AI (only the karts this machine controls)
    for (const ai of this.ais) {
      if (!ai.kart.local) continue;
      ai.update(dt, { karts: this.karts, items: this.items, ranking });
      if (ai.kart.input.fire && this.state !== 'countdown' && !ai.kart.finished) this.items.use(ai.kart, this.karts, ranking);
    }
    for (const k of this.karts) {
      if (!k.local) {
        k.updateRemote(dt);
        if (k.finished && !this.finishOrder.includes(k)) this.finishOrder.push(k);
        continue;
      }
      const lapBefore = k.lap;
      k.update(dt, this.state === 'race' || this.state === 'finished' || this.state === 'results');
      if (k.lap > lapBefore && k.lap > k.maxLapReached) {
        k.maxLapReached = k.lap;
        if (k.lap > this.laps && !k.finished) {
          k.finished = true; k.finishTime = this.raceTime; this.finishOrder.push(k);
          if (k === p) this.onPlayerFinish();
        } else if (k === p && k.lap > 1) {
          this.audio.play('lap');
          this.centerMsg(k.lap === this.laps ? 'FINAL LAP!' : `LAP ${k.lap}`, 1.6);
        }
      }
    }
    resolveKartCollisions(this.karts);
    this.items.update(dt, this.karts, ranking);
    if (this.online) this.sendState(dt);
    // Controller rumble for boosts
    if (p.miniBoost > this.prevMini + 0.2) rumble(0.25, 0.6, 220);
    if (p.nox > this.prevNox + 0.5) rumble(0.5, 0.9, 450);
    if (p.shield > this.prevShield + 0.5) rumble(0.1, 0.5, 200);
    this.prevMini = p.miniBoost; this.prevNox = p.nox; this.prevShield = p.shield;

    // Finished player cruises on autopilot
    if (p.finished) this.autopilot ??= new AIDriver(p, 0.8);
    const wait = this.online ? 25 : 12;
    if (this.state === 'finished' && (this.karts.every(k => k.finished) || this.raceTime - p.finishTime > wait)) this.showResults();
    // Online stragglers: 45 s after the first human finishes, everyone goes to results.
    if (this.online && this.firstHumanFinish == null && this.finishOrder.some(k => !k.bot)) this.firstHumanFinish = this.raceTime;
    if (this.online && this.state === 'race' && this.firstHumanFinish != null && this.raceTime - this.firstHumanFinish > 45) this.showResults();
  }

  onPlayerFinish() {
    this.state = 'finished';
    this.audio.play('finish');
    const place = this.ranking().indexOf(this.player) + 1;
    this.centerMsg(`FINISH! ${place}${ORD(place).toUpperCase()}`, 4);
  }

  showResults() {
    this.state = 'results';
    const r = this.ranking();
    $('results-list').innerHTML = '';
    for (const k of r) {
      const li = document.createElement('li');
      if (k === this.player) li.className = 'me';
      li.append(`${k.name} `);
      const small = document.createElement('small'); small.textContent = `(${k.def.name})`; li.append(small);
      const t = document.createElement('span'); t.className = 't'; t.textContent = k.finished ? fmtTime(k.finishTime) : '—'; li.append(t);
      $('results-list').append(li);
    }
    showScreen('results');
    this.audio.setEngine(0, false);
    if (this.online) this.net.send({ t: 'done' });
  }

  // ------------------------------------------------------------ HUD
  buildMinimap() {
    const c = $('minimap'), g = c.getContext('2d');
    const xs = this.track.samples.map(s => s.p.x), zs = this.track.samples.map(s => s.p.z);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const s = 160 / Math.max(maxX - minX, maxZ - minZ);
    this.mm = { s, ox: 90 - (minX + maxX) / 2 * s, oz: 90 - (minZ + maxZ) / 2 * s };
    const bg = document.createElement('canvas'); bg.width = bg.height = 180;
    const b = bg.getContext('2d');
    b.lineJoin = 'round';
    const path = () => { b.beginPath(); this.track.samples.forEach((p, i) => b[i ? 'lineTo' : 'moveTo'](p.p.x * s + this.mm.ox, p.p.z * s + this.mm.oz)); b.closePath(); };
    b.strokeStyle = '#000'; b.lineWidth = 10; path(); b.stroke();
    b.strokeStyle = '#ddd'; b.lineWidth = 6; path(); b.stroke();
    this.mmBg = bg; this.mmCtx = g;
  }

  drawMinimap() {
    const g = this.mmCtx, { s, ox, oz } = this.mm;
    g.clearRect(0, 0, 180, 180); g.drawImage(this.mmBg, 0, 0);
    const dot = (x, z, col, r) => { g.fillStyle = col; g.beginPath(); g.arc(x * s + ox, z * s + oz, r, 0, 7); g.fill(); g.strokeStyle = '#000'; g.lineWidth = 1.5; g.stroke(); };
    for (const m of this.items.missiles) dot(m.pos.x, m.pos.z, '#f33', 2.5);
    for (const k of this.karts) if (k !== this.player) dot(k.pos.x, k.pos.z, '#' + k.colors.color.toString(16).padStart(6, '0'), k.bot ? 4 : 5);
    dot(this.player.pos.x, this.player.pos.z, '#ffe14a', 6);
  }

  updateHUD(dt) {
    const p = this.player;
    $('hud-lap').textContent = `LAP ${Math.max(1, Math.min(this.laps, p.lap))}/${this.laps}`;
    $('hud-time').textContent = fmtTime(this.raceTime);
    const place = this.rank.indexOf(p) + 1;
    $('hud-pos').innerHTML = `${place}<sup>${ORD(place)}</sup>`;
    $('hud-speed').textContent = `${Math.round(Math.abs(p.speed) * 3.6)} km/h`;
    // Item slot (with roulette)
    const box = $('hud-item'), icon = $('hud-item-icon');
    const keysList = Object.keys(ITEMS);
    if (p.item && p.rolling > 0) {
      this.rollTick = (this.rollTick || 0) + dt;
      const shown = keysList[Math.floor(this.rollTick * 14) % keysList.length];
      icon.style.backgroundImage = `url(${getIconURL(shown)})`;
      box.classList.add('rolling');
      if (Math.floor(this.rollTick * 14) !== Math.floor((this.rollTick - dt) * 14)) this.audio.play('roll');
    } else if (p.item) {
      icon.style.backgroundImage = `url(${getIconURL(p.item)})`;
      box.classList.remove('rolling');
    } else { icon.style.backgroundImage = 'none'; box.classList.remove('rolling'); }
    box.title = p.item ? ITEMS[p.item].name : '';
    // Missile warning
    const locked = this.items.incomingFor(p).length > 0;
    $('hud-warn').classList.toggle('hidden', !locked);
    if (locked) { this.warnT = (this.warnT || 0) + dt; if (this.warnT > 0.3) { this.warnT = 0; this.audio.play('warn'); } }
    // Status effects
    const st = [];
    if (p.shield > 0) st.push(`<span style="color:#5ad8ff">SHIELD ${p.shield.toFixed(1)}s</span>`);
    if (p.nox > 0) st.push(`<span style="color:#7ab0ff">NOX ${p.nox.toFixed(1)}s</span>`);
    if (p.inGlue && p.shield <= 0) st.push(`<span style="color:#ffd400">GLUE!</span>`);
    if (p.wrongWay > 1.2) st.push(`<span style="color:#ff4040">WRONG WAY</span>`);
    $('hud-status').innerHTML = st.join('<br>');
    if (this.msgTimer > 0 && (this.msgTimer -= dt) <= 0) $('hud-center').textContent = '';
    this.drawMinimap();
  }

  // ------------------------------------------------------------ camera
  updateCamera(dt) {
    const cam = this.camera;
    if (this.state === 'menu' || this.state === 'lobby') {
      // Orbit the preview kart
      this.menuT += dt;
      const k = this.preview;
      k.wheelSpin += dt * 3; k.syncMesh(dt);
      const a = this.menuT * 0.5;
      cam.position.set(k.pos.x + Math.sin(a) * 7, k.pos.y + 2.6, k.pos.z + Math.cos(a) * 7);
      cam.lookAt(k.pos.x, k.pos.y + 0.8, k.pos.z);
      return;
    }
    const k = this.player;
    const lerp = 1 - Math.exp(-dt * 5);
    let dh = Math.atan2(Math.sin(k.heading - this.camHeading), Math.cos(k.heading - this.camHeading));
    this.camHeading += dh * lerp;
    const back = 6.8 + Math.max(0, k.speed) * 0.04, up = 2.8;
    const target = new THREE.Vector3(k.pos.x - Math.sin(this.camHeading) * back, k.pos.y + up, k.pos.z - Math.cos(this.camHeading) * back);
    if (!this.camPos) this.camPos = target.clone();
    this.camPos.lerp(target, 1 - Math.exp(-dt * 10));
    this.camPos.y = Math.max(this.camPos.y, this.track.query(this.camPos, k.trackHint).height + 1.2);
    cam.position.copy(this.camPos);
    cam.lookAt(k.pos.x + Math.sin(this.camHeading) * 4, k.pos.y + 1.2, k.pos.z + Math.cos(this.camHeading) * 4);
    const fovTarget = 65 + (k.nox > 0 ? 12 : k.miniBoost > 0 ? 6 : 0);
    cam.fov += (fovTarget - cam.fov) * lerp; cam.updateProjectionMatrix();
  }

  // ------------------------------------------------------------ pause
  get paused() { return !$('pause').classList.contains('hidden'); }

  togglePause() { this.paused ? this.closePause() : this.openPause(); }

  openPause() {
    if (!this.online) { this.prevState = this.state; this.state = 'paused'; this.audio.setEngine(0, false); }
    $('pause-note').textContent = this.online ? 'Online race - the race keeps going!' : '';
    $('btn-restart').classList.toggle('hidden', this.online);
    $('btn-quit').textContent = this.online ? 'LEAVE RACE' : 'QUIT TO MENU';
    $('pause').classList.remove('hidden');
  }

  closePause() {
    if (!$('pause') || !this.paused) return;
    $('pause').classList.add('hidden');
    clearMenuFocus();
    if (this.state === 'paused') this.state = this.prevState;
    // swallow the button that closed the menu so it doesn't also fire an item / accelerate
    if (this.player) this.player.prevFire = true;
  }

  quitRace() {
    $('pause').classList.add('hidden');
    if (this.online) { this.net.send({ t: 'leave' }); this.lobbyUI.lobby = null; this.enterLobby(); this.lobbyUI.showBrowser(); }
    else this.showMenu();
  }

  // ------------------------------------------------------------ controller
  setupController() {
    $('btn-resume').onclick = () => this.closePause();
    $('btn-restart').onclick = () => { $('pause').classList.add('hidden'); this.startSolo(); };
    $('btn-quit').onclick = () => this.quitRace();
    const toast = text => {
      const t = $('toast'); t.textContent = text; t.classList.remove('hidden');
      clearTimeout(this.toastTimer); this.toastTimer = setTimeout(() => t.classList.add('hidden'), 3000);
    };
    onPad('connect', gp => { toast(`🎮 ${gp.id.replace(/\(.*?\)/g, '').trim() || 'Controller'} connected`); this.promptDevice = null; });
    onPad('disconnect', () => {
      toast('🎮 Controller disconnected');
      if (['countdown', 'race', 'finished'].includes(this.state) && !this.paused) this.openPause();
    });
  }

  // Swap on-screen control hints between keyboard and controller labels.
  refreshPrompts() {
    const dev = usingGamepad() ? 'pad:' + padName() : 'kb';
    if (dev === this.promptDevice) return;
    this.promptDevice = dev;
    const g = t => `<span class="btn-glyph">${t}</span>`;
    let rows, hud, hint;
    if (dev === 'kb') {
      rows = [['Gas / brake', '↑ ↓ or W S'], ['Steer', '← → or A D'], ['Drift (hop)', 'Shift'], ['Use item', 'Space'],
        ['Throw back', 'hold ↓ + Space'], ['Pause', 'Esc'], ['Pixel mode / mute', 'P / M']];
      hud = '↑/W gas · ↓/S brake · ←→/AD steer · SHIFT drift · SPACE item (hold ↓ to throw back) · M mute · P pixel mode · ESC pause';
      hint = 'Controllers supported - plug one in and press any button';
    } else {
      const L = padLabels();
      rows = [['Gas', g(L.A)], ['Brake / reverse', g(L.B)], ['Steer', 'Left stick / D-pad'],
        ['Drift (hop)', g(L.RB)], ['Fire weapon', `${g(L.RT)} or ${g(L.LT)}`], ['Throw back', `stick ↓ + ${g(L.RT)}`],
        ['Pause', g(L.START)], ['Pixel mode', g(L.BACK)]];
      hud = `${L.A} gas · ${L.B} brake · stick steer · ${L.RB} drift · ${L.RT}/${L.LT} fire (stick ↓ to throw back) · ${L.START} pause`;
      hint = `🎮 ${padName()} - D-pad/stick to move, ${L.A} to select, ${L.B} back, ${L.START} to start`;
    }
    $('pause-controls').innerHTML = rows.map(([a, b]) => `<b>${a}</b><span>${b}</span>`).join('');
    $('hud-help').textContent = hud;
    $('menu-hint').textContent = hint;
  }

  loop() {
    requestAnimationFrame(() => this.loop());
    this.tick(Math.min(this.clock.getDelta(), 1 / 30));
  }

  tick(dt) {
    pollPads();
    this.refreshPrompts();
    if (wasPressed('KeyP') || padPressed('BACK')) { this.pixelMode = !this.pixelMode; this.resize(); }
    if (wasPressed('KeyM')) this.audio.toggleMute();
    const racing = ['countdown', 'race', 'finished', 'paused'].includes(this.state);
    if (racing && (wasPressed('Escape') || padPressed('START'))) this.togglePause();
    else if (this.paused && padPressed('B')) this.closePause();
    if (!racing || this.paused) updateMenuNav(); else clearMenuFocus();

    if (this.state === 'paused') {
      // solo pause: world frozen
    } else if (this.state === 'menu' || this.state === 'lobby') {
      this.items.update(dt, [], []);
    } else if (this.state === 'results') {
      // Online: keep simulating (and broadcasting our CPU karts) while others finish.
      if (this.online) this.updateRace(dt);
    } else {
      this.updateRace(dt);
      this.updateHUD(dt);
      const p = this.player;
      this.audio.setEngine(Math.min(1.5, Math.abs(p.speed) / p.phys.maxSpeed), true);
    }
    this.updateCamera(dt);
    this.track.update(this.camera);
    this.renderer.render(this.scene, this.camera);
    endFrame();
  }
}

const game = new Game();
window.game = game; // handy for debugging in the console
game.init();
