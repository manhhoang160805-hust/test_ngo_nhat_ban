import * as THREE from 'three';
import { createContactLight } from './contactLight.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// ============================================================================
// Separable HDR Gaussian Blur Shader (for elongated damp wet-asphalt reflections)
// ============================================================================
const ReflectionBlurShader = {
  uniforms: {
    tInput: { value: null },
    uDirection: { value: new THREE.Vector2(1, 0) },
    uTexelSize: { value: new THREE.Vector2(1 / 256, 1 / 256) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4( position.xy, 0.0, 1.0 );
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D tInput;
    uniform vec2 uDirection;
    uniform vec2 uTexelSize;

    void main() {
      // 9-tap Gaussian (5 symmetric pairs) with edge clamping for artifact-free wet streaks
      vec2 stepUv = uDirection * uTexelSize;

      vec3 sum = texture2D( tInput, clamp( vUv, vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.227027;
      sum += texture2D( tInput, clamp( vUv + stepUv * 1.384615, vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.1945946;
      sum += texture2D( tInput, clamp( vUv - stepUv * 1.384615, vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.1945946;
      sum += texture2D( tInput, clamp( vUv + stepUv * 3.230769, vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.1216216;
      sum += texture2D( tInput, clamp( vUv - stepUv * 3.230769, vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.1216216;
      sum += texture2D( tInput, clamp( vUv + stepUv * 5.076923, vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.054054;
      sum += texture2D( tInput, clamp( vUv - stepUv * 5.076923, vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.054054;
      sum += texture2D( tInput, clamp( vUv + stepUv * 6.923077, vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.016216;
      sum += texture2D( tInput, clamp( vUv - stepUv * 6.923077, vec2( 0.002 ), vec2( 0.998 ) ) ).rgb * 0.016216;

      gl_FragColor = vec4( max( sum, vec3( 0.0 ) ), 1.0 );
    }
  `,
};

// ============================================================================
// GPU Auto-Exposure Metering & Temporal Adaptation Shaders
// ============================================================================
const LumDownsampleShader = {
  uniforms: {
    tHDR: { value: null },
    uInvSize: { value: new THREE.Vector2(1 / 32, 1 / 32) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4( position.xy, 0.0, 1.0 );
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D tHDR;
    uniform vec2 uInvSize;

    float getLogLum( vec2 uv ) {
      vec3 c = max( texture2D( tHDR, clamp( uv, vec2( 0.001 ), vec2( 0.999 ) ) ).rgb, vec3( 0.0 ) );
      float lum = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
      return log2( clamp( lum, 0.012, 16.0 ) );
    }

    float getLinLum( vec2 uv ) {
      vec3 c = max( texture2D( tHDR, clamp( uv, vec2( 0.001 ), vec2( 0.999 ) ) ).rgb, vec3( 0.0 ) );
      return clamp( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ), 0.012, 3.0 );
    }

    void main() {
      // 4-tap box downsample storing both log-luminance (R) and clamped linear luminance (B)
      vec2 o = uInvSize * 0.25;
      float ll = 0.25 * (
        getLogLum( vUv + vec2( -o.x, -o.y ) ) +
        getLogLum( vUv + vec2(  o.x, -o.y ) ) +
        getLogLum( vUv + vec2( -o.x,  o.y ) ) +
        getLogLum( vUv + vec2(  o.x,  o.y ) )
      );
      float lin = 0.25 * (
        getLinLum( vUv + vec2( -o.x, -o.y ) ) +
        getLinLum( vUv + vec2(  o.x, -o.y ) ) +
        getLinLum( vUv + vec2( -o.x,  o.y ) ) +
        getLinLum( vUv + vec2(  o.x,  o.y ) )
      );
      // Center-weighted camera metering (stronger focus toward center of frame)
      vec2 centered = vUv * 2.0 - 1.0;
      float weight = 0.42 + 0.58 * exp( -dot( centered, centered ) * 1.9 );
      gl_FragColor = vec4( ll * weight, weight, lin * weight, 1.0 );
    }
  `,
};

const LumAdaptShader = {
  uniforms: {
    tLogLum32: { value: null },
    tPrevAdapt: { value: null },
    uDeltaTime: { value: 0.016 },
    uFirstFrame: { value: 1.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4( position.xy, 0.0, 1.0 );
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tLogLum32;
    uniform sampler2D tPrevAdapt;
    uniform float uDeltaTime;
    uniform float uFirstFrame;

    void main() {
      // 16x16 bilinear reduction across the 32x32 metering texture (blends log + linear average like modern CMOS evaluative metering!)
      float sumWeightedLog = 0.0;
      float sumWeightedLin = 0.0;
      float sumWeights = 0.0;
      for ( int y = 0; y < 16; y ++ ) {
        float fy = ( float( y ) + 0.5 ) / 16.0;
        for ( int x = 0; x < 16; x ++ ) {
          float fx = ( float( x ) + 0.5 ) / 16.0;
          vec3 s = texture2D( tLogLum32, vec2( fx, fy ) ).rgb;
          sumWeightedLog += s.r;
          sumWeights += s.g;
          sumWeightedLin += s.b;
        }
      }

      float invW = 1.0 / max( sumWeights, 0.0001 );
      float geoLum = exp2( sumWeightedLog * invW );
      float linLum = sumWeightedLin * invW;
      // Blend geometric & arithmetic mean so bright sky & headlights actively pull camera iris down!
      float currLum = clamp( mix( geoLum, linLum, 0.52 ), 0.02, 16.0 );

      float adaptedLum = currLum;
      if ( uFirstFrame < 0.5 ) {
        float prevLum = texture2D( tPrevAdapt, vec2( 0.5 ) ).r;
        if ( prevLum > 0.0001 && prevLum < 100.0 ) {
          // Asymmetric iris adaptation: faster when stepping into bright sunset sky, gentler in dusk shadow
          float adaptSpeed = ( currLum > prevLum ) ? 2.6 : 1.55;
          float factor = 1.0 - exp( -uDeltaTime * adaptSpeed );
          adaptedLum = mix( prevLum, currLum, factor );
        }
      }

      gl_FragColor = vec4( adaptedLum, currLum, 0.0, 1.0 );
    }
  `,
};

// Tiny 1x1 RGBA8 encoder so HUD EV readback is 100% WebGL1/WebGL2 spec-compliant on every GPU
const EvEncodeShader = {
  uniforms: {
    tAdaptedLum: { value: null },
    uTargetKey: { value: 0.062 },
    uExposureBias: { value: 1.0 },
    uAutoExposureEnabled: { value: 1.0 },
  },
  vertexShader: /* glsl */ `
    void main() {
      gl_Position = vec4( position.xy, 0.0, 1.0 );
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    uniform sampler2D tAdaptedLum;
    uniform float uTargetKey;
    uniform float uExposureBias;
    uniform float uAutoExposureEnabled;

    void main() {
      float lum = clamp( texture2D( tAdaptedLum, vec2( 0.5 ) ).r, 0.020, 8.0 );
      float autoExp = mix( 1.0, clamp( 1.24 * pow(uTargetKey / lum, 0.73), 0.48, 1.93 ), uAutoExposureEnabled );
      float finalExp = autoExp * uExposureBias;
      float ev = log2( max( finalExp, 0.01 ) );
      // Encode EV in [-4.0, +4.0] into 16-bit fixed point across RG
      float norm = clamp( ( ev + 4.0 ) / 8.0, 0.0, 1.0 );
      float v = floor( norm * 65535.0 + 0.5 );
      float hiInt = floor( v / 256.0 );
      float loInt = v - hiInt * 256.0;
      gl_FragColor = vec4( hiInt / 255.0, loInt / 255.0, 0.0, 1.0 );
    }
  `,
};

/**
 * Custom EffectComposer Pass that updates GPU log-average temporal auto-exposure
 * from the live linear HDR readBuffer without swapping buffers.
 */
class AutoExposurePass extends Pass {
  constructor(targetKey, adaptedUniform = null) {
    super();
    this.needsSwap = false;
    this.targetKey = targetKey;
    this.adaptedUniform = adaptedUniform;
    this.firstFrame = true;
    this.frameCounter = 0;
    this.currentEV = 0.0;
    this.exposureBias = 1.0;
    this.autoExposureEnabled = 1.0;

    this.lum32RT = new THREE.WebGLRenderTarget(32, 32, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    this.lum32RT.texture.generateMipmaps = false;

    const adaptOpts = {
      type: THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.adaptRTs = [
      new THREE.WebGLRenderTarget(1, 1, adaptOpts),
      new THREE.WebGLRenderTarget(1, 1, adaptOpts),
    ];
    this.adaptRTs[0].texture.generateMipmaps = false;
    this.adaptRTs[1].texture.generateMipmaps = false;
    this.readIdx = 0;

    this.evReadbackRT = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    this.evReadbackRT.texture.generateMipmaps = false;
    this.evPixelBuf = new Uint8Array(4);

    this.downsampleMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(LumDownsampleShader.uniforms),
      vertexShader: LumDownsampleShader.vertexShader,
      fragmentShader: LumDownsampleShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });

    this.adaptMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(LumAdaptShader.uniforms),
      vertexShader: LumAdaptShader.vertexShader,
      fragmentShader: LumAdaptShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });

    this.evEncodeMat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(EvEncodeShader.uniforms),
      vertexShader: EvEncodeShader.vertexShader,
      fragmentShader: EvEncodeShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.evEncodeMat.uniforms.uTargetKey.value = targetKey;

    this._fsQuad = new FullScreenQuad(null);
  }

  getAdaptedTexture() {
    return this.adaptRTs[this.readIdx].texture;
  }

  render(renderer, writeBuffer, readBuffer, deltaTime) {
    const dt = Math.min(Math.max(deltaTime || 0.016, 0.0001), 0.15);
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    // 1. Downsample HDR beauty+bloom buffer into 32x32 weighted log-luminance
    this.downsampleMat.uniforms.tHDR.value = readBuffer.texture;
    this.downsampleMat.uniforms.uInvSize.value.set(1 / 32, 1 / 32);
    this._fsQuad.material = this.downsampleMat;
    renderer.setRenderTarget(this.lum32RT);
    this._fsQuad.render(renderer);

    // 2. Reduce 32x32 -> 1x1 & temporally adapt into ping-pong target
    const writeIdx = 1 - this.readIdx;
    this.adaptMat.uniforms.tLogLum32.value = this.lum32RT.texture;
    this.adaptMat.uniforms.tPrevAdapt.value = this.adaptRTs[this.readIdx].texture;
    this.adaptMat.uniforms.uDeltaTime.value = dt;
    this.adaptMat.uniforms.uFirstFrame.value = this.firstFrame ? 1.0 : 0.0;
    this._fsQuad.material = this.adaptMat;
    renderer.setRenderTarget(this.adaptRTs[writeIdx]);
    this._fsQuad.render(renderer);

    this.readIdx = writeIdx;
    this.firstFrame = false;

    // Immediately bind the freshly adapted luminance texture for the downstream filmic pass
    if (this.adaptedUniform) {
      this.adaptedUniform.value = this.adaptRTs[this.readIdx].texture;
    }

    // 3. Periodic lightweight 1x1 RGBA8 readback for smooth HUD EV indicator (every 12 frames)
    this.frameCounter++;
    if (!this.pendingEV && (this.frameCounter === 1 || this.frameCounter % 18 === 0)) {
      this.evEncodeMat.uniforms.tAdaptedLum.value = this.adaptRTs[this.readIdx].texture;
      this.evEncodeMat.uniforms.uTargetKey.value = this.targetKey;
      this.evEncodeMat.uniforms.uExposureBias.value = this.exposureBias;
      this.evEncodeMat.uniforms.uAutoExposureEnabled.value = this.autoExposureEnabled;
      this._fsQuad.material = this.evEncodeMat;
      renderer.setRenderTarget(this.evReadbackRT);
      this._fsQuad.render(renderer);

      // Only the optional diagnostics need CPU data. Never stall the frame for EV.
      this.pendingEV = true;
      renderer.readRenderTargetPixelsAsync(this.evReadbackRT, 0, 0, 1, 1, this.evPixelBuf)
        .then(([hi, lo]) => { this.currentEV = (hi * 256 + lo) * (8 / 65535) - 4; })
        .catch(() => { /* Device loss is handled by the canvas. */ })
        .finally(() => { this.pendingEV = false; });
    }

    renderer.autoClear = oldAutoClear;
  }

  dispose() {
    this.lum32RT.dispose();
    this.adaptRTs[0].dispose();
    this.adaptRTs[1].dispose();
    this.evReadbackRT.dispose();
    this.downsampleMat.dispose();
    this.adaptMat.dispose();
    this.evEncodeMat.dispose();
    this._fsQuad.dispose();
  }
}

// ============================================================================
// Final Body-Cam Filmic AgX + 24mm Optical Lens + Sensor Grain Shader
// ============================================================================
const BodyCamFilmicShader = {
  name: 'BodyCamFilmicShader',
  uniforms: {
    tDiffuse: { value: null },
    uAdaptedLumMap: { value: null },
    uTargetKey: { value: 0.062 },
    uExposureBias: { value: 1.0 },
    uAutoExposureEnabled: { value: 1.0 },
    uDistortion: { value: 0.048 },
    uDistortionEnabled: { value: 1.0 },
    uAspect: { value: 16 / 9 },
    uTime: { value: 0.0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;

    varying vec2 vUv;

    uniform sampler2D tDiffuse;
    uniform sampler2D uAdaptedLumMap;
    uniform float uTargetKey;
    uniform float uExposureBias;
    uniform float uAutoExposureEnabled;
    uniform float uDistortion;
    uniform float uDistortionEnabled;
    uniform float uAspect;
    uniform float uTime;
    uniform vec2 uResolution;

    // --- AgX Filmic Tone Mapping (preserves warm amber highlights & serene cobalt dusk blues) ---
    const mat3 LINEAR_SRGB_TO_REC2020 = mat3(
      vec3( 0.6274039, 0.0690973, 0.0163914 ),
      vec3( 0.3292830, 0.9195404, 0.0880133 ),
      vec3( 0.0433131, 0.0113623, 0.8955953 )
    );

    const mat3 LINEAR_REC2020_TO_SRGB = mat3(
      vec3(  1.6604910, -0.1245505, -0.0181508 ),
      vec3( -0.5876411,  1.1328999, -0.1005789 ),
      vec3( -0.0728499, -0.0083494,  1.1187297 )
    );

    const mat3 AGX_INSET = mat3(
      vec3( 0.8566271533, 0.1373189729, 0.1118982130 ),
      vec3( 0.0951212405, 0.7612419906, 0.0767994186 ),
      vec3( 0.0482516061, 0.1014390365, 0.8113023684 )
    );

    const mat3 AGX_OUTSET = mat3(
      vec3(  1.1271005818, -0.1413297635, -0.1413297635 ),
      vec3( -0.1106066431,  1.1578237022, -0.1106066431 ),
      vec3( -0.0164939387, -0.0164939387,  1.2519364066 )
    );

    vec3 agxContrastSigmoid( vec3 x ) {
      vec3 x2 = x * x;
      vec3 x4 = x2 * x2;
      return  15.5 * x4 * x2
            - 40.14 * x4 * x
            + 31.96 * x4
            -  6.868 * x2 * x
            +  0.4298 * x2
            +  0.1191 * x
            -  0.00232;
    }

    vec3 agxFilmicToneMap( vec3 color ) {
      const float minEv = -12.47393;
      const float maxEv =   4.026069;

      color = LINEAR_SRGB_TO_REC2020 * max( color, vec3( 0.0 ) );
      color = AGX_INSET * color;
      color = max( color, vec3( 1e-10 ) );
      color = ( log2( color ) - minEv ) / ( maxEv - minEv );
      color = clamp( color, 0.0, 1.0 );
      color = agxContrastSigmoid( color );

      // Subtle documentary filmic punch (keeps twilight blues & sodium golds lush without clipping)
      float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
      color = mix( vec3( luma ), color, 1.13 );

      color = AGX_OUTSET * color;
      color = pow( max( color, vec3( 1e-6 ) ), vec3( 2.2 ) );
      color = LINEAR_REC2020_TO_SRGB * color;
      return clamp( color, 0.0, 1.0 );
    }

    // Exact sRGB transfer (OETF)
    vec3 linearToSRGB( vec3 c ) {
      c = clamp( c, 0.0, 1.0 );
      vec3 hi = pow( max( c, vec3( 1e-6 ) ), vec3( 1.0 / 2.4 ) ) * 1.055 - 0.055;
      vec3 lo = c * 12.92;
      return mix( hi, lo, step( c, vec3( 0.0031308 ) ) );
    }

    // Fast animated CMOS sensor noise
    float hash12( vec2 p ) {
      vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
      p3 += dot( p3, p3.yzx + 33.33 );
      return fract( ( p3.x + p3.y ) * p3.z );
    }

    void main() {
      // 1. Subtle 24mm wide-angle barrel lens distortion (aspect-normalized so corners never clip black)
      vec2 c = vUv - 0.5;
      vec2 ca = vec2( c.x * uAspect, c.y );
      float r2Max = max( 0.25 * ( uAspect * uAspect + 1.0 ), 0.001 );
      float r2Norm = dot( ca, ca ) / r2Max;

      float k = uDistortion * uDistortionEnabled;
      // Gentle zoom (~0.975 scaled cleanly to prevent corner clipping at any aspect ratio)
      float zoom = ( uDistortionEnabled > 0.5 ) ? min( 0.975, 0.992 / ( 1.0 + k ) ) : 1.0;
      vec2 uvLens = 0.5 + c * zoom * ( 1.0 + k * r2Norm );

      // 2. Subtle edge radial chromatic aberration (0 at center, 0.0014 at corners)
      vec2 rad = uvLens - 0.5;
      float caShift = 0.0014 * r2Norm;
      vec2 uvR = clamp( uvLens + rad * caShift, vec2( 0.0005 ), vec2( 0.9995 ) );
      vec2 uvG = clamp( uvLens,                 vec2( 0.0005 ), vec2( 0.9995 ) );
      vec2 uvB = clamp( uvLens - rad * caShift, vec2( 0.0005 ), vec2( 0.9995 ) );

      vec3 hdrColor = vec3(
        texture2D( tDiffuse, uvR ).r,
        texture2D( tDiffuse, uvG ).g,
        texture2D( tDiffuse, uvB ).b
      );

      // 3. GPU temporal auto-exposure + twilight base calibration (keeps dynamic EV centered around 0.0!)
      float rawLum = texture2D( uAdaptedLumMap, vec2( 0.5 ) ).r;
      float adaptedLum = ( rawLum > 0.0001 && rawLum < 100.0 ) ? clamp( rawLum, 0.020, 8.0 ) : uTargetKey;
      float autoExp = mix( 1.0, clamp( 1.24 * pow(uTargetKey / adaptedLum, 0.73), 0.48, 1.93 ), uAutoExposureEnabled );
      hdrColor *= autoExp * 1.14 * uExposureBias;

      // 4. AgX Filmic Tone Mapping
      // Cool toe and a mild, luminance-preserving colour separation at dusk.
      float sceneY = dot(hdrColor, vec3(0.2126, 0.7152, 0.0722));
      hdrColor *= mix(vec3(0.81, 0.99, 1.14), vec3(1.06,1.01,0.96), smoothstep(0.01,0.29,sceneY));
      vec3 mapped = agxFilmicToneMap( hdrColor );
      mapped = pow(max(mapped, vec3(0.0)),vec3(1.065));
      // A low blue-black toe keeps texture under the eaves when the sky fills
      // the meter.  The brightest parts of the lamps keep their original rolloff.
      mapped += vec3(0.0020,0.0027,0.0045) * (1.0 - smoothstep(0.0,0.06,sceneY));

      // 5. Soft optical 24mm corner vignette (0.22)
      float vignette = 1.0 - 0.22 * smoothstep( 0.16, 1.15, r2Norm );
      mapped *= vignette;

      // 6. Linear -> exact sRGB encoding
      vec3 srgb = linearToSRGB( mapped );

      // 7. Live-action documentary luminance-dependent CMOS sensor grain + anti-banding dither
      float tSeed = fract( uTime * 19.37 ) * 251.0;
      vec2 px = gl_FragCoord.xy;
      float g1 = hash12( px + vec2( tSeed, tSeed * 0.61 ) );
      float g2 = hash12( px + vec2( tSeed * 1.37 + 17.0, tSeed * 0.89 + 41.0 ) );
      // Triangular PDF grain centered at 0 (smoother, organic filmic feel, eliminates banding)
      float lumaGrain = ( g1 + g2 - 1.0 );

      float displayLuma = dot( srgb, vec3( 0.2126, 0.7152, 0.0722 ) );
      float grainAmp = mix( 0.025, 0.0065, smoothstep( 0.04, 0.72, displayLuma ) );

      // Subtle organic chroma micro-noise in deep dusk shadows
      float cNoiseR = hash12( px * 0.5 + vec2( tSeed + 7.1, 3.3 ) ) - 0.5;
      float cNoiseB = hash12( px * 0.5 + vec2( 11.7, tSeed + 19.4 ) ) - 0.5;
      vec3 chromaGrain = vec3( cNoiseR, -0.35 * ( cNoiseR + cNoiseB ), cNoiseB ) * grainAmp * 0.35;

      srgb = clamp( srgb + vec3( lumaGrain * grainAmp ) + chromaGrain, 0.0, 1.0 );

      gl_FragColor = vec4( srgb, 1.0 );
    }
  `,
};

/**
 * Creates the full real-time HDR Planar Reflection pipeline + HDR Post-Processing
 * Multisampled geometry, screen-space transport, bloom, exposure, then lens and film.
 *
 * @param {THREE.WebGLRenderer} renderer
 * @param {THREE.Scene} scene
 * @param {THREE.PerspectiveCamera} camera
 * @param {Object} [options]
 */
export function createPostProcessing(renderer, scene, camera, options = {}) {
  const reflectionPlaneY = options.reflectionPlaneY !== undefined ? options.reflectionPlaneY : 0.014;
  const bloomStrength = options.bloomStrength !== undefined ? options.bloomStrength : 0.20;
  const bloomRadius = options.bloomRadius !== undefined ? options.bloomRadius : 0.46;
  const bloomThreshold = options.bloomThreshold !== undefined ? options.bloomThreshold : 1.55;
  const targetKey = options.targetKey !== undefined ? options.targetKey : 0.043;
  const baseDistortion = options.distortion !== undefined ? options.distortion : 0.048;

  const size = renderer.getSize(new THREE.Vector2());
  const dpr = renderer.getPixelRatio();
  const fullW = Math.max(2, Math.floor(size.width * dpr));
  const fullH = Math.max(2, Math.floor(size.height * dpr));

  // --- 1. Real-Time HDR Planar Reflection Render Targets & Separable Blur ---
  let reflW = Math.max(128, Math.floor(fullW * 0.5));
  let reflH = Math.max(128, Math.floor(fullH * 0.5));
  let blurW = Math.max(64, Math.floor(reflW * 0.5));
  let blurH = Math.max(64, Math.floor(reflH * 0.5));

  const reflectionRT = new THREE.WebGLRenderTarget(reflW, reflH, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
  });
  reflectionRT.texture.generateMipmaps = false;

  const blurOpts = {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  };
  const reflectionBlurTempRT = new THREE.WebGLRenderTarget(blurW, blurH, blurOpts);
  reflectionBlurTempRT.texture.generateMipmaps = false;

  const reflectionBlurRT = new THREE.WebGLRenderTarget(blurW, blurH, blurOpts);
  reflectionBlurRT.texture.generateMipmaps = false;

  const reflectionBlurMat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(ReflectionBlurShader.uniforms),
    vertexShader: ReflectionBlurShader.vertexShader,
    fragmentShader: ReflectionBlurShader.fragmentShader,
    depthTest: false,
    depthWrite: false,
  });
  const reflectionBlurQuad = new FullScreenQuad(reflectionBlurMat);

  // Planar reflection math objects (pre-allocated for zero per-frame GC)
  const virtualCamera = new THREE.PerspectiveCamera();
  const reflectionMatrix = new THREE.Matrix4();
  const reflectorWorldPosition = new THREE.Vector3(0, reflectionPlaneY, 0);
  const planeNormal = new THREE.Vector3(0, 1, 0);
  const cameraWorldPosition = new THREE.Vector3();
  const rotationMatrix = new THREE.Matrix4();
  const lookAtPosition = new THREE.Vector3();
  const viewVec = new THREE.Vector3();
  const targetVec = new THREE.Vector3();
  const reflectorPlane = new THREE.Plane();
  const clipPlane = new THREE.Vector4();
  const qVec = new THREE.Vector4();
  const hiddenObjects = [];

  const reflectionUniforms = {
    uReflectionMap: { value: reflectionRT.texture },
    uReflectionBlurMap: { value: reflectionBlurRT.texture },
    uReflectionMatrix: { value: reflectionMatrix },
    uReflectionTexelSize: { value: new THREE.Vector2(1 / reflW, 1 / reflH) },
  };

  function renderReflection() {
    camera.updateMatrixWorld();
    cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);

    // Only render mirror reflection when camera is above the road surface
    if (cameraWorldPosition.y <= reflectionPlaneY + 0.02) {
      return;
    }

    // Exact right-handed Reflector.js virtual camera derivation (zero winding inversion!)
    viewVec.subVectors(reflectorWorldPosition, cameraWorldPosition);
    viewVec.reflect(planeNormal).negate().add(reflectorWorldPosition);

    rotationMatrix.extractRotation(camera.matrixWorld);

    lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);
    targetVec.subVectors(reflectorWorldPosition, lookAtPosition);
    targetVec.reflect(planeNormal).negate().add(reflectorWorldPosition);

    virtualCamera.position.copy(viewVec);
    virtualCamera.up.set(0, 1, 0).applyMatrix4(rotationMatrix).reflect(planeNormal);
    virtualCamera.lookAt(targetVec);

    virtualCamera.fov = camera.fov;
    virtualCamera.aspect = camera.aspect;
    virtualCamera.near = camera.near;
    virtualCamera.far = Math.max(camera.far, 500);
    virtualCamera.updateMatrixWorld();
    virtualCamera.updateProjectionMatrix();

    // Build world-space projection matrix BEFORE oblique near-plane clip modification
    reflectionMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0
    );
    reflectionMatrix.multiply(virtualCamera.projectionMatrix);
    reflectionMatrix.multiply(virtualCamera.matrixWorldInverse);

    // Lengyel oblique near-plane clipping (clips geometry beneath road plane y = reflectionPlaneY)
    reflectorPlane.setFromNormalAndCoplanarPoint(planeNormal, reflectorWorldPosition);
    reflectorPlane.applyMatrix4(virtualCamera.matrixWorldInverse);

    clipPlane.set(
      reflectorPlane.normal.x,
      reflectorPlane.normal.y,
      reflectorPlane.normal.z,
      reflectorPlane.constant
    );

    const proj = virtualCamera.projectionMatrix;
    qVec.x = (Math.sign(clipPlane.x) + proj.elements[8]) / proj.elements[0];
    qVec.y = (Math.sign(clipPlane.y) + proj.elements[9]) / proj.elements[5];
    qVec.z = -1.0;
    qVec.w = (1.0 + proj.elements[10]) / proj.elements[14];

    const dotCQ = clipPlane.dot(qVec);
    // When looking steeply skyward, road is completely off-screen and dotCQ approaches 0 or negative
    if (dotCQ <= 0.06) {
      return;
    }

    if (dotCQ > 0.14) {
      clipPlane.multiplyScalar(2.0 / dotCQ);
      proj.elements[2] = clipPlane.x;
      proj.elements[6] = clipPlane.y;
      proj.elements[10] = clipPlane.z + 1.0 - 0.001;
      proj.elements[14] = clipPlane.w;
    }

    // Hide reflective road & opt-out meshes during reflection capture
    hiddenObjects.length = 0;
    scene.traverse((obj) => {
      if (obj.visible && obj.userData && (obj.userData.isReflectiveRoad || obj.userData.skipReflection)) {
        obj.visible = false;
        hiddenObjects.push(obj);
      }
    });

    const prevRT = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevAutoClear = renderer.autoClear;

    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = true;

    renderer.setRenderTarget(reflectionRT);
    renderer.state.buffers.depth.setMask(true);
    renderer.clear(true, true, false);
    renderer.render(scene, virtualCamera);

    // Restore visibility immediately after scene reflection capture
    for (let i = 0; i < hiddenObjects.length; i++) {
      hiddenObjects[i].visible = true;
    }

    // 2-pass separable Gaussian blur (anisotropically taller vertically for authentic wet-asphalt reflection streaks!)
    renderer.autoClear = false;

    reflectionBlurMat.uniforms.tInput.value = reflectionRT.texture;
    reflectionBlurMat.uniforms.uTexelSize.value.set(1 / reflW, 1 / reflH);
    reflectionBlurMat.uniforms.uDirection.value.set(1.45, 0.0);
    renderer.setRenderTarget(reflectionBlurTempRT);
    reflectionBlurQuad.render(renderer);

    reflectionBlurMat.uniforms.tInput.value = reflectionBlurTempRT.texture;
    reflectionBlurMat.uniforms.uTexelSize.value.set(1 / blurW, 1 / blurH);
    reflectionBlurMat.uniforms.uDirection.value.set(0.0, 2.35);
    renderer.setRenderTarget(reflectionBlurRT);
    reflectionBlurQuad.render(renderer);

    renderer.xr.enabled = prevXr;
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    renderer.autoClear = prevAutoClear;
    renderer.setRenderTarget(prevRT);
  }

  // --- 2. Only the geometry pass needs multisampling and depth. ---
  const msaaSamples = renderer.capabilities.isWebGL2
    ? Math.min(options.samples ?? 4, renderer.capabilities.maxSamples || 0)
    : 0;

  const colorRT = new THREE.WebGLRenderTarget(fullW, fullH, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    samples: msaaSamples,
    depthTexture: new THREE.DepthTexture(fullW,fullH,THREE.UnsignedIntType),
  });
  const contact = createContactLight(camera, colorRT);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(fullW, fullH),
    bloomStrength,
    bloomRadius,
    bloomThreshold
  );
  bloomPass.setSize(fullW,fullH);

  const bodyCamPass = new ShaderPass(BodyCamFilmicShader);
  bodyCamPass.material.toneMapped = false;
  bodyCamPass.uniforms.uTargetKey.value = targetKey;
  bodyCamPass.uniforms.uDistortion.value = baseDistortion;
  bodyCamPass.uniforms.uAspect.value = size.width / Math.max(size.height, 1);
  bodyCamPass.uniforms.uResolution.value.set(fullW, fullH);

  const autoExposurePass = new AutoExposurePass(targetKey, bodyCamPass.uniforms.uAdaptedLumMap);
  bodyCamPass.renderToScreen = true;

  let exposureBiasEV = 0.0;
  let elapsedTime = 0.0;

  function render(dt, time) {
    const safeDt = Math.min(Math.max(dt || 0.016, 0.0001), 0.15);
    elapsedTime = time !== undefined ? time : elapsedTime + safeDt;

    // 1. Capture planar reflection + blurred wet-asphalt reflection before main scene render
    renderReflection();

    // 2. Resolve geometry into a linear half-float beauty target. Meter before
    // bloom to avoid halos affecting the iris when panning past a streetlight.
    renderer.setRenderTarget(colorRT);
    renderer.render(scene, camera);
    const beauty = contact.render(renderer);
    autoExposurePass.render(renderer, null, beauty, safeDt);
    bloomPass.render(renderer, null, beauty, safeDt, false);
    bodyCamPass.uniforms.uTime.value = elapsedTime;
    bodyCamPass.render(renderer, null, beauty);
  }

  function resize(w, h) {
    const safeW = Math.max(1, w);
    const safeH = Math.max(1, h);
    const curDpr = renderer.getPixelRatio();
    const effW = Math.max(2, Math.floor(safeW * curDpr));
    const effH = Math.max(2, Math.floor(safeH * curDpr));

    colorRT.setSize(effW, effH);
    contact.resize(effW, effH);
    bloomPass.setSize(effW,effH);

    reflW = Math.max(128, Math.floor(effW * 0.5));
    reflH = Math.max(128, Math.floor(effH * 0.5));
    blurW = Math.max(64, Math.floor(reflW * 0.5));
    blurH = Math.max(64, Math.floor(reflH * 0.5));

    reflectionRT.setSize(reflW, reflH);
    reflectionBlurTempRT.setSize(blurW, blurH);
    reflectionBlurRT.setSize(blurW, blurH);
    reflectionUniforms.uReflectionTexelSize.value.set(1 / reflW, 1 / reflH);

    bodyCamPass.uniforms.uAspect.value = safeW / safeH;
    bodyCamPass.uniforms.uResolution.value.set(effW, effH);
  }

  function getCurrentEV() {
    return autoExposurePass.currentEV;
  }

  function setExposureBias(ev) {
    exposureBiasEV = Number.isFinite(ev) ? ev : 0.0;
    const linearBias = Math.pow(2, exposureBiasEV);
    bodyCamPass.uniforms.uExposureBias.value = linearBias;
    autoExposurePass.exposureBias = linearBias;
  }

  function setDistortionEnabled(flag) {
    bodyCamPass.uniforms.uDistortionEnabled.value = flag ? 1.0 : 0.0;
  }

  function setAutoExposureEnabled(flag) {
    const val = flag ? 1.0 : 0.0;
    bodyCamPass.uniforms.uAutoExposureEnabled.value = val;
    autoExposurePass.autoExposureEnabled = val;
  }

  function dispose() {
    reflectionRT.dispose();
    reflectionBlurTempRT.dispose();
    reflectionBlurRT.dispose();
    reflectionBlurMat.dispose();
    reflectionBlurQuad.dispose();
    bloomPass.dispose();
    autoExposurePass.dispose();
    bodyCamPass.dispose();
    colorRT.dispose();
    contact.dispose();
  }

  return {
    render,
    resize,
    reflectionUniforms,
    getCurrentEV,
    setExposureBias,
    setDistortionEnabled,
    setAutoExposureEnabled,
    dispose,
  };
}
