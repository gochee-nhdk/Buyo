import assert from 'node:assert';
import {
  completeChecklistTodoInNote,
  computeVisibleTodoCount,
  getNormalizedChecklistLines,
  prependChecklistTodoToNote,
} from './todayFocusHelpers';

// 1. Standard pending checklistContent line -> [x]
{
  const note = {
    checklistContent: '- [ ] update key link + tracking\n- [ ] xuất trả',
    content: '<p><br></p>',
  };
  const update = completeChecklistTodoInNote(note, {
    lineIndex: 0,
    text: 'update key link + tracking',
  });
  assert.deepStrictEqual(update, {
    checklistContent: '- [x] update key link + tracking\n- [ ] xuất trả',
  });
}

// 2. Legacy HTML content fallback where HTML stripping shifts lineIndex
{
  const note = {
    checklistContent: '',
    content: '<p>- [ ] update key link + tracking</p><p>- [ ] xuất trả</p>',
  };
  const lines = getNormalizedChecklistLines(note);
  const xuatTraIndex = lines.findIndex((l) => l.includes('xuất trả'));
  assert.ok(xuatTraIndex > 0, 'Expected shifted lineIndex for HTML fallback');

  const update = completeChecklistTodoInNote(note, {
    lineIndex: xuatTraIndex,
    text: 'xuất trả',
  });
  assert.ok(update?.checklistContent.includes('- [x] xuất trả'));
  assert.ok(update?.checklistContent.includes('- [ ] update key link + tracking'));
}

// 3. Stale shifted lineIndex + CRLF endings + taskReminders sync
{
  const note = {
    checklistContent: '- [ ] việc mới\r\n- [ ] update key link + tracking\r\n- [ ] xuất trả',
    content: '',
    taskReminders: [
      { lineIndex: 2, taskText: 'xuất trả', reminderAt: '2026-12-21T10:00:00Z', reminderCompleted: false },
    ],
  };
  const update = completeChecklistTodoInNote(note, {
    lineIndex: 1,
    text: 'xuất trả',
  });
  assert.strictEqual(
    update?.checklistContent,
    '- [ ] việc mới\n- [ ] update key link + tracking\n- [x] xuất trả'
  );
  assert.strictEqual(update?.taskReminders?.[0].reminderCompleted, true);
}

// 4. Prepend todo to fresh checklist note without leaking <p><br></p> HTML or empty placeholder line
{
  const emptyChecklistNote = {
    checklistContent: '',
    content: '<p><br></p>',
    taskReminders: [],
  };
  const added = prependChecklistTodoToNote(emptyChecklistNote, '  Gọi NCC xác nhận đơn  ');
  assert.deepStrictEqual(added, {
    checklistContent: '- [ ] Gọi NCC xác nhận đơn',
    taskReminders: [],
  });

  const placeholderNote = {
    checklistContent: '- [ ] ',
    content: '<p><br></p>',
  };
  const addedPlaceholder = prependChecklistTodoToNote(placeholderNote, 'Kiểm tra tồn kho');
  assert.deepStrictEqual(addedPlaceholder, {
    checklistContent: '- [ ] Kiểm tra tồn kho',
  });
}

// 5. Prepend todo shifts existing taskReminders lineIndex & task-<idx> IDs cleanly
{
  const note = {
    checklistContent: '- [ ] Việc cũ 1\n- [ ] Việc cũ 2',
    content: '<p><br></p>',
    taskReminders: [
      { id: 'task-0', lineIndex: 0, taskText: 'Việc cũ 1', reminderAt: '2026-12-23T09:00:00Z', reminderCompleted: false },
      { id: 'custom-rem-2', lineIndex: 1, taskText: 'Việc cũ 2', reminderAt: '2026-12-23T11:00:00Z', reminderCompleted: false },
    ],
  };
  const added = prependChecklistTodoToNote(note, 'Việc mới khẩn');
  assert.strictEqual(
    added?.checklistContent,
    '- [ ] Việc mới khẩn\n- [ ] Việc cũ 1\n- [ ] Việc cũ 2'
  );
  assert.strictEqual(added?.taskReminders?.[0].lineIndex, 1);
  assert.strictEqual(added?.taskReminders?.[0].id, 'task-1');
  assert.strictEqual(added?.taskReminders?.[1].lineIndex, 2);
  assert.strictEqual(added?.taskReminders?.[1].id, 'custom-rem-2');

  // Completing a shifted item still marks its shifted reminder completed
  const afterComplete = completeChecklistTodoInNote(
    { ...note, ...added },
    { lineIndex: 1, text: 'Việc cũ 1' }
  );
  assert.strictEqual(afterComplete?.taskReminders?.[0].reminderCompleted, true);
  assert.strictEqual(afterComplete?.taskReminders?.[1].reminderCompleted, false);
}

// 6. Responsive width-aware visible todo pill calculation
{
  // Wide desktop strip (1300px) with 5 typical Vietnamese tasks (~210px each): shows ALL 5, no "+2 việc khác"
  assert.strictEqual(
    computeVisibleTodoCount([240, 205, 195, 220, 190], 5, 1300, { gap: 8, overflowPillWidth: 120, maxRows: 2 }),
    5
  );

  // Narrow container (450px, maxRows=2) with 6 pills (~200px each): fits 3 items + overflow pill cleanly across 2 rows
  assert.strictEqual(
    computeVisibleTodoCount([200, 200, 200, 200, 200, 200], 6, 450, { gap: 8, overflowPillWidth: 120, maxRows: 2 }),
    3
  );

  // Overflow pill always reserves room when totalPendingCount exceeds measured candidates
  assert.strictEqual(
    computeVisibleTodoCount([200, 200, 200], 10, 1300, { gap: 8, overflowPillWidth: 120, maxRows: 2 }),
    3
  );
}

console.log('✓ TodayFocusStrip checklist sync, width-fit & completion tests passed!');

// Locked checklists are not visible or editable from the workspace.
const lockedNote = { checklistContent: '- [ ] việc bí mật', content: '', isLocked: true };
assert.deepStrictEqual(getNormalizedChecklistLines(lockedNote), []);
assert.equal(prependChecklistTodoToNote(lockedNote, 'việc mới'), null);
assert.equal(completeChecklistTodoInNote(lockedNote, { lineIndex: 0, text: 'việc bí mật' }), null);
assert.equal(completeChecklistTodoInNote({ checklistContent: '- [ ] unrelated task' }, {
  lineIndex: 0, text: 'deleted task'
}), null, 'Stale row index must not complete a different task');

const duplicateTodos = {
  checklistContent: '- [ ] Kiểm tra hàng\n- [ ] Kiểm tra hàng',
  taskReminders: [{id:'task-0',lineIndex:0,taskText:'Kiểm tra hàng',reminderCompleted:false}, {id:'task-1',lineIndex:1,taskText:'Kiểm tra hàng',reminderCompleted:false}],
};
const exact = completeChecklistTodoInNote(duplicateTodos,{lineIndex:1,text:'Kiểm tra hàng'});
assert.equal(exact?.checklistContent, '- [ ] Kiểm tra hàng\n- [x] Kiểm tra hàng');
assert.equal(exact?.taskReminders?.[0].reminderCompleted, false);
assert.equal(exact?.taskReminders?.[1].reminderCompleted, true);
assert.equal(completeChecklistTodoInNote(duplicateTodos, {lineIndex:9,text:'Kiểm tra hàng'}), null);
