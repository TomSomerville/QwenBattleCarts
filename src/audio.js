// Tiny WebAudio synth: engine drone + chiptune-ish SFX. No audio files needed.
export class Audio {
  constructor() { this.ctx = null; this.muted = false; }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    this.master = this.ctx.createGain(); this.master.gain.value = 0.35; this.master.connect(this.ctx.destination);
    this.engine = this.ctx.createOscillator(); this.engine.type = 'sawtooth';
    this.engineGain = this.ctx.createGain(); this.engineGain.gain.value = 0;
    const lp = this.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
    this.engine.connect(lp); lp.connect(this.engineGain); this.engineGain.connect(this.master);
    this.engine.start();
    const len = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, len, len);
    const d = this.noise.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  toggleMute() { this.muted = !this.muted; if (this.master) this.master.gain.value = this.muted ? 0 : 0.35; return this.muted; }

  setEngine(speedFrac, on) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.engine.frequency.setTargetAtTime(55 + speedFrac * 140, t, 0.05);
    this.engineGain.gain.setTargetAtTime(on ? 0.02 + speedFrac * 0.015 : 0, t, 0.1);
  }

  tone(freq, dur, type = 'square', vol = 0.25, slide = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur);
  }

  burst(dur, vol = 0.5, freq = 800) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, s = this.ctx.createBufferSource(), g = this.ctx.createGain(), f = this.ctx.createBiquadFilter();
    s.buffer = this.noise; f.type = 'lowpass'; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(80, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master); s.start(t); s.stop(t + dur);
  }

  play(name, vol = 1) {
    switch (name) {
      case 'beep': this.tone(440, 0.25, 'square', 0.2 * vol); break;
      case 'go': this.tone(880, 0.5, 'square', 0.25 * vol); break;
      case 'crate': this.tone(660, 0.08, 'square', 0.15 * vol); setTimeout(() => this.tone(990, 0.1, 'square', 0.15 * vol), 70); break;
      case 'roll': this.tone(1200 + Math.random() * 400, 0.03, 'square', 0.05 * vol); break;
      case 'drop': this.tone(300, 0.15, 'triangle', 0.25 * vol, -150); break;
      case 'throw': this.tone(500, 0.2, 'triangle', 0.25 * vol, 400); break;
      case 'missile': this.burst(0.6, 0.3 * vol, 3000); this.tone(200, 0.5, 'sawtooth', 0.1 * vol, 600); break;
      case 'boom': this.burst(0.8, 0.7 * vol, 1500); this.tone(90, 0.5, 'sine', 0.5 * vol, -60); break;
      case 'spin': // tyre screech + descending whirl
        this.tone(1800, 0.9, 'sawtooth', 0.05 * vol, -900); this.tone(700, 1.2, 'triangle', 0.2 * vol, -550); this.burst(0.9, 0.2 * vol, 5000); break;
      case 'shield': [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.15, 'square', 0.15 * vol), i * 60)); break;
      case 'nox': this.burst(1.0, 0.4 * vol, 4000); this.tone(150, 0.8, 'sawtooth', 0.15 * vol, 300); break;
      case 'boost': this.burst(0.4, 0.25 * vol, 3000); break;
      case 'bump': this.tone(120, 0.1, 'square', 0.15 * vol); break;
      case 'lap': [784, 988, 1175].forEach((f, i) => setTimeout(() => this.tone(f, 0.12, 'square', 0.18 * vol), i * 90)); break;
      case 'finish': [523, 659, 784, 1046, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.18, 'square', 0.2 * vol), i * 120)); break;
      case 'warn': this.tone(1400, 0.06, 'square', 0.1 * vol); break;
    }
  }
}
