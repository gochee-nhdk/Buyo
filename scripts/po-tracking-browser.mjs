// Browser-backed end-to-end PO status, supplier, safe folder deletion and persistence.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196/').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname));
const prod=origin.startsWith('https://');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),...(prod?{proxy:{server:process.env.HTTPS_PROXY}}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
try{
for(const viewport of [{width:1280,height:800},{width:390,height:844}]){
 const c=await browser.newContext({viewport,hasTouch:viewport.width<500,isMobile:viewport.width<500,serviceWorkers:'block',ignoreHTTPSErrors:prod});
 await c.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
 const p=await c.newPage(), errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(20000);
 try{
 await p.goto(origin+'/purchase-orders',{waitUntil:'domcontentloaded'});
 await p.getByRole('button',{name:'Thư mục mới',exact:true}).click({timeout:30000});await p.locator('#po-folder-name').fill('QA Tracking');await p.getByRole('button',{name:'Tạo thư mục',exact:true}).click();await p.getByText('Đã tạo thư mục QA Tracking',{exact:true}).waitFor();
 await p.getByRole('button',{name:'Tạo đơn PO thủ công'}).click();
 const form=p.getByRole('dialog',{name:'Tạo đơn PO thủ công'});
 await form.getByRole('textbox',{name:'Số PO *'}).fill('990710');await form.getByRole('textbox',{name:'Nhà cung cấp *'}).fill('NCC thử nghiệm');await form.getByRole('textbox',{name:'Mã SKU dòng 1'}).fill('QA0002');await form.getByRole('textbox',{name:'Tên mặt hàng dòng 1'}).fill('Sản phẩm QA');await form.getByRole('spinbutton',{name:'Số lượng dòng 1'}).fill('4');await form.getByRole('spinbutton',{name:'Đơn giá dòng 1'}).fill('25000');await form.getByRole('button',{name:'Tạo đơn PO',exact:true}).click();
 const detail=p.getByRole('dialog',{name:'Chi tiết đơn mua hàng 990710'});await detail.waitFor();
 assert.match(await detail.innerText(),/100[.,]000/);
 await detail.getByRole('button',{name:'Chưa check',exact:true}).click();await detail.getByRole('button',{name:'Đã check',exact:true}).waitFor();
 await detail.getByRole('button',{name:'Đã check',exact:true}).click();await detail.getByRole('button',{name:'Chưa check',exact:true}).waitFor();
 await detail.getByRole('button',{name:'Về một phần',exact:true}).click();await detail.getByRole('spinbutton').filter({visible:true}).first().fill('2');await detail.getByRole('button',{name:'Lưu số lượng thực nhận',exact:true}).click();await p.getByText('Đã cập nhật số lượng thực nhận cho 990710',{exact:true}).waitFor();
 await detail.getByRole('button',{name:'Hẹn giao lại',exact:true}).click();await detail.getByRole('button',{name:'Ngày mai',exact:true}).click();await detail.getByRole('button',{name:'Lưu lịch giao mới',exact:true}).click();await p.getByText(/^Đã hẹn giao lại 990710 sang/).waitFor();
 await detail.getByRole('button',{name:'Đã nhận',exact:true}).click();await p.getByText('Đã xác nhận nhận đủ đơn 990710',{exact:true}).waitFor();
 await detail.getByRole('button',{name:'Mở lại theo dõi',exact:true}).click();await p.getByText('Đã mở lại theo dõi đơn 990710',{exact:true}).waitFor();
 await detail.getByRole('button',{name:'Hủy đơn',exact:true}).click();await p.getByText('Đã đánh dấu hủy đơn 990710',{exact:true}).waitFor();
 await detail.getByRole('button',{name:'Đóng chi tiết PO'}).click();
 const menuTrigger=p.getByRole('button',{name:'Tùy chọn thư mục QA Tracking',exact:true});
 await menuTrigger.click();
 const menu=p.getByRole('menu',{name:'Tùy chọn thư mục QA Tracking',exact:true});
 await menu.waitFor();
 if(viewport.width<500){
  // Real horizontal scroll after tap reproduces mobile rail settling. The anchor
  // remains visible; the menu must reposition rather than close.
  const scrolled=await menuTrigger.evaluate(async el=>{
   const rail=el.closest('.overflow-x-auto');if(!rail)return false;
   const old=rail.scrollLeft;rail.scrollLeft=old>4?old-4:old+4;
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   return rail.scrollLeft!==old;
  });
  assert(scrolled,'Mobile folder rail must actually scroll');
  await menu.waitFor();
  assert(await menu.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1;}),'Menu remains within viewport');
 }
 await menu.getByRole('menuitem',{name:'Xóa thư mục',exact:true}).click();await p.getByRole('button',{name:'Xác nhận xóa thư mục',exact:true}).click();await p.getByText('Đã xoá thư mục QA Tracking và giữ nguyên toàn bộ đơn PO',{exact:true}).waitFor();
 await p.reload({waitUntil:'domcontentloaded'});await p.getByText('990710',{exact:true}).filter({visible:true}).first().waitFor({timeout:30000});
 const data=await p.evaluate(async()=>{for(const {name} of await indexedDB.databases()){if(!name)continue;const d=await new Promise((r,j)=>{const req=indexedDB.open(name);req.onsuccess=()=>r(req.result);req.onerror=()=>j(req.error)});try{if(!d.objectStoreNames.contains('purchase_orders'))continue;const rows=await new Promise((r,j)=>{const q=d.transaction('purchase_orders').objectStore('purchase_orders').getAll();q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});const o=rows.find(x=>x.poNumber==='990710');if(o)return {folder:o.folderId,status:o.status,qty:o.items[0].qtyReceived,total:o.grandTotal}}finally{d.close()}}return null;});
 assert.deepEqual(data,{folder:null,status:'cancelled',qty:4,total:100000});assert.deepEqual(errors,[]);
 console.log('PASS complete PO check/uncheck, receipt, reschedule, reopen, cancel, folder delete and reload',viewport,data);
 }catch(e){console.log('FAIL',viewport,String(e));console.log((await p.locator('body').innerText()).slice(-1400));throw e;}finally{await c.close();}
}
}finally{await browser.close();}
