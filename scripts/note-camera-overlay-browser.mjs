#!/usr/bin/env node
// Browser regression: real text selection, actual camera UI with a synthetic
// video device. Prevent Note portals from intercepting modal controls.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
try {
 for(const [width,height,touch] of [[1280,820,false],[390,844,true],[320,640,true]]){
  const context=await browser.newContext({viewport:{width,height},isMobile:touch,hasTouch:touch,permissions:['camera'],serviceWorkers:'block'});
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
  await page.addInitScript(()=>{localStorage.setItem('fm-ui-preferences',JSON.stringify({state:{theme:'dark',lowPowerMode:false,lowPowerModeUserSet:true,respectSystemReducedMotion:false},version:0}));Object.defineProperty(window,'Worker',{value:undefined,configurable:true})});
  try{
   await page.goto(origin+'/');await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
   const note=page.getByRole('region',{name:'Cửa sổ ghi chú nhanh'}),editor=note.locator('[contenteditable=true]').first();
   const text='QA giữ toàn bộ văn bản đã chọn trước khi mở camera.';
   await editor.waitFor();await editor.fill(text);await page.waitForTimeout(650);
   const toolbar=page.getByRole('toolbar',{name:'Định dạng vùng chọn ghi chú'});
   const select=async()=>{await editor.evaluate(e=>{e.focus();const r=document.createRange();r.selectNodeContents(e);const s=getSelection();s.removeAllRanges();s.addRange(r)});await toolbar.waitFor({timeout:10000});}
   const openCamera=async()=>{
     await note.getByRole('button',{name:'Chèn ảnh',exact:true}).click();
     // Must be gone even before the camera component loads.
     await toolbar.waitFor({state:'detached',timeout:3000});
     await note.getByText('Chụp hình',{exact:true}).click();
     const d=page.getByRole('dialog',{name:'Chụp hình chèn vào ghi chú'});await d.waitFor();
     await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
     return d;
   };
   await select();
   assert.equal(await toolbar.evaluate(e=>getComputedStyle(e).zIndex),'9991');
   const d=await openCamera();
   const noPortal=async(label)=>{
     // Resize, range changes and scroll previously re-created the toolbar
     // after hiding it. Fire those real browser events while modal is active.
     await page.evaluate(()=>{document.dispatchEvent(new Event('selectionchange'));window.dispatchEvent(new Event('resize'));window.dispatchEvent(new Event('scroll'))});
     await page.waitForTimeout(250);
     assert.equal(await toolbar.count(),0,label);
     assert.equal(await page.evaluate(()=>getSelection()?.toString()||''),'','native stale range cleared');
   };
   await noPortal('Camera overlay');
   await d.getByRole('tab',{name:'BuyoBooth',exact:true}).click();
   await d.getByRole('tab',{name:'Màu phim',exact:true}).click();
   await noPortal('BuyoBooth film rail');
   await d.getByRole('tab',{name:'Camera',exact:true}).click();
   // Close, then deliberate fresh selection should still enable formatting.
   await d.getByRole('button',{name:'Đóng camera'}).click();await d.waitFor({state:'detached'});
   await noPortal('Close camera cannot resurrect old toolbar');
   assert.equal(await editor.innerText(),text);
   await select();
   await toolbar.getByRole('button',{name:'In đậm',exact:true}).click();await page.waitForTimeout(400);
   assert.match(await editor.evaluate(e=>e.innerHTML),/<(?:b|strong)>/i,'formatting still functions after closing');
   await select();const second=await openCamera();await noPortal('Reopened camera');
   await second.getByRole('button',{name:'Chụp ảnh',exact:true}).click();await second.getByRole('img',{name:'Ảnh vừa chụp'}).waitFor({timeout:30000});
   await noPortal('Captured image review');
   await second.getByRole('button',{name:'Chèn vào ghi chú'}).click();await second.waitFor({state:'detached',timeout:30000});
   await editor.locator('img[data-image-id]').first().waitFor({timeout:15000});
   assert((await editor.innerText()).includes(text),'camera insert must preserve previously selected text');
   assert.equal(await toolbar.count(),0);
   // A file/image lightbox is another modal, not a new editor selection surface.
   await select();await editor.locator('img[data-image-id]').first().click();const lightbox=page.getByRole('dialog',{name:'Xem ảnh chi tiết'});await lightbox.waitFor();await noPortal('Image lightbox');const buttons=await lightbox.locator('header button').evaluateAll(es=>es.map(e=>{const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{label:e.getAttribute('aria-label'),w:r.width,h:r.height,inside:r.x>=0&&r.right<=innerWidth+1&&r.y>=0&&r.bottom<=innerHeight+1,hit:e===hit||e.contains(hit)}}));assert(buttons.every(x=>x.inside&&x.hit&&(!touch||x.w>=43.9&&x.h>=43.9)),'lightbox toolbar geometry '+JSON.stringify(buttons));await lightbox.getByRole('button',{name:'Đóng xem ảnh'}).click();await lightbox.waitFor({state:'detached'});await select();await note.getByRole('button',{name:'Hẹn giờ nhắc'}).click();const reminder=page.getByRole('dialog',{name:'Cài lịch nhắc nhở'});await reminder.waitFor();await noPortal('Reminder dialog');await page.keyboard.press('Escape');await reminder.waitFor({state:'detached'});await noPortal('Reminder dismissed');
   assert.deepEqual(errors,[]);
   console.log('PASS',width,'select -> Camera -> BuyoBooth -> close -> format -> recapture -> insert preserves text -> lightbox -> reminder');
  }finally{await context.close()}
 }
}finally{await browser.close()}
