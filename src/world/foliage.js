import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getEntranceBays } from './architecture.js';
import {
  HOUSE_LOTS,
  POLE_SPECS,
  WALL_LINE,
  getCenterX,
  alleyToWorld,
  getForwardTangent,
  getRightNormal,
  createRng,
} from '../core/alleyCurve.js';

function texOf(entry) {
  if (!entry) return null;
  return entry.isTexture ? entry : (entry.map || null);
}

function ensureRepeat(tex) {
  if (!tex) return null;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// All inputs are indexed. Keeping the shared vertices also keeps adjacent
// triangles on one wind sample instead of evaluating the same point six times.
function mergeIndexed(geos) {
  if (!geos.length) return null;
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  return merged;
}

/**
 * Builds a tapered organic curved branch tube along a CatmullRomCurve3 using
 * parallel transport frames (no sudden twists) with bark UVs.
 */
function buildTaperedBranch(points, rStart, rEnd, tubularSegs = 10, radialSegs = 6, rng = null) {
  const curve = new THREE.CatmullRomCurve3(points);
  curve.arcLengthDivisions = tubularSegs * 5;
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const numVerts = (tubularSegs + 1) * (radialSegs + 1);
  const positions = new Float32Array(numVerts * 3);
  const normals = new Float32Array(numVerts * 3);
  const uvs = new Float32Array(numVerts * 2);

  const curveLen = Math.max(0.2, curve.getLength());
  const pt = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  let vi = 0;
  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, pt);
    // Smooth organic root flare near base + taper toward branch tip
    const flare = i === 0 ? 1.18 : 1.0;
    const baseR = THREE.MathUtils.lerp(rStart, rEnd, Math.pow(t, 0.85)) * flare;
    const N = frames.normals[i];
    const B = frames.binormals[i];

    const seam = rng ? 0.93 + rng() * 0.14 : 1;
    for (let j = 0; j <= radialSegs; j++) {
      const ang = (j / radialSegs) * Math.PI * 2;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      const gnarl = (j === 0 || j === radialSegs || !rng) ? seam : 0.93 + rng() * 0.14;
      const r = baseR * gnarl;

      nrm.set(
        cosA * N.x + sinA * B.x,
        cosA * N.y + sinA * B.y,
        cosA * N.z + sinA * B.z
      ).normalize();

      positions[vi * 3] = pt.x + nrm.x * r;
      positions[vi * 3 + 1] = pt.y + nrm.y * r;
      positions[vi * 3 + 2] = pt.z + nrm.z * r;

      normals[vi * 3] = nrm.x;
      normals[vi * 3 + 1] = nrm.y;
      normals[vi * 3 + 2] = nrm.z;

      uvs[vi * 2] = (j / radialSegs) * Math.max(1, Math.round(17 * rStart));
      uvs[vi * 2 + 1] = (t * curveLen) / 0.56;
      vi++;
    }
  }

  const indices = [];
  const stride = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      // With B = tangent x N, winding along the ring first faces the bark out.
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds a subtly arched 2x2 foliage spray card (so foliage has natural 3D curvature
 * rather than flat cardboard billboards) with per-vertex occlusion color & wind sway weights.
 */
function buildFoliageCard({
  center,
  width,
  height,
  arch = 0.14,
  euler,
  colorInner,
  colorOuter,
  swayStrength = 1.0,
}) {
  const geo = new THREE.PlaneGeometry(width, height, 2, 2);
  const pos = geo.attributes.position;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const sways = new Float32Array(count);
  const col = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nx = width > 0 ? (x / (width * 0.5)) : 0;
    const ny = height > 0 ? (y / (height * 0.5)) : 0;
    const r2 = Math.min(1.0, (nx * nx + ny * ny) * 0.55);

    // Gentle dome/droop along card edges for realistic foliage depth
    const zCurve = -arch * r2 * Math.min(width, height);
    pos.setZ(i, zCurve);

    col.copy(colorInner).lerp(colorOuter, r2);
    colors[i * 3] = col.r;
    colors[i * 3 + 1] = col.g;
    colors[i * 3 + 2] = col.b;

    // The authored stem begins near the bottom centre of each texture.
    const growth = THREE.MathUtils.clamp((ny + 1) * 0.5, 0, 1);
    sways[i] = swayStrength * (Math.pow(growth, 1.65) + nx * nx * 0.12);
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aSway', new THREE.BufferAttribute(sways, 1));
  geo.computeVertexNormals();

  const m = new THREE.Matrix4().compose(
    center,
    new THREE.Quaternion().setFromEuler(euler),
    new THREE.Vector3(1, 1, 1)
  );
  geo.applyMatrix4(m);
  return geo;
}

// Join each spray to its bough with a tapered twig. Reuse forks on adjacent
// twigs so the silhouette branches organically when seen against the sky.
const twigShape = new THREE.CylinderGeometry(0.28, 1, 1, 3, 1, true);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
function makeSprig(barkGeos, tip) {
  const forks = [tip];
  return (cards, opts) => {
    const card = buildFoliageCard(opts);
    cards.push(card);
    const pos = card.attributes.position;
    const stem = new THREE.Vector3().fromBufferAttribute(pos, 7)
      .lerp(new THREE.Vector3().fromBufferAttribute(pos, 4), 0.28);
    let start = tip;
    for (const p of forks) {
      if (p.distanceToSquared(stem) < start.distanceToSquared(stem)) start = p;
    }
    const axis = stem.clone().sub(start);
    const length = axis.length();
    if (length < 0.012) return;
    const rad = Math.min(0.018, 0.005 + length * 0.014);
    const mid = start.clone().lerp(stem, 0.5);
    const rot = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, axis.normalize());
    const twig = new THREE.BufferGeometry().copy(twigShape).scale(rad, length + 0.007, rad);
    barkGeos.push(twig.applyQuaternion(rot).translate(mid.x, mid.y, mid.z));
    if (length > 0.14) forks.push(start.clone().lerp(stem, 0.69));
  };
}

/**
 * Adds a cloud-pruned Japanese Black Pine foliage pad (horizontal tufted pine needle clusters)
 * around a branch tip with crossed cards so it reads volumetrically from below and at distance.
 */
function addPinePad(barkGeos, pineGeos, tipPos, radiusX, radiusZ, padHeight, rng, swayScale = 1.0) {
  const spray = makeSprig(barkGeos, tipPos);
  // The maps already contain green albedo. Only modulate occlusion and the
  // subtle difference between waxy young tips and shaded, older needles.
  const innerCol = new THREE.Color(0x969ca3);
  const outerCol = new THREE.Color(0xe4eee9);
  const rimCol = new THREE.Color(0xfffccb);
  const cardCount = 21 + Math.floor(rng() * 7);
  for (let i = 0; i < cardCount; i++) {
    const ang = i * 2.39996 + (rng() - 0.5) * 0.38;
    const radF = Math.sqrt((i + rng()) / cardCount) * 0.89;
    const cx = tipPos.x + Math.cos(ang) * radiusX * radF;
    const cz = tipPos.z + Math.sin(ang) * radiusZ * radF;
    // Flat-bottomed, gently domed classic Japanese cloud-pine profile
    const domeY = (1.0 - radF * radF * 1.22) * padHeight * (0.42 + rng() * 0.44);
    const cy = tipPos.y + domeY - padHeight * 0.05;

    const cardW = (0.57 + rng() * 0.32) * (0.66 + 0.34 * radiusX);
    const cardH = cardW * (0.80 + rng() * 0.24);

    // Most sprays fan near the horizontal, with steeper interior tufts.
    const isCrossTuft = i % 4 === 0 || i < 2;
    const rx = isCrossTuft
      ? -Math.PI * 0.20 + (rng() - 0.5) * 0.65
      : -Math.PI * 0.37 + (rng() - 0.5) * 0.73;
    const ry = -ang - Math.PI * 0.5 + (rng() - 0.5) * 0.85;
    const rz = (rng() - 0.5) * 0.45;

    const shade = 0.82 + rng() * 0.32;
    const cIn = innerCol.clone().multiplyScalar(shade);
    const cOut = (rng() < 0.35 ? rimCol : outerCol).clone().multiplyScalar(shade);

    const center = new THREE.Vector3(cx, cy, cz);
    spray(pineGeos, {
      center,
      width: cardW,
      height: cardH,
      arch: 0.30,
      euler: new THREE.Euler(rx, ry, rz, 'YXZ'),
      colorInner: cIn,
      colorOuter: cOut,
      swayStrength: swayScale * (0.65 + radF * 0.55),
    });
    // Split outer sprays into crossing bundles to break up large edge-on
    // planes when a lamp illuminates the underside of the canopy.
    if (radF > 0.64) {
      spray(pineGeos, {
        center: center.clone().lerp(tipPos, 0.19),
        width: cardW * 0.89,
        height: cardH * 0.85,
        arch: 0.31,
        euler: new THREE.Euler(rx + 0.52, ry + 1.25, rz - 0.28, 'YXZ'),
        colorInner: cIn,
        colorOuter: cOut,
        swayStrength: swayScale,
      });
    }
  }
}

/**
 * Adds a feathery asymmetrical broadleaf canopy cluster around a forked limb tip.
 */
function addBroadleafCluster(barkGeos, leafGeos, tipPos, spread, rng, swayScale, tintHex) {
  const spray = makeSprig(barkGeos, tipPos);
  const baseOuter = new THREE.Color(tintHex);
  const baseInner = baseOuter.clone().multiplyScalar(0.56);

  const count = 21 + Math.floor(rng() * 8);
  const angle0 = rng() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const theta = angle0 + i * 2.39996 + (rng() - 0.5) * 0.60;
    const phi = (rng() - 0.43) * Math.PI * 0.76;
    const r = spread * (0.15 + Math.sqrt(rng()) * 0.75);

    const pos = new THREE.Vector3(
      tipPos.x + Math.cos(theta) * Math.cos(phi) * r,
      tipPos.y + Math.sin(phi) * r * 0.95 + spread * 0.08,
      tipPos.z + Math.sin(theta) * Math.cos(phi) * r
    );

    const w = (0.68 + rng() * 0.38) * Math.max(0.88, spread * 0.78);
    const h = w * (0.80 + rng() * 0.26);

    const rx = phi * 0.70 - 1.03 + (rng() - 0.5) * 0.95;
    const ry = -theta - Math.PI * 0.5 + (rng() - 0.5) * 1.06;
    const rz = (rng() - 0.5) * 1.1;

    const hBias = THREE.MathUtils.clamp((pos.y - (tipPos.y - spread)) / (spread * 2.0), 0.25, 1.15);
    const cIn = baseInner.clone().multiplyScalar(0.78 + hBias * 0.28);
    const cOut = baseOuter.clone().multiplyScalar(0.84 + hBias * 0.32);

    spray(leafGeos, {
      center: pos,
      width: w,
      height: h,
      arch: 0.29,
      euler: new THREE.Euler(rx, ry, rz, 'YXZ'),
      colorInner: cIn,
      colorOuter: cOut,
      swayStrength: swayScale * (0.55 + (r / Math.max(0.2, spread)) * 0.65),
    });
  }
}

/**
 * Sculpted gnarled Japanese Black Pine (黒松) rooted behind a boundary wall,
 * arching dramatic crooked horizontal boughs OVER eaves into the alley sky corridor.
 */
function buildBlackPineTree(barkGeos, pineGeos, {
  basePos,
  inwardDir,
  alongDir,
  height = 7.4,
  reachInward = 2.6,
  lean = 0.75,
  isHero = false,
  rng,
}) {
  const up = new THREE.Vector3(0, 1, 0);

  // Crooked leaning gnarled main trunk (stays rooted cleanly behind eaves, framing upper sky edges!)
  const p0 = basePos.clone().setY(-0.08);
  const p1 = basePos.clone()
    .addScaledVector(up, height * 0.28)
    .addScaledVector(inwardDir, 0.05 + rng() * 0.10)
    .addScaledVector(alongDir, (rng() - 0.5) * 0.22);
  const p2 = basePos.clone()
    .addScaledVector(up, height * 0.58)
    .addScaledVector(inwardDir, lean + rng() * 0.10)
    .addScaledVector(alongDir, 0.29 + (rng() - 0.5) * 0.28);
  const p3 = basePos.clone()
    .addScaledVector(up, height * 0.85)
    .addScaledVector(inwardDir, lean + 0.02 + rng() * 0.15)
    .addScaledVector(alongDir, (rng() - 0.5) * 0.32);
  const pTop = basePos.clone()
    .addScaledVector(up, height)
    .addScaledVector(inwardDir, lean - 0.10 + rng() * 0.25)
    .addScaledVector(alongDir, 0.20 + (rng() - 0.5) * 0.55);

  barkGeos.push(buildTaperedBranch([p0, p1, p2, p3, pTop], 0.18, 0.040, 15, 9, rng));

  // Graceful overhanging gnarled boughs framing upper left/right corners while leaving central sky open!
  const boughCount = isHero ? 7 : 6;
  const trunkCurve = new THREE.CatmullRomCurve3([p0, p1, p2, p3, pTop]);

  for (let b = 0; b < boughCount; b++) {
    const tAttach = 0.46 + (b / Math.max(1, boughCount - 1)) * 0.49;
    const attach = trunkCurve.getPointAt(Math.min(0.96, tAttach));

    const boughReach = reachInward * (isHero && b < 2 ? (0.85 + rng() * 0.22) : (0.55 + rng() * 0.38));
    const alongSpread = (b % 2 === 0 ? 1 : -1) * (0.66 + rng() * 1.55);
    const liftY = 0.09 + rng() * 0.52;

    const mid1 = attach.clone()
      .addScaledVector(inwardDir, boughReach * 0.28)
      .addScaledVector(alongDir, alongSpread * 0.48)
      .addScaledVector(up, liftY * 0.65 + (rng() - 0.5) * 0.48);
    const mid2 = attach.clone()
      .addScaledVector(inwardDir, boughReach * 0.80)
      .addScaledVector(alongDir, alongSpread * 0.76)
      .addScaledVector(up, liftY * 0.78 - 0.06);
    const tip = attach.clone()
      .addScaledVector(inwardDir, boughReach)
      .addScaledVector(alongDir, alongSpread)
      .addScaledVector(up, liftY + 0.22);

    const bRadius = THREE.MathUtils.lerp(0.118, 0.042, tAttach);
    barkGeos.push(buildTaperedBranch([attach, mid1, mid2, tip], bRadius, 0.022, 8, 5, rng));

    // Secondary forked twig off the main bough for natural silhouette richness
    const subTip = mid1.clone()
      .addScaledVector(inwardDir, boughReach * 0.38)
      .addScaledVector(alongDir, -alongSpread * 0.55 + (rng() - 0.5) * 0.6)
      .addScaledVector(up, 0.38 + rng() * 0.35);
    const subMid = mid1.clone().lerp(subTip, 0.5).addScaledVector(up, 0.18);
    barkGeos.push(buildTaperedBranch([mid1, subMid, subTip], bRadius * 0.62, 0.016, 6, 4, rng));

    // Layered horizontal pine needle pads (smaller denser cards for feathery pine silhouettes!)
    addPinePad(barkGeos, pineGeos, tip, 0.88 + rng() * 0.31, 0.94 + rng() * 0.39, 0.52 + rng() * 0.23, rng, 0.85);
    addPinePad(barkGeos, pineGeos, subTip, 0.65 + rng() * 0.26, 0.68 + rng() * 0.28, 0.40 + rng() * 0.16, rng, 0.80);
  }

  // Crown apex pad
  addPinePad(barkGeos, pineGeos, pTop, 1.02, 1.05, 0.64, rng, 1.0);
}

/**
 * Multi-forked Broadleaf Garden Tree (Japanese camellia / persimmon / maple silhouette)
 * extending arching branches and feathery organic foliage clusters over alley eaves.
 */
function buildBroadleafTree(barkGeos, leafGeos, {
  basePos,
  inwardDir,
  alongDir,
  height = 8.2,
  reachInward = 2.4,
  lean = 0.75,
  rng,
}) {
  const up = new THREE.Vector3(0, 1, 0);
  const tintPalette = [0xeff1dc, 0xfbefb7, 0xc8dbe4, 0xfff7d3];
  const treeTint = tintPalette[Math.floor(rng() * tintPalette.length)];

  const p0 = basePos.clone().setY(-0.08);
  const p1 = basePos.clone()
    .addScaledVector(up, height * 0.30)
    .addScaledVector(inwardDir, 0.13)
    .addScaledVector(alongDir, (rng() - 0.5) * 0.24);
  const pFork = basePos.clone()
    .addScaledVector(up, height * 0.46)
    .addScaledVector(inwardDir, lean)
    .addScaledVector(alongDir, (rng() - 0.5) * 0.45);

  barkGeos.push(buildTaperedBranch([p0, p1, pFork], 0.18, 0.11, 9, 9, rng));

  const limbCount = 6 + Math.floor(rng() * 2);
  for (let i = 0; i < limbCount; i++) {
    const frac = i / limbCount;
    const isAlleyFacing = i < 3;
    const reach = isAlleyFacing
      ? reachInward * (0.65 + rng() * 0.52)
      : (rng() - 0.26) * 0.82;
    const along = (i % 2 === 0 ? 1 : -1) * (0.95 + rng() * 1.55);
    const topY = height * (0.62 + frac * 0.43) + (rng() - 0.5) * 0.7;

    const lMid = pFork.clone()
      .addScaledVector(inwardDir, reach * 0.52)
      .addScaledVector(alongDir, along * 0.52)
      .setY(THREE.MathUtils.lerp(pFork.y, topY, 0.58));
    const lTip = basePos.clone()
      .addScaledVector(inwardDir, lean + reach)
      .addScaledVector(alongDir, along)
      .setY(topY);

    barkGeos.push(buildTaperedBranch([pFork, lMid, lTip], 0.095, 0.024, 7, 5, rng));
    addBroadleafCluster(barkGeos, leafGeos, lTip, 1.14 + rng() * 0.38, rng, 1.05, treeTint);

    // Secondary twig cluster midway for full layered crown volume
    const subTip = lMid.clone()
      .addScaledVector(inwardDir, reach * 0.38)
      .addScaledVector(alongDir, (rng() - 0.5) * 1.2)
      .addScaledVector(up, 0.55 + rng() * 0.45);
    barkGeos.push(buildTaperedBranch([lMid, lMid.clone().lerp(subTip, 0.5), subTip], 0.055, 0.018, 5, 4, rng));
    addBroadleafCluster(barkGeos, leafGeos, subTip, 0.92 + rng() * 0.35, rng, 0.95, treeTint);
  }
}

/**
 * Dense dark wet garden shrub & optional twilight hydrangea cluster tucked naturally behind boundary walls.
 */
function addWallShrub(barkGeos, leafGeos, hydrangeaGeos, {
  z, side, fenceHeight, setback, widthAlong, hasHydrangea, cascading, rng,
}) {
  const depth = Math.min(0.40, setback * 0.47 + 0.09);
  const uBase = side * (WALL_LINE + depth);
  const center = alleyToWorld(z, uBase, fenceHeight + 0.02, new THREE.Vector3());
  const right = getRightNormal(z, new THREE.Vector3());
  const fwd = getForwardTangent(z, new THREE.Vector3());
  const inward = right.clone().multiplyScalar(-side);

  // The lower stems remain visible on the approach, especially over low walls.
  const root = center.clone().setY(-0.015);
  const fork = center.clone().setY(fenceHeight * 0.73);
  const trunkMid = root.clone().lerp(fork, 0.42).addScaledVector(fwd, 0.10);
  barkGeos.push(buildTaperedBranch([root, trunkMid, fork], 0.043, 0.024, 4, 5, rng));
  const spray = makeSprig(barkGeos, fork);
  const count = Math.round(widthAlong * 13);
  const cIn = new THREE.Color(0x9ca098);
  const cOut = new THREE.Color(0xf6efd3);
  const top = 0.23 + rng() * 0.28;

  for (let i = 0; i < count; i++) {
    const alongOff = ((i + rng()) / count - 0.5) * widthAlong;
    const spillIn = (0.11 + rng() * 0.51) * depth;
    const hOff = -0.07 + top * (0.26 + rng() * 0.78) - 0.18 * Math.pow(alongOff / widthAlong * 2, 2);

    const pos = center.clone()
      .addScaledVector(fwd, alongOff)
      .addScaledVector(inward, spillIn)
      .add(new THREE.Vector3(0, hOff, 0));

    const w = (0.40 + rng() * 0.24) * (depth / 0.43);
    const h = w * (0.78 + rng() * 0.26);
    const shade = 0.75 + rng() * 0.28;

    spray(leafGeos, {
      center: pos,
      width: w,
      height: h,
      arch: 0.24,
      euler: new THREE.Euler((rng() - 0.5) * 1.4, rng() * Math.PI * 2, (rng() - 0.5) * 0.8, 'YXZ'),
      colorInner: cIn.clone().multiplyScalar(shade),
      colorOuter: cOut.clone().multiplyScalar(shade),
      swayStrength: 0.35,
    });
  }

  // A few untrimmed shoots spill over the coping into the light. Their
  // support points follow the masonry profile, then trail down outside it.
  if (cascading) {
    const yaw = Math.atan2(inward.x, inward.z);
    const thicket = Math.floor(3 + rng() * 3);
    for (let i = 0; i < thicket; i++) {
      const offset = ((i + rng()) / thicket - 0.5) * widthAlong * 0.83;
      const stemTop = center.clone().addScaledVector(fwd, offset)
        .addScaledVector(inward, depth - 0.12).addScaledVector(Y_AXIS, 0.15 + rng() * 0.13);
      const lip = stemTop.clone().addScaledVector(inward, 0.225).setY(fenceHeight + 0.09);
      const drop = 0.18 + Math.pow(rng(), 1.7) * 0.50;
      const tail = lip.clone().addScaledVector(fwd, (rng() - 0.5) * 0.31).addScaledVector(Y_AXIS, -drop);
      const ramp = stemTop.clone().addScaledVector(inward, -0.16).setY(fenceHeight + 0.08);
      barkGeos.push(buildTaperedBranch([fork, ramp, stemTop, lip, tail], 0.014, 0.003, 8, 3, rng));
      const trailingSpray = makeSprig(barkGeos, lip);
      const n = Math.ceil(drop / 0.135) + 1;
      for (let j = 0; j < n; j++) {
        const t = j / (n - 1);
        const w = 0.40 - 0.15 * t + rng() * 0.075;
        const pos = lip.clone().lerp(tail, t)
          .addScaledVector(fwd, (rng() - 0.5) * w * 0.39)
          .addScaledVector(inward, 0.01 + rng() * 0.055);
        trailingSpray(leafGeos, {
          center: pos,
          width: w,
          height: w * 0.96,
          arch: 0.15,
          euler: new THREE.Euler((rng() - 0.5) * 0.77, yaw + (rng() - 0.5) * 0.85,
            Math.PI + (rng() - 0.5) * 1.53, 'YXZ'),
          colorInner: cIn,
          colorOuter: cOut,
          swayStrength: 0.30,
        });
      }
    }
  }

  // Selective rainy-season dusk Hydrangea (紫陽花) blossoms peeking from wet wall hedges
  if (hasHydrangea) {
    const hInner = new THREE.Color(0xccc6d7);
    const hOuter = new THREE.Color(0xf1f3ff);
    const flowerCount = Math.max(2, Math.round(widthAlong * 2.2));
    for (let f = 0; f < flowerCount; f++) {
      const pos = center.clone()
        .addScaledVector(fwd, ((f + 0.3 + 0.4 * rng()) / flowerCount - 0.5) * widthAlong)
        .addScaledVector(inward, 0.18 + rng() * 0.10)
        .addScaledVector(Y_AXIS, top * (0.52 + rng() * 0.38));
      const sz = 0.28 + rng() * 0.12;
      const yaw = Math.atan2(inward.x, inward.z) + (rng() - 0.5) * 1.75;
      spray(hydrangeaGeos, {
        center: pos,
        width: sz,
        height: sz,
        arch: 0.28,
        euler: new THREE.Euler(-rng() * 0.85, yaw, (rng() - 0.5) * 1.7, 'YXZ'),
        colorInner: hInner,
        colorOuter: hOuter,
        swayStrength: 0.30,
      });
    }
  }
}

/**
 * Injects gentle GPU vertex wind sway + foliage upward normal smoothing (eliminates flat
 * double-sided cardboard specular flashes!) onto foliage card materials.
 */
function applyWindSwayShader(material, uFoliageTime, cacheSuffix) {
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;

  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile.call(material, shader, renderer);

    shader.uniforms.uFoliageTime = uFoliageTime;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      attribute float aSway;
      uniform float uFoliageTime;`
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vec4 folWp = modelMatrix * vec4( transformed, 1.0 );
      float folPhase = folWp.x * 0.62 + folWp.z * 0.54 + folWp.y * 0.32;
      float folGust = sin( uFoliageTime * 1.38 + folPhase ) * 0.68 + sin( uFoliageTime * 2.75 + folPhase * 1.65 ) * 0.32;
      float folFlutter = cos( uFoliageTime * 3.9 + folWp.x * 3.2 - folWp.z * 2.8 ) * 0.22;
      transformed.x += ( folGust * 0.044 + folFlutter * 0.014 ) * aSway;
      transformed.y += ( folGust * 0.016 ) * aSway;
      transformed.z += ( cos( uFoliageTime * 1.15 + folPhase * 1.25 ) * 0.036 ) * aSway;`
    );

    // Smooth foliage lighting normals gently upward without tinting dark shrubs blue from zenith sky
    if (shader.fragmentShader.includes('#include <normal_fragment_begin>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        vec3 folUpV = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
        normal = normalize( mix( normal, folUpV, 0.30 ) );`
      );
    }
  };

  material.customProgramCacheKey = () =>
    (prevKey ? prevKey.call(material) : 'fol') + '_' + cacheSuffix;
}

// Pruned sides of the crowns follow the eaves and utility easements. Apply
// the same continuous field to wood and sprays to keep every joint connected.
function shapeCrown(geos, start, lot, zTree) {
  const obstacles = POLE_SPECS
    .filter(p => lot.side === p.side && Math.abs(zTree - p.z) < 4.5)
    .map(p => alleyToWorld(p.z, lot.side * 1.94));
  const clearance = lot.id === 'L1' ? 1.12 : lot.id === 'R2' ? 0.90 : lot.id === 'L2' ? 0.79 : 0.24;
  const broadleaf = lot.treeType === 'broadleaf';
  const phase = Math.sin(zTree * 0.94);
  const spread = broadleaf ? 0.31 + phase * 0.07 : 0.20 + phase * 0.07;
  const { smoothstep, lerp } = THREE.MathUtils;
  for (let i = start; i < geos.length; i++) {
    const pos = geos[i].attributes.position;
    for (let v = 0; v < pos.count; v++) {
      let y = pos.getY(v);
      if (y < 1.8) continue;
      const dz = pos.getZ(v) - zTree;
      // Mature branches have more room along the street than across it.
      // Vary the rise of each side and spread the upper crown above the tiles.
      const fork = smoothstep(y, 3.5, 5.7);
      const z = zTree + dz * (1 + spread * fork) + phase * fork * 0.26;
      y += fork * (dz * phase * 0.13 - (broadleaf ? 0.13 : 0.06) * (y - 4.9));
      pos.setY(v, y);
      pos.setZ(v, z);
      const axis = getCenterX(z);
      const u = lot.side * (pos.getX(v) - axis);
      // Just over the ridge there is more room to branch out on the roof side.
      const crest = smoothstep(y, 5.65, 7.15);
      let outer = 2.23 + (broadleaf ? 1.96 : 1.54) * crest;
      for (const pole of obstacles) {
        outer = lerp(1.52, outer, smoothstep(Math.abs(pole.z - z), 0.18, 1.72));
      }
      const shoulder = Math.sin(dz * 1.31 + y * 0.84) * 0.16;
      const fitted = lerp(clearance + shoulder * fork, outer, smoothstep(u, -0.36, 3.09));
      // Retain a positive derivative even at the shoulders, so no triangles
      // collapse there. Use a gentle bend over the full height of the bole.
      const amount = 0.88 * smoothstep(y, 1.8, 4.45);
      pos.setX(v, axis + lot.side * lerp(u, fitted, amount));
    }
    if (geos[i].attributes.aSway) geos[i].computeVertexNormals();
  }
}

/**
 * Builds all overhanging Japanese Black Pines (黒松), broadleaf garden trees,
 * hero foreground framing pines (L1 & R1), background horizon trees behind the far T-junction,
 * and wall-top wet garden shrubs & hydrangeas with GPU breeze sway.
 */
export function buildFoliage(textures, applyAlleyGI) {
  const group = new THREE.Group();
  group.name = 'Foliage';

  const folTex = textures?.foliage || {};
  const barkTexObj = folTex.bark;
  const uFoliageTime = { value: 0 };

  // 1. Shared Foliage Materials (only 4 draw calls total!)
  const barkMat = new THREE.MeshStandardMaterial({
    color: 0xc3cbd2,
    map: ensureRepeat(texOf(barkTexObj)),
    normalMap: ensureRepeat(barkTexObj?.normalMap || null),
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughnessMap: ensureRepeat(barkTexObj?.roughnessMap || null),
    roughness: 0.9,
    metalness: 0.0,
  });
  if (typeof applyAlleyGI === 'function') {
    applyAlleyGI(barkMat, { wetSplashHeight: 0.25, wetSplash: 0.25 });
  }

  const pineMat = new THREE.MeshStandardMaterial({
    color: 0xffefef,
    map: texOf(folTex.pineNeedles),
    alphaTest: 0.365,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.80,
    metalness: 0.0,
    envMapIntensity: 0.12,
  });
  if (typeof applyAlleyGI === 'function') {
    applyAlleyGI(pineMat, { wetSplashHeight: 0.0, wetSplash: 0.0, canyonAO: 0.65, bounceStrength: 0.30 });
  }
  applyWindSwayShader(pineMat, uFoliageTime, 'pineWindV3');

  const broadleafMat = new THREE.MeshStandardMaterial({
    color: 0xffedf4,
    map: texOf(folTex.broadleafCluster),
    alphaTest: 0.32,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.0,
    envMapIntensity: 0.10,
  });
  if (typeof applyAlleyGI === 'function') {
    applyAlleyGI(broadleafMat, { wetSplashHeight: 0.0, wetSplash: 0.0, canyonAO: 0.65, bounceStrength: 0.30 });
  }
  applyWindSwayShader(broadleafMat, uFoliageTime, 'leafWindV3');

  const hydrangeaMat = new THREE.MeshStandardMaterial({
    color: 0xf6f3ff,
    map: texOf(folTex.hydrangea || folTex.broadleafCluster),
    alphaTest: 0.34,
    side: THREE.DoubleSide,
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.0,
    envMapIntensity: 0.12,
  });
  if (typeof applyAlleyGI === 'function') {
    applyAlleyGI(hydrangeaMat, { wetSplashHeight: 0.0, wetSplash: 0.0, canyonAO: 0.65, bounceStrength: 0.30 });
  }
  applyWindSwayShader(hydrangeaMat, uFoliageTime, 'hydrangeaWindV3');

  const barkGeos = [];
  const pineGeos = [];
  const leafGeos = [];
  const hydrangeaGeos = [];

  const hydrangeaLotIds = new Set(['L1', 'L2', 'R2', 'L4', 'R6']);
  const cascadingLotIds = new Set(['L1', 'L2', 'L7', 'R2', 'R3', 'R6']);
  const entrances = getEntranceBays();

  // 2. Build Trees & Wall-Top Garden Shrubs for Every Residential Lot
  HOUSE_LOTS.forEach((lot, idx) => {
    const rng = createRng(7300 + idx * 3571);
    const isHeroForeground = lot.id === 'L1' || lot.id === 'R1';

    if (lot.hasTreeBehind) {
      // Use the side yard at the lot boundary. The middle of each lot is
      // occupied by the two-storey shell. Stagger crowns down the bend.
      const atStart = lot.id === 'R1' || lot.id === 'R2' || lot.id === 'R4' || lot.id === 'R6';
      const zTree = atStart ? lot.zStart + 0.07 : lot.zEnd + (lot.id === 'L1' ? 0.1 : -0.07);
      const setback = lot.id === 'R1' || lot.id === 'R2' ? 1.04 : 0.70 + rng() * 0.065;
      const uTree = lot.side * (WALL_LINE + setback);
      const basePos = alleyToWorld(zTree, uTree, 0, new THREE.Vector3());
      const right = getRightNormal(zTree, new THREE.Vector3());
      const along = getForwardTangent(zTree, new THREE.Vector3());
      if (lot.side < 0 || lot.id === 'R2') along.negate();
      const inward = right.clone().multiplyScalar(-lot.side);
      const soil = new THREE.CylinderGeometry(0.29, 0.39, 0.115, 11);
      barkGeos.push(soil.translate(basePos.x, 0.005, basePos.z));

      const crowns = lot.treeType === 'pine' ? pineGeos : leafGeos;
      const barkStart = barkGeos.length;
      const sprayStart = crowns.length;
      if (lot.treeType === 'pine') {
        buildBlackPineTree(barkGeos, pineGeos, {
          basePos,
          inwardDir: inward,
          alongDir: along,
          height: isHeroForeground ? (lot.side < 0 ? 7.95 : 8.65) : 6.78 + rng() * 1.61,
          lean: setback - 0.05,
          reachInward: isHeroForeground ? 0.91 : 0.76 + rng() * 0.29,
          isHero: isHeroForeground,
          rng,
        });
      } else {
        buildBroadleafTree(barkGeos, leafGeos, {
          basePos,
          inwardDir: inward,
          alongDir: along,
          height: lot.id === 'R2' ? 7.02 : (lot.id === 'L4' ? 7.28 : 7.70) + rng() * 1.46,
          lean: setback - 0.05,
          reachInward: 0.80 + rng() * 0.23,
          rng,
        });
      }
      shapeCrown(barkGeos, barkStart, lot, zTree);
      shapeCrown(crowns, sprayStart, lot, zTree);
    }

    // Fit flowering hedges to intact wall segments, keeping gates and
    // mailboxes clear even where the utility poles displace the entrance.
    if (lot.fenceType !== 'open_apron') {
      const gate = entrances[idx];
      const runs = [
        [lot.zStart - 0.52, gate.z + gate.halfWidth + 0.38],
        [gate.z - gate.halfWidth - 0.38, lot.zEnd + 0.52],
      ];
      // Alternate planted edges so opposing gates do not read as matched pairs.
      if (lot.side < 0 || lot.id === 'R3') runs.reverse();
      const shrubCount = lot.fenceType === 'block_wood' ? 2 : 1;
      for (let s = 0; s < shrubCount; s++) {
        let [a, b] = runs[s];
        for (const pole of POLE_SPECS) {
          if (pole.side !== lot.side || pole.z < b - 0.3 || pole.z > a + 0.3) continue;
          if (pole.z > (a + b) * 0.5) a = pole.z - 0.43;
          else b = pole.z + 0.43;
        }
        if (a - b < 0.68) continue;
        const widthAlong = Math.min(a - b, 1.18 + rng() * 1.10);
        addWallShrub(barkGeos, leafGeos, hydrangeaGeos, {
          z: b + widthAlong * 0.5 + rng() * (a - b - widthAlong),
          side: lot.side,
          fenceHeight: lot.fenceType === 'low_block' ? Math.min(1.12, lot.fenceHeight - 0.16) : lot.fenceHeight,
          setback: lot.setback,
          widthAlong,
          hasHydrangea: hydrangeaLotIds.has(lot.id) && s === 0,
          cascading: cascadingLotIds.has(lot.id) && s === 0,
          rng,
        });
      }
    }
  });

  // 3. Background Skyline Trees Behind the Far T-Junction Closing Houses (z ≈ -58 to -61)
  {
    const endZ = -52.2;
    const endCenter = alleyToWorld(endZ, 0, 0, new THREE.Vector3());
    const endFwd = getForwardTangent(endZ, new THREE.Vector3());
    const endRight = getRightNormal(endZ, new THREE.Vector3());

    // Tall gnarled black pine rising behind the far left-center machiya roof
    const bgPinePos = endCenter.clone().addScaledVector(endFwd, 13.2).addScaledVector(endRight, -3.4);
    buildBlackPineTree(barkGeos, pineGeos, {
      basePos: bgPinePos,
      inwardDir: endFwd.clone().negate(),
      alongDir: endRight.clone(),
      height: 11.4,
      reachInward: 2.8,
      isHero: true,
      rng: createRng(91001),
    });

    // Tall lush broadleaf tree crowning the far right-center skyline behind the T-junction houses
    const bgLeafPos = endCenter.clone().addScaledVector(endFwd, 13.6).addScaledVector(endRight, 4.8);
    buildBroadleafTree(barkGeos, leafGeos, {
      basePos: bgLeafPos,
      inwardDir: endFwd.clone().negate(),
      alongDir: endRight.clone(),
      height: 12.2,
      reachInward: 2.6,
      rng: createRng(91002),
    });

    // Neighbouring gardens continue above and around the rear junction.
    const towardStreet = getForwardTangent(36.2);
    const across = getRightNormal(36.2);
    buildBlackPineTree(barkGeos, pineGeos, {
      basePos: alleyToWorld(36.2, 4.2, 0).addScaledVector(towardStreet,-12),
      inwardDir: towardStreet, alongDir: across, height: 10.84,
      reachInward: 2.15, rng: createRng(91004)
    });
    for (const x of [-9.7, 10.3]) {
      buildBroadleafTree(barkGeos,leafGeos,{
        basePos: alleyToWorld(36.2,x,0).addScaledVector(towardStreet,-1.5),
        inwardDir: across.clone().multiplyScalar(-Math.sign(x)),
        alongDir: towardStreet, height: 8.8 + x/9, reachInward: 1.24,
        rng: createRng(x<0 ? 91005 : 91006)
      });
    }
  }

  // 4. Merge into 4 ultra-clean draw-call-efficient meshes
  const barkMerged = mergeIndexed(barkGeos);
  if (barkMerged) {
    const barkMesh = new THREE.Mesh(barkMerged, barkMat);
    barkMesh.name = 'Foliage_TrunksAndBranches';
    barkMesh.castShadow = true;
    barkMesh.receiveShadow = true;
    group.add(barkMesh);
  }

  const pineMerged = mergeIndexed(pineGeos);
  if (pineMerged) {
    const pineMesh = new THREE.Mesh(pineMerged, pineMat);
    pineMesh.name = 'Foliage_BlackPineNeedles';
    pineMesh.castShadow = true;
    pineMesh.receiveShadow = true;
    group.add(pineMesh);
  }

  const leafMerged = mergeIndexed(leafGeos);
  if (leafMerged) {
    const leafMesh = new THREE.Mesh(leafMerged, broadleafMat);
    leafMesh.name = 'Foliage_BroadleafAndShrubs';
    leafMesh.castShadow = true;
    leafMesh.receiveShadow = true;
    group.add(leafMesh);
  }

  const hydMerged = mergeIndexed(hydrangeaGeos);
  if (hydMerged) {
    const hydMesh = new THREE.Mesh(hydMerged, hydrangeaMat);
    hydMesh.name = 'Foliage_Hydrangeas';
    hydMesh.castShadow = false;
    hydMesh.receiveShadow = true;
    group.add(hydMesh);
  }

  function update(time) {
    uFoliageTime.value = time;
  }

  return { group, update };
}
