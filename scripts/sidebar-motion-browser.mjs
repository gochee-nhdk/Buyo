// Actual Chromium regression. Start a local Buyo dev/preview server first:
//   BUYO_URL=http://127.0.0.1:4173 CHROMIUM_EXECUTABLE_PATH=/path/to/chromium node scripts/sidebar-motion-browser.mjs
// Only loopback is allowed; this intentionally creates an isolated browser
// profile and must never write to a production user's existing note data.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const baseUrl = process.env.BUYO_URL || 'http://127.0.0.1:4173/';
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseUrl).hostname),
  'Sidebar regression is restricted to a local test server');
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

async function isolatedPage(options) {
 const page = await browser.newPage({...options, serviceWorkers:'block', reducedMotion:'no-preference'});
 const origin = new URL(baseUrl).origin;
 await page.route('**/*', route => {
   const url = route.request().url();
   return url.startsWith(origin + '/') || /^(data:|blob:)/.test(url) ? route.continue() : route.abort();
 });
 await page.addInitScript(() => {
   if (!localStorage.getItem('fm-ui-preferences')) {
     localStorage.setItem('fm-ui-preferences', JSON.stringify({state:{theme:'light',lowPowerMode:false,lowPowerModeUserSet:true,respectSystemReducedMotion:false},version:0}));
   }
 });
 return page;
}

// A tactile press can legitimately shrink the button (Tailwind scale-95 and
// the global scale3d(.965) press transition compose). A bounds-edge assertion
// during release measures that feedback, not movement of the disclosure slot.
// Check its unaffected layout, visible center AND settled rectangle instead.
async function disclosureGeometry(locator) {
  return locator.evaluate(e => {
    const rect = el => {
      const r = el.getBoundingClientRect();
      return {x:r.x,y:r.y,width:r.width,height:r.height};
    };
    return {
      rect:rect(e),
      slot:rect(e.parentElement),
      layout:{x:e.offsetLeft,y:e.offsetTop,width:e.offsetWidth,height:e.offsetHeight},
      transform:getComputedStyle(e).transform,
      scale:getComputedStyle(e).scale,
    };
  });
}
function assertDisclosureStable(initial, current, {settled=false}={}) {
  const near=(a,b,label)=>assert.ok(Math.abs(a-b)<1, JSON.stringify({label,initial,current}));
  assert.deepEqual(current.layout,initial.layout,'Disclosure layout must never change');
  for (const field of ['x','y','width','height']) near(current.slot[field],initial.slot[field],`slot.${field}`);
  for (const axis of ['x','y']) {
    const dimension=axis==='x'?'width':'height';
    near(current.rect[axis]+current.rect[dimension]/2,initial.rect[axis]+initial.rect[dimension]/2,`center.${axis}`);
  }
  if (settled) {
    for (const field of ['x','y','width','height']) near(current.rect[field],initial.rect[field],`settled.${field}`);
  }
}

async function desktop() {
 const page=await isolatedPage({viewport:{width:1280,height:850}});
 const errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(baseUrl,{waitUntil:'domcontentloaded'});
 await page.getByRole('button',{name:'Thu gọn thanh điều hướng chính'}).waitFor({timeout:20000});
 await page.waitForTimeout(2600);
 await page.evaluate(()=>{
  window.sidebarTrace={reads:0,longTasks:[]};
  const original=Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect=function(){if(this.hasAttribute('data-sidebar-motion-key'))window.sidebarTrace.reads++;return original.call(this)};
  if(PerformanceObserver.supportedEntryTypes.includes('longtask'))new PerformanceObserver(l=>window.sidebarTrace.longTasks.push(...l.getEntries().map(e=>Math.round(e.duration)))).observe({type:'longtask'});
  const button=document.querySelector('[data-sidebar-motion-key="app-sidebar-toggle"]');window.firstMainToggle=button;
 });
 const query=key=>page.locator('[data-sidebar-motion-key="'+key+'"]');
 const getRect=async key=>query(key).evaluate(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,animations:e.getAnimations().map(a=>a.effect.getKeyframes().map(k=>({translate:k.translate,scale:k.scale,opacity:k.opacity}))) }});
 const mainToggle=query('app-sidebar-toggle');
 const clickAt=async loc=>{const r=await loc.boundingBox();assert.ok(r);await page.mouse.click(r.x+r.width/2,r.y+r.height/2);};
 // Single real pointer click; retarget using keyboard while still in flight.
 const start=await getRect('app-surface');
 await clickAt(mainToggle);
 await page.waitForFunction(()=>document.querySelector('[data-sidebar-motion-key="app-sidebar-toggle"]').getAttribute('aria-expanded')==='false');
 await page.waitForTimeout(36);
 const middle=await getRect('app-surface');
 assert.ok(middle.w >=72 && middle.w<=228, JSON.stringify(middle));
 const beforeReverse=await getRect('app-surface');
 await page.keyboard.press('Control+\\');
 await page.waitForFunction(()=>document.querySelector('[data-sidebar-motion-key="app-sidebar-toggle"]').getAttribute('aria-expanded')==='true');
 const reversed=await getRect('app-surface');
 await page.waitForTimeout(350);
 const end=await getRect('app-surface');
 assert.equal(Math.round(end.w),228);
 assert.equal(await page.evaluate(()=>window.firstMainToggle===document.querySelector('[data-sidebar-motion-key="app-sidebar-toggle"]')),true);
 const appContent=await getRect('app-content');
 assert.equal(Math.round(appContent.x),228);
 // Rapid keyboard reversals: 12 toggles must all settle at the initial state.
 await page.evaluate(async()=>{const b=window.firstMainToggle;for(let i=0;i<12;i++){b.click();await new Promise(r=>setTimeout(r,12));}});
 await page.waitForTimeout(350);
 assert.equal(await mainToggle.getAttribute('aria-expanded'),'true');
 assert.equal(Math.round((await getRect('app-surface')).w),228);
 const mainTrace=await page.evaluate(()=>window.sidebarTrace);
 const settledReads=mainTrace.reads;
 await page.waitForTimeout(220);
 assert.equal(await page.evaluate(()=>window.sidebarTrace.reads),settledReads,'No per-frame sidebar geometry polling after settling');
 // Actual Note panel. No production data; fresh local browser.
 await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click();
 const note=page.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});
 await note.waitFor({timeout:20000});
 const disclose=note.getByRole('button',{name:/Hiện danh sách ghi chú|Ẩn danh sách ghi chú/});
 await disclose.waitFor();
 await page.waitForTimeout(350);
 await disclose.evaluate(e=>window.firstNoteToggle=e);
 const initialGeometry=await disclosureGeometry(disclose);
 const initial=initialGeometry.rect;
 const noteBounds=await note.boundingBox();
 assert.ok(initial);
 assert.ok(noteBounds);
 await clickAt(disclose);
 await page.waitForFunction(()=>window.firstNoteToggle.getAttribute('aria-expanded')==='true');
 await page.waitForTimeout(28);
 const panelMid=await getRect('note-panel');
 const openGeometry=await disclosureGeometry(disclose);
 const openRect=openGeometry.rect;
 assertDisclosureStable(initialGeometry,openGeometry);
 assert.equal(await disclose.evaluate(e=>e===window.firstNoteToggle),true);
 await clickAt(disclose);
 await page.waitForFunction(()=>window.firstNoteToggle.getAttribute('aria-expanded')==='false');
 assert.equal(await query('note-panel').getAttribute('aria-hidden'),'true');
 const desktopClosedPanel=await getRect('note-panel');
 assert.ok(desktopClosedPanel.x <= noteBounds.x+1 && desktopClosedPanel.x >= noteBounds.x-289, 'Closing Notes panel stays on the left');
 const closedGeometry=await disclosureGeometry(disclose);
 const closedRect=closedGeometry.rect;
 assertDisclosureStable(initialGeometry,closedGeometry);
 await clickAt(disclose);
 await page.waitForFunction(()=>window.firstNoteToggle.getAttribute('aria-expanded')==='true');
 await page.waitForTimeout(350);
 assertDisclosureStable(initialGeometry,await disclosureGeometry(disclose),{settled:true});
 const notePanelEnd=await getRect('note-panel');
 const editorOpen=await getRect('note-editor');
 assert.equal(Math.round(editorOpen.x-notePanelEnd.x),288);
 assert.equal(await query('note-panel').getAttribute('aria-hidden'),'false');
 const focusOpen=await disclose.evaluate(e=>document.activeElement===e);
 await page.keyboard.press('Escape');
 await page.waitForFunction(()=>window.firstNoteToggle.getAttribute('aria-expanded')==='false');
 await page.waitForTimeout(350);
 assert.equal(await query('note-panel').count(),0);
 assert.equal(await disclose.evaluate(e=>document.activeElement===e),true);
 // Reduced motion by existing settings toggle (local profile only).
 await page.evaluate(()=>{const parsed=JSON.parse(localStorage.getItem('fm-ui-preferences')||'{"state":{},"version":0}');parsed.state.lowPowerMode=true;parsed.state.lowPowerModeUserSet=true;localStorage.setItem('fm-ui-preferences',JSON.stringify(parsed));});
 await page.reload({waitUntil:'domcontentloaded'});
 await page.getByRole('button',{name:'Thu gọn thanh điều hướng chính'}).waitFor({timeout:20000});
 await page.waitForFunction(()=>document.documentElement.dataset.reducedMotion==='true',{},{timeout:10000});
 await clickAt(mainToggle);
 await page.waitForFunction(()=>document.querySelector('[data-sidebar-motion-key="app-sidebar-toggle"]').getAttribute('aria-expanded')==='false');
 await page.waitForFunction(()=>Math.round(document.querySelector('[data-sidebar-motion-key="app-surface"]').getBoundingClientRect().width)===72,{},{timeout:2000});
 const reduced=await getRect('app-surface');
 assert.ok(reduced.animations.length===0);
 assert.equal(Math.round(reduced.w),72);
 assert.deepEqual(errors,[]);
 await page.close();
 return {start,middle,beforeReverse,reversed,end,appContent,mainTrace,note:{initial,openRect,closedRect,panelMid,notePanelEnd,editorOpen,focusOpen},reduced,errors};

}

async function mobile() {
 const page=await isolatedPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1});
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(baseUrl,{waitUntil:'domcontentloaded'});
 const menu=page.getByRole('button',{name:'Mở menu điều hướng'});
 await menu.waitFor({timeout:20000});await page.waitForTimeout(1500);
 const tap=async locator=>{const box=await locator.boundingBox();assert.ok(box);await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);};
 const getRect=async key=>page.locator('[data-sidebar-motion-key="'+key+'"]').evaluate(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,animations:e.getAnimations().map(a=>a.effect.getKeyframes().map(k=>({translate:k.translate,opacity:k.opacity}))) }});
 await tap(menu);
 await page.waitForFunction(()=>document.querySelector('[aria-label="Mở menu điều hướng"]').getAttribute('aria-expanded')==='true');
 const mobilePanelMid=await getRect('mobile-menu-panel');
 await page.waitForTimeout(300);
 const mobilePanelOpen=await getRect('mobile-menu-panel');
 assert.equal(Math.round(mobilePanelOpen.x),0);
 for(let i=0;i<9;i++){await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>Boolean(document.activeElement.closest('#buyo-mobile-navigation'))),true,'Mobile menu traps Tab focus');}
 const close=page.getByRole('button',{name:'Đóng menu'});
 await tap(close);
 await page.waitForFunction(()=>document.querySelector('[aria-label="Mở menu điều hướng"]').getAttribute('aria-expanded')==='false');
 assert.equal(await page.locator('#buyo-mobile-navigation').getAttribute('aria-hidden'),'true');
 const closePos=await getRect('mobile-menu-panel');
 assert.ok(closePos.x<=0 && closePos.x>=-285, 'Closing drawer must slide left, not right');
 // Real touch input can reopen while the closing panel is still visible.
 await tap(menu);
 await page.waitForFunction(()=>document.querySelector('[aria-label="Mở menu điều hướng"]').getAttribute('aria-expanded')==='true');
 const openReverse=await getRect('mobile-menu-panel');
 assert.ok(openReverse.x<=0 && openReverse.x>=-285, 'Reversed drawer must not jump across its open edge');
 await page.waitForTimeout(320);
 assert.equal(Math.round((await getRect('mobile-menu-panel')).x),0);
 await page.keyboard.press('Escape');
 await page.waitForFunction(()=>document.querySelector('[aria-label="Mở menu điều hướng"]').getAttribute('aria-expanded')==='false');
 await page.waitForTimeout(300);
 assert.equal(await page.locator('#buyo-mobile-navigation').count(),0);
 assert.equal(await menu.evaluate(e=>document.activeElement===e),true);

 const noteButton=page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'});
 await tap(noteButton);
 const note=page.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});await note.waitFor({timeout:20000});
 const disclose=note.getByRole('button',{name:/Hiện danh sách ghi chú|Ẩn danh sách ghi chú/});
 await disclose.waitFor();await page.waitForTimeout(300);
 await disclose.evaluate(e=>window.mobileStableToggle=e);
 const initialGeometry=await disclosureGeometry(disclose);
 const initial=initialGeometry.rect;
 assert.ok(initial.width>=44&&initial.height>=44,JSON.stringify(initial));
 await tap(disclose);
 await page.waitForFunction(()=>window.mobileStableToggle.getAttribute('aria-expanded')==='true');
 const noteMid=await getRect('note-panel');
 const openGeometry=await disclosureGeometry(disclose);
 const openRect=openGeometry.rect;
 assertDisclosureStable(initialGeometry,openGeometry);
 assert.equal(await page.locator('[data-sidebar-motion-key="note-editor"]').getAttribute('inert'),'');
 await tap(disclose);
 await page.waitForFunction(()=>window.mobileStableToggle.getAttribute('aria-expanded')==='false');
 assert.equal(await page.locator('[data-sidebar-motion-key="note-panel"]').getAttribute('inert'),'');
 const noteClosing=await getRect('note-panel');
 assert.ok(noteClosing.x<=0 && noteClosing.x>=-288);
 await tap(disclose);
 await page.waitForFunction(()=>window.mobileStableToggle.getAttribute('aria-expanded')==='true');
 await page.waitForTimeout(300);
 const noteOpen=await getRect('note-panel');
 const editor=await getRect('note-editor');
 assert.equal(Math.round(noteOpen.x),0);assert.equal(Math.round(editor.x),0);
 assert.equal(await disclose.evaluate(e=>e===window.mobileStableToggle),true);
 const noteOpenToggleGeometry=await disclosureGeometry(disclose);
 const noteOpenToggleRect=noteOpenToggleGeometry.rect;
 assertDisclosureStable(initialGeometry,noteOpenToggleGeometry,{settled:true});
 await tap(disclose);await page.waitForTimeout(300);
 assert.equal(await page.locator('[data-sidebar-motion-key="note-panel"]').count(),0);
 assert.equal(await disclose.evaluate(e=>document.activeElement===e),true);

 // Reduced motion on the same emulated touch device: both drawers snap and
 // are removed immediately on close, without retaining an inert overlay.
 await page.evaluate(()=>{const parsed=JSON.parse(localStorage.getItem('fm-ui-preferences')||'{"state":{},"version":0}');parsed.state.lowPowerMode=true;parsed.state.lowPowerModeUserSet=true;localStorage.setItem('fm-ui-preferences',JSON.stringify(parsed));});
 await page.reload({waitUntil:'domcontentloaded'});
 await menu.waitFor({timeout:20000});
 await page.waitForFunction(()=>document.documentElement.dataset.reducedMotion==='true',{},{timeout:10000});
 await tap(menu);
 await page.waitForFunction(()=>document.querySelector('#buyo-mobile-navigation [data-sidebar-motion-key="mobile-menu-panel"]')!==null);
 const mobileReduced=await getRect('mobile-menu-panel');
 assert.equal(Math.round(mobileReduced.x),0);
 assert.deepEqual(mobileReduced.animations,[]);
 await page.getByRole('button',{name:'Đóng menu'}).tap();
 await page.waitForFunction(()=>!document.querySelector('#buyo-mobile-navigation'));
 await tap(page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}));
 await disclose.waitFor({timeout:20000});
 await tap(disclose);
 await page.waitForFunction(()=>document.querySelector('[data-sidebar-motion-key="note-panel"]')!==null);
 const noteReduced=await getRect('note-panel');
 assert.equal(Math.round(noteReduced.x),0);
 assert.deepEqual(noteReduced.animations,[]);
 await tap(disclose);
 await page.waitForFunction(()=>!document.querySelector('[data-sidebar-motion-key="note-panel"]'));
 assert.deepEqual(errors,[]);
 await page.close();
 return {mobilePanelMid,mobilePanelOpen,closePos,openReverse,note:{initial,openRect,openGeometry,noteMid,noteOpen,editor,noteOpenToggleRect},mobileReduced,noteReduced,errors};

}

try {
  console.log(JSON.stringify({ desktop: await desktop(), mobile: await mobile() }, null, 2));
} finally { await browser.close(); }
