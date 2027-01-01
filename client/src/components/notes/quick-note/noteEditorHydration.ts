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
      image.size === other.size && image.originalAttachmentId === other.originalAttachmentId && image.originalSize === other.originalSize && image.originalSha256 === other.originalSha256 && image.createdAt === other.createdAt;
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
        size: binding.stored?.size, originalAttachmentId: binding.stored?.originalAttachmentId,
        originalSize: binding.stored?.originalSize, originalSha256: binding.stored?.originalSha256, createdAt: binding.stored?.createdAt || updatedAt,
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

/** Keep at most one detached, unchanged, already sanitized text editor.
 * Reuse actual child nodes (including decoded image nodes), not dirty or
 * protected DOM. Any mutation or mismatched owner/source/attachment falls
 * back to the existing sanitized HTML path. */
export const NOTE_DOM_CACHE_MAX_CHARS = 2_000_000;
const NOTE_DOM_CACHE_MAX_TOP_LEVEL = 2500;
type DomIdentity = {owner:string; html:SanitizedEditorHtml; images:NoteImageAttachment[]};
type LiveDom = DomIdentity & {editor:HTMLElement;observer:MutationObserver;dirty:boolean};
type ParkedDom = DomIdentity & {fragment:DocumentFragment};
const affectsChildren = (editor:HTMLElement, records:MutationRecord[]) =>
  records.some(record=>record.type!=='attributes'||record.target!==editor);

export class NoteEditorDomCache {
  private live?: LiveDom;
  private parked?: ParkedDom;

  mount(editor:HTMLElement,owner:string,html:SanitizedEditorHtml,images:NoteImageAttachment[]=[],allowed=true):boolean {
    if(!allowed)this.clear();
    else if(this.live)this.park(true);
    const cached=this.parked;
    const reuse=Boolean(allowed&&cached?.owner===owner&&cached.html===html&&equalImages(cached.images,images));
    this.parked=undefined;
    if(reuse&&cached)editor.replaceChildren(cached.fragment);
    else mountPreparedNoteHtml(editor,html);
    editor.dataset.noteDomMount=reuse?'reuse':'fresh';
    if(allowed&&html.length<=NOTE_DOM_CACHE_MAX_CHARS&&images.length<=80&&editor.childNodes.length<=NOTE_DOM_CACHE_MAX_TOP_LEVEL&&typeof MutationObserver==='function'){
      const record={owner,html,images:snapshotImages(images),editor,dirty:false} as LiveDom;
      record.observer=new MutationObserver(records=>{if(affectsChildren(editor,records))record.dirty=true;});
      record.observer.observe(editor,{subtree:true,childList:true,characterData:true,attributes:true});
      this.live=record;
    }
    return reuse;
  }

  park(allowed:boolean):void {
    const record=this.live;
    if(!record){if(!allowed)this.parked=undefined;return;}
    this.live=undefined;
    const dirty=record.dirty||affectsChildren(record.editor,record.observer.takeRecords());
    record.observer.disconnect();
    // React must have detached the old editable before we move its unmanaged
    // children. Never touch a connected node or move a dirty DOM into cache.
    if(!allowed||dirty||record.editor.isConnected||!record.editor.childNodes.length){
      this.parked=undefined;
      return;
    }
    const fragment=record.editor.ownerDocument.createDocumentFragment();
    while(record.editor.firstChild)fragment.appendChild(record.editor.firstChild);
    this.parked={owner:record.owner,html:record.html,images:record.images,fragment};
  }

  get owner():string|undefined{return this.live?.owner??this.parked?.owner;}

  clear():void {
    this.live?.observer.disconnect();
    this.live=undefined;
    this.parked=undefined;
  }
}
