/**
 * Materials
 * ---------------------------------------------------------------------------
 * Central material library. Materials are created once and shared by every
 * mesh that uses them (geometry/material reuse keeps GPU memory and shader
 * program count low).
 *
 * Physically based (metalness/roughness) materials are used for hulls; they
 * read the level's pre-filtered environment map for reflections. Emissive
 * parts use MeshBasicMaterial with HDR colour values (> 1.0) so the bloom
 * pass makes them glow.
 */
import * as THREE from 'three';
import {
  createHullTextures,
  createRockTextures,
  createGlowTexture,
  createFlareTexture,
  createWindowTexture,
  createSolarPanelTexture,
} from '../utils/TextureFactory.js';

const hdr = (r, g, b) => new THREE.Color(r, g, b);

export function createMaterials(preset, maxAnisotropy = 8) {
  const size = preset.textureSize;
  const player = createHullTextures({ size, seed: 7, palette: 'player' });
  const enemy = createHullTextures({ size: Math.min(size, 512), seed: 21, palette: 'enemy' });
  const boss = createHullTextures({ size, seed: 33, palette: 'boss' });
  const rock = createRockTextures({ size: 512, seed: 11 });
  const windows = createWindowTexture({ size: 512, seed: 5, warm: false });
  const stationWindows = createWindowTexture({ size: 512, seed: 9, warm: true });
  const glowTexture = createGlowTexture(128);
  const flareTexture = createFlareTexture(128);
  const solar = createSolarPanelTexture(256);

  const all = [player, enemy, boss, rock];
  for (const set of all) for (const key in set) set[key].anisotropy = Math.min(8, maxAnisotropy);
  boss.map.repeat.set(3, 3);
  boss.normalMap.repeat.set(3, 3);
  boss.roughnessMap.repeat.set(3, 3);
  windows.repeat.set(3, 3);

  const m = {
    textures: { player, enemy, boss, rock, windows, stationWindows, glowTexture, flareTexture, solar },

    // --- Player ---------------------------------------------------------------
    playerHull: new THREE.MeshStandardMaterial({
      name: 'playerHull',
      color: 0xdfe4ea,
      map: player.map,
      normalMap: player.normalMap,
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughnessMap: player.roughnessMap,
      roughness: 0.9,
      metalness: 0.8,
      envMapIntensity: 1.15,
    }),
    playerDark: new THREE.MeshStandardMaterial({
      name: 'playerDark',
      color: 0x5d646e,
      map: player.map,
      normalMap: player.normalMap,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: player.roughnessMap,
      roughness: 0.8,
      metalness: 0.88,
      envMapIntensity: 1.0,
    }),
    playerTrim: new THREE.MeshStandardMaterial({
      name: 'playerTrim',
      color: 0x30353c,
      roughness: 0.42,
      metalness: 0.8,
      envMapIntensity: 0.9,
    }),
    glass: new THREE.MeshPhysicalMaterial({
      name: 'cockpitGlass',
      color: 0x0d1c2b,
      metalness: 0.15,
      roughness: 0.04,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      emissive: 0x0a2c48,
      emissiveIntensity: 0.9,
      envMapIntensity: 2.2,
      transparent: true,
      opacity: 0.8,
    }),
    engineGlow: new THREE.MeshBasicMaterial({ name: 'engineGlow', color: hdr(0.6, 1.8, 5.5), toneMapped: false }),
    strip: new THREE.MeshBasicMaterial({ name: 'strip', color: hdr(0.25, 1.2, 3.2), toneMapped: false }),
    navRed: new THREE.MeshBasicMaterial({ color: hdr(6, 0.25, 0.2), toneMapped: false }),
    navGreen: new THREE.MeshBasicMaterial({ color: hdr(0.25, 5, 0.8), toneMapped: false }),
    navWhite: new THREE.MeshBasicMaterial({ color: hdr(4, 4, 4.5), toneMapped: false }),

    // --- Hostiles -------------------------------------------------------------
    enemyHull: new THREE.MeshStandardMaterial({
      name: 'enemyHull',
      color: 0xbfaaa4,
      map: enemy.map,
      normalMap: enemy.normalMap,
      roughnessMap: enemy.roughnessMap,
      roughness: 0.85,
      metalness: 0.78,
      envMapIntensity: 1.0,
    }),
    enemyDark: new THREE.MeshStandardMaterial({
      name: 'enemyDark',
      color: 0x3a3234,
      normalMap: enemy.normalMap,
      roughness: 0.5,
      metalness: 0.85,
      envMapIntensity: 0.9,
    }),
    enemyGlow: new THREE.MeshBasicMaterial({ name: 'enemyGlow', color: hdr(6, 0.5, 0.3), toneMapped: false }),
    enemyEngine: new THREE.MeshBasicMaterial({ name: 'enemyEngine', color: hdr(5.5, 1.6, 0.45), toneMapped: false }),

    // --- Boss ---------------------------------------------------------------------
    bossHull: new THREE.MeshStandardMaterial({
      name: 'bossHull',
      color: 0xa4a4ac,
      map: boss.map,
      normalMap: boss.normalMap,
      roughnessMap: boss.roughnessMap,
      roughness: 0.9,
      metalness: 0.75,
      emissiveMap: windows,
      emissive: 0xffffff,
      emissiveIntensity: 1.6,
      envMapIntensity: 1.0,
    }),
    bossDark: new THREE.MeshStandardMaterial({
      name: 'bossDark',
      color: 0x3c3c44,
      map: boss.map,
      normalMap: boss.normalMap,
      roughness: 0.6,
      metalness: 0.85,
      envMapIntensity: 0.9,
    }),
    bossGlow: new THREE.MeshBasicMaterial({ name: 'bossGlow', color: hdr(6, 0.7, 0.35), toneMapped: false }),

    // --- Environment ----------------------------------------------------------------
    debris: new THREE.MeshStandardMaterial({
      name: 'debris',
      color: 0x9da3ab,
      map: player.map,
      normalMap: player.normalMap,
      roughnessMap: player.roughnessMap,
      roughness: 0.95,
      metalness: 0.75,
      envMapIntensity: 0.8,
    }),
    station: new THREE.MeshStandardMaterial({
      name: 'station',
      color: 0x9a9ea6,
      map: player.map,
      normalMap: player.normalMap,
      roughnessMap: player.roughnessMap,
      emissiveMap: stationWindows,
      emissive: 0xffffff,
      emissiveIntensity: 1.2,
      roughness: 0.9,
      metalness: 0.7,
      fog: false,
    }),
    solar: new THREE.MeshStandardMaterial({
      name: 'solarPanels',
      map: solar,
      roughness: 0.25,
      metalness: 0.6,
      side: THREE.DoubleSide,
      fog: false,
    }),
    rock: new THREE.MeshStandardMaterial({
      name: 'asteroid',
      color: 0xffffff,
      vertexColors: true,
      map: rock.map,
      normalMap: rock.normalMap,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughness: 0.92,
      metalness: 0.05,
      envMapIntensity: 0.6,
    }),
    rockFar: new THREE.MeshStandardMaterial({
      name: 'asteroidFar',
      color: 0x8a8580,
      roughness: 1,
      metalness: 0,
      flatShading: true,
      fog: false,
    }),
  };
  return m;
}

/** Additive sprite material used for glows, nav lights and muzzle flashes. */
export function glowSpriteMaterial(texture, color) {
  return new THREE.SpriteMaterial({
    map: texture,
    color,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
}

/**
 * Engine flame shader: an open cone whose colour runs from a white-hot core
 * at the nozzle to transparent at the tip, with time-based flicker and a
 * view-dependent (Fresnel-like) falloff so the edges look soft.
 */
export function createFlameMaterial(core, outer, intensity = 1) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: intensity },
      uCore: { value: core },
      uOuter: { value: outer },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying float vT;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vT = position.z;
        vec3 p = position;
        float wobble = sin(uTime * 47.0 + p.z * 11.0) * 0.06 * p.z;
        p.xy *= 1.0 + wobble;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vV = -mv.xyz;
        vN = normalMatrix * normal;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uCore;
      uniform vec3 uOuter;
      varying float vT;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float facing = abs(dot(normalize(vN), normalize(vV)));
        float flick = 0.86 + 0.14 * sin(uTime * 63.0 + vT * 19.0);
        vec3 col = mix(uCore, uOuter, smoothstep(0.0, 0.55, vT));
        float a = pow(1.0 - vT, 1.6) * pow(facing, 1.4) * flick * uIntensity;
        gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

/** Unit cone along +Z (base at z=0, tip at z=1) shared by all engine flames. */
export function createFlameGeometry() {
  const g = new THREE.ConeGeometry(1, 1, 20, 6, true);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, 0.5);
  return g;
}

/** Hexagonal energy-shield shader shared by locked weak points. */
export function createShieldMaterial(color) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: color },
      uStrength: { value: 1 },
      uHitTime: { value: -10 },
      uHitPos: { value: new THREE.Vector3(0, 0, 1) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vPosL;
      varying vec3 vNormalV;
      varying vec3 vViewV;
      void main() {
        vPosL = normalize(position);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uStrength;
      uniform float uHitTime;
      uniform vec3 uHitPos;
      varying vec3 vPosL;
      varying vec3 vNormalV;
      varying vec3 vViewV;
      // distance to the nearest hexagon edge in a hex grid
      float hexEdge(vec2 p) {
        p.x *= 1.1547;
        p.y += mod(floor(p.x), 2.0) * 0.5;
        p = abs(fract(p) - 0.5);
        return abs(max(p.x * 1.5 + p.y, p.y * 2.0) - 1.0);
      }
      void main() {
        float fres = pow(1.0 - abs(dot(vNormalV, vViewV)), 2.2);
        vec2 uv = vec2(atan(vPosL.z, vPosL.x) * 3.0, acos(clamp(vPosL.y, -1.0, 1.0)) * 6.0);
        float hex = smoothstep(0.1, 0.0, hexEdge(uv));
        float scan = 0.5 + 0.5 * sin(vPosL.y * 18.0 - uTime * 5.0);
        float age = uTime - uHitTime;
        float d = distance(vPosL, normalize(uHitPos));
        float ripple = smoothstep(0.18, 0.0, abs(d - age * 2.6)) * exp(-age * 3.5);
        float a = (fres * 0.9 + hex * (0.18 + fres * 0.5) + scan * 0.04) * uStrength + ripple * 1.2;
        gl_FragColor = vec4(uColor * (1.0 + ripple * 3.0), clamp(a, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

