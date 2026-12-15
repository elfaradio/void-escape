/**
 * Enemies
 * ---------------------------------------------------------------------------
 * Three hostile types driven by small finite state machines (FSM). Each
 * enemy has a `state` string and a `stateTime`; update() runs the behaviour
 * for the current state and decides transitions.
 *
 *   SCOUT    enter → strafe (sinusoidal weave, single aimed shots)
 *                   → dive (high-speed attack run past the player) | re-position
 *   FIGHTER  enter → pursue (shadows the player with an orbit offset)
 *                   ⇄ attack (3-round burst with target leading)
 *                   → evade (jink after being hit) → late attack run
 *   GUNSHIP  enter → siege (slow drift, twin cannons, plasma fan volleys,
 *                   radial ring bursts, tracking turret) → retreat
 *
 * Movement uses steering: desired velocity = direction to a target point
 * (slowing down on arrival); actual velocity is damped towards it.
 * Shots lead the target: aimPoint = playerPos + playerVel · (distance / speed).
 */
import * as THREE from 'three';
import { createEnemyModel } from '../models/EnemyModels.js';
import { randRange, randSign, damp, clamp, dampFactor } from '../utils/MathUtils.js';

export const ENEMY_TYPES = {
  scout: { hp: 20, maxSpeed: 70, score: 100, dropChance: 0.12, pool: 10, explosion: 1.0, label: 'SCOUT' },
  fighter: { hp: 60, maxSpeed: 45, score: 250, dropChance: 0.25, pool: 8, explosion: 1.4, label: 'FIGHTER' },
  gunship: { hp: 190, maxSpeed: 26, score: 500, dropChance: 0.7, pool: 4, explosion: 2.4, label: 'GUNSHIP' },
};

const _v = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _muzzle = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _look = new THREE.Vector3();
const HIT_FLASH = new THREE.Color(1.6, 1.4, 1.3);
const BLACK = new THREE.Color(0, 0, 0);

export class Enemy {
  constructor(manager, type) {
    this.manager = manager;
    this.game = manager.game;
    this.type = type;
    this.def = ENEMY_TYPES[type];
    const model = createEnemyModel(type, this.game.materials);
    this.model = model;
    this.root = model.root;
    this.root.rotation.order = 'YXZ';
    this.root.visible = false;
    this.game.scene.add(this.root);
    this.position = this.root.position;
    this.velocity = new THREE.Vector3();
    this.anchor = new THREE.Vector3();
    this.target = new THREE.Vector3();
    this.radius = model.radius;
    this.active = false;
    this.reset();
  }

  reset() {
    this.hp = this.def.hp;
    this.state = 'enter';
    this.stateTime = 0;
    this.age = 0;
    this.fireTimer = randRange(0.8, 1.6);
    this.altTimer = randRange(2.5, 4);
    this.ringTimer = randRange(6, 9);
    this.burst = 0;
    this.burstTimer = 0;
    this.flash = 0;
    this.phase = Math.random() * Math.PI * 2;
    this.duration = 5;
    this.escort = false;
    this.velocity.set(0, 0, 0);
  }

  spawn(x, y, z, options = {}) {
    this.reset();
    this.active = true;
    this.escort = !!options.escort;
    this.position.set(x, y, z);
    this.velocity.set(0, 0, options.entrySpeed ?? 40);
    this.root.visible = true;
    this.root.rotation.set(0, 0, 0);
    this.model.hullMaterial.emissive.copy(BLACK);
    this.chooseAnchor();
    this.game.effects.warpFlash(this.position, undefined, this.type === 'gunship' ? 2 : 1);
  }

  chooseAnchor() {
    switch (this.type) {
      case 'scout':
        this.anchor.set(randRange(-20, 20), randRange(-10, 10), randRange(-95, -62));
        break;
      case 'fighter':
        this.anchor.set(randRange(-16, 16), randRange(-8, 8), randRange(-75, -52));
        break;
      default:
        this.anchor.set(randRange(-12, 12), randRange(-5, 6), randRange(-118, -96));
    }
  }

  setState(state) {
    this.state = state;
    this.stateTime = 0;
  }

  /** Steering: accelerate towards `target` with a maximum speed (arrival slow-down). */
  steer(target, maxSpeed, responsiveness, dt) {
    _desired.subVectors(target, this.position);
    const dist = _desired.length();
    if (dist > 0.001) _desired.multiplyScalar(Math.min(maxSpeed, dist * 2.2) / dist);
    this.velocity.lerp(_desired, dampFactor(responsiveness, dt));
  }

  update(dt) {
    const game = this.game;
    const player = game.player;
    const ppos = player.targetPosition;
    this.age += dt;
    this.stateTime += dt;
    const t = this.age + this.phase;

    switch (this.type) {
      case 'scout':
        this.updateScout(dt, t, ppos);
        break;
      case 'fighter':
        this.updateFighter(dt, t, ppos);
        break;
      default:
        this.updateGunship(dt, t, ppos);
    }

    this.position.addScaledVector(this.velocity, dt);

    // orientation: face the player, bank into lateral motion
    _look.subVectors(ppos, this.position);
    const yaw = Math.atan2(_look.x, Math.max(10, _look.z)) * 0.8;
    const pitch = -Math.atan2(_look.y, Math.max(10, _look.z)) * 0.6;
    this.root.rotation.y = damp(this.root.rotation.y, yaw, 5, dt);
    this.root.rotation.x = damp(this.root.rotation.x, pitch, 5, dt);
    const bankTarget = clamp(-this.velocity.x * 0.035, -0.9, 0.9);
    this.root.rotation.z = damp(this.root.rotation.z, bankTarget, 4, dt);

    // hit flash on the instance's own hull material
    if (this.flash > 0) {
      this.flash = Math.max(0, this.flash - dt * 9);
      this.model.hullMaterial.emissive.copy(HIT_FLASH).multiplyScalar(this.flash);
    }

    // engine flicker + light blink
    const f = 1 + Math.sin(game.elapsed * 40 + this.phase) * 0.08;
    for (const fl of this.model.flames) {
      fl.outer.scale.z = fl.length * f;
      fl.core.scale.z = fl.length * 0.6 * f;
    }
    for (const l of this.model.lights) {
      const on = Math.sin(game.elapsed * 4 + l.userData.phase) > 0.3;
      l.visible = on;
    }

    // left the battle space (dived past the player or retreated)
    if (this.position.z > 35 || this.position.z < -620) this.manager.release(this, false);
  }

  // ---------------------------------------------------------------------------
  // Behaviour per type
  // ---------------------------------------------------------------------------

  updateScout(dt, t, ppos) {
    switch (this.state) {
      case 'enter':
        this.steer(this.anchor, this.def.maxSpeed, 2.5, dt);
        if (this.position.distanceTo(this.anchor) < 7) {
          this.duration = randRange(4, 7);
          this.setState('strafe');
        }
        break;
      case 'strafe':
        this.target.set(
          this.anchor.x + Math.sin(t * 1.9) * 10,
          this.anchor.y + Math.cos(t * 1.4) * 4,
          this.anchor.z + Math.sin(t * 0.8) * 6,
        );
        this.steer(this.target, 42, 3, dt);
        this.fireTimer -= dt;
        if (this.fireTimer <= 0) {
          this.fireTimer = randRange(1.3, 2.0) * this.manager.fireRateScale;
          this.fireAt(this.model.muzzles[Math.random() < 0.5 ? 0 : 1], 'bolt', 78, 0.035);
        }
        if (this.stateTime > this.duration) {
          if (Math.random() < 0.55) {
            this.target.set(ppos.x + randRange(-3, 3), ppos.y + randRange(-2, 2), 60);
            this.fireAt(this.model.muzzles[0], 'bolt', 80, 0.02);
            this.setState('dive');
          } else {
            this.chooseAnchor();
            this.setState('enter');
          }
        }
        break;
      case 'dive':
        this.steer(this.target, 68, 1.6, dt);
        break;
    }
  }

  updateFighter(dt, t, ppos) {
    switch (this.state) {
      case 'enter':
        this.steer(this.anchor, this.def.maxSpeed, 2.2, dt);
        if (this.position.distanceTo(this.anchor) < 8) {
          this.fireTimer = randRange(1.2, 2.0);
          this.setState('pursue');
        }
        break;
      case 'pursue':
        this.target.set(
          ppos.x * 0.9 + Math.sin(t * 0.7) * 9,
          ppos.y * 0.7 + Math.cos(t * 0.9) * 4,
          -58 + Math.sin(t * 0.5) * 12,
        );
        this.steer(this.target, 38, 2.4, dt);
        this.fireTimer -= dt;
        if (this.fireTimer <= 0) {
          this.burst = 3;
          this.burstTimer = 0;
          this.setState('attack');
        }
        if (this.age > 24 && Math.random() < dt * 0.25) {
          this.target.set(ppos.x + randRange(-4, 4), ppos.y + randRange(-3, 3), 60);
          this.setState('dive');
        }
        break;
      case 'attack':
        this.target.set(ppos.x * 0.9, ppos.y * 0.7, -55);
        this.steer(this.target, 26, 2, dt);
        this.burstTimer -= dt;
        if (this.burstTimer <= 0 && this.burst > 0) {
          this.burst--;
          this.burstTimer = 0.13;
          this.fireAt(this.model.muzzles[this.burst % 2], 'bolt', 88, 0.02, 0.9);
        }
        if (this.burst <= 0 && this.burstTimer <= 0) {
          this.fireTimer = randRange(1.8, 2.6) * this.manager.fireRateScale;
          this.setState('pursue');
        }
        break;
      case 'evade':
        this.steer(this.target, 50, 4, dt);
        if (this.stateTime > 0.7) this.setState('pursue');
        break;
      case 'dive':
        this.steer(this.target, 60, 1.5, dt);
        this.fireTimer -= dt;
        if (this.fireTimer <= 0 && this.position.z < -20) {
          this.fireTimer = 0.5;
          this.fireAt(this.model.muzzles[Math.random() < 0.5 ? 0 : 1], 'bolt', 90, 0.03);
        }
        break;
    }
  }

  updateGunship(dt, t, ppos) {
    if (this.model.turret) {
      // tracking turret: lookAt aims its +Z barrels at the player
      this.model.turret.lookAt(ppos);
    }
    switch (this.state) {
      case 'enter':
        this.steer(this.anchor, this.def.maxSpeed, 1.5, dt);
        if (this.position.distanceTo(this.anchor) < 6) this.setState('siege');
        break;
      case 'siege': {
        this.target.set(
          this.anchor.x + Math.sin(t * 0.35) * 8,
          this.anchor.y + Math.sin(t * 0.5) * 3,
          this.anchor.z + Math.sin(t * 0.3) * 6,
        );
        this.steer(this.target, 14, 1.2, dt);
        const rate = this.manager.fireRateScale;
        // twin side cannons
        this.fireTimer -= dt;
        if (this.fireTimer <= 0) {
          this.fireTimer = 1.6 * rate;
          const top = Math.random() < 0.5;
          this.fireAt(this.model.muzzles[top ? 0 : 2], 'bolt', 82, 0.015);
          this.fireAt(this.model.muzzles[top ? 1 : 3], 'bolt', 82, 0.015);
        }
        // plasma fan volley from the nose cannon
        this.altTimer -= dt;
        if (this.altTimer <= 0) {
          this.altTimer = 3.8 * rate;
          this.fireFan(this.model.muzzles[4], 5, 0.35, 'orb', 52);
        }
        // radial ring burst
        this.ringTimer -= dt;
        if (this.ringTimer <= 0) {
          this.ringTimer = 9.5 * rate;
          this.fireRing(12, 9, 44);
        }
        if (this.stateTime > 40 && !this.escort) this.setState('retreat');
        break;
      }
      case 'retreat':
        this.target.set(this.position.x, this.position.y + 20, -700);
        this.steer(this.target, 60, 0.6, dt);
        break;
    }
  }

  // ---------------------------------------------------------------------------
  // Weapons
  // ---------------------------------------------------------------------------

  /** Fires an aimed projectile with target leading and random inaccuracy. */
  fireAt(muzzle, kind, speed, inaccuracy = 0.03, lead = 0.75) {
    const game = this.game;
    const player = game.player;
    if (!player.alive || player.cloaked || this.position.z > -15) return;
    muzzle.getWorldPosition(_muzzle);
    const dist = _muzzle.distanceTo(player.position);
    const tLead = (dist / speed) * lead;
    _aim.copy(player.position).addScaledVector(player.velocity, tLead);
    _dir.subVectors(_aim, _muzzle).normalize();
    _dir.x += (Math.random() - 0.5) * inaccuracy * 2;
    _dir.y += (Math.random() - 0.5) * inaccuracy * 2;
    _dir.normalize();
    game.projectiles.spawnEnemy(kind, _muzzle, _dir, speed);
    game.effects.hitSparks(_muzzle, 4, 0.6, 0.3, 2);
    game.audio.playEnemyLaser(clamp(_muzzle.x / 30, -1, 1), kind === 'orb');
  }

  /** Horizontal fan of projectiles centred on the player. */
  fireFan(muzzle, count, spread, kind, speed) {
    const game = this.game;
    if (!game.player.alive || game.player.cloaked) return;
    muzzle.getWorldPosition(_muzzle);
    _aim.subVectors(game.player.position, _muzzle).normalize();
    const base = Math.atan2(_aim.x, _aim.z);
    for (let i = 0; i < count; i++) {
      const a = base + (i / (count - 1) - 0.5) * spread * 2;
      _dir.set(Math.sin(a), _aim.y, Math.cos(a)).normalize();
      game.projectiles.spawnEnemy(kind, _muzzle, _dir, speed);
    }
    game.effects.hitSparks(_muzzle, 4, 1.4, 0.3, 6);
    game.audio.playEnemyLaser(clamp(_muzzle.x / 30, -1, 1), true);
  }

  /** Expanding ring of bolts travelling towards the player's plane. */
  fireRing(count, radialSpeed, forwardSpeed) {
    const game = this.game;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      _dir.set(Math.cos(a) * radialSpeed, Math.sin(a) * radialSpeed, forwardSpeed);
      const speed = _dir.length();
      _dir.divideScalar(speed);
      game.projectiles.spawnEnemy('bolt', this.position, _dir, speed);
    }
    game.audio.playEnemyLaser(0, true);
  }

  /**
   * Applies damage from the player.
   * @returns {boolean} true if destroyed
   */
  hit(amount) {
    this.hp -= amount;
    this.flash = 1;
    if (this.hp <= 0) {
      this.manager.release(this, true);
      return true;
    }
    if (this.type === 'fighter' && this.state === 'pursue' && Math.random() < 0.5) {
      this.target.set(this.position.x + randSign() * randRange(8, 14), this.position.y + randSign() * randRange(3, 7), this.position.z);
      this.setState('evade');
    }
    return false;
  }
}

export class EnemyManager {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.pools = {};
    this.fireRateScale = 1; // < 1 = faster fire (difficulty)
    for (const type in ENEMY_TYPES) {
      this.pools[type] = [];
      for (let i = 0; i < ENEMY_TYPES[type].pool; i++) this.pools[type].push(new Enemy(this, type));
    }
    this.active = [];
  }

  get count() {
    return this.active.length;
  }

  /** Spawns an enemy far ahead; returns null if the type's pool is exhausted. */
  spawn(type, options = {}) {
    const e = this.pools[type].find((en) => !en.active);
    if (!e) return null;
    const x = options.x ?? randRange(-40, 40);
    const y = options.y ?? randRange(-18, 18);
    const z = options.z ?? -380 - Math.random() * 40;
    e.spawn(x, y, z, options);
    this.active.push(e);
    return e;
  }

  /**
   * Removes an enemy from play.
   * @param {boolean} destroyed  true if killed (explosion + score)
   */
  release(e, destroyed) {
    if (!e.active) return;
    e.active = false;
    e.root.visible = false;
    const idx = this.active.indexOf(e);
    if (idx >= 0) this.active.splice(idx, 1);
    if (destroyed) {
      const game = this.game;
      _v.copy(e.velocity).multiplyScalar(0.4);
      game.effects.breakApart(e.model, e.velocity);
      game.effects.explosion(e.position, e.def.explosion, _v, 'fire');
      game.audio.playExplosion(Math.min(1, 0.45 + e.def.explosion * 0.25), clamp(e.position.x / 30, -1, 1));
      game.onExplosionNear(e.position, 0.15 * e.def.explosion);
      game.onEnemyDestroyed(e);
    }
  }

  /** Orders all non-escort enemies to leave (end of level). */
  retreatAll() {
    for (const e of this.active) {
      e.target.set(e.position.x, e.position.y + 25, -700);
      if (e.type === 'gunship') e.setState('retreat');
      else e.setState('dive');
      e.target.set(e.position.x * 2, e.position.y + 30, -700);
    }
  }

  /** Destroys every active enemy with explosions (boss defeated). */
  destroyAll() {
    for (const e of [...this.active]) {
      this.game.effects.breakApart(e.model, e.velocity);
      this.game.effects.explosion(e.position, e.def.explosion, null, 'fire');
      e.active = false;
      e.root.visible = false;
    }
    this.active.length = 0;
  }

  clear() {
    for (const e of this.active) {
      e.active = false;
      e.root.visible = false;
    }
    this.active.length = 0;
  }

  update(dt) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const e = this.active[i];
      if (e && e.active) e.update(dt);
    }
  }
}
