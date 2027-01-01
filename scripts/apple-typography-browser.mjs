#!/usr/bin/env node
// Real local browser audit. It does not certify native Apple appearance.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196/').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const samples='Ghi chú Đã ghim Đã khóa Có tệp Nhắc việc Nguyễn Ánh Trường Ắ Ệ Ỗ Ự Ỹ';
try{
 for(const viewport of [{width:1280,height:850},{width:390,height:844},{width:320,height:568},{width:844,height:390}]){
  const mobile=viewport.width<600||viewport.height<500;
  const context=await browser.newContext({viewport,isMobile:mobile,hasTouch:mobile,serviceWorkers:'block'});
  const p=await context.newPage();const fontPaths=new Set();const errors=[];
  p.on('pageerror',e=>errors.push(e.message));p.on('response',r=>{if(r.request().resourceType()==='font')fontPaths.add(new URL(r.url()).pathname)});
  await context.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
  await p.addInitScript(()=>Object.defineProperty(window,'Worker',{value:undefined,configurable:true}));
  const cdp=await context.newCDPSession(p);
  try{
   for(const route of ['/','/purchase-orders','/settings']){
    await p.goto(origin+route,{waitUntil:'domcontentloaded'});
    await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).waitFor({timeout:30000});
    await p.evaluate(()=>document.fonts.ready);
    const result=await p.evaluate(()=>{
     const textNodes=[...document.querySelectorAll('button, a, h1, h2, h3, input, select, textarea')].filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0);
     const visible=textNodes.filter(e=>{const r=e.getBoundingClientRect();return r.bottom>0&&r.right>0&&r.left<innerWidth&&r.top<innerHeight});
     const small=visible.filter(e=>parseFloat(getComputedStyle(e).fontSize)<12);
     const tabSizes=[...document.querySelectorAll('.liquid-glass-segmented-track[role=tablist] button[role=tab]')].filter(e=>e.getClientRects().length).map(e=>e.offsetHeight);
     return {family:getComputedStyle(document.body).fontFamily,rootScroll:document.documentElement.scrollWidth,viewport:innerWidth,visibleControls:visible.length,smallTextControls:small.length,fonts:[...new Set(visible.map(e=>getComputedStyle(e).fontFamily))].slice(0,8),tabSizes};
    });
    assert.match(result.family,/-apple-system, BlinkMacSystemFont, InterVariable, system-ui/);
    assert(result.rootScroll<=result.viewport+1,'unexpected page overflow');
    if(mobile&&result.tabSizes.length)assert(Math.min(...result.tabSizes)>=44,'coarse segmented control hit target');
    console.log(JSON.stringify({viewport,route,...result}));
   }
   await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click();
   const note=p.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});await note.waitFor({timeout:30000});
   const mode=note.getByRole('tablist',{name:'Chế độ ghi chú'});await mode.waitFor({timeout:30000});
   const before=await mode.getByRole('tab',{name:'Ghi chú'}).evaluate(e=>({height:e.offsetHeight,font:parseFloat(getComputedStyle(e).fontSize)}));
   if(mobile)assert(before.height>=44,'Note mode 44px touch target');
   const header=note.locator('[data-note-header]');
   const assertHeaderGeometry=async()=>{
    const geo=await header.evaluate(el=>{
      const h=el.getBoundingClientRect();
      const controls=[...el.querySelectorAll('button')].filter(b=>b.getClientRects().length&&getComputedStyle(b).visibility!=='hidden');
      return {rows:[...new Set(controls.map(b=>Math.round(b.getBoundingClientRect().y)))],controls:controls.map(b=>{const r=b.getBoundingClientRect();const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        return {label:b.getAttribute('aria-label')||b.title||b.textContent,inside:r.left>=h.left-1&&r.right<=h.right+1&&r.left>=-1&&r.right<=innerWidth+1,hit:hit===b||b.contains(hit),width:r.width,height:r.height}})};
    });
    assert(geo.controls.every(b=>b.inside&&b.hit),'header controls clipped/covered '+JSON.stringify(geo));
    assert.equal(await note.getByRole('tablist',{name:'Chế độ ghi chú'}).count(),1);
    return geo;
   };
   const normalHeader=await assertHeaderGeometry();
   if(mobile&&viewport.width<=390){
     await note.getByTitle('Cài mật khẩu bảo vệ ghi chú (Khóa riêng tư)',{exact:true}).click();
     const cfg=p.locator('#apple-pin-config-input');await cfg.fill('123456');await p.waitForFunction(()=>document.querySelector('#apple-pin-config-input')?.value==='');
     await cfg.fill('123456');await note.getByTitle('Quản lý mật khẩu ghi chú (Đổi hoặc gỡ mã PIN)',{exact:true}).waitFor({timeout:15000});
     await p.waitForTimeout(250);
     const protectedHeader=await assertHeaderGeometry();
     assert(protectedHeader.rows.length>=2,'crowded protected header must reflow');
     console.log(JSON.stringify({PASS:'Note header clean and protected; no clipped action',viewport,normalHeader,protectedHeader}));
   }

   await p.evaluate(()=>document.documentElement.style.fontSize='20px');
   const scaled=await mode.getByRole('tab',{name:'Ghi chú'}).evaluate(e=>parseFloat(getComputedStyle(e).fontSize));
   assert(scaled>before.font,'role font must respond to enlarged root size');
   await p.evaluate(()=>document.documentElement.style.removeProperty('font-size'));
   const glyphResults=[];
   for(const weight of [400,600,700]){
    for(const italic of [false,true]){
     await p.evaluate(({weight,italic,samples})=>{let sample=document.querySelector('#qa-type-probe');if(!sample){sample=document.createElement('span');sample.id='qa-type-probe';document.body.append(sample)}sample.style.cssText='display:block;position:fixed;top:10px;left:10px;z-index:9999999;font-size:16px;white-space:nowrap';sample.style.fontWeight=String(weight);sample.style.fontStyle=italic?'italic':'normal';sample.textContent=samples+' '+samples.normalize('NFD')},{weight,italic,samples});
     await p.evaluate(()=>document.fonts.ready);await cdp.send('DOM.enable');await cdp.send('CSS.enable');const {root}=await cdp.send('DOM.getDocument');const {nodeId}=await cdp.send('DOM.querySelector',{nodeId:root.nodeId,selector:'#qa-type-probe'});
     const fonts=(await cdp.send('CSS.getPlatformFontsForNode',{nodeId})).fonts;
     assert(fonts.length&&fonts.every(f=>/Inter|San Francisco|SF Pro|Apple System/i.test(f.familyName)),'unexpected fallback glyph font '+JSON.stringify(fonts));
     glyphResults.push({weight,italic,fonts});
    }
   }
   assert([...fontPaths].every(x=>!(/SF-Pro|SFUI.*\.otf/i.test(x))),'Apple font fetched');
   assert([...fontPaths].every(x=>x.startsWith('/fonts/inter-v4.1/')||x.startsWith('/assets/')),'unexpected font path');
   assert.deepEqual(errors,[]);
   console.log(JSON.stringify({PASS:'native-first font and Vietnamese glyph shaping; root scaling; mobile touch targets',viewport,before,scaled,glyphResults,fontsFetched:[...fontPaths]}));
  }finally{await context.close()}
 }
  // Fresh profile uses OS motion/contrast preferences. Persisted explicit
  // false remains respected, including after reload.
  const a11y=await browser.newContext({viewport:{width:844,height:390},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce',colorScheme:'dark'});
  try{
    await a11y.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
    const page=await a11y.newPage();await page.emulateMedia({contrast:'more'});
    await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
    await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).waitFor({timeout:30000});
    await page.waitForFunction(()=>document.documentElement.dataset.reducedMotion==='true');
    const strong=await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--fm-border-strong').trim());
    const rgba=await page.evaluate(()=>{const c=document.createElement('canvas').getContext('2d');c.fillStyle=getComputedStyle(document.documentElement).getPropertyValue('--fm-border-strong').trim();c.fillRect(0,0,1,1);return [...c.getImageData(0,0,1,1).data]});
    assert.deepEqual(rgba,[255,255,255,173]);
    await page.emulateMedia({contrast:'no-preference'});
    const normal=await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--fm-border-strong').trim());
    assert.notEqual(normal,strong);
    // Seed an explicit existing choice (no real account) then reload.
    await page.evaluate(()=>{const saved=JSON.parse(localStorage.getItem('fm-ui-preferences')||'{"state":{},"version":0}');saved.state.respectSystemReducedMotion=false;saved.state.lowPowerMode=false;saved.state.lowPowerModeUserSet=true;localStorage.setItem('fm-ui-preferences',JSON.stringify(saved))});
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.documentElement.dataset.reducedMotion==='false');
    console.log('PASS OS Reduce Motion by default, explicit opt-out retained, Increase Contrast semantic border');
  }finally{await a11y.close()}
}finally{await browser.close()}
