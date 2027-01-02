// Uses real local app/IndexedDB. Synthetic note records only.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only');
const mode=process.env.BUYO_CASE||'title',mobile=process.env.BUYO_MOBILE==='1',baseline=process.env.BUYO_EXPECT_BASELINE==='1';
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const ctx=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:850},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
const errors=[];
await ctx.route('**/*',r=>(r.request().url().startsWith(origin+'/')&&['GET','HEAD'].includes(r.request().method()))||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
await ctx.addInitScript(()=>{
 const put=IDBObjectStore.prototype.put;
 IDBObjectStore.prototype.put=function(value,...rest){
   // Delay the app's completion callback *after* the real transaction commits.
   // No fake note service, no transaction kept alive unnaturally.
   if(this.name==='notes'&&value?.title==='Ghi chú mới'&&window.qaCreateAction){
     const action=window.qaCreateAction;window.qaCreateAction=null;
     if(action==='fail')throw new DOMException('Synthetic quota failure','QuotaExceededError');
     const tx=this.transaction,done=tx.oncomplete;
     if(typeof done!=='function')throw Error('Expected existing native completion handler');
     tx.oncomplete=function(ev){
       window.qaCreateHeld=true;
       window.qaReleaseCreate=()=>{window.qaCreateHeld=false;done.call(this,ev);};
     };
   }
   return put.call(this,value,...rest);
 };
 window.qaRead=async()=>{const d=await import('/src/services/storage/indexedDb.ts');return (await d.idbGetAll(d.STORES.NOTES)).map(({id,title,content,noteType,checklistContent,isLocked})=>({id,title,content,noteType,checklistContent,isLocked}));};
 window.qaState=async()=>{const {useNoteStore}=await import('/src/stores/note-store.ts');const s=useNoteStore.getState();return {isOpen:s.isOpen,resolving:s.resolvingOpen,activeNoteId:s.activeNoteId,noteIds:s.notes.map(n=>n.id)};};
});
const p=await ctx.newPage();p.on('pageerror',e=>errors.push(e.message));
const read=()=>p.evaluate(()=>window.qaRead());
const settledCreation=id=>p.waitForFunction(async expected=>{const s=await window.qaState();return s.noteIds.includes(expected)&&!s.resolving;},id,{timeout:15000});
async function poll(f){for(let i=0;i<200;i++){const s=await read();if(f(s))return s;await p.waitForTimeout(100);}throw Error('Persisted state not reached: '+JSON.stringify(await read()));}
try{
 await p.goto(origin+'/',{waitUntil:'domcontentloaded'});
 const region=p.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});
 await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:60000});
 const editor=region.getByRole('textbox',{name:'Nội dung ghi chú',exact:true}),title=region.getByPlaceholder('Tiêu đề ghi chú...');
 await title.waitFor({timeout:30000});await title.fill('QA-A');await editor.fill('QA-A-BODY');
 const initial=await poll(rows=>rows.some(n=>n.title==='QA-A'&&n.content.includes('QA-A-BODY')));
 const a=initial.find(n=>n.title==='QA-A');console.log('before',JSON.stringify(initial));
 if(mode==='mode'){
   await region.getByRole('tab',{name:'To-do',exact:true}).click();
   await region.getByPlaceholder('Tiêu đề danh sách to-do...').waitFor({timeout:30000});
   await region.getByPlaceholder('Tiêu đề danh sách to-do...').fill('QA-TODO');
   await poll(rows=>rows.some(n=>n.title==='QA-TODO'));
   await region.getByRole('tab',{name:'Ghi chú',exact:true}).click();
   await title.waitFor();
 }
 if(mode==='locked'){
   await p.getByTitle('Cài mật khẩu bảo vệ ghi chú (Khóa riêng tư)',{exact:true}).click();
   const input=p.locator('#apple-pin-config-input');await input.fill('123456');
   await p.waitForFunction(()=>document.querySelector('#apple-pin-config-input')?.value==='');
   await input.fill('123456');
   const lock=p.getByTitle('Ghi chú đang mở khóa - Nhấp để khóa lại ngay',{exact:true});
   await lock.waitFor({timeout:15000});await poll(rows=>rows.some(n=>n.id===a.id&&n.isLocked));
   await lock.click();await p.locator('#note-unlock-pin-hidden').waitFor();
   assert.equal(await title.count(),0);assert.equal(await editor.count(),0);
 }
 if(mode==='failure'){
   // Extra typing immediately before create, without waiting for debounce.
   await title.fill('QA-A-DRAFT');await editor.fill('QA-A-UNSAVED-BODY');
 }
 const create=region.locator('[data-note-header-create]');
 await p.evaluate(action=>window.qaCreateAction=action,mode==='failure'?'fail':'hold');
 await create.click();
 if(mode==='failure'){
   await p.getByText(/Chưa tạo được ghi chú/).waitFor({timeout:15000});
   await title.waitFor();assert.equal(await title.inputValue(),'QA-A-DRAFT');
   assert.match(await editor.innerText(),/QA-A-UNSAVED-BODY/);
   assert.equal((await read()).filter(n=>n.noteType==='note').length,1);
   await create.click();
   await p.waitForFunction(()=>{const input=document.querySelector('[data-note-title-input]');return input?.value==='Ghi chú mới'&&document.activeElement===input;},{},{timeout:15000});
   await title.fill('QA-B');await editor.fill('QA-B-BODY');
   const out=await poll(rows=>rows.some(n=>n.id!==a.id&&n.title==='QA-B'&&n.content.includes('QA-B-BODY'))&&
     rows.some(n=>n.id===a.id&&n.title==='QA-A-DRAFT'&&n.content.includes('QA-A-UNSAVED-BODY')));
   assert(out.some(n=>n.id===a.id&&n.title==='QA-A-DRAFT'&&n.content.includes('QA-A-UNSAVED-BODY')));
   console.log('retry focused the confirmed new title');
 }else{
   await p.waitForFunction(()=>window.qaCreateHeld,{},{timeout:15000});
   const committed=await read();const newNote=committed.find(n=>n.id!==a.id&&n.title==='Ghi chú mới');assert(newNote);
   if(mode==='close'){
     await p.keyboard.press('Escape');await region.waitFor({state:'hidden',timeout:15000});
     await p.evaluate(()=>window.qaReleaseCreate());
     await settledCreation(newNote.id);
     assert.equal((await p.evaluate(()=>window.qaState())).isOpen,baseline);
     console.log('close outcome',await region.isVisible(),JSON.stringify(await read()));
     assert.equal(await region.isVisible(),baseline,'Late confirmation must not reopen a closed editor');
   }else if(mode==='select'){
     await region.getByRole('button',{name:'Hiện danh sách ghi chú',exact:true}).click();
     const list=region.getByRole('region',{name:'Danh sách ghi chú'});
     await list.getByText('QA-A',{exact:true}).click();
     await p.evaluate(()=>window.qaReleaseCreate());
     await settledCreation(newNote.id);
     await title.waitFor({timeout:15000});
     assert.equal((await p.evaluate(()=>window.qaState())).activeNoteId,a.id);
     assert.equal(await title.inputValue(),'QA-A');assert.match(await editor.innerText(),/QA-A-BODY/);
     assert((await read()).some(n=>n.id===newNote.id&&n.title==='Ghi chú mới'));
   }else if(mode==='mode'){
     await region.getByRole('tab',{name:'To-do',exact:true}).click();
     await region.getByPlaceholder('Tiêu đề danh sách to-do...').waitFor({timeout:15000});
     await p.evaluate(()=>window.qaReleaseCreate());
     await settledCreation(newNote.id);
     assert.equal(await region.getByRole('tab',{name:'To-do',exact:true}).getAttribute('aria-selected'),'true');
     assert.equal(await region.getByPlaceholder('Tiêu đề danh sách to-do...').inputValue(),'QA-TODO');
   }else{
     let filled=false;
     const pendingTitle=title.fill('QA-B',{timeout:15000}).then(()=>{filled=true});
     // Give the locator a real opportunity to interact during held completion.
     // Candidate must have no editable previous title/body in this window.
     await p.waitForTimeout(300);
     console.log('while held',{filled,titleCount:await title.count(),editorCount:await editor.count()});
     const wasFilled=filled;
     await p.evaluate(()=>window.qaReleaseCreate());
     await pendingTitle;
     if(baseline)await p.waitForFunction(()=>document.querySelector('input[placeholder="Tiêu đề ghi chú..."]')?.value==='Ghi chú mới');
     await editor.fill('QA-B-BODY');
     const out=await poll(rows=>rows.some(n=>n.id===newNote.id&&n.content.includes('QA-B-BODY'))&&rows.some(n=>n.title==='QA-B'));
     console.log('after',JSON.stringify(out));
     assert.equal(wasFilled,baseline,'Old editor was editable while creation confirmation pending');
     assert.equal(out.find(n=>n.id===a.id).title,baseline?'QA-B':'QA-A');
     if(mode==='locked')assert.equal(out.find(n=>n.id===a.id).isLocked,true);
     assert.match(out.find(n=>n.id===a.id).content,/QA-A-BODY/);
     assert.equal(out.find(n=>n.id===newNote.id).title,baseline?'Ghi chú mới':'QA-B');
   }
 }
 assert.deepEqual(errors,[]);console.log('PASS',baseline?'baseline reproduction':'candidate',mode,mobile?'mobile':'desktop');
}finally{await browser.close();}
