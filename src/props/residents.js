import * as T from 'three';
import {alleyToWorld,getLotYaw,getRoadHeight} from '../core/alleyCurve.js';
import {figureParts} from './figureParts.js';

const ink=0x292436,cream=0xffefce,copper=0xd99c54;
const palette={
  scarf:[0xb65a3d,0xffd28b,0x422532,0xffcaa0,0x303044],
  camera:[0x436976,0xa8cbba,0x231e2e,0xe9ae85,0x343958],
  apron:[0xf4dec4,0x315370,0x503535,0xf8bf93,0x342a38]
};
function portrait(p,style){
  const {oval,tube,ring,profile}=p;
  const [,accent,hair,skin]=palette[style];
  const glasses=style==='camera',bob=style==='scarf';
  profile(skin,0,0,0,[[0,-.163],[.06,-.153],[.116,-.11],[.144,-.055],[.15,.04],[.138,.091],[.081,.134],[0,.145]],.92);
  oval(hair,0,.033,-.048,.17,.177,.152);
  if(bob)oval(hair,0,-.066,-.075,.171,.157,.121);
  if(style==='apron'){
    oval(hair,.072,.153,-.111,.083,.084,.087);
    oval(accent,.073,.125,-.089,.085,.028,.071,-.2);
  }
  for(const s of [-1,1]){
    oval(skin,.14*s,-.037,-.007,.027,.038,.024);
    if(!glasses)oval(copper,.155*s,-.078,.002,.01,.014,.011);
    oval(hair,.133*s,bob?-.017:.038,.017,bob?.033:.026,bob?.142:.092,.075,.11*s);
    oval(0xf0957d,.091*s,-.069,.097,.025,.009,.006,0,0,.62*s);
    oval(ink,.058*s,-.026,.127,.015,.024,.009,0,0,.35*s);
    oval(0xfff4de,.058*s-.004,-.017,.136,.004,.005,.003);
    tube(hair,.005,[[s*.036,.015,.136],[s*.057,.022,.129],[s*.082,.017,.113]]);
    if(glasses){
      ring(ink,s*.061,-.025,.147,.045,.004);
      tube(ink,.004,[[s*.103,-.02,.146],[s*.149,-.014,.052],[s*.156,-.01,-.012]]);
    }
  }
  if(glasses)tube(ink,.004,[[-.018,-.021,.148],[0,-.016,.15],[.018,-.021,.148]]);
  oval(0xe39873,0,-.06,.132,.011,.012,.01);
  tube(0x813d42,.004,[[-.028,-.089,.116],[0,-.098,.116],[.028,-.089,.116]]);
  oval(hair,-.048,.115,.088,.114,.055,.056,.46);
  oval(hair,.092,.103,.069,.087,.049,.052,-.86);
  for(let i=0;i<3;i++)oval(hair,.015-i*.053,.096,.117-i*.01,.03,.066,.029,-.64+i*.76);
  if(bob){
    tube(accent,.006,[[.097,.059,.119],[.117,.076,.107],[.132,.092,.08]]);
    oval(cream,.118,.076,.11,.012,.012,.01);
  }
}
function makeFigure(p,spec,root){
  const {oval,taper,tube,box,profile,build}=p;
  const carrier=spec.style==='camera'&&!spec.indoor,vendor=spec.style==='apron';
  const [base,accent,,skin,pants]=palette[spec.style];
  const coat=spec.coat??base,trim=spec.trim??accent;
  const model=new T.Group();root.add(model);
  model.scale.setScalar(spec.height/1.7);
  for(const s of [-1,1]){
    const z=s*.03;
    taper(pants,s*.096,.45,z,.094,.068,.73,.95,s*.027);
    taper(ink,s*.105,.17,z,.072,.069,.038);
    oval(0x362b33,s*.107,.073,z+.049,.074,.066,.134);
    oval(0x937b63,s*.107,.028,z+.049,.078,.028,.138);
    for(let i=0;i<3;i++)box(trim,s*.107,.127-i*.004,z+.068+i*.018,.074,.007,.008);
  }
  build(model);
  const upper=new T.Group();model.add(upper);
  profile(coat,0,0,0,[[0,.655],[.206,.66],[.216,.687],[.185,.99],[.202,1.185],[.178,1.24],[.084,1.28],[0,1.28]],.73);
  taper(skin,0,1.306,0,.072,.078,.137);
  taper(trim,0,1.253,0,.124,.163,.074,.87);
  if(spec.style==='scarf'){
    oval(trim,0,1.278,0,.163,.065,.144);
    box(trim,.074,1.139,.152,.098,.264,.031,.16);
    for(const y of [1.04,1.06])box(0xbf7037,.091,y,.169,.099,.01,.006,.16);
  }
  for(let i=0;i<5;i++)oval(copper,0,.76+i*.088,.158-i*.005,.012,.012,.007);
  if(vendor){
    taper(trim,0,.702,0,.215,.236,.343,.765);
    box(trim,0,1.012,.146,.29,.345,.024);
    for(const s of [-1,1])tube(trim,.021,[[s*.12,1.137,.146],[s*.132,1.253,.068],[s*.118,1.259,-.065]]);
    box(cream,0,.873,.17,.208,.014,.014);
    oval(cream,0,1.075,.166,.037,.037,.005);
    for(let i=0;i<2;i++)box(trim,0,1.064-i*.011,.172,.085,.005,.005);
  }else if(carrier){
    for(const s of [-1,1])tube(ink,.012,[[s*.115,1.27,.079],[s*.134,1.183,.137],[s*.087,.986,.18]]);
    box(ink,0,.93,.186,.208,.125,.094);
    box(0xc5c1af,0,.98,.185,.21,.032,.095);
    taper(ink,0,.923,.25,.064,.062,.067,1,0,1.571);
    taper(0x608091,0,.923,.286,.048,.049,.007,1,0,1.571);
  }
  build(upper);
  // Bent arms. The near hand holds the umbrella shaft or rests by the apron.
  const arms=[];
  for(const s of [-1,1]){
    const up=s===1&&carrier;
    const hand=up?[.295,1.121,.251]:vendor?[s*.126,.954,.223]:[s*.213,.697,.115];
    const x=s*.238;
    oval(coat,s*.196,1.153,0,.088,.12,.095,s*.32);
    tube(coat,.078,[[s*.18,1.19,0],[x,1.063,-.014],[x,.936,.012]]);
    const elbow=[x,.943,.013];
    oval(coat,...elbow,.08,.08,.08);
    tube(coat,.065,[elbow,[(x+hand[0])/2,up?1.018:vendor?.936:.81,(.012+hand[2])*.5],hand]);
    oval(skin,...hand,.052,.061,.052);
    oval(skin,hand[0]-.039*s,hand[1]+.016,hand[2]+.018,.021,.034,.022);
    const limb=build(upper);
    limb.geometry.translate(0,-1.19,0);
    limb.position.y=1.19;
    arms.push(limb);
  }
  if(carrier){
    // Open, ribbed umbrella. The shaft stays in the right hand.
    taper(0xcead78,.295,1.51,.25,.009,.009,1.06);
    taper(ink,.295,1.059,.25,.018,.018,.217);
    profile(0x2a696b,.07,0,.06,[[.677,1.801],[.677,1.818],[.572,1.909],[.33,1.995],[0,2.026]]);
    taper(0x214343,.07,1.816,.06,.68,.681,.014);
    tube(0xcead78,.01,[[.295,1.81,.25],[.142,1.943,.114],[.07,2.066,.06]]);
    for(let i=0;i<10;i++){
      const at=(r,y)=>[.07+r*Math.sin(i*Math.PI/5),y,.06+r*Math.cos(i*Math.PI/5)];
      tube(0x264a4a,.005,[at(.019,1.785),at(.314,1.79),at(.648,1.807)]);
      tube(0x82b2a4,.006,[at(0,2.031),at(.33,1.999),at(.572,1.914),at(.677,1.818)]);
    }
    build(upper);
  }
  portrait(p,spec.style);
  if(spec.uniform==='cap'){
    oval(cream,0,.159,-.018,.182,.094,.172);
    taper(cream,0,.148,-.01,.181,.176,.064,.96);
    taper(trim,0,.13,-.01,.182,.177,.013,.96);
  }else if(spec.uniform==='band'){
    taper(trim,0,.098,-.013,.17,.175,.027,1.045);
    oval(copper,-.122,.098,.112,.023,.021,.016);
  }
  const head=build(upper,0,1.49,.008);
  return {upper,head,arms};
}

function shelter(p,root,vendor){
  const {box,taper,build}=p;
  const wood=0x744734;
  for(const s of [-1,1]){
    box(wood,s*.44,1.113,-.305,.057,2.226,.063);
    box(wood,s*.44,1.98,-.055,.042,.7,.052,0,.82);
    box(ink,s*.44,.066,-.305,.069,.132,.076);
  }
  // Dry threshold above the drain covers, under the entire footprint.
  box(0x5b524e,0,-.036,vendor?.12:.005,1.08,.066,vendor?.958:.746);
  for(let i=-4;i<=4;i++)box(0x966f52,i*.119,-.006,vendor?.12:.005,.115,.012,vendor?.958:.746);
  box(wood,0,2.231,-.086,1.17,.065,.942,0,.12);
  for(let i=0;i<9;i++){
    const x=(i-4)*.134,c=vendor?(i%2?0x732f24:0x974133):0x25344a;
    box(c,x,2.275,-.08,.134,.037,.991,0,.12);
    box(c,x,2.119,.408,.132,.169,.025);
    box(vendor?0xf0cd97:0x728398,x,2.064,.423,.132,.01,.004);
  }
  if(vendor){
    box(wood,0,.419,.39,.932,.818,.234);
    for(let i=-6;i<=6;i++)box(0x985939,i*.072,.429,.51,.052,.789,.014);
    box(0xc28c54,0,.851,.397,1.046,.066,.345);
    box(0x1f394e,0,.549,.529,.458,.318,.024);
    taper(cream,0,.57,.545,.088,.088,.008,1,0,Math.PI/2);
    for(let j=0;j<3;j++)box(0x1f394e,0,.535-j*.025,.551,.225,.011,.006);
    for(const s of [-1,1])box(copper,0,.549+.139*s,.546,.42,.006,.006);
    for(let i=0;i<4;i++){
      const x=(i<2?-1:1)*(.293+i%2*.084);
      taper(i<2?0x658859:0xb4d3d4,x,.974,.394,.034,.034,.18);
      taper(cream,x,.981,.394,.035,.035,.064);
      taper(0xddd1aa,x,1.071,.394,.024,.024,.021);
    }
  }
  const roof=build(root);
  roof.name=vendor?'DrinkStall':'PorchAwning';
}
export function buildResidents(specs,applyGI){
  const group=new T.Group(),colliders=[],people=[];
  const material=applyGI(new T.MeshStandardMaterial({vertexColors:true,roughness:.78}),{wetSplashHeight:0});
  const p=figureParts(material);
  for(const spec of specs){
    const root=new T.Group(),side=Math.sign(spec.u);
    const base=spec.style==='camera'?.021:.057;
    if(spec.indoor){
      root.position.set(spec.x,.041,spec.z);root.rotation.y=spec.yaw;
    }else{
      root.position.copy(alleyToWorld(spec.z,spec.u,getRoadHeight(spec.u)+base));
      root.rotation.y=getLotYaw(spec.z,side);
    }
    group.add(root);
    if(!spec.indoor&&spec.style!=='camera')shelter(p,root,spec.style==='apron');
    const body=new T.Group();body.name='Resident';body.userData.npc=spec.id;root.add(body);
    const actor=makeFigure(p,spec,body);
    people.push({root,spec,...actor});
    const {x,z}=root.position;
    colliders.push({x,z,radius:.315});
    if(!spec.indoor&&spec.style==='apron')for(const dx of [-.33,0,.33]){
      const pt=root.localToWorld(new T.Vector3(dx,0,.39));
      colliders.push({x:pt.x,z:pt.z,radius:.214});
    }
  }
  const position=new T.Vector3(),forward=new T.Vector3();
  function nearest(camera){
    let best,d=Infinity;
    camera.getWorldDirection(forward);
    for(const {root,spec} of people){
      position.copy(root.position);position.y=spec.height*.78;
      position.sub(camera.position);
      const distance=position.length();
      if(distance>2.85)continue;
      const alignment=position.normalize().dot(forward);
      if(alignment<.22)continue;
      const score=distance+.9*(1-alignment);
      if(score<d){best=spec.id;d=score;}
    }
    return best;
  }
  function update(time,camera,reduced){
    if(reduced)return;
    for(const {root,spec,upper,arms,head} of people){
      if(root.position.distanceToSquared(camera.position)>200)continue;
      const t=time+spec.z;
      position.copy(camera.position).sub(root.position);
      const near=position.lengthSq()<10;
      position.applyAxisAngle(T.Object3D.DEFAULT_UP,-root.rotation.y);
      const look=near?T.MathUtils.clamp(Math.atan2(position.x,position.z),-.58,.58):.085*Math.sin(t*.68);
      head.rotation.y+=.09*(look-head.rotation.y);
      head.rotation.x=.044*Math.sin(t*1.1)+(near?.018:0);
      head.rotation.z=.024*Math.sin(t*.83);
      upper.position.y=.004*Math.sin(t*2.02);
      arms[0].rotation.x=.025*Math.sin(t*1.18);
    }
  }
  return {group,colliders,nearest,update,people};
}
