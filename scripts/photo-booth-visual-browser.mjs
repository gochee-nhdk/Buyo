#!/usr/bin/env node
// Loopback source/render QA. Synthetic portraits and camera only; no user media.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright-core';
const root=path.resolve(import.meta.dirname,'..');
let origin=process.env.BUYO_URL,server,browser;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
if(origin){
  const url=new URL(origin);
  assert(['127.0.0.1','localhost','[::1]'].includes(url.hostname),'Visual QA is loopback-only');
  origin=url.origin;
}else{
  const sock=net.createServer();sock.listen(0,'127.0.0.1');await once(sock,'listening');
  const port=sock.address().port;await new Promise(resolve=>sock.close(resolve));
  origin=`http://127.0.0.1:${port}`;
  const client=path.join(root,'client');
  server=spawn(process.execPath,[path.join(client,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port',String(port),'--strictPort'],{cwd:client,stdio:'inherit'});
}
try{
  for(let i=0;i<100;i++){
    try{if((await fetch(origin,{signal:AbortSignal.timeout(1000)})).ok)break;}catch{}
    if(i===99)throw Error('Local source server unreachable');
    await sleep(250);
  }
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,
    args:['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  const context=await browser.newContext({viewport:{width:1280,height:900},permissions:['camera'],serviceWorkers:'block'});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
  await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
  const result=await page.evaluate(async()=>{
    const prefix='/src/components/notes/quick-note/';
    const {BOOTH_LAYOUTS,BOOTH_FRAMES_STYLES,drawBoothFrame}=await import(prefix+'photoBoothDesign.ts');
    const {boothLayout}=await import(prefix+'photoBooth.ts');
    const errors=[],counts={draws:0,titles:0,subtitles:0};
    for(const layout of BOOTH_LAYOUTS)for(const frame of BOOTH_FRAMES_STYLES){
      for(const source of [{width:2560,height:1920},{width:720,height:1280}]){
        // Preview and final-like scale exercise the same real canvas renderer.
        for(const maxEdge of [144,1100,2600]){
          const geometry=boothLayout(Array.from({length:layout.count},()=>source),{layout:layout.id,frame:frame.id,film:'natural'},{maxEdge,maxPixels:maxEdge*maxEdge});
          const canvas=document.createElement('canvas');canvas.width=geometry.width;canvas.height=geometry.height;
          const ctx=canvas.getContext('2d'),drawn=[];
          const realFillText=ctx.fillText.bind(ctx);
          ctx.fillText=(text,x,y,...rest)=>{
            const measured=ctx.measureText(text);
            drawn.push({text,x,y,left:x-measured.actualBoundingBoxLeft,right:x+measured.actualBoundingBoxRight,top:y-measured.actualBoundingBoxAscent,bottom:y+measured.actualBoundingBoxDescent});
            realFillText(text,x,y,...rest);
          };
          drawBoothFrame(ctx,frame,geometry.width,geometry.height,geometry.inset,geometry.footer);
          counts.draws++;
          const id=[layout.id,frame.id,source.width,maxEdge].join('/');
          if(frame.id==='classic'){
            if(drawn.length)errors.push(id+' classic has typography');
          }else if(geometry.footer>0){
            if(drawn[0]?.text!==frame.caption)errors.push(id+' missing caption');
            else counts.titles++;
            if(drawn.length===2)counts.subtitles++;
            for(const t of drawn){
              const top=geometry.height-geometry.inset-geometry.footer,bottom=geometry.height-geometry.inset;
              // At tiny thumbnails subpixel rasterization may extend a pixel;
              // at HD/export geometry every glyph must be in the safe footer.
              const tolerance=maxEdge===144?1.1:.6;
              if(Math.abs(t.x-geometry.width/2)>.1||t.left<geometry.inset-tolerance||t.right>geometry.width-geometry.inset+tolerance||t.top<top-tolerance||t.bottom>bottom+tolerance)errors.push(id+' '+JSON.stringify(t));
            }
            if(drawn.length===2&&drawn[0].bottom>drawn[1].top)errors.push(id+' overlapping title/subtitle');
          }
          canvas.width=canvas.height=0;
        }
      }
    }
    return {counts,errors};
  });
  console.log(JSON.stringify({geometry:result.counts,errors:result.errors.slice(0,8),totalErrors:result.errors.length}));
  assert.deepEqual(result.errors,[],'Frame typography must be centered, in bounds, and nonoverlapping');
  // The actual Ghi chú -> Chụp hình -> BuyoBooth user journey.
  await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:30000});
  await page.getByRole('button',{name:'Chèn ảnh',exact:true}).click({timeout:15000});
  await page.getByText('Chụp hình',{exact:true}).click();
  const camera=page.getByRole('dialog',{name:'Chụp hình chèn vào ghi chú'});
  await camera.waitFor();await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
  await camera.getByRole('tab',{name:'BuyoBooth',exact:true}).click();
  const studio=camera.getByRole('region',{name:'Tùy chỉnh BuyoBooth'});
  await studio.getByRole('tab',{name:'Khung',exact:true}).click();
  const frame=studio.getByRole('button',{name:'Khung Champagne',exact:true});
  await frame.click();assert.equal(await frame.getAttribute('aria-pressed'),'true');
  if(process.env.BUYO_VISUAL_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.BUYO_VISUAL_SCREENSHOT_DIR,'booth-frame-ui.png')});
  await studio.getByRole('tab',{name:'Màu phim',exact:true}).click();
  const film=studio.getByRole('button',{name:'Màu phim Nature Slide',exact:true});
  await film.click();assert.equal(await film.getAttribute('aria-pressed'),'true');
  assert.equal(await film.locator('svg').first().evaluate(svg=>getComputedStyle(svg).filter),'none','Film swatches must avoid per-card filter layers');
  assert.notEqual(await camera.locator('video').evaluate(video=>video.style.filter),'none','Live preview still approximates selected look');
  if(process.env.BUYO_VISUAL_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.BUYO_VISUAL_SCREENSHOT_DIR,'booth-film-ui.png')});
  assert.deepEqual(errors,[]);
  console.log('PASS real BuyoBooth selection, frame and film swatches, live filter, no browser page errors');
  await context.close();
}finally{await browser?.close();server?.kill();}
