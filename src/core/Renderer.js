/**
 * Renderer
 * ---------------------------------------------------------------------------
 * Owns the THREE.WebGLRenderer and the post-processing chain:
 *
 *   RenderPass ──► UnrealBloomPass ──► CinematicPass (custom GLSL) ──► screen
 *   (HDR, MSAA)     (glow on lasers,     ACES tone mapping, colour grading,
 *                    engines, explosions) vignette, damage vignette, chromatic
 *                                         aberration, hyperspace zoom-blur,
 *                                         film grain and fades.
 *
 * The scene is rendered into a half-float (HDR) render target, so emissive
 * colours brighter than 1.0 survive until the bloom pass picks them up.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { HASH } from '../utils/ShaderChunks.js';

const CinematicShader = {
  name: 'CinematicShader',
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uExposure: { value: 1 },
    uSaturation: { value: 1.08 },
    uContrast: { value: 1.06 },
    uTint: { value: new THREE.Vector3(1, 1, 1) },
    uLift: { value: new THREE.Vector3(0, 0, 0) },
    uVignette: { value: 0.4 },
    uDamage: { value: 0 },
    uAberration: { value: 0.0012 },
    uWarp: { value: 0 },
    uFade: { value: 0 },
    uFadeColor: { value: new THREE.Vector3(0, 0, 0) },
    uGrain: { value: 0.03 },
    uCalm: { value: false },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uTime, uExposure, uSaturation, uContrast, uVignette, uDamage;
    uniform float uAberration, uWarp, uFade, uGrain;
    uniform vec3 uTint, uLift, uFadeColor;
    uniform bool uCalm;
    varying vec2 vUv;
    ${HASH}

    // ACES filmic tone-mapping curve (Narkowicz fit): HDR -> [0,1]
    vec3 aces(vec3 x) {
      const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }
    vec3 toSRGB(vec3 c) {
      return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    }

    void main() {
      vec2 center = vec2(0.5);
      vec2 d = vUv - center;
      float aspect = uResolution.x / uResolution.y;
      float r = length(d * vec2(aspect, 1.0));

      // Hyperspace lens: pull the image towards the centre.
      vec2 uv = center + d * (1.0 - uWarp * 0.16 * r);

      // Radial chromatic aberration (stronger at the edges, boost and warp).
      float ca = uAberration * (0.35 + r) + uWarp * 0.012 * r;
      vec3 col;
      if (uCalm) {
        col = texture2D(tDiffuse, uv).rgb;
      } else {
        col.r = texture2D(tDiffuse, uv + d * ca).r;
        col.g = texture2D(tDiffuse, uv).g;
        col.b = texture2D(tDiffuse, uv - d * ca).b;
      }

      // Radial zoom blur while jumping to hyperspace.
      if (uWarp > 0.01) {
        vec3 acc = col;
        float wsum = 1.0;
        for (int i = 1; i <= 10; i++) {
          float s = 1.0 - float(i) * 0.02 * uWarp;
          float w = 1.0 - float(i) / 11.0;
          acc += texture2D(tDiffuse, center + (uv - center) * s).rgb * w;
          wsum += w;
        }
        col = acc / wsum;
      }

      // Tone mapping + conversion to display (sRGB) space.
      col = toSRGB(aces(col * uExposure));

      // Colour grading.
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      col = (col - 0.5) * uContrast + 0.5;
      col = col * uTint + uLift;

      // Vignette and damage vignette.
      float vig = 1.0 - smoothstep(0.3, 1.1, r);
      col *= mix(1.0, vig, uVignette);
      float edge = smoothstep(0.32, 0.95, r);
      col = mix(col, vec3(0.62, 0.02, 0.04), edge * uDamage);

      // Film grain + fade to black / white.
      if (uCalm) {
        // Keep the dark hull readable while rolling off bright engines and particles.
        col = col / (1.0 + 0.26 * max(col, vec3(0.0)));
      } else {
        col += (hash12(gl_FragCoord.xy + fract(uTime * 7.0) * 1000.0) - 0.5) * uGrain;
      }
      col = mix(col, uFadeColor, clamp(uFade, 0.0, 1.0));
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {import('./Settings.js').Settings} settings
   */
  constructor(canvas, settings) {
    this.canvas = canvas;
    this.settings = settings;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // MSAA is done on the HDR render target instead
      powerPreference: 'high-performance',
      stencil: false,
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping; // done in CinematicShader
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.info.autoReset = false;

    this.scene = null;
    this.camera = null;
    this.composer = null;
    this.bloomPass = null;
    this.finalPass = null;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.pixelRatio = 1;
    this.reducedLoad = false;
    this.slowTime = 0;
    this.fastTime = 0;

    /** Post-processing state; gameplay code writes here, render() uploads it. */
    this.fx = {
      calm: false,
      exposure: 1,
      saturation: 1.08,
      contrast: 1.06,
      tint: new THREE.Vector3(1, 1, 1),
      lift: new THREE.Vector3(0, 0, 0),
      vignette: 0.4,
      damage: 0,
      aberration: 0.0012,
      warp: 0,
      fade: 0,
      fadeColor: new THREE.Vector3(0, 0, 0),
      grain: 0.03,
      bloomStrength: 0.85,
    };
  }

  get maxAnisotropy() {
    return this.renderer.capabilities.getMaxAnisotropy();
  }

  init(scene, camera) {
    this.scene = scene;
    this.camera = camera;
    this.buildComposer();
  }

  // Allow isolated stalls during loading. Require sustained headroom before
  // restoring the selected preset, to avoid resizing on every frame-rate dip.
  adaptToFrameRate(dt, fps, flying) {
    const active = this.fx.calm && flying;
    this.slowTime = active && fps < 38 ? this.slowTime + dt : 0;
    this.fastTime = active && fps > 57 ? this.fastTime + dt : 0;
    const reduce = this.fx.calm && (this.reducedLoad ? this.fastTime < 12 : this.slowTime >= 2);
    if (reduce === this.reducedLoad) return;
    this.reducedLoad = reduce;
    this.slowTime = this.fastTime = 0;
    this.buildComposer();
  }

  get targetRatio() {
    const preset = this.settings.preset;
    const ratio = Math.min(window.devicePixelRatio || 1, preset.maxPixelRatio) * this.settings.get('resolutionScale');
    return Math.max(0.5, this.reducedLoad ? Math.min(0.8, ratio * 0.75) : ratio);
  }

  /** (Re)creates the composer — called at start-up and when quality changes. */
  buildComposer() {
    const preset = this.settings.preset;
    if (this.composer) {
      this.composer.dispose();
      this.bloomPass?.dispose();
      this.finalPass?.dispose?.();
    }

    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.pixelRatio = this.targetRatio;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height, false);

    const target = new THREE.WebGLRenderTarget(
      Math.floor(this.width * this.pixelRatio),
      Math.floor(this.height * this.pixelRatio),
      { type: THREE.HalfFloatType, samples: this.reducedLoad ? 0 : preset.msaa },
    );
    target.texture.name = 'VoidEscape.HDR';

    this.composer = new EffectComposer(this.renderer, target);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(this.width, this.height);

    const renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(this.width, this.height), 0.85, 0.45, 0.8);
    this.bloomPass.enabled = preset.bloom;
    this.finalPass = new ShaderPass(CinematicShader);

    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.finalPass);
    this.composer.setSize(this.width, this.height);
    this._updateResolutionUniform();
  }

  _updateResolutionUniform() {
    this.finalPass.uniforms.uResolution.value.set(this.width * this.pixelRatio, this.height * this.pixelRatio);
  }

  resize() {
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.pixelRatio = this.targetRatio;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(this.width, this.height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this._updateResolutionUniform();
  }

  /** Height of the drawing buffer in device pixels (for point-size scaling). */
  get bufferHeight() {
    return this.height * this.pixelRatio;
  }

  render(dt, time) {
    const u = this.finalPass.uniforms;
    const fx = this.fx;
    u.uTime.value = time;
    u.uCalm.value = fx.calm;
    u.uExposure.value = fx.exposure * (fx.calm ? 0.78 : 1);
    u.uSaturation.value = fx.calm ? 0.92 : fx.saturation;
    u.uContrast.value = fx.calm ? 1 : fx.contrast;
    u.uTint.value.copy(fx.tint);
    u.uLift.value.copy(fx.lift);
    u.uVignette.value = fx.vignette;
    u.uDamage.value = fx.damage;
    u.uAberration.value = fx.aberration;
    u.uWarp.value = fx.warp;
    u.uFade.value = fx.fade;
    u.uFadeColor.value.copy(fx.fadeColor);
    u.uGrain.value = fx.grain;
    this.bloomPass.enabled = this.settings.preset.bloom && !fx.calm;
    this.bloomPass.strength = fx.bloomStrength;
    this.renderer.info.reset();
    this.composer.render(dt);
  }
}
