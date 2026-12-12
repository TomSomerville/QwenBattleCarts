// Keyboard + gamepad input.
//   readInput()   -> { throttle, steer, drift, fire, back } for driving (analog-aware)
//   pollPads()    -> call once per frame; updates gamepad state and edge-triggered presses
//   padPressed(b) -> true once when logical button b went down this frame
//   rumble(...)   -> vibration on supporting controllers
// Uses the W3C "standard" gamepad mapping (Xbox / PlayStation / Switch Pro in Chrome, Edge, Firefox).

const keys = new Set();
const pressed = new Set();
const typing = e => /^(INPUT|TEXTAREA)$/.test(e.target?.tagName) || (e.target?.tagName === 'SELECT' && !e.code.startsWith('Arrow'));
addEventListener('keydown', e => {
  lastDevice = 'keyboard';
  if (typing(e)) return; // don't steal keys from text fields (names, chat)
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) && !e.target?.closest?.('.screen')) e.preventDefault();
  if (!keys.has(e.code)) pressed.add(e.code);
  keys.add(e.code);
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

export function wasPressed(code) { const p = pressed.has(code); pressed.delete(code); return p; }

// ------------------------------------------------------------------ gamepads
// Standard mapping button indices -> logical names
const BTN = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, LS: 10, RS: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const DEAD = 0.18;
let lastDevice = 'keyboard';
let pad = null;            // most recently used gamepad snapshot
let padDown = new Set();   // logical buttons held (incl. stick-as-dpad directions)
let padEdge = new Set();   // went down this frame
const repeatAt = {};       // auto-repeat timers for menu navigation
const listeners = { connect: [], disconnect: [] };

export function onPad(type, fn) { listeners[type].push(fn); }
addEventListener('gamepadconnected', e => { lastDevice = 'gamepad'; listeners.connect.forEach(f => f(e.gamepad)); });
addEventListener('gamepaddisconnected', e => listeners.disconnect.forEach(f => f(e.gamepad)));

export const usingGamepad = () => lastDevice === 'gamepad';

// Radial deadzone with a gentle response curve so small stick movements give fine control.
function stick(x, y) {
  const m = Math.hypot(x, y);
  if (m < DEAD) return [0, 0];
  const k = Math.min(1, (m - DEAD) / (1 - DEAD));
  const curved = k * k * 0.35 + k * 0.65;
  return [x / m * curved, y / m * curved];
}

export function pollPads(now = performance.now()) {
  padEdge = new Set();
  const held = new Set();
  let active = null;
  for (const gp of navigator.getGamepads?.() || []) {
    if (!gp || !gp.connected) continue;
    let any = false;
    for (const [name, i] of Object.entries(BTN)) {
      const b = gp.buttons[i];
      if (b && (b.pressed || b.value > 0.5)) { held.add(name); any = true; }
    }
    const [lx, ly] = [gp.axes[0] || 0, gp.axes[1] || 0];
    if (Math.abs(lx) > 0.5 || Math.abs(ly) > 0.5) any = true;
    if (lx < -0.6) held.add('S_LEFT'); if (lx > 0.6) held.add('S_RIGHT');
    if (ly < -0.6) held.add('S_UP'); if (ly > 0.6) held.add('S_DOWN');
    if (any || !active) active = gp;
    if (any) lastDevice = 'gamepad';
  }
  pad = active;
  for (const b of held) {
    if (!padDown.has(b)) { padEdge.add(b); repeatAt[b] = now + 380; }
    else if (/UP|DOWN|LEFT|RIGHT/.test(b) && now >= repeatAt[b]) { padEdge.add(b); repeatAt[b] = now + 110; } // menu auto-repeat
  }
  padDown = held;
}

export function padPressed(name) { return padEdge.has(name); }
export function padHeld(name) { return padDown.has(name); }
export function endFrame() { pressed.clear(); }

// Menu directions from d-pad or left stick
export function navPressed(dir) { return padEdge.has(dir) || padEdge.has('S_' + dir); }

export function readInput() {
  const k = c => keys.has(c);
  let throttle = (k('ArrowUp') || k('KeyW') ? 1 : 0) - (k('ArrowDown') || k('KeyS') ? 1 : 0);
  let steer = (k('ArrowRight') || k('KeyD') ? 1 : 0) - (k('ArrowLeft') || k('KeyA') ? 1 : 0);
  let drift = k('ShiftLeft') || k('ShiftRight') || k('KeyK');
  let fire = k('Space') || k('KeyJ') || k('KeyE');
  let back = k('ArrowDown') || k('KeyS');

  const gp = pad;
  if (gp) {
    const val = i => gp.buttons[i]?.value ?? (gp.buttons[i]?.pressed ? 1 : 0);
    const [sx, sy] = stick(gp.axes[0] || 0, gp.axes[1] || 0);
    if (sx !== 0) steer = sx;
    if (padDown.has('LEFT')) steer = -1;
    if (padDown.has('RIGHT')) steer = 1;
    // Gas: A. Brake/reverse: B. Weapons: either trigger (R2/L2, RT/LT), or X / LB.
    const gas = val(BTN.A), brake = val(BTN.B);
    if (gas > 0.05 || brake > 0.05) throttle = gas > 0.05 && brake > 0.05 ? 0 : gas > 0.05 ? gas : -brake;
    if (padDown.has('RB')) drift = true;
    if (padDown.has('RT') || padDown.has('LT') || padDown.has('X') || padDown.has('LB')) fire = true;
    if (sy > 0.5 || padDown.has('DOWN')) back = true;
  }
  return { throttle, steer, drift, fire, back };
}

// Vibration (Chrome/Edge on Xbox & DualShock/DualSense; silently ignored elsewhere)
export function rumble(strong = 0.5, weak = 0.5, ms = 150) {
  const act = pad?.vibrationActuator;
  if (!act || lastDevice !== 'gamepad') return;
  try { act.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak }); } catch { /* unsupported */ }
}

// Button labels for the connected controller family
export function padLabels() {
  const id = (pad?.id || '').toLowerCase();
  if (/045e|xbox|xinput/.test(id)) return XBOX;
  if (/054c|dualsense|dualshock|playstation/.test(id)) {
    return { A: '✕', B: '○', X: '□', Y: '△', LB: 'L1', RB: 'R1', LT: 'L2', RT: 'R2', START: 'OPTIONS', BACK: 'SHARE' };
  }
  if (/057e|nintendo|pro controller/.test(id)) {
    return { A: 'B', B: 'A', X: 'Y', Y: 'X', LB: 'L', RB: 'R', LT: 'ZL', RT: 'ZR', START: '+', BACK: '−' };
  }
  return XBOX;
}
const XBOX = { A: 'A', B: 'B', X: 'X', Y: 'Y', LB: 'LB', RB: 'RB', LT: 'LT', RT: 'RT', START: 'MENU', BACK: 'VIEW' };
export const padName = () => pad?.id?.replace(/\(.*?\)/g, '').trim() || 'Controller';
