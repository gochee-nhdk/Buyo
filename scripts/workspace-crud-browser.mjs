#!/usr/bin/env node
// Synthetic workspace CRUD and credential persistence on the local built app.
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
try {
 for(let i=0;i<80;i++){try{if((await fetch(origin,{signal:AbortSignal.timeout(1000)})).ok)break}catch{}await new Promise(r=>setTimeout(r,250));}
 browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage'],...(process.env.BUYO_CHROMIUM_EXECUTABLE?{executablePath:process.env.BUYO_CHROMIUM_EXECUTABLE}:{})});

 for(const viewport of [{width:1280,height:800},{width:390,height:844}]){
 const c=await browser.newContext({viewport,isMobile:viewport.width<500,hasTouch:viewport.width<500,serviceWorkers:'block'});
 const p=await c.newPage(),errors=[];
 p.on('pageerror',e=>errors.push(e.message));await p.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
 try{
 await p.goto(origin+'/',{waitUntil:'domcontentloaded'});
 const tab=async name=>p.getByRole('tab',{name,exact:true}).click({timeout:30000});
 const row=name=>(viewport.width<1024?p.locator('.list-row-perf:visible'):p.getByRole('row')).filter({hasText:name});
 const add=async name=>await p.getByRole('button',{name,exact:true}).first().click({timeout:30000});
 await tab('Tài khoản');
 await add('Thêm Tài khoản');
 await p.locator('#account-software').fill('QA Account');await p.locator('#account-username').fill('synthetic');await p.locator('#account-password').fill(' synthetic-only ');
 await p.getByRole('button',{name:'Thêm tài khoản',exact:true}).click();
 await row('QA Account').waitFor();await row('QA Account').getByRole('button',{name:'Chỉnh sửa',exact:true}).click();
 await p.waitForFunction(()=>document.querySelector('#account-password')?.value===' synthetic-only ',{},{timeout:10000});
 await p.locator('#account-note').fill('QA updated note');await p.getByRole('button',{name:'Lưu thay đổi',exact:true}).click();
 await row('QA Account').getByText('QA updated note',{exact:true}).waitFor();
 await tab('Links');await add('Thêm Link');await p.locator('#link-name').fill('QA link-synthetic');await p.locator('#link-url').fill('https://example.com');await p.getByRole('button',{name:'Thêm liên kết',exact:true}).click();
 await row('QA link-synthetic').waitFor();await row('QA link-synthetic').getByRole('button',{name:viewport.width<1024?'Ghim lên đầu':'Ghim liên kết lên đầu'}).click();await row('QA link-synthetic').getByRole('button',{name:viewport.width<1024?'Bỏ ghim':'Bỏ ghim liên kết'}).waitFor();
 await row('QA link-synthetic').getByRole('button',{name:'Chỉnh sửa',exact:true}).click();await p.locator('#link-note').fill('QA link edited');await p.getByRole('button',{name:'Lưu thay đổi',exact:true}).click();
 await row('QA link-synthetic').getByText('QA link edited',{exact:true}).waitFor();
 await tab('DS Cửa hàng');await add('Thêm Cửa hàng');await p.locator('#store-code').fill('QA001');await p.locator('#store-address').fill('Synthetic address');await p.getByRole('button',{name:'Thêm cửa hàng',exact:true}).click();
 await row('QA001').waitFor();await row('QA001').getByRole('button',{name:'Chỉnh sửa',exact:true}).click();await p.locator('#store-address').fill('Synthetic address v2');await p.getByRole('button',{name:'Lưu thay đổi',exact:true}).click();
 await row('QA001').getByText('Synthetic address v2',{exact:true}).waitFor();
 await p.reload({waitUntil:'domcontentloaded'});await tab('DS Cửa hàng');await row('QA001').getByText('Synthetic address v2',{exact:true}).waitFor({timeout:30000});await tab('Links');await row('QA link-synthetic').getByText('QA link edited',{exact:true}).waitFor();await row('QA link-synthetic').getByRole('button',{name:viewport.width<1024?'Bỏ ghim':'Bỏ ghim liên kết'}).waitFor();
 await tab('Tài khoản');await row('QA Account').getByRole('button',{name:'Chỉnh sửa',exact:true}).click();
 const persisted=await p.evaluate(async()=>{
  const dbs=await indexedDB.databases();
  for(const db of dbs){if(!db.name)continue;const d=await new Promise((res,rej)=>{const r=indexedDB.open(db.name);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
  try{if(!d.objectStoreNames.contains('accounts'))continue;const rows=await new Promise((res,rej)=>{const r=d.transaction('accounts').objectStore('accounts').getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});const found=rows.find(x=>x.software==='QA Account');if(found)return {sealed:found.password?.startsWith('fmv2:'),length:found.password?.length,note:found.note};}finally{d.close()}}
  return null;
 });assert(persisted?.sealed&&persisted.note==='QA updated note','Account credential remains sealed and note persists');
 await p.waitForFunction(()=>document.querySelector('#account-password')?.value===' synthetic-only ',{},{timeout:10000});
 await p.waitForFunction(()=>document.querySelector('#account-password')?.value===' synthetic-only ',{},{timeout:10000});await p.getByRole('button',{name:'Hủy',exact:true}).click();
 // Delete only these three generated records, then confirm persistence.
 for(const [section,name,remove] of [['Tài khoản','QA Account','Xóa tài khoản'],['Links','QA link-synthetic','Xóa link'],['DS Cửa hàng','QA001','Xóa cửa hàng']]){
  await tab(section);await row(name).getByRole('button',{name:remove,exact:true}).click();
  await p.getByRole('button',{name:'Xác nhận xóa',exact:true}).click();
  // The row may disappear optimistically. Wait for the exact success result,
  // which is emitted only after the IndexedDB delete transaction completes.
  await p.getByText(`Đã xóa "${name}"`,{exact:true}).waitFor({timeout:30000});
  await p.getByRole('button',{name:'Xác nhận xóa',exact:true}).waitFor({state:'hidden'});
  await row(name).waitFor({state:'detached'});
 }
 await p.reload({waitUntil:'domcontentloaded'});
 for(const [section,name] of [['Tài khoản','QA Account'],['Links','QA link-synthetic'],['DS Cửa hàng','QA001']]){
  await tab(section);await row(name).waitFor({state:'hidden',timeout:30000});
 }
 const remaining=await p.evaluate(async()=>{
  const known=await indexedDB.databases();
  for(const item of known){
   if(!item.name)continue;
   const database=await new Promise((res,rej)=>{const req=indexedDB.open(item.name);req.onsuccess=()=>res(req.result);req.onerror=()=>rej(req.error);});
   try{
    const stores=['accounts','links','stores'];
    if(!stores.every(name=>database.objectStoreNames.contains(name)))continue;
    const records=await Promise.all(stores.map(name=>new Promise((res,rej)=>{const req=database.transaction(name).objectStore(name).getAll();req.onsuccess=()=>res(req.result);req.onerror=()=>rej(req.error);})));
    return [records[0].some(row=>row.software==='QA Account'),records[1].some(row=>row.hangMuc==='QA link-synthetic'),records[2].some(row=>row.storeCode==='QA001')];
   }finally{database.close();}
  }
  return null;
 });
 assert.deepEqual(remaining,[false,false,false],'All three confirmed deletions persist in IndexedDB');
 assert.deepEqual(errors,[]);
 console.log('PASS isolated workspace create/edit/pin/delete/reload and exact password preservation',viewport);
 }catch(e){console.log('FAIL',viewport,String(e));console.log((await p.locator('body').innerText()).slice(-1500));throw e;}finally{await c.close();}
 }
}finally{await browser?.close();server.kill();}
