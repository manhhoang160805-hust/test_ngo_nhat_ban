import {createLife} from './life.js';
import {serveBakery} from './bakeryView.js';
import {shuffle} from '../learning/questions.js';
import {pose,nearBook,northLane,visitHint} from './plan.js';
import {villageMap} from './mapView.js';

const el=id=>document.getElementById(id);
function node(tag,content='',cls=''){
  const e=document.createElement(tag);e.textContent=content;e.className=cls;return e;
}
function button(label,fn,cls=''){
  const e=node('button',label,cls);e.onclick=fn;return e;
}
export function createVillagePanel({zone,controller,panel,lesson,prepare,pause,resume,speakTo}){
  let storage;
  try{storage=localStorage;}catch{}
  const data=lesson.village,life=createLife(data,storage);
  const dialog=el('village-panel'),body=el('village-body'),reply=el('village-reply');
  const action=el('village-action'),place=el('village-place'),link=el('village-link');
  const word=id=>lesson.words.get(id);
  const label=id=>word(id).spelling+' · '+word(id).meaningVi;
  const cash=n=>n.toLocaleString('vi-VN')+' ¥';
  const feedback=msg=>{reply.textContent=msg;reply.hidden=!msg;};
  let last='';
  const point=()=>controller.getState().worldPosition;
  function update(position){
    const room=zone.current(),door=zone.entrance(),state=life.visitState();
    const p=zone.active?(position??point()):null;
    const byBench=p&&nearBook(p);
    const canTake=byBench&&state==='search';
    let street='Đường làng';
    if(p&&Math.abs(p.x)<1.8&&p.z<-18)street='Cổng bắc · Hai đèn đỏ';
    if(p&&p.z<=northLane.south)street=state==='search'?'Ghế dưới mái · Phía tây':
      state==='carry'?'Mang sách đến nhà bà Sumi · Phía đông':'Lối về · Qua cổng đèn đỏ';
    if(byBench)street=canTake?'Ghế dưới mái · Sách đỏ':state==='done'?'Qua cổng về làng · Phía nam':'Nhà bà Sumi · Phía đông';
    const name=zone.active?(room?.id??(door?'door-'+door.id:street))+state:'alley';
    if(last===name)return;
    last=name;place.hidden=!zone.active;action.hidden=!room&&!door&&!canTake;
    link.firstChild.textContent=zone.active?'Bản đồ làng ':'Khám phá làng ';
    if(!zone.active)return;
    zone.syncBook(state);
    place.textContent=(room?.title??door?.title??street)+' · '+cash(life.yen);
    if(room?.spur)action.textContent='R · Ra ngoài';
    else if(room)action.textContent='R · '+(room.stock.length?'Mua bán và giao đồ':'Việc trong nhà');
    else if(door)action.textContent='R · Vào '+door.title[0].toLocaleLowerCase('vi')+door.title.slice(1);
    else if(canTake)action.textContent='R · Nhặt sách đỏ';
  }
  function screen(title,showMap=true){
    if(!dialog.open){prepare();pause();dialog.showModal();}
    el('village-title').textContent=title;
    el('village-map').hidden=!showMap;
    el('village-temp').hidden=!life.temporary;
    el('village-balance').textContent=cash(life.yen)+'  ·  '+life.friends.size+'/'+life.shops.size+' người quen';
    body.replaceChildren();feedback('');
    el('village-title').focus({preventScroll:true});dialog.scrollTop=0;
  }
  function close(){
    if(dialog.open){dialog.close();resume();}
    last='';update();
  }
  function go(lot,indoors=false){
    prepare();zone.enter(controller,lot,indoors);close();
  }
  function leave(){
    if(zone.active){prepare();zone.leave(controller);}
    close();
  }
  function errand(){
    const t=life.next(),box=node('section','','errand');
    if(!t){box.append(node('strong','Đã hoàn thành mọi đơn giao trong làng.'));return box;}
    const src=life.shops.get(t.from),dst=life.shops.get(t.to),ready=life.count(t.item)>0;
    const item=word(t.item);
    const jp=node('div',t.ja,'village-ja');jp.lang='ja';
    box.append(node('small','VIỆC '+(life.done.size+1)+' / '+data.tasks.length+'   ·   +'+cash(t.reward)),
      node('strong',t.title),jp,node('p',t.vi),
      node('p',(ready?'Đã có trong túi. ':'Mua '+item.meaningVi+' tại '+src.title+'. ')+'Đem tới '+dst.actor.name+' ở '+dst.title+'.'));
    const target=ready?dst:src;
    if(zone.current()!==target)box.append(button('Đến cửa · '+target.title,()=>go(target),'main'));
    return box;
  }
  function bag(){
    const list=node('details','','village-bag'),entries=[...life.bag].filter(([,n])=>n);
    list.append(node('summary','Túi đồ · '+entries.reduce((sum,[,n])=>sum+n,0)+' món'));
    if(!entries.length)list.append(node('p','Chưa có đồ. Đến cửa hàng, vào trong rồi nhấn R.'));
    for(const [id,n] of entries)list.append(node('p',n+' × '+word(id).spelling+' ('+word(id).kana+') · '+word(id).meaningVi));
    return list;
  }
  function map(){
    if(panel.busy)return;
    screen('Bản đồ làng',false);
    const state=life.visitState(),visit=data.visit;
    const player=zone.active?controller.getState():null;
    const grid=villageMap({lots:data.lots,player,
      here:zone.current()?.id,state,go,node,button});
    const nav=node('div','','village-row');
    nav.append(zone.active?button('Tiếp tục đi bộ',close,'main'):button('Ra đường làng',()=>go(),'main'),
      button(zone.active?'Về ngõ sau mưa':'Đóng bản đồ',leave));
    const task=node('section','','village-visit');
    task.append(node('strong',(state==='done'?'✓ Đã xong · ':state==='carry'?'Đang mang · ':'Đi bộ · ')+visit.title),
      node('p',visitHint(visit,state,player?.worldPosition)));
    const mode=node('label','','walk-mode'),check=node('input');
    check.type='checkbox';check.checked=!!zone.tapWalk;
    check.onchange=()=>{zone.tapWalk=check.checked;};
    mode.append(check,node('span','Chạm WASD để đi liên tục · Chạm lại để dừng'));
    body.append(nav,task,mode,grid,node('p','Nét vàng dẫn tới nhà bà Sumi. Vạch vàng ở mép nhà là cửa. '+(zone.active?'Mũi tên cam là bạn.':'Chấm cam là điểm xuất phát.')+' Các ô trắng vẫn cho phép đến cửa nhanh.'),bag(),errand());
    body.append(node('p','Gặp mỗi người lần đầu được '+cash(data.conversationYen)+'. Đến trường học để làm thêm nếu hết tiền.','village-muted'));
  }
  function roomMenu(room,note=''){
    screen(room.title+' · '+room.actor.name);
    feedback(note);
    const row=node('div','','village-row');
    row.append(button('Nói chuyện',()=>{close();speakTo(room.id);}),
      button('Ra ngoài',()=>{
        const p=pose(room);p[3]+=Math.PI;controller.setView(...p);close();
      }));
    body.append(row);
    const t=life.next();
    if(t?.to===room.id&&life.count(t.item)){
      body.append(button('Giao '+word(t.item).meaningVi+' · +'+cash(t.reward),()=>{
        if(zone.current()===room&&life.deliver(room.id,t.id)){
          panel.discover('words',t.item);
          roomMenu(room,'Đã giao '+word(t.item).spelling+' cho '+room.actor.name+'. Bạn nhận '+cash(t.reward)+'.');
        }
      },'main'));
    }
    if(t?.to===room.id&&!life.count(t.item)){
      const counter=life.shops.get(t.from)?.counter;
      const other=counter&&[counter.batch,...counter.unavailable]
        .find(x=>x&&x.substituteId!==t.item&&life.count(x.substituteId)>0);
      if(other)body.append(node('p','Bạn có '+word(other.substituteId).meaningVi+', nhưng '+room.actor.name+
        ' nhờ mua '+word(t.item).meaningVi+'. Hãy quay lại '+life.shops.get(t.from).title+'.','bakery-warning'));
    }
    if(room.id==='school')body.append(button('Phụ thầy Ken soạn thẻ · +'+cash(data.workYen),()=>job(room),'main'));
    if(room.stock.length){
      body.append(node('strong',room.counter?'Chọn món để hỏi giá hoặc mua':'Chọn món muốn mua'));
      const shelf=node('div','','village-shelf');
      for(const item of [...room.stock,...(room.counter?.unavailable??[])]){
        const soldOut=room.counter&&!life.stocked(room.id,item.id);
        const b=button('',()=>purchase(room,item),soldOut?'bakery-out':'');
        b.append(node('span',label(item.id)),node('strong',soldOut?'Hết hàng · Đổi món':cash(item.price)));
        shelf.append(b);
      }
      body.append(shelf);
      const batch=room.counter?.batch;
      if(batch&&!life.stocked(room.id,batch.id)){
        body.append(button('Chờ mẻ bánh mới · Miễn phí',()=>{
          if(dialog.open&&zone.current()===room&&life.nextBatch(room.id))
            roomMenu(room,'Bánh mì vừa ra lò. Bạn có thể hỏi giá và mua lại.');
        }));
      }
    }
    body.append(bag(),errand());
  }
  function purchase(room,item){
    if(room.counter){
      serveBakery(room,item.id,{life,word,cash,node,button,body,screen,feedback,roomMenu,panel,
        atCounter:()=>dialog.open&&zone.current()===room});
      return;
    }
    const w=word(item.id);
    screen('Mua '+w.meaningVi+' · '+cash(item.price));
    if(life.yen<item.price){
      feedback('Chưa đủ tiền. Hãy làm thêm ở trường học hoặc trò chuyện với người mới.');
      body.append(button('Đến trường học',()=>go(life.shops.get('school')),'main'));
    }else{
      body.append(node('p','Chọn câu đề nghị người bán đưa món này. Câu đúng sẽ thanh toán bằng tiền trong trò chơi.'),
        node('p',w.spelling+' · '+w.kana+' · '+w.meaningVi,'village-ja'));
      let paid=false;
      for(const q of shuffle(data.orders)){
        const b=button(q.pattern.replace('〇',w.spelling),()=>{
          if(paid||zone.current()!==room)return;
          if(!q.right){feedback('Câu vừa chọn có nghĩa “'+q.meaning.replace('〇',w.meaningVi)+'” Hãy nói lời đề nghị.');return;}
          if(!life.buy(room.id,item.id))return;
          paid=true;panel.discover('words',item.id);panel.discover('grammar','please-give');
          roomMenu(room,'Đã mua '+w.spelling+' · −'+cash(item.price)+'. Trong túi có '+life.count(item.id)+' món này.');
        },'village-ja');b.lang='ja';body.append(b);
      }
    }
    body.append(button('Trở lại quầy',()=>roomMenu(room)));
  }
  function job(room){
    screen('Soạn thẻ từ ở trường');
    const deck=shuffle([...life.bag.keys()]).slice(0,5);
    let i=0;
    function ask(){
      const w=word(deck[i]);body.replaceChildren();feedback('');
      body.append(node('p','Ghép đúng 5 thẻ · '+(i+1)+'/5'),node('strong',w.spelling,'village-ja'));
      for(const id of shuffle(deck)){
        body.append(button(word(id).meaningVi,()=>{
          if(zone.current()!==room||i>=deck.length)return;
          if(id!==w.id){feedback('Thử lại nhé. Cách đọc là '+w.kana+'.');return;}
          panel.discover('words',id);
          if(++i<deck.length)ask();
          else{life.earn();roomMenu(room,'Đã soạn 5 thẻ và nhận '+cash(data.workYen)+'.');}
        }));
      }
    }
    ask();
  }
  function use(){
    const door=zone.entrance(),room=zone.current();
    if(room?.spur){
      const p=pose(room);p[3]+=Math.PI;
      prepare();controller.setView(...p);close();
    }else if(room)roomMenu(room);
    else if(door)go(door,true);
    else if(zone.active&&life.takeBook(point())){
      prepare();panel.discover('words',data.visit.item);update();
    }else map();
  }
  function meet(id,script){
    last='';
    const first=life.meet(id,script,zone.current()?.id);
    if(id===data.visit.to){
      if(first)return 'Đã trả sách cho bà Sumi · +'+cash(data.conversationYen);
      return life.visitState()==='done'?'Đã luyện lại. Sách đã được trả trước đó.':data.visit.benchVi;
    }
    return first?'Bạn vừa làm quen với '+life.shops.get(id).actor.name+' · +'+cash(data.conversationYen):'';
  }
  link.onclick=map;action.onclick=use;
  el('village-close').onclick=close;el('village-map').onclick=map;
  dialog.oncancel=e=>{e.preventDefault();close();};
  return {map,use,update,leave,meet,dialogueFor:life.dialogueFor,get busy(){return dialog.open;}};
}
