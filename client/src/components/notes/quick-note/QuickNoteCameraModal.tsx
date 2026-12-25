import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  SFCameraFill,
  SFArrowClockwise,
  SFCheckmark,
  SFExclamationmarkTriangleFill,
} from '@/components/ui/AppleIcon';
import { CloseButton } from '@/components/ui/close-button';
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
      contentClassName="relative w-full max-w-[540px] bg-white dark:bg-[#1c1c1e] rounded-[24px] border-0 shadow-fm-modal overflow-hidden flex flex-col"
    >
      <div className="px-5 py-3.5 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-3 bg-[#fbfbfd] dark:bg-[#222226]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-full bg-[#0071e3]/12 dark:bg-[#2997ff]/18 flex items-center justify-center text-[#0071e3] dark:text-[#409cff] shrink-0">
            <SFCameraFill size={15} />
          </div>
          <h3 className="text-[15px] font-bold text-[#1d1d1f] dark:text-[#f5f5f7] truncate">
            Chụp hình
          </h3>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {!capturedDataUrl && !errorMessage && (
            <button
              type="button"
              onClick={handleSwitchCamera}
              className="h-8 px-2.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/[0.09] dark:hover:bg-white/[0.14] text-[11.5px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] inline-flex items-center gap-1.5 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
              title="Đổi camera trước / sau"
            >
              <SFArrowClockwise size={12} />
              <span>Đổi cam</span>
            </button>
          )}
          <CloseButton onClick={handleClose} size="md" title="Đóng camera" />
        </div>
      </div>

      <div className="relative w-full aspect-[4/3] bg-black flex items-center justify-center overflow-hidden">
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
              className={`w-full h-full object-cover transition-[opacity,transform] duration-micro ease-smooth ${capturedDataUrl ? 'opacity-0 scale-[0.985] pointer-events-none' : 'opacity-100 scale-100'}`}
            />
            {capturedDataUrl && (
              <img
                src={capturedDataUrl}
                alt="Ảnh vừa chụp"
                className="absolute inset-0 w-full h-full object-contain bg-black apple-lightbox-stage-enter"
              />
            )}
            {isStarting && !capturedDataUrl && (
              <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center gap-2 text-white/80 transition-opacity duration-micro ease-smooth">
                <SFArrowClockwise className="w-6 h-6 animate-spin text-[#409cff]" />
                <span className="text-[12.5px] font-medium">Đang mở camera...</span>
              </div>
            )}
          </>
        )}
      </div>

      <div className="px-5 py-4 bg-[#fbfbfd] dark:bg-[#222226] border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-center gap-3">
        {capturedDataUrl ? (
          <>
            <button
              type="button"
              onClick={handleRetake}
              className="h-10 px-4 rounded-full bg-black/[0.06] dark:bg-white/[0.1] hover:bg-black/[0.1] dark:hover:bg-white/[0.16] text-[13px] font-semibold text-[#1d1d1f] dark:text-[#f5f5f7] active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
            >
              Chụp lại
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="h-10 px-5 rounded-full bg-[#0071e3] hover:bg-[#0077ed] dark:bg-[#0a84ff] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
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
            className="w-14 h-14 rounded-full bg-[#0071e3] hover:bg-[#0077ed] dark:bg-[#0a84ff] text-white flex items-center justify-center shadow-lg ring-4 ring-[#0071e3]/20 disabled:opacity-40 active:scale-90 transition-[transform,background-color] duration-150 ease-spring cursor-pointer"
          >
            <SFCameraFill size={22} />
          </button>
        )}
      </div>
    </AppleLiquidDialog>
  );
};
