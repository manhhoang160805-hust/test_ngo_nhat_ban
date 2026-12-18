import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// A single vertex-coloured batch per articulated part. Metres, +Z forward.
export function figureParts(material){
  const parts=[];
  function add(hex,shape,x,y,z,roll=0,pitch=0,yaw=0){
    const geo=shape.index?shape.toNonIndexed():shape;
    geo.rotateZ(roll).rotateX(pitch).rotateY(yaw).translate(x,y,z);
    const color=new T.Color(hex),arr=new Float32Array(3*geo.attributes.position.count);
    for(let i=0;i<arr.length;i+=3)color.toArray(arr,i);
    geo.setAttribute('color',new T.BufferAttribute(arr,3));
    parts.push(geo);
  }
  const oval=(c,x,y,z,w,h,d,...angles)=>add(c,new T.SphereGeometry(1,12,8).scale(w,h,d),x,y,z,...angles);
  const box=(c,x,y,z,w,h,d,...angles)=>add(c,new T.BoxGeometry(w,h,d),x,y,z,...angles);
  const tube=(c,r,points)=>add(c,new T.TubeGeometry(new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p))),Math.max(4,points.length*3),r,6),0,0,0);
  const taper=(c,x,y,z,top,base,h,depth=1,...angles)=>add(c,new T.CylinderGeometry(top,base,h,16).scale(1,1,depth),x,y,z,...angles);
  const profile=(c,x,y,z,rows,depth=1)=>add(c,new T.LatheGeometry(rows.map(p=>new T.Vector2(...p)),20).scale(1,1,depth),x,y,z);
  const ring=(c,x,y,z,r,thick)=>add(c,new T.TorusGeometry(r,thick,5,20),x,y,z);
  function build(parent,x=0,y=0,z=0){
    const geo=mergeGeometries(parts,false);
    const mesh=new T.Mesh(geo,material);
    mesh.position.set(x,y,z);
    mesh.receiveShadow=true;
    parent.add(mesh);
    for(const p of parts)p.dispose();
    parts.length=0;
    return mesh;
  }
  return {oval,box,tube,taper,profile,ring,build};
}
