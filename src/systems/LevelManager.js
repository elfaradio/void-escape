/**
 * LevelManager
 * ---------------------------------------------------------------------------
 * Drives the mission: three levels, each a small state machine.
 *
 *   intro ─▶ play ─▶ (clearing) ─▶ complete ─▶ warp transition ─▶ next level
 *
 *   Level 3:  intro ─▶ approach ─▶ boss ─▶ bossDeath ─▶ portal ─▶ exit (victory)
 *
 * Content is data-driven: every level has a timed event schedule (tutorial
 * hints, enemy waves, power-up drops, warnings) plus continuous spawners
 * whose rates ramp up with time (gradual difficulty). Transitions animate the
 * post-processing (warp zoom blur, white fade) and the hyperspace tunnel; the
 * expensive theme switch (sky re-bake) happens while the screen is white.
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
    duration: 60,
    speed: 46,
    objective: 'NAVIGATE THE ASTEROID BELT',
    briefing: 'Thread the debris field and harvest energy crystals. Get a feel for your ship.',
  },
  {
    number: 2,
    name: 'HOSTILE TERRITORY',
    location: 'ORBITAL STATION EREBUS — WRECK ZONE',
    theme: 'station',
    music: 'station',
    duration: 90,
    speed: 50,
    objective: 'SURVIVE THE PATROL ZONE',
    briefing: 'Hegemony patrols guard the ruins of Erebus. Break through.',
  },
  {
    number: 3,
    name: 'FINAL ESCAPE',
    location: 'THARSIS GATE — UNCHARTED DARK SYSTEM',
    theme: 'dark',
    music: 'approach',
    duration: 0,
    speed: 40,
    objective: 'REACH THE HYPERSPACE PORTAL',
    briefing: 'The gate is in sight. Something massive is guarding it.',
  },
];

const APPROACH_TIME = 13;
const INTRO_TIME = 3.2;
const PORTAL_START_Z = -1150;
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

/** Timed events for each level (seconds of level time). */
function buildSchedule(index) {
  if (index === 0) {
    return [
      W(0.5, (lm) => lm.hint(['W', 'A', 'S', 'D'], 'MANEUVER — OR USE THE ARROW KEYS', 5)),
      W(6, (lm) => lm.hint(['SPACE'], 'HOLD TO FIRE LASERS — ROCKS CAN BE DESTROYED', 5)),
      W(8, (lm) => lm.drop('energy', 0, 0)),
      W(12, (lm) => lm.hint(['SHIFT'], 'BOOST — DRAINS ENERGY', 4.5)),
      W(17, (lm) => lm.hint(['Q', 'E'], 'BARREL ROLL — EVADE INCOMING FIRE', 4.5)),
      W(18, (lm) => lm.drop('energy')),
      W(22, (lm) => lm.hint(['R'], 'TOGGLE ENERGY SHIELD', 4.5)),
      W(25, (lm) => lm.drop('repair')),
      W(27, (lm) => lm.hint(['C'], 'CYCLE CAMERA VIEW', 4)),
      W(28, (lm) => lm.drop('energy')),
      W(30, (lm) => lm.saveCheckpoint()),
      W(35, (lm) => lm.drop('multiplier')),
      W(38, (lm) => lm.drop('energy')),
      W(42, (lm) => lm.drop('shield')),
      W(44, (lm) => lm.game.hud.notify('DENSE CLUSTER AHEAD — STAY SHARP', 'warn')),
      W(47, (lm) => lm.drop('energy')),
      W(50, (lm) => lm.drop('repair')),
      W(55, (lm) => lm.drop('energy')),
    ];
  }
  if (index === 1) {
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
      W(76, (lm) => {
        lm.game.enemies.spawn('gunship', { x: randRange(-15, 15), y: randRange(-2, 8) });
        formation(lm, 'fighter', 1, 0);
        formation(lm, 'scout', 2, 12);
      }),
      W(82, (lm) => lm.drop('energy')),
      W(84, (lm) => formation(lm, 'scout', 4, 8)),
    ];
  }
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
}

export class LevelManager {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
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
    this.crystals = 0;
    this.crystalTarget = 6;
  }

  get levelNumber() {
    return this.def.number;
  }

  get timeRemaining() {
    if (!this.def.duration) return null;
    return Math.max(0, this.def.duration - this.time);
  }

  /** True while the player can be hurt and spawns run. */
  get combatActive() {
    return ['play', 'clearing', 'approach', 'boss', 'portal', 'complete'].includes(this.phase);
  }

  get spawnsActive() {
    return ['play', 'approach', 'boss'].includes(this.phase);
  }

  // ---------------------------------------------------------------------------
  // Flow control
  // ---------------------------------------------------------------------------

  /** Called by the game when a new mission starts (screen already faded). */
  startMission(levelIndex = 0) {
    this.stop();
    this.checkpoint = null;
    this.startLevel(levelIndex);
  }

  /**
   * (Re)starts a level.
   * @param {number} index
   * @param {object} [from] checkpoint data: { time, boss }
   */
  startLevel(index, from = null) {
    const game = this.game;
    this.index = index;
    this.def = LEVELS[index];
    this.time = from?.time ?? 0;
    this.phase = 'intro';
    this.phaseTime = 0;
    this.skipToBoss = !!from?.boss;
    this.schedule = buildSchedule(index);
    this.cursor = 0;
    while (this.cursor < this.schedule.length && this.schedule[this.cursor].t < this.time) this.cursor++;
    this.asteroidAcc = 0;
    this.trickleTimer = 4;
    this.crystalTimer = 0;
    this.powerTimer = 0;
    this.clearTime = 0;
    this.crystals = 0;
    // NOTE: transition state is not touched here: when a hyperspace jump calls
    // startLevel() at its midpoint, the jump must continue and fade back in.
    this.portalWarp = 0;
    this.portalTunnel = 0;

    game.environment.setTheme(this.def.theme);
    game.clearWorld();
    game.boss.reset();
    if (index === 2) game.environment.portal.place(0, 0, PORTAL_START_Z);
    game.score.stats.levelReached = Math.max(game.score.stats.levelReached, this.def.number);
    game.enemies.fireRateScale = (index === 2 ? 0.85 : 1) * game.settings.difficulty.enemyFire;
    this.kills = 0;

    this.setObjective(this.def.objective);
    game.hud.levelCard(this.def, INTRO_TIME + 0.6);
    game.hud.bossBar(false);
    game.audio.setMusicMode(this.skipToBoss ? 'boss' : this.def.music);
    game.audio.playWhoosh();
    if (!from) this.checkpoint = { level: index, time: 0, boss: false, score: game.score.score };
  }

  /** Level 2 objective: seconds left to the sector exit plus hostiles destroyed. */
  updateSurvivalObjective() {
    const left = Math.max(0, Math.ceil(this.def.duration - this.time));
    if (left === this.objectiveSeconds && this.objectiveKills === this.kills) return;
    this.objectiveSeconds = left;
    this.objectiveKills = this.kills;
    this.setObjective(`REACH SECTOR EXIT  ${left}s  ·  HOSTILES DOWN ${this.kills}`);
  }

  onEnemyKilled() {
    this.kills++;
  }

  setObjective(text) {
    this.objective = text;
    this.game.hud.setObjective(text);
  }

  hint(keys, text, duration) {
    this.game.hud.hint(keys, text, duration);
  }

  /** Drops a power-up in the flight path (random lane unless given). */
  drop(type, x = null, y = null) {
    const pos = _v.set(x ?? randRange(-12, 12), y ?? randRange(-6, 6), -430);
    this.game.powerups.spawn(type, pos);
  }

  saveCheckpoint(boss = false) {
    const game = this.game;
    this.checkpoint = { level: this.index, time: boss ? 0 : this.time, boss, score: game.score.score };
    game.hud.centerMessage('CHECKPOINT', 'PROGRESS SAVED', 2, 'good');
    game.audio.playCheckpoint();
  }

  /** Restarts at the last checkpoint after a game over. */
  retryCheckpoint() {
    const cp = this.checkpoint ?? { level: 0, time: 0, boss: false, score: 0 };
    this.game.score.score = cp.score;
    this.stop();
    this.startLevel(cp.level, cp.time > 0 || cp.boss ? cp : null);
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
    this.phaseTime += dt;
    this.updateTransition(dt);

    switch (this.phase) {
      case 'intro':
        if (this.phaseTime >= INTRO_TIME) {
          if (this.index === 2) {
            if (this.skipToBoss) this.startBoss();
            else this.setPhase('approach');
          } else {
            this.setPhase('play');
            if (this.index === 0) this.setObjective(`COLLECT ENERGY CRYSTALS  ${this.crystals}/${this.crystalTarget}`);
            else this.updateSurvivalObjective();
          }
        }
        break;
      case 'play':
        this.time += dt;
        if (this.index === 1) this.updateSurvivalObjective();
        this.runSchedule();
        this.updateSpawners(dt);
        if (this.time >= this.def.duration) {
          if (this.index === 1) {
            this.setPhase('clearing');
            game.enemies.retreatAll();
            this.setObjective('HOSTILES WITHDRAWING — HOLD YOUR COURSE');
            game.hud.notify('SECTOR EXIT REACHED', 'good');
          } else this.completeLevel();
        }
        break;
      case 'clearing':
        this.clearTime += dt;
        this.updateSpawners(dt, 0.4);
        if (game.enemies.count === 0 || this.clearTime > 12) this.completeLevel();
        break;
      case 'complete':
        if (this.phaseTime > 3.2) {
          const next = this.index + 1;
          this.beginWarp(() => this.startLevel(next));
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

    // world speed: level cruise speed x transition x boost
    const boss = this.phase === 'boss' || this.phase === 'bossDeath';
    const cruise = boss ? 34 : this.phase === 'portal' ? 62 : this.def.speed;
    game.worldSpeed = cruise * this.speedMul * (1 + game.player.boostAmount * 0.75);

  }

  /** Warp (zoom blur) amount for the post-process, 0..1. */
  get warpAmount() {
    return Math.max(this.warp, this.portalWarp ?? 0);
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

  /**
   * Continuous spawning. Rates ramp up with level progress (difficulty curve).
   * @param {number} dt
   * @param {number} scale  multiplier on asteroid rate (used while clearing)
   */
  updateSpawners(dt, scale = 1) {
    const game = this.game;
    const progress = this.def.duration ? clamp(this.time / this.def.duration, 0, 1) : 0;
    let rate;
    let aimed;
    let debris;
    if (this.index === 0) {
      rate = lerp(1.4, 4.2, progress);
      aimed = lerp(0.15, 0.38, progress);
      debris = 0.15;
    } else if (this.index === 1) {
      rate = lerp(1.0, 2.2, progress);
      aimed = 0.2;
      debris = 0.35;
    } else {
      rate = this.phase === 'boss' ? 0.35 : 1.1;
      aimed = 0.15;
      debris = 0.25;
    }
    this.asteroidAcc += rate * scale * game.settings.difficulty.asteroids * dt;
    while (this.asteroidAcc >= 1) {
      this.asteroidAcc -= 1;
      game.asteroids.spawnRandom({ aimedChance: aimed, debrisChance: debris, playerPos: game.player.position, worldSpeed: game.worldSpeed });
    }

    // Level 2: keep pressure on with a trickle of reinforcements
    if (this.index === 1 && this.phase === 'play' && this.time > 10) {
      this.trickleTimer -= dt;
      const minHostiles = Math.max(1, Math.round(lerp(2, 5, progress) * game.settings.difficulty.hostiles));
      if (this.trickleTimer <= 0 && game.enemies.count < minHostiles) {
        this.trickleTimer = lerp(4, 2.2, progress);
        const type = weightedPick({ scout: 3, fighter: progress > 0.3 ? 2 : 0.5 });
        game.enemies.spawn(type);
      }
      game.enemies.fireRateScale = lerp(1.1, 0.8, progress) * game.settings.difficulty.enemyFire;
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

  completeLevel() {
    const game = this.game;
    this.setPhase('complete');
    const bonus = game.score.add(SCORE_VALUES.levelComplete, { multiply: false });
    game.hud.centerMessage('SECTOR CLEARED', `${this.def.name} COMPLETE · +${bonus}`, 3, 'good');
    game.audio.playCheckpoint();
    const p = game.player;
    p.repair(20);
    p.energy = 100;
    p.shield = 100;
    this.setObjective('PREPARE FOR HYPERSPACE JUMP');
  }

  // ---------------------------------------------------------------------------
  // Level 3: boss and portal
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

  onPowerUpCollected(type) {
    if (this.index === 0 && type === 'energy') {
      this.crystals++;
      if (this.crystals <= this.crystalTarget) {
        this.setObjective(`COLLECT ENERGY CRYSTALS  ${Math.min(this.crystals, this.crystalTarget)}/${this.crystalTarget}`);
      }
    }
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
  }
}

