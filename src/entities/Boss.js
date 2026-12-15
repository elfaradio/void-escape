/**
 * Boss — KHARON-class Dreadnought
 * ---------------------------------------------------------------------------
 * A multi-phase boss controlled by a state machine:
 *
 *   inactive → entering (warps in, slides into position)
 *            → fighting (phase 1 → 2 → 3)
 *            → dying (chain explosions) → dead
 *
 * Phases are driven by which weak points are still alive:
 *   PHASE 1  two turret batteries vulnerable.
 *            Attacks: alternating aimed turret volleys + plasma fans.
 *   PHASE 2  missile battery and siege cannon exposed.
 *            Attacks: homing torpedoes, rotating spiral streams, fans,
 *            scout escorts launched from the hangar.
 *   PHASE 3  armoured doors open, reactor core exposed.
 *            Attacks: double expanding rings, aimed core volleys and a
 *            telegraphed sweeping beam; lightning arcs across the hull.
 *
 * Weak points that are not yet vulnerable are protected by a hexagonal
 * energy shield. Hits on the armoured hull only produce deflection sparks.
 */
import * as THREE from 'three';
import { buildBossModel } from '../models/BossModel.js';
import { damp, randRange, clamp, distSqPointSegment, pick } from '../utils/MathUtils.js';

const HOLD_Z = -105;

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _perpA = new THREE.Vector3();
const _perpB = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _start = new THREE.Vector3();
const _end = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const LIGHTNING_RED = [4.5, 1.2, 5.5];

export class Boss {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.model = buildBossModel(game.materials);
    this.root = this.model.root;
    this.root.visible = false;
    game.scene.add(this.root);
    this.position = this.root.position;
    this.weakPoints = this.model.weakPoints;
    this.totalHp = this.weakPoints.reduce((s, w) => s + w.maxHp, 0);
    this.name = 'KHARON-CLASS DREADNOUGHT';

    // Sweeping beam (phase 3): a glowing core cylinder + wide additive glow.
    const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true);
    this.beamCore = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 2.2, 1.6), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }),
    );
    this.beamGlow = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.2, 0.15), transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }),
    );
    for (const m of [this.beamCore, this.beamGlow]) {
      m.visible = false;
      m.frustumCulled = false;
      m.renderOrder = 30;
      game.scene.add(m);
    }
    this.reset();
  }

  reset() {
    this.active = false;
    this.state = 'inactive';
    this.stateTime = 0;
    this.time = 0;
    this.currentPhase = 1;
    this.root.visible = false;
    this.root.rotation.set(0, 0, 0);
    this.position.set(0, 2, -560);
    for (const wp of this.weakPoints) {
      wp.hp = wp.maxHp;
      wp.alive = true;
      wp.flash = 0;
      wp.mesh.visible = true;
      wp.charred.visible = false;
      wp.shield.visible = true;
    }
    for (const door of this.model.coreDoors) door.position.copy(door.userData.closed);
    this.timers = { turret: 2, fan: 3.5, missile: 2.5, spiral: 4, escort: 6, ring: 2.5, beam: 5, volley: 2, lightning: 1, hullPing: 0 };
    this.turretSide = 0;
    this.burst = 0;
    this.burstTimer = 0;
    this.spiralTime = 0;
    this.spiralAngle = 0;
    this.spiralEmit = 0;
    this.beam = { state: 'idle', t: 0, y: 0, fromX: 0, toX: 0, x: 0, tick: 0 };
    this.beamCore.visible = false;
    this.beamGlow.visible = false;
    this.deathTimer = 0;
    this.explosionTimer = 0;
  }

  get healthFraction() {
    let hp = 0;
    for (const wp of this.weakPoints) hp += Math.max(0, wp.hp);
    return hp / this.totalHp;
  }

  get phase() {
    const alive = (key) => this.weakPoints.find((w) => w.key === key).alive;
    if (alive('turretL') || alive('turretR')) return 1;
    if (alive('missiles') || alive('cannon')) return 2;
    return 3;
  }

  get isFighting() {
    return this.state === 'fighting';
  }

  isVulnerable(wp) {
    return wp.alive && wp.phase === this.currentPhase && this.state === 'fighting';
  }

  /** Warps the dreadnought in. */
  activate() {
    this.reset();
    this.active = true;
    this.state = 'entering';
    this.root.visible = true;
    this.position.set(0, 2, -560);
    this.game.effects.warpFlash(_v.set(0, 2, -520), new THREE.Color(2, 0.6, 1.5), 8);
    this.game.audio.playWarpIn();
  }

  // ---------------------------------------------------------------------------
  // Update
  // ---------------------------------------------------------------------------

  update(dt) {
    if (!this.active) return;
    const game = this.game;
    this.time += dt;
    this.stateTime += dt;
    this.root.updateMatrixWorld(true);

    switch (this.state) {
      case 'entering':
        if (this.stateTime >= 2.4 && this.stateTime - dt < 2.4) {
          game.effects.shockwave(this.position, 76, new THREE.Color(3, 0.35, 1.6));
          game.camera.addTrauma(0.48);
          game.audio.playWhoosh();
        }
        this.position.z = damp(this.position.z, HOLD_Z, 0.9, dt);
        this.position.y = damp(this.position.y, 2, 1, dt);
        if (Math.abs(this.position.z - HOLD_Z) < 2.5) {
          this.state = 'fighting';
          this.stateTime = 0;
          game.onBossEngaged();
        }
        break;
      case 'fighting':
        this.updateMovement(dt);
        this.updateAttacks(dt);
        break;
      case 'dying':
        this.updateDeath(dt);
        break;
    }

    this.updateVisuals(dt);
  }

  updateMovement(dt) {
    const t = this.time;
    const p = this.currentPhase;
    const amp = p === 1 ? 3 : p === 2 ? 5 : 6.5;
    const tx = Math.sin(t * (0.22 + p * 0.05)) * amp;
    const ty = 2 + Math.sin(t * 0.37) * (p === 3 ? 3 : 2);
    const tz = HOLD_Z + (p === 3 ? 10 : 0) + Math.sin(t * 0.3) * 4;
    this.position.x = damp(this.position.x, tx, 1.2, dt);
    this.position.y = damp(this.position.y, ty, 1.2, dt);
    this.position.z = damp(this.position.z, tz, 0.8, dt);
    this.root.rotation.z = damp(this.root.rotation.z, -Math.cos(t * 0.22) * 0.04 * amp * 0.3, 1, dt);
  }

  updateAttacks(dt) {
    const game = this.game;
    const T = this.timers;
    // phase changes
    const newPhase = this.phase;
    if (newPhase !== this.currentPhase) {
      this.currentPhase = newPhase;
      game.onBossPhaseChanged(newPhase);
      T.missile = 2;
      T.spiral = 3;
      T.escort = 1.5;
      T.ring = 2;
      T.beam = 4;
      T.volley = 1.5;
    }
    const rage = 1 - this.healthFraction; // attacks speed up as the ship is damaged
    const rate = 1 - rage * 0.25;
    for (const k in T) T[k] -= dt;

    // burst fire helper (aimed volleys)
    if (this.burst > 0) {
      this.burstTimer -= dt;
      if (this.burstTimer <= 0) {
        this.burst--;
        this.burstTimer = 0.11;
        this.fireAimed(this.burstSource, 'bolt', 86, 0.02);
      }
    }

    if (this.currentPhase === 1) {
      if (T.turret <= 0) {
        T.turret = 1.55 * rate;
        const turrets = this.model.turrets.filter((tu, i) => this.weakPoints[i].alive);
        if (turrets.length) {
          const turret = turrets[this.turretSide++ % turrets.length];
          this.burstSource = turret.muzzles[this.turretSide % 2];
          this.burst = 3;
          this.burstTimer = 0;
        }
      }
      if (T.fan <= 0) {
        T.fan = 4.2 * rate;
        for (const m of this.model.prowMuzzles) this.fireFan(m, 7, 0.42, 'orb', 50);
      }
    } else if (this.currentPhase === 2) {
      const missilesAlive = this.weakPoints[2].alive;
      const cannonAlive = this.weakPoints[3].alive;
      if (missilesAlive && T.missile <= 0) {
        T.missile = 5 * rate;
        for (const m of this.model.missileMuzzles) {
          m.getWorldPosition(_v);
          _dir.set(randRange(-0.4, 0.4), 0.9, 0.5).normalize();
          game.projectiles.spawnEnemy('torpedo', _v, _dir, 30);
        }
        game.audio.playMissileLaunch();
      }
      if (cannonAlive && T.spiral <= 0) {
        T.spiral = 6.5 * rate;
        this.spiralTime = 2.6;
      }
      if (this.spiralTime > 0) {
        this.spiralTime -= dt;
        this.spiralEmit -= dt;
        while (this.spiralEmit <= 0) {
          this.spiralEmit += 0.07;
          this.spiralAngle += 0.42;
          this.fireSpiral(this.model.cannonMuzzle, this.spiralAngle);
        }
      }
      if (T.fan <= 0) {
        T.fan = 5.5 * rate;
        for (const m of this.model.prowMuzzles) this.fireFan(m, 5, 0.35, 'orb', 54);
      }
      if (T.escort <= 0) {
        T.escort = 13;
        let escorts = 0;
        for (const e of game.enemies.active) if (e.escort) escorts++;
        for (let i = 0; i < 2 && escorts < 4; i++, escorts++) {
          game.enemies.spawn('scout', {
            x: this.position.x + (i === 0 ? -26 : 26),
            y: this.position.y + randRange(-4, 4),
            z: this.position.z + 25,
            escort: true,
            entrySpeed: 10,
          });
        }
      }
    } else {
      if (T.ring <= 0) {
        T.ring = 3.4 * rate;
        this.model.coreMuzzle.getWorldPosition(_v);
        this.fireRing(_v, 16, 4.5, 42, 0);
        this.fireRing(_v, 16, 10, 42, Math.PI / 16);
        game.audio.playEnemyLaser(0, true);
      }
      if (T.volley <= 0) {
        T.volley = 2.3 * rate;
        this.burstSource = this.model.coreMuzzle;
        this.burst = 5;
        this.burstTimer = 0;
      }
      if (T.beam <= 0 && this.beam.state === 'idle') {
        T.beam = 8.5 * rate;
        this.startBeam();
      }
      if (T.lightning <= 0) {
        T.lightning = randRange(0.25, 0.9);
        this.arcLightning();
      }
    }
    this.updateBeam(dt);
  }

  // ---------------------------------------------------------------------------
  // Weapons
  // ---------------------------------------------------------------------------

  fireAimed(muzzle, kind, speed, inaccuracy) {
    const game = this.game;
    const player = game.player;
    if (!player.alive || player.cloaked) return;
    muzzle.getWorldPosition(_v);
    const t = _v.distanceTo(player.position) / speed;
    _aim.copy(player.position).addScaledVector(player.velocity, t * 0.8);
    _dir.subVectors(_aim, _v).normalize();
    _dir.x += (Math.random() - 0.5) * inaccuracy * 2;
    _dir.y += (Math.random() - 0.5) * inaccuracy * 2;
    game.projectiles.spawnEnemy(kind, _v, _dir.normalize(), speed);
    game.effects.hitSparks(_v, 5, 1.2, 0.4, 3);
    game.audio.playEnemyLaser(clamp(_v.x / 30, -1, 1), false);
  }

  fireFan(muzzle, count, spread, kind, speed) {
    const game = this.game;
    if (!game.player.alive || game.player.cloaked) return;
    muzzle.getWorldPosition(_v);
    _aim.subVectors(game.player.targetPosition, _v).normalize();
    const base = Math.atan2(_aim.x, _aim.z);
    for (let i = 0; i < count; i++) {
      const a = base + (i / (count - 1) - 0.5) * spread * 2;
      _dir.set(Math.sin(a), _aim.y, Math.cos(a)).normalize();
      game.projectiles.spawnEnemy(kind, _v, _dir, speed);
    }
    game.audio.playEnemyLaser(clamp(_v.x / 30, -1, 1), true);
  }

  fireSpiral(muzzle, angle) {
    const game = this.game;
    muzzle.getWorldPosition(_v);
    _aim.subVectors(game.player.targetPosition, _v).normalize();
    _perpA.crossVectors(_aim, UP).normalize();
    _perpB.crossVectors(_perpA, _aim).normalize();
    for (let k = 0; k < 2; k++) {
      const a = angle + k * Math.PI;
      _dir.copy(_aim).addScaledVector(_perpA, Math.cos(a) * 0.3).addScaledVector(_perpB, Math.sin(a) * 0.2).normalize();
      game.projectiles.spawnEnemy('bolt', _v, _dir, 70);
    }
    if (Math.random() < 0.3) game.audio.playEnemyLaser(0, false);
  }

  fireRing(origin, count, radialSpeed, forwardSpeed, offset) {
    for (let i = 0; i < count; i++) {
      const a = offset + (i / count) * Math.PI * 2;
      _dir.set(Math.cos(a) * radialSpeed, Math.sin(a) * radialSpeed, forwardSpeed);
      const speed = _dir.length();
      this.game.projectiles.spawnEnemy('orb', origin, _dir.divideScalar(speed), speed);
    }
  }

  startBeam() {
    const p = this.game.player.targetPosition;
    const fromLeft = Math.random() < 0.5;
    this.beam.state = 'charge';
    this.beam.t = 0;
    this.beam.y = clamp(p.y, -8, 8);
    this.beam.fromX = fromLeft ? -26 : 26;
    this.beam.toX = -this.beam.fromX;
    this.beam.x = clamp(p.x, -16, 16);
    this.game.hud.warning('BEAM CHARGING — CHANGE ALTITUDE', 1.4);
    this.game.audio.playBeamCharge();
  }

  updateBeam(dt) {
    const b = this.beam;
    if (b.state === 'idle') {
      this.beamCore.visible = false;
      this.beamGlow.visible = false;
      return;
    }
    b.t += dt;
    this.model.coreMuzzle.getWorldPosition(_start);
    let radius;
    if (b.state === 'charge') {
      // telegraph: thin flickering line tracking towards the sweep start
      b.x = damp(b.x, b.fromX, 2, dt);
      radius = 0.06 + Math.random() * 0.05;
      this.beamCore.material.opacity = 0.5 + Math.random() * 0.5;
      this.beamGlow.material.opacity = 0.1;
      _end.set(b.x, b.y, 25);
      if (b.t > 1.3) {
        b.state = 'fire';
        b.t = 0;
        this.game.audio.playBeamFire();
        this.game.camera.addTrauma(0.25);
      }
    } else {
      const k = clamp(b.t / 2.4, 0, 1);
      b.x = b.fromX + (b.toX - b.fromX) * k;
      radius = 0.75 + Math.sin(b.t * 50) * 0.08;
      this.beamCore.material.opacity = 1;
      this.beamGlow.material.opacity = 0.45;
      _end.set(b.x, b.y, 25);
      // damage: distance from the player to the beam segment
      b.tick -= dt;
      const pl = this.game.player;
      if (pl.alive && b.tick <= 0) {
        const pp = pl.position;
        const reach = (pl.shielded ? 3.0 : 1.1) + radius;
        if (distSqPointSegment(pp.x, pp.y, pp.z, _start.x, _start.y, _start.z, _end.x, _end.y, _end.z) < reach * reach) {
          b.tick = 0.35;
          pl.applyDamage(10, _start, 'projectile');
        }
      }
      if (b.t > 2.4) b.state = 'idle';
    }
    _dir.subVectors(_end, _start);
    const len = _dir.length();
    _dir.divideScalar(len);
    _q.setFromUnitVectors(UP, _dir);
    for (const [mesh, r] of [
      [this.beamCore, radius],
      [this.beamGlow, radius * 3.2],
    ]) {
      mesh.visible = true;
      mesh.position.copy(_start).addScaledVector(_dir, len / 2);
      mesh.quaternion.copy(_q);
      mesh.scale.set(r, len, r);
    }
    if (b.state === 'fire' && Math.random() < 0.6) {
      this.game.effects.hitSparks(_w.set(b.x, b.y, -4), 5, 1.2, 0.6, 3, 20);
    }
  }

  arcLightning() {
    const pts = this.model.hullPoints;
    _v.copy(pick(pts)).applyMatrix4(this.root.matrixWorld);
    _w.copy(pick(pts)).applyMatrix4(this.root.matrixWorld);
    if (_v.distanceTo(_w) < 8) return;
    this.game.lightning.setColor(...LIGHTNING_RED);
    this.game.lightning.strike(_v, _w, randRange(0.15, 0.35), 0.16);
    if (Math.random() < 0.3) this.game.audio.playZap();
  }

  // ---------------------------------------------------------------------------
  // Damage
  // ---------------------------------------------------------------------------

  /**
   * Tests a player bolt (swept segment) against weak points and the hull.
   * @returns {{type:'weak', wp:object}|{type:'hull'}|null}
   */
  testSegment(ax, ay, az, bx, by, bz) {
    if (!this.active || this.state === 'dying' || this.state === 'dead') return null;
    // quick reject: the dreadnought spans z ∈ [pos - 55, pos + 35]
    const minZ = Math.min(az, bz);
    const maxZ = Math.max(az, bz);
    if (maxZ < this.position.z - 60 || minZ > this.position.z + 38) return null;
    for (const wp of this.weakPoints) {
      if (!wp.alive) continue;
      wp.center.getWorldPosition(_v);
      if (distSqPointSegment(_v.x, _v.y, _v.z, ax, ay, az, bx, by, bz) < wp.radius * wp.radius) return { type: 'weak', wp };
    }
    for (const c of this.model.hullColliders) {
      c.object.getWorldPosition(_v);
      if (distSqPointSegment(_v.x, _v.y, _v.z, ax, ay, az, bx, by, bz) < c.radius * c.radius) return { type: 'hull' };
    }
    return null;
  }

  /** Applies a player hit. Returns 'damaged' | 'shielded' | 'destroyed'. */
  hitWeakPoint(wp, amount, point) {
    const game = this.game;
    if (!this.isVulnerable(wp)) {
      const u = wp.shieldMaterial.uniforms;
      u.uHitTime.value = this.time;
      _v.copy(point);
      wp.shield.worldToLocal(_v);
      u.uHitPos.value.copy(_v.normalize());
      game.effects.hitSparks(point, 0.8, 1.6, 4, 6);
      return 'shielded';
    }
    wp.hp -= amount;
    wp.flash = 1;
    game.effects.hitSparks(point, 5, 2.2, 0.6, 7);
    if (wp.hp <= 0) {
      this.destroyWeakPoint(wp);
      return 'destroyed';
    }
    return 'damaged';
  }

  hitHull(point) {
    this.game.effects.hitSparks(point, 3, 2, 1.2, 4);
    if (this.timers.hullPing <= 0) {
      this.timers.hullPing = 0.12;
      this.game.audio.playArmorPing();
    }
  }

  destroyWeakPoint(wp) {
    const game = this.game;
    wp.alive = false;
    wp.hp = 0;
    wp.mesh.visible = false;
    wp.charred.visible = true;
    wp.shield.visible = false;
    wp.center.getWorldPosition(_v);
    game.effects.explosion(_v, 3.2, null, 'fire');
    game.audio.playExplosion(1, clamp(_v.x / 30, -1, 1));
    game.camera.addTrauma(0.5);
    game.onBossWeakPointDestroyed(wp);
  }

  // ---------------------------------------------------------------------------
  // Death sequence
  // ---------------------------------------------------------------------------

  startDeath() {
    this.state = 'dying';
    this.stateTime = 0;
    this.deathTimer = 0;
    this.explosionTimer = 0;
    this.beam.state = 'idle';
    this.beamCore.visible = false;
    this.beamGlow.visible = false;
  }

  updateDeath(dt) {
    const game = this.game;
    this.deathTimer += dt;
    this.explosionTimer -= dt;
    this.root.rotation.z += dt * 0.06;
    this.root.rotation.x += dt * 0.02;
    this.position.y -= dt * 1.5;
    if (this.explosionTimer <= 0) {
      this.explosionTimer = randRange(0.1, 0.24);
      _v.copy(pick(this.model.hullPoints)).applyMatrix4(this.root.matrixWorld);
      game.effects.explosion(_v, randRange(1.6, 3.4), null, Math.random() < 0.25 ? 'plasma' : 'fire');
      game.audio.playExplosion(0.9, clamp(_v.x / 30, -1, 1));
      game.camera.addTrauma(0.22);
      if (Math.random() < 0.5) this.arcLightning();
    }
    if (this.deathTimer > 4.2) {
      // final detonation
      this.model.coreMuzzle.getWorldPosition(_v);
      for (let i = 0; i < 6; i++) {
        _w.copy(pick(this.model.hullPoints)).applyMatrix4(this.root.matrixWorld);
        game.effects.explosion(_w, 5, null, 'fire');
      }
      game.effects.explosion(_v, 9, null, 'plasma');
      game.audio.playBigExplosion();
      game.camera.addTrauma(1);
      this.root.visible = false;
      this.active = false;
      this.state = 'dead';
      game.onBossDestroyed();
    }
  }

  // ---------------------------------------------------------------------------
  // Visuals
  // ---------------------------------------------------------------------------

  updateVisuals(dt) {
    const game = this.game;
    const t = this.time;
    const player = game.player;
    // turrets track the player while their battery lives
    this.model.turrets.forEach((tu, i) => {
      if (this.weakPoints[i].alive && this.state !== 'dying') tu.group.lookAt(player.targetPosition);
    });
    // weak points: pulse, flash on hit, shields when locked, fire when destroyed
    for (const wp of this.weakPoints) {
      if (wp.alive) {
        wp.flash = Math.max(0, wp.flash - dt * 6);
        const vulnerable = this.isVulnerable(wp);
        const pulse = 0.65 + 0.35 * Math.sin(t * (vulnerable ? 8 : 2.5));
        const k = (vulnerable ? 1.2 : 0.45) * pulse + wp.flash * 2;
        wp.material.color.setRGB(5 * k + wp.flash * 4, 1.2 * k + wp.flash * 4, 0.3 * k + wp.flash * 3);
        wp.shield.visible = !vulnerable && this.state !== 'dying';
        wp.shieldMaterial.uniforms.uTime.value = t;
      } else if (this.state !== 'dead') {
        wp.center.getWorldPosition(_v);
        game.effects.burning(_v, 1.4, dt, 0);
      }
    }
    // reactor doors slide open in phase 3
    const open = this.currentPhase === 3 && this.state !== 'inactive';
    for (const door of this.model.coreDoors) {
      door.position.lerp(open ? door.userData.open : door.userData.closed, 1 - Math.exp(-2 * dt));
    }
    this.model.flameMaterial.uniforms.uTime.value = t;
    const blink = Math.sin(t * 3) > 0 ? 1 : 0.25;
    this.model.runningLightsMaterial.color.setRGB(6 * blink, 0.7 * blink, 0.35 * blink);
  }

  /** Data for the HUD target brackets. */
  getTargets(out) {
    out.length = 0;
    if (!this.active || this.state !== 'fighting') return out;
    for (const wp of this.weakPoints) {
      if (!wp.alive) continue;
      if (!wp.hud) wp.hud = { position: new THREE.Vector3(), radius: wp.radius, label: wp.label, vulnerable: false, hp: 1 };
      wp.center.getWorldPosition(wp.hud.position);
      wp.hud.vulnerable = this.isVulnerable(wp);
      wp.hud.hp = wp.hp / wp.maxHp;
      out.push(wp.hud);
    }
    return out;
  }
}
