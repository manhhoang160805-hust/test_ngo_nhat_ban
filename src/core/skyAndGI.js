import * as THREE from 'three';
import { SUN_DIRECTION, getCenterX, createRng } from './alleyCurve.js';

// Probe centres are on a half-metre grid; the extra cells at each edge
// let indirect light roll off before the bounds of the playable space.
const PROBE_GRID = [56, 28, 192];
const PROBE_ORIGIN = [-16, -1, -56];

function volumeTexture(bytes, width, height, depth, format) {
  const tex = new THREE.Data3DTexture(bytes, width, height, depth);
  tex.format = format;
  tex.unpackAlignment = 1;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// RGBA holds first-order angular moments of the warm incident irradiance.
// Store a scalar and three signed directional coefficients, then reconstruct
// against the receiving normal per pixel with one filtered volume lookup.
function bakeWarmIrradiance(emitters, tex) {
  const [nx, ny, nz] = PROBE_GRID;
  const [x0, y0, z0] = PROBE_ORIGIN;
  const bytes = tex.image.data;
  const moments = new Float32Array(bytes.length);
  for (const e of emitters) {
    if (!e || e.w <= 0 || !Number.isFinite(e.w)) continue;
    const toRoad = 1 / (1 + 0.16 * e.y * e.y);
    const poolX = e.x * 0.55 + getCenterX(e.z) * 0.45;
    const minZ = Math.max(0, Math.floor((e.z - z0 - 12) * 2));
    const maxZ = Math.min(nz, Math.ceil((e.z - z0 + 12) * 2));
    for (let iz = minZ; iz < maxZ; iz++) {
      const dz = e.z - (z0 + iz * 0.5);
      for (let iy = 0; iy < ny; iy++) {
        const height = y0 + iy * 0.5;
        const dy = e.y - height;
        const py = 0.04 - height;
        let idx = 4 * (iy + iz * ny) * nx;
        for (let ix = 0; ix < nx; ix++, idx += 4) {
          const x = x0 + ix * 0.5;
          const px = poolX - x;
          const dx = e.x - x;
          const d2 = dx*dx + dy*dy + dz*dz;
          if (d2 >= 144) continue;
          const p2 = px*px + py*py + dz*dz;
          // Each emitter contributes a broad pool of light reflected off
          // wet tarmac and a narrower lobe from the doorway/lamp itself.
          const w = e.w * Math.max(0, 1 - (d2 / 144) ** 2) ** 2;
          const indirect = w * toRoad * 0.30 / (1 + 0.11 * p2);
          const source = w * 0.17 / (1.5 + 0.17 * d2);
          const k = indirect * 0.74 / Math.sqrt(0.36 + p2);
          const s = source * 0.75 / Math.sqrt(0.48 + d2);
          moments[idx]     += k*px + s*dx;
          moments[idx + 1] += k*py + s*dy;
          moments[idx + 2] += (k + s)*dz;
          moments[idx + 3] += indirect + source;
        }
      }
    }
  }
  for (let i = 0; i < bytes.length; i += 4) {
    const scale = 126 / Math.max(1, moments[i+3]);
    bytes[i]   = Math.round(128 + scale * moments[i]);
    bytes[i+1] = Math.round(128 + scale * moments[i+1]);
    bytes[i+2] = Math.round(128 + scale * moments[i+2]);
    bytes[i+3] = Math.min(255, Math.round(255 * moments[i+3]));
  }
  tex.needsUpdate = true;
}

// In an empty volume zero directional flux is encoded by 128,128,128,0.
const warmBytes = new Uint8Array(PROBE_GRID.reduce((n, s) => n * s, 4));
for (let i = 0; i < warmBytes.length; i += 4) {
  warmBytes[i] = warmBytes[i+1] = warmBytes[i+2] = 128;
}

// Shared GI uniforms referenced by all materials patched with applyAlleyGI
const sharedGiUniforms = {
  uWarmField: { value: volumeTexture(warmBytes, ...PROBE_GRID, THREE.RGBAFormat) },
  uWarmBounces: { value: [] },
  uWarmBounceCount: { value: 0 },
  uSkyTint: { value: new THREE.Color(0x5a7fc2) },
  uSunsetTint: { value: new THREE.Color(0xea8b52) },
};

/**
 * Updates the shared warm bounce emitter array (streetlights, lit windows, car headlights).
 * Each entry is a THREE.Vector4 or { x, y, z, w } where xyz = world position, w = strength.
 */
export function setWarmBounces(vec4Array = []) {
  const arr = sharedGiUniforms.uWarmBounces.value;
  arr.length = 0;
  if (Array.isArray(vec4Array)) {
    for (const s of vec4Array) {
      if (s && [s.x, s.y, s.z, s.w].every(Number.isFinite) && s.w > 0) {
        arr.push(new THREE.Vector4(s.x, s.y, s.z, s.w));
      }
    }
  }
  sharedGiUniforms.uWarmBounceCount.value = arr.length;
  bakeWarmIrradiance(arr, sharedGiUniforms.uWarmField.value);
}

/**
 * Patches a Three.js PBR (Standard/Physical/Lambert/Phong) material via onBeforeCompile to add:
 *  1. Alley canyon sky-visibility AO (darker lower crevice, open upper eaves)
 *  2. Cached indirect ground-bounce GI (warm streetlights/windows/headlights + cool twilight sky off wet asphalt)
 *  3. Rain-splash moisture & ground-contact grime gradient near y < wetSplashHeight
 *
 * @param {THREE.Material} material
 * @param {Object} [options]
 * @param {number} [options.wetSplashHeight=0.55] - Height of rain-splash darkening band (0 for roofs/foliage)
 * @param {number} [options.canyonAO=1.0] - Strength of alley canyon sky-visibility AO [0..1]
 * @param {number} [options.bounceStrength=1.0] - Strength of indirect ground-bounce GI
 * @param {number} [options.grimeStrength=0.40] - Albedo darkening in the rain-splash zone
 */
export function applyAlleyGI(material, options = {}) {
  if (!material) return material;

  const isSupported =
    material.isMeshStandardMaterial ||
    material.isMeshPhysicalMaterial ||
    material.isMeshLambertMaterial ||
    material.isMeshPhongMaterial;

  if (!isSupported) return material;

  const wetSplashHeight = options.wetSplashHeight !== undefined ? options.wetSplashHeight : 0.55;
  const canyonAO = options.canyonAO !== undefined ? options.canyonAO : 1.0;
  const bounceStrength = options.bounceStrength !== undefined ? options.bounceStrength : 1.0;
  const grimeStrength = options.grimeStrength !== undefined ? options.grimeStrength : 0.40;

  // Store per-material uniform wrappers so values can even be tuned dynamically
  const localUniforms = {
    uWetSplashHeight: { value: wetSplashHeight },
    uGiCanyonAO: { value: canyonAO },
    uGiBounceStrength: { value: bounceStrength },
    uGiGrimeStrength: { value: grimeStrength },
  };
  material.userData = material.userData || {};
  material.userData.alleyGIUniforms = localUniforms;

  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey;
  // Wetness and AO vary by uniform, so materials can share one program.
  const giKeySuffix = 'alleyGI_volume_v2';

  material.customProgramCacheKey = function () {
    const baseKey = typeof prevCacheKey === 'function' ? prevCacheKey.call(this) : '';
    return baseKey ? `${baseKey}|${giKeySuffix}` : giKeySuffix;
  };

  material.onBeforeCompile = function (shader, renderer) {
    if (typeof prevOnBeforeCompile === 'function') {
      prevOnBeforeCompile.call(this, shader, renderer);
    }

    // Verify required anchors exist before patching
    if (
      !shader.vertexShader.includes('#include <beginnormal_vertex>') ||
      !shader.vertexShader.includes('#include <worldpos_vertex>') ||
      !shader.fragmentShader.includes('#include <lights_fragment_end>')
    ) {
      return;
    }

    // Bind shared GI uniforms + per-material uniforms
    shader.uniforms.uWarmField = sharedGiUniforms.uWarmField;
    shader.uniforms.uSkyTint = sharedGiUniforms.uSkyTint;
    shader.uniforms.uSunsetTint = sharedGiUniforms.uSunsetTint;
    shader.uniforms.uWetSplashHeight = localUniforms.uWetSplashHeight;
    shader.uniforms.uGiCanyonAO = localUniforms.uGiCanyonAO;
    shader.uniforms.uGiBounceStrength = localUniforms.uGiBounceStrength;
    shader.uniforms.uGiGrimeStrength = localUniforms.uGiGrimeStrength;

    // --- Vertex shader patch: compute world position & world normal safely for regular, instanced, and batched meshes ---
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      /* glsl */ `
      #include <common>
      varying vec3 vGiWorldPos;
      varying vec3 vGiWorldNormal;
      `
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      /* glsl */ `
      #include <worldpos_vertex>
      {
        vec4 giWPos = vec4( transformed, 1.0 );
        #ifdef USE_BATCHING
          giWPos = batchingMatrix * giWPos;
        #endif
        #ifdef USE_INSTANCING
          giWPos = instanceMatrix * giWPos;
        #endif
        giWPos = modelMatrix * giWPos;
        vGiWorldPos = giWPos.xyz;
        vGiWorldNormal = inverseTransformDirection( transformedNormal, viewMatrix );
      }
      `
    );

    // --- Fragment shader declarations & helpers ---
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      /* glsl */ `
      #include <common>
      varying vec3 vGiWorldPos;
      varying vec3 vGiWorldNormal;
      uniform highp sampler3D uWarmField;
      uniform vec3 uSkyTint;
      uniform vec3 uSunsetTint;
      uniform float uWetSplashHeight;
      uniform float uGiCanyonAO;
      uniform float uGiBounceStrength;
      uniform float uGiGrimeStrength;

      float giAlleyCenterX( float z ) {
        float ripple = sin( z * 0.065 ) * 0.16;
        float t = max( 0.0, ( -10.0 - z ) / 46.0 );
        float bend = -6.2 * t * t * ( 1.25 - 0.25 * t );
        float backT = max( 0.0, ( z - 18.0 ) / 20.0 );
        float backBend = 1.1 * backT * backT;
        return ripple + bend + backBend;
      }

      float giHash21( vec2 p ) {
        p = fract( p * vec2( 123.34, 456.21 ) );
        p += dot( p, p + 45.32 );
        return fract( p.x * p.y );
      }

      float giNoise2( vec2 p ) {
        vec2 i = floor( p );
        vec2 f = fract( p );
        f = f * f * ( 3.0 - 2.0 * f );
        float a = giHash21( i );
        float b = giHash21( i + vec2( 1.0, 0.0 ) );
        float c = giHash21( i + vec2( 0.0, 1.0 ) );
        float d = giHash21( i + vec2( 1.0, 1.0 ) );
        return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
      }
      `
    );

    // --- Fragment patch 1: Rain-splash moisture & lower wall grime gradient ---
    const wetSplashChunk = /* glsl */ `
      if ( uWetSplashHeight > 0.001 && vGiWorldPos.y < max( uWetSplashHeight * 1.21, 0.14 ) ) {
        float giSplashNoise = giNoise2( vGiWorldPos.xz * 2.1 + vec2( 0.0, vGiWorldPos.y * 1.4 ) ) * 0.34
                            + giNoise2( vGiWorldPos.xz * 6.5 ) * 0.14;
        float giEffH = uWetSplashHeight * ( 0.72 + giSplashNoise );
        float giWetT = 1.0 - smoothstep( 0.0, max( giEffH, 0.05 ), vGiWorldPos.y );
        float giContactGrime = ( 1.0 - smoothstep( 0.0, 0.14, vGiWorldPos.y ) ) * 0.22;
        float giDarken = clamp( giWetT * uGiGrimeStrength + giContactGrime, 0.0, 0.56 );
        diffuseColor.rgb *= ( 1.0 - giDarken );
        #ifdef STANDARD
          roughnessFactor = mix( roughnessFactor, min( roughnessFactor, 0.38 ), giWetT * 0.52 );
        #endif
      }
    `;

    if (shader.fragmentShader.includes('#include <roughnessmap_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>\n${wetSplashChunk}`
      );
    } else if (shader.fragmentShader.includes('#include <color_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>\n${wetSplashChunk}`
      );
    }

    // --- Fragment patch 2: Canyon Sky-Visibility AO + Volume-Sampled Indirect Ground-Bounce GI ---
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <lights_fragment_end>',
      /* glsl */ `
      #include <lights_fragment_end>
      {
        vec3 giN = normalize( vGiWorldNormal + vec3( 0.0, 1e-6, 0.0 ) );
        #ifdef DOUBLE_SIDED
          giN *= ( gl_FrontFacing ? 1.0 : -1.0 );
        #endif

        float giCenterX = giAlleyCenterX( vGiWorldPos.z );
        float giAbsU = abs( vGiWorldPos.x - giCenterX );

        // 1. Alley Canyon Sky-Visibility AO
        float giHeightOpen = smoothstep( 0.05, 4.6, vGiWorldPos.y );
        float giWallProx = 1.0 - smoothstep( 1.4, 5.2, abs( giAbsU - 2.3 ) );
        float giSkyFacing = 0.55 + 0.45 * clamp( giN.y, -1.0, 1.0 );
        float giGroundCrevice = smoothstep( 0.0, 0.78, vGiWorldPos.y );
        float giCanyonVis = mix( 0.58, 1.0, giHeightOpen * 0.65 + giGroundCrevice * 0.35 );
        giCanyonVis = mix( giCanyonVis, giCanyonVis * ( 0.78 + 0.22 * giSkyFacing ), giWallProx * ( 1.0 - giHeightOpen ) );
        // Cover under eaves and the low-walled forecourts. Sheltered
        // facades see less sky than the lamp poles and the wet roadway.
        float giFrontage = smoothstep( 1.9, 2.92, giAbsU );
        float giUnderRoof = 1.0 - smoothstep( 4.8, 5.6, vGiWorldPos.y );
        float giShelter = giFrontage * giUnderRoof;
        giCanyonVis *= 1.0 - giShelter * ( 0.28 + 0.20 * ( 1.0 - giSkyFacing ) );
        float giAO = mix( 1.0, clamp( giCanyonVis, 0.32, 1.0 ), uGiCanyonAO );

        // Low walls and porch soffits see the blue strip overhead, while
        // the warmer horizon only reaches the upper storeys directly.
        vec3 giFilter = mix( vec3(0.80, 1.04, 1.0), vec3(1.0), giHeightOpen );
        reflectedLight.indirectDiffuse *= giAO * giFilter;
        reflectedLight.indirectSpecular *= mix( 1.0, giAO, 0.65 );

        // 2. Volume-Sampled Indirect Ground-Bounce GI (off wet pavement onto eaves, fences, overhangs, branches)
        if ( uGiBounceStrength > 0.001 ) {
          float giUpBounce = max( 0.0, -giN.y * 0.65 + 0.35 );
          float giRoadHeightFalloff = exp( -max( 0.0, vGiWorldPos.y ) * 0.21 );
          float giCorridorMask = 1.0 - smoothstep( 1.4, 8.8, giAbsU );

          // Cool blue-hour zenith + warm sunset horizon reflected upward off the wet road
          float giSunsetSide = 0.5 + 0.5 * clamp( -giN.z, -1.0, 1.0 );
          vec3 giSkyRoadBounce = mix( uSkyTint * 0.48, uSunsetTint * 0.44, giSunsetSide * 0.42 )
                               * giUpBounce * giRoadHeightFalloff * giCorridorMask * 0.42;

          vec3 giCoords = ( ( vGiWorldPos - vec3( ${PROBE_ORIGIN.join(', ')} ) ) * 2.0 + 0.5 )
                        / vec3( ${PROBE_GRID.join(', ')} );
          vec4 giMoments = texture( uWarmField, giCoords );
          vec3 giDirection = ( giMoments.rgb * 255.0 - 128.0 ) / 126.0;
          float giFlux = max( 0.0, giMoments.a + dot( giDirection, giN ) );
          vec3 giWarmIrradiance = vec3( 1.0, 0.525, 0.225 ) * giFlux * ( 0.60 + 0.82 * giUpBounce );

          #ifdef STANDARD
            vec3 giDiffuseAlbedo = diffuseColor.rgb * ( 1.0 - metalnessFactor );
          #else
            vec3 giDiffuseAlbedo = diffuseColor.rgb;
          #endif

          reflectedLight.indirectDiffuse += ( giSkyRoadBounce + giWarmIrradiance )
                                          * giDiffuseAlbedo * ( 0.318309886 * uGiBounceStrength );
        }
      }
      `
    );
  };

  material.needsUpdate = true;
  return material;
}

// The storm front is a field of buoyant cells. Recursive eddies along each
// cell's boundary and turbulent erosion break up the silhouettes at three scales.
// One voxel is roughly 100 m. +z runs away from the observer into the storm.
function makeStormField() {
  const nx = 352, ny = 144, nz = 96;
  const stride = nx * ny;
  const data = new Uint8Array(stride * nz * 2);
  const rand = createRng(32089);
  const sq = x => x*x;
  const clamp = x => Math.max(0, Math.min(1, x));
  function cell(x, y, z, rx, ry, rz, depth) {
    const x0 = Math.max(0, Math.floor(x - rx));
    const x1 = Math.min(nx - 1, Math.ceil(x + rx));
    const y0 = Math.max(0, Math.floor(y - ry));
    const y1 = Math.min(ny - 1, Math.ceil(y + ry));
    const z0 = Math.max(0, Math.floor(z - rz));
    const z1 = Math.min(nz - 1, Math.ceil(z + rz));
    const slope = Math.min(rx, ry, rz) * 70;
    for (let iz = z0; iz <= z1; iz++) {
      for (let iy = y0; iy <= y1; iy++) {
        const section = 1 - sq((iz - z) / rz) - sq((iy - y) / ry);
        if (section <= 0) continue;
        let idx = 2 * (iz * stride + iy * nx + x0);
        for (let ix = x0; ix <= x1; ix++, idx += 2) {
          const falloff = section - sq((ix - x) / rx);
          const density = Math.min(255, slope * falloff);
          if (density > data[idx]) data[idx] = density;
        }
      }
    }
    if (!depth || rx < 2.6) return;
    for (let n = 0; n < 13; n++) {
      const a = rand() * 6.2831853;
      const b = rand() * 1.9 - 0.90;
      const w = Math.sqrt(1 - b*b);
      const r = (0.24 + rand() * 0.28) * Math.min(rx, ry * 1.2, rz * 1.45);
      const spread = 0.85 + rand() * 0.29;
      cell(x + rx * Math.cos(a) * w * spread, y + ry * b * spread,
           z + rz * Math.sin(a) * w * spread, r, r * (rand()*0.5 + 0.74),
           r * 0.86, depth-1);
    }
  }
  // Across the lane the sight line falls between a lit, rising tower and
  // a smaller anvil. A ragged condensation deck ties them to the horizon.
  for (let x = 0; x < nx; x += 10 + rand()*13) {
    cell(x, 22 + rand()*16, 57 + rand()*15, 22 + rand()*16,
         9 + rand()*11, 16, 2);
  }
  for (const [x,y,z,rx,ry,rz] of [
    [189,50,52,31,23,18], [200,70,54,26,26,22], [187,89,49,17,18,17],
    [216,88,61,18,15,16], [215,48,32,20,23,16], [239,47,53,27,18,18],
    [165,49,44,14,15,14], [105,44,38,23,23,22], [91,60,42,19,17,16],
    [41,42,54,25,16,22], [304,58,60,24,30,23], [332,71,47,18,15,15]
  ]) cell(x, y, z, rx, ry, rz, 3);

  // Integrate directional optical depth once from the setting sun. The
  // second channel stores optical depth at voxel centres, including the
  // forward penumbra. Trilinear reads then replace secondary light marches.
  const slab = new Float32Array(stride * 2);
  let src = 0, dst = stride;
  for (let z = nz - 1; z >= 0; z--) {
    for (let y = 0; y < ny - 1; y++) {
      const condense = clamp((y - 11) / 13);
      for (let x = 1; x < nx; x++) {
        const i = y * nx + x;
        const p = i + src;
        const j = (i + stride * z) * 2;
        const shadow = (slab[p - 1] * 0.96 + slab[p] * 0.04) * 0.6
                     + (slab[p + nx - 1] * 0.96 + slab[p + nx] * 0.04) * 0.4;
        const d = data[j] * condense;
        data[j] = d;
        const od = d * 0.058;
        data[j+1] = Math.min(255, shadow + 0.5 * od);
        slab[i + dst] = Math.min(300, shadow * 0.916 + od);
      }
    }
    src = stride - src;
    dst = stride - dst;
  }
  return {data, nx, ny, nz};
}

// Bake the cloud radiance, including secondary light scattering, a single
// time. The camera and mirror passes subsequently need one cube lookup.
const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vLocalDir;
  void main() {
    vLocalDir = position;
    // Ignore camera translation even in the oblique reflection pass.
    vec4 clip = projectionMatrix * vec4( mat3( viewMatrix ) * position, 1.0 );
    gl_Position = clip.xyww;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vLocalDir;
  uniform vec3 uSunDir;
  uniform highp sampler3D uStorm;
  uniform highp sampler3D uNoise;

  float turbulence( vec3 p ) {
    return textureLod( uNoise, (p + 0.5) / 64.0, 0.0 ).r - 0.5;
  }

  // Stretch wispy ice clouds along a separate wind direction, well above
  // the convective cells. The feathered bands also cross the zenith.
  vec3 clearSky( vec3 d ) {
    float h = max( d.y, 0.0 );
    float west = clamp( dot( normalize( d.xz + 1e-5 ), normalize( uSunDir.xz ) ) * 0.5 + 0.5, 0.0, 1.0 );
    float mu = max( 0.0, dot(d, uSunDir) );
    vec3 sky = mix( vec3(0.020, 0.083, 0.264), vec3(0.004, 0.018, 0.086), smoothstep(0.26, 0.79, h) );
    vec3 horizon = mix( vec3(0.17, 0.13, 0.17), vec3(1.26, 0.305, 0.061), west*west );
    sky += horizon * exp( -h * 7.2 );
    sky += vec3(1.45,0.39,0.063) * pow( mu, 18.0 ) * exp(-h * 3.1);
    sky += vec3(1.45,0.65,0.125) * pow( mu, 97.0 ) ;
    sky += vec3(0.29,0.061,0.051) * exp( -abs( h - 0.15 ) * 9.0 ) * (0.45 + 0.55 * west);
    vec3 q = vec3( d.xz / max(0.09, h), 2.0 ) * vec3(1.58, 5.06, 1.0);
    q.y += turbulence(q * 0.68) * 2.4 + q.x * 0.19;
    float w = turbulence(q) + 0.63 * turbulence(q * 2.2) + 0.39 * turbulence(q * 5.2) + 0.18 * turbulence(q * 12.4);
    vec3 ice = mix( vec3(0.12,0.14,0.26), vec3(1.76,0.46,0.23), mu * mu );
    float amount = smoothstep(0.07, 0.60, w) * smoothstep(0.04, 0.28, h);
    return mix( sky, ice, amount * (0.14 + 0.11 * mu) );
  }

  vec3 stormSky( vec3 sky, vec3 d ) {
    bool west = d.z < 0.0;
    if ( d.y <= 0.025 || abs(d.z) < 0.5 ) return sky;
    vec2 slope = d.xy / abs(d.z);
    float depth = west ? 152.0 : 192.0;
    float offset = west ? 195.0 : 103.0;
    slope.y *= west ? 1.0 : 1.05;
    const vec3 size = vec3(352.0, 144.0, 96.0);
    vec2 ray = vec2(offset, 0.0) + slope * depth;
    if ( ray.x < 0.0 || ray.x > size.x || ray.y > size.y ) return sky;

    vec3 col = vec3(0.0);
    float transmittance = 1.0;
    // A few tens of km away, near-parallel camera rays converge on the
    // lit crown. Re-use another part of the volume towards the cool east.
    const float ds = 1.5;
    for ( int i = 0; i < 64; ++i ) {
      float z = 0.50 + float(i) * ds;
      vec3 p = vec3( ray + slope * z, z );
      if ( p.x < 0.0 || p.x >= size.x || p.y >= size.y ) break;
      float edge = smoothstep( 0.0, 29.0, min(p.x, size.x - p.x) );
      float warp = 17.0 * turbulence( p * vec3(0.10,0.10,0.075) )
                 + 8.0 * turbulence( p * vec3(0.24,0.24,0.16) + vec3(4,0,0) )
                 + 4.55 * turbulence( p * vec3(0.59,0.59,0.35) )
                 + 2.2 * turbulence( p * vec3(1.22,1.22,0.72) );
      vec2 curl = vec2( warp * 0.62, warp * 0.45 +
          7.0 * turbulence( p * vec3(0.175,0.175,0.10) + vec3(4,5,0) ) );
      vec2 cloud = textureLod( uStorm, (p + vec3(curl,0.0) + 0.5) / size, 0.0 ).rg;
      float density = max(0.0, cloud.r - 0.12 - warp * 0.036) * edge;
      if ( density < 0.002 || cloud.r < 0.025 ) continue;
      float h = clamp( p.y / 100.0, 0.0, 1.0 );
      vec3 ambient = mix( vec3(0.024,0.029,0.069), vec3(0.045,0.081,0.207), h );
      vec3 sun = mix( vec3(2.28,0.77,0.054), vec3(3.98,1.25,0.104), h );
      vec3 scatter = sun * exp(-cloud.g * 6.85) + vec3(1.18,0.152,0.072) * exp(-cloud.g * 3.26);
      scatter *= west ? vec3(1.0) : vec3(0.34,0.41,0.82);
      float alpha = 1.0 - exp( -density * 0.68 );
      col += (ambient + scatter) * (transmittance * alpha);
      transmittance *= 1.0 - alpha;
      if (transmittance < 0.004) break;
    }
    // A thin warm layer of afterglow beneath the deck.
    float haze = exp(-max(0.0, d.y - 0.04) * 13.0) * (west ? 0.46 : 0.17);
    return mix( col + sky * transmittance, sky, haze );
  }

  void main() {
    vec3 d = normalize( vLocalDir );
    // The lower half of the cubemap contributes a low, warm return to
    // the IBL, instead of projecting the bright sky under the pavement.
    float f = dot( d.xz, uSunDir.xz ) * 0.5 + 0.5;
    vec3 ground = vec3(0.014,0.026,0.044) + vec3(0.032,0.023,0.012) * (f * f - d.y * 0.5);
    vec3 color = ground;
    if (d.y > 0.0) {
      float a = atan( d.x, d.z );
      float outline = 0.021 + 0.020 * turbulence( vec3(floor(a * 41.0), 1.0, 3.0) )
                            + 0.010 * turbulence( vec3(floor(a * 92.0), 7.0, 4.0) );
      color = mix( vec3(0.048,0.050,0.085), stormSky( clearSky(d), d ),
                   smoothstep(outline - 0.002, outline + 0.004, d.y) );
    }
    gl_FragColor = vec4( color, 1.0 );
  }
`;

function bakeSky(renderer, sunDir) {
  const { data, nx, ny, nz } = makeStormField();
  const storm = volumeTexture(data, nx, ny, nz, THREE.RGFormat);
  const bytes = new Uint8Array(64 * 64 * 64);
  const rng = createRng(19);
  for (let i = 0; i < bytes.length; i++) bytes[i] = rng() * 256;
  const noise = volumeTexture(bytes, 64, 64, 64, THREE.RedFormat);
  noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
  const skyGeo = new THREE.BoxGeometry(2, 2, 2);
  const bake = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    name: 'ThunderheadVolumeBake',
    uniforms: { uSunDir: { value: sunDir }, uStorm: { value: storm }, uNoise: { value: noise } },
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    side: THREE.BackSide, depthWrite: false, depthTest: false, toneMapped: false
  });
  const skyMesh = new THREE.Mesh(skyGeo, mat);
  skyMesh.frustumCulled = false;
  skyMesh.name = 'DuskSkyDome';
  bake.add(skyMesh);
  // Preserve the cloud fringes on high-resolution displays without
  // reserving a full 48 MiB cubemap on a small canvas.
  const shortEdge = Math.min(renderer.domElement.width, renderer.domElement.height);
  const faceSize = shortEdge >= 960 ? 1024 : shortEdge >= 540 ? 768 : 512;
  const cube = new THREE.WebGLCubeRenderTarget(faceSize, {
    type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    generateMipmaps: false, depthBuffer: false,
  });
  const capture = new THREE.CubeCamera(0.05, 4, cube);
  const savedShadows = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  capture.update(renderer, bake);
  storm.dispose();
  noise.dispose();
  mat.dispose();
  const drift = { value: 0 };
  skyMesh.material = new THREE.ShaderMaterial({
    name: 'DuskSkyRadiance',
    uniforms: { uSky: { value: cube.texture }, uDrift: drift },
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: /* glsl */ `
      varying vec3 vLocalDir;
      uniform samplerCube uSky;
      uniform float uDrift;
      void main() {
        vec3 d = normalize( vLocalDir );
        d.x += uDrift * smoothstep(0.02, 0.38, d.y);
        gl_FragColor = textureCube( uSky, d );
      }
    `,
    side: THREE.BackSide, depthWrite: false, depthTest: true, toneMapped: false
  });
  // Draw after opaque meshes to skip the hidden portion of the cube.
  skyMesh.renderOrder = 100;
  // Prefilter a separate low-resolution version for rough specular
  // reflection and diffuse skylight, preserving detailed cloud silhouettes.
  const pmrem = new THREE.PMREMGenerator(renderer);
  // PMREMGenerator disables autoClear while packing faces. The sky is the
  // sole object here, so every sample must pass even on an uncleared face.
  skyMesh.material.depthTest = false;
  const pmremRT = pmrem.fromScene(bake, 0, 0.05, 4, { size: 128 });
  skyMesh.material.depthTest = true;
  pmrem.dispose();
  renderer.shadowMap.autoUpdate = savedShadows;
  return { skyMesh, cube, pmremRT, drift };
}

/**
 * HDR environment, indirect radiance volume, low sun and atmospheric haze.
 * The sun and the houses stay fixed, so its shadow map only needs to be
 * rasterised at first render. Set shadow.needsUpdate to rebake after edits.
 */
export function createSkyAndGI(renderer, scene) {
  const sunDir = SUN_DIRECTION.clone().normalize();
  const { skyMesh, cube, pmremRT, drift } = bakeSky(renderer, sunDir);
  const envMap = pmremRT.texture;
  scene.add(skyMesh);
  scene.environment = envMap;
  scene.environmentIntensity = 1.0;
  // --- 3. HDR Twilight Lighting Rig & Dusk Aerial Fog ---
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  // Cool fill from the strip of sky visible between the eaves.
  const hemiLight = new THREE.HemisphereLight(0x81b3eb, 0x565d72, 1.16);
  hemiLight.name = 'TwilightHemisphereLight';
  scene.add(hemiLight);

  // Low grazing setting sun directional light along SUN_DIRECTION azimuth (slightly lifted to rake eaves & facades)
  const sunLightDir = new THREE.Vector3(sunDir.x * 1.08, Math.max(sunDir.y, 0.21), sunDir.z).normalize();
  const sunLight = new THREE.DirectionalLight(0xffa66e, 0.67);
  sunLight.name = 'SettingSunDirectionalLight';
  sunLight.target.position.set(-1.8, 1.5, -9.0);
  sunLight.position.copy(sunLight.target.position).addScaledVector(sunLightDir, 76);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.autoUpdate = false;
  sunLight.shadow.needsUpdate = true;
  renderer.shadowMap.needsUpdate = true;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.025;
  sunLight.shadow.camera.left = -24;
  sunLight.shadow.camera.right = 24;
  sunLight.shadow.camera.top = 24;
  sunLight.shadow.camera.bottom = -20;
  sunLight.shadow.camera.near = 14;
  sunLight.shadow.camera.far = 152;
  sunLight.shadow.camera.updateProjectionMatrix();
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Opposite-side cool blue-hour skylight fill for vivid cool/warm dusk contrast (no shadows)
  const blueFillLight = new THREE.DirectionalLight(0x739feb, 0.64);
  blueFillLight.name = 'BlueHourFillDirectionalLight';
  blueFillLight.position.set(28, 46, 36);
  blueFillLight.castShadow = false;
  scene.add(blueFillLight);

  // Short-range silhouettes stay crisp against a cooler layer of distant haze.
  scene.fog = new THREE.FogExp2(0x4b607e, 0.0085);

  // --- 4. Per-Frame Update & Cleanup ---
  function update(time) {
    drift.value = 0.026 * Math.sin( (time || 0) * 0.014 );
  }

  function dispose() {
    scene.remove(skyMesh);
    scene.remove(hemiLight);
    scene.remove(sunLight);
    scene.remove(sunLight.target);
    scene.remove(blueFillLight);
    if (scene.environment === envMap) {
      scene.environment = null;
    }
    skyMesh.geometry.dispose();
    skyMesh.material.dispose();
    cube.dispose();
    sharedGiUniforms.uWarmField.value.dispose();
    sunLight.shadow.dispose();
    pmremRT.dispose();
  }

  return {
    skyMesh,
    envMap,
    giUniforms: sharedGiUniforms,
    applyAlleyGI,
    setWarmBounces,
    update,
    dispose,
  };
}
