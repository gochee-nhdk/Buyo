import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196/').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname));
const browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const context=await browser.newContext({serviceWorkers:'block'});
const p=await context.newPage();
await p.route('**/*',r=>r.request().url()===origin+'/__qa_vault_blank'?r.fulfill({contentType:'text/html',body:'<!doctype html><title>QA</title>'}):r.request().url().startsWith(origin+'/')?r.continue():r.abort());
try{
await p.goto(origin+'/__qa_vault_blank');
const source=await p.evaluate(async()=>{
const v=await import('/src/services/localSecretVault.ts');
const {useSecurityStore:s}=await import('/src/stores/security-store.ts');
await v.initVault({isLockEnabled:false});
localStorage.setItem('fm_user_preferred_reminder_email',await v.sealSecret('synthetic protected data'));
await s.getState().setPin('123456','pin');
{
const old=JSON.parse(localStorage.getItem('fm_local_security_v1')).state;
const changed=await v.changePinVaultProtection('123456','qa passphrase 2027','passphrase');
return {old:old.lockMode,changed,actual:await v.getWrappedCredentialMode()};
}
});
console.log('Commit completed while old UI metadata remains',source);
assert.deepEqual(source,{old:'pin',changed:true,actual:'passphrase'});
await p.goto(origin+'/',{waitUntil:'domcontentloaded'});
await p.getByText('Buyo Đã Khóa',{exact:true}).waitFor({timeout:30000});
await p.waitForFunction(async()=>{const {useSecurityStore:s}=await import('/src/stores/security-store.ts');return s.getState().lockMode==='passphrase'&&!document.querySelector('#local-lock-screen-pin-input[inputmode=numeric]');},{},{timeout:15000});
const state=await p.evaluate(async()=>{const {useSecurityStore:s}=await import('/src/stores/security-store.ts');return {mode:s.getState().lockMode,hasPinInput:!!document.querySelector('#local-lock-screen-pin-input[inputmode=numeric]')};});
console.log('Startup mode',state);assert.deepEqual(state,{mode:'passphrase',hasPinInput:false});
const password=p.locator('input[type=password]:visible');await password.fill('qa passphrase 2027');
await p.getByRole('button',{name:'Mở khóa',exact:true}).click();
await p.getByText('Buyo Đã Khóa',{exact:true}).waitFor({state:'hidden',timeout:30000});
const data=await p.evaluate(async()=>{const v=await import('/src/services/localSecretVault.ts');return v.unsealSecret(localStorage.getItem('fm_user_preferred_reminder_email'));});
assert.equal(data,'synthetic protected data');console.log('PASS interrupted PIN → passphrase change, new password and old encrypted data');
const reversed=await p.evaluate(async()=>{
 const v=await import('/src/services/localSecretVault.ts');
 const {useSecurityStore:s}=await import('/src/stores/security-store.ts');
 const changed=await v.changePinVaultProtection('qa passphrase 2027','654321','pin');
 return {changed,ui:s.getState().lockMode,actual:await v.getWrappedCredentialMode()};
});
assert.deepEqual(reversed,{changed:true,ui:'passphrase',actual:'pin'});
await p.reload({waitUntil:'domcontentloaded'});
await p.getByLabel('Nhập mã PIN 6 số',{exact:true}).fill('654321',{timeout:30000});
await p.getByText('Buyo Đã Khóa',{exact:true}).waitFor({state:'hidden',timeout:30000});
assert.equal(await p.evaluate(async()=>{const v=await import('/src/services/localSecretVault.ts');return v.unsealSecret(localStorage.getItem('fm_user_preferred_reminder_email'));}),'synthetic protected data');
console.log('PASS interrupted passphrase → PIN change and original ciphertext');

}finally{await browser.close();}
