#!/usr/bin/env node
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 const context=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'});
 await context.route('**/*',r=>r.request().url().startsWith(origin+'/')&&r.request().method()==='GET'&&!r.request().url().includes('/api/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
 await context.addInitScript(()=>{if(!localStorage.getItem('fm_po_reminder_settings_v1'))localStorage.setItem('fm_po_reminder_settings_v1',JSON.stringify({enabled:false,notifyDMinus1:false,notifyOnDeliveryDay:true,notifyOverdueDigest:true,notifyHour:0,notifyMinute:0,notifyDesktop:false,notifyEmail:false}));});
 const p=await context.newPage();p.setDefaultTimeout(30000);await p.clock.setFixedTime(new Date('2027-01-02T01:00:00Z'));
 const prepare=async(page)=>{await page.goto(origin+'/purchase-orders',{waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'Tạo đơn PO thủ công'}).waitFor();await page.evaluate(async()=>{const {reminderService}=await import('/src/services/reminderService.tsx');reminderService.stopMonitoring();window.qaReminder=reminderService;window.qaPO=(await import('/src/services/poService.ts')).poService;window.qaDb=await import('/src/services/storage/indexedDb.ts');});await page.waitForFunction(()=>!window.qaReminder.isChecking);};
 await prepare(p);
 const create=async(page,number,date)=>page.evaluate(async({number,date})=>window.qaPO.createManualPO({poNumber:number,vendorName:'QA synthetic vendor',deliveryDate:date,grandTotal:10000,items:[]}),{number,date});
 const enable=()=>p.evaluate(()=>{const k='fm_po_reminder_settings_v1';localStorage.setItem(k,JSON.stringify({...JSON.parse(localStorage.getItem(k)),enabled:true}));});
 const scan=page=>page.evaluate(async()=>{window.qaReminder.nextAuthoritativeScanAt=0;await window.qaReminder.checkDueReminders();});
 const markers=pa=>pa.evaluate(async()=>(await window.qaPO.getAllPOs()).map(o=>({id:o.id,number:o.poNumber,status:o.status,date:o.deliveryDate,marks:o.remindedAt})));
 const digest=page=>page.locator('[data-rht-toaster]').getByText('Tổng hợp PO quá hạn',{exact:true});
 const a=await create(p,'990801','2027-01-01');await enable();await scan(p);await digest(p).waitFor({state:'visible'});assert.equal((await markers(p)).find(o=>o.id===a.id).marks.lastOverdueDate,'2027-01-02');console.log('PASS first daily digest',await markers(p));
 const b=await create(p,'990802','2027-01-01');await p.clock.setFixedTime(new Date('2027-01-02T01:11:00Z'));await prepare(p);await scan(p);const sameDay=await markers(p);console.log('SAME_DAY_AFTER_RELOAD',JSON.stringify(sameDay));assert.equal(sameDay.find(o=>o.id===b.id).marks.lastOverdueDate,undefined,'New overdue PO entered after first digest must wait for next daily batch');
 const second=await context.newPage();await second.clock.setFixedTime(new Date('2027-01-02T01:12:00Z'));await prepare(second);await Promise.all([scan(p),scan(second)]);assert.equal((await markers(second)).find(o=>o.id===b.id).marks.lastOverdueDate,undefined,'same day second tab cannot send second digest');
 // Emulate restoring an older local backup: the same workspace's already sent
 // daily marker must survive even when the restored rows lack reminder flags.
 await p.evaluate(async()=>{const old=await window.qaPO.getAllPOs();await window.qaDb.idbReplaceAllStoresAtomic({[window.qaDb.STORES.PURCHASE_ORDERS]:old.map(o=>({...o,remindedAt:{}}))}, {[window.qaDb.STORES.PURCHASE_ORDERS]:old});});
 await prepare(p);await scan(p);assert((await markers(p)).every(o=>!o.marks.lastOverdueDate),'restore must not replay a sent digest');console.log('PASS restored older rows, no duplicate daily digest');
 // A synthetic second workspace has an independent daily schedule.
 await p.evaluate(async()=>window.qaDb.switchDatabaseUser('qa-reminder-other'));const different=await create(p,'990803','2027-01-01');await scan(p);assert.equal((await markers(p)).find(o=>o.id===different.id).marks.lastOverdueDate,'2027-01-02');console.log('PASS independent daily digest for distinct synthetic workspace');
 await p.evaluate(async()=>window.qaDb.switchDatabaseUser(null));
 await p.clock.setFixedTime(new Date('2027-01-03T01:00:00Z'));await second.clock.setFixedTime(new Date('2027-01-03T01:00:00Z'));await Promise.all([scan(p),scan(second)]);await scan(p);const following=await markers(p);assert(following.every(o=>o.marks.lastOverdueDate==='2027-01-03'));console.log('PASS next day includes both overdue orders',JSON.stringify(following));
 // A genuine due PO marker is not duplicated after refresh or a stale update.
 const due=await create(p,'990804','2027-01-03');await scan(p);assert((await markers(p)).find(o=>o.id===due.id).marks.d0);const saved=(await markers(p)).find(o=>o.id===due.id).marks.d0;
 await scan(second);assert.equal((await markers(second)).find(o=>o.id===due.id).marks.d0,saved);console.log('PASS D-0 due marker survives second tab');
 const stale=await create(p,'990805','2027-01-03');await p.evaluate(async o=>window.qaPO.updatePO(o.id,{deliveryDate:'2027-01-04'}),stale);
 const result=await p.evaluate(async o=>window.qaPO.claimPOReminders([o],'d0','2027-01-03',window.qaDb.getActiveDbName(),()=>true),stale);assert.deepEqual(result,[]);assert.equal((await markers(p)).find(o=>o.id===stale.id).marks.d0,undefined);console.log('PASS stale reschedule blocked');
 // Same-day restore of old D-0 metadata, after the legacy 10-minute TTL.
 await p.clock.setFixedTime(new Date('2027-01-03T01:12:00Z'));await second.clock.setFixedTime(new Date('2027-01-03T01:12:00Z'));
 await p.evaluate(async id=>{const current=await window.qaPO.getPOById(id);await window.qaDb.idbMutateStoresAtomic({[window.qaDb.STORES.PURCHASE_ORDERS]:{puts:[{...current,remindedAt:{}}]}})},due.id);
 await prepare(p);await scan(p);const restoredD0=(await markers(p)).find(o=>o.id===due.id);console.log('RESTORED_D0',JSON.stringify(restoredD0));assert.equal(restoredD0.marks.d0,undefined,'restore must not replay D-0 on same day');
 // D-1: legitimate heads-up at 16:00 Vietnam, then same-day restore and retry.
 await p.clock.setFixedTime(new Date('2027-01-03T09:00:00Z'));await p.evaluate(()=>{const k='fm_po_reminder_settings_v1';localStorage.setItem(k,JSON.stringify({...JSON.parse(localStorage.getItem(k)),notifyDMinus1:true}));});await scan(p);const ahead=(await markers(p)).find(o=>o.id===stale.id);assert(ahead.marks.dMinus1);console.log('PASS D-1 at 16:00 Vietnam');
 await p.clock.setFixedTime(new Date('2027-01-03T09:12:00Z'));await p.evaluate(async id=>{const current=await window.qaPO.getPOById(id);await window.qaDb.idbMutateStoresAtomic({[window.qaDb.STORES.PURCHASE_ORDERS]:{puts:[{...current,remindedAt:{}}]}})},stale.id);await prepare(p);await scan(p);assert.equal((await markers(p)).find(o=>o.id===stale.id).marks.dMinus1,undefined,'restore must not replay D-1');console.log('PASS restore D-0 and D-1 do not replay after 10 min');
 // Real IndexedDB failure in the middle of the digest transaction. No partial
 // markers may survive, and the same day must retry immediately after recovery.
 await second.close();await p.clock.setFixedTime(new Date('2027-01-04T01:00:00Z'));const beforeFault=await markers(p);
 await p.evaluate(id=>{const put=IDBObjectStore.prototype.put;window.qaRestorePut=()=>{IDBObjectStore.prototype.put=put};IDBObjectStore.prototype.put=function(value,...args){if(this.name==='purchase_orders'&&value?.id===id&&value?.remindedAt?.lastOverdueDate==='2027-01-04')throw new DOMException('QA injected failure','QuotaExceededError');return put.call(this,value,...args)}},b.id);
 await scan(p);await p.evaluate(()=>window.qaRestorePut());const failed=await markers(p);assert(failed.every(o=>o.marks.lastOverdueDate!=='2027-01-04'),'partial digest marker leaked');
 await scan(p);const afterFault=await markers(p);assert(afterFault.filter(o=>o.date<'2027-01-04').every(o=>o.marks.lastOverdueDate==='2027-01-04'));console.log('PASS real IDB quota-failure rolls back all overdue markers, retry succeeds',beforeFault.length,afterFault.length);


 await context.close();
}finally{await browser.close()}
