#!/usr/bin/env node
// One surface, real hover, geometry, hit tests and actual selection across
// representative single-pill controls. Local build, synthetic camera.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
const transparent='rgba(0, 0, 0, 0)';
try{
 for(const [theme,width,touch] of [['dark',1540,false],['light',1280,false],['dark',390,true]]){
  const ctx=await browser.newContext({viewport:{width,height:850},isMobile:touch,hasTouch:touch,serviceWorkers:'block',permissions:['camera']});
  await ctx.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
  await ctx.addInitScript(theme=>localStorage.setItem('fm-ui-preferences',JSON.stringify({state:{theme,lowPowerMode:false,lowPowerModeUserSet:true,respectSystemReducedMotion:false},version:0})),theme);
  const p=await ctx.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  const check=async(group,label,{choose=true,minTouch=44}={})=>{
    await group.waitFor({timeout:30000});
    const active=group.locator(':scope > button[aria-selected="true"], :scope > button[aria-checked="true"], :scope > button[aria-pressed="true"]');
    const inactive=group.locator(':scope > button[aria-selected="false"], :scope > button[aria-checked="false"], :scope > button[aria-pressed="false"]');
    const geometry=async()=>{
      await p.waitForTimeout(650);
      const m=await group.evaluate(g=>{
        const selected=[...g.querySelectorAll(':scope > button')].filter(b=>['aria-selected','aria-checked','aria-pressed'].some(a=>b.getAttribute(a)==='true'));
        const pill=g.querySelector(':scope > [aria-hidden=true]:not(button)');
        const a=selected[0]?.getBoundingClientRect(),b=pill?.getBoundingClientRect();
        return {count:selected.length,delta:a&&b?Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y),Math.abs(a.width-b.width),Math.abs(a.height-b.height)):null,
          heights:[...g.querySelectorAll(':scope > button')].map(b=>b.getBoundingClientRect().height),
          colors:[...g.querySelectorAll(':scope > button')].map(b=>getComputedStyle(b).backgroundColor)};
      });
      assert.equal(m.count,1,label);assert(m.delta!==null&&m.delta<=1.5,label+JSON.stringify(m));assert(m.colors.every(v=>v===transparent),label+JSON.stringify(m));if(touch&&minTouch)assert(Math.min(...m.heights)>=minTouch-.1,label+JSON.stringify(m));return m;
    };
    await active.scrollIntoViewIfNeeded();await geometry();
    const target=inactive.first();await target.scrollIntoViewIfNeeded();
    if(!touch){await target.hover();await p.waitForTimeout(300);assert.equal(await target.evaluate(e=>getComputedStyle(e).backgroundColor),transparent,label+' inactive hover');await geometry();}
    if(choose){const key=await target.getAttribute('data-tab-id');await target.click();await p.waitForTimeout(350);assert.equal(await active.getAttribute('data-tab-id'),key,label+' selection');await geometry();}
    console.log('PASS',theme,width,label);
  };
  try{
    await p.goto(origin+'/settings?tab=appearance',{waitUntil:'domcontentloaded'});
    const settings=p.getByRole('tablist',{name:'Cài đặt hệ thống'});
    // Reproduce the exact screenshot, not an arbitrary first option.
    await settings.getByRole('tab',{name:'Giao diện',exact:true}).waitFor();
    const api=settings.getByRole('tab',{name:'API Key',exact:true});await api.scrollIntoViewIfNeeded();
    if(!touch){await api.hover();await p.waitForTimeout(350);assert.equal(await api.evaluate(e=>getComputedStyle(e).backgroundColor),transparent,'reported API Key hover');}
    await check(settings,'Settings header',{choose:false});
    await check(p.getByRole('tablist',{name:'Tùy chọn giao diện hệ thống'}),'Appearance',{choose:false});
    await p.goto(origin+'/',{waitUntil:'domcontentloaded'});
    await check(p.getByRole('tablist',{name:'Danh mục bảng tính'}),'Workspace');
    await p.getByRole('button',{name:'Dán nhanh',exact:true}).click();await check(p.getByRole('tablist',{name:'Chọn loại dữ liệu dán nhanh'}),'QuickPaste');
    await p.keyboard.press('Escape');await p.getByRole('tablist',{name:'Chọn loại dữ liệu dán nhanh'}).waitFor({state:'detached'});
    await p.getByRole('button',{name:'Nhập',exact:true}).click();await check(p.getByRole('tablist',{name:'Chế độ nhập hoặc xuất Excel'}),'Excel');
    await p.keyboard.press('Escape');await p.getByRole('tablist',{name:'Chế độ nhập hoặc xuất Excel'}).waitFor({state:'detached'});
    await p.goto(origin+'/purchase-orders',{waitUntil:'domcontentloaded'});
    await p.getByRole('button',{name:'Thư mục mới',exact:true}).click({timeout:30000});
    await p.locator('#po-folder-name').fill('QA Segments');
    await p.getByRole('button',{name:'Tạo thư mục',exact:true}).click();
    await p.getByText('Đã tạo thư mục QA Segments',{exact:true}).waitFor();
    await p.getByRole('button',{name:'Tạo đơn PO thủ công'}).click();
    const form=p.getByRole('dialog',{name:'Tạo đơn PO thủ công'});
    await form.getByRole('textbox',{name:'Số PO *'}).fill('990710');
    await form.getByRole('textbox',{name:'Nhà cung cấp *'}).fill('QA NCC');
    // Choose a non-due synthetic order so unrelated reminder HUDs do not
    // affect this segmented-control-specific gate. A due-order/camera
    // collision discovered by the earlier run has a separate regression.
    await form.getByRole('button',{name:'Chọn ngày giao dự kiến'}).click();
    const calendar=p.getByRole('dialog',{name:'Lịch chọn ngày'});
    await calendar.getByRole('button',{name:'Tháng sau'}).click();
    await calendar.getByRole('button',{name:'15',exact:true}).click();
    await calendar.waitFor({state:'detached'});
    await form.getByRole('textbox',{name:'Mã SKU dòng 1'}).fill('QA01');
    await form.getByRole('textbox',{name:'Tên mặt hàng dòng 1'}).fill('QA synthetic item');
    await form.getByRole('spinbutton',{name:'Số lượng dòng 1'}).fill('2');
    await form.getByRole('spinbutton',{name:'Đơn giá dòng 1'}).fill('5000');
    await form.getByRole('button',{name:'Tạo đơn PO',exact:true}).click();
    const detail=p.getByRole('dialog',{name:'Chi tiết đơn mua hàng 990710'});await detail.waitFor();
    await p.keyboard.press('Escape');await detail.waitFor({state:'detached'});
    const filterTrigger=p.locator('[data-po-filter-trigger="true"]:visible').first();
    await filterTrigger.click({timeout:30000});
    const sort=p.getByRole('radiogroup',{name:/Sắp xếp/});await check(sort,'PO column sort');
    await p.keyboard.press('Escape');await sort.waitFor({state:'detached'});
    await check(p.getByRole('tablist',{name:'Lọc trạng thái đơn mua hàng'}),'PO status');
    await check(p.getByRole('tablist',{name:'Chế độ hiển thị danh sách PO'}),'PO view');
    await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click();
    await p.getByRole('button',{name:'Chèn ảnh',exact:true}).click();await p.getByText('Chụp hình',{exact:true}).click();
    const camera=p.getByRole('dialog',{name:'Chụp hình chèn vào ghi chú'});await camera.waitFor();await p.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
    await check(camera.getByRole('tablist',{name:'Chế độ chụp'}),'Camera dark');
    const studio=camera.getByRole('region',{name:'Tùy chỉnh BuyoBooth'});
    await check(studio.getByRole('tablist',{name:'Loại chỉnh sửa'}),'BuyoBooth tabs');
    // Countdown includes an icon span before the actual indicator; a separate
    // explicit check validates color and selection without assuming pill order.
    const timer=studio.getByRole('group',{name:'Thời gian đếm ngược BuyoBooth'});
    const five=timer.getByRole('button',{name:'5 giây đếm ngược'});await five.scrollIntoViewIfNeeded();
    if(!touch){await five.hover();await p.waitForTimeout(300);assert.equal(await five.evaluate(e=>getComputedStyle(e).backgroundColor),transparent);}
    await five.click();assert.equal(await five.getAttribute('aria-pressed'),'true');
    await p.waitForTimeout(650);
    const timerGeometry=await timer.evaluate(g=>{
      const a=g.querySelector('button[aria-pressed=true]').getBoundingClientRect(),b=g.querySelector(':scope > div[aria-hidden=true]').getBoundingClientRect();
      return {delta:Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y),Math.abs(a.width-b.width),Math.abs(a.height-b.height)),
        colors:[...g.querySelectorAll(':scope > button')].map(e=>getComputedStyle(e).backgroundColor),h:a.height};
    });
    assert(timerGeometry.delta<=1.5&&timerGeometry.colors.every(v=>v===transparent),JSON.stringify(timerGeometry));if(touch)assert(timerGeometry.h>=43.9);
    console.log('PASS',theme,width,'BuyoBooth countdown');
    await camera.getByRole('button',{name:'Đèn màn hình (không phải flash)'}).click();
    await check(camera.getByRole('tablist',{name:'Chế độ chụp'}),'Camera physical-white');
    assert.deepEqual(errors,[]);
  }finally{await ctx.close();}
 }
}finally{await browser.close();}
