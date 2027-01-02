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
  SFCameraFill,
  SFClock,
  SFCircleLefthalfFilled,
} from '@/components/ui/AppleIcon';
import { SegmentedNavigation } from '@/components/ui/SegmentedNavigation';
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
import { BOOTH_COUNTDOWN, BOOTH_COUNTDOWN_CHOICES, boothBounded, boothPause, boothLayout, composePhotoBooth, runPhotoBooth, type BoothCountdown } from './photoBooth';
import { boothFilmCss, BOOTH_FILMS, DEFAULT_BOOTH_DESIGN, getBoothLayout, type BoothDesign, type BoothFilmId } from './photoBoothDesign';
import { FilmThumbnail, HorizontalChoiceRail, PhotoBoothStudioControls } from './PhotoBoothStudioControls';
import { PhotoBoothReview } from './PhotoBoothReview';
import './cameraStudio.css';
import { prepareBoothPreviewFrames, type BoothPreviewFrames } from './photoBoothPreview';

export interface QuickNoteCameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (file: File) => Promise<boolean>;
  onUseNativeCamera?: () => void;
}

type CameraPreview = (CameraCaptureResult & { previewUrl:string; booth?:false }) |
  { booth:true; prepared:BoothPreviewFrames; width:number; height:number; source:CameraCaptureResult['source']; sharpened:boolean; denoised?:boolean; notice?:string };
type BoothSession={frames:CameraCaptureResult[];portrait:boolean;prepared?:BoothPreviewFrames;final?:{design:BoothDesign;result:CameraCaptureResult}};
const CAMERA_MODE_ITEMS=[{id:'camera',label:'Camera',icon:<SFCameraFill size={17}/>},{id:'booth',label:'BuyoBooth',icon:<SFPhotoOnRectangle size={17}/>}];
const CAMERA_COUNTDOWN_CHOICES=[0,...BOOTH_COUNTDOWN_CHOICES] as const;
// A sparse three-shot session can retain more genuine source detail within
// the same overall session budget. More exposures retain the existing cap.
// The final canvas policy still caps total pixels and never upscales.
const BOOTH_SOURCE_PIXELS=3_500_000;
const BOOTH_SPARSE_SOURCE_PIXELS=4_200_000;
const BOOTH_SOURCE_BYTES=6*1024*1024;
const sameDesign=(a:BoothDesign|undefined,b:BoothDesign)=>Boolean(a&&a.layout===b.layout&&a.frame===b.frame&&a.film===b.film);
const toolButton = 'h-11 min-w-11 sm:h-10 sm:min-w-10 px-3 rounded-full inline-flex items-center justify-center gap-1.5 shrink-0 text-[11.5px] font-medium active:scale-95 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5ac8fa]';
const iconToolButton = 'h-11 w-11 min-w-11 sm:h-10 sm:w-10 sm:min-w-10 p-0 box-border aspect-square rounded-full inline-flex items-center justify-center shrink-0 active:scale-95 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5ac8fa]';
const reviewToolButton = 'h-12 w-12 min-w-12 p-0 box-border aspect-square rounded-full inline-flex items-center justify-center shrink-0 active:scale-95 transition-[transform,background-color,color] duration-hover ease-spring cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5ac8fa]';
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
  const partialBoothRef = useRef<{frames: CameraCaptureResult[]; count: number; lastTime: number; stream: MediaStream|null} | null>(null);
  const [partialCount,setPartialCount]=useState(0);
  const boothSessionRef = useRef<BoothSession | null>(null);
  const recomposingRef=useRef(false);
  const reviewFailedRef=useRef(false);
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
  const [cameraCountdown,setCameraCountdown]=useState<number>(0);
  const [cameraFilm,setCameraFilm]=useState<BoothFilmId>('natural');
  const [cameraScreenFlash,setCameraScreenFlash]=useState(false);
  const [cameraOptions,setCameraOptions]=useState<'timer'|'film'|null>(null);
  const [boothCountdown,setBoothCountdown]=useState<BoothCountdown>(BOOTH_COUNTDOWN);
  const [boothAutoFlash,setBoothAutoFlash]=useState(true);
  const [screenFlash,setScreenFlash]=useState(false);
  const [boothDesign,setBoothDesign]=useState<BoothDesign>(DEFAULT_BOOTH_DESIGN);
  const [showBoothControls,setShowBoothControls]=useState(true);
  const boothDesignRef=useRef(boothDesign);
  boothDesignRef.current=boothDesign;
  const [isRecomposing,setIsRecomposing]=useState(false);
  const [reviewFailed,setReviewFailed]=useState(false);
  const [boothProgress, setBoothProgress] = useState<{shot: number; remaining: number; count: number} | null>(null);
  const hasCapturedPhoto=Boolean(capturedPhoto);
  const clearBoothSession=useCallback(()=>{
    boothRenderRef.current?.abort();
    boothRenderRef.current=null;
    boothSessionRef.current?.prepared?.dispose();
    boothSessionRef.current=null;
    partialBoothRef.current=null;setPartialCount(0);
    recomposingRef.current=false;
    reviewFailedRef.current=false;setReviewFailed(false);
    setIsRecomposing(false);
  },[]);

  const clearPreview = useCallback(() => {
    const old = previewRef.current;
    previewRef.current = null;
    if (old && !old.booth) URL.revokeObjectURL(old.previewUrl);
    setCapturedPhoto(null);
  }, []);

  // The camera has no reason to stay powered during JPEG review preparation.
  // Keep the timed-session controller alive until the retained frames are ready.
  const releaseLiveCamera = useCallback(() => {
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

  const stopStream = useCallback(() => {
    boothAbortRef.current?.abort();
    boothAbortRef.current = null;
    boothStillRef.current=false;
    setBoothProgress(null);
    releaseLiveCamera();
  }, [releaseLiveCamera]);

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
      setBoothMode(false);setShowBoothControls(true);setCameraOptions(null);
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
      const prepared=boothSessionRef.current?.prepared;
      if(!document.hidden){
        if(!savingRef.current)prepared?.resumeUpgrade();
        return;
      }
      prepared?.pauseUpgrade();
      if (!streamRef.current && !boothAbortRef.current && !isStarting) return;
      ++requestEpochRef.current;
      stopStream();
      capturingRef.current = false;
      setIsCapturing(false);
      setIsStarting(false);
      setIsFrameReady(false);
      if(boothSessionRef.current){
        setCaptureNotice('Đã dừng xử lý vì cửa sổ bị ẩn. Các ảnh đã chụp được giữ để thử ghép lại.');
      }else{
        setErrorMessage('Đã tạm dừng camera vì cửa sổ không còn hiển thị. Bấm Thử lại để tiếp tục.');
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [isOpen, isStarting, stopStream]);

  // Release a preview URL even if its parent immediately unmounts the camera.
  useEffect(() => () => {
    if (previewRef.current && !previewRef.current.booth) URL.revokeObjectURL(previewRef.current.previewUrl);
    previewRef.current = null;
    boothRenderRef.current?.abort();
    boothSessionRef.current?.prepared?.dispose();
    boothSessionRef.current=null;
    partialBoothRef.current=null;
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
    if(boothMode&&boothSessionRef.current&&!boothSessionRef.current.prepared){handleBoothDesign(boothDesignRef.current);return;}
    const video = videoRef.current;
    if (!video || !isFrameReady || video.readyState < 2 || !streamRef.current ||
        capturingRef.current || recomposingRef.current || lightBusyRef.current || video.videoWidth <= 0 || video.videoHeight <= 0) return;
    const epoch = requestEpochRef.current;
    const ownsEpoch = () => isOpenRef.current && requestEpochRef.current === epoch;
    const isCurrent = () => ownsEpoch() && Boolean(streamRef.current);
    capturingRef.current = true;
    setIsCapturing(true);
    setCameraOptions(null);
    setCaptureNotice(null);
    if(!boothMode||!partialBoothRef.current)clearBoothSession();
    const flash = lightEnabled && !torchAvailable && stillFlashAvailable;
    let sessionController:AbortController|null=null;
    try {
      const still = lightEnabled && torchAvailable ? null : stillRef.current;
      let result: CameraCaptureResult;


      if (boothMode) {
        const controller = new AbortController();
        sessionController=controller;boothAbortRef.current=controller;
        const active = () => isCurrent() && !controller.signal.aborted;
        const selected={ ...boothDesignRef.current };
        const count=getBoothLayout(selected.layout).count;
        const sourcePixels=count===3?BOOTH_SPARSE_SOURCE_PIXELS:BOOTH_SOURCE_PIXELS;
        const partial=partialBoothRef.current?.frames.length?partialBoothRef.current:{frames:[],count,lastTime:-Infinity,stream:streamRef.current};
        if(partial.count!==count)throw new Error('Số khung không khớp với chuỗi đã chụp');
        if(partial.stream!==streamRef.current){partial.lastTime=-Infinity;partial.stream=streamRef.current;}
        partialBoothRef.current=partial;
        let lastTime=partial.lastTime;
        let retrySmaller=false;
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
            lastTime=await waitForFreshCameraFrame(video,controller.signal,lastTime);partial.lastTime=lastTime;
            if(useStill&&!flashUnavailable){
              try{return await captureNoteCameraPhoto(video,stillRef.current,{mirror,sharpen:false,flash:true,isCurrent:active,maxPixels:retrySmaller?2_100_000:sourcePixels,maxBytes:BOOTH_SOURCE_BYTES});}
              catch(error){
                if(!active()||flash)throw error;
                // Auto flash fallback is explicit, unlike manually armed flash.
                flashUnavailable=true;
                lastTime=await waitForFreshCameraFrame(video,controller.signal,lastTime);partial.lastTime=lastTime;
              }
            }
            const pending=captureNoteCameraPhoto(video,null,{mirror,sharpen:false,flash:false,isCurrent:active,maxPixels:retrySmaller?2_100_000:sourcePixels,maxBytes:BOOTH_SOURCE_BYTES});
            if(useScreen&&requestEpochRef.current===epoch)setScreenFlash(false);
            return await pending;
          }finally{
            if(requestEpochRef.current===epoch)setScreenFlash(false);
            if(temporaryTorch&&track){
              try{await boothBounded(setCameraTorch(track,false),controller.signal,1800);}
              catch{try{track.stop();}catch{/* already stopped */}throw new Error('Không xác nhận được đèn camera đã tắt');}
            }
            if(requestEpochRef.current===epoch)boothStillRef.current=false;
          }
        },(shot,remaining)=>{if(active())setBoothProgress({shot,remaining,count});},count,boothCountdown,{
          initialFrames:[...partial.frames],
          onFrame:(frame,index)=>{if(!active())return;partial.frames[index]=frame;setPartialCount(partial.frames.length);retrySmaller=false;setCaptureNotice(null);},
          shouldRetry:(error,index)=>{
            if(!active()||useStill||useTorch||flash||video.readyState<2)return false;
            const message=error instanceof Error?error.message:'';
            if(/timed out|encode|canvas|frame|camera/i.test(message)){
              retrySmaller=/encod|canvas/i.test(message);
              setCaptureNotice(`Đang thử lại ảnh ${index+1}/${count}, giữ nguyên ảnh đã chụp.`);
              return true;
            }
            return false;
          }
        });
        if(!active())return;
        partialBoothRef.current=null;setPartialCount(0);
        // Keep original exposures, build only bounded neutral preview tiles.
        // No full JPEG encoding until the user explicitly confirms.
        const raw:BoothSession={frames,portrait:mirror};
        boothSessionRef.current=raw;
        // End live acquisition before any heavy review decode/retouch. The
        // review's cancellation token remains valid without the camera track.
        releaseLiveCamera();
        setIsFrameReady(false);
        const prepared=await prepareBoothPreviewFrames(frames,controller.signal,mirror);
        if(!ownsEpoch()||controller.signal.aborted||boothSessionRef.current!==raw){prepared.dispose();return;}
        raw.prepared=prepared;
        const layout=boothLayout(frames,selected);
        const review:CameraPreview={booth:true,prepared,width:layout.width,height:layout.height,
          source:frames.every(frame=>frame.source==='still')?'still':'video',sharpened:false};
        clearPreview();previewRef.current=review;
        boothDesignRef.current=selected;setBoothDesign(selected);
        stopStream();setCapturedPhoto(review);setErrorMessage(null);
        setCaptureNotice(rearUnavailable||flashUnavailable?'Flash phần cứng không khả dụng; ảnh được chụp bằng ánh sáng hiện có.':null);
        return;
      } else {
        if(cameraCountdown>0 || (cameraScreenFlash&&mirror)){
          const controller=new AbortController();
          sessionController=controller;boothAbortRef.current=controller;
          const active=()=>isCurrent()&&!controller.signal.aborted;
          for(let remaining=cameraCountdown;remaining>0;remaining--){
            if(!active())return;
            setBoothProgress({shot:1,remaining,count:1});
            await boothPause(controller.signal,1000);
          }
          if(!active())return;
          setBoothProgress({shot:1,remaining:0,count:1});
          if(cameraScreenFlash&&mirror){
            setScreenFlash(true);
            await boothPause(controller.signal,200);
          }
          await waitForFreshCameraFrame(video,controller.signal);
          boothStillRef.current=Boolean(still&&flash);
          const frontFlash=cameraScreenFlash&&mirror;
          const pending=captureNoteCameraPhoto(video,frontFlash?null:still,{mirror,sharpen:true,flash:frontFlash?false:flash,isCurrent:active,film:cameraFilm});
          if(frontFlash&&requestEpochRef.current===epoch)setScreenFlash(false);
          result=await pending;
          if(!active())return;
        }else{
          result=await captureNoteCameraPhoto(video,still,{mirror,sharpen:true,flash,isCurrent,film:cameraFilm});
        }
      }
      if (!isCurrent()) return;
      const preview:CameraPreview={...result,booth:false,previewUrl:URL.createObjectURL(result.blob)};
      clearPreview();
      previewRef.current=preview;
      stopStream();
      setCapturedPhoto(preview);
      setCaptureNotice(null);
      setErrorMessage(null);
    } catch(error) {
      if (ownsEpoch()&&!sessionController?.signal.aborted) {
        if(boothSessionRef.current){
          setCaptureNotice('Đã giữ đủ các khung ảnh. Chưa ghép được ảnh; chọn mẫu khác hoặc thử ghép lại.');
        }else if(boothMode&&partialBoothRef.current?.frames.length){
          const completed=partialBoothRef.current.frames.length;
          const total=partialBoothRef.current.count;
          const reason=error instanceof Error&&/frame|camera|khung/i.test(error.message)?'Camera chưa cung cấp khung mới':'Chưa xử lý được ảnh kế tiếp';
          setCaptureNotice(`${reason}. Đã giữ ${completed}/${total} ảnh; bấm nút chụp để tiếp tục từ ảnh ${completed+1}.`);
          const ended=streamRef.current?.getVideoTracks()[0]?.readyState==='ended';
          if(video.readyState<2||ended){setIsFrameReady(false);setErrorMessage('Luồng camera chưa sẵn sàng. Thử lại để tiếp tục chuỗi ảnh.');}
        }else if(flash){
          setLightEnabled(false);
          setCaptureNotice('Không chụp được với flash. Flash đã tắt; vui lòng chụp lại.');
        }else{
          if(boothMode)partialBoothRef.current=null;
          setCaptureNotice(boothMode?'Chưa lấy được ảnh đầu tiên. Vui lòng thử lại.':'Không thể chụp khung hình. Vui lòng thử lại.');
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
    const restart=boothStillRef.current||!streamRef.current;
    clearBoothSession();
    if (restart) {
      // An active hardware exposure or already released review stream needs a restart.
      void startCamera(facingMode);
    }else{
      boothAbortRef.current.abort();
      // The current abortable task settles immediately; the same live view
      // remains ready, with no permission prompt or camera restart.
      setBoothProgress(null);
    }
  };

  // The Studio memo boundary must survive each one-second countdown tick.
  // All mutable guards and the latest session/design are read from refs.
  const handleBoothDesign = useCallback((next:BoothDesign) => {
    if(savingRef.current||capturingRef.current)return;
    const raw=boothSessionRef.current;
    if(raw&&getBoothLayout(next.layout).count!==raw.frames.length)return;
    if(partialBoothRef.current?.frames.length&&getBoothLayout(next.layout).count!==partialBoothRef.current.count)return;
    if(raw?.prepared){
      if(raw.final&&!sameDesign(raw.final.design,next))raw.final=undefined;
      const layout=boothLayout(raw.frames,next);
      const review=previewRef.current;
      if(review?.booth){
        const updated={...review,width:layout.width,height:layout.height};
        previewRef.current=updated;setCapturedPhoto(updated);
      }
    }
    boothDesignRef.current=next;setBoothDesign(next);
    setCaptureNotice(null);setErrorMessage(null);
    if(!raw||raw.prepared)return; // design selection never queues full-resolution work
    // Recover the preview if its first preparation failed, retaining exposures.
    boothRenderRef.current?.abort();
    const controller=new AbortController();
    boothRenderRef.current=controller;recomposingRef.current=true;setIsRecomposing(true);
    const active=()=>isOpenRef.current&&boothRenderRef.current===controller&&boothSessionRef.current===raw&&!controller.signal.aborted;
    void prepareBoothPreviewFrames(raw.frames,controller.signal,raw.portrait).then(prepared=>{
      if(!active()){prepared.dispose();return;}
      raw.prepared=prepared;
      const layout=boothLayout(raw.frames,boothDesignRef.current);
      const review:CameraPreview={booth:true,prepared,width:layout.width,height:layout.height,
        source:raw.frames.every(frame=>frame.source==='still')?'still':'video',sharpened:false};
      clearPreview();previewRef.current=review;stopStream();setCapturedPhoto(review);
    }).catch(()=>{
      if(active())setCaptureNotice('Chưa tạo được ảnh xem trước. Các khung vẫn được giữ để thử lại.');
    }).finally(()=>{
      if(boothRenderRef.current===controller){boothRenderRef.current=null;recomposingRef.current=false;setIsRecomposing(false);}
    });
  },[clearPreview,stopStream]);

  const handleReviewReady=useCallback(()=>{reviewFailedRef.current=false;setReviewFailed(false);},[]);
  const handleReviewError=useCallback(()=>{
    reviewFailedRef.current=true;setReviewFailed(true);
    setCaptureNotice('Không thể vẽ mẫu xem trước này. Hãy chọn mẫu khác; ảnh gốc vẫn còn.');
  },[]);

  const handleRetake = () => {
    clearBoothSession();clearPreview();setShowBoothControls(true);
    setErrorMessage(null);setCaptureNotice(null);
  };

  const handleConfirm = async () => {
    if (!capturedPhoto || savingRef.current || recomposingRef.current || (capturedPhoto.booth&&reviewFailedRef.current)) return;
    savingRef.current = true;
    setIsSaving(true);
    setErrorMessage(null);
    const epoch = requestEpochRef.current;
    let savedSuccess=false;
    if(capturedPhoto.booth)capturedPhoto.prepared.pauseUpgrade();
    try {
      if (!isOpenRef.current || requestEpochRef.current !== epoch) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      let blob:Blob;
      if(capturedPhoto.booth){
        const raw=boothSessionRef.current;
        if(!raw?.prepared)return;
        const selected={...boothDesignRef.current};
        if(!raw.final||!sameDesign(raw.final.design,selected)){
          const controller=new AbortController();boothRenderRef.current=controller;
          const result=await composePhotoBooth(raw.frames,controller.signal,raw.portrait,selected);
          if(!isOpenRef.current||requestEpochRef.current!==epoch||boothSessionRef.current!==raw||controller.signal.aborted)return;
          raw.final={design:selected,result};
          if(boothRenderRef.current===controller)boothRenderRef.current=null;
        }
        blob=raw.final.result.blob;
      }else blob=capturedPhoto.blob;
      const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
      const file = new File([blob], `${capturedPhoto.booth ? 'BuyoBooth' : 'Anh_chup'}_${stamp}.${ext}`, { type: blob.type });
      if (await onCapture(file)) {
        savedSuccess=true;
        if (isOpenRef.current && requestEpochRef.current === epoch) onClose();
      } else if (isOpenRef.current && requestEpochRef.current === epoch) {
        setErrorMessage('Chưa lưu được ảnh vào ghi chú. Ảnh vẫn ở đây để thử lại.');
      }
    } catch {
      if (isOpenRef.current && requestEpochRef.current === epoch) setErrorMessage('Không thể lưu ảnh vừa chụp. Vui lòng thử lại.');
    } finally {
      if (requestEpochRef.current === epoch) {
        if(!savedSuccess&&capturedPhoto.booth&&(typeof document==='undefined'||!document.hidden))capturedPhoto.prepared.resumeUpgrade();
        boothRenderRef.current?.abort();boothRenderRef.current=null;
        savingRef.current = false;
        setIsSaving(false);
      }
    }
  };

  const handleSwitchCamera = () => {
    if (capturingRef.current || lightBusyRef.current || savingRef.current || recomposingRef.current || partialBoothRef.current?.frames.length) return;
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
  const controlBar = fillActive ? 'camera-physical-white text-[#1d1d1f]' : 'bg-[#141416] text-white';
  return (
    <AppleLiquidDialog
      isOpen={isOpen}
      onClose={handleClose}
      zIndex={10025}
      title="Chụp hình chèn vào ghi chú"
      fullscreen
      suspendGlobalToasts
      backdropClassName="bg-black"
      closeOnEsc={!isSaving}
      closeOnBackdropClick={false}
      contentClassName={`relative w-full h-full max-w-none min-h-0 rounded-none border-0 overflow-hidden flex flex-col transition-colors duration-hover ${controlBar}`}
    >
      <div className={`shrink-0 flex items-center justify-between gap-2 sm:justify-center sm:relative px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 transition-colors duration-hover ${controlBar}`}>
        <h3 className="sr-only">Chụp hình</h3>
        <SegmentedNavigation items={CAMERA_MODE_ITEMS} activeId={boothMode?'booth':'camera'} label="Chế độ chụp" fullWidth forceDark={!fillActive} forceLight={fillActive}
          disabled={isCapturing||isSaving||Boolean(capturedPhoto)||isRecomposing||lightBusy||partialCount>0}
          className="max-w-[300px] h-[42px] [&_button]:h-[36px] camera-mode-selector"
          onChange={id=>{
            if(capturingRef.current||savingRef.current||recomposingRef.current||previewRef.current||lightBusyRef.current||partialBoothRef.current?.frames.length)return;
            const next=id==='booth';if(next===boothMode)return;
            clearBoothSession();setCaptureNotice(null);setBoothMode(next);setCameraOptions(null);setShowBoothControls(true);
          }}/>
        <div data-camera-header-actions className="flex items-center gap-1.5 shrink-0 sm:absolute sm:right-[max(0.75rem,env(safe-area-inset-right))]">
          {showLiveTools && (
            <button type="button" disabled={isStarting || isSaving || isCapturing || lightBusy || partialCount>0}
              onClick={handleSwitchCamera} aria-label="Đổi camera trước / sau" title="Đổi camera trước / sau"
              className={`${iconToolButton} ${inactiveTool}`}>
              <SFArrowClockwise size={17} />
            </button>
          )}
          {capturedPhoto?.booth&&<button type="button" disabled={isSaving}
            onClick={()=>setShowBoothControls(v=>!v)} aria-label={showBoothControls?'Ẩn tùy chỉnh BuyoBooth':'Hiện tùy chỉnh BuyoBooth'}
            aria-expanded={showBoothControls} title={showBoothControls?'Xem ảnh lớn hơn':'Mở tùy chỉnh ảnh'}
            className={`${iconToolButton} ${inactiveTool}`}>
            {showBoothControls?<SFChevronDown size={16}/>:<SFChevronUp size={16}/>}
          </button>}
          <button type="button" disabled={isSaving} onClick={handleClose} aria-label="Đóng camera" title="Đóng camera"
            className={`${iconToolButton} ${inactiveTool}`}>
            <SFXmark size={15} />
          </button>
        </div>
      </div>

      <div className="camera-mode-body flex flex-1 min-h-0 flex-col overflow-hidden" data-booth-side={boothMode&&(!capturedPhoto||showBoothControls)&&!errorMessage}>
      {/* The full viewport becomes a steady white light source. Scaling the
          viewfinder (not its layout) keeps the video and grid aligned throughout
          the transition and never changes the captured frame. */}
      <div data-camera-surround className={`relative flex flex-1 min-h-0 w-full overflow-hidden transition-colors duration-hover ${fillActive ? 'camera-physical-white' : 'bg-black'}`}>
        <div ref={stageRef} data-camera-preview className={`relative w-full flex-1 min-h-0 flex items-center justify-center overflow-hidden select-none transition-[transform,background-color] duration-spatial ease-spring ${fillActive ? 'scale-[0.62] sm:scale-50 camera-physical-white' : 'scale-100 bg-black'}`}>
          <video
            ref={videoRef}
            onLoadedData={markFrameReady}
            onCanPlay={markFrameReady}
            onResize={updateFrameGeometry}
            autoPlay playsInline muted
            disablePictureInPicture disableRemotePlayback
            controlsList="nodownload nofullscreen noremoteplayback"
            tabIndex={-1}
            style={{filter:boothFilmCss(boothMode?boothDesign.film:cameraFilm)}}
            className={`w-full h-full object-contain pointer-events-none transition-[opacity,transform] duration-micro ease-smooth ${mirror ? 'scale-x-[-1]' : ''} ${capturedPhoto ? 'opacity-0' : 'opacity-100'}`}
          />
          {!capturedPhoto && <div aria-hidden="true" className="absolute inset-0 z-10 pointer-events-auto select-none" />}
          {showLiveTools && showGrid && isFrameReady && gridRect && (
            <div aria-hidden="true" data-camera-grid className="absolute z-[11] pointer-events-none overflow-hidden"
              style={{ left: gridRect.left, top: gridRect.top, width: gridRect.width, height: gridRect.height }}>
              {[1, 2].map((third) => (
                <React.Fragment key={third}>
                  <span className="absolute top-0 bottom-0 w-px bg-[#ffffff]/75 shadow-[0_0_1px_#000]" style={{ left: `${third * 100 / 3}%` }} />
                  <span className="absolute left-0 right-0 h-px bg-[#ffffff]/75 shadow-[0_0_1px_#000]" style={{ top: `${third * 100 / 3}%` }} />
                </React.Fragment>
              ))}
            </div>
          )}
          {capturedPhoto && (
            capturedPhoto.booth
              ? <PhotoBoothReview prepared={capturedPhoto.prepared} design={boothDesign} onError={handleReviewError} onReady={handleReviewReady}/>
              : <img src={capturedPhoto.previewUrl} alt="Ảnh vừa chụp" className="absolute inset-0 z-20 w-full h-full object-contain bg-black apple-lightbox-stage-enter" />
          )}
          {!boothProgress && (isStarting || (!isFrameReady && !boothSessionRef.current)) && !capturedPhoto && !errorMessage && (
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
      {showLiveTools&&!boothMode&&cameraOptions&&<div data-camera-options key={cameraOptions} className={`camera-choice-popover photo-booth-rail-enter ${controlBar}`}>
        <div className="camera-choice-caption">{cameraOptions==='timer'?'Hẹn giờ chụp':'Màu chụp'}</div>
        {cameraOptions==='timer'?<HorizontalChoiceRail label="Thời gian hẹn giờ Camera" selectionKey={String(cameraCountdown)} light={fillActive} compact>{CAMERA_COUNTDOWN_CHOICES.map(seconds=><button key={seconds} type="button" disabled={isCapturing} aria-label={seconds?`Camera ${seconds} giây`:'Camera không hẹn giờ'} aria-pressed={cameraCountdown===seconds} onClick={()=>{setCameraCountdown(seconds);setCameraOptions(null);}} className={`${toolButton} ${cameraCountdown===seconds?activeTool:inactiveTool}`}>{seconds?`${seconds}s`:'Tắt'}</button>)}</HorizontalChoiceRail>:
        <HorizontalChoiceRail label="Filter Camera" selectionKey={cameraFilm} light={fillActive} compact>{BOOTH_FILMS.map(item=><button type="button" key={item.id} disabled={isCapturing} aria-label={`Camera màu ${item.label}`} aria-pressed={cameraFilm===item.id} onClick={()=>setCameraFilm(item.id)} className={`${toolButton} ${cameraFilm===item.id?activeTool:inactiveTool}`}><FilmThumbnail film={item} className="w-9 h-6 [@media(max-height:560px)]:w-9 [@media(max-height:560px)]:h-6"/>{item.label}</button>)}</HorizontalChoiceRail>}
      </div>}
      </div>

        <div className="camera-mode-controls">
      {showLiveTools&&<div data-camera-tools className={`shrink-0 flex items-center justify-center gap-1.5 px-2 pb-2 transition-colors duration-hover ${controlBar}`}>
            <>
              <button type="button" disabled={isCapturing} aria-label="Lưới bố cục 3 × 3" aria-pressed={showGrid}
                title="Bật/tắt lưới bố cục; không lưu vào ảnh" onClick={() => setShowGrid(previous => !previous)}
                className={`${iconToolButton} ${showGrid ? activeTool : inactiveTool}`}>
                <SFSquareGrid3x3 size={17} />
              </button>
              <button type="button" disabled={liveToolsDisabled || lightBusy || (!hardwareLight && !(mirror&&!boothMode))} aria-label={mirror&&!boothMode?"Flash màn hình khi chụp":lightLabel}
                aria-pressed={mirror&&!boothMode?cameraScreenFlash:lightEnabled} onClick={() => mirror&&!boothMode?setCameraScreenFlash(v=>!v):void handleLightToggle()}
                title={mirror&&!boothMode?"Bật/tắt flash màn hình khi chụp":hardwareLight ? (torchAvailable ? 'Bật/tắt đèn trợ sáng phần cứng liên tục' : 'Bật/tắt flash phần cứng khi nhấn chụp') : 'Thiết bị/trình duyệt không hỗ trợ đèn hoặc flash camera'}
                className={`${iconToolButton} ${(mirror&&!boothMode?cameraScreenFlash:lightEnabled) ? activeTool : inactiveTool}`}>
                {(mirror&&!boothMode?cameraScreenFlash:lightEnabled) ? <SFBoltFill size={17} /> : <SFBoltSlash size={17} />}
              </button>
              <button type="button" disabled={liveToolsDisabled} aria-label="Đèn màn hình (không phải flash)" aria-pressed={screenFill}
                title="Bật/tắt nền trắng trợ sáng toàn màn hình" onClick={() => setScreenFill(previous => !previous)}
                className={`${iconToolButton} ${screenFill ? activeTool : inactiveTool}`}>
                <SFSunMaxFill size={17} />
              </button>
              {!boothMode&&<>
                <button type="button" disabled={isCapturing} aria-label="Hẹn giờ chụp" aria-expanded={cameraOptions==='timer'} title="Hẹn giờ chụp" onClick={()=>setCameraOptions(v=>v==='timer'?null:'timer')} className={`${toolButton} ${cameraOptions==='timer'||cameraCountdown>0?activeTool:inactiveTool}`}><SFClock size={17}/>{cameraCountdown>0&&<span>{cameraCountdown}s</span>}</button>
                <button type="button" disabled={isCapturing} aria-label="Màu chụp" aria-expanded={cameraOptions==='film'} title="Màu chụp" onClick={()=>setCameraOptions(v=>v==='film'?null:'film')} className={`${iconToolButton} ${cameraOptions==='film'||cameraFilm!=='natural'?activeTool:inactiveTool}`}><SFCircleLefthalfFilled size={17}/></button>
              </>}
            </>
      </div>}


      {capturedPhoto && (
        <div className="sr-only" role="status">
          {capturedPhoto.width} × {capturedPhoto.height} px · {capturedPhoto.booth ? 'Ảnh BuyoBooth · xem trước' : capturedPhoto.source === 'still' ? 'Ảnh tĩnh từ camera' : 'Khung video thực'}{capturedPhoto.sharpened ? ' · Tăng nét nhẹ' : ''}{capturedPhoto.denoised ? ' · Giảm nhiễu nhẹ' : ''}
          {capturedPhoto.notice && <p className="mt-0.5">{capturedPhoto.notice}</p>}
        </div>
      )}
      {(!capturedPhoto||showBoothControls)&&(boothMode&&!errorMessage||capturedPhoto?.booth)&&<PhotoBoothStudioControls design={boothDesign} onChange={handleBoothDesign} disabled={isSaving||isCapturing} capturedCount={boothSessionRef.current?.frames.length} lockedCount={partialCount>0?partialBoothRef.current?.count:undefined} partialCount={partialCount} light={fillActive} updating={isRecomposing||isSaving} countdown={boothCountdown} onCountdown={setBoothCountdown} autoFlash={boothAutoFlash} onAutoFlash={setBoothAutoFlash} flashLabel={mirror?'Flash màn hình':hardwareLight?'Flash tự động':'Flash không hỗ trợ'}/>}
      {boothMode&&!capturedPhoto&&!isCapturing&&!isRecomposing&&boothSessionRef.current&&<div className={`shrink-0 flex justify-center ${controlBar}`}><button type="button" onClick={()=>handleBoothDesign(boothDesign)} className={`${toolButton} ${activeTool}`}>Thử ghép lại</button></div>}
      {boothMode&&partialCount>0&&!isCapturing&&!capturedPhoto&&<div className={`shrink-0 flex justify-center gap-2 ${controlBar}`}><button type="button" className={`${toolButton} ${inactiveTool}`} onClick={()=>{clearBoothSession();setCaptureNotice(null);}}>Bỏ chuỗi · {partialCount} ảnh</button></div>}
      {isSaving&&capturedPhoto?.booth&&<p role="status" className="shrink-0 text-center text-[12px] text-white/65">Đang xuất ảnh chất lượng cao…</p>}
      {captureNotice && <p role="status" className={`shrink-0 px-4 pt-2 text-center text-[12px] ${fillActive ? 'text-amber-800' : 'text-amber-300'}`}>{captureNotice}</p>}
      <div data-camera-shutterbar className={`relative px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 flex items-center justify-center gap-4 transition-colors duration-hover ${controlBar}`}>
        {!capturedPhoto&&!errorMessage&&(boothProgress||isCapturing)&&(
          <div data-booth-countdown role="status" aria-live="polite"
            className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 w-[calc((100%-80px)/2)] flex items-center justify-center gap-1.5 pointer-events-none select-none">
            {boothProgress?.remaining ? <span key={boothProgress.remaining} className="photo-booth-countdown text-[24px] sm:text-[30px] font-semibold leading-none tabular-nums">{boothProgress.remaining}</span> : <SFArrowClockwise size={20} className="apple-continuous-spin shrink-0"/>}
            <div className="min-w-0 text-left leading-tight text-[10px] sm:text-[12px] font-medium">
              {boothMode&&boothProgress&&<span className="block tabular-nums">{Math.min(boothProgress.shot,boothProgress.count)}/{boothProgress.count} ảnh</span>}
              <span className="block opacity-75">{boothSessionRef.current?'Đang xử lý':boothProgress?.remaining?'Chuẩn bị':'Đang chụp'}</span>
            </div>
          </div>
        )}
        {capturedPhoto ? (
          <>
            <button type="button" disabled={isSaving} onClick={handleRetake} aria-label="Chụp lại" title="Chụp lại" className={`${reviewToolButton} ${darkTool} booth-review-control-enter`}>
              <SFArrowClockwise size={19} />
            </button>
            <button type="button" disabled={isSaving||isRecomposing||reviewFailed} onClick={handleConfirm} aria-label="Chèn vào ghi chú" title="Chèn vào ghi chú" aria-busy={isSaving} className={`${reviewToolButton} ${activeTool} booth-review-control-enter`}>
              {isSaving ? <SFArrowClockwise size={19} className="animate-spin" /> : <SFCheckmark size={19} />}
            </button>
          </>
        ) : (
          <>
            <button type="button" disabled={boothProgress ? false : liveToolsDisabled || lightBusy || Boolean(errorMessage)||Boolean(boothMode&&boothSessionRef.current)}
              onClick={() => boothProgress ? handleCancelBooth() : void handleShutter()}
              aria-label={boothProgress ? (boothMode?'Hủy BuyoBooth':'Hủy hẹn giờ chụp') : boothMode ? 'Chụp BuyoBooth' : 'Chụp ảnh'} aria-busy={isCapturing}
              title={boothProgress ? (boothMode?'Hủy BuyoBooth':'Hủy hẹn giờ chụp') : boothMode ? 'Chụp BuyoBooth' : 'Chụp ảnh'} data-camera-shutter
              className={`group box-border w-[64px] h-[64px] sm:w-[72px] sm:h-[72px] shrink-0 aspect-square rounded-full border-[3px] p-1 bg-transparent flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0a84ff] transition-[opacity,border-color] duration-hover ${fillActive ? 'border-[#1d1d1f]' : 'border-white/95'} ${!isCapturing && (liveToolsDisabled || lightBusy || errorMessage) ? 'opacity-40' : ''}`}>
              <span data-camera-shutter-core className={`w-full h-full rounded-full block transition-[transform,background-color] duration-spatial ease-spring group-active:scale-90 ${fillActive ? 'bg-[#1d1d1f]' : 'camera-physical-white'} ${isCapturing && !boothProgress ? 'camera-shutter-bounce' : ''} ${boothProgress ? '!w-6 !h-6' : ''}`} />
            </button>
          </>
        )}
      </div>
      {errorMessage && capturedPhoto && <p role="alert" className="shrink-0 px-4 pb-3 text-center text-[12px] text-amber-300">{errorMessage}</p>}
        </div>
      </div>
      {screenFlash&&!capturedPhoto&&<div data-photo-booth-screen-flash aria-hidden="true" className="absolute inset-0 z-[60] camera-physical-white pointer-events-none" />}
    </AppleLiquidDialog>
  );
};
