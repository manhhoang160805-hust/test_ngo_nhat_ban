import {playConversation} from '../dialogue/talk.js';
import {createProgress,dueKeys} from './progress.js';
import {questionBank} from './questions.js';
import {createStageView} from './stageView.js';
import {createSpeech} from '../study/wordPanel.js';

const el=id=>document.getElementById(id);
function make(tag,text='',cls=''){
  const a=document.createElement(tag);a.textContent=text;a.className=cls;return a;
}
function button(text,click,cls=''){
  const b=make('button',text,cls);b.onclick=click;return b;
}
const modes={look:'Nhìn vật',listen:'Nghe và tìm',meaning:'Nghĩa của từ',reading:'Cách đọc',kanji:'Nghĩa Kanji',fill:'Điền trợ từ'};

export function createJourney(opts){
  const {lesson,prefs,panel,pause,resume,prepare,collect}=opts;
  const {trail}=lesson,stages=trail.stages;
  let storage;
  try{storage=localStorage;}catch{}
  const game=createProgress(trail,storage),bank=questionBank(lesson,trail);
  const view=createStageView({...opts,restore:()=>{}});
  const dialog=el('journey'),title=el('trail-title'),content=el('trail-content');
  const feedback=el('trail-feedback'),back=el('trail-back'),speech=createSpeech(el('trail-speech'));
  const due=()=>dueKeys(game.cards).filter(k=>bank.get(k));
  const number=s=>String(stages.indexOf(s)+1).padStart(2,'0');
  let toastTimer;
  function status(){
    const s=game.next();
    el('journey-status').textContent=s?.id==='collect'?game.seen.size+'/'+trail.collectCount:
      s?'Màn '+number(s):game.xp+' XP';
    el('trail-storage').hidden=!game.temporary;
  }
  function screen(heading,meta,isMenu=false){
    view.reset();speech.stop();
    back.hidden=isMenu;
    el('trail-meta').textContent=meta;
    title.textContent=heading;
    content.replaceChildren();feedback.replaceChildren();feedback.className='';
    status();
    title.focus({preventScroll:true});el('trail-sheet').scrollTop=0;
  }
  function close(){
    if(!dialog.open)return;
    view.reset();speech.stop();dialog.close();resume();status();
  }
  function talk(id){
    if(panel.busy)return;
    if(!dialog.open){prepare();pause();dialog.showModal();}
    const selected=opts.zone?.active?opts.dialogueFor(id):null;
    const scripts=(opts.zone?.active?lesson.townDialogs:lesson.dialogs)
      .filter(d=>(!id||d.npc===id)&&(!selected||d.id===selected));
    function launch(d){
      const s=game.next(),key='talk:'+d.id;
      if(s&&s.steps[game.steps[s.id]]===key)start(s);
      else run([key],d.title);
    }
    if(scripts.length===1){launch(scripts[0]);return;}
    screen('Trò chuyện',id?'Chọn tình huống':'Gặp người trong ngõ');
    for(const d of scripts){
      const resident=lesson.residents.find(a=>a.id===d.npc)??opts.zone?.residents.find(a=>a.id===d.npc);
      const b=button('',()=>launch(d),'trail-row');
      b.append(make('span',resident.name),make('span',d.title),make('small',resident.role));
      content.append(b);
    }
    content.append(make('p','Bạn có thể luyện trước mọi tình huống. Khi đến đúng bước của một màn, trò chuyện sẽ giúp bạn qua bước đó.','trail-note'));
  }
  function open(){
    if(panel.busy||dialog.open)return;
    if(opts.zone?.active)opts.leave();
    prepare();pause();dialog.showModal();menu();
  }
  function discover(id){
    const s=game.next();
    if(!game.discover(id))return;
    status();
    if(s?.id==='collect'){
      const t=el('journey-toast');
      t.textContent=game.done(s)?s.badge+'  +'+s.xp+' XP · Nhấn Q để chơi tiếp':
        'Đã tìm '+game.seen.size+'/'+trail.collectCount+' vật';
      t.hidden=false;
      clearTimeout(toastTimer);
      toastTimer=setTimeout(()=>t.hidden=true,4800);
    }
  }
  function menu(){
    const current=game.next(),count=due().length;
    screen('Hành trình trong ngõ',game.xp+' XP　·　'+stages.filter(game.done).length+'/'+stages.length+' huy hiệu',true);
    const row=make('div','','trail-grid');
    row.append(button('Ôn hôm nay · '+count,review),button('Luyện tự do',practice));
    content.append(row,button('Trò chuyện với cư dân',()=>talk(),'talk-list'));
    if(current){
      const box=make('div','','trail-current');
      box.append(make('small','MÀN '+number(current)),make('h3',current.title),make('p',current.description));
      const isCollect=current.id==='collect';
      const n=isCollect?game.seen.size:game.steps[current.id],total=isCollect?trail.collectCount:current.steps.length;
      box.append(button((n?'Tiếp tục':'Bắt đầu')+'　'+n+'/'+total,()=>start(current),'primary'));
      content.append(box);
    }else content.append(make('p','Bạn đã chinh phục tất cả các màn. Hãy ôn lại các thẻ đến hạn.'));
    for(const s of stages){
      if(s===current)continue;
      const b=button('',()=>start(s),'trail-row');
      b.disabled=!game.done(s);
      b.append(make('span',number(s)),make('span',s.title),make('small',b.disabled?s.xp+' XP':'✓ '+s.badge));
      content.append(b);
    }
  }
  function start(s){
    if(s.id==='collect'){
      close();
      if(prefs.enabled)collect();else panel.openSettings();
      return;
    }
    run(s.steps,s.title,s,game.done(s)?0:game.steps[s.id]);
  }
  function review(){
    const keys=due();
    screen('Ôn hôm nay',keys.length+' thẻ đến hạn');
    if(keys.length){
      const group=keys.slice(0,10);
      content.append(button('Ôn '+group.length+' thẻ',()=>run(group,'Ôn hôm nay'),'primary'));
      for(const k of group){
        const q=bank.get(k),c=game.cards[k];
        content.append(make('p',q.title+' · '+(c.box?'Hộp '+c.box:'Cần ôn lại'),'review-row'));
      }
    }else{
      const next=Object.values(game.cards).sort((a,b)=>a.due-b.due)[0];
      content.append(make('p',next?'Lần ôn tiếp theo vào '+new Date(next.due).toLocaleString('vi-VN')+'.':
        'Chơi một màn hoặc luyện tự do để tạo lịch ôn đầu tiên.'),button('Luyện tự do',practice,'primary'));
    }
    content.append(make('p','Trả lời sai sẽ hẹn ôn sau 5 phút. Nếu nhớ đúng khi đến hạn, khoảng cách tăng dần từ 1 lên 30 ngày.','trail-note'));
  }
  function practice(){
    screen('Luyện tự do','5 câu mỗi lượt');
    const grid=make('div','','trail-grid');
    for(const [k,label] of Object.entries(modes)){
      const b=button(label,()=>run(bank.practice(k),label));
      b.append(make('small',bank.decks[k].length+' mục'));grid.append(b);
    }
    content.append(grid,make('p','Luyện tự do cũng cập nhật lịch ôn của bạn.','trail-note'));
  }
  function run(keys,label,stage,index=0){
    const replay=stage&&game.done(stage),recaps=[];
    let mistakes=0,bonus='';
    function finish(){
      screen(stage?stage.badge:'Xong lượt học',stage&&!replay?'+'+stage.xp+' XP　·　'+game.xp+' XP':label);
      content.append(make('p','Hoàn thành '+keys.length+' bước · '+mistakes+' lần cần thử lại trong lượt này.'));
      if(bonus)content.append(make('strong',bonus));
      if(recaps.length)content.append(...recaps);
      if(!stage&&recaps.length)content.append(button('Thử cách trả lời khác',()=>run(keys,label),'primary'));
      if(stage&&game.next())content.append(button('Màn tiếp · '+game.next().title,()=>start(game.next()),'primary'));
      if(opts.zone?.active){
        const shop=opts.zone.current();
        if(shop?.stock.length)content.append(button('Mở quầy · '+shop.title,()=>{close();opts.shop();}));
        content.append(button('Trở về làng',close));
      }
      else content.append(button('Về hành trình',menu));
    }
    function step(){
      if(index===keys.length){finish();return;}
      const key=keys[index];
      if(key.startsWith('talk:')){
        const script=(opts.zone?.active?lesson.townDialogs:lesson.dialogs).find(d=>d.id===key.slice(5));
        playConversation(script,{lesson,zone:opts.zone,prefs,make,button,screen,content,feedback,view,speech,panel,game},summary=>{
          recaps.push(summary);
          if(opts.zone?.active)bonus=opts.meet(script.npc,script.id);
          if(stage&&!replay)game.advance(stage,index);
          index++;step();
        },()=>mistakes++);
        return;
      }
      const q=bank.get(key);
      screen(q.title,label+'　·　'+(index+1)+'/'+keys.length);
      let answered=false;
      const say=()=>speech.say(q.speech);
      function answer(value){
        if(answered)return;
        speech.stop();
        const ok=value===q.answer;
        game.answer(key,ok);status();
        feedback.className=ok?'right':'wrong';
        feedback.replaceChildren();
        if(!ok){
          mistakes++;
          feedback.append(make('p','Chưa đúng. Thử lại nhé! Thẻ này sẽ trở lại sau 5 phút.'));
          return;
        }
        answered=true;
        view.freeze();
        for(const b of content.querySelectorAll('.answers button'))b.disabled=true;
        panel.discover(...q.record);
        if(stage&&!replay)game.advance(stage,index);
        const next=button(index===keys.length-1?'Kết quả':'Câu tiếp theo →',()=>{index++;step();},'primary');
        feedback.append(make('strong','Chính xác!'),make('p',q.explanation),button('Nghe lại',say),next);
        next.focus({preventScroll:true});
        feedback.scrollIntoView({block:'nearest'});
      }
      if(q.ja){
        const ja=make('div',q.ja,q.mode==='kanji'?'quiz-ja kanji':'quiz-ja');ja.lang='ja';content.append(ja);
      }
      if(q.hint)content.append(make('p',q.hint));
      if(q.mode==='listen'){
        const hint=button('Gợi ý',()=>{hint.textContent=lesson.words.get(q.id).kana;hint.lang='ja';});
        const row=make('div','','trail-grid');
        row.append(button('Nghe lại',say,'primary'),hint);
        content.append(row);say();
      }
      if(q.options){
        const grid=make('div','','answers trail-grid');
        for(const choice of q.options){
          const b=button(choice,()=>{b.classList.add(choice===q.answer?'correct':'miss');answer(choice);});
          if(!['meaning','kanji'].includes(q.mode))b.lang='ja';
          grid.append(b);
        }
        content.append(grid);
      }
      if(q.view)view.show(q.view,q.mode==='look'||q.object?q.id:null,q.object?answer:null);
    }
    step();
  }
  el('journey-link').onclick=open;
  el('trail-close').onclick=close;
  back.onclick=()=>opts.zone?.active?close():menu();
  dialog.oncancel=e=>{e.preventDefault();close();};
  status();
  return {open,talk,discover,get busy(){return dialog.open;}};
}
