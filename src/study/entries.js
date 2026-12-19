// Attach a button to each known character while keeping ruby annotations intact.
export function linkCharacters(root,characters,open){
  const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
  const nodes=[];
  while(walker.nextNode()){
    const node=walker.currentNode;
    if(!node.parentElement.closest('rt,button'))nodes.push(node);
  }
  for(const node of nodes){
    const fragment=document.createDocumentFragment();
    for(const char of node.data){
      if(!characters.has(char)){fragment.append(char);continue;}
      const b=document.createElement('button');
      b.textContent=char;b.className='han-link';
      b.title='Xem chữ '+char;b.onclick=()=>open(char);
      fragment.append(b);
    }
    node.replaceWith(fragment);
  }
}

export function renderEntry(page,tab,item,{lesson,prefs,typeset,speech,follow,homophones}){
  const add=(tag,text,css,parent=page)=>{
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    if(css)node.className=css;
    parent.append(node);
    return node;
  };
  function japanese(parent,markup){
    const line=add('div',null,'ja-text',parent);
    line.lang='ja';typeset(line,markup);
    linkCharacters(line,lesson.kanji,char=>follow('kanji',char));
  }
  function speak(parent,text){
    const b=add('button','Nghe','listen',parent);
    b.setAttribute('aria-label','Nghe '+text);
    b.onclick=()=>speech.say(text);
  }
  function chips(title,section,ids,showMeaning=false){
    if(!ids?.length)return;
    if(title)add('h4',title);
    const row=add('div',null,'jump');
    for(const id of ids){
      const record=lesson[section].get(id);
      if(!record)continue;
      const b=add('button',record.pattern??record.spelling,'',row);
      b.lang='ja';b.onclick=()=>follow(section,id);
      if(showMeaning)add('span',record.meaningVi,null,b).lang='vi';
      else if(record.kana&&record.kana!==record.spelling)add('span',record.kana,null,b);
    }
  }
  function example(ex){
    const wrap=add('section',null,'sentence');
    speak(wrap,ex.ja);
    japanese(wrap,ex.ruby??ex.ja);
    add('p',ex.vi,null,wrap);
    if(ex.vocabIds?.length)chips(null,'words',ex.vocabIds);
  }
  const level=tab==='grammar'||item.jlpt==='N5'?'N5':'Mở rộng';
  if(item.reviewed!==true)add('span','Chưa hiệu đính','review-flag');
  if(tab==='words'){
    add('h4',level+(item.jlpt&&!item.openJlptId?' bổ sung':'')+'  ·  '+item.pos+(item.sceneTags.length?'  ·  Trong ngõ':''));
    const top=add('div',null,'big-word');
    speak(top,item.speech??item.kana);
    japanese(top,item.ruby??(item.kanji?item.spelling+'['+item.kana+']':item.spelling));
    add('p',item.kana+(prefs.latin?'  ·  '+item.romaji:''),'sounds').lang='ja';
    add('h3',item.meaningVi);
    add('p',item.meaningEn,'english').lang='en';
    if(item.example){add('h4','Ví dụ');example(item.example);}
    chips('Cùng cách đọc','words',homophones(item).map(w=>w.id),true);
    chips('Từ cùng ngữ cảnh','words',item.relatedIds);
    chips('Ngữ pháp liên quan','grammar',lesson.links.get(item.id));
  }else if(tab==='kanji'){
    add('h4',level+'  ·  '+item.strokes+' nét');
    const top=add('div',null,'character');
    add('b',item.char,null,top).lang='ja';
    const meanings=add('div',null,null,top);
    add('h3',item.meaningVi,null,meanings);
    add('p','Hán Việt · '+item.hanViet,null,meanings);
    for(const [name,readings] of [['Âm On',item.onyomi],['Âm Kun',item.kunyomi]]){
      const row=add('div',null,'readings');
      add('strong',name,null,row);
      add('span',readings.join('、')||'—',null,row).lang='ja';
    }
    chips('Từ có chữ này','words',item.words);
  }else{
    add('h4','Ngữ pháp  ·  '+level);
    add('h3',item.pattern,'pattern').lang='ja';
    add('p',item.structure,'formula');
    add('p',item.explainVi);
    add('h4','Ví dụ trong ngõ');
    for(const ex of item.examples)example(ex);
  }
}
