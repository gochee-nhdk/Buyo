// Browser-backed synthetic vault fault injection. Local Vite dev only.
// No real credentials or existing user data.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const origin=new URL(process.env.BUYO_URL||'http://127.0.0.1:4196/').origin;
assert(['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname));
const browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage'],...(process.env.CHROMIUM_EXECUTABLE_PATH?{executablePath:process.env.CHROMIUM_EXECUTABLE_PATH}:{})});
async function blank(context){
 const page=await context.newPage();
 await page.route('**/*',r=>{
  if(r.request().url()===origin+'/__qa_vault_blank')return r.fulfill({contentType:'text/html',body:'<!doctype html><title>Isolated vault QA</title>'});
  return r.request().url().startsWith(origin+'/')?r.continue():r.abort();
 });
 await page.goto(origin+'/__qa_vault_blank');
 return page;
}
try{
 const c=await browser.newContext({serviceWorkers:'block'}),page=await blank(c);
 try{
  const result=await page.evaluate(async()=>{
   const v=await import('/src/services/localSecretVault.ts');
   const k=await import('/src/services/storage/vaultKeyStore.ts');
   await v.initVault({isLockEnabled:false});
   const cipher=await v.sealSecret('synthetic vault fault fixture');
   localStorage.setItem('fm_user_preferred_reminder_email',cipher);
   const original=await k.getVaultKeyRecord(k.VAULT_KEY_SLOTS.MASTER_KEY);
   v.__resetVaultMemoryForTests();
   const realGet=IDBObjectStore.prototype.get;
   IDBObjectStore.prototype.get=function(slot){
    if(this.name==='keys'&&slot===k.VAULT_KEY_SLOTS.MASTER_KEY)throw new DOMException('Synthetic master-key read error','UnknownError');
    return realGet.call(this,slot);
   };
   let rejected=false;
   try{await v.initVault({isLockEnabled:false});}catch{rejected=true;}finally{IDBObjectStore.prototype.get=realGet;}
   const remainedLocked=!v.isVaultUnlocked();
   v.__resetVaultMemoryForTests();
   await v.initVault({isLockEnabled:false});
   const preserved=await v.unsealSecret(cipher).then(x=>x==='synthetic vault fault fixture',()=>false);
   // Restore the originally captured handle only in this disposable fixture
   // so a failing baseline test can't contaminate the follow-on test.
   await k.putVaultKeyRecord(k.VAULT_KEY_SLOTS.MASTER_KEY,original);
   v.__resetVaultMemoryForTests();
   return {rejected,remainedLocked,preserved};
  });
  console.log('Transient vault read fault',result);
  assert.deepEqual(result,{rejected:true,remainedLocked:true,preserved:true});
  const absent=await page.evaluate(async()=>{
   const v=await import('/src/services/localSecretVault.ts');
   const k=await import('/src/services/storage/vaultKeyStore.ts');
   const old=await k.getVaultKeyRecord(k.VAULT_KEY_SLOTS.MASTER_KEY);
   await k.deleteVaultKeyRecord(k.VAULT_KEY_SLOTS.MASTER_KEY);
   v.__resetVaultMemoryForTests();
   let rejected=false;
   try{await v.initVault({isLockEnabled:false});}catch{rejected=true;}
   const noReplacement=(await k.getVaultKeyRecord(k.VAULT_KEY_SLOTS.MASTER_KEY))===null;
   await k.putVaultKeyRecord(k.VAULT_KEY_SLOTS.MASTER_KEY,old);
   v.__resetVaultMemoryForTests();await v.initVault({isLockEnabled:false});
   return {rejected,noReplacement,preserved:await v.unsealSecret(localStorage.getItem('fm_user_preferred_reminder_email'))==='synthetic vault fault fixture'};
  });
  assert.deepEqual(absent,{rejected:true,noReplacement:true,preserved:true});
  console.log('PASS absent master key with ciphertext refuses replacement',absent);
  const epoch=await page.evaluate(async()=>{
   const v=await import('/src/services/localSecretVault.ts');
   v.__resetVaultMemoryForTests();
   const pending=v.initVault({isLockEnabled:false});
   v.lockVault();
   await pending.catch(()=>false);
   return {locked:!v.isVaultUnlocked()};
  });
  assert.deepEqual(epoch,{locked:true});console.log('PASS vault lock invalidates pending initialization');
 }finally{await c.close();}
 const two=await browser.newContext({serviceWorkers:'block'});
 try{
  // Exercise the atomic IDB first-key path even without navigator.locks.
  await two.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined,configurable:true}));
  const [a,b]=await Promise.all([blank(two),blank(two)]);
  const start=page=>page.evaluate(async()=>{
   const v=await import('/src/services/localSecretVault.ts');
   await v.initVault({isLockEnabled:false});
   return v.sealSecret('synthetic shared key');
  });
  const [ca,cb]=await Promise.all([start(a),start(b)]);
  for(const [page,cipher] of [[a,cb],[b,ca]]){
   const same=await page.evaluate(async raw=>{
    const v=await import('/src/services/localSecretVault.ts');return v.unsealSecret(raw).then(x=>x==='synthetic shared key',()=>false);
   },cipher);
   assert.equal(same,true,'Both first-start tabs must share one persisted master key');
  }
  console.log('PASS simultaneous first startup with no Web Locks');
 }finally{await two.close();}
 const rotation=await browser.newContext({serviceWorkers:'block'}),rpage=await blank(rotation);
 try{
  const result=await rpage.evaluate(async()=>{
   const v=await import('/src/services/localSecretVault.ts');
   const keys=await import('/src/services/storage/vaultKeyStore.ts');
   const db=await import('/src/services/storage/indexedDb.ts');
   await v.initVault({isLockEnabled:false});
   const cipher=await v.sealSecret('synthetic rotational note PIN hash');
   const reminder=await v.sealSecret('synthetic reminder setting');
   localStorage.setItem('fm_user_preferred_reminder_email',reminder);
   await db.idbPut(db.STORES.NOTES,{id:'qa-rotation',title:'Synthetic rotation',content:'<p>Keep</p>',password:cipher,isLocked:true});
   const put=IDBObjectStore.prototype.put;
   let fault=0;
   IDBObjectStore.prototype.put=function(value,...args){
    if(this.name==='notes'&&value?.id==='qa-rotation'&&value.password!==cipher&&fault++===0)throw new DOMException('Synthetic storage rejection during key rotation','QuotaExceededError');
    return put.call(this,value,...args);
   };
   let rejected=false;
   try{await v.enablePinVaultProtection('784512','pin',100000);}catch{rejected=true;}finally{IDBObjectStore.prototype.put=put;}
   const row=await db.idbGetById(db.STORES.NOTES,'qa-rotation');
   const notePreserved=await v.unsealSecret(row.password).then(x=>x==='synthetic rotational note PIN hash',()=>false);
   const settingPreserved=await v.unsealSecret(localStorage.getItem('fm_user_preferred_reminder_email')).then(x=>x==='synthetic reminder setting',()=>false);
   const originalKeyExists=Boolean(await keys.getVaultKeyRecord(keys.VAULT_KEY_SLOTS.MASTER_KEY));
   return {rejected,notePreserved,settingPreserved,originalKeyExists};
  });
  console.log('Rotation write fault',result);
  assert.deepEqual(result,{rejected:true,notePreserved:true,settingPreserved:true,originalKeyExists:true});
  const interrupted=await rpage.evaluate(async()=>{
   const v=await import('/src/services/localSecretVault.ts');
   const keys=await import('/src/services/storage/vaultKeyStore.ts');
   const db=await import('/src/services/storage/indexedDb.ts');
   const {resolveSnapshotDbName}=await import('/src/services/storage/dbMigration.ts');
   const oldKey=await keys.getVaultKeyRecord(keys.VAULT_KEY_SLOTS.MASTER_KEY);
   const newKey=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
   const sealWith=async(key,plain)=>{
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const enc=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(plain)));
    const bytes=new Uint8Array(iv.length+enc.length);bytes.set(iv);bytes.set(enc,iv.length);
    return 'fmv2:'+btoa(String.fromCharCode(...bytes));
   };
   await keys.putVaultKeyRecord(keys.VAULT_KEY_SLOTS.ROTATION_PENDING,{version:1,id:'qa-interrupted',oldKey,newKey});
   const note=await db.idbGetById(db.STORES.NOTES,'qa-rotation');
   await db.idbPut(db.STORES.NOTES,{...note,password:await sealWith(newKey,'synthetic rotational note PIN hash')});
   const snap=await new Promise((resolve,reject)=>{const req=indexedDB.open(resolveSnapshotDbName(),1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('snapshots'))req.result.createObjectStore('snapshots',{keyPath:'id'});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
   const payload=await sealWith(newKey,'synthetic snapshot');
   await new Promise((resolve,reject)=>{const tx=snap.transaction('snapshots','readwrite');tx.objectStore('snapshots').put({id:'qa-snapshot',payload});tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});
   snap.close();
   v.__resetVaultMemoryForTests();
   await v.initVault({isLockEnabled:false});
   const restored=await db.idbGetById(db.STORES.NOTES,'qa-rotation');
   const recoveredNote=(await v.unsealSecret(restored.password))==='synthetic rotational note PIN hash';
   const restoredSetting=(await v.unsealSecret(localStorage.getItem('fm_user_preferred_reminder_email')))==='synthetic reminder setting';
   const journalGone=await keys.getVaultKeyRecord(keys.VAULT_KEY_SLOTS.ROTATION_PENDING)===null;
   const readSnapshot=async()=>{const snapDb=await new Promise((resolve,reject)=>{const req=indexedDB.open(resolveSnapshotDbName(),1);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});try{return await new Promise((resolve,reject)=>{const req=snapDb.transaction('snapshots').objectStore('snapshots').get('qa-snapshot');req.onsuccess=()=>resolve(req.result.payload);req.onerror=()=>reject(req.error);});}finally{snapDb.close();}};
   const snapshotPreserved=(await v.unsealSecret(await readSnapshot()))==='synthetic snapshot';
   await v.enablePinVaultProtection('784512','pin',100000);
   const rawRemoved=await keys.getVaultKeyRecord(keys.VAULT_KEY_SLOTS.MASTER_KEY)===null;
   const committedJournalGone=await keys.getVaultKeyRecord(keys.VAULT_KEY_SLOTS.ROTATION_PENDING)===null;
   v.lockVault();
   const locked=!v.isVaultUnlocked();
   const unlocked=await v.unlockVaultWithSecret('784512');
   const rowAfter=await db.idbGetById(db.STORES.NOTES,'qa-rotation');
   const afterSuccess=(await v.unsealSecret(rowAfter.password))==='synthetic rotational note PIN hash'&&(await v.unsealSecret(await readSnapshot()))==='synthetic snapshot';
   return {recoveredNote,restoredSetting,journalGone,snapshotPreserved,rawRemoved,committedJournalGone,locked,unlocked,afterSuccess};
  });
  console.log('Interrupted rotation recovery and successful lock',interrupted);
  assert(Object.values(interrupted).every(Boolean));
  // Disable the test PIN, then a second real tab holds a shared active lease.
  await rpage.evaluate(async()=>{const v=await import('/src/services/localSecretVault.ts');await v.disablePinVaultProtection('784512');});
  const peer=await blank(rotation);
  await peer.evaluate(async()=>{const v=await import('/src/services/localSecretVault.ts');await v.initVault({isLockEnabled:false});});
  const denied=await rpage.evaluate(async()=>{
   const v=await import('/src/services/localSecretVault.ts');
   try{await v.enablePinVaultProtection('784512','pin',100000);return false;}catch{return true;}
  });
  assert(denied,'Another unlocked tab must block key conversion');
  await peer.close();
  // Closing a document and releasing its browser lock are asynchronous.
  await rpage.waitForFunction(async()=>{const state=await navigator.locks.query();return state.held.filter(x=>x.name==='buyo_vault_active_session_v1').length===1;},{},{timeout:10000});
  const noPeer=await rpage.evaluate(async()=>{const v=await import('/src/services/localSecretVault.ts');await v.enablePinVaultProtection('784512','pin',100000);return true;});
  assert(noPeer);console.log('PASS active second tab blocks rotation; retry after closing succeeds');
  // The journal commit intentionally did not set UI metadata in this fixture.
  // A real startup must still expose the lock screen for a wrapped master key.
  await rpage.goto(origin+'/',{waitUntil:'domcontentloaded'});
  await rpage.getByText('Buyo Đã Khóa',{exact:true}).waitFor({timeout:30000});
  await rpage.evaluate(()=>{
   const original=IDBObjectStore.prototype.get;
   window.qaOriginalKeyRead=original;
   IDBObjectStore.prototype.get=function(slot){
    if(this.name==='keys'&&slot==='wrapped_master_key')throw new DOMException('Synthetic key store unavailable','UnknownError');
    return original.call(this,slot);
   };
  });
  const pin=rpage.getByLabel('Nhập mã PIN 6 số',{exact:true});
  await pin.fill('784512');
  await rpage.getByText('Chưa đọc được kho mã hóa. Dữ liệu được giữ nguyên. Vui lòng thử lại.',{exact:true}).waitFor({timeout:15000});
  const attempts=await rpage.evaluate(async()=>(await import('/src/stores/security-store.ts')).useSecurityStore.getState().failedAttempts);
  assert.equal(attempts,0,'Storage error is not an incorrect credential');
  await rpage.evaluate(()=>{IDBObjectStore.prototype.get=window.qaOriginalKeyRead;});
  await pin.fill('784512');
  await rpage.getByText('Buyo Đã Khóa',{exact:true}).waitFor({state:'hidden',timeout:30000});
  console.log('PASS wrapped-only startup is locked; transient unlock read error is recoverable without failed PIN count');

 }finally{await rotation.close();}
}finally{await browser.close();}
