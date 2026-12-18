import {createBook,linkCharacters} from './book.js';
const el=id=>document.getElementById(id);
const defaults={enabled:true,ruby:true,latin:false,label:'both',scale:'1'};
const storageKey='after-rain.study.v1';

export function getPreferences(){
  const values={...defaults};
  try{
    const stored=JSON.parse(localStorage.getItem(storageKey));
    for(const k of ['enabled','ruby','latin'])if(typeof stored?.[k]==='boolean')values[k]=stored[k];
    if(['both','ja','vi'].includes(stored?.label))values.label=stored.label;
    if(['1','1.16','1.32'].includes(stored?.scale))values.scale=stored.scale;
  }catch{/* File URLs and private windows can disable storage. */}
  return values;
}

// Create real ruby nodes, never interpret data as HTML.
export function typeset(target,text) {
  target.replaceChildren();
  let start=0;
  for(const m of text.matchAll(/([一-龯々]+)\[([^\]]+)\]/g)){
    target.append(text.slice(start,m.index));
    const r=document.createElement('ruby'), t=document.createElement('rt');
    t.textContent=m[2]; r.append(m[1],t); target.append(r);
    start=m.index+m[0].length;
  }
  target.append(text.slice(start));
}

export function createSpeech(note=el('speech-note')){
  const api=window.speechSynthesis;
  let current;
  api?.getVoices();
  function stop(){
    if(current){current.onend=current.onerror=null;api?.cancel();current=null;}
    note.textContent='';
  }
  function say(text){
    stop();
    if(!api || !window.SpeechSynthesisUtterance){
      note.textContent='Trình duyệt này chưa hỗ trợ đọc thành tiếng.';return;
    }
    const voices=api.getVoices().filter(v=>/^ja([-_]|$)/i.test(v.lang));
    const line=new SpeechSynthesisUtterance(text);
    line.lang='ja-JP';
    line.rate=.83;
    if(voices.length)line.voice=voices.find(v=>v.localService)??voices[0];
    const unavailable=()=>{note.textContent='Không đọc được tiếng Nhật. Hãy thêm giọng tiếng Nhật trong cài đặt giọng nói của thiết bị rồi thử lại.';};
    line.onerror=unavailable;
    line.onend=()=>{if(current===line)current=null;};
    current=line;
    try{api.speak(line);}catch{unavailable();}
  }
  return {say,stop};
}

export function createWordPanel(prefs,inspector,hooks,lesson) {
  const sheet=el('study-dialog'), settings=el('study-settings'), stage=el('study-stage');
  const speech=createSpeech();
  let selected,word,drag;
  const book=createBook(lesson,prefs,typeset,createSpeech(el('book-speech')),()=>{
    if(!sheet.open)hooks.resume();
  });
  function openBook(section,id){
    if(settings.open||book.busy)return;
    speech.stop();
    hooks.pause();
    book.open(section,id);
  }
  el('book-link').onclick=()=>openBook();
  el('read-book').onclick=()=>openBook('words',word.id);
  function refresh() {
    document.documentElement.style.setProperty('--study-size',prefs.scale);
    el('study-btn').classList.toggle('off',!prefs.enabled);
    el('bench-link').hidden=!prefs.enabled;
    el('mouse-tip').textContent=prefs.enabled?'Nhấp tra từ · Kéo để nhìn':'Nhìn quanh';
    document.querySelector('.touch-help').textContent=prefs.enabled?'Chạm tra từ · Giữ để cầm · Kéo trái để đi':'Kéo trái để đi · Kéo phải để nhìn';
    el('ruby-switch').setAttribute('aria-pressed',prefs.ruby);
    el('latin-switch').setAttribute('aria-pressed',prefs.latin);
    el('word-card').classList.toggle('no-ruby',!prefs.ruby);
    el('romaji').hidden=!prefs.latin;
    for(const [key,val] of Object.entries(prefs)){
      const field=el('opt-'+key);
      if(field.type==='checkbox')field.checked=val;
      else field.value=val;
    }
    inspector.fit();
    hooks.settingsChanged();
  }
  function set(key,val){
    prefs[key]=val;
    try{localStorage.setItem(storageKey,JSON.stringify(prefs));}catch{}
    refresh();
  }
  for(const key of Object.keys(defaults)){
    const field=el('opt-'+key);
    field.onchange=()=>set(key,field.type==='checkbox'?field.checked:field.value);
  }
  el('ruby-switch').onclick=()=>set('ruby',!prefs.ruby);
  el('latin-switch').onclick=()=>set('latin',!prefs.latin);
  el('say-word').onclick=()=>speech.say(word.speech??word.kana);
  el('say-example').onclick=()=>speech.say(word.example.ja);
  function close(){
    drag=null;
    if(sheet.open)sheet.close();
    if(settings.open)settings.close();
    speech.stop();
    inspector.putBack();
    selected=null;
    hooks.resume();
  }
  function openSettings(){
    if(sheet.open||settings.open)return;
    hooks.pause();
    settings.showModal();
    settings.scrollTop=0;
  }
  el('study-btn').onclick=openSettings;
  el('save-settings').onclick=el('close-settings').onclick=el('close-word').onclick=close;
  for(const d of [sheet,settings])d.oncancel=e=>{e.preventDefault();close();};
  settings.onclick=e=>{
    if(e.target!==settings)return;
    const b=settings.getBoundingClientRect();
    if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)close();
  };

  function toggleHold(){
    if(!selected?.pickup)return;
    if(inspector.active){close();return;}
    sheet.classList.add('holding');
    el('rotation-tip').hidden=false;
    el('take').querySelector('span').textContent='Đặt lại';
    el('close-word').setAttribute('aria-label','Đặt lại và đóng thẻ');
    inspector.take(selected.owner);
  }
  el('take').onclick=toggleHold;
  function open(hit,entry,hold=false){
    if(!entry||sheet.open||settings.open)return;
    hooks.pause();
    word=entry;selected=hit;
    sheet.classList.remove('holding');
    el('rotation-tip').hidden=true;
    el('take').hidden=!hit.pickup;
    el('take').querySelector('span').textContent='Cầm lên';
    el('close-word').setAttribute('aria-label','Đóng thẻ từ');
    el('level').textContent=word.jlpt?'Từ vựng · '+word.jlpt:'Từ mở rộng';
    const title=el('word-title');
    title.classList.toggle('long',word.spelling.length>4);
    typeset(title,word.ruby || (word.kanji?word.kanji+'['+word.kana+']':word.spelling));
    book.discover('words',word.id);
    linkCharacters(title,lesson.kanji,char=>openBook('kanji',char));
    const isBook=word.sceneTags.includes('BlueBook');
    el('read-book').querySelector('span').textContent=isBook?'Mở sách N5':'Xem trong sách N5';
    el('read-book').classList.toggle('cover',isBook);
    for(const [id,value] of Object.entries({'word-pos':word.pos,kana:word.kana,romaji:word.romaji,
      'meaning-vi':word.meaningVi,'meaning-en':word.meaningEn,'sample-vi':word.example.vi})){
      el(id).textContent=value;
    }
    typeset(el('sample-ja'),word.example.ruby||word.example.ja);
    linkCharacters(el('sample-ja'),lesson.kanji,char=>openBook('kanji',char));
    sheet.showModal();
    el('word-card').scrollTop=0;
    if(hold&&hit.pickup)toggleHold();
  }
  stage.onpointerdown=e=>{
    if(e.button!==0||drag)return;
    stage.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false};
  };
  stage.onpointermove=e=>{
    if(e.pointerId!==drag?.id)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!drag.moved&&Math.hypot(dx,dy)<4)return;
    drag.moved=true;
    inspector.turn(dx,dy);
    drag.x=e.clientX;drag.y=e.clientY;
  };
  stage.onpointerup=e=>{
    if(e.pointerId!==drag?.id)return;
    if(!drag.moved&&!inspector.active)close();
    drag=null;
  };
  stage.onpointercancel=()=>{drag=null;};
  sheet.onkeydown=e=>{
    if(e.altKey||e.ctrlKey||e.metaKey)return;
    if(e.code==='KeyE'||e.key.toLowerCase()==='e'){
      e.preventDefault(); if(!e.repeat)toggleHold();
    }
    const delta={ArrowLeft:[-14,0],ArrowRight:[14,0],ArrowUp:[0,-14],ArrowDown:[0,14]}[e.key];
    if(delta&&inspector.active){e.preventDefault();inspector.turn(...delta);}
  };
  refresh();
  return {open,openSettings,openBook,close,discover:book.discover,get busy(){return sheet.open||settings.open||book.busy;}};
}
