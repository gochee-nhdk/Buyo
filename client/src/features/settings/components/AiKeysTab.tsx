import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  SFKey,
  SFCheckmarkCircleFill,
  SFExclamationmarkTriangleFill,
  SFArrowClockwise,
  SFArrowUp,
  SFTrash,
  SFPlus,
  SFSquareOnSquare,
  SFChevronDown,
  SFGlobe,
  SFEye,
  SFEyeSlash,
  SFXmark,
} from '@/components/ui/AppleIcon';
import { AIProviderLogo } from '@/components/ui/AIProviderLogo';
import {
  getGeminiKeysPool,
  addGeminiKey,
  updateGeminiKey,
  deleteGeminiKey,
  setPrimaryKey,
  type GeminiKeyItem,
  type AIProvider,
} from '@/services/writingToolsService';
import {
  AI_PROVIDER_LIST,
  classifyKeyPrefix,
  getProviderCapabilities,
  getProviderDefinition,
  isLocalhostBaseUrl,
  normalizeBaseUrl,
} from '@/services/aiProviderRegistry';
import { VAULT_UNLOCKED_EVENT, VAULT_LOCKED_EVENT, flushPendingVaultWrites } from '@/services/localSecretVault';
import {
  discoverApiKeyRealtime,
  probePoolItemRealtime,
  probeAllKeysRealtime,
  getFeatureCapabilities,
  API_KEY_HEALTH_EVENT,
  type KeyDiscoveryResult,
} from '@/services/apiKeyHealth';
import { getAiUsageSummary } from '@/services/aiResource/aiUsageService';
import { resolveEffectiveProjectGroup } from '@/services/aiResource/quotaScopeManager';
import { Button } from '@/components/ui/button';
import { ConfirmDeleteDialog } from '@/components/ui/ConfirmDeleteDialog';
import { AppleSwitch } from '@/components/ui/AppleCheckbox';
import { AppleListbox } from '@/components/ui/AppleListbox';
import { AppleCollapsible } from '@/components/ui/AppleCollapsible';
import { cn } from '@/lib/utils';
import { copySensitiveToClipboard } from '@/lib/clipboardSecurity';
import { triggerLiquidSpringClick } from '@/services/motionGuardian';
import toast from 'react-hot-toast';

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

function getCapabilityPills(provider?: AIProvider, model?: string): Array<{ id: string; label: string }> {
  const caps = getProviderCapabilities(provider || 'gemini', model);
  const pills: Array<{ id: string; label: string }> = [];
  if (caps.text) pills.push({ id: 'text', label: 'Văn bản' });
  if (caps.vision) pills.push({ id: 'vision', label: 'OCR' });
  if (caps.audio) pills.push({ id: 'audio', label: 'Giọng nói' });
  return pills;
}

export const AiKeysTab: React.FC<{ isActive?: boolean }> = React.memo(({ isActive = true }) => {
  const [geminiKeys, setGeminiKeys] = useState<GeminiKeyItem[]>(() => getGeminiKeysPool());
  const [newKeyInput, setNewKeyInput] = useState('');
  const [newKeyError, setNewKeyError] = useState<string | null>(null);
  const [isTestingAllKeys, setIsTestingAllKeys] = useState(false);
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [isAddingKey, setIsAddingKey] = useState(false);
  const [keyToDelete, setKeyToDelete] = useState<{ id: string; name: string } | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Instant paste-to-auto-detect & manual override state
  const [showNewKey, setShowNewKey] = useState(false);
  const [discoverRetryNonce, setDiscoverRetryNonce] = useState(0);
  const [isDiscovering, setIsDiscovering] = useState(false);
  const [discoveryResult, setDiscoveryResult] = useState<KeyDiscoveryResult | null>(null);
  const [discoveredForKey, setDiscoveredForKey] = useState<string>('');
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [showAdvancedPanel, setShowAdvancedPanel] = useState(false);
  const [showAllProviders, setShowAllProviders] = useState(false);
  const [manualProvider, setManualProvider] = useState<'' | AIProvider>('');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [customModelInput, setCustomModelInput] = useState('');
  const discoverAbortRef = useRef<AbortController | null>(null);

  // Subscribe to real-time health updates from background monitor and local secret vault
  useEffect(() => {
    const syncFromStorage = () => {
      setGeminiKeys(getGeminiKeysPool());
      setNowTick(Date.now());
    };
    window.addEventListener(API_KEY_HEALTH_EVENT, syncFromStorage);
    window.addEventListener(VAULT_UNLOCKED_EVENT, syncFromStorage);
    window.addEventListener(VAULT_LOCKED_EVENT, syncFromStorage);
    window.addEventListener('storage', syncFromStorage);

    syncFromStorage();

    return () => {
      window.removeEventListener(API_KEY_HEALTH_EVENT, syncFromStorage);
      window.removeEventListener(VAULT_UNLOCKED_EVENT, syncFromStorage);
      window.removeEventListener(VAULT_LOCKED_EVENT, syncFromStorage);
      window.removeEventListener('storage', syncFromStorage);
    };
  }, []);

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

  // Stage 1: Instant 0ms prefix classification
  const stage1Prefix = useMemo(() => {
    const trimmed = newKeyInput.trim();
    if (!trimmed) return null;
    return classifyKeyPrefix(trimmed);
  }, [newKeyInput]);

  const requiresProviderSelection = newKeyInput.trim().length >= 8 && !manualProvider &&
    !customBaseUrl.trim() && stage1Prefix?.confidence !== 'exact';

  // Stage 2: Debounced (180ms), abortable live provider & model discovery
  useEffect(() => {
    const cleanKey = newKeyInput.trim();
    const cleanBaseUrl = customBaseUrl.trim();
    const effectiveProvider = manualProvider || undefined;

    if (discoverAbortRef.current) {
      discoverAbortRef.current.abort();
      discoverAbortRef.current = null;
    }

    // Clear stale discovery state immediately whenever input or endpoint changes
    setDiscoveryResult(null);
    setDiscoveredForKey('');
    setSelectedModel('');

    if (cleanKey.length < 8) {
      setIsDiscovering(false);
      return;
    }

    if (!effectiveProvider && !cleanBaseUrl && classifyKeyPrefix(cleanKey).confidence !== 'exact') {
      setIsDiscovering(false);
      setShowAdvancedPanel(true);
      return;
    }

    if (effectiveProvider === 'custom' && !cleanBaseUrl) {
      setIsDiscovering(false);
      return;
    }

    const controller = new AbortController();
    discoverAbortRef.current = controller;
    setIsDiscovering(true);

    const timer = window.setTimeout(async () => {
      try {
        const result = await discoverApiKeyRealtime(cleanKey, {
          provider: effectiveProvider,
          baseUrl: effectiveProvider === 'custom' || cleanBaseUrl ? cleanBaseUrl : undefined,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setDiscoveryResult(result);
        setDiscoveredForKey(cleanKey);
        if (result.matched) {
          if (result.model) {
            setSelectedModel(result.model);
          } else if (result.availableModels.length > 0) {
            setSelectedModel(result.availableModels[0]);
          }
        }
      } catch {
        if (!controller.signal.aborted) {
          setDiscoveryResult(null);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsDiscovering(false);
        }
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [newKeyInput, manualProvider, customBaseUrl, discoverRetryNonce]);

  const effectiveResolvedProvider: AIProvider | null = useMemo(() => {
    if (manualProvider) return manualProvider;
    if (customBaseUrl.trim()) return 'custom';
    if (discoveryResult?.provider) return discoveryResult.provider;
    if (stage1Prefix?.confidence === 'exact' && stage1Prefix.provider) return stage1Prefix.provider;
    return null;
  }, [manualProvider, customBaseUrl, discoveryResult, stage1Prefix]);

  const availableModelChoices = useMemo(() => {
    const models = new Set<string>();
    if (discoveryResult?.availableModels?.length) {
      for (const m of discoveryResult.availableModels) models.add(m);
    }
    if (effectiveResolvedProvider) {
      const def = getProviderDefinition(effectiveResolvedProvider);
      if (def.defaultModel) models.add(def.defaultModel);
      for (const m of def.fallbackModels) models.add(m);
    }
    if (customModelInput.trim()) {
      models.add(customModelInput.trim());
    }
    return Array.from(models);
  }, [discoveryResult, effectiveResolvedProvider, customModelInput]);

  const providerSelectOptions = useMemo(
    () => [
      { value: '', label: 'Tự động nhận diện (Khuyên dùng)' },
      ...AI_PROVIDER_LIST.map((p) => ({
        value: p.id,
        label: p.label,
      })),
    ],
    [],
  );

  const handleAddGeminiKey = async () => {
    const key = newKeyInput.trim();
    if (!key) {
      const msg = 'Vui lòng dán API Key từ nhà cung cấp AI bất kỳ.';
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

    const cleanBaseUrl = customBaseUrl.trim();
    if (!manualProvider && !cleanBaseUrl && classifyKeyPrefix(key).confidence !== 'exact') {
      const msg = 'Hãy chọn đúng nhà cung cấp AI. Tiền tố này không xác định duy nhất; khóa chưa được gửi đi.';
      setNewKeyError(msg);
      setShowAdvancedPanel(true);
      toast.error(msg);
      return;
    }
    if (manualProvider === 'custom' && !cleanBaseUrl) {
      const msg = 'Vui lòng nhập Base URL cho Endpoint tùy chỉnh (ví dụ: https://api.example.com/v1 hoặc http://localhost:11434/v1).';
      setNewKeyError(msg);
      setShowAdvancedPanel(true);
      toast.error(msg);
      return;
    }

    setNewKeyError(null);
    setIsAddingKey(true);
    try {
      let resolvedDiscovery = discoveredForKey === key && discoveryResult?.provider === effectiveResolvedProvider && !cleanBaseUrl ? discoveryResult : null;

      // Trigger discovery on submit if not yet completed for this key
      if (!resolvedDiscovery) {
        resolvedDiscovery = await discoverApiKeyRealtime(key, {
          provider: manualProvider || undefined,
          baseUrl: manualProvider === 'custom' || cleanBaseUrl ? cleanBaseUrl : undefined,
        });
      }

      const finalProvider: AIProvider =
        manualProvider ||
        (cleanBaseUrl ? 'custom' : resolvedDiscovery?.provider || stage1Prefix?.provider || 'gemini');

      const def = getProviderDefinition(finalProvider);
      const finalModel =
        customModelInput.trim() ||
        selectedModel.trim() ||
        resolvedDiscovery?.model ||
        def.defaultModel;

      const finalModels = Array.from(
        new Set(
          [
            finalModel,
            ...(resolvedDiscovery?.availableModels || []),
            ...def.fallbackModels,
          ].filter(Boolean),
        ),
      );

      const finalBaseUrl =
        finalProvider === 'custom' || cleanBaseUrl
          ? normalizeBaseUrl(cleanBaseUrl)
          : resolvedDiscovery?.resolvedBaseUrl || undefined;

      const isAlreadyVerified = Boolean(resolvedDiscovery?.matched && resolvedDiscovery.status === 'active');
      const isAlreadyQuotaLimited = Boolean(resolvedDiscovery?.matched && resolvedDiscovery.status === 'quota_exceeded');

      const newItem = addGeminiKey(key, undefined, {
        provider: finalProvider,
        baseUrl: finalBaseUrl,
        model: finalModel,
        customModel: customModelInput.trim() || undefined,
        availableModels: finalModels,
        status: isAlreadyVerified ? 'active' : isAlreadyQuotaLimited ? 'quota_exceeded' : 'unchecked',
        statusMessage: isAlreadyVerified || isAlreadyQuotaLimited ? resolvedDiscovery?.message : undefined,
        latencyMs: isAlreadyVerified || isAlreadyQuotaLimited ? resolvedDiscovery?.latencyMs : undefined,
        lastCheckedAt: isAlreadyVerified || isAlreadyQuotaLimited ? new Date().toISOString() : undefined,
      });

      await flushPendingVaultWrites();
      setGeminiKeys(getGeminiKeysPool());
      setNewKeyInput('');
      setDiscoveryResult(null);
      setDiscoveredForKey('');
      setSelectedModel('');
      setManualProvider('');
      setCustomBaseUrl('');
      setCustomModelInput('');

      const addToastId = `add-key-${newItem.id}`;

      if (isAlreadyVerified) {
        toast.success(
          `${newItem.name}: Sẵn sàng (${def.label} • ${finalModel}${resolvedDiscovery?.latencyMs ? ` • ${resolvedDiscovery.latencyMs}ms` : ''})`,
          { id: addToastId },
        );
        return;
      }

      if (isAlreadyQuotaLimited) {
        toast(
          `${newItem.name}: ${resolvedDiscovery?.message || 'Khóa hợp lệ nhưng tài khoản đang hết số dư hoặc chạm hạn mức'}`,
          { id: addToastId },
        );
        return;
      }

      toast.loading(`Đang kiểm tra ${newItem.name} (${def.shortLabel})...`, { id: addToastId });
      setTestingKeyId(newItem.id);
      const res = await probePoolItemRealtime(newItem.id);
      await flushPendingVaultWrites();
      setGeminiKeys(getGeminiKeysPool());
      if (res?.status === 'active') {
        toast.success(
          `${newItem.name}: Sẵn sàng (${res.providerLabel || def.label} • ${res.model || finalModel} • ${res.latencyMs}ms)`,
          { id: addToastId },
        );
      } else if (res?.status === 'quota_exceeded') {
        toast(`${newItem.name}: Đã chạm hạn mức 429 - Sẵn sàng chuyển dự phòng.`, { id: addToastId });
      } else if (res?.status === 'network_error') {
        toast(`${newItem.name}: Lỗi mạng khi kiểm tra, sẽ tự quét lại khi có mạng.`, { id: addToastId });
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

  const handleChangeKeyModel = (item: GeminiKeyItem, nextModel: string) => {
    if (!nextModel || nextModel === item.model) return;
    updateGeminiKey(item.id, { model: nextModel });
    setGeminiKeys(getGeminiKeysPool());
    toast.success(`${item.name}: Đã chuyển model sang ${nextModel}.`);
  };

  const handleTestSingleGeminiKey = async (item: GeminiKeyItem) => {
    setTestingKeyId(item.id);
    try {
      const res = await probePoolItemRealtime(item.id);
      setGeminiKeys(getGeminiKeysPool());
      if (!res) return;

      const def = getProviderDefinition(item.provider || 'gemini');
      if (res.status === 'active') {
        toast.success(`${item.name}: Hoạt động tốt! (${res.providerLabel || def.shortLabel} • ${res.model || def.defaultModel} • ${res.latencyMs}ms)`);
      } else if (res.status === 'quota_exceeded') {
        toast('Khóa đã hết hạn mức (429) - Hệ thống sẽ dùng khóa dự phòng.');
      } else if (res.status === 'network_error') {
        toast(`${item.name}: ${res.message}`);
      } else {
        toast.error(`${item.name}: ${res.message}`);
      }
    } finally {
      setTestingKeyId(null);
    }
  };

  const handleTestAllGeminiKeys = async () => {
    if (geminiKeys.length === 0) {
      toast('Chưa có khóa API nào để kiểm tra.');
      return;
    }
    setIsTestingAllKeys(true);
    toast.loading('Đang quét trạng thái thực tế toàn bộ khóa API...', { id: 'test-all-keys' });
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
        toast(`Không thể kết nối mạng để kiểm tra ${networkCount} khóa. Hãy thử lại khi mạng ổn định.`);
      } else {
        toast('Quét xong: Chưa có khóa nào còn hạn mức hoạt động.');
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
  const capabilities = useMemo(() => getFeatureCapabilities(geminiKeys), [geminiKeys]);
  const usageSummary = useMemo(() => getAiUsageSummary(), [geminiKeys, nowTick]);

  const featureMatrix = useMemo(() => {
    const voiceCap = capabilities.voiceDictation || {
      ready: false,
      label: 'Web Speech',
      detail: 'Thêm khóa Gemini, OpenAI hoặc Groq để bật nhận diện giọng nói AI.',
    };
    return [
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
          : capabilities.imageOcr.label.includes('chưa khả dụng')
          ? 'Khóa lỗi'
          : 'Cần Vision',
        cap: capabilities.imageOcr,
      },
      {
        id: 'livetext',
        title: 'Live Text AI',
        pill: capabilities.liveTextRefine.ready ? 'AI + OCR' : 'Offline',
        cap: capabilities.liveTextRefine,
      },
      {
        id: 'voice',
        title: 'Giọng nói AI',
        pill: voiceCap.ready ? 'Audio AI' : voiceCap.label.includes('quota') ? 'Hết quota' : voiceCap.label.includes('chưa khả dụng') ? 'Khóa lỗi' : 'Trình duyệt',
        cap: voiceCap,
      },
    ];
  }, [capabilities]);

  const confirmedProviderForLink: AIProvider | null = useMemo(() => {
    if (manualProvider && manualProvider !== 'custom') return manualProvider;
    if (discoveryResult?.matched && discoveryResult.provider && discoveryResult.provider !== 'custom') {
      return discoveryResult.provider;
    }
    if (stage1Prefix?.confidence === 'exact' && stage1Prefix.provider) {
      return stage1Prefix.provider;
    }
    return null;
  }, [manualProvider, discoveryResult, stage1Prefix]);

  const confirmedProviderDef = confirmedProviderForLink
    ? getProviderDefinition(confirmedProviderForLink)
    : null;

  return (
    <div className="space-y-6">
      <div className="glass-material rounded-[22px] p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between pb-3.5 border-b border-[#e0e0e0] dark:border-white/10 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <SFKey size={18} className="text-[#0071e3] dark:text-[#2997ff]" />
            <h3 className="text-[15px] font-semibold text-[#1d1d1f] dark:text-white">
              Khóa API AI đa nhà cung cấp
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
              title="Quét chủ động để xác thực trạng thái và danh sách model thực tế của toàn bộ khóa"
            >
              {isTestingAllKeys ? 'Đang quét…' : 'Quét tất cả'}
            </Button>
          </div>
        </div>

        {/* Per-Feature AI Readiness Matrix - Apple System Settings HIG */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-stretch">
          {featureMatrix.map(({ id, title, pill, cap }) => (
            <div
              key={id}
              title={cap.detail}
              className="flex flex-col justify-between gap-2 h-full px-3.5 py-3 rounded-[16px] bg-black/[0.025] dark:bg-white/[0.04] transition-colors duration-popover"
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
                      : 'text-[#c97200] dark:text-[#ffb340]',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'w-1.5 h-1.5 rounded-full shrink-0',
                      cap.ready ? 'bg-[#34c759]' : 'bg-[#ff9500]',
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

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] leading-relaxed">
              Hỗ trợ 27 nhà cung cấp AI phổ biến và Endpoint tùy chỉnh tương thích OpenAI. Khóa lưu 100% cục bộ trong kho bí mật trình duyệt và tự động chuyển dự phòng khi chạm hạn mức.
            </p>
            <button
              type="button"
              onClick={() => setShowAllProviders((prev) => !prev)}
              aria-expanded={showAllProviders}
              className="touch-manipulation inline-flex items-center gap-1 text-[11.5px] font-medium text-[#0071e3] dark:text-[#2997ff] hover:underline cursor-pointer shrink-0"
            >
              <span>{showAllProviders ? 'Thu gọn' : 'Xem danh sách 27 nhà cung cấp'}</span>
              <SFChevronDown
                size={11}
                className={cn('transition-transform duration-hover ease-spring', showAllProviders && 'rotate-180')}
              />
            </button>
          </div>
          <AppleCollapsible open={showAllProviders} openClassName="mt-2">
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {[
                'Google Gemini', 'OpenAI', 'Anthropic Claude', 'OpenRouter', 'Groq', 'DeepSeek',
                'xAI Grok', 'Mistral', 'Perplexity', 'Together', 'Fireworks', 'Cohere',
                'Qwen', 'Moonshot', 'SiliconFlow', 'Novita', 'MiniMax', 'DeepInfra',
                'SambaNova', 'GitHub Models', 'Zhipu', 'Cerebras', 'NVIDIA NIM',
                'Hugging Face', 'Replicate', 'Chutes AI', 'Voyage AI',
              ].map((name) => (
                <span
                  key={name}
                  className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-black/[0.045] dark:bg-white/[0.08] text-[#1d1d1f] dark:text-[#f5f5f7]"
                >
                  {name}
                </span>
              ))}
            </div>
          </AppleCollapsible>
        </div>

        {/* Grouped Inset Key List - Apple System Settings */}
        {geminiKeys.length === 0 ? (
          <div className="p-8 rounded-2xl bg-black/[0.02] dark:bg-white/[0.02] border border-dashed border-black/10 dark:border-white/10 text-center">
            <div className="w-11 h-11 rounded-2xl bg-[#0071e3]/10 text-[#0071e3] dark:text-[#2997ff] flex items-center justify-center mx-auto mb-3">
              <SFKey size={20} />
            </div>
            <p className="text-[14px] font-semibold text-[#1d1d1f] dark:text-white">Chưa có khóa API nào</p>
            <p className="text-[12px] text-[#6e6e73] dark:text-[#a1a1a6] mt-1 max-w-md mx-auto">
              Dán API Key bất kỳ bên dưới - Buyo tự động nhận diện nhà cung cấp, danh sách model và kích hoạt AI Soạn thảo, OCR ảnh, Live Text AI cùng Giọng nói AI.
            </p>
          </div>
        ) : (
          <div className="rounded-[18px] bg-black/[0.02] dark:bg-white/[0.03] divide-y divide-black/[0.06] dark:divide-white/[0.08] overflow-hidden">
            {geminiKeys.map((item, idx) => {
              const isPrimary = idx === 0;
              const isTesting = testingKeyId === item.id || item.status === 'checking';
              const providerId: AIProvider = item.provider || 'gemini';
              const providerDef = getProviderDefinition(providerId);
              const capPills = getCapabilityPills(providerId, item.model);
              const modelOptions = Array.from(
                new Set(
                  [
                    item.model,
                    item.customModel,
                    ...(item.availableModels || []),
                    providerDef.defaultModel,
                    ...providerDef.fallbackModels,
                  ].filter((m): m is string => Boolean(m && m.trim())),
                ),
              );

              const secondaryNoteParts: string[] = [];
              if (item.baseUrl) {
                secondaryNoteParts.push(isLocalhostBaseUrl(item.baseUrl) ? `Local (${item.baseUrl})` : item.baseUrl);
              }
              if (item.status !== 'active' && item.statusMessage) {
                secondaryNoteParts.push(item.statusMessage);
              }
              const relativeAge = item.lastCheckedAt ? formatRelativeAge(item.lastCheckedAt, nowTick) : '';
              const isSlowLatency = typeof item.latencyMs === 'number' && item.latencyMs > 2000;
              const pg = providerId === 'gemini' ? resolveEffectiveProjectGroup(item) : null;

              return (
                <div
                  key={item.id}
                  className={cn(
                    'px-4 py-3.5 transition-colors duration-hover',
                    isPrimary && 'bg-[#0071e3]/[0.025] dark:bg-[#0a84ff]/[0.05]',
                    !item.isActive && 'opacity-55',
                  )}
                >
                  <div className="space-y-2">
                    {/* Row 1: Identity + Provider + Live Status + Uniform 30px Right Controls */}
                    <div className="flex items-center justify-between gap-3 flex-wrap sm:flex-nowrap">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <span className="text-[13.5px] font-semibold tracking-[-0.01em] text-[#1d1d1f] dark:text-[#f5f5f7]">
                          {item.name}
                        </span>
                        {isPrimary && (
                          <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-[#0071e3]/10 dark:bg-[#0a84ff]/18 text-[#0066cc] dark:text-[#64d2ff]">
                            Mặc định
                          </span>
                        )}
                        <span
                          className={cn(
                            'inline-flex items-center gap-1.5 text-[10.5px] font-semibold px-2 py-0.5 rounded-full',
                            providerDef.badgeBgClass,
                            providerDef.badgeTextClass,
                          )}
                        >
                          <AIProviderLogo provider={providerId} size={12.5} />
                          <span>{providerDef.label}</span>
                        </span>

                        {pg && pg.confidence !== 'unknown' && (
                          <span
                            title={`Project Group (${pg.confidence})`}
                            className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.07] text-[#6e6e73] dark:text-[#a1a1a6]"
                          >
                            {pg.projectGroupId}
                          </span>
                        )}

                        {isTesting ? (
                          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#0071e3] dark:text-[#2997ff]">
                            <SFArrowClockwise size={11} className="shrink-0 animate-spin" />
                            <span>Đang kiểm tra…</span>
                          </span>
                        ) : item.status === 'active' ? (
                          <span
                            className={cn(
                              'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium tabular-nums',
                              isSlowLatency
                                ? 'bg-amber-500/12 dark:bg-amber-400/16 text-[#b25e00] dark:text-[#ffb340]'
                                : 'bg-[#34c759]/12 dark:bg-[#30d158]/16 text-[#1d8348] dark:text-[#30d158]',
                            )}
                          >
                            <span
                              aria-hidden="true"
                              className={cn(
                                'w-1.5 h-1.5 rounded-full shrink-0',
                                isSlowLatency ? 'bg-[#ff9500]' : 'bg-[#34c759]',
                              )}
                            />
                            <span>Hoạt động</span>
                            {typeof item.latencyMs === 'number' && item.latencyMs > 0 && (
                              <span className="text-[10.5px] opacity-85">
                                · {item.latencyMs}ms
                              </span>
                            )}
                          </span>
                        ) : item.status === 'quota_exceeded' ? (
                          <span
                            title="Hết hạn mức (429) - Hệ thống tự chuyển sang khóa dự phòng"
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/12 dark:bg-amber-400/16 text-[11px] font-medium text-[#c97200] dark:text-[#ffb340]"
                          >
                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#ff9500]" />
                            <span>Hết quota (429)</span>
                          </span>
                        ) : item.status === 'network_error' ? (
                          <span
                            title="Lỗi kết nối mạng (không phải sai khóa)"
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-sky-500/12 dark:bg-sky-400/16 text-[11px] font-medium text-sky-600 dark:text-sky-400"
                          >
                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-sky-500" />
                            <span>Lỗi mạng</span>
                          </span>
                        ) : item.status === 'invalid' ? (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-500/12 dark:bg-rose-400/16 text-[11px] font-medium text-[#d70015] dark:text-[#ff453a]">
                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#ff3b30]" />
                            <span>Không hợp lệ</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-black/[0.04] dark:bg-white/[0.07] text-[11px] font-medium text-[#86868b]">
                            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-[#86868b]" />
                            <span>Chưa kiểm tra</span>
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 sm:gap-1.5 w-full sm:w-auto shrink-0 pt-1 sm:pt-0">
                        <button
                          type="button"
                          onClick={() => handleTestSingleGeminiKey(item)}
                          disabled={isTesting}
                          className="touch-manipulation min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-[30px] sm:h-[30px] rounded-full flex items-center justify-center bg-black/[0.045] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-[#1d1d1f] dark:text-white transition-[transform,opacity,background-color] duration-hover ease-spring active:scale-95 cursor-pointer disabled:opacity-45"
                          title="Kiểm tra khóa này ngay"
                          aria-label="Kiểm tra khóa này ngay"
                        >
                          <SFArrowClockwise size={14} className={isTesting ? 'animate-spin' : ''} />
                        </button>

                        {!isPrimary && (
                          <button
                            type="button"
                            onClick={(e) => {
                              triggerLiquidSpringClick(e.currentTarget);
                              handleSetPrimaryGeminiKey(item.id);
                            }}
                            className="touch-manipulation min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-[30px] sm:h-[30px] rounded-full flex items-center justify-center bg-[#0071e3]/10 hover:bg-[#0071e3]/18 text-[#0071e3] dark:text-[#2997ff] transition-[transform,background-color] duration-hover ease-spring active:scale-95 cursor-pointer"
                            title="Đặt làm khóa mặc định"
                            aria-label="Đặt làm khóa mặc định"
                          >
                            <SFArrowUp size={14} />
                          </button>
                        )}

                        <div className="min-h-[44px] sm:min-h-0 inline-flex items-center px-1 sm:px-0">
                          <AppleSwitch
                            checked={item.isActive}
                            onChange={() => handleToggleActiveGeminiKey(item.id, item.isActive)}
                            size="sm"
                            title={item.isActive ? 'Khóa đang BẬT (nhấp để tạm dừng)' : 'Khóa đang TẮT (nhấp để kích hoạt)'}
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => setKeyToDelete({ id: item.id, name: item.name })}
                          className="touch-manipulation ml-auto sm:ml-2 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-[30px] sm:h-[30px] rounded-full text-[#86868b] hover:text-[#ff383c] hover:bg-red-500/10 flex items-center justify-center transition-[transform,background-color,color] duration-hover ease-spring active:scale-95 cursor-pointer"
                          title="Xóa khóa này"
                          aria-label="Xóa khóa này"
                        >
                          <SFTrash size={14} />
                        </button>
                      </div>
                    </div>

                    {/* Row 2: Borderless 30px Masked Key Chip + Model Switcher + Dot-Separated Capabilities + Relative Age */}
                    <div className="flex items-center gap-2 flex-wrap">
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
                        className="touch-manipulation inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-lg font-mono text-[11.5px] text-[#1d1d1f] dark:text-[#f5f5f7] bg-black/[0.045] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.13] transition-[background-color,transform] duration-hover ease-spring active:scale-[0.98] cursor-pointer max-w-full overflow-hidden"
                        title="Nhấp để sao chép khóa API (tự xóa sau 45s)"
                        aria-label="Sao chép khóa API"
                      >
                        <span className="truncate">
                          {item.key.length > 10
                            ? `${item.key.substring(0, 6)}••••••••••••${item.key.slice(-4)}`
                            : '••••••••••••••••'}
                        </span>
                        <SFSquareOnSquare size={12} className="text-[#86868b] shrink-0" />
                      </button>

                      {modelOptions.length > 0 && (
                        <div className="min-w-[155px] max-w-[235px]">
                          <AppleListbox
                            compact
                            value={item.model || modelOptions[0]}
                            onChange={(val) => handleChangeKeyModel(item, val)}
                            options={modelOptions}
                            placeholder="Chọn model..."
                            triggerClassName="h-[30px] py-0 px-2.5 text-[11.5px] font-mono rounded-lg border-0 bg-black/[0.045] dark:bg-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.13]"
                            popoverWidth={260}
                          />
                        </div>
                      )}

                      {capPills.length > 0 && (
                        <span className="text-[11.5px] font-medium text-[#6e6e73] dark:text-[#a1a1a6]">
                          {capPills.map((c) => c.label).join(' · ')}
                        </span>
                      )}

                      {relativeAge && (
                        <span className="text-[11px] text-[#86868b] dark:text-[#98989f] tabular-nums ml-auto">
                          {relativeAge}
                        </span>
                      )}
                    </div>

                    {secondaryNoteParts.length > 0 && (
                      <p className="text-[11px] text-[#86868b] dark:text-[#98989f] tabular-nums truncate">
                        {secondaryNoteParts.join(' · ')}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Paste-and-Go Add API Key Section */}
        <div className="pt-4 border-t border-[#e0e0e0] dark:border-white/10 space-y-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-[13px] font-semibold text-[#1d1d1f] dark:text-white flex items-center gap-1.5">
              <SFPlus size={13} className="text-[#0071e3] dark:text-[#2997ff]" />
              <span>Thêm khóa API mới</span>
            </h4>
            <div className="flex items-center gap-2 flex-wrap">
              <a
                href={confirmedProviderDef?.docsUrl || 'https://aistudio.google.com/app/apikey'}
                target="_blank"
                rel="noopener noreferrer"
                title="Mở trang quản lý khóa API của nhà cung cấp"
                className="touch-manipulation inline-flex items-center gap-1.5 whitespace-nowrap text-[11.5px] font-medium px-2.5 py-1 rounded-full bg-[#0071e3]/[0.08] hover:bg-[#0071e3]/[0.14] text-[#0071e3] dark:text-[#2997ff] transition-[background-color,transform] duration-popover ease-spring active:scale-95"
              >
                <SFKey size={11.5} />
                <span>{confirmedProviderDef?.docsUrl ? `${confirmedProviderDef.shortLabel} Console ↗` : 'Lấy API Key ↗'}</span>
              </a>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <div className="absolute left-3.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5 pointer-events-none">
                  {effectiveResolvedProvider ? (
                    <AIProviderLogo provider={effectiveResolvedProvider} size={15} />
                  ) : (
                    <SFKey size={14} className="text-[#0071e3] dark:text-[#2997ff]" />
                  )}
                </div>
                <input
                  type={showNewKey ? 'text' : 'password'}
                  value={newKeyInput}
                  aria-label="API Key đa nhà cung cấp"
                  aria-invalid={Boolean(newKeyError)}
                  aria-describedby={newKeyError ? 'ai-key-input-error' : undefined}
                  onChange={(e) => {
                    setNewKeyInput(e.target.value);
                    if (newKeyError) setNewKeyError(null);
                  }}
                  placeholder="Dán API Key bất kỳ..."
                  className={cn(
                    'w-full pl-9 py-2 text-[16px] sm:text-[13px] font-mono rounded-control border-0 bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] text-fm-textPrimary placeholder-[#86868b] overflow-hidden text-ellipsis apple-input-focus',
                    newKeyInput.length > 0 ? 'pr-20' : 'pr-12',
                    newKeyError && 'shadow-[0_0_0_1px_rgba(255,59,48,0.65)] dark:shadow-[0_0_0_1px_rgba(255,69,58,0.72)]',
                  )}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddGeminiKey();
                    }
                  }}
                />
                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {newKeyInput.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setNewKeyInput('');
                        setNewKeyError(null);
                        setDiscoveryResult(null);
                        setDiscoveredForKey('');
                        setSelectedModel('');
                      }}
                      className="touch-manipulation w-6 h-6 rounded-full flex items-center justify-center text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-colors cursor-pointer"
                      title="Xóa nhanh ô nhập"
                      aria-label="Xóa nhanh ô nhập"
                    >
                      <SFXmark size={11} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowNewKey((prev) => !prev)}
                    className="touch-manipulation w-6 h-6 rounded-full flex items-center justify-center text-[#86868b] hover:text-[#1d1d1f] dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-colors cursor-pointer"
                    title={showNewKey ? 'Ẩn khóa API' : 'Hiện khóa API'}
                    aria-label={showNewKey ? 'Ẩn khóa API' : 'Hiện khóa API'}
                  >
                    {showNewKey ? <SFEyeSlash size={13} /> : <SFEye size={13} />}
                  </button>
                </div>
              </div>
              <Button
                variant="glassProminent"
                size="sm"
                onClick={() => void handleAddGeminiKey()}
                disabled={isAddingKey || !newKeyInput.trim() || requiresProviderSelection}
                icon={<SFPlus size={13} />}
                title="Thêm khóa API vào hệ thống"
                className="rounded-full px-4 h-[38px] whitespace-nowrap"
              >
                {isAddingKey ? 'Đang thêm…' : 'Thêm khóa'}
              </Button>
            </div>

            {/* Live Paste-to-Auto-Detect Status Bar */}
            {(isDiscovering || discoveryResult || requiresProviderSelection || (newKeyInput.trim().length >= 8 && stage1Prefix?.provider)) && (
              <div
                aria-live="polite"
                className={cn(
                  'rounded-2xl px-3.5 py-2.5 text-[12px] space-y-2.5 transition-colors duration-popover',
                  isDiscovering
                    ? 'bg-[#0071e3]/[0.05] dark:bg-[#0a84ff]/[0.08] border-[#0071e3]/20 dark:border-[#0a84ff]/25 text-[#1d1d1f] dark:text-[#f5f5f7]'
                    : discoveryResult?.matched && discoveryResult.status === 'quota_exceeded'
                    ? 'bg-amber-500/[0.08] dark:bg-amber-400/[0.1] border-amber-500/25 dark:border-amber-400/25 text-[#7d4900] dark:text-[#ffd479]'
                    : discoveryResult?.matched
                    ? 'bg-[#34c759]/[0.07] dark:bg-[#30d158]/[0.1] border-[#34c759]/25 dark:border-[#30d158]/30 text-[#1d1d1f] dark:text-[#f5f5f7]'
                    : discoveryResult && !discoveryResult.matched
                    ? 'bg-amber-500/[0.08] dark:bg-amber-400/[0.1] border-amber-500/25 dark:border-amber-400/25 text-[#7d4900] dark:text-[#ffd479]'
                    : 'bg-black/[0.025] dark:bg-white/[0.04] border-black/[0.07] dark:border-white/[0.08] text-[#555558] dark:text-[#c7c7cc]',
                )}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 min-w-0">
                    {isDiscovering ? (
                      <>
                        <SFArrowClockwise size={13} className="shrink-0 animate-spin text-[#0071e3] dark:text-[#2997ff]" />
                        <span className="font-medium">
                          Đang tự động nhận diện nhà cung cấp và model...
                        </span>
                      </>
                    ) : discoveryResult?.matched && discoveryResult.status === 'quota_exceeded' ? (
                      <>
                        <SFExclamationmarkTriangleFill size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
                        <span className="font-semibold tabular-nums">
                          Đã nhận diện: {discoveryResult.providerLabel} · {discoveryResult.message}
                        </span>
                      </>
                    ) : discoveryResult?.matched ? (
                      <>
                        <SFCheckmarkCircleFill size={14} className="shrink-0 text-[#1d8348] dark:text-[#30d158]" />
                        <span className="font-semibold text-[#1d8348] dark:text-[#30d158] tabular-nums">
                          Đã nhận diện: {discoveryResult.providerLabel}
                          {selectedModel ? ` • ${selectedModel}` : ''}
                          {discoveryResult.latencyMs > 0 ? ` • ${discoveryResult.latencyMs}ms` : ''}
                        </span>
                      </>
                    ) : discoveryResult ? (
                      <>
                        <SFExclamationmarkTriangleFill size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
                        <span className="font-medium">{discoveryResult.message}</span>
                      </>
                    ) : requiresProviderSelection ? (
                      <span className="font-medium text-[#7d4900] dark:text-[#ffd479]">Chọn nhà cung cấp bên dưới: khóa này không có tiền tố xác định duy nhất và chưa được gửi đi.</span>
                    ) : stage1Prefix?.provider ? (
                      <>
                        <AIProviderLogo provider={stage1Prefix.provider} size={14} />
                        <span>
                          Nhận diện nhanh tiền tố: <strong>{getProviderDefinition(stage1Prefix.provider).label}</strong>
                        </span>
                      </>
                    ) : null}
                  </div>

                  {discoveryResult?.matched && discoveryResult.provider && (
                    <div className="flex items-center gap-1 flex-wrap">
                      {getCapabilityPills(discoveryResult.provider, selectedModel || discoveryResult.model).map((cap) => (
                        <span
                          key={cap.id}
                          className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-white/85 dark:bg-black/30 text-[#1d1d1f] dark:text-[#f5f5f7]"
                        >
                          {cap.label}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Actionable borderless recovery pills when discovery fails (never show contradictory model count) */}
                {!isDiscovering && discoveryResult && !discoveryResult.matched && (
                  <div className="flex items-center gap-2 flex-wrap pt-1">
                    <button
                      type="button"
                      onClick={() => setDiscoverRetryNonce((n) => n + 1)}
                      className="touch-manipulation inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-amber-600/12 dark:bg-amber-400/16 hover:bg-amber-600/20 dark:hover:bg-amber-400/24 text-[11.5px] font-semibold text-[#7d4900] dark:text-[#ffd479] transition-[background-color,transform] duration-hover ease-spring active:scale-95 cursor-pointer"
                    >
                      <SFArrowClockwise size={11.5} />
                      <span>Thử dò lại</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowAdvancedPanel(true)}
                      className="touch-manipulation inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-black/[0.06] dark:bg-white/[0.1] hover:bg-black/[0.1] dark:hover:bg-white/[0.16] text-[11.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] transition-[background-color,transform] duration-hover ease-spring active:scale-95 cursor-pointer"
                    >
                      <SFGlobe size={11.5} />
                      <span>Chọn thủ công / Nhập URL</span>
                    </button>
                  </div>
                )}

                {/* Inline Apple Model Selector populated ONLY when matched or explicitly overridden */}
                {!isDiscovering && (!discoveryResult || discoveryResult.matched) && !requiresProviderSelection && availableModelChoices.length > 0 && (
                  <div className="flex items-center gap-2.5 flex-wrap pt-1 border-t border-black/[0.06] dark:border-white/[0.08]">
                    <span className="text-[11.5px] font-medium text-[#555558] dark:text-[#a1a1a6] shrink-0">
                      Model mặc định:
                    </span>
                    <div className="flex-1 min-w-[200px] max-w-[340px]">
                      <AppleListbox
                        compact
                        value={selectedModel || availableModelChoices[0]}
                        onChange={(val) => setSelectedModel(val)}
                        options={availableModelChoices}
                        placeholder="Chọn model AI..."
                        triggerClassName="py-1.5 px-3 text-[12px] font-mono rounded-xl"
                        popoverWidth={320}
                      />
                    </div>
                    <span className="text-[11px] text-[#6e6e73] dark:text-[#98989f]">
                      {discoveryResult?.availableModels?.length
                        ? `${discoveryResult.availableModels.length} model khả dụng`
                        : 'Danh sách model gợi ý'}
                    </span>
                  </div>
                )}
              </div>
            )}

            {newKeyError && (
              <p
                id="ai-key-input-error"
                role="alert"
                className="text-[11.5px] font-medium text-[#d70015] dark:text-[#ff453a] pl-1"
              >
                {newKeyError}
              </p>
            )}

            {/* Collapsible Manual Provider / Custom Endpoint Panel (Apple 2027 Solid-Surface HIG) */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowAdvancedPanel((prev) => !prev)}
                aria-expanded={showAdvancedPanel}
                className="touch-manipulation inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#0071e3] dark:text-[#2997ff] hover:underline cursor-pointer"
              >
                <SFGlobe size={13} />
                <span>Chọn nhà cung cấp / Endpoint tùy chỉnh</span>
                <SFChevronDown
                  size={11}
                  className={cn('transition-transform duration-hover ease-spring', showAdvancedPanel && 'rotate-180')}
                />
              </button>

              <AppleCollapsible open={showAdvancedPanel} openClassName="mt-2.5">
                <div className="p-4 rounded-2xl bg-[#f5f5f7] dark:bg-[#2c2c2e]/75">
                  <p className="mb-3 text-[11px] text-fm-textSecondary leading-relaxed">Khóa chỉ được kiểm tra với nhà cung cấp đã chọn hoặc có tiền tố xác định duy nhất. Một số nhà cung cấp có thể cần phép thử sinh văn bản rất ngắn, có thể sử dụng hạn mức; các vùng Global/CN của cùng nhà cung cấp có thể được kiểm tra.</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1.5">
                        Nhà cung cấp AI
                      </label>
                      <AppleListbox
                        value={manualProvider}
                        onChange={(val) => setManualProvider(val as '' | AIProvider)}
                        options={providerSelectOptions}
                        placeholder="Tự động nhận diện"
                        className="w-full"
                        triggerClassName="w-full h-10 min-h-0 px-3.5 py-0 rounded-xl bg-white dark:bg-[#1c1c1e] border-0 shadow-[0_1px_3px_rgba(15,23,42,0.05)] dark:shadow-[0_1px_4px_rgba(0,0,0,0.28)] text-[16px] sm:text-[13.5px] font-normal text-[#1d1d1f] dark:text-[#f5f5f7] focus-visible:ring-2 focus-visible:ring-[#0071e3]/35 dark:focus-visible:ring-[#2997ff]/40"
                        popoverWidth={280}
                      />
                    </div>

                    <div>
                      <label className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1.5">
                        Model ID tùy chọn
                      </label>
                      <input
                        type="text"
                        value={customModelInput}
                        onChange={(e) => setCustomModelInput(e.target.value)}
                        placeholder="Để trống để tự chọn model tốt nhất"
                        className="w-full h-10 px-3.5 text-[16px] sm:text-[13.5px] font-mono rounded-control border-0 bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] shadow-2xs text-fm-textPrimary placeholder-[#86868b] apple-input-focus"
                      />
                    </div>
                  </div>

                  <AppleCollapsible
                    open={manualProvider === 'custom' || customBaseUrl.trim().length > 0}
                    openClassName="mt-3.5"
                    contentClassName="px-0.5 pb-0.5"
                  >
                    <div>
                      <label className="block text-[12px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] mb-1.5">
                        Base URL chuẩn OpenAI-Compatible
                      </label>
                      <input
                        type="url"
                        value={customBaseUrl}
                        onChange={(e) => setCustomBaseUrl(e.target.value)}
                        placeholder="https://api.example.com/v1 hoặc http://localhost:11434/v1"
                        className="w-full h-10 px-3.5 text-[16px] sm:text-[13.5px] font-mono rounded-control border-0 bg-[var(--fm-surface-input)] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] focus:bg-[var(--fm-surface-input-focus)] shadow-2xs text-fm-textPrimary placeholder-[#86868b] apple-input-focus"
                      />
                      <p className="mt-1.5 text-[11px] text-[#6e6e73] dark:text-[#98989f] leading-relaxed">
                        Endpoint đám mây bắt buộc dùng HTTPS công khai (chống SSRF). Ollama hoặc LM Studio (<code>http://localhost</code>) chỉ khả dụng khi chạy Buyo cục bộ với CORS phù hợp; bản web HTTPS không cho phép truy cập localhost.
                      </p>
                    </div>
                  </AppleCollapsible>
                </div>
              </AppleCollapsible>
            </div>
          </div>
        </div>
      </div>

      <ConfirmDeleteDialog
        isOpen={Boolean(keyToDelete)}
        title="Xóa khóa API?"
        message="Hệ thống sẽ không thể sử dụng khóa API này cho các tính năng AI hoặc dự phòng nữa. Hành động này không thể hoàn tác."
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
    </div>
  );
});
