export function shuffle(list,random=Math.random){
  const a=[...list];
  for(let i=a.length-1;i>0;i--){
    const j=Math.floor(random()*(i+1));
    [a[i],a[j]]=[a[j],a[i]];
  }
  return a;
}

export function questionBank(lesson,trail){
  const words=[...lesson.words.values()].filter(w=>w.jlpt==='N5');
  const kanji=[...lesson.kanji.values()].filter(k=>k.jlpt==='N5');
  const decks={
    look:trail.bench,listen:trail.bench,meaning:words.map(w=>w.id),
    reading:words.filter(w=>w.kanji).map(w=>w.id),kanji:kanji.map(k=>k.char),
    fill:trail.fill.map(f=>f.id),phrase:trail.phrases.map(p=>p.id)
  };
  const practice=(mode,count=5)=>shuffle(decks[mode]).slice(0,count).map(id=>mode+':'+id);
  function choices(answer,list){
    const pool=[...new Set(list)].filter(x=>x&&x!==answer);
    return shuffle([answer,...shuffle(pool).slice(0,3)]);
  }
  function get(key){
    const [mode,id]=key.split(':');
    if(mode==='fill'){
      const f=trail.fill.find(t=>t.id===id);
      if(!f)return;
      const g=lesson.grammar.get(f.grammarId),e=g.examples[f.example];
      return {mode,id,title:'Điền trợ từ',ja:f.question,hint:e.vi,answer:f.answer,
        options:choices(f.answer,f.others),explanation:e.ja+' · '+g.explainVi,
        speech:e.ja,record:['grammar',g.id]};
    }
    if(mode==='phrase'){
      const p=trail.phrases.find(t=>t.id===id);
      if(!p)return;
      return {mode,id,title:'Chọn câu phù hợp',hint:p.vi,answer:p.choices[p.answer],
        options:shuffle(p.choices),explanation:p.explainVi,speech:p.choices[p.answer],
        record:['grammar',p.grammarId],view:p.view};
    }
    if(mode==='kanji'){
      const k=lesson.kanji.get(id);
      if(!k)return;
      const example=lesson.words.get(k.words[0]);
      return {mode,id,title:'Chữ này nghĩa là gì?',ja:id,answer:k.meaningVi,
        options:choices(k.meaningVi,kanji.map(x=>x.meaningVi)),
        explanation:k.hanViet+' · '+k.strokes+' nét. '+example.spelling+' ('+example.kana+') · '+example.meaningVi,
        speech:example.kana,record:['kanji',id]};
    }
    const w=lesson.words.get(id);
    if(!w)return;
    const base={mode,id,record:['words',id],speech:w.speech??w.kana,
      explanation:w.spelling+'  ·  '+w.kana+'  ·  '+w.meaningVi+'\n'+w.example.ja+' '+w.example.vi};
    if(mode==='listen'||mode==='locate')return {...base,answer:id,object:true,
      view:mode==='listen'?'bench':id,title:mode==='listen'?'Nghe rồi chọn vật':'Chạm vào '+w.meaningVi,
      hint:mode==='listen'?'Chọn một vật trên ghế. Nếu máy thiếu giọng đọc, dùng gợi ý.':'Chọn trực tiếp trong khung cảnh.'};
    if(mode==='look')return {...base,view:'bench',title:'Vật trong vòng tròn đọc thế nào?',
      answer:w.kana,options:choices(w.kana,trail.bench.map(i=>lesson.words.get(i).kana))};
    if(mode==='meaning'||mode==='reading'){
      const read=mode==='reading',field=read?'kana':'meaningVi';
      return {...base,ja:w.spelling,title:read?'Chọn cách đọc':'Chọn nghĩa tiếng Việt',
        answer:w[field],options:choices(w[field],words.filter(x=>x.spelling!==w.spelling).map(x=>x[field]))};
    }
  }
  return {get,practice,decks};
}
