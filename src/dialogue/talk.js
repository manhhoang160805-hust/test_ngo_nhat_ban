import {typeset} from '../study/wordPanel.js';
import {createConversation} from './engine.js';
import {shuffle} from '../learning/questions.js';

export function playConversation(script,ui,finish,miss){
  const {lesson,prefs,make,button,screen,content,feedback,view,speech,panel,game}=ui;
  const actor=(ui.zone?.active?ui.zone.residents:lesson.residents).find(p=>p.id===script.npc);
  const story=createConversation(script);
  const face=actor.face??[actor.z,Math.sign(actor.u)*.24,actor.height-.22,-Math.sign(actor.u)*Math.PI/2,-.118];
  const history=[];
  function transcript(){
    const review=make('details','','talk-notes');
    review.append(make('summary','Nghe lại cuộc trò chuyện · '+history.length+' lượt'));
    for(const {node,choice} of history){
      const entry=make('div','','transcript-entry');
      entry.append(button(actor.name+' · '+node.lineJa,()=>speech.say(node.lineKana)),make('p',node.lineVi));
      if(node.task){
        const w=lesson.words.get(node.task.objectId);
        entry.append(button('Bạn chọn · '+w.spelling,()=>speech.say(w.speech??w.kana)),make('p',w.meaningVi));
      }else entry.append(button('Bạn · '+choice.textJa,()=>speech.say(choice.textJa)),make('p',choice.textVi));
      entry.append(notes(node,choice));review.append(entry);
    }
    return review;
  }
  function record(entry){
    for(const id of entry.vocabIds)panel.discover('words',id);
    for(const id of entry.grammarIds)panel.discover('grammar',id);
  }
  function notes(node,option){
    const details=make('details','','talk-notes');
    details.append(make('summary','Xem từ, Kanji và ngữ pháp'));
    const chars=new Set();
    for(const id of new Set([...node.vocabIds,...option.vocabIds])){
      const w=lesson.words.get(id);
      for(const ch of w.spelling)if(lesson.kanji.has(ch))chars.add(ch);
      const b=button(w.spelling+' · '+w.kana+' · '+w.meaningVi,()=>speech.say(w.speech??w.kana));
      b.title='Nghe cách đọc';details.append(b);
    }
    for(const char of chars){
      const k=lesson.kanji.get(char);
      details.append(make('p',char+' · '+k.hanViet+' · '+k.meaningVi));
    }
    for(const id of new Set([...node.grammarIds,...option.grammarIds])){
      const g=lesson.grammar.get(id);
      details.append(make('strong',g.pattern),make('p',g.explainVi));
    }
    details.ontoggle=()=>{if(details.open)for(const char of chars)panel.discover('kanji',char);};
    return details;
  }
  function turn(){
    const n=story.node;
    screen(actor.name,actor.role+' · '+script.title);
    if(script.npc===lesson.village?.visit?.to&&!script.reviewed)
      content.append(make('small','Học liệu chưa hiệu đính','trail-note'));
    const line=make('div','','talk-line');line.lang='ja';
    typeset(line,prefs.ruby?n.lineRuby:n.lineJa);
    const translated=[make('p',n.lineVi,'talk-vi')];
    const controls=make('div','','trail-grid');
    const listen=()=>speech.say(n.lineKana);
    const show=button('Xem bản dịch',()=>{
      const visible=translated[0].hidden;
      for(const target of translated)target.hidden=!visible;
      show.setAttribute('aria-pressed',String(visible));
      show.textContent=visible?'Ẩn bản dịch':'Xem bản dịch';
    });
    show.setAttribute('aria-pressed','false');
    controls.append(button('Nghe lại',listen),show);
    content.append(line,translated[0],controls);
    if(n.goalVi)content.append(make('p',n.goalVi,'trail-note'));
    const answers=make('div','','replies');
    let locked=false;
    function respond(value){
      if(locked)return;
      const result=story.reply(value);
      if(!result)return;
      const {ok,option,feedback:message,done}=result;
      speech.stop();
      if(n.task&&n.task.view==='bench')game.answer('listen:'+n.task.objectId,ok);
      feedback.replaceChildren(make('p',message));
      feedback.className=ok?'right':'wrong';
      if(!ok)miss();
      if(ok||story.node!==n){
        locked=true;view.freeze();
        for(const b of answers.querySelectorAll('button'))b.disabled=true;
        if(ok){record(n);record(option);history.push({node:n,choice:option});}
        if(ok)feedback.append(notes(n,option));
        const next=button(done?'Kết thúc cuộc trò chuyện':'Lượt tiếp theo →',done?()=>finish(transcript()):turn,'primary');
        feedback.append(next);
        next.focus({preventScroll:true});
      }
      feedback.scrollIntoView({block:'nearest'});
    }
    if(n.task){
      content.append(make('p','Chạm trực tiếp vào vật hoặc chọn số trên vật.','talk-action'));
      view.show(n.task.view,n.task.objectId,respond);
    }else{
      for(const c of shuffle(story.available())){
        const b=button('',()=>{
          b.classList.add(c.correct?'correct':'miss');
          respond(c);
        });
        const ja=make('span');ja.lang='ja';
        typeset(ja,prefs.ruby?c.ruby:c.textJa);
        const vi=make('small',c.textVi);
        translated.push(vi);b.append(ja,vi);answers.append(b);
      }
      content.append(answers);
      if(n.view)view.show(n.view,n.focusId);
      else view.show('resident',null,null,face);
    }
    for(const target of translated)target.hidden=true;
    listen();
  }
  turn();
}
