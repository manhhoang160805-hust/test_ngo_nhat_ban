import {renderEntry,linkCharacters} from './entries.js';
import {createSearch,sectionOf} from './search.js';
export {linkCharacters};

const el=id=>document.getElementById(id);
const key='after-rain.notebook.v1';
const sections=['words','kanji','grammar'];
const idOf=w=>w.id??w.char;
const label=w=>w.spelling??w.char??w.pattern;
const kinds={words:'Từ',kanji:'Kanji',grammar:'Ngữ pháp'};

export function createBook(lesson,prefs,typeset,speech,finished){
  const dialog=el('book'), search=el('book-find'), filter=el('book-filter');
  const saved=el('notebook'), entries=el('entries'), detail=el('entry'), save=el('book-save');
  const records={}, discovered={}, scene={};
  let section='lookup', onlySeen=false, current, page=0, rows=[], history=[];
  const pageSize=8;
  let state={};
  try{state=JSON.parse(localStorage.getItem(key))||{};}catch{}
  for(const tab of sections){
    records[tab]=[...lesson[tab].values()];
    discovered[tab]=new Set(Array.isArray(state[tab])?state[tab].filter(id=>lesson[tab].has(id)):[]);
  }
  const collator=new Intl.Collator('ja');
  records.words.sort((a,b)=>collator.compare(a.kana,b.kana));
  const {find,homophones}=createSearch(records);
  const summary=records.words.length.toLocaleString('vi-VN')+' từ · '+records.kanji.length+' kanji · '+records.grammar.length+' mẫu ngữ pháp';
  scene.words=new Set(records.words.filter(w=>w.sceneTags.length).map(idOf));
  scene.kanji=new Set([...scene.words].flatMap(id=>[...lesson.words.get(id).spelling]));
  scene.grammar=new Set(records.grammar.filter(g=>g.examples.some(e=>e.vocabIds.some(id=>scene.words.has(id)))).map(idOf));
  function discover(tab,id){
    if(discovered[tab].has(id))return;
    discovered[tab].add(id);
    try{localStorage.setItem(key,JSON.stringify(Object.fromEntries(sections.map(s=>[s,[...discovered[s]]]))));}
    catch{el('book-speech').textContent='Sổ tay chỉ lưu trong phiên này.';}
  }
  function storeView(){
    return {section,current,page,onlySeen,query:search.value,filter:filter.value};
  }
  function follow(tab,id){
    if(!lesson[tab].has(id))return;
    history.push(storeView());
    if(history.length>50)history.shift();
    onlySeen=false;
    select(tab,id);
  }
  function select(tab,id){
    section=tab;current=id?lesson[tab].get(id):null;page=0;
    if(tab==='lookup')onlySeen=false;
    search.value='';filter.value='all';
    if(id)discover(tab,id);
    refresh(!!id);
    if(id)detail.focus({preventScroll:true});
  }
  function refresh(focus=false){
    const quick=section==='lookup';
    filter.hidden=quick||section==='grammar';
    filter.querySelector('[value=source]').hidden=section!=='words';
    search.placeholder=quick?'Kanji, kana, rōmaji, nghĩa tiếng Việt…':'Tìm trong mục này…';
    search.setAttribute('aria-label',quick?'Tra từ trong toàn bộ sách':'Tìm trong mục này');
    rows=find(search.value,section);
    if(!quick)rows=rows.filter(w=>{
      if(onlySeen&&!discovered[section].has(idOf(w)))return false;
      if(filter.value==='scene'&&!scene[section].has(idOf(w)))return false;
      if(filter.value==='source'&&!w.openJlptId)return false;
      if(filter.value==='more'&&(section==='grammar'||w.jlpt))return false;
      if(filter.value==='n5'&&section!=='grammar'&&w.jlpt!=='N5')return false;
      return true;
    });
    if(focus)page=Math.max(0,Math.floor(rows.indexOf(current)/pageSize));
    const pages=Math.max(1,Math.ceil(rows.length/pageSize));
    page=Math.min(pages-1,Math.max(0,page));
    const slice=rows.slice(page*pageSize,(page+1)*pageSize);
    const entry=slice.includes(current)?current:slice[0];
    current=entry;
    for(const btn of dialog.querySelectorAll('[data-section]'))
      btn.setAttribute('aria-pressed',btn.dataset.section===section);
    saved.setAttribute('aria-pressed',onlySeen);
    saved.textContent=onlySeen?'✓ Sổ tay':'Sổ tay';
    el('book-title').lastChild.textContent=onlySeen?'Đã khám phá':'Sách N5';
    el('book-total').textContent=quick
      ?(search.value.trim()?rows.length+' kết quả · Toàn sách':summary)
      :rows.length+' mục  ·  Đã xem '+discovered[section].size+'/'+records[section].length;
    el('page-no').textContent='Trang '+(page+1)+' / '+pages;
    el('page-prev').disabled=page===0;
    el('page-next').disabled=page+1>=pages;
    el('book-back').hidden=!history.length;
    entries.replaceChildren();
    entries.classList.toggle('lookup',quick);
    for(const item of slice){
      const b=document.createElement('button'), primary=document.createElement('b'), extra=document.createElement('span');
      const tab=sectionOf(item);
      primary.lang='ja';primary.textContent=label(item);
      extra.textContent=item.meaningVi??item.structure;
      if(quick){
        const meta=document.createElement('small');
        meta.textContent=kinds[tab];
        if(item.kana&&item.kana!==item.spelling){
          const reading=document.createElement('span');
          reading.lang='ja';reading.textContent=item.kana;
          primary.append(reading);
        }
        b.append(meta);
      }
      b.append(primary,extra);
      b.setAttribute('aria-current',item===entry);
      if(discovered[tab].has(idOf(item)))b.className='seen';
      b.onclick=()=>{
        current=item;
        discover(tab,idOf(item));refresh(true);
        detail.focus({preventScroll:true});
      };
      entries.append(b);
    }
    entries.querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'});
    detail.parentElement.scrollTop=0;
    speech.stop();
    detail.replaceChildren();detail.scrollTop=0;
    save.hidden=!entry;
    if(!entry){
      const empty=onlySeen&&!discovered[section].size?'Chưa có mục nào. Tắt Sổ tay rồi chọn bài trong sách để ghi nhớ.':'Không tìm thấy. Thử từ khóa hoặc bộ lọc khác.';
      entries.textContent=empty;
      return;
    }
    const tab=sectionOf(entry);
    const marked=discovered[tab].has(idOf(entry));
    save.setAttribute('aria-pressed',marked);
    save.textContent=marked?'✓ Đã lưu vào sổ':'+ Lưu vào sổ';
    save.disabled=marked;
    renderEntry(detail,tab,entry,{lesson,prefs,typeset,speech,follow,homophones});
  }
  save.onclick=()=>{discover(sectionOf(current),idOf(current));refresh();};
  function switchSection(tab){
    history=[];select(tab);
    if(tab==='lookup')search.focus();
  }
  for(const btn of dialog.querySelectorAll('[data-section]'))btn.onclick=()=>switchSection(btn.dataset.section);
  saved.onclick=()=>{
    onlySeen=!onlySeen;
    switchSection(section==='lookup'?(current?sectionOf(current):'words'):section);
  };
  search.oninput=filter.onchange=()=>{page=0;current=null;refresh();};
  for(const [button,dir] of [['page-next',1],['page-prev',-1]])el(button).onclick=()=>{
    page+=dir;refresh();entries.scrollTop=0;
  };
  el('book-back').onclick=()=>{
    const prev=history.pop();
    ({section,onlySeen,current,page}=prev);
    filter.value=prev.filter;search.value=prev.query;refresh(true);
  };
  function close(){
    speech.stop();dialog.close();finished();
  }
  dialog.oncancel=e=>{e.preventDefault();close();};
  el('book-close').onclick=close;
  dialog.onkeydown=e=>{
    if(e.isComposing||e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.key==='/'&&!e.shiftKey&&e.target!==search){
      e.preventDefault();
      if(section!=='lookup')switchSection('lookup');
      else {search.focus();search.select();}
    }
    if(e.target!==search)return;
    if(e.key==='Escape'&&search.value){
      e.preventDefault();search.value='';page=0;current=null;refresh();
    }else if(e.key==='Enter'&&search.value.trim()&&!e.repeat){
      e.preventDefault();entries.querySelector('[aria-current=true]')?.click();
    }else if(e.key==='ArrowDown'){
      e.preventDefault();entries.querySelector('[aria-current=true]')?.focus();
    }
  };
  function open(tab,id){
    history=[];
    dialog.classList.toggle('no-ruby',!prefs.ruby);
    if(tab){onlySeen=false;select(tab,id);}
    else refresh();
    dialog.showModal();
    if(section==='lookup'&&(tab||matchMedia('(pointer:fine)').matches)){
      search.focus();search.select();
    }
  }
  return {open,discover,get busy(){return dialog.open;}};
}
