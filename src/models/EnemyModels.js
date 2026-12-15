/**
 * EnemyModels
 * ---------------------------------------------------------------------------
 * Procedural hostile spacecraft with a predatory, asymmetric-feeling design
 * language that contrasts with the player's clean military lines:
 *
 *   SCOUT   "Wasp"    – small insectoid pod with forward mandible prongs.
 *   FIGHTER "Raptor"  – flat arrowhead with forward-swept wings and wing-tip guns.
 *   GUNSHIP "Bastion" – heavily armoured brick with side cannon pods, a
 *                       tracking dorsal turret and triple engines.
 *
 * Geometry for each type is generated once and cached; every pooled enemy of
 * that type shares it (only the hull material is cloned per instance so hits
 * can flash individually). Models are built nose-forward along -Z and then
 * turned to face +Z, towards the player.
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
  mergeParts,
} from '../utils/GeometryUtils.js';
import { createFlameMaterial, createFlameGeometry, glowSpriteMaterial } from './Materials.js';

const cache = new Map();
let flameGeometry = null;
let flameMaterialOuter = null;
let flameMaterialCore = null;

function wing(outline, thickness, { x, y, z, dihedral = 0, uv = 0.35 }) {
  const g = scaleUVs(extrude(outline, thickness, thickness * 0.3), uv);
  g.rotateX(-Math.PI / 2);
  g.rotateZ(dihedral);
  g.translate(x, y, z);
  return g;
}

function buildScout() {
  const hull = [];
  const dark = [];
  const glow = [];
  const pod = [
    [-1.45, 0.03, 0.03, -0.03],
    [-0.95, 0.22, 0.17, -0.15],
    [-0.25, 0.34, 0.26, -0.22],
    [0.45, 0.3, 0.22, -0.2],
    [1.05, 0.17, 0.14, -0.14],
  ];
  hull.push(loft(pod.map(([z, w, t, b]) => ({ z, pts: angularSection(w, t, b, { shoulder: 0.55, topW: 0.35, botW: 0.35 }) })), { vScale: 1 }));
  // mandible prongs curving inwards
  const prong = loft(
    [
      [-1.75, 0.3, 0.012],
      [-1.4, 0.4, 0.05],
      [-0.6, 0.5, 0.08],
      [0.3, 0.38, 0.1],
    ].map(([z, cx, w]) => ({ z, cx, cy: -0.02, pts: angularSection(w, w * 0.8, -w * 0.8, { shoulder: 0.5 }) })),
    { vScale: 0.6 },
  );
  dark.push(prong, mirrorX(prong));
  const blade = wing(
    [
      [0, 0.35],
      [1.3, -0.55],
      [1.5, -0.95],
      [0.9, -0.78],
      [0, -0.65],
    ],
    0.05,
    { x: 0.22, y: 0.02, z: 0.3, dihedral: 0.28 },
  );
  hull.push(blade, mirrorX(blade));
  dark.push(nozzle(0.13, 0.18, 0.3, 0.025, 14).translate(0, 0, 1.0));
  dark.push(box(0.5, 0.06, 0.4, [0, 0.24, 0.1]));
  // red sensor eye and side slits
  const eye = new THREE.SphereGeometry(0.09, 12, 8);
  eye.translate(0, 0.14, -0.95);
  glow.push(eye);
  const slit = box(0.012, 0.03, 0.5, [0.335, 0.04, -0.2]);
  glow.push(slit, mirrorX(slit));
  return {
    parts: { hull, dark, glow },
    engines: [{ x: 0, y: 0, z: 1.03, r: 0.13, length: 1.1 }],
    muzzles: [
      [0.3, -0.02, -1.85],
      [-0.3, -0.02, -1.85],
    ],
    lights: [
      [1.45, 0.38, 0.95],
      [-1.45, 0.38, 0.95],
    ],
    radius: 1.5,
  };
}

function buildFighter() {
  const hull = [];
  const dark = [];
  const glow = [];
  const body = [
    [-2.25, 0.03, 0.02, -0.02],
    [-1.6, 0.3, 0.14, -0.12],
    [-0.6, 0.6, 0.24, -0.2],
    [0.5, 0.75, 0.27, -0.22],
    [1.4, 0.62, 0.22, -0.2],
    [1.9, 0.42, 0.16, -0.16],
  ];
  hull.push(loft(body.map(([z, w, t, b]) => ({ z, pts: angularSection(w, t, b, { shoulder: 0.2, topW: 0.4, botW: 0.5, lowW: 0.95 }) })), { vScale: 1.4 }));
  // forward-swept wings
  const w = wing(
    [
      [0, 0.0],
      [1.9, 0.6],
      [2.05, 0.2],
      [1.5, -0.25],
      [0, -1.15],
    ],
    0.08,
    { x: 0.6, y: -0.04, z: 0.95, dihedral: -0.14 },
  );
  hull.push(w, mirrorX(w));
  // wing-tip gun pods
  const tipX = 2.55;
  const tipY = -0.04 - 1.95 * Math.sin(0.14);
  const gun = cylinderZ(0.09, 0.11, 1.5, 10, [tipX, tipY, -0.05]);
  dark.push(gun, mirrorX(gun));
  const barrel = cylinderZ(0.035, 0.04, 0.8, 8, [tipX, tipY, -1.1]);
  dark.push(barrel, mirrorX(barrel));
  // dorsal fin
  const fin = extrude(
    [
      [0, 0],
      [1.1, 0],
      [1.35, 0.55],
      [1.0, 0.55],
    ],
    0.05,
    0.015,
  );
  fin.rotateY(-Math.PI / 2);
  fin.translate(0, 0.24, 0.6);
  dark.push(fin);
  // engine housings and nozzles
  const housing = loft(
    [
      [0.6, 0.16],
      [1.0, 0.24],
      [1.95, 0.24],
    ].map(([z, r]) => ({ z, cx: 0.36, pts: polygonSection(r, r, 8) })),
  );
  dark.push(housing, mirrorX(housing));
  const nz = nozzle(0.17, 0.22, 0.3, 0.025, 14).translate(0.36, 0, 1.92);
  dark.push(nz, mirrorX(nz));
  // canopy slit
  glow.push(box(0.36, 0.035, 0.55, [0, 0.215, -0.95], [-0.12, 0, 0]));
  const vent = box(0.012, 0.03, 0.6, [0.745, 0.06, 0.4]);
  glow.push(vent, mirrorX(vent));
  return {
    parts: { hull, dark, glow },
    engines: [
      { x: 0.36, y: 0, z: 1.95, r: 0.17, length: 1.4 },
      { x: -0.36, y: 0, z: 1.95, r: 0.17, length: 1.4 },
    ],
    muzzles: [
      [tipX, tipY, -1.55],
      [-tipX, tipY, -1.55],
    ],
    lights: [
      [tipX, tipY + 0.12, 0.6],
      [-tipX, tipY + 0.12, 0.6],
    ],
    radius: 2.2,
  };
}

function buildGunship() {
  const hull = [];
  const dark = [];
  const glow = [];
  const body = [
    [-4.6, 0.45, 0.45, -0.45],
    [-3.8, 1.3, 0.9, -0.9],
    [-2.0, 1.8, 1.3, -1.1],
    [1.5, 2.0, 1.4, -1.2],
    [3.5, 1.8, 1.2, -1.1],
    [4.4, 1.4, 1.0, -0.9],
  ];
  hull.push(
    loft(body.map(([z, w, t, b]) => ({ z, pts: angularSection(w, t, b, { shoulder: 0.55, topW: 0.7, botW: 0.7 }) })), { uScale: 2, vScale: 3 }),
  );
  // side cannon pods
  const podDef = [
    [-2.6, 0.3],
    [-2.1, 0.55],
    [1.6, 0.6],
    [2.2, 0.45],
  ];
  const sidePod = loft(podDef.map(([z, r]) => ({ z, cx: 2.75, cy: -0.1, pts: polygonSection(r, r * 0.85, 6) })), { vScale: 1.5 });
  dark.push(sidePod, mirrorX(sidePod));
  const strut = box(0.9, 0.3, 1.8, [2.2, -0.1, 0]);
  dark.push(strut, mirrorX(strut));
  for (const dy of [0.2, -0.38]) {
    const b = cylinderZ(0.09, 0.11, 1.6, 10, [2.75, dy, -3.2]);
    dark.push(b, mirrorX(b));
  }
  // nose cannon
  dark.push(cylinderZ(0.18, 0.24, 2.2, 12, [0, -0.35, -5.2]));
  dark.push(cylinderZ(0.28, 0.28, 0.3, 12, [0, -0.35, -6.2]));
  // armour plates
  for (let i = 0; i < 4; i++) {
    const p = box(0.12, 0.8, 1.3, [1.95, 0.1, -1.6 + i * 1.4], [0, 0, 0.12]);
    dark.push(p, mirrorX(p));
  }
  // bridge tower
  hull.push(box(1.6, 0.8, 2.2, [0, 1.65, 2.2]));
  dark.push(box(1.1, 0.5, 1.4, [0, 2.2, 2.4]));
  glow.push(box(0.9, 0.08, 0.02, [0, 2.2, 1.69]));
  // engine block
  dark.push(box(3.0, 1.6, 0.6, [0, 0, 4.4]));
  for (const x of [-0.95, 0, 0.95]) dark.push(nozzle(0.32, 0.42, 0.45, 0.04, 16).translate(x, 0, 4.6));
  // glowing hull seams and lights
  const seam = box(0.02, 0.05, 5.5, [1.99, 0.5, 0.2]);
  glow.push(seam, mirrorX(seam));
  return {
    parts: { hull, dark, glow },
    engines: [-0.95, 0, 0.95].map((x) => ({ x, y: 0, z: 4.62, r: 0.32, length: 2.4 })),
    muzzles: [
      [2.75, 0.2, -4.05],
      [-2.75, 0.2, -4.05],
      [2.75, -0.38, -4.05],
      [-2.75, -0.38, -4.05],
      [0, -0.35, -6.4],
    ],
    lights: [
      [2.75, 0.62, 1.6],
      [-2.75, 0.62, 1.6],
      [0, 2.5, 3.0],
      [1.3, -1.25, -1.0],
      [-1.3, -1.25, -1.0],
    ],
    turret: { position: [0, 1.4, -1.4] },
    radius: 4.6,
  };
}

const BUILDERS = { scout: buildScout, fighter: buildFighter, gunship: buildGunship };

function getTypeData(type) {
  if (cache.has(type)) return cache.get(type);
  const def = BUILDERS[type]();
  // Keep a few actual wing, hull and pod pieces before merging the live model.
  const fragments = [...def.parts.hull, ...def.parts.dark].slice(0, 7).map(part => {
    const geometry = part.clone();
    geometry.computeBoundingBox();
    const center = geometry.boundingBox.getCenter(new THREE.Vector3());
    geometry.center();
    return { geometry, center };
  });
  const crease = 0.6;
  const data = {
    ...def,
    fragments,
    geometries: {
      hull: mergeParts(def.parts.hull, crease),
      dark: mergeParts(def.parts.dark, crease),
      glow: mergeParts(def.parts.glow),
    },
  };
  // engine glow discs
  const discs = def.engines.map((e) => new THREE.CircleGeometry(e.r * 0.95, 16).translate(e.x, e.y, e.z + 0.01));
  data.geometries.engine = mergeParts(discs);
  if (def.turret) {
    data.geometries.turretBase = mergeParts([new THREE.CylinderGeometry(0.75, 0.9, 0.35, 12)], 0.6);
    data.geometries.turretHead = mergeParts(
      // barrels point along +Z so Object3D.lookAt(target) aims them at the target
      [box(1.1, 0.55, 1.3, [0, 0.4, 0]), cylinderZ(0.07, 0.08, 1.6, 8, [0.24, 0.42, 1.3]), cylinderZ(0.07, 0.08, 1.6, 8, [-0.24, 0.42, 1.3])],
      0.6,
    );
  }
  delete data.parts;
  cache.set(type, data);
  return data;
}

/**
 * Builds a renderable enemy instance.
 * @returns {{root: THREE.Group, hullMaterial: THREE.Material, muzzles: THREE.Object3D[], flames: object[], turret: THREE.Object3D|null, radius: number}}
 */
export function createEnemyModel(type, mats) {
  const data = getTypeData(type);
  if (!flameGeometry) {
    flameGeometry = createFlameGeometry();
    flameMaterialOuter = createFlameMaterial(new THREE.Color(5, 2.2, 0.8), new THREE.Color(2.6, 0.35, 0.1), 1);
    flameMaterialCore = createFlameMaterial(new THREE.Color(6, 5, 3.5), new THREE.Color(4, 1.4, 0.4), 1.1);
  }
  const root = new THREE.Group();
  root.name = `enemy-${type}`;
  const model = new THREE.Group();
  model.rotation.y = Math.PI; // face +Z (towards the player)
  root.add(model);

  const hullMaterial = mats.enemyHull.clone();
  hullMaterial.emissive = new THREE.Color(0, 0, 0);
  model.add(new THREE.Mesh(data.geometries.hull, hullMaterial));
  model.add(new THREE.Mesh(data.geometries.dark, mats.enemyDark));
  model.add(new THREE.Mesh(data.geometries.glow, mats.enemyGlow));
  model.add(new THREE.Mesh(data.geometries.engine, mats.enemyEngine));

  const muzzles = data.muzzles.map((p) => {
    const o = new THREE.Object3D();
    o.position.set(...p);
    model.add(o);
    return o;
  });

  const flames = data.engines.map((e) => {
    const outer = new THREE.Mesh(flameGeometry, flameMaterialOuter);
    outer.position.set(e.x, e.y, e.z + 0.02);
    outer.scale.set(e.r * 1.1, e.r * 1.1, e.length);
    const core = new THREE.Mesh(flameGeometry, flameMaterialCore);
    core.position.copy(outer.position);
    core.scale.set(e.r * 0.55, e.r * 0.55, e.length * 0.6);
    model.add(outer, core);
    return { outer, core, r: e.r, length: e.length };
  });

  const lights = data.lights.map((p, i) => {
    const s = new THREE.Sprite(glowSpriteMaterial(mats.textures.glowTexture, new THREE.Color(4, 0.3, 0.2)));
    s.position.set(...p);
    s.scale.setScalar(type === 'gunship' ? 0.9 : 0.5);
    s.userData.phase = i * 0.7;
    model.add(s);
    return s;
  });

  let turret = null;
  if (data.turret) {
    const base = new THREE.Mesh(data.geometries.turretBase, mats.enemyDark);
    base.position.set(...data.turret.position);
    model.add(base);
    turret = new THREE.Group();
    turret.position.set(...data.turret.position);
    turret.add(new THREE.Mesh(data.geometries.turretHead, hullMaterial));
    model.add(turret);
  }

  return { root, model, hullMaterial, muzzles, flames, lights, turret, radius: data.radius, fragments: data.fragments };
}

/** Flame materials are shared; their time uniform is advanced once per frame. */
export function updateEnemyFlames(time) {
  if (!flameMaterialOuter) return;
  flameMaterialOuter.uniforms.uTime.value = time;
  flameMaterialCore.uniforms.uTime.value = time;
}

/** Cached geometry used for distant background ships. */
export function getEnemyGeometry(type) {
  return getTypeData(type).geometries;
}
