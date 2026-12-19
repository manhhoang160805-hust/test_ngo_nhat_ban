// The lots face north or south. The same transform serves the map,
// character portraits, movement checks, and the door interaction.
export const side=lot=>Math.cos(lot.yaw)>0?1:-1;
export function pose(lot,depth=4.9,height=1.56,pitch=-.08){
  const k=side(lot);
  return [lot.z+k*depth,lot.x,height,k===1?0:Math.PI,pitch];
}
// X is east and negative Z is north. These are centre-line positions in metres.
export const villageStart=[4.4,0,1.57,0,.015];
export const northLane=Object.freeze({
  edge:-25.54, gate:-26.36, bend:-29.7, end:-30.55, south:-28.65,
  halfWidth:.70, shelfZ:-32.36, deck:.19, east:6.70
});
export function nearBook({x,z}){
  return Math.abs(x)<1.16 && z>=northLane.end && z<=northLane.bend+.1;
}
export const mapBounds=Object.freeze({x:-26,z:-41,width:52,height:67});
export function mapPoint(x,z){
  const b=mapBounds;
  return {left:(x-b.x)/b.width*100+'%',top:(z-b.z)/b.height*100+'%'};
}
export function visitHint(visit,state,point){
  if(point&&point.z<northLane.edge){
    if(state==='done')return visit.backVi;
    if(state==='search'&&point.x>1.16)return visit.benchVi;
    if(state==='carry'&&point.z<northLane.end)return visit.talkVi;
  }
  return visit[state+'Vi'];
}
export function doorPoint(lot){
  return {x:lot.x,z:lot.z+side(lot)*3.1};
}
function onNorthLane(lots,x,z){
  const lane=northLane;
  if(z>=lane.end){
    if(Math.abs(x)<=lane.halfWidth)return true;
    return z<=lane.south&&x>=0&&x<=lane.east;
  }
  // The only gap in the northern fence is the narrow path to the front door.
  const house=lots.find(l=>l.spur);
  if(!house||z<=house.z-2.18)return false;
  return Math.abs(x-house.x)<(z>house.z+2.8 ? .7 : .98);
}
export function inside(lots,{x,z}){
  return lots.find(l=>l.open&&Math.abs(z-l.z)<3.2&&Math.abs(x-l.x)<3.25);
}
export function atEntrance(lots,{x,z}){
  return lots.find(l=>l.open&&Math.abs(x-l.x)<1.5&&Math.abs(side(l)*(z-l.z)-4.36)<1.3);
}
// Width allows a body radius at walls. Furniture occupies the two sides
// of the room. Collision is solved axis-by-axis to slide along obstacles.
export function passable(lots,x,z){
  if(z<northLane.edge){
    if(!onNorthLane(lots,x,z))return false;
  }else if(Math.max(Math.abs(x),z)>-northLane.edge)return false;
  for(const lot of lots){
    const dx=Math.abs(x-lot.x),dz=(z-lot.z)*side(lot);
    if(dx>4.28||Math.abs(dz)>4.28)continue;
    if(!lot.open)return false;
    if(dz>3.48&&dx<1.66)return true;
    if(dz>2.8)return dx<.7;
    return dx<.98&&dz> -2.18&&Math.hypot(dx,dz+1.76)>.62;
  }
  return true;
}
export function slide(lots,pos,lastX,lastZ){
  if(!passable(lots,pos.x,lastZ))pos.x=lastX;
  if(!passable(lots,pos.x,pos.z))pos.z=lastZ;
  pos.y=inside(lots,pos)?.open?.04:.008;
}
