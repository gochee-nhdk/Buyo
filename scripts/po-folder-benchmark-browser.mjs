// Reproducible microbenchmark: actual IndexedDB, 1,000 synthetic POs × 20 lines.
// Run against baseline and proposed loopback Vite servers; report actual counts and times.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196/').origin;
assert(['localhost','127.0.0.1','[::1]'].includes(new URL(origin).hostname));
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
try {
 const c=await browser.newContext({serviceWorkers:'block'}),p=await c.newPage();
 await p.route('**/*',r=>r.request().url()===origin+'/__qa_blank'?r.fulfill({contentType:'text/html',body:'<!doctype html><title>QA</title>'}):r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 await p.goto(origin+'/__qa_blank');
 const result=await p.evaluate(async()=>{
  const {poService}=await import('/src/services/poService.ts');const db=await import('/src/services/storage/indexedDb.ts');
  const folders=await Promise.all(['A','B'].map(name=>poService.createFolder({name})));
  const items=Array.from({length:20},(_,i)=>({lineNo:i+1,internalCode:'QA'+i,itemName:'Synthetic item '+i,barcode:'',qtyOrdered:2,qtyReceived:null,uom:'Cái',unitPriceBeforeVat:1000,unitPriceAfterDiscount:1000,discountPct:0,vatPct:0,lineTotalBeforeVat:2000}));
  const sample=await poService.createManualPO({poNumber:'990799',vendorName:'QA',grandTotal:40000,deliveryDate:'2027-01-02',items});
  const rows=Array.from({length:1000},(_,i)=>({...sample,id:'qa_benchmark_'+i,poNumber:String(910000+i)}));
  await db.idbBulkPut(db.STORES.PURCHASE_ORDERS,rows);
  const selected=rows[0].id,counts={full:0,targeted:0},all=IDBObjectStore.prototype.getAll,get=IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.getAll=function(...args){if(this.name===db.STORES.PURCHASE_ORDERS)counts.full++;return all.apply(this,args)};
  IDBObjectStore.prototype.get=function(...args){if(this.name===db.STORES.PURCHASE_ORDERS)counts.targeted++;return get.apply(this,args)};
  const times=[];
  try{for(let i=0;i<5;i++){const start=performance.now();await poService.batchAssignPOsToFolder([selected],folders[i%2].id);times.push(performance.now()-start);}}finally{IDBObjectStore.prototype.getAll=all;IDBObjectStore.prototype.get=get;}
  const final=await db.idbGetById(db.STORES.PURCHASE_ORDERS,selected);
  return {records:1001,linesPerRecord:20,moves:5,fullReads:counts.full,targetedReads:counts.targeted,timesMs:times.map(t=>Math.round(t*10)/10),medianMs:Math.round([...times].sort((a,b)=>a-b)[2]*10)/10,finalCorrect:final.folderId===folders[0].id};
 });
 assert(result.finalCorrect);console.log(JSON.stringify(result,null,2));
}finally{await browser.close();}
