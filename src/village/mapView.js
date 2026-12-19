import {mapBounds,mapPoint,doorPoint,northLane,villageStart} from './plan.js';

// The grid is a projection of world coordinates. The new house is deliberately
// a landmark, never a fast-travel button. Existing shop shortcuts stay intact.
export function villageMap({lots,player,here,state,go,node,button}){
  const grid=node('div','','village-grid'),lane=northLane;
  const home=lots.find(lot=>lot.spur);
  const overlay=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const {x,z,width,height}=mapBounds;
  overlay.setAttribute('viewBox',[x,z,width,height].join(' '));
  overlay.setAttribute('preserveAspectRatio','none');
  overlay.setAttribute('aria-hidden','true');
  function line(d,color,width,dash){
    const path=document.createElementNS(overlay.namespaceURI,'path');
    for(const [k,v] of Object.entries({d,stroke:color,'stroke-width':width,fill:'none','stroke-linejoin':'round'}))
      path.setAttribute(k,v);
    if(dash)path.setAttribute('stroke-dasharray',dash);
    overlay.append(path);
  }
  for(const k of [-24,-12,0,12,24])line('M'+k+' -24 V24 M-24 '+k+' H24','#425461',2.9);
  const path='M0 '+villageStart[0]+' V'+lane.bend+' H'+home.x+' V'+doorPoint(home).z;
  line(path,'#546d72',2);
  line(path,'#ffe2a4',.29,'.72 .49');
  for(const d of [-1,1])line('M'+d*1.1+' '+lane.gate+' h'+d*1.5,'#ff7558',.8);
  grid.append(overlay);
  function mark(e,x,z){
    Object.assign(e.style,mapPoint(x,z));
    grid.append(e);
  }
  mark(node('small','↑ BẮC','map-north'),-20,-35);
  mark(node('small',state==='search'?'Ghế · Sách đỏ':'Ghế dưới mái','map-bench'),-9.9,lane.shelfZ);
  mark(node('b','','map-seat'),0,lane.shelfZ);
  for(const lot of lots){
    if(!lot.open){
      mark(node('span',lot.kind==='garden'?'Vườn cây':'Nhà dân','parcel '+lot.kind),lot.x,lot.z);
      continue;
    }
    const dest=lot.spur?node('span','','parcel on-foot'):button('',()=>go(lot),'parcel');
    if(lot.id===here)dest.classList.add('here');
    const ja=node('strong',lot.labelJa);ja.lang='ja';
    dest.append(ja,node('span',lot.title));
    dest.title=(lot.spur?'Đi bộ qua cổng đèn đỏ':'Đến cửa')+' · '+lot.title+' · '+lot.actor.name;
    mark(dest,lot.x,lot.z);
    const door=doorPoint(lot);
    mark(node('b','','map-door'),door.x,door.z);
  }
  if(player){
    const pin=node('i');
    pin.title='Bạn đang ở đây';
    pin.style.transform='translate(-50%,-50%) rotate('+(-player.yaw)+'rad)';
    mark(pin,player.u,player.z);
  }else mark(node('b','','map-start'),villageStart[1],villageStart[0]);
  return grid;
}
