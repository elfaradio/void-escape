/**
 * Power-ups
 * ---------------------------------------------------------------------------
 * Five collectible types, each with its own procedural emblem, colour, glow
 * sprite and rotating holographic frame:
 *
 *   repair      +25 hull integrity
 *   energy      +20 energy (energy crystal)
 *   shield      8 s of full protection + shield recharge
 *   rapid       10 s of doubled fire rate with no energy cost
 *   multiplier  15 s of double points
 *   core        data core: mission objective in the Minefield
 *
 * Power-ups are pooled, drift towards the player with the world scroll and
 * are magnetically pulled in when the ship flies close.
 */
import * as THREE from 'three';
import { box, cylinderZ, mergeParts } from '../utils/GeometryUtils.js';
import { glowSpriteMaterial } from '../models/Materials.js';
import { randRange, damp } from '../utils/MathUtils.js';

export const POWERUP_TYPES = {
  repair: { label: 'REPAIR KIT', message: '+25 HULL INTEGRITY', color: [0.35, 2.6, 0.8], css: '#4dff9a' },
  energy: { label: 'ENERGY CRYSTAL', message: '+20 ENERGY', color: [0.35, 2.1, 3.2], css: '#5ff3ff' },
  shield: { label: 'SHIELD BOOSTER', message: 'SHIELD BOOST — 8s PROTECTION', color: [0.6, 1.0, 3.6], css: '#7fb2ff' },
  rapid: { label: 'RAPID FIRE', message: 'RAPID FIRE — 10s', color: [3.2, 1.4, 0.25], css: '#ffb347' },
  multiplier: { label: 'SCORE MULTIPLIER', message: 'DOUBLE POINTS — 15s', color: [2.8, 0.55, 2.5], css: '#ff6bf0' },
  core: { label: 'DATA CORE', message: 'MISSION OBJECTIVE — MINEFIELD', color: [3.4, 2.4, 0.5], css: '#ffd76a' },
};

const POOL_PER_TYPE = 3;
const _v = new THREE.Vector3();

function createEmblem(type) {
  switch (type) {
    case 'repair':
      return mergeParts([box(0.36, 1.1, 0.3, [0, 0, 0]), box(1.1, 0.36, 0.3, [0, 0, 0])], 0.5);
    case 'energy': {
      const a = new THREE.OctahedronGeometry(0.62, 0);
      a.scale(0.7, 1.45, 0.7);
      const b = new THREE.OctahedronGeometry(0.25, 0);
      b.scale(0.7, 1.4, 0.7);
      b.translate(0.55, -0.35, 0.1);
      const c = new THREE.OctahedronGeometry(0.2, 0);
      c.scale(0.7, 1.4, 0.7);
      c.translate(-0.5, -0.45, -0.1);
      return mergeParts([a, b, c], 0.2);
    }
    case 'shield':
      return mergeParts([new THREE.IcosahedronGeometry(0.62, 1)], 0.3);
    case 'core': {
      // armoured data cube with a glowing octahedral heart
      const parts = [];
      for (const [x, y, z] of [[1, 1, 1], [-1, 1, 1], [1, -1, 1], [-1, -1, 1], [1, 1, -1], [-1, 1, -1], [1, -1, -1], [-1, -1, -1]]) {
        parts.push(box(0.32, 0.32, 0.32, [x * 0.42, y * 0.42, z * 0.42]));
      }
      parts.push(new THREE.OctahedronGeometry(0.42, 0));
      return mergeParts(parts, 0.3);
    }
    case 'rapid': {
      // three upward chevron "rounds"
      const parts = [];
      for (let i = 0; i < 3; i++) {
        const c = new THREE.ConeGeometry(0.24, 0.55, 4);
        c.translate((i - 1) * 0.38, 0.1, 0);
        parts.push(c);
        parts.push(cylinderZ(0.11, 0.11, 0.5, 8, [(i - 1) * 0.38, -0.22, 0], [Math.PI / 2, 0, 0]));
      }
      return mergeParts(parts, 0.4);
    }
    default:
      return mergeParts([new THREE.TorusKnotGeometry(0.42, 0.13, 64, 8, 2, 3)], 0.8);
  }
}

class PowerUp {
  constructor(manager, type, mats) {
    this.type = type;
    const def = POWERUP_TYPES[type];
    this.color = new THREE.Color(...def.color);
    this.group = new THREE.Group();
    this.group.visible = false;

    this.coreMaterial = manager.coreMaterials[type];
    this.core = new THREE.Mesh(manager.emblems[type], this.coreMaterial);
    this.group.add(this.core);
    if (type === 'shield' || type === 'core') {
      this.cage = new THREE.Mesh(manager.cageGeometry, manager.cageMaterials[type]);
      this.group.add(this.cage);
    }
    this.frame = new THREE.Mesh(manager.frameGeometry, mats.playerTrim);
    this.group.add(this.frame);
    this.frameGlow = new THREE.Mesh(manager.frameGlowGeometry, manager.frameGlowMaterials[type]);
    this.frame.add(this.frameGlow);
    this.sprite = new THREE.Sprite(glowSpriteMaterial(mats.textures.glowTexture, this.color.clone().multiplyScalar(0.7)));
    this.sprite.scale.setScalar(4.2);
    this.group.add(this.sprite);

    this.active = false;
    this.position = this.group.position;
    this.velocity = new THREE.Vector3();
    this.age = 0;
    this.magnet = 0;
  }
}

export class PowerUpManager {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    const mats = game.materials;
    this.emblems = {};
    this.coreMaterials = {};
    this.frameGlowMaterials = {};
    this.cageMaterials = {};
    this.frameGeometry = new THREE.TorusGeometry(1.15, 0.07, 8, 40);
    this.frameGlowGeometry = new THREE.TorusGeometry(1.15, 0.025, 6, 40);
    this.frameGlowGeometry.translate(0, 0, 0.06);
    this.cageGeometry = new THREE.IcosahedronGeometry(0.9, 1);
    this.items = [];
    for (const type in POWERUP_TYPES) {
      const c = new THREE.Color(...POWERUP_TYPES[type].color);
      this.emblems[type] = createEmblem(type);
      this.coreMaterials[type] = new THREE.MeshStandardMaterial({
        color: c.clone().multiplyScalar(0.2),
        emissive: c,
        emissiveIntensity: 1.0,
        metalness: 0.3,
        roughness: 0.25,
      });
      this.frameGlowMaterials[type] = new THREE.MeshBasicMaterial({ color: c, toneMapped: false });
      this.cageMaterials[type] = new THREE.MeshBasicMaterial({
        color: c.clone().multiplyScalar(0.6),
        wireframe: true,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      for (let i = 0; i < POOL_PER_TYPE; i++) {
        const p = new PowerUp(this, type, mats);
        game.scene.add(p.group);
        this.items.push(p);
      }
    }
  }

  get activeCount() {
    let n = 0;
    for (const p of this.items) if (p.active) n++;
    return n;
  }

  /** Spawns a power-up of the given type ahead of the player. */
  spawn(type, position = null) {
    const p = this.items.find((it) => it.type === type && !it.active);
    if (!p) return null;
    p.active = true;
    p.age = 0;
    p.magnet = 0;
    p.group.visible = true;
    if (position) {
      p.position.copy(position);
      p.velocity.set(randRange(-1.5, 1.5), randRange(-1.5, 1.5), 0);
    } else {
      p.position.set(randRange(-13, 13), randRange(-7, 7), -420);
      p.velocity.set(0, 0, 0);
    }
    return p;
  }

  update(dt, worldSpeed, inPlay = true) {
    const player = this.game.player;
    const ppos = player.position;
    const t = this.game.elapsed;
    for (const p of this.items) {
      if (!p.active) continue;
      p.age += dt;
      const previousZ = p.position.z;
      p.position.addScaledVector(p.velocity, dt);
      p.position.z += worldSpeed * dt;
      p.velocity.multiplyScalar(Math.exp(-1.2 * dt));

      // magnetic pull when the ship is near
      if (inPlay && player.alive) {
        _v.subVectors(ppos, p.position);
        // At boosted speed a pickup can cross the whole collection sphere in one frame.
        const gap = ppos.z - THREE.MathUtils.clamp(ppos.z, previousZ, p.position.z);
        if (_v.x * _v.x + _v.y * _v.y + gap * gap < 2.4 * 2.4) {
          this.collect(p);
          continue;
        }
        const d = _v.length();
        if (d < 9 && p.position.z > -14) {
          p.magnet = Math.min(1, p.magnet + dt * 3);
          p.position.addScaledVector(_v.normalize(), Math.min(d, (12 + 50 * p.magnet) * dt));
        }
      }

      // animation: spin, bob, pulsing glow
      p.core.rotation.y += dt * 1.6;
      p.core.rotation.x = Math.sin(p.age * 1.3) * 0.35;
      p.frame.rotation.x += dt * 1.2;
      p.frame.rotation.y += dt * 0.7;
      if (p.cage) p.cage.rotation.y -= dt * 0.9;
      const pulse = 0.8 + 0.2 * Math.sin(t * 5 + p.age * 2);
      p.sprite.scale.setScalar(4.2 * pulse);
      p.group.position.y += Math.sin(p.age * 2.2) * 0.4 * dt;

      if (p.position.z > 25) this.release(p);
    }
  }

  collect(p) {
    const game = this.game;
    const def = POWERUP_TYPES[p.type];
    const player = game.player;
    switch (p.type) {
      case 'repair':
        player.repair(25);
        break;
      case 'energy':
        player.addEnergy(20);
        break;
      case 'shield':
        player.applyShieldBoost(8);
        break;
      case 'rapid':
        player.rapidFireTime = 10;
        break;
      case 'multiplier':
        game.score.activateMultiplier(15);
        break;
    }
    game.effects.burst(p.position, p.color);
    game.audio.playPowerUp(p.type);
    game.onPowerUpCollected(p.type, def, p.position);
    this.release(p);
  }

  release(p) {
    p.active = false;
    p.group.visible = false;
  }

  clear() {
    for (const p of this.items) this.release(p);
  }
}
