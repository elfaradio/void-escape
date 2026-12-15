/**
 * Settings
 * ---------------------------------------------------------------------------
 * Player preferences persisted in localStorage plus the graphics quality
 * presets (Low / Medium / High) that drive rendering resolution, MSAA,
 * bloom, particle budgets and star counts.
 */

const STORAGE_KEY = 'void-escape.settings.v1';

/**
 * Difficulty presets. damage: multiplier on damage the player takes;
 * asteroids: asteroid spawn rate; enemyFire: enemy reload time (> 1 = slower);
 * hostiles: share of each enemy formation that spawns; hullRegen: hull points
 * per second repaired after 4 s without taking damage; speedRamp: how fast the
 * Endless Run cruise speed climbs.
 */
export const DIFFICULTY_PRESETS = {
  easy: { label: 'EASY', damage: 0.45, asteroids: 0.55, enemyFire: 1.7, hostiles: 0.6, hullRegen: 2.5, speedRamp: 0.75 },
  normal: { label: 'NORMAL', damage: 0.7, asteroids: 0.8, enemyFire: 1.25, hostiles: 0.8, hullRegen: 1, speedRamp: 1 },
  hard: { label: 'HARD', damage: 1, asteroids: 1, enemyFire: 1, hostiles: 1, hullRegen: 0, speedRamp: 1.25 },
};

export const QUALITY_PRESETS = {
  low: {
    label: 'LOW',
    maxPixelRatio: 1,
    msaa: 0,
    bloom: false,
    particles: 2500,
    stars: 3500,
    dust: 900,
    nebulaClouds: 6,
    skyResolution: 512,
    asteroidDetail: 4,
    textureSize: 512,
    explosionLights: 1,
  },
  medium: {
    label: 'MEDIUM',
    maxPixelRatio: 1.25,
    msaa: 2,
    bloom: true,
    particles: 5000,
    stars: 7000,
    dust: 1600,
    nebulaClouds: 10,
    skyResolution: 768,
    asteroidDetail: 5,
    textureSize: 1024,
    explosionLights: 2,
  },
  high: {
    label: 'HIGH',
    maxPixelRatio: 1.75,
    msaa: 4,
    bloom: true,
    particles: 9000,
    stars: 12000,
    dust: 2400,
    nebulaClouds: 14,
    skyResolution: 1024,
    asteroidDetail: 6,
    textureSize: 1024,
    explosionLights: 3,
  },
};

/** Maximum budgets (buffers are allocated once at these sizes). */
export const MAX_PARTICLES = QUALITY_PRESETS.high.particles;
export const MAX_STARS = QUALITY_PRESETS.high.stars;
export const MAX_DUST = QUALITY_PRESETS.high.dust;

function detectDefaultQuality() {
  const cores = navigator.hardwareConcurrency || 4;
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (mobile || cores <= 2) return 'low';
  if (cores <= 4) return 'medium';
  return 'high';
}

const DEFAULTS = {
  quality: detectDefaultQuality(),
  difficulty: 'normal',
  resolutionScale: 1,
  masterVolume: 0.8,
  musicVolume: 0.55,
  sfxVolume: 0.8,
  muted: false,
  cameraShake: 1,
  invertY: false,
  showFps: false,
};

export class Settings {
  constructor() {
    this.values = { ...DEFAULTS };
    this.listeners = new Set();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) Object.assign(this.values, JSON.parse(raw));
    } catch {
      // Storage may be unavailable (private mode); defaults are used.
    }
    if (!QUALITY_PRESETS[this.values.quality]) this.values.quality = DEFAULTS.quality;
    if (!DIFFICULTY_PRESETS[this.values.difficulty]) this.values.difficulty = DEFAULTS.difficulty;
  }

  get(key) {
    return this.values[key];
  }

  set(key, value) {
    if (this.values[key] === value) return;
    this.values[key] = value;
    this.save();
    for (const fn of this.listeners) fn(key, value, this.values);
  }

  get difficulty() {
    return DIFFICULTY_PRESETS[this.values.difficulty];
  }

  get preset() {
    return QUALITY_PRESETS[this.values.quality];
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.values));
    } catch {
      // ignore quota / privacy errors
    }
  }
}
