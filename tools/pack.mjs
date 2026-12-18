// Build a portable file from the static ES module graph. Only Node built-ins.
// All module URLs are created from local text, even when opened via file://.
import { readFileSync, writeFileSync } from 'node:fs';
import { posix as path } from 'node:path';

const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8');
const modules = new Map();
const entry = 'src/main.js';
const re = /(\bfrom\s*|\bimport\s+)(['"])(three(?:\/addons\/[^'"]+)?|\.{1,2}\/[^'"\n]*?\.js)\2/g;

function resolve(file, id) {
  if (id === 'three') return 'vendor/three/build/three.module.js';
  if (id.startsWith('three/addons/')) return id.replace('three/addons/','vendor/three/examples/jsm/');
  return path.join(path.dirname(file),id);
}
function visit(file) {
  if (modules.has(file)) return;
  if (!file.startsWith('src/') && !file.startsWith('vendor/three/')) throw Error('Unexpected module ' + file);
  modules.set(file,'');
  const code = read(file).replace(re,(_,keyword,quote,specifier)=>{
    const dep = resolve(file,specifier);
    visit(dep);
    return keyword+quote+'roji/'+dep+quote;
  });
  modules.set(file,code);
}
visit(entry);

const payload = JSON.stringify(Object.fromEntries(modules)).replaceAll('<','\\u003C');
const boot = `<script>
(() => {
  const sources = ${payload};
  const imports = {};
  for (const [file, code] of Object.entries(sources)) {
    const blob = new Blob([code],{type:'text/javascript'});
    imports['roji/'+file] = URL.createObjectURL(blob);
  }
  const map = document.createElement('script');
  map.type = 'importmap';
  map.textContent = JSON.stringify({imports});
  document.head.appendChild(map);
  const start = document.createElement('script');
  start.type = 'module';
  start.textContent = 'import "roji/${entry}"';
  start.onerror = () => document.getElementById('loading-status').textContent = 'Hãy mở bằng trình duyệt hỗ trợ WebGL 2 và import maps.';
  document.body.appendChild(start);
})();
</script>`;
const docs = ['vocab.json','scene.json','kanji.json','grammar.json','trail.json','dialogues.json','village.json','villageDialogues.json'];
const lessons = JSON.stringify(Object.fromEntries(docs.map(file=>[file, JSON.parse(read('data/'+file))]))).replaceAll('<','\\u003C');
const html = read('index.html')
  .replace(/^[ \t]*<script type="importmap">[\s\S]*?<\/script>\r?\n/m, '')
  .replace('<link rel="stylesheet" href="./styles.css">',()=>'<style>\n'+read('styles.css')+'\n</style>')
  .replace('<link rel="stylesheet" href="./src/study/reading.css">',()=>'<style>\n'+read('src/study/reading.css')+'\n</style>')
  .replace('<link rel="stylesheet" href="./src/study/book.css">',()=>'<style>\n'+read('src/study/book.css')+'\n</style>')
  .replace('<link rel="stylesheet" href="./src/learning/journey.css">',()=>'<style>\n'+read('src/learning/journey.css')+'\n</style>')
  .replace('<link rel="stylesheet" href="./src/village/village.css">',()=>'<style>\n'+read('src/village/village.css')+'\n</style>')
  .replace('<script type="module" src="./src/main.js"></script>',()=>'<script id="lesson-data" type="application/json">'+lessons+'</script>\n'+boot)
  .replace('</head>',()=>'<!-- Three.js\n'+read('vendor/three/LICENSE')+'-->\n</head>');
if (/<script[^>]+src=|<link[^>]+stylesheet/.test(html)) throw Error('Unbundled dependency');
const destination = new URL('AfterRain.html',root);
writeFileSync(destination,html);
console.log('AfterRain.html • '+modules.size+' modules • '+Buffer.byteLength(html)+' bytes');
