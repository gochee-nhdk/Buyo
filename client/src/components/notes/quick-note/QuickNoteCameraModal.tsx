import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  SFCameraFill,
  SFArrowClockwise,
  SFCheckmark,
  SFExclamationmarkTriangleFill,
  SFXmark,
} from '@/components/ui/AppleIcon';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';

export interface QuickNoteCameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (file: File) => void;
}

export const QuickNoteCameraModal: React.FC<QuickNoteCameraModalProps> = ({
  isOpen,
  onClose,
  onCapture,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const closeCleanupTimerRef = useRef<number | null>(null);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const clearCloseCleanupTimer = useCallback(() => {
    if (closeCleanupTimerRef.current !== null) {
      window.clearTimeout(closeCleanupTimerRef.current);
      closeCleanupTimerRef.current = null;
    }
  }, []);

  const stopStream = useCallback(() => {
    const current = streamRef.current;
    streamRef.current = null;
    if (current) {
      current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopStream();
      setErrorMessage(null);
      setIsStarting(true);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setIsStarting(false);
        setErrorMessage('Trình duyệt không hỗ trợ chụp ảnh trực tiếp bằng camera.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: mode }, width: { ideal: 1600 }, height: { ideal: 1200 } },
          audio: false,
        });
        if (!isOpenRef.current) {
          stream.getTracks().forEach((track) => {
            try {
              track.stop();
            } catch {
              // Ignore track stop errors
            }
          });
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err) {
        if (!isOpenRef.current) return;
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setErrorMessage('Bạn chưa cấp quyền truy cập camera. Vui lòng bật quyền camera trong trình duyệt.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setErrorMessage('Không tìm thấy thiết bị camera khả dụng trên máy này.');
        } else {
          setErrorMessage('Không thể khởi động camera. Vui lòng thử lại hoặc chọn ảnh từ thiết bị.');
        }
      } finally {
        if (isOpenRef.current) {
          setIsStarting(false);
        }
      }
    },
    [stopStream]
  );

  // Guaranteed deterministic cleanup on unmount
  useEffect(() => {
    return () => {
      clearCloseCleanupTimer();
      stopStream();
    };
  }, [clearCloseCleanupTimer, stopStream]);

  useEffect(() => {
    if (!isOpen) {
      // Delay stream teardown until after AppleLiquidDialog exit transition (~200ms)
      // so the viewfinder fades and scales out smoothly instead of snapping black.
      clearCloseCleanupTimer();
      closeCleanupTimerRef.current = window.setTimeout(() => {
        closeCleanupTimerRef.current = null;
        stopStream();
        setCapturedDataUrl(null);
        setErrorMessage(null);
        setIsStarting(false);
      }, 210);
      return;
    }
    clearCloseCleanupTimer();
    if (!capturedDataUrl) {
      void startCamera(facingMode);
    }
  }, [isOpen, facingMode, capturedDataUrl, startCamera, stopStream, clearCloseCleanupTimer]);

  const handleShutter = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    stopStream();
    setCapturedDataUrl(dataUrl);
  };

  const handleRetake = () => {
    setCapturedDataUrl(null);
  };

  const handleConfirm = async () => {
    if (!capturedDataUrl) return;
    try {
      const res = await fetch(capturedDataUrl);
      const blob = await res.blob();
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file = new File([blob], `Anh_chup_${stamp}.jpg`, { type: 'image/jpeg' });
      onCapture(file);
      onClose();
    } catch {
      setErrorMessage('Không thể lưu ảnh vừa chụp. Vui lòng thử lại.');
    }
  };

  const handleSwitchCamera = () => {
    setCapturedDataUrl(null);
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  const handleClose = () => {
    onClose();
  };

  return (
    <AppleLiquidDialog
      isOpen={isOpen}
      onClose={handleClose}
      zIndex={10025}
      title="Chụp hình chèn vào ghi chú"
      backdropClassName="bg-black/84 dark:bg-black/90"
      contentClassName="relative w-full max-w-[540px] bg-[#141416] text-white rounded-[26px] border-0 shadow-fm-modal ring-1 ring-white/[0.12] overflow-hidden flex flex-col"
    >
      {/* Minimal Translucent-Dark Apple 2027 Camera Studio Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-[#1a1a1e]/95">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 aspect-square rounded-full bg-white/[0.1] flex items-center justify-center text-white/90 shrink-0">
            <SFCameraFill size={13.5} />
          </div>
          <h3 className="text-[14.5px] font-semibold tracking-[-0.01em] text-white truncate">
            Chụp hình
          </h3>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {!capturedDataUrl && !errorMessage && (
            <button
              type="button"
              onClick={handleSwitchCamera}
              aria-label="Đổi camera trước / sau"
              className="w-8 h-8 aspect-square p-0 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:bg-white/[0.24] text-white/90 hover:text-white inline-flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer shrink-0"
              title="Đổi camera trước / sau"
            >
              <SFArrowClockwise size={13.5} />
            </button>
          )}
          <button
            type="button"
            onClick={handleClose}
            aria-label="Đóng camera"
            title="Đóng camera"
            className="w-8 h-8 aspect-square p-0 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:bg-white/[0.24] text-white/85 hover:text-white inline-flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-150 ease-spring cursor-pointer shrink-0"
          >
            <SFXmark size={12.5} />
          </button>
        </div>
      </div>

      {/* Live Camera Viewfinder with Edge/Chrome PiP & Video Enhance Overlay Suppression */}
      <div className="relative w-full aspect-[4/3] bg-black flex items-center justify-center overflow-hidden select-none">
        {errorMessage ? (
          <div className="p-6 text-center flex flex-col items-center gap-3 max-w-sm">
            <div className="w-11 h-11 rounded-full bg-amber-500/20 flex items-center justify-center text-amber-400">
              <SFExclamationmarkTriangleFill size={20} />
            </div>
            <p className="text-[13px] font-medium text-white/90 leading-relaxed">{errorMessage}</p>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              disablePictureInPicture
              disableRemotePlayback
              controlsList="nodownload nofullscreen noremoteplayback"
              tabIndex={-1}
              className={`w-full h-full object-cover pointer-events-none transition-[opacity,transform] duration-micro ease-smooth ${facingMode === 'user' ? 'scale-x-[-1]' : ''} ${capturedDataUrl ? 'opacity-0' : 'opacity-100'}`}
            />
            {/* Transparent interaction shield prevents Edge/Chrome hover triggers for PiP / Video Enhance icons */}
            {!capturedDataUrl && (
              <div
                aria-hidden="true"
                className="absolute inset-0 z-10 pointer-events-auto select-none"
              />
            )}
            {capturedDataUrl && (
              <img
                src={capturedDataUrl}
                alt="Ảnh vừa chụp"
                className="absolute inset-0 z-20 w-full h-full object-contain bg-black apple-lightbox-stage-enter"
              />
            )}
            {isStarting && !capturedDataUrl && (
              <div className="absolute inset-0 z-20 bg-black/75 flex flex-col items-center justify-center gap-2 text-white/85 transition-opacity duration-micro ease-smooth">
                <SFArrowClockwise className="w-6 h-6 animate-spin text-[#409cff]" />
                <span className="text-[12.5px] font-medium">Đang mở camera...</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Authentic Apple 2027 Concentric Shutter Footer */}
      <div className="px-5 py-4 bg-[#141416] border-t border-white/[0.08] flex items-center justify-center gap-3">
        {capturedDataUrl ? (
          <>
            <button
              type="button"
              onClick={handleRetake}
              className="h-10 px-4 rounded-full bg-white/[0.12] hover:bg-white/[0.2] text-[13px] font-semibold text-white active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
            >
              Chụp lại
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="h-10 px-5 rounded-full bg-[#0A84FF] hover:bg-[#2997ff] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer shadow-[0_6px_18px_rgba(10,132,255,0.35)]"
            >
              <SFCheckmark size={14} />
              <span>Chèn vào ghi chú</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={isStarting || Boolean(errorMessage)}
            onClick={handleShutter}
            aria-label="Chụp ảnh"
            className="w-[68px] h-[68px] aspect-square rounded-full border-[3px] border-white/95 bg-transparent p-1 flex items-center justify-center shadow-[0_8px_24px_rgba(0,0,0,0.45)] disabled:opacity-40 active:scale-90 transition-[transform,opacity] duration-150 ease-spring cursor-pointer"
          >
            <span className="w-[54px] h-[54px] rounded-full bg-white hover:bg-white/92 transition-colors duration-150 block" />
          </button>
        )}
      </div>
    </AppleLiquidDialog>
  );
};
