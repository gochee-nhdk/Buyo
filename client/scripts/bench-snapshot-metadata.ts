/**
 * Synthetic clone-pressure microbenchmark (not a browser IndexedDB benchmark).
 * Run separately per mode, e.g. node --expose-gc --import tsx
 * scripts/bench-snapshot-metadata.ts getAll
 *
 * Both modes use the same seven 8 MiB synthetic encrypted-payload strings and
 * copy them with structuredClone. The cursor case runs the production metadata
 * scanner with a request-shaped asynchronous mock to sample heap and elapsed time.
 */
import { randomBytes } from 'node:crypto';
import { scanSnapshotMetadata, type AutoSnapshotRecord, type AutoSnapshotMeta } from '../src/services/autoBackupManager';
const mode = process.argv[2];
if (mode !== 'getAll' && mode !== 'cursor') throw new Error('Choose getAll or cursor');
const rows: AutoSnapshotRecord[] = Array.from({ length: 7 }, (_, i) => ({
  id: String(i), createdAt: new Date(i).toISOString(), checksum: String(i), counts: { notes: 1 },
  payload: randomBytes(6 * 1024 * 1024).toString('base64'),
}));
global.gc?.();
const initial = process.memoryUsage().heapUsed;
let peak = initial;
const sample = () => { peak = Math.max(peak, process.memoryUsage().heapUsed); };
const start = performance.now();
let result: AutoSnapshotMeta[];
if (mode === 'getAll') {
  const bulk = structuredClone(rows);
  sample();
  result = bulk.map(({ id, createdAt, checksum, counts }) => ({ id, createdAt, checksum, counts }));
} else {
  result = await new Promise<AutoSnapshotMeta[]>((resolve, reject) => {
    let i = 0;
    const req: { result: unknown; onsuccess?: () => void } = { result: null };
    const next = () => {
      // Clear the previous cursor value before loading the next record.
      req.result = null;
      setImmediate(() => {
        req.result = i < rows.length ? { value: structuredClone(rows[i++]), continue: next } : null;
        sample();
        req.onsuccess?.();
      });
    };
    const store = { openCursor: () => { next(); return req; } } as unknown as IDBObjectStore;
    scanSnapshotMetadata(store, resolve, reject);
  });
}
sample();
if (result.length !== rows.length || result.some((r) => 'payload' in r)) throw new Error('Invalid metadata');
console.log(JSON.stringify({
  mode, records: rows.length, payloadMiB: 8, metadataBytes: JSON.stringify(result).length,
  elapsedMs: Math.round(performance.now() - start),
  peakSampledAdditionalHeapMiB: Math.round((peak - initial) / 104857.6) / 10,
  maxSimultaneouslyReferencedPayloadMiB: mode === 'getAll' ? 56 : 8,
}));
