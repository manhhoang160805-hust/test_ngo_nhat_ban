import * as T from 'three';
import {buildHouses} from './houses.js';
import {buildInteriors} from './interiors.js';
import {buildStreets} from './streets.js';
import {buildResidents} from '../props/residents.js';
import {createPicker,lensPoint} from '../interaction/picker.js';
import {side,pose,slide,inside,atEntrance,villageStart} from './plan.js';

export function createVillageWorld({scene,camera,lesson,textures,applyGI,reflection,alley,sky,originalBounces}){
  const {lots,tags}=lesson.village;
  const root=new T.Group(),ray=new T.Raycaster(),targets=new Map();
  root.name='Village';
  let active=false,streets,actors,previous,bounces,outdoors;
  const residents=lots.filter(l=>l.open).map(l=>({
    ...l.actor,x:l.x,z:l.z-side(l)*1.76,yaw:l.yaw,indoor:true,
    uniform:['bakery','cafe'].includes(l.kind)?'cap':['florist','workshop','inn'].includes(l.kind)?'band':'',
    face:pose(l,-.28,l.actor.height-.18,-.12)
  }));
  function setup(){
    streets=buildStreets(root,lots,applyGI,textures,reflection)??{};
    buildHouses(root,lots.filter(l=>l.kind!=='garden'),applyGI);
    root.updateMatrixWorld(true);
    outdoors=createPicker(root,camera,lesson,{}).pick;
    const furnishings=buildInteriors(root,lots,applyGI);
    actors=buildResidents(residents,applyGI);
    root.add(actors.group);
    bounces=[...(streets.warmBounces??[])];
    for(const {root:figure,spec} of actors.people){
      const actor=figure.getObjectByName('Resident');
      actor.userData.vocabId=lesson.match('Resident').vocabId;
      targets.set(spec.id,[actor]);
      bounces.push(new T.Vector4(spec.x,1.65,spec.z+Math.cos(spec.yaw),1.55));
    }
    for(const {object,lotId,tag} of furnishings){
      const id=tags[tag];
      if(!lesson.words.has(id)||!targets.has(lotId))throw Error('Thiếu thẻ đồ vật '+tag);
      object.userData.vocabId=id;
      targets.get(lotId).push(object);
    }
    scene.add(root);root.updateMatrixWorld(true);
  }
  function change(flag){
    active=flag;
    root.visible=active;
    for(const group of alley)group.visible=!active;
    sky.setWarmBounces(active?bounces:originalBounces);
    document.body.classList.toggle('in-village',active);
  }
  function enter(controller,lot,indoor=false){
    if(!active){
      if(!actors)setup();
      const p=controller.getState();
      previous=[p.z,p.u,p.y,p.yaw,p.pitch];
      change(true);
    }
    controller.setView(...(lot?pose(lot,indoor?.83:4.98):villageStart));
    camera.updateMatrixWorld();
  }
  function leave(controller){
    if(!active)return;
    change(false);controller.setView(...previous);camera.updateMatrixWorld();
  }
  function current(){return active?inside(lots,camera.position):null;}
  function entrance(){return active?atEntrance(lots,camera.position):null;}
  function pick(x,y,k){
    const room=current();
    if(!room){
      const hit=outdoors(x,y,k);
      if(hit?.mesh.name==='Rain-darkened asphalt'&&streets.isPuddle?.(hit.point.x,hit.point.z))
        hit.vocabId=lesson.match('WetPatch').vocabId;
      return hit;
    }
    ray.setFromCamera(lensPoint(x,y,camera.aspect,k),camera);
    ray.far=4.8;
    const hit=ray.intersectObjects(targets.get(room.id),true)[0];
    if(!hit)return;
    let owner=hit.object;
    while(owner&&!owner.userData.vocabId)owner=owner.parent;
    if(owner)return {owner,mesh:hit.object,vocabId:owner.userData.vocabId,pickup:false,point:hit.point,distance:hit.distance};
  }
  function update(t,reduced){
    if(!active)return;
    const here=current();
    for(const {root:figure,spec} of actors.people){
      figure.visible=here?here.id===spec.id:figure.position.distanceToSquared(camera.position)<125;
    }
    actors.update(t,camera,reduced);
  }
  return {residents,enter,leave,entrance,current,update,pick,get active(){return active;},
    syncBook(state){
      const book=streets?.foundBook;
      if(!book)return;
      book.visible=state!=='carry';
      if(state==='done'){
        const room=lots.find(l=>l.id===lesson.village.visit.to);
        book.position.set(room.x-2.37,.79,room.z-.38);
        book.updateMatrixWorld(true);
        const items=targets.get(room.id);
        if(!items.includes(book))items.push(book);
      }
    },
    slide:(p,x,z)=>slide(lots,p,x,z),wet:(x,z)=>!!streets?.isPuddle?.(x,z)};
}
