// Headless geometry and movement regression checks. Node 24, no install.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
registerHooks({
  resolve(name, context, next) {
    if (name === 'three') return {shortCircuit:true, url:new URL('vendor/three/build/three.module.js',root).href};
    if (name.startsWith('three/addons/')) return {
      shortCircuit:true, url:new URL(name.replace('three/addons/','vendor/three/examples/jsm/'),root).href
    };
    return next(name,context);
  },
});
const THREE = await import('three');
const { getRoadHeight, getRightNormal, getForwardTangent, PLAYER_SPAWN, ROAD_HALF_WIDTH } = await import('../src/core/alleyCurve.js');
const { createBodyCamController } = await import('../src/player/bodyCamController.js');
const { buildRoadAndGutters } = await import('../src/world/roadAndGutters.js');
const { buildFoliage } = await import('../src/world/foliage.js');
for (let z=-55;z<33;z+=0.25) {
  assert(Math.abs(getRightNormal(z).dot(getForwardTangent(z))) < 1e-6);
}
assert.equal(getRoadHeight(ROAD_HALF_WIDTH),0);
assert(getRoadHeight(0)>0);
const placeholder = new THREE.Texture();
const systems = [
  buildRoadAndGutters({},null,null),
  buildFoliage({foliage:{bark:{},pineNeedles:placeholder,broadleafCluster:placeholder,hydrangea:placeholder}},m=>m)
];
let triangles = 0;
for (const system of systems) {
  system.update(0.33);
  system.group.traverse(obj=>{
    if (!obj.isMesh) return;
    const g = obj.geometry;
    for(const attr of Object.values(g.attributes)) assert(attr.array.every(Number.isFinite),obj.name+' has non-finite values');
    if(g.index)assert(g.index.array.every(i=>i<g.attributes.position.count),obj.name+' has invalid indices');
    triangles += (g.index?.count ?? g.attributes.position.count)/3;
  });
}
assert(triangles > 10000);
globalThis.window = Object.assign(new EventTarget(),{matchMedia:()=>({matches:false})});
globalThis.document = Object.assign(new EventTarget(),{getElementById:()=>null});
const lens = new THREE.PerspectiveCamera(60,16/9,.08,420);
let steps = 0, time = 0;
const control = createBodyCamController(lens,new EventTarget(),{
  onStep:(_,wet)=>{assert.equal(wet,true); steps++;}, isPuddle:()=>true
});
const frame = ()=>control.update(1/60,time+=1/60);
const press = (code,down)=>window.dispatchEvent(Object.assign(new Event(down?'keydown':'keyup'),{code}));
assert(Math.abs(control.getState().z-PLAYER_SPAWN.z)<1e-5);
press('KeyW',true);
for(let i=0;i<120;i++)frame();
press('KeyW',false);
assert(control.getState().z<PLAYER_SPAWN.z-2.5);
assert(steps>2);
control.gotoPreset(0);
for(const direction of [-1,1]){
  control.toggleTour();
  for(let i=0;i<3500 && control.getState().tour;i++) {
    frame();
    const s=control.getState();
    assert(Math.abs(s.u)<ROAD_HALF_WIDTH && s.z>=-30.201 && s.z<=29.001);
    assert(lens.position.toArray().every(Number.isFinite));
  }
  assert(!control.getState().tour);
  assert(direction<0?control.getState().z<-29.5:control.getState().z>28.4);
}
for(let i=0;i<5;i++) {control.gotoPreset(i,true);for(let j=0;j<84;j++)frame();assert.equal(control.getState().presetIndex,i);}
const tap = (key,code='') => {
  for (const type of ['keydown','keyup']) window.dispatchEvent(Object.assign(new Event(type),{key,code}));
};
tap('3'); assert.equal(control.getState().presetIndex,2);
tap('1','Numpad1'); assert.equal(control.getState().presetIndex,0);
tap(' ','Unidentified'); assert.equal(control.getState().tour,true);
tap(' '); assert.equal(control.getState().tour,false);
tap('h'); assert.equal(control.getState().hudVisible,false);
control.dispose();
const packed = readFileSync(new URL('AfterRain.html',root),'utf8');
const modules = JSON.parse(packed.match(/const sources = (\{.*\});\r?\n/)[1]);
for(const code of Object.values(modules)){
  for(const m of code.matchAll(/\bfrom\s*['"]roji\/([^'"]+)['"]/g))assert(m[1] in modules,m[1]);
}
assert(!/<script[^>]*\ssrc=/.test(packed));
// Load the full interactive graph in Node to catch missing named exports before launch.
const {enableExploration}=await import('../src/interaction/explore.js');
assert.equal(typeof enableExploration,'function');
const {compileLesson} = await import('../src/study/data.js');
const {buildLessonProps} = await import('../src/props/lessonProps.js');
const {createPicker} = await import('../src/interaction/picker.js');
const {createInspection} = await import('../src/interaction/inspection.js');
const readDoc = name=>JSON.parse(readFileSync(new URL('data/'+name+'.json',root),'utf8'));
const vocab=readDoc('vocab'), config=readDoc('scene');
const data=JSON.parse(packed.match(/<script id="lesson-data" type="application\/json">([^<]+)<\/script>/)[1]);
const kanji=readDoc('kanji'),grammar=readDoc('grammar');
assert.deepEqual(data,{'vocab.json':vocab,'scene.json':config,'grammar.json':grammar,'kanji.json':kanji,'trail.json':readDoc('trail'),'dialogues.json':readDoc('dialogues'),'village.json':readDoc('village'),'villageDialogues.json':readDoc('villageDialogues')},'Rebuild the offline edition');
const lesson=compileLesson(vocab,config,kanji,grammar);
assert.equal(lesson.kanji.size,kanji.length);
assert.equal(lesson.grammar.size,grammar.length);
assert.equal(new Set(vocab.filter(w=>w.openJlptId).map(w=>w.openJlptId)).size,674);
assert.ok(kanji.filter(k=>k.jlpt==='N5').length>=103);
assert.ok(grammar.length>=43);
assert.throws(()=>compileLesson(vocab.concat(vocab[0]),config));
assert.throws(()=>compileLesson([],config));
const kana=text=>text.replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96));
for(const w of vocab){
  assert.equal(typeof w.reviewed,'boolean');
  assert.ok(w.jlpt===null || w.jlpt==='N5');
  assert.ok(w.id && w.spelling && w.kana && w.romaji && w.meaningVi && w.meaningEn && w.example.vi,w.id);
  assert.ok(Array.isArray(w.sceneTags));
  for(const id of w.relatedIds??[])assert.ok(lesson.words.has(id),w.id);
  for(const c of w.spelling.match(/[一-龯]/g)??[])assert.ok(lesson.kanji.has(c),w.id+' '+c);
  if(w.ruby){
    assert.equal(w.ruby.replace(/\[[^\]]+\]/g,''),w.spelling,w.id);
    assert.equal(kana(w.ruby.replace(/[一-龯々]+\[([^\]]+)\]/g,'$1')).replace(/^〜/,''),w.kana,w.id);
  }
  for(const tag of w.sceneTags)assert.equal(lesson.match(tag)?.vocabId,w.id);
  assert.equal(w.example.ruby.replace(/\[[^\]]+\]/g,''),w.example.ja,w.id);
  assert.equal(kana(w.example.ruby.replace(/[一-龯々]+\[([^\]]+)\]/g,'$1')),w.example.kana,w.id);
}
for(const k of kanji){
  assert.ok(k.char && k.hanViet && k.meaningVi && k.strokes>0 && typeof k.reviewed==='boolean',k.char);
  assert.ok(Array.isArray(k.onyomi)&&Array.isArray(k.kunyomi)&&k.onyomi.length+k.kunyomi.length,k.char);
  assert.ok(new Set(k.words).size>=2&&k.words.length<=3,k.char);
  for(const id of k.words)assert.ok(lesson.words.get(id)?.spelling.includes(k.char),k.char+' '+id);
  if(k.jlpt==='N5')assert.ok(k.words.filter(id=>lesson.words.get(id).jlpt==='N5').length>=2,k.char);
}
for(const g of grammar){
  assert.ok(g.structure && g.explainVi && g.pattern && typeof g.reviewed==='boolean',g.id);
  assert.ok(g.examples.length>=3 && g.examples.length<=5);
  for(const e of g.examples){
    assert.equal(e.ruby.replace(/\[[^\]]+\]/g,''),e.ja,g.id);
    assert.equal(kana(e.ruby.replace(/[一-龯々]+\[([^\]]+)\]/g,'$1')),e.kana,g.id);
    assert.ok(e.vi && typeof e.reviewed==='boolean');
    for(const id of e.vocabIds)assert.ok(lesson.words.has(id)&&lesson.links.get(id).includes(g.id),g.id);
  }
}
console.log('OK • '+kanji.length+' kanji • '+grammar.length+' patterns • '+grammar.flatMap(g=>g.examples).length+' linked examples');
const world=new THREE.Scene();
world.add(buildLessonProps(m=>m).group);
world.updateMatrixWorld(true);
const camera=new THREE.PerspectiveCamera(60,1,.08,420);
const picker=createPicker(world,camera,lesson,{});
const expected=Object.values(config.meshes).filter(t=>t.pickup);
assert.equal(picker.portable.length,expected.length);
assert.ok(picker.portable.length>0);
globalThis.innerWidth=1024;
globalThis.innerHeight=760;
const stage={getBoundingClientRect:()=>({left:0,top:0,width:620,height:760})};
const inspection=createInspection(camera,stage,false);
for(const obj of picker.portable){
  const initial=obj.matrix.toArray();
  camera.position.copy(obj.position).add(new THREE.Vector3(-1,.25,0));
  camera.lookAt(obj.position);
  const hit=picker.pick(0,0);
  assert.ok(hit?.pickup && hit.owner===obj,obj.name);
  assert.equal(hit.vocabId,lesson.match(obj.name).vocabId);
  inspection.take(obj); inspection.update(1);
  const rotation=obj.quaternion.clone();
  inspection.turn(55,30); inspection.update(1);
  assert.ok(rotation.angleTo(obj.quaternion)>.1);
  inspection.putBack(); inspection.update(1);
  assert.deepEqual(obj.matrix.toArray(),initial);
  assert.equal(inspection.active,false);
}
const fixed=world.getObjectByName('DrinkMachine');
camera.position.copy(fixed.position).add(new THREE.Vector3(-1,0,0));
camera.lookAt(fixed.position);
const fixedHit=picker.pick(0,0);
assert.ok(fixedHit?.owner===fixed && !fixedHit.pickup);
console.log('OK • '+vocab.length+' cards • offline JSON • '+expected.length+' pickups • rotation and exact restoration • fixed scenery');
console.log('OK • '+triangles+' road and foliage triangles • both travel directions • five views • '+Object.keys(modules).length+' bundled modules');

await import('./testGame.mjs');
await import('./testDialogue.mjs');
const {buildResidents}=await import('../src/props/residents.js');
const specs=readDoc('dialogues').residents;
const crowd=buildResidents(specs,m=>m);
world.add(crowd.group);
world.updateMatrixWorld(true);
const interactions=createPicker(world,camera,lesson,{});
let drawCount=0;
crowd.group.traverse(o=>{
  if(!o.isMesh)return;
  drawCount++;
  o.geometry.computeBoundingBox();
  assert.ok(Number.isFinite(o.geometry.boundingBox.max.y));
});
assert.ok(drawCount<=specs.length*7);
for(const [index,p] of specs.entries()){
  const root=crowd.group.children[index];
  const target=root.position.clone();
  target.y=p.height*.88;
  camera.position.copy(root.localToWorld(new THREE.Vector3(0,p.height*.88,1.25)));
  camera.lookAt(target);
  assert.equal(crowd.nearest(camera),p.id);
  camera.rotateY(Math.PI);
  assert.notEqual(crowd.nearest(camera),p.id,'Do not talk through the back of the camera');
  camera.lookAt(target);
  crowd.update(1,camera,false);
  world.updateMatrixWorld(true);
  const hit=interactions.pick(0,0);
  assert.equal(hit?.owner?.userData.npc,p.id,p.id);
}
console.log('OK • '+specs.length+' residents • '+drawCount+' batches • proximity and portrait picking');

await import('./testVillage.mjs');
assert.ok(modules['src/study/search.js'],'Rebuild the offline dictionary');
await import('./testSearch.mjs');
assert.ok(modules['src/village/bakery.js']&&modules['src/village/bakeryView.js'],'Rebuild the offline bakery');
await import('./testBakery.mjs');
assert.ok(modules['src/village/mapView.js'],'Rebuild the offline village map');
await import('./testBranch.mjs');
