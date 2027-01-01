#!/usr/bin/env node
// Hold real IndexedDB notes getAll completion in a fresh tab; the existing
// record remains on disk throughout. No app-store state is injected.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196/').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
const snapshot=async()=>{const {useNoteStore}=await import('/src/stores/note-store.ts');window.qaNoteStore=useNoteStore;const s=useNoteStore.getState();return {notes:s.notes.map(n=>({id:n.id,title:n.title,isLocked:n.isLocked,type:n.noteType})),active:s.activeNoteId,loading:s.loading,resolving:s.resolvingOpen,isOpen:s.isOpen}};
const hold=()=>{const orig=IDBObjectStore.prototype.getAll,pending=[];window.qaHeldNotes=0;window.qaRelease=()=>{window.qaReleased=true;for(const c of pending.splice(0))c()};IDBObjectStore.prototype.getAll=function(...args){const req=orig.apply(this,args);if(this.name==='notes'&&!window.qaReleased){const prop=Object.getOwnPropertyDescriptor(IDBRequest.prototype,'onsuccess');Object.defineProperty(req,'onsuccess',{configurable:true,set(fn){prop.set.call(req,(event)=>{window.qaHeldNotes++;pending.push(()=>fn.call(req,event))})},get(){return prop.get.call(req)}})}return req}};
try{
 const first=await ctx.newPage();await first.goto(origin+'/');await first.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
 const e=first.locator('[contenteditable=true]').first();await e.waitFor();await e.fill('QA locked record');await first.waitForTimeout(900);
 await first.getByTitle('Cài mật khẩu bảo vệ ghi chú (Khóa riêng tư)',{exact:true}).click();const c=first.locator('#apple-pin-config-input');await c.fill('123456');await first.waitForFunction(()=>document.querySelector('#apple-pin-config-input')?.value==='');await c.fill('123456');await first.getByTitle('Quản lý mật khẩu ghi chú (Đổi hoặc gỡ mã PIN)',{exact:true}).waitFor();await first.waitForTimeout(500);
 const stored=await first.evaluate(snapshot);assert.equal(stored.notes.length,1);assert(stored.notes[0].isLocked);const id=stored.notes[0].id;
 for(const closeEarly of [false,true]){
  const second=await ctx.newPage();await second.addInitScript(hold);await second.goto(origin+'/');const button=second.getByRole('button',{name:'Mở hoặc đóng Ghi chú'});
  await button.waitFor({timeout:30000});await second.waitForFunction(()=>window.qaHeldNotes>0);assert.equal((await second.evaluate(snapshot)).notes.length,0);
  await button.click();await second.getByText('Đang tải ghi chú…',{exact:true}).waitFor({timeout:10000});await second.waitForTimeout(300);
  const during=await second.evaluate(snapshot);assert.equal(during.notes.length,0,'must not create while first read pending');assert.equal(during.resolving,true);
  if(closeEarly){await second.getByRole('region',{name:'Cửa sổ ghi chú nhanh'}).getByRole('button',{name:'Đóng',exact:true}).click();await second.getByRole('region',{name:'Cửa sổ ghi chú nhanh'}).waitFor({state:'detached'});assert.equal((await second.evaluate(snapshot)).isOpen,false);}
  await second.evaluate(()=>window.qaRelease());await second.waitForFunction(id=>{const s=window.qaNoteStore.getState();return s.notes.some(n=>n.id===id)&&!s.loading&&!s.resolvingOpen},id);
  const after=await second.evaluate(snapshot);assert.equal(after.notes.length,1);assert.equal(after.active,id);assert.equal(after.notes[0].isLocked,true);assert.equal(after.isOpen,!closeEarly);
  if(!closeEarly){const pin=second.locator('#note-unlock-pin-hidden');await pin.waitFor();assert.equal(await second.locator('[contenteditable=true]').count(),0);await pin.fill('123456');await second.getByTitle('Quản lý mật khẩu ghi chú (Đổi hoặc gỡ mã PIN)',{exact:true}).waitFor();}
  await second.close();
  console.log('PASS held real IDB note read',closeEarly?'close intent not reopened':'existing PIN note opens; no blank record');
 }
 assert.equal((await first.evaluate(snapshot)).notes.length,1);
 // Switching compartments during a cold read uses the same authoritative
 // path as opening a note, without creating a duplicate To-do or reopening
 // a cancelled mode after the newest intent.
 const mode=first.getByRole('tablist',{name:'Chế độ ghi chú'});
 await mode.getByRole('tab',{name:'To-do',exact:true}).click();
 await first.waitForFunction(()=>{const s=window.qaNoteStore.getState();return s.notes.length===2&&!s.resolvingOpen&&s.notes.some(n=>n.noteType==='checklist'&&n.id===s.activeNoteId)});
 const taskId=(await first.evaluate(snapshot)).notes.find(n=>n.type==='checklist').id;
 for(const reverse of [false,true]){
   const p=await ctx.newPage();await p.addInitScript(hold);await p.goto(origin+'/');const button=p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'});
   await button.waitFor();await p.waitForFunction(()=>window.qaHeldNotes>0);await p.evaluate(snapshot);await button.click();
   const modes=p.getByRole('tablist',{name:'Chế độ ghi chú'});await modes.getByRole('tab',{name:'To-do',exact:true}).click();
   if(reverse)await modes.getByRole('tab',{name:'Ghi chú',exact:true}).click();
   assert.equal((await p.evaluate(snapshot)).notes.length,0,'no mode-specific default during held read');
   await p.evaluate(()=>window.qaRelease());await p.waitForFunction(target=>{const s=window.qaNoteStore.getState();return s.notes.length===2&&!s.loading&&!s.resolvingOpen&&s.activeNoteId===target},reverse?id:taskId);
   if(reverse)await p.locator('#note-unlock-pin-hidden').waitFor();
   const disk=await p.evaluate(async()=>{const {noteService}=await import('/src/services/noteService.ts');return (await noteService.getAllNotes(true)).map(n=>n.id).sort()});
   assert.deepEqual(disk,[id,taskId].sort());await p.close();
   console.log('PASS cold mode switch',reverse?'reversed intent wins':'existing To-do reused');
 }
 // The Web Locks path serializes the read/decide/create sequence across
 // two tabs even when the authoritative database really is empty.
 const empty=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
 try{
   await empty.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
   const boot=await empty.newPage();await boot.goto(origin+'/');await boot.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).waitFor();await boot.evaluate(async()=>{const {useNoteStore}=await import('/src/stores/note-store.ts');await useNoteStore.getState().loadNotes()});await boot.close();
   const both=await Promise.all([empty.newPage(),empty.newPage()]);
   await Promise.all(both.map(async p=>{await p.addInitScript(hold);await p.goto(origin+'/');await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).waitFor();await p.waitForFunction(()=>window.qaHeldNotes>0);await p.evaluate(snapshot);await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click()}));
   await Promise.all(both.map(p=>p.evaluate(()=>window.qaRelease())));
   // Playwright's waitForFunction poll must return a synchronous boolean:
   // an async predicate returns a truthy Promise even when its result is false.
   await Promise.all(both.map(p=>p.waitForFunction(()=>{const s=window.qaNoteStore.getState();return s.notes.length===1&&!s.loading&&!s.resolvingOpen&&Boolean(s.activeNoteId)})));
   await Promise.all(both.map(p=>p.locator('[contenteditable=true]').first().waitFor()));
   // Verify the settled actual records independently of the in-memory store.
   const results=await Promise.all(both.map(p=>p.evaluate(snapshot)));assert.equal(results[0].active,results[1].active);assert(results.every(r=>r.notes.length===1&&r.active===r.notes[0].id));
   const disk=await Promise.all(both.map(p=>p.evaluate(async()=>{const {noteService}=await import('/src/services/noteService.ts');return (await noteService.getAllNotes(true)).map(n=>n.id)})));
   assert.deepEqual(disk,[[results[0].active],[results[0].active]]);
   console.log('PASS two simultaneous empty cold opens share one default note');
 }finally{await empty.close()}
}finally{await browser.close()}
