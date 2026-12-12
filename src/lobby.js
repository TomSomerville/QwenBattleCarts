// Online screens: lobby browser + lobby room (players, kart choice, host settings, chat).
import { KARTS } from './config.js';

const $ = id => document.getElementById(id);
const SCREENS = ['menu', 'online', 'room', 'results'];

export function showScreen(id) {
  for (const s of SCREENS) $(s).classList.toggle('hidden', s !== id);
  $('hud').classList.toggle('hidden', id !== null);
}

const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  Object.assign(e, props);
  for (const k of kids) e.append(k);
  return e;
};

export class LobbyUI {
  constructor(game, net) {
    this.game = game; this.net = net;
    this.lobby = null;

    $('btn-refresh').onclick = () => net.send({ t: 'list' });
    $('btn-create').onclick = () => net.send({ t: 'create', name: $('new-lobby-name').value });
    $('btn-online-back').onclick = () => showScreen('menu');
    $('btn-room-leave').onclick = () => { net.send({ t: 'leave' }); this.lobby = null; this.showBrowser(); };
    $('btn-room-start').onclick = () => net.send({ t: 'start' });
    $('chat-form').onsubmit = e => {
      e.preventDefault();
      const text = $('chat-input').value.trim();
      if (text) net.send({ t: 'chat', text });
      $('chat-input').value = '';
    };
    for (const id of ['room-laps', 'room-fill', 'room-skill']) $(id).onchange = () => this.sendSettings();

    // kart picker in the room
    KARTS.forEach((k, i) => {
      const b = el('button', { textContent: k.name });
      b.onclick = () => { game.selectKart(i); net.send({ t: 'kart', kart: i }); };
      $('room-karts').append(b);
    });

    net.on('lobbies', m => this.renderList(m.list));
    net.on('lobby', m => {
      const wasHost = this.isHost;
      if (m.lobby.id !== this.lobby?.id) $('chat-log').replaceChildren(); // new lobby: fresh chat
      this.lobby = m.lobby;
      if (game.online && game.state !== 'lobby') game.onLobbyUpdate(m.lobby, wasHost);
      else this.showRoom();
    });
    net.on('chat', m => this.chat(m));
    net.on('error', m => { this.error(m.text); });
    net.on('left', m => game.onPlayerLeft?.(m.id));
    net.on('disconnected', () => {
      this.lobby = null;
      game.onDisconnected();
      $('menu-error').textContent = 'Lost connection to the server.';
      $('menu-error').classList.remove('hidden');
    });
  }

  get isHost() { return !!this.lobby && this.lobby.hostId === this.net.id; }

  error(text) {
    for (const id of ['online-error']) { $(id).textContent = text; $(id).classList.remove('hidden'); }
    setTimeout(() => $('online-error').classList.add('hidden'), 4000);
  }

  showBrowser() {
    $('online-name').textContent = this.net.name;
    this.net.send({ t: 'list' });
    showScreen('online');
  }

  renderList(list) {
    const ul = $('lobby-list');
    ul.replaceChildren();
    $('lobby-empty').classList.toggle('hidden', list.length > 0);
    for (const l of list) {
      const open = l.state === 'lobby' && l.players < l.max;
      const btn = el('button', { className: 'small', textContent: l.state !== 'lobby' ? 'Racing' : l.players >= l.max ? 'Full' : 'Join', disabled: !open });
      btn.onclick = () => this.net.send({ t: 'join', id: l.id });
      ul.append(el('li', {},
        el('span', {}, el('div', { textContent: l.name }), el('div', { className: 'meta', textContent: `host ${l.host ?? '?'} · ${l.players}/${l.max} racers` })),
        btn));
    }
  }

  showRoom() {
    const l = this.lobby;
    if (!l) return;
    if (this.game.state !== 'lobby') { this.game.enterLobby(); }
    showScreen('room');
    $('room-title').textContent = l.name.toUpperCase();
    $('room-count').textContent = `${l.members.length}/8`;
    const ul = $('room-players');
    ul.replaceChildren();
    for (const m of l.members) {
      const tags = [m.id === l.hostId ? '★ host' : '', m.id === this.net.id ? '(you)' : ''].filter(Boolean).join(' ');
      ul.append(el('li', { className: m.id === this.net.id ? 'me' : '' },
        el('span', { textContent: `${m.name} ${tags}` }),
        el('span', { className: 'kartname', textContent: KARTS[m.kart]?.name ?? '' })));
    }
    const me = l.members.find(m => m.id === this.net.id);
    [...$('room-karts').children].forEach((b, i) => b.classList.toggle('sel', me?.kart === i));
    const host = this.isHost;
    for (const id of ['room-laps', 'room-fill', 'room-skill']) $(id).disabled = !host;
    $('room-laps').value = String(l.settings.laps);
    $('room-fill').value = String(l.settings.fill);
    $('room-skill').value = String(l.settings.skill);
    $('room-host-note').textContent = host ? 'you are the host' : 'host decides';
    $('btn-room-start').classList.toggle('hidden', !host);
    $('room-wait').classList.toggle('hidden', host);
  }

  sendSettings() {
    this.net.send({ t: 'settings', laps: +$('room-laps').value, fill: +$('room-fill').value, skill: +$('room-skill').value });
  }

  chat(m) {
    const log = $('chat-log');
    const line = el('div', m.system ? { className: 'sys', textContent: m.text } : {});
    if (!m.system) line.append(el('b', { textContent: `${m.from}: ` }), m.text);
    log.append(line);
    log.scrollTop = log.scrollHeight;
  }
}
