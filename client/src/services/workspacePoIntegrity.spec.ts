import { describe, it, expect, beforeEach, vi } from 'vitest';
import XLSX from 'xlsx-js-style';
import type { AccountItem, QuickNoteItem, SheetPreview } from '@/types/workspace';
import type { PurchaseOrderItem, PurchaseOrderRecord, StoredPOFile } from '@/types/po';

const { stores, fault, notified, fullReads, countReads } = vi.hoisted(() => ({
  stores: new Map<string, Map<string, any>>(),
  fault: { atomic: false, unreadable: false, lockBeforeCommit: false, workspaceBeforeCommit:false },
  notified: [] as string[][],
  fullReads: [] as string[],
  countReads: [] as string[],
}));

vi.mock('./storage/indexedDb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./storage/indexedDb')>();
  const getStore = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name)!;
  };
  return {
    ...actual,
    idbCount: async (name: string) => { countReads.push(name); return getStore(name).size; },
    idbGetAll: async (name: string) => { fullReads.push(name); return structuredClone([...getStore(name).values()]); },
    idbGetById: async (name: string, id: string) => structuredClone(getStore(name).get(id)),
    idbGetManyByIds: async (name: string, ids: string[]) => ids.map(id=>structuredClone(getStore(name).get(id)??null)),
    idbPut: async (name: string, record: any) => {
      getStore(name).set(record.id, structuredClone(record));
      return record;
    },
    idbDelete: async (name: string, id: string) => { getStore(name).delete(id); },
    idbBulkPut: async (name: string, rows: any[]) => {
      for (const row of rows) getStore(name).set(row.id, structuredClone(row));
    },
    idbSnapshotAllStores: async (names: string[]) =>
      Object.fromEntries(names.map((name) => [name, structuredClone([...getStore(name).values()])])),
    idbMutateStoresAtomic: async (mutations: Record<string, { puts?: any[]; deletes?: string[]; checks?: Array<{id:string;test:(value:unknown)=>boolean}> }>) => {
      if (fault.atomic) throw new Error('Injected quota failure before commit');
      if (fault.lockBeforeCommit) {
        const note = getStore('notes').get('note-race');
        if (note) getStore('notes').set('note-race', {...note, isLocked:true,password:'mock-sealed:new-pin'});
      }
      if (fault.workspaceBeforeCommit) {
        const current=getStore('accounts').get('qa-delete-a');
        if(current)getStore('accounts').set('qa-delete-a',{...current,note:'Concurrent update'});
      }
      for (const [name, mutation] of Object.entries(mutations)) {
        for (const check of mutation.checks ?? []) if (!check.test(getStore(name).get(check.id))) throw new Error('Dữ liệu đã thay đổi hoặc được khóa ở cửa sổ khác');
      }
      for (const [name, mutation] of Object.entries(mutations)) {
        for (const id of mutation.deletes ?? []) getStore(name).delete(id);
        for (const row of mutation.puts ?? []) getStore(name).set(row.id, structuredClone(row));
      }
    },
    notifyCrossTabStorageChange: (domains: string[]) => { notified.push(domains); },
  };
});

vi.mock('./xlsxAppleEnhancer', async (importOriginal) => ({
  ...await importOriginal<typeof import('./xlsxAppleEnhancer')>(),
  fetchAppLogoPng: async () => null,
  triggerXlsxDownload: vi.fn(async () => {}),
}));
vi.mock('./localSecretVault', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./localSecretVault')>();
  return {
    ...actual,
    // Test fixture ciphertext adapter (no real credentials or crypto claims).
    sealSecret: async (text: string) => `mock-sealed:${text}`,
    unsealSecret: async (text: string) => {
      if (fault.unreadable) throw new Error('Vault unavailable');
      return text.replace(/^mock-sealed:/, '');
    },
  };
});

vi.mock('./poParser', async () => ({
  parsePOFile: async (file: File, _stage: unknown, options: { sourceHash: string }) => ({
    record: {
      ...parsedPO(file.name.includes('blank') ? [] : file.name.includes('revision') ? [poItem(20, 'SKU-B', 12), poItem(10, 'SKU-A', 10)] : [poItem(1, 'SKU-A', 10), poItem(2, 'SKU-B', 10)]),
      ...(file.name.includes('free') ? {
        items: [poItem(1, 'SKU-FREE', 2)].map(item => ({ ...item, unitPriceBeforeVat: 0, unitPriceAfterDiscount: 0, lineTotalBeforeVat: 0 })),
        subtotalBeforeVat: 0, subtotalAfterDiscount: 0, grandTotal: 0, needsReview: true,
        discrepancyNotes: ['Tổng tiền hàng bằng 0 ₫ - cần kiểm tra lại chứng từ gốc (hàng khuyến mãi hoặc quét sót số tiền)'],
      } : {}),
      ...(file.name.includes('truncated') ? { needsReview: true, discrepancyNotes: ['Thiếu dữ liệu'], deliveryDate: '' } : {}),
      sourceHash: options.sourceHash,
      sourceFileName: file.name,
    },
    poNumberFromContent: !file.name.includes('filename-only'),
    rawTextLength: 30,
    pageCount: 1,
    elapsedMs: 1,
  }),
}));

import { STORES, getActiveDbName, idbGetAll, idbGetById, idbPut } from './storage/indexedDb';
import { dataService, WORKSPACE_SEARCH_CHANGED_EVENT } from './dataService';
import { autoBackupManager } from './autoBackupManager';
import { excelService, MASKED_ACCOUNT_PASSWORD_PLACEHOLDER, parseImportedAccountPassword, ATTACHMENT_ONLY_NOTE_PLACEHOLDER, LOCKED_NOTE_MASK_PLACEHOLDER } from './excelService';
import { triggerXlsxDownload } from './xlsxAppleEnhancer';
import { noteService } from './noteService';
import { accountPasswordPatch } from '../components/forms/accountPasswordInput';
import { buildManualPOItems, draftFromPOItem } from '../features/po/poManualItems';
import { poService, sortPurchaseOrders } from './poService';
import { usePOStore } from '@/stores/po-store';
import { useNoteStore } from '@/stores/note-store';
import { carryPOReceipts } from './poRevision';
import { addDaysToISO, getVietnamTodayISO, normalizeVietnameseDate, parseMoneyNumber, computePOStatus } from './poDateUtils';

const stamp = '2026-12-30T00:00:00.000Z';
const poItem = (lineNo: number, code: string, qtyOrdered: number, qtyReceived: number | null = null): PurchaseOrderItem => ({
  lineNo, internalCode: code, barcode: '8931234567890', itemName: code, qtyOrdered,
  qtyReceived, uom: 'Cái', unitPriceBeforeVat: 1000, discountPct: 10, unitPriceAfterDiscount: 900,
  vatPct: 8, lineTotalBeforeVat: qtyOrdered * 900, expiryDate: '2027-01-01',
});
const parsedPO = (items: PurchaseOrderItem[]): Omit<PurchaseOrderRecord, 'id' | 'createdAt' | 'updatedAt' | 'fileRefId'> => ({
  poNumber: '98765401',
  vendorName: 'Synthetic QA vendor',
  vendorCode: 'QA',
  documentDate: '2026-12-30',
  deliveryDate: '2027-01-01',
  items,
  subtotalBeforeVat: items.reduce((sum, item) => sum + item.lineTotalBeforeVat, 0),
  orderDiscountPct: 0, orderDiscountAmount: 0,
  subtotalAfterDiscount: items.reduce((sum, item) => sum + item.lineTotalBeforeVat, 0),
  vatTotal: 0, grandTotal: items.reduce((sum, item) => sum + item.lineTotalBeforeVat, 0),
  status: 'scheduled', needsReview: false, discrepancyNotes: [],
  extractionMethod: 'pdf-vector', confidence: 1, sourceFileName: 'test.pdf', sourceHash: 'test-hash',
});
const record = (overrides: Partial<PurchaseOrderRecord> = {}): PurchaseOrderRecord => ({
  ...parsedPO([poItem(1, 'SKU-A', 10), poItem(2, 'SKU-B', 10)]),
  id: 'record-1', createdAt: stamp, updatedAt: stamp, ...overrides,
});
const accountRow = (overrides: Record<string, unknown> = {}) => ({
  software: 'QA portal', username: 'qa_user', password: '  synthetic secret  ', note: 'unchanged', ...overrides,
});
const sheet = (targetDataset: SheetPreview['targetDataset'], rows: any[]): SheetPreview => ({
  sheetName: targetDataset, targetDataset, totalRows: rows.length, validCount: rows.length, invalidCount: 0, duplicateCount: 0, rows, errors: [],
});
const account = (id: string, password: string): AccountItem => ({ id, software: 'QA portal', username: 'qa_user',
  password, note: 'before', createdAt: stamp, updatedAt: stamp });

beforeEach(() => {
  stores.clear();
  fault.atomic = false;
  fault.unreadable = false;
  fault.lockBeforeCommit = false;
  fault.workspaceBeforeCommit=false;
  notified.length = 0;
  fullReads.length = 0;
  countReads.length = 0;
  vi.restoreAllMocks();
  vi.spyOn(autoBackupManager, 'scheduleSync').mockImplementation(() => {});
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => key.startsWith('fm_workspace_seeded') ? 'true' : null,
    setItem: () => {}, removeItem: () => {}, key: () => null, length: 0,
  });
});

describe('startup resource and privacy regression',()=>{
  it('coalesces overlapping bootstrap and route PO reads; queues fresh read after mutation',async()=>{
    usePOStore.setState({orders:[],folders:[],loading:false,initialized:false});
    let resolveOld!:(value:PurchaseOrderRecord[])=>void;
    const stale=record({id:'stale'}),fresh=record({id:'fresh'});
    const read=vi.spyOn(poService,'getAllPOs').mockReturnValueOnce(new Promise(resolve=>{resolveOld=resolve;})).mockResolvedValueOnce([fresh]);
    const folders=vi.spyOn(poService,'getAllFolders').mockResolvedValue([]);
    const p1=usePOStore.getState().loadOrders({silent:true});
    const p2=usePOStore.getState().loadOrders();
    expect(p1).toBe(p2); expect(read).toHaveBeenCalledOnce(); expect(folders).toHaveBeenCalledOnce();
    const p3=usePOStore.getState().loadOrders({silent:true,refresh:true});
    expect(p3).toBe(p1);resolveOld([stale]);await p1;
    expect(read).toHaveBeenCalledTimes(2);expect(folders).toHaveBeenCalledTimes(2);
    expect(usePOStore.getState().orders.map(x=>x.id)).toEqual(['fresh']);
    expect(usePOStore.getState().loading).toBe(false);
  });
  it('does not publish a stale PO load over an intervening store mutation',async()=>{
    usePOStore.setState({orders:[],folders:[],loading:false,initialized:false});
    let complete!:(value:PurchaseOrderRecord[])=>void;
    const current=record({id:'new'});
    const read=vi.spyOn(poService,'getAllPOs').mockReturnValueOnce(new Promise(resolve=>{complete=resolve;})).mockResolvedValueOnce([current]);
    vi.spyOn(poService,'getAllFolders').mockResolvedValue([]);
    const p=usePOStore.getState().loadOrders();
    usePOStore.setState({orders:[current]});
    complete([record({id:'old'})]);await p;
    expect(read).toHaveBeenCalledTimes(2);expect(usePOStore.getState().orders).toEqual([current]);
  });
  it('still loads PO rows when folder read fails without erasing the existing folder filter',async()=>{
    const folder={id:'folder-keep',name:'Keep',color:'blue',pinned:false,sortOrder:1,createdAt:stamp,updatedAt:stamp} as any;
    usePOStore.setState({orders:[],folders:[folder],activeFolderId:folder.id,loading:false,initialized:false});
    const po=record({id:'row'});
    vi.spyOn(poService,'getAllPOs').mockResolvedValue([po]);
    vi.spyOn(poService,'getAllFolders').mockRejectedValue(new Error('temporary folder read failure'));
    await usePOStore.getState().loadOrders();
    expect(usePOStore.getState().orders).toEqual([po]);
    expect(usePOStore.getState().folders).toEqual([folder]);
    expect(usePOStore.getState().activeFolderId).toBe(folder.id);
  });
  it('keeps legacy PO read normalization non-mutating and returns identical status sort ordering',async()=>{
    const original=record({poNumber:'PO-98765401'});
    await idbPut(STORES.PURCHASE_ORDERS,original);
    expect((await poService.getAllPOs())[0].poNumber).toBe('98765401');
    expect((await poService.getPOById(original.id))?.poNumber).toBe('98765401');
    expect((await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS,original.id))?.poNumber).toBe('PO-98765401');
    const sample=[record({id:'later',deliveryDate:'2027-01-03'}),record({id:'earlier',deliveryDate:'2027-01-01'}),record({id:'earliest',deliveryDate:'2026-12-31'})];
    expect(sortPurchaseOrders(sample,'2026-12-30').map(x=>x.id)).toEqual(['earliest','earlier','later']);
    expect(sample.map(x=>x.id)).toEqual(['later','earlier','earliest']);
  });
  it('never splits legacy PIN-protected mixed Notes into publicly visible records',async()=>{
    const original={id:'legacy-lock',title:'Legacy private',content:'<p>secret</p>',checklistContent:'- [ ] confidential',isLocked:true,password:'mock-sealed:pin',createdAt:stamp,updatedAt:stamp};
    await idbPut(STORES.NOTES,original);
    await useNoteStore.getState().loadNotes();
    expect(await idbGetAll(STORES.NOTES)).toEqual([original]);
    expect(useNoteStore.getState().notes[0].content).toBe(original.content);
  });
});

describe('Workspace deletion transaction',()=>{
  it('preserves every selected account on quota failure or concurrent edit, then deletes atomically after retry',async()=>{
    await idbPut(STORES.ACCOUNTS,account('qa-delete-a','mock-sealed:synthetic-a'));
    await idbPut(STORES.ACCOUNTS,account('qa-delete-b','mock-sealed:synthetic-b'));
    await idbPut(STORES.ACCOUNTS,account('qa-keep','mock-sealed:synthetic-keep'));
    fault.atomic=true;
    await expect(dataService.deleteWorkspaceItems('accounts',['qa-delete-a','qa-delete-b'])).rejects.toThrow('Injected quota failure');
    fault.atomic=false;
    fault.workspaceBeforeCommit=true;
    await expect(dataService.deleteWorkspaceItems('accounts',['qa-delete-a','qa-delete-b'])).rejects.toThrow('Dữ liệu đã thay đổi');
    expect(await idbGetById(STORES.ACCOUNTS,'qa-delete-a')).toMatchObject({note:'Concurrent update'});
    expect(await idbGetById(STORES.ACCOUNTS,'qa-delete-b')).toBeDefined();
    fault.workspaceBeforeCommit=false;
    expect(await dataService.deleteWorkspaceItems('accounts',['qa-delete-a','qa-delete-b','qa-delete-b'])).toBe(2);
    expect(await idbGetById(STORES.ACCOUNTS,'qa-delete-a')).toBeUndefined();
    expect(await idbGetById(STORES.ACCOUNTS,'qa-delete-b')).toBeUndefined();
    expect(await idbGetById(STORES.ACCOUNTS,'qa-keep')).toBeDefined();
  });
});

describe('Excel credential and duplicate integrity', () => {
  it('masked export preview and actual update preserve existing ciphertext and never create a fake password', async () => {
    const original = 'mock-sealed:  synthetic secret  ';
    await idbPut(STORES.ACCOUNTS, account('acct-1', original));
    const raw = [{ 'Phần mềm': 'QA portal', 'Tên đăng nhập': 'qa_user', 'Mật khẩu': MASKED_ACCOUNT_PASSWORD_PLACEHOLDER }];
    const preview = excelService.analyzeSheetRows('ACCOUNT', 'ACCOUNT', raw, Object.keys(raw[0]));
    expect(preview.rows[0].password).toBe('');
    await excelService.executeImport([sheet('ACCOUNT', [accountRow({ password: MASKED_ACCOUNT_PASSWORD_PLACEHOLDER })])], 'update');
    expect((await idbGetById<AccountItem>(STORES.ACCOUNTS, 'acct-1'))?.password).toBe(original);
    await excelService.executeImport([sheet('ACCOUNT', [accountRow({ software: 'another QA portal', password: MASKED_ACCOUNT_PASSWORD_PLACEHOLDER })])], 'skip');
    const all = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
    expect(all.find((item) => item.software === 'another QA portal')?.password).toBe('');
    expect(parseImportedAccountPassword('  synthetic secret  ')).toBe('  synthetic secret  ');
    expect(parseImportedAccountPassword(`${MASKED_ACCOUNT_PASSWORD_PLACEHOLDER} `)).toBe(`${MASKED_ACCOUNT_PASSWORD_PLACEHOLDER} `);
  });

  it('deduplicates both same sheet and repeated sheets while allowing explicit duplicates', async () => {
    const raw = [
      { 'Phần mềm': 'QA portal', 'Tên đăng nhập': 'qa_user', 'Mật khẩu': 'first' },
      { 'Phần mềm': 'QA portal', 'Tên đăng nhập': 'qa_user', 'Mật khẩu': 'second' },
    ];
    const preview = excelService.analyzeSheetRows('ACCOUNT', 'ACCOUNT', raw, Object.keys(raw[0]));
    expect(preview.duplicateCount).toBe(1);
    await excelService.executeImport([sheet('ACCOUNT', [accountRow({ password: 'first' }), accountRow({ password: 'second' })]), sheet('ACCOUNT', [accountRow({ password: 'third' })])], 'skip');
    expect(await idbGetAll<AccountItem>(STORES.ACCOUNTS)).toHaveLength(1);
    expect((await idbGetAll<AccountItem>(STORES.ACCOUNTS))[0].password).toBe('mock-sealed:first');
    await excelService.executeImport([sheet('ACCOUNT', [accountRow({ password: 'second' })]), sheet('ACCOUNT', [accountRow({ password: 'third' })])], 'update');
    expect(await idbGetAll<AccountItem>(STORES.ACCOUNTS)).toHaveLength(1);
    expect((await idbGetAll<AccountItem>(STORES.ACCOUNTS))[0].password).toBe('mock-sealed:third');
    await excelService.executeImport([sheet('ACCOUNT', [accountRow(), accountRow()])], 'duplicate');
    expect(await idbGetAll<AccountItem>(STORES.ACCOUNTS)).toHaveLength(3);
  });

  it('does not replace rich note HTML with exported attachment placeholder', async () => {
    const html = '<div data-file-id="qa-attachment"></div>';
    await idbPut(STORES.NOTES, { id: 'note-1', title: 'QA note', content: html, color: 'amber', createdAt: stamp, updatedAt: stamp });
    await excelService.executeImport([sheet('NOTE', [{ title: 'QA note', content: ATTACHMENT_ONLY_NOTE_PLACEHOLDER }])], 'update');
    expect((await idbGetById<QuickNoteItem>(STORES.NOTES, 'note-1'))?.content).toBe(html);
  });

  it('does not overwrite PIN-protected note or checklist even when the incoming cells contain real text', async () => {
    const locked = { id:'locked',title:'QA protected',content:'<p>secret body</p>',isLocked:true,password:'mock-sealed:pin',tags:['private'],color:'amber',pinned:true,createdAt:stamp,updatedAt:stamp };
    const todo = {...locked,id:'todo-lock',title:'QA checklist',noteType:'checklist',checklistContent:'[x] secret task'};
    await idbPut(STORES.NOTES,locked);
    await idbPut(STORES.NOTES,todo);
    const incoming = [{title:locked.title,content:'external update',tags:['overwrite'],pinned:false,color:'rose'}];
    const preview = excelService.analyzeSheetRows('GHI CHÚ','NOTE',[{'Tiêu đề':locked.title,'Nội dung':'external update'}],['Tiêu đề','Nội dung'],[],[],[],[locked] as QuickNoteItem[]);
    expect(preview.rows[0].noteImportProtection).toBe('locked');
    const result = await excelService.executeImport([sheet('NOTE',incoming),sheet('TODO',[{title:todo.title,checklistContent:'[ ] replacement'}])],'update');
    expect(result.skippedNotes.locked).toBe(2);
    expect(result.importedNotes+result.importedTodos).toBe(0);
    expect(await idbGetById(STORES.NOTES,'locked')).toEqual(locked);
    expect(await idbGetById(STORES.NOTES,'todo-lock')).toEqual(todo);
    // A genuine explicit duplicate may create a separate note without touching the protected original.
    expect((await excelService.executeImport([sheet('NOTE',incoming)],'duplicate')).importedNotes).toBe(1);
    expect(await idbGetById(STORES.NOTES,'locked')).toEqual(locked);
  });

  it('exports actual workbook with locked bodies, tags and reminder dates masked but keeps unlocked rows usable', async () => {
    const locked: QuickNoteItem={id:'locked',title:'Locked note',content:'<p>PRIVATE-47</p>',tags:['PRIVATE-TAG-47'],isLocked:true,password:'mock-sealed:pin',createdAt:stamp,updatedAt:stamp};
    const lockedTodo: QuickNoteItem={...locked,id:'todo',title:'Locked todo',noteType:'checklist',checklistContent:'[ ] PRIVATE-TASK-47',reminderAt:'2027-01-03T10:00:00Z'};
    const unlocked={...locked,id:'public',title:'Normal note',content:'<p>normal body</p>',tags:['normal tag'],isLocked:false,password:''};
    vi.spyOn(noteService,'getAllNotes').mockResolvedValue([locked,lockedTodo,unlocked]);
    vi.mocked(triggerXlsxDownload).mockClear();
    await excelService.exportFullWorkspace();
    expect(triggerXlsxDownload).toHaveBeenCalledOnce();
    const [bytes] = vi.mocked(triggerXlsxDownload).mock.calls[0];
    const workbook=XLSX.read(bytes,{type:'array'});
    const rows=(name:string)=>XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name],{header:1,defval:''});
    const note=rows('GHI CHÚ').find(row=>row.includes('Locked note'))!;
    const todo=rows('VIỆC CẦN LÀM').find(row=>row.includes('Locked todo'))!;
    const normal=rows('GHI CHÚ').find(row=>row.includes('Normal note'))!;
    expect(note[2]).toBe(LOCKED_NOTE_MASK_PLACEHOLDER);
    expect(note[3]).toBe('');
    expect(todo[2]).toBe(LOCKED_NOTE_MASK_PLACEHOLDER);
    expect(todo[3]).toBe('');
    expect(normal[2]).toBe('normal body');
    expect(normal[3]).toBe('normal tag');
    expect(JSON.stringify([note,todo])).not.toContain('PRIVATE-');
  });

  it('skips changed rich and media notes, masked placeholder rows, oversized text and ambiguous duplicate titles',async()=>{
    const note=(id:string,title:string,content:string,extra:Partial<QuickNoteItem>={})=>({id,title,content,createdAt:stamp,updatedAt:stamp,...extra});
    const rich=note('rich','Rich','<p><strong>Formatting</strong></p><div data-file-id="qa-file"></div>',{images:[{id:'image-qa',url:'data:image/png;base64,QA',createdAt:stamp}]});
    const long=note('long','Long','<p>'+ 'a'.repeat(20001)+'</p>');
    const plain=note('plain','Plain','<p>original</p>');
    const a=note('a','Same','<p>A</p>'),b=note('b','Same','<p>B</p>');
    const todo=note('rem','Task','<p><br></p>',{noteType:'checklist',checklistContent:'[ ] original',taskReminders:[{taskId:'x',reminderAt:stamp}] as QuickNoteItem['taskReminders']});
    for(const n of [rich,long,plain,a,b,todo]) await idbPut(STORES.NOTES,n);
    const result=await excelService.executeImport([sheet('NOTE',[
      {title:'Rich',content:'new text'}, {title:'Long',content:'short'}, {title:'Plain',content:'updated'},
      {title:'Same',content:'ambiguous update'}, {title:'Missing',content:LOCKED_NOTE_MASK_PLACEHOLDER},
      {title:'Missing media',content:ATTACHMENT_ONLY_NOTE_PLACEHOLDER},{title:'Oversize',content:'x'.repeat(20001)},
    ]),sheet('TODO',[{title:'Task',checklistContent:'[ ] different'}])],'update');
    expect(result.importedNotes).toBe(1);
    expect(result.skippedNotes).toEqual({masked:2,locked:0,rich:3,ambiguous:1,tooLong:1});
    for(const n of [rich,long,a,b,todo]) expect(await idbGetById(STORES.NOTES,n.id)).toEqual(n);
    expect((await idbGetById<QuickNoteItem>(STORES.NOTES,'plain'))?.content).toBe('<p>updated</p>');
    expect(await idbGetAll(STORES.NOTES)).toHaveLength(6);
    expect((await excelService.executeImport([sheet('NOTE',[{title:'Missing',content:LOCKED_NOTE_MASK_PLACEHOLDER}])],'duplicate')).skippedNotes.masked).toBe(1);
  });

  it('matches note titles by Unicode NFC, keeping accents and punctuation distinct',async()=>{
    const rows=[{title:'Mã',content:'one'},{title:'Má',content:'two'},{title:'PO-1',content:'three'},{title:'PO1',content:'four'},{title:'Ma\u0303',content:'updated'}];
    const result=await excelService.executeImport([sheet('NOTE',rows)],'update');
    expect(result.importedNotes).toBe(5);
    const all=await idbGetAll<QuickNoteItem>(STORES.NOTES);
    expect(all).toHaveLength(4);
    expect(all.find(n=>n.title.normalize('NFC')==='Mã')?.content).toBe('<p>updated</p>');
    expect(all.find(n=>n.title==='Má')?.content).toBe('<p>two</p>');
  });

  it('aborts all sheets if another tab locks a note after preview and staging',async()=>{
    const original={id:'note-race',title:'Race',content:'<p>keep</p>',createdAt:stamp,updatedAt:stamp};
    await idbPut(STORES.NOTES,original);
    fault.lockBeforeCommit=true;
    await expect(excelService.executeImport([sheet('NOTE',[{title:'Race',content:'replacement'}]),sheet('ACCOUNT',[accountRow()])],'update')).rejects.toThrow('cửa sổ khác');
    expect(await idbGetAll(STORES.ACCOUNTS)).toHaveLength(0);
    expect((await idbGetById<QuickNoteItem>(STORES.NOTES,'note-race'))?.content).toBe(original.content);
    expect((await idbGetById<QuickNoteItem>(STORES.NOTES,'note-race'))?.isLocked).toBe(true);
  });

  it('does not apply any sheet on a failed atomic commit', async () => {
    await idbPut(STORES.ACCOUNTS, account('acct-1', 'mock-sealed:original'));
    fault.atomic = true;
    await expect(excelService.executeImport([
      sheet('ACCOUNT', [accountRow({ password: 'changed' })]),
      sheet('STORE', [{ storeCode: 'QA1', address: 'Synthetic', type: 'Standard' }]),
    ], 'update')).rejects.toThrow('Injected quota failure');
    expect((await idbGetById<AccountItem>(STORES.ACCOUNTS, 'acct-1'))?.password).toBe('mock-sealed:original');
    expect(await idbGetAll(STORES.STORES)).toHaveLength(0);
  });

  it('preserves whitespace and does not overwrite an unreadable unchanged vault secret during an account edit', async () => {
    const eventTarget = new EventTarget();
    vi.stubGlobal('window', eventTarget);
    const seen = vi.fn();
    eventTarget.addEventListener(WORKSPACE_SEARCH_CHANGED_EVENT, seen);
    const created = await dataService.createAccount(accountRow({ password: '  synthetic secret  ' }) as Omit<AccountItem, 'id' | 'createdAt' | 'updatedAt'>);
    expect(created.password).toBe('  synthetic secret  ');
    expect((await idbGetById<AccountItem>(STORES.ACCOUNTS, created.id))?.password).toBe('mock-sealed:  synthetic secret  ');
    fault.unreadable = true;
    const [unavailable] = await dataService.getAccounts();
    expect(unavailable.password).toBe('');
    expect(accountPasswordPatch('', unavailable)).toEqual({});
    await dataService.updateAccount(created.id, { note: 'edited', ...accountPasswordPatch('', unavailable) });
    expect((await idbGetById<AccountItem>(STORES.ACCOUNTS, created.id))?.password).toBe('mock-sealed:  synthetic secret  ');
    expect(seen).toHaveBeenCalled();
    expect(notified.some((domains) => domains.includes('accounts'))).toBe(true);
    vi.unstubAllGlobals();
  });
  it('QuickPaste leaves zero partial rows on failure and safely retries with fresh duplicate keys', async () => {
    const rows = [
      ['QA1', 'synthetic user', '  synthetic secret  '],
      ['QA1', 'synthetic user', 'second password'],
      ['QA2', 'other user', MASKED_ACCOUNT_PASSWORD_PLACEHOLDER],
    ];
    fault.atomic = true;
    await expect(dataService.importQuickPasteRows('accounts', rows, true)).rejects.toThrow('Injected quota failure');
    expect(await idbGetAll(STORES.ACCOUNTS)).toHaveLength(0);
    fault.atomic = false;
    expect(await dataService.importQuickPasteRows('accounts', rows, true)).toEqual({ created: 2, skipped: 1 });
    const saved = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
    expect(saved.find((item) => item.software === 'QA1')?.password).toBe('mock-sealed:  synthetic secret  ');
    expect(saved.find((item) => item.software === 'QA2')?.password).toBe('');
    expect(await dataService.importQuickPasteRows('accounts', rows, true)).toEqual({ created: 0, skipped: 3 });
    expect(await idbGetAll(STORES.ACCOUNTS)).toHaveLength(2);
  });
});

describe('PO edit, revision, and atomic storage integrity', () => {
  it('preserves noneditable imported line metadata and correct receipt after removing a preceding line', () => {
    const first = poItem(1, 'SKU-A', 10, 2);
    const second = poItem(2, 'SKU-B', 10, 7);
    const rows = [draftFromPOItem(first, 0), draftFromPOItem(second, 1)];
    expect(buildManualPOItems(rows)).toEqual([first, second]);
    expect(buildManualPOItems([rows[1]])).toEqual([second]);
    expect(buildManualPOItems([{ ...rows[1], qtyOrdered: '12' }])[0]).toMatchObject({
      barcode: second.barcode, qtyReceived: 7, discountPct: 10, vatPct: 8, lineTotalBeforeVat: 10800,
    });
    expect(() => buildManualPOItems([{ ...rows[1], qtyOrdered: '0' }])).toThrow('số lượng');
    expect(() => buildManualPOItems([{ ...rows[1], internalCode: 'DIFFERENT' }])).toThrow('đã có số lượng nhận');
  });

  it('preserves receipt quantities on revision by stable SKU and refuses unmatched received lines', () => {
    const old = record({ status: 'partially_received', items: [poItem(1, 'SKU-A', 10, 2), poItem(2, 'SKU-B', 10, 7)] });
    const merged = carryPOReceipts(old, [poItem(9, 'SKU-B', 12), poItem(10, 'SKU-A', 10)]);
    expect(merged.status).toBe('partially_received');
    expect(merged.items.map((row) => row.qtyReceived)).toEqual([7, 2]);
    expect(() => carryPOReceipts(old, [poItem(1, 'OTHER', 10)])).toThrow('dữ liệu giao nhận cũ được giữ nguyên');
  });

  it('rejects concurrent normalized duplicate creation and later edit to a different PO number', async () => {
    const manual = { poNumber: 'PO-98765401', vendorName: 'Synthetic QA vendor', deliveryDate: '2027-01-01', grandTotal: 9000, items: [poItem(1, 'SKU-A', 10)] };
    const results = await Promise.allSettled([poService.createManualPO(manual), poService.createManualPO({ ...manual, poNumber: '98765401' })]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const other = await poService.createManualPO({ ...manual, poNumber: '98765402' });
    await expect(poService.updatePO(other.id, { poNumber: '#PO 98765401' })).rejects.toThrow('đã tồn tại');
    expect((await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, other.id))?.poNumber).toBe('98765402');
  });

  it('atomically persists source file with record and carries partial receipts through revised import', async () => {
    const first = new File(['qa synthetic pdf 1'], 'original.pdf', { type: 'application/pdf' });
    expect(await poService.importPOFiles([first])).toEqual({ created: 1, updated: 0, duplicates: 0, errors: 0 });
    const [initial] = await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS);
    expect((await idbGetById<StoredPOFile>(STORES.PO_FILES, initial.fileRefId!))?.poId).toBe(initial.id);
    await idbPut(STORES.PURCHASE_ORDERS, { ...initial, status: 'partially_received', items: initial.items.map((item, i) => ({ ...item, qtyReceived: i ? 7 : 2 })) });
    const revised = new File(['qa synthetic pdf 2'], 'revision.pdf', { type: 'application/pdf' });
    const result = await poService.importPOFiles([revised]);
    expect(result.updated).toBe(1);
    const current = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, initial.id);
    expect(current?.status).toBe('partially_received');
    expect(current?.items.map((row) => row.qtyReceived)).toEqual([7, 2]);
    expect(await idbGetAll(STORES.PO_FILES)).toHaveLength(1);
    expect((await idbGetById<StoredPOFile>(STORES.PO_FILES, current!.fileRefId!))?.name).toBe('revision.pdf');
    fault.atomic = true;
    const failed = await poService.importPOFiles([new File(['qa synthetic pdf 3'], 'revision.pdf')]);
    expect(failed).toMatchObject({ created: 0, updated: 0, errors: 1 });
    expect((await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, initial.id))?.fileRefId).toBe(current?.fileRefId);
    expect(await idbGetAll(STORES.PO_FILES)).toHaveLength(1);
  });

  it('refuses blank, truncated or filename-only revisions without losing records and original files', async () => {
    const first = new File(['original bytes'], 'original.pdf', { type: 'application/pdf' });
    expect((await poService.importPOFiles([first])).created).toBe(1);
    const [before] = await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS);
    for (const name of ['blank.pdf', 'truncated.pdf', 'filename-only.pdf']) {
      expect(await poService.importPOFiles([new File([name], name, { type: 'application/pdf' })])).toEqual({ created: 0, updated: 0, duplicates: 0, errors: 1 });
      expect(await idbGetById(STORES.PURCHASE_ORDERS, before.id)).toEqual(before);
      const files = await idbGetAll<StoredPOFile>(STORES.PO_FILES);
      expect(files.map(file => file.id)).toEqual([before.fileRefId]);
      expect(files[0].hash).toBe(before.sourceHash);
    }
  });

  it('allows legitimate free-only orders and re-imports while requiring review for a paid PO zeroing', async () => {
    expect((await poService.importPOFiles([new File(['free1'], 'free.pdf')])).created).toBe(1);
    const [first] = await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS);
    expect(first.grandTotal).toBe(0);
    expect(first.needsReview).toBe(true);
    expect((await poService.importPOFiles([new File(['free2'], 'free-revision.pdf')])).updated).toBe(1);
    expect((await poService.importPOFiles([new File(['paid'], 'paid-revision.pdf')])).updated).toBe(1);
    const paid = await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, first.id);
    expect(paid!.grandTotal).toBeGreaterThan(0);
    expect((await poService.importPOFiles([new File(['free3'], 'free-revision.pdf')])).errors).toBe(1);
    expect(await idbGetById(STORES.PURCHASE_ORDERS, first.id)).toEqual(paid);
  });

  it('keeps exactly one active import batch and clears stale failures on retry', async () => {
    const state = usePOStore.getState();
    usePOStore.setState({ orders: [], activeFolderId: 'all', isUploading: false, uploadQueue: [] });
    const first = state.uploadFiles([new File(['blank'], 'blank.pdf', { type: 'application/pdf' })]);
    expect(usePOStore.getState().isUploading).toBe(true);
    await expect(state.uploadFiles([new File(['other'], 'other.pdf')])).rejects.toThrow('Đang nhập PO');
    expect(await first).toMatchObject({ errors: 1 });
    expect(usePOStore.getState().uploadQueue.map(q => q.status)).toEqual(['error']);
    expect(await state.uploadFiles([new File(['new'], 'new.pdf')])).toMatchObject({ created: 1, errors: 0 });
    expect(usePOStore.getState().uploadQueue.map(q => q.status)).toEqual(['done']);
    expect(usePOStore.getState().isUploading).toBe(false);
  });

  it('uses targeted reads and rejects stale undo without overwriting a later move',async()=>{
    for(const id of ['a','b']) await idbPut(STORES.PO_FOLDERS,{id,name:id});
    await idbPut(STORES.PURCHASE_ORDERS,record());
    fullReads.length=0;
    const first=await poService.movePOsToFolderWithReceipt(['record-1'],'a');
    const second=await poService.movePOsToFolderWithReceipt(['record-1'],'b');
    expect(first.changes[0].previousFolderId).toBeNull();
    expect(second.changes[0].previousFolderId).toBe('a');
    expect((await poService.movePOsToFolderWithReceipt(['record-1'],'b')).changes).toEqual([]);
    expect(await idbGetById(STORES.PURCHASE_ORDERS,'record-1')).toEqual(second.records[0]);
    expect(fullReads).not.toContain(STORES.PURCHASE_ORDERS);
    await expect(poService.undoPOFolderMove(first.changes)).rejects.toThrow('cửa sổ khác');
    expect((await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS,'record-1'))?.folderId).toBe('b');
    await poService.undoPOFolderMove(second.changes);
    expect((await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS,'record-1'))?.folderId).toBe('a');
  });

  it('rejects an obsolete receipt even after moving A to B and back to A in the same clock tick',async()=>{
    for(const id of ['a','b']) await idbPut(STORES.PO_FOLDERS,{id,name:id});
    await idbPut(STORES.PURCHASE_ORDERS,record());
    const clock=vi.spyOn(Date,'now').mockReturnValue(Date.parse(stamp));
    try {
      const first=await poService.movePOsToFolderWithReceipt(['record-1'],'a');
      await poService.movePOsToFolderWithReceipt(['record-1'],'b');
      const latest=await poService.movePOsToFolderWithReceipt(['record-1'],'a');
      expect(latest.records[0].updatedAt).not.toBe(first.records[0].updatedAt);
      await expect(poService.undoPOFolderMove(first.changes)).rejects.toThrow('cửa sổ khác');
      expect((await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS,'record-1'))?.folderId).toBe('a');
    }finally{clock.mockRestore();}
  });

  it('undo restores mixed original folders atomically or preserves every record on fault/conflict',async()=>{
    for(const id of ['a','b','c']) await idbPut(STORES.PO_FOLDERS,{id,name:id});
    await idbPut(STORES.PURCHASE_ORDERS,record({id:'p1',folderId:'a'}));
    await idbPut(STORES.PURCHASE_ORDERS,record({id:'p2',folderId:'b'}));
    const receipt=await poService.movePOsToFolderWithReceipt(['p1','p2'],'c');
    fault.atomic=true;
    await expect(poService.undoPOFolderMove(receipt.changes)).rejects.toThrow('Injected quota failure');
    fault.atomic=false;
    expect((await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS)).map(p=>p.folderId)).toEqual(['c','c']);
    stores.get(STORES.PO_FOLDERS)?.delete('b');
    await expect(poService.undoPOFolderMove(receipt.changes)).rejects.toThrow('cửa sổ khác');
    expect((await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS)).map(p=>p.folderId)).toEqual(['c','c']);
    await idbPut(STORES.PO_FOLDERS,{id:'b',name:'b'});
    await poService.undoPOFolderMove(receipt.changes);
    expect((await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS)).map(p=>p.folderId)).toEqual(['a','b']);
  });

  it('refuses a folder undo after a receipt or other record edit and does not recreate deleted orders',async()=>{
    await idbPut(STORES.PO_FOLDERS,{id:'a',name:'a'});
    await idbPut(STORES.PURCHASE_ORDERS,record());
    const receipt=await poService.movePOsToFolderWithReceipt(['record-1'],'a');
    const received={...receipt.records[0],trackingNote:'later edit',status:'received'};
    await idbPut(STORES.PURCHASE_ORDERS,received);
    await expect(poService.undoPOFolderMove(receipt.changes)).rejects.toThrow('cửa sổ khác');
    expect(await idbGetById(STORES.PURCHASE_ORDERS,'record-1')).toEqual(received);
    stores.get(STORES.PURCHASE_ORDERS)?.delete('record-1');
    await expect(poService.undoPOFolderMove(receipt.changes)).rejects.toThrow('cửa sổ khác');
    expect(await idbGetById(STORES.PURCHASE_ORDERS,'record-1')).toBeUndefined();
  });

  it('serializes receipt and folder moves without losing either, refuses failed status commits',async()=>{
    await idbPut(STORES.PO_FOLDERS,{id:'a',name:'a'});
    const po=record();
    await idbPut(STORES.PURCHASE_ORDERS,po);
    await Promise.all([poService.markReceived(po.id,'received QA'),poService.batchAssignPOsToFolder([po.id],'a')]);
    const committed=await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS,po.id);
    expect(committed).toMatchObject({status:'received',folderId:'a',trackingNote:'received QA'});
    expect(committed?.items.map(it=>it.qtyReceived)).toEqual(po.items.map(it=>it.qtyOrdered));
    usePOStore.setState({orders:[committed!],urgentCount:0});
    fault.atomic=true;
    await expect(usePOStore.getState().toggleUnreceivedChecked(po.id,true)).rejects.toThrow('Injected quota failure');
    expect(usePOStore.getState().orders).toEqual([committed]);
    expect(await idbGetById(STORES.PURCHASE_ORDERS,po.id)).toEqual(committed);
  });

  it('does not delete POs or unassign them when folder transaction fails', async () => {
    await idbPut(STORES.PURCHASE_ORDERS, record({ folderId: 'folder-1' }));
    await idbPut(STORES.PO_FOLDERS, { id: 'folder-1', name: 'qa', createdAt: stamp, updatedAt: stamp });
    fault.atomic = true;
    await expect(poService.deleteFolder('folder-1')).rejects.toThrow('Injected quota failure');
    expect((await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, 'record-1'))?.folderId).toBe('folder-1');
    expect(await idbGetById(STORES.PO_FOLDERS, 'folder-1')).toBeDefined();
    fault.atomic = false;
    await poService.deleteFolder('folder-1');
    expect((await idbGetById<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS, 'record-1'))?.folderId).toBeNull();
    expect(await idbGetById(STORES.PO_FOLDERS, 'folder-1')).toBeUndefined();
  });

  it('validates Vietnamese calendar dates and interprets VND thousands without converting fractional quantity', () => {
    expect(normalizeVietnameseDate('31/02/2026')).toBe('');
    expect(normalizeVietnameseDate('2026-99-99')).toBe('');
    expect(normalizeVietnameseDate('29/02/2028')).toBe('2028-02-29');
    expect(computePOStatus({ status: 'scheduled', deliveryDate: '2026-99-99' }, '2026-12-30')).toBe('scheduled');
    expect(getVietnamTodayISO(new Date('2026-12-29T17:01:00.000Z'))).toBe('2026-12-30');
    expect(parseMoneyNumber('36.900')).toBe(36900);
    expect(parseMoneyNumber('36.900', 'scalar')).toBe(36.9);
    expect(parseMoneyNumber('1.040.498,00')).toBe(1040498);
    expect(parseMoneyNumber('1,040,498.00')).toBe(1040498);
  });
});

describe('settings counts avoid expensive PO reads', () => {
  it('reports all 252 records without reading, sorting or migrating PO objects', async () => {
    const poRows = new Map<string, any>();
    for (let i = 0; i < 252; i++) poRows.set(String(i), record({ id: String(i), poNumber: 'PO-' + String(90000 + i) }));
    stores.set(STORES.PURCHASE_ORDERS, poRows);
    const counts = await dataService.getWorkspaceCountsFast();
    expect(counts.totalPOs).toBe(252);
    expect(countReads.filter(name => name === STORES.PURCHASE_ORDERS)).toHaveLength(1);
    expect(fullReads).not.toContain(STORES.PURCHASE_ORDERS);
    expect(poRows.get('0').poNumber).toBe('PO-90000');
  });
});


describe('atomic PO reminder claims', () => {
  it('claims a whole daily overdue digest atomically and refuses a second digest that day', async () => {
    const today=getVietnamTodayISO(), yesterday=addDaysToISO(today,-1), db=getActiveDbName();
    const first=record({id:'overdue-a',deliveryDate:yesterday}), second=record({id:'overdue-b', deliveryDate:yesterday, poNumber:'98765402'});
    await idbPut(STORES.PURCHASE_ORDERS,first); await idbPut(STORES.PURCHASE_ORDERS,second);
    fault.atomic=true;
    await expect(poService.claimPOReminders([first,second],'overdue',today,db,()=>true)).rejects.toThrow('Injected quota');
    expect(await idbGetAll(STORES.PURCHASE_ORDERS)).toEqual([first,second]);
    fault.atomic=false;
    expect((await poService.claimPOReminders([first,second],'overdue',today,db,()=>true)).map(p=>p.remindedAt?.lastOverdueDate)).toEqual([today,today]);
    const third=record({id:'overdue-c',deliveryDate:yesterday,poNumber:'98765403'});
    await idbPut(STORES.PURCHASE_ORDERS,third);
    expect(await poService.claimPOReminders([third],'overdue',today,db,()=>true)).toEqual([]);
    expect(await idbGetById(STORES.PURCHASE_ORDERS,third.id)).toEqual(third);
  });
  it('rejects stale due reminders after rescheduling or receiving, and preserves the current metadata', async () => {
    const today=getVietnamTodayISO(), db=getActiveDbName();
    const original=record({deliveryDate:today});
    const modified={...original,deliveryDate:addDaysToISO(today,1),vendorName:'New vendor'};
    await idbPut(STORES.PURCHASE_ORDERS,modified);
    expect(await poService.claimPOReminders([original],'d0',today,db,()=>true)).toEqual([]);
    const done={...original,status:'received' as const};await idbPut(STORES.PURCHASE_ORDERS,done);
    expect(await poService.claimPOReminders([original],'d0',today,db,()=>true)).toEqual([]);
    await idbPut(STORES.PURCHASE_ORDERS,{...original,vendorName:'Updated vendor',remindedAt:{dMinus1:stamp}});
    const [claimed]=await poService.claimPOReminders([original],'d0',today,db,()=>true);
    expect(claimed.vendorName).toBe('Updated vendor');expect(claimed.remindedAt?.dMinus1).toBe(stamp);expect(claimed.remindedAt?.d0).toBeTruthy();
    expect(await poService.claimPOReminders([original],'d0',today,db,()=>true)).toEqual([]);
  });
  it('rejects workspace mismatch and locked state without changing any PO',async()=>{
    const today=getVietnamTodayISO(), original=record({deliveryDate:today});await idbPut(STORES.PURCHASE_ORDERS,original);
    expect(await poService.claimPOReminders([original],'d0',today,'another-workspace',()=>true)).toEqual([]);
    expect(await poService.claimPOReminders([original],'d0',today,getActiveDbName(),()=>false)).toEqual([]);
    expect(await idbGetById(STORES.PURCHASE_ORDERS,original.id)).toEqual(original);
  });
});
