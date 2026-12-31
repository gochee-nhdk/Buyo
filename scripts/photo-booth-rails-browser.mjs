// Local synthetic Chromium smoke. Start Vite locally; no production data,
// physical camera, or external requests.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4197/').origin;
assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname));
const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const results=[];
try {
  for(const [width,height,touch] of (process.env.BUYO_RAIL_DESKTOP_ONLY?[[1280,800,false]]:[[1280,800,false],[320,640,true],[640,360,true]])){
    const context=await browser.newContext({viewport:{width,height},isMobile:touch,hasTouch:touch,deviceScaleFactor:1,permissions:['camera'],serviceWorkers:'block'});
    try{
      const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
      await page.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
      await page.addInitScript(()=>{
        localStorage.setItem('fm-ui-preferences',JSON.stringify({state:{theme:'dark',lowPowerMode:false,lowPowerModeUserSet:true,respectSystemReducedMotion:false},version:0}));
        const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia=async constraints=>{const stream=await get(constraints);for(const t of stream.getVideoTracks()){const settings=t.getSettings.bind(t);t.getSettings=()=>({...settings(),facingMode:'user'});}return stream;};
      });
      await page.goto(origin+'/',{waitUntil:'domcontentloaded',timeout:60000});
      await page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click({timeout:60000});
      await page.getByRole('button',{name:'Chèn ảnh',exact:true}).click();
      await page.getByText('Chụp hình',{exact:true}).click();
      const camera=page.getByRole('dialog',{name:'Chụp hình chèn vào ghi chú'});
      await camera.waitFor();await page.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
      await camera.getByRole('tab',{name:'BuyoBooth',exact:true}).click();
      const studio=camera.getByRole('region',{name:'Tùy chỉnh BuyoBooth'});await studio.waitFor();
      const tab=name=>studio.getByRole('tab',{name,exact:true});
      const rail=label=>studio.getByRole('group',{name:label,exact:true});
      const read=locator=>locator.evaluate(e=>{
        const r=e.getBoundingClientRect(),items=[...e.querySelectorAll('button')].map(b=>({label:b.getAttribute('aria-label')||b.textContent,selected:b.getAttribute('aria-pressed')==='true',x:b.getBoundingClientRect().x,right:b.getBoundingClientRect().right,w:b.getBoundingClientRect().width}));
        return {x:r.x,right:r.right,width:r.width,left:e.scrollLeft,max:e.scrollWidth-e.clientWidth,items,selected:items.find(i=>i.selected)};
      });
      const visible=(data,item)=>item&&item.x>=data.x-1&&item.right<=data.right+1;
      const dispatch=async(locator,options)=>locator.evaluate((el,opts)=>{
        const previous=el.scrollLeft;const ev=new WheelEvent('wheel',{bubbles:true,cancelable:true,...opts});el.dispatchEvent(ev);return {prevented:ev.defaultPrevented,previous,left:el.scrollLeft};
      },options);
      await page.waitForTimeout(350);
      const layoutRail=rail('Kiểu bố cục'),initial=await read(layoutRail);
      assert(initial.max>0);assert(visible(initial,initial.selected),JSON.stringify(initial));
      const partial=initial.items.filter(i=>Math.min(i.right,initial.right)-Math.max(i.x,initial.x)>1&&!visible(initial,i)).length;
      assert.equal(partial,0,'Initial card rail rests on complete cards');
      // Real vertical-wheel mouse input changes horizontal position. At the
      // edge or on zoom/native horizontal deltas the listener never captures.
      const box=await layoutRail.boundingBox();assert(box);
      await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
      await page.mouse.wheel(0,220);await page.waitForFunction(el=>el.scrollLeft>20,await layoutRail.elementHandle());
      await page.waitForTimeout(100);
      const moved=await read(layoutRail);assert(moved.left>20);
      assert.equal((await dispatch(layoutRail,{deltaY:100,ctrlKey:true})).prevented,false);
      assert.equal((await dispatch(layoutRail,{deltaX:100,deltaY:10})).prevented,false);
      assert.equal((await dispatch(layoutRail,{deltaY:100,shiftKey:true})).prevented,false);
      await layoutRail.evaluate(e=>e.scrollLeft=e.scrollWidth);
      await page.waitForTimeout(100);
      assert.equal((await dispatch(layoutRail,{deltaY:100})).prevented,false);
      const previous=studio.getByRole('button',{name:'Cuộn trái: Kiểu bố cục'});
      const next=studio.getByRole('button',{name:'Cuộn phải: Kiểu bố cục'});
      assert(await next.isDisabled());await previous.click();
      await page.waitForFunction(el=>el.scrollLeft<el.scrollWidth-el.clientWidth-10,await layoutRail.elementHandle());
      await page.waitForTimeout(350);
      await layoutRail.getByRole('button',{name:'6 ảnh Album',exact:true}).click();
      await tab('Khung').click();
      const frameRail=rail('Bộ khung ảnh');
      await frameRail.getByRole('button',{name:'Khung Daisy Day'}).click();
      await tab('Màu phim').click();
      const filmRail=rail('Bộ lọc màu phim');
      await filmRail.evaluate(e=>e.scrollLeft=e.scrollWidth);
      const lastFilm=filmRail.locator('button').last();
      await lastFilm.click();const filmName=await lastFilm.getAttribute('aria-label');
      await tab('Khung').click();await page.waitForTimeout(250);
      const frame=await read(frameRail);assert.equal(frame.selected?.label,'Khung Daisy Day');assert(visible(frame,frame.selected),JSON.stringify(frame));
      await tab('Màu phim').click();await page.waitForTimeout(250);
      const film=await read(filmRail);assert.equal(film.selected?.label,filmName);assert(visible(film,film.selected),JSON.stringify(film));
      // Family chips use the same wheel/navigation semantics.
      const families=rail('Nhóm màu phim');const familyGeometry=await read(families);
      if(familyGeometry.max>1){
        const outcome=await dispatch(families,{deltaY:100});
        assert(outcome.prevented&&outcome.left>outcome.previous);
      }
      await tab('Bố cục').click();await page.waitForTimeout(250);
      const restored=await read(layoutRail);assert.equal(restored.selected?.label,'6 ảnh Album');assert(visible(restored,restored.selected));
      const flash=studio.getByRole('button',{name:'Flash tự động BuyoBooth'});
      const darkColors=await studio.evaluate(e=>({surface:getComputedStyle(e).backgroundColor,flash:getComputedStyle(e.querySelector('[aria-label="Flash tự động BuyoBooth"]')).backgroundColor,flashText:getComputedStyle(e.querySelector('[aria-label="Flash tự động BuyoBooth"]')).color,overflow:e.scrollWidth-e.clientWidth}));
      assert.equal(darkColors.surface,'rgb(20, 20, 22)');assert.equal(darkColors.flash,'rgb(255, 204, 0)');assert.equal(darkColors.flashText,'rgb(48, 35, 0)');assert(darkColors.overflow<=1);
      await camera.getByRole('button',{name:'Đèn màn hình (không phải flash)'}).click();await page.waitForTimeout(400);
      const lightColors=await studio.evaluate(e=>({surface:getComputedStyle(e).backgroundColor,flash:getComputedStyle(e.querySelector('[aria-label="Flash tự động BuyoBooth"]')).backgroundColor,pill:getComputedStyle(e.querySelector('[role=tablist]>div')).backgroundColor,overflow:e.scrollWidth-e.clientWidth}));
      assert.equal(lightColors.surface,'rgb(255, 255, 255)');assert.equal(lightColors.flash,'rgb(255, 204, 0)');assert.equal(lightColors.pill,'rgb(255, 255, 255)');assert(lightColors.overflow<=1);
      await flash.click();assert.equal(await flash.getAttribute('aria-pressed'),'false');
      const center=await studio.evaluate(e=>{const a=e.querySelector('[role=tablist]').getBoundingClientRect(),r=e.getBoundingClientRect();return Math.abs((a.x+a.width/2)-(r.x+r.width/2));});
      assert(center<=2,JSON.stringify({center,width}));
      if(process.env.BUYO_RAIL_SCREENSHOT_DIR)await page.screenshot({path:`${process.env.BUYO_RAIL_SCREENSHOT_DIR}/buyo57-rail-${width}x${height}.png`});
      let review;
      if(width===1280){
        // A completed 3-shot session must not display impossible 4/6-shot
        // choices. Check the actual review UI, not only static markup.
        await camera.getByRole('button',{name:'Đèn màn hình (không phải flash)'}).click();
        await layoutRail.getByRole('button',{name:'3 ảnh dọc',exact:true}).click();
        await studio.getByRole('button',{name:'2 giây đếm ngược'}).click();
        await camera.getByRole('button',{name:'Chụp BuyoBooth',exact:true}).click();
        await camera.getByRole('img',{name:'Ảnh BuyoBooth'}).waitFor({timeout:45000});
        await page.waitForTimeout(300);
        const reviewRail=await read(layoutRail);
        assert.equal(reviewRail.items.length,4);
        assert(reviewRail.items.every(item=>item.label.startsWith('3 ảnh')));
        assert.equal(await studio.getByText('Chụp lại để đổi số ảnh',{exact:true}).count(),1);
        assert(reviewRail.max<=1);
        const clusterCenter=(reviewRail.items[0].x+reviewRail.items.at(-1).right)/2;
        assert(Math.abs(clusterCenter-(reviewRail.x+reviewRail.width/2))<=2);
        review={count:reviewRail.items.length,overflow:reviewRail.max,centered:true};
        if(process.env.BUYO_RAIL_SCREENSHOT_DIR)await page.screenshot({path:`${process.env.BUYO_RAIL_SCREENSHOT_DIR}/buyo57-rail-review.png`});
      }
      assert.deepEqual(errors,[]);
      results.push({width,height,initial:{viewport:initial.width,card:initial.items[0].w,fullyVisible:initial.items.filter(i=>visible(initial,i)).length,partial},wheel:moved.left,frameSelected:frame.selected?.label,filmSelected:film.selected?.label,restored:restored.selected?.label,darkColors,lightColors,center,review,errors});
    }finally{await context.close();}
  }
  console.log(JSON.stringify(results,null,2));
}finally{await browser.close();}
