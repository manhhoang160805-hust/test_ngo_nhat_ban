// A conversation is a graph. Failures stay on the question unless a
// remediation node is supplied. Conditions belong to a single playthrough.
export function createConversation(script){
  const nodes=new Map(script.nodes.map(n=>[n.id,n]));
  if(!nodes.size||nodes.size!==script.nodes.length)throw Error('Lỗi mã câu thoại '+script.id);
  for(const n of nodes.values()){
    for(const c of n.task?[n.task]:n.choices){
      if(c.next!==null&&!nodes.has(c.next))throw Error('Thiếu lượt thoại '+c.next);
    }
  }
  const flags=new Set();
  let current=script.nodes[0];
  function available(){
    return (current?.choices??[]).filter(c=>
      (c.requires??[]).every(k=>flags.has(k))&&!(c.excludes??[]).some(k=>flags.has(k)));
  }
  function reply(value){
    if(!current)return null;
    const task=current.task;
    const option=task??available().find(c=>c===value);
    if(!option)return null;
    const ok=task?task.objectId===value:option.correct;
    if(ok){
      for(const k of option.set??[])flags.add(k);
      current=nodes.get(option.next)??null;
    }else if(!task&&option.next!==null)current=nodes.get(option.next);
    return {ok,feedback:task&&!ok?task.missVi:option.feedbackVi,option,done:current===null};
  }
  return {get node(){return current;},available,reply};
}
