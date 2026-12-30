import { test } from 'node:test';
import assert from 'node:assert/strict';
import root from '../server/src/routes/notifications.js';
import * as client from '../client/api/notifications/[action].js';

for (const [name, implementation] of [['Render', root], ['Vercel', client]]) {
  test(`${name}: alternate ports only after confirmed pre-delivery connection errors`, () => {
    for (const error of [
      { command: 'CONN', code: 'ECONNREFUSED' },
      { command: 'EHLO', code: 'ETIMEDOUT' },
      { command: 'STARTTLS', code: 'ETLS' },
      { code: 'ETIMEDOUT', timeoutType: 'CONNECT_TIMEOUT' },
    ]) assert.equal(implementation.isSafeSmtpPortFallback(error), true);
    for (const error of [
      { command: 'DATA', code: 'ETIMEDOUT' },
      { command: 'DATA', code: 'ESOCKET' },
      { code: 'ECONNRESET' },
      { timeoutType: 'SOCKET_TIMEOUT' },
      { command: 'AUTH PLAIN', code: 'EAUTH' },
      { command: 'RCPT TO', code: 'EENVELOPE', responseCode: 550 },
    ]) assert.equal(implementation.isSafeSmtpPortFallback(error), false);
  });
  test(`${name}: distinguishes ambiguous final delivery from explicit refusal`, () => {
    assert.equal(implementation.isSmtpDeliveryUncertain({ command: 'DATA', code: 'ETIMEDOUT' }), true);
    assert.equal(implementation.isSmtpDeliveryUncertain({ code: 'ECONNRESET' }), true);
    assert.equal(implementation.isSmtpDeliveryUncertain({ command: 'DATA', responseCode: 550 }), false);
    assert.equal(implementation.isSmtpDeliveryUncertain({ command: 'CONN', code: 'ECONNREFUSED' }), false);
  });
}
