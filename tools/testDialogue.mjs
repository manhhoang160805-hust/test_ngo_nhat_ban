import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createConversation} from '../src/dialogue/engine.js';

const read=name=>JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url),'utf8'));
const {residents,dialogs}=read('dialogues');
residents.push(...read('village').lots.filter(l=>l.open).map(l=>l.actor));
dialogs.push(...read('villageDialogues'));
const ids=xs=>new Set(xs.map(x=>x.id));
const people=ids(residents),words=ids(read('vocab')),patterns=ids(read('grammar'));
const trail=read('trail');
assert.equal(people.size,residents.length);
assert.equal(ids(dialogs).size,dialogs.length);
for(const p of residents){
  assert.equal(p.reviewed,false);
  assert.ok(dialogs.some(d=>d.npc===p.id));
}
let paths=0;
function links(entry){
  assert.equal(entry.reviewed,false);
  for(const v of entry.vocabIds)assert.ok(words.has(v),v);
  for(const g of entry.grammarIds)assert.ok(patterns.has(g),g);
}
for(const d of dialogs){
  assert.ok(people.has(d.npc));
  assert.equal(d.reviewed,false);
  const visited=new Set(),used=new Set();
  const queue=[[]];
  while(queue.length){
    const seq=queue.pop();
    assert.ok(seq.length<=d.nodes.length*2,'Vòng lặp không có lối ra');
    const story=createConversation(d);
    for(const input of seq)assert.equal(story.reply(input).ok,true);
    const n=story.node;
    if(!n){
      assert.equal(story.reply(null),null);
      paths++;continue;
    }
    visited.add(n.id);
    links(n);
    assert.ok(n.lineJa&&n.lineVi&&n.lineKana&&n.lineRuby);
    assert.equal(n.lineRuby.replace(/\[[^\]]+\]/gu,''),n.lineJa);
    if(n.task){
      links(n.task);
      assert.ok(trail.views[n.task.view]);
      if(n.task.view==='bench')assert.ok(trail.bench.includes(n.task.objectId));
      const result=story.reply('wrong-object');
      assert.equal(result.ok,false);
      assert.equal(story.node,n);
      assert.ok(result.feedback);
      queue.push([...seq,n.task.objectId]);
    }else{
      const available=story.available();
      assert.ok(available.some(c=>c.correct),'Thiếu lựa chọn đúng '+n.id);
      for(const c of n.choices){
        links(c);
        assert.ok(c.textVi&&c.textJa&&c.feedbackVi);
        assert.equal(c.ruby.replace(/\[[^\]]+\]/gu,''),c.textJa);
        if(!available.includes(c)){assert.equal(story.reply(c),null);continue;}
        used.add(c);
        if(c.correct)queue.push([...seq,c]);
        else if(!c.next){
          assert.equal(story.reply(c).ok,false);
          assert.equal(story.node,n);
        }
      }
    }
  }
  assert.equal(visited.size,d.nodes.length);
  assert.equal(used.size,d.nodes.flatMap(n=>n.choices).length);
}
assert.throws(()=>createConversation({nodes:[]}));
assert.throws(()=>createConversation({nodes:[{id:'a',choices:[{next:'broken'}]}]}));
console.log('OK • '+dialogs.length+' dialogues • '+paths+' complete paths • conditions, object replies, feedback and lesson links');
