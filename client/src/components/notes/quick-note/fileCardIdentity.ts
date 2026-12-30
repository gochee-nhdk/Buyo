/** Delete exactly the clicked document-card occurrence; never do name/URL matching or delete a shared binary. */
export function removeOneFileCard(editor: HTMLElement, card: HTMLElement): boolean {
  if (!editor.contains(card) || !card.classList.contains('apple-file-attachment')) return false;
  const parent = card.parentElement;
  card.remove();
  if (parent && parent.tagName.toLowerCase() === 'p' &&
      parent.children.length === 0 && !parent.textContent?.trim()) parent.remove();
  return true;
}

/** Ignore an asynchronous reattachment if its originating card/note has changed. */
export function isCurrentFileCard(
  editor: HTMLElement | null,
  currentNoteId: string | null,
  target: { badge: HTMLElement; noteId: string; oldFileId: string },
): boolean {
  return Boolean(editor && currentNoteId === target.noteId &&
    editor.contains(target.badge) &&
    target.badge.classList.contains('apple-file-attachment') &&
    target.badge.getAttribute('data-file-id') === target.oldFileId);
}
