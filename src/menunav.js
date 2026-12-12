// Controller navigation for the HTML screens: d-pad/stick moves a focus highlight between
// buttons, kart cards and dropdowns; A activates, left/right changes dropdowns, B goes back.
import { navPressed, padPressed } from './input.js';

const FOCUSABLE = 'button:not([disabled]), .card, select:not([disabled])';
let current = null;

function visibleScreen() {
  // the pause overlay sits on top of everything else
  const pause = document.getElementById('pause');
  if (pause && !pause.classList.contains('hidden')) return pause;
  return [...document.querySelectorAll('.screen')].find(s => !s.classList.contains('hidden')) || null;
}

function candidates(screen) {
  return [...screen.querySelectorAll(FOCUSABLE)].filter(el => {
    if (el.closest('.hidden')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
}

function setFocus(el) {
  if (current === el) return;
  current?.classList.remove('pad-focus');
  current = el;
  if (el) {
    el.classList.add('pad-focus');
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

// Row-based spatial navigation: left/right stays in the current row, up/down goes to the
// nearest row in that direction and then the horizontally closest item in it.
function move(dir, list) {
  if (!current || !list.includes(current)) return list[0];
  const a = current.getBoundingClientRect();
  const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  const items = list.filter(el => el !== current).map(el => {
    const b = el.getBoundingClientRect();
    return { el, x: b.left + b.width / 2, y: b.top + b.height / 2, top: b.top, bottom: b.bottom };
  });
  if (dir === 'LEFT' || dir === 'RIGHT') {
    const sign = dir === 'RIGHT' ? 1 : -1;
    // same row: vertically overlapping, centres within half the taller element's height
    const row = items.filter(i => i.top < a.bottom && i.bottom > a.top
      && Math.abs(i.y - ay) < Math.max(a.height, i.bottom - i.top) / 2 && (i.x - ax) * sign > 4);
    row.sort((p, q) => (p.x - ax) * sign - (q.x - ax) * sign);
    return row[0]?.el || current;
  }
  const sign = dir === 'DOWN' ? 1 : -1;
  const ahead = items.filter(i => (i.y - ay) * sign > Math.min(a.height / 2, 12));
  if (!ahead.length) return current;
  const nearest = Math.min(...ahead.map(i => (i.y - ay) * sign));
  const row = ahead.filter(i => (i.y - ay) * sign <= nearest + 30);
  row.sort((p, q) => Math.abs(p.x - ax) - Math.abs(q.x - ax));
  return row[0].el;
}

function cycleSelect(sel, step) {
  const n = sel.options.length;
  sel.selectedIndex = (sel.selectedIndex + step + n) % n;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}

// Per-screen "back" (B) and "start" (Start/Menu) actions.
const BACK = { online: 'btn-online-back', results: ['btn-to-lobby', 'btn-menu'], pause: 'btn-resume' };
const START = { menu: 'btn-start', room: 'btn-room-start', results: ['btn-to-lobby', 'btn-again'] };

function clickFirstVisible(ids) {
  for (const id of [].concat(ids || [])) {
    const el = document.getElementById(id);
    if (el && !el.classList.contains('hidden') && !el.disabled) { el.click(); return true; }
  }
  return false;
}

// Returns true if the controller interacted with a menu this frame.
export function updateMenuNav() {
  const screen = visibleScreen();
  if (!screen) { setFocus(null); return false; }
  const list = candidates(screen);
  if (!list.length) return false;
  if (current && !list.includes(current)) setFocus(null);

  let acted = false;
  for (const dir of ['UP', 'DOWN', 'LEFT', 'RIGHT']) {
    if (!navPressed(dir)) continue;
    acted = true;
    if (current?.tagName === 'SELECT' && (dir === 'LEFT' || dir === 'RIGHT')) cycleSelect(current, dir === 'LEFT' ? -1 : 1);
    else setFocus(current ? move(dir, list) : (screen.querySelector('.card.sel') || list.find(el => el.classList.contains('big')) || list[0]));
  }
  if (padPressed('A')) {
    acted = true;
    if (!current) setFocus(screen.querySelector('.card.sel') || list.find(el => el.classList.contains('big')) || list[0]);
    else if (current.tagName === 'SELECT') cycleSelect(current, 1);
    else { const el = current; el.dataset.viaPad = '1'; el.click(); delete el.dataset.viaPad; } // click may close the screen
  }
  if (padPressed('B')) { acted = clickFirstVisible(BACK[screen.id]) || acted; }
  if (padPressed('START') && screen.id !== 'pause') { acted = clickFirstVisible(START[screen.id]) || acted; }
  return acted;
}

export function clearMenuFocus() { setFocus(null); }
