#!/usr/bin/env node
// Real local browser regression for specific WCAG/HIG failures; not full WCAG certification.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196').origin
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname),'Loopback only')
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),args:['--no-sandbox','--disable-dev-shm-usage']})
const luminance=rgb=>rgb.slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0)
const contrast=({fg,bg})=>{const a=luminance(fg),b=luminance(bg);return(Math.max(a,b)+.05)/(Math.min(a,b)+.05)}
const checkContrast=async(locator,background)=>{
 const colors=await locator.evaluate((e,b)=>{const style=getComputedStyle(e);const ctx=document.createElement('canvas').getContext('2d');const parse=v=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=v;ctx.fillRect(0,0,1,1);return Array.from(ctx.getImageData(0,0,1,1).data)};return{fg:parse(style.color),bg:parse(b?getComputedStyle(e.closest('[role=tablist]').querySelector(b)).backgroundColor:style.backgroundColor)}},background)
 assert.equal(colors.bg[3],255,'solid background required')
 assert.equal(colors.fg[3],255,'solid text required')
 const ratio=contrast(colors)
 assert(ratio>=4.5,'WCAG 1.4.3 text contrast '+ratio.toFixed(3)+' '+JSON.stringify(colors))
 return ratio
}
async function hit(locator,label,min=0){
 const geo=await locator.evaluate(e=>{const r=e.getBoundingClientRect();const p=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {x:r.x,y:r.y,w:r.width,h:r.height,hit:p===e||e.contains(p),inside:r.x>=-1&&r.right<=innerWidth+1&&r.y>=-1&&r.bottom<=innerHeight+1}})
 assert(geo.hit&&geo.inside&&geo.w>=min-1&&geo.h>=min-1,label+' '+JSON.stringify(geo))
}
try {
 for(const width of [320,390,1280]){
 for(const theme of ['light','dark']){
 const touch=width<600,context=await browser.newContext({viewport:{width,height:width===320?640:844},isMobile:touch,hasTouch:touch,serviceWorkers:'block'})
 const p=await context.newPage(), errors=[];p.on('pageerror',e=>errors.push(e.message))
 await p.route('**/*',r=>r.request().url().startsWith(origin+'/')||/^(data:|blob:)/.test(r.request().url())?r.continue():r.abort())
 await p.addInitScript(theme=>localStorage.setItem('fm-ui-preferences',JSON.stringify({state:{theme,lowPowerMode:false,lowPowerModeUserSet:true,respectSystemReducedMotion:false},version:0})),theme)
 try{
 await p.goto(origin+'/');await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).waitFor({timeout:30000})
 if(touch){
 const todo=p.getByTitle('Mở danh sách To-do trong Ghi chú nhanh',{exact:true});await hit(todo,'quick Todo chip',44)
 const task=p.getByRole('textbox',{name:'Thêm nhanh việc cần làm'});await task.fill('QA task');await hit(task,'quick todo input',44);await hit(p.getByRole('button',{name:'Thêm việc',exact:true}),'quick todo submit',44)
 await task.fill('')
 await hit(p.getByRole('textbox',{name:'Tìm nhanh tài khoản'}),'workspace account search',44)
 }
 await p.getByRole('button',{name:'Thêm Tài khoản',exact:true}).first().click();const drawer=p.getByRole('dialog');await drawer.waitFor();await p.waitForTimeout(450)
 const submit=drawer.getByRole('button',{name:'Thêm tài khoản',exact:true})
 const normal=await checkContrast(submit)
 if(!touch){await submit.hover();await p.waitForTimeout(250);await checkContrast(submit)}
 if(touch){const reveal=drawer.getByRole('button',{name:'Hiện mật khẩu'});await hit(reveal,'password visibility',44);await reveal.click();assert.equal(await drawer.locator('#account-password').getAttribute('type'),'text');await drawer.getByRole('button',{name:'Ẩn mật khẩu'}).click()}
 await p.keyboard.press('Escape');await drawer.waitFor({state:'detached'})
 await p.getByRole('button',{name:'Mở hoặc đóng Ghi chú'}).click();const note=p.getByRole('region',{name:'Cửa sổ ghi chú nhanh'});await note.waitFor();await p.waitForTimeout(450)
 const mode=note.getByRole('tablist',{name:'Chế độ ghi chú'});const active=mode.getByRole('tab',{name:'Ghi chú'});const modeContrast=await checkContrast(active,'[aria-hidden=true]')
 for(const scale of touch?[16,32]:[16,32]){
 await p.evaluate(s=>document.documentElement.style.fontSize=s+'px',scale);await p.waitForTimeout(350)
 const labels=await mode.evaluate(e=>[...e.querySelectorAll('[role=tab]')].map(b=>{const r=b.getBoundingClientRect(),s=b.querySelector('span'),sr=s?.getBoundingClientRect();return {label:b.textContent,inside:!!sr&&sr.x>=r.x-1&&sr.right<=r.right+1&&sr.top>=r.top-1&&sr.bottom<=r.bottom+1,scroll:b.scrollWidth<=b.clientWidth+1}}))
 assert(labels.every(s=>s.inside&&s.scroll),'mode title overflows: '+JSON.stringify(labels))
 const editor=note.getByRole('textbox',{name:'Nội dung ghi chú'});await editor.scrollIntoViewIfNeeded();const editorGeo=await editor.evaluate(e=>({font:parseFloat(getComputedStyle(e).fontSize),height:e.getBoundingClientRect().height}));assert(editorGeo.font>=(scale===32?(touch?32:29):(touch?16:14.5)),'editor text scaling '+JSON.stringify(editorGeo));assert(editorGeo.height>=32,'editor not usable '+JSON.stringify(editorGeo));
 assert.equal(await note.getByRole('textbox',{name:'Tiêu đề ghi chú'}).count(),1);
 const ph=await editor.evaluate(e=>{const p=e.previousElementSibling;const r=p.getBoundingClientRect(),owner=e.parentElement.getBoundingClientRect();return r.bottom<=owner.bottom+1});assert(ph,'placeholder may not overlap dock')
 for(const tab of ['Ghi chú','To-do'])await hit(mode.getByRole('tab',{name:tab}),tab,touch?44:0)
 if(touch){
 const dock=note.locator('[data-note-dock]');for(const name of ['Chèn ảnh','Nhập giọng nói','Đính kèm file','Mẫu ghi chú và To-do','Sao chép tin nhắn chuẩn Zalo','Sao chép nội dung','Xóa ghi chú']){const action=dock.getByRole('button',{name,exact:true});await action.scrollIntoViewIfNeeded();await hit(action,name,44)}
 await dock.getByRole('button',{name:'Chèn ảnh',exact:true}).click();const capture=note.getByRole('button',{name:'Chụp hình',exact:true});await capture.waitFor();await hit(capture,'camera action');await dock.getByRole('button',{name:'Chèn ảnh',exact:true}).click();await capture.waitFor({state:'detached'})
 }
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width)
 if(process.env.BUYO_A11Y_SCREENSHOTS)await p.screenshot({path:process.env.BUYO_A11Y_SCREENSHOTS+'/note-'+width+'-'+theme+'-'+scale+'.png'})
 }
 await p.evaluate(()=>document.documentElement.style.removeProperty('font-size'))
 await mode.getByRole('tab',{name:'Ghi chú'}).focus();await p.keyboard.press('ArrowRight');await mode.getByRole('tab',{name:'To-do'}).waitFor();await p.waitForFunction(()=>document.querySelector('[role=tablist][aria-label="Chế độ ghi chú"] [data-tab-id=checklist]')?.getAttribute('aria-selected')==='true');assert.equal(await mode.getByRole('tab',{name:'To-do'}).evaluate(e=>document.activeElement===e),true)
 await p.goto(origin+'/settings');const tabs=p.getByRole('tablist',{name:'Cài đặt hệ thống'});await tabs.waitFor()
 for(const [i,name] of ['Sao lưu','Doanh nghiệp','Bảo mật','Gửi mail','API Key','Giao diện'].entries()){
 const tab=tabs.getByRole('tab',{name,exact:true});if(!i)await tab.focus();else await p.keyboard.press('ArrowRight');await p.waitForTimeout(400);assert.equal(await tab.getAttribute('aria-selected'),'true');assert.equal(await tab.evaluate(e=>document.activeElement===e),true);await hit(tab,'settings tab '+name,touch?44:0)
 }
 assert.deepEqual(errors,[])
 console.log('PASS',width,theme,'primary contrast',normal.toFixed(3),'mode contrast',modeContrast.toFixed(3),'normal/200% note title, touch dock, keyboard settings')
 }finally{await context.close()}
 }
 }
}finally{await browser.close()}
