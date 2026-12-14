/**
 * ScoreManager
 * ---------------------------------------------------------------------------
 * Score, the temporary x2 multiplier, combat statistics for the results
 * screens and the persistent high score (localStorage).
 */
const HIGH_SCORE_KEY = 'void-escape.highscore.v1';

export const SCORE_VALUES = {
  scout: 100,
  fighter: 250,
  gunship: 500,
  asteroid: 50,
  powerup: 25,
  levelComplete: 1000,
  boss: 5000,
  weakPoint: 750,
  torpedo: 40,
};

function readHighScore() {
  try {
    const raw = localStorage.getItem(HIGH_SCORE_KEY);
    if (!raw) return { score: 0, date: null };
    const data = JSON.parse(raw);
    return { score: Number(data.score) || 0, date: data.date || null };
  } catch {
    return { score: 0, date: null };
  }
}

export class ScoreManager {
  constructor() {
    this.high = readHighScore();
    this.listeners = [];
    this.reset();
  }

  reset() {
    this.score = 0;
    this.multiplierTime = 0;
    this.newHighScore = false;
    this.stats = {
      shotsFired: 0,
      shotsHit: 0,
      damageTaken: 0,
      enemiesDestroyed: 0,
      kills: { scout: 0, fighter: 0, gunship: 0 },
      asteroidsDestroyed: 0,
      powerUpsCollected: 0,
      weakPointsDestroyed: 0,
      bossDefeated: false,
      time: 0,
      levelReached: 1,
    };
  }

  get multiplier() {
    return this.multiplierTime > 0 ? 2 : 1;
  }

  get highScore() {
    return Math.max(this.high.score, this.score);
  }

  get accuracy() {
    const s = this.stats;
    return s.shotsFired > 0 ? Math.min(1, s.shotsHit / s.shotsFired) : 0;
  }

  activateMultiplier(seconds) {
    this.multiplierTime = Math.max(this.multiplierTime, seconds);
  }

  /** Adds points (multiplied) and returns the amount actually awarded. */
  add(points, { multiply = true } = {}) {
    const value = Math.round(points * (multiply ? this.multiplier : 1));
    this.score += value;
    return value;
  }

  update(dt, inPlay) {
    if (!inPlay) return;
    this.stats.time += dt;
    this.multiplierTime = Math.max(0, this.multiplierTime - dt);
  }

  /** Persists the high score if beaten. Returns true for a new record. */
  commit() {
    if (this.score > this.high.score) {
      this.high = { score: this.score, date: new Date().toISOString() };
      this.newHighScore = true;
      try {
        localStorage.setItem(HIGH_SCORE_KEY, JSON.stringify(this.high));
      } catch {
        // storage can be unavailable (private mode); the record still shows this session
      }
    }
    return this.newHighScore;
  }

  resetHighScore() {
    this.high = { score: 0, date: null };
    try {
      localStorage.removeItem(HIGH_SCORE_KEY);
    } catch {
      // ignore
    }
  }
}
