/** First click establishes a start; the second completes the inclusive range,
 * regardless of click direction. Subsequent clicks begin a new range. */
export function pickPODateRange(iso: string, from: string, picking: 'from' | 'to'): { from: string; to: string; next: 'from' | 'to' } {
  if (picking === 'from' || !from) return { from: iso, to: iso, next: 'to' };
  return iso < from ? { from: iso, to: from, next: 'from' } : { from, to: iso, next: 'from' };
}
