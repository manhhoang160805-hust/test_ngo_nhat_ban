import {renderEntry} from './entries.js';
import {linkCharacters} from './entries.js';
export {linkCharacters};

const el=id=>document.getElementById(id);
const key='after-rain.notebook.v1';
const sections=['words','kanji','grammar'];
const idOf=w=>w.id??w.char;
const label=w=>w.spelling??w.char??w.pattern;
const norm=s=>s.toLowerCase().normalize('NFKC').replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt()-96))
  .normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll('đ','d').replace(/\s/g,'');
const fields=item=>[label(item),item.kana,item.romaji,item.meaningVi,item.meaningEn,
  item.hanViet,item.onyomi,item.kunyomi,item.explainVi,item.structure].flat().filter(Boolean).map(norm);

export function createBook(lesson,prefs,typeset,speech,finished){
  const dialog=el('book'), search=el('book-find'), filter=el('book-filter');
  const saved=el('notebook'), entries=el('entries'), detail=el('entry'), save=el('book-save');
  const records={}, discovered={}, scene={}, indices=new Map();
  let section='words', onlySeen=false, current, page=0, rows=[], history=[];
  const pageSize=8;
  let state={};
  try{state=JSON.parse(localStorage.getItem(key))||{};}catch{}
  for(const tab of sections){
    records[tab]=[...lesson[tab].values()];
    discovered[tab]=new Set(Array.isArray(state[tab])?state[tab].filter(id=>lesson[tab].has(id)):[]);
  }
  const collator=new Intl.Collator('ja');
  records.words.sort((a,b)=>collator.compare(a.kana,b.kana));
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
    section=tab;current=id;page=0;
    search.value='';filter.value='all';
    if(id)discover(tab,id);
    refresh(!!id);
    if(id)detail.focus({preventScroll:true});
  }
  function refresh(focus=false){
    const term=norm(search.value);
    const seen=discovered[section];
    filter.hidden=section==='grammar';
    filter.querySelector('[value=source]').hidden=section!=='words';
    if(term&&!indices.has(section))indices.set(section,new Map(records[section].map(w=>[w,fields(w)])));
    const index=indices.get(section);
    rows=records[section].filter(w=>{
      if(onlySeen&&!seen.has(idOf(w)))return false;
      if(filter.value==='scene'&&!scene[section].has(idOf(w)))return false;
      if(filter.value==='source'&&!w.openJlptId)return false;
      if(filter.value==='more'&&(section==='grammar'||w.jlpt))return false;
      if(filter.value==='n5'&&section!=='grammar'&&w.jlpt!=='N5')return false;
      return !term||index.get(w).some(s=>s.includes(term));
    });
    if(term)rows.sort((a,b)=>Number(index.get(b).includes(term))-Number(index.get(a).includes(term)));
    if(focus)page=Math.max(0,Math.floor(rows.findIndex(w=>idOf(w)===current)/pageSize));
    const pages=Math.max(1,Math.ceil(rows.length/pageSize));
    page=Math.min(pages-1,Math.max(0,page));
    const slice=rows.slice(page*pageSize,(page+1)*pageSize);
    const entry=slice.find(w=>idOf(w)===current)??slice[0];
    current=entry&&idOf(entry);
    for(const btn of dialog.querySelectorAll('[data-section]'))
      btn.setAttribute('aria-pressed',btn.dataset.section===section);
    saved.setAttribute('aria-pressed',onlySeen);
    saved.textContent=onlySeen?'✓ Sổ tay':'Sổ tay';
    el('book-title').lastChild.textContent=onlySeen?'Đã khám phá':'Sách N5';
    el('book-total').textContent=rows.length+' mục  ·  Đã xem '+seen.size+'/'+records[section].length;
    el('page-no').textContent='Trang '+(page+1)+' / '+pages;
    el('page-prev').disabled=page===0;
    el('page-next').disabled=page+1>=pages;
    el('book-back').hidden=!history.length;
    entries.replaceChildren();
    for(const item of slice){
      const b=document.createElement('button'), primary=document.createElement('b'), extra=document.createElement('span');
      primary.lang='ja';primary.textContent=label(item);
      extra.textContent=item.meaningVi??item.structure;
      b.append(primary,extra);
      b.setAttribute('aria-current',item===entry);
      if(seen.has(idOf(item)))b.className='seen';
      b.onclick=()=>{
        current=idOf(item);
        discover(section,current);refresh(true);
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
      const empty=onlySeen&&!seen.size?'Chưa có mục nào. Tắt Sổ tay rồi chọn bài trong sách để ghi nhớ.':'Không tìm thấy. Thử từ khóa hoặc bộ lọc khác.';
      entries.textContent=empty;
      return;
    }
    const marked=seen.has(current);
    save.setAttribute('aria-pressed',marked);
    save.textContent=marked?'✓ Đã lưu vào sổ':'+ Lưu vào sổ';
    save.disabled=marked;
    renderEntry(detail,section,entry,{lesson,prefs,typeset,speech,follow});
  }
  save.onclick=()=>{discover(section,current);refresh();};
  for(const btn of dialog.querySelectorAll('[data-section]'))btn.onclick=()=>{
    history=[];select(btn.dataset.section);
  };
  saved.onclick=()=>{history=[];onlySeen=!onlySeen;select(section);};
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
    if(e.key==='Escape'&&e.target===search&&search.value){
      e.preventDefault();search.value='';page=0;refresh();
    }
  };
  function open(tab,id){
    history=[];
    dialog.classList.toggle('no-ruby',!prefs.ruby);
    if(tab){onlySeen=false;select(tab,id);}
    else refresh();
    dialog.showModal();
  }
  return {open,discover,get busy(){return dialog.open;}};
}
