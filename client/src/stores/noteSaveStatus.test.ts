import assert from 'node:assert/strict';
import { useNoteStore } from './note-store';
import { noteService } from '../services/noteService';
import type { QuickNoteItem } from '../types/workspace';

async function main() {
  const note: QuickNoteItem = {
    id: 'test-note-save-status',
    title: 'Ghi chú thử nghiệm',
    content: '<p>Initial</p>',
    noteType: 'note',
    isLocked: true,
    password: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  useNoteStore.setState({ notes: [note], noteSaveStatuses: {} });
  const realSaveNote = noteService.saveNote;
  const realChangeColor = noteService.changeColor;
  const patches: Array<Parameters<typeof realSaveNote>[0]> = [];
  let rejectWrite: (reason: unknown) => void = () => {};
  try {
    noteService.saveNote = (patch) => {
      patches.push(patch);
      return new Promise<QuickNoteItem>((_resolve, reject) => { rejectWrite = reject; });
    };
    useNoteStore.getState().markNoteDirty(note.id);
    assert.equal(useNoteStore.getState().noteSaveStatuses[note.id], 'dirty');
    const promise = useNoteStore.getState().updateNote(note.id, { content: '<p>Not persisted</p>' });
    assert.equal(useNoteStore.getState().noteSaveStatuses[note.id], 'saving');
    assert.equal(Object.hasOwn(patches[0], 'password'), false, 'Ordinary edits must preserve the raw sealed PIN rather than write stale plaintext');
    rejectWrite(new DOMException('Browser quota exceeded', 'QuotaExceededError'));
    await assert.rejects(promise, { name: 'QuotaExceededError' });
    assert.equal(useNoteStore.getState().noteSaveStatuses[note.id], 'error', 'A failed write must never show saved');
    assert.equal(useNoteStore.getState().notes[0].content, note.content, 'Failed optimistic update rolls back');
    noteService.saveNote = async (patch) => ({ ...note, ...patch });
    await useNoteStore.getState().updateNote(note.id, { content: '<p>Persisted</p>' });
    assert.equal(useNoteStore.getState().noteSaveStatuses[note.id], 'saved');
    assert.equal(useNoteStore.getState().notes[0].content, '<p>Persisted</p>');
    // A slow appearance response may contain an older body than a newly saved edit.
    let resolveColor: (value: QuickNoteItem) => void = () => {};
    noteService.changeColor = () => new Promise<QuickNoteItem>(resolve => { resolveColor = resolve; });
    const color = useNoteStore.getState().changeColorNote(note.id, 'rose');
    await useNoteStore.getState().updateNote(note.id, {content:'<p>Newer body</p>'});
    resolveColor({...note, color:'rose', content:'<p>Persisted</p>'});
    await color;
    assert.equal(useNoteStore.getState().notes[0].content, '<p>Newer body</p>', 'Delayed appearance response must never overwrite a newer body');
    assert.equal(useNoteStore.getState().notes[0].color, 'rose');

    // Failure rollback touches only the intended field, not a later typed body.
    let rejectColor: (reason: unknown) => void = () => {};
    noteService.changeColor = () => new Promise<QuickNoteItem>((_,reject) => { rejectColor = reject; });
    const failColor = useNoteStore.getState().changeColorNote(note.id, 'blue');
    await useNoteStore.getState().updateNote(note.id, {content:'<p>Later edit</p>'});
    rejectColor(Error('synthetic color failure'));
    await failColor;
    assert.equal(useNoteStore.getState().notes[0].content, '<p>Later edit</p>');
    assert.equal(useNoteStore.getState().notes[0].color, 'rose');
    console.log('[PASS] Note save status tracks dirty, saving, quota error and confirmed success');
  } finally {
    noteService.saveNote = realSaveNote;
    noteService.changeColor = realChangeColor;
  }
}
main().catch((err) => { console.error(err); process.exitCode = 1; });
