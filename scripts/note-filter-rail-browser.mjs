import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196/').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
try {
 for(const mobile of [false,true]){
  const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:850},isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
  const page=await context.newPage(); const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
  await page.addInitScript(()=>Object.defineProperty(window,'Worker',{value:undefined,configurable:true}));
  try{
   await page.goto(origin+'/',{waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
   const region=page.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});await region.waitFor({timeout:30000});
   const disclose=region.getByRole('button',{name:/Hiện danh sách ghi chú|Ẩn danh sách ghi chú/});await disclose.waitFor({timeout:15000});
   if(await disclose.getAttribute('aria-expanded')==='false')await disclose.click();
   const rail=page.getByRole('group',{name:'Lọc nhanh ghi chú',exact:true});await rail.waitFor({timeout:15000});
   const all=rail.getByRole('button',{name:'Tất cả',exact:true});await all.waitFor();
   await page.waitForTimeout(400);
   const geometry=await rail.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,top:[...el.querySelectorAll('button')].map(b=>b.offsetTop),height:[...el.querySelectorAll('button')].map(b=>b.offsetHeight),flex:getComputedStyle(el.firstElementChild).flexWrap,touch:getComputedStyle(el).touchAction}));
   assert.equal(geometry.top.length,5);assert.equal(new Set(geometry.top).size,1);assert.equal(geometry.flex,'nowrap');assert(geometry.scroll>geometry.width);
   const initial=await rail.evaluate(el=>el.scrollLeft);
   const box=await rail.boundingBox();assert(box);
   if(mobile){
     assert(Math.min(...geometry.height)>=44,'44 px touch target');
     const cdp=await context.newCDPSession(page);
     const y=Math.round(box.y+Math.min(box.height/2,20)),start=Math.round(box.x+box.width-15),end=Math.round(box.x+18);
     await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:start,y}]});
     for(let i=1;i<=10;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:Math.round(start+(end-start)*i/10),y}]});await page.waitForTimeout(17)}
     await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   }else{
     await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.wheel(0,300);
   }
   for(let i=0;i<40;i++){if(await rail.evaluate(el=>el.scrollLeft>3))break;if(i===39)throw Error('rail did not scroll');await page.waitForTimeout(50)}
   const moved=await rail.evaluate(el=>el.scrollLeft);assert(moved>initial);
   const remind=rail.getByRole('button',{name:'Nhắc việc',exact:true});
   // Use normal focus/click to reveal the overflow item without page traversal.
   await remind.focus();await remind.click();assert.equal(await remind.getAttribute('aria-pressed'),'true');
   assert.equal(await all.getAttribute('aria-pressed'),'false');await all.focus();await all.click();assert.equal(await all.getAttribute('aria-pressed'),'true');
   assert.equal(await rail.evaluate(el=>el.scrollLeft),0);
   assert.deepEqual(errors,[]);
   console.log('PASS single row, '+(mobile?'native touch swipe':'vertical wheel-to-horizontal')+', focus reveal and filter activation',JSON.stringify({mobile,...geometry,moved}));
  }finally{await context.close()}
 }
}finally{await browser.close()}
