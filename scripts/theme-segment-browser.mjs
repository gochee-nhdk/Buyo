import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196').origin
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only')
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']})
try {
 for(const [width,touch] of [[1280,false],[320,true],[390,true]]){
 const ctx=await browser.newContext({viewport:{width,height:844},isMobile:touch,hasTouch:touch,serviceWorkers:'block',colorScheme:'dark'})
 const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message))
 await p.addInitScript(()=>{if(!localStorage.getItem('fm-ui-preferences'))localStorage.setItem('fm-ui-preferences',JSON.stringify({state:{theme:'dark',lowPowerMode:false,lowPowerModeUserSet:true,respectSystemReducedMotion:false},version:0}))})
 await p.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort())
 try {
 await p.goto(origin+'/settings?tab=appearance');const track=p.getByRole('tablist',{name:'Tùy chọn giao diện hệ thống'});await track.waitFor({timeout:30000})
 const rail=p.locator('[data-theme-options-rail]');await rail.waitFor()
 const geometry=async (expected)=>{
   await p.waitForFunction(id=>document.querySelector('[role=tablist][aria-label="Tùy chọn giao diện hệ thống"] [aria-selected=true]')?.getAttribute('data-tab-id')===id,expected,{timeout:10000})
   await p.waitForFunction(()=>!document.documentElement.dataset.themeTransition)
   await p.waitForTimeout(800)
   const g=await track.evaluate(t=>{const active=t.querySelector('[aria-selected=true]'),pill=t.firstElementChild,pr=pill.getBoundingClientRect(),ar=active.getBoundingClientRect();return {selected:t.querySelectorAll('[aria-selected=true]').length,active:active.dataset.tabId,pillH:pr.height,activeH:ar.height,dx:Math.abs(pr.x-ar.x),dy:Math.abs(pr.y-ar.y),dw:Math.abs(pr.width-ar.width),heights:[...t.querySelectorAll('button')].map(b=>b.getBoundingClientRect().height),inactive:[...t.querySelectorAll('button[aria-selected=false]')].map(b=>getComputedStyle(b).backgroundColor),hit:active.contains(document.elementFromPoint(ar.x+ar.width/2,ar.y+ar.height/2)),tabbable:[...t.querySelectorAll('button[tabindex="0"]')].map(b=>b.dataset.tabId)}})
   assert.equal(g.selected,1);assert.equal(g.active,expected);assert(g.dx<1.1&&g.dy<1.1&&g.dw<1.1&&Math.abs(g.activeH-g.pillH)<1.1,JSON.stringify(g));assert(Math.max(...g.heights)-Math.min(...g.heights)<1.1,'unequal buttons')
   assert(g.inactive.every(bg=>bg==='rgba(0, 0, 0, 0)'),'duplicate inactive surface '+JSON.stringify(g))
   assert.deepEqual(g.tabbable,[expected]);assert(g.hit,'active choice not hittable')
   if(touch)assert(Math.min(...g.heights)>=43.9)
   return g
 }
 const dark=await geometry('dark')
 if(!touch){
   await track.getByRole('tab',{name:'Sáng',exact:true}).hover();await p.waitForTimeout(250);await geometry('dark')
 }
 await track.getByRole('tab',{name:'Sáng',exact:true}).click();await geometry('light');assert(!await p.evaluate(()=>document.documentElement.classList.contains('dark')))
 await track.getByRole('tab',{name:'Tối',exact:true}).click();await geometry('dark');assert(await p.evaluate(()=>document.documentElement.classList.contains('dark')))
 const current=track.getByRole('tab',{name:'Tối',exact:true});await current.focus();await p.keyboard.press('End');await geometry('system')
 assert(await track.getByRole('tab',{name:'Hệ thống',exact:true}).evaluate(e=>document.activeElement===e))
 await p.keyboard.press('ArrowLeft');await geometry('auto_time')
 await p.keyboard.press('Home');await geometry('light')
 if(touch){
   const box=await rail.boundingBox();assert(box)
   await rail.evaluate(e=>e.scrollLeft=0)
   const before=await rail.evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth,left:e.scrollLeft}));assert(before.scroll>before.width)
   await p.mouse.move(box.x+box.width/2,box.y+box.height/2);await p.mouse.wheel(0,350)
   await p.waitForFunction(e=>e.scrollLeft>0,await rail.elementHandle())
 }
 // Both dimensions and font changes must keep one aligned selected pill.
 await p.evaluate(()=>document.documentElement.style.fontSize='32px');await track.getByRole('tab',{name:'Tối',exact:true}).click();await geometry('dark')
 await p.evaluate(()=>document.documentElement.style.removeProperty('font-size'));await geometry('dark')
 await p.reload({waitUntil:'domcontentloaded'});await track.waitFor({timeout:30000});await geometry('dark')
 assert.deepEqual(errors,[])
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width)
 console.log('PASS',width,'theme pill',JSON.stringify(dark),'hover/click/keyboard/resize/persistence')
 }finally{await ctx.close()}
 }
}finally{await browser.close()}
