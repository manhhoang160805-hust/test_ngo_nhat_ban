import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileLesson} from '../src/study/data.js';
import {createProgress,grade,dueKeys,intervals} from '../src/learning/progress.js';
import {questionBank} from '../src/learning/questions.js';

const read=name=>JSON.parse(readFileSync(new URL('../data/'+name+'.json',import.meta.url),'utf8'));
const lesson=compileLesson(...['vocab','scene','kanji','grammar'].map(read));
const trail=read('trail'),bank=questionBank(lesson,trail);
const {dialogs}=read('dialogues');
const [first,second]=trail.stages;
const cards={a:grade(null,true,100),b:grade(null,false,100)};
assert.equal(cards.b.due,300100);
assert.equal(cards.a.due,86400100);
assert.deepEqual(dueKeys(cards,300099),[]);
assert.deepEqual(dueKeys(cards,300100),['b']);
assert.deepEqual(dueKeys(cards,86400100),['b','a']);
assert.equal(grade(cards.b,true,200),cards.b);
let item=cards.b;
for(let box=1;box<=8;box++){
  const now=item.due;
  item=grade(item,true,now);
  assert.equal(item.box,Math.min(box,5));
  assert.equal(item.due-now,intervals[item.box]);
}
assert.equal(grade(item,false,item.due).box,0);
assert.equal(grade(item,false,item.due).misses,2);

let saved;
const store={getItem:()=>saved??null,setItem:(k,v)=>{saved=v;}};
let progress=createProgress(trail,store);
assert.equal(progress.next(),first);
assert.equal(progress.advance(second,0),false);
for(const id of trail.bench){
  assert.ok(lesson.words.has(id));
  assert.equal(progress.discover(id),true);
  assert.equal(progress.discover(id),false);
}
assert.equal(progress.xp,first.xp);
assert.equal(progress.next(),second);
assert.equal(progress.advance(second,0),true);
assert.equal(progress.advance(second,0),false);
progress.answer(second.steps[0],false,1);
progress=createProgress(trail,store);
assert.equal(progress.steps[second.id],1);
assert.equal(progress.seen.size,trail.collectCount);
assert.deepEqual(dueKeys(progress.cards,300001),[second.steps[0]]);
for(const stage of trail.stages){
  assert.equal(stage.reviewed,false);
  assert.ok(stage.steps.length>0);
  for(const [i,key] of stage.steps.entries()){
    if(key.startsWith('talk:'))assert.ok(dialogs.find(d=>d.id===key.slice(5)),key);
    else if(key!=='collect')assert.ok(bank.get(key),key);
    if(progress.steps[stage.id]===i)assert.equal(progress.advance(stage,i),true);
  }
  assert.equal(progress.done(stage),true);
  assert.equal(progress.advance(stage,0),false);
}
assert.equal(progress.next(),undefined);
assert.equal(progress.xp,trail.stages.reduce((a,s)=>a+s.xp,0));
assert.ok(createProgress(trail,null).temporary);
for(const task of [...trail.fill,...trail.phrases]){
  assert.equal(task.reviewed,false);
  assert.ok(lesson.grammar.has(task.grammarId));
}
for(const f of trail.fill){
  const example=lesson.grammar.get(f.grammarId).examples[f.example];
  assert.equal(f.question.replace('（　）',f.answer),example.ja,f.id);
}
for(const [mode,ids] of Object.entries(bank.decks)){
  assert.equal(new Set(ids).size,ids.length);
  for(const id of ids){
    const q=bank.get(mode+':'+id);
    assert.ok(q.answer&&q.speech&&q.explanation,mode+':'+id);
    assert.ok(lesson[q.record[0]].has(q.record[1]));
    if(q.options){
      assert.ok(q.options.includes(q.answer)&&q.options.length>=3);
      assert.equal(new Set(q.options).size,q.options.length);
    }
  }
}
console.log('OK • Leitner intervals, save and resume, stage locks, rewards and all practice decks');
