import { describe, expect, it } from 'vitest';
import { shouldPrefetchStartupChunks } from './preloadPolicy';

describe('opportunistic chunk preloading', () => {
  it('permits idle preloading on capable visible devices and browsers without optional hints', () => {
    expect(shouldPrefetchStartupChunks({ connection: { effectiveType: '4g' }, hardwareConcurrency: 8, deviceMemory: 8 })).toBe(true);
    expect(shouldPrefetchStartupChunks({})).toBe(true);
  });
  it('skips speculative chunks in low-power mode, background tabs and constrained environments', () => {
    for (const options of [
      { lowPowerMode: true }, { hidden: true }, { connection: { saveData: true } },
      { connection: { effectiveType: '3g' } }, { connection: { effectiveType: '2g' } },
      { hardwareConcurrency: 2 }, { deviceMemory: 2 },
    ]) expect(shouldPrefetchStartupChunks(options)).toBe(false);
  });
});
