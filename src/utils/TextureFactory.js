/**
 * TextureFactory
 * ---------------------------------------------------------------------------
 * Generates every bitmap texture in the game procedurally with the Canvas 2D
 * API, then uploads it to the GPU as a THREE.CanvasTexture (texture mapping).
 *
 *  - Hull texture sets: albedo (colour), roughness and tangent-space normal
 *    maps with recursive panel layouts, seams, rivets, vents, hazard stripes,
 *    decals and grime. The normal map is derived from a height map with a
 *    central-difference (Sobel-like) gradient.
 *  - Rock textures for asteroids (tileable fBm + craters).
 *  - Glow / flare sprites (radial gradients) used for lights and muzzle flashes.
 *  - Window-light emissive maps for the battleship and the ruined station.
 */
import * as THREE from 'three';
import { mulberry32, TileableNoise, clamp } from './MathUtils.js';

function makeCanvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function toTexture(canvas, srgb = false, repeat = true) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8; // clamped to the GPU maximum by three.js
  tex.needsUpdate = true;
  return tex;
}

const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const gray = (v, a = 1) => {
  const g = Math.round(clamp(v, 0, 1) * 255);
  return `rgba(${g},${g},${g},${a})`;
};

/**
 * Converts a height field to a tangent-space normal map.
 * n = normalize(-dh/du, -dh/dv, 1), packed into RGB as n * 0.5 + 0.5.
 */
function heightToNormalCanvas(heights, size, strength) {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const yu = ((y - 1 + size) % size) * size;
    const yd = ((y + 1) % size) * size;
    const yc = y * size;
    for (let x = 0; x < size; x++) {
      const xl = (x - 1 + size) % size;
      const xr = (x + 1) % size;
      const nx = (heights[yc + xl] - heights[yc + xr]) * strength;
      const ny = (heights[yd + x] - heights[yu + x]) * strength;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const i = (yc + x) * 4;
      d[i] = (nx * inv * 0.5 + 0.5) * 255;
      d[i + 1] = (ny * inv * 0.5 + 0.5) * 255;
      d[i + 2] = (inv * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function readHeights(canvas) {
  const size = canvas.width;
  const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, size, size).data;
  const out = new Float32Array(size * size);
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4] / 255;
  return out;
}

const PALETTES = {
  player: {
    base: [128, 134, 142],
    accent: [66, 71, 79],
    tint: [112, 124, 140],
    stripe: [222, 176, 52],
    decals: ['VX-07', 'AEGIS', 'ESF-2187', 'NO STEP', 'CAUTION', 'RCS-4', 'FUEL', 'EJECT', 'VX-07 // VANGUARD'],
    decalColor: 'rgba(225,232,240,0.6)',
    glyphs: false,
  },
  enemy: {
    base: [78, 64, 60],
    accent: [42, 36, 36],
    tint: [96, 58, 52],
    stripe: [190, 44, 38],
    decals: [],
    decalColor: 'rgba(210,70,60,0.65)',
    glyphs: true,
  },
  boss: {
    base: [70, 70, 76],
    accent: [38, 38, 44],
    tint: [80, 60, 62],
    stripe: [200, 52, 40],
    decals: ['K-01', 'KHARON'],
    decalColor: 'rgba(220,80,64,0.55)',
    glyphs: true,
  },
};

/**
 * Builds albedo, roughness and normal maps for a metal hull.
 * @returns {{map: THREE.Texture, roughnessMap: THREE.Texture, normalMap: THREE.Texture}}
 */
export function createHullTextures({ size = 1024, seed = 7, palette = 'player' } = {}) {
  const rng = mulberry32(seed);
  const pal = PALETTES[palette];
  const albedo = makeCanvas(size);
  const rough = makeCanvas(size);
  const height = makeCanvas(size);
  const ca = albedo.getContext('2d');
  const cr = rough.getContext('2d');
  const ch = height.getContext('2d', { willReadFrequently: true });
  const k = size / 1024; // scale factor so details look the same at any resolution

  ca.fillStyle = rgb(pal.base);
  ca.fillRect(0, 0, size, size);
  cr.fillStyle = gray(0.45);
  cr.fillRect(0, 0, size, size);
  ch.fillStyle = gray(0.5);
  ch.fillRect(0, 0, size, size);

  // --- Recursive panel subdivision -------------------------------------------------
  const panels = [];
  const minSize = 22 * k;
  const subdivide = (x, y, w, h, depth) => {
    const canSplitW = w > minSize * 2.2;
    const canSplitH = h > minSize * 2.2;
    if (depth <= 0 || (!canSplitW && !canSplitH) || (depth < 3 && rng() < 0.28)) {
      panels.push({ x, y, w, h });
      return;
    }
    const splitVertical = canSplitW && (!canSplitH || (w > h ? rng() < 0.75 : rng() < 0.25));
    const ratio = 0.3 + rng() * 0.4;
    if (splitVertical) {
      const sw = Math.round((w * ratio) / 4) * 4;
      subdivide(x, y, sw, h, depth - 1);
      subdivide(x + sw, y, w - sw, h, depth - 1);
    } else {
      const sh = Math.round((h * ratio) / 4) * 4;
      subdivide(x, y, w, sh, depth - 1);
      subdivide(x, y + sh, w, h - sh, depth - 1);
    }
  };
  const cols = 4;
  const rows = 6;
  const cw = size / cols;
  const chh = size / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) subdivide(c * cw, r * chh, cw, chh, 4);
  }

  const drawGlyph = (ctx, x, y, s) => {
    ctx.beginPath();
    const strokes = 2 + Math.floor(rng() * 3);
    for (let i = 0; i < strokes; i++) {
      ctx.moveTo(x + Math.round(rng() * 2) * s * 0.5, y + Math.round(rng() * 2) * s * 0.5);
      ctx.lineTo(x + Math.round(rng() * 2) * s * 0.5, y + Math.round(rng() * 2) * s * 0.5);
    }
    ctx.stroke();
  };

  for (const p of panels) {
    const r = rng();
    const shade = 1 + (rng() - 0.5) * 0.14;
    let base = pal.base;
    if (r < 0.17) base = pal.accent;
    else if (r > 0.94) base = pal.tint;
    ca.fillStyle = rgb([base[0] * shade, base[1] * shade, base[2] * shade]);
    ca.fillRect(p.x, p.y, p.w, p.h);

    // height: recessed, flush or raised plates
    const hr = rng();
    const h = hr < 0.12 ? 0.4 : hr > 0.86 ? 0.64 : 0.52 + (rng() - 0.5) * 0.05;
    ch.fillStyle = gray(h);
    ch.fillRect(p.x, p.y, p.w, p.h);
    cr.fillStyle = gray(0.3 + rng() * 0.32);
    cr.fillRect(p.x, p.y, p.w, p.h);

    // raised plates get a bevelled rim (gradual height change)
    if (hr > 0.86 && p.w > 30 * k && p.h > 30 * k) {
      const inset = 5 * k;
      ch.fillStyle = gray(0.58);
      ch.fillRect(p.x + 2 * k, p.y + 2 * k, p.w - 4 * k, p.h - 4 * k);
      ch.fillStyle = gray(0.66);
      ch.fillRect(p.x + inset, p.y + inset, p.w - inset * 2, p.h - inset * 2);
    }

    // vents / grilles
    if (rng() < 0.07 && p.w > 46 * k && p.h > 28 * k) {
      const step = 5 * k;
      const vx = p.x + 6 * k;
      const vw = p.w - 12 * k;
      for (let y = p.y + 6 * k; y < p.y + p.h - 6 * k; y += step) {
        ca.fillStyle = 'rgba(18,20,24,0.9)';
        ca.fillRect(vx, y, vw, step * 0.5);
        ch.fillStyle = gray(0.3);
        ch.fillRect(vx, y, vw, step * 0.5);
        ch.fillStyle = gray(0.6);
        ch.fillRect(vx, y + step * 0.5, vw, step * 0.5);
        cr.fillStyle = gray(0.75);
        cr.fillRect(vx, y, vw, step * 0.5);
      }
    }

    // hazard stripes
    if (rng() < 0.03 && p.w < 220 * k && p.h < 120 * k && p.w > 30 * k) {
      ca.save();
      ca.beginPath();
      ca.rect(p.x + 3 * k, p.y + 3 * k, p.w - 6 * k, p.h - 6 * k);
      ca.clip();
      ca.fillStyle = rgb(pal.stripe);
      ca.fillRect(p.x, p.y, p.w, p.h);
      ca.fillStyle = 'rgba(16,16,18,0.95)';
      const sw = 10 * k;
      for (let s = -p.h; s < p.w + p.h; s += sw * 2) {
        ca.beginPath();
        ca.moveTo(p.x + s, p.y);
        ca.lineTo(p.x + s + sw, p.y);
        ca.lineTo(p.x + s + sw - p.h, p.y + p.h);
        ca.lineTo(p.x + s - p.h, p.y + p.h);
        ca.closePath();
        ca.fill();
      }
      ca.restore();
    }

    // text decals or alien glyph strings
    if (rng() < 0.05 && p.w > 90 * k && p.h > 24 * k) {
      ca.fillStyle = pal.decalColor;
      ca.strokeStyle = pal.decalColor;
      if (pal.glyphs) {
        ca.lineWidth = 1.6 * k;
        const gs = 9 * k;
        const count = Math.min(6, Math.floor((p.w - 16 * k) / (gs * 1.4)));
        for (let g = 0; g < count; g++) drawGlyph(ca, p.x + 8 * k + g * gs * 1.4, p.y + p.h / 2 - gs / 2, gs);
      } else if (pal.decals.length) {
        ca.font = `bold ${Math.round(13 * k)}px "Share Tech Mono", monospace`;
        ca.textBaseline = 'middle';
        const text = pal.decals[Math.floor(rng() * pal.decals.length)];
        ca.fillText(text, p.x + 7 * k, p.y + p.h / 2);
      }
    }

    // seams (grooves between panels)
    ca.strokeStyle = 'rgba(16,18,22,0.85)';
    ca.lineWidth = 1.6 * k;
    ca.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
    ch.strokeStyle = gray(0.12);
    ch.lineWidth = 2 * k;
    ch.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
    cr.strokeStyle = gray(0.85);
    cr.lineWidth = 2 * k;
    cr.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);

    // rivet rows
    if (rng() < 0.38 && p.w > 40 * k) {
      const step = 11 * k;
      for (let x = p.x + 6 * k; x < p.x + p.w - 4 * k; x += step) {
        for (const y of [p.y + 4.5 * k, p.y + p.h - 4.5 * k]) {
          ca.fillStyle = 'rgba(170,176,184,0.8)';
          ca.beginPath();
          ca.arc(x, y, 1.4 * k, 0, Math.PI * 2);
          ca.fill();
          ch.fillStyle = gray(0.8);
          ch.beginPath();
          ch.arc(x, y, 1.7 * k, 0, Math.PI * 2);
          ch.fill();
        }
      }
    }
  }

  // --- Grime / wear: tileable noise multiplied over the albedo --------------------
  const noise = new TileableNoise(rng, 256);
  const gsz = 256;
  const grime = makeCanvas(gsz);
  const gctx = grime.getContext('2d');
  const gimg = gctx.createImageData(gsz, gsz);
  const roughAdd = makeCanvas(gsz);
  const rctx = roughAdd.getContext('2d');
  const rimg = rctx.createImageData(gsz, gsz);
  for (let y = 0; y < gsz; y++) {
    for (let x = 0; x < gsz; x++) {
      const u = x / gsz;
      const v = y / gsz;
      const n = noise.fbm(u, v, 4, 5);
      const streak = noise.fbm(u * 1.0, v * 0.25, 16, 2);
      const dirt = clamp((n - 0.45) * 2.4, 0, 1) * 0.32 + clamp(streak - 0.55, 0, 1) * 0.35;
      const g = 255 * (1 - dirt);
      const i = (y * gsz + x) * 4;
      gimg.data[i] = g;
      gimg.data[i + 1] = g * 0.99;
      gimg.data[i + 2] = g * 0.97;
      gimg.data[i + 3] = 255;
      const ra = dirt * 120;
      rimg.data[i] = ra;
      rimg.data[i + 1] = ra;
      rimg.data[i + 2] = ra;
      rimg.data[i + 3] = 255;
    }
  }
  gctx.putImageData(gimg, 0, 0);
  rctx.putImageData(rimg, 0, 0);
  ca.globalCompositeOperation = 'multiply';
  ca.drawImage(grime, 0, 0, size, size);
  ca.globalCompositeOperation = 'source-over';
  cr.globalCompositeOperation = 'lighter';
  cr.drawImage(roughAdd, 0, 0, size, size);
  cr.globalCompositeOperation = 'source-over';

  const normalCanvas = heightToNormalCanvas(readHeights(height), size, 3.2);

  return {
    map: toTexture(albedo, true),
    roughnessMap: toTexture(rough, false),
    normalMap: toTexture(normalCanvas, false),
  };
}

/** Tileable rocky surface: albedo detail + normal map with craters. */
export function createRockTextures({ size = 512, seed = 11 } = {}) {
  const rng = mulberry32(seed);
  const noise = new TileableNoise(rng, 256);
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const base = noise.fbm(u, v, 8, 5);
      const fine = noise.fbm(u, v, 64, 2);
      heights[y * size + x] = base * 0.75 + fine * 0.25;
    }
  }
  // craters (wrapped so the texture stays seamless)
  const craters = 40;
  for (let c = 0; c < craters; c++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const r = (4 + Math.pow(rng(), 3) * 40) * (size / 512);
    const r2 = r * 1.4;
    for (let dy = -r2; dy <= r2; dy++) {
      for (let dx = -r2; dx <= r2; dx++) {
        const d = Math.sqrt(dx * dx + dy * dy) / r;
        if (d > 1.4) continue;
        const x = (Math.round(cx + dx) + size) % size;
        const y = (Math.round(cy + dy) + size) % size;
        const bowl = d < 1 ? -(1 - d * d) * 0.35 : 0;
        const rim = Math.exp(-Math.pow((d - 1) * 4, 2)) * 0.12;
        heights[y * size + x] += bowl + rim;
      }
    }
  }
  const albedo = makeCanvas(size);
  const ctx = albedo.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i];
    const u = (i % size) / size;
    const v = Math.floor(i / size) / size;
    const mineral = noise.fbm(u + 0.37, v + 0.11, 4, 3);
    const l = clamp(0.62 + h * 0.5, 0.25, 1.1);
    img.data[i * 4] = clamp(150 * l + mineral * 30, 0, 255);
    img.data[i * 4 + 1] = clamp(140 * l + mineral * 18, 0, 255);
    img.data[i * 4 + 2] = clamp(130 * l, 0, 255);
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const normal = heightToNormalCanvas(heights, size, 6.0);
  return { map: toTexture(albedo, true), normalMap: toTexture(normal, false) };
}

/** Soft radial glow sprite (white; tinted by material colour). */
export function createGlowTexture(size = 128) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,255,255,0.75)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return toTexture(c, false, false);
}

/** Star-shaped flare with spikes (muzzle flashes, navigation strobes). */
export function createFlareTexture(size = 128) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  const h = size / 2;
  const g = ctx.createRadialGradient(h, h, 0, h, h, h);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.12, 'rgba(255,255,255,0.8)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.15)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate(h, h);
    ctx.rotate((i * Math.PI) / 4);
    const sg = ctx.createLinearGradient(-h, 0, h, 0);
    sg.addColorStop(0, 'rgba(255,255,255,0)');
    sg.addColorStop(0.5, i % 2 === 0 ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.35)');
    sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg;
    const w = i % 2 === 0 ? size * 0.025 : size * 0.015;
    ctx.fillRect(-h, -w, size, w * 2);
    ctx.restore();
  }
  return toTexture(c, false, false);
}

/** Dark hull plates with rows of lit windows — used as an emissive map. */
export function createWindowTexture({ size = 512, seed = 5, warm = true } = {}) {
  const rng = mulberry32(seed);
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  const rows = 26;
  const rowH = size / rows;
  for (let r = 0; r < rows; r++) {
    if (rng() < 0.45) continue;
    const y = r * rowH + rowH * 0.35;
    let x = rng() * 20;
    while (x < size) {
      const runLen = 3 + Math.floor(rng() * 12);
      const lit = rng() < 0.55;
      for (let i = 0; i < runLen && x < size; i++) {
        if (lit && rng() < 0.85) {
          const t = rng();
          const col = warm
            ? t < 0.75 ? [255, 196, 120] : [140, 200, 255]
            : t < 0.6 ? [255, 70, 50] : [255, 150, 90];
          ctx.fillStyle = rgb(col, 0.55 + rng() * 0.45);
          ctx.fillRect(x, y, size / 180, rowH * 0.28);
        }
        x += size / 110;
      }
      x += rng() * 40;
    }
  }
  return toTexture(c, true);
}

/** Photovoltaic panel texture for the station wreck. */
export function createSolarPanelTexture(size = 256) {
  const c = makeCanvas(size);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0b1a33';
  ctx.fillRect(0, 0, size, size);
  const cells = 8;
  const cs = size / cells;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const v = 30 + Math.random() * 25;
      ctx.fillStyle = `rgb(${v * 0.5},${v * 0.9},${v * 2.2})`;
      ctx.fillRect(x * cs + 2, y * cs + 2, cs - 4, cs - 4);
    }
  }
  ctx.strokeStyle = 'rgba(160,170,190,0.6)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= cells; i++) {
    ctx.beginPath();
    ctx.moveTo(i * cs, 0);
    ctx.lineTo(i * cs, size);
    ctx.moveTo(0, i * cs);
    ctx.lineTo(size, i * cs);
    ctx.stroke();
  }
  return toTexture(c, true);
}
