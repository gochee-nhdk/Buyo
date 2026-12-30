import { describe, expect, it } from 'vitest';
import { classifySmtpFailure, recordReminderEmailDelivery, readReminderEmailDeliveries } from './reminderDeliveryStatus';

describe('automatic reminder email outcome ledger', () => {
  it('keeps confirmed rejection separate from uncertain SMTP results', () => {
    expect(classifySmtpFailure(400)).toBe('failed');
    expect(classifySmtpFailure(429)).toBe('failed');
    expect(classifySmtpFailure(400, 'DeliveryUnconfirmed')).toBe('unknown');
    expect(classifySmtpFailure(504)).toBe('unknown');
    expect(classifySmtpFailure()).toBe('unknown');
  });
  it('preserves latest per-reminder outcome and converts interrupted pending to unknown', () => {
    let raw = '';
    const storage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value; } };
    recordReminderEmailDelivery('test-note', 'pending', storage, 1_000);
    expect(readReminderEmailDeliveries(storage, 2_000)[0].state).toBe('pending');
    expect(readReminderEmailDeliveries(storage, 100_000)[0].state).toBe('unknown');
    recordReminderEmailDelivery('test-note', 'sent', storage, 101_000);
    expect(readReminderEmailDeliveries(storage, 102_000)).toEqual([{ key: 'test-note', state: 'sent', updatedAt: 101_000 }]);
  });
});
