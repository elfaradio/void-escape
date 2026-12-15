/**
 * Menu
 * ---------------------------------------------------------------------------
 * All full-screen UI built with HTML/CSS on top of the WebGL canvas:
 * main menu, mission briefing, endless-run briefing, how to play, settings,
 * high score, credits, pause, game over and victory screens.
 *
 * Keyboard navigation: ↑/↓ (or W/S) move the focus, Enter/Space activate,
 * Escape goes back. Mouse hover and click work as usual.
 */
import { formatTime } from '../utils/MathUtils.js';
import { DIFFICULTY_PRESETS, QUALITY_PRESETS } from '../core/Settings.js';
import { POWERUP_TYPES } from '../entities/PowerUp.js';
import { LEVELS } from '../systems/LevelManager.js';
import { COINS, formatCoins, SCORE_VALUES } from '../systems/ScoreManager.js';
import { SHIPS, UPGRADES, COSTS, POINTS_PER_CREDIT } from '../systems/Loadout.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const CONTROLS = [
  ['W / ↑', 'Climb'],
  ['S / ↓', 'Dive'],
  ['A / ←', 'Strafe left'],
  ['D / →', 'Strafe right'],
  ['SPACE', 'Fire lasers (hold for auto-fire)'],
  ['SHIFT', 'Boost (drains energy)'],
  ['Q / E', 'Barrel roll left / right — evades bolts'],
  ['R', 'Toggle energy shield'],
  ['F', 'Activate your ship ability'],
  ['C', 'Cycle camera: chase · cockpit · cinematic'],
  ['ESC / P', 'Pause / resume'],
  ['M', 'Mute sound'],
];

const SCREENS = {
  main: () => /* html */ `
    <div class="menu-main">
      <div class="menu-brand">
        <div class="menu-overline">YEAR 2187 · ARES FLEET — LAST SURVIVOR</div>
        <h1 class="menu-title" data-text="VOID ESCAPE">VOID ESCAPE</h1>
        <div class="menu-tagline">One pilot. One ship. One way out.</div>
      </div>
      <nav class="menu-buttons">
        <button data-action="briefing" class="btn btn-primary"><span>START CAMPAIGN</span></button>
        <button data-action="endless-brief" class="btn"><span>ENDLESS RUN</span></button>
        <button data-action="howto" class="btn"><span>HOW TO PLAY</span></button>
        <button data-action="settings" class="btn"><span>SETTINGS</span></button>
        <button data-action="highscore" class="btn"><span>HIGH SCORE</span></button>
        <button data-action="credits" class="btn"><span>CREDITS</span></button>
      </nav>
      <div class="menu-footer">
        <span>↑ ↓ NAVIGATE · ENTER SELECT</span>
        <span data-best></span>
      </div>
    </div>`,

  briefing: () => /* html */ `
    <div class="panel panel-wide">
      <header class="panel-head"><span class="panel-tag">CLASSIFIED // FLEET COMMAND</span><h2>MISSION BRIEFING</h2></header>
      <div class="briefing-text">
        <p>The Ares Fleet is gone. The Hegemony ambushed us at Kepler-442 and burned every carrier in the line.
        You are the last pilot still flying.</p>
        <p>A dormant hyperspace gate lies beyond the Tharsis dark system. Reach it, and you can still warn Earth.
        Between you and the gate: a shattered asteroid belt, an obstacle range in a glacial rift, the patrol zone
        around the ruined station Erebus, a minefield full of the fleet's lost data cores, and the dreadnought that
        destroyed the fleet.</p>
      </div>
      <ol class="briefing-levels">
        ${LEVELS.map(
          (l) => `<li><span class="lvl-num">0${l.number}</span><div><b>${l.name}</b><small>${l.location}</small><p>${l.briefing}</p></div></li>`,
        ).join('')}
      </ol>
      <div class="panel-actions">
        <button data-action="hangar" class="btn btn-primary"><span>SELECT SHIP</span></button>
        <button data-action="back" class="btn"><span>BACK</span></button>
      </div>
    </div>`,

  endless: () => /* html */ `
    <div class="panel">
      <header class="panel-head"><span class="panel-tag">SIMULATOR // NO RETURN</span><h2>ENDLESS RUN</h2></header>
      <div class="briefing-text">
        <p><b>Dodge or shoot incoming asteroids.</b> Impacts damage your hull. At zero hull, your run ends.</p>
        <p>Follow the gold trail through three violet rings to complete a <b>Comet Arc</b>
        for <b class="coin-text">${formatCoins(COINS.arc)} coins</b>. Missed rings cost no hull.</p>
        <p>At paired gates, choose gold for <b class="coin-text">${formatCoins(COINS.gate)} coins</b>
        or blue for <b>20 hull and a fresh ability</b>.</p>
        <p>Each shard earns ${formatCoins(COINS.shard)} coins. Chain six for 8 seconds of magnetic pickups and double points.</p>
        <p>Complete each sector’s bonus goal for ${formatCoins(COINS.goal)} coins. Watch for mines, enemy patrols from sector 2 and rotating beams from sector 3.</p>
      </div>
      <div class="endless-best" data-endless-best></div>
      <div class="panel-actions">
        <button data-action="hangar" class="btn btn-primary"><span>SELECT SHIP</span></button>
        <button data-action="back" class="btn"><span>BACK</span></button>
      </div>
    </div>`,

  hangar: () => /* html */ `
    <div class="panel">
      <header class="panel-head">
        <div class="fleet-balance"><span class="panel-tag" data-mode></span><b class="coin-text" data-coins></b></div>
        <h2>SELECT SHIP</h2>
      </header>
      <div class="segmented">
        ${Object.entries(SHIPS).map(([id, ship]) =>
          `<button class="seg" data-action="ship" data-ship="${id}">${ship.name.toUpperCase()}<small></small></button>`).join('')}
      </div>
      <div data-specs aria-live="polite"></div>
      <div class="fleet-info" data-fleet-info aria-live="polite"></div>
      <div class="panel-actions">
        <button data-action="purchase" class="btn btn-primary" hidden><span>BUY SHIP</span></button>
        <button data-action="launch" class="btn btn-primary"><span>LAUNCH</span></button>
        <button data-action="back" class="btn"><span>BACK</span></button>
      </div>
    </div>`,

  refit: () => /* html */ `
    <div class="panel">
      <header class="panel-head"><span class="panel-tag" data-next></span><h2>SHIP REFIT</h2></header>
      <div class="refit-balance"><b data-balance aria-live="polite"></b><span>1 CR / ${POINTS_PER_CREDIT} PTS</span></div>
      ${Object.entries(UPGRADES).map(([key, [label, detail]]) => `
        <button class="btn upgrade" data-action="upgrade" data-upgrade="${key}">
          <span>${label.toUpperCase()} <em></em><small>${detail}</small></span><b></b>
        </button>`).join('')}
      <p>Unused credits carry over. Upgrades last until you restart or leave the campaign.</p>
      <div class="panel-actions">
        <button data-action="continue" class="btn btn-primary"><span>CONTINUE</span></button>
      </div>
    </div>`,

  howto: () => /* html */ `
    <div class="panel panel-wide">
      <header class="panel-head"><span class="panel-tag">PILOT MANUAL</span><h2>HOW TO PLAY</h2></header>
      <div class="howto-grid">
        <div>
          <h3>FLIGHT CONTROLS</h3>
          <table class="controls">${CONTROLS.map(([k, v]) => `<tr><td><kbd>${k}</kbd></td><td>${v}</td></tr>`).join('')}</table>
        </div>
        <div>
          <h3>SURVIVAL</h3>
          <ul class="howto-list">
            <li>Your ship always flies forward. Steer around asteroids or shoot them apart.</li>
            <li><b>Hull</b> is your life. Asteroid −20, enemy bolt −10, ship collision −25, barrier −26, laser fence −20, mine −22, laser rotor −22 (less on Easy and Normal).</li>
            <li><b>Energy</b> powers lasers and boost and recharges over time.</li>
            <li><b>Shield</b> absorbs damage while active but drains steadily. Toggle it smartly.</li>
            <li>A <b>barrel roll</b> lets enemy bolts pass through you.</li>
            <li>In the final battle, only glowing <b>weak points</b> take damage. Shielded systems open up phase by phase.</li>
          </ul>
          <h3>OBSTACLE COURSE</h3>
          <ul class="howto-list">
            <li><b class="c-green">Nav gates</b>: fly through the glowing ring. Several in a row build a streak bonus.</li>
            <li><b class="c-red">Energy barriers</b>: red walls. Steer through the opening with the green frame.</li>
            <li><b class="c-orange">Laser fences</b>: sweeping beams. Watch the rhythm and pass where the beam isn't.</li>
            <li><b class="c-gold">Gold shards</b>: points and a little energy. Chains raise the pitch.</li>
            <li><b class="c-red">Mines</b>: they beep when they arm. Shoot them first, and they set off their neighbours.</li>
            <li><b class="c-violet">Comet Arcs</b> (Endless Run): follow the gold trail through all three violet rings for a bonus.</li>
            <li><b class="c-violet">Laser rotors</b> (Endless Run): spinning blades. Pass between them, away from the hub.</li>
            <li>Endless Run gets faster each sector. Release boost for tighter turns.</li>
          </ul>
          <h3>POWER-UPS</h3>
          <ul class="powerup-list">
            ${Object.values(POWERUP_TYPES)
              .map((p) => `<li><i style="--c:${p.css}"></i><b>${p.label}</b><span>${p.message}</span></li>`)
              .join('')}
          </ul>
        </div>
      </div>
      <div class="panel-actions"><button data-action="back" class="btn btn-primary"><span>BACK</span></button></div>
    </div>`,

  settings: () => /* html */ `
    <div class="panel">
      <header class="panel-head"><span class="panel-tag">SYSTEM CONFIGURATION</span><h2>SETTINGS</h2></header>
      <div class="settings">
        <div class="setting">
          <label>DIFFICULTY</label>
          <div class="segmented" data-setting="difficulty">
            ${Object.entries(DIFFICULTY_PRESETS)
              .map(([k, p]) => `<button data-value="${k}" class="seg">${p.label}</button>`)
              .join('')}
          </div>
        </div>
        <div class="setting">
          <label>GRAPHICS QUALITY</label>
          <div class="segmented" data-setting="quality">
            ${Object.entries(QUALITY_PRESETS)
              .map(([k, p]) => `<button data-value="${k}" class="seg">${p.label.toUpperCase()}</button>`)
              .join('')}
          </div>
        </div>
        <div class="setting"><label>RESOLUTION SCALE <output data-out="resolutionScale"></output></label>
          <input type="range" min="0.5" max="1" step="0.05" data-setting="resolutionScale"></div>
        <div class="setting"><label>MASTER VOLUME <output data-out="masterVolume"></output></label>
          <input type="range" min="0" max="1" step="0.05" data-setting="masterVolume"></div>
        <div class="setting"><label>MUSIC VOLUME <output data-out="musicVolume"></output></label>
          <input type="range" min="0" max="1" step="0.05" data-setting="musicVolume"></div>
        <div class="setting"><label>EFFECTS VOLUME <output data-out="sfxVolume"></output></label>
          <input type="range" min="0" max="1" step="0.05" data-setting="sfxVolume"></div>
        <div class="setting"><label>CAMERA SHAKE <output data-out="cameraShake"></output></label>
          <input type="range" min="0" max="1" step="0.1" data-setting="cameraShake"></div>
        <div class="setting setting-toggles">
          <button class="toggle" data-toggle="muted"><span>MUTE ALL SOUND</span><i></i></button>
          <button class="toggle" data-toggle="invertY"><span>INVERT VERTICAL AXIS</span><i></i></button>
          <button class="toggle" data-toggle="showFps"><span>SHOW FPS COUNTER</span><i></i></button>
        </div>
      </div>
      <div class="panel-actions"><button data-action="back" class="btn btn-primary"><span>BACK</span></button></div>
    </div>`,

  highscore: () => /* html */ `
    <div class="panel">
      <header class="panel-head"><span class="panel-tag">FLIGHT RECORDER</span><h2>HIGH SCORE</h2></header>
      <div class="highscore">
        <div class="highscore-value" data-hs-value>0</div>
        <div class="highscore-date" data-hs-date></div>
        <table class="score-table">
          <tr><td>Scout destroyed</td><td>100</td></tr>
          <tr><td>Fighter destroyed</td><td>250</td></tr>
          <tr><td>Heavy gunship destroyed</td><td>500</td></tr>
          <tr><td>Asteroid destroyed</td><td>50</td></tr>
          <tr><td>Power-up collected</td><td>25</td></tr>
          <tr><td>Nav gate (+50 per streak gate)</td><td>${SCORE_VALUES.gate}</td></tr>
          <tr><td>Barrier threaded</td><td>${SCORE_VALUES.barrier}</td></tr>
          <tr><td>Gold shard</td><td>${SCORE_VALUES.shard}</td></tr>
          <tr><td>Mine destroyed</td><td>${SCORE_VALUES.mine}</td></tr>
          <tr><td>Data core recovered</td><td>${SCORE_VALUES.core}</td></tr>
          <tr><td>Level complete</td><td>1000</td></tr>
          <tr><td>Dreadnought destroyed</td><td>5000</td></tr>
          <tr><td>Endless: sector cleared</td><td>${SCORE_VALUES.sector} × sector</td></tr>
        </table>
        <div class="endless-best" data-endless-best></div>
      </div>
      <div class="panel-actions">
        <button data-action="back" class="btn btn-primary"><span>BACK</span></button>
        <button data-action="reset-score" class="btn btn-danger"><span>RESET RECORD</span></button>
      </div>
    </div>`,

  credits: () => /* html */ `
    <div class="panel">
      <header class="panel-head"><span class="panel-tag">ROLL CALL</span><h2>CREDITS</h2></header>
      <div class="credits">
        <p><b>VOID ESCAPE</b><br>A 3D space survival shooter built for the browser.</p>
        <p><small>ENGINE</small><br>Three.js (WebGL 2) · EffectComposer + UnrealBloomPass · Vite</p>
        <p><small>ART</small><br>All ships, stations, asteroids, planets, nebulae and textures are generated procedurally at runtime.</p>
        <p><small>AUDIO</small><br>Every sound effect and the adaptive soundtrack are synthesised live with the Web Audio API.</p>
        <p><small>TYPOGRAPHY</small><br>Orbitron · Rajdhani · Share Tech Mono (SIL Open Font License)</p>
        <p class="credits-dedication">Dedicated to the pilots of the Ares Fleet.</p>
      </div>
      <div class="panel-actions"><button data-action="back" class="btn btn-primary"><span>BACK</span></button></div>
    </div>`,

  pause: () => /* html */ `
    <div class="panel panel-narrow">
      <header class="panel-head"><span class="panel-tag">SYSTEMS HOLD</span><h2>PAUSED</h2></header>
      <div class="pause-info" data-pause-info></div>
      <nav class="menu-buttons menu-buttons-center">
        <button data-action="resume" class="btn btn-primary"><span>RESUME</span></button>
        <button data-action="restart" class="btn"><span>RESTART CAMPAIGN</span></button>
        <button data-action="settings" class="btn"><span>SETTINGS</span></button>
        <button data-action="quit" class="btn btn-danger"><span>MAIN MENU</span></button>
      </nav>
    </div>`,

  gameover: () => /* html */ `
    <div class="panel panel-result panel-failed">
      <header class="panel-head"><span class="panel-tag">SIGNAL LOST</span><h2>MISSION FAILED</h2></header>
      <div class="result-score"><small>FINAL SCORE</small><b data-r-score>0</b><span class="badge" data-r-record hidden>NEW RECORD</span></div>
      <dl class="result-stats" data-r-stats></dl>
      <nav class="menu-buttons menu-buttons-center">
        <button data-action="retry" class="btn btn-primary"><span>RETRY FROM CHECKPOINT</span></button>
        <button data-action="restart" class="btn"><span>RESTART CAMPAIGN</span></button>
        <button data-action="quit" class="btn"><span>MAIN MENU</span></button>
      </nav>
    </div>`,

  victory: () => /* html */ `
    <div class="panel panel-result panel-victory">
      <header class="panel-head"><span class="panel-tag">HYPERSPACE JUMP CONFIRMED</span><h2>MISSION COMPLETE</h2></header>
      <p class="victory-text">The gate closes behind you. Earth will hear what happened at Kepler-442.</p>
      <div class="result-score"><small>FINAL SCORE</small><b data-r-score>0</b><span class="badge" data-r-record hidden>NEW HIGH SCORE</span></div>
      <dl class="result-stats" data-r-stats></dl>
      <nav class="menu-buttons menu-buttons-center">
        <button data-action="restart" class="btn btn-primary"><span>PLAY AGAIN</span></button>
        <button data-action="quit" class="btn"><span>MAIN MENU</span></button>
      </nav>
    </div>`,
};

export class Menu {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game, root) {
    this.game = game;
    this.root = document.createElement('div');
    this.root.className = 'menu-layer';
    root.appendChild(this.root);
    this.screens = {};
    for (const [name, tpl] of Object.entries(SCREENS)) {
      const el = document.createElement('section');
      el.className = `screen screen-${name}`;
      el.dataset.screen = name;
      el.hidden = true;
      el.innerHTML = tpl();
      this.root.appendChild(el);
      this.screens[name] = el;
    }
    this.current = null;
    this.history = [];
    this._bind();
  }

  // ---------------------------------------------------------------------------
  // Showing / hiding
  // ---------------------------------------------------------------------------

  show(name, { push = false } = {}) {
    if (push && this.current) this.history.push(this.current);
    if (!push) this.history.length = 0;
    for (const [n, el] of Object.entries(this.screens)) {
      const visible = n === name;
      if (el.hidden === visible) el.hidden = !visible;
    }
    this.root.classList.toggle('is-overlay', ['pause', 'gameover', 'victory', 'refit'].includes(name) || this.history.includes('pause'));
    this.root.hidden = false;
    this.current = name;
    this._refresh(name);
    const screen = this.screens[name];
    const first = screen.querySelector('[aria-pressed="true"][data-ship]') ?? screen.querySelector('button:not([disabled], [hidden])');
    first?.focus();
  }

  hide() {
    for (const el of Object.values(this.screens)) el.hidden = true;
    this.root.hidden = true;
    this.current = null;
    this.history.length = 0;
    if (document.activeElement && this.root.contains(document.activeElement)) document.activeElement.blur();
  }

  /** Goes back one screen. Returns false when there is nothing to go back to. */
  back() {
    if (!this.history.length) return false;
    if (this.current === 'hangar') this.game.player.selectShip(this.previousShip);
    const prev = this.history.pop();
    const keep = [...this.history];
    this.show(prev);
    this.history = keep;
    this.game.audio.playUIBack();
    return true;
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------

  _bind() {
    this.root.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn || !this.root.contains(btn)) return;
      this._activate(btn);
    });
    this.root.addEventListener('pointerover', (e) => {
      const btn = e.target.closest('button');
      if (btn && !btn.contains(e.relatedTarget)) {
        this.game.audio.playUIHover();
        if (btn !== document.activeElement) btn.focus({ preventScroll: true });
      }
    });
    this.root.addEventListener('input', (e) => {
      const input = e.target;
      const key = input.dataset.setting;
      if (!key) return;
      this.game.settings.set(key, parseFloat(input.value));
      this._refreshSettings();
    });
    // keyboard navigation (capture so it runs before the game's handlers)
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.current) return;
        const screen = this.screens[this.current];
        const focusables = [...screen.querySelectorAll('button:not([disabled], [hidden]), input')];
        const idx = focusables.indexOf(document.activeElement);
        const isRange = document.activeElement?.type === 'range';
        if (e.code === 'ArrowDown' || e.code === 'KeyS' || (e.code === 'Tab' && !e.shiftKey)) {
          e.preventDefault();
          this._focus(focusables, idx < 0 ? 0 : (idx + 1) % focusables.length);
        } else if (e.code === 'ArrowUp' || e.code === 'KeyW' || (e.code === 'Tab' && e.shiftKey)) {
          e.preventDefault();
          this._focus(focusables, idx < 0 ? focusables.length - 1 : (idx - 1 + focusables.length) % focusables.length);
        } else if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight') && !isRange) {
          // move inside segmented controls
          const seg = document.activeElement?.closest('.segmented');
          if (seg) {
            e.preventDefault();
            const opts = [...seg.querySelectorAll('button')];
            const i = opts.indexOf(document.activeElement);
            const next = opts[(i + (e.code === 'ArrowRight' ? 1 : -1) + opts.length) % opts.length];
            next.focus();
            this._activate(next);
          }
        } else if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') {
          if (document.activeElement?.tagName === 'BUTTON' && screen.contains(document.activeElement)) {
            e.preventDefault();
            if (!e.repeat) this._activate(document.activeElement);
          }
        }
      },
      true,
    );
  }

  _focus(list, i) {
    const el = list[i];
    if (!el) return;
    el.focus();
    this.game.audio.playUIHover();
  }

  _activate(btn) {
    const game = this.game;
    const s = game.settings;
    if (btn.dataset.toggle) {
      const key = btn.dataset.toggle;
      s.set(key, !s.get(key));
      game.audio.playUIClick();
      this._refreshSettings();
      return;
    }
    const segmented = btn.dataset.value && btn.closest('.segmented[data-setting]');
    if (segmented) {
      s.set(segmented.dataset.setting, btn.dataset.value);
      game.audio.playUIClick();
      this._refreshSettings();
      return;
    }
    const action = btn.dataset.action;
    if (!action) return;
    if (action === 'back') {
      this.back();
      return;
    }
    game.audio.playUIClick();
    switch (action) {
      case 'endless-brief':
        this.show('endless', { push: true });
        break;
      case 'ship':
        game.player.selectShip(btn.dataset.ship);
        this._refresh('hangar');
        break;
      case 'purchase': {
        const id = game.player.loadout.id;
        const purchased = game.score.purchaseShip(id);
        this._refresh('hangar');
        if (purchased) {
          game.audio.playCheckpoint();
          this.screens.hangar.querySelector('[data-action="launch"]').focus();
        }
        break;
      }
      case 'upgrade':
        if (game.state === 'REFIT' && game.player.buyUpgrade(btn.dataset.upgrade)) {
          this._refresh('refit');
          if (btn.disabled) this.screens.refit.querySelector('button:enabled').focus();
        }
        break;
      case 'continue':
        game.continueCampaign();
        break;
      case 'hangar':
        this.previousShip = game.player.loadout.id;
        game.score.loadFleet();
        this.show(action, { push: true });
        break;
      case 'briefing':
      case 'howto':
      case 'settings':
      case 'highscore':
      case 'credits':
        this.show(action, { push: true });
        break;
      case 'launch':
        if (this.history.includes('endless')) game.startEndless();
        else game.startMission();
        break;
      case 'resume':
        game.resume();
        break;
      case 'restart':
        game.restartMission();
        break;
      case 'retry':
        game.retryCheckpoint();
        break;
      case 'quit':
        game.quitToMenu();
        break;
      case 'reset-score':
        game.score.resetHighScore();
        this._refresh('highscore');
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Dynamic content
  // ---------------------------------------------------------------------------

  _refresh(name) {
    const game = this.game;
    const el = this.screens[name];
    if (name === 'main') {
      const best = game.score.highs.campaign.score;
      const run = game.score.highs.endless;
      game.score.loadFleet();
      const parts = [`${formatCoins(game.score.coins)} COINS`];
      if (best > 0) parts.push(`CAMPAIGN BEST ${best}`);
      if (run.distance > 0) parts.push(`ENDLESS BEST ${(run.distance / 1000).toFixed(1)} KM`);
      el.querySelector('[data-best]').textContent = parts.join(' · ');
    } else if (name === 'hangar') {
      const { id, ship } = game.player.loadout;
      const endless = this.history.includes('endless');
      const { coins, owned, sessionOnly } = game.score;
      const locked = !owned.has(id);
      el.querySelector('[data-mode]').textContent = endless ? 'ENDLESS RUN' : 'CAMPAIGN';
      el.querySelector('[data-coins]').textContent = `${formatCoins(coins)} COINS`;
      for (const button of el.querySelectorAll('[data-ship]')) {
        const key = button.dataset.ship;
        const selected = key === id;
        button.querySelector('small').textContent = owned.has(key) ? 'OWNED' : formatCoins(SHIPS[key].price);
        button.classList.toggle('is-active', selected);
        button.setAttribute('aria-pressed', String(selected));
      }
      el.querySelector('[data-specs]').innerHTML = `
        <dl class="ship-stats">
          <div><dt>HULL</dt><dd>${ship.hull}</dd></div>
          <div><dt>SHIELD</dt><dd>${ship.shield}</dd></div>
          <div><dt>AGILITY</dt><dd>${Math.round(ship.agility * 100)}%</dd></div>
        </dl>
        <h3>[F] ${ship.ability.toUpperCase()}</h3>
        <p>${ship.description}</p>
        <small>${ship.duration}s ACTIVE · ${ship.cooldown}s COOLDOWN</small>
        ${endless ? '' : '<p>Spend campaign credits on upgrades between missions.</p>'}`;
      const purchase = el.querySelector('[data-action="purchase"]');
      purchase.hidden = !locked;
      purchase.disabled = coins < ship.price;
      purchase.querySelector('span').textContent = `BUY · ${formatCoins(ship.price)}`;
      el.querySelector('[data-action="launch"]').hidden = locked;
      const cost = locked && coins < ship.price ? `Need ${formatCoins(ship.price - coins)} more coins. ` : '';
      const save = sessionOnly ? 'Storage unavailable. Purchases last this session.' : 'Unlocks apply to both modes.';
      el.querySelector('[data-fleet-info]').textContent = `${cost}${formatCoins(COINS.milestone)} coins per 100 points. ${save}`;
    } else if (name === 'refit') {
      const loadout = game.player.loadout;
      const credits = loadout.credits(game.score.score);
      el.querySelector('[data-next]').textContent = `${loadout.ship.name.toUpperCase()} · NEXT / ${LEVELS[game.level.index + 1].name}`;
      el.querySelector('[data-balance]').textContent = `${credits} CR AVAILABLE`;
      for (const button of el.querySelectorAll('[data-upgrade]')) {
        const rank = loadout.ranks[button.dataset.upgrade];
        const cost = COSTS[rank];
        button.querySelector('em').textContent = `${rank}/${COSTS.length}`;
        button.querySelector('b').textContent = cost ? `${cost} CR` : 'MAX';
        button.disabled = !cost || cost > credits;
      }
    } else if (name === 'endless') {
      this._refreshEndlessBest(el);
    } else if (name === 'settings') {
      this._refreshSettings();
    } else if (name === 'highscore') {
      this._refreshEndlessBest(el);
      const hs = game.score.highs.campaign;
      el.querySelector('[data-hs-value]').textContent = String(hs.score).padStart(7, '0');
      el.querySelector('[data-hs-date]').textContent = hs.date
        ? `SET ${new Date(hs.date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }).toUpperCase()}`
        : 'NO RECORD YET — FLY A MISSION';
    } else if (name === 'pause') {
      const level = game.level;
      const lvl = level.def;
      const where = level.isEndless
        ? `ENDLESS · SECTOR ${level.sector} · ${(level.distance / 1000).toFixed(1)} KM`
        : `LEVEL ${lvl.number} / ${LEVELS.length} · ${esc(lvl.name)}`;
      el.querySelector('[data-pause-info]').innerHTML = `<span>${where}</span><span>SCORE ${game.score.score}</span>`;
      el.querySelector('[data-action="restart"] span').textContent = level.isEndless ? 'RESTART RUN' : 'RESTART CAMPAIGN';
    }
  }

  _refreshEndlessBest(el) {
    const run = this.game.score.highs.endless;
    el.querySelector('[data-endless-best]').innerHTML = run.distance > 0
      ? `<span>ENDLESS BEST</span><b>${(run.distance / 1000).toFixed(1)} KM</b><span>SECTOR ${run.sector} · ${run.score} PTS</span>`
      : '<span>ENDLESS RUN</span><b>NO RECORD YET</b>';
  }

  _refreshSettings() {
    const el = this.screens.settings;
    const s = this.game.settings;
    for (const btn of el.querySelectorAll('.segmented[data-setting] button')) {
      btn.classList.toggle('is-active', btn.dataset.value === s.get(btn.parentElement.dataset.setting));
    }
    for (const input of el.querySelectorAll('input[data-setting]')) {
      const key = input.dataset.setting;
      if (document.activeElement !== input) input.value = s.get(key);
      el.querySelector(`[data-out="${key}"]`).textContent = `${Math.round(s.get(key) * 100)}%`;
    }
    for (const btn of el.querySelectorAll('[data-toggle]')) {
      const on = !!s.get(btn.dataset.toggle);
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  }

  /** Fills the game-over / victory screens. */
  showResults(kind) {
    const game = this.game;
    const score = game.score;
    const st = score.stats;
    const el = this.screens[kind];
    const endless = game.level.isEndless;
    el.querySelector('[data-r-score]').textContent = String(score.score).padStart(7, '0');
    const record = el.querySelector('[data-r-record]');
    record.hidden = !(score.newHighScore || score.newBestDistance);
    record.textContent = endless && score.newBestDistance ? 'NEW BEST DISTANCE' : 'NEW RECORD';
    if (kind === 'gameover') {
      el.querySelector('.panel-tag').textContent = endless ? 'RUN TERMINATED' : 'SIGNAL LOST';
      el.querySelector('h2').textContent = endless ? 'RUN OVER' : 'MISSION FAILED';
      el.querySelector('[data-action="restart"] span').textContent = endless ? 'RUN AGAIN' : 'RESTART CAMPAIGN';
    }
    if (endless) {
      const best = score.highs.endless;
      const rows = [
        ['COINS EARNED', `+${formatCoins(score.runCoins)} · ${formatCoins(score.coins)} TOTAL`],
        ['DISTANCE', `${(st.distance / 1000).toFixed(1)} KM`],
        ['SECTOR REACHED', `${st.sector}`],
        ['SURVIVAL TIME', formatTime(st.time)],
        ['TOP SPEED', `${st.topSpeed} M/S`],
        ['NAV GATES', `${st.gates} (${st.gatesMissed} MISSED)`],
        ['PERFECT ARCS · SECTOR GOALS', `${st.arcs} · ${st.goals}`],
        ['ROTORS · CLOSE CALLS', `${st.rotors} · ${st.closeCalls}`],
        ['SHARDS · MINES', `${st.shards} · ${st.minesDestroyed}`],
        ['ENEMIES DESTROYED', `${st.enemiesDestroyed}`],
        ['BEST', `${(best.distance / 1000).toFixed(1)} KM · ${best.score} PTS`],
      ];
      el.querySelector('[data-r-stats]').innerHTML = rows
        .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
        .join('');
      const retry = el.querySelector('[data-action="retry"]');
      if (retry) retry.hidden = true;
      this.show(kind);
      return;
    }
    const rows = [
      ['COINS EARNED', `+${formatCoins(score.runCoins)} · ${formatCoins(score.coins)} TOTAL`],
      ['SURVIVAL TIME', formatTime(st.time)],
      ['LEVEL REACHED', `${st.levelReached} / ${LEVELS.length}`],
      ['ENEMIES DESTROYED', `${st.enemiesDestroyed}`],
      ['  SCOUTS · FIGHTERS · GUNSHIPS', `${st.kills.scout} · ${st.kills.fighter} · ${st.kills.gunship}`],
      ['ASTEROIDS DESTROYED', `${st.asteroidsDestroyed}`],
      ['NAV GATES · DATA CORES', `${st.gates} · ${st.cores}`],
      ['MINES DESTROYED', `${st.minesDestroyed}`],
      ['ACCURACY', `${Math.round(score.accuracy * 100)}%`],
      ['DAMAGE TAKEN', `${Math.round(st.damageTaken)}`],
      ['POWER-UPS COLLECTED', `${st.powerUpsCollected}`],
      ['HIGH SCORE', `${score.highScore}`],
    ];
    if (kind === 'victory') rows.splice(2, 0, ['DREADNOUGHT', st.bossDefeated ? 'DESTROYED' : '—']);
    el.querySelector('[data-r-stats]').innerHTML = rows
      .map(([k, v]) => `<div class="${k.startsWith('  ') ? 'sub' : ''}"><dt>${esc(k.trim())}</dt><dd>${esc(v)}</dd></div>`)
      .join('');
    const retry = el.querySelector('[data-action="retry"]');
    if (retry) retry.hidden = !game.level.checkpoint;
    this.show(kind);
  }
}
