import * as THREE from 'three';
import {lensPoint} from '../interaction/picker.js';

// Frame the actual street in the free part of the viewport. A paused camera
// still needs the correct ray after changing orientation or resizing.
export function createStageView({scene,camera,controller,at,lesson,restore,distortion}){
  const field=document.getElementById('play-field'),dialog=document.getElementById('journey');
  const targets=new Map(),center=new THREE.Vector3();
  scene.traverse(o=>{if(o.userData.vocabId&&o.isGroup)targets.set(o.userData.vocabId,o);});
  let initial=null,shot;
  function reset(){
    field.replaceChildren();field.onclick=null;
    dialog.classList.remove('in-street');
    shot=null;
    if(initial){
      camera.clearViewOffset();
      controller.setView(...initial);
      initial=null;
      camera.updateMatrixWorld();
      restore();
    }
  }
  function layout(){
    if(!shot)return;
    const {view,buttons,focus}=shot;
    const box=field.getBoundingClientRect(),w=innerWidth,h=innerHeight;
    if(!w||!h||!box.width||!box.height)return;
    const pose=[...view];
    if(w/h<.78&&shot.kind==='bench')pose[1]=-1.14;
    controller.setView(...pose);
    camera.clearViewOffset();
    camera.updateMatrixWorld();
    const point=lensPoint((box.left*2+box.width)/w-1,1-(box.top*2+box.height)/h,w/h,distortion());
    camera.setViewOffset(w,h,-point.x*w/2,point.y*h/2,w,h);
    if(focus)focus(camera);
    for(const {node,obj} of buttons){
      obj.getWorldPosition(center).project(camera);
      let x=center.x,y=center.y;
      for(let i=0;i<4;i++){
        const uv=lensPoint(x,y,w/h,distortion());
        x+=center.x-uv.x;y+=center.y-uv.y;
      }
      node.style.left=((x+1)*w/2-box.left)+'px';
      node.style.top=((1-y)*h/2-box.top)+'px';
    }
  }
  const observer=new ResizeObserver(layout);
  observer.observe(field);
  window.addEventListener('resize',()=>requestAnimationFrame(layout));
  function show(kind,answer,select,customView,focus){
    reset();
    const view=customView??lesson.trail.views[kind];
    if(!view)return;
    const s=controller.getState();
    initial=[s.z,s.u,s.y,s.yaw,s.pitch];
    dialog.classList.add('in-street');
    const buttons=[];
    const ids=select?(kind==='bench'?lesson.trail.bench:[answer]):answer?[answer]:[];
    for(const [i,id] of ids.entries()){
      const obj=targets.get(id);
      if(!obj)continue;
      const node=document.createElement(select?'button':'div');
      node.className=select?'scene-choice':'scene-ring';
      if(select){
        node.textContent=String(i+1);
        node.setAttribute('aria-label','Chọn vật '+(i+1));
        node.onclick=e=>{e.stopPropagation();select(id);};
      }
      field.append(node);
      buttons.push({node,obj});
    }
    if(select)field.onclick=e=>{
      const id=at(e.clientX,e.clientY)?.vocabId;
      if(id)select(id);
    };
    shot={view,buttons,kind,focus};
    layout();
  }
  function freeze(){
    field.onclick=null;
    for(const b of field.querySelectorAll('button'))b.disabled=true;
  }
  return {show,reset,freeze,field,layout};
}
