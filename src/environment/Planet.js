/**
 * Planet
 * ---------------------------------------------------------------------------
 * Procedural planets rendered entirely in GLSL. The surface colour is
 * computed per-pixel from 3D noise sampled on the sphere's object-space
 * position (so there are no texture seams), then lit with:
 *   - a soft Lambert terminator (day / night boundary),
 *   - Blinn-Phong specular glint on oceans,
 *   - emissive night-side features (city lights / lava),
 *   - a Fresnel rim tinted by the atmosphere.
 * A second, slightly larger back-face sphere with additive blending forms
 * the glowing atmosphere shell. Gas giants can have shadowed rings.
 *
 * Types: 'terran', 'gas', 'lava', 'rock'.
 */
import * as THREE from 'three';
import { SIMPLEX_NOISE } from '../utils/ShaderChunks.js';

const TYPE_DEFINES = { terran: 0, gas: 1, lava: 2, rock: 3 };

const SURFACE_VERTEX = /* glsl */ `
  varying vec3 vObj;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vObj = normalize(position);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPosW = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SURFACE_FRAGMENT = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uTime;
  uniform float uSeed;
  uniform vec3 uColA;
  uniform vec3 uColB;
  uniform vec3 uColC;
  uniform vec3 uColD;
  uniform vec3 uAtmo;
  uniform vec3 uGlow;
  varying vec3 vObj;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  ${SIMPLEX_NOISE}

  void main() {
    vec3 p = vObj;
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(cameraPosition - vPosW);
    vec3 L = normalize(uSunDir);
    float NdL = dot(N, L);
    float day = smoothstep(-0.12, 0.3, NdL);
    vec3 albedo = vec3(0.0);
    vec3 emissive = vec3(0.0);
    float spec = 0.0;

  #if PLANET_TYPE == 0
    // ---- Terran ocean world --------------------------------------------------------
    float h = fbm7(p * 2.2 + uSeed) + 0.15 * fbm5(p * 9.0 + uSeed);
    float landMask = smoothstep(0.06, 0.1, h);
    vec3 ocean = mix(uColA * 0.55, uColA, smoothstep(-0.45, 0.08, h));
    vec3 land = mix(uColB, uColC, smoothstep(0.12, 0.45, h + fbm3(p * 14.0) * 0.08));
    albedo = mix(ocean, land, landMask);
    float ice = smoothstep(0.72, 0.86, abs(p.y) + fbm3(p * 6.0) * 0.08);
    albedo = mix(albedo, vec3(0.92, 0.95, 1.0), ice);
    // animated cloud layer
    vec3 cp = p * 3.2 + vec3(uTime * 0.004, 0.0, uTime * 0.002);
    float clouds = smoothstep(0.05, 0.6, fbm5(cp + fbm3(cp * 1.7) * 0.8));
    albedo = mix(albedo, vec3(0.95), clouds * 0.85);
    spec = (1.0 - landMask) * (1.0 - clouds) * (1.0 - ice);
    // night-side city lights on land
    float cities = smoothstep(0.55, 0.85, snoise(p * 70.0 + uSeed)) * smoothstep(0.1, 0.25, h) * (1.0 - ice);
    emissive = uGlow * cities * (1.0 - clouds * 0.7);
  #elif PLANET_TYPE == 1
    // ---- Banded gas giant ----------------------------------------------------------
    float warp = fbm5(p * 3.0 + uSeed + vec3(uTime * 0.003, 0.0, 0.0)) * 0.22;
    float lat = p.y + warp;
    float bands = sin(lat * 26.0) * 0.5 + 0.5;
    float bands2 = sin(lat * 61.0 + 1.3) * 0.5 + 0.5;
    albedo = mix(uColA, uColB, bands);
    albedo = mix(albedo, uColC, bands2 * 0.35);
    // storm vortex
    vec3 stormC = normalize(vec3(0.6, -0.25, 0.75));
    float sd = distance(p, stormC);
    float storm = smoothstep(0.22, 0.0, sd + fbm3(p * 12.0) * 0.05);
    albedo = mix(albedo, uColD, storm * 0.85);
    spec = 0.0;
  #elif PLANET_TYPE == 2
    // ---- Dark volcanic world with glowing fissures -----------------------------------
    float h = fbm7(p * 2.6 + uSeed);
    albedo = mix(uColA, uColB, smoothstep(-0.3, 0.5, h));
    float ridge = 1.0 - abs(snoise(p * 5.0 + uSeed * 2.0));
    float ridge2 = 1.0 - abs(snoise(p * 13.0 + uSeed));
    float cracks = pow(ridge, 18.0) + pow(ridge2, 26.0) * 0.6;
    float pulse = 0.8 + 0.2 * sin(uTime * 0.8 + p.x * 20.0);
    emissive = uGlow * cracks * pulse * (1.4 - day * 0.6);
    albedo *= 1.0 - cracks * 0.5;
  #else
    // ---- Barren cratered rock --------------------------------------------------------
    float h = fbm7(p * 3.0 + uSeed);
    float craters = smoothstep(0.75, 0.95, 1.0 - abs(snoise(p * 7.0 + uSeed)));
    albedo = mix(uColA, uColB, smoothstep(-0.4, 0.5, h)) * (1.0 - craters * 0.35);
  #endif

    vec3 col = albedo * uSunColor * max(day, 0.0) * (0.25 + 0.75 * max(NdL, 0.0));
    col += albedo * 0.015;                                         // faint fill
    vec3 H = normalize(L + V);
    col += uSunColor * spec * pow(max(dot(N, H), 0.0), 90.0) * 1.6 * day;
    col += emissive * (1.0 - day * 0.85);
    float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    col += uAtmo * fres * (0.04 + day * 1.1);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const ATMO_VERTEX = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vPosW = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const ATMO_FRAGMENT = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uAtmo;
  uniform float uStrength;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vec3 N = normalize(vNormalW);
    vec3 V = normalize(cameraPosition - vPosW);
    // Back faces of the shell: brightest right at the planet's limb, fading outwards.
    float d = clamp(-dot(N, V), 0.0, 1.0);
    float glow = pow(smoothstep(0.0, 0.42, d), 1.8);
    float sun = smoothstep(-0.4, 0.6, dot(N, normalize(uSunDir)));
    vec3 col = uAtmo * glow * (0.06 + sun * 1.5) * uStrength;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const RING_FRAGMENT = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uPlanetCenter;
  uniform float uPlanetRadius;
  uniform vec3 uColA;
  uniform vec3 uColB;
  uniform float uInner;
  uniform float uOuter;
  varying vec3 vLocal;
  varying vec3 vPosW;
  ${SIMPLEX_NOISE}
  void main() {
    float r = length(vLocal.xy);
    float t = (r - uInner) / (uOuter - uInner);
    float bands = 0.55 + 0.45 * snoise(vec3(t * 40.0, 0.0, 1.7)) + 0.25 * snoise(vec3(t * 140.0, 3.0, 0.0));
    float gaps = smoothstep(0.02, 0.05, abs(t - 0.62)) * smoothstep(0.01, 0.03, abs(t - 0.3));
    float alpha = clamp(bands, 0.0, 1.0) * gaps * smoothstep(0.0, 0.05, t) * smoothstep(1.0, 0.92, t);
    // planet shadow: does the ray towards the sun hit the planet sphere?
    vec3 L = normalize(uSunDir);
    vec3 oc = vPosW - uPlanetCenter;
    float b = dot(oc, L);
    float c = dot(oc, oc) - uPlanetRadius * uPlanetRadius;
    float shadow = (b < 0.0 && b * b - c > 0.0) ? 0.12 : 1.0;
    vec3 col = mix(uColA, uColB, t) * shadow;
    gl_FragColor = vec4(col, alpha * 0.85);
  }
`;

export class Planet {
  /**
   * @param {object} o
   * @param {'terran'|'gas'|'lava'|'rock'} o.type
   * @param {number} o.radius
   * @param {number[]} o.position
   * @param {number[][]} o.colors  four RGB colours used by the surface shader
   * @param {number[]} o.atmosphere RGB atmosphere colour
   */
  constructor(o) {
    this.group = new THREE.Group();
    this.group.position.set(...o.position);
    this.spin = o.spin ?? 0.004;
    this.radius = o.radius;

    const sunDir = new THREE.Vector3(0, 0, 1);
    this.surfaceMaterial = new THREE.ShaderMaterial({
      defines: { PLANET_TYPE: TYPE_DEFINES[o.type] ?? 0 },
      uniforms: {
        uSunDir: { value: sunDir },
        uSunColor: { value: new THREE.Color(...(o.sunColor ?? [1.6, 1.5, 1.4])) },
        uTime: { value: 0 },
        uSeed: { value: o.seed ?? 1.3 },
        uColA: { value: new THREE.Color(...o.colors[0]) },
        uColB: { value: new THREE.Color(...o.colors[1]) },
        uColC: { value: new THREE.Color(...o.colors[2]) },
        uColD: { value: new THREE.Color(...o.colors[3]) },
        uAtmo: { value: new THREE.Color(...o.atmosphere) },
        uGlow: { value: new THREE.Color(...(o.glow ?? [0, 0, 0])) },
      },
      vertexShader: SURFACE_VERTEX,
      fragmentShader: SURFACE_FRAGMENT,
    });
    this.surface = new THREE.Mesh(new THREE.SphereGeometry(o.radius, 128, 64), this.surfaceMaterial);
    this.surface.rotation.z = o.tilt ?? 0.3;
    this.group.add(this.surface);

    this.atmoMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: { value: sunDir },
        uAtmo: { value: new THREE.Color(...o.atmosphere) },
        uStrength: { value: o.atmosphereStrength ?? 1 },
      },
      vertexShader: ATMO_VERTEX,
      fragmentShader: ATMO_FRAGMENT,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.atmosphere = new THREE.Mesh(new THREE.SphereGeometry(o.radius * 1.07, 96, 48), this.atmoMaterial);
    this.group.add(this.atmosphere);

    if (o.rings) {
      const inner = o.radius * 1.35;
      const outer = o.radius * 2.3;
      this.ringMaterial = new THREE.ShaderMaterial({
        uniforms: {
          uSunDir: { value: sunDir },
          uPlanetCenter: { value: this.group.position },
          uPlanetRadius: { value: o.radius },
          uColA: { value: new THREE.Color(...o.rings.colorA) },
          uColB: { value: new THREE.Color(...o.rings.colorB) },
          uInner: { value: inner },
          uOuter: { value: outer },
        },
        vertexShader: /* glsl */ `
          varying vec3 vLocal;
          varying vec3 vPosW;
          void main() {
            vLocal = position;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vPosW = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: RING_FRAGMENT,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: false,
      });
      this.rings = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 160, 1), this.ringMaterial);
      this.rings.rotation.set(-Math.PI / 2 + (o.rings.tilt ?? 0.35), 0.2, 0.15);
      this.group.add(this.rings);
    }
  }

  setSunDirection(dir) {
    this.surfaceMaterial.uniforms.uSunDir.value.copy(dir).normalize();
  }

  update(dt, time, approach = 0) {
    this.surface.rotation.y += this.spin * dt;
    this.surfaceMaterial.uniforms.uTime.value = time;
    // slow drift towards the player communicates forward progress
    this.group.position.z += approach * dt;
  }

  dispose() {
    this.surface.geometry.dispose();
    this.surfaceMaterial.dispose();
    this.atmosphere.geometry.dispose();
    this.atmoMaterial.dispose();
    if (this.rings) {
      this.rings.geometry.dispose();
      this.ringMaterial.dispose();
    }
  }
}
