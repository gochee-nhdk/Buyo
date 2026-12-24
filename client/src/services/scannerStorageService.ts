import {
  STORES,
  idbGetAll,
  idbGetById,
  idbGetAllByIndex,
  idbPut,
  idbBulkPut,
  idbDelete,
  isQuotaExceededError,
  notifyCrossTabStorageChange,
  withExclusiveStorageLock,
} from './storage/indexedDb';
import {
  DEFAULT_FALLBACK_QUAD,
  DEFAULT_SCAN_ADJUSTMENTS,
  type Quad,
  type ScanAdjustments,
  type ScanFilterId,
  type ScanOcrLine,
  type ScanRotation,
  type ScannedDocument,
  type ScannedPage,
} from '@/types/scanner';

export const SCANNER_QUOTA_ERROR_MESSAGE =
  'Bộ nhớ trình duyệt đã đầy nên không thể lưu thêm trang quét. Hãy xuất PDF hoặc xóa bớt tài liệu cũ trong Scanner rồi thử lại.';

function mintScannerId(prefix: 'sdoc' | 'spage'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

function wrapQuotaError(err: unknown): Error {
  if (isQuotaExceededError(err)) {
    return new Error(SCANNER_QUOTA_ERROR_MESSAGE);
  }
  return err instanceof Error ? err : new Error(String(err || 'Lỗi lưu trữ tài liệu quét'));
}

export function buildDefaultScanTitle(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const dd = pad(date.getDate());
  const mm = pad(date.getMonth() + 1);
  const yyyy = date.getFullYear();
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  return `Tài liệu ${dd}-${mm}-${yyyy} ${hh}${min}`;
}

/**
 * Generates a non-colliding document title by appending " (1)", " (2)", etc.
 * Case-insensitive & whitespace-trimmed comparison.
 */
export function suggestUniqueScanTitle(
  desiredTitle: string,
  existingTitles: readonly string[],
  excludeCurrentTitle?: string
): string {
  const base = desiredTitle.trim() || buildDefaultScanTitle();
  const excludeNorm = excludeCurrentTitle ? excludeCurrentTitle.trim().toLowerCase() : null;
  const taken = new Set<string>();
  for (const t of existingTitles) {
    const norm = t.trim().toLowerCase();
    if (!norm) continue;
    if (excludeNorm && norm === excludeNorm) continue;
    taken.add(norm);
  }
  if (!taken.has(base.toLowerCase())) {
    return base;
  }

  // Strip trailing " (N)" without vulnerable regex backtracking
  let stem = base;
  if (stem.endsWith(')')) {
    const openIdx = stem.lastIndexOf(' (');
    if (openIdx > 0) {
      const inner = stem.slice(openIdx + 2, -1);
      if (inner.length > 0 && /^\d+$/.test(inner)) {
        stem = stem.slice(0, openIdx);
      }
    }
  }

  for (let i = 1; i < 10000; i += 1) {
    const candidate = `${stem} (${i})`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${stem} (${Date.now()})`;
}

export function hasDuplicateScanTitle(
  desiredTitle: string,
  existingDocs: readonly Pick<ScannedDocument, 'id' | 'title'>[],
  excludeDocId?: string
): boolean {
  const norm = desiredTitle.trim().toLowerCase();
  if (!norm) return false;
  return existingDocs.some(
    (doc) => doc.id !== excludeDocId && doc.title.trim().toLowerCase() === norm
  );
}

export interface NewScannedPageInput {
  id?: string;
  originalBlob: Blob;
  processedBlob: Blob;
  thumbBlob: Blob;
  quad?: Quad;
  filter?: ScanFilterId;
  rotation?: ScanRotation;
  adjustments?: ScanAdjustments;
  width: number;
  height: number;
  ocrText?: string;
}

function estimatePageBytes(page: Pick<ScannedPage, 'originalBlob' | 'processedBlob' | 'thumbBlob'>): number {
  return (
    (page.originalBlob?.size || 0) +
    (page.processedBlob?.size || 0) +
    (page.thumbBlob?.size || 0)
  );
}

function deriveTagsFromTitle(title: string): string[] {
  const upper = title.toUpperCase();
  const tags: string[] = [];
  if (upper.includes('HĐMB') || upper.includes('HDMB')) tags.push('HĐMB');
  if (upper.includes('ĐNTT') || upper.includes('DNTT')) tags.push('ĐNTT');
  if (upper.includes('BÁO GIÁ') || upper.includes('BAO GIA')) tags.push('Báo giá');
  if (upper.includes('HÓA ĐƠN') || upper.includes('HOA DON')) tags.push('Hóa đơn');
  return tags;
}

export const scannerStorageService = {
  async listDocuments(): Promise<ScannedDocument[]> {
    const docs = await idbGetAll<ScannedDocument>(STORES.SCANNED_DOCS);
    return docs.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  },

  async getDocument(docId: string): Promise<ScannedDocument | null> {
    return idbGetById<ScannedDocument>(STORES.SCANNED_DOCS, docId);
  },

  async getPagesByDocId(docId: string): Promise<ScannedPage[]> {
    const pages = await idbGetAllByIndex<ScannedPage>(STORES.SCANNED_PAGES, 'docId', docId);
    return pages.sort((a, b) => a.order - b.order);
  },

  async getPage(pageId: string): Promise<ScannedPage | null> {
    return idbGetById<ScannedPage>(STORES.SCANNED_PAGES, pageId);
  },

  async createDocumentWithPages(params: {
    title?: string;
    tags?: string[];
    pages: NewScannedPageInput[];
  }): Promise<{ doc: ScannedDocument; pages: ScannedPage[] }> {
    if (!params.pages.length) {
      throw new Error('Cần ít nhất 1 trang để tạo tài liệu quét.');
    }

    return withExclusiveStorageLock('scanner', async () => {
      try {
        const now = Date.now();
        const existingDocs = await idbGetAll<ScannedDocument>(STORES.SCANNED_DOCS);
        const rawTitle = (params.title || '').trim() || buildDefaultScanTitle(new Date(now));
        const uniqueTitle = suggestUniqueScanTitle(
          rawTitle,
          existingDocs.map((d) => d.title)
        );
        const docId = mintScannerId('sdoc');

        const createdPages: ScannedPage[] = params.pages.map((p, index) => ({
          id: p.id || mintScannerId('spage'),
          docId,
          order: index,
          originalBlob: p.originalBlob,
          processedBlob: p.processedBlob,
          thumbBlob: p.thumbBlob,
          quad: p.quad || DEFAULT_FALLBACK_QUAD,
          filter: p.filter || 'magic_color',
          rotation: p.rotation || 0,
          adjustments: p.adjustments ? { ...p.adjustments } : { ...DEFAULT_SCAN_ADJUSTMENTS },
          width: Math.max(1, Math.round(p.width)),
          height: Math.max(1, Math.round(p.height)),
          ocrText: p.ocrText,
          createdAt: now + index,
        }));

        const totalSizeBytes = createdPages.reduce((sum, p) => sum + estimatePageBytes(p), 0);
        const autoTags = params.tags && params.tags.length > 0 ? params.tags : deriveTagsFromTitle(uniqueTitle);
        const ocrSummary = createdPages
          .map((p) => p.ocrText?.trim())
          .filter(Boolean)
          .join(' ')
          .slice(0, 600) || undefined;

        const doc: ScannedDocument = {
          id: docId,
          title: uniqueTitle,
          tags: Array.from(new Set(autoTags)),
          pageIds: createdPages.map((p) => p.id),
          pageCount: createdPages.length,
          coverThumbBlob: createdPages[0].thumbBlob,
          totalSizeBytes,
          ocrSummary,
          createdAt: now,
          updatedAt: now,
        };

        await idbBulkPut(STORES.SCANNED_PAGES, createdPages);
        await idbPut(STORES.SCANNED_DOCS, doc);
        notifyCrossTabStorageChange(['scanner']);
        return { doc, pages: createdPages };
      } catch (err) {
        throw wrapQuotaError(err);
      }
    });
  },

  async appendPages(
    docId: string,
    newPagesInput: NewScannedPageInput[]
  ): Promise<{ doc: ScannedDocument; pages: ScannedPage[] }> {
    if (!newPagesInput.length) {
      const existing = await this.getDocument(docId);
      const pages = await this.getPagesByDocId(docId);
      if (!existing) throw new Error('Không tìm thấy tài liệu quét.');
      return { doc: existing, pages };
    }

    return withExclusiveStorageLock('scanner', async () => {
      try {
        const existingDoc = await idbGetById<ScannedDocument>(STORES.SCANNED_DOCS, docId);
        if (!existingDoc) {
          throw new Error('Không tìm thấy tài liệu quét.');
        }
        const existingPages = (await idbGetAllByIndex<ScannedPage>(STORES.SCANNED_PAGES, 'docId', docId)).sort(
          (a, b) => a.order - b.order
        );
        const now = Date.now();
        const startOrder = existingPages.length;

        const addedPages: ScannedPage[] = newPagesInput.map((p, idx) => ({
          id: p.id || mintScannerId('spage'),
          docId,
          order: startOrder + idx,
          originalBlob: p.originalBlob,
          processedBlob: p.processedBlob,
          thumbBlob: p.thumbBlob,
          quad: p.quad || DEFAULT_FALLBACK_QUAD,
          filter: p.filter || 'magic_color',
          rotation: p.rotation || 0,
          adjustments: p.adjustments ? { ...p.adjustments } : { ...DEFAULT_SCAN_ADJUSTMENTS },
          width: Math.max(1, Math.round(p.width)),
          height: Math.max(1, Math.round(p.height)),
          ocrText: p.ocrText,
          createdAt: now + idx,
        }));

        const allPages = [...existingPages, ...addedPages];
        const totalSizeBytes = allPages.reduce((sum, p) => sum + estimatePageBytes(p), 0);
        const updatedDoc: ScannedDocument = {
          ...existingDoc,
          pageIds: allPages.map((p) => p.id),
          pageCount: allPages.length,
          coverThumbBlob: allPages[0]?.thumbBlob || existingDoc.coverThumbBlob,
          totalSizeBytes,
          updatedAt: now,
        };

        await idbBulkPut(STORES.SCANNED_PAGES, addedPages);
        await idbPut(STORES.SCANNED_DOCS, updatedDoc);
        notifyCrossTabStorageChange(['scanner']);
        return { doc: updatedDoc, pages: allPages };
      } catch (err) {
        throw wrapQuotaError(err);
      }
    });
  },

  async updatePage(
    pageId: string,
    patch: Partial<
      Pick<
        ScannedPage,
        'processedBlob' | 'thumbBlob' | 'quad' | 'filter' | 'rotation' | 'adjustments' | 'width' | 'height' | 'ocrText'
      >
    >
  ): Promise<{ doc: ScannedDocument; page: ScannedPage; pages: ScannedPage[] }> {
    return withExclusiveStorageLock('scanner', async () => {
      try {
        const existingPage = await idbGetById<ScannedPage>(STORES.SCANNED_PAGES, pageId);
        if (!existingPage) {
          throw new Error('Không tìm thấy trang cần cập nhật.');
        }
        const existingDoc = await idbGetById<ScannedDocument>(STORES.SCANNED_DOCS, existingPage.docId);
        if (!existingDoc) {
          throw new Error('Không tìm thấy tài liệu chứa trang này.');
        }

        const updatedPage: ScannedPage = {
          ...existingPage,
          ...patch,
          adjustments: patch.adjustments ? { ...patch.adjustments } : existingPage.adjustments,
        };
        await idbPut(STORES.SCANNED_PAGES, updatedPage);

        const allPages = (await idbGetAllByIndex<ScannedPage>(STORES.SCANNED_PAGES, 'docId', existingDoc.id)).sort(
          (a, b) => a.order - b.order
        );
        const totalSizeBytes = allPages.reduce((sum, p) => sum + estimatePageBytes(p), 0);
        const ocrSummary =
          allPages
            .map((p) => p.ocrText?.trim())
            .filter(Boolean)
            .join(' ')
            .slice(0, 600) || existingDoc.ocrSummary;

        const updatedDoc: ScannedDocument = {
          ...existingDoc,
          coverThumbBlob: allPages[0]?.thumbBlob || existingDoc.coverThumbBlob,
          totalSizeBytes,
          ocrSummary,
          updatedAt: Date.now(),
        };
        await idbPut(STORES.SCANNED_DOCS, updatedDoc);
        notifyCrossTabStorageChange(['scanner']);
        return { doc: updatedDoc, page: updatedPage, pages: allPages };
      } catch (err) {
        throw wrapQuotaError(err);
      }
    });
  },

  async bulkUpdatePages(
    docId: string,
    updatedPages: ScannedPage[]
  ): Promise<{ doc: ScannedDocument; pages: ScannedPage[] }> {
    return withExclusiveStorageLock('scanner', async () => {
      try {
        const existingDoc = await idbGetById<ScannedDocument>(STORES.SCANNED_DOCS, docId);
        if (!existingDoc) throw new Error('Không tìm thấy tài liệu quét.');

        const normalized = updatedPages
          .slice()
          .sort((a, b) => a.order - b.order)
          .map((p, idx) => ({ ...p, docId, order: idx }));

        await idbBulkPut(STORES.SCANNED_PAGES, normalized);

        const totalSizeBytes = normalized.reduce((sum, p) => sum + estimatePageBytes(p), 0);
        const ocrSummary =
          normalized
            .map((p) => p.ocrText?.trim())
            .filter(Boolean)
            .join(' ')
            .slice(0, 600) || existingDoc.ocrSummary;

        const updatedDoc: ScannedDocument = {
          ...existingDoc,
          pageIds: normalized.map((p) => p.id),
          pageCount: normalized.length,
          coverThumbBlob: normalized[0]?.thumbBlob || existingDoc.coverThumbBlob,
          totalSizeBytes,
          ocrSummary,
          updatedAt: Date.now(),
        };
        await idbPut(STORES.SCANNED_DOCS, updatedDoc);
        notifyCrossTabStorageChange(['scanner']);
        return { doc: updatedDoc, pages: normalized };
      } catch (err) {
        throw wrapQuotaError(err);
      }
    });
  },

  async reorderPages(docId: string, orderedPageIds: string[]): Promise<{ doc: ScannedDocument; pages: ScannedPage[] }> {
    return withExclusiveStorageLock('scanner', async () => {
      try {
        const existingDoc = await idbGetById<ScannedDocument>(STORES.SCANNED_DOCS, docId);
        if (!existingDoc) throw new Error('Không tìm thấy tài liệu quét.');
        const existingPages = await idbGetAllByIndex<ScannedPage>(STORES.SCANNED_PAGES, 'docId', docId);
        const pageMap = new Map(existingPages.map((p) => [p.id, p]));

        const reordered: ScannedPage[] = [];
        for (const id of orderedPageIds) {
          const found = pageMap.get(id);
          if (found) {
            reordered.push({ ...found, order: reordered.length });
            pageMap.delete(id);
          }
        }
        // Append any untouched pages deterministically
        for (const leftover of Array.from(pageMap.values()).sort((a, b) => a.order - b.order)) {
          reordered.push({ ...leftover, order: reordered.length });
        }

        await idbBulkPut(STORES.SCANNED_PAGES, reordered);
        const updatedDoc: ScannedDocument = {
          ...existingDoc,
          pageIds: reordered.map((p) => p.id),
          pageCount: reordered.length,
          coverThumbBlob: reordered[0]?.thumbBlob || existingDoc.coverThumbBlob,
          updatedAt: Date.now(),
        };
        await idbPut(STORES.SCANNED_DOCS, updatedDoc);
        notifyCrossTabStorageChange(['scanner']);
        return { doc: updatedDoc, pages: reordered };
      } catch (err) {
        throw wrapQuotaError(err);
      }
    });
  },

  async deletePage(docId: string, pageId: string): Promise<{ doc: ScannedDocument | null; pages: ScannedPage[] }> {
    return withExclusiveStorageLock('scanner', async () => {
      try {
        const existingDoc = await idbGetById<ScannedDocument>(STORES.SCANNED_DOCS, docId);
        if (!existingDoc) return { doc: null, pages: [] };

        await idbDelete(STORES.SCANNED_PAGES, pageId);
        const remaining = (await idbGetAllByIndex<ScannedPage>(STORES.SCANNED_PAGES, 'docId', docId))
          .filter((p) => p.id !== pageId)
          .sort((a, b) => a.order - b.order)
          .map((p, idx) => ({ ...p, order: idx }));

        if (remaining.length === 0) {
          await idbDelete(STORES.SCANNED_DOCS, docId);
          notifyCrossTabStorageChange(['scanner']);
          return { doc: null, pages: [] };
        }

        await idbBulkPut(STORES.SCANNED_PAGES, remaining);
        const totalSizeBytes = remaining.reduce((sum, p) => sum + estimatePageBytes(p), 0);
        const ocrSummary =
          remaining
            .map((p) => p.ocrText?.trim())
            .filter(Boolean)
            .join(' ')
            .slice(0, 600) || undefined;

        const updatedDoc: ScannedDocument = {
          ...existingDoc,
          pageIds: remaining.map((p) => p.id),
          pageCount: remaining.length,
          coverThumbBlob: remaining[0].thumbBlob,
          totalSizeBytes,
          ocrSummary,
          updatedAt: Date.now(),
        };
        await idbPut(STORES.SCANNED_DOCS, updatedDoc);
        notifyCrossTabStorageChange(['scanner']);
        return { doc: updatedDoc, pages: remaining };
      } catch (err) {
        throw wrapQuotaError(err);
      }
    });
  },

  async renameDocument(docId: string, title: string, tags?: string[]): Promise<ScannedDocument> {
    return withExclusiveStorageLock('scanner', async () => {
      try {
        const existingDoc = await idbGetById<ScannedDocument>(STORES.SCANNED_DOCS, docId);
        if (!existingDoc) throw new Error('Không tìm thấy tài liệu quét.');
        const trimmed = title.trim();
        if (!trimmed) throw new Error('Tên tài liệu không được để trống.');

        const nextTags =
          tags !== undefined
            ? Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)))
            : Array.from(new Set([...existingDoc.tags, ...deriveTagsFromTitle(trimmed)]));

        const updatedDoc: ScannedDocument = {
          ...existingDoc,
          title: trimmed,
          tags: nextTags,
          updatedAt: Date.now(),
        };
        await idbPut(STORES.SCANNED_DOCS, updatedDoc);
        notifyCrossTabStorageChange(['scanner']);
        return updatedDoc;
      } catch (err) {
        throw wrapQuotaError(err);
      }
    });
  },

  async updateDocumentOcr(
    docId: string,
    pageOcrMap: Record<string, string>,
    pageOcrLinesMap?: Record<string, ScanOcrLine[]>
  ): Promise<ScannedDocument | null> {
    return withExclusiveStorageLock('scanner', async () => {
      try {
        const existingDoc = await idbGetById<ScannedDocument>(STORES.SCANNED_DOCS, docId);
        if (!existingDoc) return null;
        const pages = (await idbGetAllByIndex<ScannedPage>(STORES.SCANNED_PAGES, 'docId', docId)).sort(
          (a, b) => a.order - b.order
        );
        const updatedPages = pages.map((p) => {
          const hasText = pageOcrMap[p.id] !== undefined;
          const hasLines = pageOcrLinesMap && pageOcrLinesMap[p.id] !== undefined;
          if (!hasText && !hasLines) return p;
          return {
            ...p,
            ...(hasText ? { ocrText: pageOcrMap[p.id] } : {}),
            ...(hasLines ? { ocrLines: pageOcrLinesMap![p.id] } : {}),
          };
        });
        await idbBulkPut(STORES.SCANNED_PAGES, updatedPages);

        const ocrSummary =
          updatedPages
            .map((p) => p.ocrText?.trim())
            .filter(Boolean)
            .join(' ')
            .slice(0, 600) || undefined;

        const updatedDoc: ScannedDocument = {
          ...existingDoc,
          ocrSummary,
          updatedAt: Date.now(),
        };
        await idbPut(STORES.SCANNED_DOCS, updatedDoc);
        notifyCrossTabStorageChange(['scanner']);
        return updatedDoc;
      } catch (err) {
        throw wrapQuotaError(err);
      }
    });
  },

  async deleteDocuments(docIds: string[]): Promise<void> {
    if (!docIds.length) return;
    return withExclusiveStorageLock('scanner', async () => {
      for (const docId of docIds) {
        const pages = await idbGetAllByIndex<ScannedPage>(STORES.SCANNED_PAGES, 'docId', docId);
        for (const page of pages) {
          await idbDelete(STORES.SCANNED_PAGES, page.id);
        }
        await idbDelete(STORES.SCANNED_DOCS, docId);
      }
      notifyCrossTabStorageChange(['scanner']);
    });
  },

  async mergeDocuments(
    docIds: string[],
    mergedTitle?: string
  ): Promise<{ doc: ScannedDocument; pages: ScannedPage[] }> {
    if (docIds.length < 2) {
      throw new Error('Chọn ít nhất 2 tài liệu để gộp.');
    }
    const collectedInputs: NewScannedPageInput[] = [];
    const collectedTags = new Set<string>();
    const sourceTitles: string[] = [];

    for (const id of docIds) {
      const doc = await this.getDocument(id);
      if (!doc) continue;
      sourceTitles.push(doc.title);
      doc.tags.forEach((t) => collectedTags.add(t));
      const pages = await this.getPagesByDocId(id);
      for (const p of pages) {
        collectedInputs.push({
          originalBlob: p.originalBlob,
          processedBlob: p.processedBlob,
          thumbBlob: p.thumbBlob,
          quad: p.quad,
          filter: p.filter,
          rotation: p.rotation,
          adjustments: p.adjustments,
          width: p.width,
          height: p.height,
          ocrText: p.ocrText,
        });
      }
    }

    if (!collectedInputs.length) {
      throw new Error('Các tài liệu đã chọn không có trang nào để gộp.');
    }

    const title =
      (mergedTitle || '').trim() ||
      (sourceTitles.length ? `${sourceTitles[0]} (Gộp)` : buildDefaultScanTitle());

    return this.createDocumentWithPages({
      title,
      tags: Array.from(collectedTags),
      pages: collectedInputs,
    });
  },
};
