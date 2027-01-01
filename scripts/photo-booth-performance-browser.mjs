#!/usr/bin/env node
// Synthetic camera with instrumented main-thread work only; not a device heat/FPS test.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const origin=new URL(process.env.BUYO_URL??'http://127.0.0.1:4196').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only');
const reportOnly=process.env.BUYO_PERF_REPORT_ONLY==='1';
const browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'],...(process.env.BUYO_CHROMIUM_EXECUTABLE?{executablePath:process.env.BUYO_CHROMIUM_EXECUTABLE}:{})});
try{
 for(const [width,height,touch] of [[1280,800,false],[390,844,true]]){
  const context=await browser.newContext({viewport:{width,height},isMobile:touch,hasTouch:touch,deviceScaleFactor:1,permissions:['camera'],serviceWorkers:'block'});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
  await page.addInitScript(()=>{
   window.qa={tracks:[],readsWhileLive:0,readPixelsWhileLive:0,readsSave:0,workerDecodePreview:0,workerDecodeSave:0,longTasks:[],raf:[],last:0,phase:'boot'};
   const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
   navigator.mediaDevices.getUserMedia=async constraints=>{
    const stream=await get(constraints);window.qa.tracks.push(...stream.getVideoTracks());return stream;
   };
   const NativeWorker=window.Worker;
   if(NativeWorker)window.Worker=new Proxy(NativeWorker,{construct(target,args){
    const worker=Reflect.construct(target,args);
    const raw=worker.postMessage.bind(worker);
    worker.postMessage=(message,...rest)=>{
     if(message?.blob instanceof Blob&&String(args[0]).includes('photoBoothPreview'))window.qa.workerDecodePreview++;
     if(message?.blob instanceof Blob&&String(args[0]).includes('photoBoothPixels'))window.qa.workerDecodeSave++;
     return raw(message,...rest);
    };return worker;
   }});
   const read=CanvasRenderingContext2D.prototype.getImageData;
   CanvasRenderingContext2D.prototype.getImageData=function(x,y,w,h,...rest){
    if(window.qa.phase==='capture'&&w*h>10000&&window.qa.tracks.some(t=>t.readyState==='live')){
     window.qa.readsWhileLive++;window.qa.readPixelsWhileLive+=w*h;
    }
    if(window.qa.phase==='save'&&w*h>10000)window.qa.readsSave++;
    return read.call(this,x,y,w,h,...rest);
   };
   if(PerformanceObserver.supportedEntryTypes?.includes('longtask')) new PerformanceObserver(list=>{
    for(const e of list.getEntries())window.qa.longTasks.push({phase:window.qa.phase,duration:e.duration});
   }).observe({type:'longtask',buffered:false});
   const tick=now=>{if(window.qa.last&&window.qa.phase!=='boot')window.qa.raf.push({phase:window.qa.phase,gap:now-window.qa.last});window.qa.last=now;requestAnimationFrame(tick);};
   requestAnimationFrame(tick);
  });
  try{
   await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
   await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
   await page.getByRole('button',{name:'Chèn ảnh',exact:true}).click({timeout:15000});
   await page.getByText('Chụp hình',{exact:true}).click();
   const camera=page.getByRole('dialog',{name:'Chụp hình chèn vào ghi chú'});
   await camera.waitFor();await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
   const settings=await page.evaluate(()=>{const v=document.querySelector('video');return {width:v.videoWidth,height:v.videoHeight,frameRate:window.qa.tracks[0].getSettings().frameRate??null};});
   await camera.getByRole('tab',{name:'BuyoBooth',exact:true}).click();
   const studio=camera.getByRole('region',{name:'Tùy chỉnh BuyoBooth'});
   await studio.getByRole('button',{name:'2 giây đếm ngược',exact:true}).click();
   await studio.getByRole('button',{name:'Flash tự động BuyoBooth'}).click();
   await studio.getByRole('tab',{name:'Màu phim',exact:true}).click();
   await studio.getByRole('button',{name:'Màu phim Golden',exact:true}).click();
   await page.evaluate(()=>{window.qa.phase='capture';window.qa.started=performance.now()});
   await camera.getByRole('button',{name:'Chụp BuyoBooth'}).click();
   await camera.getByRole('button',{name:'Hủy BuyoBooth'}).waitFor();
   const obscured=await page.evaluate(()=>{
    const countdown=document.querySelector('[data-booth-countdown]')??document.querySelector('.booth-capture-overlay-enter');
    const view=document.querySelector('[data-camera-preview]');
    if(!countdown||!view)return null;
    const a=countdown.getBoundingClientRect(),b=view.getBoundingClientRect();
    return Math.max(0,Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0,Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top));
   });
   const shot=camera.getByRole('img',{name:'Ảnh BuyoBooth'});
   await shot.waitFor({timeout:50000});
   await page.waitForFunction(()=>Boolean(document.querySelector('[data-booth-preview]')?.dataset.boothDesign));
   const captured=await page.evaluate(()=>({elapsed:Math.round(performance.now()-window.qa.started),tracksStopped:window.qa.tracks.every(t=>t.readyState==='ended'),readsWhileLive:window.qa.readsWhileLive,readPixelsWhileLive:window.qa.readPixelsWhileLive}));
   await page.evaluate(()=>{window.qa.phase='review';});
   for(const label of ['Noir','Portrait 400','Vivid 100','Journal']){
    await studio.getByRole('button',{name:'Màu phim '+label,exact:true}).click();
   }
   await page.waitForFunction(()=>document.querySelector('[data-booth-preview]')?.dataset.boothQuality==='high',{},{timeout:30000});
   const review=await shot.evaluate(c=>({width:c.width,height:c.height,key:c.dataset.boothDesign}));
   await page.evaluate(()=>{window.qa.phase='save';window.qa.saveStart=performance.now();});
   await camera.getByRole('button',{name:'Chèn vào ghi chú'}).click();
   await camera.waitFor({state:'detached',timeout:45000});
   await page.locator('[data-image-id]').first().waitFor({timeout:20000});
   const metrics=await page.evaluate(()=>{
    const summary={};for(const phase of ['capture','review','save']){
     const gaps=window.qa.raf.filter(v=>v.phase===phase).map(v=>v.gap).sort((a,b)=>a-b);
     const tasks=window.qa.longTasks.filter(v=>v.phase===phase);
     summary[phase]={rafSamples:gaps.length,p95:Math.round(gaps[Math.floor(gaps.length*.95)]||0),max:Math.round(gaps.at(-1)||0),longTasks:tasks.length,longTaskMs:Math.round(tasks.reduce((v,e)=>v+e.duration,0))};
    }
    return {saveMs:Math.round(performance.now()-window.qa.saveStart),readsSave:window.qa.readsSave,workerDecodePreview:window.qa.workerDecodePreview,workerDecodeSave:window.qa.workerDecodeSave,summary};
   });
   console.log(JSON.stringify({width,height,camera:[settings.width,settings.height,settings.frameRate],obscured,captured,review,...metrics,errors}));
   assert.deepEqual(errors,[]);assert(captured.tracksStopped);
   if(!reportOnly){assert.equal(obscured,0,'Countdown occupies controls, never camera viewfinder');assert.equal(captured.readsWhileLive,0,'No preview processing while camera running');assert(metrics.workerDecodePreview>=3,'Worker-native preview decode');assert(metrics.workerDecodeSave>=3,'Worker-native export decode');}
  }finally{await context.close();}
 }
}finally{await browser.close();}
