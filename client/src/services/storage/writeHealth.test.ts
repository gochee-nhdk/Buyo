import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportQuotaWriteFailure, reportCommittedWrite, getQuotaWriteFailures } from './writeHealth';
import { persistentStorage } from './persistentStorage';

test('a real quota refusal stays visible despite low estimate and unrelated writes', async () => {
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { storage: { persisted: async () => true, estimate: async () => ({
      usage: 61 * 1024 * 1024, quota: 10 * 1024 * 1024 * 1024,
    }) } },
  });
  try {
    reportQuotaWriteFailure('notes', 100);
    reportQuotaWriteFailure('attachments', 110);
    reportCommittedWrite('links');
    let status = await persistentStorage.getStatus();
    assert.equal(status.usagePercent, 0.6);
    assert.equal(status.healthLevel, 'ok', 'estimate must not trigger automatic snapshot cleanup');
    assert.deepEqual(status.quotaWriteFailures, [{ store: 'notes', at: 100 }, { store: 'attachments', at: 110 }]);
    reportCommittedWrite('notes');
    assert.deepEqual(getQuotaWriteFailures(), [{ store: 'attachments', at: 110 }]);
    reportCommittedWrite('attachments');
    status = await persistentStorage.getStatus();
    assert.deepEqual(status.quotaWriteFailures, []);
  } finally {
    reportCommittedWrite('notes');
    reportCommittedWrite('attachments');
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});
