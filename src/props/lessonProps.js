import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { alleyToWorld, getLotYaw, getRoadHeight } from '../core/alleyCurve.js';

// One draw per finish, per selectable object. Units are metres. All the
// geometry has a centred pivot so it can be turned over in inspection mode.
export function buildLessonProps(applyGI) {
  const group = new T.Group(), colliders = [];
  group.name = 'StreetExhibit';
  const matte = applyGI(new T.MeshStandardMaterial({vertexColors:true,roughness:.66}),{wetSplashHeight:0});
  const enamel = applyGI(new T.MeshStandardMaterial({vertexColors:true,roughness:.26,metalness:.23}),{wetSplashHeight:0});
  const glow = new T.MeshBasicMaterial({vertexColors:true});
  const iron=0x434249, gold=0xdfb077, cream=0xfff2d3, white=0xeeeae0, ink=0x20212a;
  const vec = (...p)=>new T.Vector3(...p);
  let parts=new Map();
  function put(geo, color, x,y,z, finish=matte, rx=0,ry=0,rz=0) {
    const g=geo.index ? geo.toNonIndexed() : geo;
    g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz); g.translate(x,y,z);
    const c=new T.Color(color);
    const values=new Float32Array(g.attributes.position.count*3);
    for(let i=0;i<values.length;i+=3)c.toArray(values,i);
    g.setAttribute('color',new T.BufferAttribute(values,3));
    if(!parts.has(finish))parts.set(finish,[]);
    parts.get(finish).push(g);
  }
  const box=(c,x,y,z,w,h,d,...args)=>put(new T.BoxGeometry(w,h,d),c,x,y,z,...args);
  const ball=(c,x,y,z,w,h,d,...args)=>put(new T.SphereGeometry(1,18,12).scale(w,h,d),c,x,y,z,...args);
  const cyl=(c,x,y,z,r,h,r2=r,...args)=>put(new T.CylinderGeometry(r,r2,h,24),c,x,y,z,...args);
  const cord=(c,r,points,finish)=>put(new T.TubeGeometry(new T.CatmullRomCurve3(points.map(p=>vec(...p))),points.length*4,r,7),c,0,0,0,finish);
  function place(name,pos,yaw,tilt=0,roll=0) {
    const root=new T.Group();
    root.name=name;
    const bounds=new T.Box3();
    for(const [mat,list] of parts){
      const geo=mergeGeometries(list,false);
      const m=new T.Mesh(geo,mat);
      geo.computeBoundingBox();
      bounds.union(geo.boundingBox);
      m.receiveShadow = mat!==glow;
      root.add(m);
      for(const g of list)g.dispose();
    }
    const mid=bounds.getCenter(vec());
    root.rotation.set(tilt,yaw,roll,'YXZ');
    root.children.forEach(m=>m.geometry.translate(-mid.x,-mid.y,-mid.z));
    root.position.copy(pos).add(mid.applyQuaternion(root.quaternion));
    group.add(root);
    parts.clear();
    return root;
  }
  const collider=(pos,radius)=>colliders.push({x:pos.x,z:pos.z,radius});
  const benchZ=17.55, benchYaw=getLotYaw(benchZ,1);
  const point=(x,y,z)=>vec(x,y,z).applyAxisAngle(vec(0,1,0),benchYaw).add(alleyToWorld(benchZ,1.755,.019));
  for(const s of [-1,1]){
    for(const k of [-1,1])box(iron,s*.49,.234,k*.13,.041,.468,.04,enamel);
    box(iron,s*.49,.42,0,.04,.046,.365,enamel);
    box(iron,s*.49,.082,0,.03,.025,.295);
    collider(point(.48*s,0,0),.21);
  }
  box(0x714634,0,.36,-.12,1,.082,.034);
  for(let i=0;i<5;i++){
    const z=(i-2)*.079;
    box([0x975f41,0xb57b54,0x965736][i%3],0,.472,z,1.22,.04,.076);
    for(const s of [-1,1])cyl(iron,.49*s,.492,z,.006,.002);
  }
  place('StreetBench',point(0,0,0),benchYaw);

  // Short indigo noren hanging between the two brackets of the deep R1
  // eave. Its crest echoes the foil print on the book. Mirror every fold
  // on the reverse face so the fabric holds up looking back up the alley.
  const cedar=0x74442e, indigo=0x1c334c;
  cyl(cedar,0,0,0,.019,2.375,.019,matte,0,0,Math.PI/2);
  for(const s of [-1,1])box(iron,s*1.10,.057,0,.028,.152,.053);
  for(let i=0;i<5;i++){
    const x=(i-2)*.409;
    const fall=.34+.008*Math.cos(i*2);
    const wave=(u,v)=>.012+.012*Math.sin(u*27+i*3)+v*.016*Math.sin(i+u*17);
    const fabric=new T.PlaneGeometry(.398,fall,12,3);
    const attr=fabric.attributes.position;
    for(let k=0;k<attr.count;k++)attr.setZ(k,wave(attr.getX(k),-attr.getY(k)/fall+.5));
    fabric.computeVertexNormals();
    put(fabric.clone(),i===2?0x273e59:indigo,x,-fall/2,0);
    const reverse=fabric.index.array;
    for(let k=0;k<reverse.length;k+=3)[reverse[k],reverse[k+1]]=[reverse[k+1],reverse[k]];
    fabric.computeVertexNormals();
    put(fabric,indigo,x,-fall/2,0);
    for(const side of [-1,1])box(indigo,x+side*.129,-.008,0,.056,.061,.046);
    // Narrow woven borders on the hem.
    for(const h of [.021,.034]){
      const seam=[];
      for(let j=0;j<=6;j++){
        const u=(j/6-.5)*.395;
        seam.push([x+u,-fall+h,wave(u,1-h/fall)+.003]);
      }
      put(new T.TubeGeometry(new T.CatmullRomCurve3(seam.map(p=>vec(...p))),12,.0025,4),gold,0,0,0);
    }
    if(i===2){
      cyl(gold,0,-.148,.038,.071,.002,.071,matte,Math.PI/2);
      for(let k=0;k<3;k++)box(cream,0,-.195-k*.018,.040,.20-.021*k,.007,.002);
    }
  }
  place('Curtain',point(.24,2.194,.37),benchYaw);

  // Paperback with continuous spine, tipped-in page block and a foil sunset.
  const blue=0x28578f;
  box(cream,0,0,0,.157,.026,.22);
  for(let i=-2;i<=2;i++)box(0xd8c6ac,0,i*.004,0,.1575,.0005,.2205);
  for(const s of [-1,1])box(blue,0,.014*s,0,.165,.002,.23);
  box(blue,-.08,0,0,.006,.028,.23);
  for(const z of [-.089,.089])box(gold,-.083,0,z,.001,.028,.005);
  cyl(0xff9b5f,.005,.0152,-.026,.037,.0005);
  for(let i=0;i<5;i++)box(i===0?cream:gold,.005,.0156,.002+i*.008,.121-i*.01,.0006,.0025);
  // Embossed N5 and the two gilt rules of the series cover.
  for(const z of [-.099,.099])box(gold,.004,.0152,z,.134,.00034,.0012);
  const stamp=(x,z,w,d,yaw=0)=>box(cream,x,.01533,z,w,.0004,d,matte,0,yaw);
  stamp(-.024,.068,.004,.03);
  stamp(-.005,.068,.004,.03);
  stamp(-.0145,.068,.0036,.033,.61);
  for(const z of [.055,.068,.081])stamp(.019,z,.021,.004);
  stamp(.0105,.061,.004,.013);
  stamp(.0275,.075,.004,.013);
  box(0xb33731,-.025,.004,.122,.012,.001,.044);
  place('BlueBook',point(-.072,.508,0),benchYaw-.28);

  const red=0xd9342a;
  const contour=[[0,.009],[.016,.002],[.029,.007],[.043,.031],[.047,.058],[.042,.077],[.026,.086],[.014,.084],[.004,.074],[0,.074]];
  put(new T.LatheGeometry(contour.map(p=>new T.Vector2(...p)),32),red,0,0,0,enamel);
  cord(0x724022,.0035,[[0,.071,0],[.001,.091,-.003],[.008,.106,0]]);
  ball(0x78983a,-.018,.098,0,.024,.004,.010,matte,0,.04,-.2);
  place('RedApple',point(.161,.491,.038),benchYaw);

  // PET bottle, paper band, recessed foot and ribbed cap.
  const green=0x648849;
  cyl(0x93632a,0,.091,0,.039,.176,.039,enamel);
  cyl(0xb97e38,0,.195,0,.017,.032,.039,enamel);
  cyl(0xe6d296,0,.109,0,.0395,.108);
  cyl(green,0,.088,0,.0399,.052);
  for(const y of [.012,.027,.04,.177,.213])cyl(0xbb8845,0,y,0,y>.20?.021:.040,.004,undefined,enamel);
  cyl(0x31572f,0,.226,0,.020,.022);
  for(const s of [-1,1])ball(0x486c3a,.009*s,.131,.039,.006,.014,.002,matte,0,0,-s*.6);
  place('TeaBottle',point(-.404,.492,.012),benchYaw+.29);

  // Small rangefinder. The optical axis is local +Z.
  box(ink,0,.049,0,.155,.09,.068);
  for(const y of [.008,.089])box(0xb3b0a5,0,y,0,.158,.015,.069,enamel);
  for(const [z,r,d,c] of [[.036,.042,.01,0xb7afa2],[.054,.038,.033,ink],[.072,.037,.004,0x837565],[.075,.035,.004,ink],[.078,.028,.002,0x304449]])cyl(c,-.012,.048,z,r,d,r,enamel,Math.PI/2);
  for(let i=0;i<30;i++){
    const t=i*Math.PI/15;
    box(0x393a41,-.012+.038*Math.sin(t),.048+.038*Math.cos(t),.054,.003,.002,.027,enamel,0,0,-t);
  }
  box(0x182429,.051,.084,.035,.026,.015,.004,enamel);
  box(iron,-.008,.054,-.035,.093,.053,.006);
  box(0x263645,-.008,.054,-.039,.088,.047,.003,enamel);
  for(const x of [-.058,.056])cyl(iron,x,.102,0,.014,.012,.014,enamel);
  cyl(red,.031,.099,0,.007,.007,.007,enamel);
  place('FilmCamera',point(.45,.492,.012),benchYaw+.43);

  // Folded red umbrella leaning against the end of the bench.
  cyl(iron,0,.395,0,.006,.79,.006,enamel);
  cyl(0xb92f35,0,.382,0,.065,.602,.012);
  for(let i=0;i<12;i++){
    const a=i*Math.PI/6;
    const fold=new T.CylinderGeometry(.011,.004,.608,6);
    fold.rotateZ(-.081); fold.translate(.038,.382,0);fold.rotateY(a);
    put(fold,i%2?0x8e2936:0xd8413f,0,0,0);
  }
  cyl(0x6a2431,0,.547,0,.063,.033);
  cyl(gold,0,.75,0,.012,.032);
  cord(0x653c26,.014,[[0,.758,0],[0,.858,0],[.016,.89,0],[.052,.9,0],[.082,.879,0],[.085,.844,0]],enamel);
  const umbrella=place('FoldingUmbrella',point(.74,.002,-.01),benchYaw+.43,0,.155);
  collider(umbrella.position,.108);

  // A raised weatherproof nook under the fence at L1. Keep the concrete
  // drain below it clear. Wood slats sit on two rails rather than asphalt.
  const catZ=15.02, catYaw=getLotYaw(catZ,-1);
  const nook=(x,y,z)=>vec(x,y,z).applyAxisAngle(vec(0,1,0),catYaw).add(alleyToWorld(catZ,-1.70,.018));
  for(const s of [-1,1]){
    for(const d of [-1,1]){
      box(cedar,.277*s,.086,.163*d,.044,.185,.045);
      box(iron,.277*s,.013,.163*d,.05,.034,.05);
    }
    box(cedar,.277*s,.165,0,.048,.064,.454);
    box(cedar,.305*s,.634,-.212,.053,1.207,.048);
    box(cedar,.305*s,1.134,.103,.045,.052,.705,matte,.163);
    box(0x8a5537,.305*s,1.028,-.039,.038,.043,.407,matte,-.51);
    collider(nook(s*.27,0,.072),.16);
  }
  for(let j=-3;j<=3;j++)box(j%2?0x915638:0x9a603a,0,.197,j*.065,.684,.027,.061);
  for(let j=0;j<6;j++)box(j%2?0x533323:0x633729,0,.256+.088*j,-.207,.62,.078,.025);
  // Standing-seam metal hood with a folded drip edge.
  box(0x344846,0,1.181,.114,.847,.037,.836,matte,.163);
  for(let j=-3;j<=3;j++)box(0x49615c,j*.137,1.205,.117,.011,.017,.835,matte,.163);
  box(0x2e3939,0,1.10,.522,.861,.057,.019);
  place('Roofs_GardenNook',nook(0,0,0),catYaw);
  // Flattened cushion with piped edges. The paws rest just into the nap.
  box(0x973d35,0,.228,0,.531,.041,.383);
  for(const s of [-1,1]){
    box(0xbf734c,.263*s,.238,0,.007,.005,.387);
    box(0xbf734c,0,.238,.19*s,.529,.005,.006);
  }
  place('CatCushion',nook(0,0,.009),catYaw);

  // A sheltered ginger tabby facing the arriving walker.
  const ginger=0xc57740, fur=0xf2d3ab, stripe=0x733d30;
  ball(ginger,0,.145,-.034,.109,.151,.145);
  ball(fur,0,.171,.036,.08,.135,.074);
  for(const s of [-1,1]){
    ball(ginger,s*.072,.092,-.066,.058,.087,.091);
    ball(fur,s*.045,.094,.077,.026,.091,.03);
    ball(cream,s*.046,.023,.09,.03,.024,.044);
  }
  cord(ginger,.024,[[.071,.088,-.119],[.15,.04,-.115],[.169,.029,.064],[.118,.026,.144],[.024,.027,.161]]);
  ball(cream,.018,.027,.161,.037,.024,.024);
  ball(ginger,0,.31,.055,.107,.091,.091);
  for(const s of [-1,1]){
    put(new T.ConeGeometry(.043,.106,5),ginger,s*.074,.382,.045,matte,0,0,-s*.25);
    put(new T.ConeGeometry(.027,.072,5),0xc97d71,s*.075,.384,.068,matte,0,0,-s*.25);
    ball(fur,s*.022,.285,.133,.033,.023,.015);
    ball(0xbec680,s*.045,.32,.136,.015,.014,.006,enamel);
    ball(ink,s*.045,.32,.141,.006,.013,.003,enamel);
    ball(cream,s*.045+.003,.325,.144,.003,.003,.002,glow);
    for(let i=0;i<3;i++){
      cord(cream,.00068,[[s*.025,.286,.144],[s*.085,.29-i*.009,.158],[s*.143,.302-i*.022,.157]]);
      ball(stripe,.084*s,.315-i*.014,.105,.017,.004,.006,matte,0,.68*s,.18*s);
    }
    ball(stripe,.026*s,.37,.113,.007,.026,.007,matte,-.55,0,-.27*s);
  }
  ball(0x55242c,0,.296,.149,.010,.006,.005);
  const cat=place('AlleyCat',nook(0,.248,.007),catYaw-.69);
  collider(cat.position,.226);

  // A compact drinks machine, with no new light sources. Lit surfaces
  // remain part of the existing HDR and reflection passes.
  const z=8.57, yaw=getLotYaw(z,1)+.045;
  const loc=(x,y,d)=>vec(x,y,d).applyAxisAngle(vec(0,1,0),yaw).add(alleyToWorld(z,1.63,getRoadHeight(1.63)));
  for(const x of [-.39,.39]){
    box(iron,x,.041,0,.113,.082,.56);
    collider(loc(x,0,.114),.255);
  }
  collider(loc(0,0,.114),.255);
  box(0x9e2933,0,.953,0,1.035,1.75,.582,enamel);
  box(0xbf3135,0,.952,.299,1.02,1.74,.036,enamel);
  box(0x712735,0,1.359,.325,.95,.822,.028);
  box(0xffe4be,0,1.364,.342,.9,.737,.012,glow);
  const colours=[0xbe3539,0x639243,0x41789f,0xe69346,0xffddaa,0x825349,0x53a597];
  for(let i=0;i<3;i++){
    let h=1.019+i*.24;
    box(0xf9eede,0,h,.381,.913,.058,.076);
    for(let j=0;j<10;j++){
      const x=(j-4.5)*.088;
      const color=colours[(i*4+j)%7];
      cyl(color,x,h+.108,.382,.033,.141,.033,enamel);
      cyl(0xb8c3c9,x,h+.181,.382,.031,.006,.032,enamel);
      cyl(cream,x,h+.123,.382,.0335,j%2?.035:.019,undefined,glow);
      box(ink,x,h,.422,.052,.023,.009);
      box(i===0?0xff633f:0x63baca,x,h,.427,.032,.012,.003,glow);
    }
  }
  box(iron,.295,.778,.334,.265,.261,.052);
  box(0xbccdc7,.24,.823,.362,.117,.04,.005,glow);
  cyl(0xb3b8be,.371,.813,.366,.034,.018,.034,enamel,Math.PI/2);
  box(ink,.371,.813,.377,.006,.044,.003);
  box(ink,.29,.718,.362,.206,.034,.018);
  box(iron,0,.373,.33,.851,.24,.037);
  box(0x201e23,0,.372,.35,.779,.181,.03);
  box(0x625d61,0,.379,.37,.751,.128,.01,enamel,-.13);
  for(let i=0;i<8;i++)box(0x5c2a32,0,.135+i*.012,.319,.8,.004,.005);
  place('DrinkMachine',loc(0,0,0),yaw);

  // Small projecting pictogram sign and its hanging paper lantern.
  box(iron,.42,1.991,0,.044,.35,.044);
  box(0x285053,.1,2.048,0,.77,.324,.082);
  for(const s of [-1,1]){
    box(cream,.1,2.048,s*.043,.724,.279,.005);
    box(0x316264,.1,2.048,s*.047,.695,.25,.004);
    for(let i=0;i<3;i++)box(cream,.041-i*.083,2.048,s*.05,.06,.018,.003,glow);
    box(cream,.147,2.048,s*.05,.204,.023,.003,glow);
    for(const v of [-1,1])box(cream,.222,2.048+v*.031,s*.05,.094,.021,.004,glow,0,0,-v*.72);
  }
  box(iron,.42,2.18,.199,.03,.03,.438);
  cord(iron,.006,[[.42,2.18,.396],[.42,2.06,.396]]);
  place('StreetSign',loc(0,0,0),yaw);
  ball(0xe24e30,0,0,0,.119,.195,.119,glow);
  for(let i=-9;i<=9;i++){
    const r=.12*Math.sqrt(1-(i*.018/.195)**2);
    cyl(0xac352b,0,i*.018,0,r,.004,r);
  }
  for(const s of [-1,1])cyl(ink,0,.187*s,0,.072,.042);
  place('PaperLantern',loc(.42,1.858,.396),yaw);
  return {group,colliders};
}
