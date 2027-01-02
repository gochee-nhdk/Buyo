#!/usr/bin/env node
// Local built UI, synthetic front camera, separate browser profiles only.
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
const client=path.resolve(import.meta.dirname,'../client');
let server,browser;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sock=net.createServer();sock.listen(0,'127.0.0.1');await once(sock,'listening');const port=sock.address().port;await new Promise(r=>sock.close(r));
const origin=`http://127.0.0.1:${port}`;
server=spawn(process.execPath,[path.join(client,'node_modules/vite/bin/vite.js'),'preview','--host','127.0.0.1','--port',String(port),'--strictPort'],{cwd:client,stdio:'inherit'});
const white='rgb(255, 255, 255)';
async function context(theme,viewport,touch=false){
  const c=await browser.newContext({viewport,isMobile:touch,hasTouch:touch,permissions:['camera'],serviceWorkers:'block'});
  const p=await c.newPage(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
  await p.addInitScript(theme=>{
    localStorage.setItem('fm-ui-preferences',JSON.stringify({state:{theme,lowPowerMode:false,lowPowerModeUserSet:true,respectSystemReducedMotion:false},version:0}));
    const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia=async options=>{const s=await get(options);for(const t of s.getVideoTracks()){const read=t.getSettings.bind(t);t.getSettings=()=>({...read(),facingMode:'user'});}return s};
  },theme);
  await p.goto(origin+'/',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(theme=>document.documentElement.classList.contains('dark')===(theme==='dark'),theme);
  return {c,p,errors};
}
async function geometry(p){
  return p.locator('[data-camera-preview]').evaluate(el=>{
    const v=el.querySelector('video'),r=v.getBoundingClientRect(),ratio=v.videoWidth/v.videoHeight;
    const w=Math.min(r.width,r.height*ratio),h=w/ratio;
    return {x:r.x+(r.width-w)/2,y:r.y+(r.height-h)/2,w,h,stageH:r.height,ready:v.readyState,details:[...document.querySelectorAll(".booth-editor-heading,.booth-editor-context,[data-photo-booth-controls] [data-booth-rail-shell],[data-photo-booth-controls] [data-booth-rail-content]")].map(e=>[e.className.toString().split(" ").slice(0,2).join(" "),e.getBoundingClientRect().height])};
  });
}
async function stable(p,d,caption,trigger,base){
  await p.evaluate(()=>{
    window.qaStageSamples=[];window.qaStageSampleActive=true;
    const sample=()=>{
      if(!window.qaStageSampleActive)return;
      const v=document.querySelector('video'),r=v.getBoundingClientRect(),ratio=v.videoWidth/v.videoHeight;
      const w=Math.min(r.width,r.height*ratio),h=w/ratio;
      window.qaStageSamples.push({x:r.x+(r.width-w)/2,y:r.y+(r.height-h)/2,w,h});
      requestAnimationFrame(sample);
    };requestAnimationFrame(sample);
  });
  await trigger();await p.waitForTimeout(450);
  const result=await geometry(p);
  const samples=await p.evaluate(()=>{window.qaStageSampleActive=false;return window.qaStageSamples});
  assert(samples.length>0,'No sampled viewfinder frames');
  const delta=Math.max(...samples.flatMap(r=>['x','y','w','h'].map(k=>Math.abs(base[k]-r[k]))));
  console.log(caption,JSON.stringify({base,result,frames:samples.length,maximumDelta:delta}));
  for(const k of ['x','y','w','h'])assert(Math.abs(base[k]-result[k])<=1.5,caption+': '+k);
  if(caption!=='white fill disabled')assert(delta<=1.5,caption+' shifted on animation frame: '+delta);
  assert(await p.evaluate(()=>document.querySelector('video')===window.qaVideo&&document.querySelector('video').srcObject===window.qaStream),'Video and stream must survive option changes');
}
async function test(viewport,touch){
  const {c,p,errors}=await context('dark',viewport,touch);
  try{
    await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
    await p.getByRole('button',{name:'Chèn ảnh',exact:true}).click();
    await p.getByText('Chụp hình',{exact:true}).click();
    const d=p.getByRole('dialog',{name:'Chụp hình chèn vào ghi chú'});await d.waitFor();
    await p.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
    await p.waitForTimeout(400);
    for(const name of ["Đổi camera trước / sau","Đóng camera"]){
      const button=d.getByRole("button",{name});const r=await button.boundingBox();
      assert(r&&r.x>=0&&r.x+r.width<=viewport.width+1&&r.y+r.height<=viewport.height+1,name+JSON.stringify(r));
      if(touch)assert(r.width>=43&&r.height>=43,name+" touch target");
      assert(await button.evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}),name+" hit-test");
    }
    await p.evaluate(()=>{window.qaVideo=document.querySelector('video');window.qaStream=window.qaVideo.srcObject});let base=await geometry(p);
    await stable(p,d,'filter open',()=>d.getByRole('button',{name:'Màu chụp'}).click(),base);
    await stable(p,d,'select Camera filter',()=>d.getByRole('button',{name:'Camera màu Golden',exact:true}).click(),base);
    await stable(p,d,'timer open',()=>d.getByRole('button',{name:'Hẹn giờ chụp'}).click(),base);
    await stable(p,d,'timer close',()=>d.getByRole('button',{name:'Hẹn giờ chụp'}).click(),base);
    await d.getByRole('button',{name:'Đèn màn hình (không phải flash)'}).click();await p.waitForTimeout(450);
    const filled=await geometry(p);assert(filled.w<base.w&&filled.h<base.h,'Opt-in screen light intentionally scales the viewfinder');
    await stable(p,d,'white fill filter open',()=>d.getByRole('button',{name:'Màu chụp'}).click(),filled);
    await d.getByRole('button',{name:'Màu chụp'}).click();
    await stable(p,d,'white fill disabled',()=>d.getByRole('button',{name:'Đèn màn hình (không phải flash)'}).click(),base);
    await d.getByRole('tab',{name:'BuyoBooth',exact:true}).click();await p.waitForTimeout(400);
    base=await geometry(p);
    const studio=d.getByRole('region',{name:'Tùy chỉnh BuyoBooth'});
    for(const name of ['Khung','Màu phim'])await stable(p,d,'booth '+name,()=>studio.getByRole('tab',{name,exact:true}).click(),base);
    await stable(p,d,'booth film family',()=>studio.getByRole('button',{name:'Chân dung',exact:true}).click(),base);
    await stable(p,d,'booth layout',()=>studio.getByRole('tab',{name:'Bố cục',exact:true}).click(),base);
    if(process.env.BUYO_CAMERA_UX_SCREENSHOT_DIR)await p.screenshot({path:path.join(process.env.BUYO_CAMERA_UX_SCREENSHOT_DIR,`stage-${viewport.width}.png`)});
    assert.deepEqual(errors,[]);console.log('PASS stable Camera and BuyoBooth geometry',viewport);
  }finally{await c.close()}
}
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin,{signal:AbortSignal.timeout(1000)})).ok)break;}catch{}await sleep(250)}
 browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'],...(process.env.BUYO_CHROMIUM_EXECUTABLE?{executablePath:process.env.BUYO_CHROMIUM_EXECUTABLE}:{})});
 for(const [viewport,touch] of [[{width:1540,height:860},false],[{width:390,height:844},true],[{width:320,height:640},true],[{width:844,height:390},true]])await test(viewport,touch);
}finally{await browser?.close();server?.kill()}
