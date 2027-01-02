import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  buildPoSeriesBuckets,
  EMPTY_PO_NUMBER_FILTER,
  getPoNumericBounds,
  matchesPoNumberFilter,
  parsePoNumberTokens,
} from '../features/po/poNumberFilterUtils';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const { memStores, faults } = vi.hoisted(() => ({
  memStores: new Map<string, Map<string, Record<string, unknown>>>(),
  faults: { failReadId: '', beforeWrite: undefined as (() => void) | undefined },
}));

vi.mock('./storage/indexedDb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./storage/indexedDb')>();
  const getStore = (name: string) => {
    let s = memStores.get(name);
    if (!s) {
      s = new Map();
      memStores.set(name, s);
    }
    return s;
  };
  return {
    ...actual,
    idbPut: async <T extends { id: string }>(storeName: string, item: T) => {
      getStore(storeName).set(item.id, item as unknown as Record<string, unknown>);
      return item;
    },
    idbGetById: async <T>(storeName: string, id: string) => {
      if (faults.failReadId === id) throw new Error('synthetic authoritative read failure');
      return getStore(storeName).get(id) as T | undefined;
    },
    idbGetManyByIds: async <T>(storeName: string, ids: readonly string[]) => ids.map(id => (getStore(storeName).get(id) as T | undefined) ?? null),
    idbGetByIndex: async <T>(storeName: string, indexName: string, value: unknown) => {
      for (const rec of getStore(storeName).values()) {
        if (rec[indexName] === value) return rec as T;
      }
      return undefined;
    },
    idbGetAll: async <T>(storeName: string) => {
      return Array.from(getStore(storeName).values()) as T[];
    },
    idbDelete: async (storeName: string, id: string) => {
      getStore(storeName).delete(id);
    },
    idbClear: async (storeName: string) => {
      getStore(storeName).clear();
    },
    idbSnapshotAllStores: async (storeNames: readonly string[]) => {
      const out: Record<string, unknown[]> = {};
      for (const name of storeNames) {
        out[name] = Array.from(getStore(name).values());
      }
      return out;
    },
    idbMutateStoresAtomic: async (mutations: Record<string, { puts?: Array<Record<string, unknown> & {id:string}>; deletes?: string[]; checks?: Array<{id:string;test:(value:unknown)=>boolean}>; snapshot?: Array<Record<string,unknown>> }>) => {
      faults.beforeWrite?.();
      faults.beforeWrite = undefined;
      for (const [name, mutation] of Object.entries(mutations)) {
        if (mutation.snapshot) {
          const current=getStore(name);
          if (current.size !== mutation.snapshot.length || mutation.snapshot.some(row => !actual.samePersistedValue(row,current.get(String(row.id))))) throw new Error('synthetic guarded snapshot conflict');
        }
        for (const check of mutation.checks || []) {
          if (!check.test(getStore(name).get(check.id))) throw new Error('synthetic guarded write conflict');
        }
      }
      for (const [name, mutation] of Object.entries(mutations)) {
        for (const id of mutation.deletes || []) getStore(name).delete(id);
        for (const row of mutation.puts || []) getStore(name).set(row.id, row);
      }
    },
    idbReplaceAllStoresAtomic: async (payload: Record<string, Array<{ id: string }>>) => {
      for (const [name, rows] of Object.entries(payload)) {
        const s = getStore(name);
        s.clear();
        for (const row of rows || []) {
          if (row && typeof row.id === 'string') {
            s.set(row.id, row as unknown as Record<string, unknown>);
          }
        }
      }
    },
    withExclusiveStorageLock: async <T>(_name: string, fn: () => Promise<T>) => fn(),
  };
});

import { attachmentService, type StoredAttachment } from './attachmentService';
import { noteService, NoteEditConflictError, extractAttachmentIdsFromNote, cleanupOrphanedAttachments } from './noteService';
import { useNoteStore } from '@/stores/note-store';
import { getNoteImageOriginal } from './noteImageOriginal';
import type { QuickNoteItem } from '@/types/workspace';
import { backupService, rewriteNotesAttachmentIds } from './backupService';
import { cryptoService } from './cryptoService';
import type { FMBackupFile, FMBackupPayload } from '../types/workspace';
import { BUYO_BACKUP_APP_NAME, FM_BACKUP_VERSION } from '../types/workspace';
import { STORES, idbPut, idbGetById } from './storage/indexedDb';
import { generateFileCardHtml, ensureHtml } from '../components/notes/quick-note/noteHelpers';
import { zIndexTokens } from '../lib/designTokens';

const ROOT_SRC = resolve(__dirname, '..');

describe('Note Attachment Integrity & Apple 2027 UI/60-120FPS Regression Suite', () => {
  beforeEach(() => {
    memStores.clear();
  });

  it('keeps shared bytes when an orphan scan races a newly committed note reference',async()=>{
    const doc = await attachmentService.saveAttachment(new File(['synthetic shared bytes'],'shared.txt',{type:'text/plain'}),'shared.txt');
    const raw = await idbGetById<StoredAttachment>(STORES.ATTACHMENTS,doc.id);
    const another=await attachmentService.saveAttachment(new File(['other synthetic bytes'],'other.txt',{type:'text/plain'}),'other.txt');
    faults.beforeWrite=()=>{
      const notes = memStores.get(STORES.NOTES) ?? new Map();
      memStores.set(STORES.NOTES,notes);
      notes.set('new-note',{id:'new-note',title:'Concurrent note',content:generateFileCardHtml(doc.id,'shared.txt','txt','22 B')});
    };
    expect(await cleanupOrphanedAttachments([doc.id,another.id])).toEqual([]);
    expect(await idbGetById(STORES.ATTACHMENTS,another.id)).toBeDefined();
    expect(await idbGetById(STORES.ATTACHMENTS,doc.id)).toEqual(raw);
    expect(memStores.get(STORES.NOTES)?.get('new-note')?.content).toContain(doc.id);
    memStores.get(STORES.NOTES)?.delete('new-note');
    expect(await cleanupOrphanedAttachments([doc.id,another.id,doc.id])).toEqual([doc.id,another.id]);
    expect(await idbGetById(STORES.ATTACHMENTS,another.id)).toBeUndefined();
    expect(await idbGetById(STORES.ATTACHMENTS,doc.id)).toBeUndefined();
  });

  it('1A: saveAttachment persists an immutable detached Blob (never raw File) and getAttachmentBlob self-heals unreadable legacy records from dataUrl', async () => {
    const rawFile = new File(['Hello Buyo Attachment Bytes'], 'BaoCao_PO.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    const saved = await attachmentService.saveAttachment(rawFile, rawFile.name);
    expect(saved.id.startsWith('att_')).toBe(true);
    expect(saved.size).toBe(rawFile.size);

    const stored = await idbGetById<StoredAttachment>(STORES.ATTACHMENTS, saved.id);
    expect(stored).toBeDefined();
    expect(stored?.blob).toBeInstanceOf(Blob);
    expect(stored?.blob instanceof File).toBe(false);
    expect(stored?.blob?.size).toBe(rawFile.size);

    // Simulate legacy record whose disk-backed File handle throws NotReadableError, with dataUrl fallback
    const legacyId = 'att_legacy_unreadable_1';
    const base64Payload = btoa('Recovered Legacy Content');
    const brokenBlob = {
      size: 24,
      type: 'text/plain',
      slice: () => ({
        arrayBuffer: () => Promise.reject(new DOMException('NotReadableError', 'NotReadableError')),
      }),
      arrayBuffer: () => Promise.reject(new DOMException('NotReadableError', 'NotReadableError')),
    } as unknown as Blob;

    await idbPut<StoredAttachment>(STORES.ATTACHMENTS, {
      id: legacyId,
      name: 'LegacyNote.txt',
      type: 'text/plain',
      size: 24,
      blob: brokenBlob,
      dataUrl: `data:text/plain;base64,${base64Payload}`,
      createdAt: new Date().toISOString(),
    });

    const recovered = await attachmentService.getAttachmentBlob(legacyId);
    expect(recovered).not.toBeNull();
    expect(await recovered!.blob.text()).toBe('Recovered Legacy Content');

    // Verify record was self-healed in IDB with a real detached Blob
    const healed = await idbGetById<StoredAttachment>(STORES.ATTACHMENTS, legacyId);
    expect(healed?.blob).toBeInstanceOf(Blob);
    expect(healed?.blob instanceof File).toBe(false);
  });

  it('1B: importFullBackup in replace mode auto-preserves referenced attachments when lightweight backup has 0 binaries', async () => {
    const file = new File(['Important PO Spec'], 'Spec_2026.pdf', { type: 'application/pdf' });
    const saved = await attachmentService.saveAttachment(file, file.name);

    const cardHtml = generateFileCardHtml(saved.id, file.name, 'pdf', saved.sizeStr);
    const payloadObj: FMBackupPayload = {
      links: [],
      accounts: [],
      stores: [],
      notes: [
        {
          id: 'note_lightweight_1',
          title: 'Ghi chú có tệp đính kèm',
          content: cardHtml,
          updatedAt: new Date().toISOString(),
          pinned: false,
        },
      ],
      activities: [],
      attachments: [],
      poOrders: [],
      poFiles: [],
      poFolders: [],
    };
    const payloadStr = JSON.stringify(payloadObj);
    const checksum = await cryptoService.sha256(payloadStr);
    const lightweightBackup: FMBackupFile = {
      header: {
        version: FM_BACKUP_VERSION,
        appName: BUYO_BACKUP_APP_NAME,
        exportedAt: new Date().toISOString(),
        checksum,
        encrypted: false,
        totalItems: {
          links: 0,
          accounts: 0,
          stores: 0,
          notes: 1,
          attachments: 0,
          poOrders: 0,
          poFiles: 0,
        },
      },
      payload: payloadStr,
    };

    // Intentionally omit preserveReferencedBinariesOnReplace to verify automatic protection
    const importRes = await backupService.importFullBackup(lightweightBackup, {
      conflictStrategy: 'replace',
      skipPreRestoreSnapshot: true,
    });

    expect(importRes.success).toBe(true);
    const stillPresent = await idbGetById<StoredAttachment>(STORES.ATTACHMENTS, saved.id);
    expect(stillPresent).toBeDefined();
    expect(stillPresent?.name).toBe('Spec_2026.pdf');
  });

  it('1C & 4: generateFileCardHtml preserves non-att_ IDs, emits undistorted data-icon-v="5", noteHelpers upgrades legacy cards & collapses spacers, and saveNote never wipes attachments', async () => {
    const html = generateFileCardHtml('custom_legacy_id_42', 'HopDong.docx', 'docx', '120 KB');
    expect(html).toContain('data-file-id="custom_legacy_id_42"');
    expect(html).toContain('data-icon-v="5"');
    expect(html).not.toContain('textLength=');
    expect(html).not.toContain('spacingAndGlyphs');
    expect(generateFileCardHtml('https://example.com/a.pdf', 'a.pdf', 'pdf', '10 KB')).toContain(
      'data-file-url="https://example.com/a.pdf"'
    );

    const noteHelpersSrc = readFileSync(resolve(ROOT_SRC, 'components/notes/quick-note/noteHelpers.ts'), 'utf8');
    expect(noteHelpersSrc).toContain('.apple-file-icon[data-icon-v="5"]');
    expect(noteHelpersSrc).toContain('isEmptySpacerP');
    expect(ensureHtml(html)).toContain('data-file-id="custom_legacy_id_42"');

    // Routine saveNote must NOT wipe STORES.ATTACHMENTS even if a transient save omits data-file-id
    const saved = await attachmentService.saveAttachment(new Blob(['keep-me'], { type: 'text/plain' }), 'Keep.txt');
    const savedNote = await noteService.saveNote({
      title: 'Test Note',
      content: generateFileCardHtml(saved.id, 'Keep.txt', 'txt', saved.sizeStr),
    });
    await noteService.saveNote({
      id: savedNote.id,
      title: 'Test Note',
      content: '<p>Transient text without card</p>',
    });
    const stillInIdb = await idbGetById<StoredAttachment>(STORES.ATTACHMENTS, saved.id);
    expect(stillInIdb).toBeDefined();
  });

  it('keeps HD preview and original in one guarded write; exact source lookup rejects wrong bytes and missing originals', async () => {
    const row = await noteService.saveNote({ title: 'Synthetic image', content: '<p>before</p>' });
    const original = new Blob(['exact immutable bytes'], { type: 'image/png' });
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await original.arrayBuffer())), b => b.toString(16).padStart(2, '0')).join('');
    const attachment = { id: 'att_img_fixture', name: 'original.png', type: 'image/png', size: original.size, hash, createdAt: row.createdAt, blob: original };
    const image = { id: 'img_fixture', name: 'original.png', url: 'data:image/png;base64,AA==', size: 1, createdAt: row.createdAt, originalAttachmentId: attachment.id, originalSize: original.size, originalSha256: hash };
    await expect(noteService.saveNote({ id: row.id, images: [image] })).rejects.toThrow('guarded write conflict');
    expect((await idbGetById<QuickNoteItem>(STORES.NOTES, row.id))?.images).toEqual([]);
    const committed = await noteService.saveNote({ id: row.id, images: [image] }, undefined, [attachment]);
    expect(extractAttachmentIdsFromNote(committed)).toContain(attachment.id);
    expect(await getNoteImageOriginal(image)).toBe(original);
    // A matching filename and size does not excuse a failed identity/hash check.
    await idbPut(STORES.ATTACHMENTS, { ...attachment, blob: new Blob(['x'.repeat(original.size)], { type: 'image/png' }) });
    await expect(getNoteImageOriginal(image)).rejects.toThrow('không khớp');
    await idbPut(STORES.ATTACHMENTS, attachment);
    const remapped = rewriteNotesAttachmentIds([committed], new Map([[attachment.id, 'att_canonical']]))[0];
    expect(remapped.images?.[0]).toMatchObject({ id: image.id, originalAttachmentId: 'att_canonical', originalSha256: hash });
    await expect(getNoteImageOriginal(remapped.images![0])).rejects.toThrow('Không tìm thấy ảnh gốc');
    // Legacy assets continue to download their stored data URL.
    expect(await getNoteImageOriginal({})).toBeUndefined();
  });

  it('stages document bytes without a write and commits only referenced documents atomically', async () => {
    const note = await noteService.saveNote({ title: 'Synthetic document', content: '<p>before</p>' });
    const source = new Blob(['synthetic staged data'], { type: 'text/plain' });
    const first = await attachmentService.prepareNoteAttachment(source, 'qa.txt');
    const second = await attachmentService.prepareNoteAttachment(source, 'qa-copy.txt');
    expect(first.record.id).toBe(second.record.id);
    expect(memStores.get(STORES.ATTACHMENTS)?.size ?? 0).toBe(0);
    const html = generateFileCardHtml(first.record.id, 'qa.txt', 'txt', first.sizeStr, 'occurrence-a');
    await expect(noteService.saveNote({ id: note.id, content: html })).rejects.toThrow('guarded write conflict');
    await expect(noteService.saveNote({ id: note.id, content: '<p>unrelated</p>' }, undefined,[first.record])).rejects.toThrow('không khớp');
    const saved = await noteService.saveNote({ id: note.id, content: html }, undefined, [first.record]);
    expect(saved.content).toContain('occurrence-a');
    expect(memStores.get(STORES.ATTACHMENTS)?.size).toBe(1);
    const other = await noteService.saveNote({ title: 'Other note' });
    const duplicate = await attachmentService.prepareNoteAttachment(source, 'qa-copy.txt');
    expect(duplicate.record.id).toBe(first.record.id);
    await noteService.saveNote({ id: other.id, content: generateFileCardHtml(duplicate.record.id, 'qa-copy.txt', 'txt', duplicate.sizeStr, 'occurrence-b') }, undefined, [duplicate.record]);
    expect(memStores.get(STORES.ATTACHMENTS)?.size).toBe(1);
    await expect(noteService.saveNote({ id: note.id, content: html }, undefined, [{...first.record, hash:'f'.repeat(64)}])).rejects.toThrow('không khớp');
    expect(memStores.get(STORES.ATTACHMENTS)?.get(first.record.id)?.hash).toBe(first.record.hash);
  });

  it('originals survive deduplicated full backup, lightweight replace, and a merge ID collision', async () => {
    const stamp = '2027-01-01T00:00:00.000Z';
    const originalA = new Blob(['AAAA'], { type: 'image/png' });
    const originalB = new Blob(['BBBB'], { type: 'image/png' });
    const hex = async (blob: Blob) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), b => b.toString(16).padStart(2, '0')).join('');
    const hashA = await hex(originalA), hashB = await hex(originalB);
    const attach = (id: string, blob: Blob, hash: string) => ({ id, name:'source.png', type:'image/png', size:blob.size, createdAt:stamp, blob, hash });
    const image = (id:string, ref:string, sha:string) => ({ id, name:'source.png', url:'data:image/png;base64,AA==', size:1, createdAt:stamp, originalAttachmentId:ref, originalSize:4, originalSha256:sha });
    const n1 = await noteService.saveNote({title:'Local', images:[image('img_a','att_img_a',hashA), image('img_b','att_img_b',hashA)]}, undefined, [attach('att_img_a',originalA,hashA),attach('att_img_b',originalA,hashA)]);
    const full = await backupService.generateBackupPayload();
    const snapshot = JSON.parse(full.payloadStr) as FMBackupPayload;
    expect(snapshot.attachments).toHaveLength(1);
    expect(snapshot.notes[0].images?.map(i=>i.originalAttachmentId)).toEqual(['att_img_a','att_img_a']);
    const light = await backupService.generateBackupPayload({ includeAttachments:false, includePOFiles:false });
    const restore = await backupService.restoreFromAutoSnapshot({payload:light.payloadStr, checksum:light.checksum, createdAt:stamp, counts:light.itemCounts}, {conflictStrategy:'replace',restoreSettings:false});
    expect(restore.success).toBe(true);
    const retained = await idbGetById<QuickNoteItem>(STORES.NOTES,n1.id);
    expect(await (await getNoteImageOriginal(retained!.images![1]))?.text()).toBe('AAAA');

    const incoming = {
      ...snapshot,
      manifest: undefined,
      notes: [{...n1,id:'note_incoming',title:'Incoming', images:[image('img_new','att_img_a',hashB)]}],
      attachments: [{id:'att_img_a',name:'source.png',type:'image/png',size:4,hash:hashB,createdAt:stamp,dataBase64:btoa('BBBB')}],
    };
    const payload = JSON.stringify(incoming);
    const merge:FMBackupFile={header:{version:FM_BACKUP_VERSION,appName:BUYO_BACKUP_APP_NAME,exportedAt:stamp,checksum:await cryptoService.sha256(payload),encrypted:false,totalItems:{...full.itemCounts,notes:1,attachments:1}},payload};
    const result=await backupService.importFullBackup(merge,{conflictStrategy:'overwrite',skipPreRestoreSnapshot:true,restoreSettings:false});
    expect(result.success).toBe(true);
    const local=await idbGetById<QuickNoteItem>(STORES.NOTES,n1.id);
    const newNote=[...memStores.get(STORES.NOTES)!.values()].find(n=>n.title==='Incoming') as unknown as QuickNoteItem;
    expect(newNote.images?.[0].originalAttachmentId).not.toBe('att_img_a');
    expect(await (await getNoteImageOriginal(local!.images![0]))?.text()).toBe('AAAA');
    expect(await (await getNoteImageOriginal(newNote.images![0]))?.text()).toBe('BBBB');
  });

  it('rejects incomplete or mismatched full backups, but labels lightweight restores that lack originals', async () => {
    const blob = new Blob(['source'], { type:'image/png' });
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), b => b.toString(16).padStart(2,'0')).join('');
    const attachment = { id:'att_img_missing', name:'source.png', type:'image/png', size:blob.size, hash, createdAt:'2027-01-01T00:00:00Z', blob };
    const image = { id:'img_missing', name:'source.png', url:'data:image/png;base64,AA==', size:1, createdAt:attachment.createdAt, originalAttachmentId:attachment.id, originalSize:blob.size, originalSha256:hash };
    const n = await noteService.saveNote({title:'Image', images:[image]}, undefined, [attachment]);
    const generated = await backupService.generateBackupPayload();
    expect(JSON.parse(generated.payloadStr).manifest.binaryCoverage).toEqual({attachments:'complete', poFiles:'complete'});
    const light = await backupService.generateBackupPayload({includeAttachments:false,includePOFiles:false});
    expect(JSON.parse(light.payloadStr).manifest.binaryCoverage).toEqual({attachments:'omitted',poFiles:'omitted'});
    await idbPut(STORES.ATTACHMENTS, {...attachment, blob:new Blob(['forged'],{type:'image/png'})});
    await expect(backupService.generateBackupPayload()).rejects.toThrow('Thiếu hoặc không khớp dữ liệu gốc');
    memStores.get(STORES.ATTACHMENTS)!.delete(attachment.id);
    await expect(backupService.buildVerifiedBackupEnvelope({includeAccountPasswords:false,includeSecrets:false})).rejects.toThrow('Thiếu hoặc không khớp dữ liệu gốc');
    // A valid envelope hash and consistent counts are insufficient: the
    // missing referenced binary is an additional mandatory check.
    const broken = JSON.parse(generated.payloadStr) as FMBackupPayload;
    broken.attachments=[];broken.manifest!.attachments={total:0,totalBytes:0};
    const payload=JSON.stringify(broken);
    const header={version:FM_BACKUP_VERSION,appName:BUYO_BACKUP_APP_NAME,exportedAt:attachment.createdAt,checksum:await cryptoService.sha256(payload),encrypted:false,totalItems:{...generated.itemCounts,attachments:0}};
    const envelope:FMBackupFile={header:{...header,headerChecksum:await backupService.computeHeaderChecksum(header)},payload};
    const rejected=await backupService.importFullBackup(envelope,{conflictStrategy:'replace',restoreSettings:false,skipPreRestoreSnapshot:true});
    expect(rejected.success).toBe(false);expect(rejected.verified).toBe(false);
    expect(rejected.errors.join(' ')).toContain('Thiếu hoặc không khớp dữ liệu gốc');
    expect(await idbGetById<QuickNoteItem>(STORES.NOTES,n.id)).toBeDefined();
    const partial=await backupService.restoreFromAutoSnapshot({payload:light.payloadStr,checksum:light.checksum,createdAt:attachment.createdAt,counts:light.itemCounts},{conflictStrategy:'replace',restoreSettings:false});
    expect(partial.success).toBe(true);expect(partial.verified).toBe(false);expect(partial.warnings?.join(' ')).toContain('chưa có trong thiết bị');
  });

  it('complete export validates missing generic note cards and PO original references, while light export is explicit', async () => {
    const file = await attachmentService.saveAttachment(new File(['document'],'qa.txt',{type:'text/plain'}),'qa.txt');
    await noteService.saveNote({title:'Doc',content:generateFileCardHtml(file.id,'qa.txt','txt',file.sizeStr)});
    await backupService.generateBackupPayload();
    memStores.get(STORES.ATTACHMENTS)!.delete(file.id);
    await expect(backupService.generateBackupPayload()).rejects.toThrow('Thiếu hoặc không khớp dữ liệu gốc');
    const light=await backupService.generateBackupPayload({includeAttachments:false,includePOFiles:false});
    expect(JSON.parse(light.payloadStr).manifest.binaryCoverage.attachments).toBe('omitted');
    memStores.get(STORES.NOTES)!.clear();
    await idbPut(STORES.PURCHASE_ORDERS,{id:'po_qa_missing',poNumber:'990001',items:[],fileRefId:'pofile_missing'});
    await expect(backupService.generateBackupPayload()).rejects.toThrow('1 liên kết chứng từ PO');
  });

  it('deduplicates only verified actual bytes; ID collisions cannot substitute a different generic attachment', async () => {
    const local = await attachmentService.saveAttachment(new File(['AAAA'],'same.txt',{type:'text/plain'}),'same.txt');
    const original = await idbGetById<StoredAttachment>(STORES.ATTACHMENTS,local.id);
    await noteService.saveNote({title:'Local file',content:generateFileCardHtml(local.id,'same.txt','txt',local.sizeStr)});
    const arrived = new Blob(['BBBB'],{type:'text/plain'});
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await arrived.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join('');
    const stamp='2027-01-01T00:00:00Z';
    const payload=JSON.stringify({links:[],accounts:[],stores:[],activities:[],poOrders:[],poFiles:[],notes:[{id:'note_other',title:'Incoming file',content:generateFileCardHtml(local.id,'same.txt','txt',local.sizeStr),updatedAt:stamp,pinned:false}],attachments:[{id:local.id,name:'same.txt',type:'text/plain',size:4,hash,dataBase64:btoa('BBBB'),createdAt:stamp}]});
    const header={version:FM_BACKUP_VERSION,appName:BUYO_BACKUP_APP_NAME,exportedAt:stamp,checksum:await cryptoService.sha256(payload),encrypted:false,totalItems:{links:0,accounts:0,stores:0,notes:1,todos:0,attachments:1}};
    const res=await backupService.importFullBackup({header,payload},{conflictStrategy:'skip',skipPreRestoreSnapshot:true,restoreSettings:false});
    expect(res.success).toBe(true);
    const incoming=await idbGetById<QuickNoteItem>(STORES.NOTES,'note_other');
    const newId=extractAttachmentIdsFromNote(incoming!)[0];
    expect(newId).not.toBe(local.id);
    expect(await (await idbGetById<StoredAttachment>(STORES.ATTACHMENTS,newId))!.blob!.text()).toBe('BBBB');
    expect(await original!.blob!.text()).toBe('AAAA');
    expect(await (await idbGetById<StoredAttachment>(STORES.ATTACHMENTS,local.id))!.blob!.text()).toBe('AAAA');
    // A stored hash is not proof that the local blob still matches. Import
    // a valid source into a separate ID rather than reuse corrupted bytes.
    await idbPut(STORES.ATTACHMENTS,{...original!,hash,blob:new Blob(['CCCC'],{type:'text/plain'})});
    const incoming2=JSON.parse(payload);incoming2.notes[0].id='note_other2';const payload2=JSON.stringify(incoming2);
    const res2=await backupService.importFullBackup({header:{...header,checksum:await cryptoService.sha256(payload2)},payload:payload2},{conflictStrategy:'skip',skipPreRestoreSnapshot:true,restoreSettings:false});
    expect(res2.success).toBe(true);
    const id2=extractAttachmentIdsFromNote(await idbGetById<QuickNoteItem>(STORES.NOTES,'note_other2'))[0];
    expect(id2).not.toBe(local.id);
    expect(await (await idbGetById<StoredAttachment>(STORES.ATTACHMENTS,id2))!.blob!.text()).toBe('BBBB');
  });

  it('keeps passphrase retry distinct from invalid encrypted metadata and never writes on wrong password', async () => {
    const n=await noteService.saveNote({title:'QA encryption',content:'<p>private synthetic</p>'});
    const passphrase=['qa','synthetic','local'].join('-');
    const {backupFile}=await backupService.buildVerifiedBackupEnvelope({passphrase,includeAccountPasswords:false,includeSecrets:false});
    const opts={conflictStrategy:'replace' as const,skipPreRestoreSnapshot:true,restoreSettings:false};
    const absent=await backupService.importFullBackup(backupFile,opts);
    expect(absent.passphraseRetry).toBe('required');expect(absent.success).toBe(false);
    const wrong=await backupService.importFullBackup(backupFile,{...opts,passphrase:'wrong-synthetic'});
    expect(wrong.passphraseRetry).toBe('authentication_failed');expect(wrong.success).toBe(false);
    expect((await idbGetById<QuickNoteItem>(STORES.NOTES,n.id))?.content).toBe('<p>private synthetic</p>');
    const payload=JSON.stringify({algorithm:'invalid'});
    const {headerChecksum:_old,...oldHeader}=backupFile.header;
    const header={...oldHeader,checksum:await cryptoService.sha256(payload)};
    const invalid=await backupService.importFullBackup({header:{...header,headerChecksum:await backupService.computeHeaderChecksum(header)},payload},{...opts,passphrase});
    expect(invalid.passphraseRetry).toBeUndefined();expect(invalid.success).toBe(false);
    const correct=await backupService.importFullBackup(backupFile,{...opts,passphrase});
    expect(correct.success).toBe(true);expect(correct.passphraseRetry).toBeUndefined();
  });

  it('autosave never overwrites from cache, resurrects a deleted note, or clobbers a concurrent PIN update', async () => {
    const note = await noteService.saveNote({title: 'Synthetic original', content: '<p>Original rich body</p>'});
    try {
      faults.failReadId = note.id;
      await expect(noteService.saveNote({id: note.id, title: 'Should not save'})).rejects.toThrow('authoritative read failure');
      faults.failReadId = '';
      expect((await idbGetById<QuickNoteItem>(STORES.NOTES, note.id))?.title).toBe('Synthetic original');
      faults.beforeWrite = () => {
        const raw = memStores.get(STORES.NOTES)!.get(note.id)!;
        memStores.get(STORES.NOTES)!.set(note.id, {...raw, isLocked: true, password: 'synthetic-sealed-PIN', updatedAt: '2026-12-31T11:00:00.000Z'});
      };
      await expect(noteService.saveNote({id: note.id, title: 'Concurrent stale edit'})).rejects.toThrow('guarded write conflict');
      const retained = await idbGetById<QuickNoteItem>(STORES.NOTES, note.id);
      expect(retained).toMatchObject({title: 'Synthetic original', isLocked: true, password: 'synthetic-sealed-PIN'});
      memStores.get(STORES.NOTES)!.delete(note.id);
      await expect(noteService.saveNote({id: note.id, title: 'Deleted autosave'})).rejects.toThrow('không còn tồn tại');
      expect(await noteService.getNoteById(note.id)).toBeNull();
    } finally { faults.failReadId = ''; faults.beforeWrite = undefined; }
  });

  it('pin and appearance metadata operations preserve undecodable sealed PINs and serialize repeated toggles', async () => {
    const row = await noteService.saveNote({title:'Metadata only', content:'<p>Keep unchanged</p>', pinned:false});
    const sealed = 'fmv2:invalid-ciphertext-for-fault-injection';
    await idbPut(STORES.NOTES, {...row, isLocked:true, password:sealed});
    await noteService.changeColor(row.id, 'blue');
    expect(await idbGetById(STORES.NOTES, row.id)).toMatchObject({password:sealed, isLocked:true, title:row.title, content:row.content, color:'blue'});
    await noteService.changeBackgroundStyle(row.id, 'graph');
    expect(await idbGetById(STORES.NOTES, row.id)).toMatchObject({password:sealed, isLocked:true});
    await noteService.changeAppearance(row.id, 'amber', 'plain');
    expect(await idbGetById(STORES.NOTES, row.id)).toMatchObject({password:sealed, isLocked:true});
    await Promise.all([noteService.togglePin(row.id),noteService.togglePin(row.id)]);
    expect(await idbGetById(STORES.NOTES, row.id)).toMatchObject({password:sealed, isLocked:true, pinned:false, content:row.content});
  });

  it('appearance changes never rewrite stale note bodies and a removed record cannot be resurrected', async () => {
    const row = await noteService.saveNote({title:'Original title', content:'<p>Original body</p>'});
    const read = vi.spyOn(noteService,'getNoteById').mockImplementationOnce(async id => {
      expect(id).toBe(row.id);
      await idbPut(STORES.NOTES,{...row,title:'Concurrent title',content:'<p>Concurrent edit</p>'});
      return row;
    });
    try {
      // Metadata should not use the getNoteById/cache path at all.
      await noteService.changeColor(row.id,'rose');
      expect(read).not.toHaveBeenCalled();
    } finally {read.mockRestore();}
    expect(await idbGetById(STORES.NOTES,row.id)).toMatchObject({title:row.title,content:row.content,color:'rose'});
    memStores.get(STORES.NOTES)!.delete(row.id);
    expect(await noteService.changeColor(row.id,'blue')).toBeNull();
    expect(await idbGetById(STORES.NOTES,row.id)).toBeUndefined();
  });

  it('checks the editor base, not just the latest raw transaction snapshot', async () => {
    const row = await noteService.saveNote({title:'Base title',content:'<p>Base body</p>'});
    await noteService.saveNote({id:row.id,content:'<p>Other tab body</p>'});
    await expect(noteService.saveNote({id:row.id,content:'<p>Stale draft</p>'},undefined,[],{content:row.content,noteType:row.noteType,isLocked:false}))
      .rejects.toBeInstanceOf(NoteEditConflictError);
    expect(await idbGetById(STORES.NOTES,row.id)).toMatchObject({content:'<p>Other tab body</p>'});
    // Independent field edits may merge without replacing the remote body.
    const updated = await noteService.saveNote({id:row.id,title:'Independent title'},undefined,[],{title:row.title,noteType:row.noteType,isLocked:false});
    expect(updated).toMatchObject({title:'Independent title',content:'<p>Other tab body</p>'});
    const idempotent=await noteService.saveNote({id:row.id,content:updated.content},undefined,[],{content:row.content});
    expect(idempotent.content).toBe(updated.content);
    await noteService.saveNote({id:row.id,isLocked:true,password:'synthetic-new-lock'});
    await expect(noteService.saveNote({id:row.id,content:'<p>Stale unlocked draft</p>'},undefined,[],{content:updated.content,isLocked:false}))
      .rejects.toBeInstanceOf(NoteEditConflictError);
    expect(await idbGetById(STORES.NOTES,row.id)).toMatchObject({content:updated.content,isLocked:true});
  });

  it('keeps a pending title base through a body save and authoritative refresh', async () => {
    const previous = useNoteStore.getState();
    const row = await noteService.saveNote({title:'Original title', content:'<p>Original body</p>'});
    try {
      useNoteStore.setState({notes:[row],noteSaveStatuses:{},noteRefreshRevisions:{}});
      useNoteStore.getState().markNoteDirty(row.id,'title');
      await noteService.saveNote({id:row.id,title:'Committed remote title'});
      await useNoteStore.getState().loadNotes({refresh:true});
      expect(useNoteStore.getState().notes.find(n=>n.id===row.id)?.title).toBe(row.title);
      await useNoteStore.getState().updateNote(row.id,{content:'<p>Independent body</p>'});
      expect(useNoteStore.getState().noteSaveStatuses[row.id]).toBe('dirty');
      await expect(useNoteStore.getState().updateNote(row.id,{title:'Stale draft title'})).rejects.toBeInstanceOf(NoteEditConflictError);
      expect(useNoteStore.getState().noteSaveStatuses[row.id]).toBe('error');
      expect(await idbGetById(STORES.NOTES,row.id)).toMatchObject({title:'Committed remote title',content:'<p>Independent body</p>'});
    } finally {
      await useNoteStore.getState().deleteNote(row.id);
      useNoteStore.setState(previous);
    }
  });

  it('PIN changes refuse a stale verified credential or a newly locked note', async () => {
    const row = await noteService.saveNote({title:'Lock guard',isLocked:false});
    await idbPut(STORES.NOTES,{...row,isLocked:true,password:'newer-hash'});
    await expect(noteService.saveNote({id:row.id,isLocked:false,password:''},{isLocked:true,password:'older-hash'}))
      .rejects.toThrow('Mã PIN hoặc trạng thái khóa đã thay đổi');
    await expect(noteService.saveNote({id:row.id,isLocked:true,password:'different-hash'},{isLocked:false,password:''}))
      .rejects.toThrow('Mã PIN hoặc trạng thái khóa đã thay đổi');
    expect(await idbGetById(STORES.NOTES,row.id)).toMatchObject({isLocked:true,password:'newer-hash'});
  });

  it('note deletion never uses the cache or removes a concurrently changed record', async () => {
    const note = await noteService.saveNote({title:'Delete guard',content:'<p>Keep until confirmed</p>'});
    try {
      faults.failReadId = note.id;
      await expect(noteService.deleteNote(note.id)).rejects.toThrow('authoritative read failure');
      faults.failReadId = '';
      faults.beforeWrite = () => {
        const raw = memStores.get(STORES.NOTES)!.get(note.id)!;
        memStores.get(STORES.NOTES)!.set(note.id,{...raw,title:'Concurrent edit'});
      };
      await expect(noteService.deleteNote(note.id)).rejects.toThrow('guarded write conflict');
      expect(await idbGetById(STORES.NOTES,note.id)).toMatchObject({title:'Concurrent edit'});
      await expect(noteService.deleteNote(note.id)).resolves.toBe(true);
      expect(await idbGetById(STORES.NOTES,note.id)).toBeUndefined();
    } finally {faults.failReadId='';faults.beforeWrite=undefined;}
  });

  it('a routine save retains hidden compartments of unmigrated protected notes', async () => {
    const row = {id:'legacy-protected', title:'Legacy', noteType:'checklist', content:'<p><strong>Keep this</strong></p>', checklistContent:'- [ ] Task', isLocked:true, createdAt:'2026-01-01', updatedAt:'2026-01-01'};
    await idbPut(STORES.NOTES, row);
    await noteService.saveNote({id:row.id, title:'Updated', content:'<p><br></p>', images:[], checklistContent:'- [x] Task'});
    expect(await idbGetById(STORES.NOTES, row.id)).toMatchObject({content:row.content, checklistContent:'- [x] Task', isLocked:true});
  });

  it('1D: getAttachmentBlob self-heals by unique normalized name + sizeStr and downloadAttachment returns boolean', async () => {
    const blob = new Blob(['Excel Data 12345'], { type: 'application/octet-stream' });
    const saved = await attachmentService.saveAttachment(blob, 'DonHang_Thang12.xlsx');

    const healed = await attachmentService.getAttachmentBlob('att_stale_missing_id', {
      name: '  donhang_thang12.xlsx ',
      sizeStr: saved.sizeStr,
    });
    expect(healed).not.toBeNull();
    expect(healed?.recoveredId).toBe(saved.id);

    const missingDownload = await attachmentService.downloadAttachment('att_truly_missing_xyz', 'Missing.pdf');
    expect(missingDownload).toBe(false);
  });

  it('2, 3, 4, 5: Static UI, z-index layering, AppleNotesBadge, and 60-120fps GPU motion invariants', () => {
    // Task 2: AppleNotesBadge uses useId() and AppShell renders it
    const appleIconSrc = readFileSync(resolve(ROOT_SRC, 'components/ui/AppleIcon.tsx'), 'utf8');
    const appShellSrc = readFileSync(resolve(ROOT_SRC, 'components/layout/AppShell.tsx'), 'utf8');
    expect(appleIconSrc).toContain('React.useId()');
    expect(appleIconSrc).not.toContain('id="notes-badge-yellow"');
    expect(appShellSrc).toContain('<AppleNotesBadge');

    // Task 3: inlineSearchDropdown z-index above quickNote & drawer, below spotlight
    expect(zIndexTokens.quickNoteSelection).toBeGreaterThan(zIndexTokens.quickNote);
    expect(zIndexTokens.quickNoteSelection).toBeLessThan(zIndexTokens.drawer);
    expect(zIndexTokens.quickNoteSelection).toBeLessThan(zIndexTokens.quickNoteSubmodal);
    expect(zIndexTokens.inlineSearchDropdown).toBeGreaterThan(zIndexTokens.quickNote);
    expect(zIndexTokens.inlineSearchDropdown).toBeGreaterThan(zIndexTokens.drawer);
    expect(zIndexTokens.inlineSearchDropdown).toBeLessThan(zIndexTokens.spotlight);
    const inlineSearchSrc = readFileSync(resolve(ROOT_SRC, 'components/ui/GlobalInlineSearch.tsx'), 'utf8');
    expect(inlineSearchSrc).toContain('zIndex: zIndexTokens.inlineSearchDropdown');

    // Task 4 & 5: QuickNoteWindow & index.css GPU-composited motion & zero reduced-motion kill switches
    const quickNoteSrc = readFileSync(resolve(ROOT_SRC, 'components/notes/QuickNoteWindow.tsx'), 'utf8');
    const indexCssSrc = readFileSync(resolve(ROOT_SRC, 'index.css'), 'utf8');

    expect(quickNoteSrc).not.toContain('transition-[right,bottom,width,height');
    expect(quickNoteSrc).toContain('pendingAttachmentActionRef');
    expect(quickNoteSrc).toContain('quicknote-attachment-missing');
    expect(quickNoteSrc).toContain('Đính kèm lại tệp');
    expect(quickNoteSrc).toContain('el.scrollLeft += e.deltaY');

    expect(indexCssSrc).toContain('max-width: 420px;');
    expect(indexCssSrc).toContain('width: calc(100% - 8px);');
    expect(indexCssSrc).toContain(':not(.apple-file-attachment):not(.apple-file-attachment *)');
    expect(indexCssSrc).toContain(':not(svg):not(svg *)');
    expect(indexCssSrc).not.toContain('prefers-reduced-motion: reduce');
    expect(quickNoteSrc).not.toContain('motion-reduce:');
    expect(appShellSrc).not.toContain('motion-reduce:');
  });

  it('6: Unified Apple 2027 attachment icons (AppleDocIcon & noteHelpers) + borderless lightbox/card + PO UX fixes', () => {
    const appleDocIconSrc = readFileSync(resolve(ROOT_SRC, 'components/notes/quick-note/AppleDocIcon.tsx'), 'utf8');
    const noteHelpersSrc = readFileSync(resolve(ROOT_SRC, 'components/notes/quick-note/noteHelpers.ts'), 'utf8');
    const appleDocGlyphsSrc = readFileSync(resolve(ROOT_SRC, 'components/notes/quick-note/appleDocGlyphs.ts'), 'utf8');
    const lightboxSrc = readFileSync(resolve(ROOT_SRC, 'components/notes/quick-note/FilePreviewLightbox.tsx'), 'utf8');
    const indexCssSrc = readFileSync(resolve(ROOT_SRC, 'index.css'), 'utf8');
    const poReminderSrc = readFileSync(resolve(ROOT_SRC, 'features/po/POReminderSettingsModal.tsx'), 'utf8');
    const poPageSrc = readFileSync(resolve(ROOT_SRC, 'features/po/PurchaseOrdersPage.tsx'), 'utf8');

    // Single source of truth for all 13 file icon variants
    expect(appleDocIconSrc).toContain("from './appleDocGlyphs'");
    expect(noteHelpersSrc).toContain("from './appleDocGlyphs'");
    expect(noteHelpersSrc).not.toContain('FILE_GLYPH_SVG');
    for (const variant of [
      'pdf',
      'word',
      'excel',
      'ppt',
      'exec',
      'archive',
      'backup',
      'image',
      'video',
      'audio',
      'code',
      'text',
      'default',
    ]) {
      expect(appleDocGlyphsSrc).toContain(`${variant}:`);
    }

    // Borderless FilePreviewLightbox & .apple-file-attachment
    expect(lightboxSrc).not.toMatch(/border(?:-[btlr])?\s+border-black/);
    expect(indexCssSrc).toMatch(/\.apple-file-attachment\s*\{[^}]*border:\s*none;/s);
    expect(indexCssSrc).toMatch(/\.dark\s+\.apple-file-attachment\s*\{[^}]*border:\s*none;/s);

    // POReminderSettingsModal: sentence-case headings + zero decorative ring-1 / border
    expect(poReminderSrc).toContain('Lịch nhắc giao hàng');
    expect(poReminderSrc).toContain('Kênh thông báo');
    expect(poReminderSrc).not.toContain('uppercase');
    expect(poReminderSrc).not.toMatch(/\bring-1\b/);
    expect(poReminderSrc).not.toMatch(/\bborder(?:-[btlr])?\s+border-/);

    // PurchaseOrdersPage: zero Bỏ chọn, right-aligned global actions, dedicated contextual selection bar, smart BulkMoveFolderControl + no-op guard
    expect(poPageSrc).not.toContain('Bỏ chọn');
    expect(poPageSrc).toContain('Thao tác hàng loạt cho đơn PO đã chọn');
    expect(poPageSrc).toContain('sm:justify-end sm:ml-auto');
    expect(poPageSrc).toContain('selectedFolderMembership');
    expect(poPageSrc).toContain('isAllInFolder');
    expect(poPageSrc).toContain('Đã ở đây');
    expect(poPageSrc).toContain('Chưa thuộc thư mục nào');
    expect(poPageSrc).toContain('if (movableIds.length === 0) return;');
    expect(poPageSrc).toContain('if (!changes.length) return;');
    expect(poPageSrc).toContain('movePOsToFolderWithReceipt(uniqueIds, targetFolderId)');
  });

  it('7: Smooth 60-120fps AppleCollapsible animation & borderless Apple 2027 polish across all expandable sections', () => {
    const collapsibleSrc = readFileSync(resolve(ROOT_SRC, 'components/ui/AppleCollapsible.tsx'), 'utf8');
    const aiKeysSrc = readFileSync(resolve(ROOT_SRC, 'features/settings/components/AiKeysTab.tsx'), 'utf8');
    const backupSrc = readFileSync(resolve(ROOT_SRC, 'features/settings/components/BackupTab.tsx'), 'utf8');
    const poReminderSrc = readFileSync(resolve(ROOT_SRC, 'features/po/POReminderSettingsModal.tsx'), 'utf8');
    const poViewSrc = readFileSync(resolve(ROOT_SRC, 'features/po/POViewSections.tsx'), 'utf8');
    const errorBoundarySrc = readFileSync(resolve(ROOT_SRC, 'components/ui/ErrorBoundary.tsx'), 'utf8');

    // AppleCollapsible core invariants
    expect(collapsibleSrc).toContain('grid-rows-[1fr]');
    expect(collapsibleSrc).toContain('grid-rows-[0fr]');
    expect(collapsibleSrc).toContain('duration-modal ease-spring');
    expect(collapsibleSrc).toContain('inert={!isExpanded || undefined}');
    expect(collapsibleSrc).not.toContain('motion-reduce:');
    expect(collapsibleSrc).not.toContain('prefers-reduced-motion');

    // AiKeysTab: 3 collapsible sections (27 providers, advanced panel, nested custom Base URL) + borderless inputs
    const aiCollapsibleCount = (aiKeysSrc.match(/<AppleCollapsible\b/g) || []).length;
    expect(aiCollapsibleCount).toBeGreaterThanOrEqual(3);
    expect(aiKeysSrc).not.toContain('advancedPanelPresence');
    expect(aiKeysSrc).not.toContain('border-black/[0.10]');

    // BackupTab, POReminderSettingsModal, POViewSections, ErrorBoundary all use AppleCollapsible
    expect(backupSrc).toContain('<AppleCollapsible open={isFolderSyncExpanded}');
    expect(poReminderSrc).toContain('<AppleCollapsible');
    expect(poViewSrc).toContain('<AppleCollapsible open={isExpanded} lazyUnmount>');
    expect(errorBoundarySrc).toContain('<AppleCollapsible open={this.state.showDetails}');
    expect(errorBoundarySrc).not.toContain('SFChevronUp');

    for (const src of [aiKeysSrc, backupSrc, poReminderSrc, poViewSrc, errorBoundarySrc]) {
      expect(src).not.toContain('motion-reduce:');
    }
  });

  it('8: PO column filters keep Số PO (poNumber) and Chi Nhánh / Ghi Chú (branch) strictly separated with zero key collision', () => {
    const popoverSrc = readFileSync(resolve(ROOT_SRC, 'features/po/POColumnFilterPopover.tsx'), 'utf8');
    const viewSectionsSrc = readFileSync(resolve(ROOT_SRC, 'features/po/POViewSections.tsx'), 'utf8');
    const activeStripSrc = readFileSync(resolve(ROOT_SRC, 'features/po/POActiveFilterStrip.tsx'), 'utf8');
    const poPageSrc = readFileSync(resolve(ROOT_SRC, 'features/po/PurchaseOrdersPage.tsx'), 'utf8');

    // Distinct popover keys and sort keys
    expect(popoverSrc).toContain("'poNumber' | 'branch'");
    expect(popoverSrc).toContain("activeKey === 'poNumber'");
    expect(popoverSrc).toContain("activeKey === 'branch'");
    expect(activeStripSrc).toContain("'poNumber' | 'branch'");
    expect(poPageSrc).toContain("deferredSortKey === 'branch'");

    // POViewSections must bind Số PO strictly to poNumber and Chi Nhánh / Ghi Chú strictly to branch
    const poNumberHeaderMatches = viewSectionsSrc.match(/label="Số PO"\s+popoverKey="poNumber"/g) || [];
    expect(poNumberHeaderMatches.length).toBe(2);
    expect(viewSectionsSrc).not.toMatch(/label="Số PO"\s+popoverKey="branch"/);
    expect(viewSectionsSrc).toMatch(/label="Chi Nhánh \/ Ghi Chú"\s+popoverKey="branch"/);
    expect(popoverSrc).not.toContain('Chỉ đơn cần kiểm tra');
    expect(popoverSrc).toContain('Tìm hoặc dán nhiều số PO...');
  });

  it('9: Smart PO Number filter supports multi-PO batch paste, numeric ranges, auto-detected series buckets, and note filter', () => {
    const samplePos = ['122879', '122883', '123731', '123732', '124299'];

    const buckets = buildPoSeriesBuckets(samplePos);
    expect(buckets).toEqual([
      { prefix: '122xxx', count: 2 },
      { prefix: '123xxx', count: 2 },
      { prefix: '124xxx', count: 1 },
    ]);
    expect(buildPoSeriesBuckets(['123001', '123002'])).toEqual([]);

    expect(getPoNumericBounds(samplePos)).toEqual({ min: '122879', max: '124299' });

    const tokens = parsePoNumberTokens('PO122879, #124299 123730-123735');
    expect(tokens).toHaveLength(3);
    const batchFilter = { ...EMPTY_PO_NUMBER_FILTER, query: 'PO122879, #124299 123730-123735' };
    expect(matchesPoNumberFilter('122879', false, batchFilter)).toBe(true);
    expect(matchesPoNumberFilter('123732', false, batchFilter)).toBe(true);
    expect(matchesPoNumberFilter('124299', false, batchFilter)).toBe(true);
    expect(matchesPoNumberFilter('122883', false, batchFilter)).toBe(false);

    const rangeFilter = { ...EMPTY_PO_NUMBER_FILTER, from: '123000', to: '124000' };
    expect(matchesPoNumberFilter('123731', false, rangeFilter)).toBe(true);
    expect(matchesPoNumberFilter('122879', false, rangeFilter)).toBe(false);
    expect(matchesPoNumberFilter('124299', false, rangeFilter)).toBe(false);

    const seriesNoteFilter = { ...EMPTY_PO_NUMBER_FILTER, prefix: '123xxx', hasNoteOnly: true };
    expect(matchesPoNumberFilter('123731', true, seriesNoteFilter)).toBe(true);
    expect(matchesPoNumberFilter('123731', false, seriesNoteFilter)).toBe(false);
    expect(matchesPoNumberFilter('124299', true, seriesNoteFilter)).toBe(false);
  });
});
