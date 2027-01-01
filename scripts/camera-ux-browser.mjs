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
const color=(p,key)=>p.locator('['+key+']').evaluate(el=>getComputedStyle(el).backgroundColor);
async function square(button,label){
  const r=await button.boundingBox();
  assert(r&&Math.abs(r.width-r.height)<=1.5,label+JSON.stringify(r));
}
async function wheel(p,rail){
  await rail.waitFor();
  await rail.evaluate(el=>el.scrollLeft=0);
  const r=await rail.boundingBox();assert(r);
  await p.mouse.move(r.x+r.width*.5,r.y+r.height*.5);
  await p.mouse.wheel(0,254);
  await p.waitForFunction(el=>el.scrollLeft>0,await rail.elementHandle(),{timeout:4000});
  // Reverse with the natural vertical wheel; no theme or page scroll side effect.
  const after=await rail.evaluate(el=>el.scrollLeft);
  await p.mouse.wheel(0,-150);
  await p.waitForFunction(({el,after})=>el.scrollLeft<after,{el:await rail.elementHandle(),after},{timeout:4000});
  return after;
}
async function camera(theme,viewport,touch=false){
  const {c,p,errors}=await context(theme,viewport,touch);
  try{
    await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
    await p.getByRole('button',{name:'Chèn ảnh',exact:true}).click();
    await p.getByText('Chụp hình',{exact:true}).click();
    const d=p.getByRole('dialog',{name:'Chụp hình chèn vào ghi chú'});await d.waitFor();
    await p.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
    assert.equal(await color(p,'data-camera-shutter-core'),white,'Shutter white regardless of workspace theme');
    await square(d.getByRole('button',{name:'Đóng camera'}),'close icon');
    await square(d.getByRole('button',{name:'Đèn màn hình (không phải flash)'}),'fill icon');
    await d.getByRole('button',{name:'Đèn màn hình (không phải flash)'}).click();
    await p.waitForTimeout(450);
    for(const key of ['data-camera-surround','data-camera-preview','data-camera-shutterbar'])assert.equal(await color(p,key),white,'Steady screen fill is physically white: '+key);
    assert.notEqual(await color(p,'data-camera-shutter-core'),white,'Shutter contrast on white fill');
    await d.getByRole('button',{name:'Đèn màn hình (không phải flash)'}).click();
    await p.waitForTimeout(450);
    if(!touch){
      await d.getByRole('button',{name:'Màu chụp'}).click();
      const rail=d.getByRole('group',{name:'Filter Camera',exact:true});
      console.log('Normal Camera wheel',theme,await wheel(p,rail));
      await d.getByRole('button',{name:'Màu chụp'}).click();
      await d.getByRole('tab',{name:'BuyoBooth',exact:true}).click();
      const studio=d.getByRole('region',{name:'Tùy chỉnh BuyoBooth'});
      for(const [tab,label] of [['Bố cục','Kiểu bố cục'],['Khung','Bộ khung ảnh'],['Màu phim','Bộ lọc màu phim']]){
        await studio.getByRole('tab',{name:tab,exact:true}).click();
        console.log('Studio wheel',theme,tab,await wheel(p,studio.getByRole('group',{name:label,exact:true})));
      }
      await d.getByRole('tab',{name:'Camera',exact:true}).click();
    }
    await d.getByRole('button',{name:'Flash màn hình khi chụp'}).click();
    await p.evaluate(()=>{
      window.qaFlashColors=[];
      new MutationObserver(()=>{const el=document.querySelector('[data-photo-booth-screen-flash]');if(el)window.qaFlashColors.push({color:getComputedStyle(el).backgroundColor,opacity:getComputedStyle(el).opacity});}).observe(document.body,{childList:true,subtree:true});
    });
    await d.getByRole('button',{name:'Chụp ảnh',exact:true}).click();
    await d.getByRole('img',{name:'Ảnh vừa chụp'}).waitFor({timeout:30000});
    const flash=await p.evaluate(()=>window.qaFlashColors);
    assert(flash.length>0&&flash.every(v=>v.color==='rgb(255, 255, 255)'&&v.opacity==='1'),JSON.stringify(flash));
    await p.waitForTimeout(350);
    await square(d.getByRole('button',{name:'Chụp lại'}),'retake circle');
    await square(d.getByRole('button',{name:'Chèn vào ghi chú'}),'confirm circle');
    if(process.env.BUYO_CAMERA_UX_SCREENSHOT_DIR)await p.screenshot({path:path.join(process.env.BUYO_CAMERA_UX_SCREENSHOT_DIR,`camera-${theme}-${viewport.width}.png`)});
    await d.getByRole('button',{name:'Chèn vào ghi chú'}).click();await d.waitFor({state:'detached',timeout:30000});
    assert.deepEqual(errors,[]);
    console.log('PASS physical white fill/flash, square icon actions and save',theme,viewport);
  }finally{await c.close();}
}
async function toast(theme,viewport,touch){
  const {c,p,errors}=await context(theme,viewport,touch);
  try{
    await p.getByRole('button',{name:'Thêm Tài khoản',exact:true}).first().click({timeout:30000});
    await p.getByRole('textbox',{name:'Phần mềm / Hệ thống *'}).fill('QA Popup');
    await p.getByRole('textbox',{name:'Tên đăng nhập / Email / ID *'}).fill('qa-toaster');
    await p.getByRole('button',{name:'Thêm tài khoản',exact:true}).click();
    const t=p.locator('.liquid-glass-macos27-toast').first();await t.waitFor();await p.waitForTimeout(350);
    const center=await t.evaluate(el=>({toast:el.getBoundingClientRect().x+el.getBoundingClientRect().width/2,viewport:innerWidth/2,main:document.querySelector('main').getBoundingClientRect().x}));
    assert(Math.abs(center.toast-center.viewport)<=2,JSON.stringify(center));
    // The passive confirmation stays centered and readable but must not
    // block toolbar controls or pause its own timer when the pointer rests
    // directly over it. Rich action toasts have an independent contract.
    const hit=await t.evaluate(el=>{
      const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
      return {x,y,pointer:getComputedStyle(el).pointerEvents,interactive:el.dataset.toastInteractive,
        intercepted:el.contains(document.elementFromPoint(x,y))};
    });
    assert.equal(hit.interactive,'false');
    assert.equal(hit.pointer,'none');
    assert.equal(hit.intercepted,false);
    await p.mouse.move(hit.x,hit.y);
    await t.waitFor({state:'detached',timeout:8000});

    assert.deepEqual(errors,[]);console.log('PASS global viewport-centered toast',theme,viewport,center);
  }finally{await c.close();}
}
try{
  for(let i=0;i<80;i++){try{if((await fetch(origin,{signal:AbortSignal.timeout(1000)})).ok)break;}catch{}await sleep(250)}
  browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'],...(process.env.BUYO_CHROMIUM_EXECUTABLE?{executablePath:process.env.BUYO_CHROMIUM_EXECUTABLE}:{})});
  await camera('dark',{width:1280,height:800});await camera('light',{width:390,height:844},true);
  await toast('dark',{width:1280,height:800},false);await toast('light',{width:390,height:844},true);
  console.log('4/4 camera UX and toast browser cases PASS');
}finally{await browser?.close();server?.kill();}
