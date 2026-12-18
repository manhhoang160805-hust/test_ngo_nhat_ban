// The portable packer embeds an exact copy of the JSON documents to keep
// file:// support. Development builds load the editable files directly.
async function readDocument(file) {
  const result = await fetch(new URL('data/'+file, document.baseURI));
  if (!result.ok) throw Error('Không đọc được tệp '+file);
  return result.json();
}

export function compileLesson(records, config, characters=[], patterns=[]) {
  const words = new Map(records.map(w=>[w.id,w]));
  if (words.size!==records.length) throw Error('Mã từ vựng bị trùng.');
  const rules = Object.entries(config.meshes);
  for(const [mesh, tag] of rules) {
    if(!words.has(tag.vocabId)) throw Error('Thiếu dữ liệu của '+mesh);
  }
  // The book's street filter also includes characters and new scenery
  // configured in scene.json, without duplicating tags in the dictionary.
  for(const [mesh,{vocabId}] of rules){
    const w=words.get(vocabId);
    if(!w.sceneTags.includes(mesh))words.set(vocabId,{...w,sceneTags:[...w.sceneTags,mesh]});
  }
  // The most specific name wins, then the longest matching prefix.
  const prefixes=rules.filter(([key])=>key.endsWith('*'))
    .sort((a,b)=>b[0].length-a[0].length);
  function match(name) {
    if (!name) return;
    if (Object.hasOwn(config.meshes,name)) return config.meshes[name];
    return prefixes.find(([key])=>name.startsWith(key.slice(0,-1)))?.[1];
  }
  const kanji=new Map(characters.map(k=>[k.char,k]));
  const grammar=new Map(patterns.map(g=>[g.id,g]));
  const links=new Map();
  for(const g of patterns){
    for(const id of new Set(g.examples.flatMap(e=>e.vocabIds))){
      if(!links.has(id))links.set(id,[]);
      links.get(id).push(g.id);
    }
  }
  return {words, match, kanji, grammar, links};
}

export async function loadLesson() {
  const names=['vocab.json','scene.json','kanji.json','grammar.json','trail.json','dialogues.json','village.json','villageDialogues.json'];
  const embedded=document.getElementById('lesson-data');
  const docs=embedded && JSON.parse(embedded.textContent);
  const files=docs ? names.map(n=>docs[n]) : await Promise.all(names.map(readDocument));
  const lesson=compileLesson(...files);
  for(const [name,id] of Object.entries(files[6].tags)){
    const w=lesson.words.get(id);
    if(!w)throw Error('Thiếu từ cho nội thất '+name);
    lesson.words.set(id,{...w,sceneTags:[...w.sceneTags,name]});
  }
  return {...lesson,trail:files[4],...files[5],village:files[6],townDialogs:files[7]};
}
