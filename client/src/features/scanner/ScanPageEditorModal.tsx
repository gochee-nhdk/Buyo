import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import {
  SFCheckmark,
  SFCrop,
  SFRotateRight,
  SFSliderHorizontal3,
  SFSparkles,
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
  type Quad,
  type ScanAdjustments,
  type ScanFilterId,
  type ScanRotation,
  type ScannedPage,
} from '@/types/scanner';
import {
  generateFilterThumbnails,
  processScanPage,
  rotateImageBlobClockwise,
} from '@/services/scanner/imageProcessor';
import { WebGLScanRenderer } from '@/services/scanner/webglPipeline';
import { useBlobUrl } from './useBlobUrl';

export interface ScanPageEditorSavePayload {
  quad: Quad;
  filter: ScanFilterId;
  rotation: ScanRotation;
  adjustments: ScanAdjustments;
  processedBlob: Blob;
  thumbBlob: Blob;
  width: number;
  height: number;
  applyToAllPages: boolean;
}

export interface ScanPageEditorModalProps {
  isOpen: boolean;
  page: ScannedPage | null;
  pageCount: number;
  onClose: () => void;
  onSave: (payload: ScanPageEditorSavePayload) => Promise<void>;
}

const HANDLE_LABELS = ['Góc trên trái', 'Góc trên phải', 'Góc dưới phải', 'Góc dưới trái'];

export const ScanPageEditorModal: React.FC<ScanPageEditorModalProps> = ({
  isOpen,
  page,
  pageCount,
  onClose,
  onSave,
}) => {
  const { shouldRender, isExiting } = useAnimatedPresence(isOpen, motionTokens.duration.exit);
  const [mode, setMode] = useState<'crop' | 'filter' | 'adjust'>('filter');
  const [quad, setQuad] = useState<Quad>(DEFAULT_FALLBACK_QUAD);
  const [filter, setFilter] = useState<ScanFilterId>('magic_color');
  const [rotation, setRotation] = useState<ScanRotation>(0);
  const [adjustments, setAdjustments] = useState<ScanAdjustments>(DEFAULT_SCAN_ADJUSTMENTS);
  const [applyToAllPages, setApplyToAllPages] = useState(false);

  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const previewBlobRef = useRef<Blob | null>(null);
  const rotationRef = useRef<ScanRotation>(0);
  const rotateChainRef = useRef<Promise<void>>(Promise.resolve());
  const [filterThumbs, setFilterThumbs] = useState<Partial<Record<ScanFilterId, string>>>({});
  const [rendering, setRendering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [gpuReady, setGpuReady] = useState(false);
  const [gpuDims, setGpuDims] = useState<{ w: number; h: number }>({ w: 3, h: 4 });

  // Corner drag & 2.5x Magnifier Loupe state
  const [activeCorner, setActiveCorner] = useState<number | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null);
  const gpuCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const gpuRendererRef = useRef<WebGLScanRenderer | null>(null);

  const originalUrl = useBlobUrl(page?.originalBlob);
  const previewUrl = useBlobUrl(previewBlob || page?.processedBlob);

  // Sync initial page state
  useEffect(() => {
    if (!isOpen || !page) return;
    const initRot = page.rotation || 0;
    setQuad(page.quad || DEFAULT_FALLBACK_QUAD);
    setFilter(page.filter || 'magic_color');
    setRotation(initRot);
    rotationRef.current = initRot;
    setAdjustments(page.adjustments ? { ...page.adjustments } : { ...DEFAULT_SCAN_ADJUSTMENTS });
    previewBlobRef.current = page.processedBlob;
    setPreviewBlob(page.processedBlob);
    setGpuDims({ w: Math.max(1, page.width || 3), h: Math.max(1, page.height || 4) });
    setApplyToAllPages(false);
    setMode('filter');
    setActiveCorner(null);
  }, [isOpen, page]);

  // Initialize WebGL2 GPU renderer ONCE per opened page (never torn down on mode switches)
  useEffect(() => {
    if (!isOpen || !page) {
      setGpuReady(false);
      return;
    }
    const canvas = gpuCanvasRef.current;
    if (!canvas) {
      setGpuReady(false);
      return;
    }

    let cancelled = false;
    let bmp: ImageBitmap | null = null;
    let objUrl: string | null = null;
    const renderer = new WebGLScanRenderer(canvas);
    gpuRendererRef.current = renderer;

    const loadToGpu = async () => {
      if (!renderer.isReady) {
        if (!cancelled) setGpuReady(false);
        return;
      }
      try {
        let source: ImageBitmap | HTMLImageElement;
        if (typeof createImageBitmap === 'function') {
          bmp = await createImageBitmap(page.originalBlob);
          source = bmp;
        } else {
          objUrl = URL.createObjectURL(page.originalBlob);
          source = await new Promise<HTMLImageElement>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error('Không thể nạp ảnh lên GPU'));
            img.src = objUrl!;
          });
        }
        if (cancelled) return;
        const uploaded = renderer.setSource(source);
        if (!cancelled) setGpuReady(uploaded);
      } catch {
        if (!cancelled) setGpuReady(false);
      } finally {
        if (bmp) {
          bmp.close();
          bmp = null;
        }
        if (objUrl) {
          URL.revokeObjectURL(objUrl);
          objUrl = null;
        }
      }
    };

    void loadToGpu();

    return () => {
      cancelled = true;
      if (bmp) bmp.close();
      if (objUrl) URL.revokeObjectURL(objUrl);
      renderer.dispose();
      if (gpuRendererRef.current === renderer) {
        gpuRendererRef.current = null;
      }
      setGpuReady(false);
    };
  }, [isOpen, page]);

  // Synchronous <12ms GPU preview draw whenever rotation, filter, quad, or adjustments change
  useEffect(() => {
    if (!gpuReady) return;
    const renderer = gpuRendererRef.current;
    if (!renderer || !renderer.isReady) {
      setGpuReady(false);
      return;
    }
    const res = renderer.render({ quad, filter, rotation, adjustments, maxEdge: 1280 });
    if (!res.ok) {
      setGpuReady(false);
    } else if (res.width > 0 && res.height > 0) {
      setGpuDims((prev) =>
        prev.w === res.width && prev.h === res.height ? prev : { w: res.width, h: res.height }
      );
    }
  }, [gpuReady, quad, filter, rotation, adjustments]);

  // Instant 0ms 90-degree visual rotation across ALL 3 modes (crop, filter, adjust)
  const handleRotate90 = useCallback(() => {
    const next = (((rotationRef.current + 90) % 360) as ScanRotation);
    rotationRef.current = next;
    setRotation(next);
    setMode((prevMode) => (prevMode === 'crop' ? 'filter' : prevMode));

    if (gpuRendererRef.current?.isReady) {
      return;
    }
    rotateChainRef.current = rotateChainRef.current.then(async () => {
      const current = previewBlobRef.current || page?.processedBlob;
      if (!current) return;
      try {
        const rotated = await rotateImageBlobClockwise(current, 90, 0.85);
        previewBlobRef.current = rotated.blob;
        setPreviewBlob(rotated.blob);
      } catch {
        // Keep previous preview on unexpected canvas failure
      }
    });
  }, [page]);

  // Body scroll lock + keyboard shortcuts (Esc, R to rotate)
  useEffect(() => {
    if (!shouldRender) return;
    const release = acquireBodyScrollLock();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        onClose();
      } else if (
        (e.key === 'r' || e.key === 'R') &&
        !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        handleRotate90();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      release();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [shouldRender, saving, onClose, handleRotate90]);

  // Generate all 6 filter strip thumbnails from ONE single downsampled decode (<25ms total)
  useEffect(() => {
    if (!isOpen || !page) return;
    let cancelled = false;
    const createdUrls: string[] = [];

    const buildThumbs = async () => {
      try {
        const blobs = await generateFilterThumbnails(page.originalBlob, {
          quad: page.quad || DEFAULT_FALLBACK_QUAD,
          rotation: page.rotation || 0,
          filters: SCAN_FILTERS.map((f) => f.id),
          maxEdge: 180,
          jpegQuality: 0.7,
        });
        if (cancelled) return;
        const next: Partial<Record<ScanFilterId, string>> = {};
        for (const f of SCAN_FILTERS) {
          const b = blobs[f.id];
          if (b) {
            const u = URL.createObjectURL(b);
            createdUrls.push(u);
            next[f.id] = u;
          }
        }
        setFilterThumbs(next);
      } catch {
        // Ignore thumbnail generation error cleanly
      }
    };

    void buildThumbs();

    return () => {
      cancelled = true;
      for (const u of createdUrls) {
        URL.revokeObjectURL(u);
      }
      setFilterThumbs({});
    };
  }, [isOpen, page]);

  // CPU Worker fallback preview ONLY when WebGL2 GPU renderer is unavailable
  useEffect(() => {
    if (!isOpen || !page || mode === 'crop' || gpuReady) return;
    const sameFilter = filter === (page.filter || 'magic_color');
    const sameAdj =
      adjustments.brightness === (page.adjustments?.brightness ?? DEFAULT_SCAN_ADJUSTMENTS.brightness) &&
      adjustments.contrast === (page.adjustments?.contrast ?? DEFAULT_SCAN_ADJUSTMENTS.contrast) &&
      adjustments.sharpness === (page.adjustments?.sharpness ?? DEFAULT_SCAN_ADJUSTMENTS.sharpness);
    const origQuad = page.quad || DEFAULT_FALLBACK_QUAD;
    const sameQuad = quad.every(
      (pt, i) => Math.abs(pt.x - origQuad[i].x) < 1e-4 && Math.abs(pt.y - origQuad[i].y) < 1e-4
    );
    if (sameFilter && sameAdj && sameQuad && previewBlobRef.current) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      setRendering(true);
      try {
        const res = await processScanPage(page.originalBlob, {
          quad,
          filter,
          rotation: rotationRef.current,
          adjustments,
          maxEdgeOverride: 960,
          jpegQuality: 0.82,
        });
        if (!cancelled) {
          previewBlobRef.current = res.processedBlob;
          setPreviewBlob(res.processedBlob);
        }
      } catch {
        // Keep previous preview
      } finally {
        if (!cancelled) setRendering(false);
      }
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, page, mode, gpuReady, quad, filter, adjustments]);

  // Draw 2.5x Magnifier Loupe when dragging a corner
  const drawLoupe = useCallback(
    (cornerIdx: number, nextQuad: Quad) => {
      const canvas = loupeCanvasRef.current;
      const img = imgRef.current;
      if (!canvas || !img || !img.naturalWidth || !img.naturalHeight) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const size = canvas.width;
      const zoom = 2.5;
      const pt = nextQuad[cornerIdx];
      const srcCenterX = pt.x * img.naturalWidth;
      const srcCenterY = pt.y * img.naturalHeight;
      const srcSpan = (size / zoom) * (img.naturalWidth / Math.max(1, img.clientWidth));

      ctx.clearRect(0, 0, size, size);
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(
        img,
        srcCenterX - srcSpan / 2,
        srcCenterY - srcSpan / 2,
        srcSpan,
        srcSpan,
        0,
        0,
        size,
        size
      );

      // Precision crosshair
      const mid = size / 2;
      ctx.strokeStyle = '#0a84ff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(mid - 14, mid);
      ctx.lineTo(mid + 14, mid);
      ctx.moveTo(mid, mid - 14);
      ctx.lineTo(mid, mid + 14);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(mid, mid, 5, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    },
    []
  );

  const updateCornerFromPointer = useCallback(
    (clientX: number, clientY: number, cornerIdx: number) => {
      const img = imgRef.current;
      if (!img) return;
      const rect = img.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));

      setQuad((prev) => {
        const next = prev.map((p, idx) => (idx === cornerIdx ? { x: nx, y: ny } : p)) as Quad;
        requestAnimationFrame(() => drawLoupe(cornerIdx, next));
        return next;
      });
    },
    [drawLoupe]
  );

  useEffect(() => {
    if (activeCorner === null) return;
    const handlePointerMove = (e: PointerEvent) => {
      e.preventDefault();
      updateCornerFromPointer(e.clientX, e.clientY, activeCorner);
    };
    const handlePointerUp = () => {
      setActiveCorner(null);
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [activeCorner, updateCornerFromPointer]);

  const handleSave = async () => {
    if (!page || saving) return;
    setSaving(true);
    try {
      const sameQuad =
        quad.length === page.quad.length &&
        quad.every(
          (pt, idx) =>
            Math.abs(pt.x - page.quad[idx].x) < 1e-4 &&
            Math.abs(pt.y - page.quad[idx].y) < 1e-4
        );
      const sameFilter = filter === page.filter;
      const sameAdjustments =
        adjustments.brightness === page.adjustments.brightness &&
        adjustments.contrast === page.adjustments.contrast &&
        adjustments.sharpness === page.adjustments.sharpness;

      if (sameQuad && sameFilter && sameAdjustments && !applyToAllPages) {
        const delta = (((rotation - (page.rotation || 0)) % 360) + 360) % 360 as ScanRotation;
        if (delta === 0) {
          onClose();
          return;
        }
        const [rotatedFull, rotatedThumb] = await Promise.all([
          rotateImageBlobClockwise(page.processedBlob, delta, 0.9),
          rotateImageBlobClockwise(page.thumbBlob, delta, 0.75),
        ]);
        await onSave({
          quad,
          filter,
          rotation,
          adjustments,
          processedBlob: rotatedFull.blob,
          thumbBlob: rotatedThumb.blob,
          width: rotatedFull.width,
          height: rotatedFull.height,
          applyToAllPages: false,
        });
        onClose();
        return;
      }

      const fullRes = await processScanPage(page.originalBlob, {
        quad,
        filter,
        rotation,
        adjustments,
        resolution: 'large',
        jpegQuality: 0.9,
      });
      await onSave({
        quad,
        filter,
        rotation,
        adjustments,
        processedBlob: fullRes.processedBlob,
        thumbBlob: fullRes.thumbBlob,
        width: fullRes.width,
        height: fullRes.height,
        applyToAllPages,
      });
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể lưu chỉnh sửa trang');
    } finally {
      setSaving(false);
    }
  };

  if (!shouldRender || !page) return null;

  const hasCustomAdjustments =
    adjustments.brightness !== DEFAULT_SCAN_ADJUSTMENTS.brightness ||
    adjustments.contrast !== DEFAULT_SCAN_ADJUSTMENTS.contrast ||
    adjustments.sharpness !== DEFAULT_SCAN_ADJUSTMENTS.sharpness;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chỉnh sửa trang quét"
      className={cn(
        'fixed inset-0 z-modal flex flex-col bg-[#111113] text-[#f5f5f7] select-none will-change-[transform,opacity]',
        isExiting ? 'apple-modal-exit pointer-events-none' : 'apple-modal-enter'
      )}
    >
      {/* Top Bar */}
      <div className="h-[60px] px-4 sm:px-6 flex items-center justify-between border-b border-white/[0.08] bg-[#1c1c1e] shrink-0">
        <div className="flex items-center gap-3">
          <CloseButton
            forceDark
            onClick={() => !saving && onClose()}
            size="md"
            label="Đóng trình sửa"
          />
          <h2 className="text-[16px] font-bold tracking-[-0.02em] text-white">
            Chỉnh sửa trang
          </h2>
          {rendering && (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-[#a1a1a6] font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-[#0a84ff] animate-pulse" />
              Đang xử lý...
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRotate90}
            className="h-9 px-3.5 rounded-full bg-[#2c2c2e] hover:bg-[#3a3a3c] active:scale-95 text-white text-[13px] font-semibold flex items-center gap-1.5 transition-[background-color,transform] duration-hover ease-spring cursor-pointer"
            title="Xoay 90° (Phím R)"
          >
            <SFRotateRight size={15} />
            <span className="hidden sm:inline">Xoay 90°</span>
          </button>

          {mode === 'crop' && (
            <button
              type="button"
              onClick={() => setQuad(FULL_FRAME_QUAD)}
              className="h-9 px-3.5 rounded-full bg-[#2c2c2e] hover:bg-[#3a3a3c] active:scale-95 text-white text-[13px] font-semibold transition-[background-color,transform] duration-hover ease-spring cursor-pointer"
            >
              Đặt lại góc
            </button>
          )}

          {mode === 'adjust' && hasCustomAdjustments && (
            <button
              type="button"
              onClick={() => setAdjustments({ ...DEFAULT_SCAN_ADJUSTMENTS })}
              className="h-9 px-3.5 rounded-full bg-[#2c2c2e] hover:bg-[#3a3a3c] active:scale-95 text-white text-[13px] font-semibold transition-[background-color,transform] duration-hover ease-spring cursor-pointer"
            >
              Đặt lại
            </button>
          )}

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="h-9 px-4 rounded-full bg-[#0a84ff] hover:bg-[#0071e3] active:scale-95 disabled:opacity-50 text-white text-[13.5px] font-semibold flex items-center gap-1.5 transition-[background-color,transform,opacity] duration-hover ease-spring cursor-pointer"
          >
            <SFCheckmark size={14} />
            <span>{saving ? 'Đang lưu...' : 'Lưu'}</span>
          </button>
        </div>
      </div>

      {/* Main Viewport Stage */}
      <div
        ref={stageRef}
        className="relative flex-1 min-h-0 flex items-center justify-center p-4 sm:p-6 overflow-hidden"
      >
        {/* Crop Stage (toggled via CSS so WebGL2 canvas stays alive across mode switches) */}
        <div
          className={cn(
            'relative inline-flex items-center justify-center max-w-full max-h-full',
            mode !== 'crop' && 'hidden'
          )}
        >
          {originalUrl && (
            <img
              ref={imgRef}
              src={originalUrl}
              alt="Ảnh gốc để cắt góc"
              draggable={false}
              className="max-w-full max-h-[calc(100vh-270px)] object-contain rounded-[10px] block"
            />
          )}

          {/* SVG Quad Overlay */}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
          >
            <polygon
              points={quad.map((p) => `${p.x * 100},${p.y * 100}`).join(' ')}
              fill="rgba(10, 132, 255, 0.14)"
              stroke="#0a84ff"
              strokeWidth="0.65"
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          {/* 4 Corner Drag Handles (44x44px touch hit target) */}
          {quad.map((pt, idx) => (
            <button
              key={idx}
              type="button"
              aria-label={HANDLE_LABELS[idx]}
              onPointerDown={(e) => {
                e.preventDefault();
                setActiveCorner(idx);
                updateCornerFromPointer(e.clientX, e.clientY, idx);
              }}
              style={{
                left: `${pt.x * 100}%`,
                top: `${pt.y * 100}%`,
              }}
              className="absolute -translate-x-1/2 -translate-y-1/2 w-[44px] h-[44px] flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
            >
              <span
                className={cn(
                  'w-6 h-6 rounded-full border-[3px] border-white bg-[#0a84ff] shadow-lg transition-transform duration-150',
                  activeCorner === idx && 'scale-125'
                )}
              />
            </button>
          ))}

          {/* Floating 2.5x Magnifier Loupe */}
          {activeCorner !== null && (
            <div
              className={cn(
                'absolute top-3 z-20 w-[124px] h-[124px] rounded-full overflow-hidden border-[3px] border-white shadow-2xl pointer-events-none bg-black',
                quad[activeCorner].x < 0.5 ? 'right-3' : 'left-3'
              )}
            >
              <canvas ref={loupeCanvasRef} width={124} height={124} className="w-full h-full block" />
            </div>
          )}
        </div>

        {/* Persistent WebGL2 GPU Preview Stage (never unmounts on mode switches) */}
        <div
          className={cn(
            'relative flex items-center justify-center max-w-full max-h-full',
            mode === 'crop' && 'hidden'
          )}
        >
          <canvas
            ref={gpuCanvasRef}
            aria-label="Xem trước trang sau xử lý GPU"
            style={{ aspectRatio: `${gpuDims.w} / ${gpuDims.h}` }}
            className={cn(
              'max-w-full max-h-[calc(100vh-270px)] w-auto h-auto object-contain rounded-[10px] shadow-2xl bg-white dark:bg-white',
              !gpuReady && 'hidden'
            )}
          />
          {!gpuReady && previewUrl && (
            <img
              src={previewUrl}
              alt="Xem trước trang sau xử lý"
              draggable={false}
              className="max-w-full max-h-[calc(100vh-270px)] object-contain rounded-[10px] shadow-2xl bg-white dark:bg-white"
            />
          )}
        </div>
      </div>

      {/* Bottom Control Panel */}
      <div className="bg-[#1c1c1e] border-t border-white/[0.08] px-4 sm:px-6 pt-3.5 pb-[max(1rem,env(safe-area-inset-bottom,0px))] shrink-0 space-y-3.5">
        {/* Mode Switch Tabs + Apply To All */}
        <div className="flex flex-wrap items-center justify-between gap-3 max-w-3xl mx-auto">
          <SegmentedNavigation
            label="Chế độ chỉnh sửa trang"
            activeId={mode}
            forceDark
            onChange={(id) => setMode(id as 'crop' | 'filter' | 'adjust')}
            items={[
              { id: 'crop', label: 'Cắt góc', icon: <SFCrop size={14} /> },
              { id: 'filter', label: 'Bộ lọc', icon: <SFSparkles size={14} /> },
              { id: 'adjust', label: 'Tinh chỉnh', icon: <SFSliderHorizontal3 size={14} /> },
            ]}
          />

          {pageCount > 1 && (
            <div className="flex items-center gap-2.5 text-[13px] font-medium text-[#e5e5ea]">
              <span>Áp dụng cho tất cả trang ({pageCount})</span>
              <button
                type="button"
                role="switch"
                aria-checked={applyToAllPages}
                aria-label={`Áp dụng cho tất cả trang (${pageCount})`}
                onClick={() => setApplyToAllPages((v) => !v)}
                className={cn(
                  'relative inline-flex h-[24px] w-[42px] shrink-0 items-center rounded-full p-[2px] transition-colors duration-200 ease-spring cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff]',
                  applyToAllPages ? 'bg-[#34c759]' : 'bg-[#3a3a3c]'
                )}
              >
                <span
                  className={cn(
                    'block h-[20px] w-[20px] rounded-full bg-white dark:bg-white shadow-sm transform-gpu transition-transform duration-200 ease-spring',
                    applyToAllPages ? 'translate-x-[18px]' : 'translate-x-0'
                  )}
                />
              </button>
            </div>
          )}
        </div>

        {/* Mode Content */}
        {mode === 'filter' && (
          <div className="flex items-center justify-start sm:justify-center gap-2.5 overflow-x-auto pb-1 scrollbar-none max-w-3xl mx-auto">
            {SCAN_FILTERS.map((f) => {
              const active = filter === f.id;
              const thumbUrl = filterThumbs[f.id];
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  className={cn(
                    'shrink-0 w-[84px] rounded-[12px] p-1.5 border transition-colors duration-150 cursor-pointer text-center',
                    active
                      ? 'border-[#0a84ff] bg-[#0a84ff]/15'
                      : 'border-white/10 bg-[#2c2c2e] hover:border-white/25'
                  )}
                >
                  <div className="aspect-[3/4] w-full rounded-[8px] overflow-hidden bg-[#111113] mb-1.5">
                    {thumbUrl ? (
                      <img src={thumbUrl} alt={f.label} className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full bg-[#3a3a3c]" />
                    )}
                  </div>
                  <span className="block text-[11px] font-semibold text-white truncate">
                    {f.label}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {mode === 'adjust' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-3xl mx-auto py-1">
            <div>
              <div className="flex justify-between text-[12px] font-semibold mb-1.5">
                <span className="text-[#d1d1d6]">Độ sáng</span>
                <span className="tabular-nums text-[#0a84ff]">
                  {adjustments.brightness > 0 ? `+${adjustments.brightness}` : adjustments.brightness}
                </span>
              </div>
              <input
                type="range"
                min={-30}
                max={30}
                value={adjustments.brightness}
                onChange={(e) =>
                  setAdjustments((prev) => ({ ...prev, brightness: Number(e.target.value) }))
                }
                className="w-full accent-[#0a84ff] cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-[12px] font-semibold mb-1.5">
                <span className="text-[#d1d1d6]">Độ tương phản</span>
                <span className="tabular-nums text-[#0a84ff]">
                  {adjustments.contrast > 0 ? `+${adjustments.contrast}` : adjustments.contrast}
                </span>
              </div>
              <input
                type="range"
                min={-30}
                max={30}
                value={adjustments.contrast}
                onChange={(e) =>
                  setAdjustments((prev) => ({ ...prev, contrast: Number(e.target.value) }))
                }
                className="w-full accent-[#0a84ff] cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-[12px] font-semibold mb-1.5">
                <span className="text-[#d1d1d6]">Độ sắc nét</span>
                <span className="tabular-nums text-[#0a84ff]">{adjustments.sharpness}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={adjustments.sharpness}
                onChange={(e) =>
                  setAdjustments((prev) => ({ ...prev, sharpness: Number(e.target.value) }))
                }
                className="w-full accent-[#0a84ff] cursor-pointer"
              />
            </div>
          </div>
        )}

        {mode === 'crop' && (
          <p className="text-center text-[12.5px] text-[#98989f] max-w-2xl mx-auto py-1">
            Kéo 4 chấm tròn xanh về đúng 4 góc trang giấy. Kính lúp 2.5x sẽ tự động hiện khi bạn kéo để căn chính xác từng milimét.
          </p>
        )}
      </div>
    </div>,
    document.body
  );
};
