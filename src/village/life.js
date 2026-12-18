// An independent save keeps the village wallet separate from quiz XP.
// Purchases, deliveries and first meetings are each persisted as one change.
export function createLife(data,storage){
  const key='after-rain.village.v1';
  let raw={},temporary=false;
  try{raw=JSON.parse(storage.getItem(key))||{};}catch{temporary=true;}
  const shops=new Map(data.lots.filter(l=>l.open).map(l=>[l.id,l]));
  const valid=new Set([...shops.values()].flatMap(l=>l.stock.map(item=>item.id)));
  const bag=new Map([...valid].map(id=>[id,Number.isSafeInteger(raw.bag?.[id])?Math.max(0,raw.bag[id]):0]));
  const subset=(arr,validate)=>new Set(Array.isArray(arr)?arr.filter(id=>validate(id)):[]);
  const friends=subset(raw.friends,id=>shops.has(id));
  const done=subset(raw.done,id=>data.tasks.some(t=>t.id===id));
  let yen=Number.isSafeInteger(raw.yen)&&raw.yen>=0?raw.yen:data.initialYen;
  function save(){
    try{storage.setItem(key,JSON.stringify({yen,bag:Object.fromEntries(bag),friends:[...friends],done:[...done]}));}
    catch{temporary=true;}
  }
  const count=id=>bag.get(id)??0;
  const next=()=>data.tasks.find(t=>!done.has(t.id));
  function buy(shop,id){
    const item=shops.get(shop)?.stock.find(t=>t.id===id);
    if(!item||item.price>yen)return false;
    yen-=item.price;bag.set(id,count(id)+1);save();return true;
  }
  function deliver(shop,taskId){
    const task=next();
    if(!task||task.id!==taskId||task.to!==shop||count(task.item)<1)return false;
    bag.set(task.item,count(task.item)-1);
    yen+=task.reward;done.add(task.id);save();return true;
  }
  function meet(id){
    if(!shops.has(id)||friends.has(id))return false;
    friends.add(id);yen+=data.conversationYen;save();return true;
  }
  function earn(){yen+=data.workYen;save();}
  return {count,next,buy,deliver,earn,meet,friends,bag,done,shops,
    get yen(){return yen;},get temporary(){return temporary;}};
}
