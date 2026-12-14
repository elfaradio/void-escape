/**
 * BossModel â€” KHARON-class Dreadnought
 * ---------------------------------------------------------------------------
 * The final boss: an 85-unit-long battleship built from lofted hull sections,
 * side sponsons, a dorsal missile battery, a ventral siege cannon, an
 * armoured reactor aperture at the bow, a command tower and a six-nozzle
 * engine block, plus ~150 procedurally scattered greebles.
 *
 * Unlike the other ships it is built with its bow pointing towards +Z
 * (towards the player). The returned anchors describe weak points, turret
 * pivots, weapon muzzles, collision spheres and hull points used for
 * explosions and lightning arcs.
 */
import * as THREE from 'three';
import { loft, angularSection, box, cylinderZ, nozzle, mergeParts, mirrorX } from '../utils/GeometryUtils.js';
import { mulberry32 } from '../utils/MathUtils.js';
import { createFlameGeometry, createFlameMaterial, createShieldMaterial } from './Materials.js';

// z, half width, top, bottom
const HULL = [
  [-50, 9, 5, -5],
  [-44, 13, 7, -6],
  [-20, 16, 8, -7],
  [5, 15, 8, -7],
  [20, 11, 6, -6],
  [30, 6.5, 4, -4],
];

function hullTopAt(z) {
  for (let i = 0; i < HULL.length - 1; i++) {
    const a = HULL[i];
    const b = HULL[i + 1];
    if (z >= a[0] && z <= b[0]) {
      const t = (z - a[0]) / (b[0] - a[0]);
      return { top: a[2] + (b[2] - a[2]) * t, w: a[1] + (b[1] - a[1]) * t, bottom: a[3] + (b[3] - a[3]) * t };
    }
  }
  return { top: HULL[0][2], w: HULL[0][1], bottom: HULL[0][3] };
}

export function buildBossModel(mats) {
  const rng = mulberry32(1999);
  const root = new THREE.Group();
  root.name = 'KHARON-class Dreadnought';
  const hull = [];
  const dark = [];
  const glow = [];

  // ---- Main hull & sponsons ---------------------------------------------------------------
  hull.push(
    loft(HULL.map(([z, w, t, b]) => ({ z, pts: angularSection(w, t, b, { shoulder: 0.45, topW: 0.6, botW: 0.6 }) })), {
      uScale: 3,
      vScale: 6,
    }),
  );
  const sponson = loft(
    [
      [-14, 5.5, 2],
      [-8, 9, 3],
      [16, 9, 3.2],
      [22, 7, 2.6],
    ].map(([z, w, h]) => ({ z, cx: 24, pts: angularSection(w, h, -h, { shoulder: 0.5, topW: 0.75, botW: 0.75 }) })),
    { uScale: 2, vScale: 3 },
  );
  hull.push(sponson, mirrorX(sponson));
  // sponson armour fins
  const fin = box(1.2, 6, 14, [33.5, 0, 2], [0, 0, 0.15]);
  dark.push(fin, mirrorX(fin));

  // ---- Prow: reactor aperture ring --------------------------------------------------------------
  const ring = new THREE.TorusGeometry(3.6, 0.8, 10, 32);
  ring.translate(0, 0, 30.3);
  dark.push(ring);
  dark.push(box(14, 1.4, 3, [0, 4.4, 29]), box(14, 1.4, 3, [0, -4.4, 29]));

  // ---- Turret housings --------------------------------------------------------------------------
  const housing = box(5, 2.6, 6.5, [21, 3.6, 17]);
  dark.push(housing, mirrorX(housing));

  // ---- Missile battery ---------------------------------------------------------------------------
  hull.push(box(11, 3.4, 9, [0, 9.4, 2]));
  for (const x of [-3.2, 0, 3.2]) {
    for (const z of [0.2, 3.8]) {
      const tube = new THREE.CylinderGeometry(0.95, 0.95, 1.4, 12);
      tube.translate(x, 11.6, z);
      dark.push(tube);
      const mouth = new THREE.CircleGeometry(0.72, 12);
      mouth.rotateX(-Math.PI / 2);
      mouth.translate(x, 12.32, z);
      glow.push(mouth);
    }
  }

  // ---- Ventral siege cannon -----------------------------------------------------------------------
  dark.push(box(7, 3.4, 12, [0, -8.4, 12]));
  dark.push(cylinderZ(1.0, 1.3, 13, 16, [0, -8.4, 24.5]));
  dark.push(cylinderZ(1.7, 1.7, 1.4, 16, [0, -8.4, 31]));
  for (let i = 0; i < 4; i++) dark.push(cylinderZ(1.5, 1.5, 0.4, 16, [0, -8.4, 20 + i * 2]));

  // ---- Command tower ----------------------------------------------------------------------------------
  hull.push(box(9, 4.5, 11, [0, 9.5, -30]));
  hull.push(box(6, 3.2, 6.5, [0, 13.2, -32]));
  dark.push(box(3, 2, 3, [0, 15.6, -33]));
  glow.push(box(5.4, 0.35, 0.06, [0, 13.4, -28.72]));
  for (const x of [-1.6, 1.6]) {
    const ant = new THREE.CylinderGeometry(0.08, 0.16, 7, 6);
    ant.translate(x, 19.5, -33.5);
    dark.push(ant);
  }

  // ---- Engine block ---------------------------------------------------------------------------------
  dark.push(box(22, 9, 4, [0, 0, -50]));
  const engineDefs = [];
  for (const x of [-7, 0, 7]) {
    for (const y of [-2.3, 2.3]) {
      const n = nozzle(1.8, 2.5, 3, 0.25, 20);
      n.rotateY(Math.PI);
      n.translate(x, y, -51.8);
      dark.push(n);
      const disc = new THREE.CircleGeometry(1.75, 20);
      disc.rotateY(Math.PI);
      disc.translate(x, y, -51.9);
      glow.push(disc);
      engineDefs.push({ x, y, z: -52.2 });
    }
  }

  // ---- Greebles: ribs, trenches, blocks ------------------------------------------------------------------
  for (let z = -42; z <= 18; z += 6) {
    const s = hullTopAt(z);
    dark.push(box(s.w * 1.1, 0.5, 0.8, [0, s.top + 0.15, z]));
  }
  for (const side of [1, -1]) {
    dark.push(box(0.6, 1.2, 60, [side * 15.6, 0.5, -15]));
    dark.push(box(0.6, 0.6, 55, [side * 15.2, -3.2, -15]));
  }
  for (let i = 0; i < 150; i++) {
    const z = -46 + rng() * 64;
    const s = hullTopAt(z);
    const onTop = rng() < 0.7;
    const w = 0.6 + rng() * 2.6;
    const h = 0.3 + rng() * 1.4;
    const d = 0.6 + rng() * 3.4;
    if (onTop) {
      const x = (rng() * 2 - 1) * s.w * 0.55;
      if (Math.abs(x) < 6 && z > -3 && z < 8) continue; // keep the missile battery clear
      dark.push(box(w, h, d, [x, s.top + h / 2 - 0.1, z]));
    } else {
      const side = rng() < 0.5 ? -1 : 1;
      const y = (rng() * 2 - 1) * 2.5;
      dark.push(box(h, w, d, [side * (s.w * 0.98 + h / 2 - 0.2), y, z]));
    }
  }
  // sponson details
  for (let i = 0; i < 24; i++) {
    const z = -10 + rng() * 26;
    const x = 18 + rng() * 12;
    const b = box(0.8 + rng() * 2, 0.4 + rng() * 0.8, 0.8 + rng() * 2.5, [x, 3 + rng() * 0.3, z]);
    dark.push(b, mirrorX(b));
  }

  // running lights along the hull edge
  const lightGeo = [];
  for (let z = -44; z <= 26; z += 5) {
    const s = hullTopAt(z);
    for (const side of [1, -1]) {
      const g = new THREE.SphereGeometry(0.28, 6, 4);
      g.translate(side * (s.w + 0.1), s.top * 0.45, z);
      lightGeo.push(g);
    }
  }
  for (const side of [1, -1]) {
    const g = new THREE.SphereGeometry(0.35, 6, 4);
    g.translate(side * 33, 0, 21);
    lightGeo.push(g);
  }

  // ---- Assemble static meshes --------------------------------------------------------------------------
  const crease = 0.6;
  root.add(new THREE.Mesh(mergeParts(hull, crease), mats.bossHull));
  root.add(new THREE.Mesh(mergeParts(dark, crease), mats.bossDark));
  root.add(new THREE.Mesh(mergeParts(glow), mats.bossGlow));
  const runningLightsMaterial = mats.bossGlow.clone();
  root.add(new THREE.Mesh(mergeParts(lightGeo), runningLightsMaterial));

  // ---- Turrets (tracking) -----------------------------------------------------------------------------------
  const turretHead = mergeParts(
    [box(3.4, 1.8, 4, [0, 0, 0]), cylinderZ(0.32, 0.4, 6, 10, [0.8, 0.2, 4.4]), cylinderZ(0.32, 0.4, 6, 10, [-0.8, 0.2, 4.4])],
    0.6,
  );
  const turrets = [];
  for (const side of [-1, 1]) {
    const group = new THREE.Group();
    group.position.set(21 * side, 5.7, 16);
    group.add(new THREE.Mesh(turretHead, mats.bossDark));
    const muzzles = [new THREE.Object3D(), new THREE.Object3D()];
    muzzles[0].position.set(0.8, 0.2, 7.6);
    muzzles[1].position.set(-0.8, 0.2, 7.6);
    group.add(...muzzles);
    root.add(group);
    turrets.push({ group, muzzles, side });
  }

  // ---- Reactor core + armoured doors ---------------------------------------------------------------------
  const coreDoors = [];
  const doorGeo = mergeParts([box(3.7, 3.7, 1.3, [0, 0, 0])], 0.6);
  for (const [sx, sy] of [
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ]) {
    const door = new THREE.Mesh(doorGeo, mats.bossDark);
    door.position.set(sx * 1.86, sy * 1.86, 30.9);
    door.userData.closed = door.position.clone();
    door.userData.open = new THREE.Vector3(sx * 4.6, sy * 4.6, 30.4);
    root.add(door);
    coreDoors.push(door);
  }

  // ---- Weak points -------------------------------------------------------------------------------------------
  const wpGeo = new THREE.SphereGeometry(1, 24, 16);
  const weakPoints = [];
  const addWeakPoint = (key, label, visualPos, radius, collisionCenter, collisionRadius, phase, hp) => {
    const material = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 1.2, 0.3), toneMapped: false });
    const mesh = new THREE.Mesh(wpGeo, material);
    mesh.position.set(...visualPos);
    mesh.scale.setScalar(radius);
    root.add(mesh);
    const shieldMaterial = createShieldMaterial(new THREE.Color(0.6, 1.1, 3.0));
    const shield = new THREE.Mesh(wpGeo, shieldMaterial);
    shield.position.set(...collisionCenter);
    shield.scale.setScalar(collisionRadius * 1.05);
    shield.renderOrder = 5;
    root.add(shield);
    const charred = new THREE.Mesh(wpGeo, mats.enemyDark);
    charred.position.copy(mesh.position);
    charred.scale.setScalar(radius * 0.9);
    charred.visible = false;
    root.add(charred);
    const center = new THREE.Object3D();
    center.position.set(...collisionCenter);
    root.add(center);
    weakPoints.push({ key, label, mesh, material, shield, shieldMaterial, charred, center, radius: collisionRadius, phase, hp, maxHp: hp });
  };
  addWeakPoint('turretL', 'TURRET BATTERY L', [-21, 3.6, 20.4], 1.5, [-21, 4.2, 18], 3.4, 1, 360);
  addWeakPoint('turretR', 'TURRET BATTERY R', [21, 3.6, 20.4], 1.5, [21, 4.2, 18], 3.4, 1, 360);
  addWeakPoint('missiles', 'MISSILE BATTERY', [0, 9.4, 6.65], 1.6, [0, 9.8, 5.5], 3.4, 2, 420);
  addWeakPoint('cannon', 'SIEGE CANNON', [0, -6.4, 18.3], 1.5, [0, -7.4, 18.6], 3.2, 2, 420);
  addWeakPoint('core', 'REACTOR CORE', [0, 0, 30.0], 2.5, [0, 0, 30.6], 3.8, 3, 820);

  // ---- Muzzles -------------------------------------------------------------------------------------------------
  const missileMuzzles = [];
  for (const x of [-3.2, 0, 3.2]) {
    const o = new THREE.Object3D();
    o.position.set(x, 12.6, 2);
    root.add(o);
    missileMuzzles.push(o);
  }
  const cannonMuzzle = new THREE.Object3D();
  cannonMuzzle.position.set(0, -8.4, 32.5);
  root.add(cannonMuzzle);
  const coreMuzzle = new THREE.Object3D();
  coreMuzzle.position.set(0, 0, 33);
  root.add(coreMuzzle);
  const prowMuzzles = [-5, 5].map((x) => {
    const o = new THREE.Object3D();
    o.position.set(x, 0, 31.5);
    root.add(o);
    return o;
  });

  // ---- Engine flames (pointing backwards, -Z) -------------------------------------------------------------------
  const flameGeo = createFlameGeometry();
  const flameOuter = createFlameMaterial(new THREE.Color(5, 2, 0.8), new THREE.Color(2.4, 0.3, 0.1), 1);
  const flames = engineDefs.map((e) => {
    const f = new THREE.Mesh(flameGeo, flameOuter);
    f.position.set(e.x, e.y, e.z);
    f.rotation.y = Math.PI;
    f.scale.set(1.9, 1.9, 9);
    root.add(f);
    return f;
  });

  // ---- Collision volumes for the armoured hull (absorb player fire) --------------------------------------------
  const hullColliders = [];
  for (const [x, y, z, r] of [
    [0, 0, 26, 6],
    [0, 0, 16, 8],
    [-8, 0, 10, 7],
    [8, 0, 10, 7],
    [0, 0, 2, 8.5],
    [-9, 0, -6, 7.5],
    [9, 0, -6, 7.5],
    [0, 2, -18, 9],
    [0, 9, -30, 6],
    [-24, 0, 16, 4.5],
    [24, 0, 16, 4.5],
    [-24, 0, 6, 4.5],
    [24, 0, 6, 4.5],
    [-24, 0, -4, 4.5],
    [24, 0, -4, 4.5],
  ]) {
    const o = new THREE.Object3D();
    o.position.set(x, y, z);
    root.add(o);
    hullColliders.push({ object: o, radius: r });
  }

  // points on the hull surface for explosion chains / lightning arcs
  const hullPoints = [];
  for (let i = 0; i < 40; i++) {
    const z = -46 + rng() * 74;
    const s = hullTopAt(z);
    const side = rng() < 0.5 ? -1 : 1;
    const top = rng() < 0.5;
    hullPoints.push(new THREE.Vector3(top ? (rng() * 2 - 1) * s.w * 0.6 : side * s.w, top ? s.top : (rng() * 2 - 1) * s.top, z));
  }
  for (let i = 0; i < 10; i++) {
    hullPoints.push(new THREE.Vector3((rng() < 0.5 ? -1 : 1) * (17 + rng() * 15), (rng() * 2 - 1) * 2.5, -10 + rng() * 30));
  }

  return {
    root,
    weakPoints,
    turrets,
    coreDoors,
    missileMuzzles,
    cannonMuzzle,
    coreMuzzle,
    prowMuzzles,
    flames,
    flameMaterial: flameOuter,
    runningLightsMaterial,
    hullColliders,
    hullPoints,
  };
}
