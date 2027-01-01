#!/usr/bin/env node
// Isolated local browser contexts; no genuine user data. Test real UI and actual IDB.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196/').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const mobile=process.env.BUYO_QA_MOBILE==='1';
const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:850},...(mobile?{isMobile:true,hasTouch:true,deviceScaleFactor:1}:{}),serviceWorkers:'block',acceptDownloads:true});
await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
await ctx.addInitScript(()=>{
 Object.defineProperty(window,'Worker',{value:undefined,configurable:true});
 window.addEventListener('buyo:storage-sync',e=>{if(window.qaDropSync)e.stopImmediatePropagation()},true);
 window.qaNotes=async()=>{for(const {name} of await indexedDB.databases()){
  const db=await new Promise((r,j)=>{const q=indexedDB.open(name);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});
  try{if(db.objectStoreNames.contains('notes'))return await new Promise((r,j)=>{const q=db.transaction('notes').objectStore('notes').getAll();q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)})}finally{db.close()}
 }return []};
});
async function page(){const p=await ctx.newPage();await p.goto(origin+'/',{waitUntil:'domcontentloaded'});return p}
async function open(p){await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});let region=p.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});const editor=region.locator('[contenteditable=true]').first();const title=region.getByPlaceholder('Tiêu đề ghi chú...');await editor.waitFor({timeout:30000});return {p,region,editor,title}}
async function waitRecord(p,predicate){for(let i=0;i<100;i++){const ns=await p.evaluate(()=>window.qaNotes());const note=ns.find(predicate);if(note)return note;await p.waitForTimeout(100)}throw Error('record did not reach expected state')}
async function waitContent(editor,marker){await editor.getByText(marker,{exact:false}).count();for(let i=0;i<100;i++){if((await editor.innerText()).includes(marker))return;await new Promise(r=>setTimeout(r,100))}throw Error('stale editor: '+await editor.innerText())}
async function backup(p){await p.goto(origin+'/settings',{waitUntil:'domcontentloaded'});await p.getByRole('tab',{name:'Sao lưu',exact:true}).click({timeout:30000});for(const label of [/Kèm mật khẩu tài khoản trong file sao lưu/,/Kèm API Key Gemini & cấu hình SMTP/]){const control=p.getByText(label).first();const c=control.locator('..').getByRole('checkbox');if(await c.count()){if(await c.getAttribute('aria-checked')==='true'||await c.isChecked().catch(()=>false))await c.click()}else await control.click()}const dl=p.waitForEvent('download',{timeout:30000});await p.getByRole('button',{name:'Xuất không mật khẩu',exact:true}).click();return readFile(await (await dl).path())}
try {
 const a=await open(await page());await a.title.fill('QA-base-title');await a.editor.fill('QA-base-note');const original=await waitRecord(a.p,n=>n.title==='QA-base-title'&&n.content.includes('QA-base-note'));
 const b=await open(await page());await waitContent(b.editor,'QA-base-note');
 await a.editor.fill('QA-A-update');await waitRecord(a.p,n=>n.id===original.id&&n.content.includes('QA-A-update'));
 await waitContent(b.editor,'QA-A-update');
 await a.title.fill('QA-A-title');await waitRecord(a.p,n=>n.id===original.id&&n.title==='QA-A-title');
 for(let i=0;i<100;i++){if(await b.title.inputValue()==='QA-A-title')break;if(i===99)throw Error('stale title');await b.p.waitForTimeout(100)}
 await b.editor.press('End');await b.editor.pressSequentially(' QA-B-update');await waitRecord(a.p,n=>n.id===original.id&&n.content.includes('QA-A-update QA-B-update'));
 await waitContent(a.editor,'QA-A-update QA-B-update');console.log('PASS clean editor and title synchronize both directions; edits retained');
 const exported=await backup(await page());
 const stale=await open(await page());await waitContent(stale.editor,'QA-A-update QA-B-update');await stale.p.evaluate(()=>window.qaDropSync=true);
 await a.editor.fill('QA-new-committed-body');await waitRecord(a.p,n=>n.id===original.id&&n.content.includes('QA-new-committed-body'));
 await stale.title.fill('QA-independent-title');await waitRecord(a.p,n=>n.id===original.id&&n.title==='QA-independent-title'&&n.content.includes('QA-new-committed-body'));
 await waitContent(stale.editor,'QA-new-committed-body');
 console.log('PASS stale tab changes different field without overwriting newer body; editor rehydrates');
 // A clean body change should also propagate from a successful non-conflicting title save.
 // Use a separate stale editor to force missed-broadcast behavior.
 const conflict=await open(await page());await waitContent(conflict.editor,'QA-new-committed-body');await conflict.p.evaluate(()=>window.qaDropSync=true);
 await a.editor.fill('QA-latest-body');await waitRecord(a.p,n=>n.id===original.id&&n.content.includes('QA-latest-body'));
 await conflict.editor.fill('QA-conflicting-draft');
 await conflict.p.getByText(/Ghi chú đã thay đổi ở tab khác/).first().waitFor({timeout:15000});
 assert((await conflict.editor.innerText()).includes('QA-conflicting-draft'),'Keep conflicting local draft visible');
 assert((await conflict.p.evaluate(()=>window.qaNotes())).find(n=>n.id===original.id).content.includes('QA-latest-body'));
 console.log('PASS missed broadcast / conflicting write rejected, remote body and local draft retained');
 const restored=await open(await page());await waitContent(restored.editor,'QA-latest-body');
 const beforeRestore=await open(await page());await waitContent(beforeRestore.editor,'QA-latest-body');await beforeRestore.p.evaluate(()=>window.qaDropSync=true);
 const settings=await page();await settings.goto(origin+'/settings',{waitUntil:'domcontentloaded'});await settings.getByRole('tab',{name:'Sao lưu',exact:true}).click({timeout:30000});
 // Choose overwrite rather than default duplicate policy. Exact label verified in BackupTab.
 const overwrite=settings.getByText('Ghi đè trùng', {exact:true}).first();
 if(await overwrite.count()) await overwrite.click();else throw Error('overwrite option unavailable');
 await settings.locator('input[name=buyobackup-file-upload]').setInputFiles({name:'QA-restore.buyobackup',mimeType:'application/json',buffer:exported});
 await settings.getByText(/Nhập dữ liệu thành công|Nhập dữ liệu có lưu ý/).first().waitFor({timeout:45000});
 await waitRecord(restored.p,n=>n.id===original.id&&n.content.includes('QA-A-update QA-B-update'));
 await waitContent(restored.editor,'QA-A-update QA-B-update');
 console.log('PASS restore broadcasts authoritative older record and clean editor refreshes');
 await beforeRestore.editor.fill('QA-stale-after-restore');
 await beforeRestore.p.getByText(/Ghi chú đã thay đổi ở tab khác/).first().waitFor({timeout:15000});
 assert((await beforeRestore.p.evaluate(()=>window.qaNotes())).find(n=>n.id===original.id).content.includes('QA-A-update QA-B-update'));
 assert((await beforeRestore.editor.innerText()).includes('QA-stale-after-restore'));
 console.log('PASS stale pre-restore draft does not replace restored body');
 // Real PIN UI: a previously verified tab must relock when another tab changes PIN.
 const pinButton='Cài mật khẩu bảo vệ ghi chú (Khóa riêng tư)';
 const manageButton='Quản lý mật khẩu ghi chú (Đổi hoặc gỡ mã PIN)';
 await restored.p.getByTitle(pinButton,{exact:true}).click();
 let cfg=restored.p.locator('#apple-pin-config-input');
 await cfg.fill('123456');await restored.p.waitForFunction(()=>document.querySelector('#apple-pin-config-input')?.value==='');
 await cfg.fill('123456');await restored.p.getByTitle(manageButton,{exact:true}).waitFor({timeout:15000});
 await waitRecord(restored.p,n=>n.id===original.id&&n.isLocked);
 const second=await page();await second.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
 const unlock=second.locator('#note-unlock-pin-hidden');await unlock.waitFor({timeout:15000});await unlock.fill('123456');
 await second.getByTitle(manageButton,{exact:true}).waitFor({timeout:15000});
 await restored.p.getByTitle(manageButton,{exact:true}).click();await cfg.waitFor();
 await cfg.fill('123456');await restored.p.waitForFunction(()=>document.querySelector('#apple-pin-config-input')?.value===''&&!document.querySelector('#apple-pin-config-input')?.readOnly);
 await cfg.fill('654321');await restored.p.waitForFunction(()=>document.querySelector('#apple-pin-config-input')?.value==='');
 await cfg.fill('654321');
 await unlock.waitFor({timeout:15000});
 await unlock.fill('123456');await second.getByText('Mã PIN không đúng. Vui lòng thử lại!',{exact:true}).waitFor({timeout:15000});
 await second.waitForFunction(()=>document.querySelector('#note-unlock-pin-hidden')?.value==='');
 await unlock.fill('654321');await second.getByTitle(manageButton,{exact:true}).waitFor({timeout:15000});
 console.log('PASS remote PIN rotation revokes prior unlocked session; old PIN rejected, new PIN accepted');
}finally{await browser.close()}
