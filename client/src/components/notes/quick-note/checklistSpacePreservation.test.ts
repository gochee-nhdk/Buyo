import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanChecklistText } from './noteHelpers';
import { sanitizeChecklistContent } from '../../../lib/htmlText';

test('cleanChecklistText and sanitizeChecklistContent preserve trailing spaces while typing Vietnamese tasks', () => {
  for (const fn of [cleanChecklistText, sanitizeChecklistContent]) {
    assert.equal(fn('- [ ] Đem HĐ '), '- [ ] Đem HĐ ');
    assert.equal(fn('- [ ] Đem HĐ  '), '- [ ] Đem HĐ  ');
    assert.equal(
      fn('- [ ] Đem HĐ \n- [x] Gửi PO nhà cung cấp '),
      '- [ ] Đem HĐ \n- [x] Gửi PO nhà cung cấp '
    );
  }
});

test('preserves empty checklist placeholder space and strips only leading spaces', () => {
  for (const fn of [cleanChecklistText, sanitizeChecklistContent]) {
    assert.equal(fn('- [ ] '), '- [ ] ');
    assert.equal(fn('   - [ ] Đem HĐ '), '- [ ] Đem HĐ ');
    assert.equal(fn('plain note line\n- [ ] Đem HĐ '), '- [ ] Đem HĐ ');
  }
});

test('strips HTML tags safely while keeping trailing space in checklist text', () => {
  for (const fn of [cleanChecklistText, sanitizeChecklistContent]) {
    assert.equal(fn('<p>- [ ] Đem HĐ </p>'), '- [ ] Đem HĐ ');
    assert.equal(fn('- [ ] Kiểm tra <b>HĐ</b> '), '- [ ] Kiểm tra HĐ ');
  }
});
