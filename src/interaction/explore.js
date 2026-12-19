import * as THREE from 'three';
import {createVillagePanel} from '../village/panel.js';
import {createJourney} from '../learning/journey.js';
import {createPicker, createHighlight} from './picker.js';
import {createInspection} from './inspection.js';
import {getPreferences,createWordPanel} from '../study/wordPanel.js';

export function enableExploration({scene,camera,canvas,lesson,residents,zone,road,controller,preferences}) {
  const prefs=preferences??getPreferences();
  scene.updateMatrixWorld();
  const {pick,portable}=createPicker(scene,camera,lesson,road);
  const highlight=createHighlight(scene);
  const el=id=>document.getElementById(id);
  const label=el('word-label'),aim=el('aim'),pins=el('pins');
  const motion=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const inspection=createInspection(camera,el('study-stage'),motion);
  const point=new THREE.Vector3();
  let cursor=null,gesture,holdTimer,keyboard=false,hover=null,bench=false;
  let pending=true,wait=0,distortion=.048,locked=false;
  const targets=portable.slice().sort((a,b)=>a.position.z-b.position.z);
  const helpers=targets.map((obj,i)=>{
    const b=document.createElement('button');
    b.className='pin';
    const span=document.createElement('span');
    span.lang='ja';
    b.append(span);
    if(i%2)b.dataset.low='';
    b.onclick=()=>open({owner:obj,vocabId:obj.userData.vocabId,pickup:true},true);
    pins.append(b);
    return {b,obj};
  });
  function hide(){
    if(!label.hidden||!aim.hidden||hover)highlight(null);
    hover=null;aim.hidden=label.hidden=true;
    canvas.style.cursor='';
  }
  function cancel(){
    clearTimeout(holdTimer);
    gesture=null;
  }
  function pause(){
    cancel();hide();pins.hidden=true;cursor=null;keyboard=false;
    controller.setPaused(true);
  }
  function resume(){
    controller.setPaused(false);
    pending=true;
  }
  function settingsChanged(){
    hide();pending=true;
    if(!prefs.enabled)bench=false;
    for(const {b,obj} of helpers){
      const w=lesson.words.get(obj.userData.vocabId);
      b.firstChild.textContent=prefs.label==='vi'?w.meaningVi:w.kana;
      b.firstChild.lang=prefs.label==='vi'?'vi':'ja';
      b.setAttribute('aria-label','Cầm '+w.meaningVi);
    }
  }
  const panel=createWordPanel(prefs,inspection,{pause,resume,settingsChanged},lesson);
  const prepare=()=>{bench=false;pins.hidden=true;cancel();hide();inspection.release();cursor=null;keyboard=false;};
  const village=createVillagePanel({zone,controller,panel,lesson,pause,resume,prepare,speakTo:id=>journey.talk(id)});
  const journey=createJourney({scene,camera,controller,at,lesson,prefs,panel,pause,resume,zone,
    distortion:()=>distortion,prepare,leave:()=>village.leave(),meet:village.meet,dialogueFor:village.dialogueFor,shop:()=>village.use(),
    collect:()=>{bench=false;showBench();}});
  const talkLink=el('talk-link');
  const closest=()=>zone.active?zone.current()?.id:residents.nearest(camera);
  const actors=[...lesson.residents,...zone.residents];
  const meet=()=>zone.active&&!closest()?village.use():journey.talk(closest());
  talkLink.onclick=meet;
  let near;
  function updatePrompt(s){
    village.update(s.worldPosition);
    const id=s.hudVisible&&!s.tour&&!bench?closest():null;
    if(id===near)return;
    near=id;
    talkLink.hidden=!id;
    if(id)talkLink.textContent='T · Nói chuyện với '+actors.find(p=>p.id===id).name;
  }
  function showBench(){
    if(!prefs.enabled||panel.busy)return;
    if(zone.active)village.leave();
    cancel(); hide();cursor=null;keyboard=false;
    bench=!bench;
    if(bench){
      inspection.release();
      controller.setView(17.55,camera.aspect<.76?-.64:.24,1.45,-Math.PI/2,camera.aspect<.76?-.36:-.53);
      camera.updateMatrixWorld();
    }
    pending=true;
  }
  el('bench-link').onclick=showBench;
  const benchTitle=el('bench-link').querySelector('span');
  function pinLayout(){
    if(pins.hidden===bench)pins.hidden=!bench;
    if(!bench)return;
    const aspect=camera.aspect;
    for(const {b,obj} of helpers){
      obj.getWorldPosition(point).project(camera);
      let x=point.x,y=point.y;
      for(let i=0;i<3;i++){
        const r2=(x*x*aspect*aspect+y*y)/(aspect*aspect+1);
        const s=distortion ? .992/(1+distortion)*(1+distortion*r2) : 1;
        x=point.x/s;y=point.y/s;
      }
      b.hidden=point.z>1||Math.abs(x)>.985||Math.abs(y)>.98;
      b.style.left=(x+1)*50+'%'; b.style.top=(1-y)*50+'%';
    }
  }
  function open(hit,take){
    if(!hit||panel.busy||!prefs.enabled)return;
    inspection.release();
    const npc=hit.owner?.userData.npc;
    if(npc&&!take){journey.talk(npc);return;}
    journey.discover(hit.vocabId);
    panel.open(hit,lesson.words.get(hit.vocabId),take);
  }
  function at(x,y){
    return (zone.active?zone.pick:pick)(x*2/innerWidth-1,1-y*2/innerHeight,distortion);
  }
  function active(){
    return prefs.enabled && !village.busy && !journey.busy && !panel.busy && controller.getState().hudVisible;
  }
  function aimPoint(){
    return keyboard?{x:innerWidth/2,y:innerHeight/2}:cursor;
  }
  function show(hit,p){
    if(!hit){hide();return;}
    highlight(hit);
    const word=lesson.words.get(hit.vocabId);
    if(hover?.vocabId!==hit.vocabId||hover.pickup!==hit.pickup||hover.owner!==hit.owner){
      const npc=actors.find(p=>p.id===hit.owner?.userData.npc);
      el('label-kana').textContent=word.kana;
      el('label-kana').hidden=prefs.label==='vi';
      el('label-vi').textContent=npc?'Nói chuyện với '+npc.name:word.meaningVi;
      el('label-vi').hidden=prefs.label==='ja';
      el('label-action').hidden=!hit.pickup;
    }
    hover=hit;
    label.hidden=aim.hidden=false;
    canvas.style.cursor='pointer';
    aim.style.left=p.x+'px';aim.style.top=p.y+'px';
    const w=label.offsetWidth,h=label.offsetHeight;
    label.style.left=Math.max(8,Math.min(innerWidth-w-8,p.x+18))+'px';
    label.style.top=(p.y>h+23?p.y-h-16:p.y+18)+'px';
  }
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0||!active()||!e.isPrimary)return;
    canvas.setPointerCapture(e.pointerId);
    hide();keyboard=false;
    gesture={id:e.pointerId,x:e.clientX,y:e.clientY,drag:false};
    if(e.pointerType!=='mouse')holdTimer=setTimeout(()=>{
      if(gesture&&!gesture.drag&&active())open(at(gesture.x,gesture.y),true);
    },480);
  });
  window.addEventListener('pointermove',e=>{
    if(e.pointerId===gesture?.id){
      if(Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)>5){
        gesture.drag=true;bench=false;clearTimeout(holdTimer);
      }
      return;
    }
    if(e.target!==canvas||e.pointerType==='touch'||e.buttons)return;
    keyboard=false; cursor={x:e.clientX,y:e.clientY};pending=true;
  });
  window.addEventListener('pointerup',e=>{
    if(e.pointerId!==gesture?.id)return;
    const tap=!gesture.drag&&Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)<=5;
    cancel();cursor=null;
    if(tap&&active())open(at(e.clientX,e.clientY),false);
  });
  canvas.addEventListener('pointerleave',()=>{cursor=null;hide();});
  window.addEventListener('pointercancel',cancel);
  window.addEventListener('blur',()=>{cancel();cursor=null;hide();});
  window.addEventListener('resize',()=>{pending=true;inspection.fit();});
  new ResizeObserver(()=>inspection.fit()).observe(el('study-stage'));
  window.addEventListener('keydown',e=>{
    if(panel.busy||journey.busy||village.busy||e.ctrlKey||e.metaKey||e.altKey)return;
    const key=e.code?.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key?.toLowerCase();
    if(key==='v'||(key==='r'&&zone.active)){
      e.preventDefault();if(!e.repeat)(key==='v'?village.map:village.use)();return;
    }
    if(key==='t'){
      e.preventDefault();if(!e.repeat)meet();return;
    }
    if(key==='q'){
      e.preventDefault();if(!e.repeat)journey.open();return;
    }
    if(key==='/'&&!e.shiftKey&&!e.isComposing&&!e.defaultPrevented
        &&!e.target?.matches?.('input,textarea,select,[contenteditable]')){
      e.preventDefault();if(!e.repeat)panel.openBook('lookup');return;
    }
    if(key==='o'){
      e.preventDefault();if(!e.repeat)panel.openBook();return;
    }
    if(key==='n'){
      e.preventDefault();if(!e.repeat)panel.openSettings();return;
    }
    if(!active())return;
    if(key==='b'){e.preventDefault();if(!e.repeat)showBench();return;}
    if(key==='escape'){bench=false;keyboard=false;cursor=null;hide();return;}
    if(['i','j','k','l'].includes(key)){
      bench=false;keyboard=true;pending=true;canvas.focus({preventScroll:true});
    }
    if(key==='e'||(key==='enter'&&e.target?.tagName!=='BUTTON')){
      e.preventDefault();
      if(e.repeat)return;
      const pin=helpers.find(({b})=>b===e.target);
      if(pin && !pins.hidden){pin.b.click();return;}
      const p=aimPoint()??{x:innerWidth/2,y:innerHeight/2};
      open(at(p.x,p.y),key==='e');
    }
    if(['1','2','3','4','5','w','a','s','d',' ','arrowleft','arrowright','arrowup','arrowdown'].includes(key))bench=false;
  },true);
  for(const id of ['prev','next','tour'])el(id).addEventListener('click',()=>{bench=false;});
  canvas.addEventListener('focus',()=>{if(canvas.matches(':focus-visible')){keyboard=true;pending=true;}});
  canvas.addEventListener('blur',()=>{keyboard=false;hide();});
  function update(dt){
    inspection.update(dt);
    if(panel.busy||journey.busy||village.busy)return;
    const s=controller.getState();
    updatePrompt(s);
    if(bench && (s.isWalking||s.tour||Math.abs(s.z-17.55)>.1))bench=false;
    if(bench!==locked){
      locked=bench;
      benchTitle.textContent=bench?'Ẩn đánh dấu':'Đồ vật trên ghế';
    }
    if(!prefs.enabled||!s.hudVisible||s.tour||s.isWalking||s.pointerLocked||gesture||inspection.active){
      pins.hidden=true;hide();pending=true;return;
    }
    wait-=dt;
    if(wait>0)return;
    wait=pending ? .052 : .145;
    camera.updateMatrixWorld();
    pinLayout();
    const p=aimPoint();
    if(p)show(at(p.x,p.y),p);
    else hide();
    pending=false;
  }
  return {update, setDistortion(flag){distortion=flag ? .048 : 0;},
    targetAt(x,y){return at(x,y)?.vocabId??null;},
    targets(){return targets.map(o=>({id:o.userData.vocabId,position:o.position.toArray()}));}};
}
