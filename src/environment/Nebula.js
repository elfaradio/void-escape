/**
 * Nebula
 * ---------------------------------------------------------------------------
 * NebulaSky
 *   A procedural sky shader (domain-warped fBm nebula, dust lanes, galactic
 *   band, spiral galaxies and the local sun). Because the shader is expensive,
 *   it is rendered ONCE per level into a cube map with a CubeCamera
 *   (render-to-texture) and used as the scene background. The same sky, plus
 *   a few emissive "light cards", is pre-filtered with PMREMGenerator into an
 *   environment map, so metallic hulls reflect the level's nebula colours.
 *
 * NebulaClouds
 *   Large translucent billboards at mid distance. Their cloud shapes are baked
 *   once into a texture atlas on the GPU; at runtime each billboard only does
 *   a texture lookup, slowly rotating and "breathing" – an animated,
 *   volumetric-looking nebula with real parallax for a fraction of the cost.
 */
import * as THREE from 'three';
import { SIMPLEX_NOISE } from '../utils/ShaderChunks.js';
import { mulberry32 } from '../utils/MathUtils.js';

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize((modelMatrix * vec4(position, 0.0)).xyz);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uAmbient;
  uniform float uIntensity;
  uniform float uSeed;
  uniform float uBand;
  uniform vec3 uBandNormal;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunStrength;
  uniform vec3 uGalaxyDir[3];
  uniform vec4 uGalaxyParams[3];   // x = angular size, y = inclination, z = rotation, w = brightness
  uniform vec3 uGalaxyColor[3];
  varying vec3 vDir;
  ${SIMPLEX_NOISE}

  // Logarithmic spiral galaxy projected onto the sky around direction c.
  float galaxy(vec3 dir, vec3 c, vec4 prm) {
    // Active directions are normalized when baked. Unused slots have a zero direction.
    if (prm.w <= 0.0) return 0.0;
    float facing = dot(dir, c);
    if (facing < 0.96) return 0.0;
    vec3 t = normalize(cross(c, abs(c.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    vec3 b = cross(c, t);
    vec2 p = vec2(dot(dir, t), dot(dir, b)) / prm.x;
    float cr = cos(prm.z), sr = sin(prm.z);
    p = mat2(cr, -sr, sr, cr) * p;
    p.y /= prm.y;
    float r = length(p);
    float ang = atan(p.y, p.x);
    float arms = 0.5 + 0.5 * cos(2.0 * (ang - log(r + 0.0001) * 2.4));
    float disk = exp(-r * 3.4) * (0.3 + 0.7 * arms) * smoothstep(1.3, 0.1, r);
    float core = exp(-r * r * 55.0) * 1.8;
    return (disk + core) * prm.w;
  }

  void main() {
    vec3 dir = normalize(vDir);
    vec3 p = dir * 2.1 + uSeed;

    // Domain warping: offset the lookup by another noise field -> wispy filaments.
    vec3 q = vec3(fbm5(p), fbm5(p + vec3(5.2, 1.3, 2.8)), fbm5(p + vec3(1.7, 9.2, 3.4)));
    float n = fbm7(p + q * 1.7);
    float n2 = fbm5(p * 1.8 + q * 2.2 + 3.0);
    float density = smoothstep(-0.2, 0.7, n);
    float knots = pow(smoothstep(0.05, 0.75, n2) * density, 3.0);

    vec3 neb = mix(uColorA, uColorB, smoothstep(-0.35, 0.55, q.x + q.y * 0.4)) * density;
    neb += uColorC * knots * 1.8;

    // Dark dust lanes absorb light.
    float dust = smoothstep(0.05, 0.55, fbm5(p * 2.6 + q * 2.6 - 7.0));
    neb *= 1.0 - dust * 0.78;

    // Galactic band of unresolved stars.
    float bandDist = dot(dir, uBandNormal);
    float band = exp(-bandDist * bandDist * 42.0) * (0.55 + 0.45 * fbm5(dir * 9.0 + uSeed * 0.3));
    band *= 1.0 - dust * 0.6;

    vec3 col = neb * uIntensity + band * uBand * vec3(0.5, 0.56, 0.75) + uAmbient;

    for (int i = 0; i < 3; i++) {
      col += uGalaxyColor[i] * galaxy(dir, uGalaxyDir[i], uGalaxyParams[i]);
    }

    // The local star: a sharp HDR disc + soft corona.
    float sd = max(dot(dir, uSunDir), 0.0);
    col += uSunColor * (pow(sd, 900.0) * 40.0 + pow(sd, 60.0) * 0.6 + pow(sd, 8.0) * 0.06) * uSunStrength;

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class NebulaSky {
  constructor(renderer, resolution = 1024) {
    this.renderer = renderer;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uColorA: { value: new THREE.Color() },
        uColorB: { value: new THREE.Color() },
        uColorC: { value: new THREE.Color() },
        uAmbient: { value: new THREE.Color() },
        uIntensity: { value: 1 },
        uSeed: { value: 0 },
        uBand: { value: 0.12 },
        uBandNormal: { value: new THREE.Vector3(0.25, 0.92, 0.3).normalize() },
        uSunDir: { value: new THREE.Vector3(0, 0, -1) },
        uSunColor: { value: new THREE.Color(1, 0.95, 0.85) },
        uSunStrength: { value: 1 },
        uGalaxyDir: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
        uGalaxyParams: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
        uGalaxyColor: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
      },
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
    });

    this.skyScene = new THREE.Scene();
    this.skyScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), this.material));

    // Environment scene: sky + emissive light cards for richer metal reflections.
    this.envScene = new THREE.Scene();
    this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(80, 48, 24), this.material));
    const cardGeo = new THREE.PlaneGeometry(1, 1);
    this.keyCard = new THREE.Mesh(cardGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
    this.fillCard = new THREE.Mesh(cardGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
    this.groundCard = new THREE.Mesh(cardGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
    this.envScene.add(this.keyCard, this.fillCard, this.groundCard);

    this.resolution = resolution;
    this.cubeTarget = new THREE.WebGLCubeRenderTarget(resolution, { type: THREE.HalfFloatType });
    this.cubeCamera = new THREE.CubeCamera(1, 100, this.cubeTarget);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envTarget = null;
  }

  /** Applies a theme's sky parameters and re-bakes background + environment map. */
  bake(theme) {
    const u = this.material.uniforms;
    const s = theme.sky;
    u.uColorA.value.setRGB(...s.colorA);
    u.uColorB.value.setRGB(...s.colorB);
    u.uColorC.value.setRGB(...s.colorC);
    u.uAmbient.value.setRGB(...s.ambient);
    u.uIntensity.value = s.intensity;
    u.uSeed.value = s.seed;
    u.uBand.value = s.band;
    u.uSunDir.value.set(...theme.sun.dir).normalize();
    u.uSunColor.value.set(theme.sun.skyColor ?? theme.sun.color);
    u.uSunStrength.value = s.sunStrength ?? 1;
    for (let i = 0; i < 3; i++) {
      const g = s.galaxies[i];
      if (g) {
        u.uGalaxyDir.value[i].set(...g.dir).normalize();
        u.uGalaxyParams.value[i].set(g.size, g.tilt, g.rotation, g.brightness);
        u.uGalaxyColor.value[i].setRGB(...g.color);
      } else {
        u.uGalaxyParams.value[i].set(0.1, 1, 0, 0);
      }
    }

    // 1) Background cube map (render-to-texture with a CubeCamera)
    this.cubeCamera.update(this.renderer, this.skyScene);

    // 2) Pre-filtered environment map for PBR reflections
    const sunDir = u.uSunDir.value;
    this._placeCard(this.keyCard, sunDir, 60, 46, theme.env.key);
    const fillDir = new THREE.Vector3(...theme.env.fillDir).normalize();
    this._placeCard(this.fillCard, fillDir, 60, 70, theme.env.fill);
    this._placeCard(this.groundCard, new THREE.Vector3(0, -1, 0.2).normalize(), 60, 120, theme.env.ground);
    if (this.envTarget) this.envTarget.dispose();
    this.envTarget = this.pmrem.fromScene(this.envScene, 0.02, 0.1, 200);
    return { background: this.cubeTarget.texture, environment: this.envTarget.texture };
  }

  _placeCard(card, dir, distance, size, color) {
    card.position.copy(dir).multiplyScalar(distance);
    card.lookAt(0, 0, 0);
    card.scale.setScalar(size);
    card.material.color.setRGB(...color);
  }

  dispose() {
    this.cubeTarget.dispose();
    this.envTarget?.dispose();
    this.pmrem.dispose();
    this.material.dispose();
  }
}

// ---------------------------------------------------------------------------

const CLOUD_BAKE_FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  ${SIMPLEX_NOISE}
  void main() {
    // 2x2 atlas: each cell is a different cloud shape.
    vec2 cell = floor(vUv * 2.0);
    vec2 uv = fract(vUv * 2.0);
    float seed = cell.x * 13.7 + cell.y * 41.3;
    vec2 p = uv - 0.5;
    float r = length(p) * 2.0;
    vec3 sp = vec3(p * 2.6, seed);
    vec3 warp = vec3(fbm5(sp), fbm5(sp + 7.1), 0.0);
    float n = fbm7(sp + warp * 1.4);
    float detail = fbm5(sp * 2.7 + warp * 2.0 + 11.0);
    float shape = smoothstep(1.0, 0.15, r + n * 0.55);
    float dens = shape * smoothstep(-0.25, 0.55, n + detail * 0.5);
    float bright = 0.55 + 0.6 * smoothstep(-0.2, 0.7, detail) ;
    gl_FragColor = vec4(vec3(bright), clamp(dens, 0.0, 1.0));
  }
`;

export class NebulaClouds {
  constructor(scene, renderer, maxClouds = 14) {
    this.maxClouds = maxClouds;
    // ---- bake the cloud atlas once (render-to-texture) ----------------------------------
    const size = 1024;
    this.atlas = new THREE.WebGLRenderTarget(size, size, {
      type: THREE.UnsignedByteType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    const bakeScene = new THREE.Scene();
    const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const bakeMat = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: CLOUD_BAKE_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bakeMat);
    bakeScene.add(quad);
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.atlas);
    renderer.clear();
    renderer.render(bakeScene, bakeCam);
    renderer.setRenderTarget(prevTarget);
    quad.geometry.dispose();
    bakeMat.dispose();

    // ---- instanced billboards ------------------------------------------------------------
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    this.offsets = new Float32Array(maxClouds * 3);
    this.params = new Float32Array(maxClouds * 4); // scale, rotation, cell, spin
    this.colors = new Float32Array(maxClouds * 3);
    geo.setAttribute('iOffset', new THREE.InstancedBufferAttribute(this.offsets, 3));
    geo.setAttribute('iParams', new THREE.InstancedBufferAttribute(this.params, 4));
    geo.setAttribute('iColor', new THREE.InstancedBufferAttribute(this.colors, 3));
    geo.instanceCount = maxClouds;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uAtlas: { value: this.atlas.texture },
        uTime: { value: 0 },
        uOpacity: { value: 0.5 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 iOffset;
        attribute vec4 iParams;
        attribute vec3 iColor;
        uniform float uTime;
        varying vec2 vUv;
        varying vec2 vCell;
        varying vec3 vColor;
        varying float vRot;
        varying float vFade;
        void main() {
          // Billboard: start from the centre in view space and offset the corner in screen-aligned axes.
          vec4 mv = viewMatrix * vec4(iOffset, 1.0);
          mv.xy += position.xy * iParams.x;
          gl_Position = projectionMatrix * mv;
          vUv = uv;
          float cell = iParams.z;
          vCell = vec2(mod(cell, 2.0), floor(cell / 2.0)) * 0.5;
          vColor = iColor;
          vRot = iParams.y + uTime * iParams.w;
          vFade = 0.85 + 0.15 * sin(uTime * 0.2 + iParams.y * 7.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uAtlas;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec2 vCell;
        varying vec3 vColor;
        varying float vRot;
        varying float vFade;
        void main() {
          vec2 p = vUv - 0.5;
          float c = cos(vRot), s = sin(vRot);
          p = mat2(c, -s, s, c) * p;
          vec2 uv = clamp(p + 0.5, 0.01, 0.99);
          vec4 t = texture2D(uAtlas, vCell + uv * 0.5);
          float edge = smoothstep(0.5, 0.36, length(p));
          float a = t.a * edge * uOpacity * vFade;
          if (a < 0.003) discard;
          gl_FragColor = vec4(vColor * t.rgb, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -5;
    scene.add(this.mesh);
  }

  /** Lays out clouds using the theme's colour palette. */
  setTheme(theme, count) {
    const rng = mulberry32(theme.sky.seed * 1000);
    const palette = theme.clouds.colors;
    const n = Math.min(count, this.maxClouds);
    for (let i = 0; i < this.maxClouds; i++) {
      const az = (rng() - 0.5) * Math.PI * 1.5; // mostly in front of the player
      const el = (rng() - 0.5) * 0.9;
      const dist = 700 + rng() * 1300;
      this.offsets[i * 3] = Math.sin(az) * Math.cos(el) * dist;
      this.offsets[i * 3 + 1] = Math.sin(el) * dist;
      this.offsets[i * 3 + 2] = -Math.cos(az) * Math.cos(el) * dist;
      this.params[i * 4] = i < n ? 500 + rng() * 900 : 0; // scale 0 hides unused clouds
      this.params[i * 4 + 1] = rng() * Math.PI * 2;
      this.params[i * 4 + 2] = Math.floor(rng() * 4);
      this.params[i * 4 + 3] = (rng() - 0.5) * 0.02;
      const c = palette[i % palette.length];
      const k = 0.6 + rng() * 0.6;
      this.colors[i * 3] = c[0] * k;
      this.colors[i * 3 + 1] = c[1] * k;
      this.colors[i * 3 + 2] = c[2] * k;
    }
    const g = this.mesh.geometry;
    g.attributes.iOffset.needsUpdate = true;
    g.attributes.iParams.needsUpdate = true;
    g.attributes.iColor.needsUpdate = true;
    this.material.uniforms.uOpacity.value = theme.clouds.opacity;
  }

  update(time) {
    this.material.uniforms.uTime.value = time;
  }
}
