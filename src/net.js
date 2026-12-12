// Thin WebSocket client for the lobby server. Emits server messages by their `t` field.
export class Net {
  constructor() {
    this.ws = null;
    this.handlers = new Map();
    this.id = null;
    this.name = null;
  }

  on(type, fn) { (this.handlers.get(type) ?? this.handlers.set(type, []).get(type)).push(fn); return this; }
  emit(type, msg) { for (const fn of this.handlers.get(type) || []) fn(msg); }

  get connected() { return this.ws?.readyState === 1; }

  connect(name, kart) {
    return new Promise((resolve, reject) => {
      if (this.connected) { this.send({ t: 'hello', name, kart }); resolve(); return; }
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
      const ws = new WebSocket(url);
      this.ws = ws;
      let opened = false;
      ws.onopen = () => { opened = true; this.send({ t: 'hello', name, kart }); };
      ws.onmessage = e => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.t === 'welcome') { this.id = msg.id; this.name = msg.name; resolve(); }
        this.emit(msg.t, msg);
      };
      ws.onerror = () => { if (!opened) reject(new Error('Could not reach the BattleCarts server.')); };
      ws.onclose = () => { this.ws = null; this.id = null; if (opened) this.emit('disconnected', {}); };
    });
  }

  send(msg) { if (this.connected) this.ws.send(JSON.stringify(msg)); }
}
