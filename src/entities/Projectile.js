/**
 * Projectile system
 * ---------------------------------------------------------------------------
 * Every projectile is a plain record in a pre-allocated pool (object
 * pooling: nothing is allocated while firing). Each projectile kind is drawn
 * with InstancedMesh: one draw call renders all active bolts of that kind.
 * Per frame we write a model matrix per instance:
 *
 *     M = T(position) · R(direction of travel) · S(radius, length, radius)
 *
 * The previous position is stored so the collision system can test the
 * swept segment (prev -> current) instead of a single point.
 *
 * Kinds:
 *   laser   – player's blue dual-cannon bolts
 *   bolt    – red enemy laser bolts
 *   orb     – slower orange plasma orbs (gunships / boss patterns)
 *   torpedo – homing boss torpedoes that can be shot down
 */
import * as THREE from 'three';

const KINDS = {
  laser: {
    capacity: 180,
    owner: 'player',
    speed: 240,
    damage: 10,
    radius: 0.45,
    life: 1.5,
    length: 3.4,
    core: { geo: 'bolt', radius: 0.07, color: [2.6, 4.6, 9.0] },
    glow: { geo: 'bolt', radius: 0.24, color: [0.25, 0.8, 3.2], opacity: 0.45, lengthScale: 1.15 },
  },
  bolt: {
    capacity: 360,
    owner: 'enemy',
    speed: 80,
    damage: 10,
    radius: 0.5,
    life: 4.5,
    length: 2.0,
    core: { geo: 'bolt', radius: 0.1, color: [9.0, 1.6, 1.0] },
    glow: { geo: 'bolt', radius: 0.38, color: [3.0, 0.25, 0.15], opacity: 0.5, lengthScale: 1.2 },
  },
  orb: {
    capacity: 220,
    owner: 'enemy',
    speed: 55,
    damage: 10,
    radius: 0.75,
    life: 6,
    length: 1,
    core: { geo: 'orb', radius: 0.42, color: [8.0, 3.2, 1.0] },
    glow: { geo: 'orb', radius: 1.05, color: [3.0, 0.7, 0.15], opacity: 0.45, lengthScale: 1 },
  },
  torpedo: {
    capacity: 24,
    owner: 'enemy',
    speed: 34,
    damage: 10,
    radius: 1.0,
    life: 9,
    length: 1,
    hp: 20,
    core: { geo: 'torpedo', radius: 0.5, color: [7.0, 0.8, 4.0] },
    glow: { geo: 'orb', radius: 1.4, color: [2.6, 0.2, 1.6], opacity: 0.35, lengthScale: 1 },
  },
};

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _d = new THREE.Vector3();
const _to = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function makeGeometry(type) {
  if (type === 'bolt') return new THREE.CylinderGeometry(1, 1, 1, 8, 1);
  if (type === 'orb') return new THREE.SphereGeometry(1, 14, 10);
  const g = new THREE.OctahedronGeometry(1, 0);
  g.scale(0.7, 1.8, 0.7);
  return g;
}

class Pool {
  constructor(scene, name, def) {
    this.name = name;
    this.def = def;
    this.records = [];
    for (let i = 0; i < def.capacity; i++) {
      this.records.push({
        kind: name,
        active: false,
        x: 0, y: 0, z: 0,
        px: 0, py: 0, pz: 0,
        vx: 0, vy: 0, vz: 0,
        speed: 0,
        life: 0,
        damage: def.damage,
        radius: def.radius,
        hp: 0,
        trailTimer: 0,
        evaded: false,
      });
    }
    const coreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(...def.core.color),
      toneMapped: false,
      fog: false,
    });
    const glowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(...def.glow.color),
      transparent: true,
      opacity: def.glow.opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    this.core = new THREE.InstancedMesh(makeGeometry(def.core.geo), coreMat, def.capacity);
    this.glow = new THREE.InstancedMesh(makeGeometry(def.glow.geo), glowMat, def.capacity);
    for (const mesh of [this.core, this.glow]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      scene.add(mesh);
    }
    this.glow.renderOrder = 12;
    this.activeCount = 0;
  }

  obtain() {
    for (let i = 0; i < this.records.length; i++) {
      if (!this.records[i].active) return this.records[i];
    }
    return null; // pool exhausted: the shot is simply dropped
  }
}

export class ProjectileSystem {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.pools = {};
    for (const name in KINDS) this.pools[name] = new Pool(game.scene, name, KINDS[name]);
    this.time = 0;
  }

  get kinds() {
    return KINDS;
  }

  /** Spawns a player laser at `pos` travelling along unit vector `dir`. */
  spawnPlayerLaser(pos, dir) {
    return this._spawn('laser', pos, dir, KINDS.laser.speed, KINDS.laser.damage);
  }

  /**
   * Spawns a hostile projectile.
   * @param {'bolt'|'orb'|'torpedo'} kind
   */
  spawnEnemy(kind, pos, dir, speed = KINDS[kind].speed, damage = KINDS[kind].damage) {
    return this._spawn(kind, pos, dir, speed, damage);
  }

  _spawn(kind, pos, dir, speed, damage) {
    const pool = this.pools[kind];
    const r = pool.obtain();
    if (!r) return null;
    r.active = true;
    r.x = r.px = pos.x;
    r.y = r.py = pos.y;
    r.z = r.pz = pos.z;
    r.vx = dir.x * speed;
    r.vy = dir.y * speed;
    r.vz = dir.z * speed;
    r.speed = speed;
    r.life = pool.def.life;
    r.damage = damage;
    r.hp = pool.def.hp || 0;
    r.trailTimer = 0;
    r.evaded = false;
    return r;
  }

  kill(r) {
    r.active = false;
  }

  /** Calls fn(record) for every active projectile of a kind. */
  forEach(kind, fn) {
    const recs = this.pools[kind].records;
    for (let i = 0; i < recs.length; i++) if (recs[i].active) fn(recs[i]);
  }

  /** Removes every hostile projectile (e.g. when the boss dies). */
  clearHostile(withSparks = false) {
    for (const kind of ['bolt', 'orb', 'torpedo']) {
      for (const r of this.pools[kind].records) {
        if (!r.active) continue;
        if (withSparks) this.game.effects.hitSparks(_p.set(r.x, r.y, r.z), 3, 1, 0.4, 4);
        r.active = false;
      }
    }
  }

  clear() {
    for (const name in this.pools) for (const r of this.pools[name].records) r.active = false;
    this.render();
  }

  update(worldDt, playerDt = worldDt) {
    this.time += worldDt;
    const player = this.game.player;
    const ppos = player.position;
    for (const name in this.pools) {
      const pool = this.pools[name];
      const dt = pool.def.owner === 'player' ? playerDt : worldDt;
      const recs = pool.records;
      for (let i = 0; i < recs.length; i++) {
        const r = recs[i];
        if (!r.active) continue;
        r.px = r.x;
        r.py = r.y;
        r.pz = r.z;

        if (name === 'torpedo') {
          // Homing: rotate the velocity towards the player with a limited turn rate.
          if (r.z < ppos.z - 14 && player.alive && !player.cloaked) {
            _d.set(r.vx, r.vy, r.vz).normalize();
            _to.set(ppos.x - r.x, ppos.y - r.y, ppos.z - r.z).normalize();
            _d.lerp(_to, Math.min(1, 1.5 * dt)).normalize();
            r.vx = _d.x * r.speed;
            r.vy = _d.y * r.speed;
            r.vz = _d.z * r.speed;
          }
          r.trailTimer -= dt;
          if (r.trailTimer <= 0) {
            r.trailTimer = 0.025;
            this.game.effects.hostileTrail(_p.set(r.x, r.y, r.z), r.vz * 0.3, 1.4);
          }
        }

        r.x += r.vx * dt;
        r.y += r.vy * dt;
        r.z += r.vz * dt;
        r.life -= dt;
        if (r.life <= 0 || r.z > 40 || r.z < -900 || Math.abs(r.x) > 240 || Math.abs(r.y) > 160) r.active = false;
      }
    }
    this.render();
  }

  /** Writes instance matrices for all active projectiles (compacted). */
  render() {
    for (const name in this.pools) {
      const pool = this.pools[name];
      const def = pool.def;
      const recs = pool.records;
      let n = 0;
      const pulse = 1 + Math.sin(this.time * 30) * 0.12;
      for (let i = 0; i < recs.length; i++) {
        const r = recs[i];
        if (!r.active) continue;
        _p.set(r.x, r.y, r.z);
        if (def.core.geo === 'orb') {
          _q.identity();
          _s.setScalar(def.core.radius * pulse);
          _m.compose(_p, _q, _s);
          pool.core.setMatrixAt(n, _m);
          _s.setScalar(def.glow.radius * pulse);
          _m.compose(_p, _q, _s);
          pool.glow.setMatrixAt(n, _m);
        } else {
          _d.set(r.vx, r.vy, r.vz).normalize();
          _q.setFromUnitVectors(UP, _d);
          if (def.core.geo === 'torpedo') {
            _s.setScalar(def.core.radius);
          } else {
            _s.set(def.core.radius, def.length, def.core.radius);
          }
          _m.compose(_p, _q, _s);
          pool.core.setMatrixAt(n, _m);
          if (def.glow.geo === 'orb') _s.setScalar(def.glow.radius * pulse);
          else _s.set(def.glow.radius, def.length * def.glow.lengthScale, def.glow.radius);
          _m.compose(_p, _q, _s);
          pool.glow.setMatrixAt(n, _m);
        }
        n++;
      }
      pool.core.count = n;
      pool.glow.count = n;
      pool.activeCount = n;
      if (n > 0) {
        pool.core.instanceMatrix.needsUpdate = true;
        pool.glow.instanceMatrix.needsUpdate = true;
      }
    }
  }
}
