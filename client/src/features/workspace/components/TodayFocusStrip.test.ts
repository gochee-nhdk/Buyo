import assert from 'node:assert';
import {
  completeChecklistTodoInNote,
  getNormalizedChecklistLines,
} from './TodayFocusStrip';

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

console.log('✓ TodayFocusStrip completeChecklistTodoInNote tests passed!');
