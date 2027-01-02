// Reversible file-preview morph: genuine keyboard input against built app,
// deterministic interruption for reproducible continuity measurements.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const origin = new URL(process.env.BUYO_URL || 'http://127.0.0.1:4196').origin;
assert(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'Loopback only');
const browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH ? {executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
try {
 for (const {viewport,reduced} of [{viewport:{width:1540,height:860},reduced:false},{viewport:{width:390,height:844},reduced:false},{viewport:{width:1540,height:860},reduced:true}]) {
  const c=await browser.newContext({viewport,isMobile:viewport.width<600,hasTouch:viewport.width<600,serviceWorkers:'block'});
  const p=await c.newPage();p.setDefaultTimeout(30000);const errors=[];p.on('pageerror',e=>errors.push(e.message));
  try {
   await p.route('**/*',r=>r.request().url().startsWith(origin+'/')&&!r.request().url().includes('/api/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
   await p.addInitScript(reduced=>localStorage.setItem('fm-ui-preferences',JSON.stringify({state:{theme:'light',lowPowerMode:reduced,lowPowerModeUserSet:true,respectSystemReducedMotion:false},version:0})),reduced);
   await p.goto(origin+'/',{waitUntil:'domcontentloaded'});
   await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click();
   const note=p.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});await note.waitFor();
   await note.getByRole('textbox',{name:'Nội dung ghi chú'}).waitFor();
   await note.locator('input[type=file][multiple][accept*=".pdf"]').setInputFiles({name:'QA-motion.txt',mimeType:'text/plain',buffer:Buffer.from('Synthetic QA motion test')});
   const card=note.locator('[data-file-name="QA-motion.txt"]');await card.waitFor();await card.locator('.apple-file-preview-btn').click();
   const dialog=p.getByRole('dialog',{name:'Xem trước tệp QA-motion.txt'});await dialog.waitFor();await p.waitForTimeout(650);
   const panel=dialog.locator(':scope > [tabindex="-1"]');
   const expand=dialog.getByRole('button',{name:'Phóng to toàn màn hình'}),collapse=dialog.getByRole('button',{name:'Thu gọn cửa sổ'});
   await panel.evaluate(e=>window.qaPanel=e);
   const settled=async()=>await p.waitForFunction(()=>window.qaPanel?.getAttribute('data-dialog-flipping')===null&&!window.qaPanel?.getAnimations().some(a=>a.effect?.getTiming().duration===260),{},{timeout:5000});
   const samples=[];
   if(reduced){
    await p.waitForFunction(()=>document.documentElement.dataset.reducedMotion==='true');
    await expand.focus();await p.keyboard.press('Enter');await collapse.waitFor();await settled();
    assert.equal(await panel.evaluate(e=>e.getAnimations().filter(a=>a.effect?.getTiming().duration===260).length),0);
    await p.keyboard.press('Enter');await expand.waitFor();await settled();
   }else{
    // Both reversal directions. At 20ms the easing curve is ~40% through;
    // freeze only the active animation clock for reproducibility, then issue
    // the actual keyboard activation in the application.
    for (const [first,second] of [[expand,collapse],[collapse,expand]]) {
     await first.focus();await p.keyboard.press('Enter');await second.waitFor();
     const mid=await panel.evaluate(e=>{const a=e.getAnimations().find(a=>a.effect?.getTiming().duration===260);if(!a)throw Error('No fullscreen animation');a.pause();a.currentTime=20;window.qaOld=a;const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height,progress:a.effect.getComputedTiming().progress}});
     await p.keyboard.press('Enter');await first.waitFor();
     const start=await panel.evaluate(e=>{const a=e.getAnimations().find(a=>a!==window.qaOld&&a.effect?.getTiming().duration===260);if(!a)throw Error('No reverse animation');const m=new DOMMatrix(a.effect.getKeyframes()[0].transform),r=e.getBoundingClientRect();const w=e.offsetWidth,h=e.offsetHeight,current=new DOMMatrix(getComputedStyle(e).transform);const cx=r.x+r.width/2-current.e,cy=r.y+r.height/2-current.f;return{x:cx-w*m.a/2+m.e,y:cy-h*m.d/2+m.f,w:w*m.a,h:h*m.d}});
     const error=Math.max(...['x','y','w','h'].map(k=>Math.abs(mid[k]-start[k])));samples.push({mid,start,error});
     assert(error<=2,'Interrupted morph must restart at actual visual geometry: '+JSON.stringify(samples));
     await settled();
     // Go to opposite settled state for the next direction.
     await first.focus();await p.keyboard.press('Enter');await second.waitFor();await settled();
    }
    // No animation clock intervention: real repeated keyboard presses.
    await expand.focus();await p.keyboard.press('Enter');await p.keyboard.press('Enter');await expand.waitFor();await settled();
   }
   assert(await panel.evaluate(e=>e===window.qaPanel&&e.style.willChange===''),'Panel identity and cleanup');
   assert.deepEqual(errors,[]);console.log('PASS',JSON.stringify({viewport,reduced,samples}));
  }finally{await c.close()}
 }
}finally{await browser.close()}
