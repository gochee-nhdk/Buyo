/**
 * Lightweight runtime compatibility guards & polyfills for older devices and OS versions
 * (iOS 14–15 Safari, older Android 9/10 WebViews, older Windows/macOS browsers, non-HTTPS LAN contexts).
 * Runs synchronously before React mounts so no component or service crashes on missing modern APIs.
 */

export function applyBrowserCompatGuards(): void {
  if (typeof window === 'undefined') return;

  // 1. crypto.randomUUID fallback (missing on iOS < 15.4, Android WebView < 92, and non-HTTPS LAN)
  try {
    const cryptoObj = globalThis.crypto as (Crypto & { randomUUID?: () => string }) | undefined;
    if (cryptoObj && typeof cryptoObj.randomUUID !== 'function') {
      cryptoObj.randomUUID = () => {
        const bytes = new Uint8Array(16);
        if (typeof cryptoObj.getRandomValues === 'function') {
          cryptoObj.getRandomValues(bytes);
        } else {
          for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
      };
    }
  } catch {
    // Ignore read-only crypto object on locked-down environments
  }

  // 2. Object.hasOwn (missing on Safari < 15.4 / Chrome < 93)
  if (typeof (Object as { hasOwn?: unknown }).hasOwn !== 'function') {
    (Object as { hasOwn?: (obj: object, prop: PropertyKey) => boolean }).hasOwn = (obj, prop) =>
      Object.prototype.hasOwnProperty.call(obj, prop);
  }

  // 3. Array.prototype.at & String.prototype.at (missing on Safari < 15.4 / Chrome < 92)
  if (typeof Array.prototype.at !== 'function') {
    Object.defineProperty(Array.prototype, 'at', {
      value: function at<T>(this: T[], index: number): T | undefined {
        const len = this.length;
        const k = index >= 0 ? index : len + index;
        return k >= 0 && k < len ? this[k] : undefined;
      },
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  if (typeof String.prototype.at !== 'function') {
    Object.defineProperty(String.prototype, 'at', {
      value: function at(this: string, index: number): string | undefined {
        const len = this.length;
        const k = index >= 0 ? index : len + index;
        return k >= 0 && k < len ? this.charAt(k) : undefined;
      },
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }

  // 4. structuredClone fallback (missing on Safari < 15.4 / Chrome < 98)
  if (typeof globalThis.structuredClone !== 'function') {
    globalThis.structuredClone = <T>(value: T): T => {
      if (value === null || typeof value !== 'object') return value;
      return JSON.parse(JSON.stringify(value)) as T;
    };
  }

  // 5. AbortSignal.timeout fallback (missing on Safari < 16 / Chrome < 103)
  if (
    typeof AbortSignal !== 'undefined' &&
    typeof (AbortSignal as { timeout?: unknown }).timeout !== 'function' &&
    typeof AbortController !== 'undefined'
  ) {
    (AbortSignal as { timeout?: (ms: number) => AbortSignal }).timeout = (ms: number) => {
      const controller = new AbortController();
      setTimeout(() => {
        try {
          controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
        } catch {
          controller.abort();
        }
      }, ms);
      return controller.signal;
    };
  }

  // 6. requestIdleCallback / cancelIdleCallback fallback (missing on Safari < 16.4 / iOS Safari)
  if (typeof window.requestIdleCallback !== 'function') {
    window.requestIdleCallback = ((cb: IdleRequestCallback) => {
      const start = Date.now();
      return window.setTimeout(() => {
        cb({
          didTimeout: false,
          timeRemaining: () => Math.max(0, 50 - (Date.now() - start)),
        });
      }, 1);
    }) as typeof window.requestIdleCallback;
  }
  if (typeof window.cancelIdleCallback !== 'function') {
    window.cancelIdleCallback = ((id: number) => {
      window.clearTimeout(id);
    }) as typeof window.cancelIdleCallback;
  }

  // 7. Auto-enable legacy GPU / low-memory class on older devices without backdrop-filter or <= 2 cores/GB
  try {
    const supportsBackdrop =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      (CSS.supports('backdrop-filter', 'blur(1px)') || CSS.supports('-webkit-backdrop-filter', 'blur(1px)'));
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    const mem = typeof navigator !== 'undefined' ? (navigator as { deviceMemory?: number }).deviceMemory || 4 : 4;
    if (!supportsBackdrop || cores <= 2 || mem <= 2) {
      document.documentElement.classList.add('fm-legacy-gpu');
    }
  } catch {
    // Ignore CSS.supports errors on very old engines
  }
}
