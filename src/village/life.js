import {nearBook} from './plan.js';

// An independent save keeps the village wallet separate from quiz XP.
// Purchases, deliveries and first meetings are each persisted as one change.
export function createLife(data,storage){
  const key='after-rain.village.v1';
  let raw={},temporary=false;
  try{raw=JSON.parse(storage.getItem(key))||{};}catch{temporary=true;}
  const shops=new Map(data.lots.filter(l=>l.open).map(l=>[l.id,l]));
  // Keep owned IDs across shelf changes. Legacy data lacks the permanent
  // inventory list, so retain quest items even when their shop is empty.
  const valid=new Set(data.inventoryIds??[
    ...data.tasks.map(t=>t.item),...Array.from(shops.values()).flatMap(l=>l.stock.map(item=>item.id))
  ]);
  const empty=new Set((Array.isArray(raw.emptyBatches)?raw.emptyBatches:[])
    .filter(id=>Array.from(shops.values()).some(shop=>shop.counter?.batch?.id===id)));
  const bag=new Map([...valid].map(id=>[id,Number.isSafeInteger(raw.bag?.[id])?Math.max(0,raw.bag[id]):0]));
  const subset=(arr,validate)=>new Set(Array.isArray(arr)?arr.filter(id=>validate(id)):[]);
  const friends=subset(raw.friends,id=>shops.has(id));
  const done=subset(raw.done,id=>data.tasks.some(t=>t.id===id));
  // A found library book is not a purchased copy. Keep the task independent
  // of both the inventory counts and the ten existing delivery slots.
  const visit=data.visit;
  let carrying=!!visit&&raw.found===visit.id&&!friends.has(visit.to);
  const visitState=()=>friends.has(visit?.to)?'done':carrying?'carry':'search';
  function takeBook(point){
    if(!visit||visitState()!=='search'||!nearBook(point))return false;
    carrying=true;save();return true;
  }
  function dialogueFor(id){
    if(visit&&id===visit.to)return carrying||friends.has(id)?visit.give:visit.ask;
  }
  let yen=Number.isSafeInteger(raw.yen)&&raw.yen>=0?raw.yen:data.initialYen;
  function save(){
    try{storage.setItem(key,JSON.stringify({yen,bag:Object.fromEntries(bag),friends:[...friends],done:[...done],emptyBatches:[...empty],found:carrying?visit.id:undefined}));}
    catch{temporary=true;}
  }
  const count=id=>bag.get(id)??0;
  const next=()=>data.tasks.find(t=>!done.has(t.id));
  function stocked(shop,id){
    const room=shops.get(shop),item=room?.stock.find(t=>t.id===id);
    if(!item||!valid.has(id)||item.soldOut||item.available===false||
      room.counter?.unavailable.some(t=>t.id===id)||
      (room.counter?.batch?.id===id&&empty.has(id)))return;
    return item;
  }
  function nextBatch(shop){
    const id=shops.get(shop)?.counter?.batch?.id;
    if(!id||!empty.delete(id))return false;
    save();return true;
  }
  function buy(shop,id,quotedPrice){
    const item=stocked(shop,id);
    if(!item||!Number.isSafeInteger(item.price)||item.price<=0||item.price>yen||
      (quotedPrice!==undefined&&item.price!==quotedPrice))return false;
    if(shops.get(shop).counter?.batch?.id===id)empty.add(id);
    yen-=item.price;bag.set(id,count(id)+1);save();return true;
  }
  function deliver(shop,taskId){
    const task=next();
    if(!task||task.id!==taskId||task.to!==shop||count(task.item)<1)return false;
    bag.set(task.item,count(task.item)-1);
    yen+=task.reward;done.add(task.id);save();return true;
  }
  function meet(id,scriptId,roomId){
    if(!shops.has(id)||friends.has(id))return false;
    if(visit&&id===visit.to){
      if(!carrying||scriptId!==visit.give||roomId!==id)return false;
      carrying=false;
    }
    friends.add(id);yen+=data.conversationYen;save();return true;
  }
  function earn(){yen+=data.workYen;save();}
  return {count,next,takeBook,visitState,dialogueFor,stocked,nextBatch,buy,deliver,earn,meet,friends,bag,done,shops,
    get yen(){return yen;},get temporary(){return temporary;}};
}
