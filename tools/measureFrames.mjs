// Create a disposable, instrumented edition. Do not instrument the player's file.
// Run after pack.mjs, open the copy in a fresh private profile and use the
// same tab throughout. Never put the output in the release bundle.
import {readFileSync,writeFileSync} from 'node:fs';

// Load the preserved pre-lookdev bundle directly. Never replace the playable file to compare it.
const useV3=process.argv.includes('--v3');
const input=new URL(useV3?'../captures/AfterRain-v3.html':'../AfterRain.html',import.meta.url);
const output=new URL('../AfterRain-profile.html',import.meta.url);
const html=readFileSync(input,'utf8');
const anchor='  const imports = {};';
if (html.split(anchor).length!==2 || !html.includes('get ready() { return isReady; },'))
  throw Error('Không tìm thấy điểm đo trong bản đóng gói');
const hook=`  if (location.hash==='#v4base' || location.hash==='#v4end') (${lookdev.toString()})(sources);\n`;
writeFileSync(output,html.replace(anchor,()=>hook+anchor));
console.log(useV3
  ? 'Mốc lượt 3 · Mở AfterRain-profile.html?quality=high#v4base trong InPrivate.'
  : 'Bản hiện tại · Trong cùng tab, mở AfterRain-profile.html?quality=high#v4end rồi tải lại.');

// Local look development harness. Test only, run on an isolated browser profile.
function lookdev(sources) {
  const entry = 'src/main.js';
  const marker = 'get ready() { return isReady; },';
  if (!sources[entry].includes(marker)) throw Error('Thiếu điểm đo camera');
  sources[entry] = sources[entry].replace(marker, marker + ' enterVillage() {zone.enter(controller);},');
  const label = location.hash.slice(1);
  const key = 'lookdev-v4-baseline';
  const previous = label==='v4base'?null:JSON.parse(sessionStorage.getItem(key) || 'null');
  const shots = [
    ['Ngõ',12.2,0.46,1.14,-.23,-.145],
    ['Cổng',-21.8,0,1.57,0,-.095],
    ['Ghế',-29.05,0,1.57,-.03,-.248],
    ['Cửa',-29.65,3.18,1.57,-.77,.025],
  ];
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;z-index:20000;top:2px;left:2px;background:#10242c;color:white;font:16px/1.4 Consolas,monospace;white-space:pre-wrap;padding:6px;pointer-events:auto';
  document.body.append(panel);
  const raf = () => new Promise(resolve => requestAnimationFrame(resolve));
  const output = { label, shots:[], samples:[] };
  async function run() {
    panel.textContent='Đang khởi động phép đo…';
    while(!window.__alleyDebug?.ready) await raf();
    const api=window.__alleyDebug, cvs=document.getElementById('scene-canvas');
    const gl=cvs.getContext('webgl2'), info=gl.getExtension('WEBGL_debug_renderer_info');
    function describe() {
      const gpu=info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
      return [innerWidth,innerHeight,devicePixelRatio,cvs.width,cvs.height,location.search,gpu,navigator.userAgent.match(/Edg\/[\d.]+/)?.[0]].join(' | ');
    }
    const env=output.env=describe();
    if (new URLSearchParams(location.search).get('quality')!=='high' || !info || /SwiftShader|WARP|Microsoft Basic Render/i.test(env)) throw Error('Kiểm tra GPU hoặc preset '+env);
    if (previous && previous.env!==env) throw Error('Đổi môi trường '+env);
    while(!document.hasFocus() || document.hidden) {panel.textContent='Bấm vào trang để bắt đầu';await raf();}
    let invalid=false;
    for(const type of ['blur','resize','visibilitychange','pagehide']) window.addEventListener(type,()=>{invalid=true;},true);
    const fixedSize=[cvs.width,cvs.height];
    function check(){
      if(cvs.width!==fixedSize[0]||cvs.height!==fixedSize[1]||gl.drawingBufferWidth!==fixedSize[0]||gl.drawingBufferHeight!==fixedSize[1])
        throw Error('Canvas hoặc vùng vẽ WebGL không cố định');
      if(invalid||!document.hasFocus()||document.hidden||gl.isContextLost()||api.errors.length)
        throw Error('Loại mẫu, cần tải lại. '+api.errors.join(' '));
    }
    async function settle(period){
      const start=await raf();
      while((await raf())-start<period) check();
    }
    api.setIdleSway(false);
    for(const [i,shot] of shots.entries()){
      if(i===1) api.enterVillage();
      api.setView(...shot.slice(1));
      panel.textContent=label+' · '+shot[0]+' · làm nóng';
      await settle(i===3?2800:5000);
      const results=[];
      if(i<3) for(let j=1;j<=3;j++){
        panel.textContent=label+' · '+shot[0]+' · mẫu '+j+'/3';
        await settle(900);
        const frames=[];
        const start=await raf();
        let previousTime=start;
        do {
          const now=await raf();check();
          frames.push(now-previousTime);previousTime=now;
        }while(previousTime-start<5000);
        if(describe()!==env) throw Error('Thay đổi thiết bị hoặc kích thước');
        const count=frames.length;
        frames.sort((a,b)=>a-b);
        const median=(frames[Math.floor((count-1)/2)]+frames[Math.floor(count/2)])/2;
        const p95=frames[Math.ceil(count*.95)-1];
        results.push([count,(previousTime-start).toFixed(1),median.toFixed(2),p95.toFixed(2)].join('/'));
      }
      check();
      const state=api.stats(), c=state.camera;
      if ([c.z,c.u,c.y,c.yaw,c.pitch].some((v,j)=>Math.abs(v-shot[j+1])>0.001)) throw Error('Góc nhìn đã thay đổi');
      output.samples.push(shot[0]+' '+[c.z,c.u,c.y,c.yaw,c.pitch].map(n=>Number(n).toFixed(3)).join(',')+' | '+state.drawCalls+' lệnh | '+results.join('   '));
      const blob=await api.capture();
      const bmp=await createImageBitmap(blob);
      const frame=document.createElement('canvas');
      frame.width=bmp.width;frame.height=bmp.height;
      frame.getContext('2d').drawImage(bmp,0,0);
      bmp.close();
      output.shots.push(frame.toDataURL('image/jpeg',.942));
    }
    check();
    if(label==='v4base')sessionStorage.setItem(key,JSON.stringify(output));
    const rows=[env,'Góc z,u,y,yaw,pitch | số lệnh | khung/ms/median/p95',...output.samples,'Lỗi JS: '+api.errors.length+' · '+label];
    panel.textContent=rows.join('\n');
    panel.style.inset='0';
    panel.style.overflow='auto';
    const bar=document.createElement('div');bar.style.cssText='display:flex;gap:10px';panel.append(bar);
    const legend=document.createElement('span');legend.textContent=previous?'Trái · Gốc     /     Phải · Sau chỉnh     ':'Ảnh đo · ';bar.append(legend);
    const gallery=document.createElement('div');
    const show=(idx)=>{
      gallery.replaceChildren();
      const both=previous && label!=='v4base';
      for(const item of (both?[previous,output]:[output])){
        const image=document.createElement('img');
        image.src=item.shots[idx];image.alt=item.label+' '+shots[idx][0];
        image.style.cssText='display:inline-block;vertical-align:top;width:'+(both?'50%':'100%')+';max-height:76vh;object-fit:contain;';
        gallery.append(image);
      }
    };
    for(const [i,[name]] of shots.entries()){
      const button=document.createElement('button');
      button.style.cssText='color:black;background:white;font:17px Arial;padding:5px 16px;margin:2px;';
      button.textContent=name;
      button.onclick=()=>show(i);
      bar.append(button);
    }
    panel.append(gallery);show(0);
  }
  run().catch(error=>{panel.textContent='Không sử dụng kết quả · '+error.message});
}
