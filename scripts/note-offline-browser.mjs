// Built local PWA with isolated synthetic data. No proxy, real user data or external integrations.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createHash, X509Certificate } from 'node:crypto';
import { createServer } from 'node:https';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// The production SW updater is HTTPS-only by design. Reproduce that real
// entry point with an ephemeral loopback TLS origin (no system trust changes).
const tlsDir = await mkdtemp(path.join(tmpdir(),'buyo-pwa-'));
const certPath = path.join(tlsDir,'cert.pem'), keyPath = path.join(tlsDir,'key.pem');
execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',keyPath,'-out',certPath,'-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1'],{stdio:'ignore'});
const cert=await readFile(certPath),key=await readFile(keyPath);
const spki=createHash('sha256').update(new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})).digest('base64');
const dist=path.resolve(import.meta.dirname,'../client/dist');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2','.wasm':'application/wasm'};
const server=createServer({cert,key},async(req,res)=>{
  const pathname=new URL(req.url,'https://127.0.0.1').pathname;
  const file=path.resolve(dist,'.'+(pathname==='/'?'/index.html':pathname));
  if(!file.startsWith(dist+path.sep)){res.writeHead(404).end();return;}
  try{const bytes=await readFile(file);res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'}).end(bytes);}
  catch{if(!path.extname(pathname)){res.writeHead(200,{'Content-Type':'text/html'}).end(await readFile(path.join(dist,'index.html')));}else res.writeHead(404).end();}
});
server.listen(0,'127.0.0.1');await once(server,'listening');
const origin=`https://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser=await chromium.launch({headless:true,...(process.env.BUYO_CHROMIUM_EXECUTABLE?{executablePath:process.env.BUYO_CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox','--disable-dev-shm-usage',`--ignore-certificate-errors-spki-list=${spki}`]});
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:1,serviceWorkers:'allow'});
  try{
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await context.route('**/*',r=>{
      const u=r.request().url();
      return (u.startsWith(origin+'/')&&!u.startsWith(origin+'/api/'))||/^(data:|blob:)/.test(u)?r.continue():r.abort();
    });
    const toggle=page.getByRole('button',{name:'Mở hoặc đóng Ghi chú'});
    const title=page.getByPlaceholder('Tiêu đề ghi chú...');
    const editor=page.locator('[contenteditable=true]').first();
    async function open(){await toggle.click({timeout:30000});await editor.waitFor();}
    async function save(label,body){
      await title.fill(label);
      await editor.fill(body);
      await page.getByText('Đã lưu',{exact:true}).waitFor({timeout:20000});
    }
    async function reloadWithSaved(label,body){
      await page.reload({waitUntil:'domcontentloaded'});
      await open();
      await page.waitForFunction(({label,body})=>document.querySelector('[contenteditable=true]')?.innerText===body&&document.querySelector('input[placeholder="Tiêu đề ghi chú..."]')?.value===label,{label,body},{timeout:20000});
      assert.equal(await title.inputValue(),label);
    }
    await page.goto(origin+'/',{waitUntil:'domcontentloaded'});
    await toggle.waitFor({timeout:30000});
    await page.evaluate(async()=>{await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('SW did not become ready')),45000))]);});
    await page.waitForFunction(()=>!!navigator.serviceWorker.controller,{},{timeout:30000});
    assert(await page.evaluate(async()=>{const build=document.querySelector('meta[name=fm-build-id]')?.content;return /^[0-9a-f]{12}$/.test(build||'')&&(await caches.keys()).includes('buyo-shell-'+build);}));
    await open();
    await save('QA offline','Nội dung QA trước khi mất mạng');
    await reloadWithSaved('QA offline','Nội dung QA trước khi mất mạng');
    await context.setOffline(true);
    await reloadWithSaved('QA offline','Nội dung QA trước khi mất mạng');
    await save('QA offline sửa','Nội dung đã sửa khi ngoại tuyến');
    await reloadWithSaved('QA offline sửa','Nội dung đã sửa khi ngoại tuyến');
    await context.setOffline(false);
    await reloadWithSaved('QA offline sửa','Nội dung đã sửa khi ngoại tuyến');
    assert.deepEqual(errors,[]);
    console.log('PASS PWA shell and exact title/body persistence across offline reload, offline edit, reconnect');
  }finally{await context.close();}
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));await rm(tlsDir,{recursive:true,force:true});}
