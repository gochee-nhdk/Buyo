import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
// Real browser regression with isolated synthetic PO data; run on loopback Vite dev.
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196/').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname));
const prod=false;
const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),headless:true,...(prod?{proxy:{server:process.env.HTTPS_PROXY}}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const context=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block',ignoreHTTPSErrors:prod,reducedMotion:'reduce'});
const p=await context.newPage(),errors=[];
p.setDefaultTimeout(10000);p.on('pageerror',e=>errors.push(e.message));
await context.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
await p.addInitScript(()=>{
 window.qaPoReads={all:0,byId:0};const all=IDBObjectStore.prototype.getAll,one=IDBObjectStore.prototype.get;
 IDBObjectStore.prototype.getAll=function(...args){if(this.name==='purchase_orders')window.qaPoReads.all++;return all.call(this,...args)};
 IDBObjectStore.prototype.get=function(...args){if(this.name==='purchase_orders')window.qaPoReads.byId++;return one.call(this,...args)};
});
try{
 await p.goto(origin+'/purchase-orders',{waitUntil:'domcontentloaded'});
 console.log('Opened PO page');for(const name of ['QA Folder A','QA Folder B']){
  await p.getByRole('button',{name:'Thư mục mới',exact:true}).click({timeout:30000});await p.locator('#po-folder-name').fill(name);await p.getByRole('button',{name:'Tạo thư mục',exact:true}).click();
  await p.getByText('Đã tạo thư mục '+name,{exact:true}).waitFor();console.log('Created folder',name);
 }
 await p.getByRole('button',{name:/^Tất cả PO/}).click();
 await p.getByRole('button',{name:'Tạo đơn PO thủ công'}).click();
 const f=p.getByRole('dialog',{name:'Tạo đơn PO thủ công'});
 await f.getByRole('textbox',{name:'Số PO *'}).fill('990701');await f.getByRole('textbox',{name:'Nhà cung cấp *'}).fill('QA NCC');await f.getByRole('textbox',{name:'Mã SKU dòng 1'}).fill('QA0001');await f.getByRole('textbox',{name:'Tên mặt hàng dòng 1'}).fill('Hàng thử');await f.getByRole('spinbutton',{name:'Số lượng dòng 1'}).fill('2');await f.getByRole('spinbutton',{name:'Đơn giá dòng 1'}).fill('12500');await f.getByRole('button',{name:'Tạo đơn PO',exact:true}).click();
 await p.getByRole('button',{name:'Đóng chi tiết PO'}).click({timeout:30000});console.log('Created manual PO');
 const row=p.getByRole('row').filter({hasText:'990701'});
 async function move(name){await row.locator('label').filter({has:p.getByRole('checkbox',{name:'Chọn đơn 990701'})}).click();await p.getByRole('button',{name:'Chuyển thư mục (1)',exact:true}).click();await p.getByRole('menuitem').filter({hasText:name}).click();await p.getByText('Đã chuyển 1 đơn PO vào thư mục '+name,{exact:true}).waitFor();await row.getByText(name,{exact:true}).waitFor();}
 await p.evaluate(()=>{window.qaPoReads={all:0,byId:0}});
 await move('QA Folder A');await move('QA Folder B');
 const reads=await p.evaluate(()=>window.qaPoReads);
 console.log('Two real moves read pattern',reads);
 const old=p.getByText('Đã chuyển 1 đơn PO vào thư mục QA Folder A',{exact:true}).locator('..').getByRole('button',{name:'Hoàn tác',exact:true});
 await old.click({timeout:3000});
 await p.getByText('Không thể hoàn tác: dữ liệu hoặc thư mục đã thay đổi, vui lòng kiểm tra lại.',{exact:true}).waitFor();
 const rowText=await row.innerText();console.log('After undo of stale first move',rowText);
 const persisted=await p.evaluate(async()=>{const dbs=await indexedDB.databases();for(const {name} of dbs){if(!name)continue;const d=await new Promise((r,j)=>{const q=indexedDB.open(name);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});try{if(!d.objectStoreNames.contains('purchase_orders')||!d.objectStoreNames.contains('po_folders'))continue;const tx=d.transaction(['purchase_orders','po_folders']);const g=n=>new Promise((r,j)=>{const q=tx.objectStore(n).getAll();q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});const [orders,folders]=await Promise.all([g('purchase_orders'),g('po_folders')]);const po=orders.find(o=>o.poNumber==='990701');if(po)return {folder:folders.find(f=>f.id===po.folderId)?.name??null,num:po.poNumber}}finally{d.close()}}return null});
 console.log('Persistent result',persisted);assert.equal(persisted?.folder,'QA Folder B','Stale undo must not overwrite the later folder move');
 assert.equal(reads.all,0,'Moving two individual POs must not scan the entire order store');
 // The latest valid move still has a working undo; persist and reload.
 await p.getByText('Đã chuyển 1 đơn PO vào thư mục QA Folder B',{exact:true}).locator('..').getByRole('button',{name:'Hoàn tác',exact:true}).click({timeout:3000});
 await p.getByText('Đã hoàn tác chuyển 1 đơn PO',{exact:true}).waitFor();
 await row.getByText('QA Folder A',{exact:true}).waitFor();
 await p.reload({waitUntil:'domcontentloaded'});
 await row.getByText('QA Folder A',{exact:true}).waitFor({timeout:30000});
 assert.deepEqual(errors,[]);
 console.log('PASS stale undo rejected, latest undo restored A, reload persists, no full scan or uncaught JS errors');

}catch(e){console.error(String(e));console.error((await p.locator('body').innerText()).slice(-1500));throw e;}finally{await browser.close();}
