// The portable packer embeds an exact copy of the JSON documents to keep
// file:// support. Development builds load the editable files directly.
async function readDocument(file) {
  const embedded = document.getElementById('lesson-data');
  if (embedded) return JSON.parse(embedded.textContent)[file];
  const result = await fetch(new URL('data/'+file, document.baseURI));
  if (!result.ok) throw Error('Không đọc được tệp '+file);
  return result.json();
}

export function compileLesson(records, config) {
  const words = new Map(records.map(w=>[w.id,w]));
  if (words.size!==records.length) throw Error('Mã từ vựng bị trùng.');
  const rules = Object.entries(config.meshes);
  for(const [mesh, tag] of rules) {
    if(!words.has(tag.vocabId)) throw Error('Thiếu dữ liệu của '+mesh);
  }
  // The most specific name wins, then the longest matching prefix.
  const prefixes=rules.filter(([key])=>key.endsWith('*'))
    .sort((a,b)=>b[0].length-a[0].length);
  function match(name) {
    if (!name) return;
    if (Object.hasOwn(config.meshes,name)) return config.meshes[name];
    return prefixes.find(([key])=>name.startsWith(key.slice(0,-1)))?.[1];
  }
  return {words, match};
}

export async function loadLesson() {
  const files = await Promise.all(['vocab.json','scene.json'].map(readDocument));
  return compileLesson(...files);
}
