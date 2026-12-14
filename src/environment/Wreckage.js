/**
 * Wreckage
 * ---------------------------------------------------------------------------
 * Large background set pieces built procedurally from primitives:
 *
 *  - StationWreck: a destroyed orbital station (central spindle, broken
 *    habitat ring, spokes, truss towers, solar arrays, habitation modules,
 *    floating hull plates, fires and blinking beacons).
 *  - DistantShip: capital-ship silhouettes with engine glow and running
 *    lights that cruise slowly across the far background.
 *
 * Both are far beyond the playable area and only move slowly, so parallax
 * against the starfield communicates scale. Parts that share a material are
 * merged into a single geometry (one draw call per material).
 */
import * as THREE from 'three';
import { box, cylinderZ, transform, mergeParts, scaleUVs } from '../utils/GeometryUtils.js';
import { glowSpriteMaterial } from '../models/Materials.js';
import { mulberry32, TAU } from '../utils/MathUtils.js';

/** Box with UVs scaled to its size so hull textures keep a sensible density. */
function hullBox(w, h, d, pos, rot = [0, 0, 0], density = 24) {
  const g = new THREE.BoxGeometry(w, h, d);
  scaleUVs(g, Math.max(w, d) / density, Math.max(h, d) / density);
  return transform(g, pos, rot);
}

function hullCylinderY(r0, r1, h, seg, pos, rot = [0, 0, 0], density = 24) {
  const g = new THREE.CylinderGeometry(r0, r1, h, seg, 1);
  scaleUVs(g, (TAU * Math.max(r0, r1)) / density, h / density);
  return transform(g, pos, rot);
}

/** Truss beam: four longerons plus cross braces between two points. */
function truss(parts, a, b, width = 2.4, bars = 0.35) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const len = A.distanceTo(B);
  const mid = A.clone().add(B).multiplyScalar(0.5);
  const dir = B.clone().sub(A).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
  const e = new THREE.Euler().setFromQuaternion(q);
  const local = [];
  const h = width / 2;
  for (const [x, y] of [[-h, -h], [h, -h], [h, h], [-h, h]]) local.push(box(bars, bars, len, [x, y, 0]));
  const segs = Math.max(2, Math.round(len / width));
  for (let i = 0; i <= segs; i++) {
    const z = -len / 2 + (i / segs) * len;
    local.push(box(width, bars * 0.8, bars * 0.8, [0, -h, z]));
    local.push(box(width, bars * 0.8, bars * 0.8, [0, h, z]));
    local.push(box(bars * 0.8, width, bars * 0.8, [-h, 0, z]));
    local.push(box(bars * 0.8, width, bars * 0.8, [h, 0, z]));
    if (i < segs) {
      const diag = Math.hypot(width, len / segs);
      const ang = Math.atan2(width, len / segs);
      local.push(box(bars * 0.6, bars * 0.6, diag, [-h, 0, z + len / segs / 2], [ang, 0, 0]));
      local.push(box(bars * 0.6, bars * 0.6, diag, [h, 0, z + len / segs / 2], [-ang, 0, 0]));
    }
  }
  const g = mergeParts(local);
  transform(g, [mid.x, mid.y, mid.z], [e.x, e.y, e.z]);
  parts.push(g);
}

export class StationWreck {
  /** @param {object} mats  shared materials (see Materials.js) */
  constructor(mats) {
    this.group = new THREE.Group();
    this.group.name = 'StationWreck';
    const rng = mulberry32(77);

    this.darkMaterial = mats.debris.clone();
    this.darkMaterial.fog = false;
    this.darkMaterial.color.setHex(0x6d7178);

    const lit = []; // hull with lit windows
    const dark = []; // structure, trusses, scorched plates
    const solarParts = [];

    // ---- central spindle -------------------------------------------------------------------
    lit.push(hullCylinderY(16, 16, 64, 28, [0, 0, 0]));
    lit.push(hullCylinderY(9, 16, 14, 28, [0, 39, 0]));
    lit.push(hullCylinderY(16, 7, 16, 28, [0, -40, 0]));
    dark.push(hullCylinderY(18, 18, 3, 28, [0, 18, 0]));
    dark.push(hullCylinderY(18, 18, 3, 28, [0, -18, 0]));
    dark.push(hullCylinderY(4, 4, 30, 12, [0, 58, 0]));
    // docking collar
    dark.push(hullCylinderY(6.5, 6.5, 10, 16, [0, 77, 0]));

    // ---- habitation modules clustered on the spindle -----------------------------------------------
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + 0.3;
      const y = (i % 2 === 0 ? 1 : -1) * 8;
      const g = cylinderZ(5, 5, 28, 16, [Math.cos(a) * 30, y, Math.sin(a) * 30], [0, -a + Math.PI / 2, 0]);
      scaleUVs(g, 1.4, 1.2);
      lit.push(g);
    }

    // ---- habitat ring: 62% intact, plus a separated broken arc ---------------------------------
    const ringR = 120;
    const ringArc = TAU * 0.62;
    const ring = new THREE.TorusGeometry(ringR, 8, 12, 80, ringArc);
    scaleUVs(ring, 22, 1.5);
    transform(ring, [0, 0, 0], [Math.PI / 2, 0, 0.4]);
    lit.push(ring);
    const ringInner = new THREE.TorusGeometry(ringR, 10.5, 6, 80, ringArc);
    transform(ringInner, [0, 0, 0], [Math.PI / 2, 0, 0.4], [1, 1, 0.3]);
    dark.push(ringInner);
    // broken-off piece drifting away
    const brokenArc = new THREE.TorusGeometry(ringR, 8, 12, 18, TAU * 0.1);
    scaleUVs(brokenArc, 4, 1.5);
    transform(brokenArc, [38, -26, 40], [Math.PI / 2 + 0.35, 0.25, 0.4 + ringArc + 0.5]);
    lit.push(brokenArc);
    // jagged ends of the ring (torn structure)
    for (const ang of [0.4, 0.4 + ringArc]) {
      for (let k = 0; k < 7; k++) {
        const a = ang + (rng() - 0.5) * 0.05;
        const x = Math.cos(a) * ringR + (rng() - 0.5) * 12;
        const z = -Math.sin(a) * ringR + (rng() - 0.5) * 12;
        dark.push(box(2 + rng() * 6, 1 + rng() * 5, 2 + rng() * 9, [x, (rng() - 0.5) * 10, z], [rng() * 3, rng() * 3, rng() * 3]));
      }
    }

    // ---- spokes (one broken) ------------------------------------------------------------
    for (let i = 0; i < 4; i++) {
      const a = 0.4 + ringArc * (i / 3) * 0.98 + 0.02;
      const broken = i === 2;
      const len = broken ? 50 : ringR - 18;
      const mid = 18 + len / 2;
      truss(dark, [Math.cos(a) * 18, 0, -Math.sin(a) * 18], [Math.cos(a) * (18 + len), 0, -Math.sin(a) * (18 + len)], 4.5, 0.6);
      if (!broken) dark.push(hullBox(5, 5, len, [Math.cos(a) * mid, 0, -Math.sin(a) * mid], [0, a + Math.PI / 2, 0]));
    }

    // ---- truss towers with solar arrays ----------------------------------------------------
    truss(dark, [0, 80, 0], [0, 200, 0], 5, 0.7);
    truss(dark, [0, -48, 0], [0, -150, 0], 5, 0.7);
    const arrays = [
      [0, 120, 1, 0],
      [0, 165, -1, 0.15],
      [0, -100, 1, -0.6], // bent by the explosion
      [0, -135, -1, 0.1],
    ];
    for (const [x, y, side, bend] of arrays) {
      truss(dark, [x, y, 0], [x + side * 26, y, 0], 2.4, 0.35);
      const panel = new THREE.PlaneGeometry(70, 20, 1, 1);
      scaleUVs(panel, 7, 2);
      transform(panel, [x + side * 62, y + Math.sin(bend) * side * 30, 0], [Math.PI / 2 + 0.2, bend, 0]);
      solarParts.push(panel);
      dark.push(box(70, 0.6, 1.2, [x + side * 62, y + Math.sin(bend) * side * 30, 0], [0.2, 0, bend]));
    }

    // ---- scorched hull plates floating nearby --------------------------------------------------
    for (let i = 0; i < 26; i++) {
      const r = 50 + rng() * 140;
      const a = rng() * TAU;
      dark.push(
        box(3 + rng() * 14, 0.6 + rng() * 1.5, 3 + rng() * 12, [Math.cos(a) * r, (rng() - 0.5) * 90, Math.sin(a) * r], [rng() * 3, rng() * 3, rng() * 3]),
      );
    }

    this.litMesh = new THREE.Mesh(mergeParts(lit, 0.6), mats.station);
    this.darkMesh = new THREE.Mesh(mergeParts(dark, 0.6), this.darkMaterial);
    this.solarMesh = new THREE.Mesh(mergeParts(solarParts), mats.solar);
    this.group.add(this.litMesh, this.darkMesh, this.solarMesh);

    // ---- fires at the breaches and blinking beacons ---------------------------------------
    this.fires = [];
    const fireMat = glowSpriteMaterial(mats.textures.glowTexture, new THREE.Color(6, 2.2, 0.6));
    fireMat.fog = false;
    const firePoints = [
      [Math.cos(0.4) * ringR, 2, -Math.sin(0.4) * ringR],
      [Math.cos(0.4 + ringArc) * ringR, -3, -Math.sin(0.4 + ringArc) * ringR],
      [14, 10, 12],
      [-10, -22, 15],
      [0, -100, 30],
      [40, -24, 44],
    ];
    for (const p of firePoints) {
      const s = new THREE.Sprite(fireMat.clone());
      s.position.set(...p);
      s.userData.base = 18 + rng() * 16;
      s.userData.phase = rng() * 10;
      this.group.add(s);
      this.fires.push(s);
    }
    this.beacons = [];
    const beaconMat = glowSpriteMaterial(mats.textures.flareTexture, new THREE.Color(7, 0.4, 0.3));
    beaconMat.fog = false;
    for (const p of [[0, 205, 0], [0, -155, 0], [0, 84, 0], [ringR * Math.cos(1.4), 9, -ringR * Math.sin(1.4)]]) {
      const s = new THREE.Sprite(beaconMat);
      s.position.set(...p);
      s.userData.phase = rng();
      this.group.add(s);
      this.beacons.push(s);
    }

    this.group.rotation.set(0.35, 0.6, -0.25);
    this.spin = 0.012;
  }

  update(dt, time) {
    this.group.rotation.y += this.spin * dt;
    for (const f of this.fires) {
      const k = 0.7 + 0.3 * Math.sin(time * 7 + f.userData.phase) * Math.sin(time * 3.1 + f.userData.phase * 2);
      f.scale.setScalar(f.userData.base * k);
    }
    for (const b of this.beacons) {
      const on = (time + b.userData.phase) % 2 < 0.15;
      b.scale.setScalar(on ? 26 : 0.01);
    }
  }

  dispose() {
    this.litMesh.geometry.dispose();
    this.darkMesh.geometry.dispose();
    this.solarMesh.geometry.dispose();
    this.darkMaterial.dispose();
    for (const f of this.fires) f.material.dispose();
    this.group.removeFromParent();
  }
}

// ---------------------------------------------------------------------------

let _shipGeometry = null;

/** Shared capital-ship hull geometry (built once). Bow points to -Z. */
function getShipGeometry() {
  if (_shipGeometry) return _shipGeometry;
  const parts = [];
  parts.push(hullBox(16, 9, 120, [0, 0, 0], [0, 0, 0], 16));
  parts.push(cylinderZ(1.5, 11, 46, 4, [0, -1, -83], [0, 0, Math.PI / 4]));
  parts.push(hullBox(26, 4, 50, [0, -3, 20], [0, 0, 0], 16));
  parts.push(hullBox(8, 10, 26, [0, 9, 26], [0, 0, 0], 16));
  parts.push(hullBox(5, 6, 12, [0, 16, 30], [0, 0, 0], 16));
  parts.push(hullBox(20, 2, 4, [0, 18, 32]));
  for (const x of [-11, 11]) {
    parts.push(hullBox(6, 7, 34, [x, 2, 44], [0, 0, 0], 16));
    parts.push(cylinderZ(3, 3.4, 6, 12, [x, 2, 63]));
  }
  for (let i = 0; i < 6; i++) parts.push(hullBox(3, 2, 5, [i % 2 ? 6 : -6, 5.5, -30 + i * 9]));
  _shipGeometry = mergeParts(parts, 0.6);
  return _shipGeometry;
}

export class DistantShip {
  constructor(mats, scale = 1) {
    if (!DistantShip.material) {
      DistantShip.material = mats.enemyDark.clone();
      DistantShip.material.fog = false;
      DistantShip.material.envMapIntensity = 0.6;
      DistantShip.engineMaterial = glowSpriteMaterial(mats.textures.glowTexture, new THREE.Color(5, 1.3, 0.4));
      DistantShip.engineMaterial.fog = false;
      DistantShip.lightMaterial = glowSpriteMaterial(mats.textures.flareTexture, new THREE.Color(6, 0.5, 0.35));
      DistantShip.lightMaterial.fog = false;
    }
    this.group = new THREE.Group();
    const hull = new THREE.Mesh(getShipGeometry(), DistantShip.material);
    this.group.add(hull);
    for (const x of [-11, 11]) {
      const e = new THREE.Sprite(DistantShip.engineMaterial);
      e.position.set(x, 2, 67);
      e.scale.setScalar(16);
      this.group.add(e);
    }
    this.light = new THREE.Sprite(DistantShip.lightMaterial);
    this.light.position.set(0, 20, 30);
    this.group.add(this.light);
    this.group.scale.setScalar(scale);
    this.velocity = new THREE.Vector3();
    this.phase = Math.random() * 3;
  }

  /** Positions the ship and makes it cruise along `dir` at `speed`. */
  launch(position, dir, speed) {
    this.group.position.copy(position);
    this.velocity.copy(dir).normalize().multiplyScalar(speed);
    this.group.lookAt(position.clone().sub(this.velocity)); // bow (-Z) along the velocity
  }

  update(dt, time) {
    this.group.position.addScaledVector(this.velocity, dt);
    const on = (time + this.phase) % 1.6 < 0.12;
    this.light.scale.setScalar(on ? 14 : 0.01);
  }

  dispose() {
    this.group.removeFromParent();
  }
}
