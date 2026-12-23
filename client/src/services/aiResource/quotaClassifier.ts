/**
 * Buyo AI Resource Manager - Quota Error Classifier & Pacific Time Reset Calculator
 * Pure, deterministic classification of Gemini / Vertex Express errors without leaking secrets.
 */

export type QuotaErrorCategory =
  | 'ACTIVE'
  | 'RATE_LIMITED_RPM'
  | 'RATE_LIMITED_TPM'
  | 'DAILY_QUOTA_EXHAUSTED'
  | 'PROJECT_QUOTA_EXHAUSTED'
  | 'SPEND_LIMIT_EXCEEDED'
  | 'BILLING_REQUIRED'
  | 'INVALID_KEY'
  | 'PERMISSION_DENIED'
  | 'MODEL_UNAVAILABLE'
  | 'NETWORK_ERROR'
  | 'UPSTREAM_OVERLOAD'
  | 'TIMEOUT'
  | 'DISABLED'
  | 'UNKNOWN';

export type LegacyHealthStatus = 'active' | 'quota_exceeded' | 'invalid' | 'network_error';

export type ResetConfidence = 'provider_reported' | 'estimated' | 'unknown';

export interface ClassifiedQuotaError {
  category: QuotaErrorCategory;
  legacyStatus: LegacyHealthStatus;
  scope: 'none' | 'credential' | 'project' | 'model' | 'network';
  retryable: boolean;
  retryAfterMs: number | null;
  resetAtIso: string | null;
  resetConfidence: ResetConfidence;
  messageVi: string;
  httpStatus?: number;
}

export const CATEGORY_MESSAGES_VI: Record<QuotaErrorCategory, string> = {
  ACTIVE: 'API Key đang hoạt động bình thường.',
  RATE_LIMITED_RPM:
    'Project đang gặp giới hạn tần suất (RPM). Buyo sẽ tạm ngưng request đến khi có thể thử lại.',
  RATE_LIMITED_TPM:
    'Model đang chạm giới hạn token mỗi phút (TPM). Buyo sẽ tạm ngưng model này đến khi có thể thử lại.',
  DAILY_QUOTA_EXHAUSTED:
    'Quota trong ngày của model này đã hết. Hệ thống sẽ chờ thời điểm phục hồi được xác định.',
  PROJECT_QUOTA_EXHAUSTED:
    'Project đã chạm giới hạn quota chung. Buyo không xoay sang khóa cùng Project để tránh gửi request lỗi.',
  SPEND_LIMIT_EXCEEDED:
    'Project đã chạm giới hạn chi tiêu đã cấu hình trên nhà cung cấp AI.',
  BILLING_REQUIRED:
    'Project cần bật hoặc xác minh thanh toán (billing) trước khi sử dụng model này.',
  INVALID_KEY:
    'API Key không hợp lệ hoặc đã bị thu hồi. Vui lòng kiểm tra lại.',
  PERMISSION_DENIED:
    'API Key bị từ chối quyền truy cập (có thể do giới hạn API hoặc HTTP referrer).',
  MODEL_UNAVAILABLE:
    'Model hiện không khả dụng với cấu hình này.',
  NETWORK_ERROR:
    'Không thể kết nối tới nhà cung cấp AI. Thông tin xác thực chưa được kết luận là sai.',
  UPSTREAM_OVERLOAD:
    'Máy chủ AI đang quá tải tạm thời (503). Thông tin xác thực chưa bị vô hiệu hóa.',
  TIMEOUT:
    'Yêu cầu quá thời gian chờ phản hồi. Kết quả phía nhà cung cấp chưa thể xác định chắc chắn.',
  DISABLED: 'API Key đang được tạm tắt bởi người dùng.',
  UNKNOWN: 'Không xác định được nguyên nhân lỗi từ nhà cung cấp AI.',
};

export function redactApiSecrets(text: string): string {
  return String(text || '')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/AQ\.[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/sk-[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]');
}

/**
 * Parse Retry-After header (delta-seconds or HTTP-date) into milliseconds.
 */
export function parseRetryAfterHeaderMs(rawHeader: string | null | undefined, nowMs = Date.now()): number | null {
  if (!rawHeader || typeof rawHeader !== 'string') return null;
  const trimmed = rawHeader.trim();
  if (!trimmed) return null;

  const numericSeconds = Number(trimmed);
  if (Number.isFinite(numericSeconds) && numericSeconds > 0) {
    return Math.round(numericSeconds * 1000);
  }

  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs) && parsedDateMs > nowMs) {
    return Math.max(0, parsedDateMs - nowMs);
  }
  return null;
}

/**
 * Parse Google RPC RetryInfo.retryDelay (e.g. "42s" or "1.5s") from error.details.
 */
export function parseGoogleRetryDelayMs(details: unknown): number | null {
  if (!Array.isArray(details)) return null;
  for (const item of details) {
    if (!item || typeof item !== 'object') continue;
    const rawDelay = (item as Record<string, unknown>).retryDelay;
    if (typeof rawDelay === 'string') {
      const m = rawDelay.trim().match(/^(\d+(?:\.\d+)?)s$/i);
      if (m) {
        const ms = Math.round(Number(m[1]) * 1000);
        if (Number.isFinite(ms) && ms > 0) return ms;
      }
    }
  }
  return null;
}

/**
 * Compute next midnight in America/Los_Angeles (PST/PDT DST-aware) as ISO UTC string.
 * Google Gemini RPD quotas reset at midnight Pacific time, never Vietnam local midnight.
 */
export function getNextPacificMidnightIso(nowMs = Date.now()): string {
  const tz = 'America/Los_Angeles';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(nowMs));

  const getNum = (type: string): number => Number(parts.find((p) => p.type === type)?.value || '0');
  const year = getNum('year');
  const month = getNum('month');
  const day = getNum('day');

  // Construct next calendar day in LA at 00:00:00 using UTC anchor and offset resolution
  const nextLocalDateUtc = Date.UTC(year, month - 1, day + 1, 0, 0, 0);

  // Measure the timezone offset at that approximate instant (handles DST spring-forward/fall-back cleanly)
  const computeOffsetMs = (utcGuessMs: number): number => {
    const laParts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(new Date(utcGuessMs));
    const val = (t: string): number => Number(laParts.find((p) => p.type === t)?.value || '0');
    const h = val('hour') === 24 ? 0 : val('hour');
    const laAsUtc = Date.UTC(val('year'), val('month') - 1, val('day'), h, val('minute'), val('second'));
    return laAsUtc - utcGuessMs;
  };

  // Refine twice to stay accurate across DST transitions
  let candidateUtc = nextLocalDateUtc - computeOffsetMs(nextLocalDateUtc + 8 * 3600_000);
  candidateUtc = nextLocalDateUtc - computeOffsetMs(candidateUtc);

  return new Date(candidateUtc).toISOString();
}

function extractQuotaHintText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const err = (payload as Record<string, unknown>).error;
  if (!err || typeof err !== 'object') return '';
  const errObj = err as Record<string, unknown>;
  const chunks: string[] = [];
  if (typeof errObj.status === 'string') chunks.push(errObj.status);
  if (typeof errObj.message === 'string') chunks.push(errObj.message);
  if (Array.isArray(errObj.details)) {
    for (const d of errObj.details) {
      if (!d || typeof d !== 'object') continue;
      const det = d as Record<string, unknown>;
      if (typeof det.reason === 'string') chunks.push(det.reason);
      if (Array.isArray(det.violations)) {
        for (const v of det.violations) {
          if (!v || typeof v !== 'object') continue;
          const vo = v as Record<string, unknown>;
          if (typeof vo.quotaMetric === 'string') chunks.push(vo.quotaMetric);
          if (typeof vo.quotaId === 'string') chunks.push(vo.quotaId);
          if (typeof vo.description === 'string') chunks.push(vo.description);
        }
      }
    }
  }
  return chunks.join(' ');
}

export interface ClassifyErrorInput {
  httpStatus?: number;
  payload?: unknown;
  retryAfterHeader?: string | null;
  error?: unknown;
  nowMs?: number;
}

export function classifyGeminiError(input: ClassifyErrorInput): ClassifiedQuotaError {
  const nowMs = input.nowMs ?? Date.now();
  const status = input.httpStatus ?? 0;
  const errObj = input.error as { name?: string; message?: string } | undefined;
  const errPayload = (input.payload as { error?: { details?: unknown; status?: string; message?: string } } | undefined)?.error;
  const combinedText = redactApiSecrets(
    `${extractQuotaHintText(input.payload)} ${String(errObj?.message || '')}`.trim()
  );
  const retryFromHeader = parseRetryAfterHeaderMs(input.retryAfterHeader, nowMs);
  const retryFromDetails = parseGoogleRetryDelayMs(errPayload?.details);
  const providerRetryMs = retryFromDetails ?? retryFromHeader;

  // 1. Timeout / Abort
  if (
    errObj?.name === 'AbortError' ||
    errObj?.name === 'TimeoutError' ||
    status === 504 ||
    /timeout|timed out|aborted/i.test(combinedText)
  ) {
    return {
      category: 'TIMEOUT',
      legacyStatus: 'network_error',
      scope: 'network',
      retryable: false, // Ambiguous outcome: never blindly retry paid inference
      retryAfterMs: null,
      resetAtIso: null,
      resetConfidence: 'unknown',
      messageVi: CATEGORY_MESSAGES_VI.TIMEOUT,
      httpStatus: status || undefined,
    };
  }

  // 2. Pure network failure (no HTTP status)
  if (!status && input.error) {
    return {
      category: 'NETWORK_ERROR',
      legacyStatus: 'network_error',
      scope: 'network',
      retryable: true,
      retryAfterMs: 5_000,
      resetAtIso: new Date(nowMs + 5_000).toISOString(),
      resetConfidence: 'estimated',
      messageVi: CATEGORY_MESSAGES_VI.NETWORK_ERROR,
    };
  }

  // 3. Upstream overload (503 / 502 / 500)
  if (status === 503 || status === 502 || status >= 500) {
    const cooldownMs = providerRetryMs ?? 15_000;
    return {
      category: 'UPSTREAM_OVERLOAD',
      legacyStatus: 'network_error',
      scope: 'network',
      retryable: true,
      retryAfterMs: cooldownMs,
      resetAtIso: new Date(nowMs + cooldownMs).toISOString(),
      resetConfidence: providerRetryMs !== null ? 'provider_reported' : 'estimated',
      messageVi: CATEGORY_MESSAGES_VI.UPSTREAM_OVERLOAD,
      httpStatus: status,
    };
  }

  // 4. Billing / Spend limit checks (can appear as 403 or 429)
  if (/billing|payment.?required|enable billing|billing account/i.test(combinedText)) {
    return {
      category: 'BILLING_REQUIRED',
      legacyStatus: 'invalid',
      scope: 'project',
      retryable: false,
      retryAfterMs: null,
      resetAtIso: null,
      resetConfidence: 'unknown',
      messageVi: CATEGORY_MESSAGES_VI.BILLING_REQUIRED,
      httpStatus: status || undefined,
    };
  }
  if (/spend.?limit|budget.?exceeded|hard.?limit/i.test(combinedText)) {
    return {
      category: 'SPEND_LIMIT_EXCEEDED',
      legacyStatus: 'quota_exceeded',
      scope: 'project',
      retryable: false,
      retryAfterMs: null,
      resetAtIso: null,
      resetConfidence: 'unknown',
      messageVi: CATEGORY_MESSAGES_VI.SPEND_LIMIT_EXCEEDED,
      httpStatus: status || undefined,
    };
  }

  // 5. HTTP 429 / RESOURCE_EXHAUSTED detailed breakdown
  if (status === 429 || /RESOURCE_EXHAUSTED|quota.?exceeded|rate.?limit/i.test(combinedText)) {
    // RPD (Requests Per Day)
    if (/per.?day|daily|rpd|requestsperday/i.test(combinedText)) {
      const resetAtIso = getNextPacificMidnightIso(nowMs);
      const msUntilReset = Math.max(60_000, Date.parse(resetAtIso) - nowMs);
      return {
        category: 'DAILY_QUOTA_EXHAUSTED',
        legacyStatus: 'quota_exceeded',
        scope: 'model',
        retryable: false,
        retryAfterMs: providerRetryMs ?? msUntilReset,
        resetAtIso,
        resetConfidence: providerRetryMs !== null ? 'provider_reported' : 'estimated',
        messageVi: CATEGORY_MESSAGES_VI.DAILY_QUOTA_EXHAUSTED,
        httpStatus: status || 429,
      };
    }

    // TPM (Tokens Per Minute)
    if (/tokens?.?per.?minute|tpm|tokensperminute|inputtoken/i.test(combinedText)) {
      const cooldownMs = providerRetryMs ?? 60_000;
      return {
        category: 'RATE_LIMITED_TPM',
        legacyStatus: 'quota_exceeded',
        scope: 'model',
        retryable: true,
        retryAfterMs: cooldownMs,
        resetAtIso: new Date(nowMs + cooldownMs).toISOString(),
        resetConfidence: providerRetryMs !== null ? 'provider_reported' : 'estimated',
        messageVi: CATEGORY_MESSAGES_VI.RATE_LIMITED_TPM,
        httpStatus: status || 429,
      };
    }

    // RPM (Requests Per Minute)
    if (/requests?.?per.?minute|rpm|requestsperminute/i.test(combinedText)) {
      const cooldownMs = providerRetryMs ?? 60_000;
      return {
        category: 'RATE_LIMITED_RPM',
        legacyStatus: 'quota_exceeded',
        scope: 'project',
        retryable: true,
        retryAfterMs: cooldownMs,
        resetAtIso: new Date(nowMs + cooldownMs).toISOString(),
        resetConfidence: providerRetryMs !== null ? 'provider_reported' : 'estimated',
        messageVi: CATEGORY_MESSAGES_VI.RATE_LIMITED_RPM,
        httpStatus: status || 429,
      };
    }

    // Default 429 -> conservative Project-level quota cooldown (never blindly rotate sibling keys in same project)
    const cooldownMs = providerRetryMs ?? 120_000;
    return {
      category: 'PROJECT_QUOTA_EXHAUSTED',
      legacyStatus: 'quota_exceeded',
      scope: 'project',
      retryable: true,
      retryAfterMs: cooldownMs,
      resetAtIso: new Date(nowMs + cooldownMs).toISOString(),
      resetConfidence: providerRetryMs !== null ? 'provider_reported' : 'estimated',
      messageVi: CATEGORY_MESSAGES_VI.PROJECT_QUOTA_EXHAUSTED,
      httpStatus: status || 429,
    };
  }

  // 6. Model unavailable (404 / NOT_FOUND)
  if (status === 404 || /NOT_FOUND|model.*not found|model.*not supported/i.test(combinedText)) {
    return {
      category: 'MODEL_UNAVAILABLE',
      legacyStatus: 'network_error',
      scope: 'model',
      retryable: false,
      retryAfterMs: null,
      resetAtIso: null,
      resetConfidence: 'unknown',
      messageVi: CATEGORY_MESSAGES_VI.MODEL_UNAVAILABLE,
      httpStatus: status || 404,
    };
  }

  // 7. Authentication invalid (401 / API_KEY_INVALID)
  if (status === 401 || /API_KEY_INVALID|key not valid|UNAUTHENTICATED/i.test(combinedText)) {
    return {
      category: 'INVALID_KEY',
      legacyStatus: 'invalid',
      scope: 'credential',
      retryable: false,
      retryAfterMs: null,
      resetAtIso: null,
      resetConfidence: 'unknown',
      messageVi: CATEGORY_MESSAGES_VI.INVALID_KEY,
      httpStatus: status || 401,
    };
  }

  // 8. HTTP 403 Permission Denied (distinguished from invalid key!)
  if (status === 403 || /PERMISSION_DENIED/i.test(combinedText)) {
    return {
      category: 'PERMISSION_DENIED',
      legacyStatus: 'invalid',
      scope: 'credential',
      retryable: false,
      retryAfterMs: null,
      resetAtIso: null,
      resetConfidence: 'unknown',
      messageVi: CATEGORY_MESSAGES_VI.PERMISSION_DENIED,
      httpStatus: status || 403,
    };
  }

  // 9. Bad Request with API key invalid hint
  if (status === 400 && /API_KEY_INVALID|key not valid|invalid.?api.?key/i.test(combinedText)) {
    return {
      category: 'INVALID_KEY',
      legacyStatus: 'invalid',
      scope: 'credential',
      retryable: false,
      retryAfterMs: null,
      resetAtIso: null,
      resetConfidence: 'unknown',
      messageVi: CATEGORY_MESSAGES_VI.INVALID_KEY,
      httpStatus: 400,
    };
  }

  return {
    category: 'UNKNOWN',
    legacyStatus: 'network_error',
    scope: 'none',
    retryable: false,
    retryAfterMs: null,
    resetAtIso: null,
    resetConfidence: 'unknown',
    messageVi: CATEGORY_MESSAGES_VI.UNKNOWN,
    httpStatus: status || undefined,
  };
}
