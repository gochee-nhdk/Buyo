import type { NoteImageAttachment } from '@/types/workspace';
import { sanitizeNoteHTML } from '@/lib/sanitizeHtml';
import { ensureHtml } from './noteHelpers';
import { bindNoteImageElements } from './noteImageIdentity';

// One recently viewed text compartment only. Exact source/attachment matching
// is essential: equal-length HTML or identical pixels may be distinct records.
export const NOTE_HYDRATION_CACHE_MAX_CHARS = 16_000_000;
const equalImages = (a: readonly NoteImageAttachment[], b: readonly NoteImageAttachment[]) =>
  a.length === b.length && a.every((image, i) => {
    const other = b[i];
    return image.id === other.id && image.url === other.url && image.name === other.name &&
      image.size === other.size && image.createdAt === other.createdAt;
  });
const snapshotImages = (images: readonly NoteImageAttachment[]) => images.map(image => ({ ...image }));
declare const sanitizedEditorHtmlBrand: unique symbol;
export type SanitizedEditorHtml = string & { readonly [sanitizedEditorHtmlBrand]: true };

/** Only the exact sanitized output of prepare() crosses this sink. Keeping
 * the boundary typed avoids a second full sanitizer pass during every mount. */
export function mountPreparedNoteHtml(editor: HTMLElement, html: SanitizedEditorHtml): void {
  editor.innerHTML = html;
}

export class NoteEditorHydrationCache {
  private prepared?: { owner: string; source: string; html: SanitizedEditorHtml; images: NoteImageAttachment[] };
  private derived?: { owner: string; html: string; updatedAt: string; images: NoteImageAttachment[]; result: NoteImageAttachment[] };

  constructor(
    private readonly normalize: (source: string, images: NoteImageAttachment[]) => string =
      ensureHtml,
  ) {}

  prepare(owner: string, source: string, images: NoteImageAttachment[] = [], cacheAllowed = true): SanitizedEditorHtml {
    const old = this.prepared;
    if (cacheAllowed && old?.owner === owner && (source === old.source || source === old.html) && equalImages(old.images, images)) {
      return old.html;
    }
    if (!cacheAllowed) this.clear();
    const html = sanitizeNoteHTML(this.normalize(source, images)) as SanitizedEditorHtml;
    if (cacheAllowed && source.length + html.length <= NOTE_HYDRATION_CACHE_MAX_CHARS && images.length <= 256) {
      this.prepared = { owner, source, html, images: snapshotImages(images) };
    } else {
      this.prepared = undefined;
    }
    return html;
  }

  images(owner: string, html: string, images: NoteImageAttachment[] = [], updatedAt: string, cacheAllowed = true): NoteImageAttachment[] {
    const old = this.derived;
    if (cacheAllowed && old?.owner === owner && old.html === html && old.updatedAt === updatedAt && equalImages(old.images, images)) {
      return old.result;
    }
    if (!cacheAllowed) this.derived = undefined;
    const result = html.includes('<img') ? bindNoteImageElements(new DOMParser().parseFromString(html, 'text/html'), images)
      .filter(binding => Boolean(binding.src)).map((binding, i) => ({
        id: binding.id, url: binding.src, name: binding.alt || `Hình ảnh ${i + 1}`,
        size: binding.stored?.size, createdAt: binding.stored?.createdAt || updatedAt,
      })) : [];
    if (cacheAllowed && html.length <= NOTE_HYDRATION_CACHE_MAX_CHARS && images.length <= 256) {
      this.derived = { owner, html, images: snapshotImages(images), updatedAt, result };
    }
    return result;
  }

  clear() {
    this.prepared = undefined;
    this.derived = undefined;
  }
}
