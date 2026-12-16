import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  POLE_SPECS,
  HOUSE_LOTS,
  POLE_OFFSET,
  WALL_LINE,
  ALLEY_Z_START,
  ALLEY_Z_END,
  getRightNormal,
  alleyToWorld,
  getStreetlightWorldPositions,
  createRng
} from '../core/alleyCurve.js';

/**
 * Normalize a Geometry before merging so attributes/indices are always compatible.
 */
function normalizeForMerge(geom) {
  const g = geom.clone();
  if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  // Keep only position, normal, uv so every part merges cleanly
  const keep = new Set(['position', 'normal', 'uv']);
  for (const name of Object.keys(g.attributes)) {
    if (!keep.has(name)) {
      g.deleteAttribute(name);
    }
  }
  if (!g.attributes.uv) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  return g;
}

// Shared enamel stencil atlas for the small, numbered identification tags.
// Keeping one material here lets all seven tags render in a single draw.
function buildPoleTags() {
  const canvas = document.createElement('canvas');
  canvas.width = 128 * POLE_SPECS.length;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  POLE_SPECS.forEach((pole, index) => {
    ctx.save();
    ctx.translate(index * 128, 0);
    ctx.fillStyle = index % 3 === 2 ? '#22453f' : '#18324c';
    ctx.fillRect(0, 0, 128, 256);
    ctx.fillStyle = '#e5e0ca';
    ctx.fillRect(8, 8, 112, 240);
    ctx.fillStyle = '#1c3551';
    ctx.fillRect(14, 14, 100, 51);
    ctx.textAlign = 'center';
    ctx.font = '700 32px "Yu Gothic", Meiryo, sans-serif';
    ctx.fillStyle = '#f0e9d6';
    ctx.fillText('東町', 64, 52);
    ctx.fillStyle = '#1c3551';
    ctx.font = '700 58px sans-serif';
    ctx.fillText(String(16 + index), 64, 127);
    ctx.fillRect(20, 139, 88, 4);
    ctx.font = '700 36px sans-serif';
    ctx.fillText(pole.side < 0 ? '西' : '東', 64, 185);
    ctx.font = '700 30px monospace';
    ctx.fillText(String(7123 + index), 64, 224);
    ctx.restore();
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return new THREE.MeshStandardMaterial({ map, roughness: 0.44, metalness: 0.12 });
}

// A fixed shader light count avoids program churn. Keep all the actual bulbs,
// halos and GI emitters visible. Only the local pools of direct light move
// between slots. The fourth candidate acts as a continuous fade boundary.
function createLampPool(group, emitters) {
  const lights = emitters.slice(0, 3).map(() => {
    const point = new THREE.PointLight(0xffffff, 0, 13.5, 1.85);
    point.name = 'Local streetlamp';
    group.add(point);
    return point;
  });
  const candidates = emitters.map(source => ({ source, distance: 0 }));
  function update(camera) {
    const position = camera?.position;
    if (!position) return;
    for (const entry of candidates) entry.distance = position.distanceTo(entry.source.pos);
    candidates.sort((a, b) => a.distance - b.distance);
    const cutoff = candidates[lights.length]?.distance ?? Infinity;
    for (let i = 0; i < lights.length; i++) {
      const { source, distance } = candidates[i];
      const light = lights[i];
      light.position.copy(source.pos);
      light.position.y -= 0.15;
      light.color.setHex(source.color);
      light.intensity = source.intensity * THREE.MathUtils.smoothstep(cutoff - distance, 0, 4.5);
    }
  }
  update({ position: alleyToWorld(19.6, -0.1, 1.56) });
  return update;
}

/**
 * Helper to collect transformed geometries into material buckets and merge once.
 */
class GeometryBatcher {
  constructor() {
    this.buckets = new Map();
  }

  add(key, geometry, matrix) {
    const g = normalizeForMerge(geometry);
    if (matrix) g.applyMatrix4(matrix);
    if (!this.buckets.has(key)) this.buckets.set(key, []);
    this.buckets.get(key).push(g);
  }

  buildMesh(key, material, castShadow = true, receiveShadow = true) {
    const list = this.buckets.get(key);
    if (!list || list.length === 0) return null;
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    list.length = 0;
    if (!merged) return null;
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    return mesh;
  }
}

function getTex(entry, prop = 'map') {
  if (!entry) return null;
  if (entry.isTexture) return entry;
  return entry[prop] || null;
}

function makeTransform(pos, quat = null, scale = null) {
  const m = new THREE.Matrix4();
  const q = quat || new THREE.Quaternion();
  const s = scale || new THREE.Vector3(1, 1, 1);
  m.compose(pos, q, s);
  return m;
}

/**
 * Compute tapered pole radius at height y.
 */
function poleRadiusAtY(y, height) {
  const t = THREE.MathUtils.clamp((y + 0.25) / (height + 0.25), 0, 1);
  return THREE.MathUtils.lerp(0.165, 0.095, t);
}

/**
 * Build a sagging 3D catenary wire curve between two world points.
 */
function createCatenaryCurve(pA, pB, sag = 0.5, lateralSway = 0) {
  const pts = [];
  const steps = 10;
  const dir = new THREE.Vector3().subVectors(pB, pA);
  const perp = new THREE.Vector3(-dir.z, 0, dir.x);
  if (perp.lengthSq() > 1e-6) perp.normalize();
  else perp.set(1, 0, 0);

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const p = new THREE.Vector3().lerpVectors(pA, pB, t);
    const droop = 4 * sag * t * (1 - t);
    p.y -= droop;
    if (lateralSway !== 0) {
      p.addScaledVector(perp, 4 * lateralSway * t * (1 - t));
    }
    pts.push(p);
  }
  return new THREE.CatmullRomCurve3(pts);
}

/**
 * Extract a world-space Vector3 from various possible eaveAnchor shapes.
 */
function extractEaveAnchor(entry) {
  if (!entry) return null;
  if (entry.isVector3) return { pos: entry.clone(), side: null };
  const raw = entry.position || entry.pos || entry.point || entry;
  if (raw && typeof raw.x === 'number' && typeof raw.y === 'number' && typeof raw.z === 'number') {
    return {
      pos: new THREE.Vector3(raw.x, raw.y, raw.z),
      side: typeof entry.side === 'number' ? entry.side : null
    };
  }
  return null;
}

/**
 * Build fallback eave anchors from HOUSE_LOTS if none are supplied.
 */
function buildFallbackEaveAnchors() {
  const anchors = [];
  for (const lot of HOUSE_LOTS) {
    const zMid = (lot.zStart + lot.zEnd) * 0.5 + (lot.side > 0 ? 0.8 : -0.8);
    const uWall = lot.side * (WALL_LINE + lot.setback - 0.08);
    const yEave = lot.height1 + 0.52;
    anchors.push({
      pos: alleyToWorld(zMid, uWall, yEave),
      side: lot.side
    });
  }
  return anchors;
}

/**
 * Build concrete utility poles (電柱), crossarms, transformers, telecom boxes,
 * fiber slack coils, retro Showa streetlights (防犯灯), and the overhead wire web.
 */
export function buildUtilities(textures = {}, eaveAnchors = [], applyAlleyGI = null) {
  const applyGI = typeof applyAlleyGI === 'function' ? applyAlleyGI : (m) => m;
  const rng = createRng(42077);
  const group = new THREE.Group();
  group.name = 'AlleyUtilities';

  // ---------------- Shared PBR Materials ----------------
  const poleTex = textures.utilityPole || {};
  const concretePoleMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0xd0cec8,
      map: getTex(poleTex, 'map'),
      normalMap: getTex(poleTex, 'normalMap'),
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: getTex(poleTex, 'roughnessMap'),
      roughness: 0.86,
      metalness: 0.03
    }),
    { wetSplashHeight: 0.72, grimeStrength: 0.45 }
  );

  const galvSteelMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0x7a8087,
      roughness: 0.44,
      metalness: 0.68
    }),
    { wetSplashHeight: 0.4, grimeStrength: 0.28 }
  );

  const rustSteelMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0x35393f,
      roughness: 0.56,
      metalness: 0.54
    }),
    { wetSplashHeight: 0.45, grimeStrength: 0.3 }
  );

  // The diffuser and enamel see the lamp from centimetres away. Bake their
  // radiance so the pooled point lights cannot overexpose their own shades.
  const enamelInnerMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffbf78).multiplyScalar(1.25)
  });
  const bulbMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffdcad).multiplyScalar(8.8) });
  const bulbGeo = new THREE.SphereGeometry(0.064, 10, 7);
  bulbGeo.scale(1, 1.28, 1);
  const tagMaterial = buildPoleTags();

  const porcelainMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0xeae8e1,
      roughness: 0.14,
      metalness: 0.05
    }),
    { wetSplashHeight: 0.0 }
  );

  const transformerMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0x9aa3ab,
      roughness: 0.46,
      metalness: 0.36
    }),
    { wetSplashHeight: 0.0 }
  );

  const darkPlasticMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0x1b1e23,
      roughness: 0.58,
      metalness: 0.1
    }),
    { wetSplashHeight: 0.0 }
  );

  const warningSleeveMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0x987732,
      roughness: 0.5,
      metalness: 0.05
    }),
    { wetSplashHeight: 0.65, grimeStrength: 0.4 }
  );

  const wireMat = new THREE.MeshBasicMaterial({ color: 0x141821 });

  const haloTex = getTex(textures.haloSprite);
  const batch = new GeometryBatcher();

  // Reusable primitive geometries for batching
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitCyl = new THREE.CylinderGeometry(1, 1, 1, 10, 1);
  const pegCyl = new THREE.CylinderGeometry(0.0085, 0.0085, 0.15, 6, 1);
  pegCyl.rotateZ(Math.PI * 0.5);
  const pegTip = new THREE.CylinderGeometry(0.008, 0.008, 0.03, 6, 1);

  // Ribbed ceramic insulator (碍子) profile via LatheGeometry
  const insulatorPts = [
    new THREE.Vector2(0.018, 0.0),
    new THREE.Vector2(0.028, 0.015),
    new THREE.Vector2(0.044, 0.028),
    new THREE.Vector2(0.024, 0.045),
    new THREE.Vector2(0.040, 0.064),
    new THREE.Vector2(0.022, 0.082),
    new THREE.Vector2(0.030, 0.102),
    new THREE.Vector2(0.014, 0.118),
    new THREE.Vector2(0.0, 0.122)
  ];
  const insulatorGeo = new THREE.LatheGeometry(insulatorPts, 10);

  // Longer high-voltage transformer bushing (碍管)
  const bushingPts = [
    new THREE.Vector2(0.024, 0.0),
    new THREE.Vector2(0.038, 0.025),
    new THREE.Vector2(0.022, 0.05),
    new THREE.Vector2(0.042, 0.08),
    new THREE.Vector2(0.022, 0.11),
    new THREE.Vector2(0.040, 0.14),
    new THREE.Vector2(0.020, 0.17),
    new THREE.Vector2(0.032, 0.20),
    new THREE.Vector2(0.016, 0.23),
    new THREE.Vector2(0.0, 0.24)
  ];
  const bushingGeo = new THREE.LatheGeometry(bushingPts, 10);

  // Conical retro streetlamp shade (open outer shell)
  const shadeOuterPts = [
    new THREE.Vector2(0.042, 0.115),
    new THREE.Vector2(0.056, 0.095),
    new THREE.Vector2(0.095, 0.072),
    new THREE.Vector2(0.165, 0.032),
    new THREE.Vector2(0.205, 0.006),
    new THREE.Vector2(0.212, 0.0)
  ];
  const shadeOuterGeo = new THREE.LatheGeometry(shadeOuterPts.reverse(), 18);

  const shadeInnerPts = [
    new THREE.Vector2(0.204, 0.002),
    new THREE.Vector2(0.158, 0.028),
    new THREE.Vector2(0.092, 0.066),
    new THREE.Vector2(0.044, 0.090)
  ];
  const shadeInnerGeo = new THREE.LatheGeometry(shadeInnerPts.reverse(), 18);

  // Lookup streetlamp canonical world coordinates from alleyCurve
  const canonicalLights = new Map();
  for (const sl of getStreetlightWorldPositions()) {
    canonicalLights.set(sl.id, sl);
  }

  const poleDataMap = new Map();
  const poleColliders = [];
  const streetLights = [];
  const wireGeoms = [];

  const qIdentity = new THREE.Quaternion();
  const vOne = new THREE.Vector3(1, 1, 1);

  // ---------------- Build Each Concrete Utility Pole ----------------
  for (const [poleIndex, spec] of POLE_SPECS.entries()) {
    // Leave a small air gap between the 330 mm foot and the boundary wall.
    const uPole = spec.side * POLE_OFFSET;
    const base = alleyToWorld(spec.z, uPole, 0);
    const right = getRightNormal(spec.z);
    const inward = right.clone().multiplyScalar(-spec.side).normalize();
    const poleYaw = Math.atan2(inward.x, inward.z);

    // Pole local -> world transform: +Z points inward toward alley center, +X runs along alley
    const poleMat4 = new THREE.Matrix4().compose(
      new THREE.Vector3(base.x, 0, base.z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), poleYaw),
      vOne
    );

    const localToWorld = (lx, ly, lz) =>
      new THREE.Vector3(lx, ly, lz).applyMatrix4(poleMat4);

    const addLocal = (bucket, geom, lx, ly, lz, rotEuler = null, scaleVec = null) => {
      const q = rotEuler ? new THREE.Quaternion().setFromEuler(rotEuler) : qIdentity;
      const mLocal = makeTransform(new THREE.Vector3(lx, ly, lz), q, scaleVec || vOne);
      const mWorld = new THREE.Matrix4().multiplyMatrices(poleMat4, mLocal);
      batch.add(bucket, geom, mWorld);
    };

    // 1. Concrete tapered shaft (y = -0.25m to spec.height)
    const totalLen = spec.height + 0.25;
    const shaftGeo = new THREE.CylinderGeometry(0.095, 0.165, totalLen, 14, 1);
    // Some poles lack a painted sleeve. Reuse only bare concrete on those.
    if (poleIndex === 2 || poleIndex === 5) {
      const uv = shaftGeo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setY(i, 0.286 + 0.714 * uv.getY(i));
    }
    addLocal('concretePole', shaftGeo, 0, (spec.height - 0.25) / 2, 0,
      new THREE.Euler(0, rng() * Math.PI * 2, 0));
    shaftGeo.dispose();

    // Subtle concrete top bevel cap
    const capGeo = new THREE.CylinderGeometry(0.075, 0.097, 0.05, 12);
    addLocal('rustSteel', capGeo, 0, spec.height + 0.025, 0);
    capGeo.dispose();

    // Small metal utility ID plate facing the alley at eye-above height
    const rId = poleRadiusAtY(2.24, spec.height);
    addLocal(
      'galvSteel',
      unitBox,
      0,
      2.24,
      rId + 0.005,
      null,
      new THREE.Vector3(0.135, 0.265, 0.018)
    );
    const tag = new THREE.PlaneGeometry(0.13, 0.26);
    const uv = tag.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setX(i, (poleIndex + 0.01 + uv.getX(i) * 0.98) / POLE_SPECS.length);
    }
    addLocal('tags', tag, 0, 2.24, rId + 0.015);
    tag.dispose();

    // Helper: galvanized mounting band (抱きバンド) around pole at height y
    const addBand = (y, thickness = 0.042, bucket = 'galvSteel') => {
      const r = poleRadiusAtY(y, spec.height) + 0.008;
      addLocal(
        bucket,
        unitCyl,
        0,
        y,
        0,
        null,
        new THREE.Vector3(r, thickness, r)
      );
    };

    addBand(2.14, 0.018);
    addBand(2.34, 0.018);
    // The insulated service conduit and clamps are only fitted on alternating
    // poles. They give the lower shaft an asymmetric profile from eye level.
    if (poleIndex % 2 === 1) {
      const pipePath = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.155, 0, 0.095),
        new THREE.Vector3(-0.15, 1.85, 0.091),
        new THREE.Vector3(-0.136, 4.2, 0.087),
        new THREE.Vector3(-0.13, 5.28, 0.084),
        new THREE.Vector3(-0.122, 5.48, 0.15),
        new THREE.Vector3(0, 5.52, 0.26)
      ]);
      addLocal('darkPlastic', new THREE.TubeGeometry(pipePath, 14, 0.018, 6, false), 0, 0, 0);
      for (const y of [0.34, 1.56, 3.28, 4.91]) {
        const r = poleRadiusAtY(y, spec.height);
        addLocal('galvSteel', unitBox, -r + 0.01, y, 0.084, null, new THREE.Vector3(0.059, 0.038, 0.072));
      }
    }

    // 2. Alternating climbing foot pegs (足場ボルト) from y = 2.0m to 8.8m
    const maxPegY = Math.min(8.8, spec.height - 1.55);
    let pegIndex = 0;
    for (let y = 2.0; y <= maxPegY + 0.001; y += 0.42) {
      const dirX = pegIndex % 2 === 0 ? 1 : -1;
      const r = poleRadiusAtY(y, spec.height);
      addLocal('galvSteel', pegCyl, dirX * (r + 0.068), y, 0);
      addLocal('galvSteel', pegTip, dirX * (r + 0.14), y + 0.012, 0);
      pegIndex++;
    }

    // 3. Upper & Mid Double Galvanized Crossarms (片腕金 / eccentric offset over alley)
    const yUpper = spec.height - 0.55;
    const yMid = spec.height - 1.35;

    // Crossarm builder extending slightly back (-Z) and generously out over road (+Z)
    const buildCrossarm = (yArm, zBack, zFront, insulatorZs) => {
      const armLen = zFront - zBack;
      const zCenter = (zBack + zFront) * 0.5;
      addBand(yArm, 0.055);
      addBand(yArm - 0.44, 0.04);

      // Galvanized C-channel steel bar
      addLocal(
        'galvSteel',
        unitBox,
        0,
        yArm,
        zCenter,
        null,
        new THREE.Vector3(0.062, 0.068, armLen)
      );

      // Diagonal V-brace straps from lower pole band to crossarm
      const addBrace = (zAttach) => {
        const p0 = new THREE.Vector3(0, yArm - 0.44, 0);
        const p1 = new THREE.Vector3(0, yArm - 0.02, zAttach);
        const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
        const diff = new THREE.Vector3().subVectors(p1, p0);
        const len = diff.length();
        const q = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0),
          diff.clone().normalize()
        );
        const mLocal = makeTransform(mid, q, new THREE.Vector3(0.024, len, 0.012));
        const mWorld = new THREE.Matrix4().multiplyMatrices(poleMat4, mLocal);
        batch.add('galvSteel', unitBox, mWorld);
      };
      addBrace(zFront * 0.72);
      if (Math.abs(zBack) > 0.22) addBrace(zBack * 0.75);

      const anchorWorldPts = [];
      for (const zIns of insulatorZs) {
        // Steel pin bolt
        addLocal(
          'galvSteel',
          unitCyl,
          0,
          yArm + 0.05,
          zIns,
          null,
          new THREE.Vector3(0.012, 0.065, 0.012)
        );
        // White ribbed porcelain insulator
        addLocal('porcelain', insulatorGeo, 0, yArm + 0.055, zIns);
        // Wire attachment neck near top groove of insulator
        anchorWorldPts.push(localToWorld(0, yArm + 0.155, zIns));
      }
      return anchorWorldPts;
    };

    const upperAnchors = buildCrossarm(yUpper, -0.28, 1.12, [-0.18, 0.44, 1.02]);
    const midAnchors = buildCrossarm(yMid, -0.24, 0.96, [-0.15, 0.36, 0.86]);

    // 4. Cylindrical Pole Transformer (柱上変圧器) on selected poles
    if (spec.hasTransformer) {
      const yTrans = spec.height - 2.65;
      const tSideX = spec.side > 0 ? 0.34 : -0.34;
      const tZ = 0.24;
      const transR = 0.24;
      const transH = 0.78;

      addBand(yTrans + 0.24, 0.055);
      addBand(yTrans - 0.24, 0.055);

      // Dual heavy mounting brackets between pole and cylinder
      const bracketLen = Math.hypot(tSideX, tZ);
      const bracketAngle = Math.atan2(tSideX, tZ);
      for (const dy of [-0.24, 0.24]) {
        addLocal(
          'galvSteel',
          unitBox,
          tSideX * 0.5,
          yTrans + dy,
          tZ * 0.5,
          new THREE.Euler(0, bracketAngle, 0),
          new THREE.Vector3(0.06, 0.065, bracketLen)
        );
      }

      // Main cylindrical tank
      addLocal(
        'transformer',
        unitCyl,
        tSideX,
        yTrans,
        tZ,
        null,
        new THREE.Vector3(transR, transH, transR)
      );
      // Top flanged rim + domed cover + bottom drip rim
      addLocal(
        'transformer',
        unitCyl,
        tSideX,
        yTrans + transH * 0.5 + 0.015,
        tZ,
        null,
        new THREE.Vector3(transR + 0.022, 0.036, transR + 0.022)
      );
      addLocal(
        'transformer',
        unitCyl,
        tSideX,
        yTrans - transH * 0.5 - 0.01,
        tZ,
        null,
        new THREE.Vector3(transR + 0.012, 0.024, transR + 0.012)
      );

      // 8 vertical cooling fins arrayed around the outer tank perimeter
      for (let f = 0; f < 8; f++) {
        const ang = (f / 8) * Math.PI * 2 + 0.25;
        const fx = tSideX + Math.sin(ang) * (transR + 0.022);
        const fz = tZ + Math.cos(ang) * (transR + 0.022);
        addLocal(
          'transformer',
          unitBox,
          fx,
          yTrans - 0.02,
          fz,
          new THREE.Euler(0, ang, 0),
          new THREE.Vector3(0.014, 0.56, 0.056)
        );
      }

      // Twin angled porcelain high-voltage bushings + curved jumper wires up to crossarms
      const bushingOffsets = [
        { dx: -0.09, dz: 0.06, tiltX: -0.22, tiltZ: 0.26, targetAnchor: upperAnchors[1] },
        { dx: 0.09, dz: 0.08, tiltX: 0.18, tiltZ: 0.28, targetAnchor: midAnchors[1] }
      ];
      for (const b of bushingOffsets) {
        const bx = tSideX + b.dx;
        const by = yTrans + transH * 0.5 + 0.025;
        const bz = tZ + b.dz;
        const rot = new THREE.Euler(b.tiltZ, 0, b.tiltX);
        addLocal('porcelain', bushingGeo, bx, by, bz, rot);

        // Compute bushing tip in world space and run jumper wire up to crossarm
        const tipLocal = new THREE.Vector3(0, 0.235, 0)
          .applyEuler(rot)
          .add(new THREE.Vector3(bx, by, bz));
        const tipWorld = localToWorld(tipLocal.x, tipLocal.y, tipLocal.z);
        const midPt = new THREE.Vector3()
          .lerpVectors(tipWorld, b.targetAnchor, 0.45)
          .add(new THREE.Vector3(inward.x * 0.14, 0.24, inward.z * 0.14));
        const jumperCurve = new THREE.CatmullRomCurve3([tipWorld, midPt, b.targetAnchor]);
        wireGeoms.push(new THREE.TubeGeometry(jumperCurve, 10, 0.009, 4, false));
      }
    }

    // 5. Lower Telecom Tier (y = 5.4m - 6.2m): bracket, splice closure box, coiled fiber slack loop
    const yTelecomTop = 5.95;
    const yTelecomBot = 5.52;
    addBand(yTelecomTop, 0.045);
    addBand(yTelecomBot, 0.045);

    // Steel side standoff bracket projecting inward 0.34m
    addLocal(
      'galvSteel',
      unitBox,
      0,
      yTelecomTop,
      0.19,
      null,
      new THREE.Vector3(0.036, 0.04, 0.36)
    );
    addLocal(
      'galvSteel',
      unitBox,
      0,
      yTelecomBot,
      0.17,
      null,
      new THREE.Vector3(0.034, 0.038, 0.32)
    );

    const telecomAnchors = [
      localToWorld(0, yTelecomTop, 0.34),
      localToWorld(0, yTelecomBot, 0.30)
    ];

    // Black rectangular telecom splice closure box (クロージャー) mounted alongside messenger wire
    const boxSideX = spec.side > 0 ? -0.32 : 0.32;
    addLocal(
      'darkPlastic',
      unitBox,
      boxSideX,
      yTelecomTop - 0.16,
      0.32,
      null,
      new THREE.Vector3(0.50, 0.15, 0.145)
    );
    // Clamping ribs + cable entry boots on both ends of splice box
    for (const ex of [-0.26, 0.26]) {
      addLocal(
        'darkPlastic',
        unitCyl,
        boxSideX + ex,
        yTelecomTop - 0.16,
        0.32,
        new THREE.Euler(0, 0, Math.PI * 0.5),
        new THREE.Vector3(0.032, 0.075, 0.032)
      );
    }
    // Small hanging metal hangers securing closure box to upper telecom wire
    for (const hx of [-0.16, 0.16]) {
      addLocal(
        'galvSteel',
        unitBox,
        boxSideX + hx,
        yTelecomTop - 0.07,
        0.32,
        null,
        new THREE.Vector3(0.016, 0.16, 0.018)
      );
    }

    // Coiled black fiber slack loop (余長コイル): 3 bundled vertical loops beside the pole
    const coilX = -boxSideX * 0.72;
    const coilY = yTelecomBot + 0.08;
    const coilZ = 0.28;
    for (let loop = 0; loop < 3; loop++) {
      const rLoop = 0.195 + loop * 0.012;
      const torus = new THREE.TorusGeometry(rLoop, 0.0105, 5, 22);
      // Orient loop flat parallel to the alley tangent (thin profile from road)
      addLocal(
        'darkPlastic',
        torus,
        coilX,
        coilY,
        coilZ + (loop - 1) * 0.016,
        new THREE.Euler(0, 0.06 * (loop - 1), 0)
      );
      torus.dispose();
    }
    // Steel retaining clamp binding the slack loop to the pole bracket
    addLocal(
      'galvSteel',
      unitBox,
      coilX * 0.5,
      coilY + 0.16,
      coilZ,
      null,
      new THREE.Vector3(Math.abs(coilX) + 0.06, 0.025, 0.05)
    );

    // Dedicated service-drop rack at y = 6.28m
    addBand(6.28, 0.038);
    addLocal('galvSteel', unitBox, 0, 6.28, 0.20, null, new THREE.Vector3(0.032, 0.032, 0.26));
    addLocal('porcelain', insulatorGeo, 0, 6.30, 0.28, new THREE.Euler(0, 0, 0), new THREE.Vector3(0.75, 0.75, 0.75));
    const dropRackWorld = localToWorld(0, 6.36, 0.28);

    // 6. Retro Showa-Era Alley Streetlight (防犯灯)
    if (spec.hasStreetlight) {
      const yMount = 4.35;
      const rMount = poleRadiusAtY(yMount, spec.height);
      addBand(yMount, 0.05, 'rustSteel');
      addBand(yMount - 0.34, 0.038, 'rustSteel');

      // Preserve the canonical world-space emitter centre used for GI.
      const canon = canonicalLights.get(spec.id);
      const armLength = canon ? Math.hypot(canon.lampPos.x - base.x, canon.lampPos.z - base.z) : 0.785;
      const armCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, yMount, rMount - 0.01),
        new THREE.Vector3(0, yMount + 0.18, rMount + 0.24),
        new THREE.Vector3(0, yMount + 0.30, 0.60),
        new THREE.Vector3(0, 4.62, armLength - 0.057),
        new THREE.Vector3(0, 4.555, armLength)
      ]);
      const armGeo = new THREE.TubeGeometry(armCurve, 14, 0.017, 7, false);
      addLocal('galvSteel', armGeo, 0, 0, 0);
      armGeo.dispose();

      // Diagonal under-brace rod supporting the gooseneck
      const b0 = new THREE.Vector3(0, yMount - 0.34, rMount);
      const b1 = new THREE.Vector3(0, yMount + 0.24, 0.48);
      const bMid = new THREE.Vector3().addVectors(b0, b1).multiplyScalar(0.5);
      const bDiff = new THREE.Vector3().subVectors(b1, b0);
      const bQuat = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        bDiff.clone().normalize()
      );
      const bWorld = new THREE.Matrix4().multiplyMatrices(
        poleMat4,
        makeTransform(bMid, bQuat, new THREE.Vector3(0.011, bDiff.length(), 0.011))
      );
      batch.add('galvSteel', unitCyl, bWorld);

      addLocal('rustSteel', shadeOuterGeo, 0, 4.455, armLength);
      addLocal('rustSteel', unitCyl, 0, 4.562, armLength, null, new THREE.Vector3(0.046, 0.045, 0.046));
      addLocal('enamelInner', shadeInnerGeo, 0, 4.455, armLength);

      // Canonical world position of the bulb (matches getStreetlightWorldPositions!)
      const bulbWorldPos = canon ? canon.lampPos.clone() : localToWorld(0, 4.45, armLength);

      // Subtle color warmth variation per streetlight (warm tungsten-amber)
      const warmth = spec.lightWarmth ?? 1.0;
      const pointColor = new THREE.Color(0xffb86b).lerp(new THREE.Color(0xffca8a), (1.0 - warmth) * 2.0);

      addLocal('bulb', bulbGeo, 0, 4.45, armLength);

      // Soft additive Mie-scatter atmospheric halo sprite
      if (haloTex) {
        const haloMat = new THREE.SpriteMaterial({
          map: haloTex,
          color: pointColor,
          transparent: true,
          opacity: 0.48,
          depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const halo = new THREE.Sprite(haloMat);
        halo.position.copy(bulbWorldPos);
        halo.scale.set(1.65, 1.65, 1);
        group.add(halo);
      }

      streetLights.push({
        id: spec.id,
        pos: bulbWorldPos.clone(),
        intensity: 9.2 * warmth,
        color: pointColor.getHex()
      });
    }

    // 7. Guy wires stay over the outer channel rim clear of the entry gates.
    if (spec.id === 'P1' || spec.id === 'P4' || spec.id === 'P6') {
      const guyStart = localToWorld(0, spec.height - 2.1, -0.06);
      addBand(spec.height - 2.1, 0.052, 'rustSteel');
      const guyZOffset = spec.id === 'P6' ? 2.2 : spec.id === 'P4' ? 1.46 : 1.9;
      const guyGround = alleyToWorld(spec.z + guyZOffset, spec.side * (WALL_LINE - 0.056), 0.04);
      const guyCurve = new THREE.LineCurve3(guyStart, guyGround);
      batch.add('galvSteel', new THREE.TubeGeometry(guyCurve, 2, 0.0065, 5, false));
      batch.add('rustSteel', unitCyl,
        makeTransform(guyGround.clone().add(new THREE.Vector3(0, 0.034, 0)),
          qIdentity, new THREE.Vector3(0.028, 0.074, 0.028)));

      // A short, weathered yellow guard between dark retaining collars.
      const sleeveStart = guyGround.clone().lerp(guyStart, 0.015);
      const sleeveEnd = guyGround.clone().lerp(guyStart, 0.145);
      const sMid = new THREE.Vector3().addVectors(sleeveStart, sleeveEnd).multiplyScalar(0.5);
      const sDiff = new THREE.Vector3().subVectors(sleeveEnd, sleeveStart);
      const sQuat = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        sDiff.clone().normalize()
      );
      batch.add(
        'warningSleeve',
        unitCyl,
        makeTransform(sMid, sQuat, new THREE.Vector3(0.0105, sDiff.length(), 0.0105))
      );
      for (const p of [sleeveStart, sleeveEnd]) {
        batch.add('rustSteel', unitCyl, makeTransform(p, sQuat, new THREE.Vector3(0.013, 0.043, 0.013)));
      }
    }

    poleDataMap.set(spec.id, {
      spec,
      base,
      inward,
      upperAnchors,
      midAnchors,
      telecomAnchors,
      dropRackWorld
    });

    poleColliders.push({
      x: base.x,
      z: base.z,
      radius: 0.24
    });
  }

  // ---------------- Build Overhead Power-Line Web (電線・引込線) ----------------
  const addSagWire = (pA, pB, radius = 0.011, sag = 0.5, segs = 12, sway = 0) => {
    if (!pA || !pB) return;
    const dist = pA.distanceTo(pB);
    if (dist < 0.2) return;
    const curve = createCatenaryCurve(pA, pB, sag, sway);
    wireGeoms.push(new THREE.TubeGeometry(curve, segs, radius, 4, false));
  };

  // A. Longitudinal same-side trunk runs (Right: P0->P2->P4->P6, Left: P1->P3->P5)
  const sameSideChains = [
    ['P0', 'P2', 'P4', 'P6'],
    ['P1', 'P3', 'P5']
  ];
  for (const chain of sameSideChains) {
    for (let i = 0; i < chain.length - 1; i++) {
      const a = poleDataMap.get(chain[i]);
      const b = poleDataMap.get(chain[i + 1]);
      if (!a || !b) continue;
      const dist = a.base.distanceTo(b.base);
      const distScale = THREE.MathUtils.clamp(dist / 16.0, 0.7, 1.45);

      // 3 upper high-voltage trunk lines
      for (let k = 0; k < 3; k++) {
        addSagWire(a.upperAnchors[k], b.upperAnchors[k], 0.010, 0.45 * distScale, 14);
      }
      // 3 mid distribution wires
      for (let k = 0; k < 3; k++) {
        addSagWire(a.midAnchors[k], b.midAnchors[k], 0.011, 0.55 * distScale, 14);
      }
      // 2 thick lower bundled telecom / messenger cables
      addSagWire(a.telecomAnchors[0], b.telecomAnchors[0], 0.017, 0.65 * distScale, 14);
      addSagWire(a.telecomAnchors[1], b.telecomAnchors[1], 0.013, 0.68 * distScale, 14);
    }
  }

  // B. Diagonal cross-alley sequential spans (P0->P1, P1->P2, P2->P3, P3->P4, P4->P5, P5->P6)
  // Creates the iconic Japanese residential intersecting criss-cross wire canopy!
  const crossPairs = [
    ['P0', 'P1'],
    ['P1', 'P2'],
    ['P2', 'P3'],
    ['P3', 'P4'],
    ['P4', 'P5'],
    ['P5', 'P6']
  ];
  for (let i = 0; i < crossPairs.length; i++) {
    const a = poleDataMap.get(crossPairs[i][0]);
    const b = poleDataMap.get(crossPairs[i][1]);
    if (!a || !b) continue;
    // Upper diagonal feeder
    addSagWire(a.upperAnchors[2], b.upperAnchors[2], 0.0095, 0.44, 12);
    // Mid cross-alley distribution pair
    addSagWire(a.midAnchors[1], b.midAnchors[2], 0.0105, 0.52, 12);
    addSagWire(a.midAnchors[2], b.midAnchors[0], 0.009, 0.58, 12);
    // Lower bundled telecom cross-span
    addSagWire(a.telecomAnchors[0], b.telecomAnchors[1], 0.015, 0.64, 12);
  }

  // C. Additional long spanning overhead cables (P1->P3, P2->P4, P3->P5 + diagonal P0->P3, P1->P4, P2->P5)
  const extraLongSpans = [
    { from: 'P1', to: 'P3', tier: 'mid', idxA: 2, idxB: 1, r: 0.010, sag: 0.72 },
    { from: 'P2', to: 'P4', tier: 'upper', idxA: 1, idxB: 2, r: 0.0095, sag: 0.62 },
    { from: 'P3', to: 'P5', tier: 'telecom', idxA: 0, idxB: 1, r: 0.014, sag: 0.82 },
    { from: 'P0', to: 'P3', tier: 'mid', idxA: 2, idxB: 2, r: 0.009, sag: 0.88 },
    { from: 'P1', to: 'P4', tier: 'telecom', idxA: 1, idxB: 0, r: 0.012, sag: 0.85 },
    { from: 'P2', to: 'P5', tier: 'mid', idxA: 2, idxB: 1, r: 0.009, sag: 0.90 }
  ];
  for (const s of extraLongSpans) {
    const a = poleDataMap.get(s.from);
    const b = poleDataMap.get(s.to);
    if (!a || !b) continue;
    const getPt = (p, tier, idx) => {
      if (tier === 'upper') return p.upperAnchors[idx];
      if (tier === 'mid') return p.midAnchors[idx];
      return p.telecomAnchors[idx];
    };
    addSagWire(getPt(a, s.tier, s.idxA), getPt(b, s.tier, s.idxB), s.r, s.sag, 16);
  }

  // D. Terminate the visible runs on small junction poles. Coordinates for the
  // cable ends come from the same frame as their insulators, including in reverse.
  function junction(z, u, height) {
    const base = alleyToWorld(z, u, 0);
    const right = getRightNormal(z);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1,0,0),right);
    const at = (x,y) => base.clone().addScaledVector(right,x).setY(y);
    const shaft = new THREE.CylinderGeometry(0.091,0.152,height+0.08,12);
    batch.add('concretePole',shaft,makeTransform(at(0,height/2-0.04)));
    shaft.dispose();
    const tiers = [height-0.46, height-1.56, height-3.15].map((h,index) => {
      batch.add('galvSteel',unitBox,makeTransform(at(0,h),q,new THREE.Vector3(1.68,0.09,0.09)));
      batch.add('rustSteel',unitCyl,makeTransform(at(0,h-0.01),q,new THREE.Vector3(.14,.128,.14)));
      return [-0.68,-0.28,0.38,0.7].map(x => {
        batch.add('porcelain',insulatorGeo,makeTransform(at(x,h+0.045)));
        return at(x,h+0.139);
      });
    });
    return tiers;
  }
  const rear = junction(ALLEY_Z_START+2.61, 1.98, 9.48);
  const far = junction(ALLEY_Z_END+4.56, 1.88, 10.27);
  const branch = junction(ALLEY_Z_END+4.27,-7.35,9.78);
  for (const [key, anchors] of [['P0',rear],['P6',far]]) {
    const pole = poleDataMap.get(key);
    for (let k=0; k<3; k++) {
      addSagWire(pole.upperAnchors[k],anchors[0][k],0.011,0.42,12);
      addSagWire(pole.midAnchors[k],anchors[1][k],0.010,0.47,12);
    }
    addSagWire(pole.telecomAnchors[0],anchors[2][2],0.016,0.53,12);
  }
  for (const i of [0,1,2]) addSagWire(far[i][3],branch[i][3],0.013,0.47,12);
  addSagWire(poleDataMap.get('P5').upperAnchors[1],branch[0][1],0.010,0.80,18);

  // E. Service Drops (引込線) to EVERY house eave anchor
  const rawAnchors = Array.isArray(eaveAnchors) && eaveAnchors.length > 0
    ? eaveAnchors.map(extractEaveAnchor).filter(Boolean)
    : buildFallbackEaveAnchors();

  const allPoles = Array.from(poleDataMap.values());
  for (let i = 0; i < rawAnchors.length; i++) {
    const anchor = rawAnchors[i];
    // Find closest pole (slight preference for nearby poles; cross-alley drops add rich crisscrossing)
    let bestPole = null;
    let bestScore = Infinity;
    for (const p of allPoles) {
      const d = p.dropRackWorld.distanceTo(anchor.pos);
      // Mild preference if within 16m
      const score = d + (anchor.side !== null && p.spec.side === anchor.side ? -1.4 : 0);
      if (score < bestScore) {
        bestScore = score;
        bestPole = p;
      }
    }
    if (!bestPole) continue;

    // Small porcelain house-eave knob insulator at the anchor point
    batch.add(
      'porcelain',
      insulatorGeo,
      makeTransform(anchor.pos, qIdentity, new THREE.Vector3(0.55, 0.55, 0.55))
    );

    // Primary insulated electrical service drop from mid/drop tier
    const srcA = i % 2 === 0 ? bestPole.midAnchors[1] : bestPole.dropRackWorld;
    const dist = srcA.distanceTo(anchor.pos);
    const dropSag = THREE.MathUtils.clamp(dist * 0.042, 0.22, 0.48);
    addSagWire(srcA, anchor.pos, 0.0085, dropSag, 10, (rng() - 0.5) * 0.04);

    // Secondary fiber/telecom drop to slightly lower eave point on ~75% of houses
    if (i % 4 !== 3) {
      const dstB = anchor.pos.clone().add(new THREE.Vector3(0, -0.09, 0));
      addSagWire(bestPole.telecomAnchors[1], dstB, 0.0075, dropSag + 0.08, 10, (rng() - 0.5) * 0.05);
    }
  }

  // ---------------- Merge Batched Hardware & All Wires ----------------
  const meshDefs = [
    ['concretePole', concretePoleMat, true, true],
    ['tags', tagMaterial, false, true],
    ['bulb', bulbMat, false, false],
    ['galvSteel', galvSteelMat, true, true],
    ['rustSteel', rustSteelMat, true, true],
    ['enamelInner', enamelInnerMat, false, false],
    ['porcelain', porcelainMat, true, true],
    ['transformer', transformerMat, true, true],
    ['darkPlastic', darkPlasticMat, true, true],
    ['warningSleeve', warningSleeveMat, true, true]
  ];
  for (const [key, mat, cast, recv] of meshDefs) {
    const m = batch.buildMesh(key, mat, cast, recv);
    if (m) { m.name = 'Utility_' + key; group.add(m); }
  }

  if (wireGeoms.length > 0) {
    const mergedWires = mergeGeometries(wireGeoms, false);
    for (const g of wireGeoms) g.dispose();
    if (mergedWires) {
      const wireMesh = new THREE.Mesh(mergedWires, wireMat);
      wireMesh.name = 'OverheadWireWeb';
      wireMesh.castShadow = false; // thin wires look cleaner without coarse shadow-map aliasing
      wireMesh.receiveShadow = false;
      group.add(wireMesh);
    }
  }

  // Dispose temporary prototype geometries
  unitBox.dispose();
  unitCyl.dispose();
  pegCyl.dispose();
  pegTip.dispose();
  insulatorGeo.dispose();
  bushingGeo.dispose();
  shadeOuterGeo.dispose();
  shadeInnerGeo.dispose();
  bulbGeo.dispose();

  const update = createLampPool(group, streetLights);
  return { group, streetLights, poleColliders, update };
}
