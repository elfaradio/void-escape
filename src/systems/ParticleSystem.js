/**
 * ParticleSystem & Effects
 * ---------------------------------------------------------------------------
 * ParticleSystem: a pooled CPU-simulated / GPU-rendered particle system.
 *   - All particle data lives in pre-allocated typed arrays (no allocation
 *     while playing). New particles overwrite slots in a ring buffer.
 *   - Rendering uses a single THREE.Points draw call with a custom shader:
 *     perspective-correct point size, soft circular sprite, per-particle
 *     colour and alpha. The additive variant is used for fire, sparks and
 *     energy; the alpha-blended variant for smoke and dust.
 *   - `limit` caps the usable slots according to the graphics quality.
 *
 * Effects: gameplay-level presets built on top of the particle systems:
 *   explosions (flash + fireball + sparks + smoke + shockwave ring + light),
 *   impact sparks, engine trails, power-up bursts, shield impacts, warp-in
 *   flashes and burning-wreck fire. Explosion point lights and shockwave
 *   rings are pooled as well.
 */
import * as THREE from 'three';
import { randomOnSphere, damp } from '../utils/MathUtils.js';

const _dir = { x: 0, y: 0, z: 0 };
const RING_ROCK = new THREE.Color(1.4, 1.1, 0.8);
const RING_PLASMA = new THREE.Color(2.2, 0.8, 3);
const RING_FIRE = new THREE.Color(3, 1.5, 0.5);
const WARP_RED = new THREE.Color(1.5, 0.5, 0.4);

export class ParticleSystem {
  /**
   * @param {number} capacity  number of particle slots allocated
   * @param {boolean} additive additive (glow) or normal alpha blending
   */
  constructor(capacity, additive = true) {
    this.capacity = capacity;
    this.limit = capacity;
    this.cursor = 0;
    this.alive = 0;

    this.positions = new Float32Array(capacity * 3);
    this.colors = new Float32Array(capacity * 3);
    this.sizes = new Float32Array(capacity);
    this.alphas = new Float32Array(capacity);

    this.velocities = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.size0 = new Float32Array(capacity);
    this.size1 = new Float32Array(capacity);
    this.color0 = new Float32Array(capacity * 3);
    this.color1 = new Float32Array(capacity * 3);
    this.drag = new Float32Array(capacity);
    this.alpha0 = new Float32Array(capacity);

    const geo = new THREE.BufferGeometry();
    // Index the live slots in the ring buffer so simulation and drawing skip empty slots.
    this.liveSlots = new THREE.BufferAttribute(new Uint16Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setIndex(this.liveSlots);
    geo.setDrawRange(0, 0);
    this.posAttr = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('color', this.colAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);
    this.dynamicAttributes = [this.posAttr, this.colAttr, this.sizeAttr, this.alphaAttr];

    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 } },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 color;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = color;
          if (aSize <= 0.0) {
            // dead particle: place it outside the clip volume so it is culled.
            // (A point size of 0 can produce NaN gl_PointCoord on some drivers.)
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            gl_PointSize = 1.0;
            vAlpha = 0.0;
            return;
          }
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float depth = -mv.z;
          gl_Position = projectionMatrix * mv;
          // perspective size: world size * (viewport height / (2 tan(fov/2))) / depth
          float size = min(aSize * uScale / max(depth, 0.1), 180.0);
          gl_PointSize = max(size, 1.0);
          // sub-pixel particles fade out instead of shrinking below one pixel
          vAlpha = aAlpha * smoothstep(1.0, 5.0, depth) * min(size, 1.0);
        }
      `,
      fragmentShader: additive
        ? /* glsl */ `
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float d = length(c) * 2.0;
            float a = (1.0 - smoothstep(0.0, 1.0, d));
            a *= a * vAlpha;
            if (a < 0.004) discard;
            gl_FragColor = vec4(vColor, a);
          }
        `
        : /* glsl */ `
          varying vec3 vColor;
          varying float vAlpha;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float d = length(c) * 2.0;
            float a = (1.0 - smoothstep(0.35, 1.0, d)) * vAlpha;
            if (a < 0.004) discard;
            gl_FragColor = vec4(vColor, a);
          }
        `,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 20 : 15;
  }

  /** Spawns one particle (overwrites the oldest slot when full). */
  emit(x, y, z, vx, vy, vz, life, s0, s1, r0, g0, b0, r1, g1, b1, drag = 0, alpha = 1) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.limit;
    if (this.life[i] <= 0) this.liveSlots.array[this.alive++] = i;
    const i3 = i * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.velocities[i3] = vx;
    this.velocities[i3 + 1] = vy;
    this.velocities[i3 + 2] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.size0[i] = s0;
    this.size1[i] = s1;
    this.color0[i3] = r0;
    this.color0[i3 + 1] = g0;
    this.color0[i3 + 2] = b0;
    this.color1[i3] = r1;
    this.color1[i3 + 1] = g1;
    this.color1[i3 + 2] = b1;
    this.drag[i] = drag;
    this.alpha0[i] = alpha;
    this.sizes[i] = s0;
    this.alphas[i] = 0;
  }

  setLimit(limit) {
    this.limit = Math.min(this.capacity, Math.max(64, Math.floor(limit)));
    if (this.cursor >= this.limit) this.cursor = 0;
    const slots = this.liveSlots.array;
    let count = 0;
    for (let j = 0; j < this.alive; j++) {
      const i = slots[j];
      if (i < this.limit) slots[count++] = i;
      else this.life[i] = 0;
    }
    this.alive = count;
    this.points.geometry.setDrawRange(0, count);
    this.liveSlots.needsUpdate = true;
  }

  update(dt) {
    if (!this.alive) return;
    const slots = this.liveSlots.array;
    let first = this.capacity;
    let last = 0;
    let alive = 0;
    for (let j = 0; j < this.alive; j++) {
      const i = slots[j];
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.sizes[i] = 0;
        this.alphas[i] = 0;
        continue;
      }
      slots[alive++] = i;
      first = Math.min(first, i);
      last = Math.max(last, i);
      const i3 = i * 3;
      const t = 1 - this.life[i] / this.maxLife[i];
      const d = this.drag[i] > 0 ? Math.exp(-this.drag[i] * dt) : 1;
      this.velocities[i3] *= d;
      this.velocities[i3 + 1] *= d;
      this.velocities[i3 + 2] *= d;
      this.positions[i3] += this.velocities[i3] * dt;
      this.positions[i3 + 1] += this.velocities[i3 + 1] * dt;
      this.positions[i3 + 2] += this.velocities[i3 + 2] * dt;
      this.sizes[i] = this.size0[i] + (this.size1[i] - this.size0[i]) * t;
      this.colors[i3] = this.color0[i3] + (this.color1[i3] - this.color0[i3]) * t;
      this.colors[i3 + 1] = this.color0[i3 + 1] + (this.color1[i3 + 1] - this.color0[i3 + 1]) * t;
      this.colors[i3 + 2] = this.color0[i3 + 2] + (this.color1[i3 + 2] - this.color0[i3 + 2]) * t;
      const fadeIn = t < 0.08 ? t / 0.08 : 1;
      const fadeOut = 1 - t;
      this.alphas[i] = this.alpha0[i] * fadeIn * fadeOut * fadeOut;
    }
    this.alive = alive;
    this.points.geometry.setDrawRange(0, alive);
    if (!alive) return;
    this.liveSlots.clearUpdateRanges();
    this.liveSlots.addUpdateRange(0, alive);
    this.liveSlots.needsUpdate = true;
    for (const attr of this.dynamicAttributes) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(first * attr.itemSize, (last - first + 1) * attr.itemSize);
      attr.needsUpdate = true;
    }
  }

  clear() {
    this.cursor = 0;
    this.points.geometry.setDrawRange(0, 0);
    this.life.fill(0);
    this.sizes.fill(0);
    this.alphas.fill(0);
    this.posAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.alive = 0;
  }
}

// ---------------------------------------------------------------------------

const RING_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const RING_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float r = length(vUv - 0.5) * 2.0;
    float ring = smoothstep(0.7, 0.93, r) * smoothstep(1.0, 0.94, r);
    float inner = smoothstep(0.2, 0.93, r) * 0.15;
    float a = (ring + inner) * uOpacity;
    if (a < 0.003) discard;
    gl_FragColor = vec4(uColor, a);
  }
`;

export class Effects {
  /**
   * @param {THREE.Scene} scene
   * @param {number} capacity maximum additive particles
   */
  constructor(scene, capacity) {
    this.scene = scene;
    this.additive = new ParticleSystem(capacity, true);
    this.smoke = new ParticleSystem(Math.floor(capacity * 0.4), false);
    scene.add(this.additive.points, this.smoke.points);
    this.quality = 1;
    this.debris = [];
    this.debrisCursor = 0;
    this.debrisMaterial = new THREE.MeshStandardMaterial({
      color: 0x534645, metalness: 0.65, roughness: 0.68, emissive: 0x481305,
    });

    // pooled explosion lights (always in the scene so the shader light count never changes)
    this.lights = [];
    for (let i = 0; i < 3; i++) {
      const light = new THREE.PointLight(0xff8840, 0, 60, 2);
      light.userData.decay = 0;
      scene.add(light);
      this.lights.push(light);
    }
    this.lightLimit = 3;
    this.lightCursor = 0;

    // pooled shockwave rings
    this.rings = [];
    const ringGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 10; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color(3, 1.6, 0.6) }, uOpacity: { value: 0 } },
        vertexShader: RING_VERTEX,
        fragmentShader: RING_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 21;
      scene.add(mesh);
      this.rings.push({ mesh, life: 0, maxLife: 1, size: 1, vz: 0 });
    }
    this.ringCursor = 0;
  }

  setQuality(preset) {
    this.additive.setLimit(preset.particles);
    this.smoke.setLimit(Math.floor(preset.particles * 0.4));
    this.quality = preset.particles >= 8000 ? 1 : preset.particles >= 4000 ? 0.75 : 0.5;
    this.lightLimit = preset.explosionLights;
  }

  /** Count helper scaled by quality. */
  _n(base) {
    return Math.max(1, Math.round(base * this.quality));
  }

  // ---------------------------------------------------------------------------
  // Presets
  // ---------------------------------------------------------------------------

  /**
   * Full explosion.
   * @param {THREE.Vector3} p     world position
   * @param {number} size         ~1 for a fighter, 3+ for capital-ship blasts
   * @param {THREE.Vector3|null} v inherited velocity of the destroyed object
   * @param {'fire'|'rock'|'plasma'} style
   */
  explosion(p, size = 1, v = null, style = 'fire') {
    const vx = v ? v.x : 0;
    const vy = v ? v.y : 0;
    const vz = v ? v.z : 0;
    const A = this.additive;
    const rock = style === 'rock';
    const plasma = style === 'plasma';

    // bright initial flash
    A.emit(p.x, p.y, p.z, vx, vy, vz, 0.2, size * 5, size * 9, 5, 4.4, 3.6, 3, 1.4, 0.5, 0, 1);

    // fireball
    const fire = this._n(rock ? 8 + 6 * size : 18 + 16 * size);
    for (let i = 0; i < fire; i++) {
      randomOnSphere(_dir);
      const sp = (3 + Math.random() * 10) * Math.pow(size, 0.6);
      const s0 = (0.9 + Math.random() * 1.3) * size;
      if (plasma) {
        A.emit(p.x, p.y, p.z, vx + _dir.x * sp, vy + _dir.y * sp, vz + _dir.z * sp, 0.4 + Math.random() * 0.5, s0, s0 * 2.4, 4.5, 1.8, 3.6, 0.6, 0.1, 0.9, 2.2, 0.9);
      } else {
        A.emit(p.x, p.y, p.z, vx + _dir.x * sp, vy + _dir.y * sp, vz + _dir.z * sp, 0.45 + Math.random() * 0.5, s0, s0 * 2.3, 4.6, 2.3, 0.7, 0.9, 0.16, 0.03, 2.2, rock ? 0.6 : 0.9);
      }
    }

    // sparks
    const sparks = this._n(18 + 22 * size);
    for (let i = 0; i < sparks; i++) {
      randomOnSphere(_dir);
      const sp = (14 + Math.random() * 34) * Math.pow(size, 0.5);
      A.emit(p.x, p.y, p.z, vx + _dir.x * sp, vy + _dir.y * sp, vz + _dir.z * sp, 0.5 + Math.random() * 0.8, 0.28 * Math.pow(size, 0.4), 0.04, 6, 4, 1.8, 2.4, 0.5, 0.1, 1.6, 1);
    }

    // smoke / dust (alpha blended)
    const S = this.smoke;
    const smoke = this._n(rock ? 14 + 10 * size : 8 + 8 * size);
    for (let i = 0; i < smoke; i++) {
      randomOnSphere(_dir);
      const sp = (1.5 + Math.random() * 6) * Math.pow(size, 0.5);
      const s0 = (1.4 + Math.random()) * size;
      const c = rock ? 0.2 + Math.random() * 0.08 : 0.09 + Math.random() * 0.05;
      S.emit(p.x, p.y, p.z, vx + _dir.x * sp, vy + _dir.y * sp, vz + _dir.z * sp, 1.2 + Math.random() * 1.4, s0, s0 * 2.8, c, c * 0.92, c * 0.85, c * 0.5, c * 0.48, c * 0.45, 0.8, rock ? 0.5 : 0.65);
    }
    // rock chips
    if (rock) {
      const chips = this._n(10 + 10 * size);
      for (let i = 0; i < chips; i++) {
        randomOnSphere(_dir);
        const sp = (8 + Math.random() * 20) * Math.pow(size, 0.4);
        const c = 0.25 + Math.random() * 0.15;
        S.emit(p.x, p.y, p.z, vx + _dir.x * sp, vy + _dir.y * sp, vz + _dir.z * sp, 0.8 + Math.random() * 0.8, 0.35 * size, 0.2 * size, c, c * 0.9, c * 0.8, c * 0.6, c * 0.55, c * 0.5, 0.4, 1);
      }
    }

    this.shockwave(p, size * (rock ? 7 : 10), rock ? RING_ROCK : plasma ? RING_PLASMA : RING_FIRE, vz);
    this.flashLight(p, rock ? 0xffc890 : plasma ? 0xd070ff : 0xff8a3c, 30 * size, 45 + 25 * size);
  }

  shockwave(p, radius, color, vz = 0) {
    const r = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.rings.length;
    r.mesh.position.copy(p);
    r.mesh.material.uniforms.uColor.value.copy(color);
    r.mesh.visible = true;
    r.life = 0.55;
    r.maxLife = 0.55;
    r.size = radius;
    r.vz = vz;
  }

  flashLight(p, color, intensity, distance) {
    if (this.lightLimit <= 0) return;
    const light = this.lights[this.lightCursor % this.lightLimit];
    this.lightCursor = (this.lightCursor + 1) % this.lightLimit;
    light.position.copy(p);
    light.color.set(color);
    light.intensity = intensity;
    light.distance = distance;
  }

  breakApart(ship, velocity) {
    ship.model.updateWorldMatrix(true, false);
    for (const { geometry, center } of ship.fragments) {
      let piece = this.debris[this.debrisCursor];
      if (!piece) {
        const mesh = new THREE.Mesh(geometry, this.debrisMaterial);
        this.scene.add(mesh);
        piece = { mesh, velocity: new THREE.Vector3(), spin: new THREE.Vector3() };
        this.debris.push(piece);
      }
      this.debrisCursor = (this.debrisCursor + 1) % 42;
      const mesh = piece.mesh;
      mesh.geometry = geometry;
      mesh.visible = true;
      ship.model.matrixWorld.decompose(mesh.position, mesh.quaternion, mesh.scale);
      mesh.position.copy(center).applyMatrix4(ship.model.matrixWorld);
      piece.velocity.copy(center).applyQuaternion(mesh.quaternion).normalize().multiplyScalar(7);
      randomOnSphere(_dir);
      piece.velocity.addScaledVector(_dir, 5);
      if (velocity) piece.velocity.addScaledVector(velocity, 0.4);
      piece.velocity.z += 10;
      piece.spin.set(_dir.x, _dir.y, _dir.z).multiplyScalar(4);
      piece.size = mesh.scale.x;
      piece.life = 1.3 + Math.random() * 1.2;
      piece.trail = 0;
    }
  }

  updateDebris(dt) {
    for (const piece of this.debris) {
      const { mesh, velocity, spin } = piece;
      if (!mesh.visible) continue;
      piece.life -= dt;
      if (piece.life <= 0) {
        mesh.visible = false;
        continue;
      }
      mesh.position.addScaledVector(velocity, dt);
      mesh.rotateX(spin.x * dt);
      mesh.rotateY(spin.y * dt);
      mesh.rotateZ(spin.z * dt);
      mesh.scale.setScalar(piece.size * Math.min(1, piece.life * 2));
      piece.trail -= dt;
      if (piece.trail <= 0) {
        piece.trail = 0.05 / this.quality;
        const { x, y, z } = mesh.position;
        this.additive.emit(x, y, z, 0, 0, 0, 0.32, 0.7, 0.06, 5, 1.8, 0.3, 1, 0.1, 0, 0, 0.9);
        this.damageSmoke(mesh.position, 0, false);
      }
    }
  }

  /** Small burst of sparks at a projectile impact. */
  hitSparks(p, r = 3, g = 2, b = 1, count = 8, vz = 0) {
    const A = this.additive;
    A.emit(p.x, p.y, p.z, 0, 0, vz, 0.09, 1.4, 2.2, r * 1.4, g * 1.4, b * 1.4, r, g, b, 0, 1);
    const n = this._n(count);
    for (let i = 0; i < n; i++) {
      randomOnSphere(_dir);
      const sp = 8 + Math.random() * 18;
      A.emit(p.x, p.y, p.z, _dir.x * sp, _dir.y * sp, _dir.z * sp + vz, 0.25 + Math.random() * 0.3, 0.18, 0.03, r, g, b, r * 0.4, g * 0.3, b * 0.2, 2.5, 1);
    }
  }

  /** Blue ion exhaust left behind by the player's engines. */
  engineTrail(p, speed, boost) {
    const A = this.additive;
    const jitter = 0.05;
    const vz = speed * 0.85;
    // limit the trail length (~6.5 units) so particles never stream into the chase camera
    const life = Math.min(0.22 + boost * 0.18, 6.5 / Math.max(vz, 1));
    A.emit(
      p.x + (Math.random() - 0.5) * jitter,
      p.y + (Math.random() - 0.5) * jitter,
      p.z,
      (Math.random() - 0.5) * 0.6,
      (Math.random() - 0.5) * 0.6,
      vz,
      life,
      0.42 + boost * 0.3,
      0.05,
      0.6 + boost * 0.6,
      1.4 + boost * 0.8,
      4.0,
      0.05,
      0.12,
      0.6,
      0,
      0.55,
    );
  }

  /** Red/orange exhaust used by enemies and torpedoes. */
  hostileTrail(p, vz, scale = 1) {
    this.additive.emit(p.x, p.y, p.z, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8, vz, 0.3, 0.5 * scale, 0.05, 4, 1.4, 0.4, 0.6, 0.1, 0.02, 0, 0.6);
  }

  damageSmoke(p, speed, heavy) {
    const c = 0.12 + Math.random() * 0.06;
    this.smoke.emit(p.x, p.y, p.z, (Math.random() - 0.5) * 2, 1 + Math.random(), speed * 0.9, 0.9, 0.5, 2.2, c, c, c, c * 0.5, c * 0.5, c * 0.5, 0.3, 0.6);
    if (heavy && Math.random() < 0.5) {
      this.additive.emit(p.x, p.y, p.z, (Math.random() - 0.5) * 6, Math.random() * 4, speed * 0.9, 0.3, 0.25, 0.02, 5, 2.5, 0.6, 1, 0.2, 0, 1, 1);
    }
  }

  /** Radial burst used when collecting power-ups. */
  burst(p, color, count = 36) {
    const A = this.additive;
    const n = this._n(count);
    for (let i = 0; i < n; i++) {
      randomOnSphere(_dir);
      const sp = 8 + Math.random() * 14;
      A.emit(p.x, p.y, p.z, _dir.x * sp, _dir.y * sp, _dir.z * sp, 0.5 + Math.random() * 0.4, 0.35, 0.04, color.r * 1.4, color.g * 1.4, color.b * 1.4, color.r * 0.3, color.g * 0.3, color.b * 0.3, 2.2, 1);
    }
    A.emit(p.x, p.y, p.z, 0, 0, 0, 0.25, 3, 6, color.r, color.g, color.b, color.r * 0.2, color.g * 0.2, color.b * 0.2, 0, 1);
    this.shockwave(p, 6, color);
  }

  shieldImpact(p) {
    this.hitSparks(p, 0.8, 2.2, 4.5, 12);
  }

  /** Bright flash where an enemy drops out of hyperspace. */
  warpFlash(p, color = WARP_RED, scale = 1) {
    const A = this.additive;
    A.emit(p.x, p.y, p.z, 0, 0, 0, 0.35, 8 * scale, 2 * scale, color.r * 3, color.g * 3, color.b * 3, color.r, color.g, color.b, 0, 1);
    for (let i = 0; i < this._n(10); i++) {
      const sp = 40 + Math.random() * 60;
      A.emit(p.x, p.y, p.z, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6, sp, 0.25, 0.7 * scale, 0.1, color.r * 2, color.g * 2, color.b * 2, color.r * 0.2, color.g * 0.2, color.b * 0.2, 0, 1);
    }
  }

  /** Continuous fire from a burning wreck (call every frame). */
  burning(p, scale, dt, vz = 0) {
    if (Math.random() > dt * 40 * this.quality) return;
    randomOnSphere(_dir);
    this.additive.emit(p.x + _dir.x * scale, p.y + _dir.y * scale, p.z + _dir.z * scale, _dir.x * 2, 2 + Math.random() * 3, vz + _dir.z * 2, 0.5 + Math.random() * 0.4, scale * 0.9, scale * 1.8, 4, 1.8, 0.5, 0.6, 0.1, 0.02, 0.5, 0.8);
    if (Math.random() < 0.4) {
      const c = 0.1;
      this.smoke.emit(p.x, p.y + scale, p.z, _dir.x, 3 + Math.random() * 3, vz, 1.4, scale * 1.2, scale * 3.5, c, c, c, c * 0.5, c * 0.5, c * 0.5, 0.3, 0.5);
    }
  }

  update(dt, camera, bufferHeight) {
    this.updateDebris(dt);
    const scale = bufferHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    this.additive.material.uniforms.uScale.value = scale;
    this.smoke.material.uniforms.uScale.value = scale;
    this.additive.update(dt);
    this.smoke.update(dt);

    for (const light of this.lights) {
      if (light.intensity > 0.01) light.intensity = damp(light.intensity, 0, 9, dt);
      else light.intensity = 0;
    }
    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      if (r.life <= 0) {
        r.mesh.visible = false;
        continue;
      }
      const t = 1 - r.life / r.maxLife;
      const s = r.size * (0.15 + 0.85 * (1 - Math.pow(1 - t, 3)));
      r.mesh.scale.set(s, s, s);
      r.mesh.position.z += r.vz * dt;
      r.mesh.quaternion.copy(camera.quaternion);
      r.mesh.material.uniforms.uOpacity.value = (1 - t) * (1 - t);
    }
  }

  clear() {
    this.additive.clear();
    for (const piece of this.debris) piece.mesh.visible = false;
    this.smoke.clear();
    for (const r of this.rings) {
      r.life = 0;
      r.mesh.visible = false;
    }
    for (const l of this.lights) l.intensity = 0;
  }
}
