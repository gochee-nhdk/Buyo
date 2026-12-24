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
  computeSharpnessScore,
  extractCompactGrayscale,
} from '@/services/scanner/sharpnessEngine';
import {
  computeVideoCoverMetrics,
  detectDocumentQuad,
  detectQuadFromBlob,
  mapOverlayToVideoNormalized,
  mapVideoNormalizedToOverlay,
} from '@/services/scanner/edgeDetector';
import type { DetectWorkerResponse } from '@/services/scanner/scannerDetect.worker';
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
  const stabilityRef = useRef(
    new AutoCaptureStabilityTracker({ requiredMs: 600, minSharpness: 10 })
  );
  const detectedQuadRef = useRef<Quad>(DEFAULT_FALLBACK_QUAD);
  const hasDetectedQuadRef = useRef(false);
  const lastDetectedAtRef = useRef(0);
  const detectWorkerRef = useRef<Worker | null>(null);
  const workerBusyRef = useRef(false);
  const workerFailedRef = useRef(false);
  const detectJobIdRef = useRef(0);
  const isCapturingRef = useRef(false);
  const autoCaptureRef = useRef(false);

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

  const [activePopover, setActivePopover] = useState<'res' | 'filter' | 'settings' | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);

  const [stabilityProgress, setStabilityProgress] = useState(0);
  const [stabilityText, setStabilityText] = useState<string | null>(null);
  const [focusReticle, setFocusReticle] = useState<{ x: number; y: number } | null>(null);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [flyAnimActive, setFlyAnimActive] = useState(false);

  const [capturedPages, setCapturedPages] = useState<NewScannedPageInput[]>([]);
  const [processingCount, setProcessingCount] = useState(0);
  const [finishing, setFinishing] = useState(false);
  const [batchReviewOpen, setBatchReviewOpen] = useState(false);
  const [reviewIdx, setReviewIdx] = useState(0);

  useEffect(() => {
    autoCaptureRef.current = autoCapture;
  }, [autoCapture]);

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
        const baseConstraint: MediaTrackConstraints = deviceId
          ? { deviceId: { exact: deviceId } }
          : { facingMode: { ideal: 'environment' } };

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              ...baseConstraint,
              width: { ideal: 3840 },
              height: { ideal: 2160 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              ...baseConstraint,
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        }
        streamRef.current = stream;

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          await videoEl.play().catch(() => undefined);
        }

        const track = stream.getVideoTracks()[0];
        if (track && typeof track.getCapabilities === 'function') {
          const caps = track.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
            focusMode?: string[];
          };
          setTorchSupported(Boolean(caps?.torch));
          if (
            Array.isArray(caps?.focusMode) &&
            caps.focusMode.includes('continuous') &&
            typeof track.applyConstraints === 'function'
          ) {
            track
              .applyConstraints({
                advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
              })
              .catch(() => undefined);
          }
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
    setCapturing(false);
    setActivePopover(null);
    setBatchReviewOpen(false);
    setReviewIdx(0);
    hasDetectedQuadRef.current = false;
    lastDetectedAtRef.current = 0;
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
      if (detectWorkerRef.current) {
        try {
          detectWorkerRef.current.terminate();
        } catch {}
        detectWorkerRef.current = null;
      }
      workerBusyRef.current = false;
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
            quadToUse = detected.detected && detected.quad ? detected.quad : FULL_FRAME_QUAD;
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

  // Dismiss open camera popover when clicking outside toolbar
  useEffect(() => {
    if (!activePopover) return;
    const onPointerDown = (e: PointerEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setActivePopover(null);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [activePopover]);

  // Trigger anti-blur shutter capture
  const handleShutter = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !cameraReady || isCapturingRef.current) return;
    isCapturingRef.current = true;
    setCapturing(true);
    setActivePopover(null);
    setShutterFlash(true);
    setTimeout(() => setShutterFlash(false), 140);

    try {
      const track = streamRef.current?.getVideoTracks()[0] || null;
      const videoAspect =
        video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 0;
      const liveQuadValid =
        autoCrop &&
        hasDetectedQuadRef.current &&
        performance.now() - lastDetectedAtRef.current <= 320;
      const liveQuadSnapshot = liveQuadValid ? detectedQuadRef.current : undefined;

      const shot = await captureSharpestFrame(video, track, {
        burstCount: 3,
        burstIntervalMs: 70,
      });

      const photoAspect = shot.width > 0 && shot.height > 0 ? shot.width / shot.height : 0;
      const aspectMismatch =
        videoAspect > 0 && photoAspect > 0 && Math.abs(photoAspect - videoAspect) > 0.08;

      // Never short-circuit autoCrop with FULL_FRAME_QUAD when live detection missed or aspect ratio changed
      const quadForEnqueue: Quad | undefined = !autoCrop
        ? FULL_FRAME_QUAD
        : aspectMismatch
          ? undefined
          : liveQuadSnapshot;

      stabilityRef.current.reset();
      setStabilityProgress(0);
      setStabilityText(null);
      void enqueueCapturedBlob(shot.blob, quadForEnqueue);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể chụp khung hình');
    } finally {
      isCapturingRef.current = false;
      setCapturing(false);
    }
  }, [autoCrop, cameraReady, enqueueCapturedBlob]);

  // Keyboard shortcuts (Space to capture, Esc to close)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (batchReviewOpen) {
          setBatchReviewOpen(false);
          return;
        }
        stopCameraTracks();
        onClose();
      } else if (e.code === 'Space' && cameraReady && !batchReviewOpen) {
        e.preventDefault();
        void handleShutter();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, cameraReady, batchReviewOpen, handleShutter, onClose, stopCameraTracks]);

  // Off-main-thread live edge detection (~12.5fps with strict single-in-flight backpressure)
  // + 60fps object-cover projected canvas overlay with 320ms temporal persistence grace window
  useEffect(() => {
    if (!isOpen || !cameraReady) return;
    let rafId = 0;
    let lastDetectTime = 0;
    let active = true;
    const DETECT_INTERVAL_MS = 80;
    const GRACE_WINDOW_MS = 320;

    // Initialize dedicated live detection Web Worker with graceful main-thread fallback
    let worker: Worker | null = null;
    if (!workerFailedRef.current && typeof Worker !== 'undefined') {
      try {
        worker = new Worker(
          new URL('../../services/scanner/scannerDetect.worker.ts', import.meta.url),
          { type: 'module' }
        );
        detectWorkerRef.current = worker;
      } catch {
        workerFailedRef.current = true;
        worker = null;
      }
    }

    const applyDetectionOutcome = (
      detected: boolean,
      quad: Quad | null,
      nowMs: number,
      gray?: Uint8Array,
      sharpness?: number
    ) => {
      if (!active) return;
      if (detected && quad) {
        detectedQuadRef.current = quad;
        hasDetectedQuadRef.current = true;
        lastDetectedAtRef.current = nowMs;
      } else if (nowMs - lastDetectedAtRef.current > GRACE_WINDOW_MS) {
        hasDetectedQuadRef.current = false;
      }

      if (autoCaptureRef.current && !isCapturingRef.current && gray) {
        const stability = stabilityRef.current.update({
          gray,
          quad,
          detected,
          sharpness: sharpness ?? 0,
          nowMs,
        });
        setStabilityProgress(stability.progress);
        setStabilityText(stability.statusText);
        if (stability.readyToCapture) {
          void handleShutter();
        }
      } else if (!autoCaptureRef.current) {
        setStabilityProgress(0);
        setStabilityText(null);
      }
    };

    if (worker) {
      worker.onmessage = (ev: MessageEvent<DetectWorkerResponse>) => {
        workerBusyRef.current = false;
        const payload = ev.data;
        if (!payload || payload.jobId !== detectJobIdRef.current) return;
        const gray = payload.grayBuffer ? new Uint8Array(payload.grayBuffer) : undefined;
        applyDetectionOutcome(
          Boolean(payload.result?.detected),
          payload.result?.quad ?? null,
          performance.now(),
          gray,
          payload.sharpness
        );
      };
      worker.onerror = () => {
        workerBusyRef.current = false;
        workerFailedRef.current = true;
        try {
          worker?.terminate();
        } catch {}
        if (detectWorkerRef.current === worker) {
          detectWorkerRef.current = null;
        }
        worker = null;
      };
    }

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

      if (now - lastDetectTime >= DETECT_INTERVAL_MS && !workerBusyRef.current) {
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
          try {
            dctx.drawImage(video, 0, 0, dw, dh);
            const frame = dctx.getImageData(0, 0, dw, dh);
            const prevQuad = hasDetectedQuadRef.current ? detectedQuadRef.current : null;
            const needStability = autoCaptureRef.current && !isCapturingRef.current;

            if (worker) {
              workerBusyRef.current = true;
              const jobId = ++detectJobIdRef.current;
              const transferBuf = frame.data.buffer;
              worker.postMessage(
                {
                  jobId,
                  buffer: transferBuf,
                  width: dw,
                  height: dh,
                  prevQuad,
                  computeStabilityInputs: needStability,
                },
                [transferBuf]
              );
            } else {
              // Synchronous fallback when Web Workers are unavailable (e.g. test environments)
              const result = detectDocumentQuad(frame.data, dw, dh, prevQuad);
              const gray = needStability ? extractCompactGrayscale(frame.data, dw, dh, 96) : undefined;
              const sharpness = needStability ? computeSharpnessScore(frame.data, dw, dh) : undefined;
              applyDetectionOutcome(result.detected, result.quad, now, gray, sharpness);
            }
          } catch {
            workerBusyRef.current = false;
          }
        }
      }

      // Draw overlay (3x3 grid + object-cover projected cyan-blue quad with 320ms persistence fade)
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

      const ageMs = now - lastDetectedAtRef.current;
      if (autoCrop && hasDetectedQuadRef.current && ageMs <= GRACE_WINDOW_MS) {
        const fade = ageMs > 180 ? Math.max(0, 1 - (ageMs - 180) / (GRACE_WINDOW_MS - 180)) : 1;
        const metrics = computeVideoCoverMetrics(video.videoWidth, video.videoHeight, w, h);
        const projected = detectedQuadRef.current.map((pt) =>
          mapVideoNormalizedToOverlay(pt, metrics)
        );

        ctx.save();
        ctx.globalAlpha = fade;
        ctx.beginPath();
        ctx.moveTo(projected[0].x, projected[0].y);
        ctx.lineTo(projected[1].x, projected[1].y);
        ctx.lineTo(projected[2].x, projected[2].y);
        ctx.lineTo(projected[3].x, projected[3].y);
        ctx.closePath();
        ctx.fillStyle = 'rgba(10, 132, 255, 0.16)';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = Math.max(2.5, w / 220);
        ctx.stroke();

        ctx.fillStyle = '#38bdf8';
        for (const pt of projected) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, Math.max(5, w / 110), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    };

    rafId = requestAnimationFrame(loop);
    return () => {
      active = false;
      cancelAnimationFrame(rafId);
      workerBusyRef.current = false;
      if (worker) {
        try {
          worker.terminate();
        } catch {}
        if (detectWorkerRef.current === worker) {
          detectWorkerRef.current = null;
        }
      }
    };
  }, [isOpen, cameraReady, showGrid, autoCrop, handleShutter]);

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

    const video = videoRef.current;
    const track = streamRef.current?.getVideoTracks()[0];
    if (
      video &&
      video.videoWidth > 0 &&
      video.videoHeight > 0 &&
      track &&
      typeof track.applyConstraints === 'function'
    ) {
      const metrics = computeVideoCoverMetrics(
        video.videoWidth,
        video.videoHeight,
        rect.width,
        rect.height
      );
      const videoPt = mapOverlayToVideoNormalized(x, y, metrics);
      track
        .applyConstraints({
          advanced: [{ pointsOfInterest: [{ x: videoPt.x, y: videoPt.y }] } as MediaTrackConstraintSet],
        })
        .catch(() => undefined);
    }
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
      aria-label="Máy ảnh Scanner"
      className={cn(
        'fixed inset-0 z-modal flex flex-col bg-black text-white select-none will-change-[transform,opacity]',
        isExiting ? 'apple-modal-exit pointer-events-none' : 'apple-modal-enter'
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
      <div
        ref={toolbarRef}
        className="relative z-20 flex items-center justify-between gap-2 px-3 sm:px-5 pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-3 bg-[#141416] border-b border-white/[0.08] shrink-0"
      >
        <CloseButton
          forceDark
          onClick={() => {
            stopCameraTracks();
            onClose();
          }}
          size="md"
          label="Đóng camera"
        />

        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap justify-end">
          {/* Torch / Flash - enabled only when camera hardware reports capabilities.torch */}
          {torchSupported ? (
            <button
              type="button"
              onClick={() => {
                const next = TORCH_CYCLE[(TORCH_CYCLE.indexOf(torchMode) + 1) % TORCH_CYCLE.length];
                setTorchMode(next);
              }}
              className={cn(
                'h-8 px-3 rounded-full text-[12px] font-semibold flex items-center gap-1.5 active:scale-95 transition-[background-color,color,transform] duration-hover ease-spring cursor-pointer',
                torchMode === 'off'
                  ? 'bg-[#2c2c2e] text-[#e5e5ea] hover:bg-[#3a3a3c]'
                  : 'bg-[#ff9f0a] text-black'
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
          ) : (
            <button
              type="button"
              disabled
              aria-label="Thiết bị không hỗ trợ đèn flash"
              title="Thiết bị không hỗ trợ đèn flash"
              className="h-8 px-3 rounded-full bg-[#1c1c1e] text-[#636366] text-[12px] font-semibold flex items-center gap-1.5 opacity-60 cursor-not-allowed"
            >
              <SFBoltSlash size={13} />
              <span className="hidden sm:inline">Flash</span>
            </button>
          )}

          {/* Resolution */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setActivePopover((prev) => (prev === 'res' ? null : 'res'))}
              aria-expanded={activePopover === 'res'}
              className={cn(
                'h-8 px-3 rounded-full text-[12px] font-semibold active:scale-95 transition-[background-color,color,transform] duration-hover ease-spring cursor-pointer',
                activePopover === 'res'
                  ? 'bg-[#0a84ff] text-white'
                  : 'bg-[#2c2c2e] hover:bg-[#3a3a3c] text-white'
              )}
            >
              {currentResLabel}
            </button>
            {activePopover === 'res' && (
              <div className="absolute right-0 mt-2 w-44 rounded-[16px] bg-[#1c1c1e] border border-white/[0.12] shadow-2xl p-1.5 space-y-0.5 z-30 apple-modal-enter">
                {SCAN_RESOLUTIONS.map((r) => {
                  const isSelected = resolution === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setResolution(r.id);
                        setActivePopover(null);
                      }}
                      className={cn(
                        'w-full text-left px-3 py-2 rounded-[11px] text-[13px] font-medium flex items-center justify-between gap-2 transition-colors duration-hover ease-spring cursor-pointer',
                        isSelected
                          ? 'bg-white/[0.12] text-white font-semibold'
                          : 'text-[#d1d1d6] hover:bg-white/[0.07] hover:text-white'
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className={cn('w-3.5 flex items-center justify-center', isSelected ? 'text-[#0a84ff]' : 'opacity-0')}>
                          <SFCheckmark size={12} />
                        </span>
                        <span>{r.label}</span>
                      </span>
                      <span className="text-[11px] text-[#98989f] tabular-nums">{r.maxEdge}px</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Filter Preset */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setActivePopover((prev) => (prev === 'filter' ? null : 'filter'))}
              aria-expanded={activePopover === 'filter'}
              className={cn(
                'h-8 px-3 rounded-full text-[12px] font-semibold active:scale-95 transition-[background-color,color,transform] duration-hover ease-spring cursor-pointer',
                activePopover === 'filter'
                  ? 'bg-[#0a84ff] text-white'
                  : 'bg-[#2c2c2e] hover:bg-[#3a3a3c] text-white'
              )}
            >
              {currentFilterLabel}
            </button>
            {activePopover === 'filter' && (
              <div className="absolute right-0 mt-2 w-52 rounded-[16px] bg-[#1c1c1e] border border-white/[0.12] shadow-2xl p-1.5 space-y-0.5 z-30 apple-modal-enter">
                {SCAN_FILTERS.map((f) => {
                  const isSelected = filter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setFilter(f.id);
                        setActivePopover(null);
                      }}
                      className={cn(
                        'w-full text-left px-3 py-2 rounded-[11px] text-[13px] font-medium flex items-center gap-2 transition-colors duration-hover ease-spring cursor-pointer',
                        isSelected
                          ? 'bg-white/[0.12] text-white font-semibold'
                          : 'text-[#d1d1d6] hover:bg-white/[0.07] hover:text-white'
                      )}
                    >
                      <span className={cn('w-3.5 flex items-center justify-center shrink-0', isSelected ? 'text-[#0a84ff]' : 'opacity-0')}>
                        <SFCheckmark size={12} />
                      </span>
                      <span>{f.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Camera Switch */}
          {videoDevices.length > 1 && (
            <button
              type="button"
              onClick={handleSwitchCamera}
              className="h-8 px-3 rounded-full bg-[#2c2c2e] hover:bg-[#3a3a3c] active:scale-95 text-[12px] font-semibold text-white flex items-center gap-1.5 transition-[background-color,transform] duration-hover ease-spring cursor-pointer"
              title="Đổi camera"
            >
              <SFCamera size={13} />
              <span className="hidden sm:inline">Đổi cam</span>
            </button>
          )}

          {/* Settings Popover (Apple 2027 Toggle Switches) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setActivePopover((prev) => (prev === 'settings' ? null : 'settings'))}
              aria-expanded={activePopover === 'settings'}
              className={cn(
                'w-8 h-8 rounded-full flex items-center justify-center active:scale-95 transition-[background-color,color,transform] duration-hover ease-spring cursor-pointer',
                activePopover === 'settings' ? 'bg-[#0a84ff] text-white' : 'bg-[#2c2c2e] text-white hover:bg-[#3a3a3c]'
              )}
              aria-label="Cài đặt máy quét"
            >
              <SFGearshapeFill size={14} />
            </button>
            {activePopover === 'settings' && (
              <div className="absolute right-0 mt-2 w-64 rounded-[18px] bg-[#1c1c1e] border border-white/[0.12] shadow-2xl p-3.5 space-y-3 z-30 apple-modal-enter">
                {[
                  { label: 'Tự động chụp', checked: autoCapture, set: setAutoCapture },
                  { label: 'Lưới căn 3×3', checked: showGrid, set: setShowGrid },
                  { label: 'Tự động cắt góc', checked: autoCrop, set: setAutoCrop },
                ].map((opt) => (
                  <div
                    key={opt.label}
                    className="flex items-center justify-between gap-3 text-[13px] font-medium text-[#f5f5f7]"
                  >
                    <span>{opt.label}</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={opt.checked}
                      aria-label={opt.label}
                      onClick={() => opt.set(!opt.checked)}
                      className={cn(
                        'relative inline-flex h-[24px] w-[42px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-200 ease-spring cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]',
                        opt.checked ? 'bg-[#34c759]' : 'bg-[#3a3a3c]'
                      )}
                    >
                      <span
                        className={cn(
                          'block h-[20px] w-[20px] rounded-full bg-white dark:bg-white shadow-sm transform-gpu transition-transform duration-200 ease-spring',
                          opt.checked ? 'translate-x-[18px]' : 'translate-x-0'
                        )}
                      />
                    </button>
                  </div>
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
      <div className="bg-[#141416] border-t border-white/[0.08] px-4 sm:px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))] shrink-0 space-y-3">
        <div className="flex justify-center">
          <SegmentedNavigation
            label="Chế độ chụp"
            activeId={captureMode}
            forceDark
            onChange={(id) => setCaptureMode(id as CaptureMode)}
            items={[
              { id: 'single', label: 'Đơn', icon: <SFCamera size={14} /> },
              { id: 'multi', label: 'Hàng loạt', icon: <SFSquareOnSquare size={14} /> },
            ]}
          />
        </div>

        <div className="max-w-lg mx-auto flex items-center justify-between gap-4">
          {/* Left: Import or Undo last */}
          <div className="w-28 flex items-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-11 h-11 rounded-2xl bg-[#2c2c2e] hover:bg-[#3a3a3c] active:scale-95 flex items-center justify-center text-white transition-[background-color,transform] duration-hover ease-spring cursor-pointer"
              title="Chọn ảnh từ máy"
            >
              <SFPhotoOnRectangle size={18} />
            </button>
            {capturedPages.length > 0 && (
              <button
                type="button"
                onClick={() => setCapturedPages((prev) => prev.slice(0, -1))}
                className="h-9 px-2.5 rounded-full bg-[#2c2c2e] hover:bg-red-500/85 active:scale-95 flex items-center gap-1 text-[12px] font-semibold text-white transition-[background-color,transform] duration-hover ease-spring cursor-pointer"
                title="Hoàn tác"
                aria-label="Hoàn tác"
              >
                <SFTrash size={13} />
                <span className="hidden sm:inline">Hoàn tác</span>
              </button>
            )}
          </div>

          {/* Center: Anti-Blur Shutter Button (Apple 2027 Camera HIG) */}
          <button
            type="button"
            disabled={!cameraReady || capturing}
            onClick={() => void handleShutter()}
            aria-label="Chụp tài liệu"
            title="Chụp tài liệu (Phím Space)"
            className="group relative w-[74px] h-[74px] rounded-full border-[3.5px] border-white dark:border-white p-[4px] flex items-center justify-center bg-transparent dark:bg-transparent shadow-[0_6px_24px_rgba(0,0,0,0.45)] disabled:opacity-45 active:scale-[0.94] transition-transform duration-hover ease-spring cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#141416]"
          >
            <span
              className={cn(
                'w-full h-full rounded-full bg-white dark:bg-white block transition-[transform,background-color] duration-150 ease-spring group-hover:scale-[0.97] group-active:scale-[0.86] group-active:bg-[#e5e5ea] dark:group-active:bg-[#e5e5ea]',
                capturing && 'scale-[0.82] bg-[#e5e5ea] dark:bg-[#e5e5ea]'
              )}
            />
          </button>

          {/* Right: Live Stack Thumbnail + Modify + Done */}
          <div className="min-w-[112px] flex items-center justify-end gap-2">
            {capturedPages.length > 0 ? (
              <>
                <button
                  type="button"
                  disabled={finishing}
                  onClick={() => {
                    setReviewIdx(Math.max(0, capturedPages.length - 1));
                    setBatchReviewOpen(true);
                  }}
                  className={cn(
                    'relative w-11 h-14 rounded-[10px] overflow-hidden border-2 border-white/80 bg-[#2c2c2e] transition-transform duration-200 ease-spring cursor-pointer',
                    flyAnimActive && 'scale-110'
                  )}
                  title="Xem nhanh và sửa trang vừa chụp"
                  aria-label="Sửa"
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
                  <span className="absolute inset-x-0 bottom-0 bg-black/75 text-[10px] font-bold text-white text-center leading-tight py-0.5">
                    Sửa
                  </span>
                </button>
                <button
                  type="button"
                  disabled={finishing || processingCount > 0}
                  onClick={() => void handleFinish(false)}
                  className="h-10 px-3.5 rounded-full bg-[#0a84ff] hover:bg-[#0071e3] disabled:opacity-50 text-white text-[13px] font-semibold flex items-center gap-1 transition-colors duration-150 cursor-pointer"
                >
                  <SFCheckmark size={13} />
                  <span>Xong</span>
                </button>
              </>
            ) : (
              <div className="w-11 h-11" />
            )}
          </div>
        </div>
      </div>

      {/* CamScanner-style In-Session Batch Quick Review Overlay */}
      {batchReviewOpen && capturedPages.length > 0 && (() => {
        const safeIdx = Math.min(reviewIdx, capturedPages.length - 1);
        const activePage = capturedPages[safeIdx];
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Xem nhanh các trang đã chụp"
            className="absolute inset-0 z-30 flex flex-col bg-[#111113] text-white apple-modal-enter"
          >
            <div className="h-[60px] px-4 sm:px-6 flex items-center justify-between border-b border-white/[0.08] bg-[#1c1c1e] shrink-0">
              <div className="flex items-center gap-3">
                <CloseButton
                  forceDark
                  onClick={() => setBatchReviewOpen(false)}
                  size="md"
                  label="Quay lại camera"
                />
                <span className="text-[15px] font-bold text-white tabular-nums">
                  Trang {safeIdx + 1} / {capturedPages.length}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCapturedPages((prev) => {
                      const next = prev.filter((_, i) => i !== safeIdx);
                      if (next.length === 0) {
                        setBatchReviewOpen(false);
                      } else {
                        setReviewIdx(Math.min(safeIdx, next.length - 1));
                      }
                      return next;
                    });
                  }}
                  className="h-9 px-3.5 rounded-full bg-[#2c2c2e] hover:bg-red-500/85 active:scale-95 text-white text-[13px] font-semibold flex items-center gap-1.5 transition-[background-color,transform] duration-hover ease-spring cursor-pointer"
                >
                  <SFTrash size={13} />
                  <span>Xóa trang</span>
                </button>
                <button
                  type="button"
                  disabled={finishing || processingCount > 0}
                  onClick={() => {
                    setBatchReviewOpen(false);
                    void handleFinish(true);
                  }}
                  className="h-9 px-4 rounded-full bg-[#0a84ff] hover:bg-[#0071e3] active:scale-95 disabled:opacity-50 text-white text-[13px] font-semibold flex items-center gap-1.5 transition-[background-color,transform] duration-hover ease-spring cursor-pointer"
                >
                  <SFCheckmark size={13} />
                  <span>Chỉnh sửa & Lưu</span>
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 flex items-center justify-center p-4 sm:p-6 overflow-hidden">
              {activePage && (
                <BlobImage
                  blob={activePage.processedBlob}
                  alt={`Xem trước trang ${safeIdx + 1}`}
                  className="max-w-full max-h-full object-contain rounded-[12px] shadow-2xl bg-white"
                />
              )}
            </div>

            <div className="bg-[#1c1c1e] border-t border-white/[0.08] px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] shrink-0 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 overflow-x-auto scrollbar-none py-0.5">
                {capturedPages.map((p, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setReviewIdx(idx)}
                    className={cn(
                      'relative shrink-0 w-12 h-16 rounded-[8px] overflow-hidden border-2 transition-[border-color,transform] duration-hover ease-spring cursor-pointer',
                      idx === safeIdx
                        ? 'border-[#0a84ff] scale-105'
                        : 'border-white/15 opacity-70 hover:opacity-100'
                    )}
                  >
                    <BlobImage
                      blob={p.thumbBlob}
                      alt={`Trang ${idx + 1}`}
                      className="w-full h-full object-cover"
                    />
                    <span className="absolute bottom-0 inset-x-0 bg-black/75 text-[10px] font-bold text-white text-center tabular-nums">
                      {idx + 1}
                    </span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setBatchReviewOpen(false)}
                className="shrink-0 h-9 px-4 rounded-full bg-[#2c2c2e] hover:bg-[#3a3a3c] active:scale-95 text-white text-[13px] font-semibold transition-[background-color,transform] duration-hover ease-spring cursor-pointer"
              >
                Chụp tiếp
              </button>
            </div>
          </div>
        );
      })()}
    </div>,
    document.body
  );
};
