import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  HOUSE_LOTS,
  POLE_SPECS,
  WALL_LINE,
  GUTTER_OUTER,
  ALLEY_Z_START,
  alleyToWorld,
  getLotYaw,
  getForwardTangent,
  getRightNormal,
  createRng,
} from '../core/alleyCurve.js';
import { createAddressPlateTexture } from '../core/textures.js';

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

/**
 * Creates a BoxGeometry with distortion-free world-scaled UVs per face.
 */
function makeTiledBox(w, h, d, tileU = 2.0, tileV = 2.0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  // Face order in BoxGeometry: +X (d x h), -X (d x h), +Y (w x d), -Y (w x d), +Z (w x h), -Z (w x h)
  const dims = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    const su = dims[f][0] / tileU;
    const sv = dims[f][1] / tileV;
    const base = f * 4;
    for (let k = 0; k < 4; k++) {
      uv.setXY(base + k, uv.getX(base + k) * su, uv.getY(base + k) * sv);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Creates a non-indexed planar quad (v0, v1, v2, v3 in CCW outward order)
 * with explicit UVs so tiled roofs never distort on trapezoids.
 */
function makeQuadGeo(v0, v1, v2, v3, uv0, uv1, uv2, uv3) {
  const e1 = new THREE.Vector3().subVectors(v1, v0);
  const e2 = new THREE.Vector3().subVectors(v2, v0);
  const n = new THREE.Vector3().crossVectors(e1, e2).normalize();

  const pos = [
    v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z,
    v0.x, v0.y, v0.z, v2.x, v2.y, v2.z, v3.x, v3.y, v3.z,
  ];
  const nrm = [
    n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z,
    n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z,
  ];
  const uvs = [
    uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1],
    uv0[0], uv0[1], uv2[0], uv2[1], uv3[0], uv3[1],
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

/**
 * Creates a non-indexed triangle (v0, v1, v2 in CCW outward order).
 */
function makeTriGeo(v0, v1, v2, uv0, uv1, uv2) {
  const e1 = new THREE.Vector3().subVectors(v1, v0);
  const e2 = new THREE.Vector3().subVectors(v2, v0);
  const n = new THREE.Vector3().crossVectors(e1, e2).normalize();

  const pos = [
    v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z,
  ];
  const nrm = [
    n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z,
  ];
  const uvs = [
    uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1],
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

/**
 * Normalize only the hand-built faces. Keeping the index buffers on the
 * thousands of small boxes saves a third of their vertex work on both passes.
 */
function mergeBucket(geos) {
  for (const g of geos) {
    if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
  }
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  return merged;
}

/**
 * Helper to create a material-bucketed geometry collector with local-to-world transform stack.
 */
function createCollector() {
  const buckets = new Map();
  const matMeta = new Map();

  function registerMat(mat, { castShadow = true, receiveShadow = true, name = 'ArchPart' } = {}) {
    if (!matMeta.has(mat)) {
      matMeta.set(mat, { castShadow, receiveShadow, name });
    }
    return mat;
  }

  function pushGeo(mat, geo, matrix) {
    if (!geo) return;
    if (mat.aoMap?.channel === 1) {
      const uv1 = new Float32Array(geo.attributes.position.count * 2);
      // Unmapped gables and returns sample the unused, shaded corner of the atlas.
      for (let i = 0; i < uv1.length; i += 2) {
        uv1[i] = 0.974;
        uv1[i+1] = 0.025;
      }
      geo.setAttribute('uv1', new THREE.BufferAttribute(uv1, 2));
    }
    if (matrix) geo.applyMatrix4(matrix);
    let arr = buckets.get(mat);
    if (!arr) {
      arr = [];
      buckets.set(mat, arr);
    }
    arr.push(geo);
  }

  function addBox(mat, matrix, cx, cy, cz, w, h, d, tileU = 2.0, tileV = 2.0, offsetU = 0) {
    const geo = makeTiledBox(w, h, d, tileU, tileV);
    if (offsetU) {
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) + offsetU);
    }
    geo.translate(cx, cy, cz);
    pushGeo(mat, geo, matrix);
    return geo;
  }

  function addRotatedBox(mat, parentMatrix, cx, cy, cz, w, h, d, rx, ry, rz, tileU = 1.6, tileV = 1.6) {
    const geo = makeTiledBox(w, h, d, tileU, tileV);
    const localM = new THREE.Matrix4().compose(
      new THREE.Vector3(cx, cy, cz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
      new THREE.Vector3(1, 1, 1)
    );
    if (parentMatrix) {
      localM.premultiply(parentMatrix);
    }
    pushGeo(mat, geo, localM);
  }

  function addCylinder(mat, parentMatrix, x, y, z, rTop, rBot, len, segs = 8, rx = 0, ry = 0, rz = 0) {
    const geo = new THREE.CylinderGeometry(rTop, rBot, len, segs);
    const localM = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
      new THREE.Vector3(1, 1, 1)
    );
    if (parentMatrix) {
      localM.premultiply(parentMatrix);
    }
    pushGeo(mat, geo, localM);
  }

  function addBeamBetween(mat, parentMatrix, pA, pB, thicknessW, thicknessH, tile = 1.2) {
    const dir = new THREE.Vector3().subVectors(pB, pA);
    const len = dir.length();
    if (len < 0.002) return;
    const mid = new THREE.Vector3().addVectors(pA, pB).multiplyScalar(0.5);
    const geo = makeTiledBox(thicknessW, thicknessH, len, tile, tile);
    const q = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      dir.clone().normalize()
    );
    const localM = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
    if (parentMatrix) localM.premultiply(parentMatrix);
    pushGeo(mat, geo, localM);
  }

  function flushToGroup(group) {
    for (const [mat, geos] of buckets.entries()) {
      const merged = mergeBucket(geos);
      if (!merged) continue;
      const meta = matMeta.get(mat) || { castShadow: true, receiveShadow: true, name: 'ArchMesh' };
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = meta.name;
      mesh.castShadow = meta.castShadow;
      mesh.receiveShadow = meta.receiveShadow;
      group.add(mesh);
    }
    buckets.clear();
  }

  return { registerMat, pushGeo, addBox, addRotatedBox, addCylinder, addBeamBetween, flushToGroup };
}

// One pair of UV1 atlases for the entire street. Each lot has its own
// permanent contact shadows, sill run-off and diffuse spill from the windows.
// Canvas drawing coordinates are local metres, +Y up, just like the mesh.
function createFacadeBake(mats) {
  if (typeof document === 'undefined') return null;
  const cols = 5, rows = Math.ceil((HOUSE_LOTS.length + 8) / cols);
  const W = 300, H = 192, margin = 5;
  const createLayer = color => {
    const canvas = document.createElement('canvas');
    canvas.width = W * cols;
    canvas.height = H * rows;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const map = new THREE.CanvasTexture(canvas);
    map.channel = 1;
    map.anisotropy = 4;
    return { ctx, map };
  };
  const shade = createLayer('#999');
  const spill = createLayer('#000');
  for (const key of ['mortar_grey', 'mortar_taupe', 'mortar_stained', 'mortar_cream',
    'wood_dark', 'wood_aged', 'wood_weathered', 'tin_corrugated']) {
    const mat = mats[key];
    mat.aoMap = shade.map;
    mat.lightMap = spill.map;
    mat.lightMapIntensity = 1.85;
  }
  let next = 0;
  return ({ width, height, floor, openings, porchX, faces }) => {
    const index = next++;
    const left = index % cols * W, top = Math.floor(index / cols) * H;
    const sx = (W - margin * 2) / width, sy = (H - margin * 2) / height;
    const ux = left + W * 0.5, vy = top + H - margin;
    const rng = createRng(94481 + index);
    const ao = shade.ctx, glow = spill.ctx;
    for (const ctx of [ao, glow]) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, W, H);
      ctx.clip();
      ctx.translate(ux, vy);
      ctx.scale(sx, -sy);
    }
    ao.fillStyle = '#eee';
    ao.fillRect(-width, -1, 2 * width, height + 2);
    const wash = (x, y, w, dy, opacity) => {
      const gradient = ao.createLinearGradient(x, y, x, y + dy);
      gradient.addColorStop(0, 'rgba(0,0,0,' + opacity + ')');
      gradient.addColorStop(0.32, 'rgba(0,0,0,' + opacity * 0.46 + ')');
      gradient.addColorStop(1, 'rgba(0,0,0,0)');
      ao.fillStyle = gradient;
      ao.fillRect(x - w * 0.5, y, w, dy);
    };
    const light = (x, y, rx, ry, alpha) => {
      glow.save();
      glow.translate(x, y);
      glow.scale(rx, ry);
      const gradient = glow.createRadialGradient(0, 0, 0, 0, 0, 1);
      gradient.addColorStop(0, 'rgba(255,137,56,' + alpha + ')');
      gradient.addColorStop(0.55, 'rgba(255,106,26,' + alpha * 0.44 + ')');
      gradient.addColorStop(1, 'rgba(255,84,18,0)');
      glow.fillStyle = gradient;
      glow.fillRect(-1, -1, 2, 2);
      glow.restore();
    };
    for (const y of [floor, height]) {
      wash(0, y, width, -0.97, 0.94);
      wash(0, y, width, -0.34, 0.80);
      wash(0, y === floor ? 0.3 : floor, width, 0.59, 0.49);
      for (let i = 0; i < 45; i++) {
        const x = (rng() - 0.5) * width;
        wash(x, y - 0.08, 0.03 + rng() * 0.19, -rng() * 1.65, 0.05 + rng() * 0.23);
      }
    }
    for (const {cx, cy, w, h, lit} of openings) {
      const bottom = cy - h * 0.5;
      ao.fillStyle = '#191919';
      ao.shadowColor = 'rgba(0,0,0,0.82)';
      ao.shadowBlur = 6;
      ao.fillRect(cx - w * 0.5, bottom, w, h);
      ao.shadowBlur = 0;
      wash(cx, bottom, w + 0.10, -0.28, 0.74);
      for (const edge of [-1, 1]) {
        const x = cx + edge * (w / 2 - 0.035);
        for (let i = 0; i < 6; i++) {
          wash(x + (rng() - 0.5) * 0.15, bottom, 0.03 + rng() * 0.04,
            -Math.min(0.27 + rng() * 0.68, cy > floor ? bottom - floor : bottom), 0.19 + rng() * 0.21);
        }
      }
      if (lit) light(cx, cy, w * 0.88, h * 0.92, 0.65);
    }
    if (porchX !== null) light(porchX, 2.05, 1.12, 1.4, 0.95);
    ao.restore();
    glow.restore();
    // Only the +Z face of a BoxGeometry receives the house-specific UVs.
    for (const [mesh, w, y0, y1] of faces) {
      const uv = mesh.attributes.uv1;
      for (let i = 0; i < 4; i++) {
        const u = ux + (i % 2 - 0.5) * w * sx;
        const v = vy - (i < 2 ? y1 : y0) * sy;
        uv.setXY(16 + i, u / (W * cols), 1 - v / (H * rows));
      }
    }
  };
}

// Another glazing treatment for rooms with drawn linen curtains. Shading
// is asymmetric so the folds still read at an oblique angle down the street.
function makeCurtainMap() {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  const rng = createRng(5904);
  const light = ctx.createRadialGradient(326, 119, 8, 300, 138, 354);
  light.addColorStop(0, '#fff4de');
  light.addColorStop(0.36, '#ffd492');
  light.addColorStop(0.78, '#bf7442');
  light.addColorStop(1, '#814728');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, 512, 384);
  for (let x = -6; x < 512;) {
    const width = 14 + rng() * 26;
    const fold = ctx.createLinearGradient(x, 0, x + width, 0);
    fold.addColorStop(0, 'rgba(40,23,13,0.26)');
    fold.addColorStop(0.34, 'rgba(60,30,22,0.03)');
    fold.addColorStop(0.68, 'rgba(255,238,216,0.16)');
    fold.addColorStop(1, 'rgba(40,23,13,0.26)');
    ctx.fillStyle = fold;
    ctx.fillRect(x, 0, width + 0.6, 384);
    x += width;
  }
  const falloff = ctx.createLinearGradient(0, 0, 0, 384);
  falloff.addColorStop(0, 'rgba(23,17,9,0.52)');
  falloff.addColorStop(0.15, 'rgba(23,17,9,0.06)');
  falloff.addColorStop(0.65, 'rgba(23,17,9,0.01)');
  falloff.addColorStop(1, 'rgba(23,17,9,0.68)');
  ctx.fillStyle = falloff;
  ctx.fillRect(0, 0, 512, 384);
  ctx.fillStyle = '#3b2822';
  ctx.fillRect(248, 0, 16, 384);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

// Two genkan treatments in a single texture. Soft silhouettes are behind
// the frosted glass, so they do not add overdraw or a transparent pass.
function makeDoorAtlas(base) {
  if (!base?.image || typeof document === 'undefined') return base;
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(base.image, 0, 0, 512, 512);
  ctx.drawImage(base.image, 512, 0, 512, 512);
  const shadow = document.createElement('canvas');
  shadow.width = shadow.height = 512;
  const leaf = shadow.getContext('2d');
  leaf.fillStyle = leaf.strokeStyle = '#36251e';
  leaf.lineWidth = 4;
  const rng = createRng(7429);
  for (let j = 0; j < 5; j++) {
    const h = 95 + rng() * 112;
    const lean = 95 * (rng() - 0.5);
    leaf.beginPath();
    leaf.moveTo(108, 369);
    leaf.lineTo(108 + lean, 369 - h);
    leaf.stroke();
    for (let i = 1; i <= 7; i++) {
      const sign = i % 2 ? 1 : -1;
      leaf.beginPath();
      leaf.ellipse(108 + lean * i / 7 + sign * 12, 364 - h * i / 7,
        14 + rng() * 14, 4 + rng() * 6, -sign * rng(), 0, 2 * Math.PI);
      leaf.fill();
    }
  }
  ctx.save();
  ctx.globalAlpha = 0.44;
  ctx.filter = 'blur(5px)';
  ctx.drawImage(shadow, 0, 0);
  ctx.restore();
  const shade = ctx.createLinearGradient(0, 36, 0, 170);
  shade.addColorStop(0, 'rgba(54,33,20,0.40)');
  shade.addColorStop(1, 'rgba(54,33,20,0)');
  ctx.fillStyle = shade;
  ctx.fillRect(512, 0, 512, 170);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

/** Shared architectural materials. */
function createMaterialLibrary(textures, applyAlleyGI, collector) {
  const gi = (mat, wetSplash) => {
    if (typeof applyAlleyGI === 'function') {
      applyAlleyGI(mat, { wetSplashHeight: wetSplash, wetSplash });
    }
    return mat;
  };

  const makePbr = (texObj, opts, wetSplash, meta) => {
    const mat = new THREE.MeshStandardMaterial({
      map: ensureRepeat(texOf(texObj)),
      normalMap: ensureRepeat(texObj?.normalMap || null),
      roughnessMap: ensureRepeat(texObj?.roughnessMap || null),
      ...opts,
    });
    gi(mat, wetSplash);
    return collector.registerMat(mat, meta);
  };

  const mortar = textures?.mortar || {};
  const curtainMap = makeCurtainMap();
  const doorAtlas = makeDoorAtlas(texOf(textures?.windows?.frostedDoorLit));
  const mats = {
    // Wall plasters / mortars
    mortar_grey: makePbr(
      mortar.mortar_grey,
      { color: 0xc8ccd0, roughness: 0.9, metalness: 0.02, normalScale: new THREE.Vector2(0.95, 0.95) },
      0.55,
      { name: 'Walls_MortarGrey' }
    ),
    mortar_taupe: makePbr(
      mortar.mortar_taupe,
      { color: 0xc8c0b4, roughness: 0.9, metalness: 0.02, normalScale: new THREE.Vector2(0.95, 0.95) },
      0.55,
      { name: 'Walls_MortarTaupe' }
    ),
    mortar_stained: makePbr(
      mortar.mortar_stained,
      { color: 0xb8b8b2, roughness: 0.92, metalness: 0.02, normalScale: new THREE.Vector2(1.05, 1.05) },
      0.62,
      { name: 'Walls_MortarStained' }
    ),
    mortar_cream: makePbr(
      mortar.mortar_cream,
      { color: 0xd4ccbe, roughness: 0.88, metalness: 0.02, normalScale: new THREE.Vector2(0.85, 0.85) },
      0.55,
      { name: 'Walls_MortarCream' }
    ),

    // Wood walls, lower cladding, weathered fence planks & trim
    wood_aged: makePbr(
      textures?.woodAged,
      { color: 0xd9d1c8, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.42, 0.42), envMapIntensity: 0.78 },
      0.58,
      { name: 'Walls_WoodAged' }
    ),
    wood_dark: makePbr(
      textures?.woodDark,
      { color: 0xded6cb, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.34, 0.34), envMapIntensity: 0.70 },
      0.55,
      { name: 'Cladding_WoodDark' }
    ),
    wood_weathered: makePbr(
      textures?.woodWeathered,
      { color: 0xd8d3cd, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.44, 0.44), envMapIntensity: 0.78 },
      0.55,
      { name: 'Cladding_WoodWeathered' }
    ),
    wood_fence: makePbr(
      textures?.woodFence,
      { color: 0xe9dfd0, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.43, 0.43), envMapIntensity: 0.75 },
      0.58,
      { name: 'Fences_WoodPlanks' }
    ),
    tin_corrugated: makePbr(
      textures?.tinCorrugated,
      { color: 0x9ba2a8, roughness: 0.92, metalness: 0.2, normalScale: new THREE.Vector2(0.67, 0.67), envMapIntensity: 0.72 },
      0.52,
      { name: 'Cladding_TinCorrugated' }
    ),

    // Upper timber trim, eaves, soffits & rafters (dry / no ground wet splash)
    woodTrimUpper: makePbr(
      textures?.woodDark,
      { color: 0xd0c2b3, roughness: 1, metalness: 0.01, normalScale: new THREE.Vector2(0.24, 0.24), envMapIntensity: 0.52 },
      0.0,
      { name: 'Trim_UpperTimber' }
    ),
    rafter: collector.registerMat(
      gi(new THREE.MeshStandardMaterial({
        color: 0x392b24, roughness: 0.98, metalness: 0, envMapIntensity: 0.10,
      }), 0),
      { name: 'Roofs_Rafters' }
    ),
    eaveSoffit: makePbr(
      textures?.woodWeathered,
      { color: 0x978877, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.12, 0.12), envMapIntensity: 0.21 },
      0.0,
      { name: 'Roofs_EaveSoffits' }
    ),

    // Concrete blocks, foundations, coping stones & damp entrance aprons
    concreteBlock: makePbr(
      textures?.concreteBlock,
      { color: 0xb6bbb8, roughness: 0.98, metalness: 0.01, normalScale: new THREE.Vector2(0.7, 0.7) },
      0.64,
      { name: 'Fences_ConcreteBlock' }
    ),
    foundationConcrete: makePbr(
      textures?.gutterConcrete,
      { color: 0x969b98, roughness: 0.86, metalness: 0.02, normalScale: new THREE.Vector2(0.95, 0.95) },
      0.66,
      { name: 'Foundations_Concrete' }
    ),
    copingStone: makePbr(
      textures?.gutterConcrete,
      { color: 0x8d9290, roughness: 0.78, metalness: 0.02 },
      0.28,
      { name: 'Fences_CopingStone' }
    ),
    wetApron: makePbr(
      textures?.gutterConcrete,
      { color: 0x5d6369, roughness: 0.30, metalness: 0.04, normalScale: new THREE.Vector2(0.26, 0.26), envMapIntensity: 1.15 },
      0.68,
      { castShadow: false, receiveShadow: true, name: 'Aprons_WetConcrete' }
    ),

    // Kawara ceramic roof tiles (silky post-rain ceramic glaze, FrontSide cleanly backed by solid full-footprint soffit!)
    kawaraDark: makePbr(
      textures?.kawaraRoof,
      { color: 0x6f7c8f, roughness: 0.40, metalness: 0.06, normalScale: new THREE.Vector2(0.72, 0.72), envMapIntensity: 0.92 },
      0.0,
      { name: 'Roofs_KawaraDark' }
    ),
    kawaraWarm: makePbr(
      textures?.kawaraRoof,
      { color: 0x7e7975, roughness: 0.44, metalness: 0.05, normalScale: new THREE.Vector2(0.68, 0.68), envMapIntensity: 0.86 },
      0.0,
      { name: 'Roofs_KawaraWarm' }
    ),
    kawaraBlue: makePbr(
      textures?.kawaraRoof,
      { color: 0x60728b, roughness: 0.36, metalness: 0.08, normalScale: new THREE.Vector2(0.72, 0.72), envMapIntensity: 0.96 },
      0.0,
      { name: 'Roofs_KawaraBlue' }
    ),
    ridgeTile: collector.registerMat(
      gi(
        new THREE.MeshStandardMaterial({
          color: 0x2f353d,
          roughness: 0.28,
          metalness: 0.12,
          envMapIntensity: 1.3,
        }),
        0.0
      ),
      { name: 'Roofs_RidgeCaps' }
    ),

    // Rain gutters (雨樋), downspouts (竪樋), metal railings & storm shutter boxes
    gutterPipe: collector.registerMat(
      gi(
        new THREE.MeshStandardMaterial({
          color: 0x262528,
          roughness: 0.36,
          metalness: 0.28,
        }),
        0.32
      ),
      { name: 'Metal_GuttersAndPipes' }
    ),
    windowFrameBronze: collector.registerMat(
      gi(
        new THREE.MeshStandardMaterial({
          color: 0x3b3430,
          roughness: 0.42,
          metalness: 0.56,
        }),
        0.0
      ),
      { name: 'Windows_BronzeFrames' }
    ),
    windowFrameMetal: collector.registerMat(
      gi(
        new THREE.MeshStandardMaterial({
          color: 0x5d6268,
          roughness: 0.38,
          metalness: 0.62,
        }),
        0.0
      ),
      { name: 'Windows_MetalSashes' }
    ),
    shutterBox: collector.registerMat(
      gi(
        new THREE.MeshStandardMaterial({
          color: 0x454a50,
          roughness: 0.52,
          metalness: 0.38,
        }),
        0.12
      ),
      { name: 'Windows_ShutterBoxes' }
    ),
    metalFenceRail: collector.registerMat(
      gi(
        new THREE.MeshStandardMaterial({
          color: 0x2f343a,
          roughness: 0.45,
          metalness: 0.55,
        }),
        0.25
      ),
      { name: 'Fences_MetalRails' }
    ),
    laundryPole: collector.registerMat(
      gi(
        new THREE.MeshStandardMaterial({
          color: 0x9aa2aa,
          roughness: 0.28,
          metalness: 0.8,
        }),
        0.0
      ),
      { castShadow: false, receiveShadow: false, name: 'Balcony_LaundryPoles' }
    ),

    // Mailboxes (weathered classic Japanese residential colors)
    mailboxRed: collector.registerMat(
      gi(new THREE.MeshStandardMaterial({ color: 0x562d2a, roughness: 0.58, metalness: 0.35 }), 0.2),
      { name: 'Mailboxes_Red' }
    ),
    mailboxSteel: collector.registerMat(
      gi(new THREE.MeshStandardMaterial({ color: 0x6b7278, roughness: 0.42, metalness: 0.58 }), 0.2),
      { name: 'Mailboxes_Steel' }
    ),
    mailboxNavy: collector.registerMat(
      gi(new THREE.MeshStandardMaterial({ color: 0x2d3e52, roughness: 0.46, metalness: 0.45 }), 0.2),
      { name: 'Mailboxes_Navy' }
    ),

    // Windows & Glowing Emissive Shoji / Frosted Doors / Porch Lamps
    windowDark: collector.registerMat(
      new THREE.MeshStandardMaterial({
        color: 0xb3bfcb,
        map: texOf(textures?.windows?.windowDark),
        roughness: 0.15,
        metalness: 0.14,
        envMapIntensity: 0.92,
      }),
      { castShadow: false, receiveShadow: false, name: 'Windows_DarkGlass' }
    ),
    shojiLitA: collector.registerMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd7a4,
        map: texOf(textures?.windows?.shojiLit),
        emissive: new THREE.Color(0xffe9c7),
        emissiveMap: texOf(textures?.windows?.shojiLit),
        emissiveIntensity: 1.62,
        roughness: 0.45,
        metalness: 0.0,
      }),
      { castShadow: false, receiveShadow: false, name: 'Windows_ShojiLitWarm' }
    ),
    curtainLit: collector.registerMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd092,
        map: curtainMap,
        emissive: new THREE.Color(0xffcda5),
        emissiveMap: curtainMap,
        emissiveIntensity: 1.1,
        roughness: 0.45,
        metalness: 0.0,
      }),
      { castShadow: false, receiveShadow: false, name: 'Windows_CurtainsAmber' }
    ),
    frostedDoorLit: collector.registerMat(
      new THREE.MeshStandardMaterial({
        color: 0xffdfb4,
        map: doorAtlas,
        emissive: new THREE.Color(0xffdfb7),
        emissiveMap: doorAtlas,
        emissiveIntensity: 1.18,
        roughness: 0.35,
        metalness: 0.0,
      }),
      { castShadow: false, receiveShadow: false, name: 'Doors_FrostedLit' }
    ),
    frostedDoorDark: collector.registerMat(
      new THREE.MeshStandardMaterial({
        color: 0x454f58,
        map: texOf(textures?.windows?.frostedDoorLit),
        roughness: 0.22,
        metalness: 0.08,
        envMapIntensity: 1.2,
      }),
      { castShadow: false, receiveShadow: false, name: 'Doors_FrostedDark' }
    ),
    porchLampGlow: collector.registerMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff3dc,
        emissive: new THREE.Color(0xffb458),
        emissiveIntensity: 3.85,
        roughness: 0.12,
        metalness: 0.0,
      }),
      { castShadow: false, receiveShadow: false, name: 'Lamps_PorchGlow' }
    ),
  };

  mats.bakeFacade = createFacadeBake(mats);
  return mats;
}

/**
 * Adds a richly detailed kawara roof (gable_parallel, gable_perp, or hip)
 * with soffits, exposed rafters, ridge caps, onigawara end tiles, and front rain gutter.
 */
function addMainRoof(collector, mats, houseMatrix, {
  w,
  d,
  zFront,
  yBase,
  roofStyle,
  wallMat,
  roofMat,
  rng,
}) {
  const eaveF = 0.39 + rng() * 0.35;
  const eaveB = 0.44;
  const eaveS = 0.36 + rng() * 0.07;

  const xL = -w * 0.5 - eaveS;
  const xR = w * 0.5 + eaveS;
  const zF = zFront + eaveF;
  const zB = zFront - d - eaveB;
  const zMid = (zF + zB) * 0.5;
  const rise = 1.85 + rng() * 0.55;
  const yEave = yBase - 0.08;
  const yRidge = yBase + rise;
  // Each texture repeat contains eight interlocking tiles.
  const tileU = 2.12;
  const tileV = 1.92;

  // Solid FULL-FOOTPRINT wooden soffit underside (closes front, side, and rear overhangs completely — zero sky/grid leaks!)
  const soffitDepth = eaveF + 0.24;
  collector.addBox(
    mats.eaveSoffit,
    houseMatrix,
    0,
    yEave + 0.015,
    zMid,
    xR - xL,
    0.103,
    zF - zB,
    1.8,
    1.8
  );

  const rafterCount = Math.max(8, Math.floor((xR - xL) / 0.48));
  for (let i = 0; i <= rafterCount; i++) {
    const rx = xL + 0.14 + ((xR - xL - 0.28) * i) / rafterCount;
    collector.addBox(
      mats.rafter,
      houseMatrix,
      rx,
      yEave - 0.061,
      zF - soffitDepth * 0.48,
      0.063,
      0.066,
      soffitDepth * 0.88,
      1.0,
      1.0
    );
  }

  // Front fascia trim board (鼻隠し) + dark ceramic eave-tile nose bar (軒先瓦)
  collector.addBox(
    mats.woodTrimUpper,
    houseMatrix,
    0,
    yEave + 0.015,
    zF + 0.01,
    xR - xL + 0.04,
    0.12,
    0.05,
    2.0,
    0.4
  );
  collector.addBox(
    mats.ridgeTile,
    houseMatrix,
    0,
    yEave + 0.085,
    zF + 0.015,
    xR - xL + 0.06,
    0.065,
    0.075,
    2.0,
    0.4
  );

  // Horizontal front eave rain gutter (雨樋)
  collector.addCylinder(
    mats.gutterPipe,
    houseMatrix,
    0,
    yEave - 0.025,
    zF + 0.065,
    0.042,
    0.042,
    xR - xL + 0.06,
    7,
    0,
    0,
    Math.PI * 0.5
  );

  if (roofStyle === 'gable_parallel') {
    const halfSpan = (zF - zB) * 0.5;
    const slopeLen = Math.hypot(halfSpan, yRidge - yEave);
    const totalW = xR - xL;

    // Front tiled slope (+Y, +Z outward)
    const f0 = new THREE.Vector3(xL, yEave + 0.06, zF);
    const f1 = new THREE.Vector3(xR, yEave + 0.06, zF);
    const f2 = new THREE.Vector3(xR, yRidge, zMid);
    const f3 = new THREE.Vector3(xL, yRidge, zMid);
    collector.pushGeo(
      roofMat,
      makeQuadGeo(f0, f1, f2, f3, [0, 0], [totalW / tileU, 0], [totalW / tileU, slopeLen / tileV], [0, slopeLen / tileV]),
      houseMatrix
    );

    // Back tiled slope (+Y, -Z outward)
    const b0 = new THREE.Vector3(xR, yEave + 0.06, zB);
    const b1 = new THREE.Vector3(xL, yEave + 0.06, zB);
    const b2 = new THREE.Vector3(xL, yRidge, zMid);
    const b3 = new THREE.Vector3(xR, yRidge, zMid);
    collector.pushGeo(
      roofMat,
      makeQuadGeo(b0, b1, b2, b3, [0, 0], [totalW / tileU, 0], [totalW / tileU, slopeLen / tileV], [0, slopeLen / tileV]),
      houseMatrix
    );

    // Keep the backing inside the roof to avoid coplanar timber/tile flicker.
    for (const [a, b, c, d] of [[f1, f0, f3, f2], [b1, b0, b3, b2]]) {
      const deck = makeQuadGeo(a, b, c, d, [0, 0], [4, 0], [4, 3], [0, 3]);
      collector.pushGeo(mats.eaveSoffit, deck.translate(0, -0.046, 0), houseMatrix);
    }

    // Solid gable end triangular walls at x = ±w/2 kissing ridge zMid cleanly
    const wxR = w * 0.5;
    const wxL = -w * 0.5;
    const wzF = zF;
    const wzB = zB;
    const wallRiseY = yRidge;

    // Right gable triangle (+X outward): (zF, yBase), (zB, yBase), (zMid, wallRiseY)
    collector.pushGeo(
      wallMat,
      makeTriGeo(
        new THREE.Vector3(wxR, yBase - 0.06, wzF),
        new THREE.Vector3(wxR, yBase - 0.06, wzB),
        new THREE.Vector3(wxR, wallRiseY, zMid),
        [0, 0], [d / 2.2, 0], [d / 4.4, rise / 2.2]
      ),
      houseMatrix
    );
    // Left gable triangle (-X outward)
    collector.pushGeo(
      wallMat,
      makeTriGeo(
        new THREE.Vector3(wxL, yBase - 0.06, wzB),
        new THREE.Vector3(wxL, yBase - 0.06, wzF),
        new THREE.Vector3(wxL, wallRiseY, zMid),
        [0, 0], [d / 2.2, 0], [d / 4.4, rise / 2.2]
      ),
      houseMatrix
    );

    // Bargeboards (破風板) on left & right gables
    collector.addBeamBetween(mats.woodTrimUpper, houseMatrix, f0, f3, 0.08, 0.15);
    collector.addBeamBetween(mats.woodTrimUpper, houseMatrix, b1, b2, 0.08, 0.15);
    collector.addBeamBetween(mats.woodTrimUpper, houseMatrix, f1, f2, 0.08, 0.15);
    collector.addBeamBetween(mats.woodTrimUpper, houseMatrix, b0, b3, 0.08, 0.15);

    // Thick stacked ceramic ridge beam (棟瓦) & end onigawara caps (鬼瓦)
    collector.addBox(mats.ridgeTile, houseMatrix, 0, yRidge + 0.07, zMid, totalW + 0.06, 0.18, 0.22, 1.0, 1.0);
    collector.addBox(mats.ridgeTile, houseMatrix, 0, yRidge + 0.18, zMid, totalW + 0.02, 0.10, 0.14, 1.0, 1.0);
    collector.addBox(mats.ridgeTile, houseMatrix, xL - 0.04, yRidge + 0.16, zMid, 0.12, 0.34, 0.28, 0.5, 0.5);
    collector.addBox(mats.ridgeTile, houseMatrix, xR + 0.04, yRidge + 0.16, zMid, 0.12, 0.34, 0.28, 0.5, 0.5);

  } else if (roofStyle === 'gable_perp') {
    // Gable ridge runs front-to-back (local Z) — classic street-facing triangular pediment!
    const halfW = (xR - xL) * 0.5;
    const slopeLen = Math.hypot(halfW, yRidge - yEave);
    const totalD = zF - zB;

    // Right slope (+X, +Y outward)
    const r0 = new THREE.Vector3(xR, yEave + 0.06, zF);
    const r1 = new THREE.Vector3(xR, yEave + 0.06, zB);
    const r2 = new THREE.Vector3(0, yRidge, zB);
    const r3 = new THREE.Vector3(0, yRidge, zF);
    collector.pushGeo(
      roofMat,
      makeQuadGeo(r0, r1, r2, r3, [0, 0], [totalD / tileU, 0], [totalD / tileU, slopeLen / tileV], [0, slopeLen / tileV]),
      houseMatrix
    );
    // Left slope (-X, +Y outward)
    const l0 = new THREE.Vector3(xL, yEave + 0.06, zB);
    const l1 = new THREE.Vector3(xL, yEave + 0.06, zF);
    const l2 = new THREE.Vector3(0, yRidge, zF);
    const l3 = new THREE.Vector3(0, yRidge, zB);
    collector.pushGeo(
      roofMat,
      makeQuadGeo(l0, l1, l2, l3, [0, 0], [totalD / tileU, 0], [totalD / tileU, slopeLen / tileV], [0, slopeLen / tileV]),
      houseMatrix
    );
    // Underside soffit planes
    for (const [a, b, c, d] of [[r1, r0, r3, r2], [l1, l0, l3, l2]]) {
      const deck = makeQuadGeo(a, b, c, d, [0, 0], [4, 0], [4, 3], [0, 3]);
      collector.pushGeo(mats.eaveSoffit, deck.translate(0, -0.046, 0), houseMatrix);
    }

    // Street-facing front triangular gable wall (+Z outward) & back gable wall (-Z)
    const wx = xR;
    const gablePeakY = yRidge;
    collector.pushGeo(
      wallMat,
      makeTriGeo(
        new THREE.Vector3(-wx, yBase - 0.04, zFront),
        new THREE.Vector3(wx, yBase - 0.04, zFront),
        new THREE.Vector3(0, gablePeakY, zFront),
        [0, 0], [w / 2.2, 0], [w / 4.4, rise / 2.2]
      ),
      houseMatrix
    );
    collector.pushGeo(
      wallMat,
      makeTriGeo(
        new THREE.Vector3(wx, yBase - 0.04, zFront - d),
        new THREE.Vector3(-wx, yBase - 0.04, zFront - d),
        new THREE.Vector3(0, gablePeakY, zFront - d),
        [0, 0], [w / 2.2, 0], [w / 4.4, rise / 2.2]
      ),
      houseMatrix
    );

    // Prominent dark bargeboards (破風板) & gable decorative louvers facing the alley
    collector.addBeamBetween(mats.woodTrimUpper, houseMatrix, l1, l2, 0.10, 0.18);
    collector.addBeamBetween(mats.woodTrimUpper, houseMatrix, r0, r3, 0.10, 0.18);
    collector.addBox(mats.woodTrimUpper, houseMatrix, 0, yBase + 0.02, zFront + 0.05, w + 0.12, 0.10, 0.10, 2.0, 0.5);
    // Small attic louver vent in the front gable triangle
    collector.addBox(mats.woodTrimUpper, houseMatrix, 0, yBase + rise * 0.45, zFront + 0.03, 0.72, 0.42, 0.06, 1.0, 1.0);
    collector.addBox(mats.shutterBox, houseMatrix, 0, yBase + rise * 0.45, zFront + 0.045, 0.58, 0.30, 0.04, 1.0, 1.0);
    for (let i = -2; i <= 2; i++) {
      collector.addRotatedBox(mats.woodTrimUpper, houseMatrix, 0, yBase + rise * 0.45 + i * 0.061,
        zFront + 0.088, 0.60, 0.021, 0.071, 0.48, 0, 0);
    }

    // Front-to-back ceramic ridge & street-facing onigawara crest tile
    collector.addBox(mats.ridgeTile, houseMatrix, 0, yRidge + 0.07, zMid, 0.22, 0.18, totalD + 0.06, 1.0, 1.0);
    collector.addBox(mats.ridgeTile, houseMatrix, 0, yRidge + 0.18, zF + 0.03, 0.28, 0.36, 0.14, 0.5, 0.5);

  } else {
    // 'hip' (寄棟): 4 sloped tiled planes meeting at central ridge
    const ridgeHalfX = Math.max(0.6, (xR - xL) * 0.5 - (zF - zB) * 0.38);
    const halfZ = (zF - zB) * 0.5;
    const frontSlopeLen = Math.hypot(halfZ, yRidge - yEave);
    const sideSlopeLen = Math.hypot((xR - xL) * 0.5 - ridgeHalfX, yRidge - yEave);

    const cFL = new THREE.Vector3(xL, yEave + 0.06, zF);
    const cFR = new THREE.Vector3(xR, yEave + 0.06, zF);
    const cBR = new THREE.Vector3(xR, yEave + 0.06, zB);
    const cBL = new THREE.Vector3(xL, yEave + 0.06, zB);
    const rL = new THREE.Vector3(-ridgeHalfX, yRidge, zMid);
    const rR = new THREE.Vector3(ridgeHalfX, yRidge, zMid);

    // Front trapezoid (+Y, +Z outward) — world-X UVs keep tile courses parallel!
    collector.pushGeo(
      roofMat,
      makeQuadGeo(
        cFL, cFR, rR, rL,
        [(xL - xL) / tileU, 0],
        [(xR - xL) / tileU, 0],
        [(ridgeHalfX - xL) / tileU, frontSlopeLen / tileV],
        [(-ridgeHalfX - xL) / tileU, frontSlopeLen / tileV]
      ),
      houseMatrix
    );
    // Back trapezoid (+Y, -Z outward)
    collector.pushGeo(
      roofMat,
      makeQuadGeo(
        cBR, cBL, rL, rR,
        [0, 0],
        [(xR - xL) / tileU, 0],
        [(xR + ridgeHalfX) / tileU, frontSlopeLen / tileV],
        [(xR - ridgeHalfX) / tileU, frontSlopeLen / tileV]
      ),
      houseMatrix
    );
    // Right hip triangle (+X, +Y outward)
    collector.pushGeo(
      roofMat,
      makeTriGeo(
        cFR, cBR, rR,
        [0, 0],
        [(zF - zB) / tileU, 0],
        [((zF - zB) * 0.5) / tileU, sideSlopeLen / tileV]
      ),
      houseMatrix
    );
    // Left hip triangle (-X, +Y outward)
    collector.pushGeo(
      roofMat,
      makeTriGeo(
        cBL, cFL, rL,
        [0, 0],
        [(zF - zB) / tileU, 0],
        [((zF - zB) * 0.5) / tileU, sideSlopeLen / tileV]
      ),
      houseMatrix
    );

    // Main horizontal ceramic ridge beam + 4 diagonal ceramic hip ridges (隅棟) & corner caps
    collector.addBox(mats.ridgeTile, houseMatrix, 0, yRidge + 0.06, zMid, ridgeHalfX * 2 + 0.16, 0.17, 0.21, 1.0, 1.0);
    collector.addBeamBetween(mats.ridgeTile, houseMatrix, rL, cFL, 0.14, 0.14);
    collector.addBeamBetween(mats.ridgeTile, houseMatrix, rR, cFR, 0.14, 0.14);
    collector.addBeamBetween(mats.ridgeTile, houseMatrix, rL, cBL, 0.14, 0.14);
    collector.addBeamBetween(mats.ridgeTile, houseMatrix, rR, cBR, 0.14, 0.14);

    // Ornamental end/corner tiles (鬼瓦)
    collector.addBox(mats.ridgeTile, houseMatrix, -ridgeHalfX - 0.03, yRidge + 0.14, zMid, 0.12, 0.28, 0.24, 0.5, 0.5);
    collector.addBox(mats.ridgeTile, houseMatrix, ridgeHalfX + 0.03, yRidge + 0.14, zMid, 0.12, 0.28, 0.24, 0.5, 0.5);
    collector.addBox(mats.ridgeTile, houseMatrix, xL + 0.06, yEave + 0.14, zF - 0.04, 0.16, 0.18, 0.16, 0.5, 0.5);
    collector.addBox(mats.ridgeTile, houseMatrix, xR - 0.06, yEave + 0.14, zF - 0.04, 0.16, 0.18, 0.16, 0.5, 0.5);
  }

  // Authentic Japanese rooftop Yagi UHF/VHF TV antenna (八木アンテナ) on ~40% of houses
  if (rng() < 0.44) {
    const ax = (rng() - 0.5) * Math.max(0.8, w * 0.45);
    const az = zMid + (zF - zMid) * 0.28;
    const mastH = 1.45 + rng() * 0.55;
    // Sample the actual roof facets, including the two triangular hip slopes.
    // The mast is away from the ridge and each tripod foot has a different y.
    const roofAt = (x, z) => {
      const hipHalf = Math.max(0.6, xR - (zF - zB) * 0.38);
      const along = Math.abs(z - zMid) / (zF - zMid);
      const across = (Math.abs(x) - hipHalf) / (xR - hipHalf);
      const t = roofStyle === 'gable_perp' ? Math.abs(x) / xR :
        roofStyle === 'hip' ? Math.max(along, across) : along;
      return THREE.MathUtils.lerp(yRidge, yEave + 0.06, t) - 0.025;
    };
    const mastBaseY = roofAt(ax, az);
    const mastTopY = mastBaseY + mastH;
    // Vertical galvanized steel mast + tripod legs
    collector.addCylinder(mats.laundryPole, houseMatrix, ax, mastBaseY + mastH * 0.5, az, 0.015, 0.018, mastH, 6);
    for (const [dx, dz] of [[-0.35, 0.25], [0.35, 0.25], [0, -0.35]]) {
      const foot = new THREE.Vector3(ax + dx, roofAt(ax + dx, az + dz), az + dz);
      collector.addBeamBetween(mats.laundryPole, houseMatrix, foot, new THREE.Vector3(ax, mastBaseY + 0.48, az), 0.018, 0.018);
    }
    // Upper UHF Yagi boom + director/reflector elements
    const boomY = mastTopY - 0.16;
    const boomLen = 1.12;
    collector.addBox(mats.laundryPole, houseMatrix, ax, boomY, az, 0.018, 0.018, boomLen, 0.5, 0.5);
    const elCount = 7;
    for (let e = 0; e < elCount; e++) {
      const ez = az - boomLen * 0.48 + (boomLen * 0.96 * e) / (elCount - 1);
      const elW = e === 0 ? 0.58 : (0.48 - e * 0.032);
      collector.addBox(mats.laundryPole, houseMatrix, ax, boomY, ez, elW, 0.012, 0.012, 0.5, 0.5);
    }
    // Lower wider VHF dipole bar
    collector.addBox(mats.laundryPole, houseMatrix, ax, boomY - 0.36, az, 0.92, 0.014, 0.014, 0.5, 0.5);
  }

  return { zEaveFront: zF, yEave, xL, xR };
}

/**
 * Adds a pitched 1st-floor tiled lean-to roof (下屋 / 庇) with underside soffit, rafters & gutter.
 */
function addLeanToRoof(collector, mats, houseMatrix, {
  xMin, xMax, zWall, zOverhang, yTop, yDrop, roofMat, withGutter = true,
}) {
  const w = xMax - xMin;
  const run = zOverhang - zWall;
  const slopeLen = Math.hypot(run, yDrop);
  const yLow = yTop - yDrop;
  const cx = (xMin + xMax) * 0.5;
  const pitch = Math.atan2(yDrop, run);

  // Solid sloped timber roof deck (completely opaque from above AND below — zero see-through gaps!)
  collector.addRotatedBox(
    mats.eaveSoffit,
    houseMatrix,
    cx,
    (yLow + yTop) * 0.5 + 0.005,
    (zWall + zOverhang) * 0.5,
    w,
    0.072,
    slopeLen + 0.04,
    pitch,
    0,
    0,
    1.6,
    1.4
  );

  // Top kawara tiled surface proud of solid roof deck
  const v0 = new THREE.Vector3(xMin, yLow + 0.052, zOverhang);
  const v1 = new THREE.Vector3(xMax, yLow + 0.052, zOverhang);
  const v2 = new THREE.Vector3(xMax, yTop + 0.052, zWall - 0.04);
  const v3 = new THREE.Vector3(xMin, yTop + 0.052, zWall - 0.04);

  collector.pushGeo(
    roofMat,
    makeQuadGeo(v0, v1, v2, v3, [0, 0], [w / 2.12, 0], [w / 2.12, slopeLen / 1.92], [0, slopeLen / 1.92]),
    houseMatrix
  );

  // Front fascia board & dark ceramic eave edge tile (軒先瓦)
  collector.addBox(mats.woodTrimUpper, houseMatrix, cx, yLow + 0.005, zOverhang + 0.012, w + 0.04, 0.095, 0.042, 1.5, 0.4);
  collector.addBox(mats.ridgeTile, houseMatrix, cx, yLow + 0.068, zOverhang + 0.016, w + 0.05, 0.052, 0.062, 1.5, 0.4);
  // Flashing strip against upper wall
  collector.addBox(mats.gutterPipe, houseMatrix, cx, yTop + 0.068, zWall + 0.015, w + 0.02, 0.09, 0.04, 1.5, 0.4);

  // Subtle exposed wooden rafters nested cleanly beneath the solid soffit deck
  const rCount = Math.max(3, Math.floor(w / 0.48));
  for (let i = 0; i <= rCount; i++) {
    const rx = xMin + 0.12 + ((w - 0.24) * i) / rCount;
    collector.addRotatedBox(
      mats.rafter,
      houseMatrix,
      rx,
      (yLow + yTop) * 0.5 - 0.036,
      (zWall + zOverhang) * 0.5,
      0.040,
      0.038,
      slopeLen * 0.94,
      pitch,
      0,
      0,
      1.0,
      1.0
    );
  }

  if (withGutter) {
    collector.addCylinder(
      mats.gutterPipe,
      houseMatrix,
      cx,
      yLow - 0.022,
      zOverhang + 0.055,
      0.034,
      0.034,
      w + 0.04,
      6,
      0,
      0,
      Math.PI * 0.5
    );
  }
}

/**
 * Adds a recessed framed Japanese window with sill, mullions, optional privacy lattice (縦格子)
 * and side storm shutter pocket box (雨戸戸袋).
 */
function addWindow(collector, mats, houseMatrix, {
  cx, cy, zWall, w, h,
  isLit, warmVariant,
  hasLattice = false,
  hasShutterBox = false,
  shutterSide = 1,
  useBronzeFrame = true,
}) {
  const frameMat = useBronzeFrame ? mats.windowFrameBronze : mats.windowFrameMetal;
  const glassMat = isLit ? (warmVariant ? mats.curtainLit : mats.shojiLitA) : mats.windowDark;

  // Recessed dark/lit glazing plane pushed slightly proud of wall face inside outer casing (exact 1:1 UV)
  const glass = new THREE.PlaneGeometry(w - 0.08, h - 0.08);
  collector.pushGeo(glassMat, glass.translate(cx, cy, zWall + 0.028), houseMatrix);

  // Outer 3D window frame (top, bottom, left, right) projecting 0.065m from wall
  const ft = 0.055;
  const fd = 0.085;
  collector.addBox(frameMat, houseMatrix, cx, cy + h * 0.5 - ft * 0.5, zWall + 0.035, w + 0.04, ft, fd, 1.0, 1.0);
  collector.addBox(frameMat, houseMatrix, cx, cy - h * 0.5 + ft * 0.5, zWall + 0.045, w + 0.09, ft * 1.15, fd + 0.04, 1.0, 1.0); // rain sill
  collector.addBox(frameMat, houseMatrix, cx - w * 0.5 + ft * 0.5, cy, zWall + 0.035, ft, h, fd, 1.0, 1.0);
  collector.addBox(frameMat, houseMatrix, cx + w * 0.5 - ft * 0.5, cy, zWall + 0.035, ft, h, fd, 1.0, 1.0);

  // Center sliding sash meeting rail & transom bar
  collector.addBox(frameMat, houseMatrix, cx, cy, zWall + 0.038, 0.036, h - ft * 1.6, 0.038, 1.0, 1.0);
  if (h > 1.25) {
    collector.addBox(frameMat, houseMatrix, cx, cy + h * 0.14, zWall + 0.038, w - ft * 1.6, 0.028, 0.035, 1.0, 1.0);
  }

  // Traditional vertical dark-wood privacy lattice (縦格子)
  if (hasLattice) {
    const slatCount = Math.max(6, Math.round(w / 0.12));
    for (let i = 0; i <= slatCount; i++) {
      const sx = cx - w * 0.46 + (w * 0.92 * i) / slatCount;
      collector.addBox(mats.woodTrimUpper, houseMatrix, sx, cy, zWall + 0.088, 0.026, h + 0.02, 0.032, 0.5, 1.0);
    }
    collector.addBox(mats.woodTrimUpper, houseMatrix, cx, cy + h * 0.36, zWall + 0.072, w + 0.02, 0.032, 0.04, 1.0, 0.5);
    collector.addBox(mats.woodTrimUpper, houseMatrix, cx, cy - h * 0.36, zWall + 0.072, w + 0.02, 0.032, 0.04, 1.0, 0.5);
  }

  // Storm shutter pocket box (雨戸戸袋) mounted beside the window
  if (hasShutterBox) {
    const boxW = Math.min(0.68, w * 0.46);
    const bx = cx + shutterSide * (w * 0.5 + boxW * 0.5 + 0.02);
    collector.addBox(mats.shutterBox, houseMatrix, bx, cy, zWall + 0.065, boxW, h + 0.06, 0.12, 1.0, 1.0);
    collector.addBox(frameMat, houseMatrix, bx, cy + h * 0.5 + 0.04, zWall + 0.075, boxW + 0.04, 0.04, 0.14, 1.0, 1.0);
    // Rolled hems on the metal shutter. On a few upper rooms, one
    // panel is still drawn across one half of the window after the rain.
    const panel = !hasLattice && !isLit && cy > 3 && cx < 0.0;
    const pw = panel ? w * 0.51 : boxW - 0.045;
    const px = panel ? cx + shutterSide * w * 0.24 : bx;
    const pz = zWall + (panel ? 0.115 : 0.13);
    if (panel) collector.addBox(mats.shutterBox, houseMatrix, px, cy, pz - 0.025, pw, h, 0.046);
    const hems = Math.round(h / 0.13);
    for (let r = 0; r < hems; r++) {
      collector.addBox(frameMat, houseMatrix, px, cy + h * ((r + 0.5) / hems - 0.5), pz, pw, 0.011, 0.015);
    }
  }
}

// Slim galvanized drip hood and its two folded brackets. Some households
// have a roll-up reed sunshade tied to the leading edge.
function addWindowHood(collector, mats, transform, {cx, cy, zWall, w, h}, shade) {
  const y = cy + h * 0.5 + 0.16;
  const z = zWall + 0.34;
  collector.addRotatedBox(mats.shutterBox, transform, cx, y, zWall + 0.16,
    w + 0.21, 0.045, 0.37, 0.22, 0, 0);
  collector.addBox(mats.gutterPipe, transform, cx, y - 0.046, z, w + 0.22, 0.055, 0.03);
  for (const s of [-1, 1]) {
    const x = cx + s * (w * 0.5 + 0.055);
    collector.addBeamBetween(mats.gutterPipe, transform, new THREE.Vector3(x, y - 0.29, zWall),
      new THREE.Vector3(x, y - 0.043, z - 0.055), 0.022, 0.028);
  }
  if (!shade) return;
  const x = cx + w * 0.25;
  const bottom = y - 0.09 - h * 0.73;
  const width = w * 0.50;
  const height = y - bottom - 0.06;
  // Horizontal reed grain from a rotated strip of cedar.
  collector.addRotatedBox(mats.wood_fence, transform, x, bottom + height * 0.5, z,
    height, width, 0.012, 0, 0, Math.PI / 2, 0.15, 0.70);
  collector.addCylinder(mats.wood_fence, transform, x, bottom, z, 0.040, 0.040, width + 0.02, 8, 0, 0, Math.PI / 2);
  for (const side of [-1, 1]) {
    collector.addBox(mats.rafter, transform, x + width * 0.37 * side, bottom + height * 0.48,
      z + 0.01, 0.009, height + 0.08, 0.012);
  }
}

/** Narrow 2nd-floor projecting balcony (ベランダ) with railing and laundry pole. */
function addBalcony(collector, mats, houseMatrix, { cx, yFloor, zWall, w }) {
  const depth = 0.68;
  const railH = 0.96;
  const zOuter = zWall + depth;

  // Floor slab & cantilever support beams
  collector.addBox(mats.copingStone, houseMatrix, cx, yFloor - 0.05, zWall + depth * 0.5, w, 0.11, depth, 1.5, 1.5);
  collector.addBox(mats.woodTrimUpper, houseMatrix, cx - w * 0.42, yFloor - 0.15, zWall + depth * 0.42, 0.08, 0.12, depth * 0.85, 1.0, 1.0);
  collector.addBox(mats.woodTrimUpper, houseMatrix, cx + w * 0.42, yFloor - 0.15, zWall + depth * 0.42, 0.08, 0.12, depth * 0.85, 1.0, 1.0);

  // Top & bottom metal railing bars (front + 2 sides)
  collector.addBox(mats.metalFenceRail, houseMatrix, cx, yFloor + railH, zOuter - 0.025, w, 0.045, 0.05, 1.0, 1.0);
  collector.addBox(mats.metalFenceRail, houseMatrix, cx, yFloor + 0.12, zOuter - 0.025, w, 0.032, 0.035, 1.0, 1.0);
  collector.addBox(mats.metalFenceRail, houseMatrix, cx - w * 0.5 + 0.025, yFloor + railH, zWall + depth * 0.5, 0.045, 0.045, depth, 1.0, 1.0);
  collector.addBox(mats.metalFenceRail, houseMatrix, cx + w * 0.5 - 0.025, yFloor + railH, zWall + depth * 0.5, 0.045, 0.045, depth, 1.0, 1.0);

  // Vertical balustrade slats
  const slatCount = Math.max(10, Math.floor(w / 0.15));
  for (let i = 0; i <= slatCount; i++) {
    const sx = cx - w * 0.5 + 0.04 + ((w - 0.08) * i) / slatCount;
    collector.addBox(mats.metalFenceRail, houseMatrix, sx, yFloor + railH * 0.5 + 0.04, zOuter - 0.025, 0.022, railH - 0.08, 0.022, 1.0, 1.0);
  }
  // Side posts
  for (const sSide of [-1, 1]) {
    const px = cx + sSide * (w * 0.5 - 0.025);
    collector.addBox(mats.metalFenceRail, houseMatrix, px, yFloor + railH * 0.5, zWall + depth * 0.35, 0.028, railH, 0.028, 1.0, 1.0);
    collector.addBox(mats.metalFenceRail, houseMatrix, px, yFloor + railH * 0.5, zWall + depth * 0.68, 0.028, railH, 0.028, 1.0, 1.0);
  }

  // Authentic Japanese metallic laundry pole (物干し竿) on brackets
  const poleY = yFloor + railH + 0.34;
  collector.addCylinder(mats.laundryPole, houseMatrix, cx, poleY, zOuter - 0.14, 0.016, 0.016, w * 0.96, 6, 0, 0, Math.PI * 0.5);
  for (const side of [-1, 1]) {
    const postX = cx + side * w * 0.38;
    collector.addBox(mats.metalFenceRail, houseMatrix, postX, yFloor + railH + 0.16, zOuter - 0.028, 0.028, 0.38, 0.028);
    collector.addBox(mats.metalFenceRail, houseMatrix, postX, poleY - 0.016, zOuter - 0.10, 0.03, 0.026, 0.17);
  }
  // A few empty hangers pushed to the side after bringing in the laundry.
  // Use a separate deterministic pattern so lot generation stays identical.
  const side = cx < 0 ? 1 : -1;
  for (let i = 0; i < (side > 0 ? 3 : 2); i++) {
    const x = cx + side * (w * .29 - i * .135), z = zOuter - .14;
    const angle = side * (.66 + i * .24);
    const arm = (dx, dy) => new THREE.Vector3(x + dx * Math.cos(angle), poleY + dy, z + dx * Math.sin(angle));
    const frame = [arm(-.024,-.011), arm(-.024,.029), arm(.023,.029), arm(.023,-.015),
      arm(0,-.081), arm(.193,-.159), arm(-.193,-.159), arm(0,-.081)];
    for (let j = 1; j < frame.length; j++) {
      collector.addBeamBetween(i === 1 ? mats.laundryPole : mats.metalFenceRail, houseMatrix,
        frame[j - 1], frame[j], .009, .009);
    }
  }
}

/**
 * Adds a recessed front entrance (玄関) with concrete threshold step, sliding frosted-glass
 * door, cantilevered wooden/tiled entrance canopy, and optional glowing frosted cube porch lamp.
 */
function addFrontEntrance(collector, mats, houseMatrix, {
  doorX, zWall, roofMat, isLit, hasPorchLight, warmLights, readingPorch = false,
}) {
  const doorW = 1.38;
  const doorH = 2.08;
  const stepY = 0.16;

  // Grounded damp concrete threshold step slab
  collector.addBox(mats.foundationConcrete, houseMatrix, doorX, stepY * 0.5 - 0.02, zWall + 0.28, doorW + 0.42, stepY + 0.04, 0.58, 1.2, 1.2);
  // Model the jambs individually. A solid surround would fully mask the glass.
  const midY = stepY + doorH * 0.5;
  for (const side of [-1, 1]) {
    collector.addBox(mats.woodTrimUpper, houseMatrix, doorX + side * (doorW * 0.5 + 0.015), midY,
      zWall + 0.041, 0.095, doorH, 0.14);
  }
  collector.addBox(mats.woodTrimUpper, houseMatrix, doorX, stepY + doorH + 0.023,
    zWall + 0.045, doorW + 0.14, 0.093, 0.14);
  collector.addBox(mats.windowFrameMetal, houseMatrix, doorX, stepY + 0.018,
    zWall + 0.038, doorW, 0.046, 0.16);

  // Two-panel sliding frosted glass entrance door (格子引き戸, exact 1:1 UV)
  const doorMat = isLit ? mats.frostedDoorLit : mats.frostedDoorDark;
  const glazing = new THREE.PlaneGeometry(doorW - 0.04, doorH - 0.06);
  if (isLit) {
    const uv = glazing.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, (uv.getX(i) + (doorX > 0 ? 1 : 0)) * 0.5);
  }
  collector.pushGeo(doorMat, glazing.translate(doorX, midY, zWall + 0.052), houseMatrix);
  // Crisp vertical wooden muntins over sliding door panels
  collector.addBox(mats.windowFrameBronze, houseMatrix, doorX, stepY + doorH * 0.5, zWall + 0.068, 0.045, doorH, 0.035, 1.0, 1.0);
  for (const offset of (doorX < 0 ? [-0.46, -0.22, 0.22, 0.46] : [-0.334, 0.334])) {
    collector.addBox(mats.windowFrameBronze, houseMatrix, doorX + offset, stepY + doorH * 0.5, zWall + 0.066, 0.022, doorH - 0.1, 0.025, 1.0, 1.0);
  }
  collector.addBox(mats.windowFrameBronze, houseMatrix, doorX, stepY + 0.62, zWall + 0.068, doorW, 0.04, 0.035, 1.0, 1.0);
  // Wooden stile, two bronze sockets and a tubular sliding-door pull.
  const gripX = doorX + Math.sign(doorX || 1) * .083;
  collector.addBox(mats.woodTrimUpper, houseMatrix, gripX, midY, zWall + .079, .054, doorH, .042);
  for (const y of [.94,1.26]) {
    collector.addBox(mats.windowFrameBronze, houseMatrix, gripX, y, zWall + .132, .036, .035, .083);
  }
  collector.addCylinder(mats.laundryPole, houseMatrix, gripX, 1.10, zWall + .162, .012, .012, .34, 8);

  // Cantilevered small tiled wooden entrance canopy (玄関庇) with diagonal knee braces
  const canY = stepY + doorH + 0.15;
  const projection = readingPorch ? 1.66 : .72;
  const margin = readingPorch ? .57 : .26;
  addLeanToRoof(collector, mats, houseMatrix, {
    xMin: doorX - doorW * 0.5 - margin,
    xMax: doorX + doorW * 0.5 + margin,
    zWall,
    zOverhang: zWall + projection,
    yTop: canY + 0.13,
    yDrop: 0.13,
    roofMat,
    withGutter: readingPorch,
  });
  // Compact tucked wooden corbel brackets beneath the entrance canopy (no protruding floating diagonal bars!)
  for (const bSide of [-1, 1]) {
    const bx = doorX + bSide * (doorW * 0.5 + 0.10);
    if (readingPorch) {
      const x = doorX + bSide * 1.10;
      collector.addBox(mats.woodTrimUpper,houseMatrix,x,2.08,zWall+.061,.09,.76,.11);
      collector.addBox(mats.rafter,houseMatrix,x,2.325,zWall+.094+projection/2,.085,.114,projection+.16);
      collector.addBeamBetween(mats.woodTrimUpper,houseMatrix,
        new THREE.Vector3(x,1.78,zWall+.075),new THREE.Vector3(x,2.31,zWall+.914),.067,.081);
    }
    collector.addBox(
      mats.woodTrimUpper,
      houseMatrix,
      bx,
      canY + 0.004,
      zWall + 0.18,
      0.055,
      0.10,
      0.42,
      0.6,
      0.6
    );
  }

  // Retro frosted-cube porch wall sconce lamp (玄関灯)
  let porchWorldPos = null;
  if (hasPorchLight) {
    const lx = doorX + doorW * 0.5 + 0.24;
    const ly = stepY + doorH - 0.18;
    const lz = zWall + 0.10;
    collector.addBox(mats.windowFrameBronze, houseMatrix, lx, ly + 0.10, lz - 0.01, 0.17, 0.045, 0.16, 0.5, 0.5);
    collector.addBox(mats.windowFrameBronze, houseMatrix, lx, ly - 0.09, lz - 0.03, 0.13, 0.035, 0.10, 0.5, 0.5);
    collector.addBox(mats.porchLampGlow, houseMatrix, lx, ly, lz, 0.125, 0.155, 0.125, 0.5, 0.5);

    porchWorldPos = new THREE.Vector3(lx, ly, lz + 0.22).applyMatrix4(houseMatrix);
    warmLights.push({
      pos: porchWorldPos.clone(),
      intensity: 1.35,
      color: 0xffaa52,
      isDoor: true,
    });
  } else if (isLit) {
    const doorLightPos = new THREE.Vector3(doorX, stepY + 1.25, zWall + 0.38).applyMatrix4(houseMatrix);
    porchWorldPos = doorLightPos;
    warmLights.push({
      pos: doorLightPos.clone(),
      intensity: 0.95,
      color: 0xffb35c,
      isDoor: true,
    });
  }

  return porchWorldPos;
}

/**
 * Adds a vertical PVC downspout (竪樋) clamped to a front corner routing down to the gutter.
 */
function addDownspout(collector, mats, houseMatrix, { xCorner, zWall, yTop, zEaveFront }) {
  // Collector funnel (集水器) at eave gutter
  collector.addBox(mats.gutterPipe, houseMatrix, xCorner, yTop - 0.08, zEaveFront + 0.05, 0.11, 0.12, 0.11, 0.5, 0.5);
  // Angled elbow back to house front corner wall
  collector.addBeamBetween(
    mats.gutterPipe,
    houseMatrix,
    new THREE.Vector3(xCorner, yTop - 0.10, zEaveFront + 0.04),
    new THREE.Vector3(xCorner, yTop - 0.45, zWall + 0.055),
    0.055,
    0.055
  );
  // Vertical downspout pipe down to ground
  const pipeH = Math.max(1.0, yTop - 0.52);
  collector.addCylinder(
    mats.gutterPipe,
    houseMatrix,
    xCorner,
    0.07 + pipeH * 0.5,
    zWall + 0.055,
    0.032,
    0.032,
    pipeH,
    7
  );
  // Clamping collars every 1.4m
  for (let cy = 0.7; cy < yTop - 0.7; cy += 1.45) {
    collector.addBox(mats.gutterPipe, houseMatrix, xCorner, cy, zWall + 0.04, 0.085, 0.035, 0.085, 0.5, 0.5);
  }
  // Bottom drainage shoe angled out toward alley
  collector.addBeamBetween(
    mats.gutterPipe,
    houseMatrix,
    new THREE.Vector3(xCorner, 0.14, zWall + 0.055),
    new THREE.Vector3(xCorner, 0.05, zWall + 0.24),
    0.06,
    0.055
  );
}

/**
 * Builds a curve-following fence run along u = side * WALL_LINE between zA and zB (zA > zB).
 * Splits into short chord segments so fence walls hug the curving gutter rim with zero clipping.
 */
function addCurvedFenceRun(collector, mats, { zA, zB, side, fenceType, fenceHeight, openwork = false, rng }) {
  const totalLen = Math.abs(zA - zB);
  if (totalLen < 0.22) return;

  const segCount = Math.max(1, Math.ceil(totalLen / 2.2));
  const wallThick = 0.16;
  let along = 0;

  for (let i = 0; i < segCount; i++) {
    const t0 = i / segCount;
    const t1 = (i + 1) / segCount;
    const za = zA + (zB - zA) * t0;
    const zb = zA + (zB - zA) * t1;

    // Place inner (alley-facing) face cleanly at WALL_LINE + 0.02 so thickness extends away from gutter
    const uMid = side * (WALL_LINE + wallThick * 0.5 + 0.015);
    const p0 = alleyToWorld(za, uMid, 0, new THREE.Vector3());
    const p1 = alleyToWorld(zb, uMid, 0, new THREE.Vector3());
    const mid = new THREE.Vector3().addVectors(p0, p1).multiplyScalar(0.5);
    const segLen = p0.distanceTo(p1);
    if (segLen < 0.08) continue;

    // Compute exact local frame for this fence chord where local +Z faces alley center
    const dirAlong = side === -1
      ? new THREE.Vector3().subVectors(p1, p0).normalize()
      : new THREE.Vector3().subVectors(p0, p1).normalize();
    const faceAlley = new THREE.Vector3(-dirAlong.z, 0, dirAlong.x).normalize();
    const yaw = Math.atan2(faceAlley.x, faceAlley.z);
    const segM = new THREE.Matrix4().compose(
      mid,
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(1, 1, 1)
    );
    // Four concrete blocks per texture repeat. Keep courses continuous
    // across a change of tangent and the mossy rows down at ground level.
    const offset = (side < 0 ? along : -along - segLen) / 1.60;
    along += segLen;
    const addBlockWall = height => {
      const wallH = height + 0.06;
      const courses = Math.round(wallH / 0.20);
      collector.addBox(mats.concreteBlock, segM, 0, (height - 0.06) * 0.5, 0,
        segLen + 0.004, wallH, wallThick, 1.60, 8 * wallH / courses, offset);
    };

    if (fenceType === 'block_wood') {
      const blockH = 0.86;
      const woodH = Math.max(0.55, fenceHeight - blockH);
      // Lower mossy concrete block wall grounded to y = -0.06
      addBlockWall(blockH);
      // Coping stone cap
      collector.addBox(mats.copingStone, segM, 0, blockH + 0.028, 0, segLen + 0.04, 0.056, wallThick + 0.045, 1.2, 0.5);
      // Upper horizontal timber rails & dark corner posts
      collector.addBox(mats.woodTrimUpper, segM, 0, blockH + 0.16, -0.025, segLen, 0.045, 0.045, 1.5, 0.5);
      collector.addBox(mats.woodTrimUpper, segM, 0, blockH + woodH - 0.10, -0.025, segLen, 0.045, 0.045, 1.5, 0.5);
      collector.addBox(mats.woodTrimUpper, segM, -segLen * 0.5 + 0.035, blockH + woodH * 0.5, -0.02, 0.065, woodH, 0.065, 1.0, 1.0);

      // Individual vertical weathered wooden fence planks (板塀) with subtle gaps so dusk light peeks through!
      const plankStep = 0.145;
      const plankCount = Math.max(2, Math.floor(segLen / plankStep));
      const actualStep = segLen / plankCount;
      for (let p = 0; p < plankCount; p++) {
        const px = -segLen * 0.5 + (p + 0.5) * actualStep;
        const hVar = (rng() - 0.5) * 0.018;
        collector.addBox(
          mats.wood_fence,
          segM,
          px,
          blockH + 0.055 + (woodH + hVar) * 0.5,
          0.015,
          actualStep - 0.016,
          woodH + hVar,
          0.024,
          actualStep * 10,
          0.95,
          (p + Math.floor(za * 7)) * 0.1 + 0.005
        );
      }
      // Wooden top rain cap strip (笠木)
      collector.addBox(mats.woodTrimUpper, segM, 0, blockH + woodH + 0.075, 0.005, segLen + 0.03, 0.042, 0.085, 1.5, 0.5);

    } else if (fenceType === 'block_gate') {
      // Full height concrete block wall (ブロック塀) + coping stones + structural buttress pier
      // A row of open decorative ventilation blocks on selected properties.
      // Actual cut-outs cast shadows and show leaves or the backlit room.
      addBlockWall(fenceHeight - (openwork ? 0.21 : 0));
      if (openwork) {
        const cells = Math.max(1, Math.round(segLen / 0.4));
        const step = segLen / cells;
        const center = fenceHeight - 0.105;
        for (let j = 0; j <= cells; j++) {
          const x = -segLen / 2 + j * step;
          collector.addBox(mats.foundationConcrete, segM, x, center, 0, 0.052, 0.21, 0.15);
          if (j === cells) break;
          for (const s of [-1, 1]) {
            collector.addRotatedBox(mats.foundationConcrete, segM, x + step * (0.5 + s * 0.215),
              center, 0, 0.043, Math.hypot(step * 0.43, 0.21), 0.13, 0, 0, s * 0.20 * Math.PI);
          }
        }
      }
      collector.addBox(mats.copingStone, segM, 0, fenceHeight + 0.03, 0, segLen + 0.05, 0.06, wallThick + 0.05, 1.2, 0.5);
      // Structural concrete pier between runs
      if (i > 0) {
        collector.addBox(mats.concreteBlock, segM, side * segLen * 0.5, (fenceHeight - 0.06) * 0.5, -0.02, 0.22, fenceHeight + 0.08, wallThick + 0.06, 1.6, 1.6);
      }

    } else if (fenceType === 'low_block') {
      const blockH = Math.min(1.12, fenceHeight - 0.16);
      const railH = 0.40;
      addBlockWall(blockH);
      collector.addBox(mats.copingStone, segM, 0, blockH + 0.025, 0, segLen + 0.04, 0.05, wallThick + 0.04, 1.2, 0.5);
      // Dark tubular metal fence rails on top
      collector.addBox(mats.metalFenceRail, segM, 0, blockH + 0.08, 0, segLen, 0.026, 0.026, 1.0, 1.0);
      collector.addBox(mats.metalFenceRail, segM, 0, blockH + railH, 0, segLen, 0.032, 0.032, 1.0, 1.0);
      const barCount = Math.max(4, Math.floor(segLen / 0.14));
      for (let b = 0; b <= barCount; b++) {
        const bx = -segLen * 0.5 + (segLen * b) / barCount;
        collector.addBox(mats.metalFenceRail, segM, bx, blockH + 0.02 + railH * 0.5, 0, 0.018, railH - 0.035, 0.018, 1.0, 1.0);
      }
    }
  }
}

// All nameplates share a draw call, while preserving the lettering at full resolution.
function buildPlateAtlas(collector) {
  const cols = 4;
  const rows = Math.ceil(HOUSE_LOTS.length / cols);
  let atlas = null;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = cols * 320;
    canvas.height = rows * 160;
    const ctx = canvas.getContext('2d');
    HOUSE_LOTS.forEach((lot, i) => {
      const plate = createAddressPlateTexture(lot.address, lot.surname);
      ctx.drawImage(plate.image, (i % cols) * 320, Math.floor(i / cols) * 160);
      plate.dispose();
    });
    atlas = new THREE.CanvasTexture(canvas);
    atlas.colorSpace = THREE.SRGBColorSpace;
    atlas.anisotropy = 4;
  }
  const mat = collector.registerMat(new THREE.MeshStandardMaterial({
    map: atlas, color: atlas ? 0xffffff : 0x244c82, roughness: 0.37, metalness: 0.12,
  }), { castShadow: false, name: 'AddressPlates' });
  return (lot, postM, height) => {
    const index = HOUSE_LOTS.indexOf(lot);
    const plateGeo = new THREE.PlaneGeometry(0.24, 0.12);
    const uv = plateGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (index % cols + uv.getX(i)) / cols,
        1 - (Math.floor(index / cols) + 1 - uv.getY(i)) / rows);
    }
    collector.pushGeo(mat, plateGeo.translate(0, height, 0.14), postM);
  };
}

/** Gateposts (門柱), gate intercom, address plaque and mailbox. */
function addGatepostsAndMailbox(collector, mats, mountPlate, {
  zGate, side, lot, fenceType, rng,
}) {
  const gateHalf = 0.56;
  const postW = 0.26;
  const postH = 1.54 + rng() * 0.12;
  const uPost = side * (WALL_LINE + postW * 0.5 + 0.01);

  const zPosts = fenceType === 'open_apron'
    ? [zGate + gateHalf + 0.14] // Single signature stone/concrete pillar for open-apron houses
    : [zGate + gateHalf + 0.13, zGate - gateHalf - 0.13];

  const mailboxMats = [mats.mailboxRed, mats.mailboxSteel, mats.mailboxNavy];
  const mbMat = mailboxMats[Math.floor(rng() * mailboxMats.length)];

  zPosts.forEach((zp, idx) => {
    const pos = alleyToWorld(zp, uPost, 0, new THREE.Vector3());
    const yaw = getLotYaw(zp, side);
    const postM = new THREE.Matrix4().compose(
      pos,
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(1, 1, 1)
    );

    // Gatepost column grounded to y = -0.06
    collector.addBox(mats.concreteBlock, postM, 0, (postH - 0.06) * 0.5, 0, postW, postH + 0.06, postW, 1.6, postH + 0.06);
    // Stepped bevel stone coping cap
    collector.addBox(mats.copingStone, postM, 0, postH + 0.032, 0, postW + 0.065, 0.064, postW + 0.065, 0.6, 0.6);
    collector.addBox(mats.copingStone, postM, 0, postH + 0.078, 0, postW - 0.02, 0.035, postW - 0.02, 0.6, 0.6);

    if (idx === 0) {
      collector.addBox(mats.shutterBox, postM, 0, postH - 0.28, 0.131, 0.244, 0.124, 0.014);
      mountPlate(lot, postM, postH - 0.28);
      if (zPosts.length === 2 && lot.hasAC) {
        const y = postH - 0.51;
        collector.addBox(mats.mailboxSteel, postM, 0.01, y, 0.148, 0.11, 0.16, 0.041);
        collector.addBox(mats.gutterPipe, postM, 0.01, y + 0.032, 0.17, 0.097, 0.073, 0.009);
        collector.addBox(mats.gutterPipe, postM, 0.01, y - 0.04, 0.172, 0.054, 0.024, 0.012);
        collector.addCylinder(mats.windowDark, postM, 0.01, y + 0.032, 0.179, 0.015, 0.015, 0.012, 8, Math.PI / 2);
      }
    }

    // Mount weathered mailbox (郵便受け) on second gatepost (or side of single open-apron pillar)
    if (idx === 1 || zPosts.length === 1) {
      const mx = 0;
      const my = zPosts.length === 1 ? postH - 0.62 : postH - 0.44;
      const mz = postW * 0.5 + 0.068;
      collector.addBox(mbMat, postM, mx, my, mz, 0.28, 0.22, 0.14, 0.6, 0.6);
      // Angled top mail-flap rain hood
      collector.addRotatedBox(mbMat, postM, mx, my + 0.115, mz + 0.015, 0.30, 0.025, 0.16, 0.18, 0, 0, 0.5, 0.5);
      // Dark mail slot recess
      collector.addBox(mats.gutterPipe, postM, mx, my + 0.055, mz + 0.072, 0.22, 0.028, 0.012, 0.5, 0.5);
    }
  });
}

/**
 * Fill the narrow gaps between adjoining lots below the raised entrance pads.
 * This strip follows the curb so it never closes a drainage trough.
 */
function addYardBase(collector, mats, side) {
  const y = -0.024;
  for (let z = ALLEY_Z_START + 2; z > -52; z -= 2) {
    const u0 = side === 1 ? GUTTER_OUTER - 0.008 : -12;
    const u1 = side === 1 ? 12 : -GUTTER_OUTER + 0.008;
    const surface = makeQuadGeo(
      alleyToWorld(z, u0, y), alleyToWorld(z, u1, y),
      alleyToWorld(z - 2, u1, y), alleyToWorld(z - 2, u0, y),
      [0, 0], [5, 0], [5, 1], [0, 1]
    );
    collector.pushGeo(mats.foundationConcrete, surface);
  }
}

/** Raised concrete entrance apron between gutter and facade. */
function addCurvedWetApron(collector, mats, { zStart, zEnd, side, depthBack }) {
  const segCount = Math.max(3, Math.ceil(Math.abs(zStart - zEnd) / 2.6));
  const uInner = GUTTER_OUTER + 0.005;
  const uOuter = WALL_LINE + depthBack;
  const yTop = 0.022;
  const yBot = -0.08;

  for (let i = 0; i < segCount; i++) {
    const za = zStart + ((zEnd - zStart) * i) / segCount;
    const zb = zStart + ((zEnd - zStart) * (i + 1)) / segCount;

    const u0 = side > 0 ? uInner : -uOuter;
    const u1 = side > 0 ? uOuter : -uInner;

    const t00 = alleyToWorld(za, u0, yTop, new THREE.Vector3());
    const t10 = alleyToWorld(za, u1, yTop, new THREE.Vector3());
    const t01 = alleyToWorld(zb, u0, yTop, new THREE.Vector3());
    const t11 = alleyToWorld(zb, u1, yTop, new THREE.Vector3());

    const wLen = t00.distanceTo(t10);
    const zLen = t00.distanceTo(t01);

    // Top damp apron surface (+Y upward)
    collector.pushGeo(
      mats.wetApron,
      makeQuadGeo(t00, t10, t11, t01, [0, 0], [wLen / 1.8, 0], [wLen / 1.8, zLen / 1.8], [0, zLen / 1.8]),
      null
    );

    // Small curb edge strip facing gutter if apron rises slightly above outer curb
    const bInnerA = alleyToWorld(za, side * uInner, yBot, new THREE.Vector3());
    const bInnerB = alleyToWorld(zb, side * uInner, yBot, new THREE.Vector3());
    const tInnerA = alleyToWorld(za, side * uInner, yTop, new THREE.Vector3());
    const tInnerB = alleyToWorld(zb, side * uInner, yTop, new THREE.Vector3());
    if (side > 0) {
      collector.pushGeo(
        mats.foundationConcrete,
        makeQuadGeo(bInnerB, bInnerA, tInnerA, tInnerB, [0, 0], [zLen / 1.5, 0], [zLen / 1.5, 0.2], [0, 0.2]),
        null
      );
    } else {
      collector.pushGeo(
        mats.foundationConcrete,
        makeQuadGeo(bInnerA, bInnerB, tInnerB, tInnerA, [0, 0], [zLen / 1.5, 0], [zLen / 1.5, 0.2], [0, 0.2]),
        null
      );
    }
  }
}

/**
 * Builds a complete standalone two-story Japanese house in a given world transform (used for
 * all 16 HOUSE_LOTS as well as far T-junction & rear closing houses).
 */
function buildHouseStructure(collector, mats, {
  houseMatrix,
  houseWidth,
  depth,
  setback,
  height1,
  height2,
  wallType,
  lowerCladding,
  roofStyle,
  litWindows,
  hasPorchLight,
  doorLocalX,
  rng,
  warmLights,
  frontage = {},
}) {
  const wallMat = mats[wallType] || mats.mortar_grey;
  const roofPalette = [mats.kawaraDark, mats.kawaraWarm, mats.kawaraBlue];
  const roofMat = roofPalette[Math.floor(rng() * roofPalette.length)];
  const zFront1 = -setback;
  const zCenter1 = zFront1 - depth * 0.5;

  // 1. Concrete foundation plinth (基礎) firmly grounded below y = 0
  const plinthH = 0.36;
  collector.addBox(
    mats.foundationConcrete,
    houseMatrix,
    0,
    plinthH * 0.5 - 0.06,
    zCenter1,
    houseWidth + 0.06,
    plinthH + 0.06,
    depth + 0.06,
    1.8,
    0.8
  );

  // 2. 1st-floor main wall shell
  const f1BodyH = height1 - 0.30;
  const baseShell = collector.addBox(
    wallMat,
    houseMatrix,
    0,
    0.30 + f1BodyH * 0.5,
    zCenter1,
    houseWidth,
    f1BodyH,
    depth,
    2.4,
    2.4
  );

  // Face offsets must include the full siding thickness. Otherwise the
  // cladding obscures either the lower half or all of the glazing.
  const clad = lowerCladding !== 'none' && mats[lowerCladding];
  const face1 = zFront1 + (clad ? 0.036 : 0);
  const faces = [[baseShell, houseWidth, 0.30, height1]];
  if (clad) {
    const cladMat = mats[lowerCladding];
    const fullFirstFloor = rng() < 0.72;
    const cladH = fullFirstFloor ? f1BodyH - 0.04 : 1.15;
    const panel = collector.addBox(
      cladMat,
      houseMatrix,
      0,
      0.32 + cladH * 0.5,
      zFront1 + 0.018,
      houseWidth - 0.04,
      cladH,
      0.036,
      1.8,
      1.8
    );
    faces.push([panel, houseWidth - 0.04, 0.32, 0.32 + cladH]);
    // Side walls get matching cladding returns
    collector.addBox(
      cladMat,
      houseMatrix,
      -houseWidth * 0.5 - 0.015,
      0.32 + cladH * 0.5,
      zCenter1,
      0.03,
      cladH,
      depth - 0.06,
      1.8,
      1.8
    );
    collector.addBox(
      cladMat,
      houseMatrix,
      houseWidth * 0.5 + 0.015,
      0.32 + cladH * 0.5,
      zCenter1,
      0.03,
      cladH,
      depth - 0.06,
      1.8,
      1.8
    );
  }

  // 4. 2nd-floor shell — varied step-back for authentic non-uniform streetscape!
  const stepBack2 = frontage.recess ?? (rng() < 0.58 ? 0.48 + rng() * 0.44 : 0);
  const depth2 = depth - stepBack2;
  const zFront2 = zFront1 - stepBack2;
  const zCenter2 = zFront2 - depth2 * 0.5;
  const w2 = rng() < 0.28 ? houseWidth - 0.55 : houseWidth;

  const upperShell = collector.addBox(
    wallMat,
    houseMatrix,
    0,
    height1 + height2 * 0.5,
    zCenter2,
    w2,
    height2,
    depth2,
    2.4,
    2.4
  );

  // Vertical wooden corner trim posts (柱) & horizontal inter-floor fascia belt (胴差)
  const totalH = height1 + height2;
  faces.push([upperShell, w2, height1, totalH]);
  for (const sX of [-1, 1]) {
    const px = sX * (houseWidth * 0.5 + 0.01);
    collector.addBox(mats.woodTrimUpper, houseMatrix, px, 0.30 + f1BodyH * 0.5, zFront1 + 0.01, 0.095, f1BodyH + 0.04, 0.095, 0.5, 2.0);
    collector.addBox(mats.woodTrimUpper, houseMatrix, sX * (w2 * 0.5 + 0.01), height1 + height2 * 0.5, zFront2 + 0.01, 0.095, height2 + 0.04, 0.095, 0.5, 2.0);
  }
  collector.addBox(mats.woodTrimUpper, houseMatrix, 0, height1 + 0.02, zFront2 + 0.03, w2 + 0.14, 0.11, 0.09, 2.0, 0.5);
  if (frontage.timber) {
    const base = height1 + 0.08;
    for (const offset of [-0.44, -0.06, 0.06, 0.44]) {
      collector.addBox(mats.woodTrimUpper, houseMatrix, w2 * offset, base + (height2 - 0.1) / 2,
        zFront2 + 0.016, 0.094, height2 - 0.10, 0.084, 0.72, 2.6);
    }
    collector.addBox(mats.woodTrimUpper, houseMatrix, 0, totalH - 0.27, zFront2 + 0.032,
      w2, 0.131, 0.085, 1.5, 0.6);
  }

  // 5. Pitched Kawara Roof (2nd floor) + Lower 1st-floor tiled lean-to eave (下屋 / 庇)
  const roofInfo = addMainRoof(collector, mats, houseMatrix, {
    w: w2,
    d: depth2,
    zFront: zFront2,
    yBase: totalH,
    roofStyle,
    wallMat,
    roofMat,
    rng,
  });

  if (stepBack2 > 0.25) {
    // Full-width 1st-floor tiled lean-to roof (下屋) bridging the stepped-back 2nd floor
    addLeanToRoof(collector, mats, houseMatrix, {
      xMin: -houseWidth * 0.5 - 0.24,
      xMax: houseWidth * 0.5 + 0.24,
      zWall: zFront2,
      zOverhang: zFront1 + 0.44,
      yTop: height1 + 0.32,
      yDrop: 0.44,
      roofMat,
      withGutter: true,
    });
  } else {
    // Narrow protective 1st-floor tiled window eave (霧除け庇)
    addLeanToRoof(collector, mats, houseMatrix, {
      xMin: -houseWidth * 0.5 - 0.12,
      xMax: houseWidth * 0.5 + 0.12,
      zWall: zFront1,
      zOverhang: zFront1 + 0.42,
      yTop: height1 + 0.12,
      yDrop: 0.22,
      roofMat,
      withGutter: true,
    });
  }

  // Vertical PVC Downspout (竪樋) routed cleanly from 1st-floor eave gutter tight against front corner post
  const spoutSide = doorLocalX > 0 ? -1 : 1;
  const f1EaveY = stepBack2 > 0.25 ? (height1 - 0.12) : (height1 - 0.10);
  addDownspout(collector, mats, houseMatrix, {
    xCorner: spoutSide * (houseWidth * 0.5 - 0.08),
    zWall: face1,
    yTop: f1EaveY,
    zEaveFront: zFront1 + 0.42,
  });

  // Upper gutter discharges into the first-storey gutter, following the
  // changing facade depth between floors.
  const riserX = -spoutSide * (w2 * 0.5 - 0.11);
  const eaveZ = roofInfo.zEaveFront + 0.065;
  const spoutZ = zFront2 + 0.075;
  const bottomY = height1 + (stepBack2 ? 0.39 : 0.21);
  const topY = roofInfo.yEave - 0.39;
  collector.addBox(mats.gutterPipe, houseMatrix, riserX, roofInfo.yEave - 0.06, eaveZ, 0.135, 0.125, 0.125);
  collector.addBeamBetween(mats.gutterPipe, houseMatrix,
    new THREE.Vector3(riserX, roofInfo.yEave - 0.095, eaveZ),
    new THREE.Vector3(riserX, topY, spoutZ), 0.057, 0.057);
  collector.addCylinder(mats.gutterPipe, houseMatrix, riserX, (topY + bottomY) / 2, spoutZ,
    0.033, 0.033, topY - bottomY + 0.065, 7);
  collector.addBox(mats.gutterPipe, houseMatrix, riserX, (topY + bottomY) / 2, zFront2 + 0.05, 0.09, 0.032, 0.13);

  // 6. Front Entrance (玄関) & Porch Light
  const clampedDoorX = THREE.MathUtils.clamp(doorLocalX, -houseWidth * 0.34, houseWidth * 0.34);
  const doorLit = Boolean(litWindows?.[0] || (hasPorchLight && clampedDoorX < 0));
  const openings = [{ cx: clampedDoorX, cy: 1.22, w: 1.65, h: 2.16, lit: doorLit }];
  const porchWorldPos = addFrontEntrance(collector, mats, houseMatrix, {
    doorX: clampedDoorX,
    readingPorch: frontage.readingPorch,
    zWall: face1,
    roofMat,
    isLit: doorLit,
    hasPorchLight,
    warmLights,
  });

  // Reserve the full width of the shutter pocket, glazing and jambs.
  function placeWindow(options) {
    options.shutterSide ??= 1;
    const upper = options.cy > height1;
    const edge = (upper ? w2 : houseWidth) * 0.5 - 0.23;
    const available = edge - options.shutterSide * options.cx - options.w / 2;
    const shutterW = Math.min(0.68, options.w * 0.46);
    if (available < shutterW + 0.05) options.hasShutterBox = false;
    if (upper && frontage.timber) options.hasShutterBox = false;
    addWindow(collector, mats, houseMatrix, options);
    if (upper && frontage.hood && options.h < 1.5 && options.cy + options.h / 2 < totalH - 0.43) {
      addWindowHood(collector, mats, houseMatrix, options, frontage.hood === 'reed' && options.cx > 0);
    }
    const extension = options.hasShutterBox ? shutterW + 0.04 : 0;
    openings.push({
      cx: options.cx + options.shutterSide * extension * 0.5,
      cy: options.cy,
      w: options.w + extension,
      h: options.h,
      lit: options.isLit,
    });
  }

  // 7. 1st-Floor Windows (placed cleanly beside entrance with optional lattice & shutter box)
  const win1Side = clampedDoorX >= 0 ? -1 : 1;
  const availLeft = clampedDoorX - 0.92 - (-houseWidth * 0.5 + 0.38);
  const availRight = (houseWidth * 0.5 - 0.38) - (clampedDoorX + 0.92);
  const bigWinSide = availLeft >= availRight ? -1 : 1;
  const bigWinSpan = Math.max(availLeft, availRight);
  const smallWinSpan = Math.min(availLeft, availRight);

  const f1WinY = 1.48;
  const warmVariant = rng() < 0.45;
  if (bigWinSpan > 1.35) {
    const winW = Math.min(2.1, bigWinSpan * 0.62);
    const wx = bigWinSide < 0
      ? (-houseWidth * 0.5 + 0.42 + bigWinSpan * 0.46)
      : (clampedDoorX + 0.95 + bigWinSpan * 0.52);
    const f1Lit = Boolean(litWindows?.[0]);
    placeWindow({
      cx: wx,
      cy: f1WinY,
      zWall: face1,
      w: winW,
      h: 1.32,
      isLit: f1Lit,
      warmVariant,
      hasLattice: rng() < 0.62,
      hasShutterBox: rng() < 0.55 && bigWinSpan > winW + 0.78,
      shutterSide: bigWinSide,
      useBronzeFrame: rng() < 0.65,
    });
    if (f1Lit) {
      warmLights.push({
        pos: new THREE.Vector3(wx, f1WinY, zFront1 + 0.35).applyMatrix4(houseMatrix),
        intensity: 1.0,
        color: warmVariant ? 0xffa64d : 0xffb866,
        isDoor: false,
      });
    }
  }
  if (smallWinSpan > 1.2) {
    const swx = bigWinSide < 0
      ? (clampedDoorX + 0.95 + smallWinSpan * 0.48)
      : (-houseWidth * 0.5 + 0.38 + smallWinSpan * 0.5);
    placeWindow({
      cx: swx,
      cy: f1WinY + 0.14,
      zWall: face1,
      w: Math.min(1.05, smallWinSpan * 0.65),
      h: 0.98,
      isLit: Boolean(litWindows?.[0]) && rng() < 0.45,
      warmVariant: !warmVariant,
      hasLattice: true,
      hasShutterBox: false,
      useBronzeFrame: true,
    });
  }

  // 8. 2nd-Floor Windows & Optional Projecting Balcony (ベランダ)
  const hasBalcony = (frontage.balcony ?? (rng() < 0.54)) && w2 > 6.2;
  const f2WinY = height1 + 1.32;
  const f2Lit = Boolean(litWindows?.[1]);

  if (hasBalcony) {
    const balW = Math.min(3.4, w2 * 0.48);
    const balX = win1Side * (w2 * 0.16);
    const balY = height1 + (stepBack2 ? 0.54 : 0.34);
    const patioH = Math.min(1.82, totalH - balY - 0.22);
    addBalcony(collector, mats, houseMatrix, {
      cx: balX,
      yFloor: balY,
      zWall: zFront2,
      w: balW,
    });
    // Patio sliding window behind balcony
    placeWindow({
      cx: balX,
      cy: balY + 0.035 + patioH * 0.5,
      zWall: zFront2,
      w: Math.min(2.15, balW - 0.55),
      h: patioH,
      isLit: f2Lit,
      warmVariant,
      hasLattice: false,
      hasShutterBox: rng() < 0.6,
      shutterSide: -win1Side,
      useBronzeFrame: false,
    });
    if (f2Lit) {
      warmLights.push({
        pos: new THREE.Vector3(balX, height1 + 1.25, zFront2 + 0.4).applyMatrix4(houseMatrix),
        intensity: 1.1,
        color: 0xffb460,
        isDoor: false,
      });
    }
    // Secondary unlit/dim side window on 2nd floor
    const sideWinX = -win1Side * (w2 * 0.32);
    placeWindow({
      cx: sideWinX,
      cy: f2WinY,
      zWall: zFront2,
      w: 1.28,
      h: 1.16,
      isLit: f2Lit && rng() < 0.32,
      warmVariant: !warmVariant,
      hasLattice: rng() < 0.35,
      hasShutterBox: rng() < 0.4,
      shutterSide: -win1Side,
      useBronzeFrame: true,
    });
  } else {
    // Classic paired 2nd-floor casement/shoji windows
    const leftX = -w2 * 0.24;
    const rightX = w2 * 0.24;
    const litLeft = f2Lit && (rng() < 0.65);
    const litRight = f2Lit && (!litLeft || rng() < 0.35);

    placeWindow({
      cx: leftX,
      cy: f2WinY,
      zWall: zFront2,
      w: frontage.timber ? 1.95 : w2 * 0.216,
      h: frontage.timber ? 1.19 : 1.26,
      isLit: litLeft,
      warmVariant,
      hasLattice: rng() < 0.28,
      hasShutterBox: rng() < 0.55,
      shutterSide: -1,
      useBronzeFrame: true,
    });
    placeWindow({
      cx: rightX,
      cy: f2WinY,
      zWall: zFront2,
      w: frontage.timber ? 1.95 : w2 * 0.192,
      h: frontage.timber ? 1.19 : 1.22,
      isLit: litRight,
      warmVariant: !warmVariant,
      hasLattice: rng() < 0.25,
      hasShutterBox: rng() < 0.5,
      shutterSide: 1,
      useBronzeFrame: false,
    });
    if (litLeft || litRight) {
      warmLights.push({
        pos: new THREE.Vector3(litLeft ? leftX : rightX, f2WinY, zFront2 + 0.35).applyMatrix4(houseMatrix),
        intensity: 1.05,
        color: 0xffb25c,
        isDoor: false,
      });
    }
  }

  // Insulator bracket & eave anchor for overhead utility service drop wires
  const anchorX = -spoutSide * (w2 * 0.36);
  const anchorY = totalH - 0.18;
  const anchorZ = zFront2 + 0.16;
  collector.addBox(mats.gutterPipe, houseMatrix, anchorX, anchorY, anchorZ - 0.08, 0.08, 0.08, 0.18, 0.5, 0.5);
  const eaveAnchorWorld = new THREE.Vector3(anchorX, anchorY, anchorZ).applyMatrix4(houseMatrix);
  mats.bakeFacade?.({
    width: houseWidth, height: totalH, floor: height1, openings, faces,
    porchX: hasPorchLight ? clampedDoorX + 0.93 : null,
  });

  return {
    eaveAnchorWorld,
    porchWorldPos,
    zFront1,
    face1,
    openings,
    clampedDoorX,
    bigWinSide,
  };
}

/**
 * Picks a gate Z position inside the lot that clears every same-side utility pole by >= 1.35m.
 */
function pickPoleSafeGateZ(lot, rng) {
  const sameSidePoles = POLE_SPECS.filter((p) => p.side === lot.side);
  const lo = lot.zEnd + 1.65;
  const hi = lot.zStart - 1.65;
  const zMid = (lot.zStart + lot.zEnd) * 0.5;

  const candidates = [
    zMid + (rng() - 0.5) * 1.4,
    zMid + 1.5,
    zMid - 1.5,
    lo + 0.4,
    hi - 0.4,
  ].map((z) => THREE.MathUtils.clamp(z, lo, hi));

  let bestZ = candidates[0];
  let bestClear = -1;
  for (const zc of candidates) {
    let minD = 999;
    for (const p of sameSidePoles) {
      minD = Math.min(minD, Math.abs(zc - p.z));
    }
    if (minD >= 1.4) return zc;
    if (minD > bestClear) {
      bestClear = minD;
      bestZ = zc;
    }
  }
  return bestZ;
}

function isNearAnyPole(z, side, minDist = 0.95) {
  for (const p of POLE_SPECS) {
    if (p.side === side && Math.abs(z - p.z) < minDist) return true;
  }
  return false;
}

// Gutter lids and driveways use the exact same deterministic gate position.
function planLot(lot, index) {
  const rng = createRng(4100 + index * 7919);
  const clearance = 0.68 + rng() * 0.42;
  const zGate = pickPoleSafeGateZ(lot, rng);
  return { rng, clearance, zGate };
}

export function getEntranceBays() {
  return HOUSE_LOTS.map((lot, i) => ({
    z: planLot(lot, i).zGate,
    side: lot.side,
    halfWidth: lot.fenceType === 'open_apron' ? 1.15 : 0.8,
  }));
}

// The upper floors have evolved independently of the street-facing gates.
// Retain the survey lines for poles, drainage, meters and first-floor entries.
const FRONTAGES = {
  L0: { rise: 0.15, recess: 0.4, hood: 'metal' },
  L1: { rise: 0.22, recess: 0.81, balcony: true },
  L2: { rise: 0.12, recess: 0.34, balcony: false, timber: true },
  L3: { rise: 0.19, recess: 0, hood: 'metal', balcony: false },
  L4: { rise: 0.40, recess: 0.71, balcony: true },
  L5: { rise: -0.10, recess: 0.95, hood: 'reed', balcony: false },
  L6: { rise: 0.23, timber: true, balcony: false },
  R0: { rise: -0.09, recess: 0.48, hood: 'reed', balcony: false },
  R1: { rise: 0.22, recess: 0, hood: 'reed', balcony: false, readingPorch: true },
  R2: { rise: 0.09, recess: 1.03, balcony: true },
  R3: { rise: 0.27, timber: true, recess: 0, hood: 'reed', balcony: false },
  R4: { rise: -0.13, recess: 0.89, balcony: true },
  R5: { rise: 0.15, hood: 'metal', balcony: false },
  R6: { rise: 0.34, recess: 0.56, balcony: true },
};

/**
 * Builds all 16 curving residential lots + 3 far T-junction closing houses + 2 rear closing houses,
 * boundary concrete-block/wood fences, gateposts, enameled address plates, mailboxes, wet aprons,
 * selective warm point lights, and exact anchor arrays for wires, AC units, and potted plants.
 */
export function buildArchitecture(textures, applyAlleyGI) {
  const group = new THREE.Group();
  group.name = 'Architecture';

  const lightGroup = new THREE.Group();
  lightGroup.name = 'WarmEntranceSpillLights';

  const collector = createCollector();
  const mats = createMaterialLibrary(textures, applyAlleyGI, collector);
  const mountPlate = buildPlateAtlas(collector);
  for (const side of [-1, 1]) addYardBase(collector, mats, side);

  const eaveAnchors = [];
  const acSpots = [];
  const plantSpots = [];
  const warmLights = [];

  // Reuse two lights throughout the walk. All other windows keep their
  // baked spill and HDR emission in both the main and reflected views.
  const emitters = [];
  const pool = Array.from({length: 2}, (_, i) => {
    const light = new THREE.PointLight(0xffb068, 0, 5.1, 2);
    light.name = 'EntranceSpill_' + i;
    lightGroup.add(light);
    return light;
  });
  const forward = new THREE.Vector3();
  const ray = new THREE.Vector3();
  function update(camera) {
    camera.getWorldDirection(forward);
    for (const lamp of emitters) {
      ray.subVectors(lamp.pos, camera.position);
      lamp.score = ray.length() + Math.max(0, -ray.dot(forward)) * 1.65;
    }
    emitters.sort((a, b) => a.score - b.score);
    const threshold = emitters[pool.length]?.score ?? Infinity;
    pool.forEach((light, i) => {
      const lamp = emitters[i];
      if (!lamp) { light.intensity = 0; return; }
      // The outgoing and incoming lights both reach zero at their swap.
      const fade = THREE.MathUtils.smoothstep(threshold - lamp.score, 0, 1.45);
      light.position.copy(lamp.pos);
      light.intensity = lamp.power * fade;
    });
  }

  // ==================== 1. ALL 16 CURVING RESIDENTIAL LOTS ====================
  HOUSE_LOTS.forEach((lot, idx) => {
    const { rng, clearance, zGate } = planLot(lot, idx);
    const zMid = (lot.zStart + lot.zEnd) * 0.5;
    const pStart = alleyToWorld(lot.zStart, lot.side * WALL_LINE, 0, new THREE.Vector3());
    const pEnd = alleyToWorld(lot.zEnd, lot.side * WALL_LINE, 0, new THREE.Vector3());
    const lotSpan = pStart.distanceTo(pEnd);
    const houseWidth = Math.max(5.8, lotSpan - clearance);
    const setback = Math.max(lot.setback, lot.hasAC ? 0.62 : 0.52);

    // Anchor house slightly behind WALL_LINE to respect curve sagitta cleanly
    const houseOrigin = alleyToWorld(zMid, lot.side * (WALL_LINE + 0.08), 0, new THREE.Vector3());
    const lotYaw = getLotYaw(zMid, lot.side);
    const houseQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), lotYaw);
    const houseMatrix = new THREE.Matrix4().compose(houseOrigin, houseQuat, new THREE.Vector3(1, 1, 1));
    const invHouseMatrix = houseMatrix.clone().invert();

    // Pole-safe entrance gate Z along the alley curve
    const gateWorld = alleyToWorld(zGate, lot.side * WALL_LINE, 0, new THREE.Vector3());
    const gateLocal = gateWorld.clone().applyMatrix4(invHouseMatrix);

    // Build grounded damp concrete apron spanning gutter outer lip to house front
    addCurvedWetApron(collector, mats, {
      zStart: lot.zStart + 0.12,
      zEnd: lot.zEnd - 0.12,
      side: lot.side,
      depthBack: setback + 0.45,
    });

    // Build two-story Japanese house structure
    const built = buildHouseStructure(collector, mats, {
      houseMatrix,
      houseWidth,
      depth: lot.depth,
      setback,
      height1: lot.height1,
      height2: lot.height2 + (FRONTAGES[lot.id]?.rise ?? 0),
      frontage: FRONTAGES[lot.id],
      wallType: lot.wallType,
      lowerCladding: lot.lowerCladding,
      roofStyle: lot.roofStyle,
      litWindows: lot.litWindows,
      hasPorchLight: lot.hasPorchLight,
      doorLocalX: gateLocal.x,
      rng,
      warmLights,
    });

    eaveAnchors.push({
      z: zMid,
      side: lot.side,
      pos: built.eaveAnchorWorld,
    });

    if (built.porchWorldPos) {
      // Retain some separation from solid garden walls even in shallow lots.
      const shift = lot.fenceType === 'open_apron' ? 0.28 :
        THREE.MathUtils.clamp(setback - 0.60, 0.09, 0.28);
      const pos = built.porchWorldPos.clone().addScaledVector(getRightNormal(zGate), -lot.side * shift);
      const power = (lot.hasPorchLight ? 4.4 : 3.2) * (0.64 + 1.28 * shift);
      emitters.push({ pos, power, score: 0 });
    }

    // Build curve-following boundary fence, gateposts, address/nameplate & mailbox
    const gateHalf = 0.58;
    const openwork = ['L2', 'R5', 'L5'].includes(lot.id);
    if (lot.fenceType !== 'open_apron') {
      addCurvedFenceRun(collector, mats, {
        zA: lot.zStart,
        zB: zGate + gateHalf + 0.24,
        side: lot.side,
        fenceType: lot.fenceType,
        fenceHeight: lot.fenceHeight,
        openwork,
        rng,
      });
      addCurvedFenceRun(collector, mats, {
        zA: zGate - gateHalf - 0.24,
        zB: lot.zEnd,
        side: lot.side,
        fenceType: lot.fenceType,
        fenceHeight: lot.fenceHeight,
        openwork,
        rng,
      });
    } else {
      // Short flanking wing curb on one end of open apron for realistic property boundary
      addCurvedFenceRun(collector, mats, {
        zA: lot.zStart,
        zB: Math.max(zGate + 1.35, lot.zStart - 1.8),
        side: lot.side,
        fenceType: 'low_block',
        fenceHeight: 1.05,
        rng,
      });
    }

    addGatepostsAndMailbox(collector, mats, mountPlate, {
      zGate,
      side: lot.side,
      lot,
      fenceType: lot.fenceType,
      rng,
    });

    // Keep the condenser on the apron. Its pipes rise 0.51 m to the
    // right of its centre, so that strip of wall must be solid too.
    const reservations = [{ x: built.clampedDoorX, half: 0.96 }];
    if (lot.hasAC) {
      const preferred = built.clampedDoorX + built.bigWinSide * 2.35;
      const edge = houseWidth * 0.5 - 0.22;
      const facadeClear = (x, half) => Math.abs(x) + half <= edge &&
        built.openings.every(o => o.cy > lot.height1 || Math.abs(o.cx - x) > o.w / 2 + half + 0.07);
      const available = (x, half) => Math.abs(x) + half <= edge &&
        reservations.every(r => Math.abs(r.x - x) > r.half + half);
      const positions = [];
      for (let x = -edge; x < edge; x += 0.05) positions.push(x);
      positions.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred));
      const pad = positions.filter(x => available(x + 0.07, 0.51));
      const acLocalX = pad.find(x => facadeClear(x + 0.51, 0.09)) ?? pad[0] ?? preferred;
      const wallOffset = 0.20;
      const acWorldPos = new THREE.Vector3(acLocalX, 0.022, built.face1 + wallOffset).applyMatrix4(houseMatrix);
      reservations.push({ x: acLocalX + 0.07, half: 0.51 });
      const mx = positions.find(x => available(x, 0.255) && facadeClear(x, 0.255));
      if (mx !== undefined) reservations.push({ x: mx, half: 0.30 });
      acSpots.push({
        pos: acWorldPos,
        yaw: lotYaw,
        wallHeight: lot.height1,
        wallOffset,
        meterClear: mx !== undefined,
        meterPos: mx === undefined ? null : new THREE.Vector3(mx - 0.14, 0, built.face1).applyMatrix4(houseMatrix),
        lotId: lot.id,
        side: lot.side,
      });
    }

    // Grounded potted plant spots (near gateposts, entrance concrete steps & fence alcoves)
    if (lot.hasPlants) {
      const candidatePlants = [
        // Just inside / beside gatepost flanks
        { z: zGate + 1.25, scale: 0.85 + rng() * 0.28 },
        { z: zGate - 1.25, scale: 0.8 + rng() * 0.28 },
        { z: zGate + (rng() < 0.5 ? 1.89 : -1.89), scale: 0.9 + rng() * 0.25 },
        { z: zGate + 2.70, scale: 0.84 + rng() * 0.23 },
        { z: zGate - 2.62, scale: 0.74 + rng() * 0.29 },
      ];

      for (const cp of candidatePlants) {
        if (cp.z > lot.zStart - 0.5 || cp.z < lot.zEnd + 0.5) continue;
        if (isNearAnyPole(cp.z, lot.side, 0.95)) continue;
        const open = lot.fenceType === 'open_apron' && cp.z < lot.zStart - 2.1;
        const pWorld = alleyToWorld(cp.z, lot.side * (WALL_LINE + (open ? 0.28 : 0.412)), 0.022);
        const local = pWorld.clone().applyMatrix4(invHouseMatrix);
        const clearance = Math.min(...reservations.map(r => Math.abs(local.x - r.x) - r.half));
        if (clearance < 0.195 || local.z - built.face1 < 0.192) continue;
        const singlePot = !open || clearance < 0.53;
        reservations.push({ x: local.x, half: singlePot ? 0.20 : 0.51 });
        plantSpots.push({
          pos: pWorld,
          singlePot,
          lotId: lot.id,
          yaw: getLotYaw(cp.z, lot.side) + (rng() - 0.5) * 0.6,
          side: lot.side,
          scale: cp.scale,
        });
      }
    }
  });

  // ==================== 2. FAR CURVE FLANK ANNEXES & T-JUNCTION CLOSING HOUSES ====================
  {
    // Seal the last bend stretch between L7/R7 (-43/-44) and the T-junction cross-alley (-51.5)
    const farFlanks = [
      { zStart: -43.4, zEnd: -50.6, side: -1, wallType: 'wood_aged', lowerCladding: 'wood_dark', roofStyle: 'gable_parallel', lit: [true, false], seed: 87001 },
      { zStart: -44.4, zEnd: -51.2, side: 1, wallType: 'mortar_taupe', lowerCladding: 'wood_weathered', roofStyle: 'hip', lit: [false, true], seed: 87002 },
    ];
    for (const fl of farFlanks) {
      const fRng = createRng(fl.seed);
      const zMid = (fl.zStart + fl.zEnd) * 0.5;
      const fOrigin = alleyToWorld(zMid, fl.side * (WALL_LINE + 0.10), 0, new THREE.Vector3());
      const fYaw = getLotYaw(zMid, fl.side);
      const fMatrix = new THREE.Matrix4().compose(
        fOrigin,
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), fYaw),
        new THREE.Vector3(1, 1, 1)
      );
      addCurvedWetApron(collector, mats, {
        zStart: fl.zStart + 0.15,
        zEnd: fl.zEnd - 0.15,
        side: fl.side,
        depthBack: 1.0,
      });
      addCurvedFenceRun(collector, mats, {
        zA: fl.zStart,
        zB: fl.zEnd,
        side: fl.side,
        fenceType: 'block_gate',
        fenceHeight: 1.52,
        rng: fRng,
      });
      buildHouseStructure(collector, mats, {
        houseMatrix: fMatrix,
        houseWidth: 6.8,
        depth: 7.4,
        setback: 0.55,
        height1: 2.75,
        height2: 2.55,
        wallType: fl.wallType,
        lowerCladding: fl.lowerCladding,
        roofStyle: fl.roofStyle,
        litWindows: fl.lit,
        hasPorchLight: false,
        doorLocalX: fl.side * 0.8,
        rng: fRng,
        warmLights,
      });
    }

    // Far T-junction closing houses directly across the bend (z ≈ -52 to -57)
    const endZ = -52.2;
    const endCenter = alleyToWorld(endZ, 0, 0, new THREE.Vector3());
    const endFwd = getForwardTangent(endZ, new THREE.Vector3());
    const endRight = getRightNormal(endZ, new THREE.Vector3());
    // Facing BACK toward viewer down the curving alley (-endFwd)
    const faceBackYaw = Math.atan2(-endFwd.x, -endFwd.z);
    const faceBackQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), faceBackYaw);

    // Cross-alley damp wet concrete/asphalt T-junction floor connecting road end to far houses
    const tjOrigin = endCenter.clone().addScaledVector(endFwd, 1.4);
    const tjMatrix = new THREE.Matrix4().compose(tjOrigin, faceBackQuat, new THREE.Vector3(1, 1, 1));
    collector.addBox(mats.wetApron, tjMatrix, 0, -0.025, 0, 28.0, 0.08, 7.0, 2.2, 2.2);

    // T0: Iconic dark weathered two-story wooden machiya directly closing the curved bend
    const t0Pos = endCenter.clone().addScaledVector(endFwd, 3.2).addScaledVector(endRight, -0.5);
    const t0Matrix = new THREE.Matrix4().compose(t0Pos, faceBackQuat, new THREE.Vector3(1, 1, 1));
    const t0Rng = createRng(88001);
    const t0Built = buildHouseStructure(collector, mats, {
      houseMatrix: t0Matrix,
      houseWidth: 9.4,
      depth: 7.4,
      setback: 0.45,
      height1: 2.85,
      height2: 2.65,
      wallType: 'wood_aged',
      lowerCladding: 'wood_dark',
      roofStyle: 'gable_parallel',
      litWindows: [true, false],
      hasPorchLight: true,
      doorLocalX: -0.6,
      rng: t0Rng,
      warmLights,
    });
    eaveAnchors.push({ z: endZ - 2.0, side: 0, pos: t0Built.eaveAnchorWorld });

    // T1: Adjacent mortar house sealing the far-left bend horizon
    const t1Pos = endCenter.clone().addScaledVector(endFwd, 3.6).addScaledVector(endRight, -10.0);
    const t1Quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), faceBackYaw + 0.08);
    const t1Matrix = new THREE.Matrix4().compose(t1Pos, t1Quat, new THREE.Vector3(1, 1, 1));
    buildHouseStructure(collector, mats, {
      houseMatrix: t1Matrix,
      houseWidth: 8.8,
      depth: 7.2,
      setback: 0.55,
      height1: 2.75,
      height2: 2.7,
      wallType: 'mortar_taupe',
      lowerCladding: 'wood_weathered',
      roofStyle: 'hip',
      litWindows: [false, true],
      hasPorchLight: false,
      doorLocalX: 1.2,
      rng: createRng(88002),
      warmLights,
    });

    // T2: Adjacent mortar house sealing the far-right bend horizon
    const t2Pos = endCenter.clone().addScaledVector(endFwd, 3.3).addScaledVector(endRight, 9.4);
    const t2Quat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), faceBackYaw - 0.07);
    const t2Matrix = new THREE.Matrix4().compose(t2Pos, t2Quat, new THREE.Vector3(1, 1, 1));
    buildHouseStructure(collector, mats, {
      houseMatrix: t2Matrix,
      houseWidth: 9.0,
      depth: 7.4,
      setback: 0.5,
      height1: 2.8,
      height2: 2.6,
      wallType: 'mortar_grey',
      lowerCladding: 'wood_dark',
      roofStyle: 'gable_perp',
      litWindows: [true, true],
      hasPorchLight: true,
      doorLocalX: -1.1,
      rng: createRng(88003),
      warmLights,
    });
  }

  // ==================== 3. REAR CLOSING HOUSES (behind z = +34) ====================
  {
    const backRng = createRng(99000);
    for (const side of [-1, 1]) {
      addCurvedFenceRun(collector, mats, {
        zA: ALLEY_Z_START + 2.0,
        zB: 32.0,
        side,
        fenceType: 'block_gate',
        fenceHeight: 1.5,
        rng: backRng,
      });
    }

    const backZ = ALLEY_Z_START + 2.2; // +36.2
    const backCenter = alleyToWorld(backZ, 0, 0, new THREE.Vector3());
    const backFwd = getForwardTangent(backZ, new THREE.Vector3());
    const backRight = getRightNormal(backZ, new THREE.Vector3());
    // Facing forward down the alley (+backFwd) so turning 180° sees grounded homes
    const faceFwdYaw = Math.atan2(backFwd.x, backFwd.z);
    const faceFwdQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), faceFwdYaw);
    const backPad = new THREE.Matrix4().compose(backCenter, faceFwdQuat, new THREE.Vector3(1, 1, 1));
    collector.addBox(mats.foundationConcrete, backPad, 0, -0.056, -0.6, 21.0, 0.09, 6.9, 2.2, 2.2);
    // The house fronts across the lane sit behind short garden walls. Leave
    // openings at the genkan steps and carry the side returns beyond the corner.
    for (const [a,b] of [[-16,-6.85],[-5.2,2.0],[3.83,16]]) {
      const center = (a+b)*0.5;
      collector.addBox(mats.concreteBlock,backPad,center,0.48,-0.96,b-a,1.02,0.16,1.6,1.22);
      collector.addBox(mats.foundationConcrete,backPad,center,1.02,-0.96,b-a+0.03,0.065,0.21,1.1,0.6);
      for (let x=a+0.06; x<b; x+=0.137) {
        collector.addBox(mats.wood_dark,backPad,x,1.31,-0.96,0.112,0.53,0.065,0.38,1.6);
      }
      collector.addBox(mats.wood_dark,backPad,center,1.59,-0.96,b-a+0.03,0.06,0.105,0.83,1.25);
    }
    for (const x of [-13,13]) {
      collector.addBox(mats.mortar_grey,backPad,x,2.25,-5.1,7.8,4.6,5.9,2.4,2.4);
      collector.addBox(mats.kawaraDark,backPad,x,4.64,-5.1,8.2,0.23,6.4,2.0,2.0);
    }

    const b0Pos = backCenter.clone().addScaledVector(backFwd, -2.5).addScaledVector(backRight, -3.6);
    const b0Matrix = new THREE.Matrix4().compose(b0Pos, faceFwdQuat, new THREE.Vector3(1, 1, 1));
    buildHouseStructure(collector, mats, {
      houseMatrix: b0Matrix,
      houseWidth: 8.4,
      depth: 7.2,
      setback: 0.5,
      height1: 2.8,
      height2: 2.6,
      wallType: 'mortar_stained',
      lowerCladding: 'wood_dark',
      roofStyle: 'hip',
      litWindows: [false, true],
      hasPorchLight: false,
      doorLocalX: 0.8,
      rng: createRng(99001),
      warmLights,
    });

    const b1Pos = backCenter.clone().addScaledVector(backFwd, -2.4).addScaledVector(backRight, 5.2);
    const b1Matrix = new THREE.Matrix4().compose(b1Pos, faceFwdQuat, new THREE.Vector3(1, 1, 1));
    buildHouseStructure(collector, mats, {
      houseMatrix: b1Matrix,
      houseWidth: 8.6,
      depth: 7.4,
      setback: 0.5,
      height1: 2.75,
      height2: 2.65,
      wallType: 'mortar_cream',
      lowerCladding: 'wood_weathered',
      roofStyle: 'gable_parallel',
      litWindows: [true, false],
      hasPorchLight: true,
      doorLocalX: -1.0,
      rng: createRng(99002),
      warmLights,
    });
  }

  collector.flushToGroup(group);
  group.add(lightGroup);

  return { group, eaveAnchors, acSpots, plantSpots, warmLights, update };
}
