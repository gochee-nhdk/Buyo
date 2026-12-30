import {
  getCachedLocalSecret,
  setCachedLocalSecret,
  removeCachedLocalSecret,
  hasSealedLocalSecret,
  isVaultUnlocked,
} from './localSecretVault';
import { invalidateKeyModelCache } from './geminiModelRegistry';
import {
  type AIProvider,
  classifyKeyPrefix,
  isValidAIProvider,
  normalizeBaseUrl,
} from './aiProviderRegistry';
import { logRecoveredError } from '@/lib/logger';

export type { AIProvider };

export type GeminiKeyStatus =
  | 'active'
  | 'quota_exceeded'
  | 'invalid'
  | 'network_error'
  | 'checking'
  | 'unchecked';

export const API_KEY_HEALTH_EVENT = 'fm:api-key-health';

export interface GeminiKeyItem {
  id: string;
  name: string;
  key: string;
  provider?: AIProvider;
  baseUrl?: string;
  availableModels?: string[];
  customModel?: string;
  isActive: boolean;
  status: GeminiKeyStatus;
  statusMessage?: string;
  lastCheckedAt?: string;
  model?: string;
  latencyMs?: number;
  projectGroupId?: string;
  projectGroupConfidence?: 'provider_confirmed' | 'user_configured' | 'unknown';
  priority?: number;
  lastErrorCategory?: string;
  lastUsedAt?: string;
  lastSuccessAt?: string;
  cooldownUntil?: string;
}

export interface AddGeminiKeyOptions {
  provider?: AIProvider;
  baseUrl?: string;
  model?: string;
  availableModels?: string[];
  customModel?: string;
  status?: GeminiKeyStatus;
  statusMessage?: string;
  latencyMs?: number;
  lastCheckedAt?: string;
}

const GEMINI_KEY_STORAGE = 'fm_gemini_api_key';
const GEMINI_KEYS_POOL_STORAGE = 'fm_gemini_api_keys_pool';

export const detectProvider = (key: string): AIProvider => {
  const classified = classifyKeyPrefix(key);
  if (classified.provider) return classified.provider;
  return 'gemini';
};

export const maskApiKey = (key: string): string => {
  const clean = (key || '').trim();
  if (!clean) return '••••••••••••••••';
  if (clean.length <= 10) return '••••••••••••••••';
  return `${clean.slice(0, 6)}••••••••••••${clean.slice(-4)}`;
};

export const hasDuplicateGeminiKey = (candidateKey: string, excludeId?: string): boolean => {
  const clean = (candidateKey || '').trim();
  if (!clean) return false;
  return getGeminiKeysPool().some((item) => item.id !== excludeId && item.key.trim() === clean);
};

export const getStoredGeminiKey = (): string => {
  const pool = getGeminiKeysPool();
  const activePrimary = pool.find((k) => k.isActive && k.key.trim().length > 0 && !k.key.includes('••••'));
  if (activePrimary) return activePrimary.key.trim();
  const rawSingle =
    getCachedLocalSecret(GEMINI_KEY_STORAGE) ||
    getCachedLocalSecret('gemini_api_key') ||
    '';
  if (rawSingle && !rawSingle.includes('••••')) return rawSingle.trim();
  return '';
};

export const setStoredGeminiKey = (key: string): void => {
  const trimmed = key.trim();
  if (!trimmed) return;
  void setCachedLocalSecret(GEMINI_KEY_STORAGE, trimmed);
  const pool = getGeminiKeysPool();
  if (pool.length === 0) {
    addGeminiKey(trimmed, 'Khóa chính (Mặc định)');
    return;
  }
  const existing = pool.find((k) => k.key === trimmed);
  if (existing) {
    saveGeminiKeysPool(pool);
    return;
  }
  addGeminiKey(trimmed);
};

/**
 * Lấy toàn bộ danh sách Khóa API AI trong hệ thống (gồm cả khóa chính & các khóa dự phòng)
 */
export const getGeminiKeysPool = (): GeminiKeyItem[] => {
  try {
    const raw = getCachedLocalSecret(GEMINI_KEYS_POOL_STORAGE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((item: GeminiKeyItem) => {
          const clean = (item?.key || '').trim();
          const classified = classifyKeyPrefix(clean);
          const storedProvider = isValidAIProvider(item?.provider) ? item.provider : undefined;
          // A legacy key without a selected provider must be identified uniquely
          // before it can be used; don't guess where to send an opaque credential.
          if (!storedProvider && !item?.baseUrl && classified.confidence !== 'exact') {
            return { ...item, isActive: false, status: 'invalid' as const,
              statusMessage: 'Khóa cũ chưa xác định nhà cung cấp. Hãy thêm lại với nhà cung cấp được chọn.' };
          }
          // Self-heal only unambiguous legacy pool items where non-Gemini keys were saved as 'gemini'.
          if (
            classified.confidence === 'exact' &&
            (!storedProvider || storedProvider === 'gemini') &&
            classified.provider &&
            classified.provider !== 'gemini' &&
            !item?.baseUrl
          ) {
            return { ...item, provider: classified.provider };
          }
          return {
            ...item,
            provider: storedProvider || classified.provider || 'gemini',
          };
        });
      }
    }
  } catch (err) { logRecoveredError('geminiKeyPool', err); }

  // Never overwrite an already-sealed fmv2: pool while vault is still initializing or locked
  if (hasSealedLocalSecret(GEMINI_KEYS_POOL_STORAGE)) {
    return [];
  }

  const legacyKey = getCachedLocalSecret(GEMINI_KEY_STORAGE);
  if (legacyKey && legacyKey.trim()) {
    const uniquelyIdentified = classifyKeyPrefix(legacyKey.trim()).confidence === 'exact';
    const initialPool: GeminiKeyItem[] = [
      {
        id: 'key_primary',
        name: 'Khóa chính (Mặc định)',
        key: legacyKey.trim(),
        provider: uniquelyIdentified ? detectProvider(legacyKey.trim()) : undefined,
        isActive: uniquelyIdentified,
        status: uniquelyIdentified ? 'unchecked' : 'invalid',
        ...(!uniquelyIdentified ? { statusMessage: 'Khóa cũ chưa xác định nhà cung cấp. Hãy thêm lại với nhà cung cấp được chọn.' } : {}),
      },
    ];
    if (isVaultUnlocked()) {
      saveGeminiKeysPool(initialPool);
    }
    return initialPool;
  }

  return [];
};

/**
 * Lưu danh sách Khóa API AI vào bộ nhớ an toàn của client
 */
export const saveGeminiKeysPool = (pool: GeminiKeyItem[]): void => {
  try {
    if (pool.length === 0) {
      void setCachedLocalSecret(GEMINI_KEYS_POOL_STORAGE, '[]');
      removeCachedLocalSecret(GEMINI_KEY_STORAGE);
      removeCachedLocalSecret('gemini_api_key');
    } else {
      void setCachedLocalSecret(GEMINI_KEYS_POOL_STORAGE, JSON.stringify(pool));
      const activePrimary = pool.find((k) => k.isActive && k.key.trim().length > 0 && !k.key.includes('••••'));
      if (activePrimary) {
        void setCachedLocalSecret(GEMINI_KEY_STORAGE, activePrimary.key.trim());
      } else if (pool[0].key.trim() && !pool[0].key.includes('••••')) {
        void setCachedLocalSecret(GEMINI_KEY_STORAGE, pool[0].key.trim());
      } else {
        removeCachedLocalSecret(GEMINI_KEY_STORAGE);
      }
    }
  } catch (err) { logRecoveredError('geminiKeyPool', err); }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(API_KEY_HEALTH_EVENT, { detail: { pool } }));
  }
};

/**
 * Lấy các khóa đang kích hoạt sẵn sàng sử dụng
 */
export const getActiveGeminiKeys = (): GeminiKeyItem[] => {
  return getGeminiKeysPool().filter((k) => k.isActive && k.key.trim().length > 0 && !k.key.includes('••••'));
};

/**
 * Thêm một khóa mới vào pool (hỗ trợ mọi nhà cung cấp AI và không giới hạn số lượng khóa dự phòng)
 */
export const addGeminiKey = (
  key: string,
  name?: string,
  options?: AddGeminiKeyOptions,
): GeminiKeyItem => {
  const cleanKey = key.trim();
  const pool = getGeminiKeysPool();
  const id = 'key_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 6);
  const count = pool.length;
  const defaultName = count === 0 ? 'Khóa chính' : `Khóa dự phòng #${count}`;
  const resolvedProvider: AIProvider =
    options?.provider && isValidAIProvider(options.provider)
      ? options.provider
      : options?.baseUrl?.trim()
        ? 'custom'
        : detectProvider(cleanKey);

  const normalizedBase = options?.baseUrl ? normalizeBaseUrl(options.baseUrl) : undefined;
  const newItem: GeminiKeyItem = {
    id,
    name: name?.trim() || defaultName,
    key: cleanKey,
    provider: resolvedProvider,
    baseUrl: normalizedBase || undefined,
    model: options?.model?.trim() || undefined,
    customModel: options?.customModel?.trim() || undefined,
    availableModels:
      Array.isArray(options?.availableModels) && options.availableModels.length > 0
        ? Array.from(new Set(options.availableModels.map((m) => m.trim()).filter(Boolean)))
        : undefined,
    isActive: true,
    status: options?.status || 'unchecked',
    statusMessage: options?.statusMessage,
    latencyMs: options?.latencyMs,
    lastCheckedAt: options?.lastCheckedAt,
  };
  const updated = [...pool, newItem];
  saveGeminiKeysPool(updated);
  return newItem;
};

/**
 * Cập nhật thông tin hoặc trạng thái một khóa
 */
export const updateGeminiKey = (id: string, updates: Partial<GeminiKeyItem>): void => {
  const pool = getGeminiKeysPool();
  const updated = pool.map((item) => (item.id === id ? { ...item, ...updates } : item));
  saveGeminiKeysPool(updated);
};

/**
 * Xóa một khóa khỏi danh sách
 */
export const deleteGeminiKey = (id: string): void => {
  invalidateKeyModelCache(id);
  const pool = getGeminiKeysPool();
  const updated = pool.filter((item) => item.id !== id);
  saveGeminiKeysPool(updated);
};

/**
 * Thay thế an toàn một khóa hiện có bằng khóa mới do người dùng cung cấp (nguyên tử, giữ khóa cũ nếu khóa mới rỗng/trùng)
 */
export const replaceGeminiKey = (
  id: string,
  newKey: string,
  options?: {
    provider?: AIProvider;
    baseUrl?: string;
    model?: string;
    availableModels?: string[];
    customModel?: string;
    projectGroupId?: string;
    projectGroupConfidence?: 'provider_confirmed' | 'user_configured' | 'unknown';
  },
): { ok: boolean; error?: string; item?: GeminiKeyItem } => {
  const cleanKey = (newKey || '').trim();
  if (!cleanKey) {
    return { ok: false, error: 'Vui lòng nhập API Key thay thế.' };
  }
  const pool = getGeminiKeysPool();
  const target = pool.find((k) => k.id === id);
  if (!target) {
    return { ok: false, error: 'Không tìm thấy khóa API cần thay thế.' };
  }
  if (pool.some((k) => k.id !== id && k.key.trim() === cleanKey)) {
    return { ok: false, error: 'API Key mới đã tồn tại trong danh sách.' };
  }

  invalidateKeyModelCache(id);

  const resolvedProvider: AIProvider =
    options?.provider && isValidAIProvider(options.provider)
      ? options.provider
      : options?.baseUrl?.trim()
        ? 'custom'
        : detectProvider(cleanKey);

  const updatedItem: GeminiKeyItem = {
    ...target,
    key: cleanKey,
    provider: resolvedProvider,
    baseUrl: options?.baseUrl !== undefined ? (normalizeBaseUrl(options.baseUrl) || undefined) : target.baseUrl,
    status: 'unchecked',
    statusMessage: undefined,
    model: options?.model?.trim() || undefined,
    customModel: options?.customModel?.trim() || undefined,
    availableModels: options?.availableModels,
    latencyMs: undefined,
    lastErrorCategory: undefined,
    cooldownUntil: undefined,
    lastCheckedAt: undefined,
    ...(options?.projectGroupId !== undefined
      ? {
          projectGroupId: options.projectGroupId.trim() || undefined,
          projectGroupConfidence: options.projectGroupId.trim()
            ? options.projectGroupConfidence || 'user_configured'
            : 'unknown',
        }
      : {}),
  };

  saveGeminiKeysPool(pool.map((item) => (item.id === id ? updatedItem : item)));
  return { ok: true, item: updatedItem };
};

/**
 * Đặt khóa được chọn lên làm khóa chính ưu tiên số 1
 */
export const setPrimaryKey = (id: string): void => {
  const pool = getGeminiKeysPool();
  const index = pool.findIndex((item) => item.id === id);
  if (index > 0) {
    const item = pool[index];
    const rest = pool.filter((_, i) => i !== index);
    const updated = [item, ...rest];
    saveGeminiKeysPool(updated);
  }
};
