import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
// Local Vite dev server only; synthetic fixture, no production/account data.
const url=process.env.BUYO_URL||'http://127.0.0.1:4196/';
assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname), 'Note mode QA is local-only');
const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1280,height:850},serviceWorkers:'block'});
const errors=[];page.on('pageerror',e=>errors.push(String(e)));
// This regression measures note switching, not OCR. Simulate a browser
// without Worker support so background OCR never contacts external assets;
// shared motion stays enabled. OCR has independent fixtures/tests.
await page.addInitScript(()=>Object.defineProperty(window,'Worker',{value:undefined,configurable:true}));
await page.route('**/*',r=>r.request().url().startsWith(url)||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
try{
 await page.goto(url,{waitUntil:'domcontentloaded'});
 await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).waitFor({timeout:60000});
 await page.evaluate(async ()=>{
   const {useNoteStore}=await import('/src/stores/note-store.ts');
   await useNoteStore.getState().loadNotes();
   const now=new Date().toISOString();
   const base={createdAt:now,updatedAt:now,pinned:false,images:[]};
   const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHocAAAAASUVORK5CYII=';
   // 400 formatted Vietnamese paragraphs and 22 image occurrences, duplicate
   // sources with individually stable IDs; 80 checklist rows.
   const images=Array.from({length:22},(_,i)=>({id:'qa-img-'+i,url:png,name:'QA image '+i,createdAt:now}));
   const content=Array.from({length:400},(_,i)=>`<p><strong>Đoạn ${i}:</strong> mua hàng, kiểm tra mã hàng QA-${i} và thời hạn 2026-12-31; <a href="https://example.com/item/${i}">tham chiếu</a>.</p>${i<22?`<p><img data-image-id="${images[i].id}" src="${png}" alt="${images[i].name}"></p>`:''}`).join('')+'<p>QA-TAIL-CONTENT</p>';
   const note={...base,id:'qa-heavy-note',title:'QA-heavy-note',noteType:'note',content,images};
   const todo={...base,id:'qa-heavy-todo',title:'QA-heavy-todo',noteType:'checklist',content:'<p><br></p>',checklistContent:Array.from({length:80},(_,i)=>`- [ ] QA task ${i}`).join('\n')};
   useNoteStore.setState({notes:[note,todo],activeNoteId:note.id,activeTextNoteId:note.id,activeChecklistId:todo.id,isOpen:true});
   window.qaNoteStore=useNoteStore;window.qaSource=content;
 });
 const note=page.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});await note.waitFor();
 const mode=note.getByRole('tablist',{name:'Chế độ ghi chú'});
 const notesTab=mode.getByRole('tab',{name:'Ghi chú'}),todoTab=mode.getByRole('tab',{name:'To-do'});
 const textEditor=note.locator('[contenteditable=true]').first();
 await textEditor.waitFor({timeout:30000});await page.waitForFunction(()=>document.querySelector('[contenteditable=true]')?.textContent.includes('QA-TAIL-CONTENT'));
 await page.waitForTimeout(500);
 await page.evaluate(()=>{
    window.qaTrace={long:[],parses:0,heavyParses:0,parseMs:0,events:[]};
    const orig=DOMParser.prototype.parseFromString;
    DOMParser.prototype.parseFromString=function(html,type){let t=performance.now();try{return orig.call(this,html,type)}finally{if(type==='text/html'){window.qaTrace.parses++;if(typeof html==='string'&&html.includes('QA-TAIL-CONTENT'))window.qaTrace.heavyParses++;window.qaTrace.parseMs+=performance.now()-t}}};
    if(PerformanceObserver.supportedEntryTypes.includes('longtask'))new PerformanceObserver(l=>window.qaTrace.long.push(...l.getEntries().map(e=>Math.round(e.duration)))).observe({type:'longtask'});
    if(PerformanceObserver.supportedEntryTypes.includes('event'))new PerformanceObserver(l=>window.qaTrace.events.push(...l.getEntries().filter(e=>e.name==='click').map(e=>({startTime:e.startTime,processingStart:e.processingStart,processingEnd:e.processingEnd,duration:e.duration})))).observe({type:'event',durationThreshold:16});
 });
 const runs=[];
 for(let i=0;i<4;i++){
   await todoTab.click();await page.waitForFunction(()=>document.querySelector('[data-tab-id=checklist]')?.getAttribute('aria-selected')==='true');
   await page.waitForTimeout(320);
   await page.evaluate(()=>{
     window.qaTrace.parses=0;window.qaTrace.heavyParses=0;window.qaTrace.parseMs=0;window.qaTrace.long=[];window.qaTrace.events=[];window.qaStart=performance.now();
     window.qaEventTiming={};
     const tab=document.querySelector('[data-tab-id=note]');
     tab.addEventListener('click',()=>{window.qaEventTiming.click=performance.now();},{capture:true,once:true});
     const observer=new MutationObserver(()=>{
       if(tab.getAttribute('aria-selected')!=='true')return;
       observer.disconnect();
       window.qaEventTiming.selectionMutation=performance.now();
       requestAnimationFrame(()=>{
         window.qaEventTiming.firstSelectedRaf=performance.now();
         window.qaEventTiming.editorPresentAtFirstSelectedRaf=Boolean(document.querySelector('[contenteditable=true]'));
         requestAnimationFrame(()=>{window.qaEventTiming.secondSelectedRaf=performance.now();});
       });
     });
     observer.observe(tab,{attributes:true,attributeFilter:['aria-selected']});
   });
   await notesTab.click();
   await page.waitForFunction(()=>document.querySelector('[data-tab-id=note]')?.getAttribute('aria-selected')==='true');
   const selectedMs=await page.evaluate(()=>performance.now()-window.qaStart);
   await page.waitForFunction(()=>document.querySelector('[contenteditable=true]')?.textContent.includes('QA-TAIL-CONTENT'));
   const ready=await page.evaluate(()=>({ms:performance.now()-window.qaStart,domMount:document.querySelector('[contenteditable=true]')?.dataset.noteDomMount,trace:{...window.qaTrace},images:[...document.querySelectorAll('[contenteditable=true] img')].map(i=>i.getAttribute('data-image-id'))}));
   assert.equal(ready.images.length,22);assert.equal(new Set(ready.images).size,22);
   await page.waitForTimeout(80);
   const eventTiming=await page.evaluate(()=>{
     const e=window.qaEventTiming;
     return {eventToSelection:e.selectionMutation-e.click,eventToFirstSelectedRaf:e.firstSelectedRaf-e.click,eventToSecondSelectedRaf:e.secondSelectedRaf-e.click,
       editorPresentAtFirstSelectedRaf:e.editorPresentAtFirstSelectedRaf,clickEventEntries:window.qaTrace.events.filter(x=>x.startTime>=window.qaStart)};
   });
   assert.equal(ready.trace.heavyParses,0,'Warm switch must not reparse the heavy note HTML');
   assert.equal(ready.domMount,'reuse','Unchanged unprotected editor should reuse detached sanitized nodes');
   assert.equal(eventTiming.editorPresentAtFirstSelectedRaf,false,'Give the tab a frame before mounting a heavy editor');
   runs.push({selectedMs,ready,eventTiming});
 }
 // Mutation must invalidate the parked DOM. A fabricated executable
 // attribute never survives via the reuse path, even if the source is unchanged.
 await page.evaluate(()=>document.querySelector('[contenteditable=true] img').setAttribute('onerror','window.qaUnsafeAttributeExecuted=true'));
 await todoTab.click();await notesTab.click();
 await page.waitForFunction(()=>document.querySelector('[contenteditable=true]')?.textContent.includes('QA-TAIL-CONTENT'));
 assert.equal(await page.locator('[contenteditable=true]').getAttribute('data-note-dom-mount'),'fresh');
 assert.equal(await page.locator('[contenteditable=true] [onerror]').count(),0);
 // Rapid reversals exercise cancellation of deferred heavy hydration.
  await page.evaluate(async()=>{
    for(let i=0;i<12;i++){
      const mode=i%2===0?'checklist':'note';
      document.querySelector(`[data-tab-id=${mode}]`).click();
      await new Promise(r=>setTimeout(r,12));
    }
  });
  await page.waitForFunction(()=>document.querySelector('[data-tab-id=note]')?.getAttribute('aria-selected')==='true'&&document.querySelector('[contenteditable=true]')?.textContent.includes('QA-TAIL-CONTENT'));
  assert.equal(await page.evaluate(()=>window.qaNoteStore.getState().activeNoteId),'qa-heavy-note');
  assert.equal(await page.locator('[contenteditable=true] img').count(),22);
  // Seed two small actual IndexedDB notes to verify a pending title/body edit
  // survives a mode change and never writes into the other record.
  const ids=await page.evaluate(async()=>{
    const s=window.qaNoteStore.getState();
    const note=await s.createNote('note','<p>original</p>','draft-note');
    const checklist=await s.createNote('checklist','- [ ] original-task','draft-todo');
    s.openNote(checklist.id,'checklist');return {note:note.id,checklist:checklist.id};
  });
  await todoTab.waitFor();
  await notesTab.click();await page.waitForFunction(()=>document.querySelector('[contenteditable=true]')?.textContent.includes('original'));
  await note.getByPlaceholder('Tiêu đề ghi chú...').fill('draft-edited-title');
  const editable=note.locator('[contenteditable=true]').first();
  await editable.fill('draft-edited-body');
  await todoTab.click();await page.waitForFunction(()=>document.querySelector('[data-tab-id=checklist]')?.getAttribute('aria-selected')==='true');
  await page.waitForFunction(id=>window.qaNoteStore.getState().noteSaveStatuses[id]==='saved',ids.note);
  const saved=await page.evaluate(({note,checklist})=>{const all=window.qaNoteStore.getState().notes;return {note:all.find(n=>n.id===note),checklist:all.find(n=>n.id===checklist)}},ids);
  assert.equal(saved.note.title,'draft-edited-title');assert.ok(saved.note.content.includes('draft-edited-body'));
  assert.equal(saved.checklist.title,'draft-todo');assert.ok(saved.checklist.checklistContent.includes('original-task'));
  await notesTab.click();await page.waitForFunction(()=>document.querySelector('[contenteditable=true]')?.textContent.includes('draft-edited-body'));
  console.log(JSON.stringify({runs,rapid:'PASS',draft:'PASS',errors}));assert.deepEqual(errors,[]);
} finally{await browser.close()}
