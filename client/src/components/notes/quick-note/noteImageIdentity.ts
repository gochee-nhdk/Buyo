import type { NoteImageAttachment } from '@/types/workspace';

export const isRenderableNoteImageUrl = (url: string): boolean =>
  /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif);base64,/i.test(url) ||
  /^https?:\/\//i.test(url);

export interface ImageOccurrence {
  id: string;
  src: string;
  alt: string;
}

interface ImageBinding extends ImageOccurrence {
  stored?: NoteImageAttachment;
}

/** Explicit occurrence IDs are authoritative. For old documents without IDs,
 * match once per stored record, preferring exact URL + name. Never infer by
 * index or use the first image as a fallback when a source is unavailable.
 */
export function resolveNoteImageBindings(
  occurrences: ImageOccurrence[],
  records: NoteImageAttachment[] = [],
): ImageBinding[] {
  const used = new Set<string>();
  const reserved = new Set([...records.map((r) => r.id), ...occurrences.map((o) => o.id)].filter(Boolean));
  return occurrences.map((occurrence, index) => {
    let id = occurrence.id && !used.has(occurrence.id) ? occurrence.id : '';
    const available = records.filter((r) => r.id && !used.has(r.id));
    let stored: NoteImageAttachment | undefined;
    if (id) {
      stored = available.find((r) => r.id === id);
    } else if (!occurrence.id) {
      const byName = available.filter((r) => occurrence.alt && r.name === occurrence.alt);
      const byUrl = available.filter((r) => occurrence.src && r.url === occurrence.src);
      const knownSource = records.some((r) => occurrence.src && r.url === occurrence.src);
      stored = byUrl.find((r) => r.name === occurrence.alt);
      // A named legacy image whose source is missing/invalid, or was replaced
      // by another image's known URL, may be recovered by its unique exact name.
      if (!stored && byName.length === 1 && (!isRenderableNoteImageUrl(occurrence.src) || knownSource)) {
        stored = byName[0];
      }
      if (!stored && byUrl.length && !byName.length) stored = byUrl[0];
      id = stored?.id || '';
    }
    if (!id) {
      // Stable within the note and collision-free, including copied img nodes
      // with a duplicate explicit ID. Persisted in HTML on the next edit.
      let suffix = 0;
      do { id = `legacy-img-${index}-${suffix++}`; } while (used.has(id) || reserved.has(id));
    }
    used.add(id);
    const candidate = stored?.url || occurrence.src;
    return {
      id,
      src: isRenderableNoteImageUrl(candidate) ? candidate : '',
      alt: stored?.name || occurrence.alt,
      stored,
    };
  });
}

export function bindNoteImageElements(
  container: ParentNode,
  records: NoteImageAttachment[] = [],
): ImageBinding[] {
  const elements = [...container.querySelectorAll<HTMLImageElement>('img')];
  const bindings = resolveNoteImageBindings(elements.map((img) => ({
    id: img.getAttribute('data-image-id') || '',
    src: img.getAttribute('src') || '',
    alt: img.getAttribute('alt') || '',
  })), records);
  elements.forEach((img, index) => {
    const binding = bindings[index];
    img.setAttribute('data-image-id', binding.id);
    if (binding.src) img.setAttribute('src', binding.src);
    else img.removeAttribute('src');
    if (binding.alt) img.setAttribute('alt', binding.alt);
  });
  return bindings;
}

export function noteImageById(records: NoteImageAttachment[] | undefined, id: string): NoteImageAttachment | undefined {
  return id ? records?.find((image) => image.id === id) : undefined;
}

export function updateNoteImageById(records: NoteImageAttachment[], replacement: NoteImageAttachment): NoteImageAttachment[] {
  return records.some((image) => image.id === replacement.id)
    ? records.map((image) => image.id === replacement.id ? replacement : image)
    : [...records, replacement];
}

export function deleteNoteImageById(records: NoteImageAttachment[], id: string): NoteImageAttachment[] {
  return records.filter((image) => image.id !== id);
}
