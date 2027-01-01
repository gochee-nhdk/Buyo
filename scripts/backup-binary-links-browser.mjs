// Local synthetic browser only. Test real UI export/import and controlled missing source fault; no real user data.
import {chromium} from 'playwright-core';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196/').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback browser only');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const sha=b=>createHash('sha256').update(b).digest('hex');
async function open(){const context=await browser.newContext({viewport:{width:1280,height:850},acceptDownloads:true,serviceWorkers:'block'});
const page=await context.newPage();await page.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
await page.addInitScript(()=>{Object.defineProperty(window,'Worker',{value:undefined,configurable:true});window.qaDb=async()=>{for(const {name} of await indexedDB.databases()){const d=await new Promise((r,j)=>{const q=indexedDB.open(name);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});if(d.objectStoreNames.contains('notes')&&d.objectStoreNames.contains('attachments'))return d;d.close()}throw Error('DB unavailable')};window.qaRead=async store=>{const d=await window.qaDb();try{return await new Promise((r,j)=>{const q=d.transaction(store).objectStore(store).getAll();q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})}finally{d.close()}}});
await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
return {context,page}}
async function settings(page){await page.goto(origin+'/settings',{waitUntil:'domcontentloaded'});await page.getByRole('tab',{name:'Sao lưu',exact:true}).click({timeout:30000});}
async function exportPlain(page){for(const label of [/Kèm mật khẩu tài khoản trong file sao lưu/,/Kèm API Key Gemini & cấu hình SMTP/]){const control=page.getByText(label).first();const c=control.locator('..').getByRole('checkbox');if(await c.count()){if(await c.getAttribute('aria-checked')==='true'||await c.isChecked().catch(()=>false))await c.click()}else await control.click();}
const btn=page.getByRole('button',{name:'Xuất không mật khẩu',exact:true});await btn.waitFor({timeout:20000});const dl=page.waitForEvent('download',{timeout:30000});await btn.click();return readFile(await (await dl).path())}
try{const {context,page}=await open();let payload,encryptedPayload,source,ref;const qaPassphrase=['qa','synthetic','local','only'].join('-');try{
 await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
 const region=page.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});await region.locator('[contenteditable=true]').first().waitFor();
 await region.getByPlaceholder('Tiêu đề ghi chú...').fill('QA backup image ref');await page.getByText('Đã lưu',{exact:true}).waitFor({timeout:20000});
 const b64=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=3000;c.height=1800;const x=c.getContext('2d');x.fillStyle='#39ad69';x.fillRect(0,0,3000,1800);x.fillStyle='#112233';x.font='100px sans-serif';x.fillText('QA synthetic image original',80,190);return c.toDataURL('image/png').split(',')[1]});
 source=Buffer.from(b64,'base64');await region.locator('input[type=file][multiple]').first().setInputFiles({name:'QA-backup-original.png',mimeType:'image/png',buffer:source});
 for(let i=0;i<120;i++){const done=await page.evaluate(async()=>{const ns=await window.qaRead('notes');return ns.some(n=>n.images?.some(i=>i.originalAttachmentId))});if(done)break;if(i===119)throw Error('original ref not committed');await page.waitForTimeout(250)}
 ref=await page.evaluate(async()=>{const ns=await window.qaRead('notes');return ns.find(n=>n.images?.some(i=>i.originalAttachmentId))?.images[0]});assert(ref,'source missing after wait');
 assert.equal(ref.originalSha256,sha(source));await settings(page);
 payload=await exportPlain(page);console.log('PASS intact full export bytes',payload.length,'source',source.length,ref.originalAttachmentId);
 await page.locator('#fm-backup-export-password').fill(qaPassphrase);
 const encryptedDownload=page.waitForEvent('download',{timeout:30000});
 await page.getByRole('button',{name:'Xuất mã hóa',exact:true}).click();
 encryptedPayload=await readFile(await (await encryptedDownload).path());
 const encryptedEnvelope=JSON.parse(encryptedPayload.toString('utf8'));
 assert.equal(encryptedEnvelope.header.encrypted,true);
 assert(!encryptedPayload.toString('utf8').includes('QA backup image ref'));
 assert(!encryptedPayload.toString('utf8').includes(source.toString('base64')));
 await page.locator('#fm-backup-export-password').fill('');
 console.log('PASS encrypted full export contains no plaintext note title or original bytes');

 // Controlled corruption in this isolated synthetic browser only.
 await page.evaluate(async id=>{const d=await window.qaDb();await new Promise((r,j)=>{const tx=d.transaction('attachments','readwrite');tx.objectStore('attachments').delete(id);tx.oncomplete=r;tx.onerror=()=>j(tx.error)});d.close()},ref.originalAttachmentId);
 assert(!(await page.evaluate(()=>window.qaRead('attachments'))).some(a=>a.id===ref.originalAttachmentId));
 let unexpectedDownloads=0;page.on('download',()=>unexpectedDownloads++);
 await page.getByRole('button',{name:'Xuất không mật khẩu',exact:true}).click();
 await page.getByText(/Thiếu hoặc không khớp dữ liệu gốc/).first().waitFor({timeout:30000});
 assert.equal(unexpectedDownloads,0,'Incomplete full backup must not produce a file');
 const retained=await page.evaluate(async()=>{const notes=await window.qaRead('notes');return notes.find(n=>n.title==='QA backup image ref')?.images?.[0]?.originalAttachmentId});
 assert.equal(retained,ref.originalAttachmentId,'Export rejection must not modify original reference');
 console.log('PASS missing original rejects export, keeps note, zero downloads');
 }finally{await context.close()}
 const target=await open();try{
 await settings(target.page);await target.page.locator('input[name=buyobackup-file-upload]').setInputFiles({name:'QA-valid.buyobackup',mimeType:'application/json',buffer:payload});
 await target.page.getByText(/Nhập dữ liệu thành công|Nhập dữ liệu có lưu ý/).first().waitFor({timeout:45000});
 const restored=await target.page.evaluate(async()=>{const ns=await window.qaRead('notes');const n=ns.find(n=>n.images?.some(i=>i.originalAttachmentId));const im=n.images[0];const a=(await window.qaRead('attachments')).find(a=>a.id===im.originalAttachmentId);const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await a.blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');return {hash,size:a.blob.size,ref:im.originalSha256}});
 assert.deepEqual(restored,{hash:sha(source),size:source.length,ref:sha(source)});console.log('PASS original source backup restore fresh profile',restored);
 // Build a checksum-correct but incomplete package. Both header and payload
 // hashes are recomputed so only graph validation can catch the omission.
 const broken=JSON.parse(payload.toString('utf8')),body=JSON.parse(broken.payload);
 assert.equal(body.manifest.binaryCoverage.attachments,'complete');
 body.attachments=[];body.manifest.attachments={total:0,totalBytes:0};
 broken.payload=JSON.stringify(body);broken.header.checksum=sha(broken.payload);
 broken.header.totalItems.attachments=0;
 const h=broken.header;h.headerChecksum=sha(JSON.stringify({ appName:h.appName,version:h.version,exportedAt:h.exportedAt,encrypted:Boolean(h.encrypted),checksum:h.checksum,totalItems:h.totalItems }));
 await target.page.locator('input[name=buyobackup-file-upload]').setInputFiles({name:'QA-incomplete.buyobackup',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(broken))});
 await target.page.getByText('Nhập dữ liệu có lỗi',{exact:true}).waitFor({timeout:30000});
 assert.match(await target.page.locator('body').innerText(),/Thiếu hoặc không khớp dữ liệu gốc/);
 const after=await target.page.evaluate(async()=>{const ns=await window.qaRead('notes');const n=ns.find(n=>n.images?.some(i=>i.originalAttachmentId));const im=n.images[0];const a=(await window.qaRead('attachments')).find(a=>a.id===im.originalAttachmentId);const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await a.blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');return {hash,size:a.blob.size,ref:im.originalSha256}});
 assert.deepEqual(after,restored,'Rejected incomplete import must not alter existing original');
 console.log('PASS checksum-correct incomplete full import rejected, intact source preserved');
 }finally{await target.context.close()}
 const secure=await open();try{
 await settings(secure.page);
 await secure.page.locator('input[name=buyobackup-file-upload]').setInputFiles({name:'QA-encrypted.buyobackup',mimeType:'application/json',buffer:encryptedPayload});
 const password=secure.page.getByPlaceholder('Nhập mật khẩu giải mã...');
 await password.fill('wrong-synthetic-passphrase');
 await secure.page.getByRole('button',{name:'Giải mã & Khôi phục'}).click();
 await secure.page.getByText(/Nhập thất bại:/).first().waitFor({timeout:30000});
 assert.equal((await secure.page.evaluate(()=>window.qaRead('attachments'))).length,0,'wrong password must not write source');
 await password.waitFor({state:'visible'});
 await password.fill(qaPassphrase);
 await secure.page.getByRole('button',{name:'Giải mã & Khôi phục'}).click();
 await secure.page.getByText(/Nhập dữ liệu thành công|Nhập dữ liệu có lưu ý/).first().waitFor({timeout:45000});
 const restored=await secure.page.evaluate(async()=>{const ns=await window.qaRead('notes');const n=ns.find(n=>n.images?.some(i=>i.originalAttachmentId));const im=n.images[0];const a=(await window.qaRead('attachments')).find(a=>a.id===im.originalAttachmentId);const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await a.blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');return {hash,size:a.blob.size,ref:im.originalSha256}});
 assert.deepEqual(restored,{hash:sha(source),size:source.length,ref:sha(source)});
 console.log('PASS encrypted backup: wrong passphrase writes nothing, correct passphrase restores exact original SHA');
 }finally{await secure.context.close()}
}finally{await browser.close()}
