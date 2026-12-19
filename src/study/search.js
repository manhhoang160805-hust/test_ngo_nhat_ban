// Preserve Japanese dakuten. Only remove Latin combining marks when folding.
function normalize(value){
  return value.normalize('NFKC').toLowerCase()
    .replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96))
    .replace(/[\s'’\-]/g,'').replaceAll('~','〜');
}
const fold=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replaceAll('đ','d').replaceAll('〜','').normalize('NFC');
// Mixed source conventions for long vowels. Apply this alias only to rōmaji.
const short=s=>s.replace(/ou|oo|uu|aa|ee|ii/g,pair=>pair[0]);

export function sectionOf(item){
  return item.spelling?'words':item.char?'kanji':'grammar';
}

function indexEntry(item){
  const fields=[];
  function add(value,weight,latin=false){
    if(!value)return;
    const raw=normalize(value), plain=fold(raw);
    fields.push({raw,plain,alias:latin?short(plain):null,weight});
  }
  add(item.spelling??item.char??item.pattern,item.char?1:0);
  add(item.kana,0);
  add(item.romaji,0,true);
  for(const reading of [...(item.onyomi??[]),...(item.kunyomi??[])])add(reading,2);
  for(const gloss of [item.meaningVi,item.hanViet,item.meaningEn]){
    if(!gloss)continue;
    add(gloss,1);
    for(const part of gloss.split(/[,;/]/))if(part!==gloss)add(part,1);
  }
  add(item.structure,3);
  add(item.explainVi,3);
  const examples=item.example?[item.example]:item.examples??[];
  const sentences=examples.flatMap(e=>[e.ja,e.kana,e.vi]).map(s=>fold(normalize(s)));
  return {item,fields,sentences};
}

function score(row,q){
  let best=Infinity;
  for(const {raw,plain,alias,weight} of row.fields){
    // Exact, prefix and substring matches occupy disjoint ranges. Within each
    // range prefer original accents, then folded forms and long-vowel aliases.
    const pos=plain.indexOf(q.plain);
    if(pos!==-1){
      const group=plain===q.plain?0:pos===0?16:32;
      const literal=group===0?raw===q.raw:raw.includes(q.raw);
      best=Math.min(best,group+weight+(literal?0:4));
    }
    if(alias&&q.short.length>=2&&alias.includes(q.short)){
      best=Math.min(best,alias===q.short?8:alias.startsWith(q.short)?24:40);
    }
  }
  return best;
}

export function createSearch(records){
  let index;
  const readings=new Map();
  for(const word of records.words){
    const key=normalize(word.kana);
    if(!readings.has(key))readings.set(key,[]);
    readings.get(key).push(word);
  }
  const all=[...records.words,...records.kanji,...records.grammar];
  function find(query,section='lookup'){
    const raw=normalize(query), plain=fold(raw);
    if(!plain)return query.trim()?[]:section==='lookup'?all:records[section];
    index??=all.map(indexEntry);
    const q={raw,plain,short:short(plain)},hits=[];
    for(const row of index){
      if(section!=='lookup'&&sectionOf(row.item)!==section)continue;
      const rank=score(row,q);
      if(Number.isFinite(rank))hits.push({item:row.item,rank});
    }
    // Sentences are a fallback, so a short gloss never floods the results
    // with unrelated headwords whose examples happen to contain it.
    if(!hits.length&&plain.length>=3){
      return index.filter(row=>(section==='lookup'||sectionOf(row.item)===section)
        &&row.sentences.some(s=>s.includes(plain))).map(row=>row.item);
    }
    return hits.sort((a,b)=>a.rank-b.rank).map(hit=>hit.item);
  }
  // Return original records, never key a result or a saved entry by its reading.
  function homophones(word){
    return readings.get(normalize(word.kana)).filter(w=>w.id!==word.id);
  }
  return {find,homophones};
}
