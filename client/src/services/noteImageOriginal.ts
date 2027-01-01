import type { NoteImageAttachment } from '@/types/workspace';
import type { StoredAttachment } from './attachmentService';
import { idbGetById, STORES } from './storage/indexedDb';
import { compressImageFile, downloadImage, sniffSafeRasterMime } from './noteImageService';
import { saveOrDownloadFile } from '@/lib/platform';

/**
 * Stage one occurrence in memory only. Note + original are committed in the
 * same IDB transaction by noteService, so a failed/abandoned insertion cannot
 * publish a preview without its source or leak an orphan original.
 */
export async function prepareNoteImageRepresentation(
  file: File | Blob, name: string, id: string, createdAt = new Date().toISOString(),
): Promise<{ image: NoteImageAttachment; original?: StoredAttachment }> {
  const preview = await compressImageFile(file);
  const image: NoteImageAttachment = {
    id, url: preview.dataUrl, size: preview.size, name, createdAt,
  };
  if (preview.originalPreserved) return { image };

  const buffer = await file.arrayBuffer();
  if (!buffer.byteLength || buffer.byteLength !== file.size) throw new Error('Không thể đọc trọn vẹn ảnh gốc.');
  const type = sniffSafeRasterMime(new Uint8Array(buffer, 0, Math.min(1024, buffer.byteLength))) ||
    file.type || 'application/octet-stream';
  const hashBytes = await crypto.subtle.digest('SHA-256', buffer);
  const hash = Array.from(new Uint8Array(hashBytes), b => b.toString(16).padStart(2, '0')).join('');
  // Independent original IDs survive two identical uploads, edits and
  // removals. Backup dedup may remap references explicitly later.
  const originalAttachmentId = 'att_img_' + crypto.randomUUID();
  return {
    image: { ...image, originalAttachmentId, originalSize: file.size, originalSha256: hash },
    original: {
      id: originalAttachmentId, name, size: file.size, type, hash, createdAt,
      blob: new Blob([buffer], { type }),
    },
  };
}

/** Resolve only the exact persisted ID; never match by filename or substitute a preview. */
export async function getNoteImageOriginal(image: Pick<NoteImageAttachment, 'originalAttachmentId' | 'originalSize' | 'originalSha256'>): Promise<Blob | undefined> {
  if (!image.originalAttachmentId) return undefined;
  const record = await idbGetById<StoredAttachment>(STORES.ATTACHMENTS, image.originalAttachmentId);
  if (!(record?.blob instanceof Blob) || !record.blob.size ||
      record.blob.size !== image.originalSize || record.size !== record.blob.size ||
      !image.originalSha256 || record.hash !== image.originalSha256) {
    throw new Error('Không tìm thấy ảnh gốc. Hãy khôi phục bản sao lưu đầy đủ có tệp đính kèm.');
  }
  const digest = await crypto.subtle.digest('SHA-256', await record.blob.arrayBuffer());
  const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  if (actual !== image.originalSha256) throw new Error('Dữ liệu ảnh gốc không khớp. Hãy khôi phục bản sao lưu đầy đủ.');
  return record.blob;
}

export async function downloadNoteImage(image: NoteImageAttachment): Promise<boolean> {
  const original = await getNoteImageOriginal(image);
  if (!original) return downloadImage(image.url, image.name);
  const result = await saveOrDownloadFile({ blob: original, filename: image.name || 'note-image', mimeType: original.type });
  return result.saved;
}
