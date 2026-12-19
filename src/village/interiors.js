import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const walnut = 0x573526, cedar = 0x9b5a36, oak = 0xd49a5a, straw = 0xf1d290;
const ink = 0x242938, indigo = 0x304675, cream = 0xffedcd, porcelain = 0xfffcf0;
const brass = 0xf5b757, red = 0xc74635, jade = 0x468674, green = 0x699846;
const accents = {
  home: indigo, grocer: jade, cafe: 0x7a3828, bookshop: 0x405078,
  clinic: 0x45959c, school: 0x277161, bakery: 0xcc6532,
  florist: 0xa74960, inn: 0x623d6d, workshop: 0x2d5868,
};

// Three independently pickable meshes, a single furniture batch and a set
// of luminous paper panels. Identical rooms share their geometry and finishes.
export function buildInteriors(group, lots, applyGI) {
  const matte = applyGI(new T.MeshStandardMaterial({
    vertexColors: true, roughness: .74, emissive: 0x241609, emissiveIntensity: .4,
  }), { wetSplashHeight: 0, grimeStrength: 0, canyonAO: .25 });
  const paper = new T.MeshBasicMaterial({ vertexColors: true });
  const templates = new Map(), targets = [];
  for (const lot of lots) {
    if (lot.open !== true) continue;
    if (!templates.has(lot.kind)) templates.set(lot.kind, furnish(lot.kind, matte, paper));
    const room = new T.Group();
    room.name = 'Furnishings-' + lot.id;
    room.position.set(lot.x, 0, lot.z);
    room.rotation.y = lot.yaw ?? 0;
    for (const template of templates.get(lot.kind)) {
      const object = template.clone();
      const tag = object.userData.tag;
      if (tag) {
        object.name = 'Indoor-' + lot.id + '-' + tag;
        targets.push({ lotId: lot.id, tag, object });
      }
      room.add(object);
    }
    group.add(room);
  }
  return targets;
}

function furnish(kind, matte, paper) {
  const accent = accents[kind] || indigo;
  const side = [-1, 1], pi = Math.PI;
  const meshes = [], decor = [], lights = [];
  let batch = decor;
  function put(c, geo, x, y, z, roll = 0, pitch = 0, yaw = 0) {
    if (roll) geo.rotateZ(roll);
    if (pitch) geo.rotateX(pitch);
    if (yaw) geo.rotateY(yaw);
    geo.translate(x, y, z);
    const rgb = new T.Color(c);
    const colors = new Float32Array(geo.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) rgb.toArray(colors, i);
    geo.setAttribute('color', new T.BufferAttribute(colors, 3));
    batch.push(geo);
  }
  const box = (c,x,y,z,w,h,d,...rot) => put(c,new T.BoxGeometry(w,h,d),x,y,z,...rot);
  const oval = (c,x,y,z,w,h,d,...rot) => put(c,new T.SphereGeometry(1,10,6).scale(w,h,d),x,y,z,...rot);
  const cyl = (c,x,y,z,r,h,b=r,...rot) => put(c,new T.CylinderGeometry(r,b,h,12),x,y,z,...rot);
  const disc = (c,x,y,z,r,d) => cyl(c,x,y,z,r,d,r,0,pi/2);
  function finish(parts, mat, tag) {
    const geo = mergeGeometries(parts, false);
    const mesh = new T.Mesh(geo, mat);
    // Keep the pivot on the object for the inspection camera and HUD.
    geo.computeBoundingBox();
    geo.boundingBox.getCenter(mesh.position);
    geo.translate(-mesh.position.x, -mesh.position.y, -mesh.position.z);
    mesh.receiveShadow = mat === matte;
    if (tag) mesh.userData.tag = tag;
    meshes.push(mesh);
    for (const part of parts) part.dispose();
    parts.length = 0;
  }
  function study(tag, draw) {
    batch = [];
    draw();
    finish(batch, matte, tag);
    batch = decor;
  }

  function table(x,z,w,d,top,c=oak) {
    box(c,x,top-.045,z,w,.09,d);
    box(walnut,x,top-.12,z,w-.12,.075,d-.12);
    for (const a of side) for (const b of side) {
      box(cedar,x+a*(w/2-.11),(top-.05)/2,z+b*(d/2-.11),.092,top-.13,.092);
    }
  }

  function chest(x,z,w,d,top,c=cedar) {
    box(walnut,x,top/2,z,w-.06,top-.08,d-.05);
    box(oak,x,top-.042,z,w,.084,d);
    const n = Math.ceil((top-.15)/.28);
    const h = (top-.17)/n;
    for (let i=0;i<n;i++) {
      const y = .095 + (i+.5)*h;
      box(c,x,y,z+d/2,w-.11,h-.018,.045);
      for (const a of side) box(ink,x+a*w*.25,y,z+d/2+.042,.14,.037,.046);
    }
    for (const a of side) box(c,x+a*(w/2-.035),top*.48,z,.043,top-.112,d-.055);
  }

  function rack(x, stock, c=cedar) {
    box(walnut,x,1.12,-2.92,1.75,2.14,.055);
    for (const a of side) box(c,x+a*.842,1.12,-2.705,.077,2.16,.47);
    for (let j=0;j<=4;j++) {
      const y=.2+j*.5;
      box(c,x,y-.037,-2.71,1.79,.074,.49);
      box(oak,x,y-.025,-2.458,1.76,.025,.017);
      if (j<4) stock(x,y,-2.69,j);
    }
  }

  function bookRow(x,y,z,j) {
    const colors=[indigo,cream,red,jade,brass,ink,0x795376];
    for (let i=0;i<13;i++) {
      const h=.285 + ((i*7+j)%6)*.022, bx=x+(i-6)*.12;
      box(colors[(i+j*3)%7],bx,y+h/2,z,.115,h,.31);
      box(i%2?straw:porcelain,bx,y+h-.075,z+.161,.086,.032,.016);
    }
  }
  function book(x,y,z,c=red) {
    box(c,x,y+.06,z,.42,.12,.54);
    box(cream,x+.012,y+.06,z+.008,.408,.084,.54);
    box(straw,x,y+.123,z-.06,.26,.01,.13);
    for (const a of side) box(walnut,x,y+.13,z-.06+a*.023,.16,.005,.011);
  }
  function cups(x,y,z,coffee=false) {
    for (const a of side) {
      const px=x+a*.19;
      cyl(cream,px,y+.02,z,.166,.038,.13);
      cyl(coffee?porcelain:jade,px,y+.13,z,.116,.19,.084);
      cyl(coffee?walnut:0xa6aa3d,px,y+.227,z,.098,.008);
      if (coffee) put(porcelain,new T.TorusGeometry(.061,.017,5,12),px+.116,y+.131,z);
      else cyl(straw,px,y+.184,z,.114,.019);
    }
  }
  function milk(x,y,z) {
    for (const a of side) {
      const px = x+a*.14;
      box(porcelain,px,y+.21,z,.23,.42,.235);
      for (const b of side) box(indigo,px,y+.47,z+b*.059,.226,.03,.164,0,b*.72);
      box(cream,px,y+.54,z,.23,.054,.02);
      box(indigo,px,y+.14,z,.234,.124,.239);
      disc(jade,px,y+.28,z+.12,.052,.012);
    }
  }
  function jar(x,y,z,c,drug=false) {
    cyl(c,x,y+.145,z,.077,.29);
    cyl(cream,x,y+.147,z,.08,.147);
    cyl(drug?jade:brass,x,y+.32,z,.069,.059);
    if (drug) {
      box(red,x,y+.147,z+.083,.078,.028,.01);
      box(red,x,y+.147,z+.083,.028,.079,.01);
    }
  }
  function clock() {
    disc(walnut,0,2.05,-2.89,.298,.115);
    disc(cream,0,2.05,-2.82,.26,.035);
    for (let i=0;i<12;i++) {
      const a=i*pi/6;
      box(ink,.207*Math.sin(a),2.05+.207*Math.cos(a),-2.797,.024,.047,.018,-a);
    }
    box(ink,-.048,2.078,-2.78,.025,.133,.025,1.05);
    box(red,.057,2.109,-2.765,.018,.188,.018,-.764);
    disc(brass,0,2.05,-2.74,.026,.021);
  }
  function vase(x,y,z,c) {
    cyl(c,x,y+.19,z,.204,.38,.143);
    cyl(c,x,y+.443,z,.098,.13,.204);
    cyl(c,x,y+.566,z,.099,.116);
    cyl(brass,x,y+.621,z,.119,.034);
    cyl(ink,x,y+.642,z,.084,.011);
    cyl(cream,x,y+.234,z,.192,.056,.178);
  }
  function planter(x,y,z,c=0xb96341) {
    cyl(c,x,y+.169,z,.249,.338,.17);
    cyl(c,x,y+.33,z,.273,.091);
    cyl(walnut,x,y+.383,z,.237,.017);
  }
  function blooms(x,y,z,c) {
    for (let i=-1;i<=1;i++) {
      const px=x+i*.175, h=i===0?.62:.47;
      cyl(jade,x+i*.086,y+h/2,z,.015,h+.036,.015,-i*.35);
      oval(green,px-.032,y+h*.49,z,.045,.139,.054,.88);
      oval(jade,px+.041,y+h*.64,z,.041,.127,.042,-.86);
      for (let j=0;j<5;j++) {
        const a=j*pi*.4;
        oval(c,px+.083*Math.sin(a),y+h+.083*Math.cos(a),z,.061,.092,.04,-a);
      }
      oval(brass,px,y+h,z+.044,.062,.062,.042);
    }
  }
  function bedding(x,z,medical=false) {
    const h=medical ? .71 : .37;
    table(x,z,1.48,2.46,h-.15,medical?0xb4c5c8:walnut);
    box(cream,x,h-.075,z,1.43,.15,2.36);
    box(medical?0x97d8d4:accent,x,h+.068,z+.29,1.448,.139,1.79);
    box(porcelain,x,h+.144,z-.49,1.45,.027,.24);
    oval(porcelain,x,h+.082,z-.876,.542,.135,.27);
    for (const a of side) box(straw,x,h+.14,z+.86+a*.068,1.452,.009,.035);
    box(medical?0xa7bdbe:cedar,x,h*.67,z-1.195,1.49,h*1.34-.08,.081);
  }

  // Shoji screens, hanging paper lamps and slatted lintels on both sides.
  for (const a of side) {
    batch = lights;
    box(0xf7ce97,a*3.04,1.7,.5,.035,1.31,2.56);
    oval(0xffc264,a*1.64,2.35,.24,.244,.299,.244);
    batch = decor;
    for (let i=-4;i<=4;i++) box(cedar,a*2.997,1.7,.5+i*.32,.055,1.38,.036);
    for (let j=-2;j<=2;j++) box(walnut,a*2.99,1.7+j*.324,.064,.043,2.61);
    cyl(ink,a*1.64,2.733,.24,.021,.23);
    for (const b of side) {
      cyl(walnut,a*1.64,2.35+b*.278,.24,.119,.045);
      cyl(cedar,a*1.64,2.35+b*.137,.24,.223,.014);
    }
    cyl(accent,a*1.64,1.994,.24,.022,.132);
  }
  if (kind!=='school') {
    box(walnut,0,2.69,-2.89,2.06,.06,.061);
    for (let j=-2;j<=2;j++) {
      const x=j*.38;
      box(accent,x,2.534,-2.87,.357,.316,.034);
      box(straw,x,2.425,-2.848,.349,.017,.012);
      box(cream,x,2.554,-2.843,.102,.102,.012,pi/4);
      box(accent,x,2.554,-2.83,.049,.049,.012,pi/4);
    }
  }

  function storeCounter(x,z) {
    chest(x,z,1.57,.88,.91);
    box(accent,x,.955,z,1.424,.018,.717);
    for (const a of side) box(straw,x+a*.641,.969,z,.024,.013,.717);
  }
  function foodTray(x,y,z) {
    box(oak,x,y+.034,z,1.38,.065,.656);
    for (const a of side) {
      box(cedar,x+a*.672,y+.109,z,.047,.161,.652);
      box(cedar,x,y+.105,z+a*.31,1.373,.14,.036);
    }
    for (let i=-1;i<2;i++) box(walnut,x+i*.45,y+.083,z,.021,.045,.58);
  }
  function fruit(x,y,z,c) {
    for (let j=0;j<2;j++) for (let i=0;i<5;i++) {
      const px=x+(i-2)*.247, pz=z+(j-.5)*.261;
      oval(c,px,y+.124,pz,.12,.115,.118);
      cyl(walnut,px,y+.243,pz,.011,.066,.011,.21);
      oval(green,px+.036,y+.252,pz,.053,.016,.027,.39);
    }
  }
  function rolls(x,y,z) {
    for (let i=-1;i<=1;i++) {
      const px=x+i*.43;
      oval(i===0?0xcc7535:0xe89d47,px,y+.138,z,.181,.143,.263);
      for(let j=-1;j<=1;j++) oval(straw,px,y+(j===0?.281:.262),z+j*.117,.087,.012,.019,0,j*.23,.19);
    }
  }
  const jars = (x,y,z,j) => {
    for (let i=-3;i<=3;i++) jar(x+i*.224,y,z,[jade,indigo,red,walnut][(i+j+3)%4],kind==='clinic');
  };
  const pantry = (x,y,z,j) => {
    if (j%2) {
      for (const a of side) {
        const px=x+a*.398;
        box(straw,px,y+.148,z,.708,.296,.335);
        box(cedar,px,y+.148,z,.127,.3,.34);
        box(cream,px+.178,y+.16,z+.175,.14,.087,.019);
      }
    } else jars(x,y,z,j);
  };

  if (kind === 'home' || kind === 'inn' || kind === 'readingRoom') {
    for (const a of side) for (const z of [-1.025, .755, 2.312]) {
      const d = z>2 ? 1.322 : 1.74;
      box(0x405542,a*2.105,.048,z,1.78,.016,d);
      box(0xc6b477,a*2.105,.057,z,1.663,.006,d-.008);
      for (let i=-5;i<=5;i++) {
        box(0xb9aa70,a*2.105,.061,z+i*d/11,1.65,.002,.012);
      }
    }
  }

  switch (kind) {
    case 'readingRoom': {
      // Sumi's reading desk on the left, tea on the tatami to the right.
      rack(-2.04,bookRow);
      study('desk',()=>table(-2.08,-.52,1.50,.91,.79,cedar));
      study('book',()=>book(-1.78,.79,-.4,indigo));
      cyl(jade,-2.55,.913,-.71,.087,.246);
      for(const a of side)cyl(brass,-2.55+a*.043,1.02,-.71,.014,.34,.014,-a*.15);
      table(-2.08,.27,.61,.56,.46,cedar);
      box(cedar,-2.08,.69,.51,.62,.49,.064);
      chest(2.08,-2.57,1.56,.64,.82);
      vase(2.06,.82,-2.57,indigo);
      study('flower',()=>blooms(2.06,1.47,-2.57,0xf4ac88));
      table(2.1,.36,1.48,.98,.46);
      study('tea',()=>cups(1.96,.46,.4));
      for(const a of side)box(jade,2.1,.14,.36+a*1.06,.85,.16,.79);
      study('clock',clock);
      break;
    }
    case 'home': {
      // A chabudai with zabuton and a compact television cabinet.
      table(-2.09,.04,1.54,1.14,.46,cedar);
      study('tea',()=>cups(-1.84,.46,.22));
      book(-2.528,.46,-.113,indigo);
      study('cushion',()=>{
        box(indigo,-2.09,.129,1.16,.854,.156,.811);
        box(0x516aa0,-2.09,.211,1.16,.699,.022,.656);
        for(const a of side) box(straw,-2.09,.225,1.16+a*.263,.649,.01,.025);
      });
      chest(2.08,-.84,1.646,.806,.66);
      study('tv',()=>{
        box(ink,2.08,.695,-.815,.759,.069,.389);
        box(ink,2.08,.801,-.815,.181,.199,.102);
        box(ink,2.08,1.244,-.81,1.415,.853,.105);
        box(0x405674,2.08,1.244,-.748,1.33,.76,.024);
        box(0x7396a6,2.08,1.047,-.733,1.324,.356,.012);
        disc(0xffc578,2.426,1.42,-.728,.127,.017);
        box(red,2.691,.847,-.75,.045,.016,.02);
      });
      rack(-2.04,bookRow);
      chest(2.057,-2.654,1.69,.555,.982);
      vase(2.05,.982,-2.609,jade);
      blooms(2.05,1.63,-2.609,red);
      clock();
      break;
    }
    case 'grocer':
    case 'bakery': {
      const bread = kind==='bakery';
      for (const a of side) {
        const x=a*2.064;
        rack(x,pantry);
        storeCounter(x,.773);
        foodTray(x,.965,.773);
        if (a<0 || !bread) {
          study(bread?'bread':a<0?'apple':'orange',()=>{
            if (bread) rolls(x,1.038,.773);
            else fruit(x,1.038,.773,a<0?0xe23d29:0xff9623);
          });
        } else rolls(x,1.038,.773);
        storeCounter(x,-.632);
        if (a<0) study('milk',()=>milk(x+.27,.965,-.6));
        else if (bread) study('coffee',()=>cups(x-.21,.965,-.55,true));
        else {
          foodTray(x,.965,-.632);
          fruit(x,1.038,-.632,0x99b338);
        }
      }
      clock();
      break;
    }
    case 'cafe': {
      rack(-2.04,pantry);
      rack(2.04,jars);
      for (const a of side) {
        const x=a*2.066;
        const dining = ()=>table(x,.153,1.484,1.253,.835,cedar);
        if (a<0) study('table',dining);
        else dining();
        for(const b of side) {
          const z=.153+b*1.016;
          table(x,z,.676,.639,.47);
          box(accent,x,.514,z,.662,.086,.61);
          box(walnut,x,.776,z+b*.277,.663,.553,.06);
          box(cedar,x,.95,z+b*.277,.695,.139,.099);
        }
        box(accent,x,.847,.153,1.416,.021,.693);
        study(a<0?'coffee':'tea',()=>cups(x-a*.237,.86,.21,a<0));
        cyl(cream,x+a*.41,.879,.21,.205,.041);
        oval(oak,x+a*.41,.965,.21,.13,.081,.129);
      }
      clock();
      break;
    }
    case 'bookshop': {
      for (const a of side) {
        const x=a*2.052;
        rack(x,bookRow);
        storeCounter(x,.32);
        for(let i=0;i<3;i++) book(x+a*.353,.965+i*.134,.251,[jade,indigo,brass][i]);
        if (a<0) study('book',()=>book(x+.341,.965,.312));
        else study('notebook',()=>{
          book(x-.325,.965,.308,jade);
          for(let i=0;i<7;i++) box(ink,x-.522,1.094,.108+i*.065,.064,.015,.019);
        });
        table(x,-1.294,1.46,.821,.643);
        for (let k=-1;k<=1;k++) book(x+k*.463,.643,-1.3,[indigo,brass,red][k+1]);
      }
      study('clock',clock);
      break;
    }
    case 'clinic': {
      rack(-2.042,jars,0xd1e4db);
      chest(-2.085,.32,1.574,.916,.961,0xd1e4db);
      study('medicine',()=>{
        for (let i=-1;i<=1;i++) jar(-1.94+i*.224,.966,.502,0x864527,true);
        box(porcelain,-2.51,1.154,.406,.339,.38,.225);
        box(red,-2.51,1.159,.523,.225,.06,.017);
        box(red,-2.51,1.159,.523,.06,.225,.017);
      });
      study('bed',()=>bedding(2.057,.182,true));
      study('clock',clock);
      box(jade,2.045,1.62,-2.913,1.335,1.215,.049);
      box(cream,2.045,1.62,-2.873,.831,.263,.061);
      box(cream,2.045,1.62,-2.874,.252,.838,.062);
      break;
    }
    case 'school': {
      study('blackboard',()=>{
        box(cedar,0,1.62,-2.914,4.784,1.783,.072);
        box(0x21514a,0,1.62,-2.867,4.68,1.675,.031);
        box(oak,0,.818,-2.766,4.77,.073,.221);
        // Chalk geometry exercise and calendar grid.
        disc(cream,1.518,1.719,-2.84,.385,.021);
        disc(0x21514a,1.518,1.719,-2.827,.369,.02);
        box(cream,1.518,1.719,-2.812,.768,.019,.009,.35);
        for(let i=-2;i<=2;i++) {
          box(cream,-1.48+i*.261,1.708,-2.842,.01,.985,.018);
          box(cream,-1.48,1.708+i*.243,-2.841,1.046,.01,.018);
        }
        box(straw,1.189,.878,-2.724,.285,.061,.104);
      });
      for(const a of side) for(const z of [-1.14,.98]) {
        const x=a*2.083;
        const desk=()=>table(x,z,1.32,.811,.809);
        if(a<0 && z>0) study('desk',desk);
        else desk();
        table(x,z+.664,.623,.552,.465,cedar);
        box(cedar,x,.707,z+.894,.638,.496,.065);
        if(a>0 && z>0) study('book',()=>book(x-.248,.809,z,indigo));
        else book(x+.134,.809,z, a<0?jade:red);
        cyl(ink,x-.491,.932,z-.18,.081,.246);
        for(const b of side) cyl(b===1?brass:red,x-.491+b*.036,1.041,z-.18,.015,.32,.015,-b*.141);
      }
      break;
    }
    case 'florist': {
      for (const a of side) {
        const x=a*2.064;
        storeCounter(x,.595);
        table(x,-1.127,1.579,.905,.648);
        for (const b of side) {
          const px=x+b*.382;
          planter(px,.648,-1.158);
          blooms(px,1.031,-1.158,a===b?0xffb646:0xe45171);
          if(a>0 && b<0) study('vase',()=>vase(px,.965,.54,indigo));
          else {
            const pot=()=>planter(px,.965,.54,a===b?0xd37a49:jade);
            if (a<0 && b>0) study('pot',pot);
            else pot();
            const flowers=()=>blooms(px,1.348,.54,b<0?cream:0xf4547a);
            if(a<0 && b>0) study('flower',flowers);
            else flowers();
          }
        }
        chest(x,-2.633,1.646,.625,.782);
        vase(x,.782,-2.618,jade);
        blooms(x,1.425,-2.618,a<0?red:cream);
      }
      clock();
      break;
    }
    case 'inn': {
      study('bed',()=>bedding(-2.064,.185));
      study('clock',clock);
      table(2.069,.37,1.494,1.066,.488);
      study('tea',()=>cups(1.844,.488,.452));
      book(2.52,.488,.268,accent);
      for (const a of side) {
        box(accent,2.069,.133,.37+a*1.115,.851,.183,.797);
        chest(a*2.039,-2.647,1.644,.562,.812);
        if (a>0) {
          vase(2.04,.812,-2.64,indigo);
          blooms(2.04,1.46,-2.64,0xe28ea3);
        } else {
          for (let i=0;i<3;i++) {
            box(i===1?0xd8b08d:cream,-2.03,.892+i*.16,-2.652,1.001-i*.05,.157,.494);
            box(accent,-1.76,.893+i*.16,-2.401,.045,.145,.013);
          }
        }
      }
      break;
    }
    case 'workshop': {
      rack(-2.04,pantry);
      rack(2.04,pantry);
      for(const a of side) {
        const x=a*2.084;
        table(x,.348,1.58,.962,.894,cedar);
        box(0x447264,x,.902,.345,1.349,.018,.733);
        for(let i=0;i<3;i++) {
          const px=x+a*(.47+i*.097);
          cyl(ink,px,.951,.498,.04,.334,.04,0,pi/2);
          cyl(i%2?red:brass,px,.952,.643,.052,.184,.052,0,pi/2);
        }
      }
      study('radio',()=>{
        box(0x923e2c,-1.94,1.182,.364,.859,.541,.322);
        box(cream,-1.94,1.182,.536,.778,.468,.043);
        disc(ink,-2.079,1.184,.566,.192,.027);
        for(let i=-3;i<=3;i++) box(cedar,-2.079,1.186+i*.045,.584,.268,.014,.01);
        box(ink,-1.715,1.281,.567,.243,.074,.03);
        for (const a of side) disc(brass,-1.716+a*.077,1.106,.599,.056,.062);
        cyl(ink,-2.157,1.721,.318,.011,.623,.011,.286);
      });
      study('camera',()=>{
        box(ink,1.893,1.09,.351,.598,.35,.281);
        box(0xb1bcc4,1.893,1.244,.351,.604,.079,.287);
        box(ink,1.893,1.303,.349,.182,.094,.252);
        disc(ink,1.9,1.096,.555,.15,.216);
        disc(0x8396a3,1.9,1.096,.673,.125,.036);
        disc(0x283856,1.9,1.096,.693,.098,.019);
        disc(0xabc8d7,1.857,1.133,.705,.023,.009);
        cyl(red,2.112,1.302,.358,.043,.043);
      });
      study('box',()=>{
        box(oak,-1.934,.413,1.488,1.154,.744,.89);
        box(straw,-1.934,.411,1.488,.211,.753,.902);
        box(cream,-1.615,.538,1.942,.289,.181,.017);
        for(let i=0;i<3;i++) box(ink,-1.615,.488+i*.043,1.956,.203,.013,.013);
      });
      clock();
      break;
    }
  }
  finish(decor, matte);
  finish(lights, paper);
  return meshes;
}
