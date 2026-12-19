// A quote belongs to one counter, product and unit price. Never resolve a
// transaction from translated text or reuse a quote after leaving the screen.
export function createBakeryOrder(life,shopId,requestedId){
  const shop=life.shops.get(shopId),counter=shop?.counter;
  if(!counter)return null;
  function resolve(){
    if(life.stocked(shopId,requestedId))return requestedId;
    const offer=counter.unavailable.find(x=>x.id===requestedId)
      ??(counter.batch?.id===requestedId?counter.batch:null);
    return offer?.substituteId;
  }
  const id=resolve(),price=life.stocked(shopId,id)?.price;
  if(!id||!Number.isSafeInteger(price)||price<=0)return null;

  let stage=id===requestedId?'choose':'offer';
  const grammarIds=new Set();
  const choices=()=>counter.choices.filter(c=>c.stages.includes(stage));
  function answer(choice){
    if(!choices().includes(choice))return false;
    switch(choice.action){
      case 'ask': stage='quoted';break;
      case 'order': stage='confirm';break;
      case 'decline': stage='cancelled';break;
      case 'retry': return true;
      default: return false;
    }
    if(choice.grammarId)grammarIds.add(choice.grammarId);
    return true;
  }
  function cancel(){
    if(stage!=='paid')stage='cancelled';
  }
  function confirm(){
    if(stage!=='confirm')return false;
    stage='cancelled';
    if(life.shops.get(shopId)!==shop||resolve()!==id)return false;
    if(!life.buy(shopId,id,price))return false;
    stage='paid';
    return true;
  }
  return {id,requestedId,price,choices,answer,confirm,cancel,grammarIds,
    get stage(){return stage;}};
}

// Only the exact ID requested by the current errand counts, even when two
// products share a name or the player already has the right item in the bag.
export function differentErrandItem(life,shopId,id){
  const task=life.next();
  if(task?.from!==shopId||task.item===id)return null;
  return {needed:task.item,recipient:life.shops.get(task.to).actor.name};
}
