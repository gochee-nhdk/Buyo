import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  SFArrowClockwise,
  SFCheckmark,
  SFExclamationmarkTriangleFill,
  SFXmark,
  SFChevronUp,
  SFChevronDown,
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
  waitForFreshCameraFrame,
  type CameraCaptureResult,
  type CameraRect,
  type StillCameraPlan,
} from './cameraCapture';
import { BOOTH_COUNTDOWN, boothBounded, boothPause, composePhotoBooth, runPhotoBooth, type BoothCountdown } from './photoBooth';
import { boothFilmCss, DEFAULT_BOOTH_DESIGN, getBoothLayout, type BoothDesign } from './photoBoothDesign';
import { PhotoBoothStudioControls } from './PhotoBoothStudioControls';

export interface QuickNoteCameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (file: File) => Promise<boolean>;
  onUseNativeCamera?: () => void;
}

type CameraPreview = CameraCaptureResult & { previewUrl: string; booth?: boolean; design?: BoothDesign };
const BOOTH_SOURCE_PIXELS=3_500_000;
const BOOTH_SOURCE_BYTES=6*1024*1024;
const sameDesign=(a:BoothDesign|undefined,b:BoothDesign)=>Boolean(a&&a.layout===b.layout&&a.frame===b.frame&&a.film===b.film);
const toolButton = 'h-11 min-w-11 sm:h-10 sm:min-w-10 px-3 rounded-full inline-flex items-center justify-center gap-1.5 shrink-0 text-[11.5px] font-medium active:scale-95 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5ac8fa]';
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
  const boothStillRef = useRef(false);
  const boothRenderRef = useRef<AbortController | null>(null);
  const boothSessionRef = useRef<{frames: CameraCaptureResult[]; portrait: boolean} | null>(null);
  const recomposingRef=useRef(false);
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
  const [boothCountdown,setBoothCountdown]=useState<BoothCountdown>(BOOTH_COUNTDOWN);
  const [boothAutoFlash,setBoothAutoFlash]=useState(true);
  const [screenFlash,setScreenFlash]=useState(false);
  const [boothDesign,setBoothDesign]=useState<BoothDesign>(DEFAULT_BOOTH_DESIGN);
  const [showBoothControls,setShowBoothControls]=useState(true);
  const boothDesignRef=useRef(boothDesign);
  boothDesignRef.current=boothDesign;
  const [isRecomposing,setIsRecomposing]=useState(false);
  const [boothProgress, setBoothProgress] = useState<{shot: number; remaining: number; count: number} | null>(null);
  const hasCapturedPhoto=Boolean(capturedPhoto);
  const clearBoothSession=useCallback(()=>{
    boothRenderRef.current?.abort();
    boothRenderRef.current=null;
    boothSessionRef.current=null;
    recomposingRef.current=false;
    setIsRecomposing(false);
  },[]);

  const clearPreview = useCallback(() => {
    const old = previewRef.current;
    previewRef.current = null;
    if (old) URL.revokeObjectURL(old.previewUrl);
    setCapturedPhoto(null);
  }, []);

  const stopStream = useCallback(() => {
    boothAbortRef.current?.abort();
    boothAbortRef.current = null;
    boothStillRef.current=false;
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
    setScreenFlash(false);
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
    const ready = Boolean(streamRef.current && video && video.readyState >= 2 && video.videoWidth && video.videoHeight);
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
        markFrameReady();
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
    [stopStream,markFrameReady]
  );

  useEffect(() => {
    if (!isOpen) {
      ++requestEpochRef.current;
      stopStream();
      clearPreview();
      clearBoothSession();
      setErrorMessage(null);
      setCaptureNotice(null);
      setIsStarting(false);
      setIsFrameReady(false);
      setIsSaving(false);
      setIsCapturing(false);
      savingRef.current = false;
      capturingRef.current = false;
      setBoothMode(false);setShowBoothControls(true);
      boothDesignRef.current=DEFAULT_BOOTH_DESIGN;setBoothDesign(DEFAULT_BOOTH_DESIGN);
      return;
    }
    if (!hasCapturedPhoto) void startCamera(facingMode);
    return () => {
      ++requestEpochRef.current;
      stopStream();
    };
  }, [isOpen, facingMode, hasCapturedPhoto, startCamera, stopStream, clearPreview,clearBoothSession]);

  // A timed session must never continue shooting in an unseen background tab.
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
    const handleVisibility = () => {
      if (!document.hidden || !boothAbortRef.current) return;
      ++requestEpochRef.current;
      clearBoothSession();
      stopStream();
      capturingRef.current = false;
      setIsCapturing(false);
      setIsFrameReady(false);
      setErrorMessage('Photo Booth đã dừng vì cửa sổ không còn hiển thị. Hãy mở lại camera.');
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [isOpen, stopStream,clearBoothSession]);

  // Release a preview URL even if its parent immediately unmounts the camera.
  useEffect(() => () => {
    if (previewRef.current) URL.revokeObjectURL(previewRef.current.previewUrl);
    previewRef.current = null;
    boothRenderRef.current?.abort();
    boothSessionRef.current=null;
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
        capturingRef.current || recomposingRef.current || lightBusyRef.current || video.videoWidth <= 0 || video.videoHeight <= 0) return;
    const epoch = requestEpochRef.current;
    const isCurrent = () => isOpenRef.current && requestEpochRef.current === epoch && Boolean(streamRef.current);
    capturingRef.current = true;
    setIsCapturing(true);
    setCaptureNotice(null);
    clearBoothSession();
    const flash = lightEnabled && !torchAvailable && stillFlashAvailable;
    let sessionController:AbortController|null=null;
    try {
      const still = lightEnabled && torchAvailable ? null : stillRef.current;
      let result: CameraCaptureResult;
      let appliedDesign:BoothDesign|undefined;
      let fallbackNotice:string|undefined;
      if (boothMode) {
        const controller = new AbortController();
        sessionController=controller;boothAbortRef.current=controller;
        const active = () => isCurrent() && !controller.signal.aborted;
        const selected={ ...boothDesignRef.current };
        const count=getBoothLayout(selected.layout).count;
        let lastTime=-Infinity;
        let flashUnavailable=false;
        const track=streamRef.current?.getVideoTracks()[0];
        const useScreen=boothAutoFlash&&mirror;
        // Prefer a brief torch-assisted video exposure over restarting the
        // native still stream. A still flash is used only if torch is absent.
        const useTorch=Boolean(boothAutoFlash&&!mirror&&track&&canUseCameraTorch(track)&&!lightEnabled);
        const useStill=flash||Boolean(boothAutoFlash&&!mirror&&!torchAvailable&&stillRef.current?.canFlash&&typeof createImageBitmap==='function');
        const rearUnavailable=boothAutoFlash&&!mirror&&!lightEnabled&&!useTorch&&!useStill;
        const frames = await runPhotoBooth(controller.signal, async()=>{
          let temporaryTorch=false;
          // Cancellation during hardware work must release the old track,
          // including an applyConstraints promise that resolves late.
          boothStillRef.current=useStill||useTorch;
          try{
            if(useScreen){
              setScreenFlash(true);
              // Give the illuminated face and camera exposure one short settle
              // window, then obtain a new video frame (not a screen screenshot).
              await boothPause(controller.signal,200);
            }
            if(useTorch&&track){
              temporaryTorch=true;
              try{await boothBounded(setCameraTorch(track,true),controller.signal,1800);}
              catch(error){
                // A late constraint resolution must not turn on a released
                // lamp. Stop this track before surfacing a failed/aborted shot.
                try{track.stop();}catch{/* already stopped */}throw error;
              }
              await boothPause(controller.signal,160);
            }
            lastTime=await waitForFreshCameraFrame(video,controller.signal,lastTime);
            if(useStill&&!flashUnavailable){
              try{return await captureNoteCameraPhoto(video,stillRef.current,{mirror,sharpen:false,flash:true,isCurrent:active,maxPixels:BOOTH_SOURCE_PIXELS,maxBytes:BOOTH_SOURCE_BYTES});}
              catch(error){
                if(!active()||flash)throw error;
                // Auto flash fallback is explicit, unlike manually armed flash.
                flashUnavailable=true;
                lastTime=await waitForFreshCameraFrame(video,controller.signal,lastTime);
              }
            }
            return await captureNoteCameraPhoto(video,null,{mirror,sharpen:false,flash:false,isCurrent:active,maxPixels:BOOTH_SOURCE_PIXELS,maxBytes:BOOTH_SOURCE_BYTES});
          }finally{
            if(requestEpochRef.current===epoch)setScreenFlash(false);
            if(temporaryTorch&&track){
              try{await boothBounded(setCameraTorch(track,false),controller.signal,1800);}
              catch{try{track.stop();}catch{/* already stopped */}throw new Error('Không xác nhận được đèn camera đã tắt');}
            }
            if(requestEpochRef.current===epoch)boothStillRef.current=false;
          }
        },(shot,remaining)=>{if(active())setBoothProgress({shot,remaining,count});},count,boothCountdown);
        if(!active())return;
        // Preserve the completed exposures even if first composition fails.
        boothSessionRef.current={frames,portrait:mirror};
        appliedDesign=selected;
        try{
          result=await composePhotoBooth(frames,controller.signal,mirror,selected);
        }catch(error){
          if(!active()||(selected.frame==='classic'&&selected.film==='natural'))throw error;
          // Recover the completed series rather than making someone pose again.
          // State/output are both updated to the explicitly reported fallback.
          appliedDesign={...selected,frame:'classic',film:'natural'};
          result=await composePhotoBooth(frames,controller.signal,mirror,appliedDesign);
          fallbackNotice='Chưa áp dụng được khung hoặc màu đã chọn. Ảnh gốc vẫn đủ để chọn lại.';
        }
        if(!active())return;
        if(rearUnavailable||flashUnavailable)fallbackNotice=[fallbackNotice,'Flash phần cứng không khả dụng; ảnh được chụp bằng ánh sáng hiện có.'].filter(Boolean).join(' ');
        boothDesignRef.current=appliedDesign;setBoothDesign(appliedDesign);
      } else {
        result=await captureNoteCameraPhoto(video,still,{mirror,sharpen:true,flash,isCurrent});
      }
      if (!isCurrent()) return;
      const preview={...result,booth:boothMode,design:appliedDesign,previewUrl:URL.createObjectURL(result.blob)};
      clearPreview();
      previewRef.current=preview;
      stopStream();
      setCapturedPhoto(preview);
      setCaptureNotice(fallbackNotice??null);
      setErrorMessage(null);
    } catch(error) {
      if (isCurrent()&&!sessionController?.signal.aborted) {
        if(boothSessionRef.current){
          setCaptureNotice('Đã giữ đủ các khung ảnh. Chưa ghép được ảnh; chọn mẫu khác hoặc thử ghép lại.');
        }else if(flash){
          setLightEnabled(false);
          setCaptureNotice('Không chụp được với flash. Flash đã tắt; vui lòng chụp lại.');
        }else{
          setCaptureNotice(boothMode?'Không lấy được đủ khung hình mới hoặc chưa ghép được ảnh. Vui lòng thử lại.':'Không thể chụp khung hình. Vui lòng thử lại.');
          // Some devices stall after a failed frame. Keep live camera if
          // ready; otherwise let the user restart instead of spinning forever.
          if(video.readyState<2||streamRef.current?.getVideoTracks()[0]?.readyState==='ended'){setIsFrameReady(false);setErrorMessage('Luồng camera chưa sẵn sàng. Hãy thử lại.');}
        }
        console.warn('Camera capture failed:',error instanceof Error?error.name:'Unknown');
      }
    } finally {
      sessionController?.abort();
      if (requestEpochRef.current===epoch) {
        boothAbortRef.current=null;boothStillRef.current=false;setScreenFlash(false);
        setBoothProgress(null);capturingRef.current=false;setIsCapturing(false);
      }
    }
  };

  const handleCancelBooth = () => {
    if (!boothAbortRef.current) return;
    clearBoothSession();
    if (boothStillRef.current) {
      // Only a hardware still exposure needs stream invalidation/restart.
      void startCamera(facingMode);
    }else{
      boothAbortRef.current.abort();
      // The current abortable task settles immediately; the same live view
      // remains ready, with no permission prompt or camera restart.
      setBoothProgress(null);
    }
  };

  const handleBoothDesign = (next:BoothDesign) => {
    if(savingRef.current||capturingRef.current)return;
    const raw=boothSessionRef.current;
    if(raw&&getBoothLayout(next.layout).count!==raw.frames.length)return;
    boothDesignRef.current=next;setBoothDesign(next);
    if(!raw)return;
    boothRenderRef.current?.abort();
    if(sameDesign(previewRef.current?.design,next)){
      boothRenderRef.current=null;recomposingRef.current=false;setIsRecomposing(false);setCaptureNotice(null);return;
    }
    const controller=new AbortController();
    boothRenderRef.current=controller;recomposingRef.current=true;setIsRecomposing(true);
    setCaptureNotice(null);setErrorMessage(null);
    const active=()=>isOpenRef.current&&boothRenderRef.current===controller&&boothSessionRef.current===raw&&!controller.signal.aborted;
    const timer=window.setTimeout(()=>{
      void composePhotoBooth(raw.frames,controller.signal,raw.portrait,next).then(async result=>{
        if(!active())return;
        const url=URL.createObjectURL(result.blob);
        try{
          if(typeof Image==='function'){
            const image=new Image();image.src=url;
            if(typeof image.decode==='function')await boothBounded(image.decode(),controller.signal,7000);
          }
          if(!active()){URL.revokeObjectURL(url);return;}
          const old=previewRef.current;
          const preview={...result,booth:true,design:next,previewUrl:url};
          previewRef.current=preview;setCapturedPhoto(preview);
          // Keep the already displayed URL until the decoded replacement can
          // commit; this avoids a blank preview while rapidly changing styles.
          if(old)window.setTimeout(()=>URL.revokeObjectURL(old.previewUrl),200);
        }catch(error){URL.revokeObjectURL(url);throw error;}
      }).catch(()=>{
        if(!active())return;
        const previous=previewRef.current?.design;
        if(previous){boothDesignRef.current=previous;setBoothDesign(previous);}
        setCaptureNotice(previous?'Không áp dụng được mẫu này. Ảnh trước vẫn nguyên vẹn; bạn có thể chọn mẫu khác.':'Chưa ghép được ảnh. Các khung đã chụp vẫn được giữ để thử mẫu khác.');
      }).finally(()=>{
        if(boothRenderRef.current===controller){boothRenderRef.current=null;recomposingRef.current=false;setIsRecomposing(false);}
      });
    },95);
    controller.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
  };

  const handleRetake = () => {
    clearBoothSession();clearPreview();setShowBoothControls(true);
    setErrorMessage(null);setCaptureNotice(null);
  };

  const handleConfirm = async () => {
    if (!capturedPhoto || savingRef.current || recomposingRef.current || (capturedPhoto.booth&&!sameDesign(capturedPhoto.design,boothDesignRef.current))) return;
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
    if (capturingRef.current || lightBusyRef.current || savingRef.current || recomposingRef.current) return;
    clearBoothSession();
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
      clearBoothSession();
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
  const liveToolsDisabled = isStarting || isCapturing || isSaving || isRecomposing || !isFrameReady;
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
              <button type="button" disabled={isCapturing || isSaving} aria-label="Photo Booth" aria-pressed={boothMode}
                title="Photo Booth: chọn 3, 4 hoặc 6 ảnh, khung và màu phim" onClick={() => setBoothMode(previous => !previous)}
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
          {capturedPhoto?.booth&&<button type="button" disabled={isSaving}
            onClick={()=>setShowBoothControls(v=>!v)} aria-label={showBoothControls?'Ẩn tùy chỉnh Photo Booth':'Hiện tùy chỉnh Photo Booth'}
            aria-expanded={showBoothControls} title={showBoothControls?'Xem ảnh lớn hơn':'Mở tùy chỉnh ảnh'}
            className={`${toolButton} ${inactiveTool}`}>
            {showBoothControls?<SFChevronDown size={16}/>:<SFChevronUp size={16}/>}
          </button>}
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
            style={{filter:boothMode?boothFilmCss(boothDesign.film):'none'}}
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
            <img src={capturedPhoto.previewUrl} alt={capturedPhoto.booth ? "Ảnh Photo Booth" : "Ảnh vừa chụp"} className="absolute inset-0 z-20 w-full h-full object-contain bg-black apple-lightbox-stage-enter" />
          )}
          {boothProgress && !capturedPhoto && !errorMessage && (
            <div role="status" aria-live="polite" className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 pointer-events-none">
              <span className="rounded-full bg-black/65 text-white tabular-nums w-20 h-20 flex items-center justify-center text-4xl font-semibold">
                {boothProgress.remaining ? <span key={boothProgress.remaining} className="photo-booth-countdown">{boothProgress.remaining}</span> : <SFArrowClockwise size={26} className="apple-continuous-spin" />}
              </span>
              <span className="rounded-full bg-black/55 px-3 py-1 text-[12px] font-semibold text-white">Ảnh {boothProgress.shot}/{boothProgress.count} · {boothProgress.remaining ? "Chuẩn bị" : "Đang chụp"}</span>
              <div className="flex gap-2" aria-hidden="true">
                {Array.from({length: boothProgress.count}, (_, index) => (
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

      {screenFlash&&!capturedPhoto&&<div data-photo-booth-screen-flash aria-hidden="true" className="absolute inset-0 z-[60] bg-white pointer-events-none" />}
      {capturedPhoto && (
        <div className="sr-only" role="status">
          {capturedPhoto.width} × {capturedPhoto.height} px · {capturedPhoto.booth ? 'Ảnh Photo Booth' : capturedPhoto.source === 'still' ? 'Ảnh tĩnh từ camera' : 'Khung video thực'}{capturedPhoto.sharpened ? ' · Tăng nét nhẹ' : ''}{capturedPhoto.denoised ? ' · Giảm nhiễu nhẹ' : ''}
          {capturedPhoto.notice && <p className="mt-0.5">{capturedPhoto.notice}</p>}
        </div>
      )}
      {(!capturedPhoto||showBoothControls)&&(boothMode&&!errorMessage||capturedPhoto?.booth)&&<PhotoBoothStudioControls design={boothDesign} onChange={handleBoothDesign} disabled={isSaving||isCapturing} capturedCount={boothSessionRef.current?.frames.length} light={fillActive} updating={isRecomposing} countdown={boothCountdown} onCountdown={setBoothCountdown} autoFlash={boothAutoFlash} onAutoFlash={setBoothAutoFlash} flashLabel={mirror?'Flash màn hình':hardwareLight?'Flash tự động':'Flash không hỗ trợ'}/>}
      {boothMode&&!capturedPhoto&&!isCapturing&&!isRecomposing&&boothSessionRef.current&&<div className={`shrink-0 flex justify-center ${controlBar}`}><button type="button" onClick={()=>handleBoothDesign(boothDesign)} className={`${toolButton} ${activeTool}`}>Thử ghép lại</button></div>}
      {captureNotice && <p role="status" className={`shrink-0 px-4 pt-2 text-center text-[12px] ${fillActive ? 'text-amber-800' : 'text-amber-300'}`}>{captureNotice}</p>}
      <div className={`px-4 pt-2 sm:pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 flex items-center justify-center gap-4 transition-colors duration-hover ${controlBar}`}>
        {capturedPhoto ? (
          <>
            <button type="button" disabled={isSaving} onClick={handleRetake} aria-label="Chụp lại" title="Chụp lại" className={`${toolButton} ${darkTool}`}>
              <SFArrowClockwise size={19} />
            </button>
            <button type="button" disabled={isSaving||isRecomposing} onClick={handleConfirm} aria-label="Chèn vào ghi chú" title="Chèn vào ghi chú" aria-busy={isSaving} className={`${toolButton} ${activeTool}`}>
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
