import * as THREE from 'three';
import { CAR_POSE, getCenterX, getRightNormal, getRoadHeight } from '../core/alleyCurve.js';
import { createLicensePlateTexture } from '../core/textures.js';
import { mergeGroupByMaterial } from './streetProps.js';

function getTex(entry, prop = 'map') {
  if (!entry) return null;
  if (entry.isTexture) return entry;
  return entry[prop] || null;
}

/**
 * Build a smooth closed lofted shell from transverse cross-section stations ordered from -Z to +Z.
 * Each station: { z, pts: Array<[x, y]> } for the right half (x >= 0, bottom-center to top-center).
 * The left half is mirrored automatically in CCW order (looking from +Z) for exact outward normals.
 */
function buildSymmetricLoft(stations) {
  const rings = stations.map((st) => {
    const right = st.pts; // from bottom-center (x=0) up around +X to top-center (x=0)
    const ring = [];
    for (let i = 0; i < right.length; i++) {
      ring.push([right[i][0], right[i][1], st.z]);
    }
    // Mirror back down left side (skip duplicate top-center and bottom-center)
    for (let i = right.length - 2; i >= 1; i--) {
      ring.push([-right[i][0], right[i][1], st.z]);
    }
    return ring;
  });

  const S = rings.length;
  const N = rings[0].length;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let s = 0; s < S; s++) {
    const vCoord = s / (S - 1);
    for (let i = 0; i < N; i++) {
      const p = rings[s][i];
      positions.push(p[0], p[1], p[2]);
      uvs.push(i / N, vCoord);
    }
  }

  // Side quads (outward normals verified: dP_ring x dP_z points outward)
  for (let s = 0; s < S - 1; s++) {
    const rowA = s * N;
    const rowB = (s + 1) * N;
    for (let i = 0; i < N; i++) {
      const next = (i + 1) % N;
      const a = rowA + i;
      const b = rowA + next;
      const c = rowB + i;
      const d = rowB + next;
      indices.push(a, b, d, a, d, c);
    }
  }

  // Rear cap (s = 0, facing -Z)
  const rearCenterIdx = positions.length / 3;
  let ryAvg = 0;
  for (let i = 0; i < N; i++) ryAvg += rings[0][i][1];
  positions.push(0, ryAvg / N, stations[0].z);
  uvs.push(0.5, 0);
  for (let i = 0; i < N; i++) {
    const next = (i + 1) % N;
    indices.push(rearCenterIdx, next, i);
  }

  // Front cap (s = S - 1, facing +Z)
  const frontCenterIdx = positions.length / 3;
  const lastRow = (S - 1) * N;
  let fyAvg = 0;
  for (let i = 0; i < N; i++) fyAvg += rings[S - 1][i][1];
  positions.push(0, fyAvg / N, stations[S - 1].z);
  uvs.push(0.5, 1);
  for (let i = 0; i < N; i++) {
    const next = (i + 1) % N;
    indices.push(frontCenterIdx, lastRow + i, lastRow + next);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Create a realistic car wheel (radius = 0.29m, width = 0.185m) centered at origin.
 * Axle lies along local X, tire bottom sits at y = -0.29m.
 */
function createWheel(mats) {
  const wg = new THREE.Group();
  const R = 0.29;
  const W = 0.185;
  const rimR = 0.19;

  // Plump rounded rubber tire via LatheGeometry (revolved around Y, rotated onto X axle)
  const tirePts = [
    new THREE.Vector2(rimR - 0.005, -W * 0.45),
    new THREE.Vector2(R - 0.022, -W * 0.49),
    new THREE.Vector2(R - 0.004, -W * 0.41),
    new THREE.Vector2(R, -W * 0.28),
    new THREE.Vector2(R, W * 0.28),
    new THREE.Vector2(R - 0.004, W * 0.41),
    new THREE.Vector2(R - 0.022, W * 0.49),
    new THREE.Vector2(rimR - 0.005, W * 0.45)
  ];
  const tireGeo = new THREE.LatheGeometry(tirePts, 24);
  tireGeo.rotateZ(Math.PI * 0.5);
  const tire = new THREE.Mesh(tireGeo, mats.tire);
  tire.castShadow = true;
  tire.receiveShadow = true;
  wg.add(tire);

  // Inner metallic rim barrel
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(rimR, rimR, W * 0.54, 20), mats.brakeDark);
  barrel.rotation.z = Math.PI * 0.5;
  barrel.position.x = -W * 0.16;
  wg.add(barrel);

  // Outer machined alloy rim lip ring
  const lip = new THREE.Mesh(new THREE.TorusGeometry(rimR - 0.008, 0.014, 7, 22), mats.alloy);
  lip.rotation.y = Math.PI * 0.5;
  lip.position.x = W * 0.39;
  wg.add(lip);
  // Narrow moulded ribs in the sidewall and two drainage grooves across
  // the tread. Use the same finish buckets as the existing rubber and hub.
  for (const offset of [-.038,.038]) {
    const groove = new THREE.Mesh(new THREE.TorusGeometry(R-.003,.004,4,24),mats.brakeDark);
    groove.rotation.y = Math.PI*.5;
    groove.position.x = offset;
    wg.add(groove);
  }
  const sidewall = new THREE.Mesh(new THREE.TorusGeometry(.243,.0025,4,24),mats.tire);
  sidewall.rotation.y = Math.PI*.5;
  sidewall.position.x = W*.485;
  wg.add(sidewall);

  // Brake rotor disc recessed behind spokes
  const rotor = new THREE.Mesh(new THREE.CylinderGeometry(0.135, 0.135, 0.018, 18), mats.brakeRotor);
  rotor.rotation.z = Math.PI * 0.5;
  rotor.position.x = W * 0.16;
  wg.add(rotor);

  // Center alloy hub + 6 sculpted alloy spokes
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.052, 0.045, 12), mats.alloy);
  hub.rotation.z = Math.PI * 0.5;
  hub.position.x = W * 0.36;
  wg.add(hub);

  const spokeGeo = new THREE.BoxGeometry(0.022, rimR - 0.04, 0.026);
  for (let s = 0; s < 6; s++) {
    const ang = (s / 6) * Math.PI * 2;
    const spoke = new THREE.Mesh(spokeGeo, mats.alloy);
    const midR = 0.105;
    spoke.position.set(W * 0.37, Math.cos(ang) * midR, Math.sin(ang) * midR);
    spoke.rotation.x = ang;
    wg.add(spoke);
    const bolt = new THREE.Mesh(new THREE.CylinderGeometry(.007,.008,.011,6),mats.brakeRotor);
    bolt.position.set(.091,Math.cos(ang)*.032,Math.sin(ang)*.032);
    bolt.rotation.z = Math.PI*.5;
    wg.add(bolt);
  }

  return wg;
}

/**
 * Create a soft Fresnel-faded additive volumetric headlight beam cone ShaderMaterial.
 */
function createVolumetricBeamMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    uniforms: {
      uColorNear: { value: new THREE.Color(0xffecc9) },
      uColorFar: { value: new THREE.Color(0xffc98c) },
      uOpacity: { value: 0.028 }
    },
    vertexShader: /* glsl */ `
      varying float vT;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vAxisView;
      void main() {
        // uv.y = 1 at narrow headlight tip, 0 at far open mouth -> convert to 0 near .. 1 far
        vT = 1.0 - uv.y;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        vAxisView = normalize(mat3(modelViewMatrix) * vec3(0.0, 0.0, 1.0));
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColorNear;
      uniform vec3 uColorFar;
      uniform float uOpacity;
      varying float vT;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      varying vec3 vAxisView;
      void main() {
        vec3 N = normalize(vNormalView);
        vec3 V = normalize(vViewPos);
        // Soft Fresnel silhouette dissolve so cone edges never look hard
        float ndv = abs(dot(N, V));
        float edgeFade = pow(clamp(ndv, 0.0, 1.0), 2.4);
        // Fade cleanly when viewed nearly head-on down the beam axis (prevents milky white fog box!)
        float headOnFade = 1.0 - smoothstep(0.72, 0.985, abs(dot(V, normalize(vAxisView))));
        // Gentle near-lens ramp + smooth inverse-power distance decay
        float nearFade = smoothstep(0.0, 0.14, vT);
        float farFade = pow(clamp(1.0 - vT, 0.0, 1.0), 2.2);
        float alpha = edgeFade * headOnFade * nearFade * farFade * uOpacity;
        vec3 col = mix(uColorNear, uColorFar, smoothstep(0.0, 0.85, vT));
        // AdditiveBlending already multiplies the source colour by alpha.
        gl_FragColor = vec4(col, alpha);
      }
    `
  });
}

// Insert sections along the wheel arches. The lower body folds in behind
// each tyre, so the painted panels do not cut through the alloy spokes.
function wheelArchSections(stations, axles) {
  const outline = stations.map(s => s.z);
  for (const z of axles) {
    for (let i = 0; i <= 14; i++) outline.push(z - 0.338 * Math.cos(i * Math.PI / 14));
    outline.push(z - 0.354, z + 0.354);
  }
  return outline.sort((a, b) => a - b).map(z => {
    const i = Math.max(1, stations.findIndex(s => s.z >= z));
    const a = stations[i - 1], b = stations[i];
    const t = (z - a.z) / (b.z - a.z);
    const pts = a.pts.map(([x, y], j) => [
      THREE.MathUtils.lerp(x, b.pts[j][0], t),
      THREE.MathUtils.lerp(y, b.pts[j][1], t)
    ]);
    const dz = Math.min(...axles.map(v => Math.abs(v - z)));
    const [sill, hip] = [pts[1], pts[2]];
    if (dz <= 0.3381) {
      const arch = 0.30 + Math.sqrt(Math.max(0, 0.338 ** 2 - dz ** 2));
      sill[0] = 0.594;
      hip[1] = Math.max(arch + 0.04, hip[1]);
      pts.splice(2, 0, [0.594, arch], [hip[0] + 0.006, arch]);
    } else {
      const interp = v => [sill[0] + v * (hip[0] - sill[0]), sill[1] + v * (hip[1] - sill[1])];
      pts.splice(2, 0, interp(0.2), interp(0.55));
    }
    return { z, pts };
  });
}

// Height of the crowned pavement under a point in the car's coordinate system.
function groundY(x, z, transform) {
  const p = new THREE.Vector3(x, 0, z).applyMatrix4(transform);
  let s = p.z;
  for (let i = 0; i < 2; i++) {
    const right = getRightNormal(s);
    const u = (p.x - getCenterX(s)) * right.x + (p.z - s) * right.z;
    s = p.z - right.z * u;
  }
  const right = getRightNormal(s);
  return getRoadHeight((p.x - getCenterX(s)) * right.x + (p.z - s) * right.z) - p.y;
}

// The paint and sky reflections under a parked car should be occluded even
// where the low-angle solar shadow falls outside the footprint. Evaluate the
// short-range occlusion of the chassis and the four tyre patches on a small,
// road-conforming grid. Vertex alpha avoids a new texture or a shadow pass.
function buildCarContact(transform, track, axles) {
  const geo = new THREE.PlaneGeometry(2.5, 4.8, 26, 42);
  geo.rotateX(-Math.PI * 0.5);
  const { position } = geo.attributes;
  const rgba = [];
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i);
    position.setY(i, groundY(x, z, transform) + 0.0014);
    const radial = (Math.abs(x) / 1.24) ** 4 + (Math.abs(z) / 2.39) ** 4;
    const body = 0.72 * (1 - THREE.MathUtils.smoothstep(radial, 0.005, 0.88));
    const dz = Math.min(...axles.map(az => Math.abs(az - z)));
    const tire = Math.exp(-(((Math.abs(x) - track) / 0.135) ** 2 + (dz / 0.23) ** 2));
    rgba.push(1, 1, 1, 1 - (1 - body) * (1 - 0.95 * tire));
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(rgba, 4));
  const shadow = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, vertexColors: true, color: 0x07080b,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  }));
  shadow.name = 'Chassis and tire contact';
  shadow.userData.skipReflection = true;
  shadow.renderOrder = -1;
  return shadow;
}

/**
 * Build a realistic idling Japanese compact hatchback (~3.85m L x 1.64m W x 1.54m H)
 * placed at CAR_POSE, with blazing warm-white headlights, volumetric mist beams, and SpotLights.
 */
export function buildCar(textures = {}, applyAlleyGI = null) {
  const applyGI = typeof applyAlleyGI === 'function' ? applyAlleyGI : (m) => m;
  const group = new THREE.Group();
  group.name = 'DistantJapaneseCompactCar';
  group.position.copy(CAR_POSE.position);
  group.rotation.y = CAR_POSE.yaw;
  group.updateMatrix();

  // Sprung chassis group (vibrates subtly on idle while wheels remain grounded)
  const chassis = new THREE.Group();
  chassis.name = 'CarChassis';
  const wheels = new THREE.Group();

  // ---------------- Automotive PBR Materials ----------------
  const paintMat = applyGI(
    new THREE.MeshPhysicalMaterial({
      color: 0x8b867f, // wet metallic warm pewter / silver-taupe
      metalness: 0.55,
      roughness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 1.4
    }),
    { wetSplashHeight: 0.36, grimeStrength: 0.25, bounceStrength: 1.1 }
  );

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0a1018,
    metalness: 0.08,
    roughness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.85,
    transparent: true,
    depthWrite: false,
    opacity: 0.86
  });

  const trimBlackMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0x17191d,
      roughness: 0.42,
      metalness: 0.15
    }),
    { wetSplashHeight: 0.42, grimeStrength: 0.3 }
  );

  const grilleMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0x111317,
      roughness: 0.52,
      metalness: 0.25
    }),
    { wetSplashHeight: 0.35, grimeStrength: 0.25 }
  );

  const chromeMat = applyGI(
    new THREE.MeshStandardMaterial({
      color: 0xd8dce0,
      metalness: 0.92,
      roughness: 0.14
    }),
    { wetSplashHeight: 0.25, grimeStrength: 0.15 }
  );

  const interiorMat = new THREE.MeshStandardMaterial({
    color: 0x14161b,
    roughness: 0.88,
    metalness: 0.04
  });

  const headlightEmissiveMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffe7c3).multiplyScalar(5.8) });
  const projectorMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff8e6).multiplyScalar(21) });

  const lensCoverMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.05,
    metalness: 0.0,
    clearcoat: 1.0,
    transparent: true,
    depthWrite: false,
    opacity: 0.16
  });

  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0x6b0b08,
    emissive: 0xcc1a12,
    emissiveIntensity: 2.5,
    roughness: 0.18,
    metalness: 0.1
  });

  const wheelMats = {
    tire: applyGI(new THREE.MeshStandardMaterial({ color: 0x17181c, roughness: 0.70, metalness: 0.04 }), { wetSplashHeight: 0.30, grimeStrength: 0.35 }),
    alloy: applyGI(new THREE.MeshStandardMaterial({ color: 0xc5cad0, roughness: 0.24, metalness: 0.86 }), { wetSplashHeight: 0.22, grimeStrength: 0.2 }),
    brakeDark: new THREE.MeshStandardMaterial({ color: 0x121418, roughness: 0.8, metalness: 0.3 }),
    brakeRotor: new THREE.MeshStandardMaterial({ color: 0x5c6066, roughness: 0.45, metalness: 0.75 })
  };

  // ---------------- 1. Sculpted Lower Body Shell (3.85m L x 1.64m W) ----------------
  // Stations ordered from rear bumper (-1.925) to front nose (+1.925)
  const lowerStations = [
    // Rear bumper tip
    { z: -1.925, pts: [[0, 0.30], [0.50, 0.32], [0.64, 0.50], [0.64, 0.78], [0.56, 0.90], [0, 0.91]] },
    // Rear bumper shoulder
    { z: -1.78,  pts: [[0, 0.24], [0.68, 0.26], [0.78, 0.48], [0.79, 0.80], [0.73, 0.93], [0, 0.94]] },
    // Rear wheel arch zone
    { z: -1.42,  pts: [[0, 0.22], [0.73, 0.23], [0.82, 0.50], [0.81, 0.82], [0.76, 0.94], [0, 0.95]] },
    // Rear door
    { z: -0.75,  pts: [[0, 0.21], [0.74, 0.22], [0.82, 0.50], [0.81, 0.82], [0.76, 0.93], [0, 0.94]] },
    // Mid cabin / front door
    { z: 0.18,   pts: [[0, 0.21], [0.74, 0.22], [0.82, 0.49], [0.81, 0.81], [0.76, 0.91], [0, 0.92]] },
    // Windshield cowl base
    { z: 0.86,   pts: [[0, 0.21], [0.74, 0.22], [0.82, 0.48], [0.81, 0.79], [0.75, 0.89], [0, 0.91]] },
    // Mid hood slope (front axle area)
    { z: 1.38,   pts: [[0, 0.22], [0.72, 0.23], [0.81, 0.46], [0.79, 0.73], [0.70, 0.81], [0, 0.84]] },
    // Front hood leading edge / headlights
    { z: 1.76,   pts: [[0, 0.23], [0.66, 0.24], [0.75, 0.44], [0.73, 0.65], [0.64, 0.73], [0, 0.76]] },
    // Front bumper rounding
    { z: 1.88,   pts: [[0, 0.24], [0.56, 0.26], [0.66, 0.44], [0.64, 0.61], [0.55, 0.68], [0, 0.70]] },
    // Front nose tip
    { z: 1.925,  pts: [[0, 0.27], [0.42, 0.29], [0.52, 0.43], [0.50, 0.56], [0.42, 0.62], [0, 0.64]] }
  ];
  const axleZs = [1.22, -1.16];
  const lowerBodyGeo = buildSymmetricLoft(wheelArchSections(lowerStations, axleZs));
  const lowerBodyMesh = new THREE.Mesh(lowerBodyGeo, paintMat);
  lowerBodyMesh.castShadow = true;
  lowerBodyMesh.receiveShadow = true;
  chassis.add(lowerBodyMesh);

  // ---------------- 2. Tapered Greenhouse Cabin (Glass + Painted Roof & A/B/C Pillars) ----------------
  // Glass core loft with automotive tumblehome taper (beltline half-width ~0.74m -> roof ~0.57m)
  const glassStations = [
    { z: -1.72, pts: [[0, 0.90], [0.64, 0.91], [0.60, 1.12], [0.55, 1.36], [0, 1.40]] },
    { z: -1.48, pts: [[0, 0.91], [0.72, 0.92], [0.66, 1.22], [0.57, 1.47], [0, 1.50]] },
    { z: -0.65, pts: [[0, 0.91], [0.74, 0.92], [0.67, 1.24], [0.58, 1.49], [0, 1.53]] },
    { z: 0.25,  pts: [[0, 0.90], [0.74, 0.91], [0.67, 1.23], [0.57, 1.47], [0, 1.50]] },
    { z: 0.66,  pts: [[0, 0.89], [0.74, 0.90], [0.70, 1.07], [0.65, 1.19], [0, 1.22]] },
    { z: 0.93,  pts: [[0, 0.87], [0.71, 0.88], [0.69, 0.92], [0.65, 0.94], [0, 0.96]] }
  ];
  const glassMesh = new THREE.Mesh(buildSymmetricLoft(glassStations), glassMat);
  glassMesh.castShadow = false;
  chassis.add(glassMesh);

  // Subtle dark interior silhouette (dashboard, steering wheel, dual front seats & headrests)
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.30, 0.22, 0.34), interiorMat);
  dash.position.set(0, 0.98, 0.56);
  chassis.add(dash);

  // Japanese right-hand-drive steering wheel (+X is left when facing +Z, so driver is on -X side!)
  const wheelRim = new THREE.Mesh(new THREE.TorusGeometry(0.145, 0.017, 6, 16), interiorMat);
  wheelRim.position.set(-0.34, 1.07, 0.32);
  wheelRim.rotation.x = 0.35;
  chassis.add(wheelRim);

  for (const sx of [-0.34, 0.34]) {
    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 0.12), interiorMat);
    seatBack.position.set(sx, 1.08, -0.14);
    seatBack.rotation.x = -0.18;
    chassis.add(seatBack);

    const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.09), interiorMat);
    headrest.position.set(sx, 1.36, -0.18);
    chassis.add(headrest);
  }

  // Painted domed roof cap + rear hatchback spoiler lip sitting cleanly proud of glass
  const roofStations = [
    { z: -1.58, pts: [[0, 1.45], [0.56, 1.44], [0.57, 1.48], [0, 1.50]] },
    { z: -1.36, pts: [[0, 1.48], [0.58, 1.47], [0.58, 1.51], [0, 1.535]] },
    { z: -0.45, pts: [[0, 1.50], [0.59, 1.49], [0.59, 1.525], [0, 1.555]] },
    { z: 0.28,  pts: [[0, 1.47], [0.58, 1.46], [0.57, 1.50], [0, 1.525]] },
    { z: 0.36,  pts: [[0, 1.44], [0.54, 1.43], [0.52, 1.46], [0, 1.48]] }
  ];
  const roofMesh = new THREE.Mesh(buildSymmetricLoft(roofStations), paintMat);
  roofMesh.castShadow = true;
  roofMesh.receiveShadow = true;
  chassis.add(roofMesh);

  // Helper: sculpted pillar strut between two points
  const addPillar = (p0, p1, sx, sz, mat) => {
    const diff = new THREE.Vector3().subVectors(p1, p0);
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, diff.length(), sz), mat);
    m.position.addVectors(p0, p1).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.normalize());
    m.castShadow = true;
    chassis.add(m);
  };
  // All trim is baked into existing paint, chrome and rubber batches.
  function trim(mat,x,y,z,w,h,d,rx=0,ry=0,rz=0) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat);
    mesh.position.set(x,y,z);
    mesh.rotation.set(rx,ry,rz,'YXZ');
    chassis.add(mesh);
    return mesh;
  }

  // Interior rear-view mirror and the dark ceramic band above it.
  trim(interiorMat,0,1.418,.383,.023,.096,.023);
  trim(interiorMat,0,1.371,.38,.234,.061,.028,0,-.154);
  trim(trimBlackMat,0,1.466,.355,1.111,.024,.034,.22);

  for (const side of [-1, 1]) {
    // Painted A-pillars (front windshield frame)
    addPillar(
      new THREE.Vector3(side * 0.725, 0.89, 0.90),
      new THREE.Vector3(side * 0.575, 1.485, 0.29),
      0.068,
      0.088,
      paintMat
    );
    // Matte-black B-pillars (center door divider)
    addPillar(
      new THREE.Vector3(side * 0.745, 0.90, -0.18),
      new THREE.Vector3(side * 0.585, 1.495, -0.18),
      0.042,
      0.095,
      trimBlackMat
    );
    // Wide painted C-pillars (hatchback rear shoulder)
    addPillar(
      new THREE.Vector3(side * 0.725, 0.91, -1.56),
      new THREE.Vector3(side * 0.585, 1.475, -1.40),
      0.068,
      0.24,
      paintMat
    );
    // Roof side drip rails
    addPillar(
      new THREE.Vector3(side * 0.585, 1.495, 0.28),
      new THREE.Vector3(side * 0.585, 1.48, -1.46),
      0.045,
      0.045,
      paintMat
    );
    trim(trimBlackMat,side*.747,.917,-.398,.027,.027,2.256,.008);
    trim(chromeMat,side*.763,.91,-.398,.009,.011,2.217,.008);
    trim(trimBlackMat,side*.762,.264,.034,.036,.068,1.644);
    // Recessed panel line running along the curved hood.
    const seam = [[.605,.902,.90],[.601,.821,1.38],[.562,.74,1.76],[.486,.694,1.88]];
    for(let i=1;i<seam.length;i++){
      const edge = ([x,y,z])=>new THREE.Vector3(side*x,y,z);
      addPillar(edge(seam[i-1]),edge(seam[i]),.005,.006,trimBlackMat);
    }
    // Matte cowl vents along the foot of the windscreen.
    for(let i=0;i<8;i++)trim(grilleMat,side*(.115+i*.052),.905-i*.0014,.966,.029,.009,.05,.128);
  }

  // ---------------- 3. Wheel Wells, Arched Fender Flares & 4 Grounded Wheels ----------------
  const wheelTrackX = 0.725;
  const wheelR = 0.29;
  group.add(buildCarContact(group.matrix, wheelTrackX, axleZs));

  for (const az of axleZs) {
    for (const side of [-1, 1]) {
      // Dark inner wheel well liner tucked into body
      const well = new THREE.Mesh(new THREE.CylinderGeometry(0.336, 0.336, 0.046, 18), trimBlackMat);
      well.rotation.z = Math.PI * 0.5;
      well.position.set(side * 0.59, wheelR + 0.056, az);
      chassis.add(well);

      // Sculpted arched fender flare lip framing the tire opening
      const flare = new THREE.Mesh(
        new THREE.TorusGeometry(0.342, 0.017, 5, 18, Math.PI * 1.04),
        paintMat
      );
      flare.rotation.y = Math.PI * 0.5;
      flare.rotation.z = -0.02;
      flare.position.set(side * 0.821, wheelR + 0.012, az);
      if (az > 0) flare.rotation.y += side * 0.047;
      chassis.add(flare);

      // Grounded wheel (mounted on `group`, NOT `chassis`, so tires stay firmly planted at y = 0!)
      const wheel = createWheel(wheelMats);
      const axleY = wheelR + groundY(side * wheelTrackX, az, group.matrix) - 0.002;
      wheel.position.set(side * wheelTrackX, axleY, az);
      if (side < 0) wheel.rotation.y = Math.PI; // alloy spokes always face outward!
      wheels.add(wheel);
    }
  }

  // Dark underbody floor tray so low camera angles never see hollow underside
  const undertray = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.06, 3.45), trimBlackMat);
  undertray.position.set(0, 0.22, 0);
  chassis.add(undertray);

  // ---------------- 4. Front Fascia: Grille, Chrome Bar, Plate & Swept Headlights ----------------
  // Dark upper grille opening + horizontal chrome accent bar + center emblem
  const upperGrille = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.13, 0.058), grilleMat);
  upperGrille.position.set(0, 0.595, 1.902);
  chassis.add(upperGrille);

  const chromeBar = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.022, 0.022), chromeMat);
  chromeBar.position.set(0, 0.61, 1.934);
  chassis.add(chromeBar);

  const emblem = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.018, 16), chromeMat);
  emblem.rotation.x = Math.PI * 0.5;
  emblem.position.set(0, 0.608, 1.940);
  chassis.add(emblem);
  const inset = new THREE.Mesh(new THREE.CylinderGeometry(.033,.033,.005,20),grilleMat);
  inset.rotation.x = Math.PI*.5;
  inset.position.set(0,.608,1.95);
  chassis.add(inset);
  for(const side of [-1,1]){
    trim(chromeMat,side*.011,.609,1.954,.009,.038,.004,0,0,-side*.54);
    for(let n=1;n<=10;n++){
      trim(trimBlackMat,side*(n*.035+.032),.587,1.933,.008,.095,.006,0,0,-side*.27);
    }
    trim(chromeMat,side*.38,.249,1.934,.278,.011,.014);
  }

  // Lower front bumper air dam & fog-lamp recesses
  const lowerDam = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.13, 0.058), grilleMat);
  lowerDam.position.set(0, 0.32, 1.902);
  chassis.add(lowerDam);
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.965, 0.012, 0.009), trimBlackMat);
    fin.position.set(0, 0.276 + i * 0.03, 1.932);
    chassis.add(fin);
  }

  for (const side of [-1, 1]) {
    const fogRecess = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.11, 0.05), grilleMat);
    fogRecess.position.set(side * 0.60, 0.36, 1.868);
    fogRecess.rotation.y = side * 0.24;
    chassis.add(fogRecess);
    const insert = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.038, 0.012, 12), chromeMat);
    insert.rotation.set(Math.PI / 2, side * 0.24, 0, 'YXZ');
    insert.position.set(side * 0.607, 0.36, 1.894);
    chassis.add(insert);
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.031, 0.012, 12), glassMat);
    glass.rotation.copy(insert.rotation);
    glass.position.set(side * 0.61, 0.36, 1.897);
    chassis.add(glass);
  }

  // Authentic Japanese front & rear license plates (品川 530)
  const plateTex = typeof createLicensePlateTexture === 'function'
    ? createLicensePlateTexture('品川 530')
    : null;
  const plateMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: plateTex,
    roughness: 0.34,
    metalness: 0.12
  });

  const frontPlateFrame = new THREE.Mesh(new THREE.BoxGeometry(0.346, 0.178, 0.014), trimBlackMat);
  frontPlateFrame.position.set(0, 0.445, 1.931);
  chassis.add(frontPlateFrame);

  const frontPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.165), plateMat);
  frontPlate.position.set(0, 0.445, 1.940);
  chassis.add(frontPlate);
  for(const side of [-1,1]){
    const screw = new THREE.Mesh(new THREE.CylinderGeometry(.007,.008,.004,6),chromeMat);
    screw.position.set(side*.113,.508,1.943);
    screw.rotation.x = Math.PI*.5;
    chassis.add(screw);
  }

  const rearPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.33, 0.165), plateMat);
  rearPlate.position.set(0, 0.56, -1.928);
  rearPlate.rotation.y = Math.PI;
  chassis.add(rearPlate);

  // ---------------- 5. Exterior Details: Mirrors, Wipers, Handles, Antenna, Taillights ----------------
  // Aerodynamic side mirrors
  for (const side of [-1, 1]) {
    const mirrorG = new THREE.Group();
    mirrorG.position.set(side * 0.80, 0.94, 0.54);
    const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.04, 0.07), trimBlackMat);
    stalk.position.set(side * 0.03, 0.0, 0);
    mirrorG.add(stalk);

    const cap = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 6), paintMat);
    cap.scale.set(0.089, 0.052, 0.066);
    cap.position.set(side * 0.105, 0.035, -0.015);
    cap.rotation.y = side * 0.14;
    cap.castShadow = true;
    mirrorG.add(cap);
    const rim = new THREE.Mesh(new THREE.SphereGeometry(1,12,6),trimBlackMat);
    rim.scale.set(.087,.048,.022);
    rim.position.set(side*.105,.033,-.056);
    mirrorG.add(rim);
    const mirror = new THREE.Mesh(new THREE.SphereGeometry(1,12,6),chromeMat);
    mirror.scale.set(.074,.04,.012);
    mirror.position.set(side*.105,.034,-.071);
    mirrorG.add(mirror);
    chassis.add(mirrorG);

    // Sculpted door handles (front & rear doors)
    for (const hz of [0.02, -0.78]) {
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.028, 0.145), paintMat);
      handle.position.set(side * 0.822, 0.815, hz);
      chassis.add(handle);
    }

    // Subtle recessed door seam groove lines
    for (const sz of [0.64, -0.18, -1.04]) {
      const seam = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.56, 0.006), trimBlackMat);
      seam.position.set(side * 0.816, 0.58, sz);
      chassis.add(seam);
    }
  }

  // Windshield wipers resting at base of front glass
  for (const [wx, rotZ] of [[-0.29, -0.035], [0.265, -0.057]]) {
    // Rest the two blades against the slope of the outer pane.
    trim(trimBlackMat,wx,.993,.912,.492,.014,.015,.76,rotZ,rotZ);
    const pivot = new THREE.Vector3(wx-.182,.926,.941);
    const link = new THREE.Vector3(wx,.996,.917);
    addPillar(pivot,link,.012,.013,trimBlackMat);
    trim(trimBlackMat,pivot.x,pivot.y,pivot.z,.042,.041,.032,.75);
  }

  // Roof shark-fin antenna
  const fin = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.11, 4), paintMat);
  fin.position.set(0, 1.565, -1.12);
  fin.rotation.x = -0.58;
  fin.scale.set(0.55, 1.0, 1.5);
  chassis.add(fin);

  // Rear wrapped hatchback taillights (dim warm red glow)
  for (const side of [-1, 1]) {
    const tailG = new THREE.Group();
    tailG.position.set(side * 0.65, 0.86, -1.875);
    tailG.rotation.y = -side * 0.25;
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.06), trimBlackMat);
    tailG.add(housing);
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.24, 0.04), taillightMat);
    lens.position.z = -0.02;
    tailG.add(lens);
    chassis.add(tailG);
  }

  // High-mount center rear stop bar & exhaust tailpipe
  const highBrake = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.026, 0.025), taillightMat);
  highBrake.position.set(0, 1.465, -1.59);
  chassis.add(highBrake);

  const exhaust = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.16, 10), chromeMat);
  exhaust.rotation.x = Math.PI * 0.5;
  exhaust.position.set(-0.46, 0.24, -1.86);
  chassis.add(exhaust);

  // ---------------- 6. HEADLIGHTS ON: Emissive Lenses, Halos, Volumetric Cones & SpotLights ----------------
  const haloTex = getTex(textures.haloSprite);
  const beamMat = createVolumetricBeamMaterial();
  const beamLength = 9.2;
  const beamGeo = new THREE.CylinderGeometry(0.11, 1.42, beamLength, 24, 1, true);
  // Orient open cone so narrow tip (y=+L/2, uv.y=1) is at z=0 and beam opens forward along +Z (y=-L/2 -> z=+L)
  beamGeo.rotateX(-Math.PI * 0.5);
  beamGeo.translate(0, 0, beamLength * 0.5);

  const haloSprites = [];
  const headlightLocalPts = [
    new THREE.Vector3(-0.56, 0.64, 1.842),
    new THREE.Vector3(0.56, 0.64, 1.842)
  ];

  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    const hlPos = headlightLocalPts[i];

    // Contoured swept-back headlight housing
    const hlGroup = new THREE.Group();
    hlGroup.position.copy(hlPos);
    hlGroup.rotation.y = side * 0.24;

    const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.145, 0.11), trimBlackMat);
    hlGroup.add(bezel);

    // Separate emitter and reflector keep a bright core under filmic tone mapping.
    const reflector = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.092, 0.03), headlightEmissiveMat);
    reflector.position.set(0, 0, 0.044);
    hlGroup.add(reflector);

    const projector = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.028, 14), projectorMat);
    projector.rotation.x = Math.PI * 0.5;
    projector.position.set(side * 0.04, 0, 0.055);
    hlGroup.add(projector);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(.045,.005,6,22),chromeMat);
    ring.position.set(side*.04,0,.066);
    hlGroup.add(ring);
    for(const s of [-1,1]){
      const bevel = new THREE.Mesh(new THREE.BoxGeometry(.291,.009,.014),chromeMat);
      bevel.position.set(0,s*.058,.06);
      hlGroup.add(bevel);
    }
    for(let j=0;j<4;j++){
      const flute = new THREE.Mesh(new THREE.BoxGeometry(.004,.082,.007),chromeMat);
      flute.position.set(-side*(.041+j*.024),0,.064);
      hlGroup.add(flute);
    }

    // Clear curved lens cover
    const cover = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.132, 0.024), lensCoverMat);
    cover.position.set(0, 0, 0.062);
    hlGroup.add(cover);

    chassis.add(hlGroup);

    // Tight crisp additive Mie-scatter lens halo sprite (keeps both headlights & grille distinct!)
    if (haloTex) {
      const hMat = new THREE.SpriteMaterial({
        map: haloTex,
        color: 0xffe4b8,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const halo = new THREE.Sprite(hMat);
      halo.position.set(hlPos.x, hlPos.y, hlPos.z + 0.09);
      halo.scale.set(0.89, 0.70, 1);
      haloSprites.push(halo);
    }

    // Subtle additive Fresnel-faded volumetric headlight cone projecting forward into damp air
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(hlPos.x, hlPos.y - 0.01, hlPos.z + 0.07);
    beam.rotation.x = 0.065; // gently aimed down toward wet asphalt (+X rotation tilts +Z downward!)
    beam.rotation.y = side * 0.03;
    beam.renderOrder = 10;
    chassis.add(beam);

    // Balanced SpotLight throwing long warm grazing reflections without clipping white on puddles!
    const spot = new THREE.SpotLight(0xffe4b8, 3.8, 22.0, Math.PI * 0.18, 0.80, 1.92);
    spot.position.set(hlPos.x, hlPos.y + 0.02, hlPos.z + 0.14);
    spot.castShadow = false;
    const target = new THREE.Object3D();
    target.position.set(hlPos.x * 1.4, 0.0, 11.8);
    group.add(target);
    spot.target = target;
    group.add(spot);
  }

  // Bake in local coordinates, keeping the chassis and grounded parts separate.
  // Glass and lamp components still sort in the transparent pass.
  const sprung = new THREE.Group();
  sprung.name = chassis.name;
  mergeGroupByMaterial(chassis, sprung);
  mergeGroupByMaterial(wheels, group);
  for (const halo of haloSprites) sprung.add(halo);
  group.add(sprung);

  // Compute exact world-space headlight positions for wet-asphalt reflection & GI sync
  group.updateMatrixWorld(true);
  const headlightPositions = headlightLocalPts.map((pt) =>
    pt.clone().add(new THREE.Vector3(0, 0, 0.08)).applyMatrix4(group.matrixWorld)
  );

  // Subtle realistic idling engine micro-vibration (~0.0008m on sprung chassis)
  function update(time = 0) {
    const vibY =
      Math.sin(time * 48.0) * 0.00055 +
      Math.sin(time * 96.0 + 0.7) * 0.00025;
    const vibRoll = Math.sin(time * 48.0 + 0.4) * 0.00042;
    sprung.position.y = vibY;
    sprung.rotation.z = vibRoll;

    // Tiny damp-air shimmer on lens halos
    if (haloSprites.length > 0) {
      const shimmer = 0.48 + Math.sin(time * 7.3) * 0.012;
      for (const h of haloSprites) {
        h.material.opacity = shimmer;
      }
    }
  }

  return { group, headlightPositions, update };
}
