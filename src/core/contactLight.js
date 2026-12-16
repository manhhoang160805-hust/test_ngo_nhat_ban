import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// A short-range diffuse transport pass in linear HDR. The probe volume accounts
// for offscreen light. Here, the actual first visible layer provides local
// occluders and colour bleed on the scale of a drain, a wheel or a gatepost.
const vs = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
`;
const depthFunctions = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D zBuffer;
  uniform sampler2D radiance;
  uniform vec2 px;
  uniform vec2 clipPlanes;
  uniform vec2 tanHalfFov;
  float depthAt(vec2 uv) {
    float z = textureLod(zBuffer, uv, 0.0).r;
    return clipPlanes.x / max(1.0 - z * clipPlanes.y, 0.00001);
  }
  vec3 pointAt(vec2 uv) {
    return vec3((uv * 2.0 - 1.0) * tanHalfFov, -1.0) * depthAt(uv);
  }
`;
const gather = depthFunctions + /* glsl */ `
  vec3 axisDelta(vec3 p, vec2 uv, vec2 d) {
    vec3 a = pointAt(uv + d) - p, b = p - pointAt(uv - d);
    return abs(a.z) < abs(b.z) ? a : b;
  }
  void main() {
    // Align to actual pixels to keep silhouettes stable at half resolution.
    vec2 uv = (floor(vUv / px) + 0.5) * px;
    vec3 p = pointAt(uv);
    float z = -p.z;
    if (z > 34.0) { gl_FragColor = vec4(0.,0.,0.,z); return; }
    vec3 dx = axisDelta(p, uv, vec2(px.x,0.));
    vec3 dy = axisDelta(p, uv, vec2(0.,px.y));
    vec3 n = normalize(cross(dx,dy) + vec3(0.,0.,1e-10));
    float noise = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float theta = noise * 6.2831853;
    vec2 dir = vec2(cos(theta), sin(theta));
    const mat2 rotateSpiral = mat2(-0.737369,0.675490,-0.675490,-0.737369);
    float reach = clamp(0.37 / (z*px.y*tanHalfFov.y), 4.0, 132.0);
    float occ = 0.0;
    vec3 bounce = vec3(0.);
    for (int i = 0; i < 16; ++i) {
      float radius = (float(i) + 0.45 + 0.5 * noise) * 0.0625;
      vec2 tap = uv + floor(dir*(1.75 + reach*radius*radius)+0.5) * px;
      dir = rotateSpiral * dir;
      vec3 v = pointAt(tap) - p;
      float d2 = dot(v,v);
      float hemi = max(dot(n,v) * inversesqrt(d2 + 0.000006) - 0.075, 0.0);
      float visibility = hemi * max(0.0, 1.0 - d2 * 1.45);
      occ += visibility;
      // A reflected ray may land on a bright window or a dim rough wall.
      // Bound the transport of point-sized emitters to suppress fireflies.
      vec3 energy = max(textureLod(radiance,tap,0.0).rgb,vec3(0.));
      bounce += (energy / (1.0 + 2.0 * energy)) * visibility;
    }
    float fade = 1.0 - smoothstep(18.0, 34.0, z);
    vec3 albedo = min(vec3(0.78), 1.4 * sqrt(max(vec3(0.), texture2D(radiance,uv).rgb)));
    vec3 indirect = (0.092 * albedo) * bounce;
    // Store a signed radiance delta and eye distance for the bilateral filter.
    float shade = min(0.76, occ * 0.232);
    vec3 base = min(texture2D(radiance,uv).rgb,vec3(0.50));
    gl_FragColor = vec4((indirect - shade * base) * fade, z);
  }
`;
const resolve = depthFunctions + /* glsl */ `
  uniform sampler2D lightBuffer;
  void main(){
    vec3 c = texture2D(radiance, vUv).rgb;
    float z = depthAt(vUv);
    if(z > 34.0){ gl_FragColor = vec4(c,1.); return; }
    float tol = 1.0 / (0.018*z + 0.022);
    float weight = 0.007;
    vec3 sum = vec3(0.);
    for(int j=-1; j<=1; j++){
      for(int i=-1; i<=1; i++){
        vec2 off = vec2(float(i),float(j));
        vec4 s = textureLod(lightBuffer, vUv + px*off*2.0, 0.0);
        float dz = (s.a-z)*tol;
        float w = 1.0 / ((1.0+dot(off,off)) * (1.0+dz*dz));
        weight += w;
        sum += w * s.rgb;
      }
    }
    vec3 delta = sum / weight;
    gl_FragColor = vec4(max(c * 0.29,c + delta), 1.);
  }
`;

export function createContactLight(camera, source) {
  const { width, height } = source;
  const createTarget = (w,h) => new THREE.WebGLRenderTarget(w,h, {
    type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false
  });
  const low = createTarget(Math.ceil(width/2), Math.ceil(height/2));
  const beauty = createTarget(width,height);
  const uniforms = {
    zBuffer: {value:source.depthTexture}, radiance:{value:source.texture},
    px: {value:new THREE.Vector2(1/width,1/height)},
    clipPlanes: {value:new THREE.Vector2(camera.near,1-camera.near/camera.far)},
    tanHalfFov:{value:new THREE.Vector2()}
  };
  const material = (fragmentShader, data) => new THREE.ShaderMaterial({
    uniforms:data, vertexShader:vs, fragmentShader,
    toneMapped:false, depthTest:false, depthWrite:false, blending:THREE.NoBlending
  });
  const trace = material(gather, uniforms);
  const upsample = material(resolve, {...uniforms, lightBuffer:{value:low.texture}});
  const quad = new FullScreenQuad(trace);
  return {
    render(renderer) {
      const proj = camera.projectionMatrix.elements;
      uniforms.tanHalfFov.value.set(1/proj[0], 1/proj[5]);
      uniforms.clipPlanes.value.set(camera.near, 1-camera.near/camera.far);
      renderer.setRenderTarget(low);
      quad.material=trace;
      quad.render(renderer);
      renderer.setRenderTarget(beauty);
      quad.material=upsample;
      quad.render(renderer);
      return beauty;
    },
    resize(w,h) {
      low.setSize(Math.ceil(w/2),Math.ceil(h/2));
      beauty.setSize(w,h);
      uniforms.px.value.set(1/w,1/h);
    },
    dispose(){ quad.dispose(); trace.dispose(); upsample.dispose(); beauty.dispose(); low.dispose(); }
  };
}
