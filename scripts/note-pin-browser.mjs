#!/usr/bin/env node
// Synthetic local PIN journey. No real PIN, user data, remote provider or traffic.
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {chromium} from 'playwright-core';

const client=path.resolve(import.meta.dirname,'../client');
const listener=net.createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');
const port=listener.address().port;await new Promise(r=>listener.close(r));
const origin=`http://127.0.0.1:${port}`;
const server=spawn(process.execPath,[path.join(client,'node_modules/vite/bin/vite.js'),'preview','--host','127.0.0.1','--port',String(port),'--strictPort'],{cwd:client,stdio:'inherit'});
let browser;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const pinButton='Cài mật khẩu bảo vệ ghi chú (Khóa riêng tư)';
const manageButton='Quản lý mật khẩu ghi chú (Đổi hoặc gỡ mã PIN)';
const lockButton='Ghi chú đang mở khóa - Nhấp để khóa lại ngay';
async function check(viewport,touch){
 const c=await browser.newContext({viewport,isMobile:touch,hasTouch:touch,deviceScaleFactor:1,serviceWorkers:'block'});
 const p=await c.newPage(),errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 await p.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
 await p.addInitScript(()=>{
   const originalPut=IDBObjectStore.prototype.put;
   window.qaRejectPinWrite=false;window.qaRejected=0;
   IDBObjectStore.prototype.put=function(value,...args){
     if(window.qaRejectPinWrite&&this.name==='notes'&&value?.isLocked){
       window.qaRejectPinWrite=false;window.qaRejected++;
       throw new DOMException('Synthetic PIN persistence fault','QuotaExceededError');
     }
     return originalPut.call(this,value,...args);
   };
   const native=SubtleCrypto.prototype.deriveBits;
   SubtleCrypto.prototype.deriveBits=async function(...args){
     await new Promise(resolve=>setTimeout(resolve,500));
     return native.apply(this,args);
   };
 });
 try{
  await p.goto(origin+'/',{waitUntil:'domcontentloaded'});
  await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
  await p.getByTitle(pinButton,{exact:true}).click();
  const cfg=p.locator('#apple-pin-config-input');
  const fill=async(pin)=>{await cfg.fill(pin);};
  await fill('123456');
  await p.waitForFunction(()=>document.querySelector('#apple-pin-config-input')?.value==='');
  if(!touch){
    await p.evaluate(()=>window.qaRejectPinWrite=true);
    await fill('123456');
    await p.waitForFunction(()=>window.qaRejected===1);
    await p.getByText('Không thể lưu mã PIN. Vui lòng thử lại.',{exact:true}).waitFor({timeout:15000});
    assert.equal(await p.getByText('Đã cài mật khẩu 6 số bảo vệ ghi chú thành công!',{exact:true}).count(),0);
    await p.getByRole('button',{name:'Hủy',exact:true}).click();
    await p.getByTitle(pinButton,{exact:true}).click();
    await fill('123456');
    await p.waitForFunction(()=>document.querySelector('#apple-pin-config-input')?.value==='');
  }
  await fill('123456');
  await p.getByTitle(manageButton,{exact:true}).waitFor({timeout:15000});
  await p.getByTitle(manageButton,{exact:true}).click();
  await cfg.waitFor();
  await fill('000000');
  assert.equal(await cfg.evaluate(e=>e.readOnly),true,'Old PIN verification blocks next-step input');
  await p.waitForFunction(()=>document.querySelector('#apple-pin-config-input')?.value===''&&!document.querySelector('#apple-pin-config-input')?.readOnly);
  if(!touch){
    await fill('123456');
    assert.equal(await cfg.evaluate(e=>e.readOnly),true);
    await p.getByRole('button',{name:'Hủy',exact:true}).click();
    await p.getByTitle(manageButton,{exact:true}).click();
    await cfg.waitFor();
    await p.waitForTimeout(750);
    assert.equal(await p.getByText('Bước 1/3: Xác thực PIN cũ',{exact:true}).count(),1,'Canceled verification must not unlock the next modal');
  }
  await fill('123456');
  assert.equal(await cfg.evaluate(e=>e.readOnly),true);
  await p.waitForFunction(()=>document.querySelector('#apple-pin-config-input')?.value===''&&!document.querySelector('#apple-pin-config-input')?.readOnly);
  await fill('654321');
  await p.waitForFunction(()=>document.querySelector('#apple-pin-config-input')?.value==='');
  await fill('654321');
  await p.getByTitle(lockButton,{exact:true}).waitFor({timeout:15000});
  await p.waitForTimeout(1000); // actual persisted PIN, not merely optimistic lock indicator
  await p.getByTitle(lockButton,{exact:true}).click();
  const unlock=p.locator('#note-unlock-pin-hidden');await unlock.waitFor();
  await unlock.fill('654321');
  await p.getByTitle(manageButton,{exact:true}).waitFor({timeout:15000});
  await p.getByTitle(manageButton,{exact:true}).click();
  await p.getByRole('button',{name:'Gỡ khóa bảo vệ',exact:true}).click();
  const remove=p.locator('#apple-note-pin-remove-input');
  await remove.fill('654321'); // native input event, not keydown-only
  assert.equal(await remove.evaluate(e=>e.readOnly),true);
  await p.getByTitle(pinButton,{exact:true}).waitFor({timeout:15000});
  await p.waitForTimeout(1000);
  await p.reload({waitUntil:'domcontentloaded'});
  if(!await p.getByTitle(pinButton,{exact:true}).isVisible())await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
  await p.getByTitle(pinButton,{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS PIN create, reject wrong PIN while pending, change, unlock, native input remove, reload',viewport);
 }finally{await c.close();}
}
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin,{signal:AbortSignal.timeout(1000)})).ok)break}catch{}await wait(250);}
 browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage'],...(process.env.BUYO_CHROMIUM_EXECUTABLE?{executablePath:process.env.BUYO_CHROMIUM_EXECUTABLE}:{})});
 await check({width:1280,height:800},false);await check({width:390,height:844},true);
}finally{await browser?.close();server.kill();}
