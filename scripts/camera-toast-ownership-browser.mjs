#!/usr/bin/env node
// Real due-order notification, no paid email or desktop delivery.
// The camera must remain hittable, and the deferred action must survive.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
try{
 for(const [width,height,touch] of [[1280,800,false],[390,844,true]]){
  const context=await browser.newContext({viewport:{width,height},hasTouch:touch,isMobile:touch,serviceWorkers:'block',permissions:['camera']});
  await context.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
  await context.addInitScript(()=>{localStorage.setItem('fm_po_reminder_settings_v1',JSON.stringify({enabled:false,notifyDMinus1:false,notifyOnDeliveryDay:true,notifyOverdueDigest:false,notifyHour:0,notifyMinute:0,notifyDesktop:false,notifyEmail:false}));});
  const p=await context.newPage(),errors=[];p.on('pageerror',e=>errors.push(e.message));
  try{
    await p.goto(origin+'/purchase-orders',{waitUntil:'domcontentloaded'});
    await p.getByRole('button',{name:'Thư mục mới',exact:true}).click({timeout:30000});
    await p.locator('#po-folder-name').fill('QA Toast gate');await p.getByRole('button',{name:'Tạo thư mục',exact:true}).click();
    await p.getByText('Đã tạo thư mục QA Toast gate',{exact:true}).waitFor();
    await p.getByRole('button',{name:'Tạo đơn PO thủ công'}).click();
    const form=p.getByRole('dialog',{name:'Tạo đơn PO thủ công'});
    await form.getByRole('textbox',{name:'Số PO *'}).fill('990711');
    await form.getByRole('textbox',{name:'Nhà cung cấp *'}).fill('QA due vendor');
    await form.getByRole('textbox',{name:'Mã SKU dòng 1'}).fill('QA01');
    await form.getByRole('textbox',{name:'Tên mặt hàng dòng 1'}).fill('QA item');
    await form.getByRole('spinbutton',{name:'Số lượng dòng 1'}).fill('2');
    await form.getByRole('spinbutton',{name:'Đơn giá dòng 1'}).fill('5000');
    await form.getByRole('button',{name:'Tạo đơn PO',exact:true}).click();
    const detail=p.getByRole('dialog',{name:'Chi tiết đơn mua hàng 990711'});await detail.waitFor();
    await p.keyboard.press('Escape');await detail.waitFor({state:'detached'});
    const hud=p.locator('[data-rht-toaster]');
    const reminder=hud.locator('[data-toast-interactive="true"]').filter({hasText:'Đến ngày giao hàng PO'});
    const enableDueReminder=()=>p.evaluate(()=>{
      const key='fm_po_reminder_settings_v1';const settings=JSON.parse(localStorage.getItem(key));settings.enabled=true;localStorage.setItem(key,JSON.stringify(settings));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    // Desktop: preserve a reminder already on-screen. Mobile: a reminder
    // created while the camera owns the viewport is queued invisibly.
    if(!touch){await enableDueReminder();await reminder.waitFor({state:'visible',timeout:45000});}
    await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click();
    await p.getByRole('button',{name:'Chèn ảnh',exact:true}).click();
    await p.getByText('Chụp hình',{exact:true}).click();
    const camera=p.getByRole('dialog',{name:'Chụp hình chèn vào ghi chú'});await camera.waitFor();
    await p.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
    await p.waitForFunction(()=>document.querySelector('[data-rht-toaster]')?.getAttribute('data-toast-exclusive')==='true');
    if(touch)await enableDueReminder();
    await reminder.waitFor({state:'attached',timeout:45000});
    assert.equal(await hud.evaluate(e=>getComputedStyle(e).visibility),'hidden');
    assert.equal(await hud.getAttribute('inert'),'');
    assert.equal(await reminder.evaluate(e=>getComputedStyle(e).pointerEvents),'none');
    const booth=camera.getByRole('tab',{name:'BuyoBooth',exact:true});await booth.click();
    assert.equal(await booth.getAttribute('aria-selected'),'true');
    await p.waitForTimeout(15500); // exceed real PO reminder duration (14s)
    assert.equal(await reminder.count(),1,'deferred reminder was lost');
    await camera.getByRole('tab',{name:'Camera',exact:true}).click();
    await camera.getByRole('button',{name:'Đóng camera'}).click();await camera.waitFor({state:'detached'});
    await reminder.waitFor({state:'visible',timeout:10000});
    assert.equal(await hud.getAttribute('data-toast-exclusive'),'false');
    assert.equal(await reminder.evaluate(e=>getComputedStyle(e).pointerEvents),'auto');
    await reminder.getByRole('button',{name:'Kiểm tra',exact:true}).click();
    await detail.waitFor({timeout:10000});
    assert.deepEqual(errors,[]);
    console.log('PASS',width,'actual due reminder deferred through camera; 15.5s retention; mode switch and original action');
  }finally{await context.close();}
 }
}finally{await browser.close();}
