import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileLesson} from '../src/study/data.js';
import {createSearch,sectionOf} from '../src/study/search.js';

const read=name=>JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url),'utf8'));
const lesson=compileLesson(read('vocab'),read('scene'),read('kanji'),read('grammar'));
const records=Object.fromEntries(['words','kanji','grammar'].map(tab=>[tab,[...lesson[tab].values()]]));
const {find,homophones}=createSearch(records);
const all=find('');
assert.equal(all.length,records.words.length+records.kanji.length+records.grammar.length);
for(const item of all){
  assert.equal(lesson[sectionOf(item)].get(item.id??item.char),item);
}
const rain=lesson.words.get('oj-277a58c9df'),candy=lesson.words.get('oj-5d72771a3c');
assert.equal(rain.spelling,'雨');
assert.equal(candy.spelling,'飴');
assert.ok(!rain.sceneTags.length&&!candy.sceneTags.length);
assert.deepEqual(homophones(rain),[candy]);
assert.deepEqual(homophones(candy),[rain]);
for(const q of ['あめ','アメ','ｱﾒ','ame',' ＡＭＥ ']){
  assert.deepEqual(find(q).slice(0,2).map(w=>w.id).sort(),[rain.id,candy.id].sort(),q);
}
for(const q of ['雨','mưa','MƯA'.normalize('NFD'),'雨がやみました。'])assert.equal(find(q)[0],rain,q);
assert.equal(find('飴')[0],candy);
assert.equal(find('本')[0].spelling,'本');
assert.equal(find('〜本')[0].spelling,'〜本');
assert.equal(find('touky')[0].spelling,'東京');
assert.equal(find('kẹo')[0],candy);
assert.ok(find('keo').slice(0,3).includes(candy));
assert.equal(find('mua')[0].meaningVi,'mua');
assert.ok(find('mua').slice(0,4).includes(rain));
assert.equal(find('雨','kanji')[0],lesson.kanji.get('雨'));
assert.equal(find('あめ','words').every(w=>sectionOf(w)==='words'),true);
assert.equal(find('をください')[0],lesson.grammar.get('please-give'));
assert.equal(find('が','grammar')[0].id,'particle-ga');
assert.equal(find('か','grammar').some(g=>g.id==='particle-ga'),false);
assert.ok(lesson.links.get(find('本')[0].id).includes('identify'));
for(const [key,spelling] of [
  ['điện thoại','電話'],['dien thoai','電話'],['GAKKŌ','学校'],['gakkou','学校'],
  ['jidouhanbaiki','自動販売機'],['jidōhanbaiki','自動販売機'],['jidohanbaiki','自動販売機'],
  ['suupaa','スーパー'],['sūpā','スーパー'],['cà phê','コーヒー'],['ca phe','コーヒー']
])assert.equal(find(key)[0].spelling,spelling,key);
assert.deepEqual(find('zzzzzzzzzz'),[]);
console.log('OK • '+all.length+' dictionary entries • original IDs, homophones, accent ranking, readings and links');
