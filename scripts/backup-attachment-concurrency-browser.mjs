import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only');
const mode=process.env.BUYO_CASE||'shared-after-snapshot',mobile=process.env.BUYO_MOBILE==='1';
const source=Buffer.alloc(512*1024,65);
const sha=b=>createHash('sha256').update(b).digest('hex');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:850},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block',acceptDownloads:true});
await ctx.route('**/*',r=>(r.request().url().startsWith(origin+'/')&&['GET','HEAD'].includes(r.request().method()))||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
await ctx.addInitScript(()=>{
 Object.defineProperty(window,'Worker',{value:undefined,configurable:true});
 const estimate=navigator.storage.estimate.bind(navigator.storage);
 navigator.storage.estimate=async function(){if(window.qaPauseRestore&&new Error().stack.includes('backupService')){window.qaPauseRestore=false;window.qaRestoreHeld=true;await new Promise(r=>window.qaReleaseRestore=r)}return estimate()};
 const arrayBuffer=Blob.prototype.arrayBuffer;
 Blob.prototype.arrayBuffer=async function(){if(window.qaPauseUpload&&this instanceof File&&this.name==='QA-shared.txt'){window.qaPauseUpload=false;window.qaUploadHeld=true;await new Promise(r=>window.qaReleaseUpload=r)}return arrayBuffer.call(this)};
 const getAll=IDBObjectStore.prototype.getAll;
 const success=Object.getOwnPropertyDescriptor(IDBRequest.prototype,'onsuccess');
 IDBObjectStore.prototype.getAll=function(...args){
  const req=getAll.apply(this,args);
  if(window.qaPauseCleanup&&this.name==='notes'&&this.transaction.mode==='readonly'){
   Object.defineProperty(req,'onsuccess',{configurable:true,get(){return success.get.call(this)},set(fn){
    success.set.call(this,function(ev){
     const rows=req.result;
     if(window.qaPauseCleanup&&Array.isArray(rows)&&!rows.some(n=>n.title==='QA-A')&&rows.some(n=>n.title==='QA-B')){
      window.qaPauseCleanup=false;window.qaCleanupHeld=true;window.qaCleanupStack=new Error().stack;
      window.qaReleaseCleanup=()=>fn.call(this,ev);
     }else fn.call(this,ev);
    })
   }});
  }
  return req;
 };
 window.qaRead=async()=>{const d=await import('/src/services/storage/indexedDb.ts');const snap=await d.idbSnapshotAllStores([d.STORES.NOTES,d.STORES.ATTACHMENTS]);return{notes:snap.notes.map(({id,title,content})=>({id,title,content})),files:await Promise.all(snap.attachments.map(async({id,name,hash,blob})=>({id,name,hash,size:blob.size,actual:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('')})))}};
});
async function page(){const p=await ctx.newPage();await p.goto(origin+'/',{waitUntil:'domcontentloaded'});return p}
async function open(p){const region=p.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});if(!await region.isVisible())await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:60000});const editor=region.locator('[contenteditable=true]').first();await editor.waitFor({timeout:30000});return{p,region,editor,title:region.getByPlaceholder('Tiêu đề ghi chú...'),input:region.locator('input[type=file][multiple]').nth(1)}}
const read=p=>p.evaluate(()=>window.qaRead());
async function poll(p,f){for(let i=0;i<200;i++){const s=await read(p);if(f(s))return s;await p.waitForTimeout(100)}throw Error('Persisted state not reached: '+JSON.stringify(await read(p)))}
async function fill(a,title,body){await a.title.fill(title);await a.editor.fill(body);return poll(a.p,s=>s.notes.some(n=>n.title===title&&n.content.includes(body)))}
async function deleteNote(a){await a.region.getByRole('button',{name:'Xóa ghi chú',exact:true}).click();await a.p.getByRole('button',{name:'Xóa ghi chú',exact:true}).last().click()}
async function attach(a){await a.input.setInputFiles({name:'QA-shared.txt',mimeType:'text/plain',buffer:source});}
async function settings(p){await p.goto(origin+'/settings',{waitUntil:'domcontentloaded'});await p.getByRole('tab',{name:'Sao lưu',exact:true}).click({timeout:30000})}
async function backup(p){await settings(p);for(const label of [/Kèm mật khẩu tài khoản trong file sao lưu/,/Kèm API Key Gemini & cấu hình SMTP/]){const ctrl=p.getByText(label).first();const c=ctrl.locator('..').getByRole('checkbox');if(await c.count()){if(await c.getAttribute('aria-checked')==='true'||await c.isChecked().catch(()=>false))await c.click()}else await ctrl.click()}const downloaded=p.waitForEvent('download',{timeout:30000});await p.getByRole('button',{name:'Xuất không mật khẩu',exact:true}).click();return readFile(await (await downloaded).path())}
const integrity=s=>{const ids=new Set(s.files.map(f=>f.id));for(const n of s.notes)for(const m of n.content.matchAll(/\bdata-file-id="([^"]+)"/g))assert(ids.has(m[1]),'Dangling attachment '+m[1]+' in '+n.title);for(const f of s.files)assert.equal(f.actual,f.hash,'Stored hash mismatch')};
async function importBackup(p,archive){await p.locator('input[name=buyobackup-file-upload]').setInputFiles({name:'QA-restore.buyobackup',mimeType:'application/json',buffer:archive})}
async function outcome(p){const result=p.getByText(/Nhập dữ liệu thành công|Nhập dữ liệu có lưu ý|Nhập dữ liệu có lỗi/).first();await result.waitFor({timeout:60000});return await result.innerText()}
async function run(){
 const a=await open(await page());await fill(a,'QA-A','QA-BACKUP-BODY');
 if(['cleanup-after-read','cleanup-control','skip-after-delete','skip-control'].includes(mode)){await attach(a);await poll(a.p,s=>s.notes.some(n=>n.title==='QA-A'&&n.content.includes('QA-shared.txt'))&&s.files.length===1)}
 const r=await page();const archive=await backup(r);
 console.log('export',archive.length,sha(archive));
 if(['cleanup-after-read','cleanup-control','skip-after-delete','skip-control'].includes(mode)){
  const b=await open(await page());await b.region.locator('[data-note-header-create]').click();await fill(b,'QA-B','QA-NEW-BODY');
  assert.equal(await a.title.inputValue(),'QA-A','A tab still owns A');
  if(mode==='skip-after-delete'||mode==='skip-control'){await attach(b);await poll(b.p,s=>s.notes.some(n=>n.title==='QA-B'&&n.content.includes('QA-shared.txt'))&&s.files.length===1)}
  if(mode==='cleanup-after-read')await a.p.evaluate(()=>window.qaPauseCleanup=true);
  await deleteNote(a);
  if(mode==='cleanup-control'){
   const after=await poll(b.p,s=>!s.notes.some(n=>n.title==='QA-A')&&s.files.length===0);integrity(after);assert(after.notes.some(n=>n.title==='QA-B'));console.log('PASS',mode,mobile?'mobile':'desktop');return;
  }
  if(mode==='cleanup-after-read'){
   await a.p.waitForFunction(()=>window.qaCleanupHeld,{},{timeout:30000});
   await attach(b);await poll(b.p,s=>s.notes.some(n=>n.title==='QA-B'&&n.content.includes('QA-shared.txt'))&&s.files.length===1);
   console.log('during cleanup',JSON.stringify(await read(b.p)));
   await a.p.evaluate(()=>window.qaReleaseCleanup());await a.p.waitForTimeout(1800);
   const after=await read(b.p);console.log('after cleanup',JSON.stringify(after));integrity(after);
   assert(after.notes.some(n=>n.title==='QA-B'&&n.content.includes('QA-shared.txt')));assert.equal(after.files.length,1);
   console.log('PASS',mode,mobile?'mobile':'desktop');return;
  }else{
   await poll(b.p,s=>!s.notes.some(n=>n.title==='QA-A')&&s.files.length===1);
   await r.getByText('Bỏ qua trùng',{exact:true}).first().click();
   if(mode==='skip-control'){await importBackup(r,archive);const result=await outcome(r);console.log('restore result',result);assert.match(result,/thành công|có lưu ý/);const after=await read(r);integrity(after);assert(after.notes.some(n=>n.title==='QA-A'&&n.content.includes('QA-shared.txt')));assert(after.notes.some(n=>n.title==='QA-B'&&n.content.includes('QA-shared.txt')));assert.equal(after.files.length,1);console.log('PASS',mode,mobile?'mobile':'desktop');return;}
   await r.evaluate(()=>window.qaPauseRestore=true);
   await importBackup(r,archive);await r.waitForFunction(()=>window.qaRestoreHeld,{},{timeout:60000});
   await deleteNote(b);await poll(r,s=>!s.notes.some(n=>n.title==='QA-B')&&s.files.length===0);
   await r.evaluate(()=>window.qaReleaseRestore());const result=await outcome(r);console.log('restore result',result);
   const after=await read(r);console.log('after',JSON.stringify(after));integrity(after);assert.match(result,/có lỗi/);assert(!after.notes.some(n=>n.title==='QA-A'));assert.equal(after.files.length,0);
   console.log('PASS',mode,mobile?'mobile':'desktop');return;
  }
 }
 await a.editor.fill('QA-CURRENT-BODY');await poll(a.p,s=>s.notes.some(n=>n.content.includes('QA-CURRENT-BODY')));
 if(mode==='shared-after-snapshot'||mode==='replace-control'){await attach(a);await poll(a.p,s=>s.notes.some(n=>n.title==='QA-A'&&n.content.includes('QA-shared.txt'))&&s.files.length===1)}
 await r.getByText('Khôi phục sạch',{exact:true}).first().click();
 if(mode==='held-upload'){await a.p.evaluate(()=>window.qaPauseUpload=true);await attach(a);await a.p.waitForFunction(()=>window.qaUploadHeld)}
 if(mode==='shared-after-snapshot'||mode==='text-after-snapshot'||mode==='unrelated-overwrite'){
  if(mode==='unrelated-overwrite')await r.getByText('Ghi đè trùng',{exact:true}).first().click();
  await r.evaluate(()=>window.qaPauseRestore=true);
  await importBackup(r,archive);await r.waitForFunction(()=>window.qaRestoreHeld,{},{timeout:60000});
  console.log('restore at post-snapshot pre-commit',JSON.stringify(await read(r)));
  if(mode==='text-after-snapshot'){await a.editor.fill('QA-LATEST-EDIT');await poll(a.p,s=>s.notes.some(n=>n.content.includes('QA-LATEST-EDIT')))}
  else{
   // Create B after the restore has captured its data. Reuse the exact same original
   // for the shared case, which normally deduplicates to A's stored attachment.
   await a.region.locator('[data-note-header-create]').click();
   await fill(a,'QA-B','QA-NEW-BODY');
   if(mode==='shared-after-snapshot'){await attach(a);const b=await poll(a.p,s=>s.notes.some(n=>n.title==='QA-B'&&n.content.includes('QA-shared.txt')));assert.equal(b.files.length,1,'Expected byte dedup');assert.equal(b.files[0].actual,sha(source))}
  }
  console.log('before release',JSON.stringify(await read(a.p)));
  await r.evaluate(()=>window.qaReleaseRestore());
 }else await importBackup(r,archive);
 const result=await outcome(r);console.log('restore result',result);
 if(mode==='held-upload'){await a.p.evaluate(()=>window.qaReleaseUpload());await a.p.waitForTimeout(2000)}
 const after=await read(r);console.log('after',JSON.stringify(after));
 integrity(after);
 if(mode==='shared-after-snapshot'){assert.match(result,/có lỗi/);assert(after.notes.some(n=>n.title==='QA-A'&&n.content.includes('QA-shared.txt')));assert(after.notes.some(n=>n.title==='QA-B'&&n.content.includes('QA-shared.txt')));assert.equal(after.files.length,1);assert.equal(after.files[0].actual,sha(source));const download=a.p.waitForEvent('download',{timeout:30000});await a.region.locator('.apple-file-download-btn').click();assert.equal(sha(await readFile(await (await download).path())),sha(source));}
 if(mode==='text-after-snapshot'){assert.match(result,/có lỗi/);assert(after.notes.some(n=>n.content.includes('QA-LATEST-EDIT')))}
 if(mode==='replace-control'){assert.match(result,/thành công|có lưu ý/);assert(after.notes.some(n=>n.content.includes('QA-BACKUP-BODY')));assert.equal(after.files.length,0);}
 if(mode==='unrelated-overwrite'){assert.match(result,/thành công|có lưu ý/);assert(after.notes.some(n=>n.title==='QA-B'&&n.content.includes('QA-NEW-BODY')));}
 if(mode==='held-upload'){assert.match(result,/thành công|có lưu ý/);assert(after.notes.some(n=>n.content.includes('QA-BACKUP-BODY')));assert(!after.notes.some(n=>n.content.includes('QA-CURRENT-BODY')));assert.equal(after.files.length,after.notes.filter(n=>n.content.includes('QA-shared.txt')).length);}
 console.log('PASS',mode,mobile?'mobile':'desktop');
}
try{await run()}finally{await browser.close()}
