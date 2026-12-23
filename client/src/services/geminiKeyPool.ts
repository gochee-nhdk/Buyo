import {
  getCachedLocalSecret,
  setCachedLocalSecret,
  removeCachedLocalSecret,
  hasSealedLocalSecret,
  isVaultUnlocked,
} from './localSecretVault';

export type GeminiKeyStatus =
  | 'active'
  | 'quota_exceeded'
  | 'invalid'
  | 'network_error'
  | 'checking'
  | 'unchecked';

export type AIProvider = 'gemini';

export const API_KEY_HEALTH_EVENT = 'fm:api-key-health';

export interface GeminiKeyItem {
  id: string;
  name: string;
  key: string;
  provider?: AIProvider;
  isActive: boolean;
  status: GeminiKeyStatus;
  statusMessage?: string;
  lastCheckedAt?: string;
  model?: string;
  latencyMs?: number;
}

const GEMINI_KEY_STORAGE = 'fm_gemini_api_key';
const GEMINI_KEYS_POOL_STORAGE = 'fm_gemini_api_keys_pool';

export const detectProvider = (_key: string): AIProvider => 'gemini';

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
 * Lấy toàn bộ danh sách Khóa API Gemini trong hệ thống (gồm cả khóa chính & các khóa dự phòng)
 */
export const getGeminiKeysPool = (): GeminiKeyItem[] => {
  try {
    const raw = getCachedLocalSecret(GEMINI_KEYS_POOL_STORAGE);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        // Self-heal any legacy pool items where sk-* keys were misclassified as 'gemini'
        return parsed.map((item: GeminiKeyItem) => {
          const clean = (item?.key || '').trim();
          const detected = detectProvider(clean);
          if (clean.startsWith('sk-') && item.provider === 'gemini' && detected !== 'gemini') {
            return { ...item, provider: detected };
          }
          return item;
        });
      }
    }
  } catch {}

  // Never overwrite an already-sealed fmv2: pool while vault is still initializing or locked
  if (hasSealedLocalSecret(GEMINI_KEYS_POOL_STORAGE)) {
    return [];
  }

  const legacyKey = getCachedLocalSecret(GEMINI_KEY_STORAGE);
  if (legacyKey && legacyKey.trim()) {
    const initialPool: GeminiKeyItem[] = [
      {
        id: 'key_primary',
        name: 'Khóa chính (Mặc định)',
        key: legacyKey.trim(),
        provider: detectProvider(legacyKey.trim()),
        isActive: true,
        status: 'unchecked',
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
 * Lưu danh sách Khóa API Gemini vào bộ nhớ an toàn của client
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
  } catch {}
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
 * Thêm một khóa mới vào pool (không giới hạn số lượng khóa dự phòng)
 */
export const addGeminiKey = (key: string, name?: string): GeminiKeyItem => {
  const cleanKey = key.trim();
  const pool = getGeminiKeysPool();
  const id = 'key_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 6);
  const count = pool.length;
  const defaultName = count === 0 ? 'Khóa chính' : `Khóa dự phòng #${count}`;
  const newItem: GeminiKeyItem = {
    id,
    name: name?.trim() || defaultName,
    key: cleanKey,
    provider: detectProvider(cleanKey),
    isActive: true,
    status: 'unchecked',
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
  const pool = getGeminiKeysPool();
  const updated = pool.filter((item) => item.id !== id);
  saveGeminiKeysPool(updated);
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
