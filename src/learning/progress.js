// Leitner boxes. A retry within five minutes does not erase a failed recall.
export const intervals=[5*60000,1,3,7,15,30].map((n,i)=>i?n*86400000:n);
export function grade(card,correct,now=Date.now()){
  if(correct && card && now<card.due)return card;
  const box=correct?Math.min((card?.box??0)+1,intervals.length-1):0;
  return {box,due:now+intervals[box],misses:(card?.misses??0)+Number(!correct)};
}
export function dueKeys(cards,now=Date.now()){
  return Object.keys(cards).filter(k=>cards[k].due<=now).sort((a,b)=>cards[a].due-cards[b].due);
}
export function createProgress(trail,storage){
  const key='after-rain.journey.v1';
  let raw={},temporary=false;
  try{raw=JSON.parse(storage.getItem(key))||{};}catch{temporary=true;}
  const seen=new Set(Array.isArray(raw.seen)?raw.seen.filter(x=>typeof x==='string'):[]);
  const cards=Object.create(null),steps=Object.create(null);
  for(const [id,c] of Object.entries(raw.cards||{})){
    if(c&&Number.isInteger(c.box)&&c.box>=0&&c.box<intervals.length&&Number.isFinite(c.due))
      cards[id]={box:c.box,due:c.due,misses:Number(c.misses)||0};
  }
  const stages=trail.stages;
  for(const s of stages){
    const n=raw.steps?.[s.id];
    steps[s.id]=Number.isInteger(n)?Math.max(0,Math.min(n,s.steps.length)):0;
  }
  function persist(){
    try{storage.setItem(key,JSON.stringify({steps,cards,seen:[...seen]}));}
    catch{temporary=true;}
  }
  const done=s=>steps[s.id]===s.steps.length;
  const next=()=>stages.find(s=>!done(s));
  function advance(s,index){
    if(s!==next()||index!==steps[s.id])return false;
    steps[s.id]++;
    persist();
    return true;
  }
  function discover(id){
    if(seen.has(id))return false;
    seen.add(id);
    if(next()?.steps[0]==='collect'&&seen.size>=trail.collectCount)advance(next(),0);
    persist();
    return true;
  }
  function answer(id,correct,now){
    cards[id]=grade(cards[id],correct,now);
    persist();
  }
  return {steps,seen,cards,done,next,advance,discover,answer,
    get temporary(){return temporary;},
    get xp(){return stages.reduce((n,s)=>n+(done(s)?s.xp:0),0);}
  };
}
