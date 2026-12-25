import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  SFKey,
  SFCheckmarkCircleFill,
  SFExclamationmarkTriangleFill,
  SFArrowClockwise,
  SFArrowUp,
  SFArrowDownToLine,
  SFTrash,
  SFPlus,
  SFSparkles,
  SFSquareOnSquare,
  SFWandAndSparkles,
  SFGlobe,
  SFCheckmark,
  SFXmark,
} from '@/components/ui/AppleIcon';
import {
  getGeminiKeysPool,
  addGeminiKey,
  updateGeminiKey,
  deleteGeminiKey,
  setPrimaryKey,
  type GeminiKeyItem,
} from '@/services/writingToolsService';
import {
  LOCAL_LLM_MODELS,
  LOCAL_LLM_STATE_EVENT,
  checkWebGpuCapability,
  clearLocalModelCache,
  getAiEngineMode,
  getCachedLocalModels,
  getLoadedLocalModelId,
  getSelectedLocalModelId,
  loadLocalModel,
  setAiEngineMode,
  setSelectedLocalModelId,
  unloadLocalModel,
  type AiEngineMode,
  type LocalLlmLoadProgress,
  type WebGpuCapability,
} from '@/services/localLlmService';
import { VAULT_UNLOCKED_EVENT, VAULT_LOCKED_EVENT, flushPendingVaultWrites } from '@/services/localSecretVault';
import {
  probePoolItemRealtime,
  probeAllKeysRealtime,
  getFeatureCapabilities,
  API_KEY_HEALTH_EVENT,
} from '@/services/apiKeyHealth';
import { getAiUsageSummary } from '@/services/aiResource/aiUsageService';
import { resolveEffectiveProjectGroup } from '@/services/aiResource/quotaScopeManager';
import { Button } from '@/components/ui/button';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { SegmentedNavigation, type SegmentedNavigationItem } from '@/components/ui/SegmentedNavigation';
import { cn } from '@/lib/utils';
import { copySensitiveToClipboard } from '@/lib/clipboardSecurity';
import { triggerLiquidSpringClick } from '@/services/motionGuardian';
import toast from 'react-hot-toast';

const GeminiLogo: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none">
    <path
      d="M12 2C12 7.52 7.52 12 2 12C7.52 12 12 16.48 12 22C12 16.48 16.48 12 22 12C16.48 12 12 7.52 12 2Z"
      fill="url(#gemini-grad-settings)"
    />
    <defs>
      <linearGradient id="gemini-grad-settings" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
        <stop stopColor="#1A73E8" />
        <stop offset="0.5" stopColor="#8AB4F8" />
        <stop offset="1" stopColor="#D93025" />
      </linearGradient>
    </defs>
  </svg>
);

function formatRelativeAge(iso?: string, nowMs = Date.now()): string {
  if (!iso) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 1000));
  if (diffSec < 10) return 'vừa xong';
  if (diffSec < 60) return `${diffSec} giây trước`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHr = Math.floor(diffMin / 60);
  return `${diffHr} giờ trước`;
}

const ENGINE_MODE_SEGMENTS: readonly SegmentedNavigationItem[] = [
  { id: 'auto', label: 'Tự động', icon: <SFSparkles size={13} /> },
  { id: 'local', label: 'AI Cục bộ', icon: <SFWandAndSparkles size={13} /> },
  { id: 'cloud', label: 'Gemini API', icon: <SFGlobe size={13} /> },
];

export const AiKeysTab: React.FC<{ isActive?: boolean }> = React.memo(({ isActive = true }) => {
  const [geminiKeys, setGeminiKeys] = useState<GeminiKeyItem[]>(() => getGeminiKeysPool());
  const [newKeyInput, setNewKeyInput] = useState('');
  const [newKeyError, setNewKeyError] = useState<string | null>(null);
  const [isTestingAllKeys, setIsTestingAllKeys] = useState(false);
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [isAddingKey, setIsAddingKey] = useState(false);
  const [keyToDelete, setKeyToDelete] = useState<{ id: string; name: string } | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Local WebLLM (WebGPU) state
  const [engineMode, setEngineModeState] = useState<AiEngineMode>(() => getAiEngineMode());
  const [selectedLocalModel, setSelectedLocalModelState] = useState<string>(() => getSelectedLocalModelId());
  const [loadedLocalModel, setLoadedLocalModel] = useState<string | null>(() => getLoadedLocalModelId());
  const [cachedLocalModels, setCachedLocalModels] = useState<string[]>([]);
  const [webGpuCap, setWebGpuCap] = useState<WebGpuCapability | null>(null);
  const [downloadingModelId, setDownloadingModelId] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<LocalLlmLoadProgress | null>(null);
  const [isUnloadingVram, setIsUnloadingVram] = useState(false);
  const [cacheToDelete, setCacheToDelete] = useState<{ modelId: string; name: string } | null>(null);
  const localLoadAbortRef = useRef<AbortController | null>(null);

  // Subscribe to real-time health updates from background monitor, vault & Local AI
  useEffect(() => {
    const syncFromStorage = () => {
      setGeminiKeys(getGeminiKeysPool());
      setEngineModeState(getAiEngineMode());
      setSelectedLocalModelState(getSelectedLocalModelId());
      setLoadedLocalModel(getLoadedLocalModelId());
      setNowTick(Date.now());
    };
    window.addEventListener(API_KEY_HEALTH_EVENT, syncFromStorage);
    window.addEventListener(LOCAL_LLM_STATE_EVENT, syncFromStorage);
    window.addEventListener(VAULT_UNLOCKED_EVENT, syncFromStorage);
    window.addEventListener(VAULT_LOCKED_EVENT, syncFromStorage);
    window.addEventListener('storage', syncFromStorage);

    // Sync immediately on mount in case initVault() resolved between initial render and effect commit
    syncFromStorage();

    return () => {
      window.removeEventListener(API_KEY_HEALTH_EVENT, syncFromStorage);
      window.removeEventListener(LOCAL_LLM_STATE_EVENT, syncFromStorage);
      window.removeEventListener(VAULT_UNLOCKED_EVENT, syncFromStorage);
      window.removeEventListener(VAULT_LOCKED_EVENT, syncFromStorage);
      window.removeEventListener('storage', syncFromStorage);
    };
  }, []);

  // Detect WebGPU & check browser Cache API when tab becomes active
  useEffect(() => {
    if (!isActive) return;
    let cancelled = false;
    void checkWebGpuCapability().then((cap) => {
      if (!cancelled) setWebGpuCap(cap);
    });
    void getCachedLocalModels().then((models) => {
      if (!cancelled) setCachedLocalModels(models);
    });
    return () => {
      cancelled = true;
    };
  }, [isActive]);

  const handleEngineModeChange = (nextId: string) => {
    const saved = setAiEngineMode(nextId);
    setEngineModeState(saved);
  };

  const handleSelectLocalModel = (modelId: string) => {
    const saved = setSelectedLocalModelId(modelId);
    setSelectedLocalModelState(saved);
    const spec = LOCAL_LLM_MODELS.find((m) => m.modelId === saved);
    if (spec) {
      toast.success(`Đã chọn mô hình cục bộ ${spec.name}.`);
    }
  };

  const handleLoadLocalModel = async (modelId: string, modelName: string) => {
    if (downloadingModelId) return;
    const controller = new AbortController();
    localLoadAbortRef.current = controller;
    setDownloadingModelId(modelId);
    setDownloadProgress({
      modelId,
      modelName,
      progress: 0,
      stage: 'Đang chuẩn bị tải mô hình...',
    });
    try {
      await loadLocalModel(
        modelId,
        (progress) => {
          setDownloadProgress(progress);
        },
        controller.signal
      );
      setSelectedLocalModelState(getSelectedLocalModelId());
      setLoadedLocalModel(getLoadedLocalModelId());
      const refreshed = await getCachedLocalModels();
      setCachedLocalModels(refreshed);
      toast.success(`Đã kích hoạt ${modelName} sẵn sàng chạy Offline.`);
    } catch (err: any) {
      if (controller.signal.aborted || err?.name === 'AbortError') {
        toast('Đã hủy tải mô hình cục bộ.');
      } else {
        toast.error(err?.message || `Không thể nạp mô hình ${modelName}.`);
      }
    } finally {
      if (localLoadAbortRef.current === controller) {
        localLoadAbortRef.current = null;
      }
      setDownloadingModelId(null);
      setDownloadProgress(null);
    }
  };

  const handleCancelLocalLoad = () => {
    localLoadAbortRef.current?.abort();
  };

  const handleUnloadVram = async () => {
    setIsUnloadingVram(true);
    try {
      await unloadLocalModel();
      setLoadedLocalModel(null);
      toast.success('Đã giải phóng bộ nhớ GPU VRAM.');
    } finally {
      setIsUnloadingVram(false);
    }
  };

  const handleConfirmClearCache = async (modelId: string, name: string) => {
    setCacheToDelete(null);
    try {
      await clearLocalModelCache(modelId);
      const refreshed = await getCachedLocalModels();
      setCachedLocalModels(refreshed);
      setLoadedLocalModel(getLoadedLocalModelId());
      toast.success(`Đã xóa bộ nhớ đệm của ${name}.`);
    } catch {
      toast.error(`Không thể xóa bộ nhớ đệm của ${name}.`);
    }
  };

  // Tick relative timestamps every 15s ONLY while Settings > API Key tab is actively visible
  useEffect(() => {
    if (!isActive) return;
    setNowTick(Date.now());
    const clockTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') setNowTick(Date.now());
    }, 15_000);
    return () => {
      window.clearInterval(clockTimer);
    };
  }, [isActive]);

  const handleAddGeminiKey = async () => {
    const key = newKeyInput.trim();
    if (!key) {
      const msg = 'Vui lòng nhập Google Gemini API Key.';
      setNewKeyError(msg);
      toast.error(msg);
      return;
    }
    if (key.startsWith('sk-')) {
      const msg = 'Buyo chỉ hỗ trợ khóa Google Gemini API (bắt đầu bằng AIzaSy... hoặc AQ.Ab...).';
      setNewKeyError(msg);
      toast.error(msg);
      return;
    }
    if (geminiKeys.some((k) => k.key === key)) {
      const msg = 'Khóa API này đã tồn tại trong danh sách.';
      setNewKeyError(msg);
      toast.error(msg);
      return;
    }

    setNewKeyError(null);
    setIsAddingKey(true);
    try {
      const newItem = addGeminiKey(key);
      await flushPendingVaultWrites();
      setGeminiKeys(getGeminiKeysPool());
      setNewKeyInput('');
      const addToastId = `add-key-${newItem.id}`;
      toast.loading(`Đang kiểm tra ${newItem.name}...`, { id: addToastId });

      setTestingKeyId(newItem.id);
      const res = await probePoolItemRealtime(newItem.id);
      await flushPendingVaultWrites();
      setGeminiKeys(getGeminiKeysPool());
      if (res?.status === 'active') {
        toast.success(`${newItem.name}: Sẵn sàng (${res.model || 'Gemini Flash'} • ${res.latencyMs}ms)`, { id: addToastId });
      } else if (res?.status === 'quota_exceeded') {
        toast(`${newItem.name}: Đã chạm hạn mức 429 - Sẵn sàng chuyển dự phòng.`, { icon: '⚠️', id: addToastId });
      } else if (res?.status === 'network_error') {
        toast(`${newItem.name}: Lỗi mạng khi kiểm tra, sẽ tự quét lại khi có mạng.`, { icon: '⚠️', id: addToastId });
      } else if (res) {
        toast.error(`${newItem.name}: ${res.message}`, { id: addToastId });
      } else {
        toast.dismiss(addToastId);
      }
    } finally {
      setIsAddingKey(false);
      setTestingKeyId(null);
    }
  };

  const executeDeleteGeminiKey = (id: string, name: string) => {
    deleteGeminiKey(id);
    setGeminiKeys(getGeminiKeysPool());
    toast.success(`Đã xóa ${name}.`);
    setKeyToDelete(null);
  };

  const handleSetPrimaryGeminiKey = (id: string) => {
    setPrimaryKey(id);
    setGeminiKeys(getGeminiKeysPool());
  };

  const handleToggleActiveGeminiKey = (id: string, currentActive: boolean) => {
    const nextActive = !currentActive;
    updateGeminiKey(id, { isActive: nextActive });
    setGeminiKeys(getGeminiKeysPool());
    if (nextActive) {
      probePoolItemRealtime(id).catch(() => {});
    }
  };

  const handleTestSingleGeminiKey = async (item: GeminiKeyItem) => {
    setTestingKeyId(item.id);
    try {
      const res = await probePoolItemRealtime(item.id);
      setGeminiKeys(getGeminiKeysPool());
      if (!res) return;

      if (res.status === 'active') {
        toast.success(`${item.name}: Hoạt động tốt! (${res.model || 'Gemini Flash'} • ${res.latencyMs}ms)`);
      } else if (res.status === 'quota_exceeded') {
        toast('Khóa đã hết hạn mức (429) - Hệ thống sẽ dùng khóa dự phòng!', { icon: '⚠️' });
      } else if (res.status === 'network_error') {
        toast(`${item.name}: ${res.message}`, { icon: '⚠️' });
      } else {
        toast.error(`${item.name}: ${res.message}`);
      }
    } finally {
      setTestingKeyId(null);
    }
  };

  const handleTestAllGeminiKeys = async () => {
    if (geminiKeys.length === 0) {
      toast('Chưa có khóa API nào để kiểm tra.', { icon: 'ℹ️' });
      return;
    }
    setIsTestingAllKeys(true);
    toast.loading('Đang quét trạng thái thực tế (real-time) toàn bộ khóa API...', { id: 'test-all-keys' });
    try {
      const tested = await probeAllKeysRealtime();
      setGeminiKeys(tested);
      toast.dismiss('test-all-keys');
      const activeCount = tested.filter((k) => k.status === 'active').length;
      const quotaCount = tested.filter((k) => k.status === 'quota_exceeded').length;
      const networkCount = tested.filter((k) => k.status === 'network_error').length;
      if (activeCount > 0) {
        toast.success(`Quét xong: ${activeCount} khóa sẵn sàng, ${quotaCount} hết quota${networkCount ? `, ${networkCount} lỗi mạng` : ''}.`);
      } else if (networkCount > 0) {
        toast(`Không thể kết nối mạng để kiểm tra ${networkCount} khóa. Hãy thử lại khi mạng ổn định.`, { icon: '⚠️' });
      } else {
        toast('Quét xong: Chưa có khóa nào còn hạn mức hoạt động.', { icon: '⚠️' });
      }
    } catch (err: any) {
      toast.dismiss('test-all-keys');
      toast.error('Lỗi khi kiểm tra danh sách khóa: ' + (err?.message || 'Lỗi không xác định'));
    } finally {
      setIsTestingAllKeys(false);
    }
  };

  const activeCount = geminiKeys.filter((k) => k.isActive && k.status === 'active').length;
  const quotaCount = geminiKeys.filter((k) => k.isActive && k.status === 'quota_exceeded').length;
  const networkCount = geminiKeys.filter((k) => k.isActive && k.status === 'network_error').length;
  const invalidCount = geminiKeys.filter((k) => k.status === 'invalid').length;
  const capabilities = useMemo(
    () => getFeatureCapabilities(geminiKeys),
    [geminiKeys, engineMode, loadedLocalModel, cachedLocalModels]
  );
  const usageSummary = useMemo(() => getAiUsageSummary(), [geminiKeys, nowTick]);

  const webGpuSupported = webGpuCap?.supported === true;
  const cachedSet = useMemo(() => new Set(cachedLocalModels), [cachedLocalModels]);

  return (
    <div className="space-y-6">
      {/* Local WebLLM (WebGPU) AI Card */}
      <div className="glass-material rounded-[22px] p-5 sm:p-6 shadow-xs space-y-5">
        <div className="flex items-start justify-between pb-3.5 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2">
              <SFWandAndSparkles size={18} className="text-[#0071e3] dark:text-[#2997ff] shrink-0" />
              <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7]">
                AI Cục bộ trên máy
              </h3>
            </div>
            <p className="text-[12px] text-[#6e6e73] dark:text-[#98989d]">
              Miễn phí • Không cần API Key • Chạy trực tiếp bằng WebGPU trên trình duyệt
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {webGpuCap === null ? (
              <div className="apple-badge-base apple-badge-neutral">
                <span>Đang kiểm tra WebGPU...</span>
              </div>
            ) : webGpuSupported ? (
              <div className="apple-badge-base apple-badge-success">
                <SFCheckmarkCircleFill size={12} className="shrink-0" />
                <span>WebGPU sẵn sàng • Chạy Offline</span>
              </div>
            ) : (
              <div className="apple-badge-base apple-badge-warning">
                <SFExclamationmarkTriangleFill size={12} className="shrink-0 text-amber-500" />
                <span>Chưa hỗ trợ WebGPU</span>
              </div>
            )}
            {loadedLocalModel && (
              <Button
                variant="glass"
                size="sm"
                onClick={handleUnloadVram}
                disabled={isUnloadingVram || Boolean(downloadingModelId)}
                className="rounded-full h-[30px] px-3 text-[11.5px]"
              >
                {isUnloadingVram ? 'Đang giải phóng...' : 'Giải phóng VRAM'}
              </Button>
            )}
          </div>
        </div>

        {/* Engine Mode Segmented Control */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[12.5px] font-medium text-[#1d1d1f] dark:text-[#f5f5f7]">
              Chế độ xử lý AI
            </span>
            <span className="text-[11.5px] text-[#6e6e73] dark:text-[#98989d]">
              {engineMode === 'auto'
                ? 'Tự động chọn AI cục bộ nếu đã tải, hoặc Gemini API khi có khóa'
                : engineMode === 'local'
                  ? 'Luôn chạy Qwen / Gemma ngay trên máy, không gửi dữ liệu ra ngoài'
                  : 'Luôn dùng Google Gemini API từ danh sách khóa bên dưới'}
            </span>
          </div>
          <SegmentedNavigation
            items={ENGINE_MODE_SEGMENTS}
            activeId={engineMode}
            label="Chế độ xử lý AI"
            onChange={handleEngineModeChange}
            fullWidth
          />
        </div>

        {/* WebGPU unsupported info banner */}
        {webGpuCap && !webGpuSupported && (
          <div className="rounded-[14px] bg-amber-500/10 dark:bg-amber-500/15 border border-amber-500/20 px-3.5 py-2.5 text-[12px] text-amber-900 dark:text-amber-200 leading-relaxed">
            {webGpuCap.reason || 'Thiết bị này chưa hỗ trợ WebGPU cho AI cục bộ, bạn có thể dùng Gemini API bên dưới.'}
          </div>
        )}

        {/* Curated Qwen & Gemma Model Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {LOCAL_LLM_MODELS.map((model) => {
            const isSelected = selectedLocalModel === model.modelId;
            const isLoaded = loadedLocalModel === model.modelId;
            const isCached = cachedSet.has(model.modelId) || isLoaded;
            const isDownloadingThis = downloadingModelId === model.modelId;
            const isAnyDownloading = Boolean(downloadingModelId);
            const pct = isDownloadingThis && downloadProgress ? Math.round(downloadProgress.progress * 100) : 0;

            return (
              <div
                key={model.modelId}
                className={cn(
                  'rounded-[16px] p-3.5 border transition-colors flex flex-col justify-between gap-3 min-w-0',
                  isSelected
                    ? 'border-[#0071e3]/50 bg-[#0071e3]/[0.04] dark:border-[#2997ff]/50 dark:bg-[#2997ff]/[0.07]'
                    : 'border-[#e5e5ea] dark:border-white/10 bg-white/70 dark:bg-white/[0.03]'
                )}
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <span className="text-[13.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
                        {model.name}
                      </span>
                      <span
                        className={cn(
                          'px-1.5 py-0.5 rounded-md text-[10.5px] font-semibold uppercase tracking-wide shrink-0',
                          model.family === 'qwen'
                            ? 'bg-indigo-500/12 text-indigo-700 dark:bg-indigo-400/20 dark:text-indigo-200'
                            : 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/20 dark:text-emerald-200'
                        )}
                      >
                        {model.family === 'qwen' ? 'Qwen' : 'Gemma'}
                      </span>
                    </div>
                    <span className="text-[11px] font-medium text-[#6e6e73] dark:text-[#98989d] shrink-0">
                      {model.sizeLabel}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    {model.recommended && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-[#0071e3]/12 text-[#0071e3] dark:bg-[#2997ff]/20 dark:text-[#5ac8fa]">
                        Khuyên dùng • Giỏi Tiếng Việt
                      </span>
                    )}
                    {isLoaded ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                        <SFCheckmarkCircleFill size={10} />
                        Đang nạp VRAM
                      </span>
                    ) : isCached ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
                        <SFCheckmark size={10} />
                        Đã tải Offline
                      </span>
                    ) : null}
                  </div>

                  <p className="text-[11.5px] text-[#6e6e73] dark:text-[#98989d] leading-snug">
                    {model.description}
                  </p>
                </div>

                {/* Live Download / Warmup Progress Bar */}
                {isDownloadingThis && downloadProgress && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#1d1d1f] dark:text-[#f5f5f7]">
                      <span className="truncate">{downloadProgress.stage}</span>
                      <span className="font-semibold tabular-nums shrink-0">{pct}%</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0071e3] dark:bg-[#2997ff] transition-[width] duration-200"
                        style={{ width: `${Math.max(4, Math.min(100, pct))}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Action Buttons */}
                <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {isDownloadingThis ? (
                      <Button
                        variant="glass"
                        size="sm"
                        onClick={handleCancelLocalLoad}
                        icon={<SFXmark size={12} />}
                        className="rounded-full h-[30px] px-3 text-[11.5px]"
                      >
                        Hủy tải
                      </Button>
                    ) : isLoaded ? (
                      <Button
                        variant="glass"
                        size="sm"
                        onClick={() => handleSelectLocalModel(model.modelId)}
                        disabled={isSelected}
                        icon={<SFCheckmark size={12} />}
                        className="rounded-full h-[30px] px-3 text-[11.5px]"
                      >
                        {isSelected ? 'Đang sử dụng' : 'Chọn dùng'}
                      </Button>
                    ) : isCached ? (
                      <>
                        <Button
                          variant={isSelected ? 'glass' : 'glassProminent'}
                          size="sm"
                          onClick={() => handleSelectLocalModel(model.modelId)}
                          disabled={isSelected}
                          icon={<SFCheckmark size={12} />}
                          className="rounded-full h-[30px] px-3 text-[11.5px]"
                        >
                          {isSelected ? 'Đã chọn' : 'Chọn dùng'}
                        </Button>
                        <Button
                          variant="glass"
                          size="sm"
                          onClick={() => void handleLoadLocalModel(model.modelId, model.name)}
                          disabled={!webGpuSupported || isAnyDownloading}
                          icon={<SFArrowClockwise size={12} />}
                          className="rounded-full h-[30px] px-3 text-[11.5px]"
                        >
                          Nạp VRAM
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="glassProminent"
                        size="sm"
                        onClick={() => void handleLoadLocalModel(model.modelId, model.name)}
                        disabled={!webGpuSupported || isAnyDownloading}
                        icon={<SFArrowDownToLine size={12} />}
                        className="rounded-full h-[30px] px-3 text-[11.5px]"
                      >
                        Tải & Kích hoạt
                      </Button>
                    )}
                  </div>

                  {isCached && !isDownloadingThis && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setCacheToDelete({ modelId: model.modelId, name: model.name })}
                      disabled={isAnyDownloading}
                      icon={<SFTrash size={12} />}
                      title={`Xóa bộ nhớ đệm của ${model.name}`}
                      className="rounded-full h-[30px] px-2.5 text-[11.5px] text-[#d70015] dark:text-[#ff453a] hover:bg-red-500/10"
                    >
                      Xóa cache
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between pb-3.5 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <SFKey size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
              Khóa API Gemini
            </h3>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {geminiKeys.length === 0 ? (
              <div className="apple-badge-base apple-badge-neutral">
                <SFKey size={12} className="shrink-0" />
                <span>Chưa cài đặt khóa</span>
              </div>
            ) : (
              <>
                {activeCount > 0 && (
                  <div className="apple-badge-base apple-badge-success">
                    <SFCheckmarkCircleFill size={12} className="shrink-0" />
                    <span>{activeCount} khóa sẵn sàng</span>
                  </div>
                )}
                {quotaCount > 0 && (
                  <div className="apple-badge-base apple-badge-warning">
                    <SFExclamationmarkTriangleFill size={12} className="shrink-0 text-amber-500" />
                    <span>{quotaCount} hết quota</span>
                  </div>
                )}
                {networkCount > 0 && (
                  <div className="apple-badge-base bg-sky-500/12 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300">
                    <span>{networkCount} lỗi mạng</span>
                  </div>
                )}
                {invalidCount > 0 && (
                  <div className="apple-badge-base bg-rose-500/12 dark:bg-rose-500/20 text-rose-700 dark:text-rose-300">
                    <span>{invalidCount} khóa lỗi</span>
                  </div>
                )}
              </>
            )}

            <Button
              variant="glass"
              size="sm"
              onClick={handleTestAllGeminiKeys}
              disabled={isTestingAllKeys || geminiKeys.length === 0}
              icon={<SFArrowClockwise size={13} className={isTestingAllKeys ? 'animate-spin' : ''} />}
              title="Quét chủ động (tiêu thụ 1 token mỗi khóa) để xác thực hạn mức thực tế"
            >
              {isTestingAllKeys ? 'Đang quét…' : 'Quét tất cả'}
            </Button>
          </div>
        </div>

        {/* Per-Feature AI Readiness Matrix - Apple System Settings HIG */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-stretch">
          {[
            {
              id: 'writing',
              title: 'AI Soạn thảo',
              pill: capabilities.writingTools.ready
                ? 'Sẵn sàng'
                : capabilities.writingTools.label.toLowerCase().includes('quota')
                ? 'Hết quota'
                : 'Offline',
              cap: capabilities.writingTools,
            },
            {
              id: 'ocr',
              title: 'Quét OCR ảnh',
              pill: capabilities.imageOcr.ready
                ? 'Vision'
                : capabilities.imageOcr.label.toLowerCase().includes('quota')
                ? 'Hết quota'
                : 'Cần Gemini',
              cap: capabilities.imageOcr,
            },
            {
              id: 'livetext',
              title: 'Live Text AI',
              pill: capabilities.liveTextRefine.ready ? 'AI + OCR' : 'Offline',
              cap: capabilities.liveTextRefine,
            },
          ].map(({ id, title, pill, cap }) => (
            <div
              key={id}
              title={cap.detail}
              className="flex flex-col justify-between gap-2 h-full px-3.5 py-3 rounded-[16px] bg-black/[0.025] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] transition-colors duration-180"
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="text-[13px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
                  {title}
                </span>
                <span
                  title={cap.label}
                  className={cn(
                    'inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 text-[11px] font-medium leading-none',
                    cap.ready
                      ? 'text-[#1d8348] dark:text-[#30d158]'
                      : 'text-[#c97200] dark:text-[#ffb340]'
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'w-1.5 h-1.5 rounded-full shrink-0',
                      cap.ready ? 'bg-[#34c759]' : 'bg-[#ff9500]'
                    )}
                  />
                  <span>{pill}</span>
                </span>
              </div>
              <p className="text-[11.5px] text-[#6e6e73] dark:text-[#a1a1a6] leading-[1.45] line-clamp-2">
                {cap.detail}
              </p>
            </div>
          ))}
        </div>

        {usageSummary.totalRequests > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 px-3.5 py-2.5 rounded-[14px] bg-black/[0.025] dark:bg-white/[0.04] text-[11.5px] tabular-nums">
            <div>
              <span className="text-[#6e6e73] dark:text-[#a1a1a6] block">Yêu cầu cục bộ</span>
              <span className="font-semibold text-[#1d1d1f] dark:text-white">{usageSummary.totalRequests.toLocaleString('vi-VN')}</span>
            </div>
            <div>
              <span className="text-[#6e6e73] dark:text-[#a1a1a6] block">Token thực tế</span>
              <span className="font-semibold text-[#1d1d1f] dark:text-white">{usageSummary.actualTotalTokens.toLocaleString('vi-VN')}</span>
            </div>
            <div>
              <span className="text-[#6e6e73] dark:text-[#a1a1a6] block">Token ước tính</span>
              <span className="font-semibold text-[#1d1d1f] dark:text-white">{usageSummary.estimatedTotalTokens.toLocaleString('vi-VN')}</span>
            </div>
            <div>
              <span className="text-[#6e6e73] dark:text-[#a1a1a6] block">Lỗi / Failover</span>
              <span className="font-semibold text-[#1d1d1f] dark:text-white">{usageSummary.totalErrors} / {usageSummary.totalFailovers}</span>
            </div>
          </div>
        )}

        <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] leading-relaxed">
          Khóa API lưu cục bộ trên trình duyệt (tùy chọn mã hóa kèm tệp{' '}
          <code className="font-mono text-[11px] px-1 py-0.5 rounded bg-black/[0.045] dark:bg-white/[0.08] text-[#1d1d1f] dark:text-[#f5f5f7]">.buyobackup</code>
          ) và gửi qua header <code className="font-mono text-[11px] px-1 py-0.5 rounded bg-black/[0.045] dark:bg-white/[0.08] text-[#1d1d1f] dark:text-[#f5f5f7]">x-goog-api-key</code>. Trạng thái được cập nhật thụ động qua các lần dùng thật để tránh tốn quota; bấm Quét tất cả khi cần kiểm tra chủ động.
        </p>

        {/* Grouped Inset Key List - Apple System Settings */}
        {geminiKeys.length === 0 ? (
          <div className="p-8 rounded-2xl bg-black/[0.02] dark:bg-white/[0.02] border border-dashed border-black/10 dark:border-white/10 text-center">
            <div className="w-11 h-11 rounded-2xl bg-[#0071e3]/10 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center mx-auto mb-3">
              <SFKey size={20} />
            </div>
            <p className="text-[14px] font-semibold text-[#1d1d1f] dark:text-white">Chưa có khóa API nào</p>
            <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] mt-1 max-w-sm mx-auto">
              Thêm khóa Google Gemini API bên dưới để kích hoạt AI Soạn thảo, Quét OCR ảnh và Live Text AI.
            </p>
          </div>
        ) : (
          <div className="rounded-[18px] bg-black/[0.02] dark:bg-white/[0.03] border border-black/[0.06] dark:border-white/[0.08] divide-y divide-black/[0.06] dark:divide-white/[0.08] overflow-hidden">
            {geminiKeys.map((item, idx) => {
              const isPrimary = idx === 0;
              const isTesting = testingKeyId === item.id || item.status === 'checking';
              const metaParts: string[] = [];
              if (item.status === 'active') {
                if (item.model) metaParts.push(item.model);
                if (typeof item.latencyMs === 'number' && item.latencyMs > 0) metaParts.push(`${item.latencyMs}ms`);
              } else if (item.statusMessage) {
                metaParts.push(item.statusMessage);
              }
              if (item.lastCheckedAt) {
                metaParts.push(`Kiểm tra ${formatRelativeAge(item.lastCheckedAt, nowTick)}`);
              }

              return (
                <div
                  key={item.id}
                  className={cn(
                    'px-4 py-3.5 transition-colors duration-150',
                    isPrimary && 'bg-[#0071e3]/[0.025] dark:bg-[#0a84ff]/[0.05]',
                    !item.isActive && 'opacity-55'
                  )}
                >
                  <div className="flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13.5px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                          {item.name}
                        </span>
                        {isPrimary && (
                          <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 text-[#0066cc] dark:text-[#64d2ff]">
                            Mặc định
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6e6e73] dark:text-[#a1a1a6]">
                          <GeminiLogo className="w-3 h-3 shrink-0" />
                          <span>{item.provider || 'Gemini'}</span>
                        </span>
                        {(() => {
                          const pg = resolveEffectiveProjectGroup(item);
                          return (
                            <span
                              title={pg.confidence === 'unknown' ? 'Chưa xác định Project Group (chia sẻ phạm vi thận trọng, không tự giả định thêm quota)' : `Project Group (${pg.confidence})`}
                              className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.07] text-[#6e6e73] dark:text-[#a1a1a6]"
                            >
                              {pg.confidence === 'unknown' ? 'Project chưa rõ' : pg.projectGroupId}
                            </span>
                          );
                        })()}

                        {isTesting ? (
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#0071e3] dark:text-[#2997ff]">
                            <SFArrowClockwise size={11} className="shrink-0 animate-spin" />
                            <span>Đang kiểm tra…</span>
                          </span>
                        ) : item.status === 'active' ? (
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#1d8348] dark:text-[#30d158]">
                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#34c759]" />
                            <span>Hoạt động</span>
                          </span>
                        ) : item.status === 'quota_exceeded' ? (
                          <span
                            title="Hết hạn mức (429) - Hệ thống tự chuyển sang khóa dự phòng"
                            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#c97200] dark:text-[#ffb340]"
                          >
                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#ff9500]" />
                            <span>Hết quota (429)</span>
                          </span>
                        ) : item.status === 'network_error' ? (
                          <span
                            title="Lỗi kết nối mạng (không phải sai khóa)"
                            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-sky-600 dark:text-sky-400"
                          >
                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-sky-500" />
                            <span>Lỗi mạng</span>
                          </span>
                        ) : item.status === 'invalid' ? (
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#d70015] dark:text-[#ff453a]">
                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#ff3b30]" />
                            <span>Không hợp lệ</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#86868b]">
                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#86868b]" />
                            <span>Chưa kiểm tra</span>
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5 flex-wrap">
                        <div className="inline-flex items-center gap-1.5 font-mono text-[12px] text-[#1d1d1f] dark:text-[#f5f5f7] bg-white dark:bg-white/[0.07] border border-black/[0.08] dark:border-white/[0.1] px-2.5 py-1 rounded-lg max-w-full overflow-hidden">
                          <span className="truncate">
                            {item.key.length > 10
                              ? `${item.key.substring(0, 6)}••••••••••••${item.key.slice(-4)}`
                              : '••••••••••••••••'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              void copySensitiveToClipboard(item.key).then((copied) => {
                                if (copied) {
                                  toast.success('Đã sao chép khóa API! Bộ nhớ tạm sẽ tự xóa sau 45 giây.');
                                } else {
                                  toast.error('Không thể sao chép khóa API');
                                }
                              });
                            }}
                            className="touch-manipulation text-[#86868b] hover:text-[#0071e3] dark:hover:text-[#2997ff] p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                            title="Sao chép khóa API (tự xóa sau 45s)"
                            aria-label="Sao chép khóa API"
                          >
                            <SFSquareOnSquare size={12.5} />
                          </button>
                        </div>

                        {metaParts.length > 0 && (
                          <span className="text-[11.5px] text-[#86868b] dark:text-[#98989f] tabular-nums">
                            {metaParts.join(' · ')}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleTestSingleGeminiKey(item)}
                        disabled={isTesting}
                        className="touch-manipulation w-7.5 h-7.5 rounded-full flex items-center justify-center bg-black/[0.045] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-[#1d1d1f] dark:text-white transition-[transform,opacity,background-color] duration-150 ease-spring active:scale-95 cursor-pointer disabled:opacity-45"
                        title="Kiểm tra khóa này ngay"
                        aria-label="Kiểm tra khóa này ngay"
                      >
                        <SFArrowClockwise size={12.5} className={isTesting ? 'animate-spin' : ''} />
                      </button>

                      {!isPrimary && (
                        <button
                          type="button"
                          onClick={(e) => {
                            triggerLiquidSpringClick(e.currentTarget);
                            handleSetPrimaryGeminiKey(item.id);
                          }}
                          className="touch-manipulation w-7.5 h-7.5 rounded-full flex items-center justify-center bg-[#0071e3]/10 hover:bg-[#0071e3]/18 text-[#0071e3] dark:text-[#2997ff] transition-[transform,background-color] duration-150 ease-spring active:scale-95 cursor-pointer"
                          title="Đặt làm khóa mặc định"
                          aria-label="Đặt làm khóa mặc định"
                        >
                          <SFArrowUp size={12.5} />
                        </button>
                      )}

                      <AppleSwitch
                        checked={item.isActive}
                        onChange={() => handleToggleActiveGeminiKey(item.id, item.isActive)}
                        size="sm"
                        title={item.isActive ? 'Khóa đang BẬT (nhấp để tạm dừng)' : 'Khóa đang TẮT (nhấp để kích hoạt)'}
                      />

                      <button
                        type="button"
                        onClick={() => setKeyToDelete({ id: item.id, name: item.name })}
                        className="touch-manipulation w-7 h-7 rounded-full text-[#86868b] hover:text-[#ff383c] hover:bg-red-500/10 flex items-center justify-center transition-[transform,background-color,color] duration-150 ease-spring active:scale-95 cursor-pointer"
                        title="Xóa khóa này"
                        aria-label="Xóa khóa này"
                      >
                        <SFTrash size={12.5} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="pt-4 border-t border-[#e0e0e0] dark:border-white/10 space-y-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-[13px] font-semibold text-[#1d1d1f] dark:text-white flex items-center gap-1.5">
              <SFPlus size={13} className="text-[#0071e3] dark:text-[#2997ff]" />
              <span>Thêm khóa Gemini API</span>
            </h4>
            <a
              href="https://aistudio.google.com/app/apikey"
              target="_blank"
              rel="noopener noreferrer"
              title="Lấy khóa Google Gemini API miễn phí tại Google AI Studio"
              className="touch-manipulation inline-flex items-center gap-1.5 whitespace-nowrap text-[11.5px] font-medium px-2.5 py-1 rounded-full bg-[#0071e3]/[0.08] hover:bg-[#0071e3]/[0.14] text-[#0071e3] dark:text-[#2997ff] transition-[background-color,transform] duration-180 ease-spring active:scale-95"
            >
              <SFKey size={11.5} />
              <span>Google AI Studio ↗</span>
            </a>
          </div>

          <div className="p-3.5 rounded-2xl bg-black/[0.02] dark:bg-white/[0.03] border border-black/5 dark:border-white/5 space-y-2">
            <p className="text-[12px] font-semibold text-[#1d1d1f] dark:text-white flex items-center gap-1.5">
              <SFSparkles size={13} className="text-[#0071e3] dark:text-[#2997ff]" />
              <span>Cách lấy khóa Google Gemini API trong 3 bước:</span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11.5px] text-[#555558] dark:text-[#a1a1a6]">
              <div className="p-2.5 rounded-xl bg-white dark:bg-white/5 border border-black/5 dark:border-white/5 space-y-0.5">
                <span className="font-semibold text-[#0071e3] dark:text-[#2997ff]">Bước 1:</span>
                <p>Nhấp vào liên kết <strong>Google AI Studio</strong> ở góc trên và đăng nhập bằng tài khoản Google.</p>
              </div>
              <div className="p-2.5 rounded-xl bg-white dark:bg-white/5 border border-black/5 dark:border-white/5 space-y-0.5">
                <span className="font-semibold text-[#0071e3] dark:text-[#2997ff]">Bước 2:</span>
                <p>Bấm nút <strong>Create API key</strong> (Tạo khóa API) rồi chọn tạo khóa mới cho dự án.</p>
              </div>
              <div className="p-2.5 rounded-xl bg-white dark:bg-white/5 border border-black/5 dark:border-white/5 space-y-0.5">
                <span className="font-semibold text-[#0071e3] dark:text-[#2997ff]">Bước 3:</span>
                <p>Sao chép mã khóa từ Google AI Studio (bắt đầu bằng <strong>AIzaSy...</strong> hoặc <strong>AQ.Ab...</strong>), dán vào ô bên dưới và bấm <strong>Thêm khóa</strong>.</p>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <div className="absolute left-3.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5 pointer-events-none">
                  <GeminiLogo className="w-4 h-4" />
                </div>
                <input
                  type="password"
                  value={newKeyInput}
                  aria-label="Google Gemini API Key"
                  aria-invalid={Boolean(newKeyError)}
                  aria-describedby={newKeyError ? 'ai-key-input-error' : undefined}
                  onChange={(e) => {
                    setNewKeyInput(e.target.value);
                    if (newKeyError) setNewKeyError(null);
                  }}
                  placeholder="Dán mã Google Gemini API Key (AIzaSy... hoặc AQ.Ab...)"
                  className={cn(
                    'w-full pl-9 pr-3.5 py-2 text-[13px] font-mono rounded-xl bg-white dark:bg-white/10 border outline-none text-[#1d1d1f] dark:text-white placeholder-[#86868b] focus-visible:ring-2 transition-colors',
                    newKeyError
                      ? 'border-[#ff3b30] dark:border-[#ff453a] focus:border-[#ff3b30] dark:focus:border-[#ff453a] focus-visible:ring-[#ff3b30]/25'
                      : 'border-black/15 dark:border-white/15 focus:border-[#0071e3] dark:focus:border-[#2997ff] focus-visible:ring-[#0071e3]/25'
                  )}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddGeminiKey();
                    }
                  }}
                />
              </div>
              <Button
                variant="glassProminent"
                size="sm"
                onClick={handleAddGeminiKey}
                disabled={isAddingKey || !newKeyInput.trim()}
                icon={<SFPlus size={13} />}
                title="Thêm khóa Google Gemini API"
                className="rounded-full px-4 h-[38px] whitespace-nowrap"
              >
                {isAddingKey ? 'Đang thêm…' : 'Thêm khóa'}
              </Button>
            </div>
            {newKeyError && (
              <p
                id="ai-key-input-error"
                role="alert"
                className="text-[11.5px] font-medium text-[#d70015] dark:text-[#ff453a] pl-1"
              >
                {newKeyError}
              </p>
            )}
          </div>
        </div>
      </div>

      <ConfirmDeleteDialog
        isOpen={Boolean(keyToDelete)}
        title="Xóa khóa API?"
        message="Hệ thống sẽ không thể sử dụng khóa API này để dự phòng khi gọi Google Gemini hoặc OCR nữa. Hành động này không thể hoàn tác."
        itemLabel={keyToDelete?.name}
        confirmText="Xóa khóa"
        cancelText="Hủy"
        onConfirm={() => {
          if (keyToDelete) {
            executeDeleteGeminiKey(keyToDelete.id, keyToDelete.name);
          }
        }}
        onCancel={() => setKeyToDelete(null)}
      />

      <ConfirmDeleteDialog
        isOpen={Boolean(cacheToDelete)}
        title="Xóa bộ nhớ đệm mô hình cục bộ?"
        message="Trọng số mô hình đã lưu trên trình duyệt sẽ bị xóa để giải phóng dung lượng ổ đĩa. Bạn có thể tải lại bất cứ lúc nào khi có mạng."
        itemLabel={cacheToDelete?.name}
        confirmText="Xóa cache"
        cancelText="Hủy"
        onConfirm={() => {
          if (cacheToDelete) {
            void handleConfirmClearCache(cacheToDelete.modelId, cacheToDelete.name);
          }
        }}
        onCancel={() => setCacheToDelete(null)}
      />
    </div>
  );
});
