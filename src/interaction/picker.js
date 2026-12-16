import * as THREE from 'three';
import { getCenterX, getRightNormal } from '../core/alleyCurve.js';

// The final pass samples a slightly warped view. Convert the display point
// to the original camera ray so that thin objects near the edge are pickable.
export function lensPoint(x,y,aspect,k=.048) {
  const r2=(x*x*aspect*aspect+y*y)/(aspect*aspect+1);
  const scale=k ? Math.min(.975,.992/(1+k))*(1+k*r2) : 1;
  return new THREE.Vector2(x*scale,y*scale);
}

// A coarse spatial index over contiguous triangle blocks keeps meshes batched.
// Raycast a shared, read-only geometry view with an independent draw range.
// Neither GPU buffers nor the scene's draw ranges are touched.
function prepare(mesh) {
  const geo=mesh.geometry;
  const pos=geo.attributes.position, idx=geo.index;
  const count=idx?.count??pos.count;
  if(count<=900) return {mesh};
  // Adjacent triangles are usually from the same building or prop. Group
  // their bounds into a small tree without reordering face IDs in batches.
  let cells=[];
  const point=new THREE.Vector3();
  for(let from=0;from<count;from+=72) {
    const box=new THREE.Box3(),end=Math.min(from+72,count);
    for(let j=from;j<end;j++) box.expandByPoint(point.fromBufferAttribute(pos,idx?idx.getX(j):j));
    cells.push({from,count:end-from,box});
  }
  while(cells.length>8){
    const parents=[];
    for(let i=0;i<cells.length;i+=8){
      const box=new THREE.Box3(), children=cells.slice(i,i+8);
      for(const child of children)box.union(child.box);
      parents.push({box,children});
    }
    cells=parents;
  }
  const slice=new THREE.BufferGeometry();
  slice.index=idx;
  slice.attributes=geo.attributes;
  if(!geo.boundingSphere)geo.computeBoundingSphere();
  slice.boundingSphere=geo.boundingSphere;
  const view=new THREE.Mesh(slice,mesh.material);
  view.matrixWorld=mesh.matrixWorld;
  return {mesh,cells,view};
}

export function createPicker(scene,camera,lesson,road) {
  const tests=[], portable=[];
  let sky;
  function register(obj,inherited) {
    const tag=lesson.match(obj.name);
    if(tag){
      obj.userData.vocabId=tag.vocabId;
      if(tag.pickup) portable.push(obj);
    }
    const owner=tag?obj:inherited;
    const parts=obj.userData.sources;
    if(parts) for(const r of parts)r.vocabId=lesson.match(r.name)?.vocabId;
    if(obj.name==='DuskSkyDome') sky=obj;
    else if(obj.isMesh && (owner||parts?.some(p=>p.vocabId)) &&
      !obj.material.isShaderMaterial && !obj.userData.skipPick && obj.material.opacity>.02) {
      const record=prepare(obj);
      record.owner=owner;
      record.parts=parts;
      if(owner)obj.userData.vocabId=owner.userData.vocabId;
      tests.push(record);
    }
    for(const child of obj.children)register(child,owner);
  }
  register(scene,null);
  const cast=new THREE.Raycaster(), localRay=new THREE.Ray(),inv=new THREE.Matrix4();
  const points=[];
  function collect(view,cells){
    for(const cell of cells){
      if(!localRay.intersectsBox(cell.box))continue;
      if(cell.children)collect(view,cell.children);
      else{
        view.geometry.setDrawRange(cell.from,cell.count);
        view.raycast(cast,points);
      }
    }
  }
  const masks = new WeakMap();
  function solid(hit,material){
    const map=material.map;
    if (!material.alphaTest || !map?.image?.getContext || !hit.uv) return true;
    if (!masks.has(map)) {
      const {width:w,height:h}=map.image;
      const pixels=map.image.getContext('2d')?.getImageData(0,0,w,h).data;
      masks.set(map,pixels);
    }
    const data=masks.get(map);
    if (!data) return true;
    const {width:w,height:h}=map.image;
    const uv=map.transformUv(hit.uv.clone());
    const offset=Math.min(w-1,Math.floor(uv.x*w))+w*Math.min(h-1,Math.floor(uv.y*h));
    return data[offset*4+3]>=255*material.alphaTest;
  }

  function pick(x,y,distortion=.048){
    camera.updateMatrixWorld();
    cast.setFromCamera(lensPoint(x,y,camera.aspect,distortion),camera);
    cast.far=camera.far;
    let best=null;
    for(const {mesh,view,cells,parts,owner} of tests){
      if(!mesh.visible || owner?.visible===false)continue;
      points.length=0;
      if(!cells) mesh.raycast(cast,points);
      else{
        localRay.copy(cast.ray).applyMatrix4(inv.copy(mesh.matrixWorld).invert());
        collect(view,cells);
      }
      for(const hit of points) {
        if(hit.distance>=cast.far || !solid(hit,mesh.material))continue;
        const piece=parts?.find(r=>r.start<=hit.faceIndex && hit.faceIndex<r.end);
        let vocabId=piece?.vocabId??owner?.userData.vocabId;
        if(!vocabId) continue;
        if(mesh===road.roadMesh){
          const p=hit.point;
          const z=p.z-(p.x-getCenterX(p.z))*getRightNormal(p.z).z;
          const u=(p.x-getCenterX(z))/getRightNormal(z).x;
          if(road.isPuddle(z,u))vocabId=lesson.match('WetPatch')?.vocabId??vocabId;
        }
        cast.far=hit.distance;
        best={vocabId,mesh,owner:owner??mesh,point:hit.point,distance:hit.distance,
          pickup:!!owner && portable.includes(owner)};
      }
    }
    if(!best && sky?.userData.vocabId && cast.ray.direction.y>0)
      best={vocabId:sky.userData.vocabId,owner:sky,pickup:false};
    return best;
  }
  return {pick,portable};
}

// A single transparent overlay on the selected surface. Clip the tint to a
// small world-space radius on merged meshes instead of lighting the whole row.
export function createHighlight(scene){
  const root=new THREE.Group();
  root.userData.skipReflection=true;
  scene.add(root);
  const focus=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
    side:THREE.DoubleSide,forceSinglePass:true,
    uniforms:{centre:{value:new THREE.Vector3()},radius:{value:1},whole:{value:0}},
    vertexShader:`varying vec3 delta;
      uniform vec3 centre;
      void main(){vec4 p=modelMatrix*vec4(position,1.);delta=p.xyz-centre;gl_Position=projectionMatrix*viewMatrix*p;}`,
    fragmentShader:`varying vec3 delta;
      uniform float radius,whole;
      void main(){
        float d=length(delta)/radius;
        float a=mix(.24*(1.-smoothstep(.35,1.,d)),.28,whole);
        if(a<.004)discard;
        gl_FragColor=vec4(1.,.56,.19,a);
      }`
  });
  let active;
  const shells=[];
  return function highlight(hit){
    const target=hit?.pickup?hit.owner:hit?.mesh;
    if(target!==active) {
      root.clear(); active=target;
      target?.traverse(m=>{
        if(!m.isMesh||m.material.alphaTest>0)return;
        const i=root.children.length;
        const overlay=shells[i]??=new THREE.Mesh(m.geometry,focus);
        overlay.geometry=m.geometry;
        overlay.matrixAutoUpdate=false;
        overlay.matrix.copy(m.matrixWorld);
        overlay.renderOrder=9;
        root.add(overlay);
      });
    }
    if(target){
      focus.uniforms.centre.value.copy(hit.point);
      focus.uniforms.radius.value=Math.min(1.0,Math.max(.15,hit.distance*.067));
      focus.uniforms.whole.value=hit.pickup?1:0;
    }
  };
}
