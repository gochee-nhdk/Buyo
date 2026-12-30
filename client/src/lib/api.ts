import toast from 'react-hot-toast';
import { logRecoveredError } from '@/lib/logger';

export interface ApiRequestConfig {
  method?: string;
  url?: string;
  baseURL?: string;
  data?: unknown;
  headers?: Record<string, string>;
  timeout?: number;
  signal?: AbortSignal;
  suppressErrorToast?: boolean;
  showWakeupToast?: boolean;
  requestId?: string;
  _retryCount?: number;
  _usedFallbackBaseUrl?: boolean;
}

export interface ApiResponse<T = any> {
  data: T;
  status: number;
  statusText: string;
  headers: Headers;
  config: ApiRequestConfig;
  requestId?: string;
}

export class HttpError<T = any> extends Error {
  code?: string;
  config?: ApiRequestConfig;
  requestId?: string;
  response?: {
    status: number;
    statusText: string;
    data: T;
    headers: Headers;
  };

  constructor(
    message: string,
    options: {
      code?: string;
      config?: ApiRequestConfig;
      requestId?: string;
      response?: {
        status: number;
        statusText: string;
        data: T;
        headers: Headers;
      };
    } = {}
  ) {
    super(message);
    this.name = 'HttpError';
    this.code = options.code;
    this.config = options.config;
    this.requestId = options.requestId;
    this.response = options.response;
  }
}

export const COLD_START_TIMEOUT_MS = 65000;
export const RENDER_WAKEUP_TOAST_ID = 'render-wakeup-toast';

const stripTrailingSlashes = (input: string): string => {
  let end = input.length;
  while (end > 0 && input.charCodeAt(end - 1) === 47 /* '/' */) {
    end -= 1;
  }
  return end === input.length ? input : input.slice(0, end);
};

export const resolveApiBaseUrl = (rawUrl?: string): string => {
  if (!rawUrl || typeof rawUrl !== 'string') return '/api';
  const trimmed = stripTrailingSlashes(rawUrl.trim());
  if (!trimmed) return '/api';
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
};

const isProductionHttpsOrigin = (origin?: string): boolean => {
  if (!origin || !origin.startsWith('https://')) return false;
  try {
    const { hostname } = new URL(origin);
    return hostname !== 'localhost' && hostname !== '127.0.0.1';
  } catch {
    return false;
  }
};

/**
 * Prefer same-origin `/api` (Vercel Free Serverless, <1s cold start) on HTTPS production hosts
 * to eliminate Render Free 30-55s wake-up latency, falling back to `VITE_API_URL` only if needed.
 */
export const resolvePreferredApiBaseUrl = (rawUrl?: string, runtimeOrigin?: string): string => {
  if (isProductionHttpsOrigin(runtimeOrigin)) return '/api';
  return resolveApiBaseUrl(rawUrl);
};

export const getApiBaseUrl = (): string => {
  const origin = typeof window !== 'undefined' ? window.location.origin : undefined;
  return resolvePreferredApiBaseUrl(import.meta.env?.VITE_API_URL, origin);
};

export const getFallbackApiBaseUrl = (): string | null => {
  const configured = resolveApiBaseUrl(import.meta.env?.VITE_API_URL);
  return configured !== '/api' ? configured : null;
};

const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAYS_MS = [2000, 4500];
const RAW_HTTP_ERROR_RE = /^(network error|failed to fetch|load failed|request failed with status code \d+|timeout of \d+ms exceeded)$/i;

const computeJitteredDelayMs = (baseMs: number): number => {
  // +/-15% deterministic-range jitter to prevent synchronized thundering-herd retries
  const spread = Math.round(baseMs * 0.15);
  return baseMs - spread + Math.floor(Math.random() * (spread * 2 + 1));
};

const sleepWithAbort = (delayMs: number, signal?: AbortSignal): Promise<void> => {
  if (signal?.aborted) {
    return Promise.reject(new HttpError('Request aborted', { code: 'ERR_CANCELED' }));
  }
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new HttpError('Request aborted', { code: 'ERR_CANCELED' }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
};

const isIdempotentSmtpUrl = (url: string): boolean => {
  // Do not match a different endpoint or a query-string containing this path.
  return url.split(/[?#]/, 1)[0].replace(/\/+$/, '') === '/notifications/verify-smtp';
};

export const isSafeRetryableRequest = (
  method: string,
  url: string,
  _hasResponse: boolean,
  _isTimeout = false,
): boolean => {
  const normalizedMethod = (method || 'get').toLowerCase();
  if (normalizedMethod === 'get' || normalizedMethod === 'head') return true;
  if (normalizedMethod === 'post' && isIdempotentSmtpUrl(url)) return true;
  // A browser network error does not establish that the upstream has not
  // processed or billed a POST. Leave potentially billable and mail-sending
  // operations to explicit user retry after an ambiguous failure.
  return false;
};

export function isConfirmedMissingApiRoute(error?: { response?: { status: number; data?: unknown; headers?: Headers } } | null): boolean {
  const response = error?.response;
  if (response?.status !== 404) return false;
  if (response.headers?.get?.('x-vercel-error') === 'NOT_FOUND') return true;
  const data = response.data;
  return Boolean(typeof data === 'object' && data !== null &&
    (data as { error?: unknown }).error === 'NotFound' &&
    typeof (data as { message?: unknown }).message === 'string' &&
    (data as { message: string }).message.startsWith('Endpoint '));
}

export const sanitizeUserErrorMessage = (
  message: string | undefined | null,
  fallback: string,
): string => {
  const trimmed = typeof message === 'string' ? message.trim() : '';
  if (!trimmed || RAW_HTTP_ERROR_RE.test(trimmed)) {
    return fallback;
  }
  return trimmed;
};

const createRequestId = (): string => {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `buyo-${crypto.randomUUID()}`;
    }
  } catch (err) { logRecoveredError('api', err); }
  return `buyo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

export const formatApiErrorMessage = (
  error: unknown,
  fallback = 'Không thể kết nối tới máy chủ. Vui lòng thử lại sau vài giây.'
): string => {
  const err = error as HttpError<{ message?: string; error?: string | { message?: string } }> | undefined;
  const data = err?.response?.data;
  const serverMessage =
    (typeof data?.message === 'string' ? data.message : '') ||
    (typeof data?.error === 'object' && data.error && typeof data.error.message === 'string'
      ? data.error.message
      : '');
  if (serverMessage.trim() && !RAW_HTTP_ERROR_RE.test(serverMessage.trim())) {
    return serverMessage.trim();
  }

  const status = err?.response?.status;
  const code = String(err?.code || '');
  const rawMessage = String(err?.message || '');

  if (code === 'ERR_CANCELED') {
    return 'Yêu cầu đã được hủy.';
  }
  if (status !== undefined && RETRYABLE_STATUSES.has(status)) {
    return 'Máy chủ đang khởi động lại (Render Free), vui lòng chờ 10-20 giây rồi bấm thử lại.';
  }
  if (status === 400) {
    return 'Dữ liệu gửi lên chưa hợp lệ. Vui lòng kiểm tra lại thông tin và thử lại.';
  }
  if (status === 401 || status === 403) {
    return 'Yêu cầu không được cấp phép hoặc khóa truy cập không hợp lệ. Vui lòng kiểm tra lại cấu hình.';
  }
  if (status === 404) {
    return 'Không tìm thấy dịch vụ máy chủ tương ứng. Vui lòng tải lại trang hoặc thử lại sau.';
  }
  if (status === 413) {
    return 'Dung lượng dữ liệu gửi lên vượt quá giới hạn cho phép. Vui lòng rút gọn nội dung hoặc nén tệp.';
  }
  if (status === 429) {
    return 'Bạn đang gửi quá nhiều yêu cầu. Vui lòng đợi ít phút rồi thử lại.';
  }
  if (status !== undefined && status >= 500) {
    return 'Máy chủ đang gặp sự cố tạm thời. Vui lòng thử lại sau ít phút.';
  }

  if (code === 'ECONNABORTED' || /timeout/i.test(rawMessage)) {
    return 'Máy chủ phản hồi quá lâu (có thể đang khởi động từ chế độ ngủ). Vui lòng đợi vài giây rồi thử lại.';
  }

  if (!err?.response || code === 'ERR_NETWORK' || /network error|failed to fetch|load failed/i.test(rawMessage)) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return 'Thiết bị đang mất kết nối Internet. Vui lòng kiểm tra lại mạng và thử lại.';
    }
    return 'Không thể kết nối tới máy chủ (máy chủ có thể đang khởi động trong 30-55 giây hoặc mạng bị gián đoạn). Vui lòng chờ vài giây rồi thử lại.';
  }

  return sanitizeUserErrorMessage(rawMessage, fallback);
};

function buildRequestUrl(baseURL: string, url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const cleanBase = stripTrailingSlashes(baseURL);
  const cleanPath = url.startsWith('/') ? url : `/${url}`;
  return `${cleanBase}${cleanPath}`;
}

async function parseResponseBody(res: Response): Promise<any> {
  if (res.status === 204 || res.status === 205) return null;
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      return await res.json();
    } catch (err) {
      // Preserve canceled/failed response streams; neither is a successful
      // response. Malformed successful JSON must not silently become null.
      if (!(err instanceof SyntaxError) || res.ok) throw err;
      return null;
    }
  }
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

async function executeFetch<T = any>(config: ApiRequestConfig): Promise<ApiResponse<T>> {
  const method = (config.method || 'GET').toUpperCase();
  const baseURL = config.baseURL ?? api.defaults.baseURL;
  const url = buildRequestUrl(baseURL, config.url || '');
  const timeoutMs = config.timeout ?? api.defaults.timeout;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new HttpError('Network Error', {
      code: 'ERR_NETWORK',
      config,
    });
  }

  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const onExternalAbort = () => controller.abort();
  if (config.signal) {
    if (config.signal.aborted) {
      controller.abort();
    } else {
      config.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  const requestId =
    config.requestId ||
    config.headers?.['X-Request-Id'] ||
    config.headers?.['x-request-id'] ||
    createRequestId();

  const headers: Record<string, string> = {
    ...api.defaults.headers,
    ...config.headers,
    'X-Request-Id': requestId,
  };

  const init: RequestInit = {
    method,
    headers,
    signal: controller.signal,
  };

  if (config.data !== undefined && method !== 'GET' && method !== 'HEAD') {
    if (typeof config.data === 'string' || config.data instanceof FormData || config.data instanceof Blob) {
      init.body = config.data as BodyInit;
    } else {
      init.body = JSON.stringify(config.data);
    }
  }

  try {
    const res = await fetch(url, init);
    const responseRequestId = res.headers?.get?.('x-request-id') || requestId;
    let data: unknown;
    try {
      data = await parseResponseBody(res);
    } catch (err) {
      // Our controller remains active while the response body is consumed.
      if (timedOut || config.signal?.aborted) throw err;
      throw new HttpError('Invalid or interrupted response body', {
        code: 'ERR_BAD_RESPONSE',
        config,
        requestId: responseRequestId,
        response: { status: res.status, statusText: res.statusText, data: null, headers: res.headers },
      });
    }

    if (!res.ok) {
      throw new HttpError(`Request failed with status code ${res.status}`, {
        code: res.status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
        config,
        requestId: responseRequestId,
        response: {
          status: res.status,
          statusText: res.statusText,
          data,
          headers: res.headers,
        },
      });
    }

    toast.dismiss(RENDER_WAKEUP_TOAST_ID);
    return {
      data: data as T,
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
      config,
      requestId: responseRequestId,
    };
  } catch (err: unknown) {
    if (err instanceof HttpError) {
      throw err;
    }
    if (timedOut) {
      throw new HttpError(`timeout of ${timeoutMs}ms exceeded`, {
        code: 'ECONNABORTED',
        config,
        requestId,
      });
    }
    if (config.signal?.aborted) {
      throw new HttpError('Request aborted', {
        code: 'ERR_CANCELED',
        config,
        requestId,
      });
    }
    throw new HttpError((err as Error)?.message || 'Network Error', {
      code: 'ERR_NETWORK',
      config,
      requestId,
    });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (config.signal) {
      config.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function requestWithInterceptors<T = any>(rawConfig: ApiRequestConfig): Promise<ApiResponse<T>> {
  const config: ApiRequestConfig = {
    ...rawConfig,
    requestId: rawConfig.requestId || createRequestId(),
  };
  try {
    return await executeFetch<T>(config);
  } catch (err: unknown) {
    const error = err instanceof HttpError ? err : new HttpError(String(err), { config, requestId: config.requestId });
    const status = error.response?.status;
    const method = (config.method || 'get').toLowerCase();
    const isNetworkOrColdStart = !error.response || (status !== undefined && RETRYABLE_STATUSES.has(status));

    const suppressErrorToast = Boolean(
      config.suppressErrorToast ||
      config.headers?.['X-Suppress-Error-Toast'] ||
      config.headers?.['x-suppress-error-toast']
    );

    // Same-origin fallback is allowed only for safe operations or a confirmed missing route.
    const isFallbackEligibleStatus = status === 404 || !error.response || (status !== undefined && status >= 500);
    if (
      !config._usedFallbackBaseUrl &&
      !config.signal?.aborted &&
      (config.baseURL === '/api' || (!config.baseURL && api.defaults.baseURL === '/api')) &&
      isFallbackEligibleStatus
    ) {
      const fallbackBase = getFallbackApiBaseUrl();
      if (fallbackBase) {
        const url = String(config.url || '');
        const isTimeout = error.code === 'ECONNABORTED' || /timeout/i.test(String(error.message || ''));
        const routeMissing = isConfirmedMissingApiRoute(error);
        // Only fall back for idempotent operations or a confirmed missing
        // application route, not an upstream model/provider 404.
        const isSafeFallback = routeMissing ||
          isSafeRetryableRequest(method, url, Boolean(error.response), isTimeout);
        if (isSafeFallback) {
          config._usedFallbackBaseUrl = true;
          config.baseURL = fallbackBase;
          return requestWithInterceptors<T>(config);
        }
      }
    }

    // Retry transient network / Render Free cold-start errors with jittered abort-aware backoff
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isNetworkOrColdStart && !isOffline && !config.signal?.aborted) {
      const url = String(config.url || '');
      const isIdempotentSmtp = isIdempotentSmtpUrl(url);
      const isTimeout = error.code === 'ECONNABORTED' || /timeout/i.test(String(error.message || ''));
      const isRetryableMethod = isSafeRetryableRequest(method, url, Boolean(error.response), isTimeout);
      const retryCount = config._retryCount || 0;

      if (isRetryableMethod && retryCount < RETRY_DELAYS_MS.length) {
        config._retryCount = retryCount + 1;
        if (isIdempotentSmtp && (!config.timeout || config.timeout < COLD_START_TIMEOUT_MS)) {
          config.timeout = COLD_START_TIMEOUT_MS;
        }
        if (retryCount === 0 && (config.showWakeupToast || (isIdempotentSmtp && !suppressErrorToast))) {
          toast.loading(
            'Máy chủ đang khởi động lại (Render Free, khoảng 30-55 giây), đang tự động thử lại...',
            {
              id: RENDER_WAKEUP_TOAST_ID,
              duration: COLD_START_TIMEOUT_MS,
            }
          );
        }
        await sleepWithAbort(computeJitteredDelayMs(RETRY_DELAYS_MS[retryCount]), config.signal);
        return requestWithInterceptors<T>(config);
      }
    }

    toast.dismiss(RENDER_WAKEUP_TOAST_ID);

    if (!suppressErrorToast) {
      if (status && RETRYABLE_STATUSES.has(status)) {
        toast.error('Máy chủ đang khởi động lại, vui lòng thử lại sau vài giây.');
      } else if (status && status >= 500) {
        toast.error('Lỗi hệ thống máy chủ. Vui lòng thử lại sau.');
      }
    }
    throw error;
  }
}

const inFlightGetRequests = new Map<string, Promise<ApiResponse<any>>>();

export const api = {
  defaults: {
    baseURL: getApiBaseUrl(),
    timeout: 30000,
    headers: {
      'Content-Type': 'application/json',
    } as Record<string, string>,
  },
  request<T = any>(config: ApiRequestConfig): Promise<ApiResponse<T>> {
    return requestWithInterceptors<T>(config);
  },
  get<T = any>(url: string, config: ApiRequestConfig = {}): Promise<ApiResponse<T>> {
    if (!config.signal) {
      const baseURL = config.baseURL ?? api.defaults.baseURL;
      const headerPairs = [...new Headers({ ...api.defaults.headers, ...config.headers }).entries()]
        .sort(([a], [b]) => a.localeCompare(b));
      const dedupeKey = JSON.stringify([
        buildRequestUrl(baseURL, url),
        headerPairs,
        config.timeout ?? api.defaults.timeout,
        config.suppressErrorToast ?? false,
        config.showWakeupToast ?? false,
        config.requestId ?? null,
      ]);
      const existing = inFlightGetRequests.get(dedupeKey);
      if (existing) return existing as Promise<ApiResponse<T>>;
      const reqPromise = requestWithInterceptors<T>({ ...config, method: 'GET', url }).finally(() => {
        if (inFlightGetRequests.get(dedupeKey) === reqPromise) {
          inFlightGetRequests.delete(dedupeKey);
        }
      });
      inFlightGetRequests.set(dedupeKey, reqPromise);
      return reqPromise;
    }
    return requestWithInterceptors<T>({ ...config, method: 'GET', url });
  },
  post<T = any>(url: string, data?: unknown, config: ApiRequestConfig = {}): Promise<ApiResponse<T>> {
    return requestWithInterceptors<T>({ ...config, method: 'POST', url, data });
  },
};

/**
 * Fire-and-forget early warm-up ping to wake up Render Free instance on app launch.
 */
let warmupDispatched = false;
export const warmupBackend = (): void => {
  if (warmupDispatched || typeof window === 'undefined') return;
  // Same-origin '/api' runs on Vercel Serverless; no Render warm-up is needed.
  if (getApiBaseUrl() === '/api') {
    warmupDispatched = true;
    return;
  }
  warmupDispatched = true;
  api
    .get('/health', { suppressErrorToast: true, timeout: COLD_START_TIMEOUT_MS })
    .catch(() => {
      // Non-blocking warm-up; ignore errors if offline
    });
};
