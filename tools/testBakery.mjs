import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createLife} from '../src/village/life.js';
import {createBakeryOrder,differentErrandItem} from '../src/village/bakery.js';

const read=name=>JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url),'utf8'));
const data=read('village'),bakery=data.lots.find(s=>s.id==='bakery');
const words=read('vocab'),grammar=read('grammar'),counter=bakery.counter;
const bread='oj-098e9e7e67',milk='oj-797ae8d562',juice='add-134';
const task=data.tasks[0],key='after-rain.village.v1';
assert.deepEqual([task.id,task.from,task.to,task.item,task.reward],['errand-1','bakery','home',bread,200]);
assert.deepEqual(data.lots.filter(l=>l.counter).map(l=>l.id),['bakery']);
for(const id of data.inventoryIds)assert.ok(words.some(w=>w.id===id));
for(const lot of data.lots.filter(l=>l.open)){
  for(const item of lot.stock)assert.ok(data.inventoryIds.includes(item.id));
}
for(const row of [counter,counter.batch,...counter.unavailable,...Object.values(counter.lines),...counter.choices]){
  assert.equal(row.reviewed,false);
}
for(const row of [...Object.values(counter.lines),...counter.choices]){
  assert.ok(row.ja&&row.vi);
  for(const slot of (row.ja+row.vi+(row.feedbackVi??'')).matchAll(/\{([^}]+)\}/g)){
    assert.ok(['price','original','item'].includes(slot[1]));
  }
  if(row.action==='retry')assert.ok(row.feedbackVi);
  if(row.grammarId)assert.ok(grammar.some(g=>g.id===row.grammarId));
}
for(const {id,substituteId} of counter.unavailable){
  assert.ok(words.some(w=>w.id===id));
  assert.ok(!bakery.stock.some(s=>s.id===id));
  assert.ok(bakery.stock.some(s=>s.id===substituteId));
}
function session(initial){
  let raw=initial?JSON.stringify(initial):null,writes=0;
  const storage={getItem:k=>{assert.equal(k,key);return raw;},setItem:(k,v)=>{assert.equal(k,key);raw=v;writes++;}};
  const reload=(source=data)=>createLife(source,storage);
  return {reload,get writes(){return writes;}};
}
const order=(life,id)=>createBakeryOrder(life,bakery.id,id);
function pick(ticket,action){
  const choice=ticket.choices().find(c=>c.action===action);
  assert.ok(choice,ticket.stage+' / '+action);
  assert.equal(ticket.answer(choice),true);
}
const saved=session();
let life=saved.reload();
assert.equal(life.buy('bakery',juice),false);
assert.equal(order(life,'unknown'),null);
assert.equal(order(life,words.find(w=>w.id===bread).spelling),null);
assert.equal(createBakeryOrder(life,'grocer',milk),null);
for(const id of [bread,juice]){
  const ticket=order(life,id);
  assert.equal(ticket.confirm(),false);
  assert.equal(ticket.answer({action:'order'}),false);
  for(const wrong of ticket.choices().filter(c=>c.action==='retry')){
    const stage=ticket.stage;
    assert.ok(ticket.answer(wrong));assert.equal(ticket.stage,stage);
  }
  pick(ticket,'ask');assert.equal(ticket.stage,'quoted');
  assert.equal(ticket.confirm(),false);
  pick(ticket,'order');assert.equal(ticket.stage,'confirm');
  ticket.cancel();assert.equal(ticket.confirm(),false);
}
const decline=order(life,juice);
pick(decline,'decline');assert.equal(decline.confirm(),false);
assert.equal(saved.writes,0);
assert.equal(life.yen,1200);
assert.equal(life.count(bread)+life.count(juice)+life.count(milk),0);

// The offered drink is not the requested drink, nor the item for Aki.
const alt=order(life,juice);
assert.deepEqual([alt.stage,alt.requestedId,alt.id,alt.price],['offer',juice,milk,100]);
assert.deepEqual(differentErrandItem(life,'bakery',alt.id),{needed:bread,recipient:'Aki'});
assert.equal(differentErrandItem(life,'bakery',bread),null);
pick(alt,'ask');pick(alt,'order');
assert.equal(saved.writes,0);
assert.equal(alt.confirm(),true);assert.equal(alt.confirm(),false);
assert.equal(saved.writes,1);
life=saved.reload();
assert.deepEqual([life.yen,life.count(milk),life.count(juice),life.count(bread)],[1100,1,0,0]);
assert.equal(life.deliver('home',task.id),false);
assert.equal(life.next().id,task.id);assert.equal(saved.writes,1);

// Keep both paths to bread. Direct order and asking first must cost the same.
for(const askFirst of [false,true]){
  const legacy={yen:1200,bag:{[milk]:1,book:2},friends:['school'],done:[]};
  const s=session(legacy);let state=s.reload();
  const b=order(state,bread);
  if(askFirst)pick(b,'ask');
  pick(b,'order');assert.equal(s.writes,0);
  assert.equal(b.price,120);assert.ok(b.confirm());assert.ok(!b.confirm());
  state=s.reload();
  assert.deepEqual([state.yen,state.count(bread),state.count(milk),state.count('book')],[1080,1,1,2]);
  assert.ok(state.friends.has('school'));
  assert.ok(!state.deliver('bakery',task.id));
  assert.ok(state.deliver('home',task.id));assert.ok(!state.deliver('home',task.id));
  state=s.reload();
  assert.ok(!state.deliver('home',task.id));
  assert.deepEqual([state.yen,state.count(bread),state.count(milk),state.next().id,s.writes],[1280,0,1,'errand-2',2]);
  assert.equal(differentErrandItem(state,'bakery',milk),null);
}

for(const id of [bread,juice]){
  const s=session({yen:99}),poor=s.reload(),ticket=order(poor,id);
  pick(ticket,'order');assert.ok(!ticket.confirm());
  assert.deepEqual([s.writes,poor.yen,poor.count(ticket.id)],[0,99,0]);
}
// Regression d9a5a28: the shopper already owns bread when the shelf is
// removed. The stored quantity and one-time errand reward must survive.
const snack='oj-669019c625';
assert.deepEqual([counter.batch.id,counter.batch.substituteId],[bread,snack]);
const offShelf=JSON.parse(JSON.stringify(data));
const emptyShelf=offShelf.lots.find(s=>s.id==='bakery');
emptyShelf.stock=emptyShelf.stock.filter(s=>s.id!==bread);
const sold=session();
let shopper=sold.reload();
const pending=order(shopper,bread);
pick(pending,'order');
assert.ok(shopper.buy('bakery',bread));
assert.ok(!pending.confirm());
assert.equal(shopper.yen,1080);
shopper=sold.reload(offShelf);
assert.deepEqual([shopper.yen,shopper.count(bread),shopper.count(snack)],[1080,1,0]);
assert.ok(!shopper.buy('bakery',bread));
assert.equal(sold.writes,1);
assert.ok(shopper.deliver('home',task.id));
shopper=sold.reload(offShelf);
assert.ok(!shopper.deliver('home',task.id));
assert.deepEqual([shopper.yen,shopper.count(bread),shopper.next().id,sold.writes],[1280,0,'errand-2',2]);

// Buying the offered snack alone never fulfils the first errand.
const waiting=session({yen:1200,bag:{},emptyBatches:[bread]});
shopper=waiting.reload();
const swap=order(shopper,bread);
assert.deepEqual([swap.stage,swap.id,swap.price],['offer',snack,80]);
assert.equal(differentErrandItem(shopper,'bakery',snack).needed,bread);
pick(swap,'retry');pick(swap,'ask');pick(swap,'order');
assert.equal(waiting.writes,0);
assert.ok(swap.confirm());assert.ok(!swap.confirm());
shopper=waiting.reload();
assert.ok(!shopper.deliver('home',task.id));
assert.ok(!shopper.buy('bakery',bread));
assert.deepEqual([shopper.yen,shopper.count(snack),shopper.count(bread),waiting.writes],[1120,1,0,1]);
const oldOffer=order(shopper,bread);pick(oldOffer,'order');
assert.ok(shopper.nextBatch('bakery'));assert.ok(!shopper.nextBatch('bakery'));
assert.ok(!oldOffer.confirm());
shopper=waiting.reload();
assert.deepEqual([shopper.yen,shopper.count(snack),shopper.count(bread)],[1120,1,0]);
const fresh=order(shopper,bread);pick(fresh,'order');assert.ok(fresh.confirm());
assert.ok(shopper.deliver('home',task.id));
assert.deepEqual([shopper.yen,shopper.count(snack),shopper.count(bread)],[1200,1,0]);

const priced=order(life,bread);
pick(priced,'order');
const changed=JSON.parse(JSON.stringify(data)),local=changed.lots.find(s=>s.id==='bakery');
const stale=createLife(changed,null),ticket=order(stale,bread);
pick(ticket,'order');local.stock.find(s=>s.id===bread).price++;
assert.ok(!ticket.confirm());assert.equal(stale.yen,1200);
const removed=order(stale,milk);
pick(removed,'order');local.stock=local.stock.filter(s=>s.id!==milk);
assert.ok(!removed.confirm());assert.equal(stale.yen,1200);
assert.ok(priced.confirm());
assert.ok(life.deliver('home',task.id));
life=saved.reload();
assert.deepEqual([life.yen,life.count(milk),life.count(bread),life.next().id],[1180,1,0,'errand-2']);
assert.ok(life.buy('grocer',milk));
assert.deepEqual([life.yen,life.count(milk)],[1085,2]);
console.log('OK • bakery quotes, retries, cancellation, item IDs, sold out, funds, stale offers, legacy save and one-time delivery');
