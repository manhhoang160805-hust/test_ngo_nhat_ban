import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const POST=0, BEAM=1, LIME=2, TILE=3, PAPER=4, LAMP=5,
      MAT=6, WALL=7, BOARD=8, CLOTH=9, METAL=10, SHADE=11;
const halfPi = Math.PI / 2;

// One atlas for all the buildings. The second texture packs relief (R) and
// roughness (G). A third bakes local light into paper, plaster and flooring.
function finishes(applyGI) {
  const size=192, width=size*4, height=size*3;
  const bytes=()=>new Uint8Array(width*height*4);
  const diffuse=bytes(), surface=bytes(), emission=bytes();
  const {sin,cos,PI}=Math;
  const byte=x=>Math.min(255,Math.max(0,Math.round(x)));
  let seed=719;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)-.5;
  for(let t=0;t<12;t++) for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const i=4*((Math.floor(t/4)*size+y)*width+t%4*size+x);
    const u=x/size, v=y/size, n=rand();
    const wash=sin(13*u+cos(8*v))*cos(15*v)+.6*sin(31*u+v*9);
    const pool=Math.max(0,1-2*((u-.5)**2+(v-.55)**2));
    let a=232, r=194, glow=0;
    switch(t) {
      case POST: case BEAM: case BOARD: {
        const p=t===BEAM?v:u, q=t===BEAM?u:v;
        const grain=94*p+1.35*sin(9*q+17*p)+.38*sin(q*26-18*p);
        a=210+17*sin(grain)+10*sin(3.1*grain)+9*wash+20*n;
        // Oiled rails catch a soft reflection along the grain.
        r=161-14*sin(grain)+7*wash+14*n;
        if(t===BOARD) { glow=17+6*sin(PI*u)+.07*(a-210); r=134; }
        break;
      }
      case LIME: case WALL:
        a=215+8*wash+29*n+9*sin(u*67)*cos(v*37)-24*(1-v)**5-42*v**7;
        r=224+14*n+8*wash-18*(1-v)**5;
        if(t===WALL) glow=6+23*pool*pool;
        break;
      case TILE: {
        const ridge=cos(v*PI*48), lap=(u*14)%1;
        a=196+28*ridge-42*(lap<.1||lap>.94)+26*n+8*wash;
        // Water gathers in the channel, while exposed seams dry first.
        r=77+19*ridge+11*wash+12*n+46*(lap<.1||lap>.94);
        break;
      }
      case PAPER: glow=32+83*pool*pool+7*wash+7*n; break;
      case LAMP: glow=146+88*sin(v*PI)+14*n; break;
      case MAT:
        a=219+19*cos(v*PI*146)+9*sin(54*u)+14*n;
        glow=16+7*pool; break;
      case CLOTH: a=211+14*wash+30*n+18*sin(30*u); break;
      case METAL: a=235+14*n; r=84; break;
      case SHADE: glow=13+24*pool; break;
    }
    diffuse[i]=diffuse[i+1]=diffuse[i+2]=byte(a);
    surface[i]=byte(a); surface[i+1]=byte(r);
    emission[i]=byte(glow); emission[i+1]=byte(glow*.52);
    emission[i+2]=byte(glow*(t===LAMP ? .16 : .24));
    diffuse[i+3]=surface[i+3]=emission[i+3]=255;
  }
  function map(data) {
    const m=new T.DataTexture(data,width,height);
    m.magFilter=T.LinearFilter;
    m.minFilter=T.LinearMipmapLinearFilter;
    m.generateMipmaps=true;
    m.anisotropy=4;
    m.needsUpdate=true;
    return m;
  }
  const detail=map(surface);
  const material=new T.MeshStandardMaterial({
    vertexColors:true, map:map(diffuse), roughnessMap:detail, bumpMap:detail,
    bumpScale:.022, emissive:0xffffff, emissiveMap:map(emission), emissiveIntensity:2.9
  });
  applyGI?.(material,{canyonAO:.46,grimeStrength:.28});
  return material;
}

function sign(label,accent) {
  const canvas=document.createElement('canvas');
  canvas.width=768; canvas.height=144;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#f7deb0';
  ctx.fillRect(0,0,768,144);
  ctx.strokeStyle='#'+accent.toString(16).padStart(6,'0');
  ctx.lineWidth=5;
  ctx.strokeRect(8,8,752,128);
  ctx.fillStyle='#291e19';
  ctx.font='bold 99px "Yu Mincho","Hiragino Mincho ProN","Noto Serif CJK JP",serif';
  ctx.textBaseline='middle'; ctx.textAlign='center';
  ctx.fillText(label,384,76,650);
  for(const x of [34,734]) for(const y of [32,112]) {
    ctx.beginPath(); ctx.arc(x,y,5,0,2*Math.PI); ctx.fill();
  }
  const map=new T.CanvasTexture(canvas);
  map.colorSpace=T.SRGBColorSpace;
  map.anisotropy=4;
  const plaque=new T.Mesh(new T.PlaneGeometry(2.45,.46),new T.MeshBasicMaterial({map}));
  plaque.name='VillageSign';
  plaque.position.set(0,2.84,3.985);
  return plaque;
}

export function buildHouses(group,lots,applyGI) {
  const material=finishes(applyGI);
  for(const lot of lots) {
    const house=new T.Group();
    house.name='house-'+lot.id;
    house.position.set(lot.x,0,lot.z);
    house.rotation.y=lot.yaw;
    group.add(house);
    const {open,kind}=lot;
    const shop=!['home','closed','inn','readingRoom'].includes(kind);
    let seed=31;
    for(const ch of String(lot.id)) seed=(Math.imul(seed,31)+ch.charCodeAt(0))>>>0;
    seed=Math.imul(seed^(seed>>>16),0x45d9f3b)>>>0;
    seed=(seed^(seed>>>16))>>>0;
    const pick=(list,div=1)=>list[Math.floor(seed/div)%list.length];
    const tall=kind==='inn'||kind==='school'||seed%3!==0;
    const h=tall?pick([5.36,5.62,5.86],5):3.54;
    const wood=pick([0x55352a,0x694437,0x523326,0x46302a,0x885634],3);
    const pale=pick([0xe3d9bf,0xa2aca4,0xd9be96,0xb9b6ac,0xc3b091],13);
    const tile=pick([0x3e4b5b,0x4e585c,0x535260,0x394550,0x64493f],7);
    const accent=({grocer:0x466344,cafe:0x723c30,bookshop:0x344c73,clinic:0x478f90,
      school:0x415563,bakery:0xb56337,florist:0x8c4755,inn:0x2e394c,workshop:0x804327})[kind]||0x4e554c;
    const dark=0x302628, iron=0x44494b;
    const parts=[];
    // The optional inner face index changes only the room-facing plaster.
    function add(geo,tint,t,x,y,z,inner=-1) {
      const uv=geo.attributes.uv, c=new T.Color(tint);
      const color=new Float32Array(3*uv.count);
      for(let i=0;i<uv.count;i++) {
        const inside=(i>>2)===inner, finish=inside?WALL:t;
        const u=.03+.94*uv.getX(i), v=.03+.94*uv.getY(i);
        uv.setXY(i,((finish%4)+u)/4,(Math.floor(finish/4)+v)/3);
        c.toArray(color,3*i);
      }
      geo.setAttribute('color',new T.BufferAttribute(color,3));
      parts.push(geo.translate(x,y,z));
    }
    function box(c,t,x,y,z,w,b,d,inner=-1) {
      add(new T.BoxGeometry(w,b,d),c,t,x,y,z,inner);
    }
    function pole(c,t,x,y,z,r,b,rib=false) {
      add(new T.CylinderGeometry(r,r,b,rib?14:10,1,rib),c,t,x,y,z);
    }

    // The central opening is 1.9 x 2.32 metres above the finished floor.
    box(pale,LIME,0,1.45,-3.08,6.5,2.9,.14,open?4:-1);
    for(const s of [-1,1]) {
      box(pale,LIME,3.18*s,1.45,0,.14,2.9,6.02,open?(s===1?1:0):-1);
      box(pale,LIME,2.1*s,1.45,3.08,2.3,2.9,.14,open?5:-1);
      box(wood,POST,1.02*s,1.46,3.11,.14,2.92,.26);
      box(wood,BEAM,2.12*s,.29,3.16,2.1,.58,.05);
      for(const k of [-1,1]) box(wood,POST,3.19*s,h/2,3.09*k,.2,h,.21);
      for(const y of [.34,2.78]) box(wood,BEAM,3.25*s,y,0,.09,.15,6.26);
      box(wood,BEAM,0,2.84,3.15*s,6.64,.2,.16);
    }
    box(wood,BEAM,0,2.63,3.1,1.9,.54,.24);
    box(pale,LIME,0,(h+2.9)/2,0,6.5,h-2.9,6.3);

    if(open) {
      const mats=kind==='home'||kind==='inn';
      box(dark,BEAM,0,.004,0,6.32,.04,6.3);
      const nx=mats?6:24, nz=mats?3:1;
      for(let i=0;i<nx;i++) for(let j=0;j<nz;j++) {
        const w=6.24/nx, d=6.04/nz;
        const c=mats?0xd2be8d:pick([0xba8655,0xb6855f,0xa4704b],i+1);
        box(c,mats?MAT:BOARD,w*(i+.5-nx/2),.032,d*(j+.5-nz/2),w-(mats ? .034 : .005),.016,d-.009);
      }
      box(wood,BEAM,0,.03,3.084,1.9,.02,.136);
      box(0xd9bb92,WALL,0,2.875,0,6.22,.05,6.02);
      for(const s of [-1,1]) {
        box(wood,BEAM,s*3.1,.14,0,.06,.2,6);
        box(wood,BEAM,0,2.79,s*1.42,6.22,.12,.13);
        box(wood,POST,3.08*s,1.46,-2.98,.1,2.82,.1);
        box(wood,BEAM,0,s>0 ? .14 : 2.68,-3,6.22,.14,.08);
        box(wood,BEAM,0,2.705,s*1.42,1.12,.07,.7);
        box(0xffdaa0,LAMP,0,2.63,s*1.42,1.03,.09,.61);
      }
    } else {
      box(wood,POST,0,1.2,3.09,1.9,2.4,.12);
      for(let i=-6;i<=6;i++) box(dark,POST,i*.14,1.2,3.17,.034,2.38,.05);
    }

    // Shoji frames stand proud of the walls. A small transform keeps the
    // same joinery on the front, rear and both return walls.
    function windowBay(x,y,z,angle,w,b,lit,slats) {
      const p=parts.length;
      box(lit?0xf5cd92:0x817675,lit?PAPER:SHADE,0,0,.02,w,b,.045);
      for(const s of [-1,1]) {
        box(wood,POST,s*w/2,0,.052,.086,b,.096);
        box(wood,BEAM,0,s*b/2,.069,w+.16,.094,.16);
      }
      const n=slats?12:6;
      for(let i=1;i<n;i++) box(i===n/2?wood:dark,POST,w*(i/n-.5),0,.067,i===n/2 ? .065 : .026,b,.052);
      for(let j=1;j<4;j++) box(wood,BEAM,0,b*(j/4-.5),.062,w,.035,.05);
      for(let i=p;i<parts.length;i++) parts[i].rotateY(angle).translate(x,y,z);
    }
    for(const s of [-1,1]) {
      windowBay(2.12*s,1.47,3.15,0,1.76,1.49,open||seed%5!==0,!shop);
      if(open) windowBay(2.12*s,1.47,3.01,Math.PI,1.76,1.49,true,false);
      windowBay(3.25*s,1.57,-.86,s*halfPi,1.88,1.03,s>0,false);
      if(open) windowBay(3.11*s,1.57,-.86,-s*halfPi,1.88,1.03,true,false);
      if(tall) {
        windowBay(1.49*s,4.18,3.15,0,2.23,1.39,(s>0)!==(seed%2===1),false);
        windowBay(3.25*s,4.18,.67,s*halfPi,1.97,1.08,seed%4===1,false);
        if((seed%4===1&&s>0)||seed%4===2) {
          const drop=pick([.47,.69,.85],3);
          box(0x94673e,BEAM,s*1.49,4.91-drop/2,3.33,2.34,drop,.05);
          for(const k of [-1,1]) box(dark,POST,s*1.49+.79*k,4.91-drop/2,3.36,.038,drop,.02);
          box(wood,BEAM,s*1.49,4.91-drop,3.334,2.39,.075,.086);
        }
        box(wood,POST,3.26*s,4.06,1.96,.1,2.28,.16);
        box(wood,POST,2.91*s,4.06,3.16,.16,2.28,.1);
      }
    }
    windowBay(0,1.64,-3.15,Math.PI,2.19,.91,open,false);
    if(tall) {
      box(wood,POST,0,4.06,3.17,.14,2.28,.12);
      box(wood,BEAM,0,5.06,3.17,6.62,.14,.14);
      if(kind==='inn'||seed%2) {
        box(wood,BEAM,0,3.17,3.5,5.82,.14,.78);
        for(const y of [3.28,3.94]) box(dark,BEAM,0,y,3.82,5.83,.09,.09);
        for(let i=-14;i<=14;i++) box(wood,POST,.2*i,3.6,3.82,i%7 ? .042 : .092,.67,.058);
        for(const s of [-1,1]) box(dark,BEAM,2.8*s,3.94,3.5,.1,.09,.66);
      }
    }

    // Cantilevered canopy, valances and ribbed paper lanterns.
    const awning=shop&&kind!=='bookshop'&&kind!=='workshop';
    add(new T.BoxGeometry(6.94,.116,.87).rotateX(.31),awning?accent:tile,awning?CLOTH:TILE,0,2.85,3.52);
    box(wood,BEAM,0,2.65,3.87,6.97,.12,.105);
    for(let i=-5;i<=5;i++) {
      add(new T.BoxGeometry(.075,.092,.79).rotateX(.31),wood,BEAM,i*.63,2.745,3.5);
      if(awning||kind==='inn') {
        const hem=Math.abs(i)<2?2.39:2.23;
        box(accent,CLOTH,i*.63,(2.69+hem)/2,3.887,.607,2.69-hem,.034);
        box(0xe5cf9b,BEAM,i*.63,hem+.046,3.909,.604,.022,.012);
        if(Math.abs(i)===4) {
          add(new T.CylinderGeometry(.126,.126,.012,16).rotateX(halfPi),0xf6dfb4,LIME,i*.63,2.48,3.914);
          add(new T.CylinderGeometry(.099,.099,.014,16).rotateX(halfPi),accent,CLOTH,i*.63,2.48,3.921);
          add(new T.BoxGeometry(.096,.096,.016).rotateZ(Math.PI/4),0xf6dfb4,LIME,i*.63,2.48,3.934);
        }
      }
    }
    if(lot.labelJa) {
      box(dark,BEAM,0,2.84,3.923,2.56,.54,.109);
      house.add(sign(lot.labelJa,accent));
    }
    for(const s of [-1,1]) {
      if(!open && s<0) continue;
      const x=1.3*s, z=3.54;
      pole(iron,METAL,x,2.49,z,.014,.52);
      add(new T.SphereGeometry(1,14,10).scale(.163,.269,.163),shop?0xff7950:0xffcc87,LAMP,x,2.05,z);
      for(let i=-4;i<=4;i++) {
        const r=.165*Math.sqrt(1-(.19*i)**2);
        pole(wood,BEAM,x,2.05+i*.051,z,r,.011,true);
      }
      for(const y of [1.8,2.30]) pole(dark,METAL,x,y,z,.102,.071);
    }

    // Gable prism, lapped ceramic tiles and round ridge covers. Some lots
    // turn the ridge across the street. Rotate the roof assembly together.
    const start=parts.length;
    const turn=seed%5<3, half=turn?3.15:3.25, depth=turn?6.5:6.3;
    const pitch=pick([.37,.42,.49],11), rise=half*pitch, top=h+rise;
    const edge=3.8, length=edge*Math.hypot(1,pitch);
    const roofBase=new T.CylinderGeometry(1,1,depth,3).rotateX(-halfPi);
    add(roofBase.scale(half*2/Math.sqrt(3),rise*2/3,1),pale,LIME,0,h+rise/3,0);
    for(const s of [-1,1]) {
      const a=-s*Math.atan(pitch), gutter=top-edge*pitch;
      add(new T.BoxGeometry(length,.145,7.54).rotateZ(a),tile,TILE,edge*.5*s,(top+gutter)/2+.055,0);
      box(wood,BEAM,0,h,s*depth/2,6.7,.15,.12);
      box(wood,POST,0,h+rise/2,s*depth/2,.14,rise,.13);
      for(const k of [-1,1]) {
        add(new T.BoxGeometry(length,.13,.086).rotateZ(a),wood,BEAM,edge*.5*s,(top+gutter)/2-.074,k*3.756);
      }
      // Concave tiles and stronger roll caps catch the last skylight.
      for(let i=-11;i<=11;i++) {
        const roll=new T.CylinderGeometry(.053,.053,length,6).rotateZ(a+halfPi);
        add(roll,tile,METAL,edge*.5*s,(top+gutter)/2+.14,i*.32);
      }
      box(iron,METAL,3.81*s,gutter-.063,0,.155,.135,7.56);
      const pipe=s*(half+.115);
      pole(iron,METAL,pipe,gutter/2-.03,-3.045,.052,gutter-.06);
      box(iron,METAL,(pipe+3.81*s)/2,gutter-.09,-3.045,3.83-Math.abs(pipe),.103,.103);
      for(const y of [.46,2.27]) box(dark,METAL,pipe,y,-3.045,.25,.056,.13);
    }
    box(tile,TILE,0,top+.134,0,.32,.18,7.68);
    add(new T.CylinderGeometry(.117,.117,7.78,10).rotateX(halfPi),tile,METAL,0,top+.265,0);
    if(turn) for(let i=start;i<parts.length;i++) parts[i].rotateY(halfPi);
    const building=new T.Mesh(mergeGeometries(parts,false),material);
    building.receiveShadow=true;
    house.add(building);
    for(const part of parts) part.dispose();
  }
}
