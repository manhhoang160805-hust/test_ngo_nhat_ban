import * as THREE from 'three';

// Deterministic Mulberry32 PRNG for reproducible world generation
export function createRng(seed = 133742) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Road geometry constants (authentic Japanese Article 42-2 residential road)
export const ALLEY_Z_START = 34;      // behind player
export const ALLEY_Z_END = -56;       // far end T-junction
export const ROAD_HALF_WIDTH = 1.66;  // 3.32m wet asphalt carriageway
export const GUTTER_WIDTH = 0.34;     // U-shaped concrete channel + rim
export const GUTTER_OUTER = ROAD_HALF_WIDTH + GUTTER_WIDTH; // 2.00m
export const WALL_LINE = 2.04;        // boundary fence / block wall line

// Sun & sky anchor (low setting sun slightly left-of-center down the alley curve)
export const SUN_DIRECTION = new THREE.Vector3(-0.24, 0.085, -0.967).normalize();

/**
 * Smooth curving alley centerline X(z).
 * Mostly straight through foreground/midground with subtle organic drift,
 * then gently bending left (-X) past z = -14 toward the distant T-junction.
 */
export function getCenterX(z) {
  // Subtle organic undulation
  const ripple = Math.sin(z * 0.065) * 0.16;
  // Gentle left bend starting around z = -10
  const t = Math.max(0, (-10 - z) / 46);
  const bend = -6.2 * t * t * (1.25 - 0.25 * t);
  // Very gentle right drift far behind player
  const backT = Math.max(0, (z - 18) / 20);
  const backBend = 1.1 * backT * backT;
  return ripple + bend + backBend;
}

/**
 * Derivative dX/dz at position z.
 */
export function getCenterDX(z) {
  const eps = 0.05;
  return (getCenterX(z + eps) - getCenterX(z - eps)) / (2 * eps);
}

/**
 * Unit forward tangent pointing down the alley (toward -Z).
 */
export function getForwardTangent(z, out = new THREE.Vector3()) {
  const dx = -getCenterDX(z); // moving in -Z
  return out.set(dx, 0, -1).normalize();
}

/**
 * Unit right-side normal (+X when alley goes straight toward -Z).
 * side = -1 -> LEFT of alley looking down (-Z); side = +1 -> RIGHT of alley.
 */
export function getRightNormal(z, out = new THREE.Vector3()) {
  const t = getForwardTangent(z, new THREE.Vector3());
  // Forward x Up = Right: (tx, 0, tz) x (0, 1, 0) = (-tz, 0, tx)
  return out.set(-t.z, 0, t.x).normalize();
}

/**
 * World position from alley coordinates (z along spine, u lateral offset, y height).
 * u < 0 is left side, u > 0 is right side (when facing -Z).
 */
export function alleyToWorld(z, u, y = 0, out = new THREE.Vector3()) {
  const cx = getCenterX(z);
  const right = getRightNormal(z, new THREE.Vector3());
  return out.set(cx + right.x * u, y, z + right.z * u);
}

/**
 * Yaw angle (rotation.y) aligned to face the alley center from a given side.
 * side = -1 (left lot, faces right +u toward road)
 * side = +1 (right lot, faces left -u toward road)
 */
export function getLotYaw(z, side) {
  const right = getRightNormal(z, new THREE.Vector3());
  // Facing direction from lot toward centerline is -side * right
  const fx = -side * right.x;
  const fz = -side * right.z;
  // Standard Three.js mesh local +Z faces (sin(yaw), 0, cos(yaw))
  return Math.atan2(fx, fz);
}

/**
 * Subtle road crown height: slightly higher at centerline (+0.024m) draining down to 0 at gutter edge.
 * Note: keep road plane near y=0 so planar reflections align accurately!
 */
export function getRoadHeight(u) {
  const norm = Math.min(1, Math.abs(u) / ROAD_HALF_WIDTH);
  return 0.018 * (1 - norm * norm);
}

// Master lot blueprint for both sides of the alley
// Each lot defines exact z-span, setback, architectural style, fence type, window glow, and garden trees
export const HOUSE_LOTS = [
  // ================= LEFT SIDE (side = -1) =================
  {
    id: 'L0', side: -1, zStart: 32.0, zEnd: 23.0, setback: 0.75,
    floors: 2, wallType: 'mortar_grey', lowerCladding: 'wood_dark', roofStyle: 'gable_parallel',
    height1: 2.75, height2: 2.6, depth: 7.5, fenceType: 'block_wood', fenceHeight: 1.55,
    litWindows: [false, true], hasPorchLight: false, hasAC: true, hasPlants: true,
    hasTreeBehind: false, address: '二丁目 14-8', surname: '佐藤'
  },
  {
    id: 'L1', side: -1, zStart: 22.7, zEnd: 13.8, setback: 1.05,
    floors: 2, wallType: 'mortar_taupe', lowerCladding: 'wood_weathered', roofStyle: 'hip',
    height1: 2.68, height2: 2.35, depth: 8.0, fenceType: 'block_wood', fenceHeight: 1.56,
    litWindows: [true, false], hasPorchLight: true, hasAC: false, hasPlants: true,
    hasTreeBehind: true, treeType: 'pine', address: '二丁目 14-6', surname: '高橋'
  },
  {
    id: 'L2', side: -1, zStart: 13.4, zEnd: 4.2, setback: 0.78,
    floors: 2, wallType: 'mortar_stained', lowerCladding: 'none', roofStyle: 'gable_parallel',
    height1: 2.85, height2: 2.95, depth: 8.2, fenceType: 'block_gate', fenceHeight: 1.62,
    litWindows: [true, true], hasPorchLight: true, hasAC: true, hasPlants: true,
    hasTreeBehind: true, treeType: 'broadleaf', address: '二丁目 14-4', surname: '鈴木'
  },
  {
    id: 'L3', side: -1, zStart: 3.8, zEnd: -4.5, setback: 0.35,
    floors: 2, wallType: 'mortar_cream', lowerCladding: 'wood_dark', roofStyle: 'gable_parallel',
    height1: 2.7, height2: 2.55, depth: 7.4, fenceType: 'low_block', fenceHeight: 1.25,
    litWindows: [false, true], hasPorchLight: false, hasAC: true, hasPlants: true,
    hasTreeBehind: false, address: '二丁目 14-2', surname: '田中'
  },
  {
    id: 'L4', side: -1, zStart: -5.0, zEnd: -13.6, setback: 0.8,
    floors: 2, wallType: 'wood_aged', lowerCladding: 'wood_dark', roofStyle: 'gable_perp',
    height1: 2.85, height2: 2.75, depth: 7.8, fenceType: 'block_wood', fenceHeight: 1.5,
    litWindows: [true, false], hasPorchLight: true, hasAC: true, hasPlants: true,
    hasTreeBehind: true, treeType: 'broadleaf', address: '二丁目 12-9', surname: '渡辺'
  },
  {
    id: 'L5', side: -1, zStart: -14.2, zEnd: -23.0, setback: 0.45,
    floors: 2, wallType: 'mortar_grey', lowerCladding: 'tin_corrugated', roofStyle: 'hip',
    height1: 2.75, height2: 2.6, depth: 7.6, fenceType: 'block_gate', fenceHeight: 1.48,
    litWindows: [false, true], hasPorchLight: true, hasAC: true, hasPlants: true,
    hasTreeBehind: true, treeType: 'pine', address: '二丁目 12-7', surname: '伊藤'
  },
  {
    id: 'L6', side: -1, zStart: -23.5, zEnd: -32.4, setback: 0.7,
    floors: 2, wallType: 'mortar_taupe', lowerCladding: 'wood_weathered', roofStyle: 'gable_parallel',
    height1: 2.8, height2: 2.55, depth: 7.8, fenceType: 'block_wood', fenceHeight: 1.52,
    litWindows: [true, false], hasPorchLight: false, hasAC: true, hasPlants: true,
    hasTreeBehind: true, treeType: 'broadleaf', address: '二丁目 12-5', surname: '山本'
  },
  {
    id: 'L7', side: -1, zStart: -33.0, zEnd: -43.0, setback: 0.5,
    floors: 2, wallType: 'mortar_stained', lowerCladding: 'wood_dark', roofStyle: 'hip',
    height1: 2.75, height2: 2.7, depth: 8.0, fenceType: 'block_gate', fenceHeight: 1.45,
    litWindows: [true, true], hasPorchLight: true, hasAC: false, hasPlants: true,
    hasTreeBehind: false, address: '二丁目 12-3', surname: '中村'
  },

  // ================= RIGHT SIDE (side = +1) =================
  {
    id: 'R0', side: 1, zStart: 32.0, zEnd: 22.8, setback: 0.4,
    floors: 2, wallType: 'mortar_taupe', lowerCladding: 'wood_dark', roofStyle: 'gable_parallel',
    height1: 2.75, height2: 2.6, depth: 7.6, fenceType: 'block_gate', fenceHeight: 1.45,
    litWindows: [true, false], hasPorchLight: true, hasAC: true, hasPlants: true,
    hasTreeBehind: false, address: '二丁目 15-7', surname: '小林'
  },
  {
    id: 'R1', side: 1, zStart: 22.3, zEnd: 13.0, setback: 0.62,
    floors: 2, wallType: 'mortar_cream', lowerCladding: 'wood_dark', roofStyle: 'gable_parallel',
    height1: 2.75, height2: 2.55, depth: 8.2, fenceType: 'open_apron', fenceHeight: 1.35,
    litWindows: [true, false], hasPorchLight: true, hasAC: true, hasPlants: true,
    hasTreeBehind: true, treeType: 'pine', address: '二丁目 15-5', surname: '加藤'
  },
  {
    id: 'R2', side: 1, zStart: 12.6, zEnd: 4.0, setback: 0.88,
    floors: 2, wallType: 'mortar_grey', lowerCladding: 'wood_weathered', roofStyle: 'hip',
    height1: 2.65, height2: 2.38, depth: 7.8, fenceType: 'block_gate', fenceHeight: 1.55,
    litWindows: [true, true], hasPorchLight: true, hasAC: true, hasPlants: true,
    hasTreeBehind: true, treeType: 'broadleaf', address: '二丁目 15-3', surname: '吉田'
  },
  {
    id: 'R3', side: 1, zStart: 3.5, zEnd: -5.4, setback: 0.5,
    floors: 2, wallType: 'mortar_taupe', lowerCladding: 'none', roofStyle: 'gable_perp',
    height1: 2.85, height2: 2.6, depth: 7.6, fenceType: 'block_wood', fenceHeight: 1.5,
    litWindows: [false, true], hasPorchLight: false, hasAC: true, hasPlants: true,
    hasTreeBehind: false, address: '二丁目 15-1', surname: '山田'
  },
  {
    id: 'R4', side: 1, zStart: -5.9, zEnd: -14.8, setback: 0.85,
    floors: 2, wallType: 'mortar_stained', lowerCladding: 'wood_dark', roofStyle: 'hip',
    height1: 2.8, height2: 2.7, depth: 8.2, fenceType: 'open_apron', fenceHeight: 1.4,
    litWindows: [true, true], hasPorchLight: true, hasAC: true, hasPlants: true,
    hasTreeBehind: true, treeType: 'pine', address: '二丁目 13-8', surname: '佐々木'
  },
  {
    id: 'R5', side: 1, zStart: -15.3, zEnd: -24.0, setback: 0.42,
    floors: 2, wallType: 'wood_aged', lowerCladding: 'wood_dark', roofStyle: 'gable_parallel',
    height1: 2.75, height2: 2.55, depth: 7.5, fenceType: 'block_gate', fenceHeight: 1.48,
    litWindows: [false, false], hasPorchLight: true, hasAC: true, hasPlants: true,
    hasTreeBehind: false, address: '二丁目 13-6', surname: '山口'
  },
  {
    id: 'R6', side: 1, zStart: -24.5, zEnd: -33.5, setback: 0.65,
    floors: 2, wallType: 'mortar_cream', lowerCladding: 'wood_weathered', roofStyle: 'hip',
    height1: 2.8, height2: 2.65, depth: 7.8, fenceType: 'block_wood', fenceHeight: 1.52,
    litWindows: [true, false], hasPorchLight: true, hasAC: true, hasPlants: true,
    hasTreeBehind: true, treeType: 'broadleaf', address: '二丁目 13-4', surname: '松本'
  },
  {
    id: 'R7', side: 1, zStart: -34.0, zEnd: -44.0, setback: 0.55,
    floors: 2, wallType: 'mortar_grey', lowerCladding: 'tin_corrugated', roofStyle: 'gable_parallel',
    height1: 2.85, height2: 2.7, depth: 8.0, fenceType: 'low_block', fenceHeight: 1.35,
    litWindows: [false, true], hasPorchLight: false, hasAC: false, hasPlants: true,
    hasTreeBehind: true, treeType: 'pine', address: '二丁目 13-2', surname: '井上'
  },
];

// Utility pole placements staggered along the curving alley
export const POLE_OFFSET = GUTTER_OUTER - 0.125;
export const POLE_SPECS = [
  { id: 'P0', z: 25.5, side: 1, height: 10.6, hasTransformer: false, hasStreetlight: true,  lightWarmth: 1.0 },
  { id: 'P1', z: 13.4, side: -1, height: 11.2, hasTransformer: true,  hasStreetlight: true,  lightWarmth: 0.95 },
  { id: 'P2', z: 5.0,  side: 1, height: 10.4, hasTransformer: false, hasStreetlight: false, lightWarmth: 1.0 },
  { id: 'P3', z: -4.2, side: -1, height: 10.8, hasTransformer: false, hasStreetlight: true,  lightWarmth: 0.92 },
  { id: 'P4', z: -13.5, side: 1, height: 11.1, hasTransformer: true,  hasStreetlight: true,  lightWarmth: 1.0 },
  { id: 'P5', z: -25.8, side: -1, height: 10.5, hasTransformer: false, hasStreetlight: true,  lightWarmth: 0.96 },
  { id: 'P6', z: -38.5, side: 1, height: 10.8, hasTransformer: true,  hasStreetlight: true,  lightWarmth: 0.94 },
];

// Distant car parked/idling near the far bend, facing toward the viewer (+Z)
export const CAR_POSE = (() => {
  const z = -34.5;
  const u = 0.22;
  const pos = alleyToWorld(z, u, getRoadHeight(u));
  const fwd = getForwardTangent(z);
  // Facing back toward viewer (+Z, opposite to alley forward -Z)
  const yaw = Math.atan2(-fwd.x, -fwd.z) - 0.06;
  return { z, u, position: pos, yaw };
})();

// Streetlight world specs derived from poles for GI / shader reflection / light placement
export function getStreetlightWorldPositions() {
  return POLE_SPECS.filter((p) => p.hasStreetlight).map((p) => {
    const uPole = p.side * POLE_OFFSET;
    const base = alleyToWorld(p.z, uPole, 0);
    const right = getRightNormal(p.z);
    // Keep the diffuser at u = ±1.09 m over the carriageway.
    const lampPos = base.clone().addScaledVector(right, -p.side * (POLE_OFFSET - 1.09));
    lampPos.y = 4.45;
    return {
      id: p.id,
      z: p.z,
      side: p.side,
      poleBase: base,
      lampPos,
      warmth: p.lightWarmth
    };
  });
}

// Player starting spawn (eye-level ~1.58m looking down the curving wet alley)
export const PLAYER_SPAWN = {
  z: 21.25,
  u: -0.15,
  eyeHeight: 1.58,
  yaw: -0.035,
  pitch: 0.095
};
