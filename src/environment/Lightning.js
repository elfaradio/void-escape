/**
 * Lightning
 * ---------------------------------------------------------------------------
 * Procedural energy arcs generated with recursive midpoint displacement:
 * a straight segment is split in two and the midpoint is pushed sideways by a
 * random amount proportional to the segment length; repeating this produces
 * a natural jagged bolt. Branches fork from random points of the main bolt.
 *
 * A fixed pool of THREE.Line objects is reused; vertex buffers are rewritten
 * in place, so striking lightning never allocates memory. HDR colours make
 * the 1-pixel lines bloom into a glowing arc.
 */
import * as THREE from 'three';

// Vertex counts must be 2^n + 1 so each subdivision level splits evenly.
const SEGMENTS = 65;
const BRANCH_SEGMENTS = 17;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _perp1 = new THREE.Vector3();
const _perp2 = new THREE.Vector3();

class Bolt {
  constructor(material) {
    this.positions = new Float32Array(SEGMENTS * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    this.line = new THREE.Line(geo, material);
    this.line.frustumCulled = false;
    this.line.visible = false;

    this.branchPositions = new Float32Array(BRANCH_SEGMENTS * 3);
    const bgeo = new THREE.BufferGeometry();
    bgeo.setAttribute('position', new THREE.BufferAttribute(this.branchPositions, 3).setUsage(THREE.DynamicDrawUsage));
    this.branch = new THREE.Line(bgeo, material);
    this.branch.frustumCulled = false;
    this.branch.visible = false;

    this.life = 0;
    this.maxLife = 0;
    this.start = new THREE.Vector3();
    this.end = new THREE.Vector3();
    this.jitter = 0.15;
    this.flickerTimer = 0;
  }
}

/** Writes a midpoint-displaced polyline from a to b into `out` (count vertices). */
function displace(out, count, a, b, roughness) {
  out[0] = a.x;
  out[1] = a.y;
  out[2] = a.z;
  const last = (count - 1) * 3;
  out[last] = b.x;
  out[last + 1] = b.y;
  out[last + 2] = b.z;
  _dir.subVectors(b, a);
  const length = _dir.length();
  _dir.normalize();
  _perp1.set(0, 1, 0);
  if (Math.abs(_dir.y) > 0.9) _perp1.set(1, 0, 0);
  _perp1.cross(_dir).normalize();
  _perp2.crossVectors(_dir, _perp1);
  // recursive subdivision done iteratively with a step that halves each level
  let step = count - 1;
  let amplitude = length * roughness;
  while (step > 1) {
    const half = step >> 1;
    for (let i = half; i < count - 1; i += step) {
      const i0 = (i - half) * 3;
      const i1 = (i + half) * 3;
      const o = i * 3;
      const r1 = (Math.random() - 0.5) * amplitude;
      const r2 = (Math.random() - 0.5) * amplitude;
      out[o] = (out[i0] + out[i1]) * 0.5 + _perp1.x * r1 + _perp2.x * r2;
      out[o + 1] = (out[i0 + 1] + out[i1 + 1]) * 0.5 + _perp1.y * r1 + _perp2.y * r2;
      out[o + 2] = (out[i0 + 2] + out[i1 + 2]) * 0.5 + _perp1.z * r1 + _perp2.z * r2;
    }
    step = half;
    amplitude *= 0.55;
  }
}

export class Lightning {
  constructor(scene, poolSize = 8) {
    this.material = new THREE.LineBasicMaterial({
      color: new THREE.Color(2.6, 2.2, 6.0),
      transparent: true,
      opacity: 1,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    this.group = new THREE.Group();
    scene.add(this.group);
    this.bolts = [];
    for (let i = 0; i < poolSize; i++) {
      const bolt = new Bolt(this.material);
      this.group.add(bolt.line, bolt.branch);
      this.bolts.push(bolt);
    }
    this.flash = 0;
  }

  setColor(r, g, b) {
    this.material.color.setRGB(r, g, b);
  }

  /**
   * Triggers a bolt between two points.
   * @returns {boolean} false if every bolt in the pool is busy
   */
  strike(start, end, duration = 0.25, roughness = 0.18) {
    let bolt = null;
    for (const b of this.bolts) {
      if (b.life <= 0) {
        bolt = b;
        break;
      }
    }
    if (!bolt) return false;
    bolt.start.copy(start);
    bolt.end.copy(end);
    bolt.life = duration;
    bolt.maxLife = duration;
    bolt.jitter = roughness;
    this._regenerate(bolt);
    bolt.line.visible = true;
    this.flash = Math.min(1, this.flash + 0.6);
    return true;
  }

  _regenerate(bolt) {
    const p = bolt.positions;
    displace(p, SEGMENTS, bolt.start, bolt.end, bolt.jitter);
    bolt.line.geometry.attributes.position.needsUpdate = true;

    // a branch forks from a random vertex of the main bolt
    const forkIndex = 8 + Math.floor(Math.random() * (SEGMENTS - 24));
    _a.set(p[forkIndex * 3], p[forkIndex * 3 + 1], p[forkIndex * 3 + 2]);
    _b.subVectors(bolt.end, bolt.start).multiplyScalar(0.35);
    const len = _b.length();
    _b.x += (Math.random() - 0.5) * len;
    _b.y += (Math.random() - 0.5) * len;
    _b.add(_a);
    displace(bolt.branchPositions, BRANCH_SEGMENTS, _a, _b, 0.25);
    bolt.branch.geometry.attributes.position.needsUpdate = true;
    bolt.branch.visible = Math.random() < 0.7;
  }

  update(dt) {
    this.flash = Math.max(0, this.flash - dt * 4);
    for (const bolt of this.bolts) {
      if (bolt.life <= 0) continue;
      bolt.life -= dt;
      bolt.flickerTimer -= dt;
      if (bolt.flickerTimer <= 0) {
        // re-randomise the shape a few times during its life: electrical flicker
        bolt.flickerTimer = 0.05;
        this._regenerate(bolt);
      }
      if (bolt.life <= 0) {
        bolt.line.visible = false;
        bolt.branch.visible = false;
      }
    }
  }

  clear() {
    for (const bolt of this.bolts) {
      bolt.life = 0;
      bolt.line.visible = false;
      bolt.branch.visible = false;
    }
  }
}
