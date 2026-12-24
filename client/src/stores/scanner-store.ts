import { create } from 'zustand';
import type { ScanOcrLine, ScannedDocument, ScannedPage } from '@/types/scanner';
import {
  scannerStorageService,
  type NewScannedPageInput,
} from '@/services/scannerStorageService';

interface ScannerState {
  documents: ScannedDocument[];
  /** Lazy-loaded pages keyed by docId */
  pagesByDocId: Record<string, ScannedPage[]>;
  initialized: boolean;
  loading: boolean;
  loadingDocId: string | null;
  error: string | null;
  activeDocId: string | null;

  loadDocuments: (force?: boolean) => Promise<void>;
  loadPagesForDoc: (docId: string, force?: boolean) => Promise<ScannedPage[]>;
  setActiveDocId: (docId: string | null) => void;
  createDocument: (params: {
    title?: string;
    tags?: string[];
    pages: NewScannedPageInput[];
  }) => Promise<{ doc: ScannedDocument; pages: ScannedPage[] }>;
  appendPages: (
    docId: string,
    pages: NewScannedPageInput[]
  ) => Promise<{ doc: ScannedDocument; pages: ScannedPage[] }>;
  updatePage: (
    pageId: string,
    patch: Parameters<typeof scannerStorageService.updatePage>[1]
  ) => Promise<{ doc: ScannedDocument; page: ScannedPage; pages: ScannedPage[] }>;
  bulkUpdatePages: (
    docId: string,
    pages: ScannedPage[]
  ) => Promise<{ doc: ScannedDocument; pages: ScannedPage[] }>;
  reorderPages: (
    docId: string,
    orderedPageIds: string[]
  ) => Promise<{ doc: ScannedDocument; pages: ScannedPage[] }>;
  deletePage: (docId: string, pageId: string) => Promise<ScannedDocument | null>;
  renameDocument: (docId: string, title: string, tags?: string[]) => Promise<ScannedDocument>;
  updateDocumentOcr: (
    docId: string,
    pageOcrMap: Record<string, string>,
    pageOcrLinesMap?: Record<string, ScanOcrLine[]>
  ) => Promise<void>;
  deleteDocuments: (docIds: string[]) => Promise<void>;
  mergeDocuments: (
    docIds: string[],
    mergedTitle?: string
  ) => Promise<{ doc: ScannedDocument; pages: ScannedPage[] }>;
  resetCache: () => void;
}

function upsertDocList(docs: ScannedDocument[], nextDoc: ScannedDocument): ScannedDocument[] {
  const filtered = docs.filter((d) => d.id !== nextDoc.id);
  return [nextDoc, ...filtered].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export const useScannerStore = create<ScannerState>((set, get) => ({
  documents: [],
  pagesByDocId: {},
  initialized: false,
  loading: false,
  loadingDocId: null,
  error: null,
  activeDocId: null,

  loadDocuments: async (force = false) => {
    const state = get();
    if (state.loading) return;
    if (state.initialized && !force) return;

    set({ loading: true, error: null });
    try {
      const documents = await scannerStorageService.listDocuments();
      set({ documents, initialized: true, loading: false, error: null });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Không thể tải danh sách tài liệu quét',
      });
    }
  },

  loadPagesForDoc: async (docId: string, force = false) => {
    const cached = get().pagesByDocId[docId];
    if (cached && !force) {
      return cached;
    }
    set({ loadingDocId: docId });
    try {
      const pages = await scannerStorageService.getPagesByDocId(docId);
      set((s) => ({
        pagesByDocId: { ...s.pagesByDocId, [docId]: pages },
        loadingDocId: s.loadingDocId === docId ? null : s.loadingDocId,
      }));
      return pages;
    } catch (err) {
      set((s) => ({
        loadingDocId: s.loadingDocId === docId ? null : s.loadingDocId,
        error: err instanceof Error ? err.message : 'Không thể tải trang tài liệu',
      }));
      throw err;
    }
  },

  setActiveDocId: (docId) => set({ activeDocId: docId }),

  createDocument: async (params) => {
    const result = await scannerStorageService.createDocumentWithPages(params);
    set((s) => ({
      documents: upsertDocList(s.documents, result.doc),
      pagesByDocId: { ...s.pagesByDocId, [result.doc.id]: result.pages },
      initialized: true,
    }));
    return result;
  },

  appendPages: async (docId, newPages) => {
    const result = await scannerStorageService.appendPages(docId, newPages);
    set((s) => ({
      documents: upsertDocList(s.documents, result.doc),
      pagesByDocId: { ...s.pagesByDocId, [docId]: result.pages },
    }));
    return result;
  },

  updatePage: async (pageId, patch) => {
    const result = await scannerStorageService.updatePage(pageId, patch);
    set((s) => ({
      documents: upsertDocList(s.documents, result.doc),
      pagesByDocId: { ...s.pagesByDocId, [result.doc.id]: result.pages },
    }));
    return result;
  },

  bulkUpdatePages: async (docId, pages) => {
    const result = await scannerStorageService.bulkUpdatePages(docId, pages);
    set((s) => ({
      documents: upsertDocList(s.documents, result.doc),
      pagesByDocId: { ...s.pagesByDocId, [docId]: result.pages },
    }));
    return result;
  },

  reorderPages: async (docId, orderedPageIds) => {
    const result = await scannerStorageService.reorderPages(docId, orderedPageIds);
    set((s) => ({
      documents: upsertDocList(s.documents, result.doc),
      pagesByDocId: { ...s.pagesByDocId, [docId]: result.pages },
    }));
    return result;
  },

  deletePage: async (docId, pageId) => {
    const result = await scannerStorageService.deletePage(docId, pageId);
    set((s) => {
      if (!result.doc) {
        const nextPages = { ...s.pagesByDocId };
        delete nextPages[docId];
        return {
          documents: s.documents.filter((d) => d.id !== docId),
          pagesByDocId: nextPages,
          activeDocId: s.activeDocId === docId ? null : s.activeDocId,
        };
      }
      return {
        documents: upsertDocList(s.documents, result.doc),
        pagesByDocId: { ...s.pagesByDocId, [docId]: result.pages },
      };
    });
    return result.doc;
  },

  renameDocument: async (docId, title, tags) => {
    const doc = await scannerStorageService.renameDocument(docId, title, tags);
    set((s) => ({
      documents: upsertDocList(s.documents, doc),
    }));
    return doc;
  },

  updateDocumentOcr: async (docId, pageOcrMap, pageOcrLinesMap) => {
    const doc = await scannerStorageService.updateDocumentOcr(docId, pageOcrMap, pageOcrLinesMap);
    if (!doc) return;
    const pages = await scannerStorageService.getPagesByDocId(docId);
    set((s) => ({
      documents: upsertDocList(s.documents, doc),
      pagesByDocId: { ...s.pagesByDocId, [docId]: pages },
    }));
  },

  deleteDocuments: async (docIds) => {
    await scannerStorageService.deleteDocuments(docIds);
    const idSet = new Set(docIds);
    set((s) => {
      const nextPages = { ...s.pagesByDocId };
      for (const id of docIds) {
        delete nextPages[id];
      }
      return {
        documents: s.documents.filter((d) => !idSet.has(d.id)),
        pagesByDocId: nextPages,
        activeDocId: s.activeDocId && idSet.has(s.activeDocId) ? null : s.activeDocId,
      };
    });
  },

  mergeDocuments: async (docIds, mergedTitle) => {
    const result = await scannerStorageService.mergeDocuments(docIds, mergedTitle);
    set((s) => ({
      documents: upsertDocList(s.documents, result.doc),
      pagesByDocId: { ...s.pagesByDocId, [result.doc.id]: result.pages },
    }));
    return result;
  },

  resetCache: () =>
    set({
      documents: [],
      pagesByDocId: {},
      initialized: false,
      loading: false,
      loadingDocId: null,
      error: null,
      activeDocId: null,
    }),
}));
