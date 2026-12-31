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
  onCapture: (file: File) => Promise<boolean>;
}

export const QuickNoteCameraModal: React.FC<QuickNoteCameraModalProps> = ({
  isOpen,
  onClose,
  onCapture,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const requestEpochRef = useRef(0);
  const savingRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isFrameReady, setIsFrameReady] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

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
      const epoch = ++requestEpochRef.current;
      stopStream();
      setIsFrameReady(false);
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
        if (!isOpenRef.current || requestEpochRef.current !== epoch) {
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
        const video = videoRef.current;
        if (!video) throw new Error('Camera viewfinder unavailable');
        video.srcObject = stream;
        await video.play();
        for (const track of stream.getVideoTracks()) {
          track.addEventListener('ended', () => {
            if (isOpenRef.current && requestEpochRef.current === epoch) {
              stopStream();
              setIsFrameReady(false);
              setErrorMessage('Camera đã ngắt kết nối. Vui lòng thử lại.');
            }
          }, { once: true });
        }
      } catch (err) {
        if (!isOpenRef.current || requestEpochRef.current !== epoch) return;
        stopStream();
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setErrorMessage('Bạn chưa cấp quyền truy cập camera. Vui lòng bật quyền camera trong trình duyệt.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setErrorMessage('Không tìm thấy thiết bị camera khả dụng trên máy này.');
        } else {
          setErrorMessage('Không thể khởi động camera. Vui lòng thử lại hoặc chọn ảnh từ thiết bị.');
        }
      } finally {
        if (isOpenRef.current && requestEpochRef.current === epoch) {
          setIsStarting(false);
        }
      }
    },
    [stopStream]
  );

  useEffect(() => {
    if (!isOpen) {
      ++requestEpochRef.current;
      stopStream();
      setCapturedDataUrl(null);
      setErrorMessage(null);
      setIsStarting(false);
      setIsFrameReady(false);
      setIsSaving(false);
      savingRef.current = false;
      return;
    }
    if (!capturedDataUrl) void startCamera(facingMode);
    return () => {
      ++requestEpochRef.current;
      stopStream();
    };
  }, [isOpen, facingMode, capturedDataUrl, startCamera, stopStream]);

  const handleShutter = () => {
    const video = videoRef.current;
    if (!video || !isFrameReady || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      if (facingMode === 'user') {
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      if (!dataUrl.startsWith('data:image/jpeg')) throw new Error('Invalid camera frame');
      stopStream();
      setCapturedDataUrl(dataUrl);
      setErrorMessage(null);
    } catch {
      setErrorMessage('Không thể chụp khung hình. Vui lòng thử lại.');
    }
  };

  const handleRetake = () => {
    setCapturedDataUrl(null);
    setErrorMessage(null);
  };

  const handleConfirm = async () => {
    if (!capturedDataUrl || savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    setErrorMessage(null);
    const epoch = requestEpochRef.current;
    try {
      const res = await fetch(capturedDataUrl);
      const blob = await res.blob();
      if (!isOpenRef.current || requestEpochRef.current !== epoch) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const file = new File([blob], `Anh_chup_${stamp}.jpg`, { type: 'image/jpeg' });
      if (await onCapture(file)) {
        if (isOpenRef.current && requestEpochRef.current === epoch) onClose();
      } else if (isOpenRef.current && requestEpochRef.current === epoch) {
        setErrorMessage('Chưa lưu được ảnh vào ghi chú. Ảnh vẫn ở đây để thử lại.');
      }
    } catch {
      if (isOpenRef.current && requestEpochRef.current === epoch) setErrorMessage('Không thể lưu ảnh vừa chụp. Vui lòng thử lại.');
    } finally {
      if (requestEpochRef.current === epoch) {
        savingRef.current = false;
        setIsSaving(false);
      }
    }
  };

  const handleSwitchCamera = () => {
    setCapturedDataUrl(null);
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  const handleClose = () => {
    if (!savingRef.current) {
      ++requestEpochRef.current;
      stopStream();
      onClose();
    }
  };

  return (
    <AppleLiquidDialog
      isOpen={isOpen}
      onClose={handleClose}
      zIndex={10025}
      title="Chụp hình chèn vào ghi chú"
      backdropClassName="bg-black/84 dark:bg-black/90"
      closeOnEsc={!isSaving}
      closeOnBackdropClick={!isSaving}
      contentClassName="relative w-full max-w-[1120px] h-[min(86dvh,920px)] sm:h-[min(90dvh,920px)] min-h-0 bg-[#141416] text-white rounded-[26px] border-0 shadow-fm-modal overflow-hidden flex flex-col"
    >
      {/* Minimal Translucent-Dark Apple 2027 Camera Studio Header */}
      <div className="px-4 py-2 sm:py-3 shrink-0 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-[#1a1a1e]/95">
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
              disabled={isStarting || isSaving}
              onClick={handleSwitchCamera}
              aria-label="Đổi camera trước / sau"
              className="w-8 h-8 aspect-square p-0 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:bg-white/[0.24] text-white/90 hover:text-white inline-flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer shrink-0"
              title="Đổi camera trước / sau"
            >
              <SFArrowClockwise size={13.5} />
            </button>
          )}
          <button
            type="button"
            disabled={isSaving}
            onClick={handleClose}
            aria-label="Đóng camera"
            title="Đóng camera"
            className="w-8 h-8 aspect-square p-0 rounded-full bg-white/[0.1] hover:bg-white/[0.18] active:bg-white/[0.24] text-white/85 hover:text-white inline-flex items-center justify-center active:scale-90 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer shrink-0"
          >
            <SFXmark size={12.5} />
          </button>
        </div>
      </div>

      {/* Live Camera Viewfinder with Edge/Chrome PiP & Video Enhance Overlay Suppression */}
      <div className="relative w-full flex-1 min-h-0 bg-black flex items-center justify-center overflow-hidden select-none">
        <>
            <video
              ref={videoRef}
              onLoadedData={() => setIsFrameReady(Boolean(streamRef.current && videoRef.current?.videoWidth))}
              onCanPlay={() => setIsFrameReady(Boolean(streamRef.current && videoRef.current?.videoWidth))}
              autoPlay
              playsInline
              muted
              disablePictureInPicture
              disableRemotePlayback
              controlsList="nodownload nofullscreen noremoteplayback"
              tabIndex={-1}
              className={`w-full h-full object-contain pointer-events-none transition-[opacity,transform] duration-micro ease-smooth ${facingMode === 'user' ? 'scale-x-[-1]' : ''} ${capturedDataUrl ? 'opacity-0' : 'opacity-100'}`}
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
            {(isStarting || !isFrameReady) && !capturedDataUrl && !errorMessage && (
              <div className="absolute inset-0 z-20 bg-black/75 flex flex-col items-center justify-center gap-2 text-white/85 transition-opacity duration-micro ease-smooth">
                <SFArrowClockwise className="w-6 h-6 animate-spin text-[#409cff]" />
                <span className="text-[12.5px] font-medium">Đang mở camera...</span>
              </div>
            )}
            {errorMessage && !capturedDataUrl && (
              <div role="alert" className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 p-4 bg-black/95 text-center">
                <SFExclamationmarkTriangleFill size={22} className="text-amber-400" />
                <p className="text-[13px] max-w-sm text-white/90">{errorMessage}</p>
                <button type="button" onClick={() => void startCamera(facingMode)} className="h-9 px-4 rounded-full bg-white/15 hover:bg-white/25 text-white text-[13px]">Thử lại</button>
              </div>
            )}
        </>
      </div>

      {/* Authentic Apple 2027 Concentric Shutter Footer */}
      <div className="px-4 py-2 sm:py-3 shrink-0 bg-[#141416] border-t border-white/[0.08] flex items-center justify-center gap-3">
        {capturedDataUrl ? (
          <>
            <button
              type="button"
              disabled={isSaving}
              onClick={handleRetake}
              className="h-10 px-4 rounded-full bg-white/[0.12] hover:bg-white/[0.2] text-[13px] font-semibold text-white active:scale-95 transition-[transform,background-color] duration-hover ease-spring cursor-pointer"
            >
              Chụp lại
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={handleConfirm}
              className="h-10 px-5 rounded-full bg-[#0A84FF] hover:bg-[#2997ff] text-white text-[13px] font-semibold inline-flex items-center gap-1.5 active:scale-95 transition-[transform,background-color] duration-hover ease-spring cursor-pointer shadow-[0_6px_18px_rgba(10,132,255,0.35)]"
            >
              <SFCheckmark size={14} />
              <span>{isSaving ? "Đang lưu…" : "Chèn vào ghi chú"}</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={isStarting || !isFrameReady || Boolean(errorMessage)}
            onClick={handleShutter}
            aria-label="Chụp ảnh"
            className="w-[56px] h-[56px] sm:w-[64px] sm:h-[64px] aspect-square rounded-full border-[3px] border-white/95 bg-transparent p-1 flex items-center justify-center shadow-[0_8px_24px_rgba(0,0,0,0.45)] disabled:opacity-40 active:scale-90 transition-[transform,opacity] duration-hover ease-spring cursor-pointer"
          >
            <span className="w-full h-full rounded-full bg-white hover:bg-white/92 transition-colors duration-hover block" />
          </button>
        )}
      </div>
      {errorMessage && capturedDataUrl && <p role="alert" className="shrink-0 px-4 pb-3 text-center text-[12px] text-amber-300">{errorMessage}</p>}
    </AppleLiquidDialog>
  );
};
