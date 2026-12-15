/**
 * CourseSystem
 * ---------------------------------------------------------------------------
 * Obstacle-course elements used by THE GAUNTLET, MINEFIELD and ENDLESS RUN:
 *
 *   NavGate     glowing ring: fly through its centre (objective + streak bonus)
 *   Barrier     energy wall across the whole flight corridor with one opening
 *   LaserFence  emitter rails with one or two sweeping beams
 *   Shards      trails of small collectible crystals (one InstancedMesh)
 *   Mine        proximity mine: arms when the ship gets close, can be shot
 *
 * Endless Run adds obstacles that need an action, not just steering:
 *
 *   BlastDoor   armoured door across the whole corridor. Shoot its locks and
 *               the halves slide apart; reach it closed and you smash into it
 *   Warden      blockade ship parked in a barrier's only opening. Destroy it
 *               to clear the way (an energy barrier carries it)
 *   Rotor       spinning laser blades: pass between them
 *   (sliding)   barriers whose opening moves from side to side
 *
 * Everything lives in world space and scrolls towards the player (+Z) with the
 * world speed. Gates, barriers, doors, fences and rotors are resolved in the
 * frame they cross the ship's plane (z = player z): an exact and cheap test
 * for objects that are thin in Z. A distance-based generator lays out
 * "segments" (gate slaloms, barriers, fences, shard trails, mine clusters,
 * doors, blockades, rotors) using weights that the LevelManager supplies, so
 * each level gets its own mix.
 */
import * as THREE from 'three';
import { mergeParts } from '../utils/GeometryUtils.js';
import { glowSpriteMaterial } from '../models/Materials.js';
import { createEnemyModel } from '../models/EnemyModels.js';
import { PLAYER_BOUNDS } from '../entities/Player.js';
import { COINS, formatCoins } from './ScoreManager.js';
import { clamp, Easing, lerp, randRange, randSign, weightedPick } from '../utils/MathUtils.js';

const SPAWN_Z = -450;
const DESPAWN_Z = 40;
/** Half extents of barriers / fences: a little wider than the flight box. */
const WALL_X = PLAYER_BOUNDS.x + 8;
const WALL_Y = PLAYER_BOUNDS.y + 5;
const GATE_RADIUS = 4.4;
/** Corridor half extents and gate size, for the HUD radar. */
export const COURSE_LAYOUT = { wallX: WALL_X, wallY: WALL_Y, gateRadius: GATE_RADIUS };
const SHARD_CAPACITY = 220;
const MINE_RADIUS = 1.3;
const MINE_TRIGGER = 9;
const MINE_PROXIMITY = 3.6;
const MINE_BLAST = 5;
/** Blast doors: hit points per lock and half-width of the opening once blown. */
const LOCK_HP = 40;
const DOOR_OPEN_HALF = 9.5;
/** Laser rotor: blade reach from the hub and the hub's own radius. */
const ROTOR_REACH = 28;
const ROTOR_HUB = 2.4;
const WARDEN_SCALE = 1.7;
/** Passing a beam closer than this (beyond the hit distance) is a "close call". */
const CLOSE_CALL = 1.8;

export const COURSE_SCORES = {
  gate: 150,
  gateStreak: 50,
  barrier: 100,
  shard: 10,
  mine: 60,
  lock: 40,
  door: 200,
  blockade: 400,
  rotor: 100,
  closeCall: 50,
};
export const COURSE_DAMAGE = { barrier: 26, fence: 20, mine: 22, door: 36, blockade: 34, rotor: 22 };

const hdr = (r, g, b) => new THREE.Color(r, g, b);
const GATE_IDLE = hdr(0.28, 2.0, 1.45);
const PAYOUT = { glow: hdr(1, 0.55, 0.09), color: '#ffd76a', label: `+${COINS.gate / 1000}K COINS` };
const SERVICE = { glow: hdr(0.06, 0.52, 1), color: '#66dfff', label: 'REPAIR + F' };
const ARC = { glow: hdr(0.52, 0.22, 1), color: '#d3baff' };
const CALM_GATE = hdr(0.08, 0.72, 0.42);
const CALM_SHARD = hdr(1.1, 0.62, 0.08);
const GOLD_SHARD = hdr(3.4, 2.3, 0.55);
export const RUSH_CHAIN = 6;
const RUSH_DURATION = 8;
const GATE_PASS = hdr(0.6, 4.5, 1.2);
const GATE_MISS = hdr(4.5, 0.4, 0.3);
const SAFE_GLOW = hdr(0.4, 3.2, 1.45);
const BLOCKED_GLOW = hdr(3.4, 0.35, 0.25);
const BEAM_CORE = hdr(5, 0.42, 0.28);
const BEAM_GLOW_OPACITY = 0.4;
const SEAM_LOCKED = hdr(3.6, 0.95, 0.15);
const LOCK_CORE = hdr(5.2, 0.55, 0.3);
const LOCK_FLASH = hdr(6, 6, 6);
const ROTOR_CORE = hdr(4.2, 0.45, 3.0);
const ROTOR_GLOW_OPACITY = 0.38;
const WARDEN_FLASH = hdr(1.6, 1.4, 1.3);
/** Faint red self-illumination so the blockade ship reads against its own shield. */
const WARDEN_GLOW = hdr(0.22, 0.05, 0.04);
const PLUG_COLOR = hdr(1.5, 0.48, 0.08);
/** Close-up dimming: emissive course parts would otherwise bloom over the whole screen. */
const nearFade = (ahead) => clamp((ahead - 3) / 35, 0.22, 1);
const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();

// ---------------------------------------------------------------------------
// Barrier force-field shader: hexagon lattice + scan lines in world space, so
// panels of any size share one material without stretching.
// ---------------------------------------------------------------------------

const FIELD_VERTEX = /* glsl */ `
  varying vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const FIELD_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uFlash;
  varying vec3 vWorld;

  float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, normalize(vec2(1.0, 1.7320508))), p.x);
  }

  void main() {
    vec2 uv = vWorld.xy * 0.42;
    vec2 r = vec2(1.0, 1.7320508);
    vec2 h = r * 0.5;
    vec2 a = mod(uv, r) - h;
    vec2 b = mod(uv - h, r) - h;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    float edge = smoothstep(0.41, 0.49, hexDist(gv));
    float scan = 0.5 + 0.5 * sin(vWorld.y * 2.4 - uTime * 7.0);
    float ripple = 0.5 + 0.5 * sin(length(vWorld.xy) * 0.8 - uTime * 3.0);
    float alpha = 0.06 + edge * 0.38 + scan * 0.05 + ripple * 0.03 + uFlash * 0.45;
    // fade in out of the distance (custom shader: no scene fog)
    alpha *= smoothstep(-520.0, -320.0, vWorld.z);
    // ... and out once it reaches the ship, before it sweeps across the camera
    alpha *= 1.0 - smoothstep(-8.0, 1.0, vWorld.z);
    gl_FragColor = vec4(uColor * (0.5 + edge * 1.8 + uFlash * 2.5), alpha);
  }
`;

/**
 * Blast-door armour: riveted plates with a yellow/black hazard band along the
 * seam edge (right side of the texture). The emissive map lights only the
 * hazard stripes, so the door reads from far away in every theme.
 */
function createDoorTextures(size = 512) {
  const make = () => {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    return c;
  };
  const base = make();
  const glow = make();
  const g = base.getContext('2d');
  const e = glow.getContext('2d');
  const S = size;
  const band = Math.round(S * 0.84);
  e.fillStyle = '#000';
  e.fillRect(0, 0, S, S);
  g.fillStyle = '#23272d';
  g.fillRect(0, 0, S, S);

  const cols = 3;
  const rows = 4;
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const w = band / cols;
      const h = S / rows;
      const x0 = i * w;
      const y0 = j * h;
      const shade = 58 + ((i * 7 + j * 13) % 5) * 7;
      g.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 11})`;
      g.fillRect(x0 + 4, y0 + 4, w - 8, h - 8);
      g.lineWidth = 2;
      g.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      g.beginPath();
      g.moveTo(x0 + 5, y0 + h - 5);
      g.lineTo(x0 + 5, y0 + 5);
      g.lineTo(x0 + w - 5, y0 + 5);
      g.stroke();
      g.strokeStyle = 'rgba(0, 0, 0, 0.5)';
      g.beginPath();
      g.moveTo(x0 + w - 5, y0 + 5);
      g.lineTo(x0 + w - 5, y0 + h - 5);
      g.lineTo(x0 + 5, y0 + h - 5);
      g.stroke();
      g.fillStyle = 'rgba(16, 18, 22, 0.95)';
      for (const [rx, ry] of [[13, 13], [w - 13, 13], [13, h - 13], [w - 13, h - 13]]) {
        g.beginPath();
        g.arc(x0 + rx, y0 + ry, 3.2, 0, Math.PI * 2);
        g.fill();
      }
      if ((i + j) % 3 === 1) {
        g.fillStyle = 'rgba(8, 10, 13, 0.85)';
        for (let k = 0; k < 5; k++) g.fillRect(x0 + w * 0.22, y0 + h * 0.3 + k * 11, w * 0.56, 5);
      }
    }
  }

  // hazard band
  g.fillStyle = '#131417';
  g.fillRect(band, 0, S - band, S);
  const bw = S - band;
  for (const [ctx, col] of [[g, '#e8a81c'], [e, '#6a4608']]) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(band, 0, bw, S);
    ctx.clip();
    ctx.fillStyle = col;
    for (let y = -bw; y < S + bw; y += 46) {
      ctx.beginPath();
      ctx.moveTo(band, y);
      ctx.lineTo(S, y - bw);
      ctx.lineTo(S, y - bw + 23);
      ctx.lineTo(band, y + 23);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  g.fillStyle = '#0c0d10';
  g.fillRect(band - 4, 0, 6, S);

  const map = new THREE.CanvasTexture(base);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const emissiveMap = new THREE.CanvasTexture(glow);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  return { map, emissiveMap };
}

// ---------------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------------

class NavGate {
  constructor(shared) {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.glowMaterial = shared.gateGlow.clone();
    this.discMaterial = shared.gateDisc.clone();
    this.group.add(new THREE.Mesh(shared.gateFrame, shared.frameMaterial));
    this.ring = new THREE.Mesh(shared.gateRing, this.glowMaterial);
    this.ring.position.z = 0.25;
    this.group.add(this.ring);
    this.markers = new THREE.Mesh(shared.gateMarkers, this.glowMaterial);
    this.group.add(this.markers);
    this.disc = new THREE.Mesh(shared.gateDiscGeometry, this.discMaterial);
    this.group.add(this.disc);
    this.position = this.group.position;
    this.active = false;
    this.resolved = false;
    this.flash = 0;
  }
}

class Barrier {
  constructor(shared) {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.material = shared.field.clone();
    this.panels = [];
    for (let i = 0; i < 4; i++) {
      const panel = new THREE.Mesh(shared.unitPlane, this.material);
      this.group.add(panel);
      this.panels.push(panel);
    }
    // outer frame: two posts and two beams
    this.frame = [];
    for (let i = 0; i < 4; i++) {
      const beam = new THREE.Mesh(shared.unitBox, shared.frameMaterial);
      this.group.add(beam);
      this.frame.push(beam);
    }
    // shield a blockade ship projects across the opening (hidden otherwise)
    this.plugMaterial = shared.field.clone();
    this.plugMaterial.uniforms.uColor.value.copy(PLUG_COLOR);
    this.plug = new THREE.Mesh(shared.unitPlane, this.plugMaterial);
    this.plug.visible = false;
    this.group.add(this.plug);
    // glowing outline of the opening
    this.outlineMaterial = shared.safeGlow.clone();
    this.outline = [];
    for (let i = 0; i < 4; i++) {
      const strip = new THREE.Mesh(shared.unitBox, this.outlineMaterial);
      this.group.add(strip);
      this.outline.push(strip);
    }
    this.position = this.group.position;
    this.active = false;
    this.resolved = false;
    this.gap = { x: 0, y: 0, hw: 5, hh: 4 };
    /** Sliding opening: { axis: 'x'|'y', base, amp, freq, phase } or null. */
    this.slide = null;
    /** Blockade ship plugging the opening (Warden) or null. */
    this.warden = null;
    this.age = 0;
    this.openFlash = 0;
  }

  layout(gx, gy, hw, hh) {
    this.gap.x = gx;
    this.gap.y = gy;
    this.gap.hw = hw;
    this.gap.hh = hh;
    const X = WALL_X;
    const Y = WALL_Y;
    const rects = [
      [-X, gx - hw, -Y, Y], // left
      [gx + hw, X, -Y, Y], // right
      [gx - hw, gx + hw, gy + hh, Y], // top
      [gx - hw, gx + hw, -Y, gy - hh], // bottom
    ];
    rects.forEach(([x0, x1, y0, y1], i) => {
      const p = this.panels[i];
      const w = x1 - x0;
      const h = y1 - y0;
      p.visible = w > 0.05 && h > 0.05;
      p.scale.set(Math.max(w, 0.01), Math.max(h, 0.01), 1);
      p.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0);
    });
    const t = 0.7;
    const [left, right, top, bottom] = this.frame;
    left.scale.set(t * 1.6, Y * 2 + t * 2, t * 1.6);
    left.position.set(-X - t * 0.8, 0, 0);
    right.scale.copy(left.scale);
    right.position.set(X + t * 0.8, 0, 0);
    top.scale.set(X * 2 + t * 3.2, t, t);
    top.position.set(0, Y + t / 2, 0);
    bottom.scale.copy(top.scale);
    bottom.position.set(0, -Y - t / 2, 0);
    const s = 0.22;
    const [oTop, oBottom, oLeft, oRight] = this.outline;
    oTop.scale.set(hw * 2 + s * 2, s, s);
    oTop.position.set(gx, gy + hh, 0.1);
    oBottom.scale.copy(oTop.scale);
    oBottom.position.set(gx, gy - hh, 0.1);
    oLeft.scale.set(s, hh * 2, s);
    oLeft.position.set(gx - hw, gy, 0.1);
    oRight.scale.copy(oLeft.scale);
    oRight.position.set(gx + hw, gy, 0.1);
    this.plug.scale.set(hw * 2, hh * 2, 1);
    this.plug.position.set(gx, gy, 0);
  }
}

class LaserFence {
  constructor(shared) {
    this.group = new THREE.Group();
    this.group.visible = false;
    // rails: [left, right] for horizontal beams, [top, bottom] for vertical ones
    this.rails = [];
    for (let i = 0; i < 4; i++) {
      const rail = new THREE.Mesh(shared.unitBox, shared.frameMaterial);
      this.group.add(rail);
      this.rails.push(rail);
    }
    const X = WALL_X;
    const Y = WALL_Y;
    this.rails[0].scale.set(0.6, Y * 2, 0.6);
    this.rails[0].position.set(-X, 0, 0);
    this.rails[1].scale.set(0.6, Y * 2, 0.6);
    this.rails[1].position.set(X, 0, 0);
    this.rails[2].scale.set(X * 2, 0.6, 0.6);
    this.rails[2].position.set(0, Y, 0);
    this.rails[3].scale.set(X * 2, 0.6, 0.6);
    this.rails[3].position.set(0, -Y, 0);
    this.beamMaterial = shared.beamMaterial.clone();
    this.glowMaterial = shared.beamGlowMaterial.clone();
    this.beams = [];
    for (let i = 0; i < 2; i++) {
      const beam = new THREE.Group();
      beam.add(new THREE.Mesh(shared.beamCore, this.beamMaterial));
      beam.add(new THREE.Mesh(shared.beamGlow, this.glowMaterial));
      const e1 = new THREE.Mesh(shared.emitter, shared.emitterMaterial);
      const e2 = new THREE.Mesh(shared.emitter, shared.emitterMaterial);
      beam.add(e1, e2);
      beam.userData.emitters = [e1, e2];
      this.group.add(beam);
      this.beams.push({ mesh: beam, axis: 'h', base: 0, amp: 0, freq: 1, phase: 0, offset: 0, used: false });
    }
    this.position = this.group.position;
    this.active = false;
    this.resolved = false;
    this.age = 0;
  }

  setBeam(i, axis, base, amp, freq, phase) {
    const b = this.beams[i];
    b.used = true;
    b.axis = axis;
    b.base = base;
    b.amp = amp;
    b.freq = freq;
    b.phase = phase;
    const mesh = b.mesh;
    mesh.visible = true;
    const [core, glow] = mesh.children;
    const [e1, e2] = mesh.userData.emitters;
    if (axis === 'h') {
      core.rotation.set(0, 0, Math.PI / 2);
      glow.rotation.set(0, 0, Math.PI / 2);
      core.scale.set(1, WALL_X * 2, 1);
      glow.scale.set(1, WALL_X * 2, 1);
      e1.position.set(-WALL_X, 0, 0);
      e2.position.set(WALL_X, 0, 0);
    } else {
      core.rotation.set(0, 0, 0);
      glow.rotation.set(0, 0, 0);
      core.scale.set(1, WALL_Y * 2, 1);
      glow.scale.set(1, WALL_Y * 2, 1);
      e1.position.set(0, -WALL_Y, 0);
      e2.position.set(0, WALL_Y, 0);
    }
    this.rails[0].visible = this.rails[1].visible = this.beams.some((bb) => bb.used && bb.axis === 'h');
    this.rails[2].visible = this.rails[3].visible = this.beams.some((bb) => bb.used && bb.axis === 'v');
  }

  /** Current beam offset (y for horizontal beams, x for vertical ones). */
  beamOffset(b) {
    const limit = b.axis === 'h' ? PLAYER_BOUNDS.y + 0.5 : PLAYER_BOUNDS.x + 0.5;
    return clamp(b.base + Math.sin(this.age * b.freq + b.phase) * b.amp, -limit, limit);
  }
}

class Mine {
  constructor(shared) {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.body = new THREE.Mesh(shared.mineBody, shared.mineMaterial);
    this.group.add(this.body);
    this.light = new THREE.Mesh(shared.mineLight, shared.mineLightMaterial);
    this.group.add(this.light);
    this.sprite = new THREE.Sprite(shared.mineSprite);
    this.sprite.scale.setScalar(3);
    this.group.add(this.sprite);
    this.position = this.group.position;
    this.velocity = new THREE.Vector3();
    this.radius = MINE_RADIUS;
    this.active = false;
    this.state = 'idle';
    this.fuse = 0;
    this.age = 0;
    this.byPlayer = false;
  }
}

/**
 * Armoured door spanning the corridor. Two halves meet at a seam; up to three
 * locks sit on the seam. Each half is a group whose origin is the seam, so
 * opening is a single translation per half.
 */
class BlastDoor {
  constructor(shared) {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.seamMaterial = shared.seamGlow.clone();
    this.halves = [];
    for (let i = 0; i < 2; i++) {
      const half = new THREE.Group();
      const panel = new THREE.Mesh(shared.unitBox, shared.doorMaterial);
      // the right half is the left one turned around: hazard band on its seam edge too
      if (i === 1) panel.rotation.z = Math.PI;
      half.add(panel);
      const seam = new THREE.Mesh(shared.unitBox, this.seamMaterial);
      half.add(seam);
      this.group.add(half);
      this.halves.push({ group: half, panel, seam });
    }
    // frame: deep side slots the halves retract into, plus top and bottom beams
    const X = WALL_X + 2;
    const Y = WALL_Y + 1;
    const frame = [];
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(shared.unitBox, shared.doorFrameMaterial);
      this.group.add(m);
      frame.push(m);
    }
    const slot = DOOR_OPEN_HALF + 2.6;
    frame[0].scale.set(slot, Y * 2 + 2.4, 3.4);
    frame[0].position.set(-X - slot / 2 + 0.4, 0, 0);
    frame[1].scale.copy(frame[0].scale);
    frame[1].position.set(X + slot / 2 - 0.4, 0, 0);
    frame[2].scale.set(X * 2 + slot * 2 - 0.8, 1.2, 3.4);
    frame[2].position.set(0, Y + 0.6, 0);
    frame[3].scale.copy(frame[2].scale);
    frame[3].position.set(0, -Y - 0.6, 0);

    this.locks = [];
    for (let i = 0; i < 3; i++) {
      const lg = new THREE.Group();
      const material = shared.lockCore.clone();
      lg.add(new THREE.Mesh(shared.lockHousing, shared.lockHousingMaterial));
      const core = new THREE.Mesh(shared.lockCoreGeometry, material);
      core.position.z = 0.4;
      lg.add(core);
      const ring = new THREE.Mesh(shared.lockRing, material);
      ring.position.z = 0.62;
      lg.add(ring);
      const sprite = new THREE.Sprite(shared.lockSprite);
      sprite.scale.setScalar(5.5);
      sprite.position.z = 1.0;
      lg.add(sprite);
      this.group.add(lg);
      this.locks.push({
        kind: 'lock',
        door: this,
        group: lg,
        material,
        ring,
        local: new THREE.Vector3(),
        world: new THREE.Vector3(),
        radius: 2.4,
        hp: LOCK_HP,
        maxHp: LOCK_HP,
        used: false,
        alive: false,
        flash: 0,
      });
    }
    this.position = this.group.position;
    this.active = false;
    this.resolved = false;
    this.state = 'locked'; // locked → opening (blown) → open
    this.open = 0;
    this.seamX = 0;
  }

  /** Places the seam at x and sizes both halves to fill the corridor. */
  layout(seamX) {
    this.seamX = seamX;
    const X = WALL_X + 2;
    const Y = WALL_Y + 1;
    const [L, R] = this.halves;
    const wl = seamX + X;
    const wr = X - seamX;
    L.group.position.set(seamX, 0, 0);
    L.panel.scale.set(wl, Y * 2, 1.6);
    L.panel.position.set(-wl / 2, 0, 0);
    L.seam.scale.set(0.35, Y * 2, 0.4);
    L.seam.position.set(-0.22, 0, 0.85);
    R.group.position.set(seamX, 0, 0);
    R.panel.scale.set(wr, Y * 2, 1.6);
    R.panel.position.set(wr / 2, 0, 0);
    R.seam.scale.set(0.35, Y * 2, 0.4);
    R.seam.position.set(0.22, 0, 0.85);
  }

  /** Half-width of the opening right now (0 while locked). */
  get openHalf() {
    return this.state === 'locked' ? 0 : Easing.outCubic(this.open) * DOOR_OPEN_HALF;
  }
}

/**
 * Blockade ship: a heavy gunship hull that hovers in a barrier's opening,
 * fires at the player and has to be destroyed before the opening is usable.
 */
class Warden {
  constructor(game) {
    const model = createEnemyModel('gunship', game.materials);
    this.model = model;
    this.root = model.root;
    this.root.rotation.order = 'YXZ';
    this.root.scale.setScalar(WARDEN_SCALE);
    this.root.visible = false;
    game.scene.add(this.root);
    this.kind = 'warden';
    this.position = this.root.position;
    this.world = this.position;
    this.radius = model.radius * WARDEN_SCALE * 0.85;
    this.active = false;
    this.barrier = null;
    this.hp = 1;
    this.maxHp = 1;
    this.flash = 0;
    this.age = 0;
    this.fireTimer = 0;
    this.fireInterval = 1.4;
    this.nextMuzzle = 0;
  }
}

/** Spinning laser blades around a hub, framed by a ring. */
class Rotor {
  constructor(shared) {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.group.add(new THREE.Mesh(shared.rotorRing, shared.frameMaterial));
    this.spinner = new THREE.Group();
    this.group.add(this.spinner);
    this.beamMaterial = shared.rotorBeam.clone();
    this.glowMaterial = shared.rotorGlow.clone();
    this.spinner.add(new THREE.Mesh(shared.rotorHub, shared.frameMaterial));
    const hubCore = new THREE.Mesh(shared.rotorHubCore, this.beamMaterial);
    hubCore.position.z = 0.7;
    this.spinner.add(hubCore);
    this.blades = [];
    for (let i = 0; i < 3; i++) {
      const blade = new THREE.Group();
      const core = new THREE.Mesh(shared.beamCore, this.beamMaterial);
      core.scale.set(1.6, ROTOR_REACH * 2, 1.6);
      const glow = new THREE.Mesh(shared.beamGlow, this.glowMaterial);
      glow.scale.set(1.5, ROTOR_REACH * 2, 1.5);
      blade.add(core, glow);
      this.spinner.add(blade);
      this.blades.push(blade);
    }
    this.position = this.group.position;
    this.active = false;
    this.resolved = false;
    this.angle = 0;
    this.omega = 1;
    this.count = 2;
  }

  /**
   * Distance from (x, y) to the nearest blade or the hub (0 = touching).
   * Blade i is a full line through the hub at angle angle + π/2 + i·π/count.
   */
  clearance(x, y) {
    const dx = x - this.position.x;
    const dy = y - this.position.y;
    let best = Math.hypot(dx, dy) - ROTOR_HUB;
    for (let i = 0; i < this.count; i++) {
      const a = this.angle + Math.PI / 2 + (i * Math.PI) / this.count;
      best = Math.min(best, Math.abs(dx * Math.sin(a) - dy * Math.cos(a)));
    }
    return Math.max(0, best);
  }
}

// ---------------------------------------------------------------------------
// System
// ---------------------------------------------------------------------------

export class CourseSystem {
  /** @param {import('../core/Game.js').Game} game */
  constructor(game) {
    this.game = game;
    const scene = game.scene;
    const mats = game.materials;
    const shared = this._createShared(mats);
    this.shared = shared;

    this.gates = [];
    for (let i = 0; i < 14; i++) {
      const g = new NavGate(shared);
      scene.add(g.group);
      this.gates.push(g);
    }
    this.barriers = [];
    for (let i = 0; i < 6; i++) {
      const b = new Barrier(shared);
      scene.add(b.group);
      this.barriers.push(b);
    }
    this.doors = [];
    for (let i = 0; i < 3; i++) {
      const d = new BlastDoor(shared);
      scene.add(d.group);
      this.doors.push(d);
    }
    this.wardens = [];
    for (let i = 0; i < 2; i++) this.wardens.push(new Warden(game));
    this.rotors = [];
    for (let i = 0; i < 3; i++) {
      const r = new Rotor(shared);
      scene.add(r.group);
      this.rotors.push(r);
    }
    /** Live shoot-to-pass targets (door locks, blockade ships), rebuilt every frame. */
    this.targets = [];
    this.fences = [];
    for (let i = 0; i < 5; i++) {
      const f = new LaserFence(shared);
      scene.add(f.group);
      this.fences.push(f);
    }
    this.mines = [];
    for (let i = 0; i < 24; i++) {
      const m = new Mine(shared);
      scene.add(m.group);
      this.mines.push(m);
    }

    // shards: one instanced draw call for every crystal on screen
    this.shards = [];
    for (let i = 0; i < SHARD_CAPACITY; i++) this.shards.push({ active: false, x: 0, y: 0, z: 0, spin: 0, magnet: 0 });
    this.shardMesh = new THREE.InstancedMesh(shared.shardGeometry, shared.shardMaterial, SHARD_CAPACITY);
    this.shardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shardMesh.frustumCulled = false;
    this.shardMesh.count = 0;
    scene.add(this.shardMesh);

    this.time = 0;
    this.streak = 0;
    this.shardChain = 0;
    this.shardChainTimer = 0;
    this.rushTime = 0;
    this.nextSegment = 0;
    this.lastGateX = 0;
    this.lastGateY = 0;
  }

  _createShared(mats) {
    const glowTex = mats.textures.glowTexture;
    const gateFrame = new THREE.TorusGeometry(GATE_RADIUS, 0.34, 12, 56);
    const markerParts = [];
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const chevron = new THREE.BoxGeometry(1.2, 0.3, 0.3);
      chevron.rotateZ(a + Math.PI / 2);
      chevron.translate(Math.cos(a) * (GATE_RADIUS + 0.85), Math.sin(a) * (GATE_RADIUS + 0.85), 0);
      markerParts.push(chevron);
      const tick = new THREE.BoxGeometry(0.22, 0.75, 0.25);
      tick.rotateZ(a + Math.PI / 2);
      tick.translate(Math.cos(a + 0.2) * (GATE_RADIUS + 0.55), Math.sin(a + 0.2) * (GATE_RADIUS + 0.55), 0);
      markerParts.push(tick);
    }
    const gateDisc = new THREE.MeshBasicMaterial({
      color: GATE_IDLE.clone().multiplyScalar(0.06),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    // mine: armoured sphere with contact spikes
    const mineParts = [new THREE.IcosahedronGeometry(0.95, 1)];
    const dirs = [
      [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
      [0.7, 0.7, 0], [-0.7, 0.7, 0], [0.7, -0.7, 0], [-0.7, -0.7, 0], [0, 0.7, 0.7], [0, -0.7, -0.7],
    ];
    const up = new THREE.Vector3(0, 1, 0);
    for (const d of dirs) {
      const dir = new THREE.Vector3(...d).normalize();
      const spike = new THREE.ConeGeometry(0.16, 0.75, 6);
      spike.translate(0, 1.15, 0);
      spike.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir));
      mineParts.push(spike);
    }
    const band = new THREE.TorusGeometry(0.98, 0.1, 6, 24);
    band.rotateX(Math.PI / 2);
    mineParts.push(band);

    const shardGeometry = new THREE.OctahedronGeometry(0.42, 0);
    shardGeometry.scale(0.8, 1.45, 0.8);

    // blast-door lock: hexagonal housing with latch bars across the seam
    const lockHousing = mergeParts(
      [
        new THREE.CylinderGeometry(2.3, 2.55, 1.0, 6).rotateX(Math.PI / 2),
        new THREE.BoxGeometry(2.9, 0.95, 0.8).translate(-3.6, 0, 0),
        new THREE.BoxGeometry(2.9, 0.95, 0.8).translate(3.6, 0, 0),
      ],
      0.6,
    );
    const doorTextures = createDoorTextures();

    return {
      frameMaterial: mats.playerDark,
      gateFrame,
      gateRing: new THREE.TorusGeometry(GATE_RADIUS - 0.42, 0.1, 8, 72),
      gateMarkers: mergeParts(markerParts),
      gateGlow: new THREE.MeshBasicMaterial({ color: GATE_IDLE.clone(), toneMapped: false }),
      gateDisc,
      gateDiscGeometry: new THREE.CircleGeometry(GATE_RADIUS - 0.2, 48),
      field: new THREE.ShaderMaterial({
        uniforms: { uColor: { value: hdr(1.7, 0.24, 0.13) }, uTime: { value: 0 }, uFlash: { value: 0 } },
        vertexShader: FIELD_VERTEX,
        fragmentShader: FIELD_FRAGMENT,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
      unitPlane: new THREE.PlaneGeometry(1, 1),
      unitBox: new THREE.BoxGeometry(1, 1, 1),
      safeGlow: new THREE.MeshBasicMaterial({ color: SAFE_GLOW.clone(), toneMapped: false }),
      beamCore: new THREE.CylinderGeometry(0.14, 0.14, 1, 8, 1, true),
      beamGlow: new THREE.CylinderGeometry(0.55, 0.55, 1, 12, 1, true),
      beamMaterial: new THREE.MeshBasicMaterial({ color: BEAM_CORE.clone(), toneMapped: false }),
      beamGlowMaterial: new THREE.MeshBasicMaterial({
        color: hdr(1.6, 0.12, 0.08),
        transparent: true,
        opacity: BEAM_GLOW_OPACITY,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
      emitter: new THREE.BoxGeometry(1.3, 1.3, 1.3),
      emitterMaterial: mats.enemyGlow,
      mineBody: mergeParts(mineParts, 0.6),
      mineMaterial: mats.enemyDark,
      mineLight: new THREE.SphereGeometry(0.32, 10, 8),
      mineLightMaterial: new THREE.MeshBasicMaterial({ color: hdr(7, 0.5, 0.3), toneMapped: false }),
      mineSprite: glowSpriteMaterial(glowTex, hdr(2.2, 0.25, 0.15)),
      shardGeometry,
      shardMaterial: new THREE.MeshBasicMaterial({ color: GOLD_SHARD, toneMapped: false }),
      doorMaterial: new THREE.MeshStandardMaterial({
        name: 'blastDoor',
        map: doorTextures.map,
        emissiveMap: doorTextures.emissiveMap,
        emissive: 0xffffff,
        emissiveIntensity: 1.6,
        roughness: 0.55,
        metalness: 0.7,
        envMapIntensity: 0.9,
      }),
      doorFrameMaterial: new THREE.MeshStandardMaterial({
        name: 'blastDoorFrame',
        color: 0x3a4049,
        roughness: 0.5,
        metalness: 0.85,
        envMapIntensity: 0.9,
      }),
      seamGlow: new THREE.MeshBasicMaterial({ color: SEAM_LOCKED.clone(), toneMapped: false }),
      lockHousing,
      lockHousingMaterial: mats.enemyHull,
      lockCoreGeometry: new THREE.SphereGeometry(1.05, 18, 14),
      lockRing: new THREE.TorusGeometry(1.7, 0.14, 6, 40),
      lockCore: new THREE.MeshBasicMaterial({ color: LOCK_CORE.clone(), toneMapped: false }),
      lockSprite: glowSpriteMaterial(glowTex, hdr(2.6, 0.3, 0.15)),
      rotorRing: new THREE.TorusGeometry(ROTOR_REACH + 0.6, 0.75, 8, 96),
      rotorHub: new THREE.CylinderGeometry(2.0, 2.0, 1.4, 8).rotateX(Math.PI / 2),
      rotorHubCore: new THREE.SphereGeometry(1.0, 16, 12),
      rotorBeam: new THREE.MeshBasicMaterial({ color: ROTOR_CORE.clone(), toneMapped: false }),
      rotorGlow: new THREE.MeshBasicMaterial({
        color: hdr(1.3, 0.12, 1.0),
        transparent: true,
        opacity: ROTOR_GLOW_OPACITY,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    };
  }

  // ---------------------------------------------------------------------------
  // Spawning
  // ---------------------------------------------------------------------------

  spawnGate(x, y, z = SPAWN_Z, sway = 0, reward = null) {
    const g = this.gates.find((it) => !it.active);
    if (!g) return null;
    g.active = true;
    g.resolved = false;
    g.passed = false;
    g.reward = reward;
    g.arc = null;
    g.partner = null;
    g.flash = 0;
    g.disc.visible = !this.game.level.isEndless;
    g.baseX = clamp(x, -PLAYER_BOUNDS.x + 2, PLAYER_BOUNDS.x - 2);
    g.baseY = clamp(y, -PLAYER_BOUNDS.y + 1.5, PLAYER_BOUNDS.y - 1.5);
    g.sway = sway;
    g.swayPhase = Math.random() * Math.PI * 2;
    g.position.set(g.baseX, g.baseY, z);
    g.group.rotation.set(0, 0, Math.random() * Math.PI);
    const color = reward?.glow ?? (this.game.level.isEndless ? CALM_GATE : GATE_IDLE);
    g.glowMaterial.color.copy(color);
    g.discMaterial.color.copy(color).multiplyScalar(0.05);
    g.group.visible = true;
    this.lastGateX = g.baseX;
    this.lastGateY = g.baseY;
    return g;
  }

  /**
   * @param {object|null} slide  moving opening: { axis: 'x'|'y', amp, freq } (base = the start position)
   */
  spawnBarrier(gx, gy, hw, hh, z = SPAWN_Z, slide = null) {
    const b = this.barriers.find((it) => !it.active);
    if (!b) return null;
    b.active = true;
    b.resolved = false;
    b.warden = null;
    b.age = 0;
    b.openFlash = 0;
    gx = clamp(gx, -PLAYER_BOUNDS.x + hw * 0.5, PLAYER_BOUNDS.x - hw * 0.5);
    gy = clamp(gy, -PLAYER_BOUNDS.y + hh * 0.5, PLAYER_BOUNDS.y - hh * 0.5);
    b.slide = slide ? { ...slide, base: slide.axis === 'x' ? gx : gy, phase: Math.random() * Math.PI * 2 } : null;
    b.layout(gx, gy, hw, hh);
    b.position.set(0, 0, z);
    b.material.uniforms.uFlash.value = 0;
    b.group.visible = true;
    return b;
  }

  /** Blast door with its seam at x and 1–3 locks along the seam. */
  spawnDoor(seamX, lockCount = 1, z = SPAWN_Z) {
    const d = this.doors.find((it) => !it.active);
    if (!d) return null;
    d.active = true;
    d.resolved = false;
    d.state = 'locked';
    d.open = 0;
    d.layout(clamp(seamX, -PLAYER_BOUNDS.x + 4, PLAYER_BOUNDS.x - 4));
    const ys = lockCount <= 1 ? [randRange(-3, 3)] : lockCount === 2 ? [-4.5, 4.5] : [-6, 0, 6];
    d.locks.forEach((l, i) => {
      l.used = i < ys.length;
      l.alive = l.used;
      l.hp = LOCK_HP;
      l.flash = 0;
      l.group.visible = l.used;
      l.local.set(d.seamX, ys[i] ?? 0, 1.05);
      l.group.position.copy(l.local);
      l.world.copy(l.local);
      l.world.z += z;
    });
    d.seamMaterial.color.copy(SEAM_LOCKED);
    d.position.set(0, 0, z);
    d.group.visible = true;
    return d;
  }

  /** Parks a blockade ship in a barrier's opening. */
  spawnWarden(barrier, hp, fireInterval = 1.4) {
    const w = this.wardens.find((it) => !it.active);
    if (!w || !barrier) return null;
    w.active = true;
    w.barrier = barrier;
    barrier.warden = w;
    w.hp = w.maxHp = hp;
    w.flash = 0;
    w.age = Math.random() * 5;
    w.fireTimer = randRange(1.2, 1.8);
    w.fireInterval = fireInterval;
    w.position.set(barrier.gap.x, barrier.gap.y, barrier.position.z + 1.5);
    w.root.rotation.set(0, Math.PI / 2, 0);
    w.model.hullMaterial.emissive.copy(WARDEN_GLOW);
    w.root.visible = true;
    return w;
  }

  /** Laser rotor centred at (cx, cy) with 2 or 3 blades spinning at omega rad/s. */
  spawnRotor(cx, cy, blades, omega, z = SPAWN_Z) {
    const r = this.rotors.find((it) => !it.active);
    if (!r) return null;
    r.active = true;
    r.resolved = false;
    r.count = blades;
    r.angle = Math.random() * Math.PI;
    r.omega = omega;
    r.blades.forEach((blade, i) => {
      blade.visible = i < blades;
      blade.rotation.z = (i * Math.PI) / blades;
    });
    r.position.set(cx, cy, z);
    r.spinner.rotation.z = r.angle;
    r.group.visible = true;
    return r;
  }

  /** @param {Array<[string, number, number, number, number]>} beams [axis, base, amp, freq, phase] */
  spawnFence(beams, z = SPAWN_Z) {
    const f = this.fences.find((it) => !it.active);
    if (!f) return null;
    f.active = true;
    f.resolved = false;
    f.age = randRange(0, 10);
    for (const b of f.beams) {
      b.used = false;
      b.mesh.visible = false;
    }
    beams.forEach((spec, i) => f.setBeam(i, ...spec));
    f.position.set(0, 0, z);
    f.group.visible = true;
    this._layoutFence(f);
    return f;
  }

  spawnShard(x, y, z) {
    const s = this.shards.find((it) => !it.active);
    if (!s) return null;
    s.active = true;
    s.x = x;
    s.y = y;
    s.z = z;
    s.spin = Math.random() * Math.PI * 2;
    s.magnet = 0;
    return s;
  }

  /** A line of shards from (x0, y0, z0) to (x1, y1, z1). */
  shardLine(x0, y0, z0, x1, y1, z1, count) {
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : i / (count - 1);
      this.spawnShard(lerp(x0, x1, t), lerp(y0, y1, t), lerp(z0, z1, t));
    }
  }

  spawnMine(x, y, z = SPAWN_Z, drift = 1) {
    const m = this.mines.find((it) => !it.active);
    if (!m) return null;
    m.active = true;
    m.state = 'idle';
    m.fuse = 0;
    m.age = Math.random() * 3;
    m.byPlayer = false;
    m.position.set(x, y, z);
    m.velocity.set(randRange(-1, 1) * drift, randRange(-0.7, 0.7) * drift, 0);
    m.group.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    m.spinX = randRange(-0.8, 0.8);
    m.spinY = randRange(-0.8, 0.8);
    m.group.visible = true;
    return m;
  }

  /** Mine cluster guarding a point (used for data cores in the minefield). */
  mineRing(cx, cy, z, count, radius) {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const x = clamp(cx + Math.cos(a) * radius, -PLAYER_BOUNDS.x - 2, PLAYER_BOUNDS.x + 2);
      const y = clamp(cy + Math.sin(a) * radius * 0.7, -PLAYER_BOUNDS.y - 1, PLAYER_BOUNDS.y + 1);
      this.spawnMine(x, y, z + randRange(-14, 14), 0.4);
    }
  }

  /**
   * Distance-driven generator: lays out a new segment every `spacing` units
   * of travel. cfg = { weights: {segment: weight}, spacing, intensity (1..3),
   * force (optional segment type used instead of a weighted pick) }.
   */
  runGenerator(dt, worldSpeed, cfg) {
    this.nextSegment -= worldSpeed * dt;
    if (this.nextSegment > 0) return null;
    const type = cfg.force ?? weightedPick(cfg.weights);
    const length = this.spawnSegment(type, cfg.intensity ?? 1);
    this.nextSegment = length + (cfg.spacing ?? 60) * randRange(0.85, 1.2);
    return type;
  }

  /** Spawns one course segment and returns its length along Z. */
  spawnSegment(type, intensity = 1) {
    const k = clamp((intensity - 1) / 2, 0, 1); // 0 = gentle, 1 = brutal
    const bx = PLAYER_BOUNDS.x;
    const by = PLAYER_BOUNDS.y;
    // A consistent look-ahead window keeps the opening active at low speeds.
    const z = this.game.level.isEndless ? -Math.min(450, this.game.level.endlessSpeed * 5) : SPAWN_Z;
    switch (type) {
      case 'arc': {
        // Space rings by travel time so even the slowest steering ship can follow the curve.
        const gap = Math.max(64, this.game.level.endlessSpeed * 1.45);
        const side = randSign();
        const rise = randSign();
        const arc = { hits: 0 };
        let prevX = this.lastGateX;
        let prevY = this.lastGateY;
        for (let i = 0; i < 3; i++) {
          const x = side * (i - 1) * 8;
          const y = rise * (i === 1 ? 4 : -1);
          const depth = z - i * gap;
          const gate = this.spawnGate(x, y, depth, 0, ARC);
          if (!gate) break;
          gate.arc = arc;
          gate.arcIndex = i + 1;
          const length = i === 0 ? 48 : gap;
          for (let j = 1; j <= 8; j++) {
            const t = j / 9;
            const bend = t * t * (3 - 2 * t);
            this.spawnShard(lerp(prevX, x, bend), lerp(prevY, y, bend), depth + length * (1 - t));
          }
          prevX = x;
          prevY = y;
        }
        this.prevX = prevX;
        this.prevY = prevY;
        return gap * 2 + 34;
      }
      case 'choice': {
        if (this.gates.filter(g => !g.active).length < 2) return 20;
        const side = randSign();
        const y = randRange(-3, 3);
        const gold = this.spawnGate(side * 8, y, z, 0, PAYOUT);
        const blue = this.spawnGate(-side * 8, y, z, 0, SERVICE);
        gold.partner = blue;
        blue.partner = gold;
        this.lastGateX = this.prevX = 0;
        this.lastGateY = this.prevY = y;
        return 90;
      }
      case 'gate': {
        // next gate is reachable from the last one: limited lateral jump
        const x = clamp(this.lastGateX + randRange(-11, 11), -bx + 3, bx - 3);
        const y = clamp(this.lastGateY + randRange(-6, 6), -by + 2, by - 2);
        this.spawnGate(x, y, z, k > 0.5 ? randRange(0, 2.5 * k) : 0);
        this.shardLine(lerp(this.prevX ?? 0, x, 0.2), lerp(this.prevY ?? 0, y, 0.2), z + 70, x, y, z + 14, 6);
        this.prevX = x;
        this.prevY = y;
        return 20;
      }
      case 'slalom': {
        let x = randSign() * randRange(6, 10);
        const y = randRange(-by + 3, by - 3);
        const gap = lerp(55, 42, k);
        for (let i = 0; i < 3; i++) {
          this.spawnGate(x, y + randRange(-2, 2), z - i * gap);
          this.shardLine(x * 0.2, y, z - i * gap + gap * 0.65, x, y, z - i * gap + 10, 4);
          x = -x * randRange(0.8, 1.05);
        }
        this.prevX = -x;
        this.prevY = y;
        return gap * 2 + 20;
      }
      case 'wall': {
        const hw = lerp(6.8, 4.3, k);
        const hh = lerp(5.2, 3.5, k);
        const gx = randRange(-bx + hw * 0.6, bx - hw * 0.6);
        const gy = randRange(-by + hh * 0.6, by - hh * 0.6);
        const b = this.spawnBarrier(gx, gy, hw, hh, z);
        if (b) this.shardLine(b.gap.x, b.gap.y, z + 60, b.gap.x, b.gap.y, z + 12, 5);
        return 30;
      }
      case 'fence': {
        const axis = Math.random() < 0.6 ? 'h' : 'v';
        const amp = axis === 'h' ? lerp(4, 8.5, k) : lerp(7, 14, k);
        this.spawnFence([[axis, randRange(-2, 2), amp, lerp(1.4, 2.6, k), Math.random() * 6]], z);
        return 30;
      }
      case 'crossFence': {
        this.spawnFence(
          [
            ['h', randRange(-2, 2), lerp(5, 8, k), lerp(1.3, 2.1, k), Math.random() * 6],
            ['v', randRange(-3, 3), lerp(8, 13, k), lerp(1.1, 1.9, k), Math.random() * 6],
          ],
          z,
        );
        return 34;
      }
      case 'shards': {
        const count = 14;
        const vertical = Math.random() < 0.35;
        const endless = this.game.level.isEndless;
        const amp = endless ? randRange(3, 5) : vertical ? randRange(4, 8) : randRange(5, 11);
        const length = endless ? this.game.level.endlessSpeed * 2.8 : 70;
        const base = vertical ? randRange(-bx + 3, bx - 3) : randRange(-by + 2, by - 2);
        for (let i = 0; i < count; i++) {
          const t = i / (count - 1);
          const w = Math.sin(t * Math.PI * (endless ? 1 : 2)) * amp;
          this.spawnShard(vertical ? base : w, vertical ? clamp(w, -by, by) : base, z - t * length);
        }
        return length + 5;
      }
      case 'mines': {
        const count = Math.round(lerp(3, 7, k));
        for (let i = 0; i < count; i++) {
          this.spawnMine(randRange(-bx - 2, bx + 2), randRange(-by - 1, by + 1), z - randRange(0, 45), 1);
        }
        return 50;
      }
      case 'door': {
        const locks = k < 0.3 ? 1 : k < 0.65 ? 2 : 3;
        const d = this.spawnDoor(randRange(-bx + 5, bx - 5), locks, z);
        // a shard trail leads through the seam
        if (d) this.shardLine(d.seamX, 0, z + 70, d.seamX, 0, z + 14, 5);
        return 46;
      }
      case 'blockade': {
        const hw = 7.4;
        const hh = 5.8;
        const b = this.spawnBarrier(randRange(-bx + 5, bx - 5), randRange(-by + 3, by - 3), hw, hh, z);
        if (b) this.spawnWarden(b, Math.round(lerp(120, 220, k)), lerp(1.5, 0.95, k));
        return 50;
      }
      case 'slider': {
        const axis = Math.random() < 0.7 ? 'x' : 'y';
        const hw = lerp(6.4, 4.8, k);
        const hh = lerp(5.2, 4.0, k);
        const amp = axis === 'x' ? lerp(6, 11, k) : lerp(3, 5.5, k);
        const b = this.spawnBarrier(randRange(-4, 4), randRange(-3, 3), hw, hh, z, { axis, amp, freq: lerp(0.8, 1.6, k) });
        if (b) this.shardLine(b.gap.x, b.gap.y, z + 60, b.gap.x, b.gap.y, z + 14, 4);
        return 34;
      }
      case 'rotor': {
        const blades = k < 0.45 ? 2 : 3;
        this.spawnRotor(randRange(-3, 3), randRange(-2, 2), blades, lerp(0.7, 1.4, k) * randSign(), z);
        return 36;
      }
      default:
        return 20;
    }
  }

  // ---------------------------------------------------------------------------
  // Update
  // ---------------------------------------------------------------------------

  /**
   * @param {number} dt
   * @param {number} worldSpeed
   * @param {boolean} interactive  the player can collide / collect (combat active, alive)
   */
  update(dt, worldSpeed, interactive) {
    this.time += dt;
    const scroll = worldSpeed * dt;
    const calm = this.game.level.isEndless;
    const player = this.game.player;
    const pp = player.position;
    this.shardChainTimer -= dt;
    this.rushTime = Math.max(0, this.rushTime - dt);
    if (this.shardChainTimer <= 0) this.shardChain = 0;

    // ---- gates -----------------------------------------------------------------------
    for (const g of this.gates) {
      if (!g.active) continue;
      const prevZ = g.position.z;
      g.position.z += scroll;
      if (g.sway > 0) {
        g.position.x = clamp(g.baseX + Math.sin(this.time * 1.3 + g.swayPhase) * g.sway, -PLAYER_BOUNDS.x + 2, PLAYER_BOUNDS.x - 2);
        g.position.y = clamp(g.baseY + Math.cos(this.time * 1.1 + g.swayPhase) * g.sway * 0.6, -PLAYER_BOUNDS.y + 1.5, PLAYER_BOUNDS.y - 1.5);
      }
      g.markers.rotation.z += dt * 0.8;
      if (!g.resolved && interactive && prevZ < pp.z && g.position.z >= pp.z) {
        // Both paths share one crossing plane, so only one result counts.
        g.resolved = true;
        let chosen = g;
        if (g.partner) {
          g.partner.resolved = true;
          if (Math.abs(pp.x - g.partner.position.x) < Math.abs(pp.x - g.position.x)) chosen = g.partner;
          this._release(chosen.partner);
        }
        const d = Math.hypot(pp.x - chosen.position.x, pp.y - chosen.position.y);
        if (d < GATE_RADIUS * 0.92) this._gatePassed(chosen);
        else this._gateMissed(chosen);
      }
      if (g.resolved) {
        g.flash = Math.max(0, g.flash - dt * 2.5);
        g.glowMaterial.color.copy(g.passed ? GATE_PASS : GATE_MISS).multiplyScalar(0.25 + 0.75 * g.flash);
      } else {
        const pulse = calm ? nearFade(pp.z - g.position.z) : 0.85 + 0.15 * Math.sin(this.time * 6 + g.position.z * 0.05);
        const color = g.reward?.glow ?? (calm ? CALM_GATE : GATE_IDLE);
        g.glowMaterial.color.copy(color).multiplyScalar(pulse);
        // the translucent disc fades out as the gate nears so it never washes over the camera
        const ahead = clamp((pp.z - g.position.z - 6) / 50, 0, 1);
        g.discMaterial.color.copy(color).multiplyScalar(0.05 * ahead);
      }
      // once behind the ship it would sweep through the chase camera: retire it
      if (g.position.z > pp.z + 2.5 || g.position.z > DESPAWN_Z) this._release(g);
    }

    // ---- barriers ---------------------------------------------------------------------
    for (const b of this.barriers) {
      if (!b.active) continue;
      const prevZ = b.position.z;
      b.position.z += scroll;
      b.age += dt;
      const g = b.gap;
      if (b.slide && !b.resolved) {
        // sliding opening: the whole layout follows the moving gap
        const s = b.slide;
        const o = s.base + Math.sin(b.age * s.freq + s.phase) * s.amp;
        const gx = s.axis === 'x' ? clamp(o, -PLAYER_BOUNDS.x + g.hw * 0.5, PLAYER_BOUNDS.x - g.hw * 0.5) : g.x;
        const gy = s.axis === 'y' ? clamp(o, -PLAYER_BOUNDS.y + g.hh * 0.5, PLAYER_BOUNDS.y - g.hh * 0.5) : g.y;
        b.layout(gx, gy, g.hw, g.hh);
      }
      const u = b.material.uniforms;
      u.uTime.value = this.time;
      b.openFlash = Math.max(0, b.openFlash - dt * 1.5);
      // a blockaded opening glows red until its ship is destroyed
      b.outlineMaterial.color
        .copy(b.warden ? BLOCKED_GLOW : SAFE_GLOW)
        .multiplyScalar(nearFade(pp.z - b.position.z) * (1 + b.openFlash * 1.5));
      u.uFlash.value = Math.max(0, u.uFlash.value - dt * 2.5);
      b.plug.visible = !!b.warden;
      if (b.plug.visible) {
        const pu = b.plugMaterial.uniforms;
        pu.uTime.value = this.time;
        pu.uFlash.value = 0.06 + 0.06 * Math.sin(this.time * 6) + b.warden.flash * 0.3;
      }
      if (!b.resolved && interactive && prevZ < pp.z && b.position.z >= pp.z) {
        b.resolved = true;
        const inside = Math.abs(pp.x - g.x) <= g.hw - 0.9 && Math.abs(pp.y - g.y) <= g.hh - 0.5;
        if (!inside) this._barrierHit(b);
        else if (b.warden) this._blockadeCrash(b);
        else this._barrierPassed(b);
      }
      if (b.position.z > pp.z + 2.5 || b.position.z > DESPAWN_Z) {
        if (b.warden) this._releaseWarden(b.warden);
        this._release(b);
      }
    }

    // ---- blockade ships (ride on their barrier) -------------------------------------------
    for (const w of this.wardens) {
      if (w.active) this._updateWarden(w, dt, interactive);
    }

    // ---- blast doors -------------------------------------------------------------------------
    for (const d of this.doors) {
      if (!d.active) continue;
      const prevZ = d.position.z;
      d.position.z += scroll;
      const fade = nearFade(pp.z - d.position.z);
      // never let a closed door sweep through the camera when nobody is flying
      if (!interactive && d.state === 'locked' && d.position.z > pp.z - 70) this._openDoor(d, false);
      if (d.state === 'locked') {
        d.seamMaterial.color.copy(SEAM_LOCKED).multiplyScalar(fade * (0.7 + 0.3 * Math.sin(this.time * 9)));
      } else {
        d.open = Math.min(1, d.open + dt / 0.6);
        const half = d.openHalf;
        d.halves[0].group.position.x = d.seamX - half;
        d.halves[1].group.position.x = d.seamX + half;
        d.seamMaterial.color.copy(SAFE_GLOW).multiplyScalar(fade);
      }
      for (const l of d.locks) {
        if (!l.alive) continue;
        l.world.copy(l.local).add(d.position);
        l.flash = Math.max(0, l.flash - dt * 8);
        const pulse = 0.8 + 0.2 * Math.sin(this.time * 7 + l.local.y);
        l.material.color.copy(LOCK_CORE).multiplyScalar(pulse * fade).lerp(LOCK_FLASH, l.flash);
        l.ring.rotation.z += dt * 2.5;
      }
      if (!d.resolved && interactive && prevZ < pp.z && d.position.z >= pp.z) {
        d.resolved = true;
        if (Math.abs(pp.x - d.seamX) <= d.openHalf - 1.5) this._doorPassed(d);
        else {
          this._doorHit(d);
          continue; // smashed: already released
        }
      }
      if (d.position.z > pp.z + 2.5 || d.position.z > DESPAWN_Z) this._release(d);
    }

    // ---- laser rotors ------------------------------------------------------------------------
    for (const r of this.rotors) {
      if (!r.active) continue;
      const prevZ = r.position.z;
      r.position.z += scroll;
      r.angle += r.omega * dt;
      r.spinner.rotation.z = r.angle;
      const fade = nearFade(pp.z - r.position.z);
      r.beamMaterial.color.copy(ROTOR_CORE).multiplyScalar(fade * (calm ? 0.24 : 1));
      r.glowMaterial.opacity = calm ? 0 : ROTOR_GLOW_OPACITY * fade;
      if (!r.resolved && interactive && prevZ < pp.z && r.position.z >= pp.z) {
        r.resolved = true;
        const gap = r.clearance(pp.x, pp.y);
        if (gap < 1.3) this._rotorHit(r);
        else this._rotorPassed(r, gap - 1.3 < CLOSE_CALL);
      }
      if (r.position.z > pp.z + 2.5 || r.position.z > DESPAWN_Z) this._release(r);
    }

    // ---- laser fences ------------------------------------------------------------------
    for (const f of this.fences) {
      if (!f.active) continue;
      const prevZ = f.position.z;
      f.position.z += scroll;
      f.age += dt;
      this._layoutFence(f);
      const fade = nearFade(pp.z - f.position.z);
      f.beamMaterial.color.copy(BEAM_CORE).multiplyScalar(fade);
      f.glowMaterial.opacity = BEAM_GLOW_OPACITY * fade;
      if (!f.resolved && interactive && prevZ < pp.z && f.position.z >= pp.z) {
        f.resolved = true;
        // clearance to the nearest beam (negative = inside the beam)
        let gap = Infinity;
        for (const b of f.beams) {
          if (!b.used) continue;
          const off = f.beamOffset(b);
          gap = Math.min(gap, b.axis === 'h' ? Math.abs(pp.y - off) - 1.15 : Math.abs(pp.x - off) - 1.45);
        }
        if (gap < 0) this._fenceHit(f);
        else if (gap < CLOSE_CALL) this._closeCall();
      }
      if (f.position.z > pp.z + 2.5 || f.position.z > DESPAWN_Z) this._release(f);
    }

    // ---- mines -------------------------------------------------------------------------
    for (const m of this.mines) {
      if (!m.active) continue;
      m.age += dt;
      m.position.addScaledVector(m.velocity, dt);
      m.position.z += scroll;
      m.group.rotation.x += m.spinX * dt;
      m.group.rotation.y += m.spinY * dt;
      const near = interactive && player.alive ? m.position.distanceTo(pp) : Infinity;
      if (m.state === 'idle' && near < MINE_TRIGGER && m.position.z > pp.z - 6) {
        m.state = 'armed';
        m.fuse = 0.45;
        this.game.audio.playMineArm();
      }
      if (m.state === 'armed') {
        m.fuse -= dt;
        // detonates on its fuse, or at once if the ship flies right past it
        if (m.fuse <= 0 || near < MINE_PROXIMITY) {
          this.detonate(m);
          continue;
        }
      }
      // blinking warning light: slow when idle, frantic when armed
      const rate = m.state === 'armed' ? 16 : 2.2;
      const on = calm || Math.sin(m.age * rate * Math.PI) > 0;
      m.light.visible = on;
      m.sprite.scale.setScalar(on ? (m.state === 'armed' ? 5.5 : 3) * (calm ? 0.55 : 1) : 0.001);
      if (m.position.z > DESPAWN_Z) this._release(m);
    }

    // ---- shards ------------------------------------------------------------------------
    let n = 0;
    const mesh = this.shardMesh;
    mesh.material.color.copy(calm ? CALM_SHARD : GOLD_SHARD);
    for (const s of this.shards) {
      if (!s.active) continue;
      s.z += scroll;
      s.spin += dt * 3;
      if (interactive && player.alive) {
        const dx = pp.x - s.x;
        const dy = pp.y - s.y;
        const dz = pp.z - s.z;
        // Check the full path this frame, including boosted passes at low FPS.
        const closestZ = clamp(pp.z, s.z - scroll, s.z);
        const gap = pp.z - closestZ;
        const pickupRadiusSq = this.rushTime > 0 ? 100 : 4.8;
        if (dx * dx + dy * dy + gap * gap < pickupRadiusSq) {
          this._collectShard(s);
          continue;
        }
        const d2 = dx * dx + dy * dy + dz * dz;
        const magnetRangeSq = this.rushTime > 0 ? 400 : 22;
        if (d2 < magnetRangeSq && s.z > pp.z - 8) {
          // magnetic pull once close
          s.magnet = Math.min(1, s.magnet + dt * 4);
          const d = Math.sqrt(d2) || 1;
          const pull = this.rushTime > 0 ? 80 : 10 + 40 * s.magnet;
          const step = Math.min(d, pull * dt);
          s.x += (dx / d) * step;
          s.y += (dy / d) * step;
          s.z += (dz / d) * step;
        }
      }
      if (s.z > DESPAWN_Z) {
        s.active = false;
        continue;
      }
      _e.set(0, s.spin, 0.3);
      _q.setFromEuler(_e);
      const pulse = calm ? 1 : 1 + 0.15 * Math.sin(s.spin * 2);
      _s.set(pulse, pulse, pulse);
      _v.set(s.x, s.y, s.z);
      _m.compose(_v, _q, _s);
      mesh.setMatrixAt(n++, _m);
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;

    // ---- shoot-to-pass targets for lasers, aim assist and HUD ---------------------------
    const targets = this.targets;
    targets.length = 0;
    for (const d of this.doors) {
      if (!d.active || d.state !== 'locked') continue;
      for (const l of d.locks) if (l.alive) targets.push(l);
    }
    for (const w of this.wardens) if (w.active) targets.push(w);
  }

  /** Blockade ship: rides its barrier, faces the player, returns fire. */
  _updateWarden(w, dt, interactive) {
    const game = this.game;
    const player = game.player;
    const pp = player.position;
    const b = w.barrier;
    w.age += dt;
    // parked broadside across the opening, just in front of the shield it projects
    w.position.set(b.gap.x, b.gap.y + Math.sin(w.age * 1.4) * 0.35, b.position.z + 1.5);
    w.root.rotation.y = Math.PI / 2 + Math.sin(w.age * 0.6) * 0.12;
    w.root.rotation.x = Math.sin(w.age * 0.8) * 0.05;
    w.root.rotation.z = Math.sin(w.age * 0.9) * 0.06;
    const model = w.model;
    if (model.turret) model.turret.lookAt(player.targetPosition);
    const f = 1 + Math.sin(game.elapsed * 40 + w.age) * 0.08;
    for (const fl of model.flames) {
      fl.outer.scale.z = fl.length * f;
      fl.core.scale.z = fl.length * 0.6 * f;
    }
    for (const l of model.lights) l.visible = Math.sin(game.elapsed * 4 + l.userData.phase) > 0.3;
    w.flash = Math.max(0, w.flash - dt * 9);
    model.hullMaterial.emissive.copy(WARDEN_GLOW).lerp(WARDEN_FLASH, w.flash);
    // weapons: aimed bolts from the side cannons while it closes in
    if (interactive && player.alive && !player.cloaked && w.position.z > -380 && w.position.z < pp.z - 45) {
      w.fireTimer -= dt;
      if (w.fireTimer <= 0) {
        w.fireTimer = w.fireInterval * game.enemies.fireRateScale;
        const muzzle = model.muzzles[w.nextMuzzle++ % 4];
        muzzle.getWorldPosition(_v);
        const speed = 82;
        const lead = (_v.distanceTo(pp) / speed) * 0.6;
        _s.copy(pp).addScaledVector(player.velocity, lead).sub(_v).normalize();
        _s.x += (Math.random() - 0.5) * 0.05;
        _s.y += (Math.random() - 0.5) * 0.05;
        _s.normalize();
        game.projectiles.spawnEnemy('bolt', _v, _s, speed);
        game.effects.hitSparks(_v, 4, 0.6, 0.3, 2);
        game.audio.playEnemyLaser(clamp(_v.x / 30, -1, 1), true);
      }
    }
  }

  _layoutFence(f) {
    for (const b of f.beams) {
      if (!b.used) continue;
      const off = f.beamOffset(b);
      if (b.axis === 'h') b.mesh.position.set(0, off, 0);
      else b.mesh.position.set(off, 0, 0);
    }
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------

  _gatePassed(g) {
    const game = this.game;
    this.streak++;
    const pts = game.score.add(COURSE_SCORES.gate + COURSE_SCORES.gateStreak * Math.min(this.streak - 1, 4));
    game.score.stats.gates++;
    g.flash = 1;
    g.passed = true;
    g.disc.visible = false;
    _v.copy(g.position);
    _v.z -= 3;
    if (!game.level.isEndless) game.effects.hitSparks(_v, 0.5, 3.5, 1.2, 16, -10);
    game.player.addEnergy(6);
    game.hud.popup(_v, this.streak >= 3 ? `PERFECT ×${this.streak} +${pts}` : `GATE +${pts}`, this.streak >= 3 ? 'big' : 'score');
    game.audio.playGate(this.streak);
    if (g.arc) {
      g.arc.hits++;
      if (g.arc.hits === 3) {
        game.score.stats.arcs++;
        game.score.earnCoins(COINS.arc);
        game.hud.notify(`PERFECT ARC · +${formatCoins(COINS.arc)} COINS`, 'good');
      }
    } else if (g.reward === PAYOUT) {
      game.score.earnCoins(COINS.gate);
      game.hud.notify(`GOLD GATE · +${formatCoins(COINS.gate)} COINS`, 'good');
    } else if (g.reward === SERVICE) {
      const hull = game.player.hull;
      game.player.repair(20);
      game.player.abilityCooldown = 0;
      const repaired = Math.round(game.player.hull - hull);
      game.hud.notify(repaired ? `+${repaired} HULL · ABILITY READY` : 'FULL HULL · ABILITY READY', 'good');
    }
    game.level.onGatePassed?.(g);
  }

  _gateMissed(g) {
    const game = this.game;
    this.streak = 0;
    game.score.stats.gatesMissed++;
    g.flash = 1;
    g.passed = false;
    g.disc.visible = false;
    if (!game.level.isEndless) {
      game.hud.notify('GATE MISSED', 'warn');
      game.audio.playGateMiss();
    }
    game.level.onGateMissed?.(g);
  }

  _barrierPassed(b) {
    const game = this.game;
    const pts = game.score.add(COURSE_SCORES.barrier);
    game.score.stats.barriers++;
    _v.set(b.gap.x, b.gap.y + b.gap.hh * 0.6, game.player.position.z - 2);
    game.hud.popup(_v, `THREADED +${pts}`, 'evade');
    game.audio.playWhoosh();
  }

  _barrierHit(b) {
    const game = this.game;
    const pp = game.player.position;
    b.material.uniforms.uFlash.value = 1;
    _v.copy(pp);
    game.effects.hitSparks(_v, 5, 1, 0.5, 18);
    game.effects.shockwave(_v, 7, hdr(3, 0.4, 0.2));
    game.player.applyDamage(COURSE_DAMAGE.barrier, _v, 'collision');
    game.camera.addTrauma(0.55);
    game.audio.playBarrierHit();
    game.hud.notify('ENERGY BARRIER IMPACT — FLY THROUGH THE GREEN OPENING', 'danger');
  }

  _fenceHit() {
    const game = this.game;
    const pp = game.player.position;
    _v.copy(pp);
    game.effects.hitSparks(_v, 6, 1.2, 0.6, 14);
    game.player.applyDamage(COURSE_DAMAGE.fence, _v, 'collision');
    game.camera.addTrauma(0.4);
    game.audio.playBarrierHit();
  }

  /** Threaded a beam by a hair: a small bonus. */
  _closeCall() {
    const game = this.game;
    const pts = game.score.add(COURSE_SCORES.closeCall);
    game.score.stats.closeCalls++;
    game.closeCallTime = 0.45;
    _v.copy(game.player.position);
    _v.y += 1.6;
    _v.z -= 2;
    game.hud.popup(_v, `CLOSE CALL +${pts}`, 'evade');
    game.audio.playCloseCall();
  }

  _rotorPassed(r, close) {
    const game = this.game;
    game.score.add(COURSE_SCORES.rotor);
    game.score.stats.rotors++;
    if (close) this._closeCall();
    else game.audio.playWhoosh();
  }

  _rotorHit() {
    const game = this.game;
    _v.copy(game.player.position);
    game.effects.hitSparks(_v, 4.5, 0.5, 3.2, 16);
    game.player.applyDamage(COURSE_DAMAGE.rotor, _v, 'collision');
    game.camera.addTrauma(0.45);
    game.audio.playBarrierHit();
  }

  /** Called by the collision system when a laser hits a lock or a blockade ship. */
  hitTarget(t, damage, point) {
    if (t.kind === 'lock' ? !t.alive : !t.active) return;
    const game = this.game;
    t.hp -= damage;
    t.flash = 1;
    game.effects.hitSparks(point, 4, 2, 0.6, 7);
    if (t.hp > 0) return;
    if (t.kind === 'lock') this._lockDestroyed(t);
    else this._wardenDestroyed(t);
  }

  _lockDestroyed(l) {
    const game = this.game;
    const d = l.door;
    l.alive = false;
    l.group.visible = false;
    game.effects.explosion(l.world, 0.7, null, 'fire');
    game.audio.playExplosion(0.4, clamp(l.world.x / 30, -1, 1));
    const pts = game.score.add(COURSE_SCORES.lock);
    if (d.locks.some((o) => o.alive)) {
      game.hud.popup(l.world, `LOCK +${pts}`, 'score');
      game.audio.playLockBreak();
    } else {
      this._openDoor(d, true);
    }
  }

  /** Blows a door open (all locks gone, or automatically outside play). */
  _openDoor(d, byPlayer) {
    if (d.state !== 'locked') return;
    const game = this.game;
    d.state = 'opening';
    d.open = 0;
    for (const l of d.locks) {
      l.alive = false;
      l.group.visible = false;
    }
    _v.set(d.seamX, 0, d.position.z + 1.2);
    if (byPlayer) {
      const pts = game.score.add(COURSE_SCORES.door);
      game.score.stats.doors++;
      game.hud.popup(_v, `DOOR BREACHED +${pts}`, 'big');
      game.effects.hitSparks(_v, 5, 3, 1, 30);
      game.audio.playDoorOpen();
    }
  }

  _doorPassed() {
    this.game.audio.playWhoosh();
  }

  _doorHit(d) {
    const game = this.game;
    _v.copy(game.player.position);
    _v.z -= 1;
    game.effects.explosion(_v, 1.5, null, 'fire');
    game.effects.shockwave(_v, 9, hdr(3, 1.2, 0.3));
    game.player.applyDamage(COURSE_DAMAGE.door, _v, 'collision');
    game.camera.addTrauma(0.75);
    game.audio.playBarrierHit();
    game.audio.playExplosion(0.8, 0);
    game.hud.notify('BLAST DOOR IMPACT — SHOOT THE LOCKS TO OPEN IT', 'danger');
    // the ship smashes through: the wreck of the door is gone at once
    this._release(d);
  }

  _wardenDestroyed(w) {
    const game = this.game;
    const b = w.barrier;
    _v.copy(w.position);
    game.effects.breakApart(w.model);
    this._releaseWarden(w);
    game.effects.explosion(_v, 2.6, null, 'fire');
    game.effects.shockwave(_v, 14, hdr(3.2, 1.2, 0.4));
    game.audio.playExplosion(1, clamp(_v.x / 30, -1, 1));
    game.onExplosionNear(_v, 0.35);
    const pts = game.score.add(COURSE_SCORES.blockade);
    game.score.stats.blockades++;
    game.hud.popup(_v, `BLOCKADE BROKEN +${pts}`, 'big');
    if (b) b.openFlash = 1;
    if (Math.random() < 0.45) game.powerups.spawn(weightedPick({ repair: 2, energy: 1.5, shield: 1, rapid: 1 }), _v);
  }

  /** Flew into the opening while its blockade ship was still there. */
  _blockadeCrash(b) {
    const game = this.game;
    const w = b.warden;
    _v.copy(game.player.position);
    game.player.applyDamage(COURSE_DAMAGE.blockade, _v, 'collision');
    game.camera.addTrauma(0.8);
    game.audio.playBarrierHit();
    if (w) {
      _v.copy(w.position);
      this._releaseWarden(w);
      game.effects.explosion(_v, 2.2, null, 'fire');
      game.audio.playExplosion(0.9, 0);
    }
    game.hud.notify('RAMMED THE BLOCKADE — SHOOT IT DOWN BEFORE YOU GET THERE', 'danger');
  }

  _releaseWarden(w) {
    w.active = false;
    w.root.visible = false;
    if (w.barrier && w.barrier.warden === w) w.barrier.warden = null;
    w.barrier = null;
  }

  _collectShard(s) {
    const game = this.game;
    s.active = false;
    this.shardChain++;
    this.shardChainTimer = 1.4;
    game.score.add(COURSE_SCORES.shard);
    game.score.stats.shards++;
    if (game.level.isEndless) {
      game.score.earnCoins(COINS.shard);
      if (this.shardChain >= RUSH_CHAIN && this.rushTime <= 0) {
        this.rushTime = RUSH_DURATION;
        game.score.activateMultiplier(RUSH_DURATION);
        game.hud.notify('SHARD RUSH · MAGNET + DOUBLE POINTS', 'good');
        game.audio.playSpeedUp();
      }
    }
    game.player.addEnergy(1.2);
    _v.set(s.x, s.y, s.z);
    if (!game.level.isEndless) game.effects.hitSparks(_v, 3.4, 2.3, 0.5, 4);
    game.audio.playShard(this.shardChain);
    if (this.rushTime > 0) this.shardChain = 0;
  }

  /** Called by the collision system when a laser hits a mine. */
  shootMine(m) {
    if (!m.active) return;
    m.byPlayer = true;
    this.detonate(m);
  }

  detonate(m) {
    if (!m.active) return;
    const game = this.game;
    const player = game.player;
    _v.copy(m.position);
    this._release(m);
    game.effects.explosion(_v, 1.3, null, 'fire');
    game.audio.playExplosion(0.65, clamp(_v.x / 30, -1, 1));
    game.onExplosionNear(_v, 0.5);
    if (m.byPlayer && player.alive) {
      const pts = game.score.add(COURSE_SCORES.mine);
      game.score.stats.minesDestroyed++;
      game.hud.popup(_v, `MINE +${pts}`, 'score');
    }
    if (player.alive && game.level.combatActive && _v.distanceTo(player.position) < MINE_BLAST) {
      player.applyDamage(COURSE_DAMAGE.mine, _v, 'collision');
      game.camera.addTrauma(0.5);
    }
    // chain reaction: nearby mines go off a moment later
    for (const other of this.mines) {
      if (!other.active || other.state === 'armed') continue;
      if (other.position.distanceTo(_v) < 9) {
        other.state = 'armed';
        other.fuse = 0.18;
        other.byPlayer = m.byPlayer;
      }
    }
  }

  _release(o) {
    o.active = false;
    o.group.visible = false;
  }

  // ---------------------------------------------------------------------------
  // Queries (HUD / radar)
  // ---------------------------------------------------------------------------

  /** Nearest gate ahead of the ship that has not been flown through yet. */
  nextGate() {
    const pz = this.game.player.position.z;
    let best = null;
    for (const g of this.gates) {
      if (!g.active || g.resolved || g.position.z > pz) continue;
      if (!best || g.position.z > best.position.z) best = g;
    }
    return best;
  }

  get activeMines() {
    let n = 0;
    for (const m of this.mines) if (m.active) n++;
    return n;
  }

  /**
   * Shows one idle element of each kind (or hides them again) so the loading
   * screen can compile their shaders and draw them once up front; otherwise the
   * first blast door of a run stutters while the driver finishes its shaders.
   */
  setPrewarm(on) {
    const parts = [
      this.gates[0].group,
      this.barriers[0].group,
      this.barriers[0].plug,
      this.fences[0].group,
      this.mines[0].group,
      this.doors[0].group,
      this.rotors[0].group,
      this.wardens[0].root,
    ];
    for (const o of parts) {
      o.visible = on;
      // drawn once while warming up even if off-screen (first draws stall in some drivers)
      o.traverse((m) => {
        if (m.isMesh || m.isSprite) m.frustumCulled = !on;
      });
    }
    for (const b of this.fences[0].beams) b.mesh.visible = on;
    for (const l of this.doors[0].locks) l.group.visible = on;
  }

  /** Clears every course element (level change, restart). */
  clear() {
    for (const list of [this.gates, this.barriers, this.fences, this.mines, this.doors, this.rotors]) {
      for (const o of list) this._release(o);
    }
    for (const w of this.wardens) this._releaseWarden(w);
    this.targets.length = 0;
    for (const s of this.shards) s.active = false;
    this.shardMesh.count = 0;
    this.streak = 0;
    this.shardChain = 0;
    this.shardChainTimer = 0;
    this.rushTime = 0;
    this.nextSegment = 0;
    this.lastGateX = 0;
    this.lastGateY = 0;
    this.prevX = 0;
    this.prevY = 0;
  }
}
