import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
const url=process.env.BUYO_URL||'http://127.0.0.1:4196/';
assert(['127.0.0.1','localhost'].includes(new URL(url).hostname));
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const mode=process.env.BUYO_CASE||'switch', touch=process.env.BUYO_MOBILE==='1';
const ctx=await browser.newContext({viewport:touch?{width:390,height:844}:{width:1280,height:850},isMobile:touch,hasTouch:touch,serviceWorkers:'block',acceptDownloads:true});
await ctx.route('**/*',r=>r.request().url().startsWith(url)||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
await ctx.addInitScript(()=>{
 Object.defineProperty(window,'Worker',{value:undefined,configurable:true});
 window.addEventListener('buyo:storage-sync',e=>{if(window.qaDropSync)e.stopImmediatePropagation()},true);
 const actual=Blob.prototype.arrayBuffer;
 Blob.prototype.arrayBuffer=async function(){
   if(this instanceof File&&this.name==='QA-race.txt'&&window.qaHold){
     window.qaHeld=true;await new Promise(r=>window.qaRelease=r);
   }
   return actual.call(this);
 };
 const put=IDBObjectStore.prototype.put;
 IDBObjectStore.prototype.put=function(value,...args){
   if(window.qaFail&&((window.qaFaultStore==='notes'&&this.name==='notes'&&String(value?.content).includes('QA-race.txt'))||(window.qaFaultStore==='attachments'&&this.name==='attachments'&&value?.name==='QA-original.svg'))){
     window.qaFail=false;window.qaRejected=true;throw new DOMException('Synthetic write fault','QuotaExceededError');
   }
   return put.call(this,value,...args);
 };
});
const p=await ctx.newPage();
const digest=b=>createHash('sha256').update(b).digest('hex');
const bytes=Buffer.alloc(8*1024*1024,65);
try{
 await p.goto(url,{waitUntil:'domcontentloaded'});
 const open=p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'});
 await open.click({timeout:60000});
 const region=p.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});
 const editor=region.locator('[contenteditable=true]').first();
 await editor.waitFor({timeout:60000});
 const input=region.locator('input[type=file][multiple]').nth(1);
 const read=()=>p.evaluate(async()=>{
   const d=await import('/src/services/storage/indexedDb.ts');
   const files=await d.idbGetAll(d.STORES.ATTACHMENTS);
   const notes=await d.idbGetAll(d.STORES.NOTES);
   return {files:files.map(({id,name,size,hash})=>({id,name,size,hash})),notes:notes.map(({id,content,noteType})=>({id,content,noteType}))};
 });
 const eventually=async(test)=>{for(let i=0;i<100;i++){if(await test())return;await p.waitForTimeout(100)}throw Error('Persistence did not reach expected state')};
 await editor.fill('QA preserved text');
 await eventually(async()=> (await read()).notes.some(n=>n.content.includes('QA preserved text')));
 if(mode==='reattach'||mode==='reattach-quota'){
   await input.setInputFiles({name:'QA-old.txt',mimeType:'text/plain',buffer:Buffer.from('synthetic original')});
   await eventually(async()=> (await read()).notes.some(n=>n.content.includes('QA-old.txt')));
   const old=(await read()).files[0];
   await p.evaluate(async(id)=>{const d=await import('/src/services/storage/indexedDb.ts');await d.idbDelete(d.STORES.ATTACHMENTS,id);},old.id);
   // Reload to clear the object URL cache; this simulates a lightweight restore
   // with a missing original, and does not touch actual user files.
   await p.reload({waitUntil:'domcontentloaded'});if(!await region.isVisible())await open.click();
   const card=region.locator('.apple-file-attachment').first();await card.waitFor({timeout:30000});
   await card.locator('.apple-file-download-btn').click();
   const action=p.getByRole('button',{name:'Đính kèm lại tệp'});
   await action.waitFor({timeout:15000});
   await p.evaluate(mode=>{window.qaFail=mode==='reattach-quota';window.qaFaultStore='notes';},mode);
   const picker=p.waitForEvent('filechooser');await action.click();await (await picker).setFiles({name:'QA-race.txt',mimeType:'text/plain',buffer:bytes});
   if(mode==='reattach-quota'){
     await p.waitForFunction(()=>window.qaRejected);
     await eventually(async()=> (await editor.innerText()).includes('QA-old.txt'));
     assert.equal((await read()).files.length,0);
     assert((await read()).notes.some(n=>n.content.includes('QA-old.txt')&&!n.content.includes('QA-race.txt')));
     assert.equal(await p.getByText('Đã đính kèm lại "QA-race.txt"',{exact:true}).count(),0);
   }else{
     await eventually(async()=> (await read()).notes.some(n=>n.content.includes('QA-race.txt')&&!n.content.includes('QA-old.txt')));
     assert.equal((await read()).files.length,1);
     const dl=p.waitForEvent('download');await card.locator('.apple-file-download-btn').click();
     assert.equal(digest(await readFile(await (await dl).path())),digest(bytes));
   }
   console.log('PASS',mode,'correct card and original',JSON.stringify((await read()).files));process.exitCode=0;
 }else{
 const before=await read();
 await p.evaluate(({mode})=>{window.qaHold=['switch','return','close','remote-delete','remote-edit'].includes(mode);window.qaFail=mode==='quota'||mode==='mixed-quota';window.qaFaultStore=mode==='mixed-quota'?'attachments':'notes';},{mode});
 const upload=()=>input.setInputFiles({name:'QA-race.txt',mimeType:'text/plain',buffer:bytes});
 if(mode==='mixed'||mode==='mixed-quota'){
   await region.evaluate(el=>{
     const transfer=new DataTransfer();
     transfer.items.add(new File(['synthetic doc'], 'QA-race.txt', {type:'text/plain'}));
     transfer.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'], 'QA-original.svg', {type:'image/svg+xml'}));
     el.dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}));
   });
 }else await upload();
 if(['switch','return','close','remote-delete','remote-edit'].includes(mode)){
   await p.waitForFunction(()=>window.qaHeld);
   if(mode==='switch'||mode==='return'){
     await region.getByRole('tab',{name:'To-do',exact:true}).click();
     if(mode==='return'){await region.getByRole('tab',{name:'Ghi chú',exact:true}).click();await editor.waitFor();}
   }
   else if(mode==='close')await open.click();
   else {
     // A second real page in the same isolated profile performs the mutation.
     const peer=await ctx.newPage();
     await peer.goto(url,{waitUntil:'domcontentloaded'});
     const peerRegion=peer.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});
     await peer.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:60000});
     const peerEditor=peerRegion.locator('[contenteditable=true]').first();
     await peerEditor.waitFor({timeout:30000});
     if(mode==='remote-delete'){
       await peerRegion.getByRole('button',{name:'Xóa ghi chú',exact:true}).click();
       await peer.getByRole('button',{name:'Xóa ghi chú',exact:true}).last().click();
       await eventually(async()=> !(await read()).notes.some(n=>n.id===before.notes[0].id));
     }else{
       await p.evaluate(()=>window.qaDropSync=true);
       await peerEditor.fill('QA latest remote body');
       await eventually(async()=> (await read()).notes.some(n=>n.id===before.notes[0].id&&n.content.includes('QA latest remote body')));
     }
     await peer.close();
   }
   await p.evaluate(()=>{window.qaHold=false;window.qaRelease()});
 }else if(mode==='quota'||mode==='mixed-quota')await p.waitForFunction(()=>window.qaRejected);
 if(mode==='success'||mode==='mixed'){
   await eventually(async()=> (await read()).notes.some(n=>n.content.includes('QA-race.txt')));
 }else await p.waitForTimeout(1800);
 const after=await read();
 console.log(JSON.stringify({mode,touch,before,after,visible:await editor.count()?await editor.innerText():null}));
 if(mode==='remote-edit'){
  const target=after.notes.find(n=>n.id===before.notes[0].id);
  assert(target?.content.includes('QA latest remote body'),'Never replace remote body with stale attachment draft');
  assert.equal(after.files.length,target.content.includes('QA-race.txt')?1:0,'No orphan on concurrent change');
 }else if(mode==='remote-delete'){
  assert(!after.notes.some(n=>n.id===before.notes[0].id),'Never resurrect removed note');
  assert.equal(after.files.length,0);
 }else if(mode==='mixed'){
  assert.equal(after.files.length,before.files.length+2);
  assert(after.files.find(f=>f.name==='QA-original.svg'));
  assert(after.notes.find(n=>n.content.includes('QA-race.txt')&&n.content.includes('QA-original.svg')));
 }else if(mode==='success'){
  assert.equal(after.files.length,before.files.length+1);
  assert.equal(after.files.find(f=>f.name==='QA-race.txt').hash,digest(bytes));
  assert.equal(after.notes.filter(n=>n.content.includes('QA-race.txt')).length,1);
  await p.reload({waitUntil:'domcontentloaded'});if(!await region.isVisible())await open.click();
  const card=region.locator('.apple-file-attachment').first();await card.waitFor({timeout:30000});
  const dl=p.waitForEvent('download',{timeout:30000});
  await card.locator('.apple-file-download-btn').click();
  assert.equal(digest(await readFile(await (await dl).path())),digest(bytes));
  await upload();
  await eventually(async()=> (await read()).notes.some(n=>n.content.split('data-file-occurrence-id=').length===3));
  assert.equal((await read()).files.length,before.files.length+1,'Identical content shares one stored blob');
  console.log('PASS reload, byte-identical download, two distinct occurrences share one blob');
 }else{
  assert.equal(after.notes.filter(n=>n.content.includes('QA-race.txt')).length,0);
  assert.equal(after.files.length,before.files.length,'Abandoned or failed insertion must not persist orphan file');
  if(mode==='quota'||mode==='mixed-quota')assert.equal(await region.locator('.apple-file-attachment').count(),0,'Failed insertion must not display unsaved document card');
 }
 }
}finally{await browser.close()}
