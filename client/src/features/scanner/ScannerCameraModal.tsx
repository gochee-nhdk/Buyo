import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import {
  SFBolt,
  SFBoltFill,
  SFBoltSlash,
  SFCamera,
  SFCheckmark,
  SFGearshapeFill,
  SFPhotoOnRectangle,
  SFSquareOnSquare,
  SFTrash,
} from 'sf-symbols-lib';
import { CloseButton } from '@/components/ui/close-button';
import { SegmentedNavigation } from '@/components/ui/SegmentedNavigation';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { motionTokens } from '@/lib/motion';
import { acquireBodyScrollLock } from '@/lib/scrollLock';
import { cn } from '@/lib/utils';
import {
  DEFAULT_FALLBACK_QUAD,
  DEFAULT_SCAN_ADJUSTMENTS,
  FULL_FRAME_QUAD,
  SCAN_FILTERS,
  SCAN_RESOLUTIONS,
  type Quad,
  type ScanFilterId,
  type ScanResolutionId,
} from '@/types/scanner';
import {
  AutoCaptureStabilityTracker,
  captureSharpestFrame,
  extractCompactGrayscale,
} from '@/services/scanner/sharpnessEngine';
import { detectDocumentQuad, detectQuadFromBlob } from '@/services/scanner/edgeDetector';
import { processScanPage } from '@/services/scanner/imageProcessor';
import type { NewScannedPageInput } from '@/services/scannerStorageService';
import { BlobImage } from './useBlobUrl';

type TorchMode = 'off' | 'on' | 'auto' | 'torch';
type CaptureMode = 'single' | 'multi';

export interface ScannerCameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  onComplete: (pages: NewScannedPageInput[], openEditorAfter?: boolean) => Promise<void> | void;
}

const TORCH_LABELS: Record<TorchMode, string> = {
  off: 'Tắt',
  on: 'Bật',
  auto: 'Tự động',
  torch: 'Giữ sáng',
};

const TORCH_CYCLE: TorchMode[] = ['off', 'on', 'auto', 'torch'];

export const ScannerCameraModal: React.FC<ScannerCameraModalProps> = ({
  isOpen,
  onClose,
  onComplete,
}) => {
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit);
  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const detectCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const stabilityRef = useRef(new AutoCaptureStabilityTracker({ requiredMs: 750 }));
  const detectedQuadRef = useRef<Quad>(DEFAULT_FALLBACK_QUAD);
  const hasDetectedQuadRef = useRef(false);
  const isCapturingRef = useRef(false);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [activeDeviceIdx, setActiveDeviceIdx] = useState(0);

  const [captureMode, setCaptureMode] = useState<CaptureMode>('multi');
  const [torchMode, setTorchMode] = useState<TorchMode>('off');
  const [torchSupported, setTorchSupported] = useState(false);
  const [resolution, setResolution] = useState<ScanResolutionId>('large');
  const [filter, setFilter] = useState<ScanFilterId>('magic_color');

  const [autoCapture, setAutoCapture] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [autoCrop, setAutoCrop] = useState(true);
  const [autoRotateText, setAutoRotateText] = useState(false);

  const [showSettingsPopover, setShowSettingsPopover] = useState(false);
  const [showFilterPicker, setShowFilterPicker] = useState(false);
  const [showResPicker, setShowResPicker] = useState(false);

  const [stabilityProgress, setStabilityProgress] = useState(0);
  const [stabilityText, setStabilityText] = useState<string | null>(null);
  const [focusReticle, setFocusReticle] = useState<{ x: number; y: number } | null>(null);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [flyAnimActive, setFlyAnimActive] = useState(false);

  const [capturedPages, setCapturedPages] = useState<NewScannedPageInput[]>([]);
  const [processingCount, setProcessingCount] = useState(0);
  const [finishing, setFinishing] = useState(false);

  const stopCameraTracks = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {}
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setTorchSupported(false);
  }, []);

  const startCamera = useCallback(
    async (deviceId?: string) => {
      stopCameraTracks();
      setCameraError(null);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCameraError('Trình duyệt không hỗ trợ truy cập camera trực tiếp.');
        return;
      }

      try {
        const videoConstraints: MediaTrackConstraints = deviceId
          ? {
              deviceId: { exact: deviceId },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            }
          : {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
        streamRef.current = stream;

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          await videoEl.play().catch(() => undefined);
        }

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
          setTorchSupported(Boolean(caps?.torch));
        }

        if (navigator.mediaDevices.enumerateDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
          const cams = devices.filter((d) => d.kind === 'videoinput');
          setVideoDevices(cams);
        }

        setCameraReady(true);
      } catch (err) {
        const name = (err as { name?: string })?.name || '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError('Quyền truy cập camera đã bị từ chối. Hãy cấp quyền hoặc chọn ảnh từ máy.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError('Không tìm thấy camera trên thiết bị này.');
        } else {
          setCameraError('Không thể khởi động camera. Bạn vẫn có thể chọn ảnh từ máy hoặc dán từ Clipboard.');
        }
      }
    },
    [stopCameraTracks]
  );

  // Start camera on open, stop on close/unmount/visibilitychange
  useEffect(() => {
    if (!isOpen) {
      stopCameraTracks();
      return;
    }
    setCapturedPages([]);
    setProcessingCount(0);
    setFinishing(false);
    setShowSettingsPopover(false);
    setShowFilterPicker(false);
    setShowResPicker(false);
    stabilityRef.current.reset();
    void startCamera();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        stopCameraTracks();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stopCameraTracks();
      if (detectCanvasRef.current) {
        detectCanvasRef.current.width = 0;
        detectCanvasRef.current.height = 0;
        detectCanvasRef.current = null;
      }
    };
  }, [isOpen, startCamera, stopCameraTracks]);

  // Body scroll lock while open
  useEffect(() => {
    if (!shouldRender) return;
    return acquireBodyScrollLock();
  }, [shouldRender]);

  // Apply Torch constraint when torchMode changes
  useEffect(() => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported || typeof track.applyConstraints !== 'function') return;
    const enableTorch = torchMode === 'torch' || torchMode === 'on';
    track
      .applyConstraints({ advanced: [{ torch: enableTorch } as MediaTrackConstraintSet] })
      .catch(() => undefined);
  }, [torchMode, torchSupported]);

  // Process a captured/imported raw Blob asynchronously without blocking shutter
  const enqueueCapturedBlob = useCallback(
    async (rawBlob: Blob, quadOverride?: Quad) => {
      setProcessingCount((c) => c + 1);
      try {
        let quadToUse = quadOverride;
        if (!quadToUse) {
          if (autoCrop) {
            const detected = await detectQuadFromBlob(rawBlob);
            quadToUse = detected.detected ? detected.quad : FULL_FRAME_QUAD;
          } else {
            quadToUse = FULL_FRAME_QUAD;
          }
        }
        const processed = await processScanPage(rawBlob, {
          quad: quadToUse,
          filter,
          rotation: 0,
          adjustments: DEFAULT_SCAN_ADJUSTMENTS,
          resolution,
          jpegQuality: 0.9,
        });

        const pageInput: NewScannedPageInput = {
          originalBlob: rawBlob,
          processedBlob: processed.processedBlob,
          thumbBlob: processed.thumbBlob,
          quad: quadToUse,
          filter,
          rotation: 0,
          adjustments: { ...DEFAULT_SCAN_ADJUSTMENTS },
          width: processed.width,
          height: processed.height,
        };

        if (captureMode === 'single') {
          stopCameraTracks();
          await onComplete([pageInput], true);
          onClose();
          return;
        }

        setCapturedPages((prev) => [...prev, pageInput]);
        setFlyAnimActive(true);
        setTimeout(() => setFlyAnimActive(false), 320);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Không thể xử lý trang vừa chụp');
      } finally {
        setProcessingCount((c) => Math.max(0, c - 1));
      }
    },
    [autoCrop, captureMode, filter, onClose, onComplete, resolution, stopCameraTracks]
  );

  // Trigger anti-blur shutter capture
  const handleShutter = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !cameraReady || isCapturingRef.current) return;
    isCapturingRef.current = true;
    setShutterFlash(true);
    setTimeout(() => setShutterFlash(false), 120);

    try {
      const track = streamRef.current?.getVideoTracks()[0] || null;
      const quadSnapshot =
        autoCrop && hasDetectedQuadRef.current ? detectedQuadRef.current : FULL_FRAME_QUAD;

      const shot = await captureSharpestFrame(video, track, {
        burstCount: 3,
        burstIntervalMs: 70,
      });

      stabilityRef.current.reset();
      setStabilityProgress(0);
      setStabilityText(null);
      void enqueueCapturedBlob(shot.blob, quadSnapshot);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể chụp khung hình');
    } finally {
      isCapturingRef.current = false;
    }
  }, [autoCrop, cameraReady, enqueueCapturedBlob]);

  // Keyboard shortcuts (Space to capture, Esc to close)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        stopCameraTracks();
        onClose();
      } else if (e.code === 'Space' && cameraReady) {
        e.preventDefault();
        void handleShutter();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, cameraReady, handleShutter, onClose, stopCameraTracks]);

  // Real-time ~12fps edge detection + live canvas overlay loop
  useEffect(() => {
    if (!isOpen || !cameraReady) return;
    let rafId = 0;
    let lastDetectTime = 0;
    const DETECT_INTERVAL_MS = 80; // ~12.5fps

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      const video = videoRef.current;
      const overlay = overlayCanvasRef.current;
      if (!video || !overlay || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return;
      }

      const rect = overlay.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const targetW = Math.round(rect.width * dpr);
        const targetH = Math.round(rect.height * dpr);
        if (overlay.width !== targetW || overlay.height !== targetH) {
          overlay.width = targetW;
          overlay.height = targetH;
        }
      }

      if (now - lastDetectTime >= DETECT_INTERVAL_MS) {
        lastDetectTime = now;
        if (!detectCanvasRef.current) {
          detectCanvasRef.current = document.createElement('canvas');
        }
        const dc = detectCanvasRef.current;
        const dw = 320;
        const dh = Math.max(24, Math.round((video.videoHeight / video.videoWidth) * dw));
        if (dc.width !== dw || dc.height !== dh) {
          dc.width = dw;
          dc.height = dh;
        }
        const dctx = dc.getContext('2d', { willReadFrequently: true });
        if (dctx) {
          dctx.drawImage(video, 0, 0, dw, dh);
          const frame = dctx.getImageData(0, 0, dw, dh);
          const result = detectDocumentQuad(
            frame.data,
            dw,
            dh,
            hasDetectedQuadRef.current ? detectedQuadRef.current : null
          );
          detectedQuadRef.current = result.quad;
          hasDetectedQuadRef.current = result.detected;

          if (autoCapture && !isCapturingRef.current) {
            const gray = extractCompactGrayscale(frame.data, dw, dh, 96);
            const stability = stabilityRef.current.update({
              gray,
              quad: result.quad,
              detected: result.detected,
              nowMs: now,
            });
            setStabilityProgress(stability.progress);
            setStabilityText(stability.statusText);
            if (stability.readyToCapture) {
              void handleShutter();
            }
          } else {
            setStabilityProgress(0);
            setStabilityText(null);
          }
        }
      }

      // Draw overlay (3x3 grid + cyan-blue quad)
      const ctx = overlay.getContext('2d');
      if (!ctx) return;
      const w = overlay.width;
      const h = overlay.height;
      ctx.clearRect(0, 0, w, h);

      if (showGrid) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = Math.max(1, w / 480);
        ctx.beginPath();
        ctx.moveTo(w / 3, 0);
        ctx.lineTo(w / 3, h);
        ctx.moveTo((2 * w) / 3, 0);
        ctx.lineTo((2 * w) / 3, h);
        ctx.moveTo(0, h / 3);
        ctx.lineTo(w, h / 3);
        ctx.moveTo(0, (2 * h) / 3);
        ctx.lineTo(w, (2 * h) / 3);
        ctx.stroke();
      }

      if (autoCrop && hasDetectedQuadRef.current) {
        const q = detectedQuadRef.current;
        ctx.beginPath();
        ctx.moveTo(q[0].x * w, q[0].y * h);
        ctx.lineTo(q[1].x * w, q[1].y * h);
        ctx.lineTo(q[2].x * w, q[2].y * h);
        ctx.lineTo(q[3].x * w, q[3].y * h);
        ctx.closePath();
        ctx.fillStyle = 'rgba(10, 132, 255, 0.16)';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = Math.max(2.5, w / 220);
        ctx.stroke();

        // Corner dots
        ctx.fillStyle = '#38bdf8';
        for (const pt of q) {
          ctx.beginPath();
          ctx.arc(pt.x * w, pt.y * h, Math.max(5, w / 110), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [isOpen, cameraReady, showGrid, autoCrop, autoCapture, handleShutter]);

  const handleSwitchCamera = () => {
    if (videoDevices.length < 2) return;
    const nextIdx = (activeDeviceIdx + 1) % videoDevices.length;
    setActiveDeviceIdx(nextIdx);
    void startCamera(videoDevices[nextIdx].deviceId);
  };

  const handleTapToFocus = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    setFocusReticle({ x, y });
    setTimeout(() => setFocusReticle(null), 700);
  };

  const handleFileImport = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (!list.length) {
      toast.error('Hãy chọn tệp ảnh (JPG, PNG, WebP)');
      return;
    }
    for (const file of list) {
      await enqueueCapturedBlob(file);
    }
  };

  const handlePasteFromClipboard = async () => {
    try {
      if (!navigator.clipboard?.read) {
        toast.error('Trình duyệt không hỗ trợ đọc ảnh trực tiếp từ Clipboard');
        return;
      }
      const items = await navigator.clipboard.read();
      let found = 0;
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          await enqueueCapturedBlob(blob);
          found += 1;
        }
      }
      if (!found) {
        toast.error('Clipboard hiện không có hình ảnh nào');
      }
    } catch {
      toast.error('Không thể đọc ảnh từ Clipboard. Hãy thử nhấn Ctrl+V ngoài thư viện.');
    }
  };

  const handleFinish = async (openEditorAfter = false) => {
    if (!capturedPages.length || finishing) return;
    setFinishing(true);
    try {
      stopCameraTracks();
      await onComplete(capturedPages, openEditorAfter);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu tài liệu');
    } finally {
      setFinishing(false);
    }
  };

  if (!shouldRender) return null;

  const currentResLabel = SCAN_RESOLUTIONS.find((r) => r.id === resolution)?.label || 'Lớn';
  const currentFilterLabel = SCAN_FILTERS.find((f) => f.id === filter)?.label || 'Màu tự động';
  const lastCaptured = capturedPages[capturedPages.length - 1];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Máy ảnh quét tài liệu"
      className={cn(
        'fixed inset-0 z-modal flex flex-col bg-black text-white select-none',
        isExiting ? 'opacity-0 transition-opacity duration-140' : 'opacity-100 transition-opacity duration-150'
      )}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          void handleFileImport(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Top Toolbar */}
      <div className="relative z-20 flex items-center justify-between gap-2 px-3 sm:px-5 pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-3 bg-[#141416] border-b border-white/10 shrink-0">
        <CloseButton
          onClick={() => {
            stopCameraTracks();
            onClose();
          }}
          size="md"
          label="Đóng camera"
        />

        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap justify-end">
          {/* Torch / Flash */}
          <button
            type="button"
            onClick={() => {
              const next = TORCH_CYCLE[(TORCH_CYCLE.indexOf(torchMode) + 1) % TORCH_CYCLE.length];
              setTorchMode(next);
            }}
            className={cn(
              'h-8 px-2.5 rounded-full text-[12px] font-semibold flex items-center gap-1 transition-colors duration-150 cursor-pointer',
              torchMode === 'off'
                ? 'bg-[#2c2c2e] text-[#d1d1d6] hover:bg-[#3a3a3c]'
                : 'bg-amber-500 text-black'
            )}
            title="Đèn flash"
          >
            {torchMode === 'off' ? (
              <SFBoltSlash size={13} />
            ) : torchMode === 'auto' ? (
              <SFBolt size={13} />
            ) : (
              <SFBoltFill size={13} />
            )}
            <span>{TORCH_LABELS[torchMode]}</span>
          </button>

          {/* Resolution */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowResPicker((v) => !v);
                setShowFilterPicker(false);
                setShowSettingsPopover(false);
              }}
              className="h-8 px-2.5 rounded-full bg-[#2c2c2e] hover:bg-[#3a3a3c] text-[12px] font-semibold text-white transition-colors duration-150 cursor-pointer"
            >
              {currentResLabel}
            </button>
            {showResPicker && (
              <div className="absolute right-0 mt-2 w-36 rounded-[14px] bg-[#1c1c1e] border border-white/15 shadow-2xl p-1.5 z-30">
                {SCAN_RESOLUTIONS.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setResolution(r.id);
                      setShowResPicker(false);
                    }}
                    className={cn(
                      'w-full text-left px-3 py-2 rounded-[10px] text-[12.5px] font-semibold flex items-center justify-between transition-colors duration-150 cursor-pointer',
                      resolution === r.id ? 'bg-[#0a84ff] text-white' : 'text-[#e5e5ea] hover:bg-white/10'
                    )}
                  >
                    <span>{r.label}</span>
                    <span className="text-[11px] opacity-80">{r.maxEdge}px</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Filter Preset */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowFilterPicker((v) => !v);
                setShowResPicker(false);
                setShowSettingsPopover(false);
              }}
              className="h-8 px-2.5 rounded-full bg-[#2c2c2e] hover:bg-[#3a3a3c] text-[12px] font-semibold text-white transition-colors duration-150 cursor-pointer"
            >
              {currentFilterLabel}
            </button>
            {showFilterPicker && (
              <div className="absolute right-0 mt-2 w-48 rounded-[14px] bg-[#1c1c1e] border border-white/15 shadow-2xl p-1.5 z-30">
                {SCAN_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setFilter(f.id);
                      setShowFilterPicker(false);
                    }}
                    className={cn(
                      'w-full text-left px-3 py-2 rounded-[10px] text-[12.5px] font-semibold transition-colors duration-150 cursor-pointer',
                      filter === f.id ? 'bg-[#0a84ff] text-white' : 'text-[#e5e5ea] hover:bg-white/10'
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Camera Switch */}
          {videoDevices.length > 1 && (
            <button
              type="button"
              onClick={handleSwitchCamera}
              className="h-8 px-2.5 rounded-full bg-[#2c2c2e] hover:bg-[#3a3a3c] text-[12px] font-semibold text-white flex items-center gap-1 transition-colors duration-150 cursor-pointer"
              title="Đổi camera"
            >
              <SFCamera size={13} />
              <span className="hidden sm:inline">Đổi cam</span>
            </button>
          )}

          {/* Settings Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowSettingsPopover((v) => !v);
                setShowFilterPicker(false);
                setShowResPicker(false);
              }}
              className={cn(
                'w-8 h-8 rounded-full flex items-center justify-center transition-colors duration-150 cursor-pointer',
                showSettingsPopover ? 'bg-[#0a84ff] text-white' : 'bg-[#2c2c2e] text-white hover:bg-[#3a3a3c]'
              )}
              aria-label="Cài đặt máy quét"
            >
              <SFGearshapeFill size={14} />
            </button>
            {showSettingsPopover && (
              <div className="absolute right-0 mt-2 w-60 rounded-[16px] bg-[#1c1c1e] border border-white/15 shadow-2xl p-3 space-y-2.5 z-30">
                {[
                  { label: 'Tự động chụp', checked: autoCapture, set: setAutoCapture },
                  { label: 'Lưới căn 3×3', checked: showGrid, set: setShowGrid },
                  { label: 'Tự động cắt góc', checked: autoCrop, set: setAutoCrop },
                  { label: 'Tự xoay theo chữ', checked: autoRotateText, set: setAutoRotateText },
                ].map((opt) => (
                  <label
                    key={opt.label}
                    className="flex items-center justify-between gap-2 text-[13px] font-medium text-[#f5f5f7] cursor-pointer"
                  >
                    <span>{opt.label}</span>
                    <input
                      type="checkbox"
                      checked={opt.checked}
                      onChange={(e) => opt.set(e.target.checked)}
                      className="w-4 h-4 accent-[#0a84ff] cursor-pointer"
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Live Camera Viewfinder or Fallback */}
      <div
        onClick={handleTapToFocus}
        className="relative flex-1 min-h-0 flex items-center justify-center bg-black overflow-hidden"
      >
        {cameraError ? (
          <div className="max-w-md mx-auto p-6 rounded-[22px] bg-[#1c1c1e] border border-white/10 text-center space-y-4">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#0a84ff]/15 text-[#0a84ff] flex items-center justify-center">
              <SFCamera size={24} />
            </div>
            <div>
              <h3 className="text-[16px] font-bold text-white">Không thể mở camera trực tiếp</h3>
              <p className="text-[13px] text-[#98989f] mt-1 leading-relaxed">{cameraError}</p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  fileInputRef.current?.click();
                }}
                className="flex-1 h-10 px-4 rounded-full bg-[#0a84ff] hover:bg-[#0071e3] text-white text-[13.5px] font-semibold flex items-center justify-center gap-2 transition-colors duration-150 cursor-pointer"
              >
                <SFPhotoOnRectangle size={15} />
                <span>Chọn ảnh từ máy</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handlePasteFromClipboard();
                }}
                className="flex-1 h-10 px-4 rounded-full bg-[#2c2c2e] hover:bg-[#3a3a3c] text-white text-[13.5px] font-semibold flex items-center justify-center gap-2 transition-colors duration-150 cursor-pointer"
              >
                <SFSquareOnSquare size={15} />
                <span>Dán từ Clipboard</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover"
            />
            <canvas
              ref={overlayCanvasRef}
              className="absolute inset-0 w-full h-full pointer-events-none"
            />

            {/* Shutter Flash */}
            {shutterFlash && (
              <div className="absolute inset-0 bg-white/45 pointer-events-none" />
            )}

            {/* Tap-to-focus Reticle */}
            {focusReticle && (
              <div
                style={{ left: focusReticle.x, top: focusReticle.y }}
                className="absolute -translate-x-1/2 -translate-y-1/2 w-16 h-16 rounded-xl border-2 border-amber-400 pointer-events-none"
              />
            )}

            {/* Stability Pill & Countdown Ring for Auto-Capture */}
            {stabilityText && (
              <div className="absolute top-4 left-1/2 -translate-x-1/2 flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#1c1c1e] border border-white/15 shadow-lg pointer-events-none">
                <span className="w-2.5 h-2.5 rounded-full bg-[#38bdf8]" />
                <span className="text-[12.5px] font-semibold text-white">{stabilityText}</span>
                {stabilityProgress > 0 && (
                  <span className="text-[11.5px] font-bold tabular-nums text-[#38bdf8]">
                    {Math.round(stabilityProgress * 100)}%
                  </span>
                )}
              </div>
            )}

            {/* Processing Indicator */}
            {processingCount > 0 && (
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-[#1c1c1e] border border-white/15 text-[12px] font-medium text-[#d1d1d6] pointer-events-none">
                Đang xử lý {processingCount} trang...
              </div>
            )}
          </>
        )}
      </div>

      {/* Bottom Dock */}
      <div className="bg-[#141416] border-t border-white/10 px-4 sm:px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))] shrink-0 space-y-3">
        <div className="flex justify-center">
          <SegmentedNavigation
            label="Chế độ chụp"
            activeId={captureMode}
            onChange={(id) => setCaptureMode(id as CaptureMode)}
            items={[
              { id: 'single', label: 'Đơn trang', icon: <SFCamera size={14} /> },
              { id: 'multi', label: 'Nhiều trang', icon: <SFSquareOnSquare size={14} /> },
            ]}
          />
        </div>

        <div className="max-w-lg mx-auto flex items-center justify-between gap-4">
          {/* Left: Import or Undo last */}
          <div className="w-24 flex items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-11 h-11 rounded-2xl bg-[#2c2c2e] hover:bg-[#3a3a3c] flex items-center justify-center text-white transition-colors duration-150 cursor-pointer"
              title="Chọn ảnh từ máy"
            >
              <SFPhotoOnRectangle size={18} />
            </button>
            {capturedPages.length > 0 && (
              <button
                type="button"
                onClick={() => setCapturedPages((prev) => prev.slice(0, -1))}
                className="w-9 h-9 rounded-full bg-[#2c2c2e] hover:bg-red-500/80 flex items-center justify-center text-white transition-colors duration-150 cursor-pointer"
                title="Xóa trang vừa chụp"
              >
                <SFTrash size={14} />
              </button>
            )}
          </div>

          {/* Center: Anti-Blur Shutter Button */}
          <button
            type="button"
            disabled={!cameraReady}
            onClick={() => void handleShutter()}
            aria-label="Chụp tài liệu"
            title="Chụp tài liệu (Phím Space)"
            className="relative w-[72px] h-[72px] rounded-full border-[4px] border-white p-1 flex items-center justify-center disabled:opacity-40 active:scale-95 transition-transform duration-150 cursor-pointer"
          >
            <span className="w-full h-full rounded-full bg-white block" />
          </button>

          {/* Right: Live Stack Thumbnail + Edit + Done */}
          <div className="min-w-[96px] flex items-center justify-end gap-2">
            {capturedPages.length > 0 ? (
              <>
                <button
                  type="button"
                  disabled={finishing || processingCount > 0}
                  onClick={() => void handleFinish(true)}
                  className={cn(
                    'relative w-11 h-14 rounded-[10px] overflow-hidden border-2 border-white/80 bg-[#2c2c2e] transition-transform duration-200 cursor-pointer',
                    flyAnimActive && 'scale-110'
                  )}
                  title="Chỉnh sửa"
                >
                  {lastCaptured && (
                    <BlobImage
                      blob={lastCaptured.thumbBlob}
                      alt="Trang vừa chụp"
                      className="w-full h-full object-cover"
                    />
                  )}
                  <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-red-500 text-white text-[11px] font-bold flex items-center justify-center tabular-nums">
                    {capturedPages.length}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={finishing || processingCount > 0}
                  onClick={() => void handleFinish(false)}
                  className="h-10 px-3.5 rounded-full bg-[#0a84ff] hover:bg-[#0071e3] disabled:opacity-50 text-white text-[13px] font-semibold flex items-center gap-1 transition-colors duration-150 cursor-pointer"
                >
                  <SFCheckmark size={13} />
                  <span>Hoàn tất</span>
                </button>
              </>
            ) : (
              <div className="w-11 h-11" />
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
