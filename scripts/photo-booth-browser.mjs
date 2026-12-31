#!/usr/bin/env node
// Synthetic camera only: no real hardware, external API, backup or user image.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';
const root=path.resolve(import.meta.dirname,'..');
let origin=process.env.BUYO_URL,server,browser;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
if(origin){
  const url=new URL(origin);
  assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname),'Photo Booth QA is loopback-only');
  origin=url.origin;
}else{
  const sock=net.createServer();sock.listen(0,'127.0.0.1');await once(sock,'listening');
  const port=sock.address().port;await new Promise(resolve=>sock.close(resolve));
  origin=`http://127.0.0.1:${port}`;
  const client=path.join(root,'client');
  server=spawn(process.execPath,[path.join(client,'node_modules/vite/bin/vite.js'),'preview','--host','127.0.0.1','--port',String(port),'--strictPort'],{cwd:client,stdio:'inherit'});
}
async function waitServer(){
  for(let i=0;i<100;i++){
    if(server?.exitCode!==null&&server?.exitCode!==undefined)throw Error('Preview stopped');
    try{if((await fetch(origin,{signal:AbortSignal.timeout(1000)})).ok)return;}catch{}
    await sleep(250);
  }
  throw Error('Local preview unreachable');
}
async function checkStudio({size,touch,choice,count,frame,film,restyle,restyleCount,cancel}){
  const context=await browser.newContext({viewport:size,isMobile:touch,hasTouch:touch,deviceScaleFactor:1,permissions:['camera'],serviceWorkers:'block'});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
  await page.addInitScript(()=>{
    const old=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.qaCameraOpens=0;window.qaFrameTimes=[];window.qaBoothWorkerReplies=0;
    const NativeWorker=window.Worker;
    if(NativeWorker)window.Worker=new Proxy(NativeWorker,{construct(target,args){
      const worker=Reflect.construct(target,args);
      if(String(args[0]).includes('photoBoothPixels'))worker.addEventListener('message',e=>{
        if(e.data?.buffer instanceof ArrayBuffer)window.qaBoothWorkerReplies++;
      });
      return worker;
    }});
    navigator.mediaDevices.getUserMedia=(constraints)=>{window.qaCameraOpens++;return old(constraints);};
    const native=HTMLVideoElement.prototype.requestVideoFrameCallback;
    if(native)HTMLVideoElement.prototype.requestVideoFrameCallback=function(callback){
      return native.call(this,(now,meta)=>{window.qaFrameTimes.push(meta.mediaTime);callback(now,meta);});
    };
  });
  try{
    await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
    await page.getByRole('button',{name:'Chèn ảnh',exact:true}).click({timeout:15000});
    await page.getByText('Chụp hình',{exact:true}).click();
    const camera=page.getByRole('dialog',{name:'Chụp hình chèn vào ghi chú'});
    await camera.waitFor();
    await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
    await camera.getByRole('button',{name:'Photo Booth',exact:true}).click();
    const studio=camera.getByRole('region',{name:'Tùy chỉnh Photo Booth'});
    await studio.waitFor();
    const countdown=studio.getByRole('button',{name:'2 giây đếm ngược',exact:true});
    await countdown.click();
    assert.equal(await countdown.getAttribute('aria-pressed'),'true');
    const autoFlash=studio.getByRole('button',{name:'Flash tự động Photo Booth'});
    assert.equal(await autoFlash.getAttribute('aria-pressed'),'true');
    await autoFlash.click();assert.equal(await autoFlash.getAttribute('aria-pressed'),'false');
    await autoFlash.click();assert.equal(await autoFlash.getAttribute('aria-pressed'),'true');
    const button=name=>studio.getByRole('button',{name,exact:true});
    await button(choice).click();
    await button('Khung').click();
    await button('Khung '+frame).click();
    await button('Màu phim').click();
    await button('Màu phim '+film).click();
    assert.notEqual(await camera.locator('video').evaluate(v=>v.style.filter),'none');
    if(cancel){
      const openCount=await page.evaluate(()=>window.qaCameraOpens);
      const trackId=await camera.locator('video').evaluate(v=>v.srcObject.getVideoTracks()[0].id);
      await camera.getByRole('button',{name:'Chụp Photo Booth'}).click();
      await camera.getByRole('button',{name:'Hủy Photo Booth'}).click();
      await camera.getByRole('button',{name:'Chụp Photo Booth'}).waitFor();
      assert.equal(await page.evaluate(()=>window.qaCameraOpens),openCount,'Cancel must not reopen live camera');
      assert.equal(await camera.locator('video').evaluate(v=>v.srcObject.getVideoTracks()[0].id),trackId);
    }
    await page.evaluate(()=>{window.qaFrameTimes=[]});
    await camera.getByRole('button',{name:'Chụp Photo Booth'}).click();
    const shot=camera.getByRole('img',{name:'Ảnh Photo Booth'});
    await shot.waitFor({timeout:65000});
    await shot.evaluate(img=>img.decode());
    const initial=await shot.evaluate(img=>({src:img.src,width:img.naturalWidth,height:img.naturalHeight}));
    assert(initial.width>0&&initial.height>0&&initial.width<=3839&&initial.height<=3839&&initial.width*initial.height<=10000000,JSON.stringify(initial));
    if(process.env.BUYO_BOOTH_QA_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.BUYO_BOOTH_QA_SCREENSHOT_DIR,`booth-initial-${count}-${size.width}.png`)});
    if(size.height<480){
      const small=await shot.boundingBox();
      await camera.getByRole('button',{name:'Ẩn tùy chỉnh Photo Booth'}).click();
      await studio.waitFor({state:'detached'});
      const big=await shot.boundingBox();
      assert(big&&small&&big.height>small.height+40,'Landscape image review can expand without recapture');
      assert.equal(await shot.getAttribute('src'),initial.src);
      await camera.getByRole('button',{name:'Hiện tùy chỉnh Photo Booth'}).click();
      await studio.waitFor({state:'visible'});
    }
    const times=await page.evaluate(()=>window.qaFrameTimes);
    const workerReplies=await page.evaluate(()=>window.qaBoothWorkerReplies);
    assert(workerReplies>=count,'Photo Booth must process the captured tiles in the pixel worker: '+workerReplies);
    assert(times.length>=count,JSON.stringify(times));
    // Callback may fire repeatedly when a frame is stale; accepted exposures
    // must have at least count distinct presentation timestamps.
    assert(new Set(times).size>=count,JSON.stringify(times));
    await button('Bố cục').click();
    const wrongCount=button(count===6?'4 ảnh dọc':'6 ảnh 2×3');
    assert(await wrongCount.isDisabled(),'Cannot silently change the number of already captured frames');
    await button(restyle).click();
    await button('Khung').click();
    await button('Khung '+restyleCount).click();
    await button('Màu phim').click();
    await button('Màu phim Noir').click();
    await page.waitForFunction(previous=>{
      const img=[...document.querySelectorAll('img')].find(v=>v.alt==='Ảnh Photo Booth');
      const save=[...document.querySelectorAll('button')].find(v=>v.getAttribute('aria-label')==='Chèn vào ghi chú');
      return img?.src!==previous&&img?.complete&&img?.naturalWidth&&save&&!save.disabled;
    },initial.src,{timeout:40000});
    assert.equal(await button('Màu phim Noir').getAttribute('aria-pressed'),'true');
    const changed=await shot.evaluate((img,layoutLabel)=>{
      const canvas=document.createElement('canvas');canvas.width=20;canvas.height=20;
      const ctx=canvas.getContext('2d');
      const cx=layoutLabel==='4 ảnh dọc'?img.naturalWidth/2:img.naturalWidth/6;
      const cy=layoutLabel==='4 ảnh dọc'?img.naturalHeight/8:layoutLabel==='3 ảnh ngang'?img.naturalHeight/2:img.naturalHeight/4;
      const span=Math.max(20,Math.min(img.naturalWidth,img.naturalHeight)*.035);
      ctx.drawImage(img,cx-span/2,cy-span/2,span,span,0,0,20,20);
      const px=ctx.getImageData(0,0,20,20).data;
      let meanSpread=0;
      for(let i=0;i<px.length;i+=4)meanSpread+=Math.max(px[i],px[i+1],px[i+2])-Math.min(px[i],px[i+1],px[i+2]);
      return {width:img.naturalWidth,height:img.naturalHeight,meanSpread:meanSpread/400};
    },restyle);
    assert(changed.meanSpread<12,'Noir filter must be present in the actual rendered photo, not just CSS preview: '+JSON.stringify(changed));
    if(process.env.BUYO_BOOTH_QA_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.BUYO_BOOTH_QA_SCREENSHOT_DIR,`booth-${count}-${size.width}.png`)});
    assert.notDeepEqual({width:changed.width,height:changed.height},{width:initial.width,height:initial.height},'New layout must recompose without recapture');
    assert(await camera.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Camera viewport horizontal overflow');
    await camera.getByRole('button',{name:'Chèn vào ghi chú'}).click();
    await camera.waitFor({state:'detached',timeout:25000});
    const image=page.locator('[data-image-id]').first();await image.waitFor({timeout:20000});
    await page.reload({waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
    await page.locator('[data-image-id]').first().waitFor({timeout:20000});
    assert.deepEqual(errors,[]);
    console.log(`PASS ${size.width}×${size.height}: ${count} fresh frames, ${initial.width}×${initial.height} → ${changed.width}×${changed.height}, worker tiles, restyle, cancel/persistence, no JS error`);
  }finally{await context.close();}
}
try{
  await waitServer();
  browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'],...(process.env.BUYO_CHROMIUM_EXECUTABLE?{executablePath:process.env.BUYO_CHROMIUM_EXECUTABLE}:{})});
  await checkStudio({size:{width:1280,height:800},touch:false,choice:'4 ảnh 2×2',count:4,frame:'Sweetheart',film:'Golden',restyle:'4 ảnh dọc',restyleCount:'Darkroom',cancel:false});
  await checkStudio({size:{width:390,height:844},touch:true,choice:'6 ảnh 2×3',count:6,frame:'Stardust',film:'Soft Portrait',restyle:'6 ảnh 3×2',restyleCount:'Color Pop',cancel:true});
  await checkStudio({size:{width:844,height:390},touch:true,choice:'3 ảnh dọc',count:3,frame:'Botanical',film:'Instant',restyle:'3 ảnh ngang',restyleCount:'Film 35',cancel:false});
  console.log('3/3 Photo Booth real-browser synthetic camera scenarios PASS');
}finally{await browser?.close();server?.kill();}
