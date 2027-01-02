import { describe, expect, it, vi } from 'vitest';
import { holdExclusiveToastGate, isExclusiveToastGateHeld, subscribeExclusiveToastGate } from './exclusiveToastGate';
describe('exclusive toast ownership', () => {
  it('publishes only first acquire and last release, independent of release order', () => {
    const listener=vi.fn();const unsubscribe=subscribeExclusiveToastGate(listener);
    const a=holdExclusiveToastGate(),b=holdExclusiveToastGate();
    try {
      expect(isExclusiveToastGateHeld()).toBe(true);expect(listener).toHaveBeenCalledTimes(1);
      a();a();expect(isExclusiveToastGateHeld()).toBe(true);expect(listener).toHaveBeenCalledTimes(1);
      b();expect(isExclusiveToastGateHeld()).toBe(false);expect(listener).toHaveBeenCalledTimes(2);
    }finally{a();b();unsubscribe();}
  });
});
