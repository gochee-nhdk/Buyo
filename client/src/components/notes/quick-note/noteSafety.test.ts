import assert from 'node:assert/strict';
import { matchesNoteSearch, isWritingDraftContextCurrent } from './noteHelpers';
import type { QuickNoteItem } from '../../../types/workspace';

const checklist = {
  title: 'Việc hôm nay',
  noteType: 'checklist',
  content: '',
  checklistContent: '- [ ] Kiểm tra PO nội bộ',
  isLocked: false,
} satisfies Pick<QuickNoteItem, 'title' | 'content' | 'checklistContent' | 'noteType' | 'isLocked'>;
assert.equal(matchesNoteSearch(checklist, 'kiểm tra PO'), true, 'Checklist search indexes task content');
assert.equal(matchesNoteSearch({ ...checklist, isLocked: true }, 'kiểm tra PO'), false, 'Locked task contents excluded from search');
assert.equal(matchesNoteSearch({ ...checklist, isLocked: true }, 'kiểm tra PO', true), true, 'Explicitly unlocked content may be searched');
assert.equal(matchesNoteSearch({ ...checklist, isLocked: true }, 'Việc hôm nay'), true, 'Locked title remains discoverable');

const draft = { noteId: 'note-a', sourceHtml: '<p>Unselected prefix selected text suffix</p>', originalText: 'selected text' };
const current = { ...draft, selectedText: ' selected text ', locked: false };
assert.equal(isWritingDraftContextCurrent(draft, current), true);
assert.equal(isWritingDraftContextCurrent(draft, { ...current, noteId: 'note-b' }), false, 'Draft cannot target a different note');
assert.equal(isWritingDraftContextCurrent(draft, { ...current, sourceHtml: '<p>new revision</p>' }), false, 'Draft cannot target a changed revision');
assert.equal(isWritingDraftContextCurrent(draft, { ...current, selectedText: 'changed selection' }), false);
assert.equal(isWritingDraftContextCurrent(draft, { ...current, locked: true }), false, 'Locked note disallows AI apply');
console.log('[PASS] Safe search and AI draft context guards');
