import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
// A real IndexedDB read is deliberately held at the status/move boundary.
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196/').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname));
const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const c=await browser.newContext({serviceWorkers:'block'});
const p=await c.newPage();await p.route('**/*',r=>r.request().url()===origin+'/__qa_blank'?r.fulfill({contentType:'text/html',body:'<!doctype html><title>QA</title>'}):r.request().url().startsWith(origin+'/')?r.continue():r.abort());
try{await p.goto(origin+'/__qa_blank');
const result=await p.evaluate(async()=>{
 const {poService}=await import('/src/services/poService.ts');const db=await import('/src/services/storage/indexedDb.ts');
 const folder=await poService.createFolder({name:'QA Folder'});
 const rec=await poService.createManualPO({poNumber:'990705',vendorName:'QA vendor',grandTotal:25000,documentDate:'2027-01-01',deliveryDate:'2027-01-02',items:[{lineNo:1,internalCode:'QA1',itemName:'Test',qtyOrdered:2,unitPriceBeforeVat:12500,lineTotalBeforeVat:25000,unitPriceAfterDiscount:12500,discountPct:0,vatPct:0,uom:'Cái',barcode:''}]});
 const realGet=IDBObjectStore.prototype.get;const desc=Object.getOwnPropertyDescriptor(IDBRequest.prototype,'onsuccess');
 let release,ready;const held=new Promise(r=>release=r),captured=new Promise(r=>ready=r);let once=false;
 IDBObjectStore.prototype.get=function(id,...args){
 const req=realGet.call(this,id,...args);
 if(this.name==='purchase_orders'&&id===rec.id&&!once){once=true;Object.defineProperty(req,'onsuccess',{configurable:true,set(handler){desc.set.call(req,function(event){ready();void held.then(()=>handler.call(req,event));});},get(){return desc.get.call(req);}})}
 return req;
 };
 try{
  const status=poService.markReceived(rec.id,'received QA');
  await captured; // status holds a snapshot, but callback has not returned to service.
  // Start a separate action while a real read is paused; the new lock may queue it.
  const moving=poService.batchAssignPOsToFolder([rec.id],folder.id);
  const movedBeforeStatus=await Promise.race([moving.then(()=>true),new Promise(r=>setTimeout(()=>r(false),500))]);
  release();
  const results=await Promise.allSettled([status,moving]);const final=await db.idbGetById(db.STORES.PURCHASE_ORDERS,rec.id);
  return {movedBeforeStatus,status:final.status,folderRetained:final.folderId===folder.id,note:final.trackingNote,fulfilled:results.every(x=>x.status==='fulfilled')};
 }finally{release();IDBObjectStore.prototype.get=realGet;}
});console.log('Concurrent status and folder actions',result);assert(result.folderRetained&&result.status==='received'&&result.note==='received QA'&&result.fulfilled);assert.equal(result.movedBeforeStatus,false);console.log('PASS concurrent receipt and move both persist');
const atomic=await p.evaluate(async()=>{
 const {poService}=await import('/src/services/poService.ts');const db=await import('/src/services/storage/indexedDb.ts');
 const folders=await Promise.all(['Original one','Original two','Destination'].map(name=>poService.createFolder({name})));
 const make=(poNumber,folderId)=>poService.createManualPO({poNumber,folderId,vendorName:'QA',grandTotal:0,deliveryDate:'2027-01-02',items:[]});
 const [one,two]=await Promise.all([make('990706',folders[0].id),make('990707',folders[1].id)]);
 const receipt=await poService.movePOsToFolderWithReceipt([one.id,two.id],folders[2].id);
 const check=async()=>{const rows=await db.idbGetManyByIds(db.STORES.PURCHASE_ORDERS,[one.id,two.id]);return rows.map(r=>r.folderId);};
 // A deleted source folder must prevent all undo writes, not leave a partial result.
 await db.idbDelete(db.STORES.PO_FOLDERS,folders[1].id);
 const missingRejected=await poService.undoPOFolderMove(receipt.changes).then(()=>false,()=>true);
 const missingPreserved=(await check()).every(id=>id===folders[2].id);
 await db.idbPut(db.STORES.PO_FOLDERS,folders[1]);
 const put=IDBObjectStore.prototype.put;let count=0;
 IDBObjectStore.prototype.put=function(...args){if(this.name==='purchase_orders'&&++count===2)throw new DOMException('Synthetic second write quota fault','QuotaExceededError');return put.apply(this,args);};
 let quotaRejected;
 try{quotaRejected=await poService.undoPOFolderMove(receipt.changes).then(()=>false,()=>true);}finally{IDBObjectStore.prototype.put=put;}
 const quotaPreserved=(await check()).every(id=>id===folders[2].id);
 const {getQuotaWriteFailures}=await import('/src/services/storage/writeHealth.ts');
 const quotaReported=getQuotaWriteFailures().some(f=>f.store===db.STORES.PURCHASE_ORDERS);
 await poService.undoPOFolderMove(receipt.changes);
 const quotaCleared=!getQuotaWriteFailures().some(f=>f.store===db.STORES.PURCHASE_ORDERS);
 const [a,b]=await check();
 return {missingRejected,missingPreserved,quotaRejected,quotaPreserved,quotaReported,quotaCleared,restored:a===folders[0].id&&b===folders[1].id};
});
console.log('Real IndexedDB multi-folder undo',atomic);
assert(Object.values(atomic).every(Boolean));
console.log('PASS mixed-folder undo atomic under missing-folder and second-write faults');
}finally{await browser.close();}
