import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Isolated loopback only');
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']});
const results=[];
try {for(const viewport of [{width:1280,height:800},{width:390,height:844}]) {
 const context=await browser.newContext({viewport,hasTouch:viewport.width<600,isMobile:viewport.width<600,serviceWorkers:'block',reducedMotion:'no-preference'});
 await context.route('**/*',r=>r.request().url().startsWith(origin+'/')&&!r.request().url().includes('/api/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort());
 const p=await context.newPage();p.setDefaultTimeout(30000);const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.addInitScript(()=>localStorage.setItem('fm-ui-preferences',JSON.stringify({state:{theme:'light',lowPowerMode:false,lowPowerModeUserSet:true,respectSystemReducedMotion:false},version:0})));
 try {
 await p.goto(origin+'/purchase-orders',{waitUntil:'domcontentloaded'});
 const create=p.getByRole('button',{name:'Tạo đơn PO thủ công'});await create.click();
 const form=p.getByRole('dialog',{name:'Tạo đơn PO thủ công'});await form.waitFor();
 await form.getByRole('textbox',{name:'Số PO *'}).fill('990731');await form.getByRole('textbox',{name:'Nhà cung cấp *'}).fill('QA dialog handoff');
 await form.getByRole('textbox',{name:'Mã SKU dòng 1'}).fill('QA');await form.getByRole('textbox',{name:'Tên mặt hàng dòng 1'}).fill('Synthetic');await form.getByRole('spinbutton',{name:'Số lượng dòng 1'}).fill('4');await form.getByRole('spinbutton',{name:'Đơn giá dòng 1'}).fill('25000');
 // Calendar can open, focus must enter it; escape returns to trigger without closing form.
 const date=form.getByRole('button',{name:'Chọn ngày giao dự kiến'});await date.click();const calendar=p.getByRole('dialog',{name:'Lịch chọn ngày'});await calendar.waitFor();await p.waitForTimeout(350);
 const calendarFocus=await calendar.evaluate(e=>e.contains(document.activeElement));
 const calendarEscapes=[];for(const key of ['Tab','Shift+Tab','Tab','Tab','Shift+Tab']){await p.keyboard.press(key);if(!await calendar.evaluate(e=>e.contains(document.activeElement)))calendarEscapes.push(key)}
 await p.keyboard.press('Escape');await calendar.waitFor({state:'detached'});
 const restoredDate=await date.evaluate(e=>document.activeElement===e);
 // Reopen by keyboard, verify the new portal receives focus too.
 await date.press('Enter');await calendar.waitFor();await p.waitForTimeout(350);const keyboardOpen=await calendar.evaluate(e=>e.contains(document.activeElement));await p.keyboard.press('Escape');await calendar.waitFor({state:'detached'});
 await form.getByRole('button',{name:'Tạo đơn PO',exact:true}).click();
 const detail=p.getByRole('dialog',{name:'Chi tiết đơn mua hàng 990731'});await detail.waitFor();await form.waitFor({state:'detached'});await p.waitForTimeout(500);
 const focus=await detail.evaluate(e=>({inside:e.contains(document.activeElement),active:document.activeElement?.outerHTML.slice(0,220)}));
 // Actual Tab and Shift+Tab should stay in highest dialog.
 const escaped=[];for(const key of ['Tab','Shift+Tab','Tab','Tab','Shift+Tab']){await p.keyboard.press(key);if(!await detail.evaluate(e=>e.contains(document.activeElement)))escaped.push(key)}
 await p.keyboard.press('Escape');await detail.waitFor({state:'detached'});
 const result={viewport,calendarFocus,calendarEscapes,restoredDate,keyboardOpen,handoff:focus,escaped,errors};results.push(result);console.log(JSON.stringify(result));
 }finally {await context.close()}
}}
finally {await browser.close()}
assert(results.every(r=>r.calendarFocus&&!r.calendarEscapes.length&&r.restoredDate&&r.keyboardOpen&&r.handoff.inside&&!r.escaped.length&&!r.errors.length),'Dialog focus/keyboard ownership must remain within topmost open dialog');
