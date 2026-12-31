import { waitForFreshCameraFrame } from './cameraCapture';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyMildCameraSharpen,
  CAMERA_MAX_EDGE,
  CAMERA_MAX_PIXELS,
  CAMERA_SHARPEN_MAX_PIXELS,
  canUseCameraTorch,
  captureNoteCameraPhoto,
  createCameraPhotoSettings,
  getBoundedCameraSize,
  getContainedCameraRect,
  getStillCameraCrop,
  inspectStillCamera,
  isCameraMirror,
  readEncodedCameraDimensions,
  releaseCameraStream,
  setCameraTorch,
  type StillCameraPlan,
} from './cameraCapture';

afterEach(() => vi.unstubAllGlobals());

const video = { videoWidth: 1920, videoHeight: 1080, readyState: 4 } as HTMLVideoElement;
const options = { mirror: false, sharpen: false, flash: false, isCurrent: () => true };

function fakeCanvas() {
  const drawImage = vi.fn();
  const setTransform = vi.fn();
  const context = { drawImage, setTransform };
  const toBlob = vi.fn((cb: (blob: Blob) => void) => cb(new Blob(['jpeg'], { type: 'image/jpeg' })));
  const canvas = { width: 0, height: 0, getContext: () => context, toBlob };
  vi.stubGlobal('document', { createElement: () => canvas });
  return { canvas, drawImage, setTransform, toBlob };
}

function fakeStill(blob: Blob, fail = false): StillCameraPlan {
  return { capabilities: {
    imageWidth: { min: 1280, max: 3838 },
    imageHeight: { min: 720, max: 2160 },
    fillLightMode: ['off', 'flash'],
  }, canFlash: true,
  capture: { takePhoto: fail ? vi.fn().mockRejectedValue(new Error('camera failed')) : vi.fn().mockResolvedValue(blob) }};
}

describe('camera frame/quality geometry', () => {
  it('contains landscape and portrait frames exactly within their viewport', () => {
    expect(getContainedCameraRect({ width: 1920, height: 1080 }, { width: 1000, height: 800 }))
      .toEqual({ left: 0, top: 118.75, width: 1000, height: 562.5 });
    const portrait = getContainedCameraRect({ width: 1080, height: 1920 }, { width: 1200, height: 800 })!;
    expect(portrait.width).toBe(450);
    expect(portrait.left).toBe(375);
    expect(portrait.height).toBe(800);
    expect(getContainedCameraRect({ width: 0, height: 1920 }, { width: 1200, height: 800 })).toBeNull();
  });
  it('never upscales and bounds edge and pixel count', () => {
    const high = getBoundedCameraSize(6000, 4000);
    expect(high.width).toBeLessThanOrEqual(CAMERA_MAX_EDGE);
    expect(high.height).toBeLessThanOrEqual(CAMERA_MAX_EDGE);
    expect(high.width * high.height).toBeLessThanOrEqual(CAMERA_MAX_PIXELS);
    expect(getBoundedCameraSize(1600, 900)).toEqual({ width: 1600, height: 900 });
  });
  it('matches still crop to preview ratio without synthetic enlargement and rejects inverted orientation', () => {
    expect(getStillCameraCrop({ width: 4000, height: 3000 }, videoSize())).toEqual({ left: 0, top: 375, width: 4000, height: 2250 });
    expect(getStillCameraCrop({ width: 3000, height: 4000 }, videoSize())).toBeNull();
  });
  it('reads JPEG sensor size before decode and bounds native still requests', () => {
    const jpeg = new Uint8Array([0xff,0xd8,0xff,0xc0,0,11,8,0x0b,0xb8,0x0f,0xa0,3,0,0,0]);
    expect(readEncodedCameraDimensions(jpeg)).toEqual({ width: 4000, height: 3000 });
    const settings = createCameraPhotoSettings(fakeStill(new Blob()), videoSize(), true)!;
    expect(settings.fillLightMode).toBe('flash');
    expect(settings.imageWidth).toBeLessThanOrEqual(CAMERA_MAX_EDGE);
    expect(settings.imageWidth * settings.imageHeight).toBeLessThanOrEqual(CAMERA_MAX_PIXELS);
    expect(settings.imageWidth / settings.imageHeight).toBeCloseTo(1920/1080,2);
  });
});
function videoSize() {return {width:video.videoWidth,height:video.videoHeight};}

describe('camera hardware and quality fallback', () => {
  it('does not assume hardware from a method alone; confirms torch applied and releases a lit track', async () => {
    let torch = false;
    const track = { readyState: 'live',getCapabilities:()=>({ torch: true }),getSettings:()=>({ torch,facingMode:'user' }),
      getConstraints:()=>({ width:{ideal:2560} }),applyConstraints:vi.fn(async (settings:any)=>{torch=settings.advanced.at(-1).torch;}),
      stop:vi.fn() } as unknown as MediaStreamTrack;
    expect(canUseCameraTorch(track)).toBe(true);
    expect(isCameraMirror(track,'environment')).toBe(true);
    await setCameraTorch(track,true);
    expect(torch).toBe(true);
    releaseCameraStream({getTracks:()=>[track]} as unknown as MediaStream);
    expect(track.stop).toHaveBeenCalledOnce();
    expect(torch).toBe(false);
    const ignored = {...track, getSettings:()=>({torch:false}),applyConstraints:async()=>{}} as unknown as MediaStreamTrack;
    await expect(setCameraTorch(ignored,true)).rejects.toThrow('confirmed');
    expect(canUseCameraTorch({...track,getCapabilities:()=>({torch:false})} as unknown as MediaStreamTrack)).toBe(false);
  });
  it('uses true native still when capability and matching dimensions are available, with exact untouched bytes', async () => {
    const blob = new Blob(['native-jpeg'], {type:'image/jpeg'});
    const plan = fakeStill(blob);
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn(async()=>({ width: 3000,height:1687,close })));
    const {toBlob}=fakeCanvas();
    const result = await captureNoteCameraPhoto(video,plan,options);
    expect(result.blob).toBe(blob);
    expect(result.source).toBe('still');
    expect(result.width).toBe(3000);
    expect(close).toHaveBeenCalledOnce();
    expect(toBlob).not.toHaveBeenCalled();
  });
  it('requests the reported hardware flash only on explicit shutter and retains its native still', async () => {
    const native = new Blob(['flash-photo'], {type:'image/jpeg'});
    const plan = fakeStill(native);
    vi.stubGlobal('createImageBitmap',vi.fn(async()=>({width:3000,height:1688,close:vi.fn()})));
    const {toBlob}=fakeCanvas();
    const result = await captureNoteCameraPhoto(video,plan,{...options,flash:true});
    expect(plan.capture.takePhoto).toHaveBeenCalledOnce();
    expect(plan.capture.takePhoto).toHaveBeenCalledWith(expect.objectContaining({fillLightMode:'flash'}));
    expect(result.blob).toBe(native);
    expect(result.source).toBe('still');
    expect(toBlob).not.toHaveBeenCalled();
  });
  it('refuses to decode a native JPEG whose header reports an oversized sensor result', async () => {
    const jpeg = new Uint8Array([0xff,0xd8,0xff,0xc0,0,11,8,0x17,0x70,0x1f,0x40,3,0,0,0]); // 8000 × 6000
    const plan = fakeStill(new Blob([jpeg], {type:'image/jpeg'}));
    const decode=vi.fn();
    vi.stubGlobal('createImageBitmap',decode);
    const {toBlob}=fakeCanvas();
    const result=await captureNoteCameraPhoto(video,plan,options);
    expect(decode).not.toHaveBeenCalled();
    expect(result.source).toBe('video');
    expect(toBlob).toHaveBeenCalledOnce();
  });
  it('detects unsupported ImageCapture and gracefully uses one native-frame JPEG encode',async()=>{
    vi.stubGlobal('ImageCapture',undefined);
    expect(await inspectStillCamera({} as MediaStreamTrack)).toBeNull();
    const {drawImage,setTransform,toBlob,canvas}=fakeCanvas();
    const result=await captureNoteCameraPhoto(video,null,{...options,mirror:true});
    expect(result).toMatchObject({source:'video',width:1920,height:1080});
    expect(setTransform).toHaveBeenCalledWith(-1,0,0,1,1920,0);
    expect(drawImage).toHaveBeenCalledWith(video,0,0,1920,1080,0,0,1920,1080);
    expect(toBlob).toHaveBeenCalledOnce();
    expect(canvas.width).toBe(0);
  });
  it('uses real video fallback after failed still and never silently reports an unflashed image after failed flash',async()=>{
    vi.stubGlobal('createImageBitmap',vi.fn());
    const {toBlob}=fakeCanvas();
    const plan=fakeStill(new Blob(),true);
    const result=await captureNoteCameraPhoto(video,plan,options);
    expect(result.source).toBe('video');
    expect(result.notice).toContain('khung camera thực');
    expect(toBlob).toHaveBeenCalledOnce();
    await expect(captureNoteCameraPhoto(video,plan,{...options,flash:true})).rejects.toThrow();
    expect(toBlob).toHaveBeenCalledOnce();
  });
  it('mild sharpening is a bounded luminance adjustment, preserves alpha and flat fields, never exceeds 10/255',()=>{
    const width=9,height=6,flat=new Uint8ClampedArray(width*height*4).fill(100);
    for(let i=3;i<flat.length;i+=4)flat[i]=255;
    const before=flat.slice();
    expect(applyMildCameraSharpen(flat,width,height)).toBe(true);
    expect(flat).toEqual(before);
    const step=before.slice();
    for(let y=0;y<height;y++)for(let x=4;x<width;x++)step.fill(190,(y*width+x)*4,(y*width+x)*4+3);
    const original=step.slice();
    expect(applyMildCameraSharpen(step,width,height)).toBe(true);
    expect(step).not.toEqual(original);
    for(let i=0;i<step.length;i++) {
      expect(Math.abs(step[i]-original[i])).toBeLessThanOrEqual(10);
      if(i%4===3)expect(step[i]).toBe(255);
    }
    expect(applyMildCameraSharpen(new Uint8ClampedArray(4),CAMERA_SHARPEN_MAX_PIXELS+1,1)).toBe(false);
  });
});

describe('Fresh frame readiness for Photo Booth',()=>{
  it('times out a frozen video instead of returning duplicate frames',async()=>{
    vi.useFakeTimers();try{
      const video={videoWidth:640,videoHeight:480,readyState:4,currentTime:5} as HTMLVideoElement;
      const controller=new AbortController();
      const promise=waitForFreshCameraFrame(video,controller.signal,5,400);
      const failure=expect(promise).rejects.toThrow('timed out');
      await vi.advanceTimersByTimeAsync(400);await failure;
      expect(vi.getTimerCount()).toBe(0);
    }finally{vi.useRealTimers();}
  });
  it('rejects a stale presentation and accepts the next fresh frame',async()=>{
    let cb!:VideoFrameRequestCallback;
    const request=vi.fn((fn:VideoFrameRequestCallback)=>{cb=fn;return 7;});
    const video={videoWidth:640,videoHeight:480,readyState:4,requestVideoFrameCallback:request,cancelVideoFrameCallback:vi.fn()} as unknown as HTMLVideoElement;
    const pending=waitForFreshCameraFrame(video,new AbortController().signal,5);
    cb(0,{mediaTime:5} as VideoFrameCallbackMetadata);
    expect(request).toHaveBeenCalledTimes(2);
    cb(1,{mediaTime:5.1} as VideoFrameCallbackMetadata);
    expect(await pending).toBe(5.1);
  });
  it('aborts frame waiting immediately and cancels the callback',async()=>{
    const controller=new AbortController();const cancel=vi.fn();
    const video={videoWidth:640,videoHeight:480,readyState:4,requestVideoFrameCallback:()=>7,cancelVideoFrameCallback:cancel} as unknown as HTMLVideoElement;
    const pending=waitForFreshCameraFrame(video,controller.signal,0);
    controller.abort();await expect(pending).rejects.toHaveProperty('name','AbortError');
    expect(cancel).toHaveBeenCalledWith(7);
  });
});
