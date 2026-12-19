import {createBakeryOrder,differentErrandItem} from './bakery.js';
import {shuffle} from '../learning/questions.js';

export function serveBakery(room,requestedId,ui){
  const {life,word,cash,node,button,body,screen,feedback,roomMenu,panel}=ui;
  const order=createBakeryOrder(life,room.id,requestedId);
  if(!order){roomMenu(room,'Món này đã hết. Bạn chưa bị trừ tiền.');return;}
  const {id,price}=order,product=word(id),original=word(requestedId);
  const changed=id!==requestedId;
  const format=(s,ja=false)=>s.replaceAll('{item}',ja?product.spelling:product.meaningVi)
    .replaceAll('{original}',ja?original.spelling:original.meaningVi).replaceAll('{price}',String(price));
  const warning=()=>{
    const other=differentErrandItem(life,room.id,id);
    if(!other)return '';
    const needed=word(other.needed);
    const status=life.count(other.needed)?' Bạn đã có món cần giao trong túi.':'';
    return other.recipient+' cần '+needed.spelling+' · '+needed.meaningVi+'. '+product.spelling+
      ' không thay được món này.'+status;
  };
  let hints=false;
  function control(text,fn,cls){
    const b=button(text,()=>{
      if(b.disabled||!body.contains(b)||!ui.atCounter())return;
      fn();
    },cls);
    return b;
  }
  function line(parent,phrase){
    const jp=node('span',format(phrase.ja,true),'village-ja');
    jp.lang='ja';
    parent.append(jp,node('span',format(phrase.vi),'bakery-vi'));
  }
  function cancel(){
    order.cancel();
    roomMenu(room,'Đã hủy. Tiền và túi đồ vẫn giữ nguyên.');
  }
  function pay(){
    if(!order.confirm()){
      roomMenu(room,'Không thể mua với giá vừa báo. Chưa trừ tiền, hãy kiểm tra lại quầy và số dư.');
      return;
    }
    panel.discover('words',id);
    for(const grammar of order.grammarIds)panel.discover('grammar',grammar);
    roomMenu(room,('Đã mua 1 × '+product.spelling+' · −'+cash(price)+'. Trong túi có '+life.count(id)+' món này. '+warning()).trim());
  }
  function respond(choice){
    if(!order.answer(choice))return;
    if(choice.action==='retry'){
      feedback('“'+format(choice.vi)+'” '+format(choice.feedbackVi));
      return;
    }
    if(order.stage==='cancelled'){cancel();return;}
    draw();
  }
  function draw(){
    const stage=order.stage,confirming=stage==='confirm';
    const title={choose:'Hỏi giá và gọi món',offer:'Đổi món',quoted:'Giá bán',confirm:'Xác nhận mua hàng'};
    screen(room.actor.name+' · '+title[stage]);
    const box=node('section','','bakery');
    const tools=node('div','','bakery-tools');
    const toggle=control('',()=>{hints=!hints;syncHints();});
    function syncHints(){
      box.classList.toggle('show-vi',hints);
      toggle.setAttribute('aria-pressed',hints);
      toggle.textContent=hints?'Ẩn gợi dịch':'Gợi dịch';
    }
    syncHints();
    tools.append(node('small','Chưa hiệu đính'),toggle);
    box.append(tools);
    if(changed)box.append(node('strong',original.spelling+' · '+original.meaningVi+' đã hết. '+room.actor.name+' gợi ý '+product.meaningVi+'.'));
    const reply=node('div','','bakery-seller');
    line(reply,room.counter.lines[stage]);
    box.append(reply);
    const name=product.spelling+' · '+product.kana+' · '+product.meaningVi;
    box.append(node('strong',confirming?'1 × '+name+' · '+cash(price):name));
    const note=warning();
    if(note)box.append(node('p',note,'bakery-warning'));
    if(confirming){
      const enough=life.yen>=price;
      box.append(node('p',enough?'Ví sau khi mua · '+cash(life.yen)+' − '+cash(price)+' = '+cash(life.yen-price)
        :'Bạn thiếu '+cash(price-life.yen)+'. Hãy làm thêm ở trường hoặc trò chuyện với người mới.','bakery-total'));
      const payButton=control('Xác nhận mua 1 × '+product.spelling+' · '+cash(price),pay,'main');
      payButton.disabled=!enough;
      box.append(payButton);
    }else{
      box.append(node('p',stage==='quoted'?'Gọi món bằng tiếng Nhật hoặc trở lại quầy.'
        :'Chọn câu hỏi giá hoặc gọi món bằng tiếng Nhật. Bạn sẽ xác nhận trước khi trả tiền.'));
      for(const choice of shuffle(order.choices())){
        const b=control('',()=>respond(choice),'bakery-choice');
        line(b,choice);
        box.append(b);
      }
    }
    box.append(control(confirming?'Hủy mua':'Trở lại quầy',cancel));
    body.append(box);
  }
  draw();
}
