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
console.log('OK • '+triangles+' road and foliage triangles • both travel directions • five views • '+Object.keys(modules).length+' bundled modules');
