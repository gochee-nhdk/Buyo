#!/usr/bin/env node
// Synthetic camera only: no real hardware, external API, backup or user image.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import { chromium } from 'playwright-core';
const root=path.resolve(import.meta.dirname,'..');
let origin=process.env.BUYO_URL,server,browser;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
if(origin){
  const url=new URL(origin);
  assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname),'BuyoBooth QA is loopback-only');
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
async function checkStudio({size,touch,choice,count,frame,film,restyle,restyleCount,cancel,recover=false}){
  const context=await browser.newContext({viewport:size,isMobile:touch,hasTouch:touch,deviceScaleFactor:1,permissions:['camera'],serviceWorkers:'block',acceptDownloads:true});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
  await page.addInitScript(({front})=>{
    const old=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.qaCameraOpens=0;window.qaFrameTimes=[];window.qaBoothWorkerReplies=0;window.qaJpegEncodes=0;
    const encode=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(cb,type,quality){
      if(type==='image/jpeg'&&this.width>100&&this.height>100)window.qaJpegEncodes++;
      return encode.call(this,cb,type,quality);
    };
    const NativeWorker=window.Worker;
    if(NativeWorker)window.Worker=new Proxy(NativeWorker,{construct(target,args){
      const worker=Reflect.construct(target,args);
      if(String(args[0]).includes('photoBoothPixels'))worker.addEventListener('message',e=>{
        if(e.data?.buffer instanceof ArrayBuffer)window.qaBoothWorkerReplies++;
      });
      return worker;
    }});
    navigator.mediaDevices.getUserMedia=async constraints=>{
      window.qaCameraOpens++;const stream=await old(constraints);
      if(front){for(const t of stream.getVideoTracks()){const get=t.getSettings.bind(t);t.getSettings=()=>({...get(),facingMode:'user'});}}
      return stream;
    };
    const native=HTMLVideoElement.prototype.requestVideoFrameCallback;
    if(native)HTMLVideoElement.prototype.requestVideoFrameCallback=function(callback){
      return native.call(this,(now,meta)=>{window.qaFrameTimes.push(meta.mediaTime);callback(now,meta);});
    };
  },{front:recover});
  try{
    await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
    await page.getByRole('button',{name:'Chèn ảnh',exact:true}).click({timeout:15000});
    await page.getByText('Chụp hình',{exact:true}).click();
    const camera=page.getByRole('dialog',{name:'Chụp hình chèn vào ghi chú'});
    await camera.waitFor();
    await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
    const mode=camera.getByRole('tablist',{name:'Chế độ chụp'});
    const cameraTab=mode.getByRole('tab',{name:'Camera',exact:true});
    const boothTab=mode.getByRole('tab',{name:'BuyoBooth',exact:true});
    assert.equal(await cameraTab.getAttribute('aria-selected'),'true');
    const trackIdBefore=await camera.locator('video').evaluate(v=>v.srcObject.getVideoTracks()[0].id);
    for(let i=0;i<3;i++){await boothTab.click();await cameraTab.click();}
    assert.equal(await camera.locator('video').evaluate(v=>v.srcObject.getVideoTracks()[0].id),trackIdBefore,'Mode switch must retain the same camera stream');
    assert.equal(await page.evaluate(()=>window.qaCameraOpens),1);
    await boothTab.click();
    assert.equal(await boothTab.getAttribute('aria-selected'),'true');
    const studio=camera.getByRole('region',{name:'Tùy chỉnh BuyoBooth'});
    await studio.waitFor();
    const live=await camera.locator('video').boundingBox();
    assert(live&&live.height>=110&&live.width>=120,'Camera preview must remain usable: '+JSON.stringify(live));
    const countdown=studio.getByRole('button',{name:recover?'5 giây đếm ngược':'2 giây đếm ngược',exact:true});
    await countdown.click();
    assert.equal(await countdown.getAttribute('aria-pressed'),'true');
    const autoFlash=studio.getByRole('button',{name:'Flash tự động BuyoBooth'});
    assert.equal(await autoFlash.getAttribute('aria-pressed'),'true');
    await autoFlash.click();assert.equal(await autoFlash.getAttribute('aria-pressed'),'false');
    await autoFlash.click();assert.equal(await autoFlash.getAttribute('aria-pressed'),'true');
    const button=name=>studio.getByRole('button',{name,exact:true});
    await button(choice).click();
    await studio.getByRole('tab',{name:'Khung',exact:true}).click();
    await button('Khung '+frame).click();
    await studio.getByRole('tab',{name:'Màu phim',exact:true}).click();
    await button('Màu phim '+film).click();
    assert.notEqual(await camera.locator('video').evaluate(v=>v.style.filter),'none');
    if(cancel){
      const openCount=await page.evaluate(()=>window.qaCameraOpens);
      const trackId=await camera.locator('video').evaluate(v=>v.srcObject.getVideoTracks()[0].id);
      await camera.getByRole('button',{name:'Chụp BuyoBooth'}).click();
      await camera.getByRole('button',{name:'Hủy BuyoBooth'}).click();
      await camera.getByRole('button',{name:'Chụp BuyoBooth'}).waitFor();
      assert.equal(await page.evaluate(()=>window.qaCameraOpens),openCount,'Cancel must not reopen live camera');
      assert.equal(await camera.locator('video').evaluate(v=>v.srcObject.getVideoTracks()[0].id),trackId);
    }
    await page.evaluate(()=>{window.qaFrameTimes=[]});
    if(recover){
      // Inject real camera canvas encoding failure on the third exposure
      // twice; preserve 1–2, retry once, then explicitly resume at 3.
      await page.evaluate(()=>{
        const orig=HTMLCanvasElement.prototype.toBlob;let calls=0;
        HTMLCanvasElement.prototype.toBlob=function(cb,type,quality){
          if(type==='image/jpeg'&&this.width>100&&this.height>100){
            calls++;if(calls===3||calls===4){queueMicrotask(()=>cb(null));return;}
          }
          return orig.call(this,cb,type,quality);
        };
      });
    }
    await camera.getByRole('button',{name:'Chụp BuyoBooth'}).click();
    if(recover){
      await camera.getByText(/Đã giữ 2\/6 ảnh/).waitFor({timeout:65000});
      assert.equal(await page.evaluate(()=>window.qaCameraOpens),1);
      assert.equal(await camera.locator('video').evaluate(v=>v.srcObject.getVideoTracks()[0].id),trackIdBefore);
      await camera.getByRole('button',{name:'Chụp BuyoBooth'}).click();
    }
    const shot=camera.getByRole('img',{name:'Ảnh BuyoBooth'});
    await shot.waitFor({timeout:65000});
    await page.waitForFunction(()=>Boolean(document.querySelector('[data-booth-preview]')?.dataset.boothDesign));
    const initial=await shot.evaluate(canvas=>({key:canvas.dataset.boothDesign,quality:canvas.dataset.boothQuality,width:canvas.width,height:canvas.height}));
    assert(initial.width>0&&initial.height>0&&initial.width<=(initial.quality==='high'?2048:1100)&&initial.height<=(initial.quality==='high'?2048:1100)&&initial.width*initial.height<=(initial.quality==='high'?2400000:650000),JSON.stringify(initial));
    assert.equal(await page.evaluate(()=>window.qaBoothWorkerReplies),0,'No full-resolution worker processing before Save');
    const originalEncodes=await page.evaluate(()=>window.qaJpegEncodes);
    if(process.env.BUYO_BOOTH_QA_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.BUYO_BOOTH_QA_SCREENSHOT_DIR,`booth-initial-${count}-${size.width}.png`)});
    if(size.height<480){
      const small=await shot.boundingBox();
      await camera.getByRole('button',{name:'Ẩn tùy chỉnh BuyoBooth'}).click();
      await studio.waitFor({state:'detached'});
      const big=await shot.boundingBox();
      assert(big&&small&&(big.height>small.height+40||big.width>small.width+40),'Landscape image review can expand without recapture');
      assert.equal(await shot.evaluate(canvas=>canvas.dataset.boothDesign),initial.key);
      await camera.getByRole('button',{name:'Hiện tùy chỉnh BuyoBooth'}).click();
      await studio.waitFor({state:'visible'});
    }
    const times=await page.evaluate(()=>window.qaFrameTimes);
    assert(times.length>=count,JSON.stringify(times));
    // Callback may fire repeatedly when a frame is stale; accepted exposures
    // must have at least count distinct presentation timestamps.
    assert(new Set(times).size>=count,JSON.stringify(times));
    await studio.getByRole('tab',{name:'Bố cục',exact:true}).click();
    const wrongCount=button(count===6?'4 ảnh dọc':'6 ảnh 2×3');
    assert(await wrongCount.count()===0||await wrongCount.isDisabled(),'Cannot silently change the number of already captured frames');
    const latencies=[];
    const pick=async label=>{
      const oldKey=await shot.evaluate(canvas=>canvas.dataset.boothDesign);
      await page.evaluate(oldKey=>{
        window.qaClickTime=0;window.qaStyleTiming=null;
        const canvas=document.querySelector('[data-booth-preview]');
        document.addEventListener('click',()=>window.qaClickTime=performance.now(),{capture:true,once:true});
        const observer=new MutationObserver(()=>{
          if(!window.qaClickTime||canvas.dataset.boothDesign===oldKey)return;
          const rendered=performance.now()-window.qaClickTime;observer.disconnect();
          requestAnimationFrame(()=>{window.qaStyleTiming={rendered,frame:performance.now()-window.qaClickTime};});
        });
        observer.observe(canvas,{attributes:true,attributeFilter:['data-booth-design']});
      },oldKey);
      await button(label).click();
      await page.waitForFunction(key=>document.querySelector('[data-booth-preview]')?.dataset.boothDesign!==key&&window.qaStyleTiming,oldKey,{timeout:2000});
      const latency=await page.evaluate(()=>window.qaStyleTiming);
      latencies.push({rendered:Math.round(latency.rendered),frame:Math.round(latency.frame)});
      assert(await camera.getByRole('button',{name:'Chèn vào ghi chú'}).isEnabled(),'Save must stay available after selecting a style');
    };
    await pick(restyle);
    await studio.getByRole('tab',{name:'Khung',exact:true}).click();
    await pick('Khung '+restyleCount);
    await studio.getByRole('tab',{name:'Màu phim',exact:true}).click();
    for(const look of ['Journal','Vivid 100','Portrait 400','Noir'])await pick('Màu phim '+look);
    assert.equal(await button('Màu phim Noir').getAttribute('aria-pressed'),'true');
    assert.equal(await page.evaluate(()=>window.qaBoothWorkerReplies),0,'Selection must not run the large image worker');
    assert.equal(await page.evaluate(()=>window.qaJpegEncodes),originalEncodes,'Selection must not JPEG encode');
    assert(latencies.every(v=>v.rendered<500&&v.frame<800),'Bounded preview unexpectedly blocked: '+JSON.stringify(latencies));
    const changed=await shot.evaluate((img,layoutLabel)=>{
      const canvas=document.createElement('canvas');canvas.width=20;canvas.height=20;
      const ctx=canvas.getContext('2d');
      const cx=layoutLabel==='4 ảnh dọc'?img.width/2:img.width/6;
      const cy=layoutLabel==='4 ảnh dọc'?img.height/8:layoutLabel==='3 ảnh ngang'?img.height/2:img.height/4;
      const span=Math.max(12,Math.min(img.width,img.height)*.035);
      ctx.drawImage(img,cx-span/2,cy-span/2,span,span,0,0,20,20);
      const px=ctx.getImageData(0,0,20,20).data;
      let meanSpread=0;
      for(let i=0;i<px.length;i+=4)meanSpread+=Math.max(px[i],px[i+1],px[i+2])-Math.min(px[i],px[i+1],px[i+2]);
      return {width:img.width,height:img.height,meanSpread:meanSpread/400};
    },restyle);
    assert(changed.meanSpread<12,'Noir preview must actually be drawn: '+JSON.stringify(changed));
    // Wait for the independently upgraded exact latest review on a real browser.
    // This high tier is never the stored output and must not trigger final JPEG encoding.
    const selectedKey=await shot.evaluate(canvas=>canvas.dataset.boothDesign);
    await page.waitForFunction(key=>{const canvas=document.querySelector('[data-booth-preview]');return canvas?.dataset.boothQuality==='high'&&canvas.dataset.boothDesign===key},selectedKey,{timeout:30000});
    const refined=await shot.evaluate(canvas=>({width:canvas.width,height:canvas.height,quality:canvas.dataset.boothQuality,key:canvas.dataset.boothDesign}));
    assert(refined.width*refined.height<=2400000&&Math.max(refined.width,refined.height)<=2048,JSON.stringify(refined));
    assert.equal(refined.key,selectedKey);
    assert(refined.width>=changed.width&&refined.height>=changed.height,'High tier unexpectedly shrank preview '+JSON.stringify({changed,refined}));
    assert.equal(await page.evaluate(()=>window.qaJpegEncodes),originalEncodes);
    assert.equal(await page.evaluate(()=>window.qaBoothWorkerReplies),0);
    console.log('PASS high-quality progressive preview',JSON.stringify(refined));

    if(process.env.BUYO_BOOTH_QA_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.BUYO_BOOTH_QA_SCREENSHOT_DIR,`booth-${count}-${size.width}.png`)});
    assert.notDeepEqual({width:changed.width,height:changed.height},{width:initial.width,height:initial.height},'New layout must recompose without recapture');
    assert(await camera.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'Camera viewport horizontal overflow');
    await camera.getByRole('button',{name:'Chèn vào ghi chú'}).click();
    await camera.waitFor({state:'detached',timeout:45000});
    const workerReplies=await page.evaluate(()=>window.qaBoothWorkerReplies);
    assert(workerReplies>=count,'Full-resolution worker runs only on explicit Save: '+workerReplies);
    const image=page.locator('[data-image-id]').first();await image.waitFor({timeout:20000});
    const saved=await image.evaluate(async(el,layoutLabel)=>{
      const img=el instanceof HTMLImageElement?el:el.querySelector('img');
      if(!img)throw Error('Saved image not found');
      await img.decode();const canvas=document.createElement('canvas');canvas.width=20;canvas.height=20;
      const ctx=canvas.getContext('2d');const cx=layoutLabel==='4 ảnh dọc'?img.naturalWidth/2:img.naturalWidth/6;
      const cy=layoutLabel==='4 ảnh dọc'?img.naturalHeight/8:layoutLabel==='3 ảnh ngang'?img.naturalHeight/2:img.naturalHeight/4;
      const span=Math.max(12,Math.min(img.naturalWidth,img.naturalHeight)*.035);
      ctx.drawImage(img,cx-span/2,cy-span/2,span,span,0,0,20,20);
      const px=ctx.getImageData(0,0,20,20).data;let spread=0;
      for(let i=0;i<px.length;i+=4)spread+=Math.max(px[i],px[i+1],px[i+2])-Math.min(px[i],px[i+1],px[i+2]);
      return {width:img.naturalWidth,height:img.naturalHeight,spread:spread/400};
    },restyle);
    assert(Math.max(saved.width,saved.height)<=1280&&Math.min(saved.width,saved.height)<=720,'Note inline display must stay HD: '+JSON.stringify(saved));
    assert(saved.spread<12,'Saved preview must contain the selected Noir look: '+JSON.stringify(saved));
    // The rendered Note is intentionally lightweight. Verify the actual original
    // via the user's download action instead of treating preview pixels as export.
    await image.click();
    const lightbox=page.getByRole('dialog',{name:'Xem ảnh chi tiết'});
    await lightbox.waitFor();
    const [download]=await Promise.all([page.waitForEvent('download'),lightbox.getByRole('button',{name:'Tải ảnh về máy'}).click()]);
    const originalBytes=await readFile(await download.path());
    const original=await page.evaluate(async({b64,layoutLabel})=>{
      const binary=atob(b64),bytes=Uint8Array.from(binary,ch=>ch.charCodeAt(0));
      const bmp=await createImageBitmap(new Blob([bytes],{type:'image/jpeg'}));
      try{
        const canvas=document.createElement('canvas');canvas.width=20;canvas.height=20;
        const ctx=canvas.getContext('2d');const cx=layoutLabel==='4 ảnh dọc'?bmp.width/2:bmp.width/6;
        const cy=layoutLabel==='4 ảnh dọc'?bmp.height/8:layoutLabel==='3 ảnh ngang'?bmp.height/2:bmp.height/4;
        const span=Math.max(12,Math.min(bmp.width,bmp.height)*.035);
        ctx.drawImage(bmp,cx-span/2,cy-span/2,span,span,0,0,20,20);
        const px=ctx.getImageData(0,0,20,20).data;let spread=0;
        for(let i=0;i<px.length;i+=4)spread+=Math.max(px[i],px[i+1],px[i+2])-Math.min(px[i],px[i+1],px[i+2]);
        return {width:bmp.width,height:bmp.height,spread:spread/400};
      }finally{bmp.close();}
    },{b64:originalBytes.toString('base64'),layoutLabel:restyle});
    assert(original.width>=saved.width&&original.height>=saved.height&&original.width*original.height<=10000000&&Math.max(original.width,original.height)<=3839,JSON.stringify({saved,original}));
    assert(original.spread<12,'Downloaded full-quality photo must contain the selected Noir look: '+JSON.stringify(original));
    assert(original.width>=changed.width&&original.height>=changed.height,'Full export must be at least as detailed as the review: '+JSON.stringify({original,changed}));
    await lightbox.getByRole('button',{name:'Đóng xem ảnh'}).click();
    console.log('PASS HD preview / full-quality original download',JSON.stringify({saved,original,bytes:originalBytes.length}));
    await page.reload({waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
    await page.locator('[data-image-id]').first().waitFor({timeout:20000});
    assert.deepEqual(errors,[]);
    console.log(`PASS ${size.width}×${size.height}: ${count} fresh frames, ${initial.width}×${initial.height} → ${changed.width}×${changed.height}, worker tiles only on Save, preview click-to-frame ${JSON.stringify(latencies)}ms, HD ${saved.width}×${saved.height}, downloaded ${original.width}×${original.height}, cancel/persistence, no JS error`);
  }finally{await context.close();}
}
async function checkCameraMode(){
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,permissions:['camera'],serviceWorkers:'block',acceptDownloads:true});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
  try{
    await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
    await page.getByRole('button',{name:'Chèn ảnh',exact:true}).click();
    await page.getByText('Chụp hình',{exact:true}).click();
    const camera=page.getByRole('dialog',{name:'Chụp hình chèn vào ghi chú'});
    await camera.waitFor();
    await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
    const stream=await camera.locator('video').evaluate(v=>v.srcObject.getVideoTracks()[0].id);
    await camera.getByRole('button',{name:'Hẹn giờ chụp'}).click();
    await camera.getByRole('button',{name:'Camera 2 giây'}).click();
    await camera.getByRole('button',{name:'Màu chụp'}).click();
    await camera.getByRole('button',{name:'Camera màu Noir'}).click();
    assert.notEqual(await camera.locator('video').evaluate(v=>v.style.filter),'none');
    await camera.getByRole('button',{name:'Chụp ảnh'}).click();
    await camera.getByRole('button',{name:'Hủy hẹn giờ chụp'}).click();
    await camera.getByRole('button',{name:'Chụp ảnh'}).waitFor();
    assert.equal(await camera.locator('video').evaluate(v=>v.srcObject.getVideoTracks()[0].id),stream);
    await camera.getByRole('button',{name:'Chụp ảnh'}).click();
    const final=camera.getByRole('img',{name:'Ảnh vừa chụp'});
    await final.waitFor({timeout:30000});
    const spread=await final.evaluate(img=>{
      const c=document.createElement('canvas');c.width=40;c.height=40;
      const ctx=c.getContext('2d');ctx.drawImage(img,0,0,40,40);
      const px=ctx.getImageData(0,0,40,40).data;let delta=0;
      for(let i=0;i<px.length;i+=4)delta+=Math.max(px[i],px[i+1],px[i+2])-Math.min(px[i],px[i+1],px[i+2]);
      return delta/1600;
    });
    assert(spread<12,'Noir Camera filter must be baked into the captured output, not preview only: '+spread);
    await camera.getByRole('button',{name:'Chèn vào ghi chú'}).click();
    await camera.waitFor({state:'detached',timeout:25000});
    await page.locator('[data-image-id]').first().waitFor({timeout:20000});
    assert.deepEqual(errors,[]);
    console.log('PASS Camera mobile: timer, cancel same-track, live Noir filter and saved grayscale JPEG');
  }finally{await context.close();}
}
try{
  await waitServer();
  browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'],...(process.env.BUYO_CHROMIUM_EXECUTABLE?{executablePath:process.env.BUYO_CHROMIUM_EXECUTABLE}:{})});
  await checkCameraMode();
  await checkStudio({size:{width:1280,height:800},touch:false,choice:'4 ảnh Gallery',count:4,frame:'Champagne',film:'Golden',restyle:'4 ảnh dọc',restyleCount:'Darkroom',cancel:false});
  await checkStudio({size:{width:390,height:844},touch:true,choice:'6 ảnh Bento',count:6,frame:'Moonlight',film:'Soft Portrait',restyle:'6 ảnh 3×2',restyleCount:'Color Pop',cancel:true,recover:true});
  await checkStudio({size:{width:844,height:390},touch:true,choice:'3 ảnh dọc',count:3,frame:'Botanical',film:'Instant',restyle:'3 ảnh Hero',restyleCount:'Sakura',cancel:false});
  console.log('3/3 BuyoBooth real-browser synthetic camera scenarios PASS');
}finally{await browser?.close();server?.kill();}
