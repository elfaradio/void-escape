/**
 * Portal
 * ---------------------------------------------------------------------------
 * The hyperspace portal that ends the mission, plus the hyperspace tunnel
 * used for level-to-level jumps and the final warp.
 *
 *  - Ring: metallic torus with emitter pylons and an HDR edge glow.
 *  - Vortex: a disc with a polar-coordinate GLSL shader (spiral arms twisted
 *    by noise, bright event horizon at the centre).
 *  - Inflow particles: points whose spiral motion is computed entirely in the
 *    vertex shader from (angle, radius, phase) attributes and time.
 *  - States: dormant (dim, unstable flicker) -> charging -> active.
 */
import * as THREE from 'three';
import { SIMPLEX_NOISE } from '../utils/ShaderChunks.js';
import { damp } from '../utils/MathUtils.js';

export class Portal {
  constructor(scene, hullMaterial) {
    this.group = new THREE.Group();
    this.group.name = 'HyperspacePortal';
    this.group.visible = false;
    scene.add(this.group);
    this.radius = 30;
    this.power = 0; // 0 = dormant, 1 = fully active
    this.targetPower = 0.15;
    this.time = 0;

    const R = this.radius;

    // ---- structural ring ---------------------------------------------------------------
    this.ringMaterial = hullMaterial.clone();
    this.ringMaterial.fog = false;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 2.2, 16, 96), this.ringMaterial);
    this.group.add(ring);
    const outerRing = new THREE.Mesh(new THREE.TorusGeometry(R + 3.2, 0.9, 8, 96), this.ringMaterial);
    this.group.add(outerRing);

    // emitter pylons
    this.pylonMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 1.4, 3.2), toneMapped: false, fog: false });
    const pylonGeo = new THREE.BoxGeometry(2.2, 6.5, 3.2);
    const capGeo = new THREE.BoxGeometry(1.2, 1.6, 3.6);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const pylon = new THREE.Mesh(pylonGeo, this.ringMaterial);
      pylon.position.set(Math.cos(a) * (R + 2.5), Math.sin(a) * (R + 2.5), 0);
      pylon.rotation.z = a + Math.PI / 2;
      this.group.add(pylon);
      const cap = new THREE.Mesh(capGeo, this.pylonMaterial);
      cap.position.set(Math.cos(a) * (R - 1.6), Math.sin(a) * (R - 1.6), 0);
      cap.rotation.z = a + Math.PI / 2;
      this.group.add(cap);
    }

    // inner glowing edge
    this.edgeMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.5, 1.8, 4.0),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });
    this.edge = new THREE.Mesh(new THREE.TorusGeometry(R - 1.2, 0.5, 8, 128), this.edgeMaterial);
    this.group.add(this.edge);

    // ---- vortex --------------------------------------------------------------------------
    this.vortexMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPower: { value: 0 },
        uColorA: { value: new THREE.Color(0.2, 0.6, 2.2) },
        uColorB: { value: new THREE.Color(1.6, 0.4, 2.6) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uPower;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec2 vUv;
        ${SIMPLEX_NOISE}
        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;
          float a = atan(p.y, p.x);
          // spiral coordinates: angle twisted by log(radius), animated over time
          float swirl = a + log(r + 0.02) * 2.8 - uTime * (0.6 + uPower * 2.2);
          float n = fbm5(vec3(cos(swirl) * 1.6, sin(swirl) * 1.6, r * 3.0 - uTime * 0.6));
          float arms = 0.5 + 0.5 * sin(swirl * 4.0 + n * 3.0);
          vec3 col = mix(uColorA, uColorB, smoothstep(-0.3, 0.6, n));
          float intensity = (0.35 + 0.65 * arms) * (0.4 + n * 0.6);
          float core = exp(-r * r * 10.0) * (1.5 + uPower * 5.0);
          float rim = smoothstep(0.75, 1.0, r) * 0.7;
          float flicker = mix(0.55 + 0.45 * sin(uTime * 13.0) * sin(uTime * 7.3), 1.0, uPower);
          vec3 c = col * (intensity + rim) * (0.25 + uPower * 1.4) * flicker + vec3(0.9, 0.95, 1.0) * core * uPower;
          float alpha = smoothstep(1.0, 0.9, r) * (0.35 + uPower * 0.65);
          gl_FragColor = vec4(c, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.vortex = new THREE.Mesh(new THREE.CircleGeometry(R - 1, 96), this.vortexMaterial);
    this.group.add(this.vortex);

    // ---- inflow particles (GPU animated spiral) ---------------------------------------------
    const count = 1500;
    const pos = new Float32Array(count * 3);
    const data = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      data[i * 3] = Math.random() * Math.PI * 2; // angle
      data[i * 3 + 1] = Math.random(); // phase
      data[i * 3 + 2] = 0.6 + Math.random() * 0.8; // speed
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aData', new THREE.BufferAttribute(data, 3));
    this.particleMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPower: { value: 0 },
        uRadius: { value: R * 1.6 },
        uScale: { value: 400 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aData;
        uniform float uTime;
        uniform float uPower;
        uniform float uRadius;
        uniform float uScale;
        varying float vAlpha;
        void main() {
          float t = fract(aData.y + uTime * 0.12 * aData.z * (0.4 + uPower));
          float r = uRadius * (1.0 - t);
          float a = aData.x + t * 6.0;
          vec3 p = vec3(cos(a) * r, sin(a) * r, (1.0 - t) * 25.0 * sin(aData.x * 3.0));
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(1.6 * uScale / max(-mv.z, 1.0), 1.0, 8.0);
          vAlpha = smoothstep(0.0, 0.2, t) * smoothstep(1.0, 0.8, t) * (0.2 + uPower);
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, d) * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(0.6, 1.2, 2.6, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.particles = new THREE.Points(geo, this.particleMaterial);
    this.particles.frustumCulled = false;
    this.group.add(this.particles);
  }

  /** Shows the portal far away in its dormant state. */
  place(x, y, z) {
    this.group.position.set(x, y, z);
    this.group.visible = true;
    this.power = 0.1;
    this.targetPower = 0.15;
  }

  hide() {
    this.group.visible = false;
  }

  activate() {
    this.targetPower = 1;
  }

  update(dt, bufferHeight, fov) {
    if (!this.group.visible) return;
    this.time += dt;
    this.power = damp(this.power, this.targetPower, 0.9, dt);
    this.vortexMaterial.uniforms.uTime.value = this.time;
    this.vortexMaterial.uniforms.uPower.value = this.power;
    this.particleMaterial.uniforms.uTime.value = this.time;
    this.particleMaterial.uniforms.uPower.value = this.power;
    this.particleMaterial.uniforms.uScale.value = bufferHeight / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    const pulse = 0.6 + 0.4 * Math.sin(this.time * 3);
    this.edgeMaterial.color.setRGB(0.5, 1.8, 4.0).multiplyScalar(0.25 + this.power * 1.2 * pulse);
    this.pylonMaterial.color.setRGB(0.4, 1.4, 3.2).multiplyScalar(0.2 + this.power * 1.1);
    this.vortex.rotation.z -= dt * (0.1 + this.power * 0.6);
    this.edge.rotation.z += dt * 0.3;
  }
}

/**
 * Hyperspace tunnel: an open cylinder around the camera whose inner surface
 * shows streaks scrolling at high speed. Opacity is driven by the game during
 * jumps; combined with the warp post-process it sells the jump to lightspeed.
 */
export class HyperspaceTunnel {
  constructor(scene) {
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uColor: { value: new THREE.Color(0.35, 0.8, 2.4) },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uOpacity;
        uniform vec3 uColor;
        varying vec2 vUv;
        ${SIMPLEX_NOISE}
        void main() {
          float u = vUv.x * 60.0;
          float lane = floor(u);
          float speed = 3.0 + fract(sin(lane * 91.7) * 437.5) * 4.0;
          float v = fract(vUv.y * 2.0 + uTime * speed + fract(sin(lane * 12.9) * 78.2));
          float streak = smoothstep(0.0, 0.05, v) * smoothstep(0.6, 0.05, v);
          float width = smoothstep(0.5, 0.1, abs(fract(u) - 0.5));
          float n = 0.6 + 0.4 * snoise(vec3(vUv.x * 12.0, vUv.y * 4.0 - uTime * 6.0, 0.0));
          float ends = smoothstep(0.0, 0.25, vUv.y) * smoothstep(1.0, 0.7, vUv.y);
          float a = streak * width * n * ends * uOpacity;
          gl_FragColor = vec4(uColor * (1.0 + streak * 2.0), a);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
    });
    const geo = new THREE.CylinderGeometry(14, 14, 600, 48, 1, true);
    geo.rotateX(Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 50;
    scene.add(this.mesh);
  }

  update(dt, camera, opacity) {
    this.material.uniforms.uTime.value += dt;
    this.material.uniforms.uOpacity.value = opacity;
    this.mesh.visible = opacity > 0.01;
    if (this.mesh.visible) {
      this.mesh.position.copy(camera.position);
      this.mesh.position.z -= 260;
    }
  }
}
