// Real browser PO import and XLSX round-trip; no external AI calls or user data.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import XLSX from '../client/node_modules/xlsx-js-style/dist/xlsx.min.js';
const origin = new URL(process.env.BUYO_URL || 'http://127.0.0.1:4196/').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname));
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const digest=buffer=>createHash('sha256').update(buffer).digest('hex');
// Self-contained, synthetic text-layer PDF, no dependencies or proprietary fixtures.
function pdf(lines){
  const stream=lines.map(([x,y,text])=>`BT /F1 9 Tf ${x} ${y} Td (${text.replace(/[\\()]/g,'\\$&')}) Tj ET\n`).join('');
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`];
  let doc='%PDF-1.4\n';const offsets=[0];
  for(const [i,obj] of objects.entries()){offsets.push(Buffer.byteLength(doc));doc+=`${i+1} 0 obj\n${obj}\nendobj\n`}
  const xref=Buffer.byteLength(doc);doc+=`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;return Buffer.from(doc);
}
function orderPdf(number,quantity,{numberInContent=true,delivery=true}={}){
  const total=(quantity*25000).toFixed(2);
  return pdf([[15,802,'SYNTHETIC QA PURCHASE ORDER'],[15,740,'Vendor Code: V9900001'],[15,727,'Vendor Name: QA SUPPLIER'],...(numberInContent?[[15,717,'PO No: '+number]]:[]),[15,706,'Order Date: 02/01/2027'],...(delivery?[[320,706,'Delivery Date: 05/01/2027']]:[]),[15,621,'STT Internal Code Barcode/PLU Item Total'],[19,599,`1 I0099001 8938548214257 QA Product ${quantity}.00 Chai 25000.00 0.00 25000.00 0.00 ${total}`],[228,532,'GRAND TOTAL'],[500,532,total]]);
}
const fixture=(name,buffer,mimeType='application/pdf')=>({name,buffer,mimeType});
const original=fixture('990720.pdf',orderPdf('990720',4));
const blank=fixture('990720 - QA BLANK.pdf',pdf([]));
const incomplete=fixture('990720 - Truncated.pdf',orderPdf('990720',8,{delivery:false}));
const filenameOnly=fixture('990720 - QA SUPPLIER.pdf',orderPdf('990720',9,{numberInContent:false}));
const revision=fixture('990720-revised.pdf',orderPdf('990720',6));
const second=fixture('990721.pdf',orderPdf('990721',5));
const png=fixture('image.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=','base64'),'image/png');
try{
for(const viewport of [{width:1280,height:800},{width:390,height:844}]){
 const c=await browser.newContext({viewport,hasTouch:viewport.width<500,isMobile:viewport.width<500,serviceWorkers:'block'});
 await c.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
 const p=await c.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(30000);
 try{
 await p.goto(origin+'/purchase-orders',{waitUntil:'domcontentloaded'});
 await p.locator('input[type=file]').first().waitFor({state:'attached'});
 // Inspect the actual application stores. The synthetic profile has no other records.
 const snapshot=()=>p.evaluate(async()=>{
  for(const {name} of await indexedDB.databases()){
   if(!name)continue;
   const d=await new Promise((r,j)=>{const q=indexedDB.open(name);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});
   try{
    if(!d.objectStoreNames.contains('purchase_orders'))continue;
    const all=store=>new Promise((r,j)=>{const q=d.transaction(store).objectStore(store).getAll();q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});
    const rows=await all('purchase_orders'),files=await all('po_files');
    const fileMeta=await Promise.all(files.map(async f=>({id:f.id,name:f.name,hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await f.blob.arrayBuffer())),x=>x.toString(16).padStart(2,'0')).join('')})));
    return {rows,files:fileMeta};
   }finally{d.close()}
  }
  return null;
 });
 const upload=async(files,toast)=>{
  // Remove a completed previous progress strip only via next batch reset,
  // not via the dismiss button; exercise stale outcome prevention.
  await p.locator('input[type=file]').first().setInputFiles(files);
  await p.getByText(toast,{exact:true}).waitFor({timeout:60000});
  await p.getByRole('button',{name:'Ẩn danh sách'}).waitFor();
  const panel=p.getByText('Tiến trình nhập',{exact:true}).locator('..');
  assert.match(await panel.innerText(),new RegExp(`${files.length}/${files.length}`));
  return snapshot();
 };
 const before=await upload([original],'Quét xong 1 tệp: +1 đơn mới');
 assert.equal(before.rows.length,1);assert.equal(before.rows[0].grandTotal,100000);assert.equal(before.rows[0].items[0].qtyOrdered,4);assert.equal(before.rows[0].needsReview,false);
 assert.deepEqual(before.files,[{id:before.rows[0].fileRefId,name:original.name,hash:digest(original.buffer)}]);
 const dup=await upload([original],'Tất cả 1 tệp PO đã tồn tại trong hệ thống');assert.deepEqual(dup,before);
 const failed=await upload([blank,incomplete,filenameOnly],'Không thể trích xuất 3 tệp PO');assert.deepEqual(failed,before);
 assert.match(await p.getByText('Tiến trình nhập',{exact:true}).locator('..').innerText(),/Thất bại/);
 const revised=await upload([revision],'Quét xong 1 tệp: 1 cập nhật');assert.equal(revised.rows[0].id,before.rows[0].id);assert.equal(revised.rows[0].grandTotal,150000);assert.equal(revised.rows[0].items[0].qtyOrdered,6);
 assert.deepEqual(revised.files,[{id:revised.rows[0].fileRefId,name:revision.name,hash:digest(revision.buffer)}]);assert.notEqual(revised.rows[0].fileRefId,before.rows[0].fileRefId);
 assert.match(await p.getByText('Tiến trình nhập',{exact:true}).locator('..').innerText(),/Thành công/);
 const result=await upload([second,fixture('broken.pdf',Buffer.from('not a pdf')),png],'Quét xong 3 tệp: +1 đơn mới · 2 lỗi');
 assert.equal(result.rows.length,2);assert.equal(result.files.length,2);assert.equal(result.rows.find(x=>x.poNumber==='990721').grandTotal,125000);
 assert.match(await p.getByText('Tiến trình nhập',{exact:true}).locator('..').innerText(),/Một phần/);
 await p.reload({waitUntil:'domcontentloaded'});await p.getByText('990720',{exact:true}).filter({visible:true}).first().waitFor();
 assert.deepEqual(await snapshot(),result);
 const dlPromise=p.waitForEvent('download',{timeout:60000});
 await p.getByRole('button',{name:'Xuất Excel'}).click();
 // Diagnose a real export failure immediately rather than waiting for a nonexistent download.
 const outcome=await Promise.race([dlPromise.then(dl=>({dl})),p.getByText('Xuất file Excel thất bại',{exact:true}).waitFor({timeout:60000}).then(()=>({failed:true}))]);
 assert(!outcome.failed,'The application reported Excel export failure');
 const dl=outcome.dl;
 const wb=XLSX.read(await readFile(await dl.path()),{type:'buffer'});
 assert.deepEqual(wb.SheetNames,['TỔNG HỢP PO','CHI TIẾT MẶT HÀNG']);
 const detail=XLSX.utils.sheet_to_json(wb.Sheets['CHI TIẾT MẶT HÀNG'],{header:1});const data=detail.filter(r=>r[1]==='990720'||r[1]==='990721');
 assert.deepEqual(data.map(row=>[row[1],row[9],row[13]]).sort(),[['990720',6,150000],['990721',5,125000]]);
 assert.deepEqual(errors,[]);
 console.log('PASS PDF valid, duplicate, blank/truncated/filename-only same-PO preservation, revision, corrupt + image no-key mixed, reload, original SHA256, 2-sheet Excel',viewport);
 }catch(e){console.log('FAIL',viewport,String(e));console.log((await p.locator('body').innerText()).slice(0,2500));throw e;}finally{await c.close()}
}
}finally{await browser.close()}
