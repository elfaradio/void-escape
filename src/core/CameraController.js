/**
 * CameraController
 * ---------------------------------------------------------------------------
 * Cinematic camera rig with three modes:
 *   0. CHASE     – behind and slightly above the ship, lags during manoeuvres
 *   1. COCKPIT   – rigidly attached to the cockpit, rolls with the ship
 *   2. CINEMATIC – wide, offset framing with slow drifting sway
 *
 * Each frame the controller computes the *target* pose (position + look-at)
 * of the active mode and moves the real camera towards it with
 * frame-rate-independent damping. Switching modes therefore glides smoothly.
 *
 * Camera shake uses the "trauma" model: impacts add trauma (0..1), the shake
 * amplitude is trauma², and trauma decays over time. Offsets come from smooth
 * simplex noise rather than random jitter, which keeps it comfortable.
 */
import * as THREE from 'three';
import { damp, dampFactor, clamp, SimplexNoise, mulberry32, Easing } from '../utils/MathUtils.js';

export const CAMERA_MODES = ['CHASE', 'COCKPIT', 'CINEMATIC'];

const MODE_CONFIG = [
  { fov: 66, lag: 7.5 },
  { fov: 74, lag: 30 },
  { fov: 50, lag: 4 },
];

const _targetPos = new THREE.Vector3();
const _lookAt = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _up = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _shakeQ = new THREE.Quaternion();
const _euler = new THREE.Euler();

export class CameraController {
  /** @param {THREE.PerspectiveCamera} camera */
  constructor(camera) {
    this.camera = camera;
    this.mode = 0;
    this.transition = 1; // 0..1 progress of the mode transition
    this.trauma = 0;
    this.shakeScale = 1; // user setting (0 = off)
    this.noise = new SimplexNoise(mulberry32(1337));
    this.time = 0;
    this.fov = MODE_CONFIG[0].fov;
    this.basePosition = new THREE.Vector3(0, 3, 12);
    this.baseQuaternion = new THREE.Quaternion();
    this.extraFov = 0; // set by the game for boost / hyperspace
    this.menuAngle = 0;
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.transition = 0;
  }

  cycleMode() {
    this.setMode((this.mode + 1) % CAMERA_MODES.length);
    return CAMERA_MODES[this.mode];
  }

  get modeName() {
    return CAMERA_MODES[this.mode];
  }

  /** Adds shake trauma (0..1). */
  addTrauma(amount) {
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  /** Instantly places the camera at the current target (used on restart). */
  snap(player) {
    this._computeTarget(player, 0);
    this.basePosition.copy(_targetPos);
    _m.lookAt(_targetPos, _lookAt, _up);
    this.baseQuaternion.setFromRotationMatrix(_m);
    this.transition = 1;
  }

  _computeTarget(player, time) {
    const p = player.group.position;
    _up.set(0, 1, 0);
    switch (this.mode) {
      case 1: {
        // Cockpit: eye point inside the canopy, looking down the ship's nose.
        player.getCockpitWorldPosition(_targetPos);
        player.getForward(_tmp);
        _lookAt.copy(_targetPos).addScaledVector(_tmp, 60);
        player.getUp(_up);
        _up.lerp(_tmp.set(0, 1, 0), 0.45).normalize();
        break;
      }
      case 2: {
        const swayX = Math.sin(time * 0.23) * 1.6;
        const swayY = Math.cos(time * 0.17) * 0.8;
        _targetPos.set(p.x * 0.7 + 7.5 + swayX, p.y * 0.7 + 3.6 + swayY, 17);
        _lookAt.set(p.x * 0.85, p.y * 0.85 + 0.2, p.z - 10);
        break;
      }
      default: {
        _targetPos.set(p.x * 0.82, p.y * 0.8 + 2.3, p.z + 9.6 + player.boostAmount * 1.6);
        _lookAt.set(p.x * 0.62, p.y * 0.62 + 0.7, p.z - 26);
        // slight roll with the ship's bank for a sense of motion
        _up.set(Math.sin(-player.bank * 0.12), 1, 0).normalize();
        break;
      }
    }
  }

  /**
   * Gameplay update.
   * @param {number} dt
   * @param {import('../entities/Player.js').Player} player
   */
  update(dt, player) {
    this.time += dt;
    this._computeTarget(player, this.time);

    this.transition = Math.min(1, this.transition + dt / 0.9);
    const cfg = MODE_CONFIG[this.mode];
    const ease = Easing.inOutCubic(this.transition);
    // During a transition the rig is soft (glides); afterwards the mode's own stiffness applies.
    const lag = this.transition < 1 ? 2.2 + (cfg.lag - 2.2) * ease * ease : cfg.lag;
    const f = dampFactor(lag, dt);
    this.basePosition.lerp(_targetPos, f);
    _m.lookAt(this.basePosition, _lookAt, _up);
    _q.setFromRotationMatrix(_m);
    this.baseQuaternion.slerp(_q, dampFactor(lag * 1.2, dt));

    this.fov = damp(this.fov, cfg.fov + this.extraFov, 4, dt);
    this._applyShake(dt);
  }

  /** Main-menu orbit around the showcase ship. */
  updateMenu(dt, target, hangar = false) {
    this.time += dt;
    this.menuAngle += dt * 0.12;
    const a = this.menuAngle;
    _targetPos.set(target.x + Math.sin(a) * 9.5 - 3.2, target.y + 2.4 + Math.sin(a * 0.7) * 1.3, target.z + Math.cos(a) * 9.5);
    _lookAt.set(target.x - 2.6, target.y + 0.3, target.z);
    _up.set(0, 1, 0);
    if (hangar) {
      const compact = window.innerWidth <= 880;
      const offset = Math.min(5, this.camera.aspect * 2.3);
      _targetPos.set(5.2, 5.6, 6.8);
      _lookAt.copy(target);
      _tmp.crossVectors(_targetPos, _up).normalize();
      if (compact) {
        _targetPos.multiplyScalar(1.85);
        _tmp.cross(_targetPos).normalize().multiplyScalar(-5.2);
      } else {
        _tmp.multiplyScalar(offset);
      }
      _lookAt.add(_tmp);
      _targetPos.add(target).add(_tmp);
    }
    const f = dampFactor(2.5, dt);
    this.basePosition.lerp(_targetPos, f);
    _m.lookAt(this.basePosition, _lookAt, _up);
    _q.setFromRotationMatrix(_m);
    this.baseQuaternion.slerp(_q, f);
    this.fov = damp(this.fov, 48, 3, dt);
    this._applyShake(dt);
  }

  /** Free cinematic update used by the death / victory sequences. */
  updateOrbit(dt, target, distance = 16, height = 4) {
    this.time += dt;
    this.menuAngle += dt * 0.18;
    _targetPos.set(target.x + Math.sin(this.menuAngle) * distance, target.y + height, target.z + Math.cos(this.menuAngle) * distance);
    _lookAt.copy(target);
    _up.set(0, 1, 0);
    const f = dampFactor(1.8, dt);
    this.basePosition.lerp(_targetPos, f);
    _m.lookAt(this.basePosition, _lookAt, _up);
    _q.setFromRotationMatrix(_m);
    this.baseQuaternion.slerp(_q, f);
    this.fov = damp(this.fov, 55 + this.extraFov, 3, dt);
    this._applyShake(dt);
  }

  _applyShake(dt) {
    const cam = this.camera;
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    const shake = this.trauma * this.trauma * this.shakeScale;
    const t = this.time * 22;
    const n = this.noise;
    cam.position.copy(this.basePosition);
    cam.quaternion.copy(this.baseQuaternion);
    if (shake > 0.0001) {
      _tmp.set(n.noise3(t, 0, 0) * 0.55, n.noise3(0, t, 0) * 0.4, 0).multiplyScalar(shake);
      _tmp.applyQuaternion(this.baseQuaternion);
      cam.position.add(_tmp);
      _euler.set(n.noise3(t, 10, 0) * 0.02 * shake, n.noise3(t, 20, 0) * 0.02 * shake, n.noise3(t, 30, 0) * 0.05 * shake);
      _shakeQ.setFromEuler(_euler);
      cam.quaternion.multiply(_shakeQ);
    }
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }
}
