/**
 * Player
 * ---------------------------------------------------------------------------
 * The player's spacecraft: movement physics, banking, barrel rolls, boost,
 * dual laser cannons, deployable shield, damage model and all ship-level
 * visual effects (engine flames and trails, nav lights, recoil, muzzle
 * flashes, shield bubble, damage smoke).
 *
 * Scene graph:
 *   group  (translation: position inside the play area)
 *   └─ pivot (rotation: yaw, pitch, bank + barrel roll, order YXZ)
 *       ├─ ship model (procedural, or a custom GLB)
 *       └─ shield bubble
 *
 * Movement is velocity based. Input sets a target velocity; the actual
 * velocity approaches it with exponential damping (acceleration and
 * deceleration), and position integrates velocity * dt (frame-rate
 * independent). The ship is clamped to the playable area.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildPlayerShip } from '../models/PlayerShipModel.js';
import { Loadout, SHIPS } from '../systems/Loadout.js';
import { createShieldMaterial } from '../models/Materials.js';
import { damp, clamp, Easing } from '../utils/MathUtils.js';

/** Half extents of the playable area (world units). */
export const PLAYER_BOUNDS = { x: 16, y: 9 };

/** Custom model support: drop a GLB at public/assets/models/player-ship.glb. */
export const CUSTOM_MODEL_CONFIG = {
  path: 'assets/models/player-ship.glb',
  rotationY: Math.PI, // glTF models face +Z; the ship flies towards -Z
  length: 5.4, // longest dimension after normalisation
  offset: [0, 0, 0],
};

const MAX_SPEED_X = 19;
const MAX_SPEED_Y = 14;
const ROLL_TIME = 0.55;
const FIRE_RATE = 7.5;
const RAPID_FIRE_RATE = 15;
const SHOT_ENERGY = 1.1;
const BOOST_DRAIN = 20;
const ENERGY_REGEN = 6;
const SHIELD_DRAIN = 7;
const SHIELD_REGEN = 4.5;
const SHIELD_MIN_TO_ACTIVATE = 15;

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _dir = new THREE.Vector3();

export class Player {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.group = new THREE.Group();
    this.group.name = 'Player';
    this.pivot = new THREE.Group();
    this.pivot.rotation.order = 'YXZ';
    this.group.add(this.pivot);
    game.scene.add(this.group);

    this.loadout = new Loadout();
    this.ships = new Map();
    this.ship = buildPlayerShip(game.materials, this.loadout.id, this.loadout.ship);
    this.ships.set(this.loadout.id, this.ship);
    this.lastSeen = new THREE.Vector3();
    this.cloakOutline = null;
    this.pivot.add(this.ship.root);
    this.customModel = null;

    // Energy shield bubble (hexagonal Fresnel shader)
    this.shieldMaterial = createShieldMaterial(new THREE.Color(0.35, 1.2, 3.2));
    this.shieldMaterial.uniforms.uStrength.value = 0;
    this.shieldMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), this.shieldMaterial);
    this.shieldMesh.scale.set(2.8, 1.35, 3.5);
    this.shieldMesh.position.z = -0.1;
    this.shieldMesh.visible = false;
    this.shieldMesh.renderOrder = 10;
    this.pivot.add(this.shieldMesh);

    // Lights travelling with the ship
    this.muzzleLight = new THREE.PointLight(0x66ccff, 0, 14, 2);
    this.group.add(this.muzzleLight);
    this.engineLight = new THREE.PointLight(0x3b8cff, 2.5, 8, 2);
    this.engineLight.position.set(0, 0, 3);
    this.group.add(this.engineLight);

    this.velocity = new THREE.Vector3();
    this.previousPosition = new THREE.Vector3();
    this.colliders = [
      { local: new THREE.Vector3(0, 0, -0.4), r: 1.05, world: new THREE.Vector3() },
      { local: new THREE.Vector3(1.6, -0.15, 1.0), r: 0.6, world: new THREE.Vector3() },
      { local: new THREE.Vector3(-1.6, -0.15, 1.0), r: 0.6, world: new THREE.Vector3() },
    ];
    this.shieldCollider = { r: 3.0, world: new THREE.Vector3() };
    this.trailTimer = 0;
    this.smokeTimer = 0;
    this.reset();
  }

  selectShip(id) {
    if (!Object.hasOwn(SHIPS, id) || id === this.loadout.id) return;
    if (!this.ships.has(id)) this.ships.set(id, buildPlayerShip(this.game.materials, id, SHIPS[id]));
    this.pivot.remove(this.ship.root);
    this.ship = this.ships.get(id);
    this.loadout.id = id;
    this.pivot.add(this.ship.root);
    if (id === 'phantom' && !this.cloakOutline) {
      // Leave the pilot a faint outline for steering between obstacles.
      this.cloakOutline = new THREE.LineSegments(
        new THREE.EdgesGeometry(this.ship.hullGeometry, 25),
        new THREE.LineBasicMaterial({ color: 0x66faff, transparent: true, opacity: 0.36, depthWrite: false }),
      );
      this.pivot.add(this.cloakOutline);
    }
    this.reset();
  }

  buyUpgrade(key) {
    const oldHull = this.loadout.hull;
    const oldShield = this.loadout.shield;
    if (!this.loadout.buy(key, this.game.score.score)) return false;
    this.hull += this.loadout.hull - oldHull;
    this.shield += this.loadout.shield - oldShield;
    this.abilityCooldown = Math.min(this.abilityCooldown, this.loadout.cooldown);
    return true;
  }

  get hullFraction() {
    return this.hull / this.loadout.hull;
  }

  get cloaked() {
    return this.abilityTime > 0 && this.loadout.id === 'phantom';
  }

  get targetPosition() {
    return this.cloaked ? this.lastSeen : this.position;
  }

  get reinforced() {
    return this.abilityTime > 0 && this.loadout.id === 'vanguard';
  }

  get distorting() {
    return this.abilityTime > 0 && this.loadout.id === 'eclipse';
  }

  updateAbility(dt, controllable) {
    this.abilityTime = Math.max(0, this.abilityTime - dt);
    this.abilityCooldown = Math.max(0, this.abilityCooldown - dt);
    if (!controllable || !this.game.input.wasPressed('ability')) return;
    if (this.abilityCooldown > 0) {
      this.game.audio.playDenied();
      return;
    }
    this.lastSeen.copy(this.position);
    this.abilityTime = this.loadout.ship.duration;
    this.abilityCooldown = this.loadout.cooldown;
    this.game.audio.playShieldUp();
    this.game.effects.shockwave(this.position, 6, new THREE.Color(0.5, 2, 4));
  }

  /** Restores the ship to its launch state (used on restart). */
  reset() {
    this.abilityCooldown = 0;
    this.abilityTime = 0;
    this.hull = this.loadout.hull;
    this.ship.root.visible = true;
    if (this.cloakOutline) this.cloakOutline.visible = false;
    this.sinceHit = 0;
    this.shield = this.loadout.shield;
    this.energy = 100;
    this.alive = true;
    this.shieldActive = false;
    this.shieldVisual = 0;
    this.shieldBoostTime = 0;
    this.shieldRegenDelay = 0;
    this.rapidFireTime = 0;
    this.invulnerable = 0;
    this.boosting = false;
    this.boostAmount = 0;
    this.fireCooldown = 0;
    this.nextCannon = 0;
    this.bank = 0;
    this.pitch = 0;
    this.yaw = 0;
    this.rollTimer = 0;
    this.rollDir = 0;
    this.rollCooldown = 0;
    this.outOfEnergyTimer = 0;
    this.velocity.set(0, 0, 0);
    this.group.position.set(0, -0.5, 0);
    this.previousPosition.copy(this.group.position);
    this.group.visible = true;
    this.pivot.rotation.set(0, 0, 0);
    this.shieldMesh.visible = false;
    this.shieldMaterial.uniforms.uStrength.value = 0;
    for (const c of this.ship.cannons) {
      c.recoil = 0;
      c.flashTime = 0;
      c.flash.visible = false;
    }
  }

  get position() {
    return this.group.position;
  }

  get isRolling() {
    return this.rollTimer > 0;
  }

  // ---------------------------------------------------------------------------
  // Custom GLB model
  // ---------------------------------------------------------------------------

  /**
   * Loads public/assets/models/player-ship.glb if it exists (resolved at
   * build time, see vite.config.js). Falls back silently to the procedural
   * ship when the file is absent or fails to parse.
   */
  async loadCustomModel() {
    const available = typeof __OPTIONAL_ASSETS__ !== 'undefined' ? __OPTIONAL_ASSETS__ : [];
    if (!available.includes(CUSTOM_MODEL_CONFIG.path)) return false;
    try {
      const gltf = await new GLTFLoader().loadAsync(import.meta.env.BASE_URL + CUSTOM_MODEL_CONFIG.path);
      const model = gltf.scene;
      const bbox = new THREE.Box3().setFromObject(model);
      const size = bbox.getSize(new THREE.Vector3());
      const center = bbox.getCenter(new THREE.Vector3());
      const scale = CUSTOM_MODEL_CONFIG.length / Math.max(size.x, size.y, size.z, 1e-6);
      model.position.sub(center);
      const wrapper = new THREE.Group();
      wrapper.add(model);
      wrapper.scale.setScalar(scale);
      wrapper.rotation.y = CUSTOM_MODEL_CONFIG.rotationY;
      wrapper.position.set(...CUSTOM_MODEL_CONFIG.offset);
      model.traverse((o) => {
        if (o.isMesh && o.material) o.material.envMapIntensity = 1;
      });
      for (const m of this.ship.meshes) m.visible = false;
      for (const c of this.ship.cannons) c.barrel.visible = false;
      for (const l of this.ship.navLights) {
        l.bulb.visible = false;
        l.sprite.visible = false;
      }
      // move the engine flames to the rear of the custom model
      wrapper.updateMatrixWorld(true);
      const rearBox = new THREE.Box3().setFromObject(wrapper);
      for (const f of this.ship.flames) {
        f.outer.position.z = rearBox.max.z;
        f.core.position.z = rearBox.max.z;
      }
      this.ship.root.add(wrapper);
      this.customModel = wrapper;
      return true;
    } catch (err) {
      console.warn('[VOID ESCAPE] Custom player model could not be loaded — using the procedural ship.', err);
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Queries used by the camera, HUD and collision system
  // ---------------------------------------------------------------------------

  getCockpitWorldPosition(out) {
    return this.ship.cockpit.getWorldPosition(out);
  }

  getForward(out) {
    return out.set(0, 0, -1).applyQuaternion(this.pivot.getWorldQuaternion(_v2q));
  }

  getUp(out) {
    return out.set(0, 1, 0).applyQuaternion(this.pivot.getWorldQuaternion(_v2q));
  }

  /** Updates world-space collision spheres from the current transform. */
  updateColliders() {
    this.pivot.updateWorldMatrix(true, false);
    for (const c of this.colliders) c.world.copy(c.local).applyMatrix4(this.pivot.matrixWorld);
    this.shieldCollider.world.copy(this.group.position);
  }

  /** True while the shield bubble blocks incoming damage. */
  get shielded() {
    return this.shieldActive || this.shieldBoostTime > 0 || this.reinforced;
  }

  // ---------------------------------------------------------------------------
  // Per-frame update
  // ---------------------------------------------------------------------------

  /**
   * @param {number} dt
   * @param {import('../core/InputManager.js').InputManager} input
   * @param {boolean} controllable  false during cutscenes / menus
   */
  update(dt, input, controllable = true) {
    const game = this.game;
    if (!this.alive) return;
    const pos = this.group.position;

    // ---- Steering ------------------------------------------------------------------
    this.previousPosition.copy(pos);
    // Extra lateral speed at high cruise speeds, with consistent steering and braking.
    const stress = game.level.speedStress;
    const agility = this.loadout.agility;
    const slip = game.level.isEndless ? agility * 1.6 : agility;
    const reach = (1 + stress * 0.2) * agility;
    const ax = controllable ? input.axisX() : 0;
    let ay = controllable ? input.axisY() : 0;
    if (game.settings.get('invertY')) ay = -ay;
    this.velocity.x = damp(this.velocity.x, ax * MAX_SPEED_X * reach, ax !== 0 ? 5.5 * agility : 3.8 * slip, dt);
    this.velocity.y = damp(this.velocity.y, ay * MAX_SPEED_Y * reach, ay !== 0 ? 5.5 * agility : 3.8 * slip, dt);

    // ---- Barrel roll (Q / E): quick sidestep with brief projectile evasion -------------------
    this.rollCooldown -= dt;
    if (controllable && this.rollCooldown <= 0) {
      const left = input.wasPressed('rollLeft');
      const right = input.wasPressed('rollRight');
      if (left || right) {
        this.rollDir = left ? -1 : 1;
        this.rollTimer = ROLL_TIME;
        this.rollCooldown = 1.0;
        this.velocity.x += this.rollDir * 26;
        game.audio.playRoll();
      }
    }
    let rollAngle = 0;
    if (this.rollTimer > 0) {
      this.rollTimer -= dt;
      const p = clamp(1 - this.rollTimer / ROLL_TIME, 0, 1);
      rollAngle = -this.rollDir * Math.PI * 2 * Easing.inOutCubic(p);
    }

    // ---- Integrate position and clamp to the playable area ----------------------------
    pos.x += this.velocity.x * dt;
    pos.y += this.velocity.y * dt;
    if (pos.x > PLAYER_BOUNDS.x) {
      pos.x = PLAYER_BOUNDS.x;
      if (this.velocity.x > 0) this.velocity.x = 0;
    } else if (pos.x < -PLAYER_BOUNDS.x) {
      pos.x = -PLAYER_BOUNDS.x;
      if (this.velocity.x < 0) this.velocity.x = 0;
    }
    if (pos.y > PLAYER_BOUNDS.y) {
      pos.y = PLAYER_BOUNDS.y;
      if (this.velocity.y > 0) this.velocity.y = 0;
    } else if (pos.y < -PLAYER_BOUNDS.y) {
      pos.y = -PLAYER_BOUNDS.y;
      if (this.velocity.y < 0) this.velocity.y = 0;
    }
    // Boosting pushes the ship slightly forward in the frame (camera lag sells the speed).
    pos.z = damp(pos.z, -this.boostAmount * 1.4, 3, dt);

    // ---- Banking: roll into turns, pitch with climb, slight yaw ---------------------------------
    this.bank = damp(this.bank, (-this.velocity.x / MAX_SPEED_X) * 0.8, 6, dt);
    this.pitch = damp(this.pitch, (this.velocity.y / MAX_SPEED_Y) * 0.28, 6, dt);
    this.yaw = damp(this.yaw, (-this.velocity.x / MAX_SPEED_X) * 0.14, 6, dt);
    this.pivot.rotation.set(this.pitch, this.yaw, this.bank + rollAngle);

    // ---- Boost (Shift) ------------------------------------------------------------------------
    const wantBoost = controllable && input.isDown('boost') && this.energy > (this.boosting ? 0.5 : 8);
    if (wantBoost && !this.boosting) game.audio.playBoost();
    this.boosting = wantBoost;
    const energyCost = 1 - this.loadout.ranks.efficiency * 0.1;
    if (this.boosting) this.energy = Math.max(0, this.energy - BOOST_DRAIN * energyCost * dt);
    else this.energy = Math.min(100, this.energy + ENERGY_REGEN * dt);
    this.boostAmount = damp(this.boostAmount, this.boosting ? 1 : 0, 3.5, dt);

    // ---- Weapons (Space) -----------------------------------------------------------------------
    this.fireCooldown -= dt;
    this.rapidFireTime = Math.max(0, this.rapidFireTime - dt);
    this.outOfEnergyTimer -= dt;
    if (controllable && input.isDown('fire') && this.fireCooldown <= 0) {
      const rapid = this.rapidFireTime > 0;
      const cost = rapid ? 0 : SHOT_ENERGY * energyCost;
      if (this.energy >= cost) {
        this.fire();
        this.energy -= cost;
        this.fireCooldown = 1 / (rapid ? RAPID_FIRE_RATE : FIRE_RATE);
      } else {
        this.fireCooldown = 0.3;
        if (this.outOfEnergyTimer <= 0) {
          this.outOfEnergyTimer = 1.5;
          game.hud.notify('WEAPONS RECHARGING — LOW ENERGY', 'warn');
          game.audio.playDenied();
        }
      }
    }

    // ---- Shield (R) ---------------------------------------------------------------------------
    if (controllable && input.wasPressed('shield')) {
      if (this.shieldActive) this.setShield(false);
      else if (this.shield >= SHIELD_MIN_TO_ACTIVATE) this.setShield(true);
      else {
        game.hud.notify('SHIELD CHARGE TOO LOW', 'warn');
        game.audio.playDenied();
      }
    }
    this.shieldBoostTime = Math.max(0, this.shieldBoostTime - dt);
    this.shieldRegenDelay -= dt;
    if (this.shieldActive && !this.reinforced) {
      this.shield -= SHIELD_DRAIN * dt;
      if (this.shield <= 0) {
        this.shield = 0;
        this.setShield(false);
        game.hud.notify('SHIELD DEPLETED', 'warn');
      }
    } else if (this.shieldRegenDelay <= 0) {
      this.shield = Math.min(this.loadout.shield, this.shield + (SHIELD_REGEN + this.loadout.ranks.shield) * dt);
    }
    this.invulnerable = Math.max(0, this.invulnerable - dt);

    // Easier difficulties slowly patch the hull once out of the line of fire.
    this.sinceHit += dt;
    const regen = game.settings.difficulty.hullRegen;
    if (regen > 0 && this.sinceHit > 4) this.repair(regen * dt);

    this.updateVisuals(dt);
    this.updateColliders();
  }

  /** Engine flames, trails, lights, recoil, shield bubble, damage effects. */
  updateVisuals(dt, menuMode = false) {
    const game = this.game;
    const t = game.elapsed;
    const ship = this.ship;

    // engine flames
    for (const m of ship.flameMaterials) m.uniforms.uTime.value = t;
    const flicker = 1 + Math.sin(t * 37) * 0.04 + Math.sin(t * 91) * 0.03;
    for (const f of ship.flames) {
      const len = (f.main ? 1.15 : 0.55) * (1 + this.boostAmount * (f.main ? 2.3 : 1.6)) * flicker;
      const r = f.radius * (1.25 + this.boostAmount * 0.15);
      f.outer.scale.set(r, r, len);
      f.core.scale.set(r * 0.5, r * 0.5, len * 0.6);
    }
    this.engineLight.intensity = 2.2 + this.boostAmount * 3.5;

    // engine particle trails (world-space particles left behind)
    this.trailTimer -= dt;
    if (this.trailTimer <= 0 && this.group.visible) {
      this.trailTimer = this.boostAmount > 0.3 ? 0.012 : 0.022;
      this.pivot.updateWorldMatrix(true, false);
      for (const e of ship.exhausts) {
        _v.copy(e).applyMatrix4(this.pivot.matrixWorld);
        game.effects.engineTrail(_v, menuMode ? 22 : game.worldSpeed, this.boostAmount);
      }
    }

    // navigation lights
    for (const l of ship.navLights) {
      if (l.kind === 'strobe') {
        const on = (t % 1.3) < 0.07;
        l.sprite.scale.setScalar(on ? l.size * 2.2 : 0.001);
        l.bulb.visible = on || !this.customModel || this.loadout.id !== 'eclipse';
      } else if (l.kind === 'beacon') {
        l.sprite.scale.setScalar(l.size * (0.4 + 0.6 * Math.max(0, Math.sin(t * 3.2))));
      }
    }

    // cannon recoil and muzzle flashes
    for (const c of ship.cannons) {
      c.recoil = damp(c.recoil, 0, 14, dt);
      c.barrel.position.z = c.recoil * 0.24;
      c.flashTime -= dt;
      c.flash.visible = c.flashTime > 0;
      if (c.flash.visible) {
        const s = 0.7 + Math.random() * 0.5;
        c.flash.scale.set(s, s, 1);
        c.flash.material.rotation = Math.random() * Math.PI;
      }
    }
    this.muzzleLight.intensity = damp(this.muzzleLight.intensity, 0, 18, dt);

    // shield bubble
    const shieldTarget = this.reinforced || this.shieldBoostTime > 0 ? 1.15 : this.shieldActive ? 0.8 : 0;
    this.shieldVisual = damp(this.shieldVisual, shieldTarget, 8, dt);
    this.shieldMaterial.uniforms.uStrength.value = this.shieldVisual;
    this.shieldMaterial.uniforms.uTime.value = t;
    if (this.reinforced) this.shieldMaterial.uniforms.uColor.value.setRGB(3, 1.6, 0.3);
    else if (this.shieldBoostTime > 0) this.shieldMaterial.uniforms.uColor.value.setRGB(1.6, 1.5, 3.4);
    else this.shieldMaterial.uniforms.uColor.value.setRGB(0.35, 1.2, 3.2);
    const hitAge = t - this.shieldMaterial.uniforms.uHitTime.value;
    this.shieldMesh.visible = this.shieldVisual > 0.02 || hitAge < 1;

    // damage flicker during invulnerability frames
    ship.root.visible = !this.cloaked && (game.level.isEndless || this.invulnerable <= 0 || Math.floor(t * 18) % 2 === 0);
    if (this.cloakOutline) this.cloakOutline.visible = this.cloaked && game.camera.mode !== 1;
    ship.hullMaterial.color.setHex(this.loadout.ship.paint).multiplyScalar(0.32 + 0.68 * this.hullFraction);

    // heavy damage: trailing smoke and sparks
    if (!menuMode && this.hullFraction < 0.4 && this.group.visible && !this.cloaked) {
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = this.hullFraction < 0.2 ? 0.03 : 0.07;
        _v.set((Math.random() - 0.5) * 1.2, 0.2, 0.6).applyMatrix4(this.pivot.matrixWorld);
        game.effects.damageSmoke(_v, game.worldSpeed, this.hullFraction < 0.2);
        if (Math.random() < 0.15) game.effects.hitSparks(_v, 0.45, 1.8, 4, 3, game.worldSpeed * 0.5);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  /** Fires one laser bolt from the next cannon (cannons alternate). */
  fire() {
    const game = this.game;
    const cannon = this.ship.cannons[this.nextCannon];
    this.nextCannon ^= 1;
    cannon.muzzle.getWorldPosition(_v);
    game.getAimTarget(_v2);
    _dir.subVectors(_v2, _v).normalize();
    game.projectiles.spawnPlayerLaser(_v, _dir);
    cannon.recoil = 1;
    cannon.flashTime = 0.05;
    this.muzzleLight.position.copy(_v).sub(this.group.position);
    this.muzzleLight.intensity = 6;
    game.audio.playLaser(clamp(this.group.position.x / 20, -1, 1));
    game.score.stats.shotsFired++;
  }

  setShield(active) {
    if (active === this.shieldActive) return;
    this.shieldActive = active;
    if (active) this.game.audio.playShieldUp();
    else {
      this.game.audio.playShieldDown();
      this.shieldRegenDelay = 2;
    }
  }

  /** Shield booster power-up: invulnerable bubble + partial recharge. */
  applyShieldBoost(duration = 8) {
    this.shieldBoostTime = duration;
    this.shield = Math.min(this.loadout.shield, this.shield + 50);
    this.game.audio.playShieldUp();
  }

  /** Shows the ripple on the shield bubble at a world-space impact point. */
  shieldImpact(worldPoint) {
    const u = this.shieldMaterial.uniforms;
    u.uHitTime.value = this.game.elapsed;
    _v.copy(worldPoint);
    this.shieldMesh.worldToLocal(_v);
    if (_v.lengthSq() < 1e-6) _v.set(0, 0, -1);
    u.uHitPos.value.copy(_v.normalize());
    this.shieldMesh.visible = true;
    this.game.effects.shieldImpact(worldPoint);
    this.game.audio.playShieldHit();
  }

  /**
   * Applies damage from a hazard.
   * @param {number} amount
   * @param {THREE.Vector3} sourcePos  world position of the source (for indicators)
   * @param {'projectile'|'collision'} kind
   * @returns {number} hull damage actually taken
   */
  applyDamage(amount, sourcePos, kind = 'collision') {
    const game = this.game;
    if (!this.alive || game.debug.godMode) return 0;

    // Barrel rolls let skilled pilots slip between enemy bolts.
    if (kind === 'projectile' && this.rollTimer > 0.05) {
      game.hud.popup(sourcePos, 'EVADED', 'evade');
      return 0;
    }
    if (this.shieldBoostTime > 0 || this.reinforced) {
      this.shieldImpact(sourcePos);
      return 0;
    }
    amount *= game.settings.difficulty.damage;
    if (this.shieldActive) {
      this.shieldImpact(sourcePos);
      this.shield -= amount;
      if (this.shield > 0) return 0;
      amount = -this.shield; // overflow reaches the hull
      this.shield = 0;
      this.setShield(false);
      game.hud.notify('SHIELD COLLAPSED', 'danger');
    }
    if (this.invulnerable > 0) return 0;

    this.hull = Math.max(0, this.hull - amount);
    this.invulnerable = 0.45;
    this.sinceHit = 0;
    game.score.stats.damageTaken += amount;
    game.onPlayerDamaged(amount, sourcePos);
    if (this.hull <= 0) this.destroy();
    return amount;
  }

  repair(amount) {
    this.hull = Math.min(this.loadout.hull, this.hull + amount);
  }

  addEnergy(amount) {
    this.energy = Math.min(100, this.energy + amount);
  }

  destroy() {
    this.alive = false;
    this.shieldActive = false;
    this.boosting = false;
    this.group.visible = false;
    this.shieldMesh.visible = false;
    this.game.onPlayerDestroyed();
  }

  /** Hides parts of the ship that would block the view from the cockpit. */
  setCockpitView(enabled) {
    // (stays hidden when a custom GLB model replaces the procedural ship)
    const custom = this.customModel && this.loadout.id === 'eclipse';
    for (const m of this.ship.pilotHideables) m.visible = !enabled && !custom;
  }
}

const _v2q = new THREE.Quaternion();
