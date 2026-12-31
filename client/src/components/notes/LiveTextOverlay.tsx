import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import { SFArrowUpRight, SFDocumentOnDocument, SFSquareOnSquare } from '@/components/ui/AppleIcon';
import { useAnimatedPresence } from '@/hooks/useAnimatedPresence';
import { motionTokens } from '@/lib/motion';
import { extractSmartChipsFromText, extractOcrSmartChips, type SmartOcrChip } from '@/services/smartChips';
import {
  extractTabularTextFromLines,
  getCachedLiveTextSync,
  isAbortError,
  mergeOcrGapFill,
  recognizeImageLiveText,
  recognizeImageLiveTextWithAi,
  type LiveTextEngine,
  type LiveTextResult,
} from '@/services/liveTextService';

export interface LiveTextStatus {
  state: 'idle' | 'scanning' | 'refining' | 'ready' | 'empty' | 'error';
  fullText: string;
  lineCount: number;
  tabularText?: string;
  engine?: LiveTextEngine;
  latencyMs?: number;
  smartChips?: SmartOcrChip[];
  error?: string;
  qualityNotice?: string;
}

export interface LiveTextOverlayProps {
  imageId: string;
  imageUrl: string;
  enabled: boolean; // true = selectable text layer active; false = pointer-events-none (for pan/zoom)
  highlightAll?: boolean; // true = Zalo-style spotlight overlay illuminating all detected text blocks
  imageRef?: React.RefObject<HTMLImageElement | null>;
  retryToken?: number;
  aiRequest?: { imageId: string; imageUrl: string; mode: 'text' | 'image'; token: number };
  onStatusChange?: (status: LiveTextStatus) => void;
  onInsertText?: (text: string) => void;
}

interface RenderedImageRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

function computeRenderedImageRect(
  img: HTMLImageElement | null,
  fallbackContainer: HTMLElement | null
): RenderedImageRect {
  if (img) {
    // Use strictly unscaled layout dimensions (immune to ancestor CSS entrance scale/translate animations)
    const boxW = img.clientWidth;
    const boxH = img.clientHeight;

    if (boxW > 0 && boxH > 0) {
      const natW = img.naturalWidth;
      const natH = img.naturalHeight;
      const baseLeft = img.offsetLeft || 0;
      const baseTop = img.offsetTop || 0;

      if (natW > 0 && natH > 0) {
        // Exact painted bitmap rect inside <img> (zero object-contain letterbox drift)
        const fitScale = Math.min(boxW / natW, boxH / natH);
        const renderedW = natW * fitScale;
        const renderedH = natH * fitScale;
        const padX = (boxW - renderedW) / 2;
        const padY = (boxH - renderedH) / 2;
        return {
          left: baseLeft + padX,
          top: baseTop + padY,
          width: renderedW,
          height: renderedH,
        };
      }

      return { left: baseLeft, top: baseTop, width: boxW, height: boxH };
    }
  }

  if (fallbackContainer) {
    return {
      left: 0,
      top: 0,
      width: fallbackContainer.clientWidth,
      height: fallbackContainer.clientHeight,
    };
  }

  return { left: 0, top: 0, width: 0, height: 0 };
}

const LIVE_TEXT_FONT_FAMILY =
  '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif';

let measureCtx: CanvasRenderingContext2D | null = null;

function measureTextWidth(text: string, fontSizePx: number): number {
  if (!text) return 0;
  if (typeof document === 'undefined') return text.length * fontSizePx * 0.55;
  if (!measureCtx) {
    const canvas = document.createElement('canvas');
    measureCtx = canvas.getContext('2d');
  }
  if (!measureCtx) return text.length * fontSizePx * 0.55;
  measureCtx.font = `400 ${fontSizePx}px ${LIVE_TEXT_FONT_FAMILY}`;
  return measureCtx.measureText(text).width;
}

function clampScaleX(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  return Math.min(2.5, Math.max(0.35, scale));
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback to execCommand below
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

interface SelectionPillState {
  text: string;
  left: number;
  top: number;
  placement: 'above' | 'below';
}

function statusFromLiveTextResult(res: LiveTextResult): LiveTextStatus {
  const hasText = res.lines.length > 0 || res.fullText.trim().length > 0;
  const weakWords = res.lines.flatMap(line=>line.words).filter(word=>
    typeof word.confidence==='number' && word.confidence<75).length;
  const qualityNotice = (res.possibleMissingBands??0)>0
    ? 'Có vùng giống chữ chưa đọc đủ. Hãy đối chiếu ảnh gốc, nhất là chữ viết tay, chữ mờ và số liệu.'
    : (res.possibleConflictingWords??0)>0 || weakWords>0 ? 'Có từ OCR chưa chắc chắn hoặc có cách đọc khác nhau. Hãy kiểm tra ảnh gốc trước khi sao chép hoặc dùng số liệu.' : undefined;
  return {
    state: res.qualityIncomplete ? 'error' : hasText ? 'ready' : 'empty',
    ...(res.qualityIncomplete ? { error: 'Chưa quét hết vùng chữ mờ; đang giữ văn bản đã nhận diện. Thử lại để đọc bổ sung.' } : {}),
    fullText: res.fullText,
    qualityNotice,
    lineCount: res.lines.length,
    tabularText: hasText ? extractTabularTextFromLines(res.lines) || res.fullText : '',
    engine: res.engine,
    latencyMs: res.latencyMs,
    smartChips: hasText ? extractOcrSmartChips(res.fullText, res.lines) : [],
  };
}

const LIVE_TEXT_SCOPED_STYLES = `
.fm-live-text-layer {
  user-select: text;
  -webkit-user-select: text;
  font-family: ${LIVE_TEXT_FONT_FAMILY};
}

.fm-live-text-layer ::selection {
  background: rgba(10, 132, 255, 0.42);
  color: transparent;
}

.fm-live-text-layer ::-moz-selection {
  background: rgba(10, 132, 255, 0.42);
  color: transparent;
}

.fm-live-text-line {
  box-sizing: border-box;
  border-radius: 4px;
}

.fm-live-text-line::before {
  content: '';
  position: absolute;
  inset: -1px -2px;
  border-radius: 4px;
  background-color: rgba(10, 132, 255, 0.14);
  border: 1px solid rgba(10, 132, 255, 0.36);
  opacity: 0;
  pointer-events: none;
  transition: opacity ${motionTokens.duration.micro}ms ${motionTokens.easing.smooth}, background-color ${motionTokens.duration.micro}ms ${motionTokens.easing.smooth}, border-color ${motionTokens.duration.micro}ms ${motionTokens.easing.smooth};
}

.fm-live-text-layer[data-interactive="true"][data-highlight-all="true"] .fm-live-text-line::before {
  opacity: 1;
}

.fm-live-text-layer[data-interactive="true"] .fm-live-text-line:hover::before {
  background-color: rgba(10, 132, 255, 0.22);
  border-color: rgba(10, 132, 255, 0.58);
  opacity: 1;
}

.fm-live-text-layer[data-interactive="true"] .fm-live-text-line[data-copied="true"]::before {
  background-color: rgba(48, 209, 88, 0.26);
  border-color: rgba(48, 209, 88, 0.6);
  opacity: 1;
}

@keyframes fmLiveTextScanSweep {
  0% { transform: translate3d(-100%, 0, 0); }
  100% { transform: translate3d(200%, 0, 0); }
}

.fm-live-text-scan-bar {
  animation: fmLiveTextScanSweep 1.35s ${motionTokens.easing.fluid} infinite;
}
`;

const SPOTLIGHT_MIN_PAD_X = 1.5;
const SPOTLIGHT_MAX_PAD_X = 2.5;
const SPOTLIGHT_MIN_PAD_Y = 1;
const SPOTLIGHT_MAX_PAD_Y = 1.8;

export const LiveTextOverlay: React.FC<LiveTextOverlayProps> = ({
  imageId,
  imageUrl,
  enabled,
  highlightAll = false,
  imageRef,
  retryToken = 0,
  aiRequest,
  onStatusChange,
  onInsertText,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  const lastDblClickAtRef = useRef(0);
  const copiedFlashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 0ms Instant Hydration from synchronous memory cache (zero "Đang đọc..." flash)
  const [result, setResult] = useState<LiveTextResult | null>(() =>
    imageUrl && retryToken === 0 ? getCachedLiveTextSync(imageId, imageUrl) : null
  );
  const latestResultRef = useRef(result);
  latestResultRef.current = result;
  const lastAiTokenRef = useRef<number | null>(null);
  const [status, setStatus] = useState<LiveTextStatus>(() => {
    if (!imageUrl) return { state: 'idle', fullText: '', lineCount: 0 };
    const cached = retryToken === 0 ? getCachedLiveTextSync(imageId, imageUrl) : null;
    if (cached) return statusFromLiveTextResult(cached);
    return { state: 'scanning', fullText: '', lineCount: 0 };
  });
  const [selectionPill, setSelectionPill] = useState<SelectionPillState | null>(null);
  const lastSelectionPillRef = useRef<SelectionPillState | null>(null);
  useEffect(() => {
    if (selectionPill) {
      lastSelectionPillRef.current = selectionPill;
    }
  }, [selectionPill]);
  const [copiedLineKey, setCopiedLineKey] = useState<string | null>(null);
  const [imageRect, setImageRect] = useState<RenderedImageRect>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
  });

  const emitStatus = useCallback((next: LiveTextStatus) => {
    setStatus(next);
    onStatusChangeRef.current?.(next);
  }, []);

  useEffect(() => {
    return () => {
      if (copiedFlashTimerRef.current) {
        clearTimeout(copiedFlashTimerRef.current);
      }
    };
  }, []);

  // Observe exact painted <img> pixel bounds (pre-transform, accounting for any object-contain letterboxing)
  useEffect(() => {
    const container = containerRef.current;
    const img =
      imageRef?.current ||
      (container?.parentElement?.querySelector('img') as HTMLImageElement | null) ||
      null;

    const updateRect = () => {
      const next = computeRenderedImageRect(img, container);
      setImageRect((prev) =>
        Math.abs(prev.left - next.left) < 0.25 &&
        Math.abs(prev.top - next.top) < 0.25 &&
        Math.abs(prev.width - next.width) < 0.25 &&
        Math.abs(prev.height - next.height) < 0.25
          ? prev
          : next
      );
    };

    let rectRafId: number | null = null;
    const scheduleUpdateRect = () => {
      if (rectRafId !== null) return;
      rectRafId = window.requestAnimationFrame(() => {
        rectRafId = null;
        updateRect();
      });
    };

    updateRect();

    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleUpdateRect) : null;
    if (observer) {
      if (img) observer.observe(img);
      if (container) observer.observe(container);
    }
    const stageEl = container?.parentElement?.parentElement || container?.parentElement || null;
    if (img) {
      img.addEventListener('load', scheduleUpdateRect);
    }
    if (stageEl) {
      stageEl.addEventListener('animationend', scheduleUpdateRect);
    }
    window.addEventListener('resize', scheduleUpdateRect, { passive: true });

    return () => {
      if (rectRafId !== null) window.cancelAnimationFrame(rectRafId);
      observer?.disconnect();
      if (img) img.removeEventListener('load', scheduleUpdateRect);
      if (stageEl) stageEl.removeEventListener('animationend', scheduleUpdateRect);
      window.removeEventListener('resize', scheduleUpdateRect);
    };
  }, [imageRef, imageUrl]);

  // Run Live Text OCR silently in the background whenever imageId, imageUrl, or retryToken changes
  useEffect(() => {
    setSelectionPill(null);
    setCopiedLineKey(null);

    if (!imageUrl) {
      setResult(null);
      emitStatus({ state: 'idle', fullText: '', lineCount: 0 });
      return;
    }

    const controller = new AbortController();
    const syncCached = retryToken === 0 ? getCachedLiveTextSync(imageId, imageUrl) : null;
    let latestResult: LiveTextResult | null = syncCached;

    if (syncCached) {
      // 0ms instant hydration - zero "Đang đọc..." flash
      setResult(syncCached);
      emitStatus(statusFromLiveTextResult(syncCached));
      if (syncCached.refined && (syncCached.engine !== 'gemini' || syncCached.bboxCalibrated)) {
        return () => {
          controller.abort();
        };
      }
    } else {
      setResult(null);
      emitStatus({ state: 'scanning', fullText: '', lineCount: 0 });
    }

    void recognizeImageLiveText(imageId, imageUrl, {
      signal: controller.signal,
      forceRefresh: retryToken > 0,
      onRawResult: (raw) => {
        if (controller.signal.aborted) return;
        latestResult = raw;
        setResult(raw);
        emitStatus(statusFromLiveTextResult(raw));
      },
      onRefiningStart: () => {
        if (controller.signal.aborted || !latestResult || latestResult.lines.length === 0) return;
        emitStatus({
          state: 'refining',
          fullText: latestResult.fullText,
          lineCount: latestResult.lines.length,
        });
      },
      onRefinedResult: (refined) => {
        if (controller.signal.aborted) return;
        latestResult = refined;
        setResult(refined);
        emitStatus(statusFromLiveTextResult(refined));
      },
      onRefiningEnd: () => {
        if (controller.signal.aborted || !latestResult) return;
        emitStatus(statusFromLiveTextResult(latestResult));
      },
    }).catch((err: unknown) => {
      if (controller.signal.aborted || isAbortError(err)) return;
      // Preserve available text, but make an incomplete/failed final pass
      // visible instead of leaving the UI indefinitely in "Đang bổ sung".
      if (latestResult) {
        emitStatus({ ...statusFromLiveTextResult(latestResult), state: 'error',
          error: 'Chưa hoàn tất lượt quét bổ sung; đang giữ văn bản đã nhận diện.' });
        return;
      }
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Không thể nhận diện văn bản trên ảnh.';
      emitStatus({
        state: 'error',
        fullText: '',
        lineCount: 0,
        error: message,
      });
    });

    return () => {
      controller.abort();
    };
  }, [imageId, imageUrl, retryToken, emitStatus]);

  // One explicit request for this exact image. Abort on image switch/retry
  // or closing the dialog; never trigger on background scans/cache hydration.
  useEffect(() => {
    if (!aiRequest || aiRequest.imageId !== imageId || aiRequest.imageUrl !== imageUrl ||
      lastAiTokenRef.current === aiRequest.token) return;
    lastAiTokenRef.current = aiRequest.token;
    const controller = new AbortController();
    const prior = latestResultRef.current;
    emitStatus({ state: prior?.lines.length ? 'refining' : 'scanning',
      fullText: prior?.fullText ?? '', lineCount: prior?.lines.length ?? 0 });
    void recognizeImageLiveTextWithAi(imageId, imageUrl, aiRequest.mode, controller.signal).then(next => {
      if (controller.signal.aborted) return;
      if (!next) throw new Error('AI chưa trả kết quả đầy đủ, giữ nguyên văn bản trên máy.');
      // The displayed local preview can be partial and therefore absent
      // from cache. Explicit AI gap-fill must still preserve its words.
      const lines=aiRequest.mode==='image'&&prior?.lines.length
        ? mergeOcrGapFill(prior.lines,next.lines):next.lines;
      const combined={...next,lines,fullText:lines.map(line=>line.text).join('\n')};
      setResult(combined);
      emitStatus(statusFromLiveTextResult(combined));
    }).catch(error => {
      if (controller.signal.aborted || isAbortError(error)) return;
      toast.error(error instanceof Error ? error.message : 'Không thể nhận diện bằng AI.');
      if (prior) emitStatus(statusFromLiveTextResult(prior));
      else emitStatus({ state: 'error', fullText: '', lineCount: 0,
        error: error instanceof Error ? error.message : 'Không thể nhận diện bằng AI.' });
    });
    return () => controller.abort();
  }, [aiRequest, imageId, imageUrl, retryToken, emitStatus]);

  // Keyboard shortcut: Ctrl+Shift+C / Cmd+Shift+C copies fullText
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'c') {
        const text = status.fullText.trim();
        if (!text) return;
        e.preventDefault();
        e.stopPropagation();
        void copyTextToClipboard(text).then((ok) => {
          if (ok) {
            toast.success('Đã sao chép toàn bộ chữ từ ảnh', { id: 'live-text-copy' });
          } else {
            toast.error('Không thể sao chép văn bản.');
          }
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [status.fullText]);

  const renderedLines = useMemo(() => {
    if (!result || result.lines.length === 0 || result.hasAccurateBBoxes === false) return [];
    const widthPx = imageRect.width;
    const heightPx = imageRect.height;
    if (widthPx <= 0 || heightPx <= 0) return [];

    const items = result.lines.map((line, lineIdx) => {
      const lineLeftPct = line.bbox.x0 * 100;
      const lineTopPct = line.bbox.y0 * 100;
      const lineWidthNorm = Math.max(0.002, line.bbox.x1 - line.bbox.x0);
      const lineHeightNorm = Math.max(0.002, line.bbox.y1 - line.bbox.y0);
      const lineWidthPct = lineWidthNorm * 100;
      const lineHeightPct = lineHeightNorm * 100;

      const lineLeftPx = line.bbox.x0 * widthPx;
      const lineTopPx = line.bbox.y0 * heightPx;
      const lineTargetPx = lineWidthNorm * widthPx;
      const lineHeightPx = lineHeightNorm * heightPx;
      const lineRightPx = lineLeftPx + lineTargetPx;
      const lineBottomPx = lineTopPx + lineHeightPx;

      // Continuous single-element line sizing for smooth, unbroken Zalo-grade drag selection
      const fontSizePx = Math.max(6, lineHeightPx * 0.9);
      const lineMeasuredPx = measureTextWidth(line.text, fontSizePx);
      const lineScaleX =
        lineTargetPx > 0 && lineMeasuredPx > 0
          ? clampScaleX(lineTargetPx / lineMeasuredPx)
          : 1;

      const padX = Math.max(SPOTLIGHT_MIN_PAD_X, Math.min(SPOTLIGHT_MAX_PAD_X, lineHeightPx * 0.28));
      const padY = Math.max(SPOTLIGHT_MIN_PAD_Y, Math.min(SPOTLIGHT_MAX_PAD_Y, lineHeightPx * 0.16));
      const cutoutX = Math.max(0.5, Math.min(widthPx - 2, lineLeftPx - padX));
      const cutoutY = Math.max(0.5, Math.min(heightPx - 2, lineTopPx - padY));
      const cutoutW = Math.max(2, Math.min(widthPx - cutoutX - 0.5, lineTargetPx + padX * 2));
      const cutoutH = Math.max(2, Math.min(heightPx - cutoutY - 0.5, lineHeightPx + padY * 2));
      const cutoutRadius = Math.max(4, Math.min(6, cutoutH * 0.24));

      // Magnetic per-word CTC-aligned spans when multi-word CTC boxes are available
      const alignedWords =
        line.words && line.words.length > 1
          ? line.words.map((word, wordIdx) => {
              const wordLeftRel = Math.max(0, (word.bbox.x0 - line.bbox.x0) / lineWidthNorm);
              const wordWidthNorm = Math.max(0.001, word.bbox.x1 - word.bbox.x0);
              const wordWidthRel = Math.min(1 - wordLeftRel, wordWidthNorm / lineWidthNorm);
              const wordTargetPx = wordWidthNorm * widthPx;
              const isLastWord = wordIdx === line.words.length - 1;
              const displayWord = isLastWord ? word.text : `${word.text} `;
              const measuredWordPx = measureTextWidth(word.text, fontSizePx);
              const wordScaleX =
                wordTargetPx > 0 && measuredWordPx > 0
                  ? clampScaleX(wordTargetPx / measuredWordPx)
                  : lineScaleX;
              return {
                key: `w-${lineIdx}-${wordIdx}`,
                text: displayWord,
                leftPct: wordLeftRel * 100,
                widthPct: wordWidthRel * 100,
                scaleX: wordScaleX,
              };
            })
          : null;

      return {
        key: `line-${lineIdx}`,
        text: line.text,
        leftPct: lineLeftPct,
        topPct: lineTopPct,
        widthPct: lineWidthPct,
        heightPct: lineHeightPct,
        rawLeftPx: lineLeftPx,
        rawTopPx: lineTopPx,
        rawRightPx: lineRightPx,
        rawBottomPx: lineBottomPx,
        cutoutX,
        cutoutY,
        cutoutW,
        cutoutH,
        cutoutRadius,
        fontSizePx,
        lineScaleX,
        alignedWords,
      };
    });

    // Resolve 2D collisions between spotlight cutout pills by trimming ONLY their outer padding,
    // NEVER cutting into the underlying text bounding box itself.
    const resolved = items.map((it) => ({ ...it }));
    const V_GAP = 1.5;
    const H_GAP = 2;
    for (let i = 0; i < resolved.length; i++) {
      for (let j = i + 1; j < resolved.length; j++) {
        const a = resolved[i];
        const b = resolved[j];
        const ax1 = a.cutoutX + a.cutoutW;
        const ay1 = a.cutoutY + a.cutoutH;
        const bx1 = b.cutoutX + b.cutoutW;
        const by1 = b.cutoutY + b.cutoutH;

        const overlapX = Math.min(ax1, bx1) - Math.max(a.cutoutX, b.cutoutX);
        const overlapY = Math.min(ay1, by1) - Math.max(a.cutoutY, b.cutoutY);
        if (overlapX <= 0 || overlapY <= 0) continue;

        const minH = Math.max(1, Math.min(a.cutoutH, b.cutoutH));
        const sameRow = overlapY / minH >= 0.45;

        if (sameRow) {
          const left = a.cutoutX <= b.cutoutX ? a : b;
          const right = left === a ? b : a;
          const leftEnd = left.cutoutX + left.cutoutW;
          const rightEnd = right.cutoutX + right.cutoutW;
          const midX = (leftEnd + right.cutoutX) / 2;
          const clampedLeftEnd = Math.max(left.rawRightPx, Math.min(leftEnd, midX - H_GAP / 2));
          const clampedRightStart = Math.min(right.rawLeftPx, Math.max(right.cutoutX, midX + H_GAP / 2));
          left.cutoutW = Math.max(left.rawRightPx - left.cutoutX, clampedLeftEnd - left.cutoutX);
          right.cutoutX = clampedRightStart;
          right.cutoutW = Math.max(right.rawRightPx - clampedRightStart, rightEnd - clampedRightStart);
        } else {
          const top = a.cutoutY <= b.cutoutY ? a : b;
          const bottom = top === a ? b : a;
          const topEnd = top.cutoutY + top.cutoutH;
          const bottomEnd = bottom.cutoutY + bottom.cutoutH;
          const midY = (topEnd + bottom.cutoutY) / 2;
          const clampedTopEnd = Math.max(top.rawBottomPx, Math.min(topEnd, midY - V_GAP / 2));
          const clampedBottomStart = Math.min(bottom.rawTopPx, Math.max(bottom.cutoutY, midY + V_GAP / 2));
          top.cutoutH = Math.max(top.rawBottomPx - top.cutoutY, clampedTopEnd - top.cutoutY);
          bottom.cutoutY = clampedBottomStart;
          bottom.cutoutH = Math.max(bottom.rawBottomPx - clampedBottomStart, bottomEnd - clampedBottomStart);
          top.cutoutRadius = Math.max(2.5, Math.min(top.cutoutRadius, top.cutoutH * 0.28));
          bottom.cutoutRadius = Math.max(2.5, Math.min(bottom.cutoutRadius, bottom.cutoutH * 0.28));
        }
      }
    }
    return resolved;
  }, [result, imageRect.width, imageRect.height]);

  const hasText = renderedLines.length > 0;
  const isInteractive = enabled && hasText;
  const isSelectionPillOpen = isInteractive && Boolean(selectionPill);
  const selectionPillPresence = useAnimatedPresence(isSelectionPillOpen, motionTokens.duration.exit);

  // Detect drag-to-select inside .fm-live-text-layer and position Floating Copy Pill
  const updateSelectionPill = useCallback(() => {
    if (!isInteractive || !containerRef.current) {
      setSelectionPill(null);
      return;
    }
    // Suppress pill immediately after a double-click instant cell copy
    if (Date.now() - lastDblClickAtRef.current < 260) {
      setSelectionPill(null);
      return;
    }

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      setSelectionPill(null);
      return;
    }

    const range = sel.getRangeAt(0);
    const container = containerRef.current;
    const isInside =
      container.contains(range.commonAncestorContainer) ||
      (sel.anchorNode !== null && container.contains(sel.anchorNode)) ||
      (sel.focusNode !== null && container.contains(sel.focusNode));

    if (!isInside) {
      setSelectionPill(null);
      return;
    }

    const selectedText = sel.toString().replace(/[ \t]+\n/g, '\n').trim();
    if (!selectedText) {
      setSelectionPill(null);
      return;
    }

    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setSelectionPill(null);
      return;
    }

    const viewportW = window.innerWidth;
    const clampedLeft = Math.max(72, Math.min(viewportW - 72, rect.left + rect.width / 2));
    const showBelow = rect.top < 76;
    const top = showBelow ? rect.bottom + 10 : rect.top - 10;

    setSelectionPill({
      text: selectedText,
      left: clampedLeft,
      top,
      placement: showBelow ? 'below' : 'above',
    });
  }, [isInteractive]);

  useEffect(() => {
    if (!isInteractive) {
      setSelectionPill(null);
      return;
    }

    let selectionRafId: number | null = null;
    const handlePointerUp = () => {
      // Wait a frame so browser finalizes selection range on mouseup/touchend
      if (selectionRafId !== null) window.cancelAnimationFrame(selectionRafId);
      selectionRafId = window.requestAnimationFrame(() => {
        selectionRafId = null;
        updateSelectionPill();
      });
    };

    const handleSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        setSelectionPill(null);
        return;
      }
      updateSelectionPill();
    };

    const handleViewportShift = () => {
      setSelectionPill(null);
    };

    document.addEventListener('mouseup', handlePointerUp);
    document.addEventListener('touchend', handlePointerUp);
    document.addEventListener('selectionchange', handleSelectionChange);
    window.addEventListener('wheel', handleViewportShift, { passive: true });
    window.addEventListener('resize', handleViewportShift);

    return () => {
      if (selectionRafId !== null) window.cancelAnimationFrame(selectionRafId);
      document.removeEventListener('mouseup', handlePointerUp);
      document.removeEventListener('touchend', handlePointerUp);
      document.removeEventListener('selectionchange', handleSelectionChange);
      window.removeEventListener('wheel', handleViewportShift);
      window.removeEventListener('resize', handleViewportShift);
    };
  }, [isInteractive, updateSelectionPill]);

  const handleCopySelectionPill = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (!selectionPill?.text) return;

      const textToCopy = selectionPill.text;
      void copyTextToClipboard(textToCopy).then((ok) => {
        if (ok) {
          toast.success('Đã sao chép văn bản', { id: 'live-text-copy' });
          window.getSelection()?.removeAllRanges();
          setSelectionPill(null);
        } else {
          toast.error('Không thể sao chép văn bản.');
        }
      });
    },
    [selectionPill]
  );

  const handleDoubleClickLine = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, lineKey: string, lineText: string) => {
      if (!isInteractive) return;
      e.preventDefault();
      e.stopPropagation();

      const cellText = lineText.trim();
      if (!cellText) return;

      lastDblClickAtRef.current = Date.now();
      window.getSelection()?.removeAllRanges();
      setSelectionPill(null);

      setCopiedLineKey(lineKey);
      if (copiedFlashTimerRef.current) clearTimeout(copiedFlashTimerRef.current);
      copiedFlashTimerRef.current = setTimeout(() => setCopiedLineKey(null), 320);

      void copyTextToClipboard(cellText).then((ok) => {
        if (ok) {
          const preview = cellText.length > 36 ? `${cellText.slice(0, 36)}…` : cellText;
          toast.success(`Đã sao chép: ${preview}`, { id: 'live-text-copy' });
        } else {
          toast.error('Không thể sao chép văn bản.');
        }
      });
    },
    [isInteractive]
  );

  return (
    <>
      <div
        ref={containerRef}
        aria-label="Live Text selectable overlay"
        data-live-text-state={status.state}
        data-interactive={isInteractive ? 'true' : 'false'}
        data-highlight-all={highlightAll ? 'true' : 'false'}
        onMouseDown={(e) => {
          if (isInteractive) e.stopPropagation();
        }}
        onClick={(e) => {
          if (isInteractive) e.stopPropagation();
        }}
        onDoubleClick={(e) => {
          if (isInteractive) e.stopPropagation();
        }}
        style={
          imageRect.width > 0 && imageRect.height > 0
            ? {
                left: `${imageRect.left}px`,
                top: `${imageRect.top}px`,
                width: `${imageRect.width}px`,
                height: `${imageRect.height}px`,
              }
            : undefined
        }
        className={
          isInteractive
            ? 'fm-live-text-layer absolute overflow-hidden pointer-events-auto cursor-text z-10'
            : 'fm-live-text-layer absolute overflow-hidden pointer-events-none select-none z-10'
        }
      >
        <style>{LIVE_TEXT_SCOPED_STYLES}</style>

        {/* Subtle Apple Intelligence top shimmer ONLY while an uncached image is actively scanning */}
        {enabled && status.state === 'scanning' && imageRect.width > 0 && imageRect.height > 0 && (
          <div
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-[2.5px] overflow-hidden pointer-events-none select-none z-20"
          >
            <div className="fm-live-text-scan-bar h-full w-1/2 bg-gradient-to-r from-transparent via-[#0A84FF] to-transparent opacity-90" />
          </div>
        )}

        {/* Transparent selectable text layer locked 1:1 to painted image pixels */}
        {hasText &&
          renderedLines.map((line) => (
            <div
              key={line.key}
              className="fm-live-text-line"
              data-copied={copiedLineKey === line.key ? 'true' : undefined}
              onDoubleClick={(e) => handleDoubleClickLine(e, line.key, line.text)}
              title={isInteractive ? 'Nhấp đúp để sao chép nhanh' : undefined}
              style={{
                position: 'absolute',
                left: `${line.leftPct}%`,
                top: `${line.topPct}%`,
                width: `${line.widthPct}%`,
                height: `${line.heightPct}%`,
                fontSize: `${line.fontSizePx}px`,
                lineHeight: 1,
                color: 'transparent',
                whiteSpace: 'pre',
                pointerEvents: isInteractive ? 'auto' : 'none',
              }}
            >
              {line.alignedWords ? (
                line.alignedWords.map((word) => (
                  <span
                    key={word.key}
                    style={{
                      position: 'absolute',
                      left: `${word.leftPct}%`,
                      top: 0,
                      height: '100%',
                      display: 'inline-block',
                      color: 'transparent',
                      whiteSpace: 'pre',
                      transformOrigin: 'left top',
                      transform: `scaleX(${word.scaleX})`,
                      lineHeight: 1,
                    }}
                  >
                    {word.text}
                  </span>
                ))
              ) : (
                <span
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    height: '100%',
                    display: 'inline-block',
                    color: 'transparent',
                    whiteSpace: 'pre',
                    transformOrigin: 'left top',
                    transform: `scaleX(${line.lineScaleX})`,
                    lineHeight: 1,
                  }}
                >
                  {line.text}
                </span>
              )}
            </div>
          ))}
      </div>

      {/* Floating Apple 2027 Solid-Surface Selection Pill (Copy + Insert + Contextual Smart Action) */}
      {selectionPillPresence.shouldRender &&
        typeof document !== 'undefined' &&
        (() => {
          const activePill = selectionPill ?? lastSelectionPillRef.current;
          if (!activePill) return null;
          const pillMotionClass = selectionPillPresence.isExiting
            ? activePill.placement === 'above'
              ? 'apple-popover-close-bc'
              : 'apple-popover-close-tc'
            : activePill.placement === 'above'
              ? 'apple-popover-bc'
              : 'apple-popover-tc';
          const smartChip = extractSmartChipsFromText(activePill.text, { unverifiedOcr: true }).find(chip =>
            chip.type !== 'phone' || status.smartChips?.some(verified => verified.type === 'phone' && verified.value === chip.value)) ?? null;
          const poSkuMatch = !smartChip ? activePill.text.match(/\b(?:PO|SKU)[-_ ]?[A-Z0-9]{3,}\b/i) : null;
          const smartLabel =
            smartChip?.type === 'url'
              ? 'Mở liên kết'
              : smartChip?.type === 'email'
                ? 'Gửi email'
                : smartChip?.type === 'phone'
                  ? 'Gọi số'
                  : smartChip?.type === 'store'
                    ? `Mã ${smartChip.value}`
                    : poSkuMatch
                      ? `Mã ${poSkuMatch[0].toUpperCase()}`
                      : null;
          const handleSmartAction = (e: React.MouseEvent<HTMLButtonElement>) => {
            e.preventDefault();
            e.stopPropagation();
            if (smartChip?.type === 'url') {
              try {
                const parsed = new URL(smartChip.value);
                if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
                  window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
                }
              } catch {
                // Ignore invalid URL
              }
            } else if (smartChip?.type === 'email') {
              window.open(`mailto:${encodeURIComponent(smartChip.value.trim())}`, '_self');
            } else if (smartChip?.type === 'phone') {
              const digits = smartChip.value.replace(/[^+\d]/g, '');
              if (digits) window.open(`tel:${digits}`, '_self');
            } else {
              const codeVal = smartChip?.value || poSkuMatch?.[0]?.toUpperCase() || '';
              if (codeVal) {
                void copyTextToClipboard(codeVal).then((ok) => {
                  if (ok) toast.success(`Đã sao chép: ${codeVal}`, { id: 'live-text-copy' });
                });
              }
            }
            window.getSelection()?.removeAllRanges();
            setSelectionPill(null);
          };
          return createPortal(
            <div
              role="toolbar"
              aria-label="Thao tác văn bản đã chọn"
              style={{
                position: 'fixed',
                left: `${activePill.left}px`,
                top: `${activePill.top}px`,
                transform:
                  activePill.placement === 'above'
                    ? 'translate(-50%, -100%)'
                    : 'translate(-50%, 0)',
              }}
              onMouseDown={(e) => {
                // Preserve browser text selection while clicking the floating pill
                e.preventDefault();
                e.stopPropagation();
              }}
              onClick={(e) => e.stopPropagation()}
              className={`z-live-text select-none ${selectionPillPresence.isExiting ? 'pointer-events-none' : 'pointer-events-auto'}`}
            >
              <div className={`${pillMotionClass} flex items-center p-0.5 bg-white text-[#1d1d1f] dark:bg-[#1c1c1e] dark:text-white rounded-full shadow-2xl text-[12px] font-medium tracking-[-0.01em] whitespace-nowrap`}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onClick={handleCopySelectionPill}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/12 active:scale-95 transition-[transform,opacity] duration-micro ease-spring cursor-pointer"
                >
                  <SFSquareOnSquare size={12.5} className="text-[#007AFF] dark:text-[#60A5FA] shrink-0" />
                  <span>Sao chép</span>
                  <span className="text-[10.5px] font-mono tabular-nums text-black/50 dark:text-white/55">
                    {activePill.text.length}
                  </span>
                </button>
                {onInsertText && (
                  <>
                    <span className="w-px h-3.5 bg-black/12 dark:bg-white/14 mx-0.5 shrink-0" />
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onInsertText(activePill.text);
                        window.getSelection()?.removeAllRanges();
                        setSelectionPill(null);
                      }}
                      className="flex items-center gap-1.5 px-2.5 py-1 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/12 active:scale-95 transition-[transform,opacity] duration-micro ease-spring cursor-pointer"
                    >
                      <SFDocumentOnDocument size={12} className="text-[#248A3D] dark:text-[#30D158] shrink-0" />
                      <span>Chèn ghi chú</span>
                    </button>
                  </>
                )}
                {smartLabel && (
                  <>
                    <span className="w-px h-3.5 bg-black/12 dark:bg-white/14 mx-0.5 shrink-0" />
                    <button
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={handleSmartAction}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[#007AFF] dark:text-[#60A5FA] hover:bg-black/[0.06] dark:hover:bg-white/12 active:scale-95 transition-[transform,opacity] duration-micro ease-spring cursor-pointer"
                    >
                      <SFArrowUpRight size={11.5} className="shrink-0" />
                      <span>{smartLabel}</span>
                    </button>
                  </>
                )}
              </div>
            </div>,
            document.body
          );
        })()}
    </>
  );
};
