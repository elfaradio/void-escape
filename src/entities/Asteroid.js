/**
 * Asteroid field
 * ---------------------------------------------------------------------------
 * Procedural generation: each rock variant starts as a subdivided icosahedron
 * whose vertices are pushed in/out by 3D fBm + ridged noise and stamped with
 * craters, then stretched non-uniformly. Normals are recomputed (smooth
 * shading), spherical UVs are generated for a tileable rock normal map, and a
 * per-vertex colour bakes cheap ambient occlusion (crevices darker) plus
 * mineral tint variation. No two variants share the same silhouette, and
 * every instance gets its own non-uniform scale and rotation.
 *
 * Rendering: one InstancedMesh per variant → a whole field is a handful of
 * draw calls. Instances are compacted every frame (only active rocks are
 * written) and `instanceColor` is used for per-rock hit flashes.
 *
 * Metal station debris (girder trusses, hull plates) uses the same system.
 */
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { SimplexNoise, mulberry32, randRange, randSign, clamp, randomOnSphere } from '../utils/MathUtils.js';
import { box, mergeParts } from '../utils/GeometryUtils.js';

const ROCK_VARIANTS = 6;
const DEBRIS_VARIANTS = 2;
const ROCK_CAPACITY = 44;
const DEBRIS_CAPACITY = 14;

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _dq = new THREE.Quaternion();
const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _childPos = new THREE.Vector3();

/** Builds one irregular rock geometry. */
export function createRockGeometry(seed, detail) {
  const rng = mulberry32(seed);
  const noise = new SimplexNoise(rng);
  let geo = new THREE.IcosahedronGeometry(1, detail);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo);

  const stretch = new THREE.Vector3(0.75 + rng() * 0.6, 0.65 + rng() * 0.45, 0.8 + rng() * 0.6);
  const craters = [];
  const craterCount = 3 + Math.floor(rng() * 6);
  for (let i = 0; i < craterCount; i++) {
    const c = new THREE.Vector3(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1).normalize();
    craters.push({ c, r: 0.18 + rng() * 0.35, depth: 0.05 + rng() * 0.1 });
  }
  const ox = rng() * 100;
  const pos = geo.attributes.position;
  const heights = new Float32Array(pos.count);
  const dir = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    dir.fromBufferAttribute(pos, i).normalize();
    let h = noise.fbm(dir.x * 1.2 + ox, dir.y * 1.2, dir.z * 1.2, 4) * 0.36;
    h += noise.ridged(dir.x * 2.6 + ox, dir.y * 2.6, dir.z * 2.6, 3) * 0.14 - 0.07;
    h += noise.fbm(dir.x * 7 + ox, dir.y * 7, dir.z * 7, 2) * 0.035;
    for (const cr of craters) {
      const ang = Math.acos(clamp(dir.dot(cr.c), -1, 1));
      const d = ang / cr.r;
      if (d < 1) h -= (1 - d * d) * cr.depth;
      else if (d < 1.4) h += Math.exp(-Math.pow((d - 1.1) * 6, 2)) * cr.depth * 0.35;
    }
    heights[i] = h;
    const r = 1 + h;
    pos.setXYZ(i, dir.x * r * stretch.x, dir.y * r * stretch.y, dir.z * r * stretch.z);
  }
  geo.computeVertexNormals();

  // per-vertex colour: base tone, AO from height, mineral speckles
  const tones = [
    [0.55, 0.5, 0.46],
    [0.45, 0.43, 0.42],
    [0.6, 0.52, 0.42],
    [0.38, 0.36, 0.38],
  ];
  const tone = tones[Math.floor(rng() * tones.length)];
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    dir.fromBufferAttribute(pos, i);
    const ao = clamp(0.62 + heights[i] * 1.6, 0.3, 1.15);
    const mineral = noise.noise3(dir.x * 4 + 50, dir.y * 4, dir.z * 4) * 0.08;
    colors[i * 3] = tone[0] * ao + mineral;
    colors[i * 3 + 1] = tone[1] * ao + mineral * 0.7;
    colors[i * 3 + 2] = tone[2] * ao;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  // non-indexed with spherical UVs (seam-corrected per triangle)
  const flat = geo.toNonIndexed();
  geo.dispose();
  const fp = flat.attributes.position;
  const uvs = new Float32Array(fp.count * 2);
  for (let t = 0; t < fp.count; t += 3) {
    const us = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      dir.fromBufferAttribute(fp, t + k);
      dir.set(dir.x / stretch.x, dir.y / stretch.y, dir.z / stretch.z).normalize();
      us[k] = Math.atan2(dir.z, dir.x) / (Math.PI * 2) + 0.5;
      uvs[(t + k) * 2 + 1] = (Math.asin(clamp(dir.y, -1, 1)) / Math.PI + 0.5) * 2;
    }
    const maxU = Math.max(us[0], us[1], us[2]);
    for (let k = 0; k < 3; k++) {
      if (maxU - us[k] > 0.5) us[k] += 1; // triangle crosses the seam
      uvs[(t + k) * 2] = us[k] * 3;
    }
  }
  flat.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  flat.computeBoundingSphere();
  return flat;
}

/** Twisted girder truss or torn hull plate. */
function createDebrisGeometry(variant) {
  const parts = [];
  if (variant === 0) {
    for (const [x, y] of [
      [-0.5, -0.5],
      [0.5, -0.5],
      [-0.5, 0.5],
      [0.5, 0.5],
    ]) parts.push(box(0.14, 0.14, 4.2, [x, y, 0]));
    for (let z = -1.9; z <= 1.9; z += 0.95) {
      parts.push(box(1.1, 0.08, 0.08, [0, 0.5, z]), box(1.1, 0.08, 0.08, [0, -0.5, z]));
      parts.push(box(0.08, 1.1, 0.08, [0.5, 0, z]), box(0.08, 1.1, 0.08, [-0.5, 0, z]));
      parts.push(box(0.06, 1.45, 0.06, [0.5, 0, z + 0.47], [0.75, 0, 0]));
    }
    parts.push(box(1.4, 1.4, 0.3, [0, 0, 2.2], [0.2, 0.3, 0]));
  } else {
    const plate = new THREE.CylinderGeometry(2.2, 2.2, 3.2, 10, 2, true, 0, 1.6);
    plate.rotateZ(Math.PI / 2);
    parts.push(plate);
    const inner = new THREE.CylinderGeometry(2.05, 2.05, 3.0, 10, 1, true, 0, 1.6);
    inner.rotateZ(Math.PI / 2);
    inner.scale(1, 1, 1);
    parts.push(inner);
    for (let i = 0; i < 4; i++) {
      const a = 0.2 + i * 0.4;
      parts.push(box(3.3, 0.12, 0.25, [0, Math.cos(a) * 2.1, Math.sin(a) * 2.1], [a, 0, 0]));
    }
    parts.push(box(0.6, 0.9, 1.2, [0.8, 1.3, 1.4], [0.4, 0.2, 0]));
  }
  const g = mergeParts(parts, 0.5);
  g.translate(0, 0, 0);
  return g;
}

export class AsteroidField {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    const preset = game.settings.preset;
    this.variants = [];
    for (let v = 0; v < ROCK_VARIANTS + DEBRIS_VARIANTS; v++) {
      const isDebris = v >= ROCK_VARIANTS;
      const geometry = isDebris ? createDebrisGeometry(v - ROCK_VARIANTS) : createRockGeometry(101 + v * 17, preset.asteroidDetail);
      const capacity = isDebris ? DEBRIS_CAPACITY : ROCK_CAPACITY;
      const mesh = new THREE.InstancedMesh(geometry, isDebris ? game.materials.debris : game.materials.rock, capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, _c.setRGB(1, 1, 1));
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.name = isDebris ? `debris-${v}` : `asteroids-${v}`;
      game.scene.add(mesh);
      geometry.computeBoundingSphere();
      const records = [];
      for (let i = 0; i < capacity; i++) {
        records.push({
          active: false,
          variant: v,
          isDebris,
          position: new THREE.Vector3(),
          previous: new THREE.Vector3(),
          velocity: new THREE.Vector3(),
          quaternion: new THREE.Quaternion(),
          axis: new THREE.Vector3(0, 1, 0),
          spin: 0,
          scale: new THREE.Vector3(1, 1, 1),
          size: 1,
          radius: 1,
          hp: 0,
          maxHp: 0,
          flash: 0,
          decor: false,
          scroll: 1,
          _stamp: 0,
        });
      }
      this.variants.push({ mesh, records, isDebris, boundRadius: geometry.boundingSphere.radius });
    }
    this.activeCount = 0;
  }

  /** Iterates active, collidable asteroids. */
  forEachCollidable(fn) {
    for (const v of this.variants) {
      for (const r of v.records) if (r.active && !r.decor) fn(r);
    }
  }

  _obtain(isDebris) {
    const start = isDebris ? ROCK_VARIANTS : 0;
    const count = isDebris ? DEBRIS_VARIANTS : ROCK_VARIANTS;
    const first = start + Math.floor(Math.random() * count);
    for (let k = 0; k < count; k++) {
      const v = this.variants[start + ((first - start + k) % count)];
      for (const r of v.records) if (!r.active) return r;
    }
    return null;
  }

  /**
   * Spawns an asteroid.
   * @param {object} o  { position, velocity, size, debris, decor, scroll }
   */
  spawn(o) {
    const r = this._obtain(!!o.debris);
    if (!r) return null;
    r.active = true;
    r.decor = !!o.decor;
    r.scroll = o.scroll ?? 1;
    r.position.copy(o.position);
    r.previous.copy(o.position);
    r.velocity.copy(o.velocity);
    r.size = o.size;
    const s = o.size;
    r.scale.set(s * randRange(0.85, 1.2), s * randRange(0.85, 1.2), s * randRange(0.85, 1.2));
    randomOnSphere(r.axis);
    r.quaternion.setFromAxisAngle(r.axis, Math.random() * Math.PI * 2);
    randomOnSphere(r.axis);
    r.spin = randRange(0.15, 1.1) / Math.max(1, s * 0.35);
    const vb = this.variants[r.variant].boundRadius;
    r.radius = vb * Math.max(r.scale.x, r.scale.y, r.scale.z) * (r.isDebris ? 0.55 : 0.78);
    r.maxHp = r.hp = r.isDebris ? 20 : Math.round(10 + s * s * 4);
    r.flash = 0;
    return r;
  }

  /**
   * Spawns a gameplay asteroid ahead of the player.
   * @param {object} o { aimedChance, debrisChance, playerPos, worldSpeed, bigChance }
   */
  spawnRandom(o) {
    const debris = Math.random() < (o.debrisChance ?? 0);
    const roll = Math.random();
    let size = roll < 0.66 ? randRange(1.0, 2.1) : roll < 0.93 ? randRange(2.1, 3.4) : randRange(3.4, 5.2);
    if (debris) size = randRange(0.8, 1.4);
    _v.set(randRange(-34, 34), randRange(-20, 20), -430 - Math.random() * 60);
    const vel = _vel.set(randRange(-2.5, 2.5), randRange(-1.5, 1.5), randRange(-2, 4));
    if (Math.random() < (o.aimedChance ?? 0.2)) {
      // aim at the player's current area so the field keeps forcing manoeuvres
      const t = Math.abs(_v.z) / Math.max(20, o.worldSpeed);
      const tx = o.playerPos.x + randRange(-4, 4);
      const ty = o.playerPos.y + randRange(-3, 3);
      _v.x = clamp(tx + randRange(-18, 18), -30, 30);
      _v.y = clamp(ty + randRange(-10, 10), -18, 18);
      vel.x = (tx - _v.x) / t;
      vel.y = (ty - _v.y) / t;
    }
    return this.spawn({ position: _v, velocity: vel, size, debris });
  }

  /** Commit to the ship's lane once. The first formation leaves both turns open. */
  spawnFormation({ x, y }, z, opening) {
    const angle = opening ? Math.PI / 2 : Math.random() * Math.PI;
    const dx = Math.cos(angle) * 8;
    const dy = Math.sin(angle) * 8;
    _vel.set(0, 0, 0);
    this.spawn({ position: _v.set(x, y, z), velocity: _vel, size: 2.8 });
    for (const side of [-1, 1]) {
      this.spawn({
        position: _v.set(x + side * dx, y + side * dy, z + side * 4),
        velocity: _vel,
        size: randRange(1.8, 2.4),
      });
    }
  }

  /** Huge decorative asteroid drifting past outside the playable area. */
  spawnGiant(worldSpeed) {
    const side = randSign();
    _v.set(side * randRange(60, 170), randRange(-80, 70), -950 - Math.random() * 200);
    return this.spawn({
      position: _v,
      velocity: _vel.set(-side * randRange(0, 4), randRange(-2, 2), 0),
      size: randRange(14, 38),
      decor: true,
      scroll: randRange(0.8, 1.1),
    });
  }

  /** Slow ambient asteroids used behind the main menu. */
  spawnAmbient() {
    const side = randSign();
    _v.set(side * randRange(14, 70), randRange(-25, 25), -300 - Math.random() * 100);
    return this.spawn({
      position: _v,
      velocity: _vel.set(randRange(-1, 1), randRange(-1, 1), 0),
      size: randRange(1.5, 6),
      decor: true,
    });
  }

  /**
   * Applies damage. Returns true if the asteroid was destroyed.
   */
  damage(r, amount) {
    r.hp -= amount;
    r.flash = 1;
    if (r.hp <= 0) {
      this.destroy(r, true);
      return true;
    }
    return false;
  }

  /** Explodes an asteroid; large rocks split into fragments. */
  destroy(r, byPlayer) {
    if (!r.active) return;
    const game = this.game;
    r.active = false;
    _v.copy(r.velocity);
    _v.z += game.worldSpeed * r.scroll;
    game.effects.explosion(r.position, Math.min(2.6, 0.45 + r.size * 0.35), _v, r.isDebris ? 'fire' : 'rock');
    game.audio.playExplosion(Math.min(1, 0.3 + r.size * 0.12), clamp(r.position.x / 30, -1, 1));
    game.onExplosionNear(r.position, r.size * 0.12);
    if (!r.isDebris && r.size > 3.0) {
      const pieces = 2 + (Math.random() < 0.5 ? 1 : 0);
      for (let i = 0; i < pieces; i++) {
        const dir = randomOnSphere(_dir);
        const child = this.spawn({
          position: _childPos.copy(r.position).addScaledVector(dir, r.size * 0.5),
          velocity: _vel.set(r.velocity.x + dir.x * 9, r.velocity.y + dir.y * 7, r.velocity.z + dir.z * 4),
          size: r.size * randRange(0.38, 0.5),
        });
        if (child) child.flash = 0.6;
      }
    }
    if (byPlayer) game.onAsteroidDestroyed(r);
  }

  clear() {
    for (const v of this.variants) for (const r of v.records) r.active = false;
    this.render();
  }

  update(dt, worldSpeed) {
    let count = 0;
    for (const v of this.variants) {
      for (const r of v.records) {
        if (!r.active) continue;
        count++;
        r.previous.copy(r.position);
        r.position.x += r.velocity.x * dt;
        r.position.y += r.velocity.y * dt;
        r.position.z += (r.velocity.z + worldSpeed * r.scroll) * dt;
        _dq.setFromAxisAngle(r.axis, r.spin * dt);
        r.quaternion.multiply(_dq);
        r.flash = Math.max(0, r.flash - dt * 6);
        if (r.position.z - r.radius > 35) r.active = false;
      }
    }
    this.activeCount = count;
    this.render();
  }

  render() {
    for (const v of this.variants) {
      let n = 0;
      for (const r of v.records) {
        if (!r.active) continue;
        _m.compose(r.position, r.quaternion, r.scale);
        v.mesh.setMatrixAt(n, _m);
        const f = r.flash;
        _c.setRGB(1 + f * 2.5, 1 + f * 1.8, 1 + f * 1.2);
        v.mesh.setColorAt(n, _c);
        n++;
      }
      v.mesh.count = n;
      if (n > 0) {
        v.mesh.instanceMatrix.needsUpdate = true;
        v.mesh.instanceColor.needsUpdate = true;
      }
    }
  }
}

/**
 * Distant asteroid belt: hundreds of low-poly rocks arranged in a wide band
 * far beyond the playable area, rendered as a single InstancedMesh.
 */
export class AsteroidBelt {
  constructor(scene, material, count = 700) {
    const geo = createRockGeometry(77, 1);
    this.mesh = new THREE.InstancedMesh(geo, material, count);
    this.mesh.frustumCulled = false;
    const rng = mulberry32(4242);
    const p = new THREE.Vector3();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const axis = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const a = (rng() - 0.5) * Math.PI * 1.4;
      const radius = 1700 + rng() * 900;
      p.set(Math.sin(a) * radius, -260 + (rng() - 0.5) * 220 + Math.sin(a * 3) * 60, -Math.cos(a) * radius);
      axis.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize();
      q.setFromAxisAngle(axis, rng() * 6.28);
      const size = 3 + Math.pow(rng(), 3) * 26;
      s.set(size * (0.7 + rng() * 0.6), size * (0.7 + rng() * 0.6), size * (0.7 + rng() * 0.6));
      _m.compose(p, q, s);
      this.mesh.setMatrixAt(i, _m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.rotation.z = 0.12;
    scene.add(this.mesh);
  }

  update(dt) {
    this.mesh.rotation.y += dt * 0.002;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}
