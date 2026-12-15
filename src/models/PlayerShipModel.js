/**
 * PlayerShipModel — "VX-07 Vanguard" heavy interceptor
 * ---------------------------------------------------------------------------
 * A fully procedural, original spacecraft assembled from custom geometry:
 *
 *   - Fuselage: lofted through nine faceted cross-sections (nose -> tail).
 *   - Dorsal spine and side intakes: additional lofts.
 *   - Cockpit canopy: lofted glass bubble with framed arches and a pilot.
 *   - Swept wings, armour plates, flaps and canted tail fins: extruded 2D
 *     outlines with bevelled edges.
 *   - Twin main engines + two auxiliary thrusters: lathed bell nozzles,
 *     HDR glow discs and animated flame cones.
 *   - Wing-mounted laser cannons with recoiling barrels and muzzle flashes.
 *   - Navigation lights, strobes, light strips, antennae, sensor dome,
 *     missile pylons and other greebles.
 *
 * All parts that share a material are merged into a single geometry, so the
 * whole ship is rendered with roughly a dozen draw calls.
 * The ship faces -Z (forward), +Y is up.
 */
import * as THREE from 'three';
import {
  loft,
  angularSection,
  polygonSection,
  box,
  cylinderZ,
  nozzle,
  extrude,
  scaleUVs,
  mirrorX,
  transform,
  mergeParts,
} from '../utils/GeometryUtils.js';
import { glowSpriteMaterial, createFlameMaterial, createFlameGeometry } from './Materials.js';

// z, half width, top, bottom, vertical centre offset
const FUSELAGE = [
  [-3.05, 0.03, 0.025, -0.02, -0.03],
  [-2.65, 0.19, 0.11, -0.1, -0.03],
  [-2.1, 0.32, 0.2, -0.16, -0.02],
  [-1.4, 0.45, 0.29, -0.22, 0.0],
  [-0.7, 0.56, 0.34, -0.26, 0.02],
  [0.1, 0.63, 0.35, -0.29, 0.02],
  [0.9, 0.62, 0.33, -0.3, 0.01],
  [1.6, 0.55, 0.29, -0.28, 0.0],
  [2.05, 0.46, 0.25, -0.24, 0.0],
];

/** Height of the fuselage's flat top deck at position z (linear interpolation). */
function topAt(z) {
  for (let i = 0; i < FUSELAGE.length - 1; i++) {
    const a = FUSELAGE[i];
    const b = FUSELAGE[i + 1];
    if (z >= a[0] && z <= b[0]) {
      const t = (z - a[0]) / (b[0] - a[0]);
      return a[2] + a[4] + (b[2] + b[4] - a[2] - a[4]) * t;
    }
  }
  return FUSELAGE[FUSELAGE.length - 1][2];
}

/** Canopy cross-section: a rounded arch over the deck, closed underneath. */
function canopySection(w, h) {
  return [
    [w, 0],
    [w * 0.86, h * 0.56],
    [w * 0.52, h * 0.92],
    [0, h],
    [-w * 0.52, h * 0.92],
    [-w * 0.86, h * 0.56],
    [-w, 0],
    [0, -0.05],
  ];
}

/** Wing parts are built for the right side then mirrored. */
function wingTransform(g) {
  g.rotateX(-Math.PI / 2); // outline (x, y) -> (x, 0, -y); thickness along Y
  g.rotateZ(-0.08); // slight anhedral
  g.translate(0.5, -0.06, 0.55);
  return g;
}

export function buildPlayerShip(mats, id, ship) {
  const root = new THREE.Group();
  root.name = ship.name;

  const hull = [];
  const dark = [];
  const trim = [];
  const glowParts = [];
  const strips = [];

  // ---- Fuselage ------------------------------------------------------------------------
  hull.push(
    loft(
      FUSELAGE.map(([z, w, t, b, cy]) => ({ z, cy, pts: angularSection(w, t, b, { shoulder: 0.3, topW: 0.5 }) })),
      { uScale: 1, vScale: 2 },
    ),
  );

  // Dorsal spine
  const spine = [
    [-0.55, 0.03, 0.015],
    [-0.15, 0.15, 0.09],
    [0.8, 0.19, 0.12],
    [1.55, 0.17, 0.11],
    [2.02, 0.11, 0.05],
  ];
  dark.push(loft(spine.map(([z, w, h]) => ({ z, cy: topAt(z) - 0.01, pts: angularSection(w, h, -0.03, { shoulder: 0.2 }) })), { vScale: 0.6 }));

  // Side intakes (wedge housings with black openings)
  const intake = loft(
    [
      [-0.66, 0.06, 0.1],
      [-0.4, 0.13, 0.15],
      [0.45, 0.13, 0.15],
      [0.75, 0.05, 0.08],
    ].map(([z, w, h]) => ({ z, cx: 0.7, cy: -0.05, pts: angularSection(w, h, -h, { shoulder: 0.4, topW: 0.7, botW: 0.7 }) })),
    { vScale: 0.5 },
  );
  hull.push(intake, mirrorX(intake));
  const intakeMouth = box(0.2, 0.22, 0.04, [0.7, -0.05, -0.41]);
  trim.push(intakeMouth, mirrorX(intakeMouth));

  // ---- Cockpit -------------------------------------------------------------------------
  const canopyDef = [
    [-1.85, 0.03, 0.02],
    [-1.55, 0.17, 0.11],
    [-1.15, 0.24, 0.19],
    [-0.7, 0.26, 0.21],
    [-0.3, 0.22, 0.13],
    [-0.05, 0.1, 0.04],
  ];
  const canopyGeo = mergeParts(
    [loft(canopyDef.map(([z, w, h]) => ({ z, cy: topAt(z) - 0.015, pts: canopySection(w, h) })))],
    0.9,
  );
  const canopy = new THREE.Mesh(canopyGeo, mats.glass);
  canopy.renderOrder = 2;

  // canopy frame arches, pilot seat and helmet: a separate mesh so the
  // cockpit camera can hide them (they would block the pilot's own view)
  const cockpitParts = [];
  for (const [z, w, h] of [
    [-1.15, 0.245, 0.195],
    [-0.62, 0.262, 0.205],
  ]) {
    const arch = new THREE.TorusGeometry(1, 0.12, 6, 14, Math.PI);
    transform(arch, [0, topAt(z) - 0.015, z], [0, 0, 0], [w, h, 0.25]);
    cockpitParts.push(arch);
  }
  cockpitParts.push(box(0.2, 0.22, 0.08, [0, topAt(-0.8) + 0.08, -0.72]));
  const helmet = new THREE.SphereGeometry(0.075, 12, 8);
  helmet.translate(0, topAt(-0.9) + 0.12, -0.88);
  cockpitParts.push(helmet);

  // ---- Wings ---------------------------------------------------------------------------------
  const wingOutline = {
    phantom: [
      [0, 1.12], [0.85, 0.32], [1.95, -0.49], [2.32, -1.52],
      [1.76, -0.94], [1.4, -0.98], [0.7, -1.3], [0, -1.4],
    ],
    vanguard: [
      [0, 1.6], [1.42, 0.78], [2.18, 0.24], [2.18, -1.08],
      [1.45, -1.08], [1.45, -1.45], [0, -1.45],
    ],
    eclipse: [
      [0, 0.75], [0.95, 0.2], [2.05, -0.5], [2.22, -0.56],
      [2.3, -1.02], [1.4, -0.98], [0.7, -1.3], [0, -1.4],
    ],
  }[id];
  const wing = wingTransform(scaleUVs(extrude(wingOutline, 0.07, 0.025), 0.35));
  hull.push(wing, mirrorX(wing));
  if (id === 'vanguard') {
    const armor = box(0.54, 0.35, 2.35, [1.92, -0.09, 0.76]);
    const rail = box(0.12, 0.04, 2.05, [1.92, 0.1, 0.76]);
    hull.push(armor, mirrorX(armor));
    trim.push(rail, mirrorX(rail));
  } else if (id === 'phantom') {
    const canard = wingTransform(extrude([[0, 1.8], [1.15, 0.56], [0, 0.94]], 0.05, 0.01));
    hull.push(canard, mirrorX(canard));
  }

  const plateOutline = [
    [0.25, 0.42],
    [0.95, 0.0],
    [1.85, -0.55],
    [1.25, -0.82],
    [0.25, -0.92],
  ];
  const plate = extrude(plateOutline, 0.03, 0.01);
  scaleUVs(plate, 0.35);
  plate.translate(0, 0, 0.05); // sits on the wing's upper surface
  const plateW = wingTransform(plate);
  dark.push(plateW, mirrorX(plateW));

  const flapOutline = [
    [0.72, -1.22],
    [1.38, -0.92],
    [1.4, -1.0],
    [0.74, -1.3],
  ];
  const flap = wingTransform(extrude(flapOutline, 0.05, 0.008));
  trim.push(flap, mirrorX(flap));

  // wing-tip pods
  const tipY = -0.06 - 2.27 * Math.sin(0.08);
  const pod = box(0.12, 0.1, 0.66, [2.3, tipY, 1.3]);
  dark.push(pod, mirrorX(pod));

  // ---- Tail fins -------------------------------------------------------------------------------
  const finOutline = [
    [0.0, 0],
    [1.05, 0],
    [1.18, 0.62],
    [0.82, 0.66],
  ];
  const fin = extrude(finOutline, 0.05, 0.015);
  scaleUVs(fin, 0.4);
  fin.rotateY(-Math.PI / 2);
  const cant = id === 'phantom' ? 1.04 : id === 'vanguard' ? 0.1 : 0.38;
  fin.rotateZ(-cant);
  fin.translate(0.34, topAt(1.4) - 0.04, 0.95);
  hull.push(fin, mirrorX(fin));

  // ---- Engines ---------------------------------------------------------------------------------
  const nacelleDef = [
    [0.3, 0.19],
    [0.7, 0.29],
    [1.9, 0.3],
    [2.12, 0.27],
  ];
  const nacelle = loft(nacelleDef.map(([z, r]) => ({ z, cx: 0.42, cy: -0.03, pts: polygonSection(r, r * 0.92, 8) })), { vScale: 0.8 });
  dark.push(nacelle, mirrorX(nacelle));

  const mainNozzle = nozzle(0.17, 0.25, 0.42, 0.03, 20);
  mainNozzle.translate(0.42, -0.03, 2.08);
  trim.push(mainNozzle, mirrorX(mainNozzle));
  const auxNozzle = nozzle(0.065, 0.1, 0.2, 0.02, 14);
  auxNozzle.translate(0.15, 0.17, 2.0);
  trim.push(auxNozzle, mirrorX(auxNozzle));
  dark.push(box(0.5, 0.06, 0.34, [0, -0.22, 1.95]));

  // engine glow discs (HDR emissive)
  const engines = [
    { x: 0.42, y: -0.03, z: 2.12, r: 0.17, main: true },
    { x: -0.42, y: -0.03, z: 2.12, r: 0.17, main: true },
    { x: 0.15, y: 0.17, z: 2.03, r: 0.065, main: false },
    { x: -0.15, y: 0.17, z: 2.03, r: 0.065, main: false },
  ];
  for (const e of engines) {
    const disc = new THREE.CircleGeometry(e.r, 20);
    disc.translate(e.x, e.y, e.z);
    glowParts.push(disc);
  }

  // ---- Weapons ----------------------------------------------------------------------------------
  // Cannon pods hang under the wing, protruding ahead of the swept leading edge.
  const cannonX = 1.38;
  const cannonY = -0.06 - cannonX * Math.sin(0.08) - 0.12;
  const cannonZ = 0.35; // breech position; barrels extend forward from here
  const housing = box(0.17, 0.13, 1.0, [cannonX, cannonY, 0.85]);
  trim.push(housing, mirrorX(housing));
  const pylonA = box(0.05, 0.1, 0.6, [cannonX, cannonY + 0.08, 0.95]);
  dark.push(pylonA, mirrorX(pylonA));

  // missiles under the inner wing
  for (const side of [1, -1]) {
    const mx = 0.92 * side;
    const my = -0.06 - 0.92 * Math.sin(0.08) - 0.16;
    dark.push(box(0.04, 0.09, 0.42, [mx, my + 0.08, 0.75]));
    trim.push(cylinderZ(0.055, 0.055, 0.8, 10, [mx, my, 0.7]));
    trim.push(cylinderZ(0.0, 0.055, 0.16, 10, [mx, my, 0.22]));
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
      dark.push(box(0.012, 0.09, 0.14, [mx + Math.cos(a) * 0.07, my + Math.sin(a) * 0.07, 1.06], [0, 0, a]));
    }
  }

  // ---- Greebles --------------------------------------------------------------------------------------
  // sensor dome under the nose
  const dome = new THREE.SphereGeometry(0.09, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  dome.rotateX(Math.PI);
  dome.translate(0, -0.15, -1.85);
  trim.push(dome);
  // antennae
  trim.push(transform(new THREE.CylinderGeometry(0.008, 0.012, 0.42, 5), [0.09, topAt(1.2) + 0.3, 1.25], [-0.55, 0, 0]));
  trim.push(transform(new THREE.CylinderGeometry(0.006, 0.01, 0.26, 5), [-0.09, topAt(1.4) + 0.22, 1.45], [-0.6, 0, 0]));
  // spine vents
  for (let i = 0; i < 4; i++) {
    const z = 0.2 + i * 0.32;
    const v = box(0.05, 0.03, 0.14, [0.11, topAt(z) + 0.1, z]);
    trim.push(v, mirrorX(v));
  }
  // RCS thruster blocks on the nose
  const rcs = box(0.06, 0.05, 0.12, [0.31, 0.0, -1.75]);
  dark.push(rcs, mirrorX(rcs));
  // belly keel
  dark.push(box(0.08, 0.1, 1.4, [0, -0.34, 0.6]));

  // side light strips (HDR cyan)
  const strip = box(0.012, 0.022, 0.9, [0.634, 0.125, 0.45]);
  strips.push(strip, mirrorX(strip));
  const tailStrip = box(0.3, 0.012, 0.02, [0, topAt(1.9) + 0.005, 1.98]);
  strips.push(tailStrip);

  // ---- Build meshes ---------------------------------------------------------------------------------
  const crease = 0.62;
  const hullMaterial = mats.playerHull.clone();
  hullMaterial.color.setHex(ship.paint);
  const hullGeometry = mergeParts(hull, crease);
  const meshes = [
    new THREE.Mesh(hullGeometry, hullMaterial),
    new THREE.Mesh(mergeParts(dark, crease), mats.playerDark),
    new THREE.Mesh(mergeParts(trim, crease), mats.playerTrim),
    new THREE.Mesh(mergeParts(glowParts), mats.engineGlow),
    new THREE.Mesh(mergeParts(strips), mats.strip),
    canopy,
  ];
  const cockpitMesh = new THREE.Mesh(mergeParts(cockpitParts, crease), mats.playerTrim);
  meshes.push(cockpitMesh);
  for (const m of meshes) root.add(m);

  // hidden in cockpit view: canopy glass, frame arches, seat and helmet
  const pilotHideables = [canopy, cockpitMesh];

  // ---- Cannons (separate groups so the barrels can recoil) ------------------------------------------
  const cannons = [];
  const barrelParts = [];
  barrelParts.push(cylinderZ(0.032, 0.04, 1.3, 10, [0, 0, -0.65]));
  barrelParts.push(cylinderZ(0.058, 0.058, 0.16, 10, [0, 0, -1.26]));
  for (let i = 0; i < 3; i++) barrelParts.push(cylinderZ(0.052, 0.052, 0.035, 10, [0, 0, -0.32 - i * 0.08]));
  const barrelGeo = mergeParts(barrelParts, 0.6);
  const muzzleGlowGeo = new THREE.CircleGeometry(0.03, 10);
  muzzleGlowGeo.rotateY(Math.PI);
  for (const side of [-1, 1]) {
    const group = new THREE.Group();
    group.position.set(cannonX * side, cannonY, cannonZ);
    const barrel = new THREE.Mesh(barrelGeo, mats.playerTrim);
    group.add(barrel);
    const tip = new THREE.Mesh(muzzleGlowGeo, mats.strip);
    tip.position.z = -1.345;
    barrel.add(tip);
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0, -1.45);
    group.add(muzzle);
    const flash = new THREE.Sprite(glowSpriteMaterial(mats.textures.flareTexture, new THREE.Color(0.8, 1.8, 4.5)));
    flash.position.copy(muzzle.position);
    flash.scale.setScalar(0.001);
    flash.visible = false;
    group.add(flash);
    root.add(group);
    cannons.push({ group, barrel, muzzle, flash, recoil: 0, flashTime: 0 });
  }

  // ---- Engine flames ----------------------------------------------------------------------------------
  const flameGeo = createFlameGeometry();
  const outerMat = createFlameMaterial(new THREE.Color(1.2, 2.6, 6.0), new THREE.Color(0.1, 0.35, 2.4), 1);
  const coreMat = createFlameMaterial(new THREE.Color(4.5, 5.0, 6.0), new THREE.Color(0.6, 1.4, 4.0), 1.2);
  const flames = [];
  for (const e of engines) {
    const outer = new THREE.Mesh(flameGeo, outerMat);
    outer.position.set(e.x, e.y, e.z + 0.02);
    const core = new THREE.Mesh(flameGeo, coreMat);
    core.position.copy(outer.position);
    outer.renderOrder = 3;
    core.renderOrder = 4;
    root.add(outer, core);
    flames.push({ outer, core, radius: e.r, main: e.main });
  }

  // ---- Navigation lights ------------------------------------------------------------------------------
  const lightGeo = new THREE.SphereGeometry(0.035, 8, 6);
  const navLights = [];
  const addLight = (pos, mat, color, kind, size) => {
    const bulb = new THREE.Mesh(lightGeo, mat);
    bulb.position.set(...pos);
    root.add(bulb);
    const sprite = new THREE.Sprite(glowSpriteMaterial(mats.textures.glowTexture, color));
    sprite.position.set(...pos);
    sprite.scale.setScalar(size);
    root.add(sprite);
    navLights.push({ bulb, sprite, kind, size });
  };
  addLight([-2.37, tipY, 1.0], mats.navRed, new THREE.Color(4, 0.2, 0.15), 'steady', 0.42);
  addLight([2.37, tipY, 1.0], mats.navGreen, new THREE.Color(0.2, 3.5, 0.6), 'steady', 0.42);
  for (const side of [-1, 1]) {
    const tip = [side * (0.34 + 0.64 * Math.sin(cant)), topAt(1.4) - 0.04 + 0.64 * Math.cos(cant), 1.98];
    addLight(tip, mats.navWhite, new THREE.Color(3, 3, 3.4), 'strobe', 0.55);
  }
  addLight([0, -0.4, 0.4], mats.navRed, new THREE.Color(4, 0.25, 0.2), 'beacon', 0.5);

  // ---- Anchors --------------------------------------------------------------------------------------
  const cockpit = new THREE.Object3D();
  cockpit.position.set(0, topAt(-0.95) + 0.14, -0.95);
  root.add(cockpit);

  const exhausts = engines.filter((e) => e.main).map((e) => new THREE.Vector3(e.x, e.y, e.z + 0.25));

  return {
    root, hullMaterial, hullGeometry, meshes, cannons, flames,
    flameMaterials: [outerMat, coreMat], navLights, cockpit, exhausts, pilotHideables,
  };
}
