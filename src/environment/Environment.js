/**
 * Environment
 * ---------------------------------------------------------------------------
 * Owns everything that forms the backdrop of a level and switches between
 * five visual themes:
 *
 *   belt     Asteroid Belt – blue/purple nebula, blue ocean planet, asteroid belt
 *   ice      The Gauntlet – teal glacial nebula, ringed ice giant, frozen moon
 *   station  Hostile Territory – red/orange nebula, gas giant, destroyed orbital
 *            station, enemy fleet cruising in the distance
 *   toxic    Minefield – green/gold nebula, poisonous world, drifting wrecks
 *   dark     Final Escape – dark system, dim red dwarf, volcanic planet, storm
 *            lightning in the nebula, the hyperspace portal
 *
 * A theme sets: the baked sky cube map + PMREM environment map, nebula cloud
 * billboards, the three scene lights, distance fog (depth cueing), colour
 * grading values for the post-process, space-dust tint and set pieces.
 */
import * as THREE from 'three';
import { NebulaSky, NebulaClouds } from './Nebula.js';
import { Starfield } from './Starfield.js';
import { Planet } from './Planet.js';
import { Portal, HyperspaceTunnel } from './Portal.js';
import { StationWreck, DistantShip } from './Wreckage.js';
import { AsteroidBelt } from '../entities/Asteroid.js';
import { damp, randRange, randSign } from '../utils/MathUtils.js';

export const THEMES = {
  belt: {
    sky: {
      colorA: [0.05, 0.1, 0.32],
      colorB: [0.24, 0.07, 0.36],
      colorC: [0.45, 0.65, 1.2],
      ambient: [0.003, 0.004, 0.009],
      intensity: 0.5,
      seed: 3.7,
      band: 0.14,
      sunStrength: 1,
      galaxies: [
        { dir: [-0.6, 0.35, -0.7], size: 0.035, tilt: 0.45, rotation: 0.6, brightness: 0.55, color: [0.8, 0.85, 1.2] },
        { dir: [0.75, 0.55, 0.2], size: 0.025, tilt: 0.8, rotation: 2.1, brightness: 0.35, color: [1.1, 0.8, 0.7] },
      ],
    },
    sun: { dir: [-0.5, 0.45, 0.4], color: 0xfff2e0, skyColor: 0xfff0dd },
    env: { key: [5, 4.6, 4.2], fill: [0.25, 0.35, 0.9], fillDir: [0.7, 0.1, -0.6], ground: [0.04, 0.03, 0.08] },
    clouds: { colors: [[0.22, 0.35, 0.95], [0.5, 0.18, 0.75], [0.15, 0.5, 0.85]], opacity: 0.32 },
    fog: { color: 0x05070f, near: 240, far: 560 },
    lights: {
      sun: { color: 0xfff1e2, intensity: 3.2 },
      fill: { color: 0x5a6dff, intensity: 0.9, dir: [0.7, -0.1, -0.6] },
      hemi: { sky: 0x3b4a8a, ground: 0x120a1e, intensity: 0.55 },
    },
    grading: { exposure: 1.0, saturation: 1.1, contrast: 1.06, tint: [0.98, 1.0, 1.05], lift: [0.0, 0.004, 0.012], vignette: 0.42 },
    dust: [0.75, 0.85, 1.0],
    planets: [
      {
        type: 'terran', radius: 260, position: [520, -150, -1500],
        colors: [[0.02, 0.08, 0.28], [0.05, 0.25, 0.5], [0.35, 0.42, 0.3], [0.95, 0.97, 1.0]],
        atmosphere: [0.3, 0.6, 1.4], seed: 2.1, tilt: 0.35, spin: 0.006, atmosphereStrength: 0.75, sunColor: [1.15, 1.1, 1.05],
      },
      {
        type: 'rock', radius: 42, position: [-420, 210, -1700],
        colors: [[0.25, 0.24, 0.23], [0.45, 0.43, 0.4], [0.6, 0.58, 0.55], [0.15, 0.14, 0.14]],
        atmosphere: [0.2, 0.25, 0.35], seed: 5.5, tilt: 0.1, spin: 0.01, atmosphereStrength: 0.25,
      },
    ],
    decor: { belt: true, station: false, ships: 0, lightning: false },
  },

  station: {
    sky: {
      colorA: [0.32, 0.06, 0.03],
      colorB: [0.42, 0.18, 0.04],
      colorC: [1.2, 0.55, 0.2],
      ambient: [0.008, 0.003, 0.002],
      intensity: 0.48,
      seed: 11.3,
      band: 0.1,
      sunStrength: 1.4,
      galaxies: [{ dir: [-0.5, 0.6, -0.55], size: 0.03, tilt: 0.5, rotation: 1.2, brightness: 0.4, color: [1.1, 0.8, 0.6] }],
    },
    sun: { dir: [0.55, 0.28, -0.78], color: 0xffb27a, skyColor: 0xffa060 },
    env: { key: [6, 3.2, 1.6], fill: [0.7, 0.25, 0.12], fillDir: [-0.6, 0.4, 0.6], ground: [0.06, 0.02, 0.02] },
    clouds: { colors: [[0.9, 0.3, 0.08], [0.75, 0.12, 0.06], [1.0, 0.5, 0.15]], opacity: 0.3 },
    fog: { color: 0x0e0503, near: 240, far: 560 },
    lights: {
      sun: { color: 0xffb684, intensity: 3.0 },
      fill: { color: 0xff6a3a, intensity: 1.1, dir: [-0.6, 0.4, 0.6] },
      hemi: { sky: 0x6a3020, ground: 0x10060a, intensity: 0.5 },
    },
    grading: { exposure: 1.0, saturation: 1.08, contrast: 1.08, tint: [1.05, 0.99, 0.94], lift: [0.012, 0.004, 0.0], vignette: 0.45 },
    dust: [1.0, 0.75, 0.6],
    planets: [
      {
        type: 'gas', radius: 380, position: [-640, 120, -1800],
        colors: [[0.55, 0.28, 0.12], [0.85, 0.55, 0.3], [0.4, 0.15, 0.08], [0.95, 0.8, 0.6]],
        atmosphere: [1.2, 0.55, 0.25], seed: 7.3, tilt: 0.25, spin: 0.004, atmosphereStrength: 1,
        rings: { colorA: [0.6, 0.45, 0.32], colorB: [0.3, 0.2, 0.15], tilt: 0.4 },
      },
    ],
    decor: { belt: false, station: true, ships: 3, lightning: false },
  },

  ice: {
    sky: {
      colorA: [0.02, 0.16, 0.24],
      colorB: [0.08, 0.22, 0.36],
      colorC: [0.55, 1.1, 1.3],
      ambient: [0.003, 0.007, 0.01],
      intensity: 0.5,
      seed: 31.7,
      band: 0.16,
      sunStrength: 1.2,
      galaxies: [
        { dir: [0.6, 0.45, -0.65], size: 0.032, tilt: 0.6, rotation: 1.6, brightness: 0.45, color: [0.8, 1.0, 1.2] },
      ],
    },
    sun: { dir: [0.45, 0.5, -0.7], color: 0xe8f6ff, skyColor: 0xd8f0ff },
    env: { key: [4.6, 5.0, 5.4], fill: [0.2, 0.55, 0.75], fillDir: [-0.6, -0.2, 0.6], ground: [0.02, 0.05, 0.07] },
    clouds: { colors: [[0.15, 0.6, 0.8], [0.25, 0.45, 0.95], [0.12, 0.75, 0.7]], opacity: 0.3 },
    fog: { color: 0x04090d, near: 240, far: 560 },
    lights: {
      sun: { color: 0xeaf6ff, intensity: 3.3 },
      fill: { color: 0x4fd0ff, intensity: 1.0, dir: [-0.6, -0.2, 0.6] },
      hemi: { sky: 0x2a5a70, ground: 0x08121a, intensity: 0.55 },
    },
    grading: { exposure: 1.02, saturation: 1.06, contrast: 1.07, tint: [0.96, 1.01, 1.05], lift: [0.0, 0.008, 0.012], vignette: 0.42 },
    dust: [0.7, 0.95, 1.0],
    planets: [
      {
        type: 'gas', radius: 340, position: [600, 160, -1750],
        colors: [[0.55, 0.72, 0.85], [0.8, 0.9, 0.95], [0.35, 0.55, 0.7], [0.95, 0.98, 1.0]],
        atmosphere: [0.4, 0.8, 1.2], seed: 4.4, tilt: -0.3, spin: 0.004, atmosphereStrength: 0.9,
        rings: { colorA: [0.7, 0.8, 0.9], colorB: [0.35, 0.45, 0.55], tilt: -0.35 },
      },
      {
        type: 'rock', radius: 55, position: [-480, -190, -1500],
        colors: [[0.6, 0.66, 0.72], [0.8, 0.85, 0.9], [0.92, 0.95, 0.98], [0.45, 0.5, 0.56]],
        atmosphere: [0.4, 0.6, 0.8], seed: 8.2, tilt: 0.2, spin: 0.008, atmosphereStrength: 0.3,
      },
    ],
    decor: { belt: true, station: false, ships: 0, lightning: false },
  },

  toxic: {
    sky: {
      colorA: [0.04, 0.16, 0.05],
      colorB: [0.2, 0.22, 0.03],
      colorC: [0.6, 1.1, 0.3],
      ambient: [0.004, 0.008, 0.003],
      intensity: 0.46,
      seed: 41.9,
      band: 0.11,
      sunStrength: 1.1,
      galaxies: [{ dir: [-0.55, 0.5, -0.65], size: 0.03, tilt: 0.4, rotation: 2.4, brightness: 0.35, color: [1.0, 1.1, 0.7] }],
    },
    sun: { dir: [-0.5, 0.4, -0.75], color: 0xf4ffd0, skyColor: 0xe8ffb0 },
    env: { key: [4.2, 4.8, 2.6], fill: [0.35, 0.7, 0.2], fillDir: [0.6, -0.3, 0.6], ground: [0.03, 0.05, 0.02] },
    clouds: { colors: [[0.35, 0.75, 0.15], [0.7, 0.65, 0.1], [0.15, 0.55, 0.3]], opacity: 0.3 },
    fog: { color: 0x050a04, near: 240, far: 560 },
    lights: {
      sun: { color: 0xf0ffd6, intensity: 3.0 },
      fill: { color: 0x7dff5a, intensity: 0.9, dir: [0.6, -0.3, 0.6] },
      hemi: { sky: 0x3a5a20, ground: 0x0a1006, intensity: 0.5 },
    },
    grading: { exposure: 1.0, saturation: 1.05, contrast: 1.08, tint: [0.99, 1.03, 0.95], lift: [0.004, 0.01, 0.0], vignette: 0.46 },
    dust: [0.85, 1.0, 0.6],
    planets: [
      {
        type: 'lava', radius: 320, position: [-600, -220, -1700],
        colors: [[0.06, 0.08, 0.04], [0.12, 0.16, 0.07], [0.2, 0.24, 0.1], [0.05, 0.06, 0.03]],
        atmosphere: [0.6, 1.2, 0.3], glow: [0.8, 3.2, 0.4], seed: 12.6, tilt: 0.4, spin: 0.005, atmosphereStrength: 0.85,
      },
    ],
    decor: { belt: false, station: false, ships: 2, lightning: false },
  },

  dark: {
    sky: {
      colorA: [0.06, 0.02, 0.1],
      colorB: [0.22, 0.03, 0.08],
      colorC: [0.7, 0.2, 0.55],
      ambient: [0.002, 0.001, 0.003],
      intensity: 0.42,
      seed: 23.9,
      band: 0.07,
      sunStrength: 0.7,
      galaxies: [{ dir: [0.5, 0.4, -0.75], size: 0.03, tilt: 0.35, rotation: 0.4, brightness: 0.3, color: [0.9, 0.7, 1.2] }],
    },
    sun: { dir: [-0.35, 0.55, -0.75], color: 0xff8a6a, skyColor: 0xff6040 },
    env: { key: [3.2, 1.6, 1.4], fill: [0.35, 0.12, 0.5], fillDir: [0.5, -0.5, 0.6], ground: [0.03, 0.01, 0.03] },
    clouds: { colors: [[0.5, 0.1, 0.45], [0.7, 0.12, 0.2], [0.3, 0.1, 0.6]], opacity: 0.3 },
    fog: { color: 0x050206, near: 260, far: 620 },
    lights: {
      sun: { color: 0xffa58a, intensity: 2.4 },
      fill: { color: 0x9a46ff, intensity: 1.0, dir: [0.5, -0.5, 0.6] },
      hemi: { sky: 0x3a1a4a, ground: 0x080308, intensity: 0.45 },
    },
    grading: { exposure: 1.02, saturation: 1.04, contrast: 1.1, tint: [1.02, 0.97, 1.04], lift: [0.008, 0.0, 0.012], vignette: 0.5 },
    dust: [0.9, 0.7, 1.0],
    planets: [
      {
        type: 'lava', radius: 300, position: [560, -260, -1650],
        colors: [[0.05, 0.04, 0.04], [0.12, 0.09, 0.08], [0.2, 0.15, 0.12], [0.04, 0.03, 0.03]],
        atmosphere: [1.0, 0.3, 0.15], glow: [3.5, 0.9, 0.2], seed: 9.1, tilt: 0.5, spin: 0.005, atmosphereStrength: 0.8,
      },
    ],
    decor: { belt: false, station: false, ships: 0, lightning: true },
  },
};

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

export class Environment {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    const scene = game.scene;
    const preset = game.settings.preset;

    this.starfield = new Starfield(scene);
    this.starfield.setQuality(preset);
    this.sky = new NebulaSky(game.renderer.renderer, preset.skyResolution);
    this.clouds = new NebulaClouds(scene, game.renderer.renderer, 14);

    // Fixed light rig (constant light count -> no shader recompiles between levels)
    this.sunLight = new THREE.DirectionalLight(0xffffff, 3);
    this.fillLight = new THREE.DirectionalLight(0x6688ff, 1);
    this.hemiLight = new THREE.HemisphereLight(0x334466, 0x110811, 0.5);
    this.flashLight = new THREE.PointLight(0xff5577, 0, 900, 1.2); // lightning flashes
    this.flashLight.position.set(0, 160, -380);
    scene.add(this.sunLight, this.sunLight.target, this.fillLight, this.fillLight.target, this.hemiLight, this.flashLight);

    scene.fog = new THREE.Fog(0x05070f, 240, 560);

    this.portal = new Portal(scene, game.materials.playerHull);
    this.tunnel = new HyperspaceTunnel(scene);

    this.planets = [];
    this.belt = null;
    this.station = null;
    this.ships = [];
    this.theme = null;
    this.themeName = null;
    this.giantTimer = 0;
    this.debrisTimer = 0;
    this.stormTimer = 2;
    this.flash = 0;
    this.approach = 0;
    this.sunDir = new THREE.Vector3();
  }

  /**
   * Switches the backdrop. Expensive (re-bakes the sky) so it is only called
   * during transitions, hidden behind a fade.
   */
  setTheme(name) {
    const theme = THEMES[name];
    if (!theme) throw new Error(`Unknown theme ${name}`);
    const game = this.game;
    const scene = game.scene;
    this.theme = theme;
    this.themeName = name;

    // ---- sky and image-based lighting -----------------------------------------------
    const baked = this.sky.bake(theme);
    scene.background = baked.background;
    scene.backgroundIntensity = game.level.isEndless && game.level.phase !== 'idle' ? 0.52 : 1;
    scene.environment = baked.environment;
    scene.environmentIntensity = 1;
    this.clouds.setTheme(theme, game.settings.preset.nebulaClouds);

    // ---- direct lights ------------------------------------------------------------
    this.sunDir.set(...theme.sun.dir).normalize();
    this.sunLight.position.copy(this.sunDir).multiplyScalar(100);
    this.sunLight.color.setHex(theme.lights.sun.color);
    this.sunLight.intensity = theme.lights.sun.intensity;
    this.fillLight.position.set(...theme.lights.fill.dir).normalize().multiplyScalar(100);
    this.fillLight.color.setHex(theme.lights.fill.color);
    this.fillLight.intensity = theme.lights.fill.intensity;
    this.hemiLight.color.setHex(theme.lights.hemi.sky);
    this.hemiLight.groundColor.setHex(theme.lights.hemi.ground);
    this.hemiLight.intensity = theme.lights.hemi.intensity;
    this.baseHemi = theme.lights.hemi.intensity;

    scene.fog.color.setHex(theme.fog.color);
    scene.fog.near = theme.fog.near;
    scene.fog.far = theme.fog.far;

    // ---- grading ----------------------------------------------------------------------
    const fx = game.renderer.fx;
    const g = theme.grading;
    fx.exposure = g.exposure;
    fx.saturation = g.saturation;
    fx.contrast = g.contrast;
    fx.tint.set(...g.tint);
    fx.lift.set(...g.lift);
    fx.vignette = g.vignette;
    this.starfield.setDustColor(theme.dust);

    // ---- planets ------------------------------------------------------------------------
    for (const p of this.planets) {
      scene.remove(p.group);
      p.dispose();
    }
    this.planets = theme.planets.map((o) => {
      const planet = new Planet(o);
      planet.setSunDirection(this.sunDir);
      scene.add(planet.group);
      return planet;
    });

    // ---- set pieces ----------------------------------------------------------------------
    if (theme.decor.belt && !this.belt) {
      this.belt = new AsteroidBelt(scene, game.materials.rockFar, 700);
    } else if (!theme.decor.belt && this.belt) {
      this.belt.dispose();
      this.belt = null;
    }
    if (theme.decor.station && !this.station) {
      this.station = new StationWreck(game.materials);
      scene.add(this.station.group);
    } else if (!theme.decor.station && this.station) {
      this.station.dispose();
      this.station = null;
    }
    if (this.station) this.station.group.position.set(-330, 60, -1500);

    for (const s of this.ships) s.dispose();
    this.ships = [];
    for (let i = 0; i < theme.decor.ships; i++) {
      const ship = new DistantShip(game.materials, randRange(1.6, 2.4));
      scene.add(ship.group);
      this.ships.push(ship);
      this._launchShip(ship, true);
    }

    this.portal.hide();
    this.game.lightning?.clear();
    this.flash = 0;
    this.giantTimer = 1;
    this.debrisTimer = 0;
  }

  _launchShip(ship, initial) {
    const dir = randSign();
    const z = randRange(-1500, -950);
    const x = initial ? randRange(-500, 500) : -dir * 900;
    _v.set(x, randRange(40, 240), z);
    _w.set(dir, randRange(-0.04, 0.04), randRange(-0.15, 0.1));
    ship.launch(_v, _w, randRange(10, 20));
  }

  /** Thunder-storm in the nebula (level 3): distant branching bolts + light flashes. */
  _updateStorm(dt) {
    this.stormTimer -= dt;
    if (this.stormTimer <= 0) {
      this.stormTimer = randRange(1.2, 4.5);
      const lightning = this.game.lightning;
      const x = randRange(-500, 500);
      const y = randRange(60, 260);
      const z = randRange(-900, -600);
      _v.set(x, y, z);
      _w.set(x + randRange(-160, 160), y - randRange(120, 300), z + randRange(-80, 80));
      lightning.setColor(1.6, 0.9, 3.2);
      lightning.strike(_v, _w, randRange(0.18, 0.4), 0.22);
      this.flashLight.position.set(x * 0.5, y * 0.6, -300);
      this.flash = 1;
      if (Math.random() < 0.6) this.game.audio.playZap();
    }
  }

  /**
   * @param {number} dt
   * @param {number} time
   * @param {number} speed   world speed (units/s)
   * @param {number} boost   0..1
   * @param {boolean} inPlay gameplay running (spawns decorative debris)
   */
  update(dt, time, speed, boost, inPlay) {
    const game = this.game;
    const camera = game.camera.camera;
    const calm = game.level.isEndless && game.level.phase !== 'idle';
    this.starfield.update(dt, camera, speed, boost, time, game.renderer.bufferHeight, game.renderer.pixelRatio, calm);
    this.clouds.update(time);

    // Planets and stations creep closer: large-scale parallax shows progress.
    const approach = inPlay ? speed * 0.06 : 0.5;
    for (const p of this.planets) p.update(dt, time, approach * 0.5);
    this.belt?.update(dt);
    if (this.station) {
      this.station.update(dt, time);
      this.station.group.position.z += approach * dt * 1.4;
      if (this.station.group.position.z > -500) this.station.group.position.z = -500;
    }
    for (const s of this.ships) {
      s.update(dt, time);
      if (Math.abs(s.group.position.x) > 1000) this._launchShip(s, false);
    }

    // Huge decorative asteroids and wreck debris drifting past.
    if (inPlay && this.theme) {
      this.giantTimer -= dt;
      if (this.giantTimer <= 0) {
        this.giantTimer = this.themeName === 'belt' ? randRange(3, 6) : randRange(7, 12);
        game.asteroids.spawnGiant(speed);
      }
      if (this.theme.decor.station) {
        this.debrisTimer -= dt;
        if (this.debrisTimer <= 0) {
          this.debrisTimer = randRange(0.6, 1.4);
          const side = randSign();
          _v.set(side * randRange(36, 90), randRange(-30, 30), -480);
          _w.set(randRange(-2, 2), randRange(-2, 2), 0);
          game.asteroids.spawn({ position: _v, velocity: _w, size: randRange(1.2, 3.2), debris: true, decor: true });
        }
      }
    }

    if (this.theme?.decor.lightning && !calm) this._updateStorm(dt);
    this.flash = damp(this.flash, 0, 5, dt);
    this.flashLight.intensity = this.flash * 9000;
    this.hemiLight.intensity = (this.baseHemi ?? 0.5) + this.flash * 0.8;

    this.portal.update(dt, game.renderer.bufferHeight, camera.fov);
  }

  setQuality(preset) {
    this.starfield.setQuality(preset);
    if (this.theme) this.clouds.setTheme(this.theme, preset.nebulaClouds);
  }
}
