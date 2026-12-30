/** Background prefetch is optional: on-demand route loading is always available. */
export function shouldPrefetchStartupChunks(options: {
  lowPowerMode?: boolean;
  hidden?: boolean;
  connection?: { saveData?: boolean; effectiveType?: string };
  hardwareConcurrency?: number;
  deviceMemory?: number;
}): boolean {
  const { lowPowerMode, hidden, connection, hardwareConcurrency, deviceMemory } = options;
  if (lowPowerMode || hidden || connection?.saveData) return false;
  if (['slow-2g', '2g', '3g'].includes(connection?.effectiveType || '')) return false;
  if (typeof hardwareConcurrency === 'number' && hardwareConcurrency > 0 && hardwareConcurrency <= 2) return false;
  if (typeof deviceMemory === 'number' && deviceMemory > 0 && deviceMemory <= 2) return false;
  return true;
}
