/**
 * ScoreManager
 * ---------------------------------------------------------------------------
 * Score, the temporary x2 multiplier, combat statistics for the results
 * screens and the persistent high score (localStorage).
 */
import { SHIPS } from './Loadout.js';

const HIGH_SCORE_KEYS = { campaign: 'void-escape.highscore.v1', endless: 'void-escape.endless.v1' };
const FLEET_KEY = 'void-escape.fleet.v1';
export const COINS = { milestone: 2_000, shard: 1_000, gate: 15_000, arc: 25_000, goal: 40_000 };
const POINTS_PER_MILESTONE = 100;
const coinFormat = new Intl.NumberFormat('en-US');
export const formatCoins = amount => coinFormat.format(amount);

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
  gate: 150,
  barrier: 100,
  shard: 10,
  mine: 60,
  core: 300,
  sector: 500,
  lock: 40,
  door: 200,
  blockade: 400,
  rotor: 100,
  closeCall: 50,
};

const EMPTY_RECORD = () => ({ score: 0, date: null, distance: 0, sector: 0 });

function readHighScore(mode) {
  try {
    const raw = localStorage.getItem(HIGH_SCORE_KEYS[mode]);
    if (!raw) return EMPTY_RECORD();
    const data = JSON.parse(raw);
    return {
      score: Number(data.score) || 0,
      date: data.date || null,
      distance: Number(data.distance) || 0,
      sector: Number(data.sector) || 0,
    };
  } catch {
    return EMPTY_RECORD();
  }
}

export class ScoreManager {
  constructor() {
    /** Separate records for the campaign and the Endless Run. */
    this.highs = { campaign: readHighScore('campaign'), endless: readHighScore('endless') };
    this.mode = 'campaign';
    this.coins = 0;
    this.pendingCoins = 0;
    this.saveTimer = 0;
    this.owned = new Set(['eclipse']);
    this.sessionOnly = false;
    this.loadFleet();
    this.listeners = [];
    this.reset();
  }

  /** @param {'campaign'|'endless'} mode */
  setMode(mode) {
    this.mode = mode;
  }

  /** Record for the current mode. */
  get high() {
    return this.highs[this.mode];
  }

  reset() {
    this.flushCoins();
    this.score = 0;
    this.runCoins = 0;
    this.paidMilestones = 0;
    this.multiplierTime = 0;
    this.newHighScore = false;
    this.newBestDistance = false;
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
      gates: 0,
      gatesMissed: 0,
      arcs: 0,
      goals: 0,
      barriers: 0,
      shards: 0,
      minesDestroyed: 0,
      cores: 0,
      distance: 0,
      sector: 1,
      doors: 0,
      blockades: 0,
      rotors: 0,
      closeCalls: 0,
      topSpeed: 0,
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

  loadFleet() {
    if (this.sessionOnly) return;
    try {
      const raw = localStorage.getItem(FLEET_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      // Old wallets used single-coin shard payouts. Convert once on the next save.
      const balance = data?.version === 2 ? data.coins : data?.coins * 1_000;
      if (Number.isSafeInteger(balance) && balance >= 0) this.coins = balance + this.pendingCoins;
      if (Array.isArray(data?.owned)) {
        for (const id of data.owned) if (Object.hasOwn(SHIPS, id)) this.owned.add(id);
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) this.sessionOnly = true;
    }
  }

  saveFleet() {
    if (this.sessionOnly) return;
    try {
      // Store ownership and the matching balance together.
      localStorage.setItem(FLEET_KEY, JSON.stringify({ version: 2, coins: this.coins, owned: [...this.owned] }));
    } catch {
      this.sessionOnly = true;
    }
  }

  purchaseShip(id) {
    this.flushCoins();
    this.loadFleet();
    if (!Object.hasOwn(SHIPS, id) || this.owned.has(id)) return false;
    const price = SHIPS[id].price;
    if (price > this.coins) return false;
    this.coins -= price;
    this.owned.add(id);
    this.saveFleet();
    return true;
  }

  earnCoins(amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0) return;
    this.coins += amount;
    this.runCoins += amount;
    this.pendingCoins += amount;
  }

  // A shard trail can award several pickups per frame. Batch synchronous storage writes.
  flushCoins() {
    if (!this.pendingCoins) return;
    this.loadFleet();
    this.pendingCoins = 0;
    this.saveTimer = 0;
    this.saveFleet();
  }

  /** Adds points (multiplied) and returns the amount actually awarded. */
  add(points, { multiply = true } = {}) {
    const value = Math.round(points * (multiply ? this.multiplier : 1));
    this.score += value;
    // Restoring a checkpoint rolls score back, but the same milestones pay only once.
    const milestones = Math.floor(this.score / POINTS_PER_MILESTONE);
    if (milestones > this.paidMilestones) {
      this.earnCoins((milestones - this.paidMilestones) * COINS.milestone);
      this.paidMilestones = milestones;
    }
    return value;
  }

  update(dt, inPlay) {
    if (this.pendingCoins) {
      this.saveTimer += dt;
      if (this.saveTimer >= 0.75) this.flushCoins();
    }
    if (!inPlay) return;
    this.stats.time += dt;
    this.multiplierTime = Math.max(0, this.multiplierTime - dt);
  }

  /** Persists the high score if beaten. Returns true for a new record. */
  commit() {
    this.flushCoins();
    const high = this.high;
    const endless = this.mode === 'endless';
    const better = this.score > high.score || (endless && this.stats.distance > high.distance);
    if (better) {
      this.newHighScore = this.score > high.score;
      this.newBestDistance = endless && this.stats.distance > high.distance;
      this.highs[this.mode] = {
        score: Math.max(this.score, high.score),
        date: new Date().toISOString(),
        distance: endless ? Math.max(this.stats.distance, high.distance) : 0,
        sector: endless ? Math.max(this.stats.sector, high.sector) : 0,
      };
      try {
        localStorage.setItem(HIGH_SCORE_KEYS[this.mode], JSON.stringify(this.highs[this.mode]));
      } catch {
        // storage can be unavailable (private mode); the record still shows this session
      }
    }
    return this.newHighScore;
  }

  resetHighScore() {
    for (const mode of Object.keys(HIGH_SCORE_KEYS)) {
      this.highs[mode] = EMPTY_RECORD();
      try {
        localStorage.removeItem(HIGH_SCORE_KEYS[mode]);
      } catch {
        // ignore
      }
    }
  }
}
