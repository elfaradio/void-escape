/**
 * GeometryUtils
 * ---------------------------------------------------------------------------
 * Procedural 3D modelling helpers used to construct the spacecraft, the boss
 * battleship and the station wreckage out of custom BufferGeometry:
 *
 *  - loft():          builds a closed hull surface through a list of 2D
 *                     cross-sections placed along the Z axis (like a boat
 *                     builder's frames). Generates positions and UVs.
 *  - angularSection(): generates the faceted 8-sided cross-section used for
 *                     angular, military-looking hulls.
 *  - mergeParts():    bakes many transformed parts into one geometry so a
 *                     whole ship can be drawn with very few draw calls.
 *  - mirrorX():       mirrors a part across the YZ plane (left/right wings).
 */
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

/**
 * Faceted 8-point cross-section (counter-clockwise when viewed from +Z).
 * @param {number} halfW  half width at the widest point
 * @param {number} top    top height (positive)
 * @param {number} bottom bottom height (negative)
 */
export function angularSection(halfW, top, bottom, o = {}) {
  const shoulder = o.shoulder ?? 0.35;
  const waist = o.waist ?? 0.4;
  const topW = o.topW ?? 0.55;
  const botW = o.botW ?? 0.45;
  const lowW = o.lowW ?? 0.92;
  return [
    [halfW, top * shoulder],
    [halfW * topW, top],
    [-halfW * topW, top],
    [-halfW, top * shoulder],
    [-halfW * lowW, bottom * waist],
    [-halfW * botW, bottom],
    [halfW * botW, bottom],
    [halfW * lowW, bottom * waist],
  ];
}

/** Regular polygon section (counter-clockwise), rotated so a flat edge faces up. */
export function polygonSection(radiusX, radiusY, sides, rotation = Math.PI / sides) {
  const pts = [];
  for (let i = 0; i < sides; i++) {
    const a = rotation + (i / sides) * Math.PI * 2;
    pts.push([Math.cos(a) * radiusX, Math.sin(a) * radiusY]);
  }
  return pts;
}

/**
 * Loft a closed surface through cross-sections.
 * @param {Array<{z:number, pts:number[][], cx?:number, cy?:number}>} sections
 *        ordered by increasing z, all with the same number of points (CCW).
 * @returns {THREE.BufferGeometry} non-indexed geometry with position + uv
 */
export function loft(sections, { capStart = true, capEnd = true, uScale = 1, vScale = 1 } = {}) {
  const n = sections[0].pts.length;
  const positions = [];
  const uvs = [];
  const zMin = sections[0].z;
  const zMax = sections[sections.length - 1].z;
  const zLen = Math.max(1e-6, zMax - zMin);

  // u coordinates: normalised perimeter distance of the widest section
  let widest = sections[0];
  let widestLen = 0;
  for (const s of sections) {
    let len = 0;
    for (let i = 0; i < n; i++) {
      const a = s.pts[i];
      const b = s.pts[(i + 1) % n];
      len += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    if (len > widestLen) {
      widestLen = len;
      widest = s;
    }
  }
  const uCoords = [0];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const a = widest.pts[i];
    const b = widest.pts[(i + 1) % n];
    acc += Math.hypot(b[0] - a[0], b[1] - a[1]);
    uCoords.push(acc / widestLen);
  }

  const P = (s, i) => {
    const sec = sections[s];
    const pt = sec.pts[i % n];
    return [pt[0] + (sec.cx || 0), pt[1] + (sec.cy || 0), sec.z];
  };

  for (let s = 0; s < sections.length - 1; s++) {
    const v0 = ((sections[s].z - zMin) / zLen) * vScale;
    const v1 = ((sections[s + 1].z - zMin) / zLen) * vScale;
    for (let i = 0; i < n; i++) {
      const a = P(s, i);
      const b = P(s, i + 1);
      const c = P(s + 1, i + 1);
      const d = P(s + 1, i);
      const u0 = uCoords[i] * uScale;
      const u1 = uCoords[i + 1] * uScale;
      positions.push(...a, ...b, ...c, ...a, ...c, ...d);
      uvs.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    }
  }

  const addCap = (s, facingFront) => {
    const sec = sections[s];
    let cx = 0;
    let cy = 0;
    for (const pt of sec.pts) {
      cx += pt[0];
      cy += pt[1];
    }
    cx = cx / n + (sec.cx || 0);
    cy = cy / n + (sec.cy || 0);
    for (let i = 0; i < n; i++) {
      const a = P(s, i);
      const b = P(s, i + 1);
      if (facingFront) positions.push(cx, cy, sec.z, ...b, ...a);
      else positions.push(cx, cy, sec.z, ...a, ...b);
      uvs.push(0.5, 0.5, 0.5 + b[0] * 0.2, 0.5 + b[1] * 0.2, 0.5 + a[0] * 0.2, 0.5 + a[1] * 0.2);
    }
  };
  if (capStart) addCap(0, true);
  if (capEnd) addCap(sections.length - 1, false);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

/** Applies translation / rotation (Euler XYZ, radians) / scale to a geometry in place. */
export function transform(geo, pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1]) {
  _e.set(rot[0], rot[1], rot[2]);
  _q.setFromEuler(_e);
  _p.set(pos[0], pos[1], pos[2]);
  _s.set(scale[0], scale[1], scale[2]);
  _m.compose(_p, _q, _s);
  geo.applyMatrix4(_m);
  if (_s.x * _s.y * _s.z < 0) flipWinding(geo);
  return geo;
}

export function box(w, h, d, pos, rot, scale) {
  return transform(new THREE.BoxGeometry(w, h, d), pos, rot, scale);
}

/** Cylinder whose axis lies along Z (front at -z). */
export function cylinderZ(rFront, rBack, length, segments, pos, rot = [0, 0, 0]) {
  const g = new THREE.CylinderGeometry(rFront, rBack, length, segments, 1);
  g.rotateX(-Math.PI / 2); // +Y axis -> -Z (top cap faces forward)
  return transform(g, pos, rot);
}

/**
 * Bell-shaped engine nozzle built with a lathe (surface of revolution).
 * The nozzle throat is at z=0 and opens towards +z (behind the ship).
 */
export function nozzle(throatR, exitR, length, thickness = 0.03, segments = 20) {
  const pts = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = throatR + (exitR - throatR) * Math.pow(t, 0.7);
    pts.push(new THREE.Vector2(r + thickness, t * length));
  }
  for (let i = steps; i >= 0; i--) {
    const t = i / steps;
    const r = throatR + (exitR - throatR) * Math.pow(t, 0.7);
    pts.push(new THREE.Vector2(r, t * length));
  }
  pts.push(new THREE.Vector2(throatR + thickness, 0));
  const g = new THREE.LatheGeometry(pts, segments);
  g.rotateX(Math.PI / 2); // lathe axis +Y -> +Z
  return g;
}

/** Extrudes a 2D outline (array of [x,y]) with a small bevel for crisp edge highlights. */
export function extrude(points, depth, bevel = 0.02) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 4,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Multiplies a geometry's UVs (ExtrudeGeometry produces world-unit UVs). */
export function scaleUVs(geo, su, sv = su) {
  const uv = geo.attributes.uv;
  if (!uv) return geo;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  uv.needsUpdate = true;
  return geo;
}

/** Reverses triangle winding (needed after a mirror transform). */
export function flipWinding(geo) {
  if (geo.index) {
    const idx = geo.index.array;
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = t;
    }
    geo.index.needsUpdate = true;
    return geo;
  }
  for (const name in geo.attributes) {
    const attr = geo.attributes[name];
    const size = attr.itemSize;
    const arr = attr.array;
    for (let v = 0; v < attr.count; v += 3) {
      for (let k = 0; k < size; k++) {
        const i1 = (v + 1) * size + k;
        const i2 = (v + 2) * size + k;
        const t = arr[i1];
        arr[i1] = arr[i2];
        arr[i2] = t;
      }
    }
    attr.needsUpdate = true;
  }
  return geo;
}

/** Returns a mirrored copy (x -> -x) with corrected winding and normals. */
export function mirrorX(geo) {
  const g = geo.clone();
  g.scale(-1, 1, 1);
  flipWinding(g);
  return g;
}

/**
 * Normalises a part so it can be merged with others: non-indexed, with
 * position / normal / uv attributes only.
 */
function prepare(geo, creaseAngle) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'uv' && name !== 'normal') g.deleteAttribute(name);
  }
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  }
  if (creaseAngle !== null && creaseAngle !== undefined) {
    g = toCreasedNormals(g, creaseAngle);
  } else if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  return g;
}

/**
 * Merge many parts into one geometry.
 * @param {THREE.BufferGeometry[]} parts
 * @param {number|null} creaseAngle  if set, normals are recomputed with a
 *        crease angle: faces meeting at a sharper angle keep hard edges
 *        (hard-surface look) while gentle curves are smoothed.
 */
export function mergeParts(parts, creaseAngle = null) {
  const prepared = parts.map((p) => prepare(p, creaseAngle));
  const merged = mergeGeometries(prepared, false);
  for (const p of prepared) p.dispose();
  for (const p of parts) p.dispose();
  merged.computeBoundingSphere();
  merged.computeBoundingBox();
  return merged;
}
