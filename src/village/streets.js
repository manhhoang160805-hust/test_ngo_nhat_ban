import * as T from 'three';
import {northLane} from './plan.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const PI = Math.PI;
const TAU = 2 * PI;
const grid = [-24, -12, 0, 12, 24];
const roadY = -0.024;

function randomStream(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Generate the height of the water table separately from the small repeating
// stone aggregate. The same metre-scale field drives the sound of footsteps.
function rainField() {
  const random = randomStream(98245);
  const n = 512, span = 58;
  const values = new Float32Array(n * n);
  for (let octave = 0; octave < 5; octave++) {
    const cells = 27 << octave;
    const grid = Float32Array.from({length: cells * cells}, () => random() - 0.5);
    const weight = 0.59 * Math.pow(0.56, octave);
    for (let y = 0; y < n; y++) {
      const v = y * cells / n;
      const i = Math.floor(v);
      const a = i * cells, b = ((i + 1) % cells) * cells;
      const ty = T.MathUtils.smoothstep(v - i, 0, 1);
      for (let x = 0; x < n; x++) {
        const u = x * cells / n;
        const j = Math.floor(u), k = (j + 1) % cells;
        const tx = T.MathUtils.smoothstep(u - j, 0, 1);
        const top = grid[a+j] + (grid[a+k] - grid[a+j]) * tx;
        const bottom = grid[b+j] + (grid[b+k] - grid[b+j]) * tx;
        values[x+y*n] += (top + ty * (bottom - top)) * weight;
      }
    }
  }
  const data = Uint8ClampedArray.from(values, f => (0.46 + f) * 255);
  const map = new T.DataTexture(new Uint8Array(data.buffer), n, n, T.RedFormat);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.magFilter = map.minFilter = T.LinearFilter;
  map.needsUpdate = true;
  function isPuddle(x,z) {
    if (Math.min(Math.abs(x - 12*Math.round(x/12)), Math.abs(z - 12*Math.round(z/12))) > 1.71) return false;
    const i = Math.floor((x / span + 0.5) * n), j = Math.floor((z / span + 0.5) * n);
    // Match RepeatWrapping beyond the original 58 m texture.
    return data[((j%n+n)%n)*n + (i%n+n)%n] >= 150;
  }
  return {map, span, isPuddle};
}

// Use the scene's existing planar reflection and defocused copy. Both paint
// and asphalt lie under the same film of water, so markings never float.
function layAsphalt(group, textures, applyGI, reflection) {
  const rain = rainField();
  const mat = new T.MeshStandardMaterial({
    map: textures.asphalt.map, normalMap: textures.asphalt.normalMap,
    normalScale: new T.Vector2(0.84,0.84), roughnessMap: textures.asphalt.roughnessMap,
    envMapIntensity: 0.58,
  });
  applyGI?.(mat, {canyonAO: 0, wetSplashHeight: 0, bounceStrength: 0.42});
  const patchGI = mat.onBeforeCompile;
  const clock = {value: 0};
  if (reflection) mat.defines = {...mat.defines, VILLAGE_MIRROR: 1};
  mat.customProgramCacheKey = () => 'villageWetSurface2';
  mat.onBeforeCompile = (shader, renderer) => {
    patchGI.call(mat, shader, renderer);
    Object.assign(shader.uniforms, reflection, {
      uRainBasins: {value: rain.map}, uRainScale: {value: 1/rain.span}, uRainTime: clock
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vStreet;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvStreet = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vStreet;
        uniform sampler2D uRainBasins;
        uniform float uRainScale, uRainTime;
        #ifdef VILLAGE_MIRROR
          uniform mat4 uReflectionMatrix;
          uniform sampler2D uReflectionMap, uReflectionBlurMap;
        #endif
        float streetStripe(float p, float width, float aa) {
          return 1.0-smoothstep(width-aa,width+aa,abs(p));
        }
        float streetPaint(vec2 q, float axis) {
          vec2 aa = clamp(fwidth(q)*0.55,0.001,0.06);
          float edge = streetStripe(q.x-1.53,0.045,aa.x) * smoothstep(2.36,2.43,q.y);
          float mainRoad = 1.0-step(2.0,abs(axis));
          float crossing = streetStripe(q.y-3.13,0.62,aa.y) *
            streetStripe(mod(q.x,0.54)-0.27,0.138,aa.x) * (1.0-step(1.55,q.x));
          return mix(edge*0.59,max(edge,crossing),mainRoad);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec2 st = vStreet.xz;
        vec2 d = abs(mod(st+6.0,12.0)-6.0);
        float lane = max(streetPaint(d,st.x),streetPaint(d.yx,st.y));
        float grit = roughnessFactor;
        float field = texture2D(uRainBasins, st*uRainScale+0.5).r + (0.53-grit)*0.115;
        float aa = clamp(0.021+fwidth(field)*0.55,0.024,0.1);
        float mirror = smoothstep(0.59-aa,0.59+aa,field);
        float damp = smoothstep(0.30,0.58,field);
        float pigment = lane*smoothstep(0.27,0.52,grit + 0.16*field);
        float curb = 1.0-0.38*smoothstep(1.40,1.75,min(d.x,d.y));
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(0.54,0.53,0.47),pigment*0.84);
        diffuseColor.rgb *= curb*mix(1.0,0.37,smoothstep(0.22,0.60,field));
        roughnessFactor = mix(mix(0.61+0.34*grit,0.21+0.28*grit,damp),0.052,mirror);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        vec2 slope = (normal-nonPerturbedNormal).xy;
        vec2 ripple = vec2(sin(st.x*29.0+st.y*7.0+uRainTime),cos(st.y*35.0-st.x*11.0-uRainTime*1.5));
        normal = normalize(mix(normal,nonPerturbedNormal,0.42*damp+0.57*mirror));`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #ifdef VILLAGE_MIRROR
          vec4 projection = uReflectionMatrix*vec4(st.x,0.014,st.y,1.0);
          vec2 uvR = projection.xy/max(projection.w,0.001);
          vec2 border = min(uvR,1.0-uvR);
          float valid = smoothstep(0.001,0.023,min(border.x,border.y))*step(0.0,projection.w);
          // Broad, broken sheen on damp grains. Only the puddle core
          // carries a sharp image. Avoid painting it twice on the stripes.
          vec2 uvS = uvR + slope*vec2(0.041,0.16);
          vec3 satin = texture2D(uReflectionBlurMap,uvS).rgb;
          vec3 clearWater = texture2D(uReflectionMap,uvR+ripple*0.0013).rgb;
          float gloss = mix(0.72,0.30,smoothstep(0.15,0.9,grit));
          vec3 villageRadiance = mix(satin*gloss,clearWater*1.08,mirror);
          villageRadiance /= 1.0 + villageRadiance*0.064;
          float facing = clamp(dot(nonPerturbedNormal,geometryViewDir),0.0,1.0);
          float fresnel = 0.032+0.968*pow(1.0-facing,4.5);
          reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular,
            villageRadiance*fresnel,valid*damp);
          reflectedLight.directSpecular *= 1.0-0.82*mirror*valid;
          reflectedLight.indirectDiffuse *= 1.0-0.72*fresnel*mirror;
        #endif`);
  };
  const ground = new T.PlaneGeometry(88,88).rotateX(-PI/2);
  const uv = ground.attributes.uv;
  for (let i=0; i<uv.count; i++) uv.setXY(i,uv.getX(i)*27.5,uv.getY(i)*27.5);
  const mesh = new T.Mesh(ground,mat);
  mesh.name = 'Rain-darkened asphalt';
  mesh.position.y = roadY;
  mesh.userData.isReflectiveRoad = true;
  mesh.receiveShadow = true;
  mesh.onBeforeRender = () => { clock.value = performance.now()*0.001; };
  group.add(mesh);
  return rain.isPuddle;
}

export function buildStreets(group, lots, applyGI, textures, reflection) {
  const isPuddle = layAsphalt(group,textures,applyGI,reflection);
  const random = randomStream(5739);
  const pick = a => a[Math.floor(random()*a.length)];
  const range = (a,b) => a + (b-a)*random();
  const warmBounces = [];
  const layers = [];

  function layer(name,maps,props={},cast=true) {
    const material = new T.MeshStandardMaterial({
      vertexColors:true, roughness:maps?.roughnessMap ? 0.92 : 0.68,
      map:maps?.isTexture ? maps : maps?.map || null,
      normalMap:maps?.normalMap || null, roughnessMap:maps?.roughnessMap || null,
      ...props,
    });
    applyGI?.(material,{wetSplashHeight:0.28,canyonAO:0.28,bounceStrength:0.64});
    const batch = {name,material,cast,parts:[]};
    layers.push(batch);
    return batch;
  }
  function glow(name,map=null) {
    const batch = {name,material:new T.MeshBasicMaterial({map,vertexColors:true}),cast:false,parts:[]};
    layers.push(batch);
    return batch;
  }
  const foundation = layer('Stone aprons',textures.gutterConcrete,{},false);
  const slabs = layer('Granite and stonework',textures.gutterConcrete);
  const walls = layer('Outer plaster',textures.mortar?.mortar_taupe,{roughness:1});
  const plain = layer('Painted timber and ceramic');
  const wood = layer('Fences and timber',textures.woodAged,{
    color:new T.Color(1.55,1.35,1.20), roughness:0.89, normalScale:new T.Vector2(.52,.52)
  });
  const tiles = layer('Kawara tiles',textures.kawaraRoof,{
    roughness:0.96, normalScale:new T.Vector2(.62,.62)
  });
  const iron = layer('Ironwork',null,{metalness:0.54,roughness:0.42});
  const drains = layer('Storm grates',textures.metalGrate,{metalness:0.36},false);
  const covers = layer('Inspection covers',textures.castIronCover,{metalness:0.48},false);
  const poles = layer('Concrete utility poles',textures.utilityPole);
  const lines = layer('Catenaries',null,{roughness:0.5},false);
  const bark = layer('Bark',textures.foliage.bark);
  const leaves = {side:T.DoubleSide,alphaTest:0.36,roughness:0.57};
  const broad = layer('Broadleaf trees',textures.foliage.broadleafCluster,leaves);
  const needles = layer('Pine trees',textures.foliage.pineNeedles,leaves);
  const flowers = layer('Hydrangeas',textures.foliage.hydrangea,leaves);
  const litter = layer('Wet fallen leaves',textures.wetLeaves,leaves,false);
  const glass = layer('Convex traffic mirrors',null,{roughness:0.12,metalness:0.86},false);
  const pond = layer('Pond',null,{roughness:0.064,envMapIntensity:1.3},false);
  const paper = glow('Paper lanterns');
  const windows = glow('Distant lattice windows',textures.windows.shojiLit);
  const vec = (x,y,z) => new T.Vector3(x,y,z);
  const frame = new T.Matrix4();
  function place(x,z,yaw=0) {
    frame.makeRotationY(yaw).setPosition(x,0,z);
  }
  function put(batch,geo,c,x,y,z,yaw=0,pitch=0,roll=0) {
    if (roll) geo.rotateZ(roll);
    if (pitch) geo.rotateX(pitch);
    if (yaw) geo.rotateY(yaw);
    geo.translate(x,y,z).applyMatrix4(frame);
    const n = geo.attributes.position.count;
    const colors = new Float32Array(3*n);
    const tint = new T.Color(c);
    for (let i=0; i<n; i++) tint.toArray(colors,i*3);
    geo.setAttribute('color',new T.BufferAttribute(colors,3));
    batch.parts.push(geo);
  }
  function box(batch,c,x,y,z,w,h,d,yaw=0,pitch=0,roll=0) {
    put(batch,new T.BoxGeometry(w,h,d),c,x,y,z,yaw,pitch,roll);
  }
  function plane(batch,c,x,y,z,w,h,yaw=0,pitch=0,roll=0) {
    put(batch,new T.PlaneGeometry(w,h),c,x,y,z,yaw,pitch,roll);
  }
  function taper(batch,c,x,y,z,top,base,h,segments=10) {
    put(batch,new T.CylinderGeometry(top,base,h,segments),c,x,y,z);
  }
  function beam(batch,c,a,b,r1,r2=r1) {
    const delta = b.clone().sub(a);
    const geo = new T.CylinderGeometry(r2,r1,delta.length(),6,1,true);
    geo.applyQuaternion(new T.Quaternion().setFromUnitVectors(vec(0,1,0),delta.normalize()));
    put(batch,geo,c,(a.x+b.x)/2,(a.y+b.y)/2,(a.z+b.z)/2);
  }
  function light(x,y,z,power) {
    const v = vec(x,y,z).applyMatrix4(frame);
    warmBounces.push(new T.Vector4(v.x,y,v.z,power));
  }

  const dark = 0x26272b, brass = 0xcb9b4e, vermilion = 0xb43822;
  const amber = new T.Color(4.25,1.82,0.57);
  const cream = new T.Color(3.15,1.72,0.72);

  function lantern(x,y,z,r,red=false,power=0.82) {
    const profile = [[0.54,-1.32],[0.85,-1.07],[1,-0.6],[1,0.6],[0.85,1.07],[0.54,1.32]];
    put(paper,new T.LatheGeometry(profile.map(([a,b]) => new T.Vector2(a*r,b*r)),14),
      red ? new T.Color(4.85,0.44,0.095) : amber,x,y,z);
    for (const side of [-1,1]) taper(iron,dark,x,y+side*1.31*r,z,r*0.6,r*0.6,r*0.27);
    for (const offset of [-0.86,-0.43,0,0.43,0.86]) {
      const radius = r*(Math.abs(offset)>0.8 ? 0.935 : 1.008);
      put(iron,new T.CylinderGeometry(radius,radius,0.006,14,1,true),0x6d3822,x,y+r*offset,z);
    }
    light(x,y,z,power);
  }
  function plant(x,z,r) {
    const h = r*1.54;
    const clay = pick([0x9d4e35,0x5b7d7e,0xc7b399,0x6e4834,0x44586a]);
    taper(plain,clay,x,h*0.5,z,r,r*0.72,h);
    taper(plain,clay,x,h-0.03,z,r*1.09,r*1.09,0.068);
    taper(plain,0x302521,x,h+0.005,z,r*0.92,r*0.9,0.015);
    for (let i=0; i<6; i++) {
      const a = i*2.4;
      const flower = i%3===0;
      plane(flower ? flowers : broad,0xffffff,x+Math.cos(a)*r*0.48,h+r*range(0.77,1.15),
        z+Math.sin(a)*r*0.48,r*2.65,r*2.7,a+1.57,range(0.16,0.85));
    }
  }

  // Each tree has a swept trunk, spreading secondary limbs and several layers
  // of cutout sprays. Varying pitch gives a dense underside at eye level.
  function tree(x,z,h,pine=false) {
    const s = h/5;
    const root = vec(x,0,z), elbow = vec(x+range(-0.3,0.3),h*0.41,z+0.12);
    const top = vec(x-0.14,h*0.9,z-0.08);
    beam(bark,0xf3e1cd,root,elbow,0.19*s,0.117*s);
    beam(bark,0xe5dac7,elbow,top,0.13*s,0.046*s);
    const angle = random()*TAU;
    const color = pick([0xffedc4,0xd5eacb,0xfcffc4,0xf3fff3]);
    for (let i=0; i<9; i++) {
      const t = i/9, a = angle + i*2.4;
      const spread = s*range(1.23,1.65)*(1-0.8*t*t);
      const from = elbow.clone().lerp(top,t);
      const out = from.clone().add(vec(Math.cos(a)*spread,s*range(0.22,0.65),Math.sin(a)*spread));
      const mid = from.clone().lerp(out,0.58);
      mid.y -= s*0.12;
      beam(bark,0xd4cec6,from,mid,0.062*s,0.035*s);
      beam(bark,0xd4cec6,mid,out,0.039*s,0.01*s);
      for (let j=0; j<(z < -30 ? 7 : 11); j++) {
        const az = j*2.4+a, r = s*range(0.04,0.52);
        const w = s*range(1.05,1.67);
        const tint = new T.Color(color).multiplyScalar(range(0.76,1.56) + t*0.4);
        plane(pine ? needles : broad,tint,out.x+r*Math.sin(az),out.y+s*range(0.04,0.62),
          out.z+r*Math.cos(az),w,w*(pine?0.63:0.88),az,range(0.12,1.42),range(-0.45,0.45));
      }
    }
  }

  function paving(lot) {
    place(lot.x,lot.z);
    const garden = lot.kind==='garden';
    // Dark mortar is visible through narrow joints between paving stones.
    box(foundation,garden ? 0x738054 : 0x656363,0,-0.055,0,8,0.098,8);
    if (!garden) box(foundation,0xaaaaa8,0,-0.011,0,6.52,0.021,6.52);
    for (let side=0; side<4; side++) {
      place(lot.x,lot.z,side*PI/2);
      const grate = Math.floor(range(1,9));
      for (let i=0;i<10;i++) {
        const u = i*0.8-3.6;
        if (!garden) box(foundation,pick([0xcecbc3,0xc7bdae,0xaeaead,0xc2c3bf]),
          -3.637+i*0.726,-0.019,3.63,0.717,0.038,0.737);
        const vent = i===grate;
        box(foundation,vent ? 0x6a6a69 : 0xb1b2b0,u,-0.031,4.13,0.789,0.052,0.255);
        if (vent) {
          plane(drains,0xffffff,u,-0.003,4.13,0.75,0.221,0,-PI/2);
        } else {
          plane(iron,0x292528,u-0.34,-0.003,4.13,0.024,0.084,0,-PI/2);
        }
      }
      if (random()<0.65) {
        const u=range(-1.64,1.64), size=pick([0.38,0.56,0.63]);
        put(covers,new T.CircleGeometry(size/2,24),0xffffff,u,roadY+0.003,range(4.9,5.68),random()*PI,-PI/2);
      }
      for (let i=0;i<3;i++) {
        const w = range(0.23,0.57);
        plane(litter,0xfff5db,range(-3.96,3.96),roadY+0.005,range(4.41,4.95),w,w,random()*TAU,-PI/2);
      }
    }
  }

  function gabledRoof(x,y,z,w,d,rise) {
    const slope = Math.atan2(rise,d/2);
    const half = Math.hypot(d/2,rise);
    const tint = pick([0xdee2eb,0xe1d5c8,0xbec8d5,0xb8b4b1]);
    for (const side of [-1,1]) {
      box(wood,0xcbbaa9,x,y+rise*0.5-0.101,z+side*d/4,w,0.15,half,0,side*slope);
      box(tiles,tint,x,y+rise*0.5,z+side*d/4,w+0.09,0.099,half+0.045,0,side*slope);
    }
    box(tiles,0xc5bfb6,x,y+rise+0.065,z,w+0.12,0.138,0.18);
  }

  function stoneLantern(x,z) {
    const granite = 0xb8b9a7;
    taper(slabs,granite,x,0.12,z,0.23,0.32,0.24,6);
    taper(slabs,granite,x,0.43,z,0.105,0.126,0.53,8);
    taper(slabs,granite,x,0.74,z,0.254,0.133,0.136,6);
    box(paper,cream,x,0.97,z,0.29,0.35,0.29);
    for (const i of [-1,1]) for (const j of [-1,1])
      box(slabs,granite,x+i*0.145,0.97,z+j*0.145,0.067,0.35,0.067);
    taper(slabs,0x828b72,x,1.255,z,0.092,0.419,0.25,6);
    taper(slabs,granite,x,1.45,z,0.042,0.091,0.14,8);
    light(x,0.97,z,0.56);
  }

  function garden(lot) {
    place(lot.x,lot.z,lot.yaw);
    const shrine = lot.x<0;
    const side = shrine ? 1 : -1;
    tree(-side*2.7,-1.65,5.4,true);
    tree(side*2.55,-2.46,6.5);
    tree(-side*2.79,1.82,3.74);
    const px = side*1.86, pz = 0.91;
    put(pond,new T.CircleGeometry(1,52).scale(1.57,1.97,1),0x26494a,px,0.023,pz,0,-PI/2);
    for (let i=0;i<26;i++) {
      const a = (i+0.35)*TAU/26;
      const s = range(0.24,0.41);
      const geom = new T.SphereGeometry(1,7,4).scale(s,s*range(0.46,1.16),s*0.81);
      put(slabs,geom,pick([0x858879,0xb4b8a1,0x7c805f]),px+1.57*Math.cos(a),0.07,pz+1.97*Math.sin(a),a);
    }
    for (let i=0;i<11;i++) {
      const a = i*2.4, r = range(0.30,1.1);
      const x = px+Math.cos(a)*r, z = pz+Math.sin(a)*r;
      put(plain,new T.CircleGeometry(range(0.08,0.16),12,0.2,5.84),0x547044,x,0.035+i*0.001,z,a,-PI/2);
      if (i%3===0) for (let p=0;p<6;p++)
        put(plain,new T.SphereGeometry(1,5,3).scale(0.022,0.054,0.019),0xffcad2,
          x+Math.sin(p)*0.028,0.082,z+Math.cos(p)*0.028,p,0.52);
    }
    for (let i=0;i<10;i++) {
      const x = -side*(0.44+0.22*Math.sin(i*0.89));
      const rock = new T.CylinderGeometry(0.34,0.39,0.079,7).scale(1.36,1,0.79);
      put(slabs,rock,0xccccbd,x,0.023,3.57-0.51*i,range(-0.32,0.32));
    }
    stoneLantern(1.88,3.36);
    stoneLantern(-1.88,3.36);
    for (let i=0;i<19;i++) {
      const a = i*2.4;
      plane(flowers,0xfff3ff,-side*range(2.88,3.64),range(0.2,0.37),range(-3.5,3.45),
        0.87,0.8,a,0.42);
    }
    if (shrine) {
      for (const t of [-1,1]) {
        const x=t*1.21;
        taper(plain,vermilion,x,1.48,2.78,0.123,0.15,2.96,14);
        taper(iron,dark,x,0.22,2.78,0.157,0.17,0.45,14);
        taper(iron,brass,x,0.438,2.78,0.165,0.165,0.044,14);
      }
      box(plain,vermilion,0,2.37,2.78,3.29,0.145,0.145);
      box(plain,vermilion,0,2.92,2.78,3.61,0.183,0.24);
      box(iron,dark,0,3.081,2.78,2.46,0.157,0.36);
      for (const t of [-1,1]) box(iron,dark,t*1.59,3.126,2.78,0.75,0.16,0.36,0,0,t*0.127);
      box(iron,brass,0,2.659,2.81,0.39,0.52,0.165);
      box(iron,dark,0,2.65,2.919,0.31,0.44,0.065);
    }
    box(slabs,0xc6c4b8,0,0.17,-2.55,3.21,0.36,2.32);
    box(wood,0xd5a08a,0,1.31,-2.72,2.48,1.92,1.68);
    plane(windows,cream,0,1.34,-1.871,1.68,1.43);
    gabledRoof(0,2.29,-2.54,3.47,2.94,0.84);
    for (const t of [-1,1]) {
      box(plain,shrine ? vermilion : 0x704637,t*1.29,1.31,-1.56,0.15,1.96,0.15);
      lantern(t*0.96,1.73,-1.34,0.177,shrine);
      box(iron,dark,t*0.96,2.16,-1.34,0.016,0.37,0.016);
    }
    for (let i=0;i<3;i++) box(slabs,0xada99b,0,0.05+i*0.106,-0.87-i*0.214,1.7,0.116,0.25);
  }

  function cable(a,b,sag,r) {
    const path = new T.QuadraticBezierCurve3(a,a.clone().lerp(b,0.5).add(vec(0,-2*sag,0)),b);
    put(lines,new T.TubeGeometry(path,12,r,4,false),0x22242a,0,0,0);
  }

  function utilities() {
    for (const street of grid) {
      const side = street===24 || street===0 ? -1 : 1;
      const x = street+side*2.06;
      place(x,0);
      for (let i=0;i<5;i++) {
        const z = i===4 ? 25.94 : i*12-21.84;
        const last = (i-1)*12-21.84;
        taper(poles,0xeee7d9,0,3.98,z,0.098,0.147,8.04,12);
        taper(iron,dark,0,0.66,z,0.153,0.164,1.36);
        for (let j=0;j<4;j++) taper(plain,0xe7ac2a,0,0.22+j*0.29,z,0.166,0.166,0.126);
        for (const h of [1.4,3.6,4.96,6.18,7.58])
          taper(iron,0x41444c,0,h,z,0.149,0.147,0.081);
        box(iron,0x4e5155,0,7.58,z,1.6,0.093,0.093);
        box(iron,0x343438,-side*0.21,5.82,z,0.51,0.077,0.09);
        for (const offset of [-0.68,-0.23,0.68]) {
          taper(plain,0xc1c8ba,offset,7.736,z,0.051,0.066,0.204,7);
          if (i) cable(vec(offset,7.82,last),vec(offset,7.82,z),0.26,0.011);
        }
        if (i) {
          cable(vec(0,6.18,last),vec(0,6.18,z),0.38,0.022);
          cable(vec(-side*0.42,5.84,last),vec(-side*0.42,5.84,z),0.56,0.012);
        }
        if ((i+street/12)%2===0) {
          const tx = -side*0.32;
          taper(iron,0x74787b,tx,6.75,z,0.222,0.208,0.73);
          taper(iron,0x474d4f,tx,7.12,z,0.244,0.244,0.04);
          box(iron,dark,tx*0.5,6.36,z,0.56,0.085,0.3);
          cable(vec(tx,7.19,z),vec(-side*0.68,7.82,z),0.24,0.016);
        }
        const arm = -side*0.94;
        beam(iron,0x68645f,vec(0,4.16,z),vec(arm,4.3,z),0.032);
        beam(iron,0x68645f,vec(0,3.72,z),vec(arm*0.62,4.25,z),0.021);
        taper(iron,dark,arm,4.22,z,0.079,0.272,0.151,12);
        taper(paper,amber,arm,4.09,z,0.204,0.131,0.12,12);
        light(arm,4.08,z,1.14);
        if (i!==4) {
          const turn = -side*PI/2;
          plane(plain,0x336385,-side*0.151,1.92,z,0.21,0.56,turn);
          for (let j=0;j<4;j++)
            plane(plain,0xe3d5b8,-side*0.158,2.07-j*0.093,z,0.105,0.037,turn);
        }
      }
    }
    // Feeders run perpendicular to the street lines at alternate corners.
    place(0,0);
    for (const z of [-21.84,2.16,25.94]) {
      let prev;
      for (const street of grid) {
        const x = street+(street===24 || street===0 ? -2.06 : 2.06);
        if (prev!==undefined) cable(vec(prev,6.18,z),vec(x,6.18,z),0.49,0.017);
        prev = x;
      }
    }
  }

  // Convex mirrors on the blind approaches to the two central lanes.
  function trafficMirror(x,z,yaw) {
    place(x,z,yaw);
    const orange = 0xd56a1c;
    taper(plain,orange,0,1.346,0,0.041,0.05,2.71);
    taper(iron,dark,0,0.109,0,0.072,0.081,0.225);
    beam(iron,dark,vec(0,2.57,0),vec(0,2.57,0.14),0.033);
    put(plain,new T.TorusGeometry(0.364,0.032,5,28),orange,0,2.57,0.15,0,0.25);
    put(glass,new T.SphereGeometry(1,20,12).scale(0.354,0.354,0.068),0xd5e3f2,0,2.57,0.15,0,0.25);
    box(plain,0xf1e5cf,0,1.74,0.05,0.143,0.53,0.02);
    plane(plain,vermilion,0,1.75,0.061,0.064,0.324);
    plane(plain,vermilion,0,1.533,0.061,0.064,0.043);
  }

  function bicycle(x,z) {
    const paint = pick([0x873c32,0x456961,0xd1b577,0x464a59]);
    for (const cx of [-0.53,0.53]) {
      put(iron,new T.TorusGeometry(0.324,0.024,5,22),dark,x+cx,0.35,z);
      put(iron,new T.TorusGeometry(0.299,0.011,4,22),0x9fa4a3,x+cx,0.35,z);
      for (let i=0;i<7;i++) {
        const a = i*PI/7, u = 0.3*Math.cos(a), v = 0.3*Math.sin(a);
        beam(iron,0x777b7d,vec(x+cx+u,0.35+v,z),vec(x+cx-u,0.35-v,z),0.003);
      }
    }
    const A = vec(x-0.53,0.35,z), B = vec(x-0.15,0.77,z);
    const C = vec(x-0.03,0.34,z), D = vec(x+0.407,0.79,z);
    for (const [a,b] of [[A,B],[B,C],[C,D],[D,B],[A,C],[D,vec(x+0.53,0.35,z)]])
      beam(iron,paint,a,b,0.018);
    beam(iron,dark,B,vec(x-0.18,0.9,z),0.022);
    box(iron,dark,x-0.18,0.89,z,0.21,0.058,0.131);
    beam(iron,dark,D,vec(x+0.37,1.01,z),0.018);
    box(iron,dark,x+0.37,1.01,z,0.034,0.036,0.42);
    box(iron,0x716a57,x+0.593,0.827,z,0.279,0.045,0.284);
    for (const side of [-1,1]) {
      box(iron,dark,x+0.59,0.985,z+side*0.14,0.304,0.019,0.016);
      for (let i=0;i<5;i++) box(iron,dark,x+0.47+i*0.064,0.91,z+side*0.14,0.01,0.16,0.01);
    }
  }

  function readingLane(lot) {
    const {gate,bend,end,south,halfWidth,shelfZ,deck,east}=northLane;
    paving(lot);
    place(0,0);
    const west=-halfWidth-.38, right=east+.38, rear=shelfZ-.27,wall=end-.83;
    // A low slatted fence leaves the roofs and garden visible from the lane.
    function fence(x,z,length,yaw,h) {
      place(x,z,yaw);
      box(slabs,0x878585,0,.13,0,length,.31,.14);
      const n=Math.ceil(length/.155);
      for(let i=0;i<n;i++)
        box(wood,i%3?0xb1957d:0x927460,((i+.5)/n-.5)*length,h/2+.12,0,length/n-.014,h-.23,.064);
      for(const y of [.32,h])box(wood,0x836959,0,y,0,length+.05,.083,.115);
      const posts=Math.ceil(length/1.53);
      for(let i=0;i<=posts;i++)
        box(wood,0x745948,(i/posts-.5)*length,h/2,0,.104,h+.12,.11);
    }
    fence(west,(gate+rear)/2,gate-rear,PI/2,1.25);
    fence(0,rear,2.16,0,1.77);
    fence(-west,(rear+wall)/2,wall-rear,PI/2,1.25);
    fence(-west,(gate+south+.36)/2,gate-south-.36,PI/2,1.08);
    fence((right-west)/2,south+.36,right+west,0,1.23);
    fence(right,(south+.36+wall)/2,south+.36-wall,PI/2,1.11);
    place(0,0);
    // A narrow garden, a parked bicycle and the front garden wall close off the two yards.
    tree(-2.36,-30.84,5.1,true);
    bicycle(2.93,-27.9);
    for (const x of [1.58,4.42,5.45,6.63])plant(x,south+.77,.24);
    for (const x of [2.22,2.94,3.65,4.38,4.87,7.31,8.23])plant(x,lot.z+3.65,.17+(x%1)*.1);
    stoneLantern(1.55,wall+.08);
    stoneLantern(7.47,bend);
    box(slabs,0x978b7c,3.35,.14,lot.z+3.94,3.3,.32,.15);
    box(plain,0xa93725,4.94,1.09,lot.z+3.88,.46,.46,.24);
    box(iron,dark,4.94,1.19,lot.z+4.009,.32,.046,.024);
    box(iron,dark,4.94,.42,lot.z+3.88,.079,.91,.079);
    box(iron,dark,4.94,1.34,lot.z+3.88,.51,.052,.31);
    // The step marks the end of the footpath. Recess the seat far enough
    // to see the red book without looking down at the stop.
    // woodAged contains eight vertical planks. Map a single grain strip
    // lengthwise onto each real board instead of repeating all eight across it.
    function board(index,tint,y,z,width,height,depth) {
      const geometry=new T.BoxGeometry(width,height,depth);
      const {position,normal,uv}=geometry.attributes;
      for(let j=0;j<uv.count;j++){
        const across=Math.abs(normal.getZ(j))>.5 ? position.getY(j)/height : position.getZ(j)/depth;
        uv.setXY(j,(index%8+.5+.84*across)/8,.5+.9*position.getX(j)/width);
      }
      put(wood,geometry,tint,0,y,z);
    }
    const front=end-.36;
    box(slabs,0x928675,0,deck/2-.02,(rear+front)/2,2.09,deck+.026,front-rear);
    for(let i=0;i<10;i++)
      board(i,i%2?0xd4af8d:0xbf9477,deck-.011,rear+(i+.5)*(front-rear)/10,2.06,.022,(front-rear)/10-.009);
    place(0,0);
    frame.setPosition(0,deck,0);
    for(const d of [-1,1]) {
      box(wood,0x845d43,d*.93,1.14,rear+.12,.107,2.31,.107);
      for(const z of [-.15,.15])box(iron,dark,d*.62,.23,shelfZ+z,.071,.49,.071);
      box(wood,0xa6896b,d*.62,.45,shelfZ,.119,.089,.48);
    }
    for(let i=-2;i<=2;i++)board(i+2,i%2?0xf6cca2:0xe7bd95,.526,shelfZ+i*.098,1.67,.064,.091);
    gabledRoof(0,2.29,shelfZ,2.53,1.38,.29);
    lantern(-.69,1.95,shelfZ,.15,false,2.55);
    place(0,0);
    // A house icon points east. On the way out the reverse sign points at the lanterns.
    function arrow(x,z,yaw,home){
      place(x,z,yaw);
      // The return sign is read at arm's length, unlike the one across the gate.
      const size=home ? .74 : .62;
      frame.scale(vec(size,size,size)).setPosition(x,home ? .5 : .55,z);
      box(wood,0xd2ac7e,0,1.59,0,1.34,.52,.055);
      box(plain,0x164548,0,1.59,.033,1.26,.45,.016);
      const paint=new T.Color(1.38,1.1,.66);
      box(paper,paint,.132,1.59,.048,.56,.052,.009);
      for(const s of [-1,1])box(paper,paint,.346,1.59+s*.067,.048,.213,.05,.009,0,0,-s*.71);
      if(home){
        for(const s of [-1,1]){
          box(paper,paint,-.365+s*.072,1.67,.048,.2,.042,.009,0,0,-s*.65);
          box(paper,paint,-.365+s*.069,1.536,.048,.069,.147,.009);
        }
      }else{
        box(paper,paint,-.36,1.7,.048,.336,.04,.009);
        for(const s of [-1,1])box(paper,paint,-.36+s*.107,1.564,.048,.045,.24,.009);
      }
    }
    arrow(.11,rear+.077,0,true);
    arrow(lot.x,south+.33,PI,false);
    place(0,0);
    for (const d of [-1,1]){
      box(wood,0x674536,lot.x+d*.29,1.25,south+.376,.046,.79,.054);
      box(iron,dark,d*1.13,2.52,gate-.27,.035,.3,.035);
      lantern(d*1.13,2.13,gate-.27,.17,true);
    }
    // Garden beyond the west fence. Keep the sightline along the bench
    // and the east turn open. These share the existing plant and wall batches.
    box(walls,0xe1d6bd,-3.72,.84,shelfZ-1.22,5.1,1.76,.18);
    box(tiles,0xbcbeca,-3.72,1.77,shelfZ-1.22,5.26,.13,.38);
    for (const x of [-5.84,-4.32,-2.8,-1.28]) box(wood,0xb69874,x,.86,shelfZ-1.11,.1,1.75,.09);
    tree(-3.14,shelfZ-.48,3.54);
    for (const x of [-2.82,-2.24,-1.67]) plant(x,shelfZ+.31,.33);

    // The book is its own small batch so it can move onto Sumi's desk.
    const book=layer('FoundBook',null,{roughness:.48,color:new T.Color(1.3,1.16,1.05)});
    box(book,0xf1dfbd,0,.042,0,.327,.064,.229);
    for(const y of [.006,.081])box(book,0xf63220,0,y,0,.35,.012,.244);
    box(book,0xb32b1a,0,.042,-.115,.35,.08,.02);
    box(book,0xffd889,0,.089,-.015,.147,.005,.065);
    box(book,0xf6ae43,.094,.04,.129,.024,.007,.05);
  }

  const spur=lots.find(l=>l.spur);
  function boundary(yaw) {
    const north=yaw===0&&spur;
    place(0,0,yaw);
    // The wall and closed timber gates mark the physical walking limit.
    for (const x of [-18,-6,6,18]) {
      box(slabs,0x938f84,x,0.22,-26.37,9.8,0.51,0.44);
      box(walls,0xfdf1db,x,0.96,-26.4,9.78,1.04,0.25);
      box(tiles,0xd9dee5,x,1.54,-26.36,9.87,0.147,0.43);
      for (let j=-2;j<=2;j++)
        box(wood,0xc6bcad,x+j*2,0.964,-26.25,0.093,1.02,0.111);
      if (random()<0.53) bicycle(x,-26.01);
      tree(x+range(-2,2),north&&x===6?-27.08:-27.9,range(4.4,7.6),random()<0.34);
    }
    for (const x of grid) {
      const high = x===0;
      const y = high ? 2.68 : 2.16;
      const open=north&&high;
      if(!open)box(wood,0xdbcfbf,x,y*0.46,-26.36,2.31,y*0.96,0.144);
      for (const d of [-1,1]) {
        box(plain,0x44312a,x+d*1.13,y/2,-26.32,0.194,y,0.241);
        if(!open){
          box(wood,0x999186,x+d*0.047,y*0.47,-26.265,0.091,y*0.94,0.052);
          box(iron,0x3c3430,x+d*0.15,1.05,-26.23,0.068,0.241,0.062);
        }
        if (high) {
          box(iron,dark,x+d*1.13,y-0.14,-26.02,0.024,0.35,0.024);
          lantern(x+d*1.13,y-0.55,-26.02,0.183,true);
        }
      }
      gabledRoof(x,y,-26.31,high?3.54:2.85,1.39,0.37);
    }
    // Several independent silhouettes at the end of each vista, lit and unlit.
    for (let i=-3;i<=3;i++) {
      const x = i*8+range(-0.67,0.67), z = range(-37,-32.4)-(north&&(i===0||i===1)?10:0);
      const h = pick([3.1,4.85,5.6,6.2]), w = range(5.1,7.3);
      box(walls,pick([0xfdf8ef,0xb7bfd0,0xa89183,0xdbccaf]),x,h/2,z,w,h,5.5);
      gabledRoof(x,h,z,w+0.57,6.45,range(1.18,1.97));
      const levels = h>4 ? 2 : 1;
      for (let j=0;j<levels;j++) {
        const top = (j+1)*h/levels;
        for (const side of [-1,1]) {
          const lit = random()<0.67;
          const wx = x+side*w*0.26;
          box(wood,0xb2acaa,wx,top-1.26,z+2.78,1.93,1.53,0.1);
          plane(windows,lit ? new T.Color(1.82,1.26,0.91) : new T.Color(0.073,0.129,0.27),
            wx,top-1.26,z+2.84,1.8,1.41);
        }
        box(tiles,0xe4e6e8,x,top-0.37,z+3.08,w,0.097,0.74,0,0.28);
      }
      if (i%2) tree(x+3.87,z+2.52,range(6,10),true);
    }
  }

  for (const lot of lots) {
    if(lot.spur)continue;
    paving(lot);
    if (lot.kind==='garden') {
      garden(lot);
    } else {
      place(lot.x,lot.z,lot.yaw);
      plant(-3.57,3.54,range(0.174,0.241));
      plant(-3.04,3.63,range(0.136,0.201));
      if (random()<0.67) plant(3.57,3.63,0.198);
      if (random()<0.42) bicycle(1.81,-3.67);
      if (random()<0.46) tree(-3.61,-3.63,range(3.4,4.52));
    }
  }
  utilities();
  for (const z of [-12,0,12]) trafficMirror(2.13,z-2.13,-PI/4);
  for (const x of [-12,12]) trafficMirror(x-2.13,-2.13,PI/4);
  for (let i=0;i<4;i++) boundary(i*PI/2);
  if(spur)readingLane(spur);

  for (const {parts,name,material,cast} of layers) {
    if (!parts.length) {
      material.dispose();
      continue;
    }
    const geometry = mergeGeometries(parts,false);
    const mesh = new T.Mesh(geometry,material);
    mesh.name = name;
    mesh.castShadow = cast;
    mesh.receiveShadow = !material.isMeshBasicMaterial;
    group.add(mesh);
    for (const geo of parts) geo.dispose();
    parts.length = 0;
  }
  const foundBook=group.getObjectByName('FoundBook');
  if(foundBook)foundBook.position.set(0,northLane.deck+.558,northLane.shelfZ);
  return {isPuddle,warmBounces,foundBook};
}
