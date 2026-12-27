/**
 * Structured development-only logger and recovered-error reporter.
 * Keeps production consoles completely silent (zero workspace data leakage)
 * while giving developers clear diagnostics in DEV mode instead of silent empty catch blocks.
 */

const isDev = Boolean(import.meta.env?.DEV);

export function devLog(scope: string, ...args: unknown[]): void {
  if (!isDev) return;
  console.info(`[Buyo:${scope}]`, ...args);
}

export function devWarn(scope: string, ...args: unknown[]): void {
  if (!isDev) return;
  console.warn(`[Buyo:${scope}]`, ...args);
}

/**
 * Records a recovered/non-fatal error in DEV mode without polluting production consoles
 * or swallowing unexpected faults silently during development.
 */
export function logRecoveredError(scope: string, error?: unknown): void {
  if (!isDev) return;
  if (error instanceof DOMException && error.name === 'AbortError') return;
  console.warn(`[Buyo:${scope}] Recovered non-fatal error:`, error);
}
