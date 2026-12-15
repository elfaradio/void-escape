/**
 * AudioManager
 * ---------------------------------------------------------------------------
 * Every sound in the game is synthesised at runtime with the Web Audio API:
 * no audio files are required.
 *
 *   sources (oscillators / noise) → filters → envelopes → stereo panner
 *        ├──────────────→ sfx bus ───────┐
 *        └─ reverb send → convolver ─────┼→ master → compressor → speakers
 *   music pad + sequencer → music bus ───┘
 *
 * - SFX are short "voices" built on demand from oscillators and a shared
 *   white/brown noise buffer, shaped with exponential gain envelopes.
 * - Music is an evolving chord pad (detuned saw oscillators through a slowly
 *   modulated low-pass filter) plus a look-ahead step sequencer (kick, snare,
 *   hats, bass) for the combat levels. The style changes per mode.
 * - A synthetic impulse response (decaying stereo noise) feeds a
 *   ConvolverNode for space-hangar reverb.
 * - Optional: drop a licensed soundtrack at public/assets/audio/soundtrack.ogg
 *   (or .mp3) and it replaces the procedural music automatically.
 *
 * Browsers only allow audio after a user gesture, so the context is created
 * on the first key press / click (see unlock()).
 */
import { clamp } from '../utils/MathUtils.js';

const SOUNDTRACK_FILES = ['assets/audio/soundtrack.ogg', 'assets/audio/soundtrack.mp3'];
const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);
const MIN = 0.0001;

/** Music styles: chord progressions are MIDI note numbers. */
const MUSIC_MODES = {
  menu: {
    chords: [[50, 57, 60, 64, 69], [46, 53, 57, 62, 65], [48, 55, 58, 62, 67], [45, 52, 57, 60, 64]],
    cutoff: 950, gain: 0.55, bpm: 0, chordTime: 9, drone: 0, arp: 0.25,
  },
  belt: {
    chords: [[45, 52, 57, 60, 64], [41, 48, 57, 60, 65], [48, 55, 60, 64, 67], [43, 50, 59, 62, 67]],
    cutoff: 1250, gain: 0.45, bpm: 0, chordTime: 8, drone: 0, arp: 0.5,
  },
  station: {
    chords: [[40, 47, 52, 55, 59], [36, 43, 52, 55, 60], [38, 45, 50, 53, 57], [35, 42, 50, 54, 59]],
    cutoff: 1000, gain: 0.34, bpm: 112, pattern: 'pulse', bars: 2, drone: 0, arp: 0,
  },
  boss: {
    chords: [[38, 45, 50, 53, 57], [34, 41, 50, 53, 58], [36, 43, 48, 51, 55], [37, 44, 49, 52, 56]],
    cutoff: 1400, gain: 0.3, bpm: 132, pattern: 'drive', bars: 2, drone: 1, arp: 0,
  },
  approach: {
    chords: [[38, 45, 50, 53, 57], [37, 44, 49, 53, 56], [36, 43, 48, 51, 55], [37, 44, 49, 52, 56]],
    cutoff: 700, gain: 0.5, bpm: 0, chordTime: 6, drone: 0.7, arp: 0,
  },
  portal: {
    chords: [[48, 55, 60, 64, 67], [53, 60, 65, 69, 72], [50, 57, 62, 65, 69], [55, 62, 67, 71, 74]],
    cutoff: 2600, gain: 0.48, bpm: 0, chordTime: 5, drone: 0, arp: 0.7,
  },
  // obstacle course / endless run: bright, driving four-on-the-floor
  run: {
    chords: [[45, 52, 57, 60, 64], [41, 48, 53, 57, 60], [43, 50, 55, 59, 62], [40, 47, 52, 55, 59]],
    cutoff: 1700, gain: 0.3, bpm: 124, pattern: 'run', bars: 2, drone: 0, arp: 0,
  },
  // minefield: slow, tense pulse over a drone
  mines: {
    chords: [[38, 45, 50, 53, 56], [37, 44, 49, 52, 55], [36, 43, 48, 51, 54], [37, 44, 49, 52, 56]],
    cutoff: 800, gain: 0.4, bpm: 96, pattern: 'tense', bars: 2, drone: 0.8, arp: 0,
  },
  silent: { chords: [[45, 52, 57, 60, 64]], cutoff: 400, gain: 0, bpm: 0, chordTime: 999, drone: 0, arp: 0 },
};

/** Events that count as user activation for the browser's autoplay policy. */
const GESTURE_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'keydown', 'touchend', 'click'];

const POWERUP_NOTES = {
  repair: [60, 64, 67, 72],
  energy: [62, 69, 74, 81],
  shield: [55, 62, 67, 74, 79],
  rapid: [72, 76, 79, 84, 88],
  multiplier: [67, 71, 74, 79, 83, 86],
};

export class AudioManager {
  /** @param {import('../core/Settings.js').Settings} settings */
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.mode = 'menu';
    this.paused = false;
    this.voices = 0;
    this.lastPlayed = Object.create(null);
    this.soundtrack = null;
    this.unavailable = false;
    this._armed = false;
    this._onGesture = () => this.unlock();
    this._armGestures(true);
    // Coming back to the tab: resume a context the browser suspended.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.ctx && this.ctx.state !== 'running') this._resume();
    });
    settings.onChange(() => this.applySettings());
  }

  /**
   * Creates (or resumes) the AudioContext. Browsers only let audio start
   * inside a user gesture, so this runs from every click / key press until the
   * context is actually running: an early gesture that does not count as user
   * activation (Esc, for example) cannot leave the game silent.
   */
  unlock() {
    if (this.unavailable) return;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) {
        this._disable();
        return;
      }
      try {
        this.ctx = new AC({ latencyHint: 'interactive' });
      } catch (err) {
        console.warn('[VOID ESCAPE] Web Audio unavailable — continuing without sound.', err);
        this._disable();
        return;
      }
      this.ctx.addEventListener('statechange', () => this._syncGestures());
      this._buildGraph();
      this._buildMusic();
      this._buildEngine();
      this._loadSoundtrack();
      this.applySettings();
      this.setMusicMode(this.mode, true);
    }
    if (this.ctx.state !== 'running') this._resume();
    this._syncGestures();
  }

  _resume() {
    this.ctx.resume().catch(() => {});
  }

  _disable() {
    this.unavailable = true;
    this._armGestures(false);
  }

  /** Gesture listeners stay armed exactly while the context is not running. */
  _syncGestures() {
    const running = this.ready;
    if (running === this._armed) this._armGestures(!running && this.ctx?.state !== 'closed');
  }

  _armGestures(on) {
    if (on === this._armed) return;
    this._armed = on;
    const method = on ? 'addEventListener' : 'removeEventListener';
    for (const type of GESTURE_EVENTS) window[method](type, this._onGesture, true);
  }

  get ready() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  /**
   * Why the game is (or is not) audible, for the on-screen sound badge:
   * 'on', 'off' (waiting for a click / key press), 'muted', 'zero' (master
   * volume at 0) or 'unavailable' (no Web Audio support).
   */
  get status() {
    if (this.unavailable) return 'unavailable';
    if (!this.ready) return 'off';
    if (this.settings.get('muted')) return 'muted';
    if (this.settings.get('masterVolume') <= 0.001) return 'zero';
    return 'on';
  }

  // ---------------------------------------------------------------------------
  // Graph construction
  // ---------------------------------------------------------------------------

  _buildGraph() {
    const ctx = this.ctx;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -14;
    this.compressor.knee.value = 10;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.004;
    this.compressor.release.value = 0.22;
    this.compressor.connect(ctx.destination);

    this.master = ctx.createGain();
    this.master.connect(this.compressor);

    // dry + wet buses so the volume sliders also scale reverb tails
    this.sfxBus = ctx.createGain();
    this.sfxWet = ctx.createGain();
    this.musicBus = ctx.createGain();
    this.musicWet = ctx.createGain();
    this.musicDuck = ctx.createGain();
    this.sfxBus.connect(this.master);
    this.musicDuck.connect(this.musicBus);
    this.musicBus.connect(this.master);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._impulse(2.8, 2.6);
    this.reverbReturn = ctx.createGain();
    this.reverbReturn.gain.value = 0.9;
    this.sfxWet.connect(this.reverb);
    this.musicWet.connect(this.reverb);
    this.reverb.connect(this.reverbReturn);
    this.reverbReturn.connect(this.master);

    // shared noise buffers (2 s white, 2 s brown)
    const len = ctx.sampleRate * 2;
    this.whiteNoise = ctx.createBuffer(1, len, ctx.sampleRate);
    this.brownNoise = ctx.createBuffer(1, len, ctx.sampleRate);
    const w = this.whiteNoise.getChannelData(0);
    const b = this.brownNoise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      w[i] = white;
      last = (last + 0.02 * white) / 1.02;
      b[i] = last * 3.5;
    }

    // soft-clip curve for crunchy impacts
    const n = 1024;
    this.crunchCurve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      this.crunchCurve[i] = Math.tanh(x * 4);
    }
  }

  /** Synthetic stereo impulse response: exponentially decaying noise. */
  _impulse(seconds, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * (i < 40 ? i / 40 : 1);
      }
    }
    return buf;
  }

  _buildMusic() {
    const ctx = this.ctx;
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = 900;
    this.padFilter.Q.value = 0.9;
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0;
    this.padFilter.connect(this.padGain);
    this.padGain.connect(this.musicDuck);
    const send = ctx.createGain();
    send.gain.value = 0.55;
    this.padGain.connect(send);
    send.connect(this.musicWet);

    // slow filter sweep LFO
    this.padLfo = ctx.createOscillator();
    this.padLfo.frequency.value = 0.06;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 320;
    this.padLfo.connect(lfoDepth);
    lfoDepth.connect(this.padFilter.frequency);
    this.padLfo.start();

    this.padVoices = [];
    for (let v = 0; v < 5; v++) {
      const g = ctx.createGain();
      g.gain.value = v === 0 ? 0.16 : 0.1;
      g.connect(this.padFilter);
      const oscs = [];
      for (const detune of [-7, 6]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.detune.value = detune + (Math.random() - 0.5) * 3;
        o.frequency.value = 110;
        o.connect(g);
        o.start();
        oscs.push(o);
      }
      this.padVoices.push({ gain: g, oscs });
    }

    // deep drone for the boss (sine with tremolo)
    this.drone = ctx.createOscillator();
    this.drone.type = 'sine';
    this.drone.frequency.value = 36.7;
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0;
    const trem = ctx.createOscillator();
    trem.frequency.value = 2.2;
    const tremDepth = ctx.createGain();
    tremDepth.gain.value = 0.12;
    trem.connect(tremDepth);
    tremDepth.connect(this.droneGain.gain);
    this.drone.connect(this.droneGain);
    this.droneGain.connect(this.musicDuck);
    this.drone.start();
    trem.start();

    this.chordIndex = 0;
    this.chordTimer = 0;
    this.arpTimer = 0;
    this.step = 0;
    this.nextStepTime = 0;
  }

  _buildEngine() {
    const ctx = this.ctx;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 240;
    this.engineFilter.Q.value = 3;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.sfxBus);
    this.engineOscs = [];
    for (const [type, f] of [['sawtooth', 46], ['sawtooth', 46.6], ['sine', 92]]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.connect(this.engineFilter);
      o.start();
      this.engineOscs.push(o);
    }
    // rumble / air noise for boosting
    this.engineNoise = ctx.createBufferSource();
    this.engineNoise.buffer = this.brownNoise;
    this.engineNoise.loop = true;
    this.engineNoiseFilter = ctx.createBiquadFilter();
    this.engineNoiseFilter.type = 'bandpass';
    this.engineNoiseFilter.frequency.value = 500;
    this.engineNoiseFilter.Q.value = 0.7;
    this.engineNoiseGain = ctx.createGain();
    this.engineNoiseGain.gain.value = 0;
    this.engineNoise.connect(this.engineNoiseFilter);
    this.engineNoiseFilter.connect(this.engineNoiseGain);
    this.engineNoiseGain.connect(this.sfxBus);
    this.engineNoise.start();
  }

  _loadSoundtrack() {
    const available = typeof __OPTIONAL_ASSETS__ !== 'undefined' ? __OPTIONAL_ASSETS__ : [];
    const file = SOUNDTRACK_FILES.find((f) => available.includes(f));
    if (!file) return;
    try {
      const el = new Audio(import.meta.env.BASE_URL + file);
      el.loop = true;
      el.preload = 'auto';
      const src = this.ctx.createMediaElementSource(el);
      src.connect(this.musicDuck);
      this.soundtrack = el;
    } catch (err) {
      console.warn('[VOID ESCAPE] Soundtrack could not be loaded — using procedural music.', err);
      this.soundtrack = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Settings, muting, pause
  // ---------------------------------------------------------------------------

  applySettings() {
    if (!this.ctx) return;
    const s = this.settings;
    const t = this.ctx.currentTime;
    const muted = s.get('muted');
    this.master.gain.setTargetAtTime(muted ? 0 : s.get('masterVolume'), t, 0.05);
    const music = s.get('musicVolume');
    const sfx = s.get('sfxVolume');
    this.musicBus.gain.setTargetAtTime(music, t, 0.05);
    this.musicWet.gain.setTargetAtTime(music, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(sfx, t, 0.05);
    this.sfxWet.gain.setTargetAtTime(sfx, t, 0.05);
  }

  toggleMute() {
    const muted = !this.settings.get('muted');
    this.settings.set('muted', muted);
    return muted;
  }

  setPaused(paused) {
    this.paused = paused;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.musicDuck.gain.setTargetAtTime(paused ? 0.45 : 1, t, 0.15);
    if (paused) {
      this.engineGain.gain.setTargetAtTime(0, t, 0.05);
      this.engineNoiseGain.gain.setTargetAtTime(0, t, 0.05);
    }
  }

  // ---------------------------------------------------------------------------
  // Music
  // ---------------------------------------------------------------------------

  /** @param {'menu'|'belt'|'station'|'run'|'mines'|'approach'|'boss'|'portal'|'silent'} mode */
  setMusicMode(mode, force = false) {
    if (!MUSIC_MODES[mode]) return;
    if (mode === this.mode && !force) return;
    this.mode = mode;
    if (!this.ctx) return;
    const m = MUSIC_MODES[mode];
    const t = this.ctx.currentTime;
    if (this.soundtrack) {
      this.padGain.gain.setTargetAtTime(0, t, 0.3);
      if (mode === 'silent') this.soundtrack.pause();
      else this.soundtrack.play().catch(() => {});
      return;
    }
    this.padGain.gain.setTargetAtTime(m.gain, t, 1.2);
    this.padFilter.frequency.setTargetAtTime(m.cutoff, t, 1.5);
    this.droneGain.gain.setTargetAtTime(m.drone * 0.32, t, 1.5);
    this.chordIndex = 0;
    this.chordTimer = 0;
    this._setChord(m.chords[0], t, 1.2);
    this.step = 0;
    this.nextStepTime = t + 0.1;
  }

  _setChord(chord, t, glide = 0.8) {
    for (let v = 0; v < this.padVoices.length; v++) {
      const note = chord[v % chord.length] + (v >= chord.length ? 12 : 0);
      const f = midi(note);
      for (const o of this.padVoices[v].oscs) o.frequency.setTargetAtTime(f, t, glide * 0.35);
    }
    this.drone.frequency.setTargetAtTime(midi(chord[0] - 24), t, glide * 0.4);
  }

  /** Called every frame: advances chords, arpeggios and the step sequencer. */
  update(dt) {
    if (!this.ready || this.soundtrack) return;
    const m = MUSIC_MODES[this.mode];
    const now = this.ctx.currentTime;

    if (!m.bpm) {
      this.chordTimer += dt;
      if (this.chordTimer >= m.chordTime) {
        this.chordTimer = 0;
        this.chordIndex = (this.chordIndex + 1) % m.chords.length;
        this._setChord(m.chords[this.chordIndex], now, 2);
      }
    } else {
      // look-ahead scheduler: queue 16th-note steps slightly ahead of time
      if (this.nextStepTime < now - 0.25) this.nextStepTime = now + 0.05;
      const stepDur = 60 / m.bpm / 4;
      while (this.nextStepTime < now + 0.15) {
        this._sequencerStep(m, this.step, this.nextStepTime, stepDur);
        this.nextStepTime += stepDur;
        this.step++;
      }
    }

    if (m.arp > 0) {
      this.arpTimer -= dt;
      if (this.arpTimer <= 0) {
        this.arpTimer = 0.35 + Math.random() * (1.4 / m.arp);
        const chord = m.chords[this.chordIndex];
        const note = chord[1 + Math.floor(Math.random() * (chord.length - 1))] + 12 * (Math.random() < 0.5 ? 1 : 2);
        this._pluck(midi(note), now + 0.01, 0.045, (Math.random() - 0.5) * 1.2);
      }
    }
  }

  _sequencerStep(m, step, t, stepDur) {
    const stepsPerChord = (m.bars || 2) * 16;
    if (step % stepsPerChord === 0) {
      this.chordIndex = Math.floor(step / stepsPerChord) % m.chords.length;
      this._setChord(m.chords[this.chordIndex], t, 0.25);
    }
    const chord = m.chords[this.chordIndex];
    const s = step % 16;
    const root = midi(chord[0] - 12);
    if (m.pattern === 'pulse') {
      if (s % 2 === 0) this._bass(root * (s === 6 || s === 14 ? 2 : 1), t, stepDur * 1.6, 0.11, 700);
      if (s === 0 || s === 8) this._kick(t, 0.32);
      if (s % 4 === 2) this._hat(t, 0.025, 0.04);
      if (s === 12) this._snare(t, 0.06);
    } else if (m.pattern === 'drive') {
      const pattern = [1, 1, 2, 1, 1, 1, 2, 1.5, 1, 1, 2, 1, 1.5, 1, 2, 1];
      this._bass(root * pattern[s], t, stepDur * 0.9, 0.12, 1100);
      if (s % 4 === 0) this._kick(t, 0.42);
      if (s === 4 || s === 12) this._snare(t, 0.12);
      this._hat(t, s % 2 === 1 ? 0.035 : 0.018, 0.03);
      if (s === 0 && step % 32 === 0) this._stab(chord, t, 0.06);
    } else if (m.pattern === 'run') {
      const offbeat = s % 4 === 2;
      if (s % 4 === 0) this._kick(t, 0.36);
      if (offbeat) this._bass(root * 2, t, stepDur * 1.5, 0.11, 1500);
      if (s % 4 === 3) this._bass(root, t, stepDur * 0.8, 0.07, 900);
      this._hat(t, offbeat ? 0.04 : 0.016, 0.03);
      if (s === 4 || s === 12) this._snare(t, 0.08);
      if (s % 3 === 0) {
        const note = chord[1 + ((step / 3) | 0) % (chord.length - 1)] + 12;
        this._pluck(midi(note), t, 0.035, s < 8 ? -0.4 : 0.4);
      }
    } else if (m.pattern === 'tense') {
      if (s === 0 || s === 10) this._kick(t, 0.3);
      if (s % 4 === 0) this._bass(root, t, stepDur * 3, 0.1, 500);
      if (s === 8) this._hat(t, 0.03, 0.12);
      if (s === 14 && step % 32 === 14) this._pluck(midi(chord[4] + 12), t, 0.04, 0.5);
    }
  }

  // ---------------------------------------------------------------------------
  // Voice helpers
  // ---------------------------------------------------------------------------

  _gate(name, interval) {
    const now = this.ctx.currentTime;
    const last = this.lastPlayed[name] ?? -1;
    if (now - last < interval) return false;
    this.lastPlayed[name] = now;
    return true;
  }

  _can(priority = 1) {
    if (!this.ready) return false;
    if (this.voices > 70 && priority < 2) return false;
    return true;
  }

  _track(node) {
    this.voices++;
    node.onended = () => {
      this.voices--;
    };
  }

  /** Output chain for one voice: panner → dry bus (+ reverb send). */
  _out(pan = 0, reverb = 0.15, music = false) {
    const ctx = this.ctx;
    const panner = ctx.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);
    panner.connect(music ? this.musicDuck : this.sfxBus);
    if (reverb > 0) {
      const send = ctx.createGain();
      send.gain.value = reverb;
      panner.connect(send);
      send.connect(music ? this.musicWet : this.sfxWet);
    }
    return panner;
  }

  _env(param, t, peak, attack, decay, hold = 0) {
    param.setValueAtTime(MIN, t);
    param.exponentialRampToValueAtTime(Math.max(MIN, peak), t + attack);
    if (hold > 0) param.setValueAtTime(Math.max(MIN, peak), t + attack + hold);
    param.exponentialRampToValueAtTime(MIN, t + attack + hold + decay);
  }

  _filter(spec, t, dur) {
    const f = this.ctx.createBiquadFilter();
    f.type = spec.type;
    f.frequency.setValueAtTime(spec.f0, t);
    if (spec.f1) f.frequency.exponentialRampToValueAtTime(spec.f1, t + (spec.time ?? dur));
    f.Q.value = spec.q ?? 1;
    return f;
  }

  _tone(o) {
    const ctx = this.ctx;
    const t = o.t ?? ctx.currentTime;
    const dur = o.dur ?? 0.2;
    const attack = o.attack ?? 0.004;
    const osc = ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f0, t);
    if (o.f1 && o.f1 !== o.f0) {
      if (o.linear) osc.frequency.linearRampToValueAtTime(o.f1, t + (o.sweep ?? dur));
      else osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), t + (o.sweep ?? dur));
    }
    if (o.detune) osc.detune.value = o.detune;
    const g = ctx.createGain();
    this._env(g.gain, t, o.gain ?? 0.2, attack, dur, o.hold ?? 0);
    let node = osc;
    if (o.filter) {
      const f = this._filter(o.filter, t, dur);
      node.connect(f);
      node = f;
    }
    if (o.crunch) {
      const ws = ctx.createWaveShaper();
      ws.curve = this.crunchCurve;
      node.connect(ws);
      node = ws;
    }
    node.connect(g);
    g.connect(o.dest ?? this._out(o.pan ?? 0, o.reverb ?? 0.12, o.music));
    osc.start(t);
    osc.stop(t + attack + (o.hold ?? 0) + dur + 0.05);
    this._track(osc);
    return osc;
  }

  _noise(o) {
    const ctx = this.ctx;
    const t = o.t ?? ctx.currentTime;
    const dur = o.dur ?? 0.2;
    const attack = o.attack ?? 0.003;
    const src = ctx.createBufferSource();
    src.buffer = o.brown ? this.brownNoise : this.whiteNoise;
    src.loop = true;
    if (o.rate) src.playbackRate.value = o.rate;
    const g = ctx.createGain();
    this._env(g.gain, t, o.gain ?? 0.2, attack, dur, o.hold ?? 0);
    let node = src;
    if (o.filter) {
      const f = this._filter(o.filter, t, dur);
      node.connect(f);
      node = f;
    }
    if (o.filter2) {
      const f = this._filter(o.filter2, t, dur);
      node.connect(f);
      node = f;
    }
    node.connect(g);
    g.connect(o.dest ?? this._out(o.pan ?? 0, o.reverb ?? 0.12, o.music));
    src.start(t, Math.random() * 1.5);
    src.stop(t + attack + (o.hold ?? 0) + dur + 0.05);
    this._track(src);
    return src;
  }

  // music voices ---------------------------------------------------------------

  _pluck(f, t, gain, pan) {
    this._tone({ type: 'triangle', f0: f, t, dur: 1.6, gain, pan, reverb: 0.7, music: true });
    this._tone({ type: 'sine', f0: f * 2, t, dur: 0.6, gain: gain * 0.4, pan, reverb: 0.7, music: true });
  }

  _kick(t, gain) {
    this._tone({ type: 'sine', f0: 150, f1: 42, sweep: 0.12, t, dur: 0.32, gain, reverb: 0, music: true });
    this._noise({ t, dur: 0.02, gain: gain * 0.25, filter: { type: 'lowpass', f0: 3000 }, reverb: 0, music: true });
  }

  _snare(t, gain) {
    this._noise({ t, dur: 0.16, gain, filter: { type: 'bandpass', f0: 1900, q: 0.8 }, reverb: 0.3, music: true });
    this._tone({ type: 'triangle', f0: 200, f1: 150, t, dur: 0.09, gain: gain * 0.7, reverb: 0, music: true });
  }

  _hat(t, gain, dur) {
    this._noise({ t, dur, gain, filter: { type: 'highpass', f0: 7500 }, pan: 0.25, reverb: 0.05, music: true });
  }

  _bass(f, t, dur, gain, cutoff) {
    this._tone({
      type: 'sawtooth', f0: f, t, dur, gain, reverb: 0, music: true,
      filter: { type: 'lowpass', f0: cutoff, f1: 140, q: 4, time: dur },
    });
  }

  _stab(chord, t, gain) {
    for (let i = 1; i < chord.length; i++) {
      this._tone({
        type: 'sawtooth', f0: midi(chord[i]), t, dur: 0.7, gain, pan: (i - 2.5) * 0.3, reverb: 0.5, music: true,
        filter: { type: 'lowpass', f0: 3200, f1: 500, q: 1 },
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Engine hum (continuous)
  // ---------------------------------------------------------------------------

  /**
   * @param {number} dt
   * @param {boolean} active   ship flying and in play
   * @param {number} boost     0..1
   * @param {number} speedNorm 0..1 lateral speed for a subtle pitch shift
   */
  /**
   * @param {number} speedNorm  lateral speed 0..1
   * @param {number} stress     cruise-speed stress 0..1 (Endless Run): higher pitch, more wind roar
   */
  updateEngine(dt, active, boost, speedNorm = 0, stress = 0) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const on = active && !this.paused;
    this.engineGain.gain.setTargetAtTime(on ? 0.07 + boost * 0.05 + stress * 0.02 : 0, t, 0.12);
    this.engineFilter.frequency.setTargetAtTime(220 + boost * 900 + speedNorm * 120 + stress * 500, t, 0.1);
    const pitch = 1 + boost * 0.45 + speedNorm * 0.06 + stress * 0.3;
    this.engineOscs[0].frequency.setTargetAtTime(46 * pitch, t, 0.15);
    this.engineOscs[1].frequency.setTargetAtTime(46.6 * pitch, t, 0.15);
    this.engineOscs[2].frequency.setTargetAtTime(92 * pitch, t, 0.15);
    this.engineNoiseGain.gain.setTargetAtTime(on ? 0.02 + boost * 0.12 + stress * 0.06 : 0, t, 0.15);
    this.engineNoiseFilter.frequency.setTargetAtTime(400 + boost * 1400 + stress * 1100, t, 0.15);
  }

  // ---------------------------------------------------------------------------
  // Weapons
  // ---------------------------------------------------------------------------

  playLaser(pan = 0) {
    if (!this._can() || !this._gate('laser', 0.03)) return;
    const d = 1 + (Math.random() - 0.5) * 0.08;
    this._tone({ type: 'sawtooth', f0: 1900 * d, f1: 210 * d, dur: 0.13, gain: 0.085, pan, reverb: 0.1, filter: { type: 'lowpass', f0: 7000, f1: 900, q: 3 } });
    this._tone({ type: 'square', f0: 880 * d, f1: 130, dur: 0.08, gain: 0.03, pan, reverb: 0 });
    this._noise({ dur: 0.04, gain: 0.05, pan, filter: { type: 'highpass', f0: 3500 }, reverb: 0 });
  }

  playEnemyLaser(pan = 0, heavy = false) {
    if (!this._can() || !this._gate(heavy ? 'enemyHeavy' : 'enemyLaser', heavy ? 0.06 : 0.04)) return;
    const d = 1 + (Math.random() - 0.5) * 0.1;
    if (heavy) {
      this._tone({ type: 'sawtooth', f0: 520 * d, f1: 90, dur: 0.32, gain: 0.07, pan, reverb: 0.25, filter: { type: 'lowpass', f0: 2400, f1: 300, q: 5 } });
      this._tone({ type: 'sine', f0: 180, f1: 55, dur: 0.3, gain: 0.08, pan, reverb: 0 });
    } else {
      this._tone({ type: 'sawtooth', f0: 820 * d, f1: 160, dur: 0.17, gain: 0.05, pan, reverb: 0.15, filter: { type: 'bandpass', f0: 1800, f1: 500, q: 2.5 } });
    }
  }

  playMissileLaunch() {
    if (!this._can(2)) return;
    this._noise({ dur: 0.9, attack: 0.02, gain: 0.16, filter: { type: 'bandpass', f0: 600, f1: 2600, q: 1.2 }, reverb: 0.35 });
    this._tone({ type: 'sawtooth', f0: 70, f1: 140, dur: 0.6, gain: 0.07, filter: { type: 'lowpass', f0: 500 }, reverb: 0.2 });
  }

  playBeamCharge() {
    if (!this._can(2)) return;
    this._tone({ type: 'sawtooth', f0: 90, f1: 900, dur: 1.35, attack: 0.9, gain: 0.08, linear: true, filter: { type: 'lowpass', f0: 600, f1: 3600, q: 6 }, reverb: 0.35 });
    this._tone({ type: 'sine', f0: 220, f1: 1760, dur: 1.35, attack: 0.9, gain: 0.04, reverb: 0.4 });
  }

  playBeamFire() {
    if (!this._can(2)) return;
    this._tone({ type: 'sawtooth', f0: 58, dur: 1.4, attack: 0.02, hold: 1.0, gain: 0.16, filter: { type: 'lowpass', f0: 900, q: 2 }, crunch: true, reverb: 0.3 });
    this._noise({ dur: 1.6, attack: 0.02, hold: 0.9, gain: 0.18, brown: true, filter: { type: 'lowpass', f0: 2200, f1: 500 }, reverb: 0.4 });
  }

  playZap() {
    if (!this._can() || !this._gate('zap', 0.08)) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 4; i++) {
      this._noise({ t: t + i * 0.035 + Math.random() * 0.02, dur: 0.05, gain: 0.08, pan: (Math.random() - 0.5) * 1.4, filter: { type: 'highpass', f0: 2200 }, reverb: 0.4 });
    }
    this._noise({ t, dur: 1.2, gain: 0.1, brown: true, filter: { type: 'lowpass', f0: 300 }, reverb: 0.5 });
  }

  // ---------------------------------------------------------------------------
  // Impacts and explosions
  // ---------------------------------------------------------------------------

  playHitMarker() {
    if (!this._can() || !this._gate('hitMarker', 0.05)) return;
    this._tone({ type: 'sine', f0: 2100, f1: 1700, dur: 0.04, gain: 0.035, reverb: 0 });
  }

  playArmorPing() {
    if (!this._can() || !this._gate('armor', 0.07)) return;
    const d = 1 + (Math.random() - 0.5) * 0.15;
    for (const [f, g] of [[1830, 0.03], [2710, 0.022], [4120, 0.014]]) {
      this._tone({ type: 'sine', f0: f * d, dur: 0.22, gain: g, reverb: 0.2 });
    }
  }

  playExplosion(size = 0.5, pan = 0) {
    if (!this._can(2) || !this._gate('explosion', 0.035)) return;
    size = clamp(size, 0, 1);
    const t = this.ctx.currentTime;
    const dur = 0.55 + size * 1.5;
    this._noise({ t, dur, gain: 0.22 + size * 0.3, pan, brown: true, filter: { type: 'lowpass', f0: 2600 + size * 1800, f1: 90, q: 0.7 }, reverb: 0.35 });
    this._noise({ t, dur: 0.12 + size * 0.15, gain: 0.12 + size * 0.1, pan, filter: { type: 'bandpass', f0: 1800, f1: 500, q: 0.6 }, reverb: 0.2 });
    this._tone({ type: 'sine', f0: 130, f1: 32, dur: 0.35 + size * 0.6, gain: 0.25 + size * 0.35, pan: pan * 0.5, reverb: 0.1 });
    if (size > 0.55) {
      for (let i = 0; i < 4; i++) {
        this._noise({ t: t + 0.12 + Math.random() * 0.5, dur: 0.06, gain: 0.05, pan: pan + (Math.random() - 0.5) * 0.6, filter: { type: 'highpass', f0: 1500 }, reverb: 0.4 });
      }
    }
  }

  playBigExplosion() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const tt = t + i * 0.32;
      this._noise({ t: tt, dur: 2.2 - i * 0.4, gain: 0.45, pan: (i - 1) * 0.5, brown: true, filter: { type: 'lowpass', f0: 3200, f1: 70, q: 0.6 }, reverb: 0.6 });
      this._tone({ type: 'sine', f0: 110, f1: 25, dur: 1.4, gain: 0.5, reverb: 0.2, t: tt });
    }
    this._noise({ t, dur: 5.5, attack: 0.3, gain: 0.3, brown: true, filter: { type: 'lowpass', f0: 400, f1: 60 }, reverb: 0.8 });
  }

  /** Hull hit on the player: distorted thud plus metal crunch. */
  playHit(amount = 10) {
    if (!this._can(2) || !this._gate('playerHit', 0.08)) return;
    const k = clamp(amount / 25, 0.3, 1);
    this._tone({ type: 'square', f0: 120, f1: 40, dur: 0.3, gain: 0.18 * k + 0.05, crunch: true, filter: { type: 'lowpass', f0: 1200, f1: 200 }, reverb: 0.15 });
    this._noise({ dur: 0.25, gain: 0.2 * k + 0.05, filter: { type: 'bandpass', f0: 2600, f1: 800, q: 1.4 }, reverb: 0.25 });
    this._tone({ type: 'sine', f0: 1400, f1: 1300, dur: 0.35, gain: 0.025, reverb: 0.3 });
  }

  playShieldHit() {
    if (!this._can() || !this._gate('shieldHit', 0.06)) return;
    const d = 1 + (Math.random() - 0.5) * 0.1;
    this._tone({ type: 'triangle', f0: 1300 * d, f1: 380, dur: 0.28, gain: 0.07, reverb: 0.35 });
    this._tone({ type: 'sine', f0: 620 * d, f1: 900, dur: 0.22, gain: 0.05, reverb: 0.3 });
    this._noise({ dur: 0.08, gain: 0.05, filter: { type: 'highpass', f0: 4000 }, reverb: 0.2 });
  }

  // ---------------------------------------------------------------------------
  // Ship systems
  // ---------------------------------------------------------------------------

  playRoll() {
    if (!this._can()) return;
    this._noise({ dur: 0.5, attack: 0.12, gain: 0.12, filter: { type: 'bandpass', f0: 380, f1: 2400, q: 1.6, time: 0.3 }, reverb: 0.15 });
  }

  playBoost() {
    if (!this._can() || !this._gate('boost', 0.3)) return;
    this._noise({ dur: 0.8, attack: 0.08, gain: 0.14, brown: true, filter: { type: 'lowpass', f0: 300, f1: 2400, q: 1.5, time: 0.5 }, reverb: 0.25 });
    this._tone({ type: 'sawtooth', f0: 60, f1: 160, dur: 0.6, gain: 0.06, filter: { type: 'lowpass', f0: 400, f1: 1200 }, reverb: 0.1 });
  }

  playDenied() {
    if (!this._can() || !this._gate('denied', 0.25)) return;
    const t = this.ctx.currentTime;
    this._tone({ type: 'square', f0: 220, t, dur: 0.07, hold: 0.04, gain: 0.04, filter: { type: 'lowpass', f0: 1400 }, reverb: 0 });
    this._tone({ type: 'square', f0: 180, t: t + 0.13, dur: 0.07, hold: 0.04, gain: 0.04, filter: { type: 'lowpass', f0: 1400 }, reverb: 0 });
  }

  playShieldUp() {
    if (!this._can()) return;
    this._tone({ type: 'sine', f0: 260, f1: 980, dur: 0.45, attack: 0.03, gain: 0.08, reverb: 0.4 });
    this._tone({ type: 'triangle', f0: 520, f1: 1960, dur: 0.4, attack: 0.03, gain: 0.035, reverb: 0.4 });
    this._noise({ dur: 0.45, attack: 0.1, gain: 0.04, filter: { type: 'bandpass', f0: 2000, f1: 6000, q: 3 }, reverb: 0.4 });
  }

  playShieldDown() {
    if (!this._can()) return;
    this._tone({ type: 'sine', f0: 900, f1: 180, dur: 0.45, gain: 0.07, reverb: 0.35 });
    this._tone({ type: 'triangle', f0: 1800, f1: 300, dur: 0.35, gain: 0.025, reverb: 0.35 });
  }

  playPowerUp(type) {
    if (!this._can(2)) return;
    const notes = POWERUP_NOTES[type] ?? POWERUP_NOTES.energy;
    const t = this.ctx.currentTime;
    const step = type === 'rapid' ? 0.045 : 0.065;
    notes.forEach((n, i) => {
      const f = midi(n);
      this._tone({ type: 'sine', f0: f, t: t + i * step, dur: 0.45, gain: 0.07, pan: (i / notes.length - 0.5) * 0.6, reverb: 0.45 });
      this._tone({ type: type === 'rapid' ? 'square' : 'triangle', f0: f * 2, t: t + i * step, dur: 0.2, gain: 0.02, reverb: 0.45 });
    });
    if (type === 'shield') this._noise({ dur: 0.6, attack: 0.15, gain: 0.05, filter: { type: 'bandpass', f0: 1500, f1: 7000, q: 4 }, reverb: 0.5 });
  }

  playWarpIn() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._noise({ t, dur: 1.4, attack: 0.9, gain: 0.25, filter: { type: 'bandpass', f0: 200, f1: 4000, q: 2, time: 1.0 }, reverb: 0.6 });
    this._tone({ type: 'sawtooth', f0: 40, f1: 400, t, dur: 1.2, attack: 0.9, gain: 0.08, filter: { type: 'lowpass', f0: 300, f1: 2000 }, reverb: 0.5 });
    this._tone({ type: 'sine', f0: 90, f1: 28, t: t + 1.0, dur: 2.2, gain: 0.5, reverb: 0.6 });
    this._noise({ t: t + 1.0, dur: 2.5, gain: 0.3, brown: true, filter: { type: 'lowpass', f0: 1500, f1: 80 }, reverb: 0.7 });
  }

  // ---------------------------------------------------------------------------
  // Alerts and UI
  // ---------------------------------------------------------------------------

  /** Low-hull alarm: two-tone beep. */
  playAlarm() {
    if (!this._can(2) || !this._gate('alarm', 0.9)) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      this._tone({ type: 'square', f0: 880, t: t + i * 0.3, dur: 0.06, hold: 0.08, gain: 0.04, filter: { type: 'lowpass', f0: 2600 }, reverb: 0.15 });
      this._tone({ type: 'square', f0: 660, t: t + i * 0.3 + 0.15, dur: 0.06, hold: 0.08, gain: 0.04, filter: { type: 'lowpass', f0: 2600 }, reverb: 0.15 });
    }
  }

  /** Capital-ship warning klaxon (boss approach). */
  playKlaxon() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const tt = t + i * 0.9;
      this._tone({ type: 'sawtooth', f0: 220, f1: 165, t: tt, dur: 0.25, attack: 0.04, hold: 0.4, gain: 0.07, filter: { type: 'lowpass', f0: 1200, q: 2 }, reverb: 0.5 });
      this._tone({ type: 'sawtooth', f0: 110, f1: 82, t: tt, dur: 0.25, attack: 0.04, hold: 0.4, gain: 0.06, filter: { type: 'lowpass', f0: 800 }, reverb: 0.5 });
    }
  }

  playCheckpoint() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    [76, 83, 88].forEach((n, i) => {
      this._tone({ type: 'sine', f0: midi(n), t: t + i * 0.11, dur: 1.1, gain: 0.07, reverb: 0.6 });
      this._tone({ type: 'sine', f0: midi(n) * 2.76, t: t + i * 0.11, dur: 0.4, gain: 0.015, reverb: 0.6 });
    });
  }

  playWarp() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._noise({ t, dur: 0.6, attack: 2.0, gain: 0.3, filter: { type: 'bandpass', f0: 150, f1: 5000, q: 1.5, time: 2.2 }, reverb: 0.5 });
    this._tone({ type: 'sawtooth', f0: 50, f1: 1100, sweep: 2.4, t, dur: 0.5, attack: 2.2, gain: 0.07, filter: { type: 'lowpass', f0: 400, f1: 4000, time: 2.2 }, reverb: 0.5 });
    this._tone({ type: 'sine', f0: 70, f1: 30, t: t + 2.3, dur: 2.0, gain: 0.45, reverb: 0.7 });
    this._noise({ t: t + 2.3, dur: 2.4, gain: 0.3, brown: true, filter: { type: 'lowpass', f0: 4000, f1: 100 }, reverb: 0.8 });
  }

  playPortalOpen() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._tone({ type: 'sine', f0: 40, f1: 55, t, dur: 3.5, attack: 1.2, gain: 0.25, reverb: 0.7 });
    this._noise({ t, dur: 3, attack: 1.5, gain: 0.1, filter: { type: 'bandpass', f0: 800, f1: 3200, q: 6, time: 3 }, reverb: 0.8 });
    [60, 67, 72, 76, 79, 84].forEach((n, i) => {
      this._tone({ type: 'triangle', f0: midi(n), t: t + 0.8 + i * 0.16, dur: 2.2, gain: 0.04, pan: (i - 2.5) * 0.25, reverb: 0.8 });
    });
  }

  playVictory() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const prog = [[60, 64, 67, 72], [59, 62, 67, 74], [57, 64, 69, 72], [53, 65, 69, 77], [60, 67, 72, 76]];
    prog.forEach((chord, i) => {
      const tt = t + i * 0.55;
      const last = i === prog.length - 1;
      chord.forEach((n, k) => {
        this._tone({
          type: 'sawtooth', f0: midi(n), t: tt, dur: last ? 3.2 : 0.7, attack: 0.04, gain: 0.04, pan: (k - 1.5) * 0.3, reverb: 0.6,
          filter: { type: 'lowpass', f0: 2600, f1: 900, q: 1 },
        });
      });
      this._tone({ type: 'sine', f0: midi(chord[0] - 12), t: tt, dur: last ? 3.2 : 0.7, gain: 0.12, reverb: 0.3 });
    });
  }

  playDefeat() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    [62, 58, 55, 50].forEach((n, i) => {
      this._tone({ type: 'sawtooth', f0: midi(n), t: t + i * 0.6, dur: i === 3 ? 3 : 0.8, attack: 0.08, gain: 0.05, reverb: 0.7, filter: { type: 'lowpass', f0: 1400, f1: 400 } });
      this._tone({ type: 'sine', f0: midi(n - 24), t: t + i * 0.6, dur: i === 3 ? 3 : 0.8, gain: 0.1, reverb: 0.4 });
    });
  }

  // ---------------------------------------------------------------------------
  // Obstacle course
  // ---------------------------------------------------------------------------

  /** Flying through a nav gate: a chime that climbs with the streak. */
  playGate(streak = 1) {
    if (!this._can(2)) return;
    const t = this.ctx.currentTime;
    const base = 72 + Math.min(streak - 1, 6) * 2;
    [0, 4, 7, 12].forEach((iv, i) => {
      this._tone({ type: 'triangle', f0: midi(base + iv), t: t + i * 0.045, dur: 0.5, gain: 0.06, pan: (i - 1.5) * 0.25, reverb: 0.5 });
    });
    this._noise({ t, dur: 0.35, gain: 0.05, filter: { type: 'bandpass', f0: 3000, f1: 9000, q: 2 }, reverb: 0.4 });
  }

  playGateMiss() {
    if (!this._can(2)) return;
    const t = this.ctx.currentTime;
    this._tone({ type: 'sawtooth', f0: 220, f1: 110, t, dur: 0.35, gain: 0.06, filter: { type: 'lowpass', f0: 900 }, reverb: 0.2 });
  }

  /** Collecting a shard: short pluck, pitch rises along a chain. */
  playShard(chain = 1) {
    if (!this._can() || !this._gate('shard', 0.03)) return;
    const t = this.ctx.currentTime;
    const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
    const note = 76 + scale[Math.min(chain - 1, scale.length - 1)];
    this._tone({ type: 'sine', f0: midi(note), t, dur: 0.18, gain: 0.05, reverb: 0.35 });
    this._tone({ type: 'sine', f0: midi(note) * 2, t, dur: 0.08, gain: 0.015, reverb: 0.35 });
  }

  /** A proximity mine locks on: rapid beeps. */
  playMineArm() {
    if (!this._can(2) || !this._gate('mineArm', 0.15)) return;
    const t = this.ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      this._tone({ type: 'square', f0: 1400, t: t + i * 0.09, dur: 0.04, gain: 0.035, filter: { type: 'lowpass', f0: 3000 }, reverb: 0.1 });
    }
  }

  /** Flying into an energy barrier or laser fence. */
  playBarrierHit() {
    if (!this._can(2) || !this._gate('barrier', 0.1)) return;
    const t = this.ctx.currentTime;
    this._noise({ t, dur: 0.4, gain: 0.22, filter: { type: 'bandpass', f0: 2400, f1: 300, q: 3 }, reverb: 0.3 });
    this._tone({ type: 'sawtooth', f0: 160, f1: 40, t, dur: 0.45, gain: 0.16, crunch: true, filter: { type: 'lowpass', f0: 1200 }, reverb: 0.25 });
  }

  /** Squeezing past a beam: a quick airy swish. */
  playCloseCall() {
    if (!this._can(2) || !this._gate('closeCall', 0.15)) return;
    const t = this.ctx.currentTime;
    this._noise({ t, dur: 0.32, attack: 0.04, gain: 0.12, filter: { type: 'bandpass', f0: 5200, f1: 900, q: 2.2 }, reverb: 0.3 });
    this._tone({ type: 'sine', f0: midi(88), f1: midi(95), t, dur: 0.18, gain: 0.03, reverb: 0.4 });
  }

  /** A blast-door lock gives way: metallic clank. */
  playLockBreak() {
    if (!this._can(2)) return;
    const t = this.ctx.currentTime;
    this._tone({ type: 'square', f0: 340, f1: 120, t, dur: 0.18, gain: 0.06, filter: { type: 'bandpass', f0: 1400, q: 4 }, reverb: 0.3 });
    this._tone({ type: 'triangle', f0: 1240, t: t + 0.02, dur: 0.35, gain: 0.035, reverb: 0.4 });
  }

  /** Blast door blown open: clank, hydraulic hiss and a low rumble. */
  playDoorOpen() {
    if (!this._can(2)) return;
    const t = this.ctx.currentTime;
    this._tone({ type: 'square', f0: 220, f1: 70, t, dur: 0.25, gain: 0.08, filter: { type: 'lowpass', f0: 1600 }, reverb: 0.35 });
    this._noise({ t: t + 0.05, dur: 0.9, attack: 0.05, gain: 0.16, filter: { type: 'highpass', f0: 2600, f1: 900 }, reverb: 0.45 });
    this._tone({ type: 'sawtooth', f0: 55, f1: 38, t, dur: 0.8, gain: 0.09, filter: { type: 'lowpass', f0: 400 }, reverb: 0.3 });
    [0, 4, 7].forEach((iv, i) => {
      this._tone({ type: 'triangle', f0: midi(67 + iv), t: t + 0.12 + i * 0.05, dur: 0.4, gain: 0.04, reverb: 0.5 });
    });
  }

  /** Endless Run cruise speed steps up: a rising turbine sweep. */
  playSpeedUp() {
    if (!this._can(2)) return;
    const t = this.ctx.currentTime;
    this._tone({ type: 'sawtooth', f0: 110, f1: 440, t, dur: 0.9, attack: 0.3, gain: 0.05, filter: { type: 'lowpass', f0: 500, f1: 3200, q: 4 }, reverb: 0.4 });
    this._noise({ t, dur: 0.9, attack: 0.4, gain: 0.07, filter: { type: 'bandpass', f0: 600, f1: 4200, q: 1.4 }, reverb: 0.4 });
  }

  playUIHover() {
    if (!this._can() || !this._gate('uiHover', 0.04)) return;
    this._tone({ type: 'sine', f0: 1500, f1: 1800, dur: 0.045, gain: 0.025, reverb: 0.05 });
  }

  playUIClick() {
    if (!this._can() || !this._gate('uiClick', 0.05)) return;
    const t = this.ctx.currentTime;
    this._tone({ type: 'sine', f0: 900, t, dur: 0.06, gain: 0.05, reverb: 0.1 });
    this._tone({ type: 'sine', f0: 1350, t: t + 0.05, dur: 0.09, gain: 0.045, reverb: 0.15 });
  }

  playUIBack() {
    if (!this._can() || !this._gate('uiClick', 0.05)) return;
    const t = this.ctx.currentTime;
    this._tone({ type: 'sine', f0: 1200, t, dur: 0.06, gain: 0.04, reverb: 0.1 });
    this._tone({ type: 'sine', f0: 800, t: t + 0.05, dur: 0.09, gain: 0.04, reverb: 0.15 });
  }

  /** Short sweep used for level intro cards. */
  playWhoosh() {
    if (!this._can()) return;
    this._noise({ dur: 0.9, attack: 0.35, gain: 0.12, filter: { type: 'bandpass', f0: 300, f1: 3000, q: 1.2, time: 0.7 }, reverb: 0.4 });
  }
}
