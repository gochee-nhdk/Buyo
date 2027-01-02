import { mock } from 'node:test';
import { getQuotaWriteFailures } from './storage/writeHealth.js';
import {
  sanitizeNoteHTML,
  safeJsonParse,
  backupService,
  isSupportedBackupFilename,
  rewriteAttachmentIdsInHtml,
  prepareAccountsForBackup,
  collectSecretsForBackup,
  collectExportSettings,
  MAX_IMPORT_BYTES,
} from './backupService.js';
import { scrubSensitivePasswordsFromPayload } from './localFolderBackup.js';
import { isRasterImageAttachment, noteService } from './noteService.js';
import { cryptoService, sha256HexBytes, bytesToBase64, base64ToBytes } from './cryptoService.js';
import {
  sanitizeCompanyProfile,
  hasCompanyProfile,
  decodeCompanyLogoPng,
  formatCompanyMetaLine,
  getCompanyProfile,
  saveCompanyProfile,
} from './companyProfileService.js';
import {
  initVault,
  sealSecret,
  unsealSecret,
  setCachedLocalSecret,
  getCachedLocalSecret,
  flushPendingVaultWrites,
  VAULT_V2_PREFIX,
  wipeVaultKeys,
  __resetVaultMemoryForTests,
} from './localSecretVault.js';
import {
  STORES,
  closeDatabaseConnection,
  closeStorageSyncChannel,
  idbGetAll,
  idbGetById,
  idbPut,
  idbReplaceAllStoresAtomic,
  idbMutateStoresAtomic,
  idbSnapshotAllStores,
} from './storage/indexedDb.js';
import {
  listAutoSnapshotMeta,
  getLatestAutoSnapshotMeta,
  readAutoSnapshotById,
  autoBackupManager,
  registerSnapshotPayloadProvider,
  registerWorkspaceSummaryProvider,
  MAX_AUTO_SNAPSHOTS,
  trimAutoSnapshots,
} from './autoBackupManager.js';
import { dataService } from './dataService.js';
import {
  loadCustomNoteTemplates,
  saveCustomNoteTemplate,
  clearCustomNoteTemplates,
} from '../components/notes/quick-note/noteTemplates.js';
import {
  shieldFormula,
  formatNotePlainContentForExcel,
  LOCKED_NOTE_MASK_PLACEHOLDER,
  excelService,
} from './excelService.js';
import { persistentStorage } from './storage/persistentStorage.js';
import { useUiStore } from '../stores/ui-store.js';
import { usePOStore } from '../stores/po-store.js';
import {
  BUYO_BACKUP_APP_NAME,
  FM_BACKUP_APP_NAME,
  FM_BACKUP_VERSION,
  type QuickNoteItem,
  type AccountItem,
  type FMBackupFile,
} from '../types/workspace.js';
import type { PurchaseOrderRecord, StoredPOFile } from '../types/po.js';

function assert(condition: boolean, testName: string) {
  if (condition) {
    console.log(`[PASS] ${testName}`);
  } else {
    console.error(`[FAIL] ${testName}`);
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// Real-Semantics In-Memory IndexedDB Harness (multi-DB, multi-store ACID tx + fault injection)
// ---------------------------------------------------------------------------
interface MockStoreSchema {
  keyPath: string | null;
  indexes: Map<string, string>;
  records: Map<string, any>;
}

interface MockDbState {
  name: string;
  version: number;
  stores: Map<string, MockStoreSchema>;
}

function installInMemoryIndexedDB() {
  const databases = new Map<string, MockDbState>();
  let injectQuotaErrorOnStore: string | null = null;
  let snapshotCapacity: number | null = null;
  let quotaFaultHits = 0;

  const cloneValue = (val: any): any => {
    if (val === null || val === undefined || typeof val !== 'object') return val;
    if (val instanceof Blob) return val;
    if (val instanceof Uint8Array) return new Uint8Array(val);
    if (typeof CryptoKey !== 'undefined' && val instanceof CryptoKey) return val;
    if (Array.isArray(val)) return val.map(cloneValue);
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = cloneValue(v);
    }
    return out;
  };

  const makeDomStringList = (names: () => string[]) => ({
    contains: (name: string) => names().includes(name),
    get length() {
      return names().length;
    },
    item: (idx: number) => names()[idx] ?? null,
    [Symbol.iterator]: () => names()[Symbol.iterator](),
  });

  const makeDbHandle = (dbState: MockDbState) => {
    const handle: any = {
      name: dbState.name,
      get version() {
        return dbState.version;
      },
      objectStoreNames: makeDomStringList(() => Array.from(dbState.stores.keys())),
      onversionchange: null,
      onclose: null,
      onerror: null,
      close() {},
      createObjectStore(name: string, opts?: { keyPath?: string }) {
        const schema: MockStoreSchema = {
          keyPath: opts?.keyPath ?? null,
          indexes: new Map(),
          records: new Map(),
        };
        dbState.stores.set(name, schema);
        return {
          createIndex(indexName: string, keyPath: string) {
            schema.indexes.set(indexName, keyPath);
          },
          indexNames: makeDomStringList(() => Array.from(schema.indexes.keys())),
        };
      },
      deleteObjectStore(name: string) {
        dbState.stores.delete(name);
      },
      transaction(storeNames: string | string[], mode: IDBTransactionMode = 'readonly') {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        // Snapshot working copies for true ACID commit/abort semantics
        const working = new Map<string, Map<string, any>>();
        for (const n of names) {
          const schema = dbState.stores.get(n);
          if (!schema) throw new Error(`Object store not found: ${n}`);
          const copy = new Map<string, any>();
          for (const [k, v] of schema.records.entries()) {
            copy.set(k, cloneValue(v));
          }
          working.set(n, copy);
        }

        const tx: any = {
          mode,
          error: null,
          oncomplete: null,
          onerror: null,
          onabort: null,
          aborted: false,
          finished: false,
          abort() {
            if (tx.finished) return;
            tx.aborted = true;
            tx.finished = true;
            queueMicrotask(() => {
              tx.onabort?.({ target: tx });
            });
          },
        };

        const pendingOps: Array<() => void> = [];
        let scheduled = false;

        const scheduleFinish = () => {
          if (scheduled) return;
          scheduled = true;
          queueMicrotask(() => {
            if (tx.finished) return;
            for (const op of pendingOps) {
              if (tx.aborted || tx.finished) return;
              op();
            }
            if (tx.aborted || tx.finished) return;
            if (mode === 'readwrite') {
              for (const [n, map] of working.entries()) {
                const schema = dbState.stores.get(n);
                if (schema) schema.records = map;
              }
            }
            tx.finished = true;
            tx.oncomplete?.({ target: tx });
          });
        };

        const makeReq = (executor: (req: any) => void) => {
          const req: any = { result: undefined, error: null, onsuccess: null, onerror: null };
          pendingOps.push(() => {
            try {
              executor(req);
              if (!tx.aborted) req.onsuccess?.({ target: req });
            } catch (err: any) {
              req.error = err;
              tx.error = err;
              tx.aborted = true;
              tx.finished = true;
              req.onerror?.({ target: req });
              tx.onerror?.({ target: tx });
              tx.onabort?.({ target: tx });
            }
          });
          scheduleFinish();
          return req;
        };

        tx.objectStore = (name: string) => {
          const schema = dbState.stores.get(name)!;
          const map = working.get(name)!;
          return {
            indexNames: makeDomStringList(() => Array.from(schema.indexes.keys())),
            createIndex(indexName: string, keyPath: string) {
              schema.indexes.set(indexName, keyPath);
            },
            getAllKeys() {
              return makeReq(req => {req.result=Array.from(map.keys());});
            },
            getAll() {
              return makeReq((req) => {
                req.result = Array.from(map.values()).map(cloneValue);
              });
            },
            openCursor() {
              const keys = Array.from(map.keys()).sort();
              let offset = 0;
              const req: any = { result: undefined, error: null, onsuccess: null, onerror: null };
              const next = () => {
                pendingOps.push(() => {
                  const key = keys[offset++];
                  req.result = key === undefined ? null : {
                    key,
                    value: cloneValue(map.get(key)),
                    continue: next,
                  };
                  req.onsuccess?.({ target: req });
                });
                scheduleFinish();
              };
              next();
              return req;
            },
            count() {
              return makeReq((req) => {
                req.result = map.size;
              });
            },
            get(key: string) {
              return makeReq((req) => {
                req.result = map.has(String(key)) ? cloneValue(map.get(String(key))) : undefined;
              });
            },
            add(value: any, explicitKey?: string) {
              return makeReq((req) => {
                if (injectQuotaErrorOnStore && injectQuotaErrorOnStore === name) {
                  quotaFaultHits++;
                  throw new DOMException('Simulated QuotaExceededError', 'QuotaExceededError');
                }
                const k = explicitKey !== undefined ? String(explicitKey)
                  : schema.keyPath ? String(value[schema.keyPath]) : String(Date.now());
                if(map.has(k))throw new DOMException('Duplicate IndexedDB key','ConstraintError');
                map.set(k,cloneValue(value));
                req.result=k;
              });
            },
            put(value: any, explicitKey?: string) {
              return makeReq((req) => {
                if (injectQuotaErrorOnStore && injectQuotaErrorOnStore === name) {
                  quotaFaultHits++;
                  const err = new DOMException('Simulated QuotaExceededError', 'QuotaExceededError');
                  throw err;
                }
                const k = explicitKey !== undefined
                  ? String(explicitKey)
                  : schema.keyPath
                  ? String(value[schema.keyPath])
                  : String(Date.now());
                if (name === 'snapshots' && snapshotCapacity !== null && !map.has(k) && map.size >= snapshotCapacity) {
                  throw new DOMException('Simulated full snapshot ring', 'QuotaExceededError');
                }
                map.set(k, cloneValue(value));
                req.result = k;
              });
            },
            delete(key: string) {
              return makeReq((req) => {
                map.delete(String(key));
                req.result = undefined;
              });
            },
            clear() {
              return makeReq((req) => {
                map.clear();
                req.result = undefined;
              });
            },
            index(indexName: string) {
              const keyPath = schema.indexes.get(indexName);
              return {
                get(key: any) {
                  return makeReq((req) => {
                    if (!keyPath) {
                      req.result = undefined;
                      return;
                    }
                    for (const val of map.values()) {
                      if (val && val[keyPath] === key) {
                        req.result = cloneValue(val);
                        return;
                      }
                    }
                    req.result = undefined;
                  });
                },
              };
            },
          };
        };

        return tx;
      },
    };
    return handle;
  };

  const mockFactory: any = {
    open(name: string, version = 1) {
      const req: any = { result: null, error: null, transaction: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        let dbState = databases.get(name);
        const needsUpgrade = !dbState || dbState.version < version;
        if (!dbState) {
          dbState = { name, version, stores: new Map() };
          databases.set(name, dbState);
        }
        const handle = makeDbHandle(dbState);
        req.result = handle;
        if (needsUpgrade) {
          dbState.version = version;
          req.transaction = {
            objectStore: (storeName: string) => {
              const schema = dbState!.stores.get(storeName)!;
              return {
                indexNames: makeDomStringList(() => Array.from(schema.indexes.keys())),
                createIndex(indexName: string, keyPath: string) {
                  schema.indexes.set(indexName, keyPath);
                },
              };
            },
          };
          req.onupgradeneeded?.({ target: req });
        }
        req.onsuccess?.({ target: req });
      });
      return req;
    },
    deleteDatabase(name: string) {
      const req: any = { onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        databases.delete(name);
        req.onsuccess?.({ target: req });
      });
      return req;
    },
    databases: async () => Array.from(databases.values()).map((d) => ({ name: d.name, version: d.version })),
  };

  const prevIdb = (globalThis as any).indexedDB;
  (globalThis as any).indexedDB = mockFactory;
  closeDatabaseConnection();

  return {
    databases,
    setQuotaFault(storeName: string | null) {
      injectQuotaErrorOnStore = storeName;
    },
    setSnapshotCapacity(limit: number | null) { snapshotCapacity = limit; },
    getQuotaFaultHits: () => quotaFaultHits,
    restore() {
      closeDatabaseConnection();
      (globalThis as any).indexedDB = prevIdb;
    },
  };
}

function installMockLocalStorage(options?: { failOnKey?: () => string | null; onFault?: () => void }) {
  const store = new Map<string, string>();
  const prev = (globalThis as any).localStorage;
  (globalThis as any).localStorage = {
    get length() {
      return store.size;
    },
    key: (i: number) => Array.from(store.keys())[i] ?? null,
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      if (options?.failOnKey && options.failOnKey() === k) {
        options.onFault?.();
        throw new DOMException('Simulated localStorage QuotaExceededError', 'QuotaExceededError');
      }
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
  return {
    store,
    restore() {
      (globalThis as any).localStorage = prev;
    },
  };
}

async function runTests() {
  const binaryFixture = Uint8Array.from({ length: 200003 }, (_, i) => (i * 71 + 13) % 256);
  const binaryEncoded = bytesToBase64(binaryFixture);
  const binarySha = await sha256HexBytes(binaryFixture);
  assert(await sha256HexBytes(base64ToBytes(binaryEncoded)) === binarySha,
    'BKP-01: Large base64 round trip preserves every byte');
  const nativeBase64Descriptor = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64');
  const nativeEncodeDescriptor = Object.getOwnPropertyDescriptor(Uint8Array.prototype, 'toBase64');
  try {
    Object.defineProperty(Uint8Array, 'fromBase64', { configurable: true, value: undefined });
    Object.defineProperty(Uint8Array.prototype, 'toBase64', { configurable: true, value: undefined });
    assert(bytesToBase64(binaryFixture) === binaryEncoded && await sha256HexBytes(base64ToBytes(binaryEncoded)) === binarySha &&
      await sha256HexBytes(base64ToBytes(binaryEncoded.replace(/.{1000}/g, '$&\n'))) === binarySha &&
      base64ToBytes('YQ').length === 1,
      'BKP-02: Chunked legacy decode handles boundaries, padding, whitespace and unpadded base64');
    let invalidRejected = false;
    try {
      base64ToBytes('AQ==AAAA');
    } catch { invalidRejected = true; }
    assert(invalidRejected, 'BKP-03: Chunked decode rejects invalid internal base64 padding');
  } finally {
    if (nativeBase64Descriptor) Object.defineProperty(Uint8Array, 'fromBase64', nativeBase64Descriptor);
    else Reflect.deleteProperty(Uint8Array, 'fromBase64');
    if (nativeEncodeDescriptor) Object.defineProperty(Uint8Array.prototype, 'toBase64', nativeEncodeDescriptor);
    else Reflect.deleteProperty(Uint8Array.prototype, 'toBase64');
  }

  console.log('=== BACKUP & RESTORE COMPREHENSIVE SECURITY, INTEGRITY & REAL-IDB TESTS ===\n');

  // 1. Adversarial HTML / XSS / SVG / MathML / Data-URI / CSS Sanitization for Notes
  const dirtyNote =
    '<p>Xin chào <script>alert("xss")</script> <strong>Buyo Enterprise</strong></p><img src="x" onerror="steal()"/>';
  const cleanNote = sanitizeNoteHTML(dirtyNote);
  assert(!cleanNote.includes('<script>'), '1.1: Strips <script> tags from note HTML');
  assert(!cleanNote.includes('onerror'), '1.2: Strips onerror handlers from note HTML');
  assert(cleanNote.includes('Buyo Enterprise'), '1.3: Preserves legitimate note text and markup');

  // 1.4 SVG XSS vectors
  const svgXss =
    '<svg onload="alert(1)"><animate onbegin="alert(2)" attributeName="x"/><foreignObject><script>alert(3)</script></foreignObject><use xlink:href="javascript:alert(4)"/></svg>';
  const cleanSvg = sanitizeNoteHTML(svgXss);
  assert(!/onload|onbegin|foreignobject|animate|xlink:href|<script|<use/i.test(cleanSvg), '1.4: Neutralizes SVG XSS vectors');

  // 1.5 MathML mXSS vectors
  const mathXss =
    '<math><mtext><script>alert(1)</script></mtext><annotation-xml encoding="text/html"><img src=x onerror=alert(2)></annotation-xml></math>';
  const cleanMath = sanitizeNoteHTML(mathXss);
  assert(!/<math|<mtext|annotation-xml|<script|onerror/i.test(cleanMath), '1.5: Strips MathML mXSS vectors completely');

  // 1.6 Data-URI & entity-encoded javascript: attacks
  const uriAttack =
    '<img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+"/>' +
    '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>' +
    '<a href="&#106;avascript:alert(1)">e1</a>' +
    '<a href="java&#x09;script:alert(2)">e2</a>' +
    '<img src="data:image/png;base64,iVBORw0KGgo=" alt="safe"/>';
  const cleanUri = sanitizeNoteHTML(uriAttack);
  assert(!cleanUri.includes('image/svg+xml'), '1.6a: Blocks data:image/svg+xml URI');
  assert(!cleanUri.includes('text/html'), '1.6b: Blocks data:text/html URI');
  assert(!/javascript:/i.test(cleanUri) && !cleanUri.includes('&#106;'), '1.6c: Blocks entity-encoded and tab-evaded javascript: URIs');
  assert(cleanUri.includes('data:image/png;base64,iVBORw0KGgo='), '1.6d: Preserves legitimate raster PNG data URI');

  // 1.7 CSS expression / url(javascript:) & iframe srcdoc
  const cssAndFrame =
    '<div style="width:expression(alert(1))">a</div>' +
    '<div style="background:url(javascript:alert(2))">b</div>' +
    '<iframe srcdoc="<script>alert(3)</script>"></iframe>';
  const cleanCss = sanitizeNoteHTML(cssAndFrame);
  assert(!/expression\s*\(|url\s*\(|<iframe|srcdoc|<script/i.test(cleanCss), '1.7: Strips CSS expression/url() injection and iframe srcdoc');

  // 1.8 Legitimate static geometric SVG icon preserved
  const safeCardIcon =
    '<button type="button" class="apple-img-delete-btn"><svg width="13" height="13" viewBox="0 0 14 14"><line x1="2.5" y1="2.5" x2="11.5" y2="11.5"/></svg></button>';
  const cleanCardIcon = sanitizeNoteHTML(safeCardIcon);
  assert(cleanCardIcon.includes('<svg') && cleanCardIcon.includes('<line'), '1.8: Preserves safe static geometric SVG icon markup');

  // 2-6. Payload & backward compatibility checks
  const sampleNotes: QuickNoteItem[] = [
    {
      id: 'note_1',
      title: 'Ghi chú nhà cung cấp',
      content: '<p>Danh sách NCC Đà Lạt uy tín</p>',
      checklistContent: '',
      noteType: 'note',
      color: 'amber',
      pinned: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'todo_1',
      title: 'Danh sách việc cần làm tuần này',
      content: '<p><br></p>',
      checklistContent: '- [ ] Kiểm kho lạnh\n- [ ] Đặt hàng rau củ',
      noteType: 'checklist',
      color: 'blue',
      pinned: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];
  const textNotes = sampleNotes.filter((n) => n.noteType !== 'checklist');
  const todoNotes = sampleNotes.filter((n) => n.noteType === 'checklist');
  const totalItems = {
    links: 10,
    accounts: 5,
    stores: 3,
    notes: textNotes.length,
    todos: todoNotes.length,
    attachments: 2,
  };
  assert(textNotes.length === 1 && todoNotes.length === 1, '3.1: Text note & checklist separation verified');

  // 8. Prototype Pollution & Deep Nesting DoS Resistance
  const protoPayload = '{"__proto__":{"pollutedBackup":true},"nested":{"constructor":{"prototype":{"evil":1}}},"ok":123}';
  const safeParsed = safeJsonParse<any>(protoPayload);
  assert(safeParsed.ok === 123, '8.1: safeJsonParse preserves legitimate fields');
  assert(!Object.prototype.hasOwnProperty.call(safeParsed, '__proto__'), '8.2: safeJsonParse strips __proto__');
  assert(!Object.prototype.hasOwnProperty.call(safeParsed.nested, 'constructor'), '8.3: safeJsonParse strips nested constructor');
  assert(({} as any).pollutedBackup === undefined && ({} as any).evil === undefined, '8.4: Object.prototype remains unpolluted');

  let deepJson = '{"leaf":1}';
  for (let i = 0; i < 25; i++) deepJson = `{"a":${deepJson}}`;
  let deepRejected = false;
  try {
    safeJsonParse(deepJson);
  } catch {
    deepRejected = true;
  }
  assert(deepRejected, '8.5: safeJsonParse rejects deeply nested JSON (> 20 levels)');

  // 9. Backup File Integrity Validation (v1.3 headerChecksum + legacy v1.0-v1.2 compat + 250MB guard)
  const payloadStr = JSON.stringify({
    links: [],
    accounts: [],
    stores: [],
    notes: sampleNotes,
    attachments: [],
    activities: [],
    settings: { theme: 'system' },
  });
  const validChecksum = await cryptoService.sha256(payloadStr);
  const baseValidHeader = {
    version: FM_BACKUP_VERSION,
    appName: BUYO_BACKUP_APP_NAME,
    exportedAt: new Date().toISOString(),
    checksum: validChecksum,
    encrypted: false,
    totalItems,
  };
  const validHeaderChecksum = await backupService.computeHeaderChecksum(baseValidHeader);
  const validBackup: FMBackupFile = {
    header: { ...baseValidHeader, headerChecksum: validHeaderChecksum },
    payload: payloadStr,
  };

  const makeMockFile = (content: string, sizeOverride?: number, name = 'test.buyobackup'): File => {
    const f = new File([content], name, { type: 'application/json' });
    if (sizeOverride !== undefined) {
      Object.defineProperty(f, 'size', { value: sizeOverride });
    }
    return f;
  };

  const validRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(validBackup)));
  assert(validRes.valid === true, '9.1a: Valid v1.3 .buyobackup (appName=BUYO + headerChecksum) passes validation');

  const legacyBackup: FMBackupFile = {
    header: { ...baseValidHeader, version: '1.2', appName: FM_BACKUP_APP_NAME },
    payload: payloadStr,
  };
  const legacyRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(legacyBackup), undefined, 'legacy.fmbackup'));
  assert(legacyRes.valid === true, '9.1b: Legacy v1.2 .fmbackup (without headerChecksum) stays 100% backward compatible');

  assert(
    isSupportedBackupFilename('Buyo_Backup_2026-12-20.buyobackup') &&
      isSupportedBackupFilename('FM_Workspace_Backup_2026-01-01.fmbackup') &&
      isSupportedBackupFilename('UPPER.BUYOBACKUP') &&
      isSupportedBackupFilename('Buyo_Backup_2026-12-22.buyobackup.json') &&
      isSupportedBackupFilename('Buyo_Backup_2026-12-22.buyobackup.txt') &&
      !isSupportedBackupFilename('notes.json'),
    '9.1c: Filename guard accepts .buyobackup/.fmbackup and rejects unrelated extensions'
  );

  // 9.2 Tampered payload AND tampered header rejected
  const tamperedBackup: FMBackupFile = {
    ...validBackup,
    payload: payloadStr.replace('Đà Lạt', 'Hacked'),
  };
  const tamperRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(tamperedBackup)));
  assert(tamperRes.valid === false && Boolean(tamperRes.error?.includes('Checksum')), '9.2a: Tampered payload rejected');

  const tamperedHeaderBackup: FMBackupFile = {
    ...validBackup,
    header: { ...validBackup.header, totalItems: { ...totalItems, links: 9999 } },
  };
  const tamperHeaderRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(tamperedHeaderBackup)));
  assert(tamperHeaderRes.valid === false && Boolean(tamperHeaderRes.error?.includes('Header')), '9.2b: Tampered header metadata rejected by v1.3 headerChecksum');

  // 9.3-9.5 Format & size guards (250 MB ceiling per BKP-02)
  assert(MAX_IMPORT_BYTES === 250 * 1024 * 1024, '9.5a: MAX_IMPORT_BYTES raised to 250 MB');
  const sixtyMbRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(validBackup), 60 * 1024 * 1024));
  assert(sixtyMbRes.valid === true, '9.5b: 60 MB workspace backup passes size guard');
  const hugeRes = await backupService.validateBackupFile(makeMockFile(JSON.stringify(validBackup), 251 * 1024 * 1024));
  assert(hugeRes.valid === false, '9.5c: Oversized backup (> 250 MB) rejected');
  const badMagicRes = await backupService.validateBackupFile(makeMockFile('NOT_JSON_FILE'));
  assert(badMagicRes.valid === false, '9.4a: Non-JSON magic bytes rejected');
  const brokenJsonRes = await backupService.validateBackupFile(makeMockFile('{"header": {'));
  assert(brokenJsonRes.valid === false, '9.4b: Truncated JSON rejected');

  // 9.6 Encrypted round-trip + AAD binding tamper rejection
  const aad = 'buyo-backup|1.3|BUYO|2026-12-23T00:00:00Z';
  const encPkg = await cryptoService.encrypt(payloadStr, 'FM-Backup-Secret-2026', aad);
  assert((await cryptoService.decrypt(encPkg, 'FM-Backup-Secret-2026', aad)) === payloadStr, '9.6a: AES-GCM-256 + AAD decrypts cleanly');
  let aadTamperRejected = false;
  try {
    await cryptoService.decrypt(encPkg, 'FM-Backup-Secret-2026', 'buyo-backup|1.3|BUYO|2099-01-01T00:00:00Z');
  } catch {
    aadTamperRejected = true;
  }
  assert(aadTamperRejected, '9.6b: Tampered AAD metadata cryptographically rejected by AES-GCM');

  // 10-11. data-file-id remap & raster image check
  const idMap = new Map<string, string>([['att_old', 'att_new']]);
  const remappedHtml = rewriteAttachmentIdsInHtml('<div data-file-id="att_old"></div><span data-file-id=\'att_old\'></span>', idMap);
  assert(remappedHtml.includes('data-file-id="att_new"') && remappedHtml.includes("data-file-id='att_new'"), '10.1: data-file-id references rewritten');
  assert(isRasterImageAttachment({ type: 'image/png', name: 'a.png' }) && !isRasterImageAttachment({ type: 'application/pdf', name: 'a.pdf' }), '11.1: Raster image check accurate');

  // 13. Secret policy & canonical settings collection
  const ls13 = installMockLocalStorage();
  try {
    await wipeVaultKeys();
    __resetVaultMemoryForTests();
    await initVault({ isLockEnabled: false });

    const sealedAccPass = await sealSecret('Bravo@Secret2026');
    const sampleAccounts: AccountItem[] = [
      {
        id: 'acc_1',
        software: 'Bravo ERP',
        username: 'buyer01',
        password: sealedAccPass,
        link: 'https://erp.company.com',
        note: 'ERP',
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ];
    let blockedUnenc = false;
    try {
      await prepareAccountsForBackup(sampleAccounts, { includeAccountPasswords: true, passphrase: '' });
    } catch {
      blockedUnenc = true;
    }
    assert(blockedUnenc, '13.1: Plaintext account password export blocked without passphrase');

    // Canonical localStorage keys test (BKP-04)
    ls13.store.set(
      'fm-ui-preferences',
      JSON.stringify({
        state: {
          theme: 'dark',
          lowPowerMode: false,
          exportExcelIncludePasswords: true,
          geminiApiKey: 'AIzaSyLEAKED',
          smtpPassword: 'secret-smtp-password',
          pinHash: 'pbkdf2$600000$abc',
        },
      })
    );
    ls13.store.set('fm_sidebar_collapsed', 'true');
    ls13.store.set('fm_today_strip_collapsed', 'true');
    ls13.store.set('buyo_analytics_opt_out', '1');
    ls13.store.set('fm_user_preferred_email_provider', 'outlook');
    ls13.store.set('gemini_preferred_model', 'gemini-4-hydrogen');
    await setCachedLocalSecret('fm_user_preferred_reminder_email', 'buyer@company.vn');
    await flushPendingVaultWrites();

    const exportedSettings = collectExportSettings();
    assert(
      exportedSettings.theme === 'dark' &&
        exportedSettings.exportExcelIncludePasswords === true &&
        exportedSettings.sidebarCollapsed === true &&
        exportedSettings.todayStripCollapsed === true &&
        exportedSettings.analyticsOptOut === true &&
        exportedSettings.preferredEmail === 'buyer@company.vn' &&
        exportedSettings.preferredEmailProvider === 'outlook' &&
        exportedSettings.preferredAiModel === 'gemini-4-hydrogen',
      '13.4a: collectExportSettings reads ALL canonical live localStorage keys (incl. vaulted reminder email & buyo_analytics_opt_out)'
    );
    assert(
      !('geminiApiKey' in exportedSettings) &&
        !('smtpPassword' in exportedSettings) &&
        !('pinHash' in exportedSettings),
      '13.4b: Exported settings NEVER include API keys, SMTP credentials, or PIN hashes'
    );

    // Encrypted secrets roundtrip (use low-entropy synthetic placeholder so secret scanners never false-positive)
    const sampleKeysPool = JSON.stringify([{ id: 'k1', name: 'Main', key: 'test-gemini-placeholder-01', isActive: true, status: 'active' }]);
    const sampleSmtp = JSON.stringify({ host: 'smtp.gmail.com', port: 465, user: 'buyo@example.com', pass: 'test-smtp-pass-01', configured: true });
    await setCachedLocalSecret('fm_gemini_api_keys_pool', sampleKeysPool);
    await setCachedLocalSecret('fm_user_smtp_vault', sampleSmtp);
    await flushPendingVaultWrites();

    const portableSecrets = await collectSecretsForBackup({ includeSecrets: true, passphrase: 'StrongPassword#2026' });
    assert(
      portableSecrets?.geminiApiKeysPool === sampleKeysPool &&
        portableSecrets?.smtpConfig === sampleSmtp &&
        portableSecrets?.preferredReminderEmail === 'buyer@company.vn',
      '13.5: collectSecretsForBackup unseals API key pool, SMTP vault, and reminder email'
    );
  } finally {
    await wipeVaultKeys();
    __resetVaultMemoryForTests();
    ls13.restore();
  }

  // 15. Local folder auto-backup scrubs passwords, locked note body (SEC-07), secrets & manifest password count
  const rawAutoPayload = JSON.stringify({
    accounts: [{ id: 'a1', software: 'SAP', username: 'k', password: 'plain-acc-password' }],
    notes: [
      { id: 'n1', title: 'Locked Note', content: '<p><b>Top Secret</b></p>', checklistContent: '- [ ] Secret checklist', taskReminders: [{ id: 'secret', taskText: 'Secret reminder', reminderAt: '2026-12-30' }], isLocked: true, password: 'plain-note-password', tags: ['Secret tag'], reminderAt: '2026-12-31', reminderEmail: 'private-note@example.invalid', reminderNotifyEmail: true },
      { id: 'n2', title: 'Public Note', content: '<p><b>Public Rich</b></p>', isLocked: false, password: '' },
    ],
    settings: { theme: 'light', preferredEmail: 'user@corp.vn' },
    secrets: { geminiApiKey: 'AIzaSySecret' },
    manifest: { accounts: { total: 1, favorites: 0, withPasswords: 1 } },
  });
  const scrubbedAuto = JSON.parse(scrubSensitivePasswordsFromPayload(rawAutoPayload));
  assert(scrubbedAuto.accounts[0].password === '', '15.1: Local folder scrubs account passwords');
  assert(scrubbedAuto.notes[0].password === '' && scrubbedAuto.notes[0].content.includes('[Ghi chú đã khóa bằng mã PIN]') && !scrubbedAuto.notes[0].content.includes('Top Secret'), '15.2: Local folder scrubs locked note password AND masks locked note body (SEC-07)');
  assert(scrubbedAuto.notes[0].checklistContent === '' && scrubbedAuto.notes[0].taskReminders.length === 0 &&
    !JSON.stringify(scrubbedAuto).includes('Secret checklist') && !JSON.stringify(scrubbedAuto).includes('Secret reminder'),
    '15.2b: Redacted legacy mixed notes do not leak private checklist/reminder text');
  assert(scrubbedAuto.notes[0].tags.length === 0 && scrubbedAuto.notes[0].reminderAt === null &&
    scrubbedAuto.notes[0].reminderEmail === null && !scrubbedAuto.notes[0].reminderNotifyEmail &&
    !JSON.stringify(scrubbedAuto).includes('Secret tag') && !JSON.stringify(scrubbedAuto).includes('private-note@example.invalid'),
    '15.2c: Plaintext mirror cannot expose locked note tags or reminder metadata');
  assert(scrubbedAuto.notes[1].content === '<p><b>Public Rich</b></p>', '15.3: Local folder preserves unlocked rich HTML note formatting');
  assert(!('secrets' in scrubbedAuto) && !('preferredEmail' in scrubbedAuto.settings) && scrubbedAuto.manifest.accounts.withPasswords === 0, '15.4: Local folder strips secrets, reminder email, and zeroes manifest.accounts.withPasswords');

  // 17. Company profile checks
  const cleanCo = sanitizeCompanyProfile({
    companyName: '  Công ty TNHH   Alpha  ',
    taxCode: '0312345678',
    logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
  });
  assert(hasCompanyProfile(cleanCo) && cleanCo.companyName === 'Công ty TNHH Alpha' && !cleanCo.logoDataUrl && formatCompanyMetaLine(cleanCo).includes('0312345678'), '17.1: Company profile sanitized');
  assert(decodeCompanyLogoPng('data:image/png;base64,AAAA') === null, '17.2: Rejects invalid PNG magic bytes');

  // =========================================================================
  // 18-24: REAL IN-MEMORY INDEXEDDB E2E TESTS (v1.3 FULL ROUNDTRIP, PO_FILES,
  //        CONFLICT MODES, LEGACY COMPAT, TAMPERING, QUOTA ATOMIC ROLLBACK!)
  // =========================================================================
  console.log('\n[Real IndexedDB E2E] Running full persistence, backup, restore & rollback suite...');

  let lsFaultKey: string | null = null;
  const mockIdb = installInMemoryIndexedDB();
  let rollbackFaultStore: string | null = null;
  const mockLs = installMockLocalStorage({
    failOnKey: () => lsFaultKey,
    onFault: () => {
      if (rollbackFaultStore) mockIdb.setQuotaFault(rollbackFaultStore);
    },
  });

  try {
    await wipeVaultKeys();
    __resetVaultMemoryForTests();
    await initVault({ isLockEnabled: false });

    // Seed realistic workspace across ALL 8 IndexedDB stores + ALL localStorage keys
    const attBytes = new TextEncoder().encode('Excel Binary Payload Sheet1 Row1');
    const attHash = await sha256HexBytes(attBytes);
    const attBlob = new Blob([attBytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

    const poPdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x42, 0x55, 0x59, 0x4f, 0x20, 0x50, 0x4f]); // %PDF-1.7\nBUYO PO
    const poPdfHash = await sha256HexBytes(poPdfBytes);
    const poPdfBlob = new Blob([poPdfBytes], { type: 'application/pdf' });

    const sealedAccPw = await sealSecret('SAP#Prod2026');
    const sealedNotePw = await sealSecret('NotePin#456');

    const poRecord: PurchaseOrderRecord = {
      id: 'po_1',
      poNumber: '20261223001',
      documentDate: '2026-12-23',
      deliveryDate: '2026-12-25',
      vendorCode: 'NCC01',
      vendorName: 'Công ty Thực phẩm Đà Lạt',
      items: [
        {
          lineNo: 1,
          internalCode: 'SP001',
          barcode: '893000000001',
          itemName: 'Rau xà lách thủy canh',
          qtyOrdered: 50,
          qtyReceived: null,
          uom: 'KG',
          unitPriceBeforeVat: 32000,
          discountPct: 0,
          unitPriceAfterDiscount: 32000,
          vatPct: 5,
          lineTotalBeforeVat: 1600000,
        },
      ],
      subtotalBeforeVat: 1600000,
      orderDiscountPct: 0,
      orderDiscountAmount: 0,
      subtotalAfterDiscount: 1600000,
      vatTotal: 80000,
      grandTotal: 1680000,
      status: 'scheduled',
      needsReview: false,
      discrepancyNotes: [],
      extractionMethod: 'pdf-vector',
      confidence: 0.99,
      sourceFileName: 'PO_20261223001.pdf',
      sourceHash: poPdfHash,
      fileRefId: 'pofile_orig_1',
      fileMimeType: 'application/pdf',
      createdAt: '2026-12-23T01:00:00Z',
      updatedAt: '2026-12-23T01:00:00Z',
    };

    const poFileRecord: StoredPOFile = {
      id: 'pofile_orig_1',
      poId: 'po_1',
      name: 'PO_20261223001.pdf',
      mimeType: 'application/pdf',
      size: poPdfBytes.byteLength,
      blob: poPdfBlob,
      hash: poPdfHash,
      createdAt: '2026-12-23T01:00:00Z',
    };

    // Include a duplicate PO file (same bytes, different ID) to verify dedup + fileRefId remap!
    const poRecordDupFile: PurchaseOrderRecord = {
      ...poRecord,
      id: 'po_2',
      poNumber: '20261223002',
      fileRefId: 'pofile_dup_2',
    };
    const poFileDupRecord: StoredPOFile = {
      ...poFileRecord,
      id: 'pofile_dup_2',
      poId: 'po_2',
    };

    await idbReplaceAllStoresAtomic({
      [STORES.LINKS]: [
        { id: 'link_1', hangMuc: 'Portal ERP', link: 'https://erp.buyo.vn', category: 'ERP', favorite: true, createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-20T00:00:00Z' },
      ],
      [STORES.ACCOUNTS]: [
        { id: 'acc_1', software: 'SAP', username: 'buyer_01', password: sealedAccPw, link: 'https://sap.buyo.vn', favorite: true, createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-20T00:00:00Z' },
      ],
      [STORES.STORES]: [
        { id: 'store_1', storeCode: 'FM01', address: '123 Lê Lợi, Q.1', type: 'Flagship', favorite: true, createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-20T00:00:00Z' },
      ],
      [STORES.NOTES]: [
        {
          id: 'note_rich_1',
          title: 'Hợp đồng NCC',
          content: '<p><b>Điều khoản</b></p><div data-file-id="att_dup_2"></div>',
          checklistContent: '',
          noteType: 'note',
          pinned: true,
          color: 'amber',
          isLocked: true,
          password: sealedNotePw,
          createdAt: '2026-12-20T00:00:00Z',
          updatedAt: '2026-12-20T00:00:00Z',
        },
        {
          id: 'todo_chk_1',
          title: 'Việc đầu ca',
          content: '<p><br></p>',
          checklistContent: '- [x] Chốt đơn PO\n- [ ] Kiểm kho lạnh',
          noteType: 'checklist',
          color: 'blue',
          createdAt: '2026-12-20T00:00:00Z',
          updatedAt: '2026-12-20T00:00:00Z',
        },
      ],
      [STORES.ATTACHMENTS]: [
        { id: 'att_1', name: 'BangGia.xlsx', type: attBlob.type, size: attBytes.byteLength, blob: attBlob, hash: attHash, createdAt: '2026-12-20T00:00:00Z' },
        { id: 'att_dup_2', name: 'BangGia_copy.xlsx', type: attBlob.type, size: attBytes.byteLength, blob: attBlob, hash: 'stale_wrong_hash', createdAt: '2026-12-20T00:00:00Z' },
      ],
      [STORES.ACTIVITIES]: [
        { id: 'act_1', timestamp: '2026-12-23T01:00:00Z', action: 'create', dataset: 'LINK', recordId: 'link_1', details: 'Thêm Portal ERP' },
      ],
      [STORES.PURCHASE_ORDERS]: [poRecord, poRecordDupFile],
      [STORES.PO_FILES]: [poFileRecord, poFileDupRecord],
    });

    // Seed all live localStorage preferences, company profile, custom templates, PO reminders, and vaulted secrets
    saveCompanyProfile({ companyName: 'CÔNG TY CỔ PHẦN BUYO', taxCode: '0319999999' }, { triggerSync: false });
    saveCustomNoteTemplate({
      id: 'tpl_custom_1',
      name: 'Mẫu chốt báo giá',
      subtitle: 'Gửi NCC',
      icon: 'cart',
      color: 'emerald',
      noteType: 'note',
      title: 'Báo giá tuần',
      contentHtml: '<p><strong>NCC:</strong> </p>',
    });
    mockLs.store.set('fm_po_reminder_settings_v1', JSON.stringify({ enabled: true, notifyHour: 7, notifyMinute: 30, notifyEmail: true, recipientEmail: 'po@buyo.vn' }));
    mockLs.store.set('fm_sidebar_collapsed', 'true');
    mockLs.store.set('fm_today_strip_collapsed', 'true');
    mockLs.store.set('buyo_analytics_opt_out', '1');
    mockLs.store.set('fm_user_preferred_email_provider', 'outlook');
    mockLs.store.set('gemini_preferred_model', 'gemini-4-hydrogen');
    mockLs.store.set('buyo_hidden_zalo_phones_v1', JSON.stringify(['0941160660', '0918696538']));
    useUiStore.setState({ theme: 'dark', lowPowerMode: true, lowPowerModeUserSet: true, exportExcelIncludePasswords: true });
    await setCachedLocalSecret('fm_user_preferred_reminder_email', 'alerts@buyo.vn');
    await setCachedLocalSecret('fm_gemini_api_keys_pool', JSON.stringify([{ id: 'gk1', name: 'Key1', key: 'AIzaSyRealKey999', isActive: true, status: 'active' }]));
    await setCachedLocalSecret('fm_user_smtp_vault', JSON.stringify({ host: 'smtp.gmail.com', port: 465, user: 'smtp@buyo.vn', pass: '16charapppass123', configured: true }));
    await flushPendingVaultWrites();

    let cleartextLockedRejected = false;
    try {
      await backupService.buildVerifiedBackupEnvelope({ includeAccountPasswords: false, includeSecrets: false });
    } catch (error) {
      cleartextLockedRejected = error instanceof Error && error.message.includes('ghi chú khóa PIN');
    }
    assert(cleartextLockedRejected, '17.3: Full manual backup cannot leak locked note content/attachments in plaintext even with credentials excluded');
    const encryptedWithoutAccounts = await backupService.buildVerifiedBackupEnvelope({
      includeAccountPasswords: false,
      includeSecrets: false,
      includeAttachments: true,
      passphrase: 'Synthetic-QA-Backup-Passphrase',
    });
    const encryptedHeader = encryptedWithoutAccounts.backupFile.header;
    const encryptedPlain = JSON.parse(await cryptoService.decrypt(
      JSON.parse(encryptedWithoutAccounts.backupFile.payload),
      'Synthetic-QA-Backup-Passphrase',
      `buyo-backup|${encryptedHeader.version}|${encryptedHeader.appName}|${encryptedHeader.exportedAt}`
    ));
    assert(encryptedHeader.encrypted && encryptedPlain.accounts[0].password === '' &&
      encryptedPlain.notes.find((note: QuickNoteItem) => note.id === 'note_rich_1')?.password === 'NotePin#456',
      '17.4: Encrypted backup excludes account password when requested but retains recoverable locked note PIN');

    // 18. Full v1.3 Encrypted Export -> Clean Wipe (Simulate Fresh Device) -> Full Restore Verification!
    const { backupFile: exportedV13, serialized: exportedJson } = await backupService.buildVerifiedBackupEnvelope({
      includeActivities: true,
      includeAccountPasswords: true,
      includeSecrets: true,
      includeAttachments: true,
      includePOFiles: true,
      passphrase: 'UltraSecureBuyo#2026!',
    });

    assert(exportedV13.header.version === '1.3' && exportedV13.header.encrypted === true, '18.1: Export builds verified v1.3 AES-GCM-256 envelope');
    assert(Boolean(exportedV13.header.headerChecksum), '18.2: Export binds headerChecksum authenticating header metadata');
    assert(exportedV13.header.totalItems.poOrders === 2 && exportedV13.header.totalItems.poFiles === 1, '18.3: Export includes PO_FILES and deduplicates identical PO PDFs by raw-byte SHA-256 (2 -> 1)');
    assert(exportedV13.header.totalItems.attachments === 1 && exportedV13.header.totalItems.customTemplates === 1, '18.4: Export deduplicates attachments by raw-byte SHA-256 (even with stale IDB hash) and includes custom templates');

    // Simulate brand new device (empty IDB, empty localStorage, fresh device vault key, default UI store)
    await idbReplaceAllStoresAtomic({
      [STORES.LINKS]: [],
      [STORES.ACCOUNTS]: [],
      [STORES.STORES]: [],
      [STORES.NOTES]: [],
      [STORES.ACTIVITIES]: [],
      [STORES.ATTACHMENTS]: [],
      [STORES.PURCHASE_ORDERS]: [],
      [STORES.PO_FILES]: [],
    });
    // A genuinely fresh device has no encrypted auto-snapshots under the
    // previous master key either. Keep the production missing-key guard intact.
    autoBackupManager.cancelPendingSync();
    for(const name of ['BUYO_AUTO_SNAPSHOTS_DB','FM_AUTO_SNAPSHOTS_DB']){
      await new Promise<void>((resolve,reject)=>{
        const request=indexedDB.deleteDatabase(name);
        request.onsuccess=()=>resolve();
        request.onerror=()=>reject(request.error);
      });
    }
    mockLs.store.clear();
    useUiStore.setState({ theme: 'light', lowPowerMode: false, lowPowerModeUserSet: false, exportExcelIncludePasswords: false });
    await wipeVaultKeys();
    __resetVaultMemoryForTests();
    await initVault({ isLockEnabled: false });

    const importFile = makeMockFile(exportedJson, undefined, 'Buyo_Backup_2026-12-23_Encrypted.buyobackup');
    const restoreRes = await backupService.importFullBackup(importFile, {
      conflictStrategy: 'replace',
      restoreSettings: true,
      restoreSecrets: true,
      passphrase: 'UltraSecureBuyo#2026!',
    });

    assert(restoreRes.success === true && restoreRes.verified === true, '18.5: Full v1.3 encrypted restore succeeds on clean device');
    assert(
      restoreRes.links === 1 &&
        restoreRes.accounts === 1 &&
        restoreRes.stores === 1 &&
        restoreRes.notes === 1 &&
        restoreRes.todos === 1 &&
        restoreRes.attachments === 1 &&
        restoreRes.poOrders === 2 &&
        restoreRes.poFiles === 1 &&
        restoreRes.customTemplates === 1 &&
        restoreRes.companyProfileRestored === true &&
        restoreRes.secretsRestored === true,
      '18.6: Restore counts cover ALL 8 IDB stores (incl. PO_FILES), company profile, custom templates & secrets'
    );

    // Verify restored binary PO PDF bytes match bit-for-bit and both POs point to valid PO_FILES entry!
    const restoredPOs = await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS);
    const restoredPOFiles = await idbGetAll<StoredPOFile>(STORES.PO_FILES);
    assert(restoredPOs.length === 2 && restoredPOFiles.length === 1, '18.7a: All POs and deduplicated PO_FILES committed atomically');
    assert(
      restoredPOs.every((po) => po.fileRefId === restoredPOFiles[0].id),
      '18.7b: Both PO records carry remapped valid fileRefId pointing to restored PO PDF'
    );
    const restoredPdfBytes = new Uint8Array(await restoredPOFiles[0].blob.arrayBuffer());
    assert(
      (await sha256HexBytes(restoredPdfBytes)) === poPdfHash && restoredPOFiles[0].hash === poPdfHash,
      '18.7c: Restored PO PDF binary bytes & raw-byte SHA-256 hash match bit-for-bit'
    );

    // Verify note attachment binary bytes + data-file-id remap + re-sealed account & note passwords!
    const restoredNotes = await idbGetAll<QuickNoteItem>(STORES.NOTES);
    const restoredRich = restoredNotes.find((n) => n.id === 'note_rich_1')!;
    const restoredAtts = await idbGetAll<any>(STORES.ATTACHMENTS);
    assert(
      restoredRich.content.includes(`data-file-id="${restoredAtts[0].id}"`) &&
        restoredAtts[0].hash === attHash &&
        restoredRich.password?.startsWith(VAULT_V2_PREFIX) &&
        (await unsealSecret(restoredRich.password)) === 'NotePin#456',
      '18.8: Note data-file-id remapped cleanly, attachment uses raw-byte SHA-256, locked note password re-sealed under new device key'
    );
    const restoredAccs = await idbGetAll<AccountItem>(STORES.ACCOUNTS);
    assert(
      restoredAccs[0].password?.startsWith(VAULT_V2_PREFIX) && (await unsealSecret(restoredAccs[0].password)) === 'SAP#Prod2026',
      '18.9: Account password decrypted across devices and re-sealed with target device AES-GCM-256 vault'
    );

    // Verify ALL canonical localStorage keys & Zustand stores hydrated cleanly without clobber!
    await flushPendingVaultWrites();
    assert(
      mockLs.store.get('buyo_analytics_opt_out') === '1' &&
        mockLs.store.get('fm_user_preferred_email_provider') === 'outlook' &&
        mockLs.store.get('fm_sidebar_collapsed') === 'true' &&
        mockLs.store.get('fm_today_strip_collapsed') === 'true' &&
        mockLs.store.get('gemini_preferred_model') === 'gemini-4-hydrogen' &&
        mockLs.store.get('buyo_hidden_zalo_phones_v1') === JSON.stringify(['0941160660', '0918696538']) &&
        (mockLs.store.get('fm_user_preferred_reminder_email') || '').startsWith(VAULT_V2_PREFIX) &&
        getCachedLocalSecret('fm_user_preferred_reminder_email') === 'alerts@buyo.vn' &&
        !mockLs.store.has('fm_preferred_email'),
      '18.10: ALL canonical localStorage keys restored (vaulted reminder email, buyo_analytics_opt_out, outlook provider, today strip, hiddenZaloPhones)'
    );
    const uiAfter = useUiStore.getState();
    assert(
      uiAfter.theme === 'dark' &&
        uiAfter.lowPowerMode === true &&
        uiAfter.lowPowerModeUserSet === true &&
        uiAfter.exportExcelIncludePasswords === true &&
        usePOStore.getState().reminderSettings.notifyHour === 7 &&
        getCompanyProfile().taxCode === '0319999999' &&
        loadCustomNoteTemplates().length === 1 &&
        loadCustomNoteTemplates()[0].name === 'Mẫu chốt báo giá',
      '18.11: Zustand useUiStore (zero persist clobber!), usePOStore.reminderSettings, Company Profile & Custom Templates restored'
    );
    assert(
      getCachedLocalSecret('fm_gemini_api_keys_pool').includes('AIzaSyRealKey999') &&
        getCachedLocalSecret('fm_user_smtp_vault').includes('16charapppass123'),
      '18.12: Encrypted API keys & SMTP vault restored cleanly on new device'
    );

    // 19. Legacy v1.2 Backup (without poFiles) Overwrite Preserves Local PO PDF fileRefId!
    const legacyV12Payload = JSON.stringify({
      links: [],
      accounts: [],
      stores: [],
      notes: [],
      attachments: [
        {
          id: 'legacy_att_1',
          name: 'Legacy.txt',
          type: 'text/plain',
          size: 5,
          dataBase64: bytesToBase64(new TextEncoder().encode('hello')),
          hash: await cryptoService.sha256(bytesToBase64(new TextEncoder().encode('hello'))), // old v1.2 base64-hash!
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
      activities: [],
      poOrders: [{ ...poRecord, vendorName: 'Updated Vendor v1.2', fileRefId: 'foreign_missing_ref' }],
      settings: { theme: 'dark' },
    });
    const legacyV12File: FMBackupFile = {
      header: {
        version: '1.2',
        appName: FM_BACKUP_APP_NAME,
        exportedAt: '2026-06-01T00:00:00Z',
        checksum: await cryptoService.sha256(legacyV12Payload),
        encrypted: false,
        totalItems: { links: 0, accounts: 0, stores: 0, notes: 0, todos: 0, attachments: 1, poOrders: 1 },
      },
      payload: legacyV12Payload,
    };
    const legacyImportRes = await backupService.importFullBackup(legacyV12File, {
      conflictStrategy: 'overwrite',
      restoreSettings: false,
      skipPreRestoreSnapshot: true,
    });
    assert(legacyImportRes.success === true && legacyImportRes.attachments === 1 && legacyImportRes.poOrders === 1, '19.1: Legacy v1.2 .fmbackup with base64-hashed attachment imports cleanly');
    const poAfterLegacy = (await idbGetAll<PurchaseOrderRecord>(STORES.PURCHASE_ORDERS)).find((p) => p.poNumber === '20261223001')!;
    const legacyAttInIdb = await idbGetById<any>(STORES.ATTACHMENTS, 'legacy_att_1');
    assert(
      poAfterLegacy.vendorName === 'Updated Vendor v1.2' &&
        poAfterLegacy.fileRefId === restoredPOFiles[0].id,
      '19.2: Overwriting PO from legacy backup without poFiles preserves existing local fileRefId (zero broken PDF!)'
    );
    assert(
      legacyAttInIdb?.hash === (await sha256HexBytes(new TextEncoder().encode('hello'))),
      '19.3: Legacy base64-hashed attachment is upgraded to raw-byte SHA-256 in IndexedDB'
    );

    // 20. Tampered per-blob SHA-256 hash inside v1.3 payload MUST be rejected without mutating DB!
    const corruptedBlobPayload = JSON.stringify({
      links: [{ id: 'should_not_exist', hangMuc: 'Bad', link: '', createdAt: '', updatedAt: '' }],
      accounts: [],
      stores: [],
      notes: [],
      attachments: [],
      activities: [],
      poOrders: [],
      poFiles: [
        {
          id: 'pf_bad',
          poId: 'po_1',
          name: 'tampered.pdf',
          mimeType: 'application/pdf',
          size: 4,
          dataBase64: bytesToBase64(new Uint8Array([1, 2, 3, 4])),
          hash: 'a'.repeat(64), // forged mismatching hash!
          createdAt: '2026-12-23T00:00:00Z',
        },
      ],
      settings: { theme: 'light' },
      manifest: {
        schemaVersion: '1.3',
        generatedAt: '2026-12-23T00:00:00Z',
        noteFormattingPreserved: true,
        binaryHashMode: 'raw-bytes',
        links: { total: 1, favorites: 0, categories: [] },
        accounts: { total: 0, favorites: 0, withPasswords: 0 },
        stores: { total: 0, favorites: 0 },
        notes: { total: 0, pinned: 0, locked: 0, withRichFormatting: 0, withImages: 0, withReminders: 0, totalTags: 0 },
        todos: { total: 0, completedTasks: 0, pendingTasks: 0, withReminders: 0 },
        attachments: { total: 0, totalBytes: 0 },
        poOrders: { total: 0, received: 0, active: 0 },
        poFiles: { total: 1, totalBytes: 4 },
        activities: { total: 0 },
        settingsKeys: ['theme'],
      },
    });
    const badBlobFile: FMBackupFile = {
      header: {
        version: '1.3',
        appName: BUYO_BACKUP_APP_NAME,
        exportedAt: '2026-12-23T00:00:00Z',
        checksum: await cryptoService.sha256(corruptedBlobPayload),
        encrypted: false,
        totalItems: { links: 1, accounts: 0, stores: 0, notes: 0, todos: 0, attachments: 0, poOrders: 0, poFiles: 1 },
      },
      payload: corruptedBlobPayload,
    };
    const badBlobRes = await backupService.importFullBackup(badBlobFile, {
      conflictStrategy: 'replace',
      skipPreRestoreSnapshot: true,
    });
    assert(
      badBlobRes.success === false &&
        Boolean(badBlobRes.errors[0]?.includes('checksum SHA-256')) &&
        (await idbGetAll<any>(STORES.LINKS)).some((l) => l.id === 'link_1') &&
        !(await idbGetAll<any>(STORES.LINKS)).some((l) => l.id === 'should_not_exist'),
      '20.1: Corrupted per-blob SHA-256 hash rejected cleanly with zero mutation to existing workspace'
    );

    // A manifest-compatible array count is not enough if one record is malformed.
    const malformed = JSON.parse(corruptedBlobPayload);
    delete malformed.poFiles[0].dataBase64;
    const malformedString = JSON.stringify(malformed);
    const malformedRes = await backupService.importFullBackup(
      { header: { ...badBlobFile.header, checksum: await cryptoService.sha256(malformedString) }, payload: malformedString },
      { conflictStrategy: 'replace', skipPreRestoreSnapshot: true }
    );
    assert(
      !malformedRes.success && malformedRes.recoveryStatus === 'unchanged' &&
        Boolean(malformedRes.errors[0]?.includes('thiếu dữ liệu nhị phân')) &&
        (await idbGetAll<any>(STORES.LINKS)).some((l) => l.id === 'link_1'),
      '20.2: Current manifest-compatible malformed PO attachment is rejected before any store write'
    );
    malformed.manifest.customTemplates = { total: 1 };
    malformed.customNoteTemplates = [];
    const wrongManifestString = JSON.stringify(malformed);
    const wrongManifestRes = await backupService.importFullBackup(
      { header: { ...badBlobFile.header, checksum: await cryptoService.sha256(wrongManifestString) }, payload: wrongManifestString },
      { conflictStrategy: 'replace', skipPreRestoreSnapshot: true }
    );
    assert(!wrongManifestRes.success && wrongManifestRes.errors[0]?.includes('mẫu ghi chú') === true,
      '20.3: Manifest template count cannot silently diverge from the actual backup payload');

    // 21. Simulated Mid-Import QuotaExceededError -> Atomic Rollback + Disk Safety Snapshot + Zero Vault RAM Poisoning!
    const beforeFaultStores = await idbSnapshotAllStores();
    const beforeFaultKeys = getCachedLocalSecret('fm_gemini_api_keys_pool');
    const beforeFaultSmtp = getCachedLocalSecret('fm_user_smtp_vault');

    // 21a: Fault DURING single atomic IDB transaction (on STORES.PO_FILES)
    const quotaHitsBefore = mockIdb.getQuotaFaultHits();
    mockIdb.setQuotaFault(STORES.PO_FILES);
    const idbQuotaRes = await backupService.importFullBackup(
      makeMockFile(exportedJson, undefined, 'fault.buyobackup'),
      {
        conflictStrategy: 'replace',
        restoreSettings: true,
        restoreSecrets: true,
        passphrase: 'UltraSecureBuyo#2026!',
      }
    );
    mockIdb.setQuotaFault(null);

    assert(
      idbQuotaRes.success === false &&
        idbQuotaRes.recoveryStatus === 'unchanged' &&
        Boolean(idbQuotaRes.errors[0]?.includes('QuotaExceededError')) &&
        mockIdb.getQuotaFaultHits() === quotaHitsBefore + 1 &&
        !idbQuotaRes.errors.some((error) => error.includes('Lỗi hoàn tác dữ liệu')),
      '21.1a: Mid-IDB QuotaExceededError aborts once, with no quota-failing redundant rollback'
    );
    assert(
      Boolean(idbQuotaRes.preRestoreSnapshotId) &&
        (await listAutoSnapshotMeta()).some((m) => m.id === idbQuotaRes.preRestoreSnapshotId),
      '21.1b: Disk-backed pre-restore safety snapshot saved into FM_AUTO_SNAPSHOTS_DB before mutating'
    );
    const afterIdbFaultStores = await idbSnapshotAllStores();
    const snapshotDigest = async (records: Record<string, unknown[]>) => {
      const result: Record<string, unknown[]> = {};
      for (const [name, items] of Object.entries(records)) {
        result[name] = await Promise.all(items.map(async (item) => {
          const normalized: Record<string, unknown> = {};
          for (const [key, value] of Object.entries(item as Record<string, unknown>)) {
            normalized[key] = value instanceof Blob ? await sha256HexBytes(new Uint8Array(await value.arrayBuffer())) : value;
          }
          return normalized;
        }));
      }
      return JSON.stringify(result);
    };
    const beforeFaultDigest = await snapshotDigest(beforeFaultStores);
    assert(
      await snapshotDigest(afterIdbFaultStores) === beforeFaultDigest &&
        getCachedLocalSecret('fm_gemini_api_keys_pool') === beforeFaultKeys &&
        !getCachedLocalSecret('fm_gemini_api_keys_pool').startsWith(VAULT_V2_PREFIX) &&
        getCachedLocalSecret('fm_user_smtp_vault') === beforeFaultSmtp,
      '21.1c: Aborted IDB transaction preserves all 9 stores, Blob digests and vault RAM cache'
    );

    // 21b: Fault AFTER IDB commit (during localStorage write) -> restoreWorkspaceSnapshot rolls back ALL 8 IDB stores + localStorage + vault RAM!
    lsFaultKey = 'fm_sidebar_collapsed';
    const postIdbFaultRes = await backupService.importFullBackup(
      makeMockFile(exportedJson, undefined, 'fault2.buyobackup'),
      {
        conflictStrategy: 'replace',
        restoreSettings: true,
        restoreSecrets: true,
        passphrase: 'UltraSecureBuyo#2026!',
        skipPreRestoreSnapshot: true,
      }
    );
    lsFaultKey = null;

    assert(
      postIdbFaultRes.success === false &&
        postIdbFaultRes.recoveryStatus === 'restored' &&
        Boolean(postIdbFaultRes.errors[0]?.includes('QuotaExceededError')) &&
        getCachedLocalSecret('fm_gemini_api_keys_pool') === beforeFaultKeys &&
        !getCachedLocalSecret('fm_gemini_api_keys_pool').startsWith(VAULT_V2_PREFIX) &&
        getCachedLocalSecret('fm_user_smtp_vault') === beforeFaultSmtp &&
        await snapshotDigest(await idbSnapshotAllStores()) === beforeFaultDigest,
      '21.2: Post-IDB QuotaExceededError triggers exact rollback of all 9 stores and vault cache'
    );

    // A second failure DURING recovery must not claim the original state was restored.
    lsFaultKey = 'fm_sidebar_collapsed';
    rollbackFaultStore = STORES.PO_FILES;
    const failedRollbackRes = await backupService.importFullBackup(
      makeMockFile(exportedJson, undefined, 'fault3.buyobackup'),
      {
        conflictStrategy: 'replace',
        restoreSettings: true,
        restoreSecrets: true,
        passphrase: 'UltraSecureBuyo#2026!',
        skipPreRestoreSnapshot: true,
      }
    );
    lsFaultKey = null;
    rollbackFaultStore = null;
    mockIdb.setQuotaFault(null);
    assert(
      failedRollbackRes.success === false &&
        failedRollbackRes.recoveryStatus === 'failed' &&
        Boolean(failedRollbackRes.errors[0]?.includes('KHÔNG thể xác nhận')) &&
        failedRollbackRes.errors.some((error) => error.includes('Lỗi hoàn tác dữ liệu')),
      '21.3: Failed recovery after commit is surfaced distinctly; no false preservation claim'
    );
    // Re-establish independent baseline for the remaining tests.
    await idbReplaceAllStoresAtomic(beforeFaultStores);

    // Estimate reports insufficient capacity before any IDB write.
    const navBeforeQuotaTest = (globalThis as any).navigator;
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { storage: { estimate: async () => ({ quota: 1, usage: 0 }) } },
      });
      const preflightResult = await backupService.importFullBackup(
        makeMockFile(exportedJson, undefined, 'preflight.buyobackup'),
        { conflictStrategy: 'replace', passphrase: 'UltraSecureBuyo#2026!', skipPreRestoreSnapshot: true }
      );
      assert(
        !preflightResult.success &&
          preflightResult.recoveryStatus === 'unchanged' &&
          preflightResult.errors.some((error) => error.includes('Dung lượng trống ước tính không đủ')) &&
          await snapshotDigest(await idbSnapshotAllStores()) === beforeFaultDigest,
        '21.4: Insufficient estimated quota stops before mutating all 9 workspace stores'
      );
    } finally {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navBeforeQuotaTest });
    }

    // Overwrite mode must not silently modify reminders or AI/SMTP secrets.
    const safeReminder = JSON.stringify({ enabled: false, notifyEmail: false });
    const originalReminder = mockLs.store.get('fm_po_reminder_settings_v1');
    mockLs.store.set('fm_po_reminder_settings_v1', safeReminder);
    const safeKeyPool = JSON.stringify([{ id: 'user-local-only', key: 'synthetic-not-used' }]);
    await setCachedLocalSecret('fm_gemini_api_keys_pool', safeKeyPool);
    const noSettingsRestore = await backupService.importFullBackup(
      makeMockFile(exportedJson, undefined, 'settings-off.buyobackup'),
      {
        conflictStrategy: 'overwrite',
        restoreSettings: false,
        passphrase: 'UltraSecureBuyo#2026!',
        skipPreRestoreSnapshot: true,
      }
    );
    assert(
      noSettingsRestore.success &&
        !noSettingsRestore.secretsRestored &&
        mockLs.store.get('fm_po_reminder_settings_v1') === safeReminder &&
        getCachedLocalSecret('fm_gemini_api_keys_pool') === safeKeyPool,
      '21.5: Overwrite with settings disabled and credentials not opted in leaves both intact'
    );
    await idbReplaceAllStoresAtomic(beforeFaultStores);
    if (originalReminder !== undefined) mockLs.store.set('fm_po_reminder_settings_v1', originalReminder);
    else mockLs.store.delete('fm_po_reminder_settings_v1');
    await setCachedLocalSecret('fm_gemini_api_keys_pool', beforeFaultKeys);

    // 22. Auto-Snapshot Metadata-Only Listing + On-Demand Restore Preserving Referenced Binaries
    const latestMeta = await getLatestAutoSnapshotMeta();
    assert(Boolean(latestMeta && latestMeta.id && latestMeta.checksum), '22.1: getLatestAutoSnapshotMeta returns metadata with ZERO decryption');
    // Corrupt workspace by adding unwanted link, then restore from pre-restore snapshot!
    await idbPut(STORES.LINKS, { id: 'unwanted_after_snap', hangMuc: 'Junk', link: '', createdAt: '', updatedAt: '' });
    const snapRestoreRes = await backupService.restoreFromAutoSnapshot(
      { id: latestMeta!.id, checksum: latestMeta!.checksum, createdAt: latestMeta!.createdAt, counts: latestMeta!.counts },
      { conflictStrategy: 'replace', restoreSettings: true }
    );
    const linksAfterSnap = await idbGetAll<any>(STORES.LINKS);
    const poFilesAfterSnap = await idbGetAll<StoredPOFile>(STORES.PO_FILES);
    assert(
      snapRestoreRes.success === true &&
        !linksAfterSnap.some((l) => l.id === 'unwanted_after_snap') &&
        poFilesAfterSnap.length === 1,
      '22.2: restoreFromAutoSnapshot decrypts on-demand, removes post-snapshot junk (replace mode), AND preserves referenced PO PDFs!'
    );
    const fullSnapRecord = await readAutoSnapshotById(latestMeta!.id);
    assert(Boolean(fullSnapRecord?.payload && fullSnapRecord.payload.length > 20), '22.3: readAutoSnapshotById decrypts single snapshot on demand');

    // 23. DATA-01 & DATA-02 & SEC-13 & SEC-07 Guards
    assert(
      shieldFormula(' =SUM(A1)') === "' =SUM(A1)" &&
        shieldFormula('\n+cmd|calc') === "'\n+cmd|calc" &&
        shieldFormula('Normal Co') === 'Normal Co',
      '23.1: shieldFormula blocks leading whitespace/newline formula injection (SEC-13)'
    );
    assert(
      formatNotePlainContentForExcel({ content: '<p>Top Secret</p>', images: [], isLocked: true }) === LOCKED_NOTE_MASK_PLACEHOLDER,
      '23.2: Locked note body is masked on Excel export (SEC-07)'
    );

    // Verify DATA-01: Excel update import NEVER overwrites sealed note password with plaintext!
    await excelService.executeImport(
      [
        {
          sheetName: 'GHI CHÚ',
          targetDataset: 'NOTE',
          totalRows: 1,
          validCount: 1,
          invalidCount: 0,
          duplicateCount: 1,
          rows: [{ title: 'Hợp đồng NCC', content: 'Updated note text', color: 'emerald', pinned: true, tags: ['updated'] }],
          errors: [],
        },
      ],
      'update'
    );
    const rawNoteAfterExcel = await idbGetById<QuickNoteItem>(STORES.NOTES, 'note_rich_1');
    assert(
      Boolean(rawNoteAfterExcel?.password?.startsWith(VAULT_V2_PREFIX)) &&
        (await unsealSecret(rawNoteAfterExcel?.password)) === 'NotePin#456',
      '23.3: Excel update import keeps locked note password sealed fmv2: in IDB (DATA-01 fixed!)'
    );

    // Atomic guarded writes: a failed revision guard cannot write either store,
    // and a successful check writes both in the same transaction.
    const qaGuardId = 'qa47-atomic-note';
    const qaGuardNote = { id: qaGuardId, title: 'QA guard', content: '<p>before</p>', createdAt: '2026-12-31', updatedAt: '2026-12-31' };
    const qaGuardLink = { id: 'qa47-atomic-link', hangMuc: 'QA guard', link: '' };
    await idbPut(STORES.NOTES, qaGuardNote);
    let guardRejected = false;
    try {
      await idbMutateStoresAtomic({
        [STORES.NOTES]: { puts: [{ ...qaGuardNote, content: '<p>after</p>' }], checks: [{ id: qaGuardId, test: () => false }] },
        [STORES.LINKS]: { puts: [qaGuardLink] },
      });
    } catch (err) { guardRejected = String(err).includes('cửa sổ khác'); }
    assert(guardRejected && (await idbGetById<QuickNoteItem>(STORES.NOTES, qaGuardId))?.content === qaGuardNote.content &&
      !(await idbGetById(STORES.LINKS, qaGuardLink.id)), '23.3a: failed guard aborts all stores before any write');
    await idbMutateStoresAtomic({
      [STORES.NOTES]: { puts: [{ ...qaGuardNote, content: '<p>after</p>' }], checks: [{ id: qaGuardId, test: record => (record as QuickNoteItem)?.content === qaGuardNote.content }] },
      [STORES.LINKS]: { puts: [qaGuardLink] },
    });
    assert((await idbGetById<QuickNoteItem>(STORES.NOTES, qaGuardId))?.content === '<p>after</p>' &&
      Boolean(await idbGetById(STORES.LINKS, qaGuardLink.id)), '23.3b: successful guard commits both stores atomically');
    await idbMutateStoresAtomic({ [STORES.NOTES]: { deletes:[qaGuardId] }, [STORES.LINKS]: { deletes:[qaGuardLink.id] } });

    // Verify DATA-02: noteService.saveNote preserves sealed note password even if unseal fails transiently!
    await noteService.saveNote({ id: 'note_rich_1', title: 'Hợp đồng NCC v2' });
    const rawNoteAfterSave = await idbGetById<QuickNoteItem>(STORES.NOTES, 'note_rich_1');
    assert(
      Boolean(rawNoteAfterSave?.password?.startsWith(VAULT_V2_PREFIX)) &&
        (await unsealSecret(rawNoteAfterSave?.password)) === 'NotePin#456',
      '23.4: noteService.saveNote preserves existing sealed password on partial edit (DATA-02 fixed!)'
    );

    // 24. DATA-05: persistentStorage always calls navigator.storage.persist() and preserves active SW shell cache
    const prevNav = (globalThis as any).navigator;
    let persistCalled = false;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        storage: {
          persisted: async () => false,
          persist: async () => {
            persistCalled = true;
            return true;
          },
          estimate: async () => ({ quota: 1000, usage: 0 }),
        },
        permissions: {
          query: async () => ({ state: 'granted' }),
        },
      },
    });
    try {
      const pRes = await persistentStorage.requestPersistence();
      const st = await persistentStorage.getStatus();
      assert(pRes.success === true && persistCalled === true, '24.1: requestPersistence always calls navigator.storage.persist() even when permissions.query says granted');
      assert(st.usagePercent === 0, '24.2: getStatus computes usagePercent=0 when usageBytes===0');
    } finally {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
    }

    // 25. Backward compatibility: legacy .buyobackup containing removed scannedDocs/scannedPages restores cleanly without error
    const legacyScannerPayload = JSON.stringify({
      links: [{ id: 'legacy_scan_link_1', hangMuc: 'Legacy Compatible Link', link: 'https://buyo.app', createdAt: '2026-12-24T00:00:00Z', updatedAt: '2026-12-24T00:00:00Z' }],
      accounts: [],
      stores: [],
      notes: [],
      attachments: [],
      activities: [],
      poOrders: [],
      scannedDocs: [{ id: 'sdoc_legacy_1', title: 'Old Scan Doc', pageIds: ['spage_legacy_1'], pageCount: 1 }],
      scannedPages: [{ id: 'spage_legacy_1', docId: 'sdoc_legacy_1', order: 0 }],
      settings: { theme: 'light' },
    });
    const legacyScannerFile: FMBackupFile = {
      header: {
        version: '1.3',
        appName: BUYO_BACKUP_APP_NAME,
        exportedAt: '2026-12-24T00:00:00Z',
        checksum: await cryptoService.sha256(legacyScannerPayload),
        encrypted: false,
        totalItems: { links: 1, accounts: 0, stores: 0, notes: 0, todos: 0, attachments: 0, poOrders: 0 },
      },
      payload: legacyScannerPayload,
    };
    const legacyScannerImportRes = await backupService.importFullBackup(legacyScannerFile, {
      conflictStrategy: 'merge',
      restoreSettings: false,
      skipPreRestoreSnapshot: true,
    });
    assert(
      legacyScannerImportRes.success === true &&
        legacyScannerImportRes.errors.length === 0 &&
        legacyScannerImportRes.links === 1,
      '25.1: Legacy .buyobackup containing removed scannedDocs/scannedPages restores cleanly without errors'
    );

    // 26. Dedicated snapshot DB quota failures must preserve existing recovery points,
    // remain visible independently of storage estimates, and clear only on committed writes.
    autoBackupManager.cancelPendingSync();
    let revision = 0;
    let providerCalls = 0;
    let summaryCalls = 0;
    registerWorkspaceSummaryProvider(async () => {
      summaryCalls += 1;
      return { totalLinks: 0, totalAccounts: 0, totalStores: 0 };
    });
    registerSnapshotPayloadProvider(async () => {
      providerCalls += 1;
      return {
        payloadStr: JSON.stringify({ revision }),
        checksum: `snapshot-regression-${revision}`,
        itemCounts: { notes: 1 },
      };
    });
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 1000 });
    try {
      for (let n = 0; n < MAX_AUTO_SNAPSHOTS; n++) {
        revision += 1;
        mock.timers.tick(1000);
        assert(await autoBackupManager.triggerSync('manual'), '26.1: manual snapshot committed');
      }
      const before = await listAutoSnapshotMeta();
      const beforePayloads = await Promise.all(before.map((meta) => readAutoSnapshotById(meta.id)));
      const priorTime = autoBackupManager.getLastBackupTime()?.getTime();
      assert(before.filter((meta) => meta.reason !== 'pre-restore').length === MAX_AUTO_SNAPSHOTS, '26.2: regular retention reached');
      const priorSafetyIds = before.filter((meta) => meta.reason === 'pre-restore').map((meta) => meta.id).sort();
      revision += 1;
      mock.timers.tick(1000);
      mockIdb.setQuotaFault('snapshots');
      try {
        assert(!(await autoBackupManager.triggerSync('manual')), '26.3: real snapshot quota refusal never reports success');
      } finally {
        mockIdb.setQuotaFault(null);
      }
      const afterFailure = await listAutoSnapshotMeta();
      assert(JSON.stringify(afterFailure) === JSON.stringify(before) &&
        JSON.stringify(await Promise.all(afterFailure.map((meta) => readAutoSnapshotById(meta.id)))) === JSON.stringify(beforePayloads),
        '26.4: failed replacement transaction rolls back retention deletes, preserves all old snapshots and payloads');
      assert(getQuotaWriteFailures().some((failure) => failure.store === 'snapshots') &&
        (await persistentStorage.getStatus()).quotaWriteFailures?.some((failure) => failure.store === 'snapshots') === true &&
        autoBackupManager.getLastBackupTime()?.getTime() === priorTime,
        '26.5: snapshot quota incident and last durable timestamp are truthful');
      await idbPut(STORES.LINKS, { id: 'qa_snapshot_unrelated_write', hangMuc: 'QA', link: '', createdAt: '', updatedAt: '' });
      assert(getQuotaWriteFailures().some((failure) => failure.store === 'snapshots'), '26.6: unrelated workspace write does not clear snapshot incident');
      mock.timers.tick(1000);
      mockIdb.setSnapshotCapacity(before.length);
      assert(await autoBackupManager.triggerSync('manual'), '26.7: atomic retention-before-put succeeds even at full ring capacity');
      const recovered = await listAutoSnapshotMeta();
      assert(recovered.filter((meta) => meta.reason !== 'pre-restore').length === MAX_AUTO_SNAPSHOTS &&
        JSON.stringify(recovered.filter((meta) => meta.reason === 'pre-restore').map((meta) => meta.id).sort()) === JSON.stringify(priorSafetyIds) &&
        !getQuotaWriteFailures().some((failure) => failure.store === 'snapshots'),
        '26.8: successful replacement rotates exactly the regular ring, preserves safety snapshots, clears incident');

      const durableTime = autoBackupManager.getLastBackupTime()?.getTime();
      mock.timers.tick(1000);
      assert(await autoBackupManager.triggerSync('manual') &&
        autoBackupManager.getLastBackupTime()?.getTime() === durableTime,
        '26.9: deduplicated manual check does not advance the durable timestamp');
      revision += 1;
      autoBackupManager.scheduleSync(60_000);
      const callsBeforeThrottle = providerCalls;
      const summaryBeforeThrottle = summaryCalls;
      mock.timers.tick(1000);
      assert(!(await autoBackupManager.triggerSync('auto')) &&
        providerCalls === callsBeforeThrottle &&
        autoBackupManager.getLastBackupTime()?.getTime() === durableTime,
        '26.10: throttled update does not claim a fresh backup');
      assert(summaryCalls === summaryBeforeThrottle, '26.10b: throttled update avoids all summary count and full-note reads');
      mock.timers.tick(5 * 60 * 1000 + 1);
      assert(await autoBackupManager.triggerSync('snapshot') &&
        (await getLatestAutoSnapshotMeta())?.checksum === `snapshot-regression-${revision}`,
        '26.11: throttled dirty change gets a real periodic snapshot when the interval expires');

      revision += 1;
      autoBackupManager.scheduleSync(60_000);
      mock.timers.tick(5 * 60 * 1000 + 1);
      mockIdb.setQuotaFault('snapshots');
      assert(!(await autoBackupManager.triggerSync('snapshot')), '26.12: automatic quota refusal retains dirty work');
      const callsAfterFailure = providerCalls;
      mock.timers.tick(1000);
      assert(!(await autoBackupManager.triggerSync('auto')) && providerCalls === callsAfterFailure,
        '26.13: cooldown prevents repeated encryption/write attempts after failure');
      mockIdb.setQuotaFault(null);
      mock.timers.tick(5 * 60 * 1000 + 1);
      assert(await autoBackupManager.triggerSync('snapshot') &&
        (await getLatestAutoSnapshotMeta())?.checksum === `snapshot-regression-${revision}`,
        '26.14: pending data retries automatically when failure cooldown expires');
      const beforeTrim = await listAutoSnapshotMeta();
      const newest = await readAutoSnapshotById(beforeTrim[0].id);
      assert(await trimAutoSnapshots(1) === beforeTrim.length - 1 &&
        JSON.stringify(await listAutoSnapshotMeta()) === JSON.stringify(beforeTrim.slice(0, 1)) &&
        JSON.stringify(await readAutoSnapshotById(beforeTrim[0].id)) === JSON.stringify(newest),
        '26.15: streamed metadata trim retains the newest recovery point and identical payload');

    } finally {
      mockIdb.setQuotaFault(null);
      mockIdb.setSnapshotCapacity(null);
      autoBackupManager.cancelPendingSync();
      registerSnapshotPayloadProvider(backupService.generateBackupPayload);
      registerWorkspaceSummaryProvider(() => dataService.getWorkspaceCountsFast());
      mock.timers.reset();
    }

    // 27. A real concurrent data mutation in the preflight window must not be
    // overwritten by an earlier backup baseline; unchanged other stores survive.
    const beforeConflict = await idbSnapshotAllStores();
    const originalConflictNote = await idbGetById<QuickNoteItem>(STORES.NOTES, 'note_rich_1');
    assert(Boolean(originalConflictNote), '27.0: Controlled conflict fixture exists');
    const concurrentNote = { ...originalConflictNote!, content: '<p>Concurrent edit survives restore</p>' };
    const navBeforeConflict = (globalThis as any).navigator;
    let injectedConcurrentWrite = false;
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { storage: { estimate: async () => {
          if (!injectedConcurrentWrite) {
            injectedConcurrentWrite = true;
            // Deliberately leave updatedAt unchanged: the guard checks fields, not only timestamps.
            await idbPut(STORES.NOTES, concurrentNote);
          }
          return { quota: 1024 ** 3, usage: 0 };
        } } },
      });
      const conflictResult = await backupService.importFullBackup(
        makeMockFile(exportedJson, undefined, 'concurrent.buyobackup'),
        { conflictStrategy: 'replace', passphrase: 'UltraSecureBuyo#2026!', skipPreRestoreSnapshot: true }
      );
      const expectedConflictState = { ...beforeConflict,
        [STORES.NOTES]: beforeConflict[STORES.NOTES].map((record) =>
          (record as QuickNoteItem).id === concurrentNote.id ? concurrentNote : record),
      };
      assert(injectedConcurrentWrite && !conflictResult.success &&
        conflictResult.recoveryStatus === 'unchanged' &&
        conflictResult.errors.some((error) => error.includes('Dữ liệu đã thay đổi')) &&
        await snapshotDigest(await idbSnapshotAllStores()) === await snapshotDigest(expectedConflictState),
        '27.1: Concurrent note edit aborts guarded restore before any other store changes');
    } finally {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navBeforeConflict });
      await idbReplaceAllStoresAtomic(beforeConflict);
      noteService.saveLocalStorageNotesDirect(beforeConflict[STORES.NOTES] as QuickNoteItem[]);
    }

    // Also guard a rollback-style write against an intervening edit following
    // the initial commit, rather than claiming successful recovery by clobbering it.
    const rollbackBase = await idbSnapshotAllStores();
    const stagedRollbackState = { ...rollbackBase,
      [STORES.NOTES]: rollbackBase[STORES.NOTES].map((record) =>
        (record as QuickNoteItem).id === concurrentNote.id ? { ...concurrentNote, content: '<p>Restored baseline</p>' } : record),
    };
    await idbReplaceAllStoresAtomic(stagedRollbackState, rollbackBase);
    await idbPut(STORES.NOTES, concurrentNote);
    let staleRollbackRejected = false;
    try {
      await idbReplaceAllStoresAtomic(rollbackBase, stagedRollbackState);
    } catch (error) {
      staleRollbackRejected = error instanceof Error && error.message.includes('Dữ liệu đã thay đổi');
    }
    assert(staleRollbackRejected &&
      (await idbGetById<QuickNoteItem>(STORES.NOTES, concurrentNote.id))?.content === concurrentNote.content,
      '27.2: Guarded rollback refuses to erase a newer concurrent edit');
    await idbReplaceAllStoresAtomic(rollbackBase);
    noteService.saveLocalStorageNotesDirect(rollbackBase[STORES.NOTES] as QuickNoteItem[]);

    // 27.3: a phantom row added after a clean restore captures its snapshot
    // must block the entire transaction, even if no previously touched row changed.
    const phantomBefore = await idbSnapshotAllStores();
    const phantomTarget = { ...phantomBefore,
      [STORES.NOTES]: phantomBefore[STORES.NOTES].filter((row) =>
        (row as QuickNoteItem).id !== concurrentNote.id) };
    const phantomNote = { ...concurrentNote, id: 'qa-phantom-note', content: '<p>Newly committed note</p>' };
    await idbPut(STORES.NOTES, phantomNote);
    const phantomExpected = await snapshotDigest(await idbSnapshotAllStores());
    let phantomRejected = false;
    try {
      await idbReplaceAllStoresAtomic(phantomTarget, phantomBefore, [STORES.NOTES]);
    } catch (error) {
      phantomRejected = error instanceof Error && error.message.includes('Dữ liệu đã thay đổi');
    }
    assert(phantomRejected && await snapshotDigest(await idbSnapshotAllStores()) === phantomExpected,
      '27.3: Whole-store precondition blocks phantom insert and preserves all data');
    await idbMutateStoresAtomic({ [STORES.NOTES]: { deletes: [phantomNote.id] } });
    // 27.4: verify an unchanged guard-only store, even when a separate store is written.
    const binaryBefore = await idbSnapshotAllStores();
    const guardedTarget = { ...binaryBefore, [STORES.NOTES]: phantomTarget[STORES.NOTES] };
    const guardBlob = new Blob(['synthetic guard source'], {type:'text/plain'});
    const lateBinary = { id:'qa-phantom-binary', name:'late.txt', type:guardBlob.type,
      size:guardBlob.size, hash:'late-fixture-hash', blob:guardBlob, createdAt:new Date().toISOString() };
    await idbPut(STORES.ATTACHMENTS, lateBinary);
    const binaryExpected = await snapshotDigest(await idbSnapshotAllStores());
    let binaryRejected = false;
    try {
      await idbReplaceAllStoresAtomic(guardedTarget, binaryBefore, [STORES.ATTACHMENTS]);
    } catch (error) {
      binaryRejected = error instanceof Error && error.message.includes('Dữ liệu đã thay đổi');
    }
    assert(binaryRejected && await snapshotDigest(await idbSnapshotAllStores()) === binaryExpected,
      '27.4: Guard-only binary store is checked in the same transaction');
    await idbMutateStoresAtomic({ [STORES.ATTACHMENTS]: { deletes: [lateBinary.id] } });
    // Strict guard with unchanged complete data must allow a valid commit.
    await idbReplaceAllStoresAtomic(binaryBefore, binaryBefore, [STORES.NOTES,STORES.ATTACHMENTS]);
    assert(await snapshotDigest(await idbSnapshotAllStores()) === await snapshotDigest(binaryBefore),
      '27.5: Unchanged guarded stores are accepted without data mutation');

    // 28. Restore a deliberately redacted local-folder mirror against the real
    // locked note fixture, and against a locked note that no longer exists locally.
    const originalLockedNote = (await idbGetById<QuickNoteItem>(STORES.NOTES, 'note_rich_1'))!;
    const keptAttachmentId = originalLockedNote.content.match(/data-file-id=["']([^"']+)["']/)?.[1];
    const originalLockedAttachment = keptAttachmentId
      ? await idbGetById<any>(STORES.ATTACHMENTS, keptAttachmentId) : null;
    assert(originalLockedNote.isLocked === true && Boolean(originalLockedAttachment?.blob),
      '28.0: Controlled locked note and its binary attachment exist');
    const absentLockedId = 'qa_no_local_locked_note';
    await idbPut(STORES.NOTES, { ...originalLockedNote, id: absentLockedId, content: '<p>Missing private data</p>' });
    const generatedMirror = await backupService.generateBackupPayload({ includeAttachments: false, includePOFiles: false });
    const redactedMirrorPayload = scrubSensitivePasswordsFromPayload(generatedMirror.payloadStr);
    await idbMutateStoresAtomic({ [STORES.NOTES]: { deletes: [absentLockedId] } });
    const mirrorBaseline = await idbSnapshotAllStores();
    const mirrorFile: FMBackupFile = {
      header: {
        version: FM_BACKUP_VERSION,
        appName: BUYO_BACKUP_APP_NAME,
        exportedAt: new Date().toISOString(),
        checksum: await cryptoService.sha256(redactedMirrorPayload),
        encrypted: false,
        totalItems: generatedMirror.itemCounts,
      },
      payload: redactedMirrorPayload,
    };
    for (const strategy of ['overwrite', 'replace', 'merge', 'skip'] as const) {
      const result = await backupService.importFullBackup(mirrorFile, {
        conflictStrategy: strategy,
        skipPreRestoreSnapshot: true,
      });
      const preservedNote = await idbGetById<QuickNoteItem>(STORES.NOTES, originalLockedNote.id);
      const preservedAttachment = await idbGetById<any>(STORES.ATTACHMENTS, keptAttachmentId!);
      assert(result.success && (result.warnings?.length ?? 0) >= 2 &&
        preservedNote?.content === originalLockedNote.content &&
        preservedNote?.password === originalLockedNote.password &&
        preservedNote?.isLocked === true &&
        !await idbGetById(STORES.NOTES, absentLockedId) &&
        Boolean(preservedAttachment?.blob) &&
        await sha256HexBytes(new Uint8Array(await preservedAttachment.blob.arrayBuffer())) ===
          await sha256HexBytes(new Uint8Array(await originalLockedAttachment.blob.arrayBuffer())),
        `28.1 (${strategy}): Redacted mirror preserves original locked note, PIN and exact attachment bytes; absent private note explicitly skipped`);
      await idbReplaceAllStoresAtomic(mirrorBaseline);
      noteService.saveLocalStorageNotesDirect(mirrorBaseline[STORES.NOTES] as QuickNoteItem[]);
    }
    // A validly checksummed redacted payload must not overwrite a retained
    // locked note's binary via an attachment ID collision in a different group.
    const collisionData = new TextEncoder().encode('QA intentionally different file');
    const collisionPayload = JSON.parse(redactedMirrorPayload);
    collisionPayload.attachments = [{
      id: keptAttachmentId, name: 'QA-collision.txt', type: 'text/plain',
      size: collisionData.length, dataBase64: Buffer.from(collisionData).toString('base64'),
      hash: await sha256HexBytes(collisionData), createdAt: new Date().toISOString(),
    }];
    collisionPayload.manifest.attachments = { total: 1, totalBytes: collisionData.length };
    const collisionStr = JSON.stringify(collisionPayload);
    const collisionFile: FMBackupFile = {
      ...mirrorFile,
      header: { ...mirrorFile.header, totalItems: { ...mirrorFile.header.totalItems, attachments: 1 },
        checksum: await cryptoService.sha256(collisionStr) },
      payload: collisionStr,
    };
    for (const strategy of ['overwrite', 'replace'] as const) {
      const blockedCollision = await backupService.importFullBackup(collisionFile, {
        conflictStrategy: strategy, skipPreRestoreSnapshot: true,
      });
      const retained = await idbGetById<any>(STORES.ATTACHMENTS, keptAttachmentId!);
      const retainedNote = await idbGetById<QuickNoteItem>(STORES.NOTES, originalLockedNote.id);
      assert(!blockedCollision.success && blockedCollision.errors.some(message => message.includes('xung đột')) &&
        retainedNote?.password === originalLockedNote.password && retainedNote?.content === originalLockedNote.content &&
        await sha256HexBytes(new Uint8Array(await retained.blob.arrayBuffer())) ===
          await sha256HexBytes(new Uint8Array(await originalLockedAttachment.blob.arrayBuffer())),
        `28.2 (${strategy}): forged collision cannot overwrite a retained locked note attachment`);
    }
    autoBackupManager.cancelPendingSync();

    clearCustomNoteTemplates({ triggerSync: false });
  } finally {
    closeStorageSyncChannel();
    await wipeVaultKeys();
    __resetVaultMemoryForTests();
    mockLs.restore();
    mockIdb.restore();
  }

  console.log('\n=== ALL BACKUP, RESTORE, INTEGRITY & REAL-IDB ATOMICITY TESTS PASSED! ===');
}

runTests().catch((err) => {
  console.error('❌ Backup test failed:', err);
  process.exit(1);
});
