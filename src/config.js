// Game tuning and content definitions. All characters/karts are original.

export const KARTS = [
  {
    id: 'rustbucket', name: 'Rustbucket', driver: 'Gus Grimbolt',
    blurb: 'Junkyard hauler. Shrugs off bumps.',
    color: 0xc0392b, accent: 0xf1c40f, helmet: 0x6b4226,
    stats: { speed: 4, accel: 2, handling: 2, weight: 5 },
  },
  {
    id: 'zipline', name: 'Zipline', driver: 'Pip Sparrow',
    blurb: 'Featherweight go-kart. Instant pickup.',
    color: 0x27ae60, accent: 0xecf0f1, helmet: 0xf39c12,
    stats: { speed: 2, accel: 5, handling: 5, weight: 1 },
  },
  {
    id: 'thunderhog', name: 'Thunderhog', driver: 'Bolt Brannigan',
    blurb: 'Roll-caged buggy. All-rounder.',
    color: 0x2c5fd6, accent: 0xff8c1a, helmet: 0xdddddd,
    stats: { speed: 3, accel: 3, handling: 3, weight: 3 },
  },
  {
    id: 'comet', name: 'Comet', driver: 'Vera Voltz',
    blurb: 'Rocket wedge. Fast but twitchy.',
    color: 0x8e44ad, accent: 0x4ad8ff, helmet: 0x111111,
    stats: { speed: 5, accel: 3, handling: 1, weight: 2 },
  },
];

// Extra rival drivers (use the 4 kart bodies with their own paint).
export const RIVALS = [
  { driver: 'Mako Reef',   color: 0x16a6a6, accent: 0xffffff, helmet: 0x0b5563 },
  { driver: 'Juno Pike',   color: 0xe84393, accent: 0x2d3436, helmet: 0xfd79a8 },
  { driver: 'Rex Ruckus',  color: 0xd35400, accent: 0x2c3e50, helmet: 0x34495e },
  { driver: 'Tilly Tock',  color: 0xf1c40f, accent: 0x8e44ad, helmet: 0xffffff },
];

export function kartPhysics(stats) {
  return {
    maxSpeed: 27 + stats.speed * 1.7,   // m/s
    accel: 9 + stats.accel * 3.2,       // m/s^2
    turnRate: 1.55 + stats.handling * 0.2, // rad/s at full lock
    weight: 0.6 + stats.weight * 0.3,
  };
}

export const ITEMS = {
  OIL:     { id: 'OIL',     name: 'Oil Slick' },
  MISSILE: { id: 'MISSILE', name: 'Heat-Seeker' },
  GRENADE: { id: 'GRENADE', name: 'Grenade' },
  BOOBY:   { id: 'BOOBY',   name: 'Booby Trap' },
  SHIELD:  { id: 'SHIELD',  name: 'Shield' },
  NOX:     { id: 'NOX',     name: 'NOX' },
};

// Item odds by race position: [weight when leading, weight when last].
const ODDS = {
  OIL: [30, 4], BOOBY: [24, 4], GRENADE: [30, 14],
  MISSILE: [3, 30], SHIELD: [7, 20], NOX: [6, 28],
};

export function rollItem(rank, count) {
  const t = count > 1 ? rank / (count - 1) : 0;
  const entries = Object.entries(ODDS).map(([k, [a, b]]) => [k, a + (b - a) * t]);
  let total = entries.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [k, w] of entries) { if ((r -= w) <= 0) return k; }
  return 'OIL';
}

export const TUNING = {
  noxDuration: 5,
  noxMultiplier: 2,
  shieldDuration: 10,
  spinDuration: 1.6,
  explodeDuration: 1.6,
  invulnAfterHit: 1.2,
  offroadMultiplier: 0.55,
  glueMultiplier: 0.35,
  missileSpeed: 62,
  grenadeSpeed: 58,
  crateRespawn: 3,
  rouletteTime: 1.1,
};
