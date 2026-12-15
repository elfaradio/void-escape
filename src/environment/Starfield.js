/**
 * Starfield
 * ---------------------------------------------------------------------------
 * Three parallax layers that sell scale and speed:
 *
 *  1. Celestial sphere – thousands of stars on a huge sphere that follows the
 *     camera (so they behave as if infinitely far away). Star colours follow
 *     stellar temperature; a few bright stars twinkle and bloom.
 *  2. Space dust – fine particles in a long box around the flight path. Their
 *     z coordinate is animated *in the vertex shader* with a wrapping offset,
 *     so streaming thousands of particles costs no CPU time. Perspective
 *     projection makes near dust move faster than far dust (parallax).
 *  3. Speed lines – line streaks that fade in while boosting.
 */
import * as THREE from 'three';
import { MAX_STARS, MAX_DUST } from '../core/Settings.js';
import { mulberry32 } from '../utils/MathUtils.js';

const STAR_COLORS = [
  [0.62, 0.74, 1.0],
  [0.8, 0.87, 1.0],
  [1.0, 1.0, 1.0],
  [1.0, 0.94, 0.82],
  [1.0, 0.8, 0.6],
  [1.0, 0.62, 0.5],
];

const DUST_LENGTH = 760;
const DUST_NEAR = 40;
const LINES_LENGTH = 420;

export class Starfield {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'Starfield';
    scene.add(this.group);
    const rng = mulberry32(2187);

    // ---- 1. Celestial sphere --------------------------------------------------------
    {
      const positions = new Float32Array(MAX_STARS * 3);
      const colors = new Float32Array(MAX_STARS * 3);
      const sizes = new Float32Array(MAX_STARS);
      const phases = new Float32Array(MAX_STARS);
      const bandNormal = new THREE.Vector3(0.25, 0.92, 0.3).normalize();
      const t1 = new THREE.Vector3(1, 0, 0).cross(bandNormal).normalize();
      const t2 = bandNormal.clone().cross(t1);
      const v = new THREE.Vector3();
      const R = 4200;
      for (let i = 0; i < MAX_STARS; i++) {
        if (rng() < 0.42) {
          // concentrate stars along a galactic band (Milky-Way-like)
          const a = rng() * Math.PI * 2;
          const lat = (rng() + rng() + rng() - 1.5) * 0.16;
          v.copy(t1).multiplyScalar(Math.cos(a)).addScaledVector(t2, Math.sin(a)).addScaledVector(bandNormal, lat).normalize();
        } else {
          const u = rng() * 2 - 1;
          const phi = rng() * Math.PI * 2;
          const s = Math.sqrt(1 - u * u);
          v.set(s * Math.cos(phi), u, s * Math.sin(phi));
        }
        positions[i * 3] = v.x * R;
        positions[i * 3 + 1] = v.y * R;
        positions[i * 3 + 2] = v.z * R;
        const c = STAR_COLORS[Math.floor(rng() * STAR_COLORS.length)];
        const bright = 0.25 + Math.pow(rng(), 7) * 3.2;
        colors[i * 3] = c[0] * bright;
        colors[i * 3 + 1] = c[1] * bright;
        colors[i * 3 + 2] = c[2] * bright;
        sizes[i] = 1.1 + Math.pow(rng(), 4) * 3.2;
        phases[i] = rng();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
      this.starMaterial = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uPixelRatio: { value: 1 } },
        vertexShader: /* glsl */ `
          attribute float aSize;
          attribute float aPhase;
          attribute vec3 color;
          uniform float uTime;
          uniform float uPixelRatio;
          varying vec3 vColor;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            float tw = 0.78 + 0.22 * sin(uTime * (1.2 + aPhase * 3.5) + aPhase * 50.0);
            vColor = color * tw;
            gl_PointSize = aSize * uPixelRatio;
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vColor;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float d2 = dot(c, c) * 4.0;
            float a = exp(-d2 * 6.0) + exp(-d2 * 1.6) * 0.18;
            if (a < 0.01) discard;
            gl_FragColor = vec4(vColor, a);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.stars = new THREE.Points(geo, this.starMaterial);
      this.stars.frustumCulled = false;
      this.stars.renderOrder = -10;
      this.group.add(this.stars);
    }

    // ---- 2. Streaming space dust (GPU animated) -----------------------------------------
    {
      const positions = new Float32Array(MAX_DUST * 3);
      const sizes = new Float32Array(MAX_DUST);
      for (let i = 0; i < MAX_DUST; i++) {
        // keep a clear tunnel around the ship so dust never pops in the player's face
        let x, y;
        do {
          x = (rng() * 2 - 1) * 170;
          y = (rng() * 2 - 1) * 110;
        } while (Math.abs(x) < 4 && Math.abs(y) < 3);
        positions[i * 3] = x;
        positions[i * 3 + 1] = y;
        positions[i * 3 + 2] = rng() * DUST_LENGTH;
        sizes[i] = 0.15 + rng() * 0.45;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      this.dustMaterial = new THREE.ShaderMaterial({
        uniforms: {
          uOffset: { value: 0 },
          uScale: { value: 500 },
          uColor: { value: new THREE.Color(0.55, 0.65, 0.9) },
          uStretch: { value: 0 },
        },
        vertexShader: /* glsl */ `
          attribute float aSize;
          uniform float uOffset;
          uniform float uScale;
          varying float vFade;
          void main() {
            vec3 p = position;
            // wrap z inside [-LENGTH + NEAR, NEAR]
            p.z = mod(p.z + uOffset, ${DUST_LENGTH.toFixed(1)}) - ${(DUST_LENGTH - DUST_NEAR).toFixed(1)};
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            float depth = max(-mv.z, 0.5);
            // Never below one pixel: a point size of 0 yields NaN gl_PointCoord on
            // some drivers (ANGLE/D3D), and NaN pixels would black out the bloom.
            float size = min(aSize * uScale / depth, 6.0);
            gl_PointSize = max(size, 1.0);
            vFade = smoothstep(${(-(DUST_LENGTH - DUST_NEAR)).toFixed(1)}, -420.0, p.z)
                  * (1.0 - smoothstep(8.0, ${DUST_NEAR.toFixed(1)}, p.z))
                  * min(size, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          varying float vFade;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float a = (1.0 - smoothstep(0.0, 0.5, length(c))) * vFade * 0.8;
            if (a < 0.01) discard;
            gl_FragColor = vec4(uColor, a);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.dust = new THREE.Points(geo, this.dustMaterial);
      this.dust.frustumCulled = false;
      this.group.add(this.dust);
    }

    // ---- 3. Speed lines (visible while boosting) ---------------------------------------
    {
      const count = 320;
      const positions = new Float32Array(count * 2 * 3);
      const ends = new Float32Array(count * 2);
      for (let i = 0; i < count; i++) {
        const a = rng() * Math.PI * 2;
        const r = 6 + Math.pow(rng(), 0.7) * 46;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r * 0.7;
        const z = rng() * LINES_LENGTH;
        for (let k = 0; k < 2; k++) {
          const j = i * 2 + k;
          positions[j * 3] = x;
          positions[j * 3 + 1] = y;
          positions[j * 3 + 2] = z;
          ends[j] = k;
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
      this.linesMaterial = new THREE.ShaderMaterial({
        uniforms: {
          uOffset: { value: 0 },
          uLength: { value: 10 },
          uOpacity: { value: 0 },
          uColor: { value: new THREE.Color(0.6, 0.85, 1.6) },
          uCenter: { value: new THREE.Vector2() },
        },
        vertexShader: /* glsl */ `
          attribute float aEnd;
          uniform float uOffset;
          uniform float uLength;
          uniform vec2 uCenter;
          varying float vAlpha;
          void main() {
            vec3 p = position;
            p.xy += uCenter;
            p.z = mod(p.z + uOffset, ${LINES_LENGTH.toFixed(1)}) - ${(LINES_LENGTH - 25).toFixed(1)};
            p.z -= aEnd * uLength;
            vAlpha = (1.0 - aEnd) * smoothstep(-390.0, -250.0, p.z) * smoothstep(25.0, 5.0, p.z);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uOpacity;
          varying float vAlpha;
          void main() {
            gl_FragColor = vec4(uColor, vAlpha * uOpacity);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.speedLines = new THREE.LineSegments(geo, this.linesMaterial);
      this.speedLines.frustumCulled = false;
      this.speedLines.visible = false;
      this.group.add(this.speedLines);
    }

    this.dustOffset = 0;
    this.lineOffset = 0;
  }

  /** Applies quality settings by limiting how many points are drawn. */
  setQuality(preset) {
    this.stars.geometry.setDrawRange(0, Math.min(preset.stars, MAX_STARS));
    this.dust.geometry.setDrawRange(0, Math.min(preset.dust, MAX_DUST));
  }

  /** @param {number[]|THREE.Color} color  RGB array or Color */
  setDustColor(color) {
    const c = this.dustMaterial.uniforms.uColor.value;
    if (Array.isArray(color)) c.setRGB(color[0], color[1], color[2]);
    else c.copy(color);
  }

  /**
   * @param {number} dt
   * @param {THREE.Camera} camera
   * @param {number} speed      world scroll speed (units / s)
   * @param {number} boost      0..1 boost amount (speed lines opacity)
   * @param {number} time
   * @param {number} bufferHeight drawing-buffer height (for point scaling)
   * @param {number} pixelRatio
   */
  update(dt, camera, speed, boost, time, bufferHeight, pixelRatio, calm = false) {
    // Celestial sphere is centred on the camera = at infinity.
    this.stars.position.copy(camera.position);
    this.starMaterial.uniforms.uTime.value = time;
    this.starMaterial.uniforms.uPixelRatio.value = pixelRatio;

    this.dustOffset = (this.dustOffset + speed * dt) % 100000;
    const du = this.dustMaterial.uniforms;
    du.uOffset.value = this.dustOffset;
    du.uScale.value = bufferHeight / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));

    const lu = this.linesMaterial.uniforms;
    this.lineOffset = (this.lineOffset + speed * 2.2 * dt) % 100000;
    lu.uOffset.value = this.lineOffset;
    const streak = calm ? boost * 0.18 : Math.max(boost, THREE.MathUtils.smoothstep(speed, 32, 120) * 0.65);
    lu.uLength.value = 6 + speed * 0.22 * streak;
    lu.uOpacity.value = streak;
    lu.uCenter.value.set(camera.position.x * 0.5, camera.position.y * 0.5);
    this.speedLines.visible = streak > 0.01;
  }
}
