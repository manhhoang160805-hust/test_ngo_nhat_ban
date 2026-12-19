import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  ALLEY_Z_START,
  ALLEY_Z_END,
  ROAD_HALF_WIDTH,
  GUTTER_OUTER,
  POLE_SPECS,
  getRightNormal,
  alleyToWorld,
  getRoadHeight,
  createRng,
} from '../core/alleyCurve.js';
import { getEntranceBays } from './architecture.js';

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

function mergeSafe(geometries) {
  const clean = [];
  for (const g of geometries) {
    if (!g) continue;
    const nonIdx = g.index ? g.toNonIndexed() : g;
    if (nonIdx !== g) g.dispose();
    if (!nonIdx.attributes.normal) nonIdx.computeVertexNormals();
    if (!nonIdx.attributes.uv) {
      const count = nonIdx.attributes.position.count;
      nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    clean.push(nonIdx);
  }
  if (!clean.length) return null;
  const merged = mergeGeometries(clean, false);
  for (const c of clean) c.dispose();
  return merged;
}

/**
 * Builds a smooth curving BufferGeometry ribbon following alleyCurve from ALLEY_Z_START to ALLEY_Z_END.
 * Cross-section profile is an array of { u, y, vUv } points (in side-aware coordinates:
 * u is passed directly in meters; side = -1 or +1 maps lateral offset).
 */
function buildCurvedProfileStrip(profilePoints, zSteps, zStart, zEnd, side, uvScaleAlong = 1.0) {
  const numProf = profilePoints.length;
  const zVals = new Float32Array(zSteps + 1);
  const arcS = new Float32Array(zSteps + 1);

  const prevCenter = alleyToWorld(zStart, side * profilePoints[0].u, 0, new THREE.Vector3());
  const tmp = new THREE.Vector3();
  zVals[0] = zStart;
  arcS[0] = 0;

  for (let iz = 1; iz <= zSteps; iz++) {
    const t = iz / zSteps;
    const z = zStart + (zEnd - zStart) * t;
    zVals[iz] = z;
    alleyToWorld(z, side * profilePoints[0].u, 0, tmp);
    arcS[iz] = arcS[iz - 1] + tmp.distanceTo(prevCenter);
    prevCenter.copy(tmp);
  }

  const positions = new Float32Array((zSteps + 1) * numProf * 3);
  const uvs = new Float32Array((zSteps + 1) * numProf * 2);

  let pIdx = 0;
  let uvIdx = 0;
  for (let iz = 0; iz <= zSteps; iz++) {
    const z = zVals[iz];
    const s = arcS[iz] * uvScaleAlong;
    for (let ip = 0; ip < numProf; ip++) {
      const pt = profilePoints[ip];
      alleyToWorld(z, side * pt.u, pt.y, tmp);
      positions[pIdx++] = tmp.x;
      positions[pIdx++] = tmp.y;
      positions[pIdx++] = tmp.z;
      uvs[uvIdx++] = pt.vUv;
      uvs[uvIdx++] = s;
    }
  }

  const indices = [];
  for (let iz = 0; iz < zSteps; iz++) {
    for (let ip = 0; ip < numProf - 1; ip++) {
      const a = iz * numProf + ip;
      const b = a + 1;
      const c = (iz + 1) * numProf + ip;
      const d = c + 1;
      // Ensure outward/upward winding for both left (side = -1) and right (side = +1)
      if (side > 0) {
        indices.push(a, b, c);
        indices.push(b, d, c);
      } else {
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a single quad-prism slab aligned tightly to the alley curve between [zA, zB] and [uInner, uOuter].
 */
function buildCurvedSlabBox(zA, zB, uInner, uOuter, yBottom, yTop, side, uvTileU = 0.6, uvTileV = 0.6) {
  // 4 corners in world space at bottom and top
  const u0 = side > 0 ? uInner : -uOuter;
  const u1 = side > 0 ? uOuter : -uInner;

  // Ensure consistent order: p00 = (zA, u0), p10 = (zA, u1), p01 = (zB, u0), p11 = (zB, u1)
  const b00 = alleyToWorld(zA, u0, yBottom, new THREE.Vector3());
  const b10 = alleyToWorld(zA, u1, yBottom, new THREE.Vector3());
  const b01 = alleyToWorld(zB, u0, yBottom, new THREE.Vector3());
  const b11 = alleyToWorld(zB, u1, yBottom, new THREE.Vector3());

  const t00 = alleyToWorld(zA, u0, yTop, new THREE.Vector3());
  const t10 = alleyToWorld(zA, u1, yTop, new THREE.Vector3());
  const t01 = alleyToWorld(zB, u0, yTop, new THREE.Vector3());
  const t11 = alleyToWorld(zB, u1, yTop, new THREE.Vector3());

  const wLen = b00.distanceTo(b10);
  const zLen = b00.distanceTo(b01);
  const hLen = Math.max(0.001, yTop - yBottom);

  const pos = [];
  const uv = [];
  const nrm = [];

  function pushQuad(v0, v1, v2, v3, uScale, vScale) {
    // Winding: (v0, v1, v2) and (v0, v2, v3)
    const e1 = new THREE.Vector3().subVectors(v1, v0);
    const e2 = new THREE.Vector3().subVectors(v2, v0);
    const n = new THREE.Vector3().crossVectors(e1, e2).normalize();
    const verts = [v0, v1, v2, v0, v2, v3];
    const uvs = [
      [0, 0], [uScale, 0], [uScale, vScale],
      [0, 0], [uScale, vScale], [0, vScale],
    ];
    for (let i = 0; i < 6; i++) {
      pos.push(verts[i].x, verts[i].y, verts[i].z);
      nrm.push(n.x, n.y, n.z);
      uv.push(uvs[i][0], uvs[i][1]);
    }
  }

  // Note: zA > zB (moving down -Z), u0 < u1 (moving +X).
  // (t00 -> t10) is +X, (t00 -> t01) is -Z, so (+X) x (-Z) = +Y!
  pushQuad(t00, t10, t11, t01, wLen / uvTileU, zLen / uvTileV); // Top (+Y)
  // Front edge (zA, facing +Z)
  pushQuad(b00, b10, t10, t00, wLen / uvTileU, hLen / uvTileV);
  // Back edge (zB, facing -Z)
  pushQuad(b11, b01, t01, t11, wLen / uvTileU, hLen / uvTileV);
  // Left edge (u0, facing -X)
  pushQuad(b01, b00, t00, t01, zLen / uvTileV, hLen / uvTileV);
  // Right edge (u1, facing +X)
  pushQuad(b10, b11, t11, t10, zLen / uvTileV, hLen / uvTileV);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return geo;
}

/**
 * Builds a curved planar quad at height y (for slotted grates or recessed lifting slots).
 */
function buildCurvedFlatQuad(zA, zB, uInner, uOuter, y, side, uMax = 1.0, vMax = 1.0) {
  const u0 = side > 0 ? uInner : -uOuter;
  const u1 = side > 0 ? uOuter : -uInner;

  const p00 = alleyToWorld(zA, u0, y, new THREE.Vector3());
  const p10 = alleyToWorld(zA, u1, y, new THREE.Vector3());
  const p01 = alleyToWorld(zB, u0, y, new THREE.Vector3());
  const p11 = alleyToWorld(zB, u1, y, new THREE.Vector3());

  const pos = [
    p00.x, p00.y, p00.z,
    p10.x, p10.y, p10.z,
    p11.x, p11.y, p11.z,
    p00.x, p00.y, p00.z,
    p11.x, p11.y, p11.z,
    p01.x, p01.y, p01.z,
  ];
  const nrm = [
    0, 1, 0,  0, 1, 0,  0, 1, 0,
    0, 1, 0,  0, 1, 0,  0, 1, 0,
  ];
  const uv = [
    0, 0,  uMax, 0,  uMax, vMax,
    0, 0,  uMax, vMax,  0, vMax,
  ];

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return geo;
}

/**
 * Builds the curving high-resolution wet asphalt road mesh with custom world-space
 * domain-warped puddle/damp/dry-patch shader & planar HDR reflections.
 */
function buildWetAsphaltRoad(textures, reflectionUniforms, applyAlleyGI) {
  const zSteps = 184;
  const uSteps = 16;
  const numVerts = (zSteps + 1) * (uSteps + 1);

  const positions = new Float32Array(numVerts * 3);
  const normals = new Float32Array(numVerts * 3);
  const uvs = new Float32Array(numVerts * 2);
  const basinUV = new Float32Array(numVerts * 2);

  const zVals = new Float32Array(zSteps + 1);
  const arcS = new Float32Array(zSteps + 1);
  const prevC = alleyToWorld(ALLEY_Z_START, 0, 0, new THREE.Vector3());
  const curC = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const right = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  zVals[0] = ALLEY_Z_START;
  arcS[0] = 0;
  for (let iz = 1; iz <= zSteps; iz++) {
    const t = iz / zSteps;
    const z = ALLEY_Z_START + (ALLEY_Z_END - ALLEY_Z_START) * t;
    zVals[iz] = z;
    alleyToWorld(z, 0, 0, curC);
    arcS[iz] = arcS[iz - 1] + curC.distanceTo(prevC);
    prevC.copy(curC);
  }

  let vi = 0;
  for (let iz = 0; iz <= zSteps; iz++) {
    const z = zVals[iz];
    const s = arcS[iz];
    getRightNormal(z, right);

    for (let iu = 0; iu <= uSteps; iu++) {
      const f = iu / uSteps;
      const u = -ROAD_HALF_WIDTH + f * (ROAD_HALF_WIDTH * 2);
      const y = getRoadHeight(u);
      alleyToWorld(z, u, y, pos);

      // Analytic crown normal: dy/du = -0.036 * u / ROAD_HALF_WIDTH^2
      const slope = (-0.036 * u) / (ROAD_HALF_WIDTH * ROAD_HALF_WIDTH);
      nrm.set(-right.x * slope, 1.0, -right.z * slope).normalize();

      positions[vi * 3] = pos.x;
      positions[vi * 3 + 1] = pos.y;
      positions[vi * 3 + 2] = pos.z;

      normals[vi * 3] = nrm.x;
      normals[vi * 3 + 1] = nrm.y;
      normals[vi * 3 + 2] = nrm.z;

      uvs[vi * 2] = (u + ROAD_HALF_WIDTH) / 3.2;
      uvs[vi * 2 + 1] = s / 3.2;

      basinUV[vi * 2] = f;
      basinUV[vi * 2 + 1] = iz / zSteps;
      vi++;
    }
  }

  const indices = [];
  const stride = uSteps + 1;
  for (let iz = 0; iz < zSteps; iz++) {
    for (let iu = 0; iu < uSteps; iu++) {
      const a = iz * stride + iu;
      const b = a + 1;
      const c = (iz + 1) * stride + iu;
      const d = c + 1;
      // Moving +u is +X, moving +iz is -Z -> (+X) x (-Z) = +Y (upward front-face)
      indices.push(a, b, d);
      indices.push(a, d, c);
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  roadGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  roadGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  roadGeo.setAttribute('aBasinUV', new THREE.BufferAttribute(basinUV, 2));
  roadGeo.setIndex(indices);

  const asphalt = textures?.asphalt || {};
  const asphaltMap = ensureRepeat(texOf(asphalt.map || asphalt));
  const asphaltNormal = ensureRepeat(asphalt.normalMap || null);
  const asphaltRough = ensureRepeat(asphalt.roughnessMap || null);
  const puddleMap = asphalt.puddleMap || asphaltRough || asphaltMap;

  const roadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: asphaltMap,
    normalMap: asphaltNormal,
    normalScale: new THREE.Vector2(0.92, 0.92),
    roughnessMap: asphaltRough,
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.65,
  });

  if (typeof applyAlleyGI === 'function') {
    applyAlleyGI(roadMat, { wetSplashHeight: 0.0, wetSplash: 0.0, canyonAO: 0.0, bounceStrength: 0.35 });
  }

  // Safely reference live planar reflection uniforms from postProcess.js
  const wrapUniform = (u, fallback) =>
    u && typeof u === 'object' && 'value' in u ? u : { value: u ?? fallback };

  const uRoadTime = { value: 0 };
  const uPuddleMap = { value: puddleMap };
  const uReflectionMap = wrapUniform(reflectionUniforms?.uReflectionMap, null);
  const uReflectionBlurMap = wrapUniform(reflectionUniforms?.uReflectionBlurMap, null);
  const uReflectionMatrix = wrapUniform(reflectionUniforms?.uReflectionMatrix, new THREE.Matrix4());
  const uReflectionTexelSize = wrapUniform(
    reflectionUniforms?.uReflectionTexelSize,
    new THREE.Vector2(1 / 512, 1 / 512)
  );
  const uHasReflection = { value: reflectionUniforms ? 1.0 : 0.0 };

  const prevCompile = roadMat.onBeforeCompile;
  const prevCacheKey = roadMat.customProgramCacheKey;

  roadMat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) {
      prevCompile.call(roadMat, shader, renderer);
    }

    shader.uniforms.uRoadTime = uRoadTime;
    shader.uniforms.uPuddleMap = uPuddleMap;
    shader.uniforms.uReflectionMap = uReflectionMap;
    shader.uniforms.uReflectionBlurMap = uReflectionBlurMap;
    shader.uniforms.uReflectionMatrix = uReflectionMatrix;
    shader.uniforms.uReflectionTexelSize = uReflectionTexelSize;
    shader.uniforms.uHasReflection = uHasReflection;

    // --- VERTEX SHADER ---
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      attribute vec2 aBasinUV;
      varying vec3 vRoadWorldPos;
      varying vec2 vBasinUV;`
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vRoadWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
      vBasinUV = aBasinUV;`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      uniform float uRoadTime;
      uniform sampler2D uPuddleMap;
      uniform sampler2D uReflectionMap;
      uniform sampler2D uReflectionBlurMap;
      uniform mat4 uReflectionMatrix;
      uniform vec2 uReflectionTexelSize;
      uniform float uHasReflection;
      varying vec3 vRoadWorldPos;
      varying vec2 vBasinUV;

      float roadHash21( vec2 p ) {
        p = fract( p * vec2( 123.34, 456.21 ) );
        p += dot( p, p + 45.32 );
        return fract( p.x * p.y );
      }

      // Subtle breeze capillary ripples + occasional post-rain eave-drip rings
      vec2 roadWaterRipples( vec2 wp, float t ) {
        float w1 = sin( wp.x * 21.0 + wp.y * 13.0 + t * 2.05 ) * 0.35;
        float w2 = cos( wp.x * 29.0 - wp.y * 24.0 - t * 1.55 ) * 0.25;
        float w3 = sin( wp.x * 11.0 - wp.y * 18.0 + t * 1.15 ) * 0.40;
        vec2 grad = vec2( w1 + w2, w3 - w2 ) * 0.0042;

        // Subtle periodic concentric drip rings scattered across puddles
        vec2 cellSize = vec2( 2.35, 2.35 );
        vec2 cell = floor( wp / cellSize );
        vec2 local = fract( wp / cellSize ) - 0.5;
        float seed = roadHash21( cell * 1.73 + 5.2 );
        if ( seed > 0.45 ) {
          float period = 3.4 + seed * 3.6;
          float phase = fract( t / period + seed * 9.17 );
          if ( phase < 0.46 ) {
            vec2 dropOffset = ( vec2( roadHash21( cell + 14.3 ), roadHash21( cell + 31.9 ) ) - 0.5 ) * 0.52;
            vec2 diff = ( local - dropOffset ) * cellSize;
            float dist = length( diff );
            float radius = phase * 0.65;
            float widthOffset = ( dist - radius ) * 17.0;
            float env = exp( -widthOffset * widthOffset ) * ( 1.0 - phase / 0.46 ) * smoothstep( 0.01, 0.055, dist );
            float wave = sin( ( dist - radius ) * 54.0 ) * env;
            grad += normalize( diff + vec2( 0.0001 ) ) * wave * 0.022;
          }
        }
        return grad;
      }`
    );

    // Derive absorption, roughness and reflection from a single field.
    // fwidth softens subpixel boundaries at a grazing angle without blunting
    // the meniscus at the viewer's feet.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
      float roadAggRough = clamp( roughnessFactor, 0.0, 1.0 );
      float roadRain = texture2D( uPuddleMap, vBasinUV ).r;
      // Keep the basin threshold aligned with isPuddle. Grit breaks the
      // shallow rim, while the deepest water covers the coarse aggregate.
      float roadWetField = roadRain + ( 0.52 - roadAggRough ) * 0.105;
      float roadTransition = clamp( 0.022 + fwidth( roadWetField ) * 0.52, 0.024, 0.10 );
      float roadPuddleMask = smoothstep( 0.59 - roadTransition, 0.59 + roadTransition, roadWetField );
      float roadDampZone = smoothstep( 0.28, 0.57, roadWetField );
      float roadDryRough = mix( 0.61, 0.95, roadAggRough );
      float roadDampRough = mix( 0.21, 0.49, roadAggRough );
      roughnessFactor = mix( roadDryRough, roadDampRough, roadDampZone );
      roughnessFactor = mix( roughnessFactor, 0.052, roadPuddleMask );

      float roadAbsU = abs( vBasinUV.x - 0.5 ) * ${(2 * ROAD_HALF_WIDTH).toFixed(4)};
      float roadCurbAO = 1.0 - 0.28 * smoothstep( 1.28, 1.65, roadAbsU )
                              - 0.44 * smoothstep( 1.58, 1.66, roadAbsU );
      float roadSaturation = smoothstep( 0.22, 0.60, roadWetField );
      diffuseColor.rgb *= mix( 0.96, 0.34, roadSaturation ) * roadCurbAO;
      diffuseColor.rgb *= vec3( 0.95, 0.98, 1.01 );
      diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.85, 0.90, 0.98 ), roadPuddleMask );`
    );

    // 3. Flatten puddle normal toward world-up + animated breeze ripples & drip rings
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      vec3 roadCoarseNormalV = normal;
      vec2 roadRippleGrad = vec2( 0.0 );
      if ( roadPuddleMask > 0.0 ) {
        roadRippleGrad = roadWaterRipples( vRoadWorldPos.xz, uRoadTime );
      }
      vec3 roadWaterWorldN = normalize( vec3( roadRippleGrad.x, 1.0, roadRippleGrad.y ) );
      vec3 roadWaterViewN = normalize( ( viewMatrix * vec4( roadWaterWorldN, 0.0 ) ).xyz );
      // Smooth micro-roughness in saturated wet films, mirror-flat with ripples in standing puddles
      normal = normalize( mix( normal, nonPerturbedNormal, smoothstep( 0.44, 0.60, roadWetField ) * 0.42 ) );
      normal = normalize( mix( normal, roadWaterViewN, roadPuddleMask * 0.97 ) );`
    );

    // 4. Planar HDR reflections (sharp mirror in puddles + vertically stretched blur in damp streaks)
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
      if ( uHasReflection > 0.5 ) {
        vec4 roadReflProj = uReflectionMatrix * vec4( vRoadWorldPos, 1.0 );
        float roadValidProj = step( 0.001, roadReflProj.w );
        vec2 roadBaseUv = roadReflProj.xy / max( roadReflProj.w, 0.0001 );

        vec2 roadBorder = min( roadBaseUv, 1.0 - roadBaseUv );
        float roadEdgeFade = smoothstep( 0.0, 0.008, min( roadBorder.x, roadBorder.y ) ) * roadValidProj;

        // View-space coarse asphalt slope for realistic damp reflection streaks
        vec3 roadBumpDeltaV = roadCoarseNormalV - nonPerturbedNormal;

        // Sharp puddle mirror reflection perturbed gently by subtle water ripples (clean mirror clarity!)
        vec2 roadRippleV = ( viewMatrix * vec4( roadRippleGrad.x, 0.0, roadRippleGrad.y, 0.0 ) ).xy;
        vec2 roadPuddleUv = clamp( roadBaseUv + roadRippleV * 0.54, vec2( 0.002 ), vec2( 0.998 ) );
        vec3 roadSharpRefl = texture2D( uReflectionMap, roadPuddleUv ).rgb;
        // A soft shoulder preserves coloured bulb cores and warm spill in HDR.
        roadSharpRefl /= 1.0 + roadSharpRefl * 0.0625;

        // Only standing water shows the sharp image. Outside its rim,
        // the existing blurred buffer carries light along the microfacets.
        vec2 roadDampUv = roadBaseUv + roadBumpDeltaV.xy * vec2( 0.038, 0.124 );
        float streakStep = max( uReflectionTexelSize.y * 4.5, 0.019 + 0.039 * roadAggRough );
        vec2 lobe = vec2( 0.0, streakStep );
        vec3 roadBlurRefl = texture2D( uReflectionBlurMap, roadDampUv ).rgb * 0.50
                          + texture2D( uReflectionBlurMap, roadDampUv + lobe ).rgb * 0.25
                          + texture2D( uReflectionBlurMap, roadDampUv - lobe ).rgb * 0.25;
        roadBlurRefl /= 1.0 + roadBlurRefl * 0.075;

        // Physical Schlick Fresnel
        float roadNdotV = clamp( dot( mix( roadWaterViewN, geometryNormal, 0.38 ), geometryViewDir ), 0.0, 1.0 );
        float roadFresnel = 0.055 + 0.945 * pow( 1.0 - roadNdotV, 4.15 );

        float roadWaterNdotV = clamp( dot( roadWaterViewN, geometryViewDir ), 0.0, 1.0 );
        float roadPuddleFresnel = 0.03 + 0.97 * pow( 1.0 - roadWaterNdotV, 4.5 );

        // Damp satin sheen zone (zero planar reflection in matte dry islands!)
        float roadDampWeight = roadDampZone * roadEdgeFade;
        float roadGlossFactor = mix( 0.94, 0.43, smoothstep( 0.23, 0.46, roadDampRough ) );
        vec3 roadDampSpec = roadBlurRefl * roadFresnel * roadGlossFactor;
        reflectedLight.indirectSpecular = mix( reflectedLight.indirectSpecular * roadCurbAO * 0.52, roadDampSpec, roadDampWeight );

        float roadPuddleWeight = roadPuddleMask * roadEdgeFade;
        vec3 roadPuddleSpec = roadSharpRefl * roadPuddleFresnel * 1.14;
        reflectedLight.indirectSpecular = mix( reflectedLight.indirectSpecular, roadPuddleSpec, roadPuddleWeight );
        // The reflected lamp bulb is already in the mirror image.
        reflectedLight.directSpecular *= 1.0 - 0.82 * roadPuddleWeight;

        // Dielectric energy conservation: bright mirror reflections reduce transmitted diffuse beneath water
        float roadEnergyAtten = mix( 1.0, 1.0 - roadPuddleFresnel * 0.72, roadPuddleMask );
        reflectedLight.directDiffuse *= roadEnergyAtten;
        reflectedLight.indirectDiffuse *= roadEnergyAtten;
      }`
    );
  };

  roadMat.customProgramCacheKey = () =>
    (prevCacheKey ? prevCacheKey.call(roadMat) : 'std') + '_alleyWetAsphaltV4';

  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.name = 'CurvingWetAsphaltRoad';
  roadMesh.receiveShadow = true;
  roadMesh.castShadow = false;
  roadMesh.userData.isReflectiveRoad = true;

  return { roadMesh, uRoadTime };
}

// Flat lids follow the road's crown tangent. A sloping tar collar at the
// edge intersects the substrate, including on the curved approach.
const accessCovers = [
  {z: 26.3, u: -0.31, radius: 0.16, turn: 0.38},
  {z: 15.2, u: 0.74, radius: 0.342, turn: -0.19},
  {z: 3.8, u: -1.27, radius: 0.157, turn: 1.13},
  {z: -9.45, u: -0.28, radius: 0.339, turn: -0.93},
  {z: -27.55, u: 0.87, radius: 0.315, turn: 0.67},
];

function addAccessCovers(group, maps, applyAlleyGI) {
  if (!maps) return;
  const discs = [];
  for (const {z, u, radius, turn} of accessCovers) {
    const center = alleyToWorld(z, u, getRoadHeight(u));
    const right = getRightNormal(z);
    const slope = -0.036 * u / (ROAD_HALF_WIDTH * ROAD_HALF_WIDTH);
    const geo = new THREE.CircleGeometry(radius, 48);
    geo.rotateZ(turn);
    geo.rotateX(-Math.PI / 2);
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; ++i) {
      const offset = right.x * p.getX(i) + right.z * p.getZ(i);
      p.setY(i, offset * slope + 0.002);
    }
    geo.translate(center.x, center.y, center.z);
    geo.computeVertexNormals();
    discs.push(geo);
    const ring = new THREE.RingGeometry(radius * 0.998, radius * 1.09, 48);
    ring.rotateZ(turn);
    ring.rotateX(-Math.PI / 2);
    const rp = ring.attributes.position, uv = ring.attributes.uv;
    for (let i = 0; i < rp.count; i++) {
      const offset = right.x * rp.getX(i) + right.z * rp.getZ(i);
      rp.setY(i, offset * slope + (i < 49 ? 0.0021 : -0.003));
      uv.setXY(i, 0.5 + rp.getX(i) * 0.44 / radius, 0.5 - rp.getZ(i) * 0.44 / radius);
    }
    ring.translate(center.x, center.y, center.z);
    ring.computeVertexNormals();
    discs.push(ring);
  }
  const mat = new THREE.MeshStandardMaterial({
    ...maps, metalness: 0.64, roughness: 0.96,
    normalScale: new THREE.Vector2(0.54, 0.54),
    polygonOffset: true, polygonOffsetFactor: -0.45, polygonOffsetUnits: -1,
  });
  applyAlleyGI?.(mat, { wetSplashHeight: 0, canyonAO: 0.82, bounceStrength: 0.28 });
  const covers = new THREE.Mesh(mergeSafe(discs), mat);
  covers.name = 'CastIronAccessCovers';
  covers.receiveShadow = true;
  covers.userData.skipReflection = true;
  group.add(covers);
}

/**
 * Builds both left & right curving Japanese U-shaped roadside drainage channels (U字溝),
 * rainwater ribbons, precast concrete lids with lifting slots, metal grates (グレーチング),
 * open trough windows, and continuous sub-alley earth plane.
 */
export function buildRoadAndGutters(textures, reflectionUniforms, applyAlleyGI) {
  const group = new THREE.Group();
  group.name = 'RoadAndGutters';

  // 1. Curving Wet Asphalt Road
  const { roadMesh, uRoadTime } = buildWetAsphaltRoad(textures, reflectionUniforms, applyAlleyGI);
  group.add(roadMesh);
  addAccessCovers(group, textures?.castIronCover, applyAlleyGI);

  // 2. Shared Gutter Materials
  const gutterTex = textures?.gutterConcrete || {};
  const grateTex = textures?.metalGrate || {};

  const concreteGutterMat = new THREE.MeshStandardMaterial({
    color: 0xd2d2c7,
    map: ensureRepeat(texOf(gutterTex)),
    normalMap: ensureRepeat(gutterTex.normalMap || null),
    normalScale: new THREE.Vector2(0.62, 0.62),
    roughnessMap: ensureRepeat(gutterTex.roughnessMap || null),
    roughness: 0.97,
    metalness: 0.02,
  });
  if (typeof applyAlleyGI === 'function') {
    applyAlleyGI(concreteGutterMat, { wetSplashHeight: 0, canyonAO: 0.9 });
  }

  // Darker wet recessed concrete for trough walls/floor & lid lifting slots
  const wetTroughMat = new THREE.MeshStandardMaterial({
    color: 0x5c6360,
    map: ensureRepeat(texOf(gutterTex)),
    normalMap: ensureRepeat(gutterTex.normalMap || null),
    roughness: 0.45,
    metalness: 0.04,
  });
  if (typeof applyAlleyGI === 'function') {
    applyAlleyGI(wetTroughMat, { wetSplashHeight: 0.75, wetSplash: 0.75 });
  }

  // Precast concrete lid material (slightly weathered wet slab top)
  const concreteLidMat = new THREE.MeshStandardMaterial({
    color: 0xd6d6cf,
    map: ensureRepeat(texOf(gutterTex)),
    normalMap: ensureRepeat(gutterTex.normalMap || null),
    normalScale: new THREE.Vector2(0.56, 0.56),
    roughnessMap: ensureRepeat(gutterTex.roughnessMap || null),
    roughness: 0.95,
    metalness: 0.02,
  });
  if (typeof applyAlleyGI === 'function') {
    applyAlleyGI(concreteLidMat, { wetSplashHeight: 0, canyonAO: 0.9 });
  }

  // Dark shadowed rainwater film in bottom of U-channel (recessed walls block bright blue sky!)
  const gutterWaterMat = new THREE.MeshStandardMaterial({
    color: 0x06080b,
    roughness: 0.48,
    metalness: 0.02,
    envMapIntensity: 0.12,
  });
  if (typeof applyAlleyGI === 'function') {
    applyAlleyGI(gutterWaterMat, { wetSplashHeight: 0.0, canyonAO: 1.0, bounceStrength: 0.35 });
  }

  // Galvanized rusted metal drainage grates (グレーチング)
  const metalGrateMat = new THREE.MeshStandardMaterial({
    color: 0xb5bec2,
    map: ensureRepeat(texOf(grateTex)),
    normalMap: ensureRepeat(grateTex.normalMap || null),
    normalScale: new THREE.Vector2(0.62, 0.62),
    roughnessMap: ensureRepeat(grateTex.roughnessMap || null),
    alphaMap: ensureRepeat(grateTex.alphaMap || null),
    alphaTest: 0.38,
    side: THREE.DoubleSide,
    roughness: 0.98,
    metalness: 0.64,
  });
  if (typeof applyAlleyGI === 'function') {
    applyAlleyGI(metalGrateMat, { wetSplashHeight: 0, canyonAO: 0.9 });
  }

  // The angle iron sits below the curb lip. In this narrow recess even
  // its bevels see little direct sky. Use diffuse oxidation on the small
  // rails to avoid aliasing the unoccluded HDR sun into two bright lines.
  const grateFrameMat = new THREE.MeshLambertMaterial({ color: 0x48484a });
  if (typeof applyAlleyGI === 'function') {
    applyAlleyGI(grateFrameMat, { wetSplashHeight: 0, canyonAO: 1.0, bounceStrength: 0.25 });
  }

  // Dark slot shadow recess inside concrete lids
  const slotShadowMat = new THREE.MeshStandardMaterial({
    color: 0x111518,
    roughness: 0.92,
    metalness: 0.0,
  });

  // Use precisely the pole-safe gate positions selected by architecture.
  const entrances = getEntranceBays();
  // Solid bearings for bicycles, watering buckets and poles, including the
  // full width of each bay. Open sections are allowed only between entrances.
  const supports = {
    '-1': [[9.4, 11.6], [-12.6, -10.2], [-7.5, -6.3], [13.9, 14.6], [15.7, 17.05], [1.50, 2.72]],
    '1': [[5.6, 7.8], [9.78, 11.7], [-2.7, -1.3], [-15.6, -14.3]],
  };
  for (const p of POLE_SPECS) supports[p.side].push([p.z - 0.2, p.z + 0.2]);

  const rng = createRng(90210);
  const curbGeos = [];
  const troughGeos = [];
  const waterGeos = [];
  const lidGeos = [];
  const slotGeos = [];
  const grateGeos = [];
  const grateFrameGeos = [];

  const innerLipU = ROAD_HALF_WIDTH - 0.015;       // 1.645 (overlaps road slightly for zero seam)
  const channelInnerU = ROAD_HALF_WIDTH + 0.055;   // 1.715
  const channelOuterU = GUTTER_OUTER - 0.055;      // 1.945
  const outerCurbU = GUTTER_OUTER + 0.045;         // 2.045 (meets WALL_LINE cleanly)
  const troughY = -0.175;
  const waterY = -0.118;

  // Profile curves for continuous curb rims & recessed wet U-trough on both sides
  const innerRimProfile = [
    { u: innerLipU, y: -0.025, vUv: 0.0 },
    { u: innerLipU + 0.012, y: 0.015, vUv: 0.08 },
    { u: channelInnerU, y: 0.015, vUv: 0.22 },
  ];

  const outerRimProfile = [
    { u: channelOuterU, y: 0.042, vUv: 0.62 },
    { u: outerCurbU - 0.01, y: 0.042, vUv: 0.88 },
    { u: outerCurbU, y: -0.03, vUv: 1.0 },
  ];

  const troughProfile = [
    { u: channelInnerU, y: 0.015, vUv: 0.0 },
    { u: channelInnerU, y: troughY, vUv: 0.35 },
    { u: channelOuterU, y: troughY, vUv: 0.72 },
    { u: channelOuterU, y: 0.042, vUv: 1.0 },
  ];

  const waterProfile = [
    { u: channelInnerU + 0.002, y: waterY, vUv: 0.0 },
    { u: channelOuterU - 0.002, y: waterY, vUv: 1.0 },
  ];

  for (const side of [-1, 1]) {
    curbGeos.push(
      buildCurvedProfileStrip(innerRimProfile, 160, ALLEY_Z_START, ALLEY_Z_END, side, 0.45),
      buildCurvedProfileStrip(outerRimProfile, 160, ALLEY_Z_START, ALLEY_Z_END, side, 0.45)
    );
    troughGeos.push(
      buildCurvedProfileStrip(troughProfile, 140, ALLEY_Z_START, ALLEY_Z_END, side, 0.45)
    );
    waterGeos.push(
      buildCurvedProfileStrip(waterProfile, 120, ALLEY_Z_START, ALLEY_Z_END, side, 0.5)
    );

    // Subdivide U-channel top into 0.60m precast modular bays
    const bayLen = 0.60;
    const totalLen = ALLEY_Z_START - ALLEY_Z_END;
    const numBays = Math.floor(totalLen / bayLen);
    const sideEntrances = entrances.filter(g => g.side === side);

    let openCountdown = 0;
    let sinceLastGrate = side > 0 ? 3 : 5;
    let sinceLastOpen = side > 0 ? 6 : 12;

    for (let ib = 0; ib < numBays; ib++) {
      const zA = ALLEY_Z_START - ib * bayLen;
      const zB = Math.max(ALLEY_Z_END, zA - bayLen);
      const zCenter = (zA + zB) * 0.5;

      const nearEntrance = sideEntrances.some(g => Math.abs(zCenter - g.z) < g.halfWidth + bayLen / 2);
      const solid = supports[side].some(([lo, hi]) => zA >= lo && zB <= hi);
      if (nearEntrance || solid) openCountdown = 0;
      if (openCountdown > 0) {
        openCountdown--;
        sinceLastGrate++;
        continue; // Leave open channel exposing dark wet concrete trough & water ribbon!
      }

      // Place metal grates (~every 4.5m = 7-8 bays) or right beside house entrances
      const isGrate = !solid && (sinceLastGrate >= 7 ||
        (nearEntrance && sinceLastGrate >= 4 && rng() < 0.55));

      if (isGrate) {
        sinceLastGrate = 0;
        sinceLastOpen++;

        const gGap = 0.008;
        const grateGeo = buildCurvedFlatQuad(
          zA - gGap,
          zB + gGap,
          channelInnerU + 0.005,
          channelOuterU - 0.005,
          0.014,
          side,
          1.0,
          1.5
        );
        grateGeos.push(grateGeo);

        // Crisp side angle-iron rails framing the metal grate flush in the curb rebate
        grateFrameGeos.push(
          buildCurvedSlabBox(
            zA - gGap, zB + gGap,
            channelInnerU, channelInnerU + 0.014,
            0.004, 0.017, side, 0.5, 0.5
          ),
          buildCurvedSlabBox(
            zA - gGap, zB + gGap,
            channelOuterU - 0.014, channelOuterU,
            0.004, 0.017, side, 0.5, 0.5
          )
        );
        continue;
      }

      // Occasional 2-bay open channel sections (1.2m long) away from house entrances
      if (!solid && !nearEntrance && sinceLastOpen >= 18 && zCenter < 24 && zCenter > -46 && rng() < 0.45) {
        sinceLastOpen = 0;
        openCountdown = 1; // This bay + next bay = 1.2m open channel trough
        sinceLastGrate++;
        continue;
      }

      sinceLastGrate++;
      sinceLastOpen++;

      // Standard precast concrete gutter lid (0.585m long leaving crisp 1.5cm seam)
      const seam = 0.0075;
      const lidZA = zA - seam;
      const lidZB = zB + seam;
      const lidY = 0.019 + (rng() - 0.5) * 0.003; // Subtle realistic uneven settling

      lidGeos.push(
        buildCurvedSlabBox(
          lidZA,
          lidZB,
          channelInnerU + 0.003,
          channelOuterU - 0.003,
          -0.022,
          lidY,
          side,
          0.55,
          0.55
        )
      );

      // Two small dark recessed lifting holes near front/back edges of each concrete lid
      const uMid = (channelInnerU + channelOuterU) * 0.5;
      const slotHalfU = 0.036;
      const slotLen = 0.032;
      slotGeos.push(
        buildCurvedFlatQuad(
          lidZA - 0.035,
          lidZA - 0.035 - slotLen,
          uMid - slotHalfU,
          uMid + slotHalfU,
          lidY + 0.0015,
          side
        ),
        buildCurvedFlatQuad(
          lidZB + 0.035 + slotLen,
          lidZB + 0.035,
          uMid - slotHalfU,
          uMid + slotHalfU,
          lidY + 0.0015,
          side
        )
      );
    }
  }

  const curbMesh = new THREE.Mesh(mergeSafe(curbGeos), concreteGutterMat);
  curbMesh.name = 'GutterConcreteCurbs';
  curbMesh.receiveShadow = true;
  group.add(curbMesh);

  const troughMesh = new THREE.Mesh(mergeSafe(troughGeos), wetTroughMat);
  troughMesh.name = 'GutterRecessedTrough';
  troughMesh.receiveShadow = true;
  group.add(troughMesh);

  const waterMesh = new THREE.Mesh(mergeSafe(waterGeos), gutterWaterMat);
  waterMesh.name = 'GutterRainwaterRibbon';
  group.add(waterMesh);

  const lidMesh = new THREE.Mesh(mergeSafe(lidGeos), concreteLidMat);
  lidMesh.name = 'GutterPrecastLids';
  lidMesh.receiveShadow = true;
  lidMesh.castShadow = false;
  group.add(lidMesh);

  const slotMesh = new THREE.Mesh(mergeSafe(slotGeos), slotShadowMat);
  slotMesh.name = 'GutterLidLiftingSlots';
  group.add(slotMesh);

  const grateMesh = new THREE.Mesh(mergeSafe(grateGeos), metalGrateMat);
  grateMesh.name = 'GutterMetalGrates';
  grateMesh.receiveShadow = true;
  group.add(grateMesh);

  const grateFrameMesh = new THREE.Mesh(mergeSafe(grateFrameGeos), grateFrameMat);
  grateFrameMesh.name = 'GutterMetalGrateFrames';
  grateFrameMesh.receiveShadow = true;
  group.add(grateFrameMesh);

  // 3. Continuous dark sub-alley earth/foundation plane at y = -0.22m so zero gaps show anywhere
  const earthGeo = new THREE.PlaneGeometry(58, 128, 1, 1);
  earthGeo.rotateX(-Math.PI / 2);
  const earthMat = new THREE.MeshStandardMaterial({
    color: 0x15181c,
    roughness: 0.96,
    metalness: 0.0,
  });
  const earthMesh = new THREE.Mesh(earthGeo, earthMat);
  earthMesh.position.set(-2.5, -0.22, -12);
  earthMesh.name = 'SubAlleyEarthFoundation';
  earthMesh.receiveShadow = true;
  group.add(earthMesh);

  function update(time) {
    uRoadTime.value = time;
  }

  function isPuddle(z, u) {
    const image = textures?.asphalt?.puddleMap?.image;
    if (!image?.data || Math.abs(u) > ROAD_HALF_WIDTH) return false;
    if (accessCovers.some(c => (c.z-z) ** 2 + (c.u-u) ** 2 < c.radius ** 2)) return false;
    const {width, height, data} = image;
    const x = Math.floor((0.5 + 0.5 * u / ROAD_HALF_WIDTH) * width);
    const y = Math.floor((ALLEY_Z_START - z) / (ALLEY_Z_START - ALLEY_Z_END) * height);
    return data[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, x)] >= 150;
  }

  return { group, roadMesh, update, isPuddle };
}
