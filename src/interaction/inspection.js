import * as THREE from 'three';
import { lensPoint } from './picker.js';

const smooth = t=>t*t*(3-2*t);
const eye = new THREE.Vector3();
const target = new THREE.Quaternion();
const angles = new THREE.Euler(0,0,0,'YXZ');

export function createInspection(camera,stage,reduceMotion) {
  let state;
  function release() {
    if(!state) return;
    const {obj,position,rotation,scale,reflection}=state;
    obj.position.copy(position);
    obj.quaternion.copy(rotation);
    obj.scale.copy(scale);
    if(reflection===undefined) delete obj.userData.skipReflection;
    else obj.userData.skipReflection=reflection;
    obj.updateMatrixWorld(true);
    state=null;
  }
  function fit(){
    if(!state || state.out) return;
    const {width,height,left,top}=stage.getBoundingClientRect();
    const xy=lensPoint((2*left+width)/innerWidth-1,1-(2*top+height)/innerHeight,camera.aspect);
    const distance=.31;
    const span=2*distance*Math.tan(THREE.MathUtils.degToRad(camera.fov*.5));
    eye.set(xy.x*span*camera.aspect*.5,xy.y*span*.5,-distance);
    camera.localToWorld(eye);
    state.obj.parent.worldToLocal(eye);
    state.fitSize=span*.63*Math.min(width,height,innerHeight)/innerHeight/state.extent;
  }
  function take(obj){
    release();
    const bounds=new THREE.Box3();
    for(const mesh of obj.children){
      if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
      bounds.union(mesh.geometry.boundingBox);
    }
    const size=bounds.getSize(new THREE.Vector3());
    state={obj,position:obj.position.clone(),rotation:obj.quaternion.clone(),scale:obj.scale.clone(),
      reflection:obj.userData.skipReflection,t:0,out:false,extent:Math.max(...size.toArray())};
    obj.userData.skipReflection=true;
    angles.set(size.y<size.z*.5 ? .99 : .16,-.34,-.05,'YXZ');
    fit();
  }
  function turn(dx,dy){
    if(!state || state.out)return;
    angles.y+=dx*.011;
    angles.x=THREE.MathUtils.clamp(angles.x+dy*.011,-Math.PI,Math.PI);
  }
  function putBack(){
    if(!state || state.out)return;
    if(reduceMotion){release();return}
    state.out=true;
    const obj=state.obj;
    state.fromPos=obj.position.clone();
    state.fromRot=obj.quaternion.clone();
    state.fromScale=obj.scale.clone();
    state.t=0;
  }
  function update(dt){
    if(!state)return;
    const s=state;
    s.t=reduceMotion ? 1 : Math.min(1,s.t+dt/(s.out ? .29 : .45));
    const t=smooth(s.t);
    if(s.out){
      s.obj.position.lerpVectors(s.fromPos,s.position,t);
      s.obj.quaternion.slerpQuaternions(s.fromRot,s.rotation,t);
      s.obj.scale.lerpVectors(s.fromScale,s.scale,t);
      if(t>=1)release();
    }else{
      s.obj.position.lerpVectors(s.position,eye,t);
      s.obj.position.y+=.13*Math.sin(Math.PI*t);
      target.setFromEuler(angles).premultiply(camera.quaternion);
      s.obj.quaternion.slerpQuaternions(s.rotation,target,t);
      s.obj.scale.setScalar(THREE.MathUtils.lerp(s.scale.x,s.fitSize,t));
    }
  }
  return {take,turn,putBack,update,fit,release,get active(){return !!state && !state.out;}};
}
