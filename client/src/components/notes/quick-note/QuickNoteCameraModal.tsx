import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  SFArrowClockwise,
  SFCheckmark,
  SFExclamationmarkTriangleFill,
  SFXmark,
  SFBoltFill,
  SFBoltSlash,
  SFSunMaxFill,
  SFSquareGrid3x3,
  SFPhotoOnRectangle,
} from '@/components/ui/AppleIcon';
import { AppleLiquidDialog } from '@/components/ui/AppleLiquidDialog';
import {
  canUseCameraTorch,
  captureNoteCameraPhoto,
  getContainedCameraRect,
  inspectStillCamera,
  isCameraMirror,
  releaseCameraStream,
  setCameraTorch,
  type CameraCaptureResult,
  type CameraRect,
  type StillCameraPlan,
} from './cameraCapture';
import { BOOTH_FRAMES, composePhotoBooth, runPhotoBooth } from './photoBooth';

export interface QuickNoteCameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (file: File) => Promise<boolean>;
  onUseNativeCamera?: () => void;
}

type CameraPreview = CameraCaptureResult & { previewUrl: string; booth?: boolean };
const toolButton = 'h-10 min-w-10 px-3 rounded-full inline-flex items-center justify-center gap-1.5 shrink-0 text-[11.5px] font-medium active:scale-95 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5ac8fa]';
const darkTool = 'bg-white/[0.10] text-white/90 hover:bg-white/[0.18]';
const lightTool = 'bg-black/[0.08] text-[#1d1d1f] hover:bg-black/[0.13]';
const activeTool = 'bg-[#0a84ff] text-white hover:bg-[#2997ff]';

export const QuickNoteCameraModal: React.FC<QuickNoteCameraModalProps> = ({
  isOpen,
  onClose,
  onCapture,
  onUseNativeCamera,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const stillRef = useRef<StillCameraPlan | null>(null);
  const previewRef = useRef<CameraPreview | null>(null);
  const requestEpochRef = useRef(0);
  const boothAbortRef = useRef<AbortController | null>(null);
  const savingRef = useRef(false);
  const capturingRef = useRef(false);
  const lightBusyRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [mirror, setMirror] = useState(false);
  const [capturedPhoto, setCapturedPhoto] = useState<CameraPreview | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [isFrameReady, setIsFrameReady] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [gridRect, setGridRect] = useState<CameraRect | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [stillFlashAvailable, setStillFlashAvailable] = useState(false);
  const [lightEnabled, setLightEnabled] = useState(false);
  const [lightBusy, setLightBusy] = useState(false);
  const [screenFill, setScreenFill] = useState(false);
  const [boothMode, setBoothMode] = useState(false);
  const [boothProgress, setBoothProgress] = useState<{shot: number; remaining: number} | null>(null);

  const clearPreview = useCallback(() => {
    const old = previewRef.current;
    previewRef.current = null;
    if (old) URL.revokeObjectURL(old.previewUrl);
    setCapturedPhoto(null);
  }, []);

  const stopStream = useCallback(() => {
    boothAbortRef.current?.abort();
    boothAbortRef.current = null;
    setBoothProgress(null);
    const current = streamRef.current;
    streamRef.current = null;
    stillRef.current = null;
    releaseCameraStream(current);
    if (videoRef.current) videoRef.current.srcObject = null;
    lightBusyRef.current = false;
    setLightBusy(false);
    setLightEnabled(false);
    setTorchAvailable(false);
    setStillFlashAvailable(false);
    setScreenFill(false);
  }, []);

  const updateFrameGeometry = useCallback(() => {
    const stage = stageRef.current;
    const video = videoRef.current;
    if (!stage || !video || !streamRef.current) {
      setGridRect(null);
      return;
    }
    const rect = getContainedCameraRect(
      { width: video.videoWidth, height: video.videoHeight },
      { width: stage.clientWidth, height: stage.clientHeight },
    );
    setGridRect((previous) => previous && rect &&
      previous.left === rect.left && previous.top === rect.top &&
      previous.width === rect.width && previous.height === rect.height ? previous : rect);
  }, []);

  const markFrameReady = useCallback(() => {
    const video = videoRef.current;
    const ready = Boolean(streamRef.current && video?.videoWidth && video?.videoHeight);
    setIsFrameReady(ready);
    if (ready) updateFrameGeometry();
  }, [updateFrameGeometry]);

  useEffect(() => {
    if (!isOpen || capturedPhoto) return;
    const stage = stageRef.current;
    if (!stage) return;
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(updateFrameGeometry) : null;
    observer?.observe(stage);
    if (typeof window !== 'undefined') window.addEventListener('resize', updateFrameGeometry);
    updateFrameGeometry();
    return () => {
      observer?.disconnect();
      if (typeof window !== 'undefined') window.removeEventListener('resize', updateFrameGeometry);
    };
  }, [isOpen, capturedPhoto, updateFrameGeometry]);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      const epoch = ++requestEpochRef.current;
      stopStream();
      capturingRef.current = false;
      setIsCapturing(false);
      setIsFrameReady(false);
      setErrorMessage(null);
      setCaptureNotice(null);
      setGridRect(null);
      setIsStarting(true);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setIsStarting(false);
        setErrorMessage('Trình duyệt không hỗ trợ chụp ảnh trực tiếp bằng camera.');
        return;
      }

      const isCurrent = () => isOpenRef.current && requestEpochRef.current === epoch;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 2560 },
            height: { ideal: 1920 },
            frameRate: { ideal: 24, max: 30 },
          },
          audio: false,
        });
        if (!isCurrent()) {
          releaseCameraStream(stream);
          return;
        }
        streamRef.current = stream;
        const video = videoRef.current;
        const track = stream.getVideoTracks()[0];
        if (!video || !track) throw new Error('Camera viewfinder unavailable');
        setMirror(isCameraMirror(track, mode));
        setTorchAvailable(canUseCameraTorch(track));
        track.addEventListener('ended', () => {
          if (isCurrent() && streamRef.current === stream) {
            ++requestEpochRef.current;
            stopStream();
            capturingRef.current = false;
            setIsCapturing(false);
            setIsStarting(false);
            setIsFrameReady(false);
            setErrorMessage('Camera đã ngắt kết nối. Vui lòng thử lại.');
          }
        }, { once: true });
        video.srcObject = stream;
        await video.play();
        if (!isCurrent()) return;
        // Asynchronous capability discovery must not block the live viewfinder.
        void inspectStillCamera(track).then((plan) => {
          if (!isCurrent() || streamRef.current !== stream) return;
          stillRef.current = plan;
          setStillFlashAvailable(Boolean(plan?.canFlash && typeof createImageBitmap === 'function'));
        });
      } catch (err) {
        if (!isCurrent()) return;
        stopStream();
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setErrorMessage('Bạn chưa cấp quyền truy cập camera. Vui lòng bật quyền camera trong trình duyệt.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setErrorMessage('Không tìm thấy thiết bị camera khả dụng trên máy này.');
        } else {
          setErrorMessage('Không thể khởi động camera. Vui lòng thử lại hoặc dùng camera của thiết bị.');
        }
      } finally {
        if (isCurrent()) setIsStarting(false);
      }
    },
    [stopStream]
  );

  useEffect(() => {
    if (!isOpen) {
      ++requestEpochRef.current;
      stopStream();
      clearPreview();
      setErrorMessage(null);
      setCaptureNotice(null);
      setIsStarting(false);
      setIsFrameReady(false);
      setIsSaving(false);
      setIsCapturing(false);
      savingRef.current = false;
      capturingRef.current = false;
      setBoothMode(false);
      return;
    }
    if (!capturedPhoto) void startCamera(facingMode);
    return () => {
      ++requestEpochRef.current;
      stopStream();
    };
  }, [isOpen, facingMode, capturedPhoto, startCamera, stopStream, clearPreview]);

  // A timed session must never continue shooting in an unseen background tab.
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    const handleVisibility = () => {
      if (!document.hidden || !boothAbortRef.current) return;
      ++requestEpochRef.current;
      stopStream();
      capturingRef.current = false;
      setIsCapturing(false);
      setIsFrameReady(false);
      setErrorMessage('Photo Booth đã dừng vì cửa sổ không còn hiển thị. Hãy mở lại camera.');
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [isOpen, stopStream]);

  // Release a preview URL even if its parent immediately unmounts the camera.
  useEffect(() => () => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current.previewUrl);
    previewRef.current = null;
  }, []);

  const handleLightToggle = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || lightBusyRef.current || capturingRef.current) return;
    setCaptureNotice(null);
    if (!torchAvailable && stillFlashAvailable) {
      // Armed hardware still flash will fire only on an explicit shutter press.
      setLightEnabled((previous) => !previous);
      return;
    }
    if (!canUseCameraTorch(track)) return;
    const epoch = requestEpochRef.current;
    lightBusyRef.current = true;
    setLightBusy(true);
    try {
      await setCameraTorch(track, !lightEnabled);
      if (isOpenRef.current && requestEpochRef.current === epoch) setLightEnabled(!lightEnabled);
    } catch {
      if (isOpenRef.current && requestEpochRef.current === epoch) {
        // Don't report active light unless track settings actually confirm it.
        let actual: boolean | undefined;
        try { actual = (track.getSettings?.() as (MediaTrackSettings & { torch?: boolean }) | undefined)?.torch; } catch { actual = undefined; }
        setLightEnabled(actual === true);
        // If the browser hasn't confirmed light-on, make a best effort to
        // cancel the requested torch setting instead of leaving it ambiguous.
        if (actual === undefined) void setCameraTorch(track, false).catch(() => {});
        setCaptureNotice('Không đổi được đèn camera. Hãy thử lại hoặc tắt và mở camera.');
      }
    } finally {
      if (requestEpochRef.current === epoch) {
        lightBusyRef.current = false;
        setLightBusy(false);
      }
    }
  };

  const handleShutter = async () => {
    const video = videoRef.current;
    if (!video || !isFrameReady || video.readyState < 2 || !streamRef.current ||
        capturingRef.current || lightBusyRef.current || video.videoWidth <= 0 || video.videoHeight <= 0) return;
    const epoch = requestEpochRef.current;
    const isCurrent = () => isOpenRef.current && requestEpochRef.current === epoch && Boolean(streamRef.current);
    capturingRef.current = true;
    setIsCapturing(true);
    setCaptureNotice(null);
    const flash = lightEnabled && !torchAvailable && stillFlashAvailable;
    try {
      // Continuous hardware torch is confirmed in the live video, so retain
      // that exact lit frame instead of allowing still mode to reset exposure.
      const still = lightEnabled && torchAvailable ? null : stillRef.current;
      let result: CameraCaptureResult;
      if (boothMode) {
        const controller = new AbortController();
        boothAbortRef.current = controller;
        const active = () => isCurrent() && !controller.signal.aborted;
        const frames = await runPhotoBooth(controller.signal,
          () => captureNoteCameraPhoto(video, still, { mirror, sharpen: true, flash, isCurrent: active }),
          (shot, remaining) => { if (active()) setBoothProgress({shot, remaining}); });
        result = await composePhotoBooth(frames, controller.signal, mirror);
        if (!active()) return;
      } else {
        result = await captureNoteCameraPhoto(video, still, { mirror, sharpen: true, flash, isCurrent });
      }
      if (!isCurrent()) return;
      const preview = { ...result, booth: boothMode, previewUrl: URL.createObjectURL(result.blob) };
      // No grid, UI overlay or screen-fill surface is part of the raw camera frame.
      clearPreview();
      previewRef.current = preview;
      stopStream();
      setCapturedPhoto(preview);
      setErrorMessage(null);
    } catch {
      if (isCurrent()) {
        if (flash) {
          setLightEnabled(false);
          setCaptureNotice('Không chụp được với flash. Flash đã tắt; vui lòng chụp lại.');
        } else {
          setCaptureNotice('Không thể chụp khung hình. Vui lòng thử lại.');
        }
      }
    } finally {
      if (requestEpochRef.current === epoch) {
        boothAbortRef.current = null;
        setBoothProgress(null);
        capturingRef.current = false;
        setIsCapturing(false);
      }
    }
  };

  const handleCancelBooth = () => {
    if (!boothAbortRef.current) return;
    // Restart the session to invalidate any in-flight hardware still capture.
    // No partial strip or object URL is ever published.
    void startCamera(facingMode);
  };

  const handleRetake = () => {
    clearPreview();
    setErrorMessage(null);
    setCaptureNotice(null);
  };

  const handleConfirm = async () => {
    if (!capturedPhoto || savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    setErrorMessage(null);
    const epoch = requestEpochRef.current;
    try {
      if (!isOpenRef.current || requestEpochRef.current !== epoch) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const ext = capturedPhoto.blob.type === 'image/png' ? 'png' : capturedPhoto.blob.type === 'image/webp' ? 'webp' : 'jpg';
      const file = new File([capturedPhoto.blob], `${capturedPhoto.booth ? 'Photo_Booth' : 'Anh_chup'}_${stamp}.${ext}`, { type: capturedPhoto.blob.type });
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
    if (capturingRef.current || lightBusyRef.current || savingRef.current) return;
    // Invalidate before the next effect so a late result cannot update the old viewfinder.
    ++requestEpochRef.current;
    stopStream();
    setIsFrameReady(false);
    clearPreview();
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  };

  const handleClose = () => {
    if (!savingRef.current) {
      ++requestEpochRef.current;
      stopStream();
      capturingRef.current = false;
      onClose();
    }
  };

  const handleNative = () => {
    if (!onUseNativeCamera || savingRef.current || capturingRef.current) return;
    handleClose();
    onUseNativeCamera();
  };

  const hardwareLight = torchAvailable || stillFlashAvailable;
  const lightLabel = torchAvailable ? 'Đèn camera' : 'Flash khi chụp';
  const liveToolsDisabled = isStarting || isCapturing || isSaving || !isFrameReady;
  const showLiveTools = !capturedPhoto && !errorMessage;
  const fillActive = screenFill && showLiveTools;
  const inactiveTool = fillActive ? lightTool : darkTool;
  const controlBar = fillActive ? 'bg-white text-[#1d1d1f]' : 'bg-[#141416] text-white';
  return (
    <AppleLiquidDialog
      isOpen={isOpen}
      onClose={handleClose}
      zIndex={10025}
      title="Chụp hình chèn vào ghi chú"
      fullscreen
      backdropClassName="bg-black"
      closeOnEsc={!isSaving}
      closeOnBackdropClick={false}
      contentClassName={`relative w-full h-full max-w-none min-h-0 rounded-none border-0 overflow-hidden flex flex-col transition-colors duration-hover ${controlBar}`}
    >
      <div className={`shrink-0 flex items-center justify-between gap-2 px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 transition-colors duration-hover ${controlBar}`}>
        <h3 className="sr-only">Chụp hình</h3>
        <div className="flex items-center gap-1.5 min-w-0">
          {showLiveTools && (
            <>
              <button type="button" disabled={isCapturing || isSaving} aria-label="Photo Booth: chụp ba ảnh" aria-pressed={boothMode}
                title="Photo Booth: ba ảnh tự động, ghép thành một dải ảnh; làm đẹp nhẹ với camera trước" onClick={() => setBoothMode(previous => !previous)}
                className={`${toolButton} ${boothMode ? activeTool : inactiveTool}`}>
                <SFPhotoOnRectangle size={17} />
              </button>
              <button type="button" disabled={isCapturing} aria-label="Lưới bố cục 3 × 3" aria-pressed={showGrid}
                title="Bật/tắt lưới bố cục; không lưu vào ảnh" onClick={() => setShowGrid(previous => !previous)}
                className={`${toolButton} ${showGrid ? activeTool : inactiveTool}`}>
                <SFSquareGrid3x3 size={17} />
              </button>
              <button type="button" disabled={liveToolsDisabled || lightBusy || !hardwareLight} aria-label={lightLabel}
                aria-pressed={lightEnabled} onClick={() => void handleLightToggle()}
                title={hardwareLight ? (torchAvailable ? 'Bật/tắt đèn trợ sáng phần cứng liên tục' : 'Bật/tắt flash phần cứng khi nhấn chụp') : 'Thiết bị/trình duyệt không hỗ trợ đèn hoặc flash camera'}
                className={`${toolButton} ${lightEnabled ? activeTool : inactiveTool}`}>
                {lightEnabled ? <SFBoltFill size={17} /> : <SFBoltSlash size={17} />}
              </button>
              <button type="button" disabled={liveToolsDisabled} aria-label="Đèn màn hình (không phải flash)" aria-pressed={screenFill}
                title="Bật/tắt nền trắng trợ sáng toàn màn hình" onClick={() => setScreenFill(previous => !previous)}
                className={`${toolButton} ${screenFill ? activeTool : inactiveTool}`}>
                <SFSunMaxFill size={17} />
              </button>
            </>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {showLiveTools && (
            <button type="button" disabled={isStarting || isSaving || isCapturing || lightBusy}
              onClick={handleSwitchCamera} aria-label="Đổi camera trước / sau" title="Đổi camera trước / sau"
              className={`${toolButton} ${inactiveTool}`}>
              <SFArrowClockwise size={17} />
            </button>
          )}
          <button type="button" disabled={isSaving} onClick={handleClose} aria-label="Đóng camera" title="Đóng camera"
            className={`${toolButton} ${inactiveTool}`}>
            <SFXmark size={15} />
          </button>
        </div>
      </div>

      {/* The full viewport becomes a steady white light source. Scaling the
          viewfinder (not its layout) keeps the video and grid aligned throughout
          the transition and never changes the captured frame. */}
      <div data-camera-surround className={`relative flex flex-1 min-h-0 w-full overflow-hidden transition-colors duration-hover ${fillActive ? 'bg-white' : 'bg-black'}`}>
        <div ref={stageRef} data-camera-preview className={`relative w-full flex-1 min-h-0 flex items-center justify-center overflow-hidden select-none transition-[transform,background-color] duration-spatial ease-spring ${fillActive ? 'scale-[0.62] sm:scale-50 bg-white' : 'scale-100 bg-black'}`}>
          <video
            ref={videoRef}
            onLoadedData={markFrameReady}
            onCanPlay={markFrameReady}
            onResize={updateFrameGeometry}
            autoPlay playsInline muted
            disablePictureInPicture disableRemotePlayback
            controlsList="nodownload nofullscreen noremoteplayback"
            tabIndex={-1}
            className={`w-full h-full object-contain pointer-events-none transition-[opacity,transform] duration-micro ease-smooth ${mirror ? 'scale-x-[-1]' : ''} ${capturedPhoto ? 'opacity-0' : 'opacity-100'}`}
          />
          {!capturedPhoto && <div aria-hidden="true" className="absolute inset-0 z-10 pointer-events-auto select-none" />}
          {showLiveTools && showGrid && isFrameReady && gridRect && (
            <div aria-hidden="true" data-camera-grid className="absolute z-[11] pointer-events-none overflow-hidden"
              style={{ left: gridRect.left, top: gridRect.top, width: gridRect.width, height: gridRect.height }}>
              {[1, 2].map((third) => (
                <React.Fragment key={third}>
                  <span className="absolute top-0 bottom-0 w-px bg-white/75 shadow-[0_0_1px_#000]" style={{ left: `${third * 100 / 3}%` }} />
                  <span className="absolute left-0 right-0 h-px bg-white/75 shadow-[0_0_1px_#000]" style={{ top: `${third * 100 / 3}%` }} />
                </React.Fragment>
              ))}
            </div>
          )}
          {capturedPhoto && (
            <img src={capturedPhoto.previewUrl} alt={capturedPhoto.booth ? "Dải ba ảnh Photo Booth" : "Ảnh vừa chụp"} className="absolute inset-0 z-20 w-full h-full object-contain bg-black apple-lightbox-stage-enter" />
          )}
          {boothProgress && !capturedPhoto && !errorMessage && (
            <div role="status" aria-live="polite" className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 pointer-events-none">
              <span className="rounded-full bg-black/65 text-white tabular-nums w-20 h-20 flex items-center justify-center text-4xl font-semibold">
                {boothProgress.remaining || <SFArrowClockwise size={26} className="animate-spin" />}
              </span>
              <span className="sr-only">Ảnh {boothProgress.shot}/{BOOTH_FRAMES}: {boothProgress.remaining ? `${boothProgress.remaining} giây` : 'Đang chụp'}</span>
              <div className="flex gap-2" aria-hidden="true">
                {Array.from({length: BOOTH_FRAMES}, (_, index) => (
                  <span key={index} className={`w-2 h-2 rounded-full transition-colors duration-hover ${index < boothProgress.shot - 1 ? 'bg-[#0a84ff]' : 'bg-white/70'}`} />
                ))}
              </div>
            </div>
          )}
          {!boothProgress && (isStarting || !isFrameReady || isCapturing) && !capturedPhoto && !errorMessage && (
            <div role="status" className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 pointer-events-none transition-opacity duration-micro ease-smooth">
              <SFArrowClockwise className="w-6 h-6 animate-spin text-[#409cff]" />
              <span className="sr-only">{isCapturing ? 'Đang chụp ảnh…' : 'Đang mở camera...'}</span>
            </div>
          )}
          {errorMessage && !capturedPhoto && (
            <div role="alert" className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 p-4 bg-black/95 text-center">
              <SFExclamationmarkTriangleFill size={22} className="text-amber-400" />
              <p className="text-[13px] max-w-sm text-white/90">{errorMessage}</p>
              <button type="button" onClick={() => void startCamera(facingMode)} className={`${toolButton} ${inactiveTool}`}>Thử lại</button>
              {onUseNativeCamera && <button type="button" onClick={handleNative} className={`${toolButton} ${inactiveTool}`}>Dùng camera của thiết bị</button>}
            </div>
          )}
        </div>
      </div>

      {capturedPhoto && (
        <div className="sr-only" role="status">
          {capturedPhoto.width} × {capturedPhoto.height} px · {capturedPhoto.booth ? 'Dải ba ảnh Photo Booth' : capturedPhoto.source === 'still' ? 'Ảnh tĩnh từ camera' : 'Khung video thực'}{capturedPhoto.sharpened ? ' · Tăng nét nhẹ' : ''}
          {capturedPhoto.notice && <p className="mt-0.5">{capturedPhoto.notice}</p>}
        </div>
      )}
      {captureNotice && !capturedPhoto && <p role="status" className={`shrink-0 px-4 pt-2 text-center text-[12px] ${fillActive ? 'text-amber-800' : 'text-amber-300'}`}>{captureNotice}</p>}
      <div className={`px-4 pt-2 sm:pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 flex items-center justify-center gap-4 transition-colors duration-hover ${controlBar}`}>
        {capturedPhoto ? (
          <>
            <button type="button" disabled={isSaving} onClick={handleRetake} aria-label="Chụp lại" title="Chụp lại" className={`${toolButton} ${darkTool}`}>
              <SFArrowClockwise size={19} />
            </button>
            <button type="button" disabled={isSaving} onClick={handleConfirm} aria-label="Chèn vào ghi chú" title="Chèn vào ghi chú" aria-busy={isSaving} className={`${toolButton} ${activeTool}`}>
              {isSaving ? <SFArrowClockwise size={19} className="animate-spin" /> : <SFCheckmark size={19} />}
            </button>
          </>
        ) : (
          <>
            <button type="button" disabled={boothProgress ? false : liveToolsDisabled || lightBusy || Boolean(errorMessage)}
              onClick={() => boothProgress ? handleCancelBooth() : void handleShutter()}
              aria-label={boothProgress ? 'Hủy Photo Booth' : boothMode ? 'Chụp Photo Booth' : 'Chụp ảnh'} aria-busy={isCapturing}
              title={boothProgress ? 'Hủy Photo Booth' : boothMode ? 'Chụp Photo Booth' : 'Chụp ảnh'} data-camera-shutter
              className={`group w-[64px] h-[64px] sm:w-[72px] sm:h-[72px] shrink-0 aspect-square rounded-full border-[3px] p-1 bg-transparent flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] transition-[opacity,border-color] duration-hover ${fillActive ? 'border-[#1d1d1f]' : 'border-white/95'} ${!isCapturing && (liveToolsDisabled || lightBusy || errorMessage) ? 'opacity-40' : ''}`}>
              <span data-camera-shutter-core className={`w-full h-full rounded-full block transition-[transform,background-color] duration-spatial ease-spring group-active:scale-90 ${fillActive ? 'bg-[#1d1d1f]' : 'bg-white'} ${isCapturing && !boothProgress ? 'camera-shutter-bounce' : ''} ${boothProgress ? '!w-6 !h-6' : ''}`} />
            </button>
          </>
        )}
      </div>
      {errorMessage && capturedPhoto && <p role="alert" className="shrink-0 px-4 pb-3 text-center text-[12px] text-amber-300">{errorMessage}</p>}
    </AppleLiquidDialog>
  );
};
