#!/usr/bin/env node
// Optional heavy loopback stress gate. Defaults to 4 × 24 MiB synthetic
// documents (~128 MiB portable backup), isolated profiles; never production.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196/').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname));
const mib=Number(process.env.BUYO_BACKUP_SCALE_MIB||96);
assert(Number.isSafeInteger(mib)&&mib>=4&&mib<=120&&mib%4===0,'Use a bounded 4–120 MiB synthetic fixture');
const temp=await mkdtemp(path.join(tmpdir(),'buyo-backup-scale-'));
const files=[],expected={};
for(let i=0;i<4;i++){
  const name=`qa-scale-${i}.txt`,pathname=path.join(temp,name);
  const file=Buffer.alloc(mib/4*1024*1024, `Synthetic QA only - document ${i}\n`);
  expected[name]=createHash('sha256').update(file).digest('hex');
  await writeFile(pathname,file);files.push(pathname);
}
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
async function open(){
 const context=await browser.newContext({viewport:{width:1280,height:850},acceptDownloads:true,serviceWorkers:'block'});
 const page=await context.newPage();let errors=[];page.on('pageerror',e=>errors.push(e.message));
 await context.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
 await page.goto(origin+'/',{waitUntil:'domcontentloaded'});return {context,page,errors};
}
async function settings(page){
 await page.goto(origin+'/settings',{waitUntil:'domcontentloaded'});await page.getByRole('tab',{name:'Sao lưu',exact:true}).click({timeout:30000});
}
async function rows(page){return page.evaluate(async()=>{
 for(const {name} of await indexedDB.databases()){
  const d=await new Promise((r,j)=>{const q=indexedDB.open(name);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});
  try{
   if(!d.objectStoreNames.contains('attachments'))continue;
   const list=await new Promise((r,j)=>{const q=d.transaction('attachments').objectStore('attachments').getAll();q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});
   return await Promise.all(list.map(async a=>({name:a.name,size:a.blob.size,sha:[...new Uint8Array(await crypto.subtle.digest('SHA-256',await a.blob.arrayBuffer()))].map(b=>b.toString(16).padStart(2,'0')).join('')})));
  }finally{d.close();}
 }return [];
});}
let backupPath;
try{
 const source=await open();
 try{
  const {page}=source;
  await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
  const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.getByRole('button',{name:'Đính kèm file',exact:true}).click()]);
  await chooser.setFiles(files);
  const start=performance.now();
  for(let i=0;i<180;i++){
   const count=await page.locator('.apple-file-attachment').count();
   if(count===4){await page.getByText('Đã lưu',{exact:true}).waitFor({timeout:90000});break;}
   if(i===179)throw Error('Attachments not inserted');await page.waitForTimeout(500);
  }
  const actual=await rows(page);assert.equal(actual.length,4);for(const a of actual)assert.equal(a.sha,expected[a.name]);
  console.log('PASS attachments',mib,'MiB save ms',Math.round(performance.now()-start));
  await settings(page);
  // No account passwords or provider keys exist in this synthetic profile.
  for(const label of [/Kèm mật khẩu tài khoản trong file sao lưu/,/Kèm API Key Gemini & cấu hình SMTP/]){
   const control=page.getByText(label).first(),c=control.locator('..').getByRole('checkbox');
   if(await c.count()){if(await c.getAttribute('aria-checked')==='true'||await c.isChecked().catch(()=>false))await c.click()}else await control.click();
  }
  const t=performance.now();const download=page.waitForEvent('download',{timeout:120000});
  await page.getByRole('button',{name:'Xuất không mật khẩu',exact:true}).click();const file=await download;
  backupPath=path.join(temp,'qa-scale.buyobackup');await file.saveAs(backupPath);
  const backupBytes=(await stat(backupPath)).size;
  console.log('PASS full export',backupBytes,'bytes, ms',Math.round(performance.now()-t));
  const envelope=JSON.parse(await readFile(backupPath,'utf8')),payload=JSON.parse(envelope.payload);
  assert.equal(payload.manifest.binaryCoverage.attachments,'complete');assert.equal(payload.attachments.length,4);
  for(const a of payload.attachments) assert.equal(createHash('sha256').update(Buffer.from(a.dataBase64,'base64')).digest('hex'),expected[a.name]);
  assert.deepEqual(source.errors,[]);
 }finally{await source.context.close();}
 const target=await open();
 try{
  await settings(target.page);const t=performance.now();
  await target.page.locator('input[name=buyobackup-file-upload]').setInputFiles(backupPath);
  await target.page.getByText(/Nhập dữ liệu thành công|Nhập dữ liệu có lưu ý/).first().waitFor({timeout:180000});
  const actual=await rows(target.page);assert.equal(actual.length,4);for(const a of actual)assert.equal(a.sha,expected[a.name]);
  assert.deepEqual(target.errors,[]);
  console.log('PASS import fresh profile exact 4 binary SHA',mib,'MiB, ms',Math.round(performance.now()-t));
 }finally{await target.context.close();}
}finally{await browser.close();await rm(temp,{recursive:true,force:true});}
