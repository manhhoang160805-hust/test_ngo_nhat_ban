// The lots face north or south. The same transform serves the map,
// character portraits, movement checks, and the door interaction.
export const side=lot=>Math.cos(lot.yaw)>0?1:-1;
export function pose(lot,depth=4.9,height=1.56,pitch=-.08){
  const k=side(lot);
  return [lot.z+k*depth,lot.x,height,k===1?0:Math.PI,pitch];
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
  if(Math.max(Math.abs(x),Math.abs(z))>25.54)return false;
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
