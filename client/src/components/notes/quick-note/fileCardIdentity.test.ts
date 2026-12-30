import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCurrentFileCard, removeOneFileCard } from './fileCardIdentity';

test('removes only the selected document card even when two cards share name and file blob id', () => {
  const nodes = new Set<unknown>();
  const editor = { contains: (node: unknown) => nodes.has(node) } as unknown as HTMLElement;
  function node(type: string) {
    const item = {
      classList: { contains: (name: string) => name === type },
      parentElement: null,
      dataFileId: 'identical-blob-id',
      name: 'same.png',
      remove: () => nodes.delete(item),
    };
    nodes.add(item);
    return item as unknown as HTMLElement;
  }
  const first = node('apple-file-attachment');
  const second = node('apple-file-attachment');
  const image = node('apple-img-wrapper');
  assert.equal(removeOneFileCard(editor, second), true);
  assert.equal(nodes.has(first), true);
  assert.equal(nodes.has(second), false);
  assert.equal(nodes.has(image), true);
  assert.equal(removeOneFileCard(editor, image), false);
  assert.equal(removeOneFileCard(editor, second), false);
});

test('reattachment is scoped to the original card, note and blob reference', () => {
  let fileId = 'old-id';
  let present = true;
  const badge = {
    classList: { contains: (name: string) => name === 'apple-file-attachment' },
    getAttribute: (name: string) => name === 'data-file-id' ? fileId : null,
  } as unknown as HTMLElement;
  const editor = { contains: (node: unknown) => present && node === badge } as unknown as HTMLElement;
  const target = { badge, noteId: 'note-a', oldFileId: 'old-id' };
  assert.equal(isCurrentFileCard(editor, 'note-a', target), true);
  assert.equal(isCurrentFileCard(editor, 'note-b', target), false);
  fileId = 'new-id';
  assert.equal(isCurrentFileCard(editor, 'note-a', target), false);
  fileId = 'old-id';
  present = false;
  assert.equal(isCurrentFileCard(editor, 'note-a', target), false);
});
