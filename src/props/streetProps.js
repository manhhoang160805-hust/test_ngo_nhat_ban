import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  HOUSE_LOTS,
  POLE_OFFSET,
  POLE_SPECS,
  GUTTER_OUTER,
  ROAD_HALF_WIDTH,
  WALL_LINE,
  getCenterX,
  getForwardTangent,
  getRightNormal,
  getLotYaw,
  alleyToWorld,
  getRoadHeight,
  createRng
} from '../core/alleyCurve.js';

function getTex(entry, prop = 'map') {
  if (!entry) return null;
  if (entry.isTexture) return entry;
  return entry[prop] || null;
}

function normalizeForMerge(geom) {
  // Keep indexed primitives indexed. Expanding toruses and tubes to a triangle
  // list both wastes memory and defeats the GPU post-transform cache.
  const g = geom.clone();
  if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
  if (!g.attributes.normal) g.computeVertexNormals();
  const keep = new Set(['position', 'normal', 'uv']);
  for (const name of Object.keys(g.attributes)) {
    if (!keep.has(name)) g.deleteAttribute(name);
  }
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  return g;
}

/**
 * Find approximate (zSpine, u) alley coordinates for any world position.
 */
function worldToAlleyApprox(worldPos) {
  let s = worldPos.z;
  for (let i = 0; i < 3; i++) {
    const cx = getCenterX(s);
    const eps = 0.05;
    const dx = (getCenterX(s + eps) - getCenterX(s - eps)) / (2 * eps);
    const f1 = (cx - worldPos.x) * dx + (s - worldPos.z);
    const f2 = dx * dx + 1.0;
    s -= f1 / f2;
  }
  const cx = getCenterX(s);
  const right = getRightNormal(s);
  const u = (worldPos.x - cx) * right.x + (worldPos.z - s) * right.z;
  return { z: s, u };
}

/**
 * Find matching HOUSE_LOT for a given z and side (-1 left, +1 right).
 */
function findLot(z, side) {
  for (const lot of HOUSE_LOTS) {
    if (lot.side !== side) continue;
    const hi = Math.max(lot.zStart, lot.zEnd);
    const lo = Math.min(lot.zStart, lot.zEnd);
    if (z <= hi + 0.6 && z >= lo - 0.6) return lot;
  }
  return null;
}

/**
 * Normalize an incoming spot object (acSpot / plantSpot) from architecture builders.
 */
function parseSpot(entry) {
  if (!entry) return null;
  if (entry.isVector3) {
    const { z, u } = worldToAlleyApprox(entry);
    const side = u < 0 ? -1 : 1;
    return { pos: entry.clone(), z, u, side, yaw: getLotYaw(z, side) };
  }
  const raw = entry.position || entry.pos || entry.point || entry;
  if (!raw || typeof raw.x !== 'number') return null;
  const pos = new THREE.Vector3(raw.x, raw.y ?? 0, raw.z);
  const approx = worldToAlleyApprox(pos);
  const z = typeof entry.z === 'number' && !entry.position ? entry.z : approx.z;
  const side = typeof entry.side === 'number' ? entry.side : (approx.u < 0 ? -1 : 1);
  const yaw = typeof entry.yaw === 'number'
    ? entry.yaw
    : (typeof entry.rotY === 'number' ? entry.rotY : getLotYaw(z, side));
  return {
    pos,
    z,
    u: approx.u,
    side,
    yaw,
    lotId: entry.lotId || null,
    singlePot: entry.singlePot === true,
    wallOffset: entry.wallOffset,
    meterClear: entry.meterClear,
    meterPos: entry.meterPos,
    wallHeight: typeof entry.wallHeight === 'number' ? entry.wallHeight : null,
    scale: typeof entry.scale === 'number' ? entry.scale : 1.0
  };
}

/**
 * Collapse all static Mesh descendants inside a Group into 1 merged Mesh per Material.
 * Keeps draw calls minimal (~25 total) without sacrificing any close-up geometric detail.
 */
export function mergeGroupByMaterial(sourceGroup, targetGroup) {
  sourceGroup.updateMatrixWorld(true);
  const buckets = new Map();

  sourceGroup.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry || !obj.material) return;
    const mat = obj.material;
    if (!buckets.has(mat)) {
      buckets.set(mat, { geoms: [], ranges: [], count: 0, castShadow: false, receiveShadow: false, renderOrder: obj.renderOrder });
    }
    const b = buckets.get(mat);
    const g = normalizeForMerge(obj.geometry);
    g.applyMatrix4(obj.matrixWorld);
    b.geoms.push(g);
    // Keep face ownership across the material merge without extra draw calls.
    let named = obj;
    while (named && !named.name && named !== sourceGroup) named = named.parent;
    b.count += g.index.count / 3;
    if (named?.name) {
      if (b.ranges.at(-1)?.name === named.name) b.ranges.at(-1).end = b.count;
      else b.ranges.push({ name: named.name, end: b.count, start: b.count - g.index.count / 3 });
    }
    if (obj.castShadow) b.castShadow = true;
    if (obj.receiveShadow) b.receiveShadow = true;
  });

  // Dispose original unmerged geometries
  sourceGroup.traverse((obj) => {
    if (obj.isMesh && obj.geometry) obj.geometry.dispose();
  });

  for (const [mat, b] of buckets.entries()) {
    if (b.geoms.length === 0) continue;
    const merged = mergeGeometries(b.geoms, false);
    for (const g of b.geoms) g.dispose();
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    if (b.ranges.length) mesh.userData.sources = b.ranges;
    // Retain transparent pass order for the car's headlamp mist.
    mesh.renderOrder = b.renderOrder ?? 0;
    mesh.castShadow = b.castShadow;
    mesh.receiveShadow = b.receiveShadow;
    targetGroup.add(mesh);
  }
}

/**
 * Fallback AC spots if caller passes an empty list.
 */
function buildFallbackACSpots() {
  const spots = [];
  for (const lot of HOUSE_LOTS) {
    if (!lot.hasAC) continue;
    const zPos = THREE.MathUtils.lerp(lot.zStart, lot.zEnd, 0.72);
    const uPos = lot.side * (WALL_LINE + lot.setback - 0.19);
    spots.push({
      position: alleyToWorld(zPos, uPos, 0.02),
      yaw: getLotYaw(zPos, lot.side),
      side: lot.side
    });
  }
  return spots;
}

/**
 * Fallback plant spots if caller passes an empty list.
 */
function buildFallbackPlantSpots() {
  const spots = [];
  for (const lot of HOUSE_LOTS) {
    if (!lot.hasPlants) continue;
    const zPos = THREE.MathUtils.lerp(lot.zStart, lot.zEnd, 0.34);
    const uPos = lot.side * (WALL_LINE + 0.16);
    spots.push({
      position: alleyToWorld(zPos, uPos, 0.02),
      yaw: getLotYaw(zPos, lot.side),
      side: lot.side
    });
  }
  return spots;
}

/**
 * Build a detailed Japanese outdoor AC compressor unit (室外機) + insulated pipes + wall sleeve.
 */
function createACUnit(mats, wallBackZ, pipeHeight, rng) {
  const ac = new THREE.Group();

  // Chassis dimensions: 0.78m W x 0.56m H x 0.29m D
  const W = 0.78;
  const H = 0.56;
  const D = 0.29;
  const footH = 0.055;

  // 1. Two pale mounting runners with a dark vibration isolation pad.
  const footGeo = new THREE.BoxGeometry(0.1, footH - 0.008, D + 0.058);
  const padGeo = new THREE.BoxGeometry(0.093, 0.011, D + 0.009);
  for (const fx of [-0.25, 0.25]) {
    const foot = new THREE.Mesh(footGeo, mats.gasMeter);
    foot.position.set(fx, (footH - 0.012) * 0.5, 0.0);
    foot.castShadow = true;
    foot.receiveShadow = true;
    ac.add(foot);
    const pad = new THREE.Mesh(padGeo, mats.rubber);
    pad.position.set(fx, footH - 0.005, 0);
    ac.add(pad);
  }

  // 2. Main painted sheet-metal body
  const body = new THREE.Mesh(new THREE.BoxGeometry(W, H, D), mats.acBody);
  body.position.set(0, footH + H * 0.5, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  ac.add(body);

  // Overhanging chamfered top lid
  const lid = new THREE.Mesh(new THREE.BoxGeometry(W + 0.022, 0.028, D + 0.018), mats.acLid);
  lid.position.set(0, footH + H + 0.012, 0.002);
  lid.castShadow = true;
  lid.receiveShadow = true;
  ac.add(lid);

  // 3. Recessed circular fan cavity on front-left (+Z face)
  const fanX = -0.145;
  const fanY = footH + H * 0.51;
  const fanZ = D * 0.5;
  const fanR = 0.205;

  // Dark circular interior chamber
  const cavity = new THREE.Mesh(
    new THREE.CylinderGeometry(fanR, fanR, 0.018, 20),
    mats.darkInterior
  );
  cavity.rotation.x = Math.PI * 0.5;
  cavity.position.set(fanX, fanY, fanZ - 0.004);
  ac.add(cavity);

  // Outer raised circular fan bezel ring
  const bezel = new THREE.Mesh(
    new THREE.TorusGeometry(fanR + 0.005, 0.011, 6, 22),
    mats.acGrille
  );
  bezel.position.set(fanX, fanY, fanZ + 0.004);
  ac.add(bezel);

  // Subtle 3-blade fan rotor & hub visible behind the grille
  const rotorGroup = new THREE.Group();
  rotorGroup.position.set(fanX, fanY, fanZ + 0.008);
  rotorGroup.rotation.z = rng() * Math.PI * 2;
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.016, 12), mats.rubber);
  hub.rotation.x = Math.PI * 0.5;
  rotorGroup.add(hub);

  const bladeGeo = new THREE.BoxGeometry(0.145, 0.068, 0.006);
  for (let b = 0; b < 3; b++) {
    const ang = (b / 3) * Math.PI * 2;
    const blade = new THREE.Mesh(bladeGeo, mats.fanBlade);
    blade.position.set(Math.cos(ang) * 0.105, Math.sin(ang) * 0.105, 0);
    blade.rotation.z = ang + 0.25;
    blade.rotation.y = 0.06;
    rotorGroup.add(blade);
  }
  ac.add(rotorGroup);

  // Fine horizontal louvered fan grille slats + 2 vertical stiffening ribs
  const slatCount = 11;
  for (let i = 0; i < slatCount; i++) {
    const t = (i / (slatCount - 1)) * 2 - 1; // -1..+1
    const yOff = t * (fanR - 0.022);
    const halfChord = Math.sqrt(Math.max(0.0001, fanR * fanR - yOff * yOff));
    const slat = new THREE.Mesh(
      new THREE.BoxGeometry(halfChord * 2.02, 0.0065, 0.012),
      mats.acGrille
    );
    slat.position.set(fanX, fanY + yOff, fanZ + 0.019);
    ac.add(slat);
  }
  for (const rx of [-0.075, 0.075]) {
    const hChord = Math.sqrt(Math.max(0.0001, fanR * fanR - rx * rx));
    const rib = new THREE.Mesh(
      new THREE.BoxGeometry(0.0065, hChord * 1.98, 0.012),
      mats.acGrille
    );
    rib.position.set(fanX + rx, fanY, fanZ + 0.020);
    ac.add(rib);
  }

  // 4. Right front panel details: vertical seam groove, brand badge & lower plastic valve cover
  const seam = new THREE.Mesh(new THREE.BoxGeometry(0.005, H - 0.04, 0.005), mats.darkMetal);
  seam.position.set(0.125, footH + H * 0.5, fanZ + 0.001);
  ac.add(seam);

  const badge = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.021, 0.006), mats.brandBadge);
  badge.position.set(0.245, footH + H * 0.78, fanZ + 0.003);
  ac.add(badge);

  // Side intake grille slots on left (-X) side
  for (let i = 0; i < 6; i++) {
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.014, D * 0.68), mats.darkInterior);
    vent.position.set(-W * 0.5 - 0.001, footH + 0.14 + i * 0.062, 0);
    ac.add(vent);
  }

  // Lower-right plastic valve cover (サービスポートカバー)
  const valveCover = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.195, 0.105), mats.acLid);
  valveCover.position.set(W * 0.5 + 0.026, footH + 0.155, 0.035);
  valveCover.castShadow = true;
  ac.add(valveCover);

  // 5. Twin cream-tape-wrapped insulated refrigerant pipes curving cleanly into house wall
  const wallZ = Math.min(-D * 0.5 - 0.02, wallBackZ);
  const pipeX = W * 0.5 + 0.042;
  const climbX = pipeX + 0.065;

  const pipeCurve1 = new THREE.CatmullRomCurve3([
    new THREE.Vector3(W * 0.5 + 0.01, footH + 0.17, 0.03),
    new THREE.Vector3(pipeX + 0.04, footH + 0.12, -0.02),
    new THREE.Vector3(climbX, footH + 0.17, wallZ + 0.035),
    new THREE.Vector3(climbX, footH + 0.55, wallZ + 0.024),
    new THREE.Vector3(climbX, pipeHeight - 0.12, wallZ + 0.024),
    new THREE.Vector3(climbX, pipeHeight, wallZ - 0.035)
  ]);
  const pipe1 = new THREE.Mesh(new THREE.TubeGeometry(pipeCurve1, 20, 0.020, 7, false), mats.pipeTape);
  pipe1.castShadow = true;
  ac.add(pipe1);

  const pipeCurve2 = new THREE.CatmullRomCurve3([
    new THREE.Vector3(W * 0.5 + 0.01, footH + 0.125, 0.04),
    new THREE.Vector3(pipeX + 0.055, footH + 0.085, -0.01),
    new THREE.Vector3(climbX + 0.028, footH + 0.14, wallZ + 0.038),
    new THREE.Vector3(climbX + 0.028, footH + 0.55, wallZ + 0.026),
    new THREE.Vector3(climbX + 0.028, pipeHeight - 0.12, wallZ + 0.026),
    new THREE.Vector3(climbX + 0.012, pipeHeight - 0.01, wallZ - 0.035)
  ]);
  const pipe2 = new THREE.Mesh(new THREE.TubeGeometry(pipeCurve2, 20, 0.016, 6, false), mats.pipeTape);
  pipe2.castShadow = true;
  ac.add(pipe2);

  // Dark plastic pipe-retaining saddle clips along wall climb
  for (let cy = 0.85; cy < pipeHeight - 0.25; cy += 0.68) {
    const clip = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.022, 0.052), mats.darkMetal);
    clip.position.set(climbX + 0.014, cy, wallZ + 0.022);
    ac.add(clip);
  }

  // Wall-entry sleeve cap (ウォールキャップ) flush on the house facade
  const wallCap = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.045, 12), mats.wallCap);
  wallCap.rotation.x = Math.PI * 0.5;
  wallCap.position.set(climbX + 0.008, pipeHeight, wallZ + 0.012);
  ac.add(wallCap);

  // Thin grey corrugated condensate drain hose running down toward apron edge
  const drainCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(W * 0.5 + 0.01, footH + 0.085, 0.045),
    new THREE.Vector3(W * 0.5 + 0.07, 0.055, 0.08),
    new THREE.Vector3(W * 0.5 + 0.03, 0.014, 0.145),
    new THREE.Vector3(W * 0.5 - 0.09, 0.012, 0.19)
  ]);
  const drainHose = new THREE.Mesh(new THREE.TubeGeometry(drainCurve, 12, 0.0085, 5, false), mats.drainHose);
  ac.add(drainHose);

  return ac;
}

/**
 * Create a tapered circular ceramic/terracotta pot with rolled rim and dark wet soil.
 */
function createRoundPot(radiusTop, height, potMat, soilMat) {
  const g = new THREE.Group();
  const rBot = radiusTop * 0.68;
  // Extend 0.015m below y=0 so pot base is solidly seated on apron with zero floating
  const pts = [
    new THREE.Vector2(0.0, -0.015),
    new THREE.Vector2(rBot, -0.015),
    new THREE.Vector2(rBot, 0.015),
    new THREE.Vector2(radiusTop * 0.96, height - 0.028),
    new THREE.Vector2(radiusTop * 1.07, height - 0.022),
    new THREE.Vector2(radiusTop * 1.07, height),
    new THREE.Vector2(radiusTop * 0.91, height),
    new THREE.Vector2(radiusTop * 0.88, height - 0.038)
  ];
  const potGeo = new THREE.LatheGeometry(pts, 14);
  const potMesh = new THREE.Mesh(potGeo, potMat);
  potMesh.castShadow = true;
  potMesh.receiveShadow = true;
  g.add(potMesh);

  const soil = new THREE.Mesh(
    new THREE.CylinderGeometry(radiusTop * 0.89, radiusTop * 0.85, 0.025, 12),
    soilMat
  );
  soil.position.y = height - 0.034;
  soil.receiveShadow = true;
  g.add(soil);

  return { group: g, soilY: height - 0.024 };
}

/**
 * Create a weathered rectangular plastic planter trough with rolled lip & wet soil.
 */
function createPlanterBox(width, height, depth, potMat, soilMat) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(width, height - 0.008, depth), potMat);
  body.position.y = (height - 0.036) * 0.5;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // Open rim surrounds the soil. A full-width solid lid hides the soil.
  for (const side of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(width + 0.028, 0.024, 0.022), potMat);
    rail.position.set(0, height - 0.012, side * (depth / 2 + 0.003));
    g.add(rail);
    const end = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.024, depth - 0.016), potMat);
    end.position.set(side * (width / 2 + 0.003), height - 0.012, 0);
    g.add(end);
  }

  const soil = new THREE.Mesh(new THREE.BoxGeometry(width - 0.016, 0.02, depth - 0.016), soilMat);
  soil.position.y = height - 0.016;
  g.add(soil);

  return { group: g, soilY: height - 0.008 };
}

/**
 * Populate a pot/planter with lush wet Japanese greenery (ferns, broadleaf shrubs,
 * dusk hydrangeas, or upright bamboo/ornamental grasses).
 */
function populateFoliage(parent, soilY, kind, scale, mats, rng) {
  const stemGeo = new THREE.CylinderGeometry(0.0055, 0.009, 1, 5);

  if (kind === 'fern') {
    // Arching multi-frond fern rosette
    const frondCount = 9 + Math.floor(rng() * 5);
    const cardGeo = new THREE.PlaneGeometry(0.16 * scale, 0.36 * scale, 2, 4);
    // Arch the frond plane organically outward
    const pos = cardGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const py = pos.getY(i);
      const t = (py + 0.18 * scale) / (0.36 * scale); // 0 base -> 1 tip
      pos.setZ(i, Math.sin(t * Math.PI) * 0.055 * scale + t * t * 0.06 * scale);
    }
    cardGeo.translate(0, 0.18 * scale, 0);
    cardGeo.computeVertexNormals();

    for (let i = 0; i < frondCount; i++) {
      const ang = (i / frondCount) * Math.PI * 2 + (rng() - 0.5) * 0.35;
      const tilt = 0.42 + rng() * 0.52;
      const frond = new THREE.Mesh(cardGeo, mats.fern);
      frond.position.set(
        (rng() - 0.5) * 0.03 * scale,
        soilY - 0.01,
        (rng() - 0.5) * 0.03 * scale
      );
      frond.rotation.order = 'YXZ';
      frond.rotation.y = ang;
      frond.rotation.x = tilt;
      const s = 0.78 + rng() * 0.42;
      frond.scale.set(s, s, s);
      frond.castShadow = true;
      parent.add(frond);
    }
    return;
  }

  if (kind === 'hydrangea') {
    // Rain-season Japanese hydrangea (紫陽花) with rich lower leaves & muted dusk blossoms
    const bushH = 0.38 * scale;
    const stemCount = 4 + Math.floor(rng() * 3);
    const leafGeo = new THREE.PlaneGeometry(0.24 * scale, 0.24 * scale);
    const bloomGeo = new THREE.PlaneGeometry(0.19 * scale, 0.19 * scale);
    const bloomMat = mats.hydrangeas[Math.floor(rng() * mats.hydrangeas.length)];

    // Dense lower broadleaf base
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + rng() * 0.4;
      const r = (0.04 + rng() * 0.08) * scale;
      const leaf = new THREE.Mesh(leafGeo, mats.broadleafDark);
      leaf.position.set(Math.cos(ang) * r, soilY + (0.11 + rng() * 0.12) * scale, Math.sin(ang) * r);
      leaf.rotation.set((rng() - 0.5) * 0.9, ang + rng() * 0.6, (rng() - 0.5) * 0.5);
      leaf.castShadow = true;
      parent.add(leaf);
    }

    // Woody stems topped with crossed spherical hydrangea flower heads
    for (let i = 0; i < stemCount; i++) {
      const ang = (i / stemCount) * Math.PI * 2 + rng() * 0.5;
      const spread = (0.05 + rng() * 0.09) * scale;
      const h = bushH * (0.72 + rng() * 0.42);
      const topX = Math.cos(ang) * spread;
      const topZ = Math.sin(ang) * spread;

      const stem = new THREE.Mesh(stemGeo, mats.bark);
      stem.position.set(topX * 0.5, soilY + h * 0.5, topZ * 0.5);
      const vector = new THREE.Vector3(topX, h, topZ);
      stem.scale.set(1, vector.length(), 1);
      stem.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vector.normalize());
      parent.add(stem);

      // 3 intersecting planes forming a volumetric rounded hydrangea blossom cluster
      for (let p = 0; p < 3; p++) {
        const b = new THREE.Mesh(bloomGeo, bloomMat);
        b.position.set(topX, soilY + h, topZ);
        b.rotation.set(
          p === 2 ? Math.PI * 0.44 : (rng() - 0.5) * 0.3,
          ang + (p * Math.PI) / 3,
          (rng() - 0.5) * 0.3
        );
        b.castShadow = true;
        parent.add(b);
      }
    }
    return;
  }

  if (kind === 'bamboo') {
    // Graceful slender arching ornamental Japanese nandina / leafy garden spray (no rigid thick green rods!)
    const caneCount = 4 + Math.floor(rng() * 3);
    const bladeGeo = new THREE.PlaneGeometry(0.22 * scale, 0.24 * scale);
    for (let i = 0; i < caneCount; i++) {
      const ang = (i / caneCount) * Math.PI * 2 + rng() * 0.5;
      const r = (0.02 + rng() * 0.05) * scale;
      const h = (0.34 + rng() * 0.28) * scale;
      const cane = new THREE.Mesh(stemGeo, mats.bark);
      cane.position.set(Math.cos(ang) * r, soilY + h * 0.46, Math.sin(ang) * r);
      cane.scale.set(0.45, h, 0.45);
      cane.rotation.set(Math.sin(ang) * 0.24, 0, -Math.cos(ang) * 0.24);
      cane.castShadow = true;
      parent.add(cane);

      // Rich layered leafy sprays along upper and mid stems
      for (let k = 0; k < 4; k++) {
        const blade = new THREE.Mesh(bladeGeo, k % 2 === 0 ? mats.broadleaf : mats.broadleafDark);
        const spreadR = (0.04 + k * 0.025) * scale;
        blade.position.set(
          Math.cos(ang + k * 0.9) * spreadR,
          soilY + h * (0.42 + k * 0.20),
          Math.sin(ang + k * 0.9) * spreadR
        );
        blade.rotation.set(0.25 + (rng() - 0.5) * 0.7, ang + k * 1.5, (rng() - 0.5) * 0.45);
        const s = 0.78 + rng() * 0.42;
        blade.scale.set(s, s, s);
        blade.castShadow = true;
        parent.add(blade);
      }
    }
    return;
  }

  // Default: Lush bushy broadleaf potted shrub (Camellia / Nandina / Fatsia)
  const hShrub = (0.34 + rng() * 0.28) * scale;
  const branches = 3 + Math.floor(rng() * 3);
  for (let b = 0; b < branches; b++) {
    const ang = (b / branches) * Math.PI * 2 + rng() * 0.5;
    const stem = new THREE.Mesh(stemGeo, mats.bark);
    stem.position.set(Math.cos(ang) * 0.03 * scale, soilY + hShrub * 0.42, Math.sin(ang) * 0.03 * scale);
    stem.scale.set(1.1, hShrub * 0.85, 1.1);
    stem.rotation.set(Math.sin(ang) * 0.25, 0, -Math.cos(ang) * 0.25);
    parent.add(stem);
  }

  const cardGeo = new THREE.PlaneGeometry(0.25 * scale, 0.25 * scale);
  const clusterCount = 8 + Math.floor(rng() * 5);
  for (let i = 0; i < clusterCount; i++) {
    const ang = (i / clusterCount) * Math.PI * 2 + rng() * 0.5;
    const rad = (0.03 + rng() * 0.11) * scale;
    const yOff = soilY + (0.12 + rng() * (hShrub - 0.06));
    const card = new THREE.Mesh(cardGeo, i % 2 === 0 ? mats.broadleaf : mats.broadleafDark);
    card.position.set(Math.cos(ang) * rad, yOff, Math.sin(ang) * rad);
    card.rotation.set((rng() - 0.5) * 0.9, ang + rng() * 0.7, (rng() - 0.5) * 0.55);
    const s = 0.75 + rng() * 0.55;
    card.scale.set(s, s, s);
    card.castShadow = true;
    parent.add(card);
  }
}

/**
 * Build a detailed Japanese commuter bicycle (ママチャリ / Mamachari).
 * Local coordinate system: +Z = forward (front wheel), +Y = up (y=0 road contact).
 */
function createBicycleMaterials(applyGI) {
  const chromeMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0xd0d4d8,
      roughness: 0.20,
      metalness: 0.88
    }),
    { wetSplashHeight: 0.35, grimeStrength: 0.2 }
  );
  const tireMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0x181a1e,
      roughness: 0.72,
      metalness: 0.04
    }),
    { wetSplashHeight: 0.36, grimeStrength: 0.35 }
  );
  const saddleMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0x221d1a,
      roughness: 0.58,
      metalness: 0.06
    }),
    { wetSplashHeight: 0.0 }
  );
  const basketMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0x282c32,
      roughness: 0.45,
      metalness: 0.45
    }),
    { wetSplashHeight: 0.0 }
  );
  const reflectorMat = new THREE.MeshStandardMaterial({
    color: 0xb81a14,
    emissive: 0x450806,
    emissiveIntensity: 0.7,
    roughness: 0.15,
    metalness: 0.1
  });
  return { chromeMat, tireMat, saddleMat, basketMat, reflectorMat };
}

function createMamachariBicycle(frameColorHex, applyGI, shared) {
  const bike = new THREE.Group();
  const frameMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: frameColorHex,
      roughness: 0.26,
      metalness: 0.62
    }),
    { wetSplashHeight: 0.42, grimeStrength: 0.25 }
  );
  const { chromeMat, tireMat, saddleMat, basketMat, reflectorMat } = shared;

  const wheelR = 0.312;
  const tireTube = 0.024;
  const hubY = wheelR + tireTube - 0.004; // exact 4mm contact patch at y = 0.0
  const zFront = 0.56;
  const zRear = -0.54;

  // Helper: tube connecting 2 3D points
  const addTube = (p0, p1, radius, mat) => {
    const diff = new THREE.Vector3().subVectors(p1, p0);
    const len = diff.length();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, 7), mat);
    m.position.addVectors(p0, p1).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.normalize());
    m.castShadow = true;
    bike.add(m);
  };

  // Helper: 26-inch wheel (tire + chrome rim + hub + 12 thin spokes + curved mudguard)
  const buildWheel = (zAxle, isFront) => {
    const wg = new THREE.Group();
    wg.position.set(0, hubY, zAxle);

    // Rubber tire (in YZ plane)
    const tire = new THREE.Mesh(new THREE.TorusGeometry(wheelR, tireTube, 8, 24), tireMat);
    tire.rotation.y = Math.PI * 0.5;
    tire.castShadow = true;
    wg.add(tire);

    // Inner chrome rim
    const rim = new THREE.Mesh(new THREE.TorusGeometry(wheelR - 0.022, 0.011, 6, 24), chromeMat);
    rim.rotation.y = Math.PI * 0.5;
    wg.add(rim);

    // Center hub
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.088, 8), chromeMat);
    hub.rotation.z = Math.PI * 0.5;
    wg.add(hub);

    // 12 radial metallic spokes
    const spokeGeo = new THREE.CylinderGeometry(0.0022, 0.0022, (wheelR - 0.024) * 2, 4);
    for (let s = 0; s < 6; s++) {
      const sp = new THREE.Mesh(spokeGeo, chromeMat);
      sp.rotation.x = (s / 6) * Math.PI;
      wg.add(sp);
    }

    // Curved painted mudguard fender wrapping upper rear/top of tire
    const fender = new THREE.Mesh(
      new THREE.TorusGeometry(wheelR + 0.030, 0.016, 6, 16, Math.PI * 1.12),
      frameMat
    );
    fender.rotation.y = Math.PI * 0.5;
    fender.rotation.z = isFront ? -Math.PI * 0.14 : -Math.PI * 0.04;
    fender.scale.set(1, 1, 1.45);
    wg.add(fender);

    // Thin chrome fender stays
    for (const sx of [-0.045, 0.045]) {
      const stay = new THREE.Mesh(new THREE.CylinderGeometry(0.0032, 0.0032, wheelR + 0.025, 4), chromeMat);
      stay.position.set(sx, 0.05, isFront ? -0.14 : -0.15);
      stay.rotation.x = isFront ? -1.15 : -1.2;
      wg.add(stay);
    }

    bike.add(wg);
  };

  buildWheel(zFront, true);
  buildWheel(zRear, false);

  // Key frame joints
  const bb = new THREE.Vector3(0, 0.30, -0.07);          // Bottom bracket
  const seatCluster = new THREE.Vector3(0, 0.72, -0.23); // Seat tube top
  const headBot = new THREE.Vector3(0, 0.67, 0.41);      // Head tube bottom
  const headTop = new THREE.Vector3(0, 0.84, 0.36);      // Head tube top
  const stemTop = new THREE.Vector3(0, 0.99, 0.32);      // Handlebar stem top
  const rearAxle = new THREE.Vector3(0, hubY, zRear);
  const frontAxle = new THREE.Vector3(0, hubY, zFront);

  // Step-through U-curved mamachari twin downtubes
  const downCurve1 = new THREE.CatmullRomCurve3([
    headBot.clone(),
    new THREE.Vector3(0, 0.45, 0.25),
    new THREE.Vector3(0, 0.31, 0.09),
    bb.clone()
  ]);
  const down1 = new THREE.Mesh(new THREE.TubeGeometry(downCurve1, 12, 0.016, 7, false), frameMat);
  down1.castShadow = true;
  bike.add(down1);

  const downCurve2 = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.77, 0.38),
    new THREE.Vector3(0, 0.56, 0.21),
    new THREE.Vector3(0, 0.42, 0.03),
    new THREE.Vector3(0, 0.40, -0.11)
  ]);
  const down2 = new THREE.Mesh(new THREE.TubeGeometry(downCurve2, 12, 0.012, 6, false), frameMat);
  bike.add(down2);

  // Head tube & seat tube
  addTube(headBot, headTop, 0.018, frameMat);
  addTube(bb, seatCluster, 0.015, frameMat);

  // Front fork blades
  for (const sx of [-0.046, 0.046]) {
    addTube(
      new THREE.Vector3(sx * 0.5, headBot.y, headBot.z),
      new THREE.Vector3(sx, frontAxle.y, frontAxle.z),
      0.011,
      frameMat
    );
    // Rear chain stays & seat stays
    addTube(
      new THREE.Vector3(sx * 0.65, bb.y, bb.z),
      new THREE.Vector3(sx, rearAxle.y, rearAxle.z),
      0.0095,
      frameMat
    );
    addTube(
      new THREE.Vector3(sx * 0.55, seatCluster.y - 0.03, seatCluster.z),
      new THREE.Vector3(sx, rearAxle.y, rearAxle.z),
      0.0085,
      frameMat
    );
  }

  // Enclosed mamachari chain guard (チェーンケース) on right side + pedals
  const chainGuard = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.145, 0.50), frameMat);
  chainGuard.position.set(0.044, 0.32, -0.30);
  bike.add(chainGuard);

  for (const [sx, py, pz] of [[-0.085, 0.21, -0.04], [0.085, 0.39, -0.10]]) {
    addTube(new THREE.Vector3(sx * 0.6, bb.y, bb.z), new THREE.Vector3(sx, py, pz), 0.007, chromeMat);
    const pedal = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.018, 0.062), tireMat);
    pedal.position.set(sx + Math.sign(sx) * 0.032, py, pz);
    bike.add(pedal);
  }

  // Seatpost + cushioned dark saddle
  const seatTop = new THREE.Vector3(0, 0.85, -0.27);
  addTube(seatCluster, seatTop, 0.011, chromeMat);
  const saddle = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 6), saddleMat);
  saddle.position.set(0, 0.875, -0.28);
  saddle.scale.set(0.09, 0.034, 0.126);
  for (let i = 0; i < saddle.geometry.attributes.position.count; i++) {
    const pos = saddle.geometry.attributes.position;
    pos.setX(i, pos.getX(i) * (1 - 0.55 * Math.max(0, pos.getZ(i))));
  }
  saddle.geometry.computeVertexNormals();
  saddle.castShadow = true;
  bike.add(saddle);

  // Swept-back cruiser handlebars + rubber grips + stem
  addTube(headTop, stemTop, 0.012, chromeMat);
  const barCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.24, 0.985, 0.17),
    new THREE.Vector3(-0.21, 1.005, 0.29),
    new THREE.Vector3(-0.08, 1.005, 0.33),
    stemTop.clone(),
    new THREE.Vector3(0.08, 1.005, 0.33),
    new THREE.Vector3(0.21, 1.005, 0.29),
    new THREE.Vector3(0.24, 0.985, 0.17)
  ]);
  const handlebars = new THREE.Mesh(new THREE.TubeGeometry(barCurve, 18, 0.010, 6, false), chromeMat);
  bike.add(handlebars);

  for (const sx of [-1, 1]) {
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.11, 7), tireMat);
    grip.position.set(sx * 0.236, 0.988, 0.195);
    grip.rotation.x = Math.PI * 0.46;
    grip.rotation.z = sx * 0.18;
    bike.add(grip);
    // Brake lever with a loop of rubber housing hanging from the handlebar.
    const lever = new THREE.Vector3(sx * 0.21, 1.005, 0.29);
    addTube(lever, new THREE.Vector3(sx * 0.185, 0.975, 0.183), 0.006, chromeMat);
    const cable = new THREE.CatmullRomCurve3([
      lever,
      new THREE.Vector3(sx * 0.15, 0.91, 0.415),
      new THREE.Vector3(sx * 0.054, 0.82, 0.41),
      new THREE.Vector3(sx * 0.021, 0.668, 0.41)
    ]);
    bike.add(new THREE.Mesh(new THREE.TubeGeometry(cable, 10, 0.003, 4, false), tireMat));
  }
  const bell = new THREE.Mesh(new THREE.SphereGeometry(0.025, 10, 6), chromeMat);
  bell.position.set(-0.16, 1.027, 0.313);
  bell.scale.y = 0.68;
  bike.add(bell);

  // Front wire shopping basket (前カゴ) mounted ahead of head tube
  const basketG = new THREE.Group();
  basketG.position.set(0, 0.78, 0.56);
  const bw = 0.31;
  const bh = 0.22;
  const bd = 0.23;
  // Wire frame rings (top, mid, bottom)
  for (const by of [-bh * 0.5, -bh * 0.25, 0, bh * 0.25, bh * 0.5]) {
    const sScale = 0.93 + 0.14 * (by / bh);
    const w = bw * sScale;
    const d = bd * sScale;
    const r = by === bh * 0.5 ? 0.0065 : 0.004;
    const corners = [
      new THREE.Vector3(-w * 0.5, by, -d * 0.5),
      new THREE.Vector3(w * 0.5, by, -d * 0.5),
      new THREE.Vector3(w * 0.5, by, d * 0.5),
      new THREE.Vector3(-w * 0.5, by, d * 0.5)
    ];
    for (let c = 0; c < 4; c++) {
      const p0 = corners[c];
      const p1 = corners[(c + 1) % 4];
      const diff = new THREE.Vector3().subVectors(p1, p0);
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(r, r, diff.length(), 4), basketMat);
      bar.position.addVectors(p0, p1).multiplyScalar(0.5);
      bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.normalize());
      basketG.add(bar);
    }
  }
  // The uprights follow the taper of the basket and touch all five rails.
  const addBasketRib = (x, z) => {
    const t = new THREE.Vector3(x, bh / 2, z);
    const b = new THREE.Vector3(0.86 * x, -bh / 2, 0.86 * z);
    const vBar = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, t.distanceTo(b), 4, 1, true), basketMat);
    vBar.position.lerpVectors(b, t, 0.5);
    vBar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), t.sub(b).normalize());
    basketG.add(vBar);
  };
  for (const side of [-1, 1]) {
    for (let i = -4; i <= 4; i++) addBasketRib(i * bw / 8, side * bd / 2);
    for (let i = -2; i <= 2; i++) addBasketRib(side * bw / 2, i * bd / 6);
  }
  // Basket base floor grid + support struts to front axle
  const basketBase = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.85, 0.008, bd * 0.85), basketMat);
  basketBase.position.y = -bh * 0.5;
  basketG.add(basketBase);
  bike.add(basketG);

  for (const sx of [-0.075, 0.075]) {
    addTube(
      new THREE.Vector3(sx, 0.67, 0.55),
      new THREE.Vector3(sx * 0.65, frontAxle.y, frontAxle.z),
      0.0055,
      chromeMat
    );
  }

  // Mini front dynamo headlight below basket
  const headlamp = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.018, 0.055, 8), chromeMat);
  headlamp.rotation.x = Math.PI * 0.5;
  headlamp.position.set(0.062, 0.63, 0.64);
  bike.add(headlamp);
  addTube(new THREE.Vector3(0.062, 0.63, 0.64), new THREE.Vector3(0.075, 0.67, 0.61), 0.005, chromeMat);

  // Rear steel cargo rack (荷台) + red tail reflector
  const rackY = 0.725;
  for (const sx of [-0.078, 0.078]) {
    addTube(new THREE.Vector3(sx, rackY, -0.34), new THREE.Vector3(sx, rackY, -0.78), 0.007, chromeMat);
    addTube(new THREE.Vector3(sx, rackY, -0.72), new THREE.Vector3(sx * 0.65, rearAxle.y, rearAxle.z), 0.006, chromeMat);
  }
  for (const rz of [-0.36, -0.50, -0.64, -0.78]) {
    addTube(new THREE.Vector3(-0.078, rackY, rz), new THREE.Vector3(0.078, rackY, rz), 0.006, chromeMat);
  }
  const reflector = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.028, 0.016), reflectorMat);
  reflector.position.set(0, 0.57, -0.794);
  bike.add(reflector);

  // Grounded rear kickstand touching y = 0 cleanly
  addTube(new THREE.Vector3(-0.055, rearAxle.y, rearAxle.z), new THREE.Vector3(-0.145, 0.0, rearAxle.z - 0.14), 0.007, chromeMat);
  addTube(new THREE.Vector3(0.055, rearAxle.y, rearAxle.z), new THREE.Vector3(0.085, 0.0, rearAxle.z - 0.14), 0.007, chromeMat);

  return bike;
}

/**
 * Create a wall-mounted Japanese electric meter & gas meter assembly.
 */
function createUtilityMeters(mats) {
  const g = new THREE.Group();

  // Electric meter box + circular glass meter dome
  const eBox = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.26, 0.11), mats.meterGrey);
  eBox.position.set(0, 1.52, 0.055);
  eBox.castShadow = true;
  g.add(eBox);

  const dome = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.066, 0.055, 14), mats.meterGlass);
  dome.rotation.x = Math.PI * 0.5;
  dome.position.set(0, 1.54, 0.118);
  g.add(dome);

  // Vertical galvanized conduit dropping cleanly from meter into ground
  const conduit = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 1.45, 7), mats.darkMetal);
  conduit.position.set(0, 0.72, 0.024);
  g.add(conduit);

  // Adjacent compact Japanese gas meter (ガスメーター)
  const gBox = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.24, 0.14), mats.gasMeter);
  gBox.position.set(0.28, 1.24, 0.075);
  gBox.castShadow = true;
  g.add(gBox);

  for (const px of [-0.055, 0.055]) {
    const gPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.28, 7), mats.darkMetal);
    gPipe.position.set(0.28 + px, 0.64, 0.045);
    g.add(gPipe);
  }

  return g;
}

// Soft contact under small objects that cannot be resolved in the sun's
// shadow map at this street scale. All of the footprints share a single draw.
function makeContacts() {
  const vertices = [], colours = [], indices = [];
  const stamp = (p, rx, rz, yaw = 0, strength = 0.7) => {
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const base = vertices.length / 3, count = 12;
    for (const [r, a] of [[0, 1], [0.42, 0.82], [0.73, 0.36], [1, 0]]) {
      for (let i = 0; i < (r === 0 ? 1 : count); i++) {
        const angle = i * Math.PI * 2 / count;
        const x = r * rx * Math.cos(angle), z = -r * rz * Math.sin(angle);
        vertices.push(p.x + x * cos + z * sin, p.y + 0.0022, p.z + z * cos - x * sin);
        colours.push(1, 1, 1, a * strength);
      }
    }
    for (let i = 0; i < count; i++) {
      let x = base + 1 + i, y = base + 1 + (i + 1) % count;
      indices.push(base, x, y);
      for (let j = 0; j < 2; j++, x += count, y += count) {
        indices.push(x, x + count, y, y, x + count, y + count);
      }
    }
  };
  const build = () => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 4));
    geometry.setIndex(indices);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      vertexColors: true, color: 0x080b0d, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1
    }));
    mesh.name = 'Small prop contact shadows';
    mesh.userData.skipReflection = true;
    mesh.renderOrder = -1;
    return mesh;
  };
  return { stamp, build };
}

// Clumps of small grass blades growing through the seam next to the curb.
// The whole tuft is a single indexed mesh, with a darker root on every blade.
function addWeeds(group) {
  const rng = createRng(7014), verts = [], colours = [], ix = [];
  for (let n = 0; n < 102; n++) {
    const side = rng() < 0.5 ? -1 : 1;
    const z = rng() * 65 - 37;
    const outside = rng() < 0.72;
    const p = alleyToWorld(z, side * (outside ? 2.017 : 1.648), outside ? 0.038 : 0.001);
    const size = 0.028 + (outside ? 0.12 : 0.05) * rng() ** 2;
    const count = 4 + Math.floor(rng() * 13);
    for (let i = 0; i < count; i++) {
      const base = verts.length / 3;
      const angle = Math.PI * 2 * rng(), h = size * (0.42 + 0.72 * rng());
      const x = p.x + (rng() - 0.5) * 0.023, zz = p.z + (rng() - 0.5) * 0.14;
      const dx = Math.cos(angle), dz = Math.sin(angle);
      const width = 0.002 + rng() * 0.0035;
      const curl = h * (0.28 + 0.58 * rng());
      const tint = new THREE.Color(rng() < 0.25 ? 0x867344 : 0x687c39).multiplyScalar(0.64 + rng() * 0.8);
      for (const [along, rise, offset, ao] of [[0, 0, -1, 0.22], [0, 0, 1, 0.22], [0.32, 0.67, -1, 0.68], [0.32, 0.67, 1, 0.68], [1, 0.88, 0, 1]]) {
        verts.push(x + along * curl * dx + offset * dz * width, p.y + h * rise, zz + along * curl * dz - offset * dx * width);
        colours.push(tint.r * ao, tint.g * ao, tint.b * ao);
      }
      ix.push(base, base + 1, base + 2, base + 2, base + 1, base + 3, base + 2, base + 3, base + 4);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geo.setIndex(ix);
  geo.computeVertexNormals();
  const grass = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  grass.receiveShadow = true;
  grass.name = 'Curbside grass';
  group.add(grass);
}

/**
 * Build all street-level props: AC units, potted plants/hydrangeas/ferns,
 * 3 mamachari commuter bicycles, wall meters, buckets, stacked blocks, and wet fallen leaves.
 */
export function buildStreetProps(textures = {}, acSpots = [], plantSpots = [], applyAlleyGI = null) {
  const applyGI = typeof applyAlleyGI === 'function' ? applyAlleyGI : (m) => m;
  const rng = createRng(90210);
  const group = new THREE.Group();
  const colliders = [];
  const contacts = makeContacts();
  for (const pole of POLE_SPECS) {
    contacts.stamp(alleyToWorld(pole.z, pole.side * POLE_OFFSET, 0.019),
      0.28, 0.245, getLotYaw(pole.z, pole.side), 0.86);
  }
  group.name = 'StreetProps';
  // Temporary assembly root that gets cleanly merged by material into `group`
  const buildRoot = new THREE.Group();

  const foliageTex = textures.foliage || {};
  const broadleafMap = getTex(foliageTex.broadleafCluster);
  const hydrangeaMap = getTex(foliageTex.hydrangea);
  const pineMap = getTex(foliageTex.pineNeedles);
  const barkMap = getTex(foliageTex.bark, 'map');
  const barkNorm = getTex(foliageTex.bark, 'normalMap');
  const woodDarkMap = getTex(textures.woodDark, 'map');
  const concreteBlockMap = getTex(textures.concreteBlock, 'map');
  const concreteBlockNorm = getTex(textures.concreteBlock, 'normalMap');
  const wetLeavesMap = getTex(textures.wetLeaves);

  // ---------------- Shared Materials ----------------
  const acMats = {
    rubber: applyGI(new THREE.MeshStandardMaterial({ color: 0x181a1d, roughness: 0.76, metalness: 0.05 }), { wetSplashHeight: 0.25, grimeStrength: 0.45 }),
    acBody: applyGI(new THREE.MeshStandardMaterial({ color: 0xb5afa2, roughness: 0.56, metalness: 0.14 }), { wetSplashHeight: 0.56, grimeStrength: 0.42 }),
    acLid: applyGI(new THREE.MeshStandardMaterial({ color: 0xa6a094, roughness: 0.58, metalness: 0.16 }), { wetSplashHeight: 0.48, grimeStrength: 0.35 }),
    acGrille: applyGI(new THREE.MeshStandardMaterial({ color: 0x3b3f44, roughness: 0.55, metalness: 0.22 }), { wetSplashHeight: 0.45, grimeStrength: 0.3 }),
    darkInterior: new THREE.MeshStandardMaterial({ color: 0x0d0f12, roughness: 0.9, metalness: 0.05 }),
    fanBlade: new THREE.MeshStandardMaterial({ color: 0x24282e, roughness: 0.5, metalness: 0.1 }),
    darkMetal: applyGI(new THREE.MeshStandardMaterial({ color: 0x454a52, roughness: 0.5, metalness: 0.55 }), { wetSplashHeight: 0.45, grimeStrength: 0.35 }),
    brandBadge: new THREE.MeshStandardMaterial({ color: 0x3c5c82, roughness: 0.3, metalness: 0.55 }),
    pipeTape: applyGI(new THREE.MeshStandardMaterial({ color: 0xa8a190, roughness: 0.72, metalness: 0.02 }), { wetSplashHeight: 0.60, grimeStrength: 0.42 }),
    wallCap: applyGI(new THREE.MeshStandardMaterial({ color: 0x4a4d52, roughness: 0.62, metalness: 0.1 }), { wetSplashHeight: 0.0 }),
    drainHose: applyGI(new THREE.MeshStandardMaterial({ color: 0x8d9298, roughness: 0.68, metalness: 0.05 }), { wetSplashHeight: 0.3, grimeStrength: 0.45 }),
    meterGrey: applyGI(new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.52, metalness: 0.28 }), { wetSplashHeight: 0.0 }),
    gasMeter: applyGI(new THREE.MeshStandardMaterial({ color: 0x8b9296, roughness: 0.54, metalness: 0.32 }), { wetSplashHeight: 0.0 }),
    meterGlass: new THREE.MeshPhysicalMaterial({ color: 0x202832, roughness: 0.12, metalness: 0.1, clearcoat: 0.9 })
  };

  const potMats = {
    terracotta: applyGI(new THREE.MeshStandardMaterial({ color: 0x895344, roughness: 0.78, metalness: 0.03 }), { wetSplashHeight: 0.38, grimeStrength: 0.45 }),
    terracottaOld: applyGI(new THREE.MeshStandardMaterial({ color: 0x724a39, roughness: 0.82, metalness: 0.03 }), { wetSplashHeight: 0.42, grimeStrength: 0.48 }),
    glazedNavy: applyGI(new THREE.MeshStandardMaterial({ color: 0x243342, roughness: 0.22, metalness: 0.14 }), { wetSplashHeight: 0.25, grimeStrength: 0.25 }),
    glazedBrown: applyGI(new THREE.MeshStandardMaterial({ color: 0x3f2d24, roughness: 0.25, metalness: 0.12 }), { wetSplashHeight: 0.25, grimeStrength: 0.25 }),
    plasticSage: applyGI(new THREE.MeshStandardMaterial({ color: 0x627065, roughness: 0.52, metalness: 0.04 }), { wetSplashHeight: 0.32, grimeStrength: 0.38 }),
    plasticBeige: applyGI(new THREE.MeshStandardMaterial({ color: 0x8d8575, roughness: 0.56, metalness: 0.04 }), { wetSplashHeight: 0.32, grimeStrength: 0.38 }),
    woodStand: applyGI(new THREE.MeshStandardMaterial({ color: 0x5c4635, map: woodDarkMap, roughness: 0.74, metalness: 0.03 }), { wetSplashHeight: 0.35, grimeStrength: 0.45 }),
    soil: applyGI(new THREE.MeshStandardMaterial({ color: 0x1a1410, roughness: 0.72, metalness: 0.02 }), { wetSplashHeight: 0.0 })
  };

  const plantMats = {
    bark: applyGI(new THREE.MeshStandardMaterial({ color: 0x4b3c30, map: barkMap, normalMap: barkNorm, roughness: 0.85, metalness: 0.02 }), { wetSplashHeight: 0.0 }),
    bambooCane: applyGI(new THREE.MeshStandardMaterial({ color: 0x4f6838, roughness: 0.38, metalness: 0.04 }), { wetSplashHeight: 0.0 }),
    broadleaf: applyGI(
      new THREE.MeshStandardMaterial({
        color: broadleafMap ? 0x5c7250 : 0x355331,
        map: broadleafMap,
        alphaTest: broadleafMap ? 0.38 : 0.0,
        roughness: 0.72,
        metalness: 0.0,
        envMapIntensity: 0.22,
        side: THREE.DoubleSide
      }),
      { wetSplashHeight: 0.0 }
    ),
    broadleafDark: applyGI(
      new THREE.MeshStandardMaterial({
        color: broadleafMap ? 0x7b9474 : 0x253e25,
        map: broadleafMap,
        alphaTest: broadleafMap ? 0.34 : 0.0,
        roughness: 0.32,
        metalness: 0.03,
        side: THREE.DoubleSide
      }),
      { wetSplashHeight: 0.0 }
    ),
    fern: applyGI(
      new THREE.MeshStandardMaterial({
        color: (pineMap || broadleafMap) ? 0x8ba97e : 0x2f542c,
        map: pineMap || broadleafMap,
        alphaTest: (pineMap || broadleafMap) ? 0.32 : 0.0,
        roughness: 0.36,
        metalness: 0.02,
        side: THREE.DoubleSide
      }),
      { wetSplashHeight: 0.0 }
    ),
    hydrangeas: [0x8299cf, 0x927ec0, 0xb886a5].map((hex) =>
      applyGI(
        new THREE.MeshStandardMaterial({
          color: hex,
          map: hydrangeaMap,
          alphaTest: hydrangeaMap ? 0.32 : 0.0,
          roughness: 0.40,
          metalness: 0.02,
          side: THREE.DoubleSide
        }),
        { wetSplashHeight: 0.0 }
      )
    )
  };

  // ---------------- 1. Outdoor AC Units (室外機) & Nearby Wall Meters ----------------
  const rawACs = Array.isArray(acSpots) && acSpots.length > 0 ? acSpots : buildFallbackACSpots();
  const parsedACs = rawACs.map(parseSpot).filter(Boolean);

  for (let i = 0; i < parsedACs.length; i++) {
    const spot = parsedACs[i];
    const lot = findLot(spot.z, spot.side);
    const wallU = lot ? WALL_LINE + lot.setback : WALL_LINE + 0.55;
    const absU = Math.abs(spot.u);

    // Check if spot sits right on wall face vs pad center so AC never clips into wall or road
    const gapToWall = spot.wallOffset ?? wallU - absU;
    let forwardShift = 0;
    let wallBackZ = -0.175;
    if (gapToWall < 0.14) {
      // Spot was placed flush on house wall -> pull AC forward +0.175m toward alley
      forwardShift = 0.175;
      wallBackZ = -0.175;
    } else {
      wallBackZ = -THREE.MathUtils.clamp(gapToWall, 0.16, 0.44);
    }

    const maxPipeH = spot.wallHeight ? spot.wallHeight - 0.32 : (lot ? lot.height1 - 0.32 : 2.45);
    const pipeHeight = Math.min(maxPipeH, 2.15 + rng() * 0.38);
    const ac = createACUnit(acMats, wallBackZ, pipeHeight, rng);
    ac.name = 'OutdoorAC';

    // Position on ground/apron cleanly
    const baseY = spot.pos.y > 0.004 && spot.pos.y < 0.35 ? spot.pos.y : 0.02;
    const right = getRightNormal(spot.z);
    const inward = right.clone().multiplyScalar(-spot.side);
    ac.position.set(
      spot.pos.x + inward.x * forwardShift,
      baseY,
      spot.pos.z + inward.z * forwardShift
    );
    ac.rotation.y = spot.yaw;
    buildRoot.add(ac);
    contacts.stamp(ac.position, 0.56, 0.23, spot.yaw, 0.56);
    for (const x of [-0.25, 0.25]) {
      contacts.stamp(ac.localToWorld(new THREE.Vector3(x, 0, 0)), 0.095, 0.227, spot.yaw);
    }

    // Mount compact wall electric & gas meter assembly next to every 2nd AC unit
    if (spot.meterClear ?? (i % 2 === 0)) {
      const meters = createUtilityMeters(acMats);
      const wallPoint = spot.meterPos ?? alleyToWorld(spot.z + (spot.side > 0 ? 0.92 : -0.92), spot.side * wallU, 0);
      meters.position.copy(wallPoint);
      meters.rotation.y = spot.yaw;
      buildRoot.add(meters);
    }
  }

  // ---------------- 2. Potted Plants & Shrubs ----------------
  const rawPlants = Array.isArray(plantSpots) && plantSpots.length > 0 ? plantSpots : buildFallbackPlantSpots();
  const parsedPlants = rawPlants.map(parseSpot).filter(Boolean);
  const roundPotChoices = [potMats.terracotta, potMats.terracottaOld, potMats.glazedNavy, potMats.glazedBrown];
  const boxPotChoices = [potMats.plasticSage, potMats.plasticBeige];
  const plantKinds = ['shrub', 'hydrangea', 'fern', 'bamboo', 'shrub', 'hydrangea'];
  // When architecture provides 3-4 distinct spots per house (~50 spots), use 1-2 pots per spot
  // so each entrance naturally has 3-6 lush pots without cluttering walkways.
  const denseSpots = parsedPlants.length > 24;

  for (let i = 0; i < parsedPlants.length; i++) {
    const spot = parsedPlants[i];
    const clusterCount = spot.singlePot ? 1 : denseSpots
      ? (rng() < 0.58 ? 2 : 1)
      : (2 + Math.floor(rng() * 3));
    const fwd = getForwardTangent(spot.z);
    const right = getRightNormal(spot.z);
    const baseY = spot.pos.y > 0.004 && spot.pos.y < 0.35 ? spot.pos.y : 0.02;
    const spotScale = THREE.MathUtils.clamp(spot.scale || 1.0, 0.72, 1.35);

    // Optional small wooden plant stand elevating 1 pot on select clusters
    const hasStand = rng() < 0.34;

    for (let p = 0; p < clusterCount; p++) {
      // Spread organically along wall tangent, keep strictly outside gutter channel
      const alongOffset = clusterCount === 1
        ? 0
        : (p - (clusterCount - 1) * 0.5) * (0.34 + rng() * 0.12) + (rng() - 0.5) * 0.06;
      const latJitter = spot.singlePot ? 0 : (rng() - 0.35) * 0.12;
      const rawWorld = spot.pos
        .clone()
        .addScaledVector(fwd, alongOffset)
        .addScaledVector(right, spot.side * latJitter);

      // Clamp pot lateral coordinate so it hugs apron/curb behind U-channel
      const alleyCoord = worldToAlleyApprox(rawWorld);
      const minAbsU = GUTTER_OUTER + 0.04; // >= 2.04m, cleanly behind gutter channel
      const clampedU = Math.sign(alleyCoord.u || spot.side) * Math.max(minAbsU, Math.abs(alleyCoord.u));
      const finalPos = alleyToWorld(alleyCoord.z, clampedU, baseY);

      const useRectBox = !spot.singlePot && p === 0 && rng() < 0.32;
      const plantKind = plantKinds[(i + p + Math.floor(rng() * 2)) % plantKinds.length];
      let potContainer;
      let footX, footZ;

      if (useRectBox) {
        const bw = (0.42 + rng() * 0.09) * spotScale;
        const bh = (0.16 + rng() * 0.04) * spotScale;
        const bd = 0.18 + rng() * 0.03;
        footX = 0.73 * bw;
        footZ = 0.86 * bd;
        const boxMat = boxPotChoices[Math.floor(rng() * boxPotChoices.length)];
        const built = createPlanterBox(bw, bh, bd, boxMat, potMats.soil);
        potContainer = built.group;
        for (const sx of [-bw * 0.24, bw * 0.24]) {
          const sub = new THREE.Group();
          sub.position.x = sx;
          populateFoliage(sub, built.soilY, plantKind, (0.82 + rng() * 0.20) * spotScale, plantMats, rng);
          potContainer.add(sub);
        }
        potContainer.rotation.y = spot.yaw + (rng() - 0.5) * 0.18;
      } else {
        const rTop = Math.min(spot.singlePot ? 0.154 : 0.20, (0.11 + rng() * 0.055) * spotScale);
        footX = footZ = rTop * 1.34;
        const hPot = (0.17 + rng() * 0.13) * spotScale;
        const pMat = roundPotChoices[Math.floor(rng() * roundPotChoices.length)];
        const built = createRoundPot(rTop, hPot, pMat, potMats.soil);
        potContainer = built.group;
        populateFoliage(potContainer, built.soilY, plantKind, (0.86 + rng() * 0.32) * spotScale, plantMats, rng);
        potContainer.rotation.y = rng() * Math.PI * 2;
      }

      // Place wooden slatted mini stand under elevated pot if selected
      if (hasStand && p === clusterCount - 1 && !useRectBox) {
        const stand = new THREE.Group();
        const standH = 0.11;
        for (const lx of [-0.11, 0.11]) {
          for (const lz of [-0.11, 0.11]) {
            const leg = new THREE.Mesh(new THREE.BoxGeometry(0.024, standH + 0.015, 0.024), potMats.woodStand);
            leg.position.set(lx, (standH - 0.015) * 0.5, lz);
            leg.castShadow = true;
            stand.add(leg);
          }
        }
        for (const sz of [-0.085, 0, 0.085]) {
          const slat = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.018, 0.065), potMats.woodStand);
          slat.position.set(0, standH, sz);
          slat.castShadow = true;
          stand.add(slat);
        }
        stand.position.copy(finalPos);
        stand.rotation.y = spot.yaw + (rng() - 0.5) * 0.2;
        buildRoot.add(stand);

        potContainer.position.set(finalPos.x, baseY + standH + 0.008, finalPos.z);
      } else {
        potContainer.position.copy(finalPos);
      }

      potContainer.name = 'Planter';
      buildRoot.add(potContainer);
      contacts.stamp(finalPos, footX, footZ, potContainer.rotation.y, 0.76);
    }
  }

  // ---------------- 3. Three Detailed Japanese Commuter Bicycles (ママチャリ) ----------------
  const bikeMaterials = createBicycleMaterials(applyGI);
  const bikePlacements = [
    { z: 10.6, u: -1.765, color: 0x7c90a1, yawDelta: -0.075, lean: 0.060 },
    { z: 6.52,  u: 1.77,  color: 0x22324c, yawDelta: Math.PI - 0.064, lean: 0.075 },
    { z: -11.56, u: -1.78, color: 0x253e33, yawDelta: -0.04, lean: 0.084 }
  ];
  for (const bp of bikePlacements) {
    const bike = createMamachariBicycle(bp.color, applyGI, bikeMaterials);
    bike.name = 'CommuterBicycle';
    const fwd = getForwardTangent(bp.z);
    const alleyYaw = Math.atan2(fwd.x, fwd.z);
    const groundY = 0.019; // top of the precast channel covers
    const worldPos = alleyToWorld(bp.z, bp.u, groundY);
    bike.position.copy(worldPos);
    bike.rotation.order = 'YXZ';
    bike.rotation.y = alleyYaw + bp.yawDelta;
    bike.rotation.z = bp.lean;
    buildRoot.add(bike);
    for (const z of [-0.54, 0.56]) {
      const p = bike.localToWorld(new THREE.Vector3(0, 0, z));
      contacts.stamp(p, 0.072, 0.176, bike.rotation.y, 0.90);
    }
    contacts.stamp(worldPos, 0.117, 0.8, bike.rotation.y, 0.22);
    for (const [z, radius] of [[-0.58, 0.12], [-0.22, 0.16], [0.18, 0.26], [0.56, 0.18]]) {
      const p = bike.localToWorld(new THREE.Vector3(0, 0.75, z));
      colliders.push({ x: p.x, z: p.z, radius });
    }
  }

  // ---------------- 4. Everyday Alley Clutter (Concrete Blocks, Buckets, Watering Can) ----------------
  const blockMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0x9b9a96,
      map: concreteBlockMap,
      normalMap: concreteBlockNorm,
      roughness: 0.88,
      metalness: 0.02
    }),
    { wetSplashHeight: 0.45, grimeStrength: 0.45 }
  );

  // Stacked concrete blocks tucked cleanly at fence corners
  const blockStacks = [
    { z: 14.3, u: -1.865, count: 2 },
    { z: -2.36, u: 1.865, count: 2 }
  ];
  for (const bs of blockStacks) {
    const stackG = new THREE.Group();
    const blockGeo = new THREE.BoxGeometry(0.39, 0.19, 0.10);
    for (let k = 0; k < bs.count; k++) {
      const b = new THREE.Mesh(blockGeo, blockMat);
      b.position.set((k % 2) * 0.02, 0.092 + k * 0.19, (k % 2) * 0.015);
      b.rotation.y = (k % 2) * 0.08;
      b.castShadow = true;
      b.receiveShadow = true;
      stackG.add(b);
    }
    stackG.position.copy(alleyToWorld(bs.z, bs.u, 0.019));
    stackG.rotation.y = getLotYaw(bs.z, bs.u < 0 ? -1 : 1) + 0.06;
    buildRoot.add(stackG);
    contacts.stamp(stackG.position, 0.28, 0.1, stackG.rotation.y);
  }

  // Faded blue plastic garden buckets & muted green watering can
  const bucketMat = applyGI(
    new THREE.MeshStandardMaterial({ color: 0x416c8c, roughness: 0.42, metalness: 0.04 }),
    { wetSplashHeight: 0.30, grimeStrength: 0.35 }
  );
  const canMat = applyGI(
    new THREE.MeshStandardMaterial({ color: 0x456b52, roughness: 0.46, metalness: 0.04 }),
    { wetSplashHeight: 0.30, grimeStrength: 0.35 }
  );
  const wireHandleMat = new THREE.MeshStandardMaterial({ color: 0x99a0a8, roughness: 0.35, metalness: 0.82 });

  const createBucket = () => {
    const bg = new THREE.Group();
    const pts = [
      new THREE.Vector2(0.0, -0.005),
      new THREE.Vector2(0.11, -0.005),
      new THREE.Vector2(0.11, 0.01),
      new THREE.Vector2(0.145, 0.245),
      new THREE.Vector2(0.155, 0.255),
      new THREE.Vector2(0.140, 0.258),
      new THREE.Vector2(0.108, 0.02),
      new THREE.Vector2(0.0, 0.02)
    ];
    const mesh = new THREE.Mesh(new THREE.LatheGeometry(pts, 14), bucketMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    bg.add(mesh);

    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.148, 0.0035, 5, 16, Math.PI), wireHandleMat);
    handle.position.y = 0.235;
    handle.rotation.x = 0.55;
    bg.add(handle);
    return bg;
  };

  const createWateringCan = () => {
    const cg = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.105, 0.21, 14), canMat);
    body.position.y = 0.10;
    body.castShadow = true;
    cg.add(body);

    const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.022, 0.28, 8), canMat);
    spout.position.set(0.15, 0.145, 0);
    spout.rotation.z = -0.88;
    cg.add(spout);

    const rose = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.012, 0.03, 10), canMat);
    rose.position.set(0.26, 0.23, 0);
    rose.rotation.z = -0.88;
    cg.add(rose);

    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.011, 6, 14, Math.PI * 1.15), canMat);
    handle.position.set(-0.075, 0.15, 0);
    handle.rotation.z = 0.45;
    cg.add(handle);
    return cg;
  };

  // Tucked right beside Viewpoint 2 close-up entrance (R2 / z ≈ 10.9) and left mid-alley
  const bucket1 = createBucket();
  bucket1.position.copy(alleyToWorld(10.85, 1.80, 0.021));
  buildRoot.add(bucket1);

  const wateringCan = createWateringCan();
  wateringCan.position.copy(alleyToWorld(11.25, 1.81, 0.021));
  wateringCan.rotation.y = -2.1;
  buildRoot.add(wateringCan);

  const bucket2 = createBucket();
  bucket1.name = bucket2.name = 'GardenBucket';
  wateringCan.name = 'WateringCan';
  bucket2.position.copy(alleyToWorld(-6.98, -1.8, 0.021));
  bucket2.rotation.y = 1.4;
  buildRoot.add(bucket2);
  for (const obj of [bucket1, wateringCan, bucket2]) {
    colliders.push({ x: obj.position.x, z: obj.position.z, radius: 0.15 });
    contacts.stamp(obj.position, 0.171, 0.165);
  }

  // A few specific lived-in corners. Each cluster sits on a run of covered
  // drain bays and is kept outside the line of the neighbouring entrance.
  function curbItem(obj, z, side, u, radius) {
    obj.position.copy(alleyToWorld(z, side * u, 0.019));
    obj.rotation.y = getLotYaw(z, side);
    buildRoot.add(obj);
    if (radius) {
      contacts.stamp(obj.position, radius * 1.34, radius * 1.18, obj.rotation.y);
      colliders.push({ x: obj.position.x, z: obj.position.z, radius });
    }
    return obj;
  }
  const cornerRng = createRng(5691);
  for (const [z, side, u, height, radius, mat, kind, scale] of [
    [16.16, -1, 1.827, 0.23, 0.126, potMats.glazedNavy, 'hydrangea', 1.16],
    [16.45, -1, 1.80, 0.17, 0.108, potMats.terracottaOld, 'fern', 0.72],
    [10.28, 1, 1.831, 0.20, 0.122, potMats.terracotta, 'bamboo', 0.82],
    [9.98, 1, 1.802, 0.14, 0.104, potMats.glazedBrown, 'fern', 0.76],
    [1.69, -1, 1.815, 0.145, 0.102, potMats.terracottaOld, 'fern', 0.76],
    [2.00, -1, 1.825, 0.28, 0.154, potMats.plasticSage, 'shrub', 1.38],
    [2.33, -1, 1.80, 0.22, 0.13, potMats.terracotta, 'hydrangea', 1.1],
    [-14.53, 1, 1.814, 0.27, 0.146, potMats.terracottaOld, 'bamboo', 1.32],
    [-14.87, 1, 1.82, 0.194, 0.114, potMats.plasticBeige, 'fern', 0.86],
    [-15.39, 1, 1.82, 0.207, 0.12, potMats.glazedBrown, 'hydrangea', 0.96]
  ]) {
    const made = createRoundPot(radius, height, mat, potMats.soil);
    made.group.name = 'Planter';
    populateFoliage(made.group, made.soilY, kind, scale, plantMats, cornerRng);
    curbItem(made.group, z, side, u, radius);
  }

  // Nested unglazed clay pots, with a narrow damp ring under each rim.
  const nest = curbItem(new THREE.Group(), 15.85, -1, 1.806, 0.117);
  nest.name = 'Planter';
  const profile = [[0, 0], [0.082, 0], [0.109, 0.128], [0.119, 0.132],
    [0.119, 0.159], [0.104, 0.159], [0.074, 0.016], [0, 0.016]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  const nestedGeo = new THREE.LatheGeometry(profile, 14);
  for (let i = 0; i < 3; i++) {
    const pot = new THREE.Mesh(nestedGeo, i === 1 ? potMats.terracottaOld : potMats.terracotta);
    pot.position.y = i * 0.052;
    pot.rotation.z = -i * 0.015;
    pot.castShadow = true;
    nest.add(pot);
  }

  // Long-handled bamboo broom resting against the wooden fence.
  const broom = curbItem(new THREE.Group(), 16.82, -1, 1.83, 0.119);
  broom.name = 'StrawBroom';
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 1.152, 7), potMats.woodStand);
  handle.position.set(0.072, 0.766, -0.139);
  handle.rotation.set(-0.222, 0, -0.088);
  broom.add(handle);
  const strawGeo = new THREE.CylinderGeometry(0.008, 0.017, 1, 5, 1, true);
  for (let i = 0; i < 15; i++) {
    const x = i / 7 - 1, h = 0.235 + cornerRng() * 0.015;
    const straw = new THREE.Mesh(strawGeo, i % 3 === 0 ? acMats.pipeTape : potMats.plasticBeige);
    straw.position.set(0.078 * x + 0.01, h / 2, -0.011 + 0.017 * Math.sin(i * 2));
    straw.scale.y = Math.hypot(h, 0.103 * x);
    straw.rotation.set(-0.08, 0, 0.39 * x);
    broom.add(straw);
  }
  for (const h of [0.175, 0.21]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.044, 0.006, 4, 12), acMats.rubber);
    ring.position.set(0.017, h, -0.018);
    ring.rotation.x = Math.PI * 0.5 - 0.08;
    ring.scale.x = 1.47;
    broom.add(ring);
  }

  // A garden hose on a galvanized hook above the watering can. Each coil
  // hangs slightly lower than the previous turn under its own weight.
  const hose = curbItem(new THREE.Group(), 10.43, 1, WALL_LINE + 0.016);
  hose.name = 'GardenHose';
  const hook = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.038, 0.177), acMats.darkMetal);
  hook.position.set(0, 0.842, 0.077);
  hose.add(hook);
  const tip = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.072, 0.024), acMats.darkMetal);
  tip.position.set(0, 0.86, 0.166);
  hose.add(tip);
  const hosePts = [new THREE.Vector3(-0.29, 0.75, -0.012), new THREE.Vector3(-0.29, 0.75, 0.071)];
  for (let i = 0; i <= 72; i++) {
    const a = i / 16 * Math.PI * 2 - Math.PI / 2;
    const d = 0.206 + i * 0.00042;
    hosePts.push(new THREE.Vector3(0.182 * Math.sin(a), 0.872 + d * (Math.cos(a) - 1), 0.046 + i * 0.00131));
  }
  hosePts.push(new THREE.Vector3(0.256, 0.57, 0.138), new THREE.Vector3(0.307, 0.24, 0.16));
  const hoseTube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(hosePts), 116, 0.0105, 6, false), canMat);
  hoseTube.castShadow = true;
  hose.add(hoseTube);
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.021, 0.082, 8), acMats.darkMetal);
  nozzle.position.set(0.311, 0.211, 0.16);
  nozzle.rotation.z = 0.13;
  hose.add(nozzle);

  buildRoot.traverse(obj => {
    if (plantMats.hydrangeas.includes(obj.material)) obj.name = 'FlowerCluster';
  });
  // Batch all static prop meshes by material.
  mergeGroupByMaterial(buildRoot, group);
  group.add(contacts.build());
  addWeeds(group);

  // ---------------- 5. ~65 Scattered Wet Fallen Leaves Along Gutters & Corners ----------------
  const leafGeoms = [];
  const leafCount = 66;
  const leafBase = new THREE.PlaneGeometry(1, 1);
  leafBase.rotateX(-Math.PI * 0.5);

  for (let i = 0; i < leafCount; i++) {
    const zLeaf = THREE.MathUtils.lerp(25.5, -36.5, rng());
    const side = rng() < 0.5 ? -1 : 1;
    // Cluster tightly along gutter channel edge, grating corners, and wall bases
    // Keep leaves on the wet pavement, away from the open drainage slots.
    const uAbs = 1.32 + Math.pow(rng(), 0.48) * 0.29;
    const uLeaf = side * uAbs;
    const roadH = getRoadHeight(Math.min(uAbs, ROAD_HALF_WIDTH));
    const yLeaf = roadH + 0.0015 + rng() * 0.001;
    const pos = alleyToWorld(zLeaf, uLeaf, yLeaf);

    const size = 0.085 + rng() * 0.095;
    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler((rng() - 0.5) * 0.02, rng() * Math.PI * 2, (rng() - 0.5) * 0.02)
    );
    const mat4 = new THREE.Matrix4().compose(pos, q, new THREE.Vector3(size, 1, size * (0.75 + rng() * 0.5)));
    const g = normalizeForMerge(leafBase);
    g.applyMatrix4(mat4);
    leafGeoms.push(g);
  }
  leafBase.dispose();

  if (leafGeoms.length > 0) {
    const mergedLeaves = mergeGeometries(leafGeoms, false);
    for (const g of leafGeoms) g.dispose();
    if (mergedLeaves) {
      const leafMat = applyGI(
        new THREE.MeshStandardMaterial({
          color: wetLeavesMap ? 0x9b8e78 : 0x564632,
          map: wetLeavesMap,
          alphaTest: wetLeavesMap ? 0.25 : 0.0,
          roughness: 0.22,
          metalness: 0.04,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1
        }),
        { wetSplashHeight: 0.0 }
      );
      const leafMesh = new THREE.Mesh(mergedLeaves, leafMat);
      leafMesh.name = 'WetFallenLeaves';
      leafMesh.receiveShadow = true;
      leafMesh.castShadow = false;
      group.add(leafMesh);
    }
  }

  return { group, colliders };
}
