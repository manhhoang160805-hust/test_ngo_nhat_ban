import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as THREE from 'three';
import {createVillageWorld} from '../src/village/world.js';
import {compileLesson} from '../src/study/data.js';
import {createBodyCamController} from '../src/player/bodyCamController.js';
import {pose,northLane,villageStart,passable,nearBook,mapPoint,doorPoint,visitHint} from '../src/village/plan.js';
import {createLife} from '../src/village/life.js';
import {createConversation} from '../src/dialogue/engine.js';

const read=name=>JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url),'utf8'));
const data=read('village'),house=data.lots.find(l=>l.spur),task=data.visit;
const lesson={...compileLesson(read('vocab'),read('scene')),village:data};
const {window:oldWindow,document:oldDocument}=globalThis;
const noop=()=>{};
globalThis.window=Object.assign(new EventTarget(),{matchMedia:()=>({matches:false})});
globalThis.document=Object.assign(new EventTarget(),{
  getElementById:()=>null,body:{classList:{toggle:noop}},
  createElement:()=>({getContext:()=>({fillRect:noop,strokeRect:noop,beginPath:noop,arc:noop,fill:noop,fillText:noop})})
});
const camera=new THREE.PerspectiveCamera(65,1.5,.05,180),scene=new THREE.Scene();
const tex=new THREE.Texture();
const zone=createVillageWorld({camera,scene,lesson,applyGI:m=>m,sky:{setWarmBounces:noop},alley:[],
  textures:{asphalt:{map:tex,normalMap:tex,roughnessMap:tex},foliage:{},windows:{}}});
const ctrl=createBodyCamController(camera,new EventTarget(),{zone});
zone.enter(ctrl);
const state=ctrl.getState;
const world=scene.getObjectByName('Village');
const book=world.getObjectByName('FoundBook');
const trigger=(code,down)=>window.dispatchEvent(Object.assign(new Event(down?'keydown':'keyup'),{code:'Key'+code}));
let clock=0;
function walk(key,seconds,tap=false,dt=1/60){
  trigger(key,true);
  if(tap)trigger(key,false);
  for(let i=0;i<Math.round(seconds/dt);i++)ctrl.update(dt,clock+=dt);
  if(!tap)trigger(key,false);
}

assert.equal(state().z,villageStart[0]);
assert.equal(state().u,0);
assert.equal(task.to,house.id);
assert.equal(lesson.match(book.name).vocabId,task.item);
assert.equal(book.position.z,northLane.shelfZ);
assert.equal(task.reviewed,false);
assert.equal(house.actor.reviewed,false);
assert.equal(visitHint(task,'search',house),task.benchVi);
assert.equal(visitHint(task,'carry',house),task.talkVi);
assert.equal(visitHint(task,'done',house),task.backVi);
assert.equal(visitHint(task,'done',state().worldPosition),task.doneVi);
assert.deepEqual(doorPoint(house),{x:6,z:-31.9});
const interior=world.getObjectByName('Furnishings-'+house.id);
assert.ok(interior.children.filter(m=>m.userData.vocabId).length>=5);
for(const lot of data.lots.filter(l=>l.open)){
  const door=doorPoint(lot),pin=mapPoint(door.x,door.z);
  assert.ok(Math.abs(parseFloat(pin.left)*.52-26-door.x)<1e-6);
  assert.ok(Math.abs(parseFloat(pin.top)*.67-41-door.z)<1e-6);
  assert.ok(passable(data.lots,door.x,door.z));
}
for(const [x,z] of [[.9,-26.36],[-.9,-27],[3,-27.9],[3,-31.1],[7,-29.8],[0,-31],[5,-31.9],[6,-36.76]]){
  assert.equal(passable(data.lots,x,z),false,'Obstacle '+x+' '+z);
}
// Ray-test the actual meshes at shin, shoulder and head height, independently
// of the controller's collision model. This catches e.g. a gate left in place.
const paths=[
  [0,villageStart[0],0,northLane.end],
  [0,northLane.end,house.x,northLane.end],
  [house.x,northLane.bend,house.x,house.z+.83],
  [house.x,house.z+4.9,0,house.z+4.9]
];
const ray=new THREE.Raycaster();
for(const [x,z,u,v] of paths){
  for(const height of [.22,1.03,1.67]){
    const dir=new THREE.Vector3(u-x,0,v-z);
    ray.far=dir.length();
    ray.set(new THREE.Vector3(x,height,z),dir.normalize());
    const hits=ray.intersectObject(world,true);
    assert.equal(hits.length,0,'Blocked at '+[x,z,u,v,height,hits[0]?.object.name].join(','));
  }
}

walk('W',26);
const corner=state().worldPosition;
assert.ok(nearBook(corner));
assert.ok(Math.abs(corner.z-northLane.end)<.03);
camera.updateMatrixWorld();
const aim=book.position.clone().add(new THREE.Vector3(0,.05,0));
const projected=aim.clone().project(camera);
assert.ok(Math.abs(projected.x)<.55&&Math.abs(projected.y)<.85,'Book must stay above the action button');
ray.far=camera.position.distanceTo(aim)+.12;
ray.set(camera.position,aim.sub(camera.position).normalize());
assert.equal(ray.intersectObject(world,true)[0]?.object,book,'Book hidden at the bend');
walk('D',6);
assert.equal(zone.entrance(),house);
assert.ok(Math.abs(state().u-northLane.east)<.03);
// Use only movement keys to cross the threshold and come back through the gate.
walk('W',3.2);
assert.equal(zone.current(),house);
walk('S',3.7);
assert.equal(zone.entrance(),house);
walk('A',6.1);
assert.ok(nearBook(state().worldPosition));
walk('S',23.55);
assert.ok(Math.abs(state().z-villageStart[0])<.7);
assert.ok(Math.abs(state().u)<=northLane.halfWidth);
assert.equal(zone.current(),undefined);

// Optional tap-walking takes the same route. Pausing must cancel movement.
zone.leave(ctrl);zone.enter(ctrl);
zone.tapWalk=true;
walk('W',1,true);
ctrl.setPaused(true);ctrl.setPaused(false);
const paused=state().z;
ctrl.update(.05,clock+=.05);
assert.equal(state().z,paused);
walk('W',26,true,.05);
assert.ok(nearBook(state().worldPosition));
walk('D',6,true,.05);
assert.equal(zone.entrance(),house);
zone.enter(ctrl,zone.entrance(),true);
assert.equal(zone.current(),house);

// Simulate an existing profile, including an unrelated, purchased book.
const key='after-rain.village.v1',bread='oj-098e9e7e67';
let saved=JSON.stringify({yen:1080,bag:{book:2,[bread]:1},done:[],friends:['school'],emptyBatches:[bread]});
const storage={getItem:k=>k===key?saved:null,setItem(k,value){assert.equal(k,key);saved=value;}};
let life=createLife(data,storage);
const scripts=read('villageDialogues');
function finishTalk(){
  const script=scripts.find(d=>d.id===life.dialogueFor(house.id));
  const talk=createConversation(script);
  while(talk.node){
    const node=talk.node;
    const wrong=talk.reply(node.choices.find(c=>!c.correct));
    assert.ok(!wrong.ok&&wrong.feedback&&talk.node===node);
    assert.ok(talk.reply(node.choices.find(c=>c.correct)).ok);
  }
  return life.meet(script.npc,script.id,zone.current()?.id);
}
assert.equal(life.dialogueFor(house.id),task.ask);
assert.equal(finishTalk(),false);
assert.equal(life.takeBook(state().worldPosition),false);
assert.equal(life.takeBook(corner),true);
assert.equal(life.takeBook(corner),false);
life=createLife(data,storage);
assert.equal(life.visitState(),'carry');
assert.equal(life.dialogueFor(house.id),task.give);
zone.syncBook(life.visitState());
assert.equal(book.visible,false);
assert.equal(life.meet(house.id,task.ask,house.id),false);
assert.equal(life.meet(house.id,task.give,'home'),false);
assert.equal(life.yen,1080);
assert.equal(finishTalk(),true);
life=createLife(data,storage);
assert.equal(life.visitState(),'done');
zone.syncBook(life.visitState());
assert.ok(book.visible&&book.position.z<house.z);
assert.equal(finishTalk(),false);
assert.equal(life.takeBook(corner),false);
assert.equal(life.yen,1080+data.conversationYen);
assert.ok(life.friends.has('school'));
assert.equal(life.count('book'),2);
assert.equal(life.count(bread),1);
assert.ok(!life.stocked('bakery',bread));
assert.equal(life.deliver('home','errand-1'),true);
assert.equal(createLife(data,storage).deliver('home','errand-1'),false);
assert.equal(life.yen,1280+data.conversationYen);
// Already completed deliveries and the previous friends list must survive too.
const previous=data.tasks.slice(0,5).map(t=>t.id);
saved=JSON.stringify({yen:845,bag:{book:1},friends:['home','school'],done:previous});
life=createLife(data,storage);
assert.equal(life.takeBook(corner),true);
assert.equal(finishTalk(),true);
life=createLife(data,storage);
assert.deepEqual([...life.done],previous);
assert.equal(life.next().id,data.tasks[5].id);
assert.equal(life.count('book'),1);
assert.deepEqual([...life.friends],['home','school',house.id]);
assert.equal(life.yen,845+data.conversationYen);
const exit=pose(house);exit[3]+=Math.PI;ctrl.setView(...exit);
assert.equal(zone.entrance(),house);
walk('D',6,true,.05);
assert.ok(nearBook(state().worldPosition));
walk('W',24,true,.05);
assert.ok(Math.abs(state().z-villageStart[0])<.65);
zone.leave(ctrl);
ctrl.dispose();
globalThis.window=oldWindow;globalThis.document=oldDocument;
console.log('OK • north lane • 12 path rays, book in frame • WASD both ways, door, 11 map pins • found book, 2 dialogues, saved wallet, repeat and bakery');
