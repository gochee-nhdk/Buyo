import assert from 'node:assert/strict';
import { matchesNoteSearch, matchesNoteSmartFilter, isWritingDraftContextCurrent } from './noteHelpers';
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

assert.equal(matchesNoteSearch(checklist, 'KIEM   TRA po'), true, 'Accent-insensitive Vietnamese query');
assert.equal(matchesNoteSearch(checklist, 'hom PO'), true, 'Several words may match title and checklist body');
const mediaNote: QuickNoteItem = {
  id: 'note-media', title: 'Báo cáo', content: '<p>Hàng nhập</p><span class="apple-file-attachment">Đơn hàng.xlsx</span>',
  tags: ['QuanTrọng'], images: [{ id: 'image-a', url: 'data:image/png;base64,AA', name: 'Ảnh kiểm kê.png', createdAt: '2026-12-31' }],
  createdAt: '2026-12-31', updatedAt: '2026-12-31', pinned: true, reminderAt: '2027-01-01',
};
assert.equal(matchesNoteSearch(mediaNote, 'anh kiem ke'), true);
assert.equal(matchesNoteSearch(mediaNote, 'don hang.xlsx'), true);
assert.equal(matchesNoteSearch(mediaNote, '#quantrong'), true);
assert.equal(matchesNoteSearch(mediaNote, 'bao cao nhap'), true);
const lockedMedia = { ...mediaNote, isLocked: true };
for (const q of ['anh kiem ke', 'don hang.xlsx', '#quantrong', 'hang nhap']) {
  assert.equal(matchesNoteSearch(lockedMedia, q), false, 'Locked metadata must not leak through search');
  assert.equal(matchesNoteSearch(lockedMedia, q, true), true);
  assert.equal(matchesNoteSearch(lockedMedia, q), false, 'Relocking immediately removes visibility');
}
assert.equal(matchesNoteSmartFilter(mediaNote, 'pinned'), true);
assert.equal(matchesNoteSmartFilter(mediaNote, 'attachments'), true);
assert.equal(matchesNoteSmartFilter(mediaNote, 'reminders'), true);
assert.equal(matchesNoteSmartFilter(lockedMedia, 'locked'), true);
assert.equal(matchesNoteSmartFilter(lockedMedia, 'attachments'), false);
assert.equal(matchesNoteSmartFilter(lockedMedia, 'reminders'), false);
assert.equal(matchesNoteSmartFilter(lockedMedia, 'attachments', true), true);
assert.equal(matchesNoteSmartFilter({ ...mediaNote, noteType: 'checklist' }, 'attachments'), false);
assert.equal(matchesNoteSmartFilter({ ...mediaNote, reminderCompleted: true }, 'reminders'), false);

const draft = { noteId: 'note-a', sourceHtml: '<p>Unselected prefix selected text suffix</p>', originalText: 'selected text' };
const current = { ...draft, selectedText: ' selected text ', locked: false };
assert.equal(isWritingDraftContextCurrent(draft, current), true);
assert.equal(isWritingDraftContextCurrent(draft, { ...current, noteId: 'note-b' }), false, 'Draft cannot target a different note');
assert.equal(isWritingDraftContextCurrent(draft, { ...current, sourceHtml: '<p>new revision</p>' }), false, 'Draft cannot target a changed revision');
assert.equal(isWritingDraftContextCurrent(draft, { ...current, selectedText: 'changed selection' }), false);
assert.equal(isWritingDraftContextCurrent(draft, { ...current, locked: true }), false, 'Locked note disallows AI apply');
console.log('[PASS] Safe search and AI draft context guards');
