/**
 * Sensitive Clipboard Security Helper (OWASP ASVS 5.0.0 V8.2 / V14)
 * Copies sensitive secrets (passwords, Gemini API keys, Recovery Keys) and automatically
 * wipes the clipboard after a bounded TTL (default 45s) or immediately upon screen lock.
 */

const DEFAULT_SENSITIVE_CLIPBOARD_TTL_MS = 45_000;

let activeClearTimer: ReturnType<typeof setTimeout> | null = null;
let activeCopyToken = 0;
let lastCopiedSecret: string | null = null;

function cancelPendingClearTimer(): void {
  if (activeClearTimer !== null) {
    clearTimeout(activeClearTimer);
    activeClearTimer = null;
  }
}

async function writeClipboardRaw(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback in restricted browser contexts
    }
  }

  if (typeof document !== 'undefined' && document.body && typeof document.execCommand === 'function') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    try {
      textarea.select();
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      textarea.value = '';
      if (textarea.parentNode) {
        textarea.parentNode.removeChild(textarea);
      }
    }
  }

  return false;
}

/**
 * Immediately clears the system clipboard and cancels any pending sensitive auto-clear timer.
 * Safe to invoke on lock screen transitions (`lockNow`, `checkAutoLock`) even when unfocused.
 */
export async function clearSensitiveClipboardNow(): Promise<void> {
  activeCopyToken += 1;
  cancelPendingClearTimer();
  lastCopiedSecret = null;

  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText('');
    } catch {
      // Browsers may reject writeText when tab is backgrounded/unfocused; fail silently
    }
  }
}

/**
 * Copies a sensitive secret to the system clipboard and schedules automatic clearing after `ttlMs` (default 45s).
 * If the user subsequently copied something else (detectable when `readText` is permitted),
 * avoids overwriting unrelated clipboard content.
 */
export async function copySensitiveToClipboard(
  text: string,
  ttlMs: number = DEFAULT_SENSITIVE_CLIPBOARD_TTL_MS
): Promise<boolean> {
  if (!text || typeof text !== 'string') {
    return false;
  }

  const copied = await writeClipboardRaw(text);
  if (!copied) {
    return false;
  }

  cancelPendingClearTimer();
  activeCopyToken += 1;
  const currentToken = activeCopyToken;
  lastCopiedSecret = text;

  const safeTtlMs = Number.isFinite(ttlMs) && ttlMs >= 0 ? ttlMs : DEFAULT_SENSITIVE_CLIPBOARD_TTL_MS;
  activeClearTimer = setTimeout(() => {
    if (activeCopyToken !== currentToken) return;
    activeClearTimer = null;
    const expectedSecret = lastCopiedSecret;
    lastCopiedSecret = null;

    void (async () => {
      try {
        if (typeof navigator === 'undefined' || !navigator.clipboard) return;
        if (typeof navigator.clipboard.readText === 'function') {
          try {
            const currentClipboard = await navigator.clipboard.readText();
            if (expectedSecret !== null && currentClipboard !== expectedSecret) {
              // User copied something else in the meantime; preserve their newer clipboard content
              return;
            }
          } catch {
            // Passive readText denied by browser permission model; proceed with clearing
          }
        }
        if (typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText('');
        }
      } catch {
        // Ignore unfocused-document clipboard permission rejections
      }
    })();
  }, safeTtlMs);

  return true;
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('fm:vault-locked', () => {
    void clearSensitiveClipboardNow();
  });
}
