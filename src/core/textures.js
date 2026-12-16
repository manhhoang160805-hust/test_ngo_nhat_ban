import * as THREE from 'three';
import { createRng, ALLEY_Z_START, ALLEY_Z_END, ROAD_HALF_WIDTH } from './alleyCurve.js';

// ============================================================================
// Procedural PBR Texture & Material Synthesis Engine
// Seamless periodic noise, domain-warped Worley cracks, Sobel normal baking,
// physical post-rain roughness calibration, and Japanese architectural motifs.
// ============================================================================

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

// ----------------------------------------------------------------------------
// Fast Periodic Seamless Noise & Worley Engines (Power-of-Two Period Wrapping)
// ----------------------------------------------------------------------------

/**
 * Generates a 100% seamless periodic 2D FBM field into a Float32Array(w * h),
 * normalized to [0, 1]. Uses precomputed 1D Hermite index/weight lookup tables
 * so 1024x1024 multi-octave FBM completes in ~20ms.
 */
function generatePeriodicFBM(w, h, basePeriodX, basePeriodY, octaves, persistence, seed) {
  const out = new Float32Array(w * h);
  let amp = 1.0;
  let totalAmp = 0.0;
  let px = basePeriodX;
  let py = basePeriodY;

  const ix0 = new Int32Array(w);
  const ix1 = new Int32Array(w);
  const fx = new Float32Array(w);
  const iy0 = new Int32Array(h);
  const iy1 = new Int32Array(h);
  const fy = new Float32Array(h);

  for (let o = 0; o < octaves; o++) {
    const rng = createRng((seed + o * 7919) >>> 0);
    const grid = new Float32Array(px * py);
    for (let i = 0; i < grid.length; i++) grid[i] = rng();

    const maskX = px - 1;
    const maskY = py - 1;
    const scaleX = px / w;
    const scaleY = py / h;

    for (let x = 0; x < w; x++) {
      const gx = x * scaleX;
      const i0 = Math.floor(gx);
      const t = gx - i0;
      ix0[x] = i0 & maskX;
      ix1[x] = (i0 + 1) & maskX;
      fx[x] = t * t * (3 - 2 * t);
    }
    for (let y = 0; y < h; y++) {
      const gy = y * scaleY;
      const j0 = Math.floor(gy);
      const t = gy - j0;
      iy0[y] = (j0 & maskY) * px;
      iy1[y] = ((j0 + 1) & maskY) * px;
      fy[y] = t * t * (3 - 2 * t);
    }

    let idx = 0;
    for (let y = 0; y < h; y++) {
      const row0 = iy0[y];
      const row1 = iy1[y];
      const ty = fy[y];
      const invTy = 1 - ty;
      for (let x = 0; x < w; x++) {
        const c0 = ix0[x];
        const c1 = ix1[x];
        const tx = fx[x];
        const v00 = grid[row0 + c0];
        const v10 = grid[row0 + c1];
        const v01 = grid[row1 + c0];
        const v11 = grid[row1 + c1];
        const top = v00 + (v10 - v00) * tx;
        const bot = v01 + (v11 - v01) * tx;
        out[idx++] += (top * invTy + bot * ty) * amp;
      }
    }

    totalAmp += amp;
    amp *= persistence;
    px = Math.min(w, px << 1);
    py = Math.min(h, py << 1);
  }

  const invTotal = 1 / totalAmp;
  for (let i = 0; i < out.length; i++) out[i] *= invTotal;
  return out;
}

/**
 * Generates seamless periodic Worley (Voronoi) cellular distances:
 * returns { edge } where edge = (f2 - f1) traces crisp organic crack/cell seams.
 * Supports optional periodic domain warp fields (warpX, warpY) in [0, 1].
 */
function generatePeriodicWorley(w, h, cellsX, cellsY, seed, warpX = null, warpY = null, warpStrength = 0) {
  const rng = createRng(seed);
  const count = cellsX * cellsY;
  const ptsX = new Float32Array(count);
  const ptsY = new Float32Array(count);
  for (let cy = 0; cy < cellsY; cy++) {
    for (let cx = 0; cx < cellsX; cx++) {
      const i = cy * cellsX + cx;
      ptsX[i] = cx + 0.12 + rng() * 0.76;
      ptsY[i] = cy + 0.12 + rng() * 0.76;
    }
  }


  const edgeArr = new Float32Array(w * h);
  const invW = 1 / w;
  const invH = 1 / h;

  let idx = 0;
  for (let y = 0; y < h; y++) {
    const vBase = y * invH;
    for (let x = 0; x < w; x++) {
      let u = x * invW;
      let v = vBase;
      if (warpX && warpY && warpStrength > 0) {
        u += (warpX[idx] - 0.5) * warpStrength;
        v += (warpY[idx] - 0.5) * warpStrength;
      }
      u = u - Math.floor(u);
      v = v - Math.floor(v);

      const gx = u * cellsX;
      const gy = v * cellsY;
      const cx0 = Math.floor(gx);
      const cy0 = Math.floor(gy);

      let d1 = 999.0;
      let d2 = 999.0;

      for (let oy = -1; oy <= 1; oy++) {
        let ncy = cy0 + oy;
        let wrapOffY = 0;
        if (ncy < 0) { ncy += cellsY; wrapOffY = -cellsY; }
        else if (ncy >= cellsY) { ncy -= cellsY; wrapOffY = cellsY; }
        const row = ncy * cellsX;

        for (let ox = -1; ox <= 1; ox++) {
          let ncx = cx0 + ox;
          let wrapOffX = 0;
          if (ncx < 0) { ncx += cellsX; wrapOffX = -cellsX; }
          else if (ncx >= cellsX) { ncx -= cellsX; wrapOffX = cellsX; }

          const ci = row + ncx;
          const dx = (ptsX[ci] + wrapOffX) - gx;
          const dy = (ptsY[ci] + wrapOffY) - gy;
          const distSq = dx * dx + dy * dy;

          if (distSq < d1) {
            d2 = d1;
            d1 = distSq;
          } else if (distSq < d2) {
            d2 = distSq;
          }
        }
      }

      const sd1 = Math.sqrt(d1);
      const sd2 = Math.sqrt(d2);

      edgeArr[idx] = sd2 - sd1;
      idx++;
    }
  }

  return { edge: edgeArr };
}

// ----------------------------------------------------------------------------
// Canvas / Texture Helpers & Sobel Normal Map Baker
// ----------------------------------------------------------------------------

function createCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas;
}

function finalizeTexture(canvas, { repeat = true, srgb = false, anisotropy = 4 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  if (srgb) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function imageDataToTexture(w, h, data, { repeat = true, srgb = false, anisotropy = 4 } = {}) {
  // Keep generated bytes in their original buffer. Drawing them to a canvas
  // first would premultiply alpha, then read every map back for GPU upload.
  const pixels = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const tex = new THREE.DataTexture(pixels, w, h);
  tex.wrapS = tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.flipY = true;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Bakes a seamless OpenGL tangent-space normal map from a Float32Array height field.
 * Convention verified for Three.js CanvasTexture (flipY = true):
 *   +R = +X (right), +G = +Y (up in UV / -y in canvas), +B = +Z (out of surface).
 */
function bakeNormalMapFromHeight(height, w, h, strength, anisotropy, repeat = true) {
  const data = new Uint8ClampedArray(w * h * 4);
  const maskX = w - 1;
  const maskY = h - 1;

  let outIdx = 0;
  for (let y = 0; y < h; y++) {
    const ym = ((y - 1) & maskY) * w;
    const y0 = y * w;
    const yp = ((y + 1) & maskY) * w;

    for (let x = 0; x < w; x++) {
      const xm = (x - 1) & maskX;
      const xp = (x + 1) & maskX;

      const tl = height[ym + xm];
      const tm = height[ym + x];
      const tr = height[ym + xp];
      const ml = height[y0 + xm];
      const mr = height[y0 + xp];
      const bl = height[yp + xm];
      const bm = height[yp + x];
      const br = height[yp + xp];

      const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      const gy = (bl + 2 * bm + br) - (tl + 2 * tm + tr);

      const nx = -gx * strength;
      const ny = gy * strength * (h / w);
      const nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);

      data[outIdx] = clamp255((nx * invLen * 0.5 + 0.5) * 255);
      data[outIdx + 1] = clamp255((ny * invLen * 0.5 + 0.5) * 255);
      data[outIdx + 2] = clamp255((nz * invLen * 0.5 + 0.5) * 255);
      data[outIdx + 3] = 255;
      outIdx += 4;
    }
  }

  return imageDataToTexture(w, h, data, { repeat, srgb: false, anisotropy });
}

function bakeGrayscaleTexture(values, w, h, anisotropy, repeat = true) {
  const data = new Uint8ClampedArray(w * h * 4);
  let outIdx = 0;
  for (let i = 0; i < values.length; i++) {
    const v = clamp255(values[i] * 255);
    data[outIdx] = v;
    data[outIdx + 1] = v;
    data[outIdx + 2] = v;
    data[outIdx + 3] = 255;
    outIdx += 4;
  }
  return imageDataToTexture(w, h, data, { repeat, srgb: false, anisotropy });
}

/**
 * Dilates opaque RGB colors into neighboring transparent pixels (keeping alpha = 0)
 * so mipmaps and bilinear filtering on alpha-cutout foliage never develop white/black fringes.
 */
function bleedAlphaBorderRGB(ctx, w, h, passes = 3) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  const filled = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    filled[i] = d[i * 4 + 3] > 18 ? 1 : 0;
  }

  const nextFilled = new Uint8Array(filled);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (filled[idx]) continue;
        let r = 0, g = 0, b = 0, cnt = 0;
        if (x > 0 && filled[idx - 1]) {
          const o = (idx - 1) * 4; r += d[o]; g += d[o + 1]; b += d[o + 2]; cnt++;
        }
        if (x < w - 1 && filled[idx + 1]) {
          const o = (idx + 1) * 4; r += d[o]; g += d[o + 1]; b += d[o + 2]; cnt++;
        }
        if (y > 0 && filled[idx - w]) {
          const o = (idx - w) * 4; r += d[o]; g += d[o + 1]; b += d[o + 2]; cnt++;
        }
        if (y < h - 1 && filled[idx + w]) {
          const o = (idx + w) * 4; r += d[o]; g += d[o + 1]; b += d[o + 2]; cnt++;
        }
        if (cnt > 0) {
          const o = idx * 4;
          d[o] = (r / cnt) | 0;
          d[o + 1] = (g / cnt) | 0;
          d[o + 2] = (b / cnt) | 0;
          nextFilled[idx] = 1;
        }
      }
    }
    filled.set(nextFilled);
  }
  ctx.putImageData(img, 0, 0);
}

// ============================================================================
// 1. WET JAPANESE ASPHALT (1024x1024) — map, normalMap, roughnessMap, puddleMap
// ============================================================================

// One wetness field spans the entire street. Wheel wear, low spots, drying
// patches and drains are in metres. No duplicated puddles at texture seams.
function buildRainBasins(anisotropy) {
  const w = 128, h = 4096;
  const large = generatePeriodicFBM(w, h, 2, 32, 5, 0.50, 1049);
  const small = generatePeriodicFBM(w, h, 8, 128, 4, 0.43, 1061);
  const water = new Uint8Array(w * h);
  const length = ALLEY_Z_START - ALLEY_Z_END;
  for (let y = 0; y < h; ++y) {
    const z = ALLEY_Z_START - (y + 0.5) * length / h;
    const drift = Math.sin(z * 0.58) * 0.15 + Math.sin(z * 0.19) * 0.05;
    const swell = 0.5 + 0.5 * Math.cos(z * 0.92);
    // Depressions where rain settles across the crown, including near the bend.
    const basin = 0.111 * Math.exp(-(((z - 15.2) / 2.3) ** 2))
                + 0.106 * Math.exp(-(((z + 25.3) / 2.55) ** 2))
                + 0.086 * Math.exp(-(((z - 7.4) / 1.35) ** 2))
                + 0.080 * Math.exp(-(((z - 1.8) / 2.26) ** 2));
    for (let x = 0; x < w; ++x) {
      const i = y * w + x;
      const u = ((x + 0.5) * 2 / w - 1) * ROAD_HALF_WIDTH;
      const a = Math.abs(u);
      const trackOffset = (Math.abs(u - drift) - 0.78 + (small[i] - 0.5) * 0.32) / 0.29;
      const track = (0.045 + 0.102 * swell) / (1 + trackOffset * trackOffset);
      const curb = smoothstep(1.25, 1.64, a) * (0.13 + 0.35 * (large[i] - 0.5));
      const crown = 1 - smoothstep(0.04, 0.60, a);
      const wet = 0.471 + 0.72 * (large[i] - 0.5) + 0.53 * (small[i] - 0.5)
                + track + curb - 0.024 * crown + basin * (0.72 + 0.50 * crown);
      water[i] = clamp255(wet * 255);
    }
  }
  const tex = new THREE.DataTexture(water, w, h, THREE.RedFormat);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function buildAsphaltTextures(anisotropy) {
  const S = 1024;
  const N = S * S;
  const wear = generatePeriodicFBM(S, S, 8, 4, 4, 0.61, 1087);
  const stone = generatePeriodicFBM(S, S, 128, 128, 3, 0.67, 1103);
  const fine = generatePeriodicFBM(S, S, 256, 256, 2, 0.72, 1129);
  const {edge} = generatePeriodicWorley(S, S, 13, 16, 1213, wear, stone, 0.0085);
  const colorData = new Uint8ClampedArray(N * 4);
  const roughArr = new Float32Array(N);
  const heightArr = new Float32Array(N);
  const rand = createRng(1249);

  // Irregular branching bitumen repairs. Rasterize sparse paths instead of
  // evaluating a second full-size cellular noise field.
  const repair = new Uint8Array(N);
  function seam(x, y, angle, length, radius, fork) {
    let heading = angle;
    for (let step = 0; step < length; ++step) {
      if (step % 13 === 0) heading = angle + (rand() - 0.5) * 1.35;
      x += Math.cos(heading) + (rand() - 0.5) * 0.8;
      y += Math.sin(heading) + (rand() - 0.5) * 0.8;
      const size = radius * (0.72 + rand() * 0.44) * smoothstep(0, 38, length - step);
      if (fork && rand() < 0.0058) seam(x, y, heading + (rand() < 0.5 ? -0.8 : 0.8), 60 + rand() * 122, 1.7, false);
      for (let iy = Math.floor(y - size); iy <= y + size; ++iy) {
        const row = (iy & (S - 1)) * S;
        for (let ix = Math.floor(x - size); ix <= x + size; ++ix) {
          const p = row + (ix & (S - 1));
          const d = (ix-x) ** 2 + (iy-y) ** 2;
          repair[p] = Math.max(repair[p], 255 * (1 - smoothstep(0.12, 1, d / (size * size))));
        }
      }
    }
  }
  seam(304, 94, 1.42, 708, 3.9, true);
  seam(648, 856, -0.39, 314, 2.7, true);

  for (let i = 0; i < N; ++i) {
    const tar = repair[i] / 255;
    const crack = (1 - smoothstep(0.004, 0.031, edge[i])) * smoothstep(0.45, 0.66, wear[i]) * (1 - tar);
    const grit = rand() - 0.5;
    const pebble = stone[i] * 0.62 + fine[i] * 0.38;
    const quartz = smoothstep(0.64, 0.86, pebble) + Math.max(0, grit - 0.46) * 10;
    const value = (62 + (wear[i] - 0.5) * 20 + (pebble - 0.5) * 66 + grit * 32 + quartz * 29)
                * (1 - crack * 0.8 - tar * 0.63);
    const o = i * 4;
    colorData[o] = clamp255(value + quartz * 5);
    colorData[o + 1] = clamp255(value + 1);
    colorData[o + 2] = clamp255(value + 3 - quartz * 5);
    colorData[o + 3] = 255;
    // These maps describe only the substrate. The shader applies water once
    // to albedo, normals and roughness using a common, street-scale mask.
    heightArr[i] = 0.50 + (pebble - 0.5) * 0.24 + grit * 0.04 + tar * 0.09 - crack * 0.31;
    roughArr[i] = clamp01(0.53 + (0.5 - pebble) * 0.61 + grit * 0.19 + (wear[i] - 0.5) * 0.36
                          - tar * 0.39 + crack * 0.31);
  }
  return {
    map: imageDataToTexture(S, S, colorData, { repeat: true, srgb: true, anisotropy }),
    normalMap: bakeNormalMapFromHeight(heightArr, S, S, 1.65, anisotropy),
    roughnessMap: bakeGrayscaleTexture(roughArr, S, S, anisotropy),
    puddleMap: buildRainBasins(anisotropy),
  };
}

// ============================================================================
// 2. JAPANESE MORUTARU / STUCCO MORTAR VARIANTS (512x512 each)
// ============================================================================

function buildMortarVariant(config, anisotropy) {
  const S = 512;
  const N = S * S;
  const { baseRGB, dampRGB, streakIntensity, mossIntensity, crackIntensity, seed } = config;

  // Periodic plaster sweep, fine sand grit, vertical rain streaks, and hairline cracks
  const trowel = generatePeriodicFBM(S, S, 4, 4, 4, 0.55, seed + 11);
  const mottle = generatePeriodicFBM(S, S, 8, 8, 4, 0.54, seed + 29);
  const grit = generatePeriodicFBM(S, S, 128, 128, 2, 0.65, seed + 47);
  // Vertically stretched periodic streaks for rain runoff
  const streaksWide = generatePeriodicFBM(S, S, 16, 2, 4, 0.58, seed + 71);
  const streaksFine = generatePeriodicFBM(S, S, 64, 4, 3, 0.60, seed + 97);
  // Hairline settlement cracks
  const crackWarp = generatePeriodicFBM(S, S, 8, 8, 2, 0.5, seed + 131);
  const crackW = generatePeriodicWorley(S, S, 6, 6, seed + 157, crackWarp, trowel, 0.08);

  const colorData = new Uint8ClampedArray(N * 4);
  const roughArr = new Float32Array(N);
  const heightArr = new Float32Array(N);

  const rng = createRng(seed + 199);
  for (let y = 0; y < S; y++) {
    const vDown = y / S; // 0 at top eaves/sill, 1 at bottom ground line
    // Top rain-drip envelope (strongest near upper edge, tapering organically downward)
    const topDripEnv = Math.pow(clamp01(1.0 - vDown * 1.15), 1.35);
    // Subtle eave overhang darkening near very top
    const topEave = smoothstep(0.14, 0.0, vDown) * 0.12;
    // Lower ground-splash & damp mossy rise along bottom 26%
    const bottomRise = smoothstep(0.72, 1.0, vDown);

    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const micro = rng();

      // Sand stucco plaster grain
      const stucco = grit[i] * 0.62 + micro * 0.24 + trowel[i] * 0.14;

      // Rain runoff streaks dripping from top sills/eaves
      const streakRaw = smoothstep(0.50, 0.78, streaksWide[i] * 0.58 + streaksFine[i] * 0.42);
      // Individual narrow drip trails extend further down
      const longDrip = smoothstep(0.68, 0.86, streaksFine[i]) * smoothstep(0.85, 0.05, vDown);
      const rainStreak = clamp01((streakRaw * (0.28 + 0.72 * topDripEnv) + longDrip * 0.65) * streakIntensity);

      // Damp mottled moisture patches across the stucco wall
      const dampPatch = smoothstep(0.46, 0.76, mottle[i] * 0.75 + trowel[i] * 0.25);

      // Hairline stucco weathering cracks (selective, subtle)
      const crackMask = (1.0 - smoothstep(0.004, 0.018, crackW.edge[i])) *
        smoothstep(0.54, 0.74, mottle[i]) * crackIntensity;

      // Ground splash & damp moss along lower wall
      const splashNoise = mottle[i] * 0.6 + streaksWide[i] * 0.4;
      const groundSplash = clamp01(bottomRise * smoothstep(0.24, 0.78, splashNoise + bottomRise * 0.45));
      const mossTint = clamp01(groundSplash * smoothstep(0.42, 0.78, trowel[i]) * mossIntensity);

      // Compose albedo
      const grainDelta = (stucco - 0.5) * 26 + (trowel[i] - 0.5) * 14;
      let r = baseRGB[0] + grainDelta;
      let g = baseRGB[1] + grainDelta;
      let b = baseRGB[2] + grainDelta;

      // Blend damp mottling
      r = lerp(r, dampRGB[0] + grainDelta * 0.6, dampPatch * 0.42);
      g = lerp(g, dampRGB[1] + grainDelta * 0.6, dampPatch * 0.42);
      b = lerp(b, dampRGB[2] + grainDelta * 0.6, dampPatch * 0.42);

      // Apply dark brownish-grey vertical rain streaks & eave shadow
      const grimeDark = 1.0 - rainStreak * 0.44 - topEave;
      r = r * grimeDark - rainStreak * 6;
      g = g * grimeDark - rainStreak * 5;
      b = b * grimeDark - rainStreak * 8;

      // Apply lower ground splash (dark wet earth/mud + greenish-brown moss)
      r = lerp(r, 46, groundSplash * 0.56);
      g = lerp(g, 47, groundSplash * 0.52);
      b = lerp(b, 41, groundSplash * 0.58);

      r = lerp(r, 48, mossTint * 0.55);
      g = lerp(g, 60, mossTint * 0.55);
      b = lerp(b, 35, mossTint * 0.55);

      // Darken hairline cracks
      const crackDark = 1.0 - crackMask * 0.52;
      r *= crackDark;
      g *= crackDark;
      b *= crackDark;

      const o = i * 4;
      colorData[o] = clamp255(r);
      colorData[o + 1] = clamp255(g);
      colorData[o + 2] = clamp255(b);
      colorData[o + 3] = 255;

      // Heightfield: troweled undulations + gritty sand stucco - recessed hairline cracks
      let hVal = 0.5 + (trowel[i] - 0.5) * 0.24 + (stucco - 0.5) * 0.30 - crackMask * 0.30;
      heightArr[i] = clamp01(hVal);

      // Roughness: matte mineral stucco (0.78-0.95), slightly glossier along wet drip trails (0.48-0.65)
      let rough = 0.82 + (1.0 - stucco) * 0.13 - dampPatch * 0.08;
      rough = lerp(rough, 0.52 + (1.0 - grit[i]) * 0.12, rainStreak * 0.85);
      rough = lerp(rough, 0.56, groundSplash * 0.65);
      roughArr[i] = clamp01(rough);
    }
  }

  return {
    map: imageDataToTexture(S, S, colorData, { repeat: true, srgb: true, anisotropy }),
    normalMap: bakeNormalMapFromHeight(heightArr, S, S, 1.85, anisotropy, true),
    roughnessMap: bakeGrayscaleTexture(roughArr, S, S, anisotropy, true),
  };
}

function buildAllMortarTextures(anisotropy) {
  return {
    mortar_grey: buildMortarVariant({
      baseRGB: [122, 125, 126],
      dampRGB: [84, 88, 92],
      streakIntensity: 0.78,
      mossIntensity: 0.55,
      crackIntensity: 0.70,
      seed: 2101,
    }, anisotropy),
    mortar_taupe: buildMortarVariant({
      baseRGB: [134, 125, 113],
      dampRGB: [93, 85, 76],
      streakIntensity: 0.82,
      mossIntensity: 0.62,
      crackIntensity: 0.65,
      seed: 2203,
    }, anisotropy),
    mortar_stained: buildMortarVariant({
      baseRGB: [116, 113, 104],
      dampRGB: [72, 71, 64],
      streakIntensity: 1.15,
      mossIntensity: 0.92,
      crackIntensity: 0.95,
      seed: 2309,
    }, anisotropy),
    mortar_cream: buildMortarVariant({
      baseRGB: [152, 145, 130],
      dampRGB: [108, 102, 91],
      streakIntensity: 0.72,
      mossIntensity: 0.48,
      crackIntensity: 0.55,
      seed: 2411,
    }, anisotropy),
  };
}

// ============================================================================
// 3. JAPANESE VERTICAL CEDAR WOOD SIDING & FENCE (512x256 each)
// ============================================================================

function buildWoodTexture(config, anisotropy) {
  // Longitudinal grain changes slowly. Preserve the cross-grain resolution,
  // but sample vertically at half density to reduce bake time and GPU memory.
  const S = 512, H = 256;
  const N = S * H;
  const {
    planks = 8,
    baseRGB,
    grainRGB,
    gapWidth = 3.2,
    charStrength = 0.0,
    silverStrength = 0.0,
    mossStrength = 0.55,
    baseRough = [0.58, 0.84],
    wetRough = 0.42,
    seed = 3101,
  } = config;

  // Periodic vertical wood grain & moisture mottling
  const grainFine = generatePeriodicFBM(S, H, 64, 4, 4, 0.60, seed + 13);
  const grainMed = generatePeriodicFBM(S, H, 16, 2, 3, 0.55, seed + 37);
  const dampField = generatePeriodicFBM(S, H, 8, 4, 4, 0.54, seed + 59);
  const microField = generatePeriodicFBM(S, H, 128, 32, 2, 0.6, seed + 83);

  const rng = createRng(seed + 109);
  const plankW = S / planks;

  // Per-plank deterministic variation (tone shift, UV shift, knots)
  const plankTone = new Float32Array(planks);
  const plankShiftY = new Int32Array(planks);
  const plankShiftX = new Int32Array(planks);
  const plankKnots = [];
  for (let p = 0; p < planks; p++) {
    plankTone[p] = (rng() - 0.5) * 0.22;
    plankShiftY[p] = Math.floor(rng() * H);
    plankShiftX[p] = Math.floor(rng() * S);
    const knots = [];
    const kCount = rng() > 0.35 ? (rng() > 0.7 ? 2 : 1) : 0;
    for (let k = 0; k < kCount; k++) {
      knots.push({
        lx: 0.24 + rng() * 0.52,
        vy: 0.12 + rng() * 0.72,
        rx: 0.09 + rng() * 0.06,
        ry: 0.022 + rng() * 0.018,
      });
    }
    plankKnots.push(knots);
  }

  const colorData = new Uint8ClampedArray(N * 4);
  const roughArr = new Float32Array(N);
  const heightArr = new Float32Array(N);

  const mask = S - 1;
  for (let y = 0; y < H; y++) {
    const vDown = y / H;
    const nailDy = (vDown - (vDown < 0.47 ? 0.22 : 0.72)) * S;
    const bottomDamp = smoothstep(0.70, 1.0, vDown);
    const topShadow = smoothstep(0.09, 0.0, vDown) * 0.14;

    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const pIdx = Math.min(planks - 1, Math.floor(x / plankW));
      const localPx = x - pIdx * plankW;
      const localU = localPx / plankW; // 0..1 across plank

      // Distance from nearest vertical plank seam (bevel + recessed gap)
      const edgeDist = Math.min(localPx, plankW - localPx);
      const gapMask = 1.0 - smoothstep(gapWidth * 0.45, gapWidth * 1.15, edgeDist);
      const bevelSlope = smoothstep(gapWidth * 0.5, gapWidth * 2.4, edgeDist);

      // Per-plank offset grain lookup (still 100% seamless vertically & across planks!)
      const gx = (x + plankShiftX[pIdx]) & mask;
      const gy = (y + plankShiftY[pIdx]) & (H - 1);
      const gi = gy * S + gx;

      // Subtle ring wave distorted by knots
      let knotDark = 0.0;
      let knotWarp = 0.0;
      const knots = plankKnots[pIdx];
      for (let k = 0; k < knots.length; k++) {
        const kn = knots[k];
        const dx = (localU - kn.lx) / kn.rx;
        let dy = vDown - kn.vy;
        if (dy > 0.5) dy -= 1.0;
        if (dy < -0.5) dy += 1.0;
        const ndy = dy / kn.ry;
        const d2 = dx * dx + ndy * ndy;
        if (d2 < 3.6) {
          knotWarp += Math.exp(-d2 * 0.85) * 0.45;
          if (d2 < 1.3) {
            const kd = Math.sqrt(d2);
            knotDark = Math.max(knotDark, 1.0 - smoothstep(0.35, 1.05, kd));
          }
        }
      }

      // Vertical cedar fiber streaks + growth ring banding
      const ringCoord = (localU * 4.2 + grainMed[gi] * 2.1 + knotWarp) * Math.PI * 2;
      const ringBand = 0.5 + 0.5 * Math.sin(ringCoord);
      const fiber = grainFine[gi] * 0.62 + ringBand * 0.26 + microField[gi] * 0.12;

      // Subtle iron nail heads & tannin/rust streak just below each nail
      let nailDark = 0.0;
      let nailTear = 0.0;
      if (nailDy > -3 && nailDy < 46) {
        const dx = Math.abs(edgeDist - plankW * 0.22);
        if (dx < 3.0) {
          if (nailDy < 3) nailDark = 1.0 - smoothstep(1.2, 2.8, Math.sqrt(dx * dx + nailDy * nailDy));
          if (nailDy > 0) nailTear = (1 - nailDy / 46) * (1 - dx / 3) * 0.55;
        }
      }

      // Dampness, silver weathering, and lower rot/moss tint
      const damp = dampField[i];
      const wetStreak = smoothstep(0.45, 0.78, damp) * (0.45 + 0.55 * bottomDamp);
      const mossMask = clamp01(bottomDamp * smoothstep(0.32, 0.76, damp + bottomDamp * 0.35) * mossStrength);

      // Blend base cedar & darker grain fiber color
      let r = lerp(grainRGB[0], baseRGB[0], fiber);
      let g = lerp(grainRGB[1], baseRGB[1], fiber);
      let b = lerp(grainRGB[2], baseRGB[2], fiber);

      // Apply per-plank tonal shift
      const toneMult = 1.0 + plankTone[pIdx];
      r *= toneMult;
      g *= toneMult;
      b *= toneMult;

      // Optional sun-bleached silvered cedar weathering on upper/drier fibers
      if (silverStrength > 0) {
        const sil = smoothstep(0.42, 0.82, fiber) * (1.0 - bottomDamp * 0.8) * silverStrength;
        r = lerp(r, 118, sil * 0.55);
        g = lerp(g, 116, sil * 0.55);
        b = lerp(b, 112, sil * 0.52);
      }

      // Optional charred yakisugi dark carbonized texture
      if (charStrength > 0) {
        const charP = smoothstep(0.30, 0.72, microField[gi] * 0.65 + grainFine[gi] * 0.35);
        const cDark = 1.0 - charP * 0.38 * charStrength;
        r *= cDark;
        g *= cDark;
        b *= cDark;
      }

      // Apply knots, nail heads, tannin streaks
      r = lerp(r, 20, knotDark * 0.72);
      g = lerp(g, 15, knotDark * 0.72);
      b = lerp(b, 12, knotDark * 0.72);

      r = lerp(r, 24, nailDark * 0.8);
      g = lerp(g, 20, nailDark * 0.8);
      b = lerp(b, 18, nailDark * 0.8);

      r *= 1.0 - nailTear * 0.42;
      g *= 1.0 - nailTear * 0.46;
      b *= 1.0 - nailTear * 0.50;

      // Rain soaking & top eave shadow & bottom rot/moss
      const soakDark = 1.0 - wetStreak * 0.30 - bottomDamp * 0.32 - topShadow;
      r *= soakDark;
      g *= soakDark;
      b *= soakDark;

      r = lerp(r, 34, mossMask * 0.58);
      g = lerp(g, 48, mossMask * 0.58);
      b = lerp(b, 26, mossMask * 0.58);

      // Deep dark recessed plank gap
      const gapDark = 1.0 - gapMask * 0.86;
      r *= gapDark;
      g *= gapDark;
      b *= gapDark;

      const o = i * 4;
      colorData[o] = clamp255(r);
      colorData[o + 1] = clamp255(g);
      colorData[o + 2] = clamp255(b);
      colorData[o + 3] = 255;

      // Heightfield: plank bevel crown + fine wood grain ridges - recessed gaps & knots
      let hVal = 0.32 + bevelSlope * 0.28 + (fiber - 0.5) * 0.18 - knotDark * 0.10 - nailDark * 0.08;
      hVal = lerp(hVal, 0.22, gapMask);
      heightArr[i] = clamp01(hVal);

      // Roughness: fibrous matte wood with glossy damp streaks & rain-soaked bottom
      let rough = lerp(baseRough[0], baseRough[1], 1.0 - fiber * 0.75);
      rough = lerp(rough, wetRough, clamp01(wetStreak * 0.75 + bottomDamp * 0.65));
      rough = lerp(rough, 0.94, gapMask);
      roughArr[i] = clamp01(rough);
    }
  }

  return {
    map: imageDataToTexture(S, H, colorData, { repeat: true, srgb: true, anisotropy }),
    normalMap: bakeNormalMapFromHeight(heightArr, S, H, 1.55, anisotropy, true),
    roughnessMap: bakeGrayscaleTexture(roughArr, S, H, anisotropy, true),
  };
}

// ============================================================================
// 4. STAGGERED JAPANESE CONCRETE BLOCK WALL — ブロック塀 (512x512, 4 cols x 8 rows)
// ============================================================================

function buildConcreteBlockTextures(anisotropy) {
  const S = 512;
  const N = S * S;
  const cols = 4;
  const rows = 8;
  const blockW = S / cols; // 128px
  const blockH = S / rows; // 64px

  const coarseNoise = generatePeriodicFBM(S, S, 8, 8, 4, 0.56, 4111);
  const porousNoise = generatePeriodicFBM(S, S, 64, 64, 3, 0.62, 4133);
  const seepNoise = generatePeriodicFBM(S, S, 16, 4, 4, 0.58, 4157);
  const mossNoise = generatePeriodicFBM(S, S, 16, 16, 3, 0.55, 4177);

  const rng = createRng(4201);
  // Per-block tonal & roughness jitter (8 rows x 4 cols)
  const blockTint = new Float32Array(rows * cols);
  for (let i = 0; i < blockTint.length; i++) {
    blockTint[i] = (rng() - 0.5) * 20;
  }

  const colorData = new Uint8ClampedArray(N * 4);
  const roughArr = new Float32Array(N);
  const heightArr = new Float32Array(N);

  for (let y = 0; y < S; y++) {
    const vDown = y / S;
    const row = Math.min(rows - 1, Math.floor(y / blockH));
    const localY = y - row * blockH;
    const staggerX = (row & 1) ? blockW * 0.5 : 0;

    // Moss intensifies along the lower 3-4 rows
    const lowMossEnv = smoothstep(0.42, 0.96, vDown);

    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const micro = rng();

      const sx = (x + staggerX) % S;
      const col = Math.min(cols - 1, Math.floor(sx / blockW));
      const localX = sx - col * blockW;
      const bId = row * cols + col;

      // Slightly irregular organic mortar joint edges
      const wobble = (coarseNoise[i] - 0.5) * 1.8;
      const distX = Math.min(localX, blockW - localX) + wobble;
      const distY = Math.min(localY, blockH - localY) + wobble;

      const jointHalfW = 2.6;
      const hJoint = 1.0 - smoothstep(jointHalfW * 0.55, jointHalfW * 1.35, distY);
      const vJoint = 1.0 - smoothstep(jointHalfW * 0.55, jointHalfW * 1.35, distX);
      const jointMask = Math.max(hJoint, vJoint);
      const edgeBevel = Math.min(
        smoothstep(jointHalfW * 0.7, jointHalfW * 2.6, distX),
        smoothstep(jointHalfW * 0.7, jointHalfW * 2.6, distY)
      );

      // Porous concrete aggregate + tiny air-void pits
      const pores = porousNoise[i] * 0.65 + micro * 0.35;
      const pit = pores < 0.24 ? (0.24 - pores) * 3.5 : 0.0;

      // Dark water seepage staining flowing downward from horizontal joints
      const jointLeak = smoothstep(26.0, 2.0, localY) * smoothstep(0.46, 0.76, seepNoise[i]);
      const dampArea = clamp01(smoothstep(0.44, 0.75, coarseNoise[i]) * 0.6 + jointLeak * 0.75);

      // Rich olive-green moss nestled in horizontal joints & creeping up lower rows
      const jointMoss = smoothstep(8.5, 1.5, distY) * smoothstep(0.42, 0.72, mossNoise[i]);
      const mossMask = clamp01(
        (lowMossEnv * smoothstep(0.36, 0.72, mossNoise[i] + lowMossEnv * 0.25) * 0.92) +
        (jointMoss * (0.28 + 0.72 * lowMossEnv))
      );

      // Base precast block grey with per-block variation & porous grit
      const bShift = blockTint[bId];
      const gritVar = (pores - 0.5) * 28 + (coarseNoise[i] - 0.5) * 16 - pit * 22;
      let r = 122 + bShift + gritVar;
      let g = 124 + bShift + gritVar;
      let b = 122 + bShift + gritVar;

      // Mortar joint color (darker wet recessed cement)
      r = lerp(r, 76 + gritVar * 0.4, jointMask * 0.85);
      g = lerp(g, 77 + gritVar * 0.4, jointMask * 0.85);
      b = lerp(b, 75 + gritVar * 0.4, jointMask * 0.85);

      // Water seepage darkening
      const seepDark = 1.0 - dampArea * 0.34;
      r *= seepDark;
      g *= seepDark;
      b *= seepDark;

      // Mossy olive-green weathering
      const mossShade = 0.75 + 0.5 * porousNoise[i];
      r = lerp(r, 56 * mossShade, mossMask * 0.76);
      g = lerp(g, 74 * mossShade, mossMask * 0.76);
      b = lerp(b, 38 * mossShade, mossMask * 0.76);

      const o = i * 4;
      colorData[o] = clamp255(r);
      colorData[o + 1] = clamp255(g);
      colorData[o + 2] = clamp255(b);
      colorData[o + 3] = 255;

      // Height: raised block face + coarse pores - pits - deeply recessed mortar joints
      let hVal = 0.39 + edgeBevel * 0.17 + (pores - 0.5) * 0.10 - pit * 0.15;
      hVal = lerp(hVal, 0.28 + (micro - 0.5) * 0.03, jointMask);
      heightArr[i] = clamp01(hVal);

      // Roughness: porous matte cement (0.84-0.96), damp seepage patches (0.56-0.72)
      let rough = 0.86 + (1.0 - pores) * 0.10;
      rough = lerp(rough, 0.58 + (1.0 - pores) * 0.14, dampArea * 0.78);
      rough = lerp(rough, 0.82, mossMask * 0.65);
      rough = lerp(rough, 0.94, jointMask * 0.6);
      roughArr[i] = clamp01(rough);
    }
  }

  return {
    map: imageDataToTexture(S, S, colorData, { repeat: true, srgb: true, anisotropy }),
    normalMap: bakeNormalMapFromHeight(heightArr, S, S, 1.15, anisotropy, true),
    roughnessMap: bakeGrayscaleTexture(roughArr, S, S, anisotropy, true),
  };
}

// ============================================================================
// 5. JAPANESE KAWARA CLAY ROOF TILES — いぶし瓦 (512x512)
// ============================================================================

function buildKawaraRoofTextures(anisotropy) {
  const S = 512;
  const N = S * S;
  const cols = 8; // 64px wave column width
  const rows = 8; // 64px horizontal tile course height
  const tileW = S / cols;
  const tileH = S / rows;

  const mineral = generatePeriodicFBM(S, S, 16, 16, 4, 0.55, 5101);
  const fineClay = generatePeriodicFBM(S, S, 128, 128, 2, 0.6, 5119);
  const mossCrevice = generatePeriodicFBM(S, S, 32, 32, 3, 0.55, 5147);

  const rng = createRng(5171);
  // Subtle kiln-fired tile-to-tile mineral color & gloss variation
  const tileVar = new Float32Array(rows * cols);
  const tileGloss = new Float32Array(rows * cols);
  for (let i = 0; i < tileVar.length; i++) {
    tileVar[i] = (rng() - 0.5) * 18;
    tileGloss[i] = (rng() - 0.5) * 0.08;
  }

  const colorData = new Uint8ClampedArray(N * 4);
  const roughArr = new Float32Array(N);
  const heightArr = new Float32Array(N);

  for (let y = 0; y < S; y++) {
    const row = Math.min(rows - 1, Math.floor(y / tileH));
    const ty = (y - row * tileH) / tileH; // 0 (top under overlap) -> 1 (bottom exposed lip)

    // Horizontal shingle overlap profile: gentle slope rising toward bottom lip, then sharp drop
    const lipShadow = smoothstep(0.22, 0.0, ty);
    const lipEdge = smoothstep(0.92, 1.0, ty);
    const courseSlope = ty * 0.88 - lipEdge * 0.55;

    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const col = Math.min(cols - 1, Math.floor(x / tileW));
      const tx = (x - col * tileW) / tileW; // 0..1 across tile wave

      // Classic Japanese J-tile (桟瓦) asymmetric sinusoidal wave:
      // Broad smooth water valley (0.0..0.55) + pronounced rounded crest ridge (0.55..1.0)
      const phase = tx * Math.PI * 2;
      const wave = 0.5 - 0.5 * Math.cos(phase + 0.38 * Math.sin(phase));
      // Subtle interlock groove beside ridge crest
      const interlock = Math.exp(-Math.pow((tx - 0.14) / 0.045, 2)) * 0.16;

      const tid = row * cols + col;
      const tv = tileVar[tid];

      // Smoked blue-slate ibushi-kawara clay color
      const pat = (mineral[i] - 0.5) * 16 + (fineClay[i] - 0.5) * 8;
      // Crests catch slight metallic-graphite sheen; valleys hold darker dust/water
      const crestLift = wave * 15;
      let r = 46 + tv * 0.9 + pat + crestLift * 0.82;
      let g = 51 + tv * 0.95 + pat + crestLift * 0.90;
      let b = 60 + tv * 1.05 + pat + crestLift * 1.08;

      // Shadowed recessed dust & moisture under horizontal overlap ledge and in deep valleys
      const recess = clamp01(lipShadow * 0.85 + (1.0 - wave) * 0.25 + interlock * 0.7);
      const recessDark = 1.0 - lipShadow * 0.58 - interlock * 0.30;
      r *= recessDark;
      g *= recessDark;
      b *= recessDark;

      // Subtle dusty lichen/moss tucked right under overlap ledges
      const dustMoss = lipShadow * smoothstep(0.45, 0.78, mossCrevice[i]) * 0.45;
      r = lerp(r, 42, dustMoss);
      g = lerp(g, 50, dustMoss);
      b = lerp(b, 36, dustMoss);

      // Subtle bright rain-beaded edge along bottom lip
      r += lipEdge * 6;
      g += lipEdge * 7;
      b += lipEdge * 9;

      const o = i * 4;
      colorData[o] = clamp255(r);
      colorData[o + 1] = clamp255(g);
      colorData[o + 2] = clamp255(b);
      colorData[o + 3] = 255;

      // Heightfield: strong sinusoidal wave ridges + crisp shingle overlap step
      const hVal = 0.12 + wave * 0.52 + courseSlope * 0.34 - interlock * 0.12 + (fineClay[i] - 0.5) * 0.03;
      heightArr[i] = clamp01(hVal);

      // Post-rain roughness: slick wet curved surfaces (0.22-0.42), dustier recesses (~0.65)
      let rough = 0.24 + (1.0 - wave) * 0.14 + (mineral[i] - 0.5) * 0.10 + tileGloss[tid];
      rough = lerp(rough, 0.65 + fineClay[i] * 0.10, clamp01(recess * 0.85));
      roughArr[i] = clamp01(rough);
    }
  }

  return {
    map: imageDataToTexture(S, S, colorData, { repeat: true, srgb: true, anisotropy }),
    normalMap: bakeNormalMapFromHeight(heightArr, S, S, 3.1, anisotropy, true),
    roughnessMap: bakeGrayscaleTexture(roughArr, S, S, anisotropy, true),
  };
}

// ============================================================================
// 6. CORRUGATED GALVANIZED TIN — トタン (512x512)
// ============================================================================

function buildTinCorrugatedTextures(anisotropy) {
  const S = 512;
  const N = S * S;
  const waves = 24; // tight authentic Japanese totan corrugations

  const zincSpangle = generatePeriodicFBM(S, S, 32, 32, 4, 0.58, 6101);
  const rustPatch = generatePeriodicFBM(S, S, 16, 4, 4, 0.58, 6121);
  const rustDetail = generatePeriodicFBM(S, S, 64, 16, 3, 0.62, 6143);

  const colorData = new Uint8ClampedArray(N * 4);
  const roughArr = new Float32Array(N);
  const heightArr = new Float32Array(N);

  for (let y = 0; y < S; y++) {
    const vDown = y / S;
    // Horizontal sheet overlap seam around mid-height (vDown = 0.50)
    const lapDist = Math.abs(vDown - 0.50);
    const lapStep = vDown > 0.50 ? 0.0 : 0.14;
    const lapShadow = vDown > 0.50 ? smoothstep(0.028, 0.0, vDown - 0.50) : 0.0;
    // Rust concentrates along lap seam and lower bottom edge
    const lapRustEnv = vDown >= 0.49 ? smoothstep(0.24, 0.0, vDown - 0.49) : smoothstep(0.03, 0.0, 0.49 - vDown) * 0.5;
    const botRustEnv = smoothstep(0.76, 1.0, vDown);

    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const u = x / S;
      const wave = 0.5 + 0.5 * Math.sin(u * waves * Math.PI * 2);

      // Dull oxidized galvanized zinc grey-blue
      const ox = (zincSpangle[i] - 0.5) * 28;
      let r = 104 + ox + wave * 12;
      let g = 110 + ox + wave * 12;
      let b = 116 + ox + wave * 13;

      // Subtle rust bleeding down from lap seam, valleys, and lower splash
      const rustRaw = rustPatch[i] * 0.62 + rustDetail[i] * 0.38;
      const rustMask = clamp01(
        smoothstep(0.46, 0.76, rustRaw + lapRustEnv * 0.36 + botRustEnv * 0.30 + (1.0 - wave) * 0.08) *
        (0.24 + lapRustEnv * 0.85 + botRustEnv * 0.70)
      );

      // Rust palette (warm oxidized sienna to dark iron oxide)
      const rustTone = rustDetail[i];
      const rr = lerp(84, 134, rustTone);
      const rg = lerp(42, 68, rustTone);
      const rb = lerp(26, 38, rustTone);

      r = lerp(r, rr, rustMask * 0.88);
      g = lerp(g, rg, rustMask * 0.88);
      b = lerp(b, rb, rustMask * 0.88);

      // Lap seam crevice shadow
      const shadowMult = 1.0 - lapShadow * 0.55;
      r *= shadowMult;
      g *= shadowMult;
      b *= shadowMult;

      // Tiny fastener bolt dimples every 4th wave crest just above lap seam
      let boltBump = 0.0;
      if (lapDist < 0.025 && vDown < 0.50) {
        const wavePos = (u * waves) % 4;
        const dx = Math.abs(wavePos - 0.25);
        const dy = Math.abs(vDown - 0.486) * 28;
        if (dx < 0.2 && dy < 0.35) {
          boltBump = 0.16;
          r *= 0.65; g *= 0.58; b *= 0.52;
        }
      }

      const o = i * 4;
      colorData[o] = clamp255(r);
      colorData[o + 1] = clamp255(g);
      colorData[o + 2] = clamp255(b);
      colorData[o + 3] = 255;

      // Height: tight sinusoidal waves + lap step + subtle rust roughness
      const hVal = 0.28 + wave * 0.37 + lapStep + boltBump + rustMask * (rustDetail[i] - 0.5) * 0.08;
      heightArr[i] = clamp01(hVal);

      // Roughness: wet dull galvanized zinc (0.30-0.52), matte crusty rust (0.78-0.92)
      let rough = 0.47 + (1.0 - wave) * 0.12 + (1.0 - zincSpangle[i]) * 0.14;
      rough = lerp(rough, 0.80 + rustDetail[i] * 0.12, rustMask);
      roughArr[i] = clamp01(rough);
    }
  }

  return {
    map: imageDataToTexture(S, S, colorData, { repeat: true, srgb: true, anisotropy }),
    normalMap: bakeNormalMapFromHeight(heightArr, S, S, 1.22, anisotropy, true),
    roughnessMap: bakeGrayscaleTexture(roughArr, S, S, anisotropy, true),
  };
}

// ============================================================================
// 7. WET PRECAST GUTTER & CURB CONCRETE (512x512)
// ============================================================================

function buildGutterConcreteTextures(anisotropy) {
  const S = 512;
  const N = S * S;

  const baseNoise = generatePeriodicFBM(S, S, 8, 8, 4, 0.56, 7103);
  const grit = generatePeriodicFBM(S, S, 64, 64, 3, 0.62, 7127);
  const efflor = generatePeriodicFBM(S, S, 16, 8, 3, 0.55, 7151);
  const mossNoise = generatePeriodicFBM(S, S, 16, 16, 3, 0.58, 7177);

  const colorData = new Uint8ClampedArray(N * 4);
  const roughArr = new Float32Array(N);
  const heightArr = new Float32Array(N);
  const rng = createRng(7207);

  for (let y = 0; y < S; y++) {
    const v = y / S;
    // Subtle precast lid seam groove near v = 0.5 (tiles cleanly)
    const seamDist = Math.min(Math.abs(v - 0.5), Math.min(v, 1 - v));
    const seamMask = 1.0 - smoothstep(0.004, 0.012, seamDist);

    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const u = x / S;
      const micro = rng();

      const agg = grit[i] * 0.66 + micro * 0.34;
      const damp = smoothstep(0.36, 0.72, baseNoise[i]);

      // Curb-edge moss clustering near lateral edges (u near 0/1) & seams
      const edgeProx = Math.max(smoothstep(0.16, 0.0, u), smoothstep(0.84, 1.0, u));
      const mossMask = clamp01(
        (edgeProx * 0.85 + seamMask * 0.65) * smoothstep(0.38, 0.72, mossNoise[i])
      );

      // Subtle white mineral efflorescence veins
      const mineral = smoothstep(0.70, 0.88, efflor[i]) * (1.0 - damp * 0.55) * 0.35;

      let r = 104 + (agg - 0.5) * 30 + (baseNoise[i] - 0.5) * 18;
      let g = 106 + (agg - 0.5) * 30 + (baseNoise[i] - 0.5) * 18;
      let b = 108 + (agg - 0.5) * 30 + (baseNoise[i] - 0.5) * 18;

      // Efflorescence chalky streaks
      r = lerp(r, 152, mineral);
      g = lerp(g, 152, mineral);
      b = lerp(b, 148, mineral);

      // Wet concrete darkening
      const wetDark = 1.0 - damp * 0.38;
      r *= wetDark;
      g *= wetDark;
      b *= wetDark;

      // Mossy green-olive curb patina
      r = lerp(r, 48, mossMask * 0.74);
      g = lerp(g, 64, mossMask * 0.74);
      b = lerp(b, 34, mossMask * 0.74);

      // Darken casting joint
      r *= 1.0 - seamMask * 0.55;
      g *= 1.0 - seamMask * 0.55;
      b *= 1.0 - seamMask * 0.55;

      const o = i * 4;
      colorData[o] = clamp255(r);
      colorData[o + 1] = clamp255(g);
      colorData[o + 2] = clamp255(b);
      colorData[o + 3] = 255;

      const hVal = 0.5 + (agg - 0.5) * 0.34 + (baseNoise[i] - 0.5) * 0.16 - seamMask * 0.32;
      heightArr[i] = clamp01(hVal);

      // Wet concrete roughness: soaked zones 0.38-0.56, coarser drying tops 0.74-0.88
      let rough = lerp(0.76 + (1.0 - agg) * 0.12, 0.38 + (1.0 - agg) * 0.18, damp);
      rough = lerp(rough, 0.80, mossMask * 0.65);
      roughArr[i] = clamp01(rough);
    }
  }

  return {
    map: imageDataToTexture(S, S, colorData, { repeat: true, srgb: true, anisotropy }),
    normalMap: bakeNormalMapFromHeight(heightArr, S, S, 2.2, anisotropy, true),
    roughnessMap: bakeGrayscaleTexture(roughArr, S, S, anisotropy, true),
  };
}

// ============================================================================
// 8. CAST IRON LIDS & SLATTED STEEL DRAINAGE GRATE — グレーチング
// ============================================================================

// A cast-iron lid with offset ranks of non-slip studs, a stylized blossom,
// lifting slots, a worn rim and iron oxide concentrated in the recesses.
function buildCastIronCover(anisotropy) {
  const S = 256, N = S * S;
  const rand = createRng(8263);
  const patina = generatePeriodicFBM(S, S, 8, 8, 4, 0.68, 8251);
  const color = new Uint8ClampedArray(N * 4);
  const relief = new Float32Array(N), rough = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = ((i % S) + 0.5) / S * 2 - 1;
    const y = (Math.floor(i / S) + 0.5) / S * 2 - 1;
    const r = Math.sqrt(x*x + y*y);
    const theta = Math.atan2(y, x);
    const groove = 1 - smoothstep(0.012, 0.028, Math.abs(r - 0.873));
    const collar = smoothstep(0.924, 0.945, r);
    const socket = Math.max(Math.abs(x) - 0.085, Math.abs(Math.abs(y) - 0.745) - 0.037);
    const hole = 1 - smoothstep(0.0, 0.014, socket);
    let raised = 0;
    if (r < 0.228) {
      const petal = 0.099 + 0.074 * Math.cos(2.5 * theta) ** 2;
      raised = Math.max(1 - smoothstep(0.008, 0.02, Math.abs(r - petal)),
                        1 - smoothstep(0.03, 0.05, r));
    } else if (r < 0.262 || (r > 0.787 && r < 0.819) || (r > 0.899 && r < 0.92)) {
      raised = 1;
    } else if (r > 0.266 && r < 0.778) {
      const row = Math.floor((r - 0.266) / 0.085);
      const phase = (theta / (Math.PI * 2)) * (16 + 4 * row) + row * 0.5;
      const along = Math.abs(phase - Math.round(phase));
      const across = Math.abs(r - (0.307 + 0.085 * row));
      raised = 1 - smoothstep(0.56, 0.86, along * 2.2 + across * 21);
    }
    const p = patina[i], grain = rand() - 0.5;
    const rust = (1 - raised) * smoothstep(0.36, 0.84, p);
    const base = (49 + p * 29 + grain * 19 + raised * 27) * (1 - 0.84 * Math.max(hole, groove))
                 * (1 - 0.35 * collar);
    color[4*i] = clamp255(base * (1 + 0.42 * rust));
    color[4*i+1] = clamp255(base * (1 - 0.09 * rust));
    color[4*i+2] = clamp255(base * (1 - 0.29 * rust));
    color[4*i+3] = 255;
    relief[i] = 0.46 + 0.13 * raised - 0.34 * groove - 0.25 * collar - 0.34 * hole + grain * 0.04;
    rough[i] = clamp01(0.55 + 0.2 * rust + grain * 0.12 - 0.22 * raised + 0.2 * groove + 0.3 * collar);
  }
  return {
    map: imageDataToTexture(S, S, color, { repeat: false, srgb: true, anisotropy }),
    normalMap: bakeNormalMapFromHeight(relief, S, S, 1.05, anisotropy, false),
    roughnessMap: bakeGrayscaleTexture(rough, S, S, anisotropy, false),
  };
}

function buildMetalGrateTextures(anisotropy) {
  const S = 512;
  const N = S * S;

  const metalNoise = generatePeriodicFBM(S, S, 32, 32, 3, 0.58, 8101);
  const rustNoise = generatePeriodicFBM(S, S, 16, 16, 3, 0.58, 8123);

  const colorData = new Uint8ClampedArray(N * 4);
  const alphaData = new Uint8ClampedArray(N * 4);
  const roughArr = new Float32Array(N);
  const heightArr = new Float32Array(N);

  const barCount = 14;   // parallel vertical bearing bars
  const crossCount = 4;  // twisted horizontal cross-rods
  const barPitch = S / barCount;
  const crossPitch = S / crossCount;

  for (let y = 0; y < S; y++) {
    const cy = (y % crossPitch) / crossPitch; // 0..1
    const distCross = Math.min(cy, 1.0 - cy) * crossPitch;
    // Twisted square rod appearance along horizontal crossbars
    const crossHalfW = 4.5;
    const isCross = distCross < crossHalfW;

    for (let x = 0; x < S; x++) {
      const i = y * S + x;

      // Outer structural side frame rails along left & right edges (seamless border)
      const frameEdge = Math.min(x, S - 1 - x);
      const isFrame = frameEdge < 14;

      // Parallel bearing bars
      const bx = (x % barPitch) / barPitch;
      const distBar = Math.min(bx, 1.0 - bx) * barPitch;
      const barHalfW = 5.4;
      const isBar = distBar < barHalfW;

      const isSolid = isFrame || isBar || isCross;
      const o = i * 4;

      if (!isSolid) {
        // Open drainage slot (alpha = 0, neutral steel RGB bleed prevents dark mipmap fringes on bars)
        colorData[o] = 78;
        colorData[o + 1] = 81;
        colorData[o + 2] = 85;
        colorData[o + 3] = 255;

        alphaData[o] = 0;
        alphaData[o + 1] = 0;
        alphaData[o + 2] = 0;
        alphaData[o + 3] = 255;

        heightArr[i] = 0.05;
        roughArr[i] = 0.92;
        continue;
      }

      // Compute profile height & anti-slip serrated notches on bearing bars
      let hVal = 0.72;
      if (isFrame) {
        const bevel = smoothstep(0, 3.0, Math.min(frameEdge, 14 - frameEdge));
        hVal = 0.68 + bevel * 0.24;
      } else if (isBar) {
        const edgeBevel = 1.0 - smoothstep(barHalfW - 2.2, barHalfW, distBar);
        // Classic Japanese serrated anti-slip notches along bar top
        const serration = 0.5 + 0.5 * Math.sin(y * 0.52);
        hVal = 0.55 + edgeBevel * 0.34 - serration * 0.08;
      } else if (isCross) {
        const crossProfile = Math.sqrt(Math.max(0, 1.0 - Math.pow(distCross / crossHalfW, 2)));
        const twist = 0.5 + 0.5 * Math.sin((x + y) * 0.45);
        hVal = 0.42 + crossProfile * 0.26 + twist * 0.06;
      }

      // Galvanized steel with subtle rust specks near bar/cross welds
      const weldZone = (isBar && distCross < crossHalfW + 5) ? 1.0 : 0.0;
      const rustMask = clamp01(
        smoothstep(0.50, 0.78, rustNoise[i] + weldZone * 0.24) * (0.35 + weldZone * 0.65)
      );

      const mVar = (metalNoise[i] - 0.5) * 28;
      // Worn metallic top edges slightly brighter
      const wearBoost = hVal > 0.78 ? 16 : 0;
      let r = 104 + mVar + wearBoost;
      let g = 108 + mVar + wearBoost;
      let b = 113 + mVar + wearBoost;

      // Apply subtle rust patina
      r = lerp(r, 114, rustMask * 0.78);
      g = lerp(g, 58, rustMask * 0.78);
      b = lerp(b, 34, rustMask * 0.78);

      // Slightly darker recessed crossbars below bearing bar tops
      if (!isBar && !isFrame) {
        r *= 0.78; g *= 0.78; b *= 0.78;
      }

      colorData[o] = clamp255(r);
      colorData[o + 1] = clamp255(g);
      colorData[o + 2] = clamp255(b);
      colorData[o + 3] = 255;

      alphaData[o] = 255;
      alphaData[o + 1] = 255;
      alphaData[o + 2] = 255;
      alphaData[o + 3] = 255;

      heightArr[i] = clamp01(hVal + (metalNoise[i] - 0.5) * 0.05);

      // Retain satin steel glints as the unresolvable bars merge at distance.
      let rough = 0.57 + (1.0 - metalNoise[i]) * 0.20;
      if (!isBar && !isFrame) rough += 0.12;
      rough = lerp(rough, 0.78, rustMask);
      roughArr[i] = clamp01(rough);
    }
  }

  return {
    map: imageDataToTexture(S, S, colorData, { repeat: true, srgb: true, anisotropy }),
    normalMap: bakeNormalMapFromHeight(heightArr, S, S, 2.9, anisotropy, true),
    roughnessMap: bakeGrayscaleTexture(roughArr, S, S, anisotropy, true),
    alphaMap: imageDataToTexture(S, S, alphaData, { repeat: true, srgb: false, anisotropy }),
  };
}

// ============================================================================
// 9. JAPANESE SPUN CONCRETE UTILITY POLE — 電柱 (512x512)
// ============================================================================

function buildUtilityPoleTextures(anisotropy) {
  const S = 512;
  const N = S * S;

  const concNoise = generatePeriodicFBM(S, S, 8, 8, 4, 0.55, 9103);
  const finePit = generatePeriodicFBM(S, S, 64, 64, 2, 0.6, 9127);
  const streakNoise = generatePeriodicFBM(S, S, 32, 4, 3, 0.58, 9151);

  const colorData = new Uint8ClampedArray(N * 4);
  const roughArr = new Float32Array(N);
  const heightArr = new Float32Array(N);

  // Steel clamp ring elevations (in vUp = 1 - y/S, where 0 = ground, 1 = top)
  const clampBands = [0.46, 0.68, 0.84];

  for (let y = 0; y < S; y++) {
    const vUp = 1.0 - y / S; // 0 = base of pole, 1 = top of pole

    // Iconic Japanese pedestrian-height warning bands:
    // Yellow-and-black diagonal reflector sleeve: vUp in [0.09, 0.175]
    const inHazardBand = vUp >= 0.09 && vUp <= 0.175;
    // Off-white municipal/utility sleeve wrap: vUp in [0.185, 0.275]
    const inWhiteSleeve = vUp >= 0.185 && vUp <= 0.275;
    // Ground splash & moss at pole base
    const baseSplash = smoothstep(0.10, 0.0, vUp);

    // Clamp rust drips below mounting bands
    let clampRustEnv = 0.0;
    let clampRingBump = 0.0;
    for (let c = 0; c < clampBands.length; c++) {
      const cb = clampBands[c];
      const dist = Math.abs(vUp - cb);
      if (dist < 0.008) clampRingBump = 1.0 - dist / 0.008;
      if (vUp < cb && vUp > cb - 0.11) {
        clampRustEnv = Math.max(clampRustEnv, Math.pow(1.0 - (cb - vUp) / 0.11, 1.6));
      }
    }

    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      const u = x / S;

      // Spun concrete shaft base
      const pit = (finePit[i] - 0.5) * 18 + (concNoise[i] - 0.5) * 20;
      const rainStreak = smoothstep(0.48, 0.80, streakNoise[i]);
      let r = 118 + pit - rainStreak * 20;
      let g = 120 + pit - rainStreak * 19;
      let b = 119 + pit - rainStreak * 18;

      let rough = 0.68 + (1.0 - finePit[i]) * 0.16 - rainStreak * 0.16;
      let hVal = 0.5 + (finePit[i] - 0.5) * 0.18 + (concNoise[i] - 0.5) * 0.10;

      // Subtle rust drips beneath upper steel clamp bands
      const rustDrip = clampRustEnv * smoothstep(0.45, 0.78, streakNoise[i]);
      if (rustDrip > 0.01) {
        r = lerp(r, 108, rustDrip * 0.65);
        g = lerp(g, 58, rustDrip * 0.65);
        b = lerp(b, 36, rustDrip * 0.65);
      }
      if (clampRingBump > 0.01) {
        r = lerp(r, 64, clampRingBump * 0.75);
        g = lerp(g, 62, clampRingBump * 0.75);
        b = lerp(b, 60, clampRingBump * 0.75);
        hVal += clampRingBump * 0.18;
      }

      // Off-white painted utility sleeve band
      if (inWhiteSleeve) {
        const edgeFade = smoothstep(0.185, 0.190, vUp) * smoothstep(0.275, 0.270, vUp);
        const sleeveGrime = rainStreak * 18 + (1.0 - concNoise[i]) * 12;
        r = lerp(r, 198 - sleeveGrime, edgeFade * 0.92);
        g = lerp(g, 194 - sleeveGrime, edgeFade * 0.92);
        b = lerp(b, 182 - sleeveGrime, edgeFade * 0.92);
        rough = lerp(rough, 0.44 + rainStreak * 0.10, edgeFade);
        hVal += edgeFade * 0.05;

        // Subtle dark municipal blue/grey utility code bands on sleeve
        if (vUp > 0.252 && vUp < 0.264) {
          r = lerp(r, 34, 0.65);
          g = lerp(g, 66, 0.65);
          b = lerp(b, 112, 0.65);
        }
      }

      // Classic Japanese yellow-and-black diagonal warning reflector band (seamless wrap in X!)
      if (inHazardBand) {
        const edgeFade = smoothstep(0.090, 0.095, vUp) * smoothstep(0.175, 0.170, vUp);
        // Integer stripe count (4) & matched vertical pitch (44) gives true 45-degree seamless diagonal stripes on ~10.8m pole!
        const diag = ((u * 4.0 + (vUp - 0.09) * 44.0) % 1.0 + 1.0) % 1.0;
        const isYellow = diag < 0.52;
        const scuff = (concNoise[i] - 0.5) * 20 - rainStreak * 18;
        const hr = isYellow ? (206 + scuff) : (26 + scuff * 0.4);
        const hg = isYellow ? (158 + scuff * 0.9) : (27 + scuff * 0.4);
        const hb = isYellow ? (30 + scuff * 0.4) : (30 + scuff * 0.4);

        r = lerp(r, hr, edgeFade * 0.95);
        g = lerp(g, hg, edgeFade * 0.95);
        b = lerp(b, hb, edgeFade * 0.95);
        rough = lerp(rough, isYellow ? 0.34 : 0.44, edgeFade);
        hVal += edgeFade * 0.07;
      }

      // Ground splash & damp olive moss near pole base
      if (baseSplash > 0.01) {
        const sp = baseSplash * (0.65 + 0.35 * concNoise[i]);
        r = lerp(r, 44, sp * 0.68);
        g = lerp(g, 52, sp * 0.64);
        b = lerp(b, 38, sp * 0.68);
        rough = lerp(rough, 0.52, sp * 0.6);
      }

      const o = i * 4;
      colorData[o] = clamp255(r);
      colorData[o + 1] = clamp255(g);
      colorData[o + 2] = clamp255(b);
      colorData[o + 3] = 255;

      heightArr[i] = clamp01(hVal);
      roughArr[i] = clamp01(rough);
    }
  }

  return {
    map: imageDataToTexture(S, S, colorData, { repeat: true, srgb: true, anisotropy }),
    normalMap: bakeNormalMapFromHeight(heightArr, S, S, 1.8, anisotropy, true),
    roughnessMap: bakeGrayscaleTexture(roughArr, S, S, anisotropy, true),
  };
}

// ============================================================================
// 10. WINDOWS — shojiLit, frostedDoorLit, windowDark (512x512 sRGB)
// ============================================================================

function buildShojiLitTexture(anisotropy) {
  const S = 512;
  const canvas = createCanvas(S, S);
  const ctx = canvas.getContext('2d');

  // Warm 2700K tungsten interior radial glow behind translucent washi paper
  const grad = ctx.createRadialGradient(S * 0.5, S * 0.44, S * 0.04, S * 0.5, S * 0.48, S * 0.66);
  grad.addColorStop(0.0, '#fff2cc');
  grad.addColorStop(0.28, '#ffda8a');
  grad.addColorStop(0.62, '#e8a248');
  grad.addColorStop(0.88, '#b56728');
  grad.addColorStop(1.0, '#7c3f18');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // Subtle cozy interior depth silhouette behind the translucent shoji paper
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  const roomShade = ctx.createLinearGradient(0, 0, 0, S);
  roomShade.addColorStop(0.0, 'rgba(195, 165, 130, 0.72)');
  roomShade.addColorStop(0.20, 'rgba(255, 250, 240, 1.0)');
  roomShade.addColorStop(0.76, 'rgba(245, 232, 212, 1.0)');
  roomShade.addColorStop(1.0, 'rgba(175, 135, 102, 0.85)');
  ctx.fillStyle = roomShade;
  ctx.fillRect(0, 0, S, S);

  // Soft unfocused interior hanging scroll / bookshelf silhouette
  const silGrad = ctx.createRadialGradient(S * 0.76, S * 0.68, 12, S * 0.76, S * 0.68, 145);
  silGrad.addColorStop(0.0, 'rgba(145, 105, 72, 0.45)');
  silGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = silGrad;
  ctx.fillRect(0, 0, S, S);
  ctx.restore();

  // Organic handmade washi paper fiber texture
  const rng = createRng(10103);
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 244, 215, 0.14)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 420; i++) {
    const x = rng() * S;
    const y = rng() * S;
    const len = 8 + rng() * 24;
    const ang = rng() * Math.PI;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  ctx.restore();

  // Outer window casing & 2-panel sliding shoji frames + fine kumiko lattice grid
  const border = 20;
  const centerGap = 14;
  const halfW = S / 2;

  // Soft warm light-wrap halo along lattice bars before drawing crisp wood
  const drawKumiko = (strokeStyle, barW, frameW) => {
    ctx.fillStyle = strokeStyle;
    // Outer frame
    ctx.fillRect(0, 0, S, frameW);
    ctx.fillRect(0, S - frameW, S, frameW);
    ctx.fillRect(0, 0, frameW, S);
    ctx.fillRect(S - frameW, 0, frameW, S);
    // Center meeting stiles of the two sliding shoji panels
    ctx.fillRect(halfW - centerGap, 0, centerGap * 2, S);

    // Lower solid wooden kickboard strip (腰板) along bottom 14%
    ctx.fillRect(0, S - 64, S, 64);

    // Kumiko grid inside left & right sliding panels
    const panelLefts = [frameW, halfW + centerGap];
    const panelW = halfW - centerGap - frameW;
    const topY = frameW;
    const botY = S - 64;
    const panelH = botY - topY;

    const vCells = 3;
    const hCells = 5;
    for (const px of panelLefts) {
      for (let c = 1; c < vCells; c++) {
        const x = Math.round(px + (panelW * c) / vCells - barW * 0.5);
        ctx.fillRect(x, topY, barW, panelH);
      }
      for (let r = 1; r < hCells; r++) {
        const y = Math.round(topY + (panelH * r) / hCells - barW * 0.5);
        ctx.fillRect(px, y, panelW, barW);
      }
    }
  };

  // Subtle warm rim bleed around wooden kumiko slats (universal shadowBlur, no ctx.filter dependency)
  ctx.save();
  ctx.shadowColor = 'rgba(130, 62, 18, 0.62)';
  ctx.shadowBlur = 7;
  drawKumiko('rgba(90, 44, 14, 0.75)', 9, border + 2);
  ctx.restore();

  // Crisp dark Japanese cedar wood frame & lattice
  drawKumiko('#211712', 7, border);

  // Subtle wood highlight along inner sash edges
  ctx.strokeStyle = 'rgba(95, 65, 45, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(border + 0.5, border + 0.5, halfW - centerGap - border - 1, S - 64 - border - 1);
  ctx.strokeRect(halfW + centerGap + 0.5, border + 0.5, halfW - centerGap - border - 1, S - 64 - border - 1);

  return finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy });
}

function buildFrostedDoorLitTexture(anisotropy) {
  const S = 512;
  const canvas = createCanvas(S, S);
  const ctx = canvas.getContext('2d');

  // Warm interior genkan (entryway) hallway light spilling through frosted glass
  const grad = ctx.createRadialGradient(S * 0.48, S * 0.34, S * 0.04, S * 0.5, S * 0.42, S * 0.62);
  grad.addColorStop(0.0, '#fff0c8');
  grad.addColorStop(0.32, '#ffd082');
  grad.addColorStop(0.68, '#d4873c');
  grad.addColorStop(1.0, '#78441e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // Patterned vertical-ribbed Japanese frosted glass (モールガラス / 型板ガラス)
  const rng = createRng(10211);
  for (let x = 0; x < S; x += 6) {
    ctx.fillStyle = (x % 12 === 0) ? 'rgba(255, 245, 220, 0.12)' : 'rgba(90, 50, 20, 0.10)';
    ctx.fillRect(x, 0, 3, S * 0.72);
  }
  // Fine frosted pebble stipple
  for (let i = 0; i < 1600; i++) {
    const x = rng() * S;
    const y = rng() * S * 0.72;
    ctx.fillStyle = rng() > 0.5 ? 'rgba(255, 250, 235, 0.09)' : 'rgba(110, 62, 24, 0.08)';
    ctx.fillRect(x, y, 2, 2);
  }

  // Lower solid anodized aluminum/wood kickplate (bottom 30% of sliding entrance door)
  const kickY = Math.round(S * 0.70);
  const kickGrad = ctx.createLinearGradient(0, kickY, 0, S);
  kickGrad.addColorStop(0.0, '#3a3430');
  kickGrad.addColorStop(0.6, '#2b2623');
  kickGrad.addColorStop(1.0, '#1e1b19');
  ctx.fillStyle = kickGrad;
  ctx.fillRect(0, kickY, S, S - kickY);

  // Subtle vertical slats on lower kickplate
  ctx.strokeStyle = 'rgba(18, 15, 13, 0.6)';
  ctx.lineWidth = 2;
  for (let x = 24; x < S; x += 24) {
    ctx.beginPath();
    ctx.moveTo(x, kickY);
    ctx.lineTo(x, S);
    ctx.stroke();
  }

  // Dark bronze-aluminum sliding door frame, center stiles, and horizontal transom mullions
  const frame = 20;
  const mid = S / 2;
  ctx.fillStyle = '#241f1c';
  ctx.fillRect(0, 0, S, frame);
  ctx.fillRect(0, S - frame, S, frame);
  ctx.fillRect(0, 0, frame, S);
  ctx.fillRect(S - frame, 0, frame, S);
  ctx.fillRect(mid - 16, 0, 32, S);
  ctx.fillRect(0, kickY - 8, S, 18);

  // Horizontal muntin bars across the frosted glass section
  for (const frac of [0.24, 0.47]) {
    const my = Math.round(S * frac);
    ctx.fillStyle = '#2a231f';
    ctx.fillRect(frame, my, S - frame * 2, 10);
  }

  // Vertical mullions inside each door leaf
  for (const vx of [S * 0.25, S * 0.75]) {
    ctx.fillStyle = '#2a231f';
    ctx.fillRect(Math.round(vx) - 4, frame, 8, kickY - frame);
  }

  // Recessed sliding door handles (引手) near center meeting stile
  ctx.fillStyle = '#141210';
  ctx.fillRect(mid - 32, kickY - 90, 10, 52);
  ctx.fillRect(mid + 22, kickY - 90, 10, 52);
  ctx.strokeStyle = 'rgba(165, 150, 135, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(mid - 32, kickY - 90, 10, 52);
  ctx.strokeRect(mid + 22, kickY - 90, 10, 52);

  return finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy });
}

function buildWindowDarkTexture(anisotropy) {
  const S = 512;
  const canvas = createCanvas(S, S);
  const ctx = canvas.getContext('2d');

  // Deep evening glass interior reflecting faint cool twilight dusk sky
  const bg = ctx.createLinearGradient(0, 0, S * 0.35, S);
  bg.addColorStop(0.0, '#273347');
  bg.addColorStop(0.38, '#1a2230');
  bg.addColorStop(0.72, '#121720');
  bg.addColorStop(1.0, '#0d1016');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, S, S);

  // Subtle folded interior curtain/drapery shadows visible dimly behind glass
  for (let x = 22; x < S - 22; x += 28) {
    const fold = ctx.createLinearGradient(x, 0, x + 28, 0);
    fold.addColorStop(0.0, 'rgba(6, 8, 12, 0.32)');
    fold.addColorStop(0.5, 'rgba(38, 44, 56, 0.16)');
    fold.addColorStop(1.0, 'rgba(6, 8, 12, 0.32)');
    ctx.fillStyle = fold;
    ctx.fillRect(x, 22, 28, S - 44);
  }

  // Faint diagonal twilight sky specular reflection band across glass
  ctx.save();
  const refl = ctx.createLinearGradient(0, 0, S, S * 0.85);
  refl.addColorStop(0.0, 'rgba(130, 155, 195, 0.0)');
  refl.addColorStop(0.28, 'rgba(155, 175, 210, 0.14)');
  refl.addColorStop(0.45, 'rgba(215, 170, 148, 0.08)');
  refl.addColorStop(0.65, 'rgba(120, 140, 175, 0.0)');
  ctx.fillStyle = refl;
  ctx.fillRect(20, 20, S - 40, S - 40);
  ctx.restore();

  // Subtle rain droplets & vertical water streaks on exterior glass
  const rng = createRng(10301);
  ctx.fillStyle = 'rgba(165, 185, 215, 0.12)';
  for (let i = 0; i < 120; i++) {
    const x = 24 + rng() * (S - 48);
    const y = 24 + rng() * (S - 48);
    const r = 1.0 + rng() * 2.2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Classic Japanese aluminum sliding window sash (dark charcoal/anodized bronze)
  const frame = 22;
  const mid = S / 2;
  ctx.fillStyle = '#25272b';
  ctx.fillRect(0, 0, S, frame);
  ctx.fillRect(0, S - frame, S, frame);
  ctx.fillRect(0, 0, frame, S);
  ctx.fillRect(S - frame, 0, frame, S);
  // Central overlapping meeting sash rail
  ctx.fillRect(mid - 11, frame, 22, S - frame * 2);
  // Subtle metallic highlight line on aluminum frame
  ctx.strokeStyle = 'rgba(145, 152, 165, 0.25)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(frame + 0.5, frame + 0.5, S - frame * 2 - 1, S - frame * 2 - 1);
  ctx.beginPath();
  ctx.moveTo(mid - 10, frame);
  ctx.lineTo(mid - 10, S - frame);
  ctx.stroke();

  // Small crescent window lock latch at center
  ctx.fillStyle = '#5a5f68';
  ctx.fillRect(mid - 4, S * 0.52, 8, 18);

  return finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy });
}

// ============================================================================
// 11. FOLIAGE — pineNeedles, broadleafCluster, hydrangea, bark
// ============================================================================

function buildPineNeedlesTexture(anisotropy) {
  const S = 512;
  const canvas = createCanvas(S, S);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, S, S);

  const rng = createRng(11113);

  // Dark woody Japanese black pine branch skeleton from bottom-center
  const hubs = [
    { x: S * 0.50, y: S * 0.58, r: 92, count: 68 },
    { x: S * 0.34, y: S * 0.52, r: 86, count: 64 },
    { x: S * 0.66, y: S * 0.50, r: 88, count: 64 },
    { x: S * 0.42, y: S * 0.34, r: 84, count: 66 },
    { x: S * 0.59, y: S * 0.32, r: 84, count: 64 },
    { x: S * 0.24, y: S * 0.38, r: 72, count: 54 },
    { x: S * 0.76, y: S * 0.38, r: 72, count: 54 },
    { x: S * 0.50, y: S * 0.22, r: 78, count: 62 },
    { x: S * 0.36, y: S * 0.68, r: 74, count: 52 },
    { x: S * 0.64, y: S * 0.68, r: 74, count: 52 },
    { x: S * 0.50, y: S * 0.44, r: 96, count: 72 },
  ];

  // Draw woody brown-grey twigs connecting hubs
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#33271f';
  for (const h of hubs) {
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(S * 0.50, S * 0.88);
    ctx.quadraticCurveTo((S * 0.50 + h.x) * 0.5, (S * 0.76 + h.y) * 0.5, h.x, h.y);
    ctx.stroke();
  }

  // Layer 1: deep shadowed back needles for rich solid silhouette core
  for (const h of hubs) {
    for (let k = 0; k < h.count; k++) {
      const ang = (k / h.count) * Math.PI * 2 + (rng() - 0.5) * 0.22;
      const len = h.r * (0.58 + rng() * 0.55);
      const x1 = h.x + Math.cos(ang) * len;
      const y1 = h.y + Math.sin(ang) * len;
      const cx = (h.x + x1) * 0.5 + (rng() - 0.5) * 14;
      const cy = (h.y + y1) * 0.5 + (rng() - 0.5) * 14;

      const shade = rng();
      const r = Math.round(18 + shade * 14);
      const g = Math.round(34 + shade * 22);
      const b = Math.round(21 + shade * 14);
      ctx.strokeStyle = `rgb(${r},${g},${b})`;
      ctx.lineWidth = 2.6 + rng() * 1.4;
      ctx.beginPath();
      ctx.moveTo(h.x, h.y);
      ctx.quadraticCurveTo(cx, cy, x1, y1);
      ctx.stroke();
    }
  }

  // Layer 2: mid-tone forest pine needle starburst tufts
  for (const h of hubs) {
    for (let k = 0; k < Math.floor(h.count * 0.78); k++) {
      const ang = rng() * Math.PI * 2;
      const len = h.r * (0.45 + rng() * 0.62);
      const x1 = h.x + Math.cos(ang) * len;
      const y1 = h.y + Math.sin(ang) * len;
      const cx = (h.x + x1) * 0.5 + (rng() - 0.5) * 10;
      const cy = (h.y + y1) * 0.5 + (rng() - 0.5) * 10;

      const lift = rng();
      const r = Math.round(28 + lift * 20);
      const g = Math.round(52 + lift * 32);
      const b = Math.round(30 + lift * 22);
      ctx.strokeStyle = `rgb(${r},${g},${b})`;
      ctx.lineWidth = 1.9 + rng() * 1.0;
      ctx.beginPath();
      ctx.moveTo(h.x, h.y);
      ctx.quadraticCurveTo(cx, cy, x1, y1);
      ctx.stroke();
    }
    // Small warm-brown pine needle sheath bud at starburst center
    ctx.fillStyle = '#473628';
    ctx.beginPath();
    ctx.arc(h.x, h.y, 5.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Layer 3: subtle rain-slicked twilight specular highlight tips
  for (const h of hubs) {
    for (let k = 0; k < 16; k++) {
      const ang = -Math.PI * 0.95 + rng() * Math.PI * 0.9; // upper sky-facing side
      const len = h.r * (0.42 + rng() * 0.56);
      const x0 = h.x + Math.cos(ang) * (len * 0.3);
      const y0 = h.y + Math.sin(ang) * (len * 0.3);
      const x1 = h.x + Math.cos(ang) * len;
      const y1 = h.y + Math.sin(ang) * len;
      ctx.strokeStyle = 'rgba(84, 118, 92, 0.75)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  }

  bleedAlphaBorderRGB(ctx, S, S, 4);
  return finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy });
}

function drawGlossyLeaf(ctx, x, y, angle, length, width, baseRGB, highlightRGB) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  // Tapered botanical broadleaf silhouette (camellia/laurel profile)
  const grad = ctx.createLinearGradient(0, 0, length, 0);
  grad.addColorStop(0.0, `rgb(${baseRGB[0]},${baseRGB[1]},${baseRGB[2]})`);
  grad.addColorStop(0.65, `rgb(${Math.min(255, baseRGB[0] + 10)},${Math.min(255, baseRGB[1] + 16)},${Math.min(255, baseRGB[2] + 8)})`);
  grad.addColorStop(1.0, `rgb(${highlightRGB[0]},${highlightRGB[1]},${highlightRGB[2]})`);

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(length * 0.25, -width * 0.65, length * 0.72, -width * 0.52, length, 0);
  ctx.bezierCurveTo(length * 0.72, width * 0.52, length * 0.25, width * 0.65, 0, 0);
  ctx.closePath();
  ctx.fill();

  // Subtle dark edge contour for visual depth between overlapping leaves
  ctx.strokeStyle = 'rgba(12, 22, 12, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Central leaf midrib vein & subtle wet specular streak
  ctx.strokeStyle = 'rgba(128, 162, 114, 0.36)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(3, 0);
  ctx.lineTo(length * 0.88, 0);
  ctx.stroke();

  ctx.fillStyle = 'rgba(168, 200, 180, 0.16)';
  ctx.beginPath();
  ctx.ellipse(length * 0.42, -width * 0.16, length * 0.22, width * 0.10, -0.1, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function buildBroadleafClusterTexture(anisotropy) {
  const S = 512;
  const canvas = createCanvas(S, S);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, S, S);

  const rng = createRng(11239);

  // Branching thin dark garden twigs
  const branches = [
    { x0: S * 0.50, y0: S * 0.90, x1: S * 0.48, y1: S * 0.18 },
    { x0: S * 0.50, y0: S * 0.74, x1: S * 0.18, y1: S * 0.36 },
    { x0: S * 0.50, y0: S * 0.70, x1: S * 0.82, y1: S * 0.34 },
    { x0: S * 0.49, y0: S * 0.52, x1: S * 0.22, y1: S * 0.18 },
    { x0: S * 0.49, y0: S * 0.48, x1: S * 0.78, y1: S * 0.20 },
    { x0: S * 0.50, y0: S * 0.80, x1: S * 0.26, y1: S * 0.64 },
    { x0: S * 0.50, y0: S * 0.78, x1: S * 0.75, y1: S * 0.62 },
  ];

  ctx.strokeStyle = '#2d231c';
  ctx.lineCap = 'round';
  for (let i = 0; i < branches.length; i++) {
    const br = branches[i];
    ctx.lineWidth = i === 0 ? 6 : 3.8;
    ctx.beginPath();
    ctx.moveTo(br.x0, br.y0);
    ctx.lineTo(br.x1, br.y1);
    ctx.stroke();
  }

  // Generate ~90 layered glossy broadleaf leaves along branches (back dark -> front bright)
  const leaves = [];
  for (const br of branches) {
    const count = 13;
    for (let k = 0; k < count; k++) {
      const t = 0.18 + (k / (count - 1)) * 0.82;
      const px = lerp(br.x0, br.x1, t) + (rng() - 0.5) * 26;
      const py = lerp(br.y0, br.y1, t) + (rng() - 0.5) * 26;
      const baseAng = Math.atan2(br.y1 - br.y0, br.x1 - br.x0);
      const side = (k & 1) ? 1 : -1;
      const ang = baseAng + side * (0.35 + rng() * 0.95);
      const len = 46 + rng() * 44;
      const wid = len * (0.44 + rng() * 0.14);
      const depth = rng(); // 0 = deep interior shadow, 1 = glossy upper wet leaf
      leaves.push({ px, py, ang, len, wid, depth });
    }
  }
  leaves.sort((a, b) => a.depth - b.depth);

  for (const lf of leaves) {
    const d = lf.depth;
    const baseRGB = [
      Math.round(lerp(20, 44, d)),
      Math.round(lerp(36, 74, d)),
      Math.round(lerp(21, 38, d)),
    ];
    const hiRGB = [
      Math.round(lerp(30, 68, d)),
      Math.round(lerp(52, 102, d)),
      Math.round(lerp(28, 56, d)),
    ];
    drawGlossyLeaf(ctx, lf.px, lf.py, lf.ang, lf.len, lf.wid, baseRGB, hiRGB);
  }

  bleedAlphaBorderRGB(ctx, S, S, 4);
  return finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy });
}

function buildHydrangeaTexture(anisotropy) {
  const S = 256;
  const canvas = createCanvas(S, S);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, S, S);

  const rng = createRng(11351);

  // Lush dark wet hydrangea leaves forming outer base collar
  const leafAngles = [-2.6, -2.1, -1.5, -0.9, -0.4, 0.2, 0.7, 1.3, 1.9, 2.5, 3.0];
  for (let i = 0; i < leafAngles.length; i++) {
    const ang = leafAngles[i] + (rng() - 0.5) * 0.25;
    const dist = 28 + rng() * 24;
    const lx = S * 0.5 + Math.cos(ang) * dist;
    const ly = S * 0.55 + Math.sin(ang) * dist;
    const len = 54 + rng() * 24;
    const wid = len * 0.62;
    drawGlossyLeaf(ctx, lx, ly, ang, len, wid, [24, 48, 26], [46, 78, 44]);
  }

  // Three lush rounded ajisai (紫陽花) blossom clusters in muted twilight blue/lavender/soft rose
  const clusters = [
    { cx: S * 0.36, cy: S * 0.42, r: 44, palette: [[82, 104, 152], [108, 130, 178], [66, 82, 124]] },
    { cx: S * 0.64, cy: S * 0.44, r: 42, palette: [[116, 102, 154], [142, 122, 172], [86, 74, 120]] },
    { cx: S * 0.50, cy: S * 0.58, r: 40, palette: [[138, 106, 136], [162, 126, 152], [96, 72, 98]] },
  ];

  const drawFloret = (x, y, rad, rgb, rot) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
    for (let p = 0; p < 4; p++) {
      ctx.rotate(Math.PI * 0.5);
      ctx.beginPath();
      ctx.ellipse(rad * 0.62, 0, rad * 0.62, rad * 0.48, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Tiny pale center bud
    ctx.fillStyle = `rgb(${Math.min(255, rgb[0] + 45)},${Math.min(255, rgb[1] + 45)},${Math.min(255, rgb[2] + 40)})`;
    ctx.beginPath();
    ctx.arc(0, 0, rad * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  for (const cl of clusters) {
    // Dark shadowed core behind florets
    ctx.fillStyle = 'rgba(26, 34, 44, 0.85)';
    ctx.beginPath();
    ctx.arc(cl.cx, cl.cy, cl.r * 0.86, 0, Math.PI * 2);
    ctx.fill();

    // 38 layered 4-petal hydrangea florets per dome
    for (let f = 0; f < 38; f++) {
      const a = rng() * Math.PI * 2;
      const radDist = Math.sqrt(rng()) * cl.r * 0.92;
      const fx = cl.cx + Math.cos(a) * radDist;
      const fy = cl.cy + Math.sin(a) * radDist;
      const fSize = 6.0 + rng() * 4.5;
      // Upper florets slightly brighter (twilight sky bounce)
      const pIdx = fy < cl.cy ? (rng() > 0.35 ? 1 : 0) : (rng() > 0.45 ? 0 : 2);
      const col = cl.palette[pIdx];
      const jitter = (rng() - 0.5) * 18;
      drawFloret(fx, fy, fSize, [
        clamp255(col[0] + jitter),
        clamp255(col[1] + jitter),
        clamp255(col[2] + jitter),
      ], rng() * Math.PI);
    }
  }

  bleedAlphaBorderRGB(ctx, S, S, 4);
  return finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy });
}

function buildBarkTextures(anisotropy) {
  const S = 512;
  const N = S * S;

  const warp = generatePeriodicFBM(S, S, 8, 4, 3, 0.55, 11411);
  const scaleW = generatePeriodicWorley(S, S, 10, 4, 11437, warp, warp, 0.08);
  const grain = generatePeriodicFBM(S, S, 32, 8, 4, 0.60, 11471);
  const moss = generatePeriodicFBM(S, S, 8, 8, 3, 0.55, 11497);

  const colorData = new Uint8ClampedArray(N * 4);
  const roughArr = new Float32Array(N);
  const heightArr = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    // Deep bark plate fissures from stretched Worley edges
    const fissure = 1.0 - smoothstep(0.03, 0.22, scaleW.edge[i]);
    const plate = smoothstep(0.08, 0.38, scaleW.edge[i]);
    const gr = grain[i];

    // Wet dark Japanese black pine / hardwood bark tones
    let r = 54 + (gr - 0.5) * 28 + plate * 14;
    let g = 45 + (gr - 0.5) * 24 + plate * 11;
    let b = 39 + (gr - 0.5) * 20 + plate * 9;

    // Deep dark crevices
    r = lerp(r, 25, fissure * 0.50);
    g = lerp(g, 23, fissure * 0.50);
    b = lerp(b, 21, fissure * 0.50);

    // Subtle mossy olive-green & pale bark lichen flecks
    const mossMask = smoothstep(0.56, 0.82, moss[i]) * (0.45 + 0.55 * plate);
    r = lerp(r, 54, mossMask * 0.58);
    g = lerp(g, 68, mossMask * 0.58);
    b = lerp(b, 42, mossMask * 0.58);

    const o = i * 4;
    colorData[o] = clamp255(r);
    colorData[o + 1] = clamp255(g);
    colorData[o + 2] = clamp255(b);
    colorData[o + 3] = 255;

    const hVal = 0.32 + plate * 0.26 + (gr - 0.5) * 0.29 - fissure * 0.09;
    heightArr[i] = clamp01(hVal);

    // Wet dark rain-slicked bark (0.50-0.84)
    let rough = 0.54 + (1.0 - plate) * 0.24 + (1.0 - gr) * 0.12;
    rough = lerp(rough, 0.86, fissure);
    roughArr[i] = clamp01(rough);
  }

  return {
    map: imageDataToTexture(S, S, colorData, { repeat: true, srgb: true, anisotropy }),
    normalMap: bakeNormalMapFromHeight(heightArr, S, S, 3.0, anisotropy, true),
    roughnessMap: bakeGrayscaleTexture(roughArr, S, S, anisotropy, true),
  };
}

// ============================================================================
// 12. HALO MIE-SCATTERING SPRITE (256x256 RGBA) & WET FALLEN LEAVES (256x256)
// ============================================================================

function buildHaloSpriteTexture() {
  const S = 256;
  const data = new Uint8ClampedArray(S * S * 4);
  const rng = createRng(12101);
  const half = S * 0.5;

  let idx = 0;
  for (let y = 0; y < S; y++) {
    const dy = (y + 0.5 - half) / half;
    for (let x = 0; x < S; x++) {
      const dx = (x + 0.5 - half) / half;
      const r = Math.sqrt(dx * dx + dy * dy);

      // Smooth window guarantees EXACT 0.000 before square sprite borders (zero box edges!)
      const edgeWindow = Math.pow(1.0 - smoothstep(0.62, 0.985, r), 2.2);

      // Physically inspired Mie scattering: bright hot bulb core + exponential bloom + inverse-square fog halo
      const core = Math.exp(-r * r * 30.0) * 0.95;
      const innerBloom = Math.exp(-r * 5.0) * 0.52;
      const mieTail = (1.0 / (1.0 + r * r * 20.0)) * 0.26;
      const intensity = clamp01((core + innerBloom + mieTail) * edgeWindow);

      // Tiny triangular dither eliminates 8-bit banding completely in dark twilight fog
      const dither = (rng() - rng()) * (0.65 / 255);
      const a = clamp01(intensity + dither);
      // Soft RGB rolloff near extreme outer zero-edge keeps premultiplied/non-premultiplied clean
      const rgb = clamp255(Math.pow(clamp01(edgeWindow * 1.4), 0.35) * 255);

      data[idx] = rgb;
      data[idx + 1] = rgb;
      data[idx + 2] = rgb;
      data[idx + 3] = clamp255(a * 255);
      idx += 4;
    }
  }

  return imageDataToTexture(S, S, data, { repeat: false, srgb: true, anisotropy: 1 });
}

function buildWetLeavesTexture(anisotropy) {
  const S = 256;
  const canvas = createCanvas(S, S);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, S, S);

  const rng = createRng(13109);
  // Natural cluster of 11 fallen wet brownish-olive / chestnut leaves near gutters
  const palette = [
    [[74, 52, 32], [98, 70, 42]],   // wet chestnut brown
    [[64, 62, 34], [88, 84, 46]],   // decaying olive-ochre
    [[86, 56, 30], [116, 76, 40]],  // wet russet amber
    [[48, 46, 30], [68, 66, 42]],   // dark soggy olive-brown
    [[58, 42, 28], [80, 58, 38]],   // rain-darkened umber
  ];

  for (let i = 0; i < 12; i++) {
    const angleRing = (i / 12) * Math.PI * 2 + (rng() - 0.5) * 0.55;
    const dist = 16 + rng() * 68;
    const lx = S * 0.5 + Math.cos(angleRing) * dist;
    const ly = S * 0.5 + Math.sin(angleRing) * dist;
    const rot = rng() * Math.PI * 2;
    const len = 34 + rng() * 26;
    const wid = len * (0.48 + rng() * 0.18);
    const pal = palette[i % palette.length];
    drawGlossyLeaf(ctx, lx, ly, rot, len, wid, pal[0], pal[1]);
  }

  bleedAlphaBorderRGB(ctx, S, S, 4);
  return finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy });
}

// ============================================================================
// 13. EXPORTED HELPER GENERATORS — Address/Name Plates & Japanese License Plate
// ============================================================================

/**
 * Creates a crisp paired Japanese gatepost plaque CanvasTexture:
 * - Left: iconic dark-blue enameled steel municipal address plate (e.g. '二丁目 14-6')
 * - Right: weathered vertical cedar wooden nameplate / 表札 (e.g. '高橋')
 * If surname is omitted, renders the full-width blue enameled address plate.
 */
export function createAddressPlateTexture(address = '二丁目 14-6', surname = '') {
  const hasSurname = Boolean(surname && String(surname).trim().length > 0);
  const W = hasSurname ? 320 : 256;
  const H = 160;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Subtle dark weathered concrete mount backing
  ctx.fillStyle = '#3c3e3d';
  ctx.fillRect(0, 0, W, H);
  const rng = createRng(
    Array.from(String(address) + String(surname)).reduce((acc, ch) => ((acc * 33) ^ ch.charCodeAt(0)) >>> 0, 5381)
  );
  for (let i = 0; i < 360; i++) {
    const shade = 48 + Math.floor(rng() * 34);
    ctx.fillStyle = `rgb(${shade},${shade},${shade - 2})`;
    ctx.fillRect(rng() * W, rng() * H, 2 + rng() * 3, 2 + rng() * 3);
  }

  // --- Blue Enameled Municipal Address Plate (街区表示板) ---
  const pX = 8;
  const pY = 12;
  const pW = hasSurname ? 182 : W - 16;
  const pH = H - 24;

  // Drop shadow
  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.fillRect(pX + 3, pY + 4, pW, pH);

  // Enamel blue base gradient
  const blueGrad = ctx.createLinearGradient(pX, pY, pX, pY + pH);
  blueGrad.addColorStop(0.0, '#1e578c');
  blueGrad.addColorStop(0.55, '#164573');
  blueGrad.addColorStop(1.0, '#11355a');
  ctx.fillStyle = blueGrad;
  ctx.fillRect(pX, pY, pW, pH);

  // Crisp white enamel inset border
  ctx.strokeStyle = 'rgba(236, 240, 244, 0.88)';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(pX + 6, pY + 6, pW - 12, pH - 12);

  // Address text (split e.g. '二丁目 14-6' into top block name & bold house number)
  const parts = String(address).trim().split(/\s+/);
  ctx.fillStyle = '#eff3f6';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (parts.length >= 2) {
    ctx.font = '600 26px "Yu Gothic", "Meiryo", "Hiragino Kaku Gothic ProN", sans-serif';
    ctx.fillText(parts[0], pX + pW * 0.5, pY + pH * 0.32);
    ctx.font = '700 40px "Yu Gothic", "Meiryo", "Arial", sans-serif';
    ctx.fillText(parts.slice(1).join(' '), pX + pW * 0.5, pY + pH * 0.68);
  } else {
    ctx.font = '700 32px "Yu Gothic", "Meiryo", "Hiragino Kaku Gothic ProN", sans-serif';
    ctx.fillText(parts[0] || '二丁目 14-6', pX + pW * 0.5, pY + pH * 0.52);
  }

  // Tiny corner rivets & subtle rust tear
  const rivets = [
    [pX + 12, pY + 12],
    [pX + pW - 12, pY + 12],
    [pX + 12, pY + pH - 12],
    [pX + pW - 12, pY + pH - 12],
  ];
  for (const [rx, ry] of rivets) {
    ctx.fillStyle = 'rgba(110, 56, 30, 0.45)';
    ctx.fillRect(rx - 1.5, ry, 3, 9);
    ctx.fillStyle = '#aeb4ba';
    ctx.beginPath();
    ctx.arc(rx, ry, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle rain grime & enamel weathering across plate
  const grime = ctx.createLinearGradient(0, pY, 0, pY + pH);
  grime.addColorStop(0.0, 'rgba(15, 18, 22, 0.16)');
  grime.addColorStop(0.3, 'rgba(255, 255, 255, 0.05)');
  grime.addColorStop(1.0, 'rgba(12, 16, 20, 0.22)');
  ctx.fillStyle = grime;
  ctx.fillRect(pX, pY, pW, pH);

  // --- Paired Weathered Wooden Nameplate (表札) ---
  if (hasSurname) {
    const nX = 204;
    const nY = 8;
    const nW = W - nX - 10;
    const nH = H - 16;

    // Shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.46)';
    ctx.fillRect(nX + 3, nY + 4, nW, nH);

    // Aged hinoki/cedar wood plank base
    const woodGrad = ctx.createLinearGradient(nX, nY, nX + nW, nY + nH);
    woodGrad.addColorStop(0.0, '#9c8466');
    woodGrad.addColorStop(0.5, '#866e52');
    woodGrad.addColorStop(1.0, '#6e573e');
    ctx.fillStyle = woodGrad;
    ctx.fillRect(nX, nY, nW, nH);

    // Fine vertical wood grain streaks
    for (let x = nX + 2; x < nX + nW - 2; x += 3) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(54, 38, 24, 0.16)' : 'rgba(180, 155, 122, 0.10)';
      ctx.fillRect(x, nY, 2, nH);
    }

    // Beveled frame highlight & dark edge
    ctx.strokeStyle = 'rgba(42, 30, 20, 0.72)';
    ctx.lineWidth = 3;
    ctx.strokeRect(nX + 1.5, nY + 1.5, nW - 3, nH - 3);
    ctx.strokeStyle = 'rgba(210, 190, 158, 0.26)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(nX + 4, nY + 4, nW - 8, nH - 8);

    // Vertical calligraphy surname (表札)
    const chars = Array.from(String(surname).trim());
    const count = Math.max(1, chars.length);
    const fontSize = count <= 2 ? 42 : count === 3 ? 34 : 26;
    ctx.fillStyle = '#1b1612';
    ctx.font = `700 ${fontSize}px "Yu Mincho", "MS PMincho", "Hiragino Mincho ProN", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const usableH = nH - 26;
    const step = usableH / count;
    for (let c = 0; c < count; c++) {
      const cy = nY + 13 + step * (c + 0.5);
      ctx.fillText(chars[c], nX + nW * 0.5, cy);
    }

    // Rain-darkened upper weathering on wooden nameplate
    const wRain = ctx.createLinearGradient(0, nY, 0, nY + nH);
    wRain.addColorStop(0.0, 'rgba(28, 22, 16, 0.34)');
    wRain.addColorStop(0.22, 'rgba(28, 22, 16, 0.0)');
    wRain.addColorStop(0.82, 'rgba(24, 20, 15, 0.0)');
    wRain.addColorStop(1.0, 'rgba(24, 20, 15, 0.28)');
    ctx.fillStyle = wRain;
    ctx.fillRect(nX, nY, nW, nH);
  }

  return finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy: 4 });
}

/**
 * Creates an authentic Japanese white compact passenger car license plate texture:
 * e.g. top line '品川 530', bottom line 'わ 42-18', authentic green lettering,
 * two recessed mounting bolt rivets, embossed rim, and subtle wet road grime.
 */
export function createLicensePlateTexture(text = '品川 530') {
  const W = 512;
  const H = 256;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Parse optional two-line input ('品川 530\nわ 42-18') or default bottom number
  const lines = String(text).split('\n').map((s) => s.trim()).filter(Boolean);
  const topLine = lines[0] || '品川 530';
  let hiragana = 'わ';
  let numberCode = '42-18';
  if (lines[1]) {
    const bParts = lines[1].split(/\s+/);
    if (bParts.length >= 2) {
      hiragana = bParts[0];
      numberCode = bParts.slice(1).join(' ');
    } else {
      numberCode = bParts[0];
    }
  }

  // Reflective off-white enameled aluminum plate background
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0.0, '#ecebe4');
  bg.addColorStop(0.65, '#e2e1d8');
  bg.addColorStop(1.0, '#c8c6bc');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Embossed outer metallic plate rim (rounded rectangle)
  ctx.save();
  ctx.strokeStyle = '#9b9a90';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, W - 10, H - 10);
  ctx.strokeStyle = '#f8f7f2';
  ctx.lineWidth = 3;
  ctx.strokeRect(11, 11, W - 22, H - 22);
  ctx.restore();

  // Authentic Japanese passenger plate dark green (#105c34)
  const plateGreen = '#115933';
  ctx.fillStyle = plateGreen;
  ctx.textBaseline = 'middle';

  // Top line: Prefecture + class code ('品川 530')
  ctx.textAlign = 'center';
  ctx.font = '700 54px "Yu Gothic", "Meiryo", "Hiragino Kaku Gothic ProN", sans-serif';
  ctx.fillText(topLine, W * 0.5, H * 0.25);

  // Bottom-left hiragana ('わ')
  ctx.textAlign = 'center';
  ctx.font = '700 58px "Yu Gothic", "Meiryo", "Hiragino Kaku Gothic ProN", sans-serif';
  ctx.fillText(hiragana, W * 0.16, H * 0.67);

  // Bottom main 4-digit registration ('42-18') with authentic wide bold stance
  ctx.textAlign = 'center';
  ctx.font = '800 108px "Arial Narrow", "Segoe UI", "Helvetica Neue", sans-serif';
  ctx.fillText(numberCode, W * 0.57, H * 0.68);

  // Two mounting bolt rivets at upper-left & upper-right with subtle rust weep
  for (const bx of [W * 0.21, W * 0.79]) {
    const by = H * 0.19;
    // Slight dark grime ring & rust dribble
    ctx.fillStyle = 'rgba(110, 62, 34, 0.30)';
    ctx.fillRect(bx - 3, by + 6, 6, 22);
    // Bolt washer & hexagonal metallic head
    ctx.fillStyle = '#6f7378';
    ctx.beginPath();
    ctx.arc(bx, by, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#b4b8be';
    ctx.beginPath();
    ctx.arc(bx - 1.5, by - 1.5, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#404448';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(bx - 4, by);
    ctx.lineTo(bx + 4, by);
    ctx.stroke();
  }

  // Subtle road splash grime & micro-scratches along lower half
  const rng = createRng(14107);
  const grime = ctx.createLinearGradient(0, H * 0.55, 0, H);
  grime.addColorStop(0.0, 'rgba(42, 38, 32, 0.0)');
  grime.addColorStop(1.0, 'rgba(34, 30, 26, 0.26)');
  ctx.fillStyle = grime;
  ctx.fillRect(0, H * 0.55, W, H * 0.45);

  for (let i = 0; i < 180; i++) {
    const gx = rng() * W;
    const gy = H * 0.45 + rng() * H * 0.55;
    const gr = 0.8 + rng() * 2.4;
    ctx.fillStyle = `rgba(48, 44, 38, ${0.06 + rng() * 0.12})`;
    ctx.beginPath();
    ctx.arc(gx, gy, gr, 0, Math.PI * 2);
    ctx.fill();
  }

  return finalizeTexture(canvas, { repeat: false, srgb: true, anisotropy: 4 });
}

// ============================================================================
// MASTER ENTRYPOINT: generateAllTextures(renderer, onProgress)
// ============================================================================

export async function generateAllTextures(renderer, onProgress, yieldFrame = () => Promise.resolve()) {
  const report = (fraction, statusText) => {
    if (typeof onProgress === 'function') {
      onProgress(fraction, statusText);
    }
  };

  const maxAniso =
    renderer && renderer.capabilities && typeof renderer.capabilities.getMaxAnisotropy === 'function'
      ? Math.min(8, renderer.capabilities.getMaxAnisotropy())
      : 4;

  report(0.04, 'Baking wet Japanese asphalt & puddle basins...');
  const asphalt = buildAsphaltTextures(maxAniso);

  report(0.18, 'Synthesizing weathered stucco mortar walls...');
  await yieldFrame();
  const mortar = buildAllMortarTextures(maxAniso);

  report(0.32, 'Generating Japanese charred & weathered cedar wood...');
  await yieldFrame();
  const woodDark = buildWoodTexture({
    planks: 8,
    baseRGB: [56, 44, 37],
    grainRGB: [28, 22, 18],
    gapWidth: 3.4,
    charStrength: 0.85,
    silverStrength: 0.0,
    mossStrength: 0.45,
    baseRough: [0.54, 0.80],
    wetRough: 0.38,
    seed: 3101,
  }, maxAniso);

  const woodWeathered = buildWoodTexture({
    planks: 8,
    baseRGB: [108, 99, 89],
    grainRGB: [68, 60, 52],
    gapWidth: 3.2,
    charStrength: 0.0,
    silverStrength: 0.72,
    mossStrength: 0.65,
    baseRough: [0.72, 0.92],
    wetRough: 0.48,
    seed: 3209,
  }, maxAniso);

  const woodAged = buildWoodTexture({
    planks: 8,
    baseRGB: [78, 61, 49],
    grainRGB: [44, 33, 26],
    gapWidth: 3.0,
    charStrength: 0.22,
    silverStrength: 0.20,
    mossStrength: 0.58,
    baseRough: [0.62, 0.86],
    wetRough: 0.42,
    seed: 3313,
  }, maxAniso);

  const woodFence = buildWoodTexture({
    planks: 10,
    baseRGB: [64, 52, 42],
    grainRGB: [32, 25, 20],
    gapWidth: 3.8,
    charStrength: 0.30,
    silverStrength: 0.14,
    mossStrength: 0.82,
    baseRough: [0.50, 0.76],
    wetRough: 0.36,
    seed: 3433,
  }, maxAniso);

  report(0.48, 'Sculpting mossy concrete blocks & clay kawara roofs...');
  await yieldFrame();
  const concreteBlock = buildConcreteBlockTextures(maxAniso);
  const kawaraRoof = buildKawaraRoofTextures(maxAniso);

  report(0.60, 'Weathering corrugated tin, curbs & steel grates...');
  await yieldFrame();
  const tinCorrugated = buildTinCorrugatedTextures(maxAniso);
  const gutterConcrete = buildGutterConcreteTextures(maxAniso);
  const metalGrate = buildMetalGrateTextures(maxAniso);
  const castIronCover = buildCastIronCover(maxAniso);

  report(0.72, 'Painting utility poles & warm shoji windows...');
  await yieldFrame();
  const utilityPole = buildUtilityPoleTextures(maxAniso);
  const windows = {
    shojiLit: buildShojiLitTexture(maxAniso),
    frostedDoorLit: buildFrostedDoorLitTexture(maxAniso),
    windowDark: buildWindowDarkTexture(maxAniso),
  };

  report(0.84, 'Drawing black pine needles, hydrangeas & wet bark...');
  await yieldFrame();
  const foliage = {
    pineNeedles: buildPineNeedlesTexture(maxAniso),
    broadleafCluster: buildBroadleafClusterTexture(maxAniso),
    hydrangea: buildHydrangeaTexture(maxAniso),
    bark: buildBarkTextures(maxAniso),
  };

  report(0.95, 'Synthesizing Mie light halos & fallen wet leaves...');
  const haloSprite = buildHaloSpriteTexture();
  const wetLeaves = buildWetLeavesTexture(maxAniso);

  report(1.0, 'Procedural PBR textures ready.');

  return {
    asphalt,
    mortar,
    woodDark,
    woodWeathered,
    woodAged,
    woodFence,
    concreteBlock,
    kawaraRoof,
    tinCorrugated,
    gutterConcrete,
    metalGrate,
    castIronCover,
    utilityPole,
    windows,
    foliage,
    haloSprite,
    wetLeaves,
    // Convenience lookup table matching alleyCurve.js wallType & lowerCladding keys
    materialSets: {
      mortar_grey: mortar.mortar_grey,
      mortar_taupe: mortar.mortar_taupe,
      mortar_stained: mortar.mortar_stained,
      mortar_cream: mortar.mortar_cream,
      wood_dark: woodDark,
      wood_weathered: woodWeathered,
      wood_aged: woodAged,
      wood_fence: woodFence,
      tin_corrugated: tinCorrugated,
      concrete_block: concreteBlock,
      kawara_roof: kawaraRoof,
      gutter_concrete: gutterConcrete,
    },
  };
}
