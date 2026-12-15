/**
 * CollisionSystem
 * ---------------------------------------------------------------------------
 * Broad phase: asteroids (the most numerous collidable objects) are inserted
 * into a uniform-grid spatial hash every frame. Queries only touch the grid
 * cells overlapped by an object's bounding box, so the cost no longer grows
 * with (projectiles × asteroids).
 *
 * Narrow phase: bounding spheres.
 *   - Projectiles use a *swept* test: the segment travelled during the frame
 *     (corrected for the target's own motion) is tested against the sphere,
 *     which prevents fast lasers from tunnelling through small targets.
 *   - Ship bodies use sphere–sphere overlap (|c1 - c2| < r1 + r2).
 *
 * Pairs handled:
 *   player lasers  → asteroids, enemies, torpedoes, mines, door locks, blockade
 *                    ships, closed blast doors (absorbed), boss weak points / hull
 *   hostile shots  → player (shield bubble or hull spheres)
 *   player body    → asteroids, enemy ships
 */
import * as THREE from 'three';
import { clamp } from '../utils/MathUtils.js';
import { COURSE_LAYOUT } from './CourseSystem.js';

class SpatialHash {
  constructor(cellSize) {
    this.size = cellSize;
    this.cells = new Map();
    this.lists = [];
    this.used = 0;
    this.stamp = 0;
  }

  _key(ix, iy, iz) {
    return (ix + 1024) * 4194304 + (iy + 1024) * 2048 + (iz + 1024);
  }

  clear() {
    this.cells.clear();
    this.used = 0;
  }

  _list() {
    if (this.used >= this.lists.length) this.lists.push([]);
    const l = this.lists[this.used++];
    l.length = 0;
    return l;
  }

  insert(obj, x, y, z, r) {
    const s = this.size;
    const x0 = Math.floor((x - r) / s);
    const x1 = Math.floor((x + r) / s);
    const y0 = Math.floor((y - r) / s);
    const y1 = Math.floor((y + r) / s);
    const z0 = Math.floor((z - r) / s);
    const z1 = Math.floor((z + r) / s);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        for (let iz = z0; iz <= z1; iz++) {
          const k = this._key(ix, iy, iz);
          let list = this.cells.get(k);
          if (!list) {
            list = this._list();
            this.cells.set(k, list);
          }
          list.push(obj);
        }
      }
    }
  }

  /** Collects unique objects from all cells overlapping the AABB into `out`. */
  query(minX, minY, minZ, maxX, maxY, maxZ, out) {
    out.length = 0;
    const s = this.size;
    const stamp = ++this.stamp;
    const x0 = Math.floor(minX / s);
    const x1 = Math.floor(maxX / s);
    const y0 = Math.floor(minY / s);
    const y1 = Math.floor(maxY / s);
    const z0 = Math.floor(minZ / s);
    const z1 = Math.floor(maxZ / s);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        for (let iz = z0; iz <= z1; iz++) {
          const list = this.cells.get(this._key(ix, iy, iz));
          if (!list) continue;
          for (let i = 0; i < list.length; i++) {
            const o = list[i];
            if (o._stamp !== stamp) {
              o._stamp = stamp;
              out.push(o);
            }
          }
        }
      }
    }
    return out;
  }
}

/**
 * Returns the segment parameter t ∈ [0,1] of the closest approach between
 * segment AB and sphere centre C if the distance is below r, otherwise -1.
 */
function sweptHit(ax, ay, az, bx, by, bz, cx, cy, cz, r) {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const lenSq = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (lenSq > 1e-9) t = clamp(((cx - ax) * abx + (cy - ay) * aby + (cz - az) * abz) / lenSq, 0, 1);
  const dx = ax + abx * t - cx;
  const dy = ay + aby * t - cy;
  const dz = az + abz * t - cz;
  return dx * dx + dy * dy + dz * dz <= r * r ? t : -1;
}

const _hit = new THREE.Vector3();
const _relativeStart = new THREE.Vector3();
const _playerStep = new THREE.Vector3();

export class CollisionSystem {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.grid = new SpatialHash(14);
    this.candidates = [];
    this.maxAsteroidRadius = 1;
    this.shieldPopupTimer = 0;
  }

  update(dt) {
    const game = this.game;
    this.shieldPopupTimer -= dt;

    // ---- broad phase: hash all collidable asteroids ---------------------------------------
    this.grid.clear();
    let maxR = 1;
    game.asteroids.forEachCollidable((a) => {
      this.grid.insert(a, a.position.x, a.position.y, a.position.z, a.radius);
      if (a.radius > maxR) maxR = a.radius;
    });
    this.maxAsteroidRadius = maxR;

    // ---- player lasers ---------------------------------------------------------------------------
    game.projectiles.forEach('laser', (b) => this.testPlayerBolt(b, dt));

    // ---- hostile projectiles vs player -------------------------------------------------------
    const player = game.player;
    if (player.alive) {
      game.projectiles.forEach('bolt', (p) => this.testHostile(p));
      game.projectiles.forEach('orb', (p) => this.testHostile(p));
      game.projectiles.forEach('torpedo', (p) => this.testHostile(p));
      if (player.alive) this.testPlayerBody(dt);
    }
  }

  testPlayerBolt(b, dt) {
    const game = this.game;
    const scroll = game.worldSpeed * dt;
    let bestT = 2;
    let bestType = 0; // 1 asteroid, 2 enemy, 3 torpedo, 4 mine
    let best = null;

    // asteroids (segment start shifted by the asteroid's motion this frame)
    const ax = b.px;
    const ay = b.py;
    const az = b.pz + scroll;
    const pad = this.maxAsteroidRadius;
    this.grid.query(
      Math.min(ax, b.x) - pad,
      Math.min(ay, b.y) - pad,
      Math.min(az, b.z) - pad,
      Math.max(ax, b.x) + pad,
      Math.max(ay, b.y) + pad,
      Math.max(az, b.z) + pad,
      this.candidates,
    );
    for (const a of this.candidates) {
      const t = sweptHit(ax, ay, az, b.x, b.y, b.z, a.position.x, a.position.y, a.position.z, a.radius);
      if (t >= 0 && t < bestT) {
        bestT = t;
        bestType = 1;
        best = a;
      }
    }
    // enemies
    for (const e of game.enemies.active) {
      if (Math.abs(e.position.z - b.z) > 40) continue;
      const ex = b.px + e.velocity.x * dt;
      const ey = b.py + e.velocity.y * dt;
      const ez = b.pz + e.velocity.z * dt;
      const t = sweptHit(ex, ey, ez, b.x, b.y, b.z, e.position.x, e.position.y, e.position.z, e.radius);
      if (t >= 0 && t < bestT) {
        bestT = t;
        bestType = 2;
        best = e;
      }
    }
    // proximity mines (course system)
    const course = game.course;
    for (const m of course.mines) {
      if (!m.active || Math.abs(m.position.z - b.z) > 40) continue;
      const t = sweptHit(ax, ay, az, b.x, b.y, b.z, m.position.x, m.position.y, m.position.z, m.radius + 0.3);
      if (t >= 0 && t < bestT) {
        bestT = t;
        bestType = 4;
        best = m;
      }
    }
    // shoot-to-pass targets: blast-door locks and blockade ships
    for (const tg of course.targets) {
      const w = tg.world;
      if (Math.abs(w.z - b.z) > 40) continue;
      const t = sweptHit(ax, ay, az, b.x, b.y, b.z, w.x, w.y, w.z, tg.radius);
      if (t >= 0 && t < bestT) {
        bestT = t;
        bestType = 5;
        best = tg;
      }
    }
    // closed blast doors stop lasers (the armour itself takes no damage)
    for (const d of course.doors) {
      if (!d.active || d.state !== 'locked') continue;
      const dz = d.position.z + 0.8;
      if (az < dz || b.z > dz) continue;
      const t = (az - dz) / Math.max(1e-6, az - b.z);
      const hx = ax + (b.x - ax) * t;
      const hy = ay + (b.y - ay) * t;
      if (Math.abs(hx) > COURSE_LAYOUT.wallX + 2 || Math.abs(hy) > COURSE_LAYOUT.wallY + 1) continue;
      if (t < bestT) {
        bestT = t;
        bestType = 6;
        best = d;
      }
    }
    // torpedoes can be shot down
    game.projectiles.forEach('torpedo', (tp) => {
      const t = sweptHit(b.px, b.py, b.pz, b.x, b.y, b.z, tp.x, tp.y, tp.z, tp.radius + 0.4);
      if (t >= 0 && t < bestT) {
        bestT = t;
        bestType = 3;
        best = tp;
      }
    });

    if (best) {
      _hit.set(b.px + (b.x - b.px) * bestT, b.py + (b.y - b.py) * bestT, b.pz + (b.z - b.pz) * bestT);
      b.active = false;
      game.score.stats.shotsHit++;
      if (bestType === 1) {
        game.effects.hitSparks(_hit, 3, 2.2, 1.4, 6, game.worldSpeed);
        game.asteroids.damage(best, b.damage);
      } else if (bestType === 2) {
        game.effects.hitSparks(_hit, 4, 2.2, 1, 9, best.velocity.z);
        game.hud.hitMarker();
        game.audio.playHitMarker();
        best.hit(b.damage);
      } else if (bestType === 4) {
        game.hud.hitMarker();
        game.course.shootMine(best);
      } else if (bestType === 5) {
        game.hud.hitMarker();
        game.audio.playHitMarker();
        game.course.hitTarget(best, b.damage, _hit);
      } else if (bestType === 6) {
        // armour: sparks, a ping, and a reminder where to shoot
        game.score.stats.shotsHit--;
        game.effects.hitSparks(_hit, 3, 2, 1, 5);
        if (this.shieldPopupTimer <= 0) {
          this.shieldPopupTimer = 1.2;
          game.hud.popup(_hit, 'ARMOURED — SHOOT THE LOCKS', 'shield');
          game.audio.playArmorPing();
        }
      } else {
        best.hp -= b.damage;
        game.effects.hitSparks(_hit, 4, 1, 3, 6);
        if (best.hp <= 0) {
          best.active = false;
          _hit.set(best.x, best.y, best.z);
          game.effects.explosion(_hit, 0.8, null, 'plasma');
          game.audio.playExplosion(0.4, clamp(best.x / 30, -1, 1));
          game.onTorpedoDestroyed(_hit);
        }
      }
      return;
    }

    // boss weak points and armoured hull
    const boss = game.boss;
    if (boss.active) {
      const res = boss.testSegment(b.px, b.py, b.pz, b.x, b.y, b.z);
      if (res) {
        b.active = false;
        _hit.set(b.x, b.y, b.z);
        if (res.type === 'weak') {
          const outcome = boss.hitWeakPoint(res.wp, b.damage, _hit);
          if (outcome === 'shielded') {
            if (this.shieldPopupTimer <= 0) {
              this.shieldPopupTimer = 0.8;
              game.hud.popup(_hit, 'SHIELDED', 'shield');
            }
            game.audio.playArmorPing();
          } else {
            game.score.stats.shotsHit++;
            game.hud.hitMarker();
            game.audio.playHitMarker();
          }
        } else {
          boss.hitHull(_hit);
        }
      }
    }
  }

  testHostile(p) {
    if (p.evaded) return;
    const game = this.game;
    const player = game.player;
    if (player.cloaked) return;
    if (player.shielded) {
      const c = player.shieldCollider;
      const t = sweptHit(p.px, p.py, p.pz, p.x, p.y, p.z, c.world.x, c.world.y, c.world.z, c.r + p.radius);
      if (t >= 0) {
        _hit.set(p.px + (p.x - p.px) * t, p.py + (p.y - p.py) * t, p.pz + (p.z - p.pz) * t);
        p.active = false;
        player.applyDamage(p.damage, _hit, 'projectile');
      }
      return;
    }
    for (const c of player.colliders) {
      const t = sweptHit(p.px, p.py, p.pz, p.x, p.y, p.z, c.world.x, c.world.y, c.world.z, c.r + p.radius);
      if (t < 0) continue;
      if (player.rollTimer > 0.05) {
        p.evaded = true; // the bolt slips past the rolling ship
        player.applyDamage(p.damage, c.world, 'projectile'); // shows "EVADED"
        return;
      }
      _hit.set(p.x, p.y, p.z);
      p.active = false;
      game.effects.hitSparks(_hit, 5, 1.2, 0.6, 8);
      player.applyDamage(p.damage, _hit, 'projectile');
      return;
    }
  }

  testPlayerBody(dt) {
    const game = this.game;
    const player = game.player;
    const pp = player.position;
    // A boosted rock can cross the entire ship between frames. Include
    // rocks already behind us and sweep in the ship's frame of reference.
    const pad = this.maxAsteroidRadius + 3.5;
    const travel = game.worldSpeed * dt;
    _playerStep.subVectors(pp, player.previousPosition);
    this.grid.query(pp.x - pad, pp.y - pad, pp.z - pad, pp.x + pad, pp.y + pad, pp.z + pad + travel, this.candidates);
    for (const a of this.candidates) {
      if (!a.active) continue;
      _relativeStart.addVectors(a.previous, _playerStep);
      if (this.overlapsPlayer(a.position, a.radius, _relativeStart)) {
        _hit.copy(a.position);
        player.applyDamage(20, _hit, 'collision');
        game.asteroids.destroy(a, false);
        game.camera.addTrauma(0.35);
      }
    }
    // enemy ships
    for (const e of game.enemies.active) {
      if (Math.abs(e.position.z - pp.z) > e.radius + 4) continue;
      if (this.overlapsPlayer(e.position, e.radius * 0.85)) {
        _hit.copy(e.position);
        player.applyDamage(25, _hit, 'collision');
        game.camera.addTrauma(0.45);
        e.hit(60);
      }
    }
  }

  overlapsPlayer(center, radius, start = center) {
    const player = this.game.player;
    if (player.shielded) return this.hitsCollider(start, center, radius, player.shieldCollider);
    for (const c of player.colliders) {
      if (this.hitsCollider(start, center, radius, c)) return true;
    }
    return false;
  }

  hitsCollider(a, b, radius, collider) {
    const c = collider.world;
    return sweptHit(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, radius + collider.r) >= 0;
  }
}
