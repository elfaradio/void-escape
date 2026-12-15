/**
 * Game
 * ---------------------------------------------------------------------------
 * The central object: creates every subsystem, runs the main loop and owns
 * the top-level state machine:
 *
 *   LOADING → MENU → PLAYING ⇄ PAUSED
 *                      ├→ GAME_OVER → (retry / restart / menu)
 *                      └→ VICTORY   → (play again / menu)
 *
 * Main loop (requestAnimationFrame):
 *   dt = time since last frame (clamped to 50 ms so a hitch never tunnels
 *   objects through each other); every simulation step multiplies speeds by
 *   dt, which makes gameplay frame-rate independent.
 *
 * Gameplay code reports events back through the on*() callbacks below
 * (enemy destroyed, player damaged, boss phase changed…) so that scoring,
 * HUD, audio and camera reactions live in one place.
 */
import * as THREE from 'three';
import { Settings, MAX_PARTICLES } from './Settings.js';
import { Renderer } from './Renderer.js';
import { InputManager } from './InputManager.js';
import { CameraController } from './CameraController.js';
import { createMaterials } from '../models/Materials.js';
import { updateEnemyFlames } from '../models/EnemyModels.js';
import { Player } from '../entities/Player.js';
import { ProjectileSystem } from '../entities/Projectile.js';
import { AsteroidField } from '../entities/Asteroid.js';
import { EnemyManager } from '../entities/Enemy.js';
import { Boss } from '../entities/Boss.js';
import { PowerUpManager } from '../entities/PowerUp.js';
import { Effects } from '../systems/ParticleSystem.js';
import { CollisionSystem } from '../systems/CollisionSystem.js';
import { ScoreManager, SCORE_VALUES } from '../systems/ScoreManager.js';
import { AudioManager } from '../systems/AudioManager.js';
import { LevelManager, LEVELS } from '../systems/LevelManager.js';
import { CourseSystem } from '../systems/CourseSystem.js';
import { Environment } from '../environment/Environment.js';
import { Lightning } from '../environment/Lightning.js';
import { HUD } from '../ui/HUD.js';
import { Menu } from '../ui/Menu.js';
import { SoundBadge } from '../ui/SoundBadge.js';
import { clamp, damp } from '../utils/MathUtils.js';

export const STATES = {
  LOADING: 'LOADING',
  MENU: 'MENU',
  PLAYING: 'PLAYING',
  PAUSED: 'PAUSED',
  REFIT: 'REFIT',
  GAME_OVER: 'GAME_OVER',
  VICTORY: 'VICTORY',
};

const AIM_DISTANCE = 110; // convergence distance of the dual cannons
const AIM_SPREAD = 1.75; // aim point diverges from the ship so edges are reachable
const AIM_ASSIST_COS = Math.cos(THREE.MathUtils.degToRad(6));
const LASER_SPEED = 240;

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _best = new THREE.Vector3();
const BLACK = new THREE.Vector3(0, 0, 0);
const WHITE = new THREE.Vector3(1, 1, 1);

export class Game {
  /**
   * @param {object} o
   * @param {HTMLCanvasElement} o.canvas     WebGL canvas
   * @param {HTMLCanvasElement} o.overlay    2D HUD canvas
   * @param {HTMLElement} o.uiRoot          container for DOM UI
   */
  constructor({ canvas, overlay, uiRoot }) {
    this.canvas = canvas;
    this.overlay = overlay;
    this.uiRoot = uiRoot;
    this.state = STATES.LOADING;
    this.time = 0; // real time (s)
    this.elapsed = 0; // simulation time (s), stops while paused
    this.worldSpeed = 18;
    this.timeScale = 1;
    this.closeCallTime = 0;
    this.fps = 60;
    this.aimPoint = new THREE.Vector3(0, 0, -AIM_DISTANCE);
    this.aimLock = null;
    this._aimLock = new THREE.Vector3();
    this.damageFlash = 0;
    this.alarmTimer = 0;
    this.deathTimer = 0;
    this.deathPoint = new THREE.Vector3();
    this.fadeTask = null;
    this.uiFade = { value: 0, color: new THREE.Vector3() };
    this.hullWarned = false;

    const params = new URLSearchParams(window.location.search);
    this.debug = {
      godMode: params.has('god'),
      startLevel: clamp((parseInt(params.get('level'), 10) || 1) - 1, 0, LEVELS.length - 1),
      autostart: params.has('level'),
      endless: params.has('endless'),
    };
  }

  // ---------------------------------------------------------------------------
  // Initialisation (staged, so the loading bar can update between steps)
  // ---------------------------------------------------------------------------

  /** @param {(progress:number, label:string) => void} onProgress */
  async init(onProgress = () => {}) {
    const step = async (p, label) => {
      onProgress(p, label);
      await nextFrame();
    };

    await step(0.05, 'Initialising renderer');
    this.settings = new Settings();
    this.renderer = new Renderer(this.canvas, this.settings);
    this.scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(66, window.innerWidth / window.innerHeight, 0.1, 6000);
    cam.position.set(0, 3, 12);
    this.scene.add(cam);
    this.camera = new CameraController(cam);
    this.camera.shakeScale = this.settings.get('cameraShake');
    this.renderer.init(this.scene, cam);
    this.input = new InputManager();
    this.audio = new AudioManager(this.settings);

    await step(0.15, 'Generating hull plating and surface textures');
    this.materials = createMaterials(this.settings.preset, this.renderer.maxAnisotropy);

    await step(0.35, 'Spinning up particle and lighting systems');
    this.effects = new Effects(this.scene, MAX_PARTICLES);
    this.effects.setQuality(this.settings.preset);
    this.lightning = new Lightning(this.scene, 10);

    await step(0.45, 'Charting nebulae and star systems');
    this.environment = new Environment(this);

    await step(0.6, 'Assembling flight systems');
    this.player = new Player(this);
    this.projectiles = new ProjectileSystem(this);

    await step(0.7, 'Populating the asteroid belt');
    this.asteroids = new AsteroidField(this);

    await step(0.78, 'Scanning hostile fleet signatures');
    this.enemies = new EnemyManager(this);
    this.boss = new Boss(this);
    this.powerups = new PowerUpManager(this);
    this.course = new CourseSystem(this);

    await step(0.85, 'Calibrating flight systems');
    this.collisions = new CollisionSystem(this);
    this.score = new ScoreManager();
    this.level = new LevelManager(this);
    this.hud = new HUD(this, this.uiRoot, this.overlay);
    this.menu = new Menu(this, this.uiRoot);
    this.soundBadge = new SoundBadge(this.audio, this.settings, this.uiRoot);

    await this.player.loadCustomModel();

    await step(0.9, 'Baking sky and environment lighting');
    this.environment.setTheme('belt');
    this.setupMenuScene();

    await step(0.95, 'Compiling shaders');
    await this.precompile();

    this._bindEvents();
    onProgress(1, 'Ready');
  }

  /** Compiles every shader program up front so the first explosions don't stutter. */
  async precompile() {
    const gl = this.renderer.renderer;
    const prev = gl.getRenderTarget();
    gl.setRenderTarget(this.renderer.composer.readBuffer);
    // pooled course elements are hidden until used: show one of each while compiling
    this.course.setPrewarm(true);
    try {
      if (gl.compileAsync) await gl.compileAsync(this.scene, this.camera.camera);
      else gl.compile(this.scene, this.camera.camera);
    } catch (err) {
      console.warn('[VOID ESCAPE] Shader pre-compilation skipped:', err);
    }
    // upload every texture now, including those of pooled (hidden) objects: a first-time
    // upload with mipmaps would otherwise stall the frame where that object first appears
    const uploaded = new Set();
    this.scene.traverse((o) => {
      if (!o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap']) {
          const tex = m[key];
          if (tex?.isTexture && !uploaded.has(tex)) {
            uploaded.add(tex);
            gl.initTexture(tex);
          }
        }
      }
    });
    gl.setRenderTarget(prev);
    // one real frame through the composer warms up the post-processing passes and
    // draws the pooled course elements once; a second frame shows the clean scene
    this.renderer.render(0.016, 0);
    this.course.setPrewarm(false);
    this.renderer.render(0.016, 0);
  }

  _bindEvents() {
    window.addEventListener('pagehide', () => this.score.flushCoins());
    window.addEventListener('resize', () => {
      this.renderer.resize();
      this.hud.resize();
    });
    const autoPause = () => {
      this.score.flushCoins();
      if (this.state === STATES.PLAYING && !this.fadeTask) this.pause();
      this.input.releaseAll();
    };
    window.addEventListener('blur', autoPause);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) autoPause();
    });
    this.settings.onChange((key, value) => {
      if (key === 'quality') {
        const preset = this.settings.preset;
        this.renderer.buildComposer();
        this.effects.setQuality(preset);
        this.environment.setQuality(preset);
      } else if (key === 'resolutionScale') {
        this.renderer.resize();
      } else if (key === 'cameraShake') {
        this.camera.shakeScale = value;
      }
    });
    if (import.meta.env.DEV) window.__VOID_ESCAPE__ = this;
  }

  start() {
    this.lastTime = performance.now();
    this.state = STATES.MENU;
    if (this.debug.endless) {
      this.startEndless();
    } else if (this.debug.autostart) {
      this.startMission(this.debug.startLevel);
    } else {
      this.menu.show('main');
    }
    requestAnimationFrame(this._frame);
  }

  // ---------------------------------------------------------------------------
  // Main loop
  // ---------------------------------------------------------------------------

  _frame = (now) => {
    requestAnimationFrame(this._frame);
    const frameTime = Math.max(0, (now - this.lastTime) / 1000);
    this.lastTime = now;
    // Measure actual frame time before capping the physics step.
    if (frameTime > 0 && frameTime < 1) this.fps = damp(this.fps, 1 / frameTime, 3, frameTime);
    const dt = Math.min(frameTime, 0.05);
    this.time += dt;

    this.handleGlobalInput();
    this.updateFade(dt);

    switch (this.state) {
      case STATES.MENU:
        this.updateMenuScene(dt);
        break;
      case STATES.PLAYING:
        this.updatePlaying(dt);
        break;
      case STATES.PAUSED:
        break;
      case STATES.GAME_OVER:
        this.updateAftermath(dt);
        break;
      case STATES.VICTORY:
        this.updateVictory(dt);
        break;
    }

    this.composeScreenEffects(dt);
    this.renderer.adaptToFrameRate(Math.min(frameTime, 0.25), this.fps, this.state === STATES.PLAYING && this.level.phase === 'play');
    this.audio.update(dt);
    this.soundBadge.update();
    this.renderer.render(dt, this.time);
    this.input.endFrame();
  };

  handleGlobalInput() {
    const input = this.input;
    if (input.wasPressed('mute')) {
      const muted = this.audio.toggleMute();
      if (this.state === STATES.PLAYING) this.hud.notify(muted ? 'AUDIO MUTED' : 'AUDIO ON', 'info');
    }
    if (input.wasPressed('pause')) {
      if (this.state === STATES.PLAYING && !this.fadeTask) this.pause();
      else if (this.state === STATES.PAUSED) {
        if (this.menu.current === 'pause') this.resume();
        else this.menu.back();
      } else if (this.state === STATES.MENU) this.menu.back();
    }
    if (input.wasPressed('camera') && this.state === STATES.PLAYING) {
      const name = this.camera.cycleMode();
      this.player.setCockpitView(this.camera.mode === 1);
      this.hud.notify(`CAMERA · ${name}`, 'info');
    }
  }

  // ---------------------------------------------------------------------------
  // Screen fades (menu ↔ mission)
  // ---------------------------------------------------------------------------

  /** Fades to a colour, runs onMid, then fades back in. */
  beginFade(duration, color, onMid) {
    this.fadeTask = { phase: 'out', t: 0, duration, onMid };
    this.uiFade.color.copy(color);
  }

  updateFade(dt) {
    const f = this.fadeTask;
    if (!f) return;
    f.t += dt;
    if (f.phase === 'out') {
      this.uiFade.value = clamp(f.t / f.duration, 0, 1);
      if (f.t >= f.duration) {
        this.uiFade.value = 1;
        f.onMid();
        f.phase = 'in';
        f.t = 0;
        this.lastTime = performance.now(); // the switch may take a moment; don't count it as frame time
      }
    } else {
      this.uiFade.value = 1 - clamp(f.t / 0.9, 0, 1);
      if (f.t >= 0.9) {
        this.uiFade.value = 0;
        this.fadeTask = null;
      }
    }
  }

  /** Combines fades, warp and damage feedback into the post-process state. */
  composeScreenEffects(dt) {
    const fx = this.renderer.fx;
    const level = this.level;
    fx.calm = level.isEndless && this.state !== STATES.MENU;
    const levelFade = this.state === STATES.PLAYING || this.state === STATES.PAUSED ? level.fade : 0;
    if (levelFade >= this.uiFade.value) {
      fx.fade = levelFade;
      fx.fadeColor.copy(level.fadeColor);
    } else {
      fx.fade = this.uiFade.value;
      fx.fadeColor.copy(this.uiFade.color);
    }
    let warp = 0;
    let tunnel = 0;
    if (this.state === STATES.PLAYING || this.state === STATES.PAUSED) {
      warp = level.warpAmount;
      tunnel = level.tunnelOpacity;
    } else if (this.state === STATES.VICTORY) {
      warp = 0.35;
      tunnel = 0.85;
    }
    fx.warp = warp;
    this.environment.tunnel.update(this.state === STATES.PAUSED ? 0 : dt, this.camera.camera, tunnel);

    // damage vignette: hit flashes + pulsing when the hull is critical
    const p = this.player;
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.8);
    const critical = this.state === STATES.PLAYING && p.alive && p.hullFraction < 0.25 ? 0.22 + 0.12 * Math.sin(this.time * 6) : 0;
    fx.damage = fx.calm ? Math.max(this.damageFlash * 0.38, critical ? 0.15 : 0) : Math.max(this.damageFlash, critical);
    fx.aberration = 0.0012 + this.damageFlash * 0.004 + warp * 0.003;
    fx.bloomStrength = this.menu.current === 'hangar' ? 0.4 : 0.85 + warp * 0.35;
  }

  // ---------------------------------------------------------------------------
  // Menu scene: the ship idles in the asteroid belt while the camera orbits
  // ---------------------------------------------------------------------------

  setupMenuScene() {
    this.player.reset();
    this.player.group.position.set(0, 0, 0);
    this.player.setCockpitView(false);
    this.worldSpeed = 14;
    for (let i = 0; i < 10; i++) {
      const a = this.asteroids.spawnAmbient();
      if (a) a.position.z = -40 - Math.random() * 300;
    }
    this.ambientTimer = 0;
    this.audio.setMusicMode('menu');
  }

  updateMenuScene(dt) {
    this.elapsed += dt;
    const p = this.player;
    const t = this.elapsed;
    p.pivot.rotation.set(Math.sin(t * 0.5) * 0.05, Math.sin(t * 0.3) * 0.08, Math.sin(t * 0.7) * 0.12);
    p.group.position.y = Math.sin(t * 0.8) * 0.25;
    p.boostAmount = 0.15 + 0.1 * Math.sin(t * 0.9);
    p.updateVisuals(dt, true);

    this.ambientTimer -= dt;
    if (this.ambientTimer <= 0) {
      this.ambientTimer = 2.2;
      this.asteroids.spawnAmbient();
    }
    this.asteroids.update(dt, this.worldSpeed);
    this.effects.update(dt, this.camera.camera, this.renderer.bufferHeight);
    this.lightning.update(dt);
    this.environment.update(dt, this.elapsed, this.worldSpeed, 0, false);
    this.camera.updateMenu(dt, p.position, this.menu.current === 'hangar');
    this.audio.updateEngine(dt, false, 0);
  }

  // ---------------------------------------------------------------------------
  // Gameplay
  // ---------------------------------------------------------------------------

  updatePlaying(rawDt) {
    // slow motion during the player's death explosion
    if (this.deathTimer > 0) {
      this.deathTimer -= rawDt;
      this.timeScale = damp(this.timeScale, 1, 1.2, rawDt);
      if (this.deathTimer <= 0) {
        this.showGameOver();
        return;
      }
    } else {
      this.timeScale = 1;
    }
    const level = this.level;
    const player = this.player;
    const controllable = !['warp', 'exit'].includes(level.phase);
    if (player.alive) player.updateAbility(rawDt, controllable && level.phase !== 'complete');
    this.closeCallTime = Math.max(0, this.closeCallTime - rawDt);
    const slow = player.alive ? 1 - 0.6 * this.closeCallTime / 0.45 : 1;
    const playerDt = rawDt * this.timeScale * slow;
    const dt = player.alive && player.distorting ? playerDt * 0.4 : playerDt;
    this.elapsed += dt;
    updateEnemyFlames(this.elapsed);

    this.updateAim();
    if (player.alive) {
      player.update(playerDt, this.input, controllable);
      if (!controllable) {
        // autopilot to the centre during hyperspace jumps
        player.position.x = damp(player.position.x, 0, 1.5, dt);
        player.position.y = damp(player.position.y, 0, 1.5, dt);
      }
    }

    if (player.alive) level.update(dt);
    if (this.state !== STATES.PLAYING) return;
    this.course.update(dt, this.worldSpeed, player.alive && level.courseInteractive);
    this.asteroids.update(dt, this.worldSpeed);
    this.enemies.update(dt);
    this.boss.update(dt);
    this.projectiles.update(dt, playerDt);
    this.powerups.update(dt, this.worldSpeed, player.alive && level.combatActive);
    if (player.alive && level.combatActive) this.collisions.update(dt);
    this.effects.update(dt, this.camera.camera, this.renderer.bufferHeight);
    this.lightning.update(dt);
    this.environment.update(dt, this.elapsed, this.worldSpeed, player.boostAmount, true);
    this.score.update(dt, player.alive && level.phase !== 'warp');

    // Keep the horizon steady during sustained high-speed flight.
    const arrival = this.boss.state === 'entering' ? Math.sin(Math.PI * Math.min(1, this.boss.stateTime / 5.8)) : 0;
    this.camera.extraFov = level.isEndless
      ? player.boostAmount * 4
      : player.boostAmount * 9 + level.warpAmount * 22 - arrival * 10 - (1 - slow) * 12;
    if (player.alive) this.camera.update(playerDt, player);
    else this.camera.updateOrbit(dt, this.deathPoint, 20, 6);
    this.camera.camera.updateMatrixWorld();

    // warnings and audio
    if (player.alive) {
      if (player.hullFraction < 0.25) {
        this.alarmTimer -= dt;
        if (this.alarmTimer <= 0) {
          this.alarmTimer = 2.4;
          this.audio.playAlarm();
        }
      }
      if (player.hullFraction < 0.3 && !this.hullWarned) {
        this.hullWarned = true;
        this.hud.warning('HULL INTEGRITY CRITICAL', 2.2);
      } else if (player.hullFraction >= 0.45) this.hullWarned = false;
    }
    this.audio.updateEngine(dt, player.alive, player.boostAmount, Math.abs(player.velocity.x) / 19, level.speedStress);
    this.hud.update(dt);
  }

  /**
   * Aim point for the cannons: a convergence point ahead of the ship that
   * diverges with the ship's offset (so targets at the edges are reachable),
   * plus a small aim-assist cone that snaps onto enemies / boss weak points.
   */
  updateAim() {
    const p = this.player.position;
    const aim = this.aimPoint.set(p.x * AIM_SPREAD, p.y * AIM_SPREAD + 0.4, p.z - AIM_DISTANCE);
    _dir.subVectors(aim, p).normalize();
    let bestCos = AIM_ASSIST_COS;
    let found = false;
    const consider = (pos, vel) => {
      _v.subVectors(pos, p);
      const dist = _v.length();
      if (dist < 12 || pos.z > p.z - 10) return;
      const c = _v.dot(_dir) / dist;
      if (c > bestCos) {
        bestCos = c;
        found = true;
        _best.copy(pos);
        if (vel) _best.addScaledVector(vel, dist / LASER_SPEED); // lead the target
      }
    };
    for (const e of this.enemies.active) {
      if (e.position.z > -330) consider(e.position, e.velocity);
    }
    for (const m of this.course.mines) {
      if (m.active && m.position.z > -260) consider(m.position, null);
    }
    for (const t of this.course.targets) {
      if (t.world.z > -330) consider(t.world, null);
    }
    const boss = this.boss;
    if (boss.isFighting) {
      for (const wp of boss.weakPoints) {
        if (boss.isVulnerable(wp)) consider(wp.center.getWorldPosition(_w), null);
      }
    }
    if (found) {
      aim.copy(_best);
      this.aimLock = this._aimLock.copy(_best);
    } else {
      this.aimLock = null;
    }
  }

  /** Used by Player.fire() and the HUD crosshair. */
  getAimTarget(out) {
    return out.copy(this.aimPoint);
  }

  // ---------------------------------------------------------------------------
  // State transitions
  // ---------------------------------------------------------------------------

  /** Resets everything that belongs to a single run. */
  resetRun() {
    this.score.reset();
    this.player.loadout.reset();
    this.player.reset();
    this.clearWorld();
    this.boss.reset();
    this.hud.reset();
    this.level.stop();
    this.camera.trauma = 0;
    this.deathTimer = 0;
    this.timeScale = 1;
    this.damageFlash = 0;
    this.hullWarned = false;
    this.alarmTimer = 0;
    this.renderer.fx.damage = 0;
    this.environment.portal.hide();
  }

  /** Removes all transient world objects. */
  clearWorld() {
    this.closeCallTime = 0;
    this.asteroids.clear();
    this.enemies.clear();
    this.projectiles.clear();
    this.powerups.clear();
    this.course.clear();
    this.effects.clear();
    this.lightning.clear();
  }

  _enterMission(setup) {
    if (!this.score.owned.has(this.player.loadout.id)) return;
    this.menu.hide();
    this.audio.unlock();
    this.input.releaseAll();
    this.beginFade(0.55, BLACK, () => {
      setup();
      this.state = STATES.PLAYING;
      this.audio.setPaused(false);
      this.hud.show();
      this.player.group.position.set(0, -0.5, 0);
      this.player.setCockpitView(this.camera.mode === 1);
      this.camera.snap(this.player);
      this.camera.update(0.016, this.player);
    });
  }

  startMission(levelIndex = 0) {
    if (this.fadeTask) return;
    this._enterMission(() => {
      this.score.setMode('campaign');
      this.resetRun();
      this.level.startMission(levelIndex);
    });
  }

  /** Endless Run: an infinite obstacle course that keeps getting faster. */
  startEndless() {
    if (this.fadeTask) return;
    this._enterMission(() => {
      this.score.setMode('endless');
      this.resetRun();
      this.level.startEndless();
    });
  }

  /** Restarts the current mode from the very beginning. */
  restartMission() {
    if (this.level.isEndless) {
      this.startEndless();
      return;
    }
    if (this.fadeTask) return;
    this._enterMission(() => {
      this.score.setMode('campaign');
      this.resetRun();
      this.level.startMission(0);
    });
  }

  retryCheckpoint() {
    if (this.level.isEndless) {
      this.startEndless();
      return;
    }
    if (this.fadeTask) return;
    this._enterMission(() => {
      const stats = this.score.stats;
      this.player.reset();
      this.clearWorld();
      this.hud.reset();
      this.deathTimer = 0;
      this.timeScale = 1;
      this.damageFlash = 0;
      this.hullWarned = false;
      this.score.stats = stats; // combat statistics carry over
      this.score.newHighScore = false;
      this.score.multiplierTime = 0;
      this.level.retryCheckpoint();
    });
  }

  quitToMenu() {
    if (this.fadeTask) return;
    this.menu.hide();
    this.audio.setPaused(false);
    this.beginFade(0.5, BLACK, () => {
      this.resetRun();
      this.hud.hide();
      this.state = STATES.MENU;
      this.camera.setMode(0);
      this.environment.setTheme('belt');
      this.setupMenuScene();
      this.menu.show('main');
    });
  }

  openRefit() {
    this.state = STATES.REFIT;
    this.audio.setPaused(true);
    this.input.releaseAll();
    this.hud.hide();
    this.menu.show('refit');
  }

  continueCampaign() {
    if (this.state !== STATES.REFIT) return;
    this.menu.hide();
    this.input.releaseAll();
    this.audio.setPaused(false);
    this.hud.show();
    this.state = STATES.PLAYING;
    const next = this.level.index + 1;
    this.level.beginWarp(() => this.level.startLevel(next));
  }

  pause() {
    if (this.state !== STATES.PLAYING) return;
    this.score.flushCoins();
    this.state = STATES.PAUSED;
    this.audio.setPaused(true);
    this.input.releaseAll();
    this.menu.show('pause');
  }

  resume() {
    if (this.state !== STATES.PAUSED) return;
    this.menu.hide();
    this.state = STATES.PLAYING;
    this.audio.setPaused(false);
    this.input.releaseAll();
    this.lastTime = performance.now();
  }

  showGameOver() {
    this.state = STATES.GAME_OVER;
    this.timeScale = 1;
    this.score.commit();
    this.hud.hide();
    this.audio.setMusicMode('silent');
    this.audio.playDefeat();
    this.menu.showResults('gameover');
  }

  /** Called by the LevelManager once the final warp has whited out the screen. */
  onMissionComplete() {
    this.state = STATES.VICTORY;
    this.score.commit();
    this.clearWorld();
    this.boss.reset();
    this.environment.portal.hide();
    this.hud.hide();
    this.level.stop();
    this.uiFade.value = 1;
    this.uiFade.color.copy(WHITE);
    this.fadeTask = { phase: 'in', t: 0, duration: 1, onMid: () => {} };
    this.player.group.position.set(0, 0, 0);
    this.player.setCockpitView(false);
    this.audio.setMusicMode('portal');
    this.audio.playVictory();
    this.menu.showResults('victory');
  }

  /** Game-over backdrop: the world keeps drifting while the camera circles the wreck. */
  updateAftermath(dt) {
    this.elapsed += dt;
    this.worldSpeed = damp(this.worldSpeed, 10, 0.8, dt);
    this.course.update(dt, this.worldSpeed, false);
    this.asteroids.update(dt, this.worldSpeed);
    this.enemies.update(dt);
    this.boss.update(dt);
    this.projectiles.update(dt);
    this.effects.update(dt, this.camera.camera, this.renderer.bufferHeight);
    this.lightning.update(dt);
    this.environment.update(dt, this.elapsed, this.worldSpeed, 0, false);
    this.camera.updateOrbit(dt, this.deathPoint, 24, 7);
    this.audio.updateEngine(dt, false, 0);
  }

  /** Victory backdrop: cruising through hyperspace. */
  updateVictory(dt) {
    this.elapsed += dt;
    const p = this.player;
    p.boostAmount = damp(p.boostAmount, 1, 2, dt);
    p.pivot.rotation.set(0, 0, Math.sin(this.elapsed * 0.6) * 0.15);
    p.updateVisuals(dt, true);
    this.worldSpeed = 90;
    this.effects.update(dt, this.camera.camera, this.renderer.bufferHeight);
    this.environment.update(dt, this.elapsed, this.worldSpeed, 1, false);
    this.camera.extraFov = 8;
    this.camera.updateOrbit(dt, p.position, 11, 2.5);
    this.audio.updateEngine(dt, false, 0);
  }

  // ---------------------------------------------------------------------------
  // Gameplay event callbacks
  // ---------------------------------------------------------------------------

  onPlayerDamaged(amount, sourcePos) {
    this.hud.damageIndicator(sourcePos);
    this.camera.addTrauma(0.22 + amount / 70);
    this.audio.playHit(amount);
    this.damageFlash = Math.min(1, 0.45 + amount / 40);
  }

  onPlayerDestroyed() {
    const pos = this.player.position;
    this.deathPoint.copy(pos);
    this.effects.explosion(pos, 3.4, null, 'fire');
    this.effects.explosion(pos, 2.2, null, 'plasma');
    this.audio.playBigExplosion();
    this.camera.addTrauma(1);
    this.deathTimer = 3;
    this.timeScale = 0.3;
    this.hud.warning('HULL BREACH — EJECTING', 2.5);
    this.audio.updateEngine(0, false, 0);
  }

  /** Nearby explosions shake the camera (falls off with distance). */
  onExplosionNear(pos, amount) {
    if (this.state !== STATES.PLAYING) return;
    const d = pos.distanceTo(this.player.position);
    if (d < 45) this.camera.addTrauma(amount * (1 - d / 45));
  }

  onAsteroidDestroyed(r) {
    this.score.stats.asteroidsDestroyed++;
    const pts = this.score.add(SCORE_VALUES.asteroid);
    this.hud.popup(r.position, `+${pts}`, 'score');
  }

  onEnemyDestroyed(e) {
    const st = this.score.stats;
    st.enemiesDestroyed++;
    st.kills[e.type]++;
    const pts = this.score.add(SCORE_VALUES[e.type]);
    this.hud.popup(e.position, `+${pts}`, e.type === 'gunship' ? 'big' : 'score');
    if (e.type === 'gunship') this.hud.notify('HEAVY GUNSHIP DESTROYED', 'good');
    this.level.rollDrop(e);
    this.level.onEnemyKilled();
  }

  onTorpedoDestroyed(pos) {
    const pts = this.score.add(SCORE_VALUES.torpedo);
    this.hud.popup(pos, `TORPEDO +${pts}`, 'score');
  }

  onPowerUpCollected(type, def, pos) {
    this.score.stats.powerUpsCollected++;
    const pts = this.score.add(SCORE_VALUES.powerup);
    this.hud.notify(`${def.label} · ${def.message}`, 'good');
    this.hud.popup(pos, `${def.label} +${pts}`, 'power');
    this.level.onPowerUpCollected(type);
  }

  onBossEngaged() {
    this.level.onBossEngaged();
  }

  onBossPhaseChanged(phase) {
    this.level.onBossPhaseChanged(phase);
  }

  onBossWeakPointDestroyed(wp) {
    this.level.onBossWeakPointDestroyed(wp);
  }

  onBossDestroyed() {
    this.level.onBossDestroyed();
  }
}
