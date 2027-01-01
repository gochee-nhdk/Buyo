#!/usr/bin/env node
// Local-only Chromium, synthetic raster originals; no external traffic or user data.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { chromium } from 'playwright-core';
const url=process.env.BUYO_URL||'http://127.0.0.1:4196/';
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname),'Local QA only');
const browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage'],...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{})});
const digest=b=>createHash('sha256').update(b).digest('hex');
async function run(viewport,touch){
 const context=await browser.newContext({viewport,isMobile:touch,hasTouch:touch,serviceWorkers:'block',acceptDownloads:true});
 const page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 await page.route('**/*',r=>r.request().url().startsWith(url)||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
 // No OCR model work in this image-storage QA (separate tests cover OCR).
 await page.addInitScript(()=>{
   Object.defineProperty(window,'Worker',{value:undefined,configurable:true});
   const put=IDBObjectStore.prototype.put;
   window.qaFailOriginal=false;window.qaRejected=0;
   IDBObjectStore.prototype.put=function(value,...args){
     if(window.qaFailOriginal && String(value?.id).startsWith('att_img_')){
       window.qaFailOriginal=false;window.qaRejected++;
       throw new DOMException('Synthetic original write fault','QuotaExceededError');
     }
     return put.call(this,value,...args);
   };
 });
 try{
  await page.goto(url,{waitUntil:'domcontentloaded'});
  const open=page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'});
  const region=page.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});
  await open.click({timeout:60000});
  const input=region.locator('input[type=file][multiple]').first();
  const editor=region.locator('[contenteditable=true]').first();
  await editor.waitFor({timeout:30000});
  // Synthetic 3840x2160 image with color detail and transparency; encoded
  // deterministically within this browser rather than a private photograph.
  const data=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=3840;c.height=2160;
    const ctx=c.getContext('2d');const g=ctx.createLinearGradient(0,0,c.width,c.height);
    g.addColorStop(0,'#20b4ff');g.addColorStop(1,'#e54010');ctx.fillStyle=g;ctx.fillRect(0,0,c.width,c.height);
    ctx.clearRect(0,0,60,60);
    ctx.fillStyle='#ffffff';ctx.font='104px sans-serif';ctx.fillText('SYNTHETIC IMAGE QA',160,180);
    return c.toDataURL('image/png').split(',')[1];
  });
  const bytes=Buffer.from(data,'base64');const name='QA-original-4K.png';const sha=digest(bytes);
  const attachmentCount=()=>page.evaluate(async()=>{
    const db=await import('/src/services/storage/indexedDb.ts');return (await db.idbGetAll(db.STORES.ATTACHMENTS)).length;
  });
  const getRecord=()=>page.evaluate(async()=>{
    const db=await import('/src/services/storage/indexedDb.ts');
    return (await db.idbGetAll(db.STORES.NOTES)).find(n=>n.noteType!=='checklist');
  });
  const inline=region.locator('img.apple-note-inline-img');
  const upload=()=>input.setInputFiles({name,mimeType:'image/png',buffer:bytes});
  if(!touch){
    const before=await getRecord();const n=await attachmentCount();
    await page.evaluate(()=>window.qaFailOriginal=true);
    await upload();
    await page.waitForFunction(()=>window.qaRejected===1);
    await inline.waitFor({state:'detached',timeout:15000});
    assert.equal(await attachmentCount(),n,'Failed atomic write must not leave original blob');
    assert.equal((await getRecord()).images.length,before.images.length,'Failed original write must roll back note');
    console.log('PASS atomic quota fault: original + note unchanged');
  }
  if(!touch){
    // Hold the real save at its invocation boundary, not a fake persistence
    // result. The staged preview must not open a preview-only download.
    await page.evaluate(async()=>{
      const {noteService}=await import('/src/services/noteService.ts');
      const actual=noteService.saveNote.bind(noteService);
      let release;const hold=new Promise(resolve=>release=resolve);
      window.qaReleaseOriginal=()=>release();
      noteService.saveNote=async (...args)=>{
        if(args[2]?.length){window.qaOriginalHeld=true;await hold;}
        return actual(...args);
      };
    });
  }
  await upload();
  await inline.first().waitFor({timeout:30000});
  if(!touch){
    await page.waitForFunction(()=>window.qaOriginalHeld);
    // The new image occurrence is displayed but not yet committed.
    await inline.first().click();
    assert.equal(await page.getByRole('dialog',{name:'Xem ảnh chi tiết'}).count(),0);
    await page.getByText('Đang lưu ảnh gốc. Vui lòng thử lại.',{exact:true}).waitFor();
    await page.evaluate(()=>window.qaReleaseOriginal());
    console.log('PASS staged HD image cannot masquerade as original before commit');
  }
  await page.waitForFunction(async()=>{
    const db=await import('/src/services/storage/indexedDb.ts');
    const n=(await db.idbGetAll(db.STORES.NOTES)).find(x=>x.noteType!=='checklist');
    return n?.images?.length===1&&!!n.images[0].originalAttachmentId;
  },null,{timeout:30000});
  const dims=await inline.first().evaluate(img=>img.decode().then(()=>[img.naturalWidth,img.naturalHeight]));
  assert.deepEqual(dims,[1280,720]);
  let record=await getRecord();
  assert.equal(record.images[0].originalSize,bytes.length);assert.equal(record.images[0].originalSha256,sha);
  const prev=record.images[0].size;
  assert(prev<bytes.length,'HD preview is smaller than fixture source');
  await page.reload({waitUntil:'domcontentloaded'});
  if(!(await region.isVisible()))await open.click({timeout:60000});
  await inline.first().waitFor({timeout:30000});
  await inline.first().click();
  const dlBtn=page.getByRole('button',{name:'Tải ảnh về máy',exact:true});
  await dlBtn.waitFor();
  const download=page.waitForEvent('download');
  await dlBtn.click();const received=await download;assert.equal(received.suggestedFilename(),name);
  const originalBytes=await fs.readFile(await received.path());assert.equal(digest(originalBytes),sha);
  console.log('PASS HD preview and exact byte download after reload',viewport,{sourceBytes:bytes.length,previewBytes:prev,dims,sha});
  if(!touch){
    // The passive download confirmation cannot obstruct the actual edit
    // button. Click through it immediately, without a forced click/dismiss.
    const confirmation=page.locator('.liquid-glass-macos27-toast').filter({hasText:'Đã gửi yêu cầu tải ảnh.'});
    if(await confirmation.isVisible())assert.equal(await confirmation.evaluate(el=>getComputedStyle(el).pointerEvents),'none');
    await page.getByRole('button',{name:'Chỉnh sửa ảnh',exact:true}).click();
    const save=page.getByRole('button',{name:'Lưu ảnh đã chỉnh sửa'});
    await save.waitFor();
    await page.waitForFunction(()=>[...document.querySelectorAll('canvas')].some(c=>c.width===3840&&c.height===2160),null,{timeout:30000});
    await page.getByRole('button',{name:'Xoay ảnh 90 độ'}).click();
    await save.click();
    await page.getByRole('button',{name:'Đóng trình sửa ảnh'}).waitFor({state:'detached',timeout:30000});
    record=await getRecord();
    assert(record.images[0].originalAttachmentId && record.images[0].originalAttachmentId !== undefined);
    assert(record.images[0].originalSha256 !== sha);
    await page.getByRole('button',{name:'Tải ảnh về máy',exact:true}).waitFor();
    const event=page.waitForEvent('download');await page.getByRole('button',{name:'Tải ảnh về máy',exact:true}).click();const edited=await event;
    const editedBytes=await fs.readFile(await edited.path());
    assert.equal(digest(editedBytes),record.images[0].originalSha256);
    const editedDims=await page.evaluate(async b64=>{
      const bitmap=await createImageBitmap(await (await fetch('data:image/png;base64,'+b64)).blob());
      try{return [bitmap.width,bitmap.height]}finally{bitmap.close()}
    },editedBytes.toString('base64'));
    assert.deepEqual(editedDims,[2160,3840],'Edited source must retain original pixel dimensions after rotation');
    console.log('PASS explicit full-resolution edit + replacement version exact bytes',editedDims);
  }
  assert.deepEqual(errors,[]);
 }finally{await context.close();}
}
try{await run({width:1280,height:850},false);await run({width:390,height:844},true)}finally{await browser.close()}
