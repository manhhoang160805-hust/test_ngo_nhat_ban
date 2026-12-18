import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createLife} from '../src/village/life.js';
import {pose,passable,inside,atEntrance,side,slide} from '../src/village/plan.js';

const read=name=>JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url),'utf8'));
const data=read('village'),lots=data.lots;
const ids=new Set(read('vocab').map(w=>w.id));
assert.equal(new Set(lots.map(l=>l.id)).size,lots.length);
assert.equal(data.orders.filter(o=>o.right).length,1);
for(const id of Object.values(data.tags))assert.ok(ids.has(id),id);
for(const o of data.orders)assert.equal(o.reviewed,false);
for(const l of lots){
  assert.equal(l.reviewed,false);
  if(!l.open){assert.ok(!passable(lots,l.x,l.z));continue;}
  assert.equal(l.id,l.actor.id);
  for(const item of l.stock){
    assert.equal(item.reviewed,false);
    assert.ok(ids.has(item.id)&&item.price>0);
  }
  const [z,x]=pose(l),pt={x,z};
  assert.equal(atEntrance(lots,pt),l);
  assert.ok(passable(lots,x,z));
  for(let i=0;i<45;i++){
    const old=pt.z;pt.z-=side(l)*.1;
    slide(lots,pt,x,old);
    assert.ok(Math.abs(old-pt.z)>.09,l.id);
  }
  assert.equal(inside(lots,pt),l);
  assert.ok(!passable(lots,l.x+1.35,l.z));
  assert.ok(!passable(lots,l.x,l.z-1.76*side(l)));
}
for(const axis of [-24,-12,0,12,24]){
  for(let d=-25;d<25;d+=.25){
    assert.ok(passable(lots,axis,d)&&passable(lots,d,axis));
  }
}
let saved;
const storage={getItem:()=>saved??null,setItem:(k,v)=>{saved=v;}};
let life=createLife(data,storage);
assert.equal(life.yen,data.initialYen);
assert.equal(life.buy('home','book'),false);
assert.equal(life.meet('unknown'),false);
for(const t of data.tasks){
  assert.equal(t.reviewed,false);
  assert.equal(life.next(),t);
  const old=life.yen;
  assert.equal(life.deliver(t.to,t.id),false);
  const price=life.shops.get(t.from).stock.find(s=>s.id===t.item).price;
  assert.equal(life.buy(t.from,t.item),true);
  assert.equal(life.yen,old-price);
  life=createLife(data,storage);
  assert.equal(life.count(t.item),1);
  assert.equal(life.deliver(t.from,t.id),false);
  assert.equal(life.deliver(t.to,t.id),true);
  assert.equal(life.deliver(t.to,t.id),false);
  assert.equal(life.yen,old-price+t.reward);
  assert.equal(life.count(t.item),0);
}
assert.equal(life.next(),undefined);
assert.equal(life.meet('home'),true);
assert.equal(createLife(data,storage).meet('home'),false);
const empty=createLife({...data,initialYen:0},null);
assert.equal(empty.buy(data.tasks[0].from,data.tasks[0].item),false);
empty.earn();assert.equal(empty.yen,data.workYen);
assert.ok(empty.temporary);
console.log('OK • '+life.shops.size+' walkable rooms • all crossing routes • '+data.tasks.length+' deliveries, wallet, bag, repeat claims and recovery');
