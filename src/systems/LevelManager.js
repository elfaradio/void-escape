/**
 * LevelManager
 * ---------------------------------------------------------------------------
 * Drives the campaign (five levels, each with its own mission type) and the
 * Endless Run mode. Every stage is a small state machine:
 *
 *   intro ─▶ play ─▶ (clearing) ─▶ complete ─▶ warp transition ─▶ next stage
 *
 *   Final level:  intro ─▶ approach ─▶ boss ─▶ bossDeath ─▶ portal ─▶ exit (victory)
 *
 * Mission types:
 *   crystals   collect energy crystals            (Asteroid Belt)
 *   gates      fly through nav gates              (The Gauntlet – obstacle course)
 *   hostiles   shoot down the patrol              (Hostile Territory)
 *   cores      recover data cores from a minefield (Minefield)
 *   boss       destroy the dreadnought, enter the portal (Final Escape)
 *   endless    survive as far as possible, sector after sector (Endless Run)
 *
 * Endless Run: the cruise speed climbs for the whole run (not per sector) and
 * the ship's handling loosens with it (see Player / speedStress). New obstacle
 * types are introduced one at a time, each with a hint the first time:
 * blast doors (shoot the locks), sliding barriers, blockade ships (destroy to
 * pass) and laser rotors.
 *
 * Content is data-driven: each mission has a timed event schedule (tutorial
 * hints, enemy waves, power-up drops) plus continuous spawners whose rates
 * ramp up (gradual difficulty). The CourseSystem's segment generator lays out
 * gates, barriers, fences, shard trails and mines with per-mission weights.
 * Transitions animate the post-processing (warp zoom blur, white fade) and the
 * hyperspace tunnel; the expensive theme switch happens while the screen is white.
 */
import * as THREE from 'three';
import { clamp, lerp, randRange, smoothstep, weightedPick } from '../utils/MathUtils.js';
import { SCORE_VALUES } from './ScoreManager.js';

export const LEVELS = [
  {
    number: 1,
    name: 'ASTEROID BELT',
    location: 'KEPLER-442 DEBRIS FIELD',
    theme: 'belt',
    music: 'belt',
    speed: 46,
    mission: 'crystals',
    target: 6,
    objective: 'COLLECT ENERGY CRYSTALS',
    briefing: 'Thread the debris field and harvest 6 energy crystals. Get a feel for your ship.',
  },
  {
    number: 2,
    name: 'THE GAUNTLET',
    location: 'GLACIAL RIFT — ABANDONED TRAINING RANGE',
    theme: 'ice',
    music: 'run',
    speed: 48,
    mission: 'gates',
    target: 12,
    objective: 'FLY THROUGH THE NAV GATES',
    briefing: 'An obstacle range at full speed. Fly through 12 nav gates, slip through energy barriers, dodge laser fences.',
  },
  {
    number: 3,
    name: 'HOSTILE TERRITORY',
    location: 'ORBITAL STATION EREBUS — WRECK ZONE',
    theme: 'station',
    music: 'station',
    speed: 50,
    mission: 'hostiles',
    target: 14,
    objective: 'DESTROY THE PATROL',
    briefing: 'Hegemony patrols guard the ruins of Erebus. Shoot down the patrol to break through.',
  },
  {
    number: 4,
    name: 'MINEFIELD',
    location: 'VERDANT SHOAL — FLEET GRAVEYARD',
    theme: 'toxic',
    music: 'mines',
    speed: 42,
    mission: 'cores',
    target: 5,
    objective: 'RECOVER THE DATA CORES',
    briefing: 'The fleet\'s data cores drift among proximity mines. Recover 5 of them. Shoot mines before they arm.',
  },
  {
    number: 5,
    name: 'FINAL ESCAPE',
    location: 'THARSIS GATE — UNCHARTED DARK SYSTEM',
    theme: 'dark',
    music: 'approach',
    speed: 40,
    mission: 'boss',
    objective: 'REACH THE HYPERSPACE PORTAL',
    briefing: 'The gate is in sight. Something massive is guarding it.',
  },
];

/** Endless Run cycles through these backdrops, one per sector. */
export const ENDLESS_SECTORS = [
  { theme: 'ice', name: 'GLACIAL RIFT' },
  { theme: 'belt', name: 'KEPLER DEBRIS FIELD' },
  { theme: 'toxic', name: 'VERDANT SHOAL' },
  { theme: 'station', name: 'EREBUS WRECK ZONE' },
  { theme: 'dark', name: 'THARSIS DARK SYSTEM' },
];

const APPROACH_TIME = 13;
const INTRO_TIME = 3.2;
const PORTAL_START_Z = -1150;
const SECTOR_TIME = 70;
const CORE_BONUS = 300;
const SECTOR_BONUS = 500;
/** Endless Run cruise speed: starts here and climbs with total run time. */
const ENDLESS_BASE_SPEED = 46;
export const ENDLESS_MAX_SPEED = 118;
const ENDLESS_RAMP = 0.2; // units/s gained per second of run time
const ENDLESS_SECTOR_STEP = 4; // extra speed per sector cleared
const SPEED_TIER = 12; // a "VELOCITY UP" call-out every 12 units of speed

/**
 * Endless obstacles that arrive during the run: when the run reaches
 * (sector, time) the next segment is forced to this type and a hint explains it.
 */
const ENDLESS_INTROS = [
  { type: 'door', sector: 1, time: 10, keys: ['SPACE'], text: 'BLAST DOOR AHEAD — SHOOT ITS LOCKS TO OPEN IT' },
  { type: 'slider', sector: 1, time: 28, keys: null, text: 'MOVING BARRIER — FOLLOW THE OPENING' },
  { type: 'blockade', sector: 1, time: 46, keys: ['SPACE'], text: 'BLOCKADE SHIP IN THE OPENING — DESTROY IT TO PASS' },
  { type: 'rotor', sector: 2, time: 8, keys: null, text: 'LASER ROTOR — SLIP BETWEEN THE SPINNING BEAMS' },
];
const _v = new THREE.Vector3();

const W = (t, run) => ({ t, run });

/** Enemy formations, relative x/y offsets. */
function formation(lm, type, count, spread = 9, opts = {}) {
  count = Math.max(1, Math.round(count * lm.game.settings.difficulty.hostiles));
  const cx = opts.x ?? randRange(-22, 22);
  const cy = opts.y ?? randRange(-8, 8);
  for (let i = 0; i < count; i++) {
    const off = (i - (count - 1) / 2) * spread;
    lm.game.enemies.spawn(type, {
      x: cx + off,
      y: cy + Math.abs(off) * 0.2,
      z: -400 - Math.abs(off) * 2,
    });
  }
}

/** Timed events for each mission (seconds of stage time). */
function buildSchedule(mission) {
  switch (mission) {
    case 'crystals':
      return [
        W(0.5, (lm) => lm.hint(['W', 'A', 'S', 'D'], 'MANEUVER — OR USE THE ARROW KEYS', 5)),
        W(6, (lm) => lm.hint(['SPACE'], 'HOLD TO FIRE LASERS — ROCKS CAN BE DESTROYED', 5)),
        W(12, (lm) => lm.hint(['SHIFT'], 'BOOST — DRAINS ENERGY', 4.5)),
        W(17, (lm) => lm.hint(['Q', 'E'], 'BARREL ROLL — EVADE INCOMING FIRE', 4.5)),
        W(22, (lm) => lm.hint(['R'], 'TOGGLE ENERGY SHIELD', 4.5)),
        W(25, (lm) => lm.drop('repair')),
        W(27, (lm) => lm.hint(['C'], 'CYCLE CAMERA VIEW', 4)),
        W(30, (lm) => lm.saveCheckpoint()),
        W(35, (lm) => lm.drop('multiplier')),
        W(42, (lm) => lm.drop('shield')),
        W(44, (lm) => lm.game.hud.notify('DENSE CLUSTER AHEAD — STAY SHARP', 'warn')),
        W(50, (lm) => lm.drop('repair')),
      ];
    case 'gates':
      return [
        W(0.3, (lm) => lm.hint(null, 'FLY THROUGH THE GLOWING NAV GATES', 5)),
        W(7, (lm) => lm.hint(null, 'RED ENERGY BARRIER — STEER THROUGH THE GREEN OPENING', 5)),
        W(14, (lm) => lm.hint(null, 'LASER FENCES SWEEP — TIME YOUR PASS', 4.5)),
        W(20, (lm) => lm.drop('repair')),
        W(22, (lm) => lm.hint(null, 'GOLD SHARDS = POINTS + ENERGY · GATE STREAKS SCORE MORE', 5)),
        W(28, (lm) => lm.drop('multiplier')),
        W(34, (lm) => lm.drop('shield')),
        W(42, (lm) => lm.drop('energy')),
        W(50, (lm) => lm.drop('repair')),
        W(62, (lm) => lm.drop('shield')),
        W(74, (lm) => lm.drop('repair')),
      ];
    case 'hostiles':
      return [
        W(1.5, (lm) => lm.game.hud.warning('HOSTILE CONTACTS — WEAPONS FREE', 2.2)),
        W(3, (lm) => formation(lm, 'scout', 2, 10)),
        W(8, (lm) => formation(lm, 'scout', 3, 8)),
        W(12, (lm) => lm.drop('energy')),
        W(15, (lm) => {
          formation(lm, 'fighter', 1, 0);
          formation(lm, 'scout', 2, 14);
          lm.game.hud.notify('FIGHTER INTERCEPTORS INBOUND', 'warn');
        }),
        W(20, (lm) => lm.drop('repair')),
        W(22, (lm) => formation(lm, 'fighter', 2, 18)),
        W(27, (lm) => lm.drop('rapid')),
        W(30, (lm) => {
          formation(lm, 'scout', 3, 9);
          formation(lm, 'fighter', 1, 0, { x: randRange(-10, 10) });
        }),
        W(35, (lm) => lm.drop('shield')),
        W(38, (lm) => {
          formation(lm, 'fighter', 2, 20);
          formation(lm, 'scout', 2, 10);
        }),
        W(42, (lm) => lm.drop('energy')),
        W(44, (lm) => lm.game.hud.warning('HEAVY GUNSHIP DETECTED', 2.5)),
        W(45, (lm) => {
          lm.game.enemies.spawn('gunship', { x: randRange(-12, 12), y: randRange(0, 6) });
          lm.saveCheckpoint();
        }),
        W(48, (lm) => lm.drop('multiplier')),
        W(52, (lm) => formation(lm, 'fighter', 2, 16)),
        W(55, (lm) => lm.drop('repair')),
        W(60, (lm) => {
          lm.game.enemies.spawn('gunship', { x: randRange(-20, 20), y: randRange(-4, 6) });
          formation(lm, 'scout', 2, 12);
        }),
        W(64, (lm) => lm.drop('energy')),
        W(66, (lm) => lm.drop('shield')),
        W(68, (lm) => formation(lm, 'fighter', 3, 14)),
        W(72, (lm) => lm.drop('rapid')),
        W(75, (lm) => lm.drop('repair')),
        W(84, (lm) => formation(lm, 'scout', 4, 8)),
      ];
    case 'cores':
      return [
        W(0.3, (lm) => lm.hint(null, 'PROXIMITY MINES — SHOOT THEM BEFORE THEY ARM', 5)),
        W(6, (lm) => lm.hint(null, 'FLY INTO THE GOLD DATA CORES TO RECOVER THEM', 5)),
        W(13, (lm) => lm.hint(['SPACE'], 'MINES CHAIN-REACT — ONE SHOT CAN CLEAR A CLUSTER', 5)),
        W(16, (lm) => lm.drop('repair')),
        W(20, (lm) => formation(lm, 'scout', 2, 12)),
        W(26, (lm) => lm.drop('rapid')),
        W(34, (lm) => lm.drop('shield')),
        W(42, (lm) => formation(lm, 'scout', 2, 10)),
        W(46, (lm) => lm.drop('multiplier')),
        W(52, (lm) => lm.drop('repair')),
        W(62, (lm) => formation(lm, 'fighter', 1, 0)),
        W(66, (lm) => lm.drop('energy')),
        W(74, (lm) => lm.drop('repair')),
      ];
    case 'boss':
      return [
        W(1.5, (lm) => lm.hint(null, 'PORTAL BEACON LOCKED — HOLD YOUR COURSE', 4)),
        W(3.5, (lm) => formation(lm, 'scout', 2, 12)),
        W(5, (lm) => {
          lm.game.hud.warning('CAPITAL SHIP SIGNATURE DETECTED', 3.2);
          lm.game.audio.playKlaxon();
        }),
        W(7, (lm) => lm.drop('energy')),
        W(8.5, (lm) => formation(lm, 'fighter', 1, 0)),
        W(10, (lm) => lm.drop('repair')),
      ];
    case 'endless':
      return [
        W(0.4, (lm) => {
          // (also the run's first hint with key caps: its one-time layout cost lands while the course is empty)
          if (lm.sector === 1) lm.hint(['W', 'A', 'S', 'D'], 'SPEED KEEPS CLIMBING — THE FASTER YOU FLY, THE LOOSER THE HANDLING', 4.5);
        }),
      ];
    default:
      return [];
  }
}

export class LevelManager {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.mode = 'campaign';
    this.index = 0;
    this.def = LEVELS[0];
    this.phase = 'idle';
    this.time = 0;
    this.phaseTime = 0;
    this.checkpoint = null;
    this.transition = null;
    this.speedMul = 1;
    this.tunnel = 0;
    this.warp = 0;
    this.fade = 0;
    this.fadeColor = new THREE.Vector3(1, 1, 1);
    this.objective = '';
    this.progress = 0;
    this.target = 0;
    this.sector = 1;
    this.distance = 0;
    this.runTime = 0;
    this.speedTier = 0;
    this.introduced = new Set();
  }

  get levelNumber() {
    return this.def.number;
  }

  get isEndless() {
    return this.mode === 'endless';
  }

  /** Missions are objective-based now: no countdown (the HUD shows elapsed time). */
  get timeRemaining() {
    return null;
  }

  /** Text for the HUD timer slot when it should not show the stage clock. */
  get hudTimer() {
    return this.isEndless ? `${(this.distance / 1000).toFixed(1)} KM` : null;
  }

  /** True while the player can be hurt and spawns run. */
  get combatActive() {
    return ['play', 'clearing', 'approach', 'boss', 'portal', 'complete'].includes(this.phase);
  }

  /** Course obstacles only interact while the stage is actually being flown. */
  get courseInteractive() {
    return this.phase === 'play' || this.phase === 'clearing' || this.phase === 'intro';
  }

  get spawnsActive() {
    return ['play', 'approach', 'boss'].includes(this.phase);
  }

  // ---------------------------------------------------------------------------
  // Flow control
  // ---------------------------------------------------------------------------

  /** Called by the game when a new campaign starts (screen already faded). */
  startMission(levelIndex = 0) {
    this.stop();
    this.mode = 'campaign';
    this.checkpoint = null;
    this.startLevel(levelIndex);
  }

  /** Called by the game when an Endless Run starts. */
  startEndless() {
    this.stop();
    this.mode = 'endless';
    this.checkpoint = null;
    this.distance = 0;
    this.distanceScore = 0;
    this.runTime = 0;
    this.speedTier = 0;
    this.introduced = new Set();
    this.startSector(1);
  }

  /**
   * (Re)starts a campaign level.
   * @param {number} index
   * @param {object} [from] checkpoint data: { time, boss, progress }
   */
  startLevel(index, from = null) {
    const game = this.game;
    this.mode = 'campaign';
    this.index = index;
    this.def = LEVELS[index];
    this._beginStage(from);
    this.target = this._targetFor(this.def);
    this.progress = Math.min(from?.progress ?? 0, this.target);

    if (this.def.mission === 'boss') game.environment.portal.place(0, 0, PORTAL_START_Z);
    game.score.stats.levelReached = Math.max(game.score.stats.levelReached, this.def.number);
    game.hud.levelCard(this.def, INTRO_TIME + 0.6, `LEVEL ${this.def.number} / ${LEVELS.length}`);
    this.setObjective(this.def.objective);
    if (!from) this.checkpoint = { level: index, time: 0, boss: false, score: game.score.score, progress: 0 };
  }

  /** Endless Run: one sector = one backdrop, faster and denser each time. */
  startSector(n) {
    const game = this.game;
    const info = ENDLESS_SECTORS[(n - 1) % ENDLESS_SECTORS.length];
    this.mode = 'endless';
    this.index = -1;
    this.sector = n;
    this.def = {
      number: n,
      name: `SECTOR ${n}`,
      location: info.name,
      theme: info.theme,
      music: 'run',
      speed: 46,
      mission: 'endless',
      objective: 'SURVIVE — FLY AS FAR AS YOU CAN',
      briefing:
        n === 1
          ? 'Gates, barriers, blast doors, blockade ships and laser rotors. It never ends, and it only gets faster.'
          : `Faster and denser. Reach sector ${n + 1} for another bonus.`,
    };
    this._beginStage(null);
    this.target = 0;
    this.progress = 0;
    game.score.stats.sector = Math.max(game.score.stats.sector, n);
    game.hud.levelCard(this.def, INTRO_TIME + 0.6, `ENDLESS RUN · SECTOR ${n}`);
    this.setObjective(this.def.objective);
  }

  /** Shared stage setup (campaign level or endless sector). */
  _beginStage(from) {
    const game = this.game;
    this.time = from?.time ?? 0;
    this.phase = 'intro';
    this.phaseTime = 0;
    this.skipToBoss = !!from?.boss;
    this.schedule = buildSchedule(this.def.mission);
    this.cursor = 0;
    while (this.cursor < this.schedule.length && this.schedule[this.cursor].t < this.time) this.cursor++;
    this.asteroidAcc = 0;
    this.trickleTimer = 4;
    this.crystalTimer = 4;
    this.coreTimer = 5;
    this.coreItem = null;
    this.dropTimer = 10;
    this.dropIndex = 0;
    this.powerTimer = 0;
    this.clearTime = 0;
    // NOTE: transition state is not touched here: when a hyperspace jump calls
    // this at its midpoint, the jump must continue and fade back in.
    this.portalWarp = 0;
    this.portalTunnel = 0;

    game.environment.setTheme(this.def.theme);
    game.clearWorld();
    game.boss.reset();
    game.enemies.fireRateScale = (this.def.mission === 'boss' ? 0.85 : 1) * game.settings.difficulty.enemyFire;
    game.hud.bossBar(false);
    game.audio.setMusicMode(this.skipToBoss ? 'boss' : this.def.music);
    game.audio.playWhoosh();
  }

  _targetFor(def) {
    if (def.mission === 'hostiles') return Math.max(8, Math.round(def.target * this.game.settings.difficulty.hostiles));
    return def.target ?? 0;
  }

  /** Objective line for the current mission and progress. */
  updateObjective() {
    const p = Math.min(this.progress, this.target);
    const t = this.target;
    switch (this.def.mission) {
      case 'crystals':
        this.setObjective(`COLLECT ENERGY CRYSTALS  ${p}/${t}`);
        break;
      case 'gates':
        this.setObjective(`FLY THROUGH NAV GATES  ${p}/${t}`);
        break;
      case 'hostiles':
        this.setObjective(`DESTROY HOSTILES  ${p}/${t}`);
        break;
      case 'cores':
        this.setObjective(`RECOVER DATA CORES  ${p}/${t}`);
        break;
      case 'endless':
        this.setObjective(`SURVIVE · SECTOR ${this.sector + 1} IN ${Math.max(0, Math.ceil(SECTOR_TIME - this.time))}s`, false);
        break;
      default:
        this.setObjective(this.def.objective);
    }
  }

  setObjective(text, animate = true) {
    if (text === this.objective) return;
    this.objective = text;
    this.game.hud.setObjective(text, animate);
  }

  hint(keys, text, duration) {
    this.game.hud.hint(keys, text, duration);
  }

  /** Drops a power-up in the flight path (random lane unless given). */
  drop(type, x = null, y = null) {
    const pos = _v.set(x ?? randRange(-12, 12), y ?? randRange(-6, 6), -430);
    return this.game.powerups.spawn(type, pos);
  }

  saveCheckpoint(boss = false) {
    const game = this.game;
    if (this.isEndless) return;
    this.checkpoint = { level: this.index, time: boss ? 0 : this.time, boss, score: game.score.score, progress: this.progress };
    game.hud.centerMessage('CHECKPOINT', 'PROGRESS SAVED', 2, 'good');
    game.audio.playCheckpoint();
  }

  /** Restarts at the last checkpoint after a game over. */
  retryCheckpoint() {
    const cp = this.checkpoint ?? { level: 0, time: 0, boss: false, score: 0, progress: 0 };
    this.game.score.score = cp.score;
    this.stop();
    this.mode = 'campaign';
    this.startLevel(cp.level, cp.time > 0 || cp.boss || cp.progress > 0 ? cp : null);
    this.checkpoint = cp;
  }

  // ---------------------------------------------------------------------------
  // Transitions (hyperspace jump between levels, final warp)
  // ---------------------------------------------------------------------------

  beginWarp(onSwitch, { finale = false } = {}) {
    if (this.transition) return;
    this.phase = 'warp';
    this.transition = { t: 0, switched: false, onSwitch, finale };
    this.game.audio.playWarp();
    this.game.hud.hideTransient();
  }

  updateTransition(dt) {
    const tr = this.transition;
    if (!tr) return;
    tr.t += dt;
    const t = tr.t;
    const rampUp = smoothstep(0, 2.2, t);
    const rampDown = tr.switched ? 1 - smoothstep(0, 1.4, t - tr.switchTime) : 1;
    const k = Math.min(rampUp, rampDown);
    this.speedMul = 1 + k * 7;
    this.warp = k;
    this.tunnel = k;
    this.fadeColor.set(1, 1, 1);
    if (!tr.switched) {
      this.fade = smoothstep(2.0, 2.55, t);
      if (t >= 2.6) {
        tr.switched = true;
        tr.switchTime = t;
        tr.onSwitch();
        if (tr.finale) {
          this.transition = null;
          return;
        }
      }
    } else {
      this.fade = 1 - smoothstep(0, 0.9, t - tr.switchTime);
      if (t - tr.switchTime > 1.5) {
        this.transition = null;
        this.speedMul = 1;
        this.warp = 0;
        this.tunnel = 0;
        this.fade = 0;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Per-frame update
  // ---------------------------------------------------------------------------

  update(dt) {
    const game = this.game;
    const mission = this.def.mission;
    this.phaseTime += dt;
    this.updateTransition(dt);

    switch (this.phase) {
      case 'intro':
        if (this.phaseTime >= INTRO_TIME) {
          if (mission === 'boss') {
            if (this.skipToBoss) this.startBoss();
            else this.setPhase('approach');
          } else {
            this.setPhase('play');
            this.updateObjective();
          }
        }
        break;
      case 'play':
        this.time += dt;
        if (this.isEndless) this.runTime += dt;
        this.runSchedule();
        this.updateSpawners(dt);
        this.updateMission(dt);
        break;
      case 'clearing':
        this.clearTime += dt;
        this.updateSpawners(dt, 0.4);
        if (game.enemies.count === 0 || this.clearTime > 12) this.completeLevel();
        break;
      case 'complete':
        if (this.phaseTime > 3.2) {
          if (this.isEndless) {
            const next = this.sector + 1;
            this.beginWarp(() => this.startSector(next));
          } else {
            const next = this.index + 1;
            this.beginWarp(() => this.startLevel(next));
          }
        }
        break;
      case 'approach':
        this.time += dt;
        this.runSchedule();
        this.updateSpawners(dt);
        if (this.phaseTime >= APPROACH_TIME) this.startBoss();
        break;
      case 'boss':
        this.time += dt;
        this.updateSpawners(dt);
        break;
      case 'bossDeath':
        break;
      case 'portal':
        this.time += dt;
        this.updatePortal(dt);
        break;
    }

    // world speed: stage cruise speed x transition x boost
    game.worldSpeed = this.cruiseSpeed * this.speedMul * (1 + game.player.boostAmount * 0.75);

    // endless: distance flown (the HUD speed readout is worldSpeed x 24 m/s)
    if (this.isEndless && this.phase !== 'idle' && game.player.alive) {
      const metres = game.worldSpeed * 24 * dt;
      this.distance += metres;
      game.score.stats.distance = this.distance;
      if (this.phase === 'play') game.score.stats.topSpeed = Math.max(game.score.stats.topSpeed, Math.round(game.worldSpeed * 24));
      this.distanceScore = (this.distanceScore ?? 0) + metres;
      while (this.distanceScore >= 250) {
        this.distanceScore -= 250;
        game.score.add(5);
      }
    }
  }

  get cruiseSpeed() {
    const mission = this.def.mission;
    if (this.phase === 'boss' || this.phase === 'bossDeath') return 34;
    if (this.phase === 'portal') return 62;
    if (mission === 'gates') return this.def.speed + 18 * clamp(this.progress / Math.max(1, this.target), 0, 1);
    if (mission === 'endless') return this.endlessSpeed;
    return this.def.speed;
  }

  /** Endless Run cruise speed: climbs with total run time, faster on harder settings. */
  get endlessSpeed() {
    const ramp = this.game.settings.difficulty.speedRamp ?? 1;
    const gain = (this.runTime * ENDLESS_RAMP + (this.sector - 1) * ENDLESS_SECTOR_STEP) * ramp;
    return Math.min(ENDLESS_MAX_SPEED, ENDLESS_BASE_SPEED + gain);
  }

  /**
   * How hard the ship is to handle because of speed, 0..1 (Endless Run only).
   * Drives the player's handling, camera rumble, engine pitch and speed blur.
   */
  get speedStress() {
    if (!this.isEndless || this.phase === 'idle') return 0;
    return clamp((this.endlessSpeed - ENDLESS_BASE_SPEED) / (ENDLESS_MAX_SPEED - ENDLESS_BASE_SPEED), 0, 1);
  }

  /** Warp (zoom blur) amount for the post-process, 0..1. A touch of it sells high cruise speeds. */
  get warpAmount() {
    return Math.max(this.warp, this.portalWarp ?? 0, this.speedStress * 0.12);
  }

  /** Hyperspace tunnel opacity, 0..1. */
  get tunnelOpacity() {
    return Math.max(this.tunnel, this.portalTunnel ?? 0);
  }

  setPhase(phase) {
    this.phase = phase;
    this.phaseTime = 0;
  }

  runSchedule() {
    while (this.cursor < this.schedule.length && this.schedule[this.cursor].t <= this.time) {
      this.schedule[this.cursor].run(this);
      this.cursor++;
    }
  }

  /** Endless-run intensity (1 = gentle … 3 = brutal). */
  get endlessIntensity() {
    return Math.min(3, 1 + (this.sector - 1) * 0.4 + (this.time / SECTOR_TIME) * 0.3);
  }

  /**
   * Continuous spawning. Rates ramp up with stage progress (difficulty curve).
   * @param {number} dt
   * @param {number} scale  multiplier on asteroid rate (used while clearing)
   */
  updateSpawners(dt, scale = 1) {
    const game = this.game;
    const mission = this.def.mission;
    const diff = game.settings.difficulty;
    let rate;
    let aimed;
    let debris;
    switch (mission) {
      case 'crystals': {
        const p = clamp(this.time / 60, 0, 1);
        rate = lerp(1.4, 4.2, p);
        aimed = lerp(0.15, 0.38, p);
        debris = 0.15;
        break;
      }
      case 'gates':
        rate = 0.45;
        aimed = 0.06;
        debris = 0.2;
        break;
      case 'hostiles': {
        const p = clamp(this.time / 90, 0, 1);
        rate = lerp(1.0, 2.2, p);
        aimed = 0.2;
        debris = 0.35;
        break;
      }
      case 'cores':
        rate = 0.4;
        aimed = 0.05;
        debris = 0.3;
        break;
      case 'endless':
        rate = lerp(0.4, 1.4, (this.endlessIntensity - 1) / 2);
        aimed = 0.1;
        debris = 0.25;
        break;
      default:
        rate = this.phase === 'boss' ? 0.35 : 1.1;
        aimed = 0.15;
        debris = 0.25;
    }
    this.asteroidAcc += rate * scale * diff.asteroids * dt;
    while (this.asteroidAcc >= 1) {
      this.asteroidAcc -= 1;
      game.asteroids.spawnRandom({ aimedChance: aimed, debrisChance: debris, playerPos: game.player.position, worldSpeed: game.worldSpeed });
    }

    // Hostile Territory: keep pressure on with a trickle of reinforcements
    if (mission === 'hostiles' && this.phase === 'play' && this.time > 10) {
      const p = clamp(this.time / 90, 0, 1);
      this.trickleTimer -= dt;
      const minHostiles = Math.max(1, Math.round(lerp(2, 5, p) * diff.hostiles));
      if (this.trickleTimer <= 0 && game.enemies.count < minHostiles) {
        this.trickleTimer = lerp(4, 2.2, p);
        const type = weightedPick({ scout: 3, fighter: p > 0.3 ? 2 : 0.5 });
        game.enemies.spawn(type);
      }
      game.enemies.fireRateScale = lerp(1.1, 0.8, p) * diff.enemyFire;
    }

    // Boss fight: supplies so the fight stays fair
    if (this.phase === 'boss') {
      this.powerTimer -= dt;
      if (this.powerTimer <= 0) {
        this.powerTimer = 11;
        this.supplyIndex = ((this.supplyIndex ?? -1) + 1) % 4;
        this.drop(['energy', 'repair', 'energy', 'shield'][this.supplyIndex]);
      }
    }
  }

  /** Mission-specific spawning and completion checks (play phase only). */
  updateMission(dt) {
    const game = this.game;
    const course = game.course;
    const ws = game.worldSpeed;
    switch (this.def.mission) {
      case 'crystals': {
        // a fresh crystal whenever none is on its way
        this.crystalTimer -= dt;
        const waiting = game.powerups.items.some((p) => p.active && p.type === 'energy');
        if (this.crystalTimer <= 0 && !waiting) {
          this.crystalTimer = 6.5;
          this.drop('energy');
        }
        break;
      }
      case 'gates': {
        const t = this.time;
        const late = this.progress >= this.target * 0.55;
        course.runGenerator(dt, ws, {
          spacing: late ? 46 : 56,
          intensity: 1 + clamp(this.progress / this.target, 0, 1) * 1.1,
          weights: {
            gate: 3,
            slalom: t > 10 ? 1 : 0,
            wall: t > 6 ? 1.6 : 0,
            fence: t > 13 ? 1.2 : 0,
            crossFence: late ? 0.6 : 0,
            shards: 1,
          },
        });
        break;
      }
      case 'cores': {
        course.runGenerator(dt, ws, {
          spacing: 80,
          intensity: 1 + clamp(this.progress / this.target, 0, 1) * 0.8,
          weights: { mines: 2.2, shards: 1, fence: this.time > 25 ? 0.4 : 0 },
        });
        if (this.coreItem && !this.coreItem.active) {
          // flew past it
          this.coreItem = null;
          this.coreTimer = 2.5;
          game.hud.notify('DATA CORE LOST — NEW SIGNAL INCOMING', 'warn');
        }
        this.coreTimer -= dt;
        if (!this.coreItem && this.coreTimer <= 0) {
          const x = randRange(-11, 11);
          const y = randRange(-6, 6);
          this.coreItem = this.drop('core', x, y);
          if (this.coreItem) this.coreItem.velocity.set(0, 0, 0);
          const ring = Math.round(lerp(3, 6, this.progress / this.target));
          course.mineRing(x, y, -430, ring, 7.5);
          game.hud.notify('DATA CORE SIGNAL DETECTED', 'info');
          this.coreTimer = 4;
        }
        // light scout harassment
        if (this.time > 25) {
          this.trickleTimer -= dt;
          if (this.trickleTimer <= 0 && game.enemies.count < 2) {
            this.trickleTimer = 12;
            game.enemies.spawn('scout');
          }
        }
        break;
      }
      case 'endless':
        this.updateEndless(dt);
        break;
    }
  }

  updateEndless(dt) {
    const game = this.game;
    const s = this.sector;
    const k = this.endlessIntensity;
    const has = (type) => this.introduced.has(type);
    // the next new obstacle type, once the run has got far enough
    const intro = ENDLESS_INTROS.find(
      (it) => !has(it.type) && (s > it.sector || (s === it.sector && this.time >= it.time)),
    );
    const spawned = game.course.runGenerator(dt, game.worldSpeed, {
      spacing: Math.max(30, 60 - s * 5),
      intensity: k,
      force: intro?.type ?? null,
      weights: {
        gate: 2.0,
        slalom: s >= 2 ? 0.8 : 0.3,
        wall: 1.2,
        fence: 1.1,
        crossFence: s >= 3 ? 0.7 : 0,
        shards: 1.0,
        mines: s >= 2 ? 0.9 : 0.3,
        door: has('door') ? (s >= 2 ? 1.1 : 0.8) : 0,
        slider: has('slider') ? (s >= 2 ? 1.0 : 0.6) : 0,
        blockade: has('blockade') ? (s >= 2 ? 0.8 : 0.45) : 0,
        rotor: has('rotor') ? (s >= 3 ? 1.0 : 0.7) : 0,
      },
    });
    if (intro && spawned === intro.type) {
      this.introduced.add(intro.type);
      this.hint(intro.keys, intro.text, 5.5);
    }

    // cruise speed steps: call out every tier
    const speed = this.endlessSpeed;
    const tier = Math.floor((speed - ENDLESS_BASE_SPEED) / SPEED_TIER);
    if (tier > this.speedTier) {
      this.speedTier = tier;
      const max = speed >= ENDLESS_MAX_SPEED - 0.01;
      game.hud.notify(max ? 'MAXIMUM VELOCITY — HANDLING CRITICAL' : `VELOCITY UP · ${Math.round(speed * 24)} M/S`, 'warn');
      game.audio.playSpeedUp();
    }

    // hostiles join from sector 2
    if (s >= 2) {
      this.trickleTimer -= dt;
      const minHostiles = Math.min(4, s - 1);
      if (this.trickleTimer <= 0 && game.enemies.count < minHostiles) {
        this.trickleTimer = Math.max(3, 7 - s);
        game.enemies.spawn(weightedPick({ scout: 3, fighter: s >= 3 ? 2 : 0, gunship: s >= 5 ? 0.4 : 0 }));
      }
      game.enemies.fireRateScale = Math.max(0.75, 1.15 - s * 0.06) * game.settings.difficulty.enemyFire;
    }

    // supplies
    this.dropTimer -= dt;
    if (this.dropTimer <= 0) {
      this.dropTimer = 12;
      const p = game.player;
      const cycle = ['energy', 'repair', 'shield', 'rapid', 'multiplier'];
      const type = p.hull < 50 ? 'repair' : cycle[this.dropIndex++ % cycle.length];
      this.drop(type);
    }

    this.updateObjective();
    if (this.time >= SECTOR_TIME) this.completeSector();
  }

  completeLevel() {
    const game = this.game;
    this.setPhase('complete');
    const bonus = game.score.add(SCORE_VALUES.levelComplete, { multiply: false });
    game.hud.centerMessage('MISSION COMPLETE', `${this.def.name} · +${bonus}`, 3, 'good');
    game.audio.playCheckpoint();
    const p = game.player;
    p.repair(20);
    p.energy = 100;
    p.shield = 100;
    this.setObjective('PREPARE FOR HYPERSPACE JUMP');
  }

  completeSector() {
    const game = this.game;
    this.setPhase('complete');
    const bonus = game.score.add(SECTOR_BONUS * this.sector, { multiply: false });
    game.hud.centerMessage(`SECTOR ${this.sector} CLEARED`, `+${bonus} · SPEED INCREASING`, 3, 'good');
    game.audio.playCheckpoint();
    game.enemies.retreatAll();
    const p = game.player;
    p.repair(15);
    p.energy = 100;
    this.setObjective('PREPARE FOR HYPERSPACE JUMP');
  }

  // ---------------------------------------------------------------------------
  // Mission events
  // ---------------------------------------------------------------------------

  onEnemyKilled() {
    if (this.def.mission !== 'hostiles' || this.phase !== 'play') return;
    this.progress++;
    this.updateObjective();
    if (this.progress >= this.target) {
      this.setPhase('clearing');
      this.game.enemies.retreatAll();
      this.setObjective('PATROL BROKEN — HOSTILES WITHDRAWING');
      this.game.hud.notify('PATROL DESTROYED', 'good');
    }
  }

  onGatePassed() {
    if (this.def.mission !== 'gates' || this.phase !== 'play') return;
    this.progress++;
    this.updateObjective();
    if (this.progress === Math.ceil(this.target / 2)) this.saveCheckpoint();
    if (this.progress >= this.target) this.completeLevel();
  }

  onGateMissed() {
    if (this.def.mission === 'gates' && this.phase === 'play') this.hint(null, 'MISSED — ANOTHER GATE IS COMING', 2.5);
  }

  onPowerUpCollected(type) {
    const game = this.game;
    if (this.phase !== 'play') return;
    const mission = this.def.mission;
    if (mission === 'crystals' && type === 'energy') {
      this.progress++;
      this.updateObjective();
      if (this.progress >= this.target) this.completeLevel();
    } else if (mission === 'cores' && type === 'core') {
      this.progress++;
      this.coreItem = null;
      this.coreTimer = 3;
      game.score.stats.cores++;
      const pts = game.score.add(CORE_BONUS);
      game.hud.centerMessage('DATA CORE RECOVERED', `+${pts}`, 1.8, 'good');
      this.updateObjective();
      if (this.progress === 3 && this.progress < this.target) this.saveCheckpoint();
      if (this.progress >= this.target) this.completeLevel();
    }
  }

  // ---------------------------------------------------------------------------
  // Final level: boss and portal
  // ---------------------------------------------------------------------------

  startBoss() {
    const game = this.game;
    this.setPhase('boss');
    this.powerTimer = 6;
    game.boss.activate();
    game.audio.setMusicMode('boss');
    game.hud.warning('DREADNOUGHT EMERGING FROM WARP', 3);
    this.setObjective('DREADNOUGHT INBOUND — BRACE');
    game.camera.addTrauma(0.4);
  }

  onBossEngaged() {
    const game = this.game;
    game.hud.bossBar(true, game.boss.name);
    this.setObjective('DESTROY THE TURRET BATTERIES');
    if (!this.checkpoint?.boss) this.saveCheckpoint(true);
  }

  onBossPhaseChanged(phase) {
    const game = this.game;
    if (phase === 2) {
      game.hud.warning('PHASE 2 — MISSILE BATTERY AND SIEGE CANNON EXPOSED', 3);
      this.setObjective('DESTROY THE MISSILE BATTERY AND SIEGE CANNON');
      this.drop('rapid', 0, 0);
    } else if (phase === 3) {
      game.hud.warning('REACTOR CORE EXPOSED — FINISH IT', 3);
      this.setObjective('DESTROY THE REACTOR CORE');
      this.drop('repair', -6, 0);
      this.drop('shield', 6, 0);
    }
    game.audio.playKlaxon();
  }

  onBossWeakPointDestroyed(wp) {
    const game = this.game;
    game.score.stats.weakPointsDestroyed++;
    const pts = game.score.add(SCORE_VALUES.weakPoint);
    wp.center.getWorldPosition(_v);
    game.hud.popup(_v, `${wp.label} DESTROYED +${pts}`, 'big');
    if (wp.key === 'core') {
      game.boss.startDeath();
      game.enemies.destroyAll();
      game.projectiles.clearHostile(true);
      this.setPhase('bossDeath');
      this.setObjective('DREADNOUGHT CRITICAL');
      game.hud.bossBar(false);
      game.hud.warning('REACTOR BREACH — DREADNOUGHT GOING DOWN', 3);
    }
  }

  onBossDestroyed() {
    const game = this.game;
    game.score.stats.bossDefeated = true;
    const pts = game.score.add(SCORE_VALUES.boss);
    game.hud.centerMessage('DREADNOUGHT DESTROYED', `+${pts}`, 3.5, 'good');
    game.asteroids.clear();
    this.setPhase('portal');
    this.portalArmTime = 3.5;
    game.audio.setMusicMode('portal');
  }

  updatePortal(dt) {
    const game = this.game;
    const portal = game.environment.portal;
    if (this.portalArmTime > 0) {
      this.portalArmTime -= dt;
      if (this.portalArmTime <= 0) {
        portal.activate();
        game.audio.playPortalOpen();
        this.setObjective('ENTER THE HYPERSPACE PORTAL');
        game.hud.notify('PORTAL ONLINE — ALL POWER TO ENGINES', 'good');
      }
      return;
    }
    // the gate rushes closer
    portal.group.position.z += game.worldSpeed * 1.3 * dt;
    const z = portal.group.position.z;
    this.portalWarp = smoothstep(-260, 0, z) * 0.8;
    this.portalTunnel = smoothstep(-120, 0, z) * 0.6;
    const pp = game.player.position;
    if (z >= pp.z) {
      const dx = pp.x - portal.group.position.x;
      const dy = pp.y - portal.group.position.y;
      if (Math.hypot(dx, dy) < portal.radius * 0.95) {
        this.enterPortal();
      } else {
        portal.group.position.z = -600; // missed the gate — it comes around again
        game.hud.notify('MISSED THE GATE — REALIGN', 'warn');
      }
    }
  }

  enterPortal() {
    const game = this.game;
    this.setPhase('exit');
    this.portalWarp = 0;
    this.portalTunnel = 0;
    game.score.add(SCORE_VALUES.levelComplete, { multiply: false });
    game.effects.warpFlash(game.player.position, new THREE.Color(0.6, 1.6, 4), 4);
    this.beginWarp(() => game.onMissionComplete(), { finale: true });
    this.transition.t = 1.4; // already deep in the warp
  }

  /** Drop table for enemies destroyed in combat. */
  rollDrop(enemy) {
    if (Math.random() >= enemy.def.drop) return;
    const p = this.game.player;
    const weights = {
      repair: p.hull < 50 ? 4 : 1.5,
      energy: p.energy < 50 ? 3 : 1.5,
      shield: 1,
      rapid: 1,
      multiplier: 0.6,
    };
    this.game.powerups.spawn(weightedPick(weights), enemy.position);
  }

  /** Clears transition state (used when returning to the menu). */
  stop() {
    this.phase = 'idle';
    this.transition = null;
    this.speedMul = 1;
    this.warp = 0;
    this.tunnel = 0;
    this.fade = 0;
    this.portalWarp = 0;
    this.portalTunnel = 0;
    this.objective = '';
  }
}
