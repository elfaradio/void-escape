/**
 * HUD
 * ---------------------------------------------------------------------------
 * Two layers rendered on top of the 3D canvas:
 *
 *  1. DOM panels (HTML/CSS): status bars, score, level/objective, timer,
 *     boss health bar, warnings, notifications, level cards, tutorial hints.
 *     Values are only written when they change, to avoid layout work.
 *
 *  2. A transparent 2D canvas (#hud-overlay) redrawn every frame with
 *     Canvas2D. World positions are projected to screen space with the
 *     camera's view-projection matrix (Vector3.project → NDC → pixels):
 *     crosshair at the projected aim point, enemy target brackets and health
 *     bars, boss weak-point markers, off-screen arrows, damage direction
 *     indicators, hit markers, floating score popups, the tactical radar
 *     (a top-down orthographic map of the play space) and the cockpit frame.
 */
import * as THREE from 'three';
import { clamp, formatTime, damp } from '../utils/MathUtils.js';
import { POWERUP_TYPES } from '../entities/PowerUp.js';
import { COURSE_LAYOUT, RUSH_CHAIN } from '../systems/CourseSystem.js';
import { formatCoins } from '../systems/ScoreManager.js';

const _p = new THREE.Vector3();
const _q = new THREE.Vector3();
const _aim = new THREE.Vector3();

const COLORS = {
  cyan: '#5ff3ff',
  blue: '#3aa0ff',
  red: '#ff3b4e',
  orange: '#ffb347',
  green: '#4dff9a',
  white: '#e9f6ff',
  dim: 'rgba(120, 200, 255, 0.35)',
};

const HUD_TEMPLATE = /* html */ `
  <div class="hud-corners"><i></i><i></i><i></i><i></i></div>
  <section class="hud-panel hud-status">
    <div class="hud-bar" data-bar="hull">
      <div class="hud-bar-head"><span>HULL INTEGRITY</span><b data-val="hull">100</b></div>
      <div class="hud-bar-track"><div class="hud-bar-fill"></div><div class="hud-bar-ticks"></div></div>
    </div>
    <div class="hud-bar" data-bar="shield">
      <div class="hud-bar-head"><span>SHIELD <em data-shield-state>READY</em></span><b data-val="shield">100</b></div>
      <div class="hud-bar-track"><div class="hud-bar-fill"></div><div class="hud-bar-ticks"></div></div>
    </div>
    <div class="hud-bar" data-bar="energy">
      <div class="hud-bar-head"><span>ENERGY</span><b data-val="energy">100</b></div>
      <div class="hud-bar-track"><div class="hud-bar-fill"></div><div class="hud-bar-ticks"></div></div>
    </div>
    <div class="hud-chips"></div>
  </section>
  <section class="hud-mission">
    <div class="hud-level" data-level>LEVEL 1 · ASTEROID BELT</div>
    <div class="hud-objective"><span class="hud-objective-mark"></span><span data-objective></span></div>
    <div class="hud-timer" data-timer>01:00</div>
    <div class="hud-boss" data-boss hidden>
      <div class="hud-boss-head"><span data-boss-name>DREADNOUGHT</span><span data-boss-phase>PHASE 1</span></div>
      <div class="hud-boss-track"><div class="hud-boss-lag"></div><div class="hud-boss-fill"></div></div>
    </div>
  </section>
  <section class="hud-panel hud-score">
    <div class="hud-score-label">SCORE</div>
    <div class="hud-score-value" data-score>0000000</div>
    <div class="hud-multiplier" data-multiplier hidden>×2 <span data-mult-time></span></div>
    <div class="hud-score-row"><span>HIGH</span><b data-high>0</b></div>
    <div class="hud-score-row"><span>COINS</span><b class="coin-text" data-coins>0</b></div>
    <div class="hud-score-row"><span>HOSTILES</span><b data-hostiles>0</b></div>
  </section>
  <section class="hud-panel hud-flight">
    <div class="hud-speed" data-speedbox><b data-speed>0</b><span>M/S</span></div>
    <div class="hud-throttle"><div class="hud-throttle-fill" data-throttle></div></div>
    <div class="hud-flight-row"><span>BOOST</span><b data-boost>STANDBY</b></div>
    <div class="hud-flight-row"><span>HANDLING</span><b data-handling>NOMINAL</b></div>
    <div class="hud-flight-row"><span>CAMERA</span><b data-camera>CHASE</b></div>
    <div class="hud-flight-row"><span>WEAPONS</span><b data-weapons>ONLINE</b></div>
  </section>
  <div class="hud-radar-label">TACTICAL</div>
  <div class="hud-warning" data-warning hidden><div class="hud-warning-title">⚠ WARNING</div><div data-warning-text></div></div>
  <div class="hud-center-msg" data-center hidden><div data-center-title></div><div data-center-sub></div></div>
  <div class="hud-level-card" data-card hidden>
    <div class="hud-card-number" data-card-number></div>
    <div class="hud-card-title" data-card-title></div>
    <div class="hud-card-location" data-card-location></div>
    <div class="hud-card-line"></div>
    <div class="hud-card-objective" data-card-objective></div>
  </div>
  <div class="hud-hint" data-hint hidden><span data-hint-keys></span><span data-hint-text></span></div>
  <div class="hud-notify" data-notify></div>
  <div class="hud-fps" data-fps hidden></div>
`;

export class HUD {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game, root, canvas) {
    this.game = game;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.el = document.createElement('div');
    this.el.className = 'hud';
    this.el.hidden = true;
    this.el.innerHTML = HUD_TEMPLATE;
    root.appendChild(this.el);

    const q = (sel) => this.el.querySelector(sel);
    this.dom = {
      bars: {
        hull: q('[data-bar="hull"]'),
        shield: q('[data-bar="shield"]'),
        energy: q('[data-bar="energy"]'),
      },
      vals: { hull: q('[data-val="hull"]'), shield: q('[data-val="shield"]'), energy: q('[data-val="energy"]') },
      shieldState: q('[data-shield-state]'),
      chips: q('.hud-chips'),
      level: q('[data-level]'),
      objective: q('[data-objective]'),
      timer: q('[data-timer]'),
      boss: q('[data-boss]'),
      bossName: q('[data-boss-name]'),
      bossPhase: q('[data-boss-phase]'),
      bossFill: q('.hud-boss-fill'),
      bossLag: q('.hud-boss-lag'),
      score: q('[data-score]'),
      multiplier: q('[data-multiplier]'),
      multTime: q('[data-mult-time]'),
      high: q('[data-high]'),
      coins: q('[data-coins]'),
      hostiles: q('[data-hostiles]'),
      speed: q('[data-speed]'),
      throttle: q('[data-throttle]'),
      boost: q('[data-boost]'),
      handling: q('[data-handling]'),
      speedBox: q('[data-speedbox]'),
      camera: q('[data-camera]'),
      weapons: q('[data-weapons]'),
      warning: q('[data-warning]'),
      warningText: q('[data-warning-text]'),
      center: q('[data-center]'),
      centerTitle: q('[data-center-title]'),
      centerSub: q('[data-center-sub]'),
      card: q('[data-card]'),
      cardNumber: q('[data-card-number]'),
      cardTitle: q('[data-card-title]'),
      cardLocation: q('[data-card-location]'),
      cardObjective: q('[data-card-objective]'),
      hint: q('[data-hint]'),
      hintKeys: q('[data-hint-keys]'),
      hintText: q('[data-hint-text]'),
      notify: q('[data-notify]'),
      fps: q('[data-fps]'),
    };
    this.cache = new Map();
    this.timers = { warning: 0, center: 0, card: 0, hint: 0 };
    this.popups = [];
    this.damageMarks = [];
    this.hitMarkerTime = 0;
    this.bossLag = 1;
    this.bossTargets = [];
    this.visible = false;
    this.notifications = [];
    this.lastNotify = { text: '', time: 0 };
    this.time = 0;
    this.resize();
  }

  // ---------------------------------------------------------------------------
  // Visibility / layout
  // ---------------------------------------------------------------------------

  show() {
    this.visible = true;
    this.el.hidden = false;
    this.canvas.hidden = false;
  }

  hide() {
    this.visible = false;
    this.el.hidden = true;
    this.canvas.hidden = true;
    this.clearCanvas();
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = Math.floor(this.w * this.dpr);
    this.canvas.height = Math.floor(this.h * this.dpr);
    this.canvas.style.width = `${this.w}px`;
    this.canvas.style.height = `${this.h}px`;
  }

  clearCanvas() {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /** Clears every transient element (used on restart / level change). */
  reset() {
    this.popups.length = 0;
    this.damageMarks.length = 0;
    this.notifications.forEach((n) => n.el.remove());
    this.notifications.length = 0;
    this.hideTransient();
    this.bossBar(false);
    this.timers.card = 0;
    this.dom.card.hidden = true;
    this.cache.clear();
  }

  hideTransient() {
    this.timers.warning = this.timers.center = this.timers.hint = 0;
    this.dom.warning.hidden = true;
    this.dom.center.hidden = true;
    this.dom.hint.hidden = true;
  }

  _set(key, el, value) {
    if (this.cache.get(key) === value) return;
    this.cache.set(key, value);
    el.textContent = value;
  }

  _style(key, el, prop, value) {
    const k = `${key}:${prop}`;
    if (this.cache.get(k) === value) return;
    this.cache.set(k, value);
    el.style.setProperty(prop, value);
  }

  _class(key, el, cls, on) {
    const k = `${key}.${cls}`;
    if (this.cache.get(k) === on) return;
    this.cache.set(k, on);
    el.classList.toggle(cls, on);
  }

  // ---------------------------------------------------------------------------
  // Messages
  // ---------------------------------------------------------------------------

  /** Small toast on the right. type: info | warn | danger | good */
  notify(text, type = 'info') {
    const now = performance.now();
    if (text === this.lastNotify.text && now - this.lastNotify.time < 1200) return;
    this.lastNotify = { text, time: now };
    const el = document.createElement('div');
    el.className = `hud-toast hud-toast-${type}`;
    el.textContent = text;
    this.dom.notify.prepend(el);
    this.notifications.unshift({ el, life: 2.8 });
    while (this.notifications.length > 4) this.notifications.pop().el.remove();
  }

  /** Big flashing red banner. */
  warning(text, duration = 2.5) {
    this.dom.warningText.textContent = text;
    this.dom.warning.hidden = false;
    this.dom.warning.classList.remove('hud-anim');
    void this.dom.warning.offsetWidth; // restart the CSS animation
    this.dom.warning.classList.add('hud-anim');
    this.timers.warning = duration;
  }

  centerMessage(title, subtitle = '', duration = 2.5, kind = 'info') {
    this.dom.centerTitle.textContent = title;
    this.dom.centerSub.textContent = subtitle;
    this.dom.center.dataset.kind = kind;
    this.dom.center.hidden = false;
    this.dom.center.classList.remove('hud-anim');
    void this.dom.center.offsetWidth;
    this.dom.center.classList.add('hud-anim');
    this.timers.center = duration;
  }

  /** Title card at the start of a level / sector. label e.g. "LEVEL 2 / 5". */
  levelCard(def, duration = 3.5, label = `LEVEL ${def.number}`) {
    this.el.classList.toggle('is-endless', def.mission === 'endless');
    const d = this.dom;
    d.cardNumber.textContent = label;
    d.cardTitle.textContent = def.name;
    d.cardLocation.textContent = def.location;
    d.cardObjective.textContent = def.briefing;
    d.card.hidden = false;
    d.card.style.setProperty('--card-time', `${duration}s`);
    d.card.classList.remove('hud-anim');
    void d.card.offsetWidth;
    d.card.classList.add('hud-anim');
    this.timers.card = duration;
    this._set('level', d.level, def.mission === 'endless' ? `ENDLESS RUN · ${def.name}` : `LEVEL ${def.number} · ${def.name}`);
  }

  /** Tutorial hint with key caps. */
  hint(keys, text, duration = 4) {
    const d = this.dom;
    d.hintKeys.innerHTML = '';
    if (keys) {
      for (const k of keys) {
        const kbd = document.createElement('kbd');
        kbd.textContent = k;
        d.hintKeys.appendChild(kbd);
      }
    }
    d.hintText.textContent = text;
    d.hint.hidden = false;
    d.hint.classList.remove('hud-anim');
    void d.hint.offsetWidth;
    d.hint.classList.add('hud-anim');
    this.timers.hint = duration;
  }

  /** @param {boolean} animate flash the line (off for countdowns that change every second) */
  setObjective(text, animate = true) {
    this._set('objective', this.dom.objective, text);
    if (!animate) return;
    this.dom.objective.parentElement.classList.remove('hud-anim');
    void this.dom.objective.offsetWidth;
    this.dom.objective.parentElement.classList.add('hud-anim');
  }

  bossBar(show, name = '') {
    this.dom.boss.hidden = !show;
    if (show) {
      this.dom.bossName.textContent = name;
      this.bossLag = 1;
    }
  }

  /** Floating text at a world position (score, EVADED, SHIELDED…). */
  popup(worldPos, text, kind = 'score') {
    if (!this.project(worldPos, _p)) return;
    if (this.popups.length > 24) this.popups.shift();
    this.popups.push({ x: _p.x, y: _p.y, text, kind, life: kind === 'big' ? 1.8 : 1.1, age: 0 });
  }

  hitMarker() {
    this.hitMarkerTime = 0.14;
  }

  /** Directional damage indicator around the crosshair. */
  damageIndicator(sourcePos) {
    const game = this.game;
    const player = game.player.position;
    // direction from the ship to the source in camera space (x right, y up)
    const cam = game.camera.camera;
    _q.copy(sourcePos).applyMatrix4(cam.matrixWorldInverse);
    _p.copy(player).applyMatrix4(cam.matrixWorldInverse);
    const dx = _q.x - _p.x;
    const dy = _q.y - _p.y;
    const dz = _q.z - _p.z;
    // projectiles from straight ahead show at the top
    const angle = Math.atan2(dx, dy + (dz < 0 ? Math.abs(dz) * 0.05 : -Math.abs(dz) * 0.05));
    this.damageMarks.push({ angle, life: 1.2 });
    if (this.damageMarks.length > 8) this.damageMarks.shift();
  }

  // ---------------------------------------------------------------------------
  // Projection helper
  // ---------------------------------------------------------------------------

  /** World → screen (CSS pixels). Returns false if behind the camera. */
  project(world, out) {
    const cam = this.game.camera.camera;
    out.copy(world).applyMatrix4(cam.matrixWorldInverse);
    if (out.z > -0.1) {
      out.set(0, 0, -1);
      return false;
    }
    out.applyMatrix4(cam.projectionMatrix);
    out.x = (out.x * 0.5 + 0.5) * this.w;
    out.y = (-out.y * 0.5 + 0.5) * this.h;
    return true;
  }

  /** Approximate on-screen radius of a sphere of radius r at a world position. */
  projectedRadius(world, r) {
    const cam = this.game.camera.camera;
    _q.copy(world).applyMatrix4(cam.matrixWorldInverse);
    const dist = Math.max(0.5, -_q.z);
    const f = this.h / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2));
    return (r / dist) * f;
  }

  // ---------------------------------------------------------------------------
  // Per-frame update
  // ---------------------------------------------------------------------------

  update(dt) {
    if (!this.visible) return;
    this.time += dt;
    this.updateTimers(dt);
    this.updatePanels(dt);
    this.drawOverlay(dt);
  }

  updateTimers(dt) {
    const t = this.timers;
    const d = this.dom;
    if (t.warning > 0 && (t.warning -= dt) <= 0) d.warning.hidden = true;
    if (t.center > 0 && (t.center -= dt) <= 0) d.center.hidden = true;
    if (t.card > 0 && (t.card -= dt) <= 0) d.card.hidden = true;
    if (t.hint > 0 && (t.hint -= dt) <= 0) d.hint.hidden = true;
    for (let i = this.notifications.length - 1; i >= 0; i--) {
      const n = this.notifications[i];
      n.life -= dt;
      if (n.life < 0.4) n.el.classList.add('hud-toast-out');
      if (n.life <= 0) {
        n.el.remove();
        this.notifications.splice(i, 1);
      }
    }
  }

  updatePanels(dt) {
    const game = this.game;
    const d = this.dom;
    const p = game.player;
    const score = game.score;

    // ---- ship status bars ---------------------------------------------------------
    for (const key of ['hull', 'shield', 'energy']) {
      const max = key === 'energy' ? 100 : p.loadout[key];
      const v = clamp(p[key], 0, max);
      const bar = d.bars[key];
      this._style(key, bar, '--fill', (v / max).toFixed(3));
      this._set(`v-${key}`, d.vals[key], String(Math.ceil(v)));
      this._class(key, bar, 'is-low', v < max * 0.3);
      this._class(key, bar, 'is-critical', v < max * 0.15);
    }
    this._class('shieldActive', d.bars.shield, 'is-active', p.shielded);
    const shieldState = p.shieldBoostTime > 0 ? 'BOOST' : p.shieldActive ? 'ACTIVE' : p.shield >= 15 ? 'READY' : 'CHARGING';
    this._set('shieldState', d.shieldState, p.reinforced ? 'REINFORCED' : shieldState);

    // ---- power-up chips ---------------------------------------------------------------
    const active = p.abilityTime > 0;
    const charge = p.abilityCooldown > 0 ? `${Math.ceil(p.abilityCooldown)}s` : 'READY';
    const status = active ? `ACTIVE ${p.abilityTime.toFixed(1)}s` : charge;
    let chips = this._chip(active ? 'repair' : 'energy', `[F] ${p.loadout.ship.ability.toUpperCase()} · ${status}`);
    if (!game.level.isEndless && game.level.def.mission !== 'boss') {
      chips += this._chip('core', `${p.loadout.credits(score.score)} CR`);
    }
    if (game.level.isEndless) {
      const course = game.course;
      if (course.rushTime > 0) chips += this._chip('core', `SHARD RUSH ${course.rushTime.toFixed(1)}s`);
      else if (course.shardChain > 0) chips += this._chip('core', `SHARDS ${course.shardChain}/${RUSH_CHAIN}`);
    }
    if (p.rapidFireTime > 0) chips += this._chip('rapid', `RAPID FIRE ${p.rapidFireTime.toFixed(1)}s`);
    if (p.shieldBoostTime > 0) chips += this._chip('shield', `SHIELD BOOST ${p.shieldBoostTime.toFixed(1)}s`);
    if (score.multiplierTime > 0) chips += this._chip('multiplier', `SCORE ×2 ${score.multiplierTime.toFixed(1)}s`);
    if (this.cache.get('chips') !== chips) {
      this.cache.set('chips', chips);
      d.chips.innerHTML = chips;
    }

    // ---- mission panel ---------------------------------------------------------------------
    const level = game.level;
    const remaining = level.timeRemaining;
    const timerText = level.hudTimer ?? (remaining === null ? `T+ ${formatTime(level.time)}` : formatTime(remaining));
    this._set('timer', d.timer, timerText);
    this._class('timer', d.timer, 'is-low', remaining !== null && remaining <= 10 && level.phase === 'play');

    const boss = game.boss;
    if (!d.boss.hidden) {
      const f = boss.healthFraction;
      this.bossLag = Math.max(f, damp(this.bossLag, f, 2.5, dt));
      this._style('bossFill', d.bossFill, 'transform', `scaleX(${f.toFixed(4)})`);
      this._style('bossLag', d.bossLag, 'transform', `scaleX(${this.bossLag.toFixed(4)})`);
      this._set('bossPhase', d.bossPhase, `PHASE ${boss.currentPhase} / 3`);
    }

    // ---- score panel --------------------------------------------------------------------
    this._set('score', d.score, String(score.score).padStart(7, '0'));
    this._set('high', d.high, String(score.highScore));
    if (this.cache.get('coinBalance') !== score.coins) {
      this.cache.set('coinBalance', score.coins);
      d.coins.textContent = formatCoins(score.coins);
    }
    this._set('hostiles', d.hostiles, String(game.enemies.count + (boss.active && boss.state !== 'dying' ? 1 : 0)));
    const mult = score.multiplierTime > 0;
    if (d.multiplier.hidden === mult) d.multiplier.hidden = !mult;
    if (mult) this._set('multTime', d.multTime, `${Math.ceil(score.multiplierTime)}s`);

    // ---- flight panel -------------------------------------------------------------------------
    // Warm the speed readout as the ship approaches maximum cruise speed.
    const stress = level.speedStress;
    this._set('speed', d.speed, String(Math.round(game.worldSpeed * 24)));
    this._class('speedFast', d.speedBox, 'is-fast', stress >= 0.5 && stress < 0.98);
    this._class('speedMax', d.speedBox, 'is-max', stress >= 0.98);
    this._style('throttle', d.throttle, 'transform', `scaleX(${clamp(0.3 + stress * 0.35 + p.boostAmount * 0.6, 0, 1).toFixed(3)})`);
    const handling = level.isEndless ? 'STABLE' : 'NOMINAL';
    this._set('handling', d.handling, handling);
    this._set('boost', d.boost, p.boosting ? 'ENGAGED' : p.energy > 8 ? 'READY' : 'NO ENERGY');
    this._set('camera', d.camera, game.camera.modeName);
    this._set('weapons', d.weapons, p.rapidFireTime > 0 ? 'OVERDRIVE' : p.energy < 1.2 ? 'RECHARGING' : 'ONLINE');

    // ---- FPS ------------------------------------------------------------------------------
    const showFps = game.settings.get('showFps');
    if (d.fps.hidden === showFps) d.fps.hidden = !showFps;
    if (showFps) this._set('fps', d.fps, `${Math.round(game.fps)} FPS · ${game.renderer.renderer.info.render.calls} DRAWS`);
  }

  _chip(type, text) {
    return `<span class="hud-chip" style="--chip:${POWERUP_TYPES[type].css}">${text}</span>`;
  }

  // ---------------------------------------------------------------------------
  // Canvas overlay
  // ---------------------------------------------------------------------------

  drawOverlay(dt) {
    const ctx = this.ctx;
    const game = this.game;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (game.camera.mode === 1) this.drawCockpitFrame(ctx);

    const playing = game.player.alive && game.state === 'PLAYING';
    if (playing) {
      this.drawEnemyMarkers(ctx);
      this.drawBossMarkers(ctx);
      this.drawPortalMarker(ctx);
      this.drawCourseMarkers(ctx);
      if (game.level.isEndless) this.drawRockWarning(ctx);
      this.drawCrosshair(ctx, dt);
    }
    this.drawDamageMarks(ctx, dt);
    this.drawPopups(ctx, dt);
    this.drawRadar(ctx);
  }

  /** Mark only the nearest rock on the current flight line. */
  drawRockWarning(ctx) {
    const game = this.game;
    const p = game.player.position;
    let nearest = null;
    let time = 3;
    game.asteroids.forEachCollidable(a => {
      const t = (p.z - a.position.z) / (game.worldSpeed * a.scroll + a.velocity.z);
      if (t <= 0 || t >= time) return;
      const dx = a.position.x + a.velocity.x * t - p.x;
      const dy = a.position.y + a.velocity.y * t - p.y;
      if (dx * dx + dy * dy > (a.radius + 1.5) ** 2) return;
      nearest = a;
      time = t;
    });
    if (!nearest || !this.project(nearest.position, _p)) return;
    const r = clamp(this.projectedRadius(nearest.position, nearest.radius) + 6, 18, 145);
    ctx.save();
    ctx.strokeStyle = '#f6a36a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const side of [-1, 1]) {
      const x = _p.x + side * r;
      ctx.moveTo(x - side * 6, _p.y - 11);
      ctx.lineTo(x, _p.y - 5);
      ctx.lineTo(x, _p.y + 5);
      ctx.lineTo(x - side * 6, _p.y + 11);
    }
    ctx.stroke();
    ctx.restore();
  }

  drawCrosshair(ctx, dt) {
    const game = this.game;
    game.getAimTarget(_aim);
    if (!this.project(_aim, _p)) return;
    const x = _p.x;
    const y = _p.y;
    const locked = !!game.aimLock;
    const col = locked ? COLORS.red : COLORS.cyan;
    const spin = this.time * 0.8;
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = col;
    ctx.shadowColor = col;
    ctx.shadowBlur = 8;
    ctx.lineWidth = 1.5;
    // outer broken ring
    const r = locked ? 17 : 20;
    for (let i = 0; i < 4; i++) {
      const a = spin * (locked ? 2 : 0.4) + (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(0, 0, r, a + 0.25, a + Math.PI / 2 - 0.25);
      ctx.stroke();
    }
    // ticks
    ctx.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(dx * 7, dy * 7);
      ctx.lineTo(dx * 12, dy * 12);
    }
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(0, 0, 1.6, 0, Math.PI * 2);
    ctx.fill();
    // hit marker
    if (this.hitMarkerTime > 0) {
      this.hitMarkerTime -= dt;
      ctx.strokeStyle = COLORS.white;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        ctx.moveTo(dx * 6, dy * 6);
        ctx.lineTo(dx * 13, dy * 13);
      }
      ctx.stroke();
    }
    ctx.restore();

    // lock indicator on the target itself
    if (locked && this.project(game.aimLock, _q)) {
      ctx.save();
      ctx.translate(_q.x, _q.y);
      ctx.rotate(Math.PI / 4);
      ctx.strokeStyle = COLORS.red;
      ctx.lineWidth = 1.5;
      const s = 9 + Math.sin(this.time * 10) * 1.5;
      ctx.strokeRect(-s, -s, s * 2, s * 2);
      ctx.restore();
    }
  }

  drawEnemyMarkers(ctx) {
    const game = this.game;
    ctx.save();
    ctx.font = '600 10px "Share Tech Mono", monospace';
    ctx.textAlign = 'center';
    for (const e of game.enemies.active) {
      const onScreen = this.project(e.position, _p);
      const inView = onScreen && _p.x > 0 && _p.x < this.w && _p.y > 0 && _p.y < this.h;
      if (!inView) {
        this.drawOffscreenArrow(ctx, e.position, COLORS.red);
        continue;
      }
      if (e.position.z < -330) continue; // too far: only the radar shows it
      const r = clamp(this.projectedRadius(e.position, e.radius) * 1.15, 10, 90);
      const col = e.type === 'gunship' ? COLORS.orange : COLORS.red;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.4;
      ctx.globalAlpha = 0.9;
      const c = Math.max(4, r * 0.35);
      ctx.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const bx = _p.x + sx * r;
        const by = _p.y + sy * r;
        ctx.moveTo(bx, by - sy * c);
        ctx.lineTo(bx, by);
        ctx.lineTo(bx - sx * c, by);
      }
      ctx.stroke();
      // health bar once damaged
      const hpf = e.hp / e.def.hp;
      if (hpf < 0.999) {
        const w = Math.max(24, r * 1.6);
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(_p.x - w / 2, _p.y + r + 5, w, 3);
        ctx.fillStyle = col;
        ctx.fillRect(_p.x - w / 2, _p.y + r + 5, w * clamp(hpf, 0, 1), 3);
      }
      if (e.type !== 'scout') {
        ctx.fillStyle = col;
        ctx.globalAlpha = 0.75;
        ctx.fillText(e.type === 'gunship' ? 'GUNSHIP' : 'FIGHTER', _p.x, _p.y - r - 6);
      }
    }
    ctx.restore();
  }

  drawOffscreenArrow(ctx, world, color) {
    const cam = this.game.camera.camera;
    _q.copy(world).applyMatrix4(cam.matrixWorldInverse);
    let dx = _q.x;
    let dy = -_q.y;
    if (_q.z > 0) {
      dx = -dx;
      dy = -dy;
    }
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const cx = this.w / 2;
    const cy = this.h / 2;
    const margin = 46;
    const sx = (cx - margin) / Math.max(0.0001, Math.abs(dx));
    const sy = (cy - margin) / Math.max(0.0001, Math.abs(dy));
    const s = Math.min(sx, sy);
    const x = cx + dx * s;
    const y = cy + dy * s;
    const a = Math.atan2(dy, dx);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.6 + 0.3 * Math.sin(this.time * 6);
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-6, -7);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-6, 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawBossMarkers(ctx) {
    const boss = this.game.boss;
    if (!boss.active) return;
    const targets = boss.getTargets(this.bossTargets);
    ctx.save();
    ctx.font = '600 10px "Share Tech Mono", monospace';
    ctx.textAlign = 'center';
    for (const t of targets) {
      if (!this.project(t.position, _p)) continue;
      const r = clamp(this.projectedRadius(t.position, t.radius), 12, 120);
      const col = t.vulnerable ? COLORS.orange : COLORS.cyan;
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineWidth = t.vulnerable ? 1.8 : 1;
      ctx.globalAlpha = t.vulnerable ? 0.75 + 0.25 * Math.sin(this.time * 8) : 0.45;
      ctx.setLineDash(t.vulnerable ? [] : [4, 5]);
      ctx.beginPath();
      ctx.arc(_p.x, _p.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      if (t.vulnerable) {
        ctx.beginPath();
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2 + this.time * 1.5;
          ctx.moveTo(_p.x + Math.cos(a) * (r + 3), _p.y + Math.sin(a) * (r + 3));
          ctx.lineTo(_p.x + Math.cos(a) * (r + 10), _p.y + Math.sin(a) * (r + 10));
        }
        ctx.stroke();
        const w = Math.max(40, r * 1.4);
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.fillRect(_p.x - w / 2, _p.y + r + 8, w, 4);
        ctx.fillStyle = col;
        ctx.fillRect(_p.x - w / 2, _p.y + r + 8, w * clamp(t.hp, 0, 1), 4);
      }
      ctx.globalAlpha = t.vulnerable ? 0.95 : 0.55;
      ctx.fillStyle = col;
      ctx.fillText(t.vulnerable ? t.label : `${t.label} · SHIELDED`, _p.x, _p.y - r - 8);
    }
    ctx.restore();
  }

  drawPortalMarker(ctx) {
    const portal = this.game.environment.portal;
    if (!portal.group.visible || this.game.level.phase !== 'portal') return;
    if (!this.project(portal.group.position, _p)) return;
    const dist = Math.max(0, -portal.group.position.z);
    ctx.save();
    ctx.strokeStyle = COLORS.cyan;
    ctx.fillStyle = COLORS.cyan;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = 1.2;
    ctx.font = '600 11px "Share Tech Mono", monospace';
    ctx.textAlign = 'center';
    const r = 26 + Math.sin(this.time * 4) * 3;
    ctx.beginPath();
    ctx.moveTo(_p.x, _p.y - r);
    ctx.lineTo(_p.x + r, _p.y);
    ctx.lineTo(_p.x, _p.y + r);
    ctx.lineTo(_p.x - r, _p.y);
    ctx.closePath();
    ctx.stroke();
    ctx.fillText(`PORTAL ${Math.round(dist * 10)} M`, _p.x, _p.y - r - 8);
    ctx.restore();
  }

  /** Next nav gate (ring + distance) and data cores (diamond), with off-screen arrows. */
  drawCourseMarkers(ctx) {
    const game = this.game;
    ctx.save();
    ctx.font = '600 10px "Share Tech Mono", monospace';
    ctx.textAlign = 'center';
    const next = game.course.nextGate();
    for (const gate of [next, next?.partner]) {
      if (!gate) continue;
      const color = gate.reward?.color ?? COLORS.green;
      const onScreen = this.project(gate.position, _p) && _p.x > 0 && _p.x < this.w && _p.y > 0 && _p.y < this.h;
      if (!onScreen) {
        this.drawOffscreenArrow(ctx, gate.position, color);
      } else {
        const r = clamp(this.projectedRadius(gate.position, COURSE_LAYOUT.gateRadius) * 1.12, 12, 220);
        const near = gate.position.z > -160;
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = near ? 1.8 : 1.2;
        ctx.globalAlpha = near ? 0.85 : 0.55;
        ctx.setLineDash([6, 6]);
        ctx.lineDashOffset = -this.time * 20;
        ctx.beginPath();
        ctx.arc(_p.x, _p.y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        const label = gate.arc ? `ARC ${gate.arcIndex}/3` : gate.reward?.label ?? `GATE ${Math.round(-gate.position.z * 24)} M`;
        const below = gate.partner && gate.position.x > 0;
        const y = below ? _p.y + r + 15 : _p.y - r - 7;
        if (gate.reward) {
          ctx.globalAlpha = 1;
          ctx.fillStyle = 'rgba(3, 8, 18, 0.85)';
          ctx.fillRect(_p.x - 36, y - 11, 72, 15);
          ctx.fillStyle = color;
        }
        ctx.fillText(label, _p.x, y);
      }
    }
    for (const p of game.powerups.items) {
      if (!p.active || p.type !== 'core') continue;
      const onScreen = this.project(p.position, _p) && _p.x > 0 && _p.x < this.w && _p.y > 0 && _p.y < this.h;
      if (!onScreen) {
        this.drawOffscreenArrow(ctx, p.position, '#ffd76a');
        continue;
      }
      const r = 16 + Math.sin(this.time * 5) * 3;
      ctx.strokeStyle = '#ffd76a';
      ctx.fillStyle = '#ffd76a';
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(_p.x, _p.y - r);
      ctx.lineTo(_p.x + r, _p.y);
      ctx.lineTo(_p.x, _p.y + r);
      ctx.lineTo(_p.x - r, _p.y);
      ctx.closePath();
      ctx.stroke();
      ctx.fillText(`DATA CORE ${Math.round(Math.max(0, -p.position.z) * 10)} M`, _p.x, _p.y - r - 7);
    }
    this.drawShootTargets(ctx);
    ctx.restore();
  }

  /** Blast-door locks and blockade ships: targeting brackets, hit points and a call to action. */
  drawShootTargets(ctx) {
    const course = this.game.course;
    if (!course.targets.length) return;
    const pulse = 0.75 + 0.25 * Math.sin(this.time * 9);
    for (const t of course.targets) {
      const w = t.world;
      const lock = t.kind === 'lock';
      // far away, a door only gets its caption (its locks would overlap)
      if (w.z < (lock ? -230 : -430) || !this.project(w, _p)) continue;
      const col = lock ? COLORS.orange : COLORS.red;
      const r = clamp(this.projectedRadius(w, t.radius) * 1.3, 9, 130);
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.globalAlpha = pulse;
      ctx.lineWidth = 1.6;
      // diamond corner brackets that close in as the target gets near
      const c = Math.max(4, r * 0.45);
      ctx.beginPath();
      for (const [sx, sy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
        const bx = _p.x + sx * r;
        const by = _p.y + sy * r;
        const ax = sy !== 0 ? 1 : 0;
        const ay = sx !== 0 ? 1 : 0;
        ctx.moveTo(bx - ax * c * 0.5 - sx * c * 0.5, by - ay * c * 0.5 - sy * c * 0.5);
        ctx.lineTo(bx, by);
        ctx.lineTo(bx + ax * c * 0.5 - sx * c * 0.5, by + ay * c * 0.5 - sy * c * 0.5);
      }
      ctx.stroke();
      // hit points
      const bw = Math.max(26, r * 1.5);
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
      ctx.fillRect(_p.x - bw / 2, _p.y + r + 6, bw, 3);
      ctx.fillStyle = col;
      ctx.fillRect(_p.x - bw / 2, _p.y + r + 6, bw * clamp(t.hp / t.maxHp, 0, 1), 3);
      if (!lock) {
        ctx.fillText(`BLOCKADE · DESTROY TO PASS  ${Math.round(-w.z * 10)} M`, _p.x, _p.y - r - 8);
      }
    }
    // one caption per locked door, above its top lock
    for (const d of course.doors) {
      if (!d.active || d.state !== 'locked' || d.position.z < -430) continue;
      let top = null;
      for (const l of d.locks) if (l.alive && (!top || l.world.y > top.world.y)) top = l;
      if (!top || !this.project(top.world, _p)) continue;
      const r = clamp(this.projectedRadius(top.world, top.radius) * 1.3, 9, 130);
      const left = d.locks.reduce((n, l) => n + (l.alive ? 1 : 0), 0);
      ctx.globalAlpha = pulse;
      ctx.fillStyle = COLORS.orange;
      ctx.fillText(
        `BLAST DOOR · SHOOT ${left > 1 ? `${left} LOCKS` : 'THE LOCK'}  ${Math.round(-d.position.z * 10)} M`,
        _p.x,
        _p.y - r - 8,
      );
    }
    ctx.globalAlpha = 1;
  }

  drawDamageMarks(ctx, dt) {
    if (!this.damageMarks.length) return;
    const cx = this.w / 2;
    const cy = this.h / 2;
    const R = Math.min(this.w, this.h) * 0.22;
    ctx.save();
    for (let i = this.damageMarks.length - 1; i >= 0; i--) {
      const m = this.damageMarks[i];
      m.life -= dt;
      if (m.life <= 0) {
        this.damageMarks.splice(i, 1);
        continue;
      }
      const a = m.angle - Math.PI / 2;
      ctx.strokeStyle = COLORS.red;
      ctx.shadowColor = COLORS.red;
      ctx.shadowBlur = 14;
      ctx.globalAlpha = clamp(m.life / 1.2, 0, 1) * 0.9;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(cx, cy, R, a - 0.22, a + 0.22);
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy, R + 9, a - 0.12, a + 0.12);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawPopups(ctx, dt) {
    if (!this.popups.length) return;
    ctx.save();
    ctx.textAlign = 'center';
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.popups.splice(i, 1);
        continue;
      }
      const k = p.age / p.life;
      const y = p.y - 28 * Math.sqrt(k) - (p.kind === 'big' ? 10 : 0);
      let col = COLORS.white;
      let size = 13;
      if (p.kind === 'score') col = '#ffe27a';
      else if (p.kind === 'evade') col = COLORS.cyan;
      else if (p.kind === 'shield') col = '#7fb2ff';
      else if (p.kind === 'big') {
        col = COLORS.orange;
        size = 17;
      } else if (p.kind === 'power') col = p.color ?? COLORS.green;
      ctx.font = `700 ${size}px Rajdhani, sans-serif`;
      ctx.globalAlpha = k < 0.1 ? k * 10 : 1 - Math.max(0, (k - 0.6) / 0.4);
      ctx.fillStyle = col;
      ctx.shadowColor = col;
      ctx.shadowBlur = 8;
      ctx.fillText(p.text, p.x, y);
    }
    ctx.restore();
  }

  /** Top-down tactical display: x across, z (depth) upwards. */
  drawRadar(ctx) {
    const game = this.game;
    const W = 190;
    const H = 136;
    const x0 = 22;
    const y0 = this.h - H - 24;
    const rangeX = 70;
    const near = 25;
    const far = -470;
    const mapX = (x) => x0 + W / 2 + (clamp(x, -rangeX, rangeX) / rangeX) * (W / 2 - 6);
    const mapZ = (z) => y0 + H - 8 - ((near - clamp(z, far, near)) / (near - far)) * (H - 16);

    ctx.save();
    ctx.fillStyle = 'rgba(3, 10, 22, 0.55)';
    ctx.strokeStyle = 'rgba(95, 243, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0 + 10, y0);
    ctx.lineTo(x0 + W, y0);
    ctx.lineTo(x0 + W, y0 + H - 10);
    ctx.lineTo(x0 + W - 10, y0 + H);
    ctx.lineTo(x0, y0 + H);
    ctx.lineTo(x0, y0 + 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // grid + range rings
    ctx.strokeStyle = 'rgba(95, 243, 255, 0.1)';
    ctx.beginPath();
    for (let i = 1; i < 4; i++) {
      const y = y0 + (H * i) / 4;
      ctx.moveTo(x0 + 4, y);
      ctx.lineTo(x0 + W - 4, y);
    }
    ctx.moveTo(x0 + W / 2, y0 + 4);
    ctx.lineTo(x0 + W / 2, y0 + H - 4);
    ctx.stroke();
    // play-area bounds
    ctx.strokeStyle = 'rgba(95, 243, 255, 0.22)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(mapX(-16), y0 + 4);
    ctx.lineTo(mapX(-16), y0 + H - 4);
    ctx.moveTo(mapX(16), y0 + 4);
    ctx.lineTo(mapX(16), y0 + H - 4);
    ctx.stroke();
    ctx.setLineDash([]);

    // sweep
    const sweep = (this.time * 0.6) % 1;
    const sy = y0 + H - sweep * H;
    const grad = ctx.createLinearGradient(0, sy, 0, sy + 22);
    grad.addColorStop(0, 'rgba(95, 243, 255, 0.18)');
    grad.addColorStop(1, 'rgba(95, 243, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x0 + 1, sy, W - 2, Math.min(22, y0 + H - sy));

    ctx.beginPath();
    ctx.rect(x0 + 1, y0 + 1, W - 2, H - 2);
    ctx.clip();

    // asteroids
    ctx.fillStyle = 'rgba(190, 200, 215, 0.55)';
    game.asteroids.forEachCollidable((a) => {
      if (a.position.z < far || a.position.z > near) return;
      const r = clamp(a.radius * 0.5, 1, 3.5);
      ctx.fillRect(mapX(a.position.x) - r / 2, mapZ(a.position.z) - r / 2, r, r);
    });
    // obstacle course: gates (green), barriers (red, with their opening), fences, mines
    const course = game.course;
    const L = COURSE_LAYOUT;
    ctx.lineWidth = 2;
    for (const g of course.gates) {
      if (!g.active || g.position.z < far || g.position.z > near) continue;
      ctx.strokeStyle = g.resolved ? 'rgba(77, 255, 154, 0.3)' : g.reward?.color ?? COLORS.green;
      const y = mapZ(g.position.z);
      ctx.beginPath();
      ctx.moveTo(mapX(g.position.x - L.gateRadius), y);
      ctx.lineTo(mapX(g.position.x + L.gateRadius), y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255, 59, 78, 0.85)';
    for (const b of course.barriers) {
      if (!b.active || b.position.z < far || b.position.z > near) continue;
      const y = mapZ(b.position.z);
      ctx.beginPath();
      ctx.moveTo(mapX(-L.wallX), y);
      ctx.lineTo(mapX(b.gap.x - b.gap.hw), y);
      ctx.moveTo(mapX(b.gap.x + b.gap.hw), y);
      ctx.lineTo(mapX(L.wallX), y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255, 179, 71, 0.8)';
    ctx.setLineDash([3, 3]);
    for (const f of course.fences) {
      if (!f.active || f.position.z < far || f.position.z > near) continue;
      const y = mapZ(f.position.z);
      ctx.beginPath();
      ctx.moveTo(mapX(-L.wallX), y);
      ctx.lineTo(mapX(L.wallX), y);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255, 106, 213, 0.8)';
    for (const r of course.rotors) {
      if (!r.active || r.position.z < far || r.position.z > near) continue;
      const y = mapZ(r.position.z);
      ctx.beginPath();
      ctx.moveTo(mapX(-L.wallX), y);
      ctx.lineTo(mapX(L.wallX), y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    // blast doors: solid while locked, split once blown open
    ctx.lineWidth = 3;
    ctx.strokeStyle = COLORS.orange;
    for (const d of course.doors) {
      if (!d.active || d.position.z < far || d.position.z > near) continue;
      const y = mapZ(d.position.z);
      const half = d.openHalf;
      ctx.beginPath();
      ctx.moveTo(mapX(-L.wallX), y);
      ctx.lineTo(mapX(d.seamX - half), y);
      ctx.moveTo(mapX(d.seamX + half), y);
      ctx.lineTo(mapX(L.wallX), y);
      ctx.stroke();
    }
    ctx.lineWidth = 2;
    // blockade ships sit in their barrier's opening
    ctx.fillStyle = COLORS.red;
    for (const w of course.wardens) {
      if (!w.active || w.position.z < far || w.position.z > near) continue;
      ctx.fillRect(mapX(w.position.x) - 4, mapZ(w.position.z) - 3, 8, 6);
    }
    for (const m of course.mines) {
      if (!m.active || m.position.z < far || m.position.z > near) continue;
      ctx.fillStyle = m.state === 'armed' ? COLORS.red : COLORS.orange;
      ctx.beginPath();
      ctx.arc(mapX(m.position.x), mapZ(m.position.z), 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.lineWidth = 1;

    // power-ups
    for (const p of game.powerups.items) {
      if (!p.active) continue;
      ctx.fillStyle = POWERUP_TYPES[p.type].css;
      ctx.beginPath();
      ctx.arc(mapX(p.position.x), mapZ(p.position.z), 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    // enemies with altitude stems
    for (const e of game.enemies.active) {
      const x = mapX(e.position.x);
      const y = mapZ(e.position.z);
      const s = e.type === 'gunship' ? 5 : e.type === 'fighter' ? 4 : 3;
      ctx.strokeStyle = 'rgba(255, 59, 78, 0.5)';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - clamp(e.position.y * 0.5, -10, 10));
      ctx.stroke();
      ctx.fillStyle = e.type === 'gunship' ? COLORS.orange : COLORS.red;
      ctx.beginPath();
      ctx.moveTo(x, y - s);
      ctx.lineTo(x + s, y);
      ctx.lineTo(x, y + s);
      ctx.lineTo(x - s, y);
      ctx.closePath();
      ctx.fill();
    }
    // hostile projectiles (small red specks)
    ctx.fillStyle = 'rgba(255, 90, 90, 0.8)';
    for (const kind of ['orb', 'torpedo']) {
      game.projectiles.forEach(kind, (r) => {
        if (r.z > far && r.z < near) ctx.fillRect(mapX(r.x) - 1, mapZ(r.z) - 1, 2, 2);
      });
    }
    // boss
    const boss = game.boss;
    if (boss.active) {
      const x = mapX(boss.position.x);
      const y = mapZ(boss.position.z);
      ctx.fillStyle = 'rgba(255, 59, 78, 0.35)';
      ctx.strokeStyle = COLORS.red;
      ctx.beginPath();
      ctx.ellipse(x, y, (30 / rangeX) * (W / 2), 10, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // portal
    const portal = game.environment.portal;
    if (portal.group.visible) {
      const pz = portal.group.position.z;
      const y = pz < far ? y0 + 6 : mapZ(pz);
      ctx.strokeStyle = COLORS.cyan;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(mapX(portal.group.position.x), y, (30 / rangeX) * (W / 2), 3, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // player
    const pp = game.player.position;
    const px = mapX(pp.x);
    const py = mapZ(pp.z);
    ctx.fillStyle = COLORS.cyan;
    ctx.beginPath();
    ctx.moveTo(px, py - 6);
    ctx.lineTo(px + 4.5, py + 4);
    ctx.lineTo(px, py + 2);
    ctx.lineTo(px - 4.5, py + 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawCockpitFrame(ctx) {
    const w = this.w;
    const h = this.h;
    ctx.save();
    const grad = ctx.createLinearGradient(0, h * 0.75, 0, h);
    grad.addColorStop(0, 'rgba(4, 8, 14, 0)');
    grad.addColorStop(1, 'rgba(4, 8, 14, 0.85)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, h * 0.75, w, h * 0.25);
    ctx.fillStyle = 'rgba(8, 12, 18, 0.92)';
    ctx.beginPath();
    // canopy struts
    ctx.moveTo(0, h * 0.12);
    ctx.lineTo(w * 0.09, 0);
    ctx.lineTo(w * 0.13, 0);
    ctx.lineTo(w * 0.035, h * 0.9);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.moveTo(w, h * 0.12);
    ctx.lineTo(w * 0.91, 0);
    ctx.lineTo(w * 0.87, 0);
    ctx.lineTo(w * 0.965, h * 0.9);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(0, 0, w, h * 0.028);
    // edge highlights
    ctx.strokeStyle = 'rgba(95, 243, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w * 0.13, 0);
    ctx.lineTo(w * 0.035, h * 0.9);
    ctx.moveTo(w * 0.87, 0);
    ctx.lineTo(w * 0.965, h * 0.9);
    ctx.moveTo(0, h * 0.028);
    ctx.lineTo(w, h * 0.028);
    ctx.stroke();
    // glass reflection streaks
    ctx.strokeStyle = 'rgba(180, 220, 255, 0.04)';
    ctx.lineWidth = 40;
    ctx.beginPath();
    ctx.moveTo(w * 0.2, h * 0.05);
    ctx.lineTo(w * 0.35, h * 0.6);
    ctx.stroke();
    ctx.restore();
  }
}
